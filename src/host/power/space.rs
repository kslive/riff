//! Managed scratch, cache and optional tools. Direct peers may inspect or
//! clear only their own namespace. QR owner controls and the local service
//! socket may manage all namespaces. Never accept a path over this API.
use super::{recipe::digest, Helper};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::{DirBuilderExt, MetadataExt};
use std::path::{Path, PathBuf};

const KINDS: [&str; 3] = ["work", "cache", "tools"];
fn token(key: &str) -> String {
    digest(key.as_bytes())
        .replace('/', "_")
        .replace('+', "-")
        .trim_end_matches('=')
        .to_string()
}
fn name(s: &str) -> bool {
    s.len() == 43
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}
fn private(path: &Path) -> Result<()> {
    let m = path.symlink_metadata().context("disk")?;
    ensure!(
        m.is_dir() && m.uid() == rustix::process::getuid().as_raw() && m.mode() & 0o077 == 0,
        "private"
    );
    Ok(())
}
fn make(path: &Path) -> Result<()> {
    if let Err(e) = fs::DirBuilder::new().mode(0o700).create(path) {
        ensure!(e.kind() == std::io::ErrorKind::AlreadyExists, "disk")
    }
    private(path)
}

#[derive(Default, Clone)]
pub(in crate::host) struct Space {
    pub(in crate::host) outputs: super::outputs::Outputs,
    root: PathBuf,
}
pub(super) struct Dirs {
    pub outputs: super::outputs::Outputs,
    pub owner: String,
    pub work: PathBuf,
    pub cache: PathBuf,
    pub tools: PathBuf,
}
impl Dirs {
    pub fn check(&self, create: bool) -> Result<()> {
        for area in [&self.work, &self.cache, &self.tools] {
            let mut chain = area.ancestors().take(4).collect::<Vec<_>>();
            ensure!(chain.len() == 4, "disk");
            while let Some(p) = chain.pop() {
                if create {
                    make(p)?
                } else if p.try_exists()? {
                    private(p)?
                }
            }
        }
        Ok(())
    }
}
impl Space {
    pub fn at(state: &Path) -> Self {
        Self {
            root: state.join(".riff-compute-v1"),
            outputs: Default::default(),
        }
    }
    fn namespace(&self, owner: &str) -> PathBuf {
        self.root.join(token(owner))
    }
    pub(super) fn for_project(&self, owner: &str, hash: &str) -> Result<Dirs> {
        ensure!(self.root.is_absolute(), "disk");
        let ns = self.namespace(owner);
        let area = |kind: &str| ns.join(kind).join(token(hash));
        let dirs = Dirs {
            owner: owner.to_owned(),
            outputs: self.outputs.clone(),
            work: area("work"),
            cache: area("cache"),
            tools: area("tools"),
        };
        dirs.check(false)?;
        Ok(dirs)
    }
    fn namespaces(&self, owner: Option<&str>) -> Result<Vec<PathBuf>> {
        ensure!(self.root.is_absolute(), "disk");
        if !self.root.try_exists()? {
            return Ok(Vec::new());
        }
        private(&self.root)?;
        if let Some(owner) = owner {
            return Ok(vec![self.namespace(owner)]);
        }
        let mut out = Vec::new();
        for entry in self.root.read_dir()? {
            let entry = entry?;
            if name(&entry.file_name().to_string_lossy()) {
                out.push(entry.path())
            }
        }
        Ok(out)
    }
    fn measure(&self, owner: Option<&str>, clear: Option<&str>) -> Result<Value> {
        ensure!(clear.is_none_or(|v| KINDS.contains(&v)), "kind");
        let mut out = json!({"work":0,"cache":0,"tools":0,"cleared":0});
        let mut budget = 500_000;
        for ns in self.namespaces(owner)? {
            if !ns.try_exists()? {
                continue;
            }
            private(&ns)?;
            for kind in KINDS {
                let base = ns.join(kind);
                if !base.try_exists()? {
                    continue;
                }
                private(&base)?;
                let dev = base.symlink_metadata()?.dev();
                for entry in base.read_dir()? {
                    let entry = entry?;
                    if !name(&entry.file_name().to_string_lossy()) {
                        continue;
                    }
                    let dir = entry.path();
                    private(&dir)?;
                    let bytes = size(&dir, dev, &mut budget, 0)?;
                    let field = if clear == Some(kind) {
                        // remove_dir_all does not follow nested links. All ancestors
                        // are owner-private and all project work is excluded here.
                        fs::remove_dir_all(&dir).context("disk")?;
                        "cleared"
                    } else {
                        kind
                    };
                    out[field] = json!(out[field].as_u64().unwrap_or(0).saturating_add(bytes));
                }
            }
        }
        Ok(out)
    }
}
fn size(p: &Path, dev: u64, budget: &mut usize, depth: u16) -> Result<u64> {
    ensure!(depth <= 128 && *budget > 0, "size");
    *budget -= 1;
    let m = p.symlink_metadata()?;
    ensure!(m.dev() == dev, "path");
    if !m.is_dir() {
        return Ok(if m.is_file() && m.nlink() == 1 {
            m.len()
        } else {
            0
        });
    }
    let mut total = 0u64;
    for entry in p.read_dir()? {
        total = total.saturating_add(size(&entry?.path(), dev, budget, depth + 1)?);
    }
    Ok(total)
}

impl Helper {
    pub(in crate::host) fn storage(&self, owner: Option<&str>, request: &Value) -> Result<Value> {
        let clear = match request["action"].as_str() {
            Some("inspect") => None,
            Some("clear") => Some(request["kind"].as_str().context("kind")?),
            _ => anyhow::bail!("unsupported"),
        };
        self.while_idle(|| {
            let mut result = self
                .space
                .measure(owner, clear.filter(|k| *k != "outputs"))?;
            self.space.outputs.usage(
                owner,
                &mut result,
                clear == Some("outputs"),
                &request["snapshot"],
            )?;
            Ok(result)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_managed_private_directories_can_be_removed() {
        let state = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let store = Space::at(state.path());
        let a = store.for_project("first", "alpha").unwrap();
        let b = store.for_project("second", "beta").unwrap();
        a.check(true).unwrap();
        b.check(true).unwrap();
        fs::write(a.work.join("scratch"), b"orphan").unwrap();
        fs::write(b.work.join("scratch"), b"keep").unwrap();
        fs::write(other.path().join("important"), b"data").unwrap();
        std::os::unix::fs::symlink(other.path(), a.work.join("nested")).unwrap();
        assert_eq!(
            store.measure(Some("first"), Some("work")).unwrap()["cleared"],
            6
        );
        assert!(other.path().join("important").is_file());
        assert_eq!(store.measure(None, None).unwrap()["work"], 4);
        std::os::unix::fs::symlink(other.path(), &a.work).unwrap();
        assert!(store.measure(Some("first"), Some("work")).is_err());
        assert!(other.path().join("important").is_file());
    }
}
