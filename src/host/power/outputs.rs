//! Only record outputs we created (or previously recorded unchanged). Never
//! use a glob, a manifest supplied for cleanup, or a path from the requester.
use super::super::vault::Vault;
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const STORE: &str = "power-outputs-v1";
#[derive(Serialize, Deserialize)]
struct Receipt {
    owner: String,
    path: PathBuf,
    stamp: [u8; 32],
    bytes: u64,
}
#[derive(Default)]
struct State {
    vault: Option<Arc<Vault>>,
    items: Vec<Receipt>,
}
#[derive(Default, Clone)]
pub(in crate::host) struct Outputs(Arc<Mutex<State>>);
impl State {
    fn save(&self) -> Result<()> {
        if let Some(v) = &self.vault {
            v.write(STORE, &self.items)?;
        }
        Ok(())
    }
}

fn stamp(path: &Path) -> Result<([u8; 32], u64)> {
    ensure!(path.is_absolute() && path.canonicalize()? == path, "path");
    let mut sha = Sha256::new();
    let mut bytes = 0u64;
    let mut pending = vec![path.to_owned()];
    let mut budget = 16385usize;
    let device = path.symlink_metadata()?.dev();
    while let Some(p) = pending.pop() {
        let meta = p.symlink_metadata()?;
        ensure!(
            meta.dev() == device && (meta.is_dir() || (meta.is_file() && meta.nlink() == 1)),
            "path"
        );
        let relative = p.strip_prefix(path)?;
        ensure!(relative.components().count() <= 48, "path");
        let name = relative.as_os_str().as_encoded_bytes();
        sha.update((name.len() as u64).to_le_bytes());
        sha.update(name);
        sha.update(meta.ino().to_le_bytes());
        sha.update(meta.dev().to_le_bytes());
        sha.update(meta.mode().to_le_bytes());
        sha.update(meta.mtime().to_le_bytes());
        sha.update(meta.mtime_nsec().to_le_bytes());
        sha.update(meta.ctime().to_le_bytes());
        sha.update(meta.ctime_nsec().to_le_bytes());
        sha.update(meta.len().to_le_bytes());
        if meta.is_dir() {
            let start = pending.len();
            for entry in p.read_dir()? {
                budget = budget.checked_sub(1).context("size")?;
                pending.push(entry?.path());
            }
            pending[start..].sort();
        } else {
            bytes = bytes.checked_add(meta.len()).context("size")?
        }
    }
    Ok((sha.finalize().into(), bytes))
}

impl Outputs {
    pub(in crate::host) fn restore(&self, vault: Arc<Vault>) {
        let items = vault.read(STORE).ok().flatten().unwrap_or_default();
        *self.0.lock().unwrap() = State {
            vault: Some(vault),
            items,
        };
    }
    pub(super) fn may_record(&self, owner: &str, path: &Path) -> bool {
        if path
            .symlink_metadata()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        {
            return true;
        }
        self.0.lock().unwrap().items.iter().any(|r| {
            r.owner == owner && r.path == path && stamp(path).is_ok_and(|(s, _)| s == r.stamp)
        })
    }
    pub(super) fn record(&self, owner: &str, path: PathBuf) -> Result<()> {
        let (stamp, bytes) = stamp(&path)?;
        let mut state = self.0.lock().unwrap();
        state.items.retain(|r| r.path != path);
        if state.items.len() >= 512 {
            state.items.remove(0);
        }
        state.items.push(Receipt {
            owner: owner.to_owned(),
            path,
            stamp,
            bytes,
        });
        state.save()
    }
    pub(super) fn usage(
        &self,
        owner: Option<&str>,
        out: &mut Value,
        clear: bool,
        confirm: &Value,
    ) -> Result<()> {
        let mut state = self.0.lock().unwrap();
        let mut protected = 0;
        let mut available = Vec::new();
        let mut bytes = 0u64;
        let mut sha = Sha256::new();
        for (i, r) in state.items.iter().enumerate() {
            if owner.is_some_and(|o| o != r.owner) {
                continue;
            }
            if stamp(&r.path).is_ok_and(|(s, _)| s == r.stamp) {
                sha.update(r.stamp);
                available.push(i);
                bytes = bytes.saturating_add(r.bytes);
            } else if r.path.symlink_metadata().is_ok() {
                protected += 1
            }
        }
        let key = super::recipe::digest(&sha.finalize());
        if clear {
            ensure!(*confirm == key, "changed");
            let mut freed = 0;
            for i in available.into_iter().rev() {
                let r = &state.items[i];
                if !stamp(&r.path).is_ok_and(|(s, _)| s == r.stamp) {
                    protected += 1;
                    continue;
                }
                let result = if r.path.is_dir() {
                    fs::remove_dir_all(&r.path)
                } else {
                    fs::remove_file(&r.path)
                };
                if result.is_ok() {
                    freed += r.bytes;
                    state.items.remove(i);
                } else {
                    protected += 1
                }
            }
            state.save()?;
            out["cleared"] = json!(freed);
            out["outputs"] = json!(0);
        } else {
            out["outputs"] = json!(bytes);
            out["snapshot"] = json!(key);
        }
        out["protected"] = json!(protected);
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleanup_preserves_modified_and_unrelated_outputs() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let store = Outputs::default();
        for name in ["unchanged", "edited", "other", "added"] {
            let path = root.join(name);
            fs::create_dir(&path).unwrap();
            fs::write(path.join("app"), b"data").unwrap();
            store
                .record(if name == "other" { "b" } else { "a" }, path)
                .unwrap();
        }
        let mut report = json!({});
        store
            .usage(Some("a"), &mut report, false, &Value::Null)
            .unwrap();
        assert_eq!(report["outputs"], 12);
        let old = report["snapshot"].clone();
        fs::write(root.join("edited/app"), b"changed").unwrap();
        fs::write(root.join("added/note"), b"keep").unwrap();
        assert!(store.usage(Some("a"), &mut report, true, &old).is_err());
        assert!(!store.may_record("a", &root.join("edited")));
        store
            .usage(Some("a"), &mut report, false, &Value::Null)
            .unwrap();
        let token = report["snapshot"].clone();
        store.usage(Some("a"), &mut report, true, &token).unwrap();
        assert_eq!(report["cleared"], 4);
        assert_eq!(report["protected"], 2);
        assert!(!root.join("unchanged").exists());
        for path in ["edited/app", "other/app", "added/note"] {
            assert!(root.join(path).exists())
        }
    }
}
