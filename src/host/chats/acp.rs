use super::{codex::UserFailure, Acp};
use crate::host::workspace::Attachments;
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::Duration;

// OMP offers Default and Plan, and asks the ACP client about individual tools.
// The caller checks the owner-selected turn policy. rpc only selects allow_once
// for this session. Unclassified requests and interactive questions stay manual.
pub(super) fn workspace_action(kind: &str) -> bool {
    matches!(
        kind,
        "read" | "edit" | "delete" | "move" | "search" | "execute" | "fetch"
    )
}

fn mode(options: &Value) -> Option<&Value> {
    options
        .as_array()?
        .iter()
        .find(|c| c["category"] == "mode" && c["id"] == "mode")
}

impl Acp {
    pub(super) fn kimi_mode(&mut self, permission: &str) -> Result<()> {
        const FAILED: UserFailure =
            UserFailure("Kimi не подтвердил режим доступа. Обнови Kimi или выбери «Спрашивать».");
        let wanted = match permission {
            "full-access" => "auto",
            "auto" => "yolo",
            _ => "default",
        };
        let Some(setting) = mode(&self.config["configOptions"]) else {
            // Older versions without selectable modes can still ask normally.
            let current = &self.config["modes"]["currentModeId"];
            return (wanted == "default" && (current.is_null() || current == "default"))
                .then_some(())
                .context(FAILED);
        };
        if wanted == "default" && setting["currentValue"] == wanted {
            return Ok(());
        }
        let choices = setting["options"].as_array().context(FAILED)?;
        for value in ["default", wanted] {
            choices
                .iter()
                .find(|v| v["value"] == value)
                .context(FAILED)?;
        }
        let reply = self
            .client
            .call(
                "session/set_config_option",
                json!({"sessionId": self.id, "configId": "mode", "value": wanted}),
                Duration::from_secs(15),
            )
            .context(FAILED)?;
        mode(&reply["configOptions"])
            .filter(|s| s["currentValue"] == wanted)
            .context(FAILED)?;
        self.config["configOptions"] = reply["configOptions"].clone();
        Ok(())
    }
}

pub(super) fn content(
    text: String,
    files: &Attachments,
    supports_images: bool,
) -> Result<Vec<Value>> {
    let mut parts = vec![json!({"type":"text","text":text})];
    if supports_images {
        let mut remaining = crate::host::workspace::INLINE_IMAGES;
        for path in files.images() {
            let bytes = std::fs::read(path)?;
            // Project references can exceed the inline budget. Their paths
            // remain in the text, as for agents without vision support.
            if bytes.len() > remaining {
                continue;
            }
            ensure!(!bytes.is_empty(), "Пустое изображение");
            remaining -= bytes.len();
            let mime = match path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str()
            {
                "png" => "image/png",
                "webp" => "image/webp",
                _ => "image/jpeg",
            };
            parts.push(json!({"type":"image","mimeType":mime,"data":STANDARD.encode(bytes)}));
        }
    }
    Ok(parts)
}
