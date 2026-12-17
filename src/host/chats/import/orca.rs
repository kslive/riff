//! Only project metadata and visible, top-level text from the current journal
//! epoch. The CLI's short "agent read" tail omits older messages and closed tabs.
use super::{label, owner_file, text, uuid, Conversation, Transcript, MAX_TEXT};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;
use wait_timeout::ChildExt;

const DB: &str = "Library/Application Support/orca/agent-session-domain.db";

fn query(home: &Path, sql: &str) -> Result<Vec<Value>> {
    owner_file(home, DB, false, 32 << 30)
        .context("No readable Orca session journal on this Mac")?;
    let mut child = Command::new("/usr/bin/sqlite3")
        .args([
            "-batch",
            "-init",
            "/dev/null",
            "-safe",
            "-readonly",
            "-json",
        ])
        .arg(home.join(DB))
        .arg(sql)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    let pipe = child.stdout.take().unwrap();
    let limit = MAX_TEXT * 2;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        pipe.take((limit + 1) as u64)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let ok = matches!(child.wait_timeout(Duration::from_secs(8)),Ok(Some(s)) if s.success());
    if !ok {
        let _ = child.kill();
        let _ = child.wait();
    }
    let bytes = reader
        .join()
        .map_err(|_| anyhow::anyhow!("Could not read the journal"))??;
    ensure!(bytes.len() <= limit, "Orca result too large");
    ensure!(ok, "Orca journal busy or unsupported");
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    Ok(serde_json::from_slice(&bytes)?)
}

pub(super) fn index(home: &Path) -> Result<Vec<Conversation>> {
    let rows = query(
        home,
        r#"
      SELECT session_id AS id,
        json_extract(record_json,'$.conversationName') AS title,
        json_extract(record_json,'$.location.workspaceId') AS workspace,
        json_extract(record_json,'$.provider') AS provider,
        json_extract(record_json,'$.options.model') AS model,
        json_extract(record_json,'$.options.effort') AS effort,
        json_extract(record_json,'$.options.serviceTier') AS tier,
        json_extract(record_json,'$.accountHome.path') AS account,
        json_extract(record_json,'$.providerHandleChain[#-1].handle.threadId') AS thread,
        json_extract(record_json,'$.providerHandleChain[#-1].handle.sessionId') AS native,
        json_extract(record_json,'$.lastTurn.state') AS state,
        json_extract(record_json,'$.updatedAt') AS updated,
        EXISTS(SELECT 1 FROM agent_session_tabs t WHERE t.session_id=r.session_id) AS opened
      FROM agent_session_records r WHERE json_valid(record_json)"#,
    )?;
    Ok(rows
        .iter()
        .filter(|v| uuid(text(v, "id")))
        .map(|v| {
            let provider = label(text(v, "provider"));
            let native = text(
                v,
                if provider == "codex" {
                    "thread"
                } else {
                    "native"
                },
            );
            let cwd = text(v, "workspace")
                .split_once("::")
                .map(|(_, path)| path)
                .unwrap_or_default();
            Conversation {
                id: text(v, "id").into(),
                title: label(text(v, "title")),
                provider,
                cwd: cwd.into(),
                native: native.into(),
                open: v["opened"] == 1,
                busy: matches!(text(v, "state"), "open" | "working" | "running"),
                account: v["account"].as_str().map(Into::into),
                settings: json!({"model":v["model"],"effort":v["effort"],"serviceTier":v["tier"]}),
                updated: v["updated"].to_string(),
            }
        })
        .collect())
}

pub(super) fn messages(home: &Path, id: &str, out: &mut Transcript) -> Result<()> {
    // Whitelist canonical UUIDs before interpolating into the fixed read query.
    ensure!(uuid(id), "Invalid session ID");
    let rows = query(
        home,
        &format!(
            r#"
      SELECT i.message_role AS role,i.item_id AS item,json_extract(b.value,'$.text') AS body
      FROM journal_chat_state s
      JOIN journal_items i ON s.session_id=i.session_id AND s.epoch=i.epoch,
        json_each(i.payload_json,'$.body.blocks') b
      WHERE s.session_id='{id}' AND i.kind='message' AND i.root=1
        AND i.hidden=0 AND i.subagent_row=0 AND i.message_role IN ('user','assistant')
        AND json_extract(b.value,'$.type')='text' AND json_type(b.value,'$.text')='text'
      ORDER BY i.ordinal, i.sequence, i.sequence_index, b.key"#
        ),
    )?;
    let mut it = rows.iter().peekable();
    while let Some(row) = it.next() {
        let mut body = text(row, "body").to_owned();
        while let Some(more) = it.next_if(|v| v["item"] == row["item"]) {
            body.push('\n');
            body.push_str(text(more, "body"));
        }
        out.push(text(row, "role"), body)?;
    }
    Ok(())
}
