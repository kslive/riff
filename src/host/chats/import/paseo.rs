//! Paseo keeps the provider handle in an agent card. A card cannot
//! nominate a file to read. Resolve UUIDs only in local provider stores.
use super::{label, owner_file, text, uuid, Conversation};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;

pub(super) fn index(home: &Path) -> Result<Vec<Conversation>> {
    let dir = home.join(".paseo/agents");
    ensure!(
        !home.join(".paseo").is_symlink() && !dir.is_symlink(),
        "Invalid Paseo directory"
    );
    let mut list = Vec::new();
    let mut paths = Vec::new();
    for file in dir
        .read_dir()
        .context("No local Paseo agent store on this Mac")?
    {
        let file = file?;
        if file.file_type()?.is_dir() {
            for entry in file.path().read_dir()? {
                paths.push(entry?.path());
                ensure!(paths.len() <= 10_000, "Too many Paseo entries");
            }
        } else {
            paths.push(file.path());
            ensure!(paths.len() <= 10_000, "Too many Paseo entries");
        }
    }
    for file in paths {
        let Some(id) = file
            .file_stem()
            .and_then(|v| v.to_str())
            .filter(|v| uuid(v))
        else {
            continue;
        };
        if file.extension().is_none_or(|v| v != "json") {
            continue;
        }
        let Some(path) = file.strip_prefix(home)?.to_str() else {
            continue;
        };
        let Some(card) = owner_file(home, path, false, 1024 * 1024) else {
            continue;
        };
        let Ok(v) = serde_json::from_reader::<_, Value>(card.take(1024 * 1024)) else {
            continue;
        };
        if v["id"] != id || v["internal"] == true {
            continue;
        }
        let stored = &v["persistence"];
        let runtime = &v["runtimeInfo"];
        let provider = text(&v, "provider");
        if stored["provider"].as_str().is_some_and(|p| p != provider) {
            continue;
        }
        let native = [
            text(stored, "sessionId"),
            text(runtime, "sessionId"),
            text(stored, "nativeHandle"),
        ]
        .into_iter()
        .find(|id| uuid(id))
        .unwrap_or_default();
        let config = &v["config"];
        let model = runtime.get("model").or_else(|| config.get("model"));
        let effort = runtime
            .get("thinkingOptionId")
            .or_else(|| config.get("thinkingOptionId"));
        list.push(Conversation {
            id: id.into(),
            title: label(text(&v, "title")),
            provider: label(provider),
            native: native.into(),
            cwd: text(&v, "cwd").into(),
            settings: json!({"model":model,"effort":effort}),
            open: v["archivedAt"].is_null(),
            busy: matches!(text(&v, "lastStatus"), "running" | "working" | "streaming"),
            updated: label(text(&v, "updatedAt")),
            ..Default::default()
        });
    }
    Ok(list)
}
