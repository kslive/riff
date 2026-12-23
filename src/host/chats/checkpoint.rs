//! Encrypted, bounded per-chat checkpoints. We never restart a command,
//! a pending approval or a PTY merely because the owner relaunched Riff.
use super::{Chats, Message, Receipt, Session, Task};
use crate::host::vault::Vault;
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::Arc;

pub(super) fn constant<'de, D: serde::Deserializer<'de>>(d: D) -> Result<&'static str, D::Error> {
    let s = String::deserialize(d)?;
    [
        "user",
        "assistant",
        "notice",
        "tool",
        "working",
        "queued",
        "done",
        "error",
        "waiting",
        "stopped",
    ]
    .into_iter()
    .find(|k| s == *k)
    .ok_or_else(|| serde::de::Error::custom("invalid status"))
}
#[derive(Serialize, Deserialize)]
struct Record {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    limit: Option<super::limit::Pause>,
    #[serde(default)]
    limit_aware: bool,
    session: Session,
    history: VecDeque<Message>,
    receipts: VecDeque<Receipt>,
    #[serde(default)]
    terminal_handoff: bool,
    #[serde(default)]
    last_interval: Option<(u64, u64)>,
    requests: VecDeque<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    import_branch: Option<super::import::Branch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    import_key: Option<String>,
    external: Option<String>,
    jobs: Vec<Value>,
}
impl Chats {
    pub fn restore(&self, vault: Arc<Vault>) -> Result<()> {
        let mut loaded = Vec::new();
        for name in vault.chats()? {
            let Some(mut item) = vault.read::<Record>(&name)? else {
                continue;
            };
            let mut session = item.session;
            ensure!(name == session.id, "invalid conversation checkpoint");
            session.history = item.history;
            session.requests = item.requests;
            session.queued = 0;
            if session.status == "working" {
                // The restoration notice has a new timestamp. Preserve the
                // last known work time before appending that notice.
                session.progress_stopped_at.get_or_insert(session.updated);
                session.status = "error";
                session.push(
                    "notice",
                    "Хост был остановлен. Продолжи задачу новым сообщением.",
                    false,
                );
                item.external = None;
            }
            if let Some(h) = self.1.get() {
                h.restore_jobs(&session.id, item.jobs)
            }
            let mut t = Task {
                limit: item.limit,
                session,
                receipts: item.receipts,
                terminal_handoff: item.terminal_handoff,
                last_interval: item.last_interval,
                rebase: item.external.is_none(),
                import_branch: item.import_branch,
                import_key: item.import_key,
                external: item.external,
                ..Default::default()
            };
            if !item.limit_aware {
                t.limit = super::limit::Pause::legacy(&t);
            }
            t.drain();
            loaded.push((name, t));
        }
        self.0.lock().unwrap().extend(loaded);
        let _ = self.2.set(vault);
        Ok(())
    }
    pub(super) fn save_pages(&self, session: &mut Session) -> bool {
        if session.pending_pages.is_empty() {
            return true;
        }
        let Some(vault) = self.2.get() else {
            // Headless hosts launched without a vault never write a plain
            // transcript. Bound their ephemeral history separately.
            while session.pending_pages.len() > 8 {
                session.pending_pages.pop_front();
            }
            return true;
        };
        while let Some((number, chunk)) = session.pending_pages.front() {
            if vault.write(&session.page_key(*number), chunk).is_err() {
                eprintln!("Riff could not save earlier messages");
                return false;
            }
            session.pending_pages.pop_front();
        }
        true
    }
    pub(super) fn checkpoint(&self, task: &mut Task) {
        if self.write_checkpoint(task).is_err() {
            eprintln!("Riff could not write a conversation checkpoint");
        }
    }
    pub(super) fn write_checkpoint(&self, task: &mut Task) -> Result<()> {
        ensure!(
            self.save_pages(&mut task.session),
            "could not save earlier messages"
        );
        let Some(vault) = self.2.get() else {
            return Ok(());
        };
        let mut session = task.session.clone();
        // A provider process cannot be assumed alive after restoring the vault.
        session.retire_workers(false);
        let data = Record {
            limit: task.limit.clone(),
            limit_aware: true,
            history: std::mem::take(&mut session.history),
            requests: std::mem::take(&mut session.requests),
            jobs: if super::assistant::reserved(&session.id) {
                self.1
                    .get()
                    .map(|h| h.jobs(&session.id))
                    .unwrap_or_default()
            } else {
                vec![]
            },
            session,
            receipts: task.receipts.clone(),
            terminal_handoff: task.terminal_handoff,
            last_interval: task.last_interval,
            import_branch: task.import_branch.clone(),
            import_key: task.import_key.clone(),
            external: task.external.clone(),
        };
        vault.write(&task.session.id, &data)
    }
}

#[cfg(test)]
fn open_fixture(root: &std::path::Path) -> crate::host::Host {
    use crate::host::{Host, Options};
    let opt = Options {
        root: root.into(),
        state: root.into(),
        panels: None,
        name: "Test".into(),
        devices: false,
        desktop: None,
        quotas: false,
        profiles: vec![],
        scanner: None,
    };
    let (mut host, mut codes) = Host::create(opt, "127.0.0.1:6789".parse().unwrap(), 1).unwrap();
    host.remember([8; 32], &mut codes, false, false).unwrap();
    host
}

#[test]
fn read_receipt_survives_restart_without_changing_the_chat() {
    use serde_json::json;
    let temp = tempfile::tempdir().unwrap();
    let host = open_fixture(temp.path());
    let mut t = Task::default();
    t.session.id = "chat-reply".into();
    t.session.status = "done";
    t.session.last_public = "reply".into();
    t.session.push("assistant", "reply", false);
    // A checkpoint from before read sync has no seen field.
    let old = json!({"nonce":"test-turn","status":"done","result":"reply"});
    t.receipts.push_back(serde_json::from_value(old).unwrap());
    let ack = json!({"id":t.session.id,"completedTurn":t.turn_event()});
    host.chats.0.lock().unwrap().insert(t.session.id.clone(), t);
    let mut expected = host.chats.list();
    assert_eq!(expected[0]["resultSeen"], false);
    // A failed commit must not leave the in-memory snapshot ahead of disk.
    let path = temp.path().join(".cove-vault/chat-reply");
    std::fs::create_dir(&path).unwrap();
    assert!(host.chats.mark_result_seen(&ack).is_err());
    assert_eq!(host.chats.list(), expected);
    std::fs::remove_dir(path).unwrap();
    expected[0]["resultSeen"] = json!(true);
    assert_eq!(host.chats.mark_result_seen(&ack).unwrap()["seen"], true);
    drop(host);
    let host = open_fixture(temp.path());
    assert_eq!(host.chats.list(), expected);
    assert_eq!(host.chats.mark_result_seen(&ack).unwrap()["seen"], true);
}

#[test]
fn restart_preserves_more_than_256_conversations_and_releases_slots() {
    use serde_json::json;
    let temp = tempfile::tempdir().unwrap();
    let open = || open_fixture(temp.path());
    let host = open();
    for i in 0..300 {
        let mut t = Task::default();
        t.session.id = format!("chat-{i}");
        t.session.parent = (i != 0).then(|| "chat-0".into());
        t.session.status = if i == 299 { "working" } else { "done" };
        t.session.push("assistant", &format!("answer {i}"), false);
        t.session.requests.push_back(format!("request-{i}"));
        host.chats.write_checkpoint(&mut t).unwrap();
    }
    drop(host);
    let host = open();
    assert_eq!(host.chats.list().len(), 300);
    for i in [0, 254, 255, 256, 298, 299] {
        let reply = host.chats.read(&format!("chat-{i}"), &json!({})).unwrap();
        assert_eq!(reply["messages"][0]["text"], format!("answer {i}"));
    }
    let all = host.chats.0.lock().unwrap();
    assert_eq!(all["chat-299"].session.status, "error");
    assert_eq!(
        all["chat-256"].session.requests.front().unwrap(),
        "request-256"
    );
    assert_eq!(super::worker_slots(&all, 12), 12);
}
