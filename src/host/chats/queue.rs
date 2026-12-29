//! Queue changes are bound to a specific message and, for delivery now, a specific
//! running turn. A stale click must never interrupt the next turn or edit another Mac's draft.
use super::{assistant, now, Chats, Ordering, Task, Turn};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum Priority {
    #[default]
    Normal,
    Steer,
    Interrupt,
}
#[derive(Default)]
pub(super) struct Dispatch {
    pub active: String,
    pub claude_checkpoint: Option<crate::host::claude_progress::Checkpoint>,
    pub references: Vec<String>,
    pub provider_id: Option<String>,
    pub steer: bool,
    pub automatic: bool,
    pub power: crate::host::power::Intent,
    pub power_source: String,
    pub power_started: bool,
    pub power_assessed: bool,
    pub priority: Priority,
    pub revision: u64,
}

impl Task {
    pub(super) fn queue_changed(&mut self) {
        self.session.queued = self.queue.len();
        self.session.rev += 1;
        self.session.updated = now();
        self.dispatch.revision = self.session.rev;
    }

    fn can_steer(&self, turn: &Turn) -> bool {
        let s = &self.session;
        self.dispatch.steer
            && turn.permission_mode == s.permission_mode
            && turn.model == s.model
            && turn.effort == s.effort
            && turn.service_tier == s.service_tier
            && turn.plan == s.plan
            && turn.delegate == self.delegating
            && turn.automatic == self.dispatch.automatic
            && turn.workers == self.workers
    }

    pub(super) fn priority(&self, req: &Value, turn: &Turn) -> Result<Priority> {
        if req.get("now").is_none() || !self.running {
            return Ok(Priority::Normal);
        }
        ensure!(
            self.session.parent.is_none()
                && !assistant::reserved(&self.session.id)
                && !self.dispatch.active.is_empty()
                && req["now"] == self.dispatch.active,
            "Ход уже сменился. Проверь очередь"
        );
        ensure!(self.pending.is_none(), "Сначала ответь на запрос агента");
        ensure!(
            self.dispatch.priority == Priority::Normal && !self.stop.load(Ordering::Relaxed),
            "Отправка уже идёт"
        );
        if self.can_steer(turn) {
            return Ok(Priority::Steer);
        }
        ensure!(
            req["interrupt"] == true,
            "Нужно прервать текущий ответ. Проверь параметры и отправь ещё раз"
        );
        Ok(Priority::Interrupt)
    }

    pub(super) fn enqueue(&mut self, turn: Turn, priority: Priority) {
        if priority == Priority::Normal {
            self.queue.push_back(turn);
        } else {
            self.queue.push_front(turn);
            self.dispatch.priority = priority;
            if priority == Priority::Interrupt {
                // Cancel just this provider call, never drain the user's other messages.
                self.stop.store(true, Ordering::Relaxed);
            }
        }
        self.queue_changed();
    }

    pub(super) fn describe_queue(&self, reply: &mut Value, req: &Value) {
        let d = &self.dispatch;
        if self.session.parent.is_some() || assistant::reserved(&self.session.id) {
            return;
        }
        reply["delivery"] = json!({
            "active":d.active,"steer":d.steer,"automatic":d.automatic,
            "delegate":self.delegating,"workers":self.workers,
            "busy":d.priority != Priority::Normal,"revision":d.revision
        });
        // Only the open transcript receives drafts. Never include bytes, local paths
        // or the provider's contextual prompt in a queue card.
        if req["queueRev"].as_u64() != Some(d.revision) {
            reply["queue"] = Value::Array(
                self.queue
                    .iter()
                    .map(|t| {
                        let mut row = json!({
                            "nonce":t.nonce,"text":t.text,"files":t.files.labels(),
                            "steer":self.can_steer(t),"managed":t.nonce.starts_with("job-"),
                            "permissionMode":t.permission_mode
                        });
                        if let Some(quote) = &t.reply_to {
                            row["replyTo"] = json!(quote.preview());
                        }
                        if !t.files.paths.is_empty() {
                            row["attachments"] = json!(t.attachments());
                        }
                        row
                    })
                    .collect(),
            );
        }
    }
}

impl Chats {
    pub fn queue_action(&self, req: &Value) -> Result<Value> {
        let mut all = self.0.lock().unwrap();
        let task = all
            .get_mut(req["id"].as_str().context("Нет чата")?)
            .filter(|t| t.session.parent.is_none() && !assistant::reserved(&t.session.id))
            .context("Чат недоступен")?;
        let i = task
            .queue
            .iter()
            .position(|t| req["nonce"] == t.nonce)
            .context("Сообщения уже нет в очереди")?;
        let turn = &task.queue[i];
        ensure!(!turn.nonce.starts_with("job-"), "Поручение ассистента");
        ensure!(
            i != 0 || task.dispatch.priority == Priority::Normal,
            "Сообщение уже отправляется"
        );
        ensure!(
            req["expectedText"] == turn.text,
            "Сообщение изменилось на другом устройстве"
        );
        match req["action"].as_str() {
            Some("send") => {
                let priority = task.priority(req, turn)?;
                ensure!(priority != Priority::Normal, "Ход уже завершён");
                let turn = task.queue.remove(i).unwrap();
                task.enqueue(turn, priority);
            }
            Some("edit") => {
                let text = req["text"].as_str().context("Нет сообщения")?.trim();
                Turn::check_text(text)?;
                crate::host::skills::local::validate(
                    self.2.get().map(AsRef::as_ref),
                    &task.session.cwd,
                    text,
                )?;
                ensure!(
                    !text.is_empty() || !turn.files.paths.is_empty(),
                    "Пустое сообщение"
                );
                task.queue[i].text = text.to_owned();
                task.queue_changed();
            }
            Some("remove") => {
                let turn = task.queue.remove(i).unwrap();
                task.set_receipt(&turn.nonce, "error", "Отменено");
                task.queue_changed();
            }
            _ => bail!("Неизвестное действие с очередью"),
        }
        Ok(json!(true))
    }
}
