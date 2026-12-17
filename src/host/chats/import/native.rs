//! Use only a known provider's local history. Ignore tool calls, results,
//! system instructions, private reasoning and raw provider configuration.
use super::{owner_file, text, uuid, Branch, Conversation, Profile, Transcript};
use anyhow::{ensure, Context, Result};
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

fn locate(dir: &Path, id: &str, depth: u8, budget: &mut usize) -> Option<PathBuf> {
    if dir.is_symlink() || *budget == 0 {
        return None;
    }
    for entry in dir.read_dir().ok()?.flatten() {
        *budget = budget.checked_sub(1)?;
        let kind = entry.file_type().ok()?;
        let path = entry.path();
        if kind.is_dir() && depth > 0 {
            if let Some(p) = locate(&path, id, depth - 1, budget) {
                return Some(p);
            }
        } else if kind.is_file()
            && path.extension().is_some_and(|s| s == "jsonl")
            && path
                .file_stem()
                .and_then(|v| v.to_str())
                .is_some_and(|s| s.ends_with(id))
        {
            return Some(path);
        }
    }
    None
}

fn store(home: &Path, p: &Profile) -> Option<(PathBuf, &'static str, u8)> {
    let (var, folder, logs, depth) = match p.adapter()? {
        "codex" => ("CODEX_HOME", ".codex", "sessions", 3),
        "claude" => ("CLAUDE_CONFIG_DIR", ".claude", "projects", 1),
        "omp" => ("OMP_HOME", ".omp", "agent/sessions", 1),
        _ => return None,
    };
    let base = p
        .command_line()
        .iter()
        .find_map(|s| s.strip_prefix(&format!("{var}=")).map(PathBuf::from))
        .or_else(|| std::env::var_os(var).map(Into::into))
        .unwrap_or_else(|| home.join(folder));
    (base.starts_with(home) && !base.is_symlink()).then_some((base, logs, depth))
}

fn find(home: &Path, p: &Profile, id: &str, account: Option<&Path>) -> Option<File> {
    if !uuid(id) {
        return None;
    }
    let (root, logs, depth) = store(home, p)?;
    if account.is_some_and(|a| a != root) {
        return None;
    }
    let path = locate(&root.join(logs), id, depth, &mut 50_000)?;
    owner_file(
        &root,
        path.strip_prefix(&root).ok()?.to_str()?,
        false,
        4 << 30,
    )
}

fn stamp(file: &File, id: &str) -> Option<Branch> {
    let meta = file.metadata().ok()?;
    Some(Branch {
        id: id.into(),
        size: meta.len(),
        modified: meta.modified().ok()?,
    })
}

impl Branch {
    pub(in crate::host::chats) fn unchanged(&self, p: &Profile) -> bool {
        std::env::var_os("HOME")
            .and_then(|home| find(Path::new(&home), p, &self.id, None))
            .and_then(|file| stamp(&file, &self.id))
            .is_some_and(|now| now.size == self.size && now.modified == self.modified)
    }
}

fn body(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.into();
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|b| {
            matches!(
                text(b, "type"),
                "text" | "Text" | "input_text" | "output_text"
            )
        })
        .filter_map(|b| b["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

fn codex(v: &Value, out: &mut Transcript, legacy: &mut Transcript) -> Result<()> {
    if v["type"] != "event_msg" {
        return Ok(());
    }
    let p = &v["payload"];
    match text(p, "type") {
        "item_completed" => {
            let item = &p["item"];
            let role = match text(item, "type") {
                "UserMessage" | "userMessage" => "user",
                "AgentMessage" | "agentMessage" => "assistant",
                _ => return Ok(()),
            };
            out.push(role, body(&item["content"]))
        }
        // Some versions emit both forms. Never double the visible dialogue.
        "user_message" => legacy.push("user", text(p, "message").into()),
        "agent_message" => legacy.push("assistant", text(p, "message").into()),
        _ => Ok(()),
    }
}

pub(super) fn read(
    home: &Path,
    p: &Profile,
    c: &mut Conversation,
    out: &mut Transcript,
) -> Result<Option<Branch>> {
    let Some(file) = find(home, p, &c.native, c.account.as_deref()) else {
        return Ok(None);
    };
    let branch = stamp(&file, &c.native);
    let need_text = out.rows.is_empty();
    let mut legacy = Transcript::default();
    let mut reader = BufReader::new(&file);
    let mut buf = Vec::new();
    let mut seen = false;
    let mut n = 0usize;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(18);
    loop {
        ensure!(
            std::time::Instant::now() < deadline,
            "Timed out reading the source"
        );
        buf.clear();
        // Large inline images or tool output must not become an unbounded allocation.
        if reader
            .by_ref()
            .take(8 * 1024 * 1024)
            .read_until(b'\n', &mut buf)?
            == 0
        {
            break;
        }
        if !buf.ends_with(b"\n") && !reader.fill_buf()?.is_empty() {
            reader.skip_until(b'\n')?;
            continue;
        }
        n += 1;
        ensure!(n < 500_000, "Provider transcript too large");
        // Rollouts can contain gigabytes of command output. Only decode
        // completed message events after validating the Codex header.
        if seen && c.provider == "codex" && !buf.windows(9).any(|s| s == b"event_msg") {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(&buf) else {
            continue;
        };
        let kind = text(&v, "type");
        let header = match (c.provider.as_str(), kind) {
            ("codex", "session_meta") => Some((&v["payload"], "id")),
            ("claude", "user" | "assistant") if v["isSidechain"] != true => Some((&v, "sessionId")),
            ("omp", "session") => Some((&v, "id")),
            _ => None,
        };
        if !seen {
            let Some((head, key)) = header else {
                continue;
            };
            if head[key] != c.native {
                return Ok(None);
            }
            let cwd = Path::new(text(head, "cwd"));
            if cwd.is_absolute() {
                if c.cwd.as_os_str().is_empty() {
                    c.cwd = cwd.to_path_buf();
                }
                if c.cwd != cwd {
                    return Ok(None);
                }
            }
            seen = true;
            if !need_text {
                break;
            }
        }
        match c.provider.as_str() {
            "codex" => codex(&v, out, &mut legacy)?,
            "claude"
                if v["isSidechain"] != true
                    && v["isMeta"] != true
                    && v["sessionId"] == c.native
                    && matches!(kind, "user" | "assistant") =>
            {
                out.push(kind, body(&v["message"]["content"]))?
            }
            "omp" if kind == "message" => {
                out.push(text(&v["message"], "role"), body(&v["message"]["content"]))?
            }
            _ => (),
        }
    }
    if need_text && out.rows.is_empty() {
        *out = legacy;
    }
    if !seen || !(p.codex_server() || p.adapter() == Some("claude")) {
        return Ok(None);
    }
    let branch = branch.context("Source file changed")?;
    ensure!(
        file.metadata()?.len() == branch.size && file.metadata()?.modified()? == branch.modified,
        "Source changed during import. Try again once idle"
    );
    Ok(Some(branch))
}
