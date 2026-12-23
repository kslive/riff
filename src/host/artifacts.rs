//! Only a published snapshot is readable. A client cannot supply a path.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path};

const MAX_FILE: u64 = 128 * 1024 * 1024;
const PART: u64 = 384 * 1024;
fn format(ext: &str) -> Option<&'static str> {
    Some(match ext.to_ascii_lowercase().as_str() {
        "txt" | "md" | "rs" | "toml" | "js" | "css" | "tsx" | "ts" | "py" | "java" | "diff"
        | "swift" | "kt" | "csv" | "tsv" | "log" | "xml" | "yaml" | "yml" | "markdown" | "jsx"
        | "c" | "cpp" | "h" | "hpp" | "go" | "sql" | "rb" | "jsonl" | "patch" | "ini" | "mjs"
        | "vue" | "svelte" | "dart" => "text/plain",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "pdf" => "application/pdf",
        "zip" | "tar" | "gz" | "apk" | "xlsx" | "docx" | "pptx" | "pages" | "numbers" | "svg" => {
            "application/octet-stream"
        }
        _ => return None,
    })
}
pub fn kind(name: &str) -> &'static str {
    let ext = Path::new(name)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("");
    match format(ext) {
        Some("text/plain") => "report",
        Some(mime) if mime.starts_with("image/") => "screenshot",
        _ => "file",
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
    let root = project.canonicalize()?;
    let mut target = root.clone();
    for component in file.components() {
        target.push(component);
        ensure!(
            !target.symlink_metadata()?.file_type().is_symlink(),
            "cannot publish symlink"
        );
    }
    let source = target.canonicalize()?;
    ensure!(
        source.starts_with(root) && source.is_file(),
        "outside the project"
    );
    let name = file
        .file_name()
        .and_then(|v| v.to_str())
        .context("missing file name")?;
    ensure!(
        name.len() <= 224
            && !name.contains(['\\', ':'])
            && !name.chars().any(|ch| ch.is_control()
                || matches!(ch,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')),
        "invalid result name"
    );
    let ext = file
        .extension()
        .and_then(|v| v.to_str())
        .context("missing extension")?;
    format(ext).context("unsupported file type")?;
    let mut file = std::fs::File::open(source)?;
    let len = file.metadata()?.len();
    ensure!(len <= MAX_FILE, "result exceeds 128 MiB");
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    let n = std::io::copy(
        &mut std::io::Read::by_ref(&mut file).take(MAX_FILE + 1),
        &mut tmp,
    )?;
    ensure!(n == len, "result changed during copy");
    tmp.as_file_mut().sync_data()?;
    tmp.persist(blob(dir, run, id)?)?;
    Ok(name.into())
}
// Reopen this plan's immutable copies once before completion. A repaired
// copy under the same name can supersede an unavailable older snapshot.
pub(super) fn verify_current(dir: &Path, run: &super::journal::Run) -> Result<()> {
    let mut seen = std::collections::BTreeSet::new();
    for e in run
        .events
        .iter()
        .rev()
        .filter(|e| e["type"] == "deliverable.add")
    {
        let id = e["id"].as_str().context("invalid result id")?;
        if id.trim_start_matches('D').parse::<u64>()? <= run.carried {
            continue;
        }
        if !seen.insert(e["path"].as_str().context("invalid file name")?) {
            continue;
        }
        let p = blob(dir, &run.id, id)?;
        ensure!(
            p.symlink_metadata().is_ok_and(|m| m.file_type().is_file())
                && std::fs::File::open(&p).is_ok(),
            "Result {id} unavailable. Attach a verified replacement before finishing"
        );
    }
    Ok(())
}

fn snapshot(dir: &Path, run: &str, id: &str) -> Result<(String, &'static str, std::fs::File)> {
    let state = super::journal::load(dir)?
        .into_iter()
        .find(|r| r.id == run)
        .context("no run")?;
    let event = state
        .events
        .iter()
        .find(|e| e["type"] == "deliverable.add" && e["id"] == id)
        .context("no such result")?;
    let name = event["path"].as_str().context("missing result name")?;
    let ext = Path::new(name)
        .extension()
        .and_then(|v| v.to_str())
        .context("invalid result name")?;
    let mime = format(ext).context("unsupported result")?;
    let file = blob(dir, run, id)?;
    ensure!(
        file.symlink_metadata()?.file_type().is_file(),
        "missing snapshot"
    );
    Ok((name.into(), mime, std::fs::File::open(file)?))
}
/// Return a bounded, seekable part of an immutable publication, never an arbitrary path.
pub fn read_part(dir: &Path, req: &Value) -> Result<Value> {
    let id = req["ref"].as_str().context("missing result")?;
    let run = req["id"].as_str().context("missing run")?;
    let (name, mime, mut file) = snapshot(dir, run, id)?;
    let size = file.metadata()?.len();
    let offset = req["offset"].as_u64().context("missing offset")?;
    ensure!(
        size <= MAX_FILE && (offset < size || offset == 0),
        "offset outside result"
    );
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = vec![0; PART.min(size - offset) as usize];
    file.read_exact(&mut bytes)?;
    Ok(json!({"offset":offset,"size":size,"name":name,"mime":mime,"body":STANDARD.encode(bytes)}))
}
pub fn preview(dir: &Path, run: &str, id: &str) -> Result<Value> {
    let (name, mime, file) = snapshot(dir, run, id)?;
    let mut bytes = Vec::new();
    if mime.starts_with("text/") || mime == "application/json" {
        file.take(400_001).read_to_end(&mut bytes)?;
        let text = String::from_utf8_lossy(&bytes);
        return Ok(
            json!({"kind":"text","text":text.chars().take(100_000).collect::<String>(),"markdown":matches!(name.to_ascii_lowercase().rsplit('.').next(),Some("md"|"markdown")),"truncated":text.chars().count()>100_000}),
        );
    }
    if mime.starts_with("image/") {
        file.take(1_500_001).read_to_end(&mut bytes)?;
        ensure!(bytes.len() <= 1_500_000, "open the full result");
        return Ok(
            json!({"kind":"image","dataUrl":format!("data:{mime};base64,{}",STANDARD.encode(bytes))}),
        );
    }
    bail!("open this result in a chat tab")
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
