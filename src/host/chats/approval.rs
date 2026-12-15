//! Single-use replies are kept out of MCP. A stopped turn can never receive a late approval.
use super::{Chats, Ordering};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use serde_json::Value;
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone)]
pub(super) struct Approval {
    id: String,
    tool: String,
    detail: String,
}
pub(super) struct Pending {
    token: String,
    respond: SyncSender<bool>,
}
impl Chats {
    pub fn decide(&self, req: &Value) -> Result<Value> {
        let mut all = self.0.lock().unwrap();
        let task = all
            .get_mut(req["id"].as_str().context("Нет чата")?)
            .context("Чат недоступен")?;
        let allow = req["approve"].as_bool().context("Выбери действие")?;
        let pending = task.pending.as_ref().context("Запрос уже закрыт")?;
        ensure!(
            task.running && !task.stop.load(Ordering::Relaxed) && req["request"] == pending.token,
            "Запрос изменился"
        );
        let taken = task.pending.take().unwrap();
        task.session.permission = None;
        task.session.rev += 1;
        taken
            .respond
            .send(allow)
            .context("Агент уже завершил работу")?;
        Ok(Value::Bool(true))
    }
    pub(super) fn confirm(&self, id: &str, tool: &str, detail: &Value) -> bool {
        let Ok(bytes) = crate::wire::random() else {
            return false;
        };
        let token = bytes[..16]
            .iter()
            .map(|v| format!("{v:02x}"))
            .collect::<String>();
        let input = serde_json::to_string_pretty(detail).unwrap_or_default();
        let (send, reply) = sync_channel(1);
        let stop = {
            let mut all = self.0.lock().unwrap();
            let Some(task) = all.get_mut(id) else {
                return false;
            };
            if !task.running || task.pending.is_some() || task.stop.load(Ordering::Relaxed) {
                return false;
            }
            if tool.is_empty() || tool.len() > 252 || input.len() > 8192 {
                task.session.push(
                    "notice",
                    "Не удалось показать запрос целиком. Подтверждение отклонено.",
                    false,
                );
                return false;
            }
            task.session.permission = Some(Approval {
                id: token.clone(),
                tool: tool.to_string(),
                detail: input,
            });
            task.pending = Some(Pending {
                token: token.clone(),
                respond: send,
            });
            task.session.rev += 1;
            task.session.updated = super::now();
            task.stop.clone()
        };
        let deadline = Instant::now() + Duration::from_secs(900);
        while Instant::now() < deadline && !stop.load(Ordering::Relaxed) {
            match reply.recv_timeout(Duration::from_millis(150)) {
                Ok(allow) => return allow && !stop.load(Ordering::Relaxed),
                Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
        if let Some(task) = self.0.lock().unwrap().get_mut(id) {
            if task.pending.as_ref().is_some_and(|p| p.token == token) {
                task.pending = None;
                task.session.permission = None;
                task.session.rev += 1;
            }
        }
        false
    }
}
