//! Only a published snapshot is readable. A client cannot supply a path.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Component, Path};

fn format(ext: &str) -> Option<&'static str> {
    match ext {
        "txt" | "md" => Some("text"),
        "png" => Some("image/png"),
        "webp" => Some("image/webp"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        _ => None,
    }
}
fn blob(dir: &Path, run: &str, id: &str) -> Result<std::path::PathBuf> {
    ensure!(
        super::journal::id(run) && super::journal::id(id),
        "invalid attachment id"
    );
    Ok(dir.join(format!("snapshot-{}-{}-{id}", run.len(), run)))
}
pub fn publish(dir: &Path, run: &str, id: &str, project: &Path, file: &Path) -> Result<String> {
    ensure!(
        !file.is_absolute()
            && file
                .components()
                .all(|v| matches!(v,Component::Normal(c) if !c.to_string_lossy().starts_with('.'))),
        "use a relative project file"
    );
    let target = project.join(file).canonicalize()?;
    ensure!(
        target.starts_with(project.canonicalize()?) && target.is_file(),
        "outside the project"
    );
    let name = file
        .file_name()
        .and_then(|v| v.to_str())
        .context("missing file name")?;
    let ext = file
        .extension()
        .and_then(|v| v.to_str())
        .context("missing extension")?;
    let mime = format(ext).context("publish md, txt, png, webp or jpeg")?;
    let mut data = Vec::new();
    std::fs::File::open(target)?
        .take(1_500_001)
        .read_to_end(&mut data)?;
    ensure!(data.len() <= 1_500_000, "preview exceeds 1.5 MB");
    if mime == "text" {
        std::str::from_utf8(&data)?;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&data)?;
    tmp.persist(blob(dir, run, id)?)?;
    Ok(name.to_string())
}
pub fn preview(dir: &Path, run: &str, id: &str) -> Result<Value> {
    let state = super::journal::load(dir)?
        .into_iter()
        .find(|r| r.id == run)
        .context("no run")?;
    let event = state
        .events
        .iter()
        .find(|e| e["type"] == "deliverable.add" && e["id"] == id)
        .context("no such result")?;
    let filename = event["path"].as_str().context("missing preview")?;
    let ext = Path::new(filename)
        .extension()
        .and_then(|s| s.to_str())
        .context("invalid preview")?;
    let target = blob(dir, run, id)?;
    ensure!(
        target.symlink_metadata()?.file_type().is_file(),
        "missing snapshot"
    );
    let mut bytes = Vec::new();
    std::fs::File::open(target)?
        .take(1_500_001)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 1_500_000, "preview too large");
    match format(ext) {
        Some("text") => {
            let text = std::str::from_utf8(&bytes)?;
            Ok(
                json!({"kind":"text","text":text.chars().take(100_000).collect::<String>(),"markdown":ext=="md","truncated":text.chars().count()>100_000}),
            )
        }
        Some(mime) => Ok(
            json!({"kind":"image","dataUrl":format!("data:{mime};base64,{}",STANDARD.encode(bytes))}),
        ),
        None => bail!("unsupported preview"),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stay_in_project() {
        let root = tempfile::tempdir().unwrap();
        let nested = root.path().join("files");
        std::fs::create_dir(&nested).unwrap();
        std::fs::write(root.path().join("private.txt"), "not a result").unwrap();
        std::os::unix::fs::symlink(root.path().join("private.txt"), nested.join("link.txt"))
            .unwrap();
        for name in ["link.txt", "../private.txt", ".hidden.txt"] {
            assert!(publish(root.path(), "run", "D1", &nested, Path::new(name)).is_err())
        }
        assert!(preview(root.path(), "other", "D1").is_err());
    }
}
