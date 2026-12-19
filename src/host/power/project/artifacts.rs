//! Outputs are inert files, never executed or unpacked by the coordinator.
//! Keep one snapshot per lane, with bounded frames tied to the live lease.
use super::{beneath, relative, runner, Task};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::process::Command;
use std::time::{Instant, SystemTime};

pub(in crate::host::power) const CHUNK: u64 = 512 << 10;
pub(in crate::host::power) const MAX_BYTES: u64 = 512 << 20;

#[derive(Default)]
pub(in crate::host::power) struct Product {
    file: Option<File>,
    pub bytes: u64,
    hash: String,
    archive: bool,
}
impl Product {
    pub fn summary(&self) -> Value {
        json!({"bytes":self.bytes,"hash":self.hash,"archive":self.archive})
    }
    pub fn part(&self, offset: u64) -> Result<String> {
        ensure!(offset < self.bytes && offset.is_multiple_of(CHUNK), "size");
        let mut data = vec![0; (self.bytes - offset).min(CHUNK) as usize];
        self.file
            .as_ref()
            .context("artifact")?
            .read_exact_at(&mut data, offset)
            .context("artifact")?;
        Ok(B64.encode(data))
    }
}
fn allowed(path: &str) -> bool {
    relative(path)
        && !path.to_ascii_lowercase().split('/').any(|p| {
            matches!(
                p,
                "credentials"
                    | "secrets"
                    | "id_rsa"
                    | "id_ed25519"
                    | "local.properties"
                    | "key.properties"
                    | "gradle.properties"
            ) || [
                "pem",
                "key",
                "p12",
                "pfx",
                "mobileprovision",
                "keystore",
                "jks",
                "env",
                "xcconfig",
                "provisionprofile",
                "cer",
            ]
            .contains(&p.rsplit('.').next().unwrap_or(""))
        })
}

#[derive(Default)]
struct Tree {
    count: usize,
    bytes: u64,
    fresh: bool,
}
impl Tree {
    fn inspect(
        &mut self,
        root: &Path,
        path: &Path,
        start: SystemTime,
        live: &impl Fn() -> bool,
    ) -> Result<()> {
        ensure!(live(), "cancelled");
        let relative = path.strip_prefix(root)?.to_str().context("path")?;
        ensure!(
            allowed(relative) && relative.split('/').count() <= 48,
            "private"
        );
        self.count += 1;
        ensure!(self.count <= 16384, "size");
        let m = path.symlink_metadata().context("artifact")?;
        if m.is_dir() {
            for entry in path.read_dir().context("artifact")? {
                self.inspect(root, &entry?.path(), start, live)?;
            }
        } else {
            ensure!(m.is_file() && m.nlink() == 1, "path");
            self.bytes = self.bytes.checked_add(m.len()).context("size")?;
            ensure!(self.bytes <= MAX_BYTES, "size");
            self.fresh |= m.modified().is_ok_and(|mtime| mtime >= start);
        }
        Ok(())
    }
}

pub(super) fn collect(
    task: &Task,
    dir: &Path,
    scratch: &Path,
    start: SystemTime,
    live: &impl Fn() -> bool,
    deadline: Instant,
) -> Result<Product> {
    let Some(name) = task.artifact.as_deref() else {
        return Ok(Product::default());
    };
    let (root, name) = if let Some(rel) = name.strip_prefix("result/") {
        (scratch, rel)
    } else {
        (dir, name)
    };
    ensure!(allowed(name), "private");
    let path = beneath(root, name).context("artifact")?;
    let mut tree = Tree::default();
    tree.inspect(root, &path, start, live)?;
    ensure!(tree.bytes > 0 && tree.fresh, "artifact");
    let archive = path.is_dir();
    let tmp = tempfile::tempdir().context("disk")?;
    let file = if archive {
        let zip = tmp.path().join("product.zip");
        let mut cmd = Command::new("/usr/bin/zip");
        cmd.env_clear()
            .current_dir(path.parent().context("path")?)
            .args(["-q", "-X", "-r", "-y"])
            .arg(&zip)
            .arg(path.file_name().context("path")?);
        runner::execute(&mut cmd, live, deadline).context("artifact")?;
        zip
    } else {
        path
    };
    let mut input = OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(&file)
        .context("artifact")?;
    let meta = input.metadata()?;
    ensure!(
        meta.is_file() && meta.nlink() == 1 && (1..=MAX_BYTES).contains(&meta.len()),
        "artifact"
    );
    let mut snapshot = tempfile::tempfile().context("disk")?;
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut buf = vec![0; CHUNK as usize];
    loop {
        ensure!(live(), "cancelled");
        ensure!(Instant::now() < deadline, "timeout");
        let n = input.read(&mut buf).context("artifact")?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        ensure!(bytes <= meta.len(), "changed");
        hash.update(&buf[..n]);
        snapshot.write_all(&buf[..n]).context("disk")?;
    }
    ensure!(
        bytes == meta.len() && input.metadata()?.modified()? == meta.modified()?,
        "changed"
    );
    Ok(Product {
        file: Some(snapshot),
        bytes,
        hash: B64.encode(hash.finalize()),
        archive,
    })
}
