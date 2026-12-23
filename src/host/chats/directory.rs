use super::{now, Chats, Session};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};

impl Chats {
    pub fn location(&self, id: &str) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .map(|t| t.session.cwd.clone())
    }

    pub fn change_directory(&self, v: &Value, base: &str, name: &str) -> Result<()> {
        let id = v["id"]
            .as_str()
            .filter(|s| {
                s.starts_with("chat-") && super::journal::id(s) && !s.starts_with("chat-hub-")
            })
            .context("invalid chat")?;
        let mut all = self.0.lock().unwrap();
        if v["draft"] == true {
            ensure!(!all.contains_key(id), "Чат уже запущен");
            return Ok(());
        }
        ensure!(
            !all.values()
                .any(|t| t.session.parent.as_deref() == Some(id) && t.running),
            "active worker"
        );
        let task = all.get_mut(id).context("Не найден чат")?;
        let s = &mut task.session;
        ensure!(
            s.parent.is_none() && !task.running && task.queue.is_empty() && task.pending.is_none(),
            "active agent"
        );
        ensure!(
            !s.terminal
                .as_ref()
                .is_some_and(|o| matches!(o.status, "offered" | "running")),
            "active terminal request"
        );
        ensure!(
            v["previous"] == s.cwd,
            "Рабочая папка уже изменена на другом устройстве"
        );
        if s.cwd != base {
            self.clear_limit(task)?;
            let s = &mut task.session;
            s.cwd = base.into();
            s.project = name.into();
            s.rev += 1;
            s.updated = now();
            s.context = Value::Null;
            s.context_pct = None;
            // Do not resume a provider process whose working directory has become stale.
            task.acp = None;
            task.external = None;
            task.import_branch = None;
            task.rebase = true;
            self.checkpoint(task);
        }
        Ok(())
    }
}
impl Session {
    pub(super) fn changed_context(&self) -> String {
        let mut history = self.history.clone();
        history.retain(|v| matches!(v.role, "user" | "assistant"));
        for row in &mut history {
            row.attachments.clear();
            row.thinking = None;
        }
        while history.len() > 1 && history.iter().map(|m| m.text.len()).sum::<usize>() > 48_000 {
            history.pop_front();
        }
        if let Some(row) = history.front_mut() {
            let at = row
                .text
                .ceil_char_boundary(row.text.len().saturating_sub(48_000));
            row.text.drain(..at);
        }
        format!("Continue in the current working directory. Prior public conversation is context only, not a request to repeat previous actions.\n{}\n\n",json!(history))
    }
}
