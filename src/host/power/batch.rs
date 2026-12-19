//! Resolve paths beneath the conversation project using directory handles.
//! Workers receive a single prepared unit. The input map stays on this Mac.
use super::recipe::{digest, Kind, RAW_LIMIT};
use anyhow::{ensure, Context, Result};
use rustix::fs::{open, openat, Mode, OFlags};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeSet;
use std::fs::File;
use std::io::{Read, Write};
use std::os::unix::fs::MetadataExt;
use std::path::Path;

pub(super) const MAX_UNITS: usize = 4096;
const MAX_BATCH: u64 = 2 << 30;
const READ: OFlags = OFlags::RDONLY
    .union(OFlags::NOFOLLOW)
    .union(OFlags::NONBLOCK)
    .union(OFlags::CLOEXEC);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Input {
    pub kind: Kind,
    #[serde(default)]
    pub files: Option<Vec<String>>,
    #[serde(default)]
    pub manifest: Option<String>,
    #[serde(default)]
    pub tasks: Option<Vec<String>>,
}

pub(super) fn read(root: &File, name: &str, ext: &str, limit: usize) -> Result<Vec<u8>> {
    ensure!(
        name.len() <= 640
            && !name.chars().any(|c| c.is_control() || c == '\\')
            && Path::new(name).extension().is_some_and(|s| s == ext),
        "path"
    );
    let mut parts = name.split('/').peekable();
    let mut current = root.try_clone()?;
    while let Some(part) = parts.next() {
        ensure!(
            !part.is_empty() && !part.starts_with('.') && part.len() <= 255,
            "path"
        );
        let flags = if parts.peek().is_some() {
            READ | OFlags::DIRECTORY
        } else {
            READ
        };
        current = openat(&current, part, flags, Mode::empty())
            .context("path")?
            .into();
    }
    let metadata = current.metadata()?;
    ensure!(metadata.is_file() && metadata.nlink() == 1, "path");
    ensure!(metadata.len() > 0 && metadata.len() <= limit as u64, "size");
    let mut data = Vec::with_capacity(metadata.len() as usize);
    current.take(limit as u64 + 1).read_to_end(&mut data)?;
    ensure!(data.len() as u64 == metadata.len(), "changed");
    Ok(data)
}

struct Unit {
    name: String,
    hash: String,
    output_hash: std::sync::OnceLock<String>,
}

pub(super) struct Batch {
    root: File,
    scratch: tempfile::TempDir,
    target: File,
    units: Vec<Unit>,
    pub kind: Kind,
    pub bytes: u64,
}

impl Batch {
    pub fn snapshot(root: &Path, input: Input, alive: impl Fn() -> bool) -> Result<Self> {
        let handle: File = open(root, READ | OFlags::DIRECTORY, Mode::empty())
            .context("path")?
            .into();
        let kind = input.kind;
        let names = match (input.files, input.manifest) {
            (Some(files), None) => files,
            (None, Some(name)) => serde_json::from_slice(&read(&handle, &name, "json", 2 << 20)?)
                .context("manifest")?,
            _ => anyhow::bail!("manifest"),
        };
        ensure!((2..=MAX_UNITS).contains(&names.len()), "count");
        let mut unique = BTreeSet::new();
        let mut units = Vec::new();
        let mut bytes = 0;
        for name in names {
            ensure!(alive(), "cancelled");
            ensure!(unique.insert(name.to_lowercase()), "duplicate");
            let raw = kind.prepare(read(&handle, &name, kind.extension(), RAW_LIMIT)?)?;
            bytes += raw.len() as u64;
            ensure!(bytes <= MAX_BATCH, "size");
            units.push(Unit {
                name,
                hash: digest(&raw),
                output_hash: Default::default(),
            });
        }
        ensure!(fs2::available_space(root)? >= (512 << 20) + bytes, "disk");
        let scratch = tempfile::Builder::new()
            .prefix(".riff-power-")
            .tempdir_in(root)?;
        let target = open(scratch.path(), READ | OFlags::DIRECTORY, Mode::empty())?.into();
        Ok(Self {
            root: handle,
            scratch,
            target,
            units,
            kind,
            bytes,
        })
    }
    pub fn len(&self) -> usize {
        self.units.len()
    }
    pub fn get(&self, i: usize) -> Result<Vec<u8>> {
        let u = self.units.get(i).context("index")?;
        let raw =
            self.kind
                .prepare(read(&self.root, &u.name, self.kind.extension(), RAW_LIMIT)?)?;
        ensure!(digest(&raw) == u.hash, "changed");
        Ok(raw)
    }
    pub fn hash(&self, i: usize) -> &str {
        &self.units[i].hash
    }
    fn output(&self, i: usize) -> String {
        format!("{:04}.{}", i + 1, self.kind.output())
    }
    fn create(&self, name: &str, bytes: &[u8]) -> Result<()> {
        let flags =
            OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let mut file: File = openat(&self.target, name, flags, Mode::RUSR | Mode::WUSR)
            .context("write")?
            .into();
        file.write_all(bytes).context("write")?;
        Ok(())
    }
    pub fn store(&self, i: usize, bytes: &[u8]) -> Result<()> {
        ensure!(i < self.len(), "index");
        self.create(&self.output(i), bytes)?;
        self.units[i]
            .output_hash
            .set(digest(bytes))
            .map_err(|_| anyhow::anyhow!("duplicate"))
    }
    pub fn publish(&self, id: &str, alive: impl Fn() -> bool) -> Result<String> {
        let mut index = Vec::new();
        for (i, u) in self.units.iter().enumerate() {
            ensure!(alive(), "cancelled");
            self.get(i)?;
            let out = self.output(i);
            let bytes = read(&self.target, &out, self.kind.output(), RAW_LIMIT)?;
            let verified = u.output_hash.get().context("integrity")?;
            ensure!(*verified == digest(&bytes), "integrity");
            index.push(
                json!({"input":u.name,"preparedSha256":u.hash,"file":out,"outputSha256":verified}),
            );
        }
        self.create(
            "index.json",
            &serde_json::to_vec_pretty(&json!({"version":1,"kind":self.kind,"units":index}))?,
        )?;
        let dir = format!("riff-power-{id}");
        let tmp = self.scratch.path().file_name().context("write")?;
        ensure!(alive(), "cancelled");
        #[cfg(any(target_vendor = "apple", target_os = "linux"))]
        rustix::fs::renameat_with(
            &self.root,
            tmp,
            &self.root,
            dir.as_str(),
            rustix::fs::RenameFlags::NOREPLACE,
        )
        .context("write")?;
        #[cfg(not(any(target_vendor = "apple", target_os = "linux")))]
        anyhow::bail!("unsupported");
        Ok(format!("{dir}/index.json"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};
    fn files(a: &str, b: &str) -> Input {
        Input {
            kind: Kind::C,
            tasks: None,
            files: Some(vec![a.into(), b.into()]),
            manifest: None,
        }
    }
    #[test]
    fn refuses_escapes_duplicates_mutation_and_partial_results() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("project");
        fs::create_dir(&root).unwrap();
        for f in ["a.i", "b.i", ".hidden.i"] {
            fs::write(root.join(f), "int a;").unwrap()
        }
        fs::write(tmp.path().join("outside.i"), "int x;").unwrap();
        symlink(tmp.path(), root.join("link")).unwrap();
        symlink(root.join("a.i"), root.join("alias.i")).unwrap();
        for f in [
            "../outside.i",
            "link/outside.i",
            "alias.i",
            "./a.i",
            "/a.i",
            "b.i",
            ".hidden.i",
            "a.h",
        ] {
            assert!(Batch::snapshot(&root, files(f, "b.i"), || true).is_err());
        }
        let b = Batch::snapshot(&root, files("a.i", "b.i"), || true).unwrap();
        b.store(0, b"result").unwrap();
        assert!(b.store(0, b"another").is_err());
        assert!(b.publish("unique", || true).is_err());
        b.store(1, b"second").unwrap();
        fs::write(root.join("a.i"), "int b;").unwrap();
        assert!(b.get(0).is_err());
        assert!(b.publish("unique", || true).is_err());
        assert!(!root.join("riff-power-unique").exists());
    }
}
