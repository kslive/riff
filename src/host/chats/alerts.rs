//! Project status only. Keep prompts, replies, paths, command arguments,
//! approval tokens and the contents of questions off the notification channel.
use super::{assistant, Chats};
use crate::host::alerts::{stamp, Row};
use serde_json::Value;
use std::collections::BTreeMap;

impl Chats {
    pub(in crate::host) fn alert_rows(&self, runs: &Value) -> Vec<Row> {
        let mut reports: BTreeMap<_, _> = runs
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some((r["id"].as_str()?, r)))
            .collect();
        let all = self.0.lock().unwrap();
        let mut rows = Vec::new();
        for task in all.values() {
            let s = &task.session;
            let run = reports.remove(s.id.as_str());
            let mut row = Row {
                chat: s.id.clone(),
                agent: s.agent.clone(),
                profile: assistant::reserved(&s.id).then(|| s.profile.clone()),
                status: s.status.to_owned(),
                event: stamp(&task.receipts.back().map(|r| &r.nonce)),
                ..Default::default()
            };
            if let Some(q) = &s.permission {
                row.status = if q.question.is_some() {
                    "question"
                } else {
                    "approval"
                }
                .into();
                row.event = stamp(&q.id);
            } else if let Some(r) = run.filter(|r| r["status"] == "waiting") {
                row.status = "question".into();
                row.event = stamp(&(&r["started"], &r["qid"]));
            } else if let Some(t) = s.terminal.as_ref().filter(|o| o.status == "offered") {
                row.status = "terminal".into();
                row.event = stamp(&t.id);
            } else if let Some(job) = row
                .profile
                .as_ref()
                .and_then(|_| self.1.get()?.proposal(&s.id))
            {
                row.status = "approval".into();
                row.event = stamp(&job);
            } else if s.status == "error"
                && s.history
                    .back()
                    .is_some_and(|m| m.role == "notice" && m.text == "Остановлено")
            {
                row.status = "stopped".into();
            }
            rows.push(row);
        }
        drop(all);
        // Progress can also belong to a stand-alone run without a chat session.
        for (chat, r) in reports {
            rows.push(Row {
                chat: chat.into(),
                status: if r["status"] == "waiting" {
                    "question".into()
                } else {
                    r["status"].as_str().unwrap_or("working").into()
                },
                event: stamp(&(&r["started"], &r["qid"])),
                ..Default::default()
            })
        }
        rows
    }
}
