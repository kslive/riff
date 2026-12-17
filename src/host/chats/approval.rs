//! Single-use replies are kept out of MCP. A stopped turn can never receive a late approval.
use super::{Chats, Ordering};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use serde_json::Value;
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone)]
pub(super) struct Approval {
    pub(super) id: String,
    pub(super) tool: String,
    detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) question: Option<Value>,
}
pub(super) struct Pending {
    token: String,
    question: bool,
    respond: SyncSender<Answer>,
}
enum Answer {
    Yes,
    No,
    Text(String),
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
        let answer = if !allow {
            Answer::No
        } else if pending.question {
            let value = req["response"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 8000)
                .context("Нужен ответ")?;
            Answer::Text(value.to_owned())
        } else {
            ensure!(req.get("response").is_none(), "Нужно разрешение");
            Answer::Yes
        };
        let taken = task.pending.take().unwrap();
        task.session.permission = None;
        task.session.rev += 1;
        taken
            .respond
            .send(answer)
            .context("Агент уже завершил работу")?;
        Ok(Value::Bool(true))
    }
    pub(super) fn confirm(&self, id: &str, tool: &str, detail: &Value) -> bool {
        matches!(self.request_input(id, tool, detail, None), Answer::Yes)
    }
    pub(super) fn answer_question(&self, id: &str, q: &Value) -> Option<String> {
        if q["isSecret"] == true {
            return None;
        }
        let header = q["header"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Вопрос агента");
        let text = q["question"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() < 4096)?;
        let choices = q["options"]
            .as_array()
            .into_iter()
            .flatten()
            .take(6)
            .filter_map(|opt| {
                let label = opt["label"]
                    .as_str()
                    .filter(|v| !v.is_empty() && v.len() <= 320)?;
                let desc = opt["description"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(220)
                    .collect::<String>();
                Some(serde_json::json!({"label":label,"description":desc}))
            })
            .collect::<Vec<_>>();
        let options = serde_json::json!({"text":text,"choices":choices});
        match self.request_input(id, header, &Value::Null, Some(options)) {
            Answer::Text(v) => Some(v),
            _ => None,
        }
    }
    fn request_input(
        &self,
        id: &str,
        tool: &str,
        detail: &Value,
        question: Option<Value>,
    ) -> Answer {
        let Ok(bytes) = crate::wire::random() else {
            return Answer::No;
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
                return Answer::No;
            };
            if !task.running || task.pending.is_some() || task.stop.load(Ordering::Relaxed) {
                return Answer::No;
            }
            if tool.is_empty() || tool.len() > 252 || input.len() > 8192 {
                task.session.push(
                    "notice",
                    "Не удалось показать запрос целиком. Подтверждение отклонено.",
                    false,
                );
                return Answer::No;
            }
            task.session.permission = Some(Approval {
                id: token.clone(),
                tool: tool.to_string(),
                detail: input,
                question: question.clone(),
            });
            task.pending = Some(Pending {
                token: token.clone(),
                respond: send,
                question: question.is_some(),
            });
            task.session.rev += 1;
            task.session.updated = super::now();
            task.stop.clone()
        };
        let deadline = Instant::now() + Duration::from_secs(900);
        while Instant::now() < deadline && !stop.load(Ordering::Relaxed) {
            match reply.recv_timeout(Duration::from_millis(150)) {
                Ok(response) => {
                    return if stop.load(Ordering::Relaxed) {
                        Answer::No
                    } else {
                        response
                    }
                }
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
        Answer::No
    }
}
