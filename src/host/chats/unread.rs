//! A read belongs to one reply on the owning Mac. Updating its receipt
//! invalidates the list snapshot without changing chat order or body cursors.
use super::{assistant, Chats, Receipt, Task};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};

impl Task {
    pub(super) fn completed_receipt(&self) -> Option<&Receipt> {
        self.receipts.back().filter(|r| {
            r.status == "done"
                && self.session.status == "done"
                && self.session.parent.is_none()
                && !self.terminal_handoff
                && !self.session.last_public.trim().is_empty()
        })
    }
}

impl Chats {
    pub(in crate::host) fn mark_result_seen(&self, req: &Value) -> Result<Value> {
        let id = req["id"].as_str().context("missing session")?;
        ensure!(!assistant::reserved(id), "reserved chat");
        let event = req["completedTurn"].as_str().context("missing reply")?;
        let mut all = self.0.lock().unwrap();
        let Some(task) = all.get_mut(id) else {
            return Ok(json!({"stale":true}));
        };
        let Some(receipt) = task
            .completed_receipt()
            .filter(|_| task.turn_event() == event)
        else {
            return Ok(json!({"stale":true}));
        };
        if !receipt.seen {
            task.receipts.back_mut().unwrap().seen = true;
            if let Err(error) = self.write_checkpoint(task) {
                task.receipts.back_mut().unwrap().seen = false;
                return Err(error);
            }
        }
        Ok(json!({"seen":true}))
    }
}
