//! The shared watch is metadata-only. Each paired device can separately
//! request a short excerpt for a single current question or final reply.
use super::{activity, assistant, Chats, Task};
use crate::host::alerts::{stamp, Row};
use crate::host::snapshot::Journal;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

impl Task {
    // The same opaque identity in the watch and the sidebar. A settings
    // change can advance the session revision without delivering a new reply.
    pub(super) fn turn_event(&self) -> String {
        stamp(&self.receipts.back().map(|r| &r.nonce))
    }
}

impl Chats {
    pub(in crate::host) fn alert_rows(&self, journal: &Journal) -> Vec<Row> {
        let reports: BTreeMap<_, _> = journal
            .runs
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some((r["id"].as_str()?, r)))
            .collect();
        let all = self.0.lock().unwrap();
        let busy: BTreeSet<_> = all
            .values()
            .filter(|t| t.running)
            .filter_map(|t| t.session.parent.as_deref())
            .collect();
        // Only a known top-level conversation can notify. In particular, do
        // not emit an unmatched worker's plan as a standalone completion.
        all.values()
            .filter(|t| t.session.parent.is_none())
            .map(|task| {
                let id = task.session.id.as_str();
                self.chat_alert(
                    task,
                    reports.get(id).copied(),
                    journal.blocked.contains(id),
                    busy.contains(id),
                )
            })
            .collect()
    }

    fn chat_alert(&self, task: &Task, run: Option<&Value>, blocked: bool, workers: bool) -> Row {
        let s = &task.session;
        let mut row = Row {
            chat: s.id.clone(),
            agent: s.agent.clone(),
            profile: assistant::reserved(&s.id).then(|| s.profile.clone()),
            status: s.status.to_owned(),
            event: task.turn_event(),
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
            // Answering or withdrawing the newest question may reveal an
            // earlier one in the legacy header. Only new asks should notify.
            let latest = r.get("questionCounter").unwrap_or(&r["qid"]);
            row.event = stamp(&(&r["started"], latest));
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
        if row.status == "done" {
            let current = run.filter(|r| {
                task.last_interval
                    .is_some_and(|(start, _)| r["updated"].as_u64().is_some_and(|at| at >= start))
            });
            // An import, background handoff or an intermediate plan reply is
            // not a new result. Never modify the underlying chat or plan here.
            let status = if task.running || workers || !task.queue.is_empty() {
                "working"
            } else if task.receipts.is_empty()
                || task.terminal_handoff
                || row.profile.is_some()
                    && self.1.get().is_some_and(|hub| {
                        task.receipts
                            .back()
                            .is_some_and(|r| hub.handed_off(&s.id, &r.nonce))
                    })
            {
                "idle"
            } else if let Some(r) = current.filter(|r| r["status"] == "working") {
                if blocked {
                    "error"
                } else if r["hostFallback"] == true
                    && r["hostProgress"]["state"] == "ended"
                    && task.completed_receipt().is_some()
                {
                    // The provisional checklist records activity, not an
                    // agent-authored plan. A public reply can be ready even
                    // though the checklist must remain open for review.
                    "done"
                } else {
                    "idle"
                }
            } else {
                "done"
            };
            row.status = status.into();
        }
        row
    }
    // A detail read is bound to the exact event. Never use an older answer or
    // a later question if the state changed while Android was reconnecting.
    pub(in crate::host) fn alert_detail(&self, req: &Value, journal: &Journal) -> Value {
        let chat = req["id"].as_str().unwrap_or_default();
        let run = journal
            .runs
            .as_array()
            .into_iter()
            .flatten()
            .find(|r| r["id"] == chat);
        let all = self.0.lock().unwrap();
        let Some(task) = all.get(chat).filter(|t| t.session.parent.is_none()) else {
            return json!({"stale":true});
        };
        let workers = all
            .values()
            .any(|t| t.running && t.session.parent.as_deref() == Some(chat));
        let blocked = journal.blocked.contains(chat);
        let row = self.chat_alert(task, run, blocked, workers);
        if matches!(row.status.as_str(), "idle" | "working")
            || req["status"] != row.status
            || req["event"] != row.event
            || req["profile"].as_str().unwrap_or_default()
                != row.profile.as_deref().unwrap_or_default()
        {
            return json!({"stale":true});
        }
        let mut detail = json!({});
        let mut body = None;
        let mut labels = None;
        let permission = task.session.permission.as_ref();
        // Clients suppress partial plan results. Never attach synthetic
        // step counts or a placeholder title to a completed reply.
        let current = run.filter(|r| {
            (row.status == "question" && permission.is_none() || belongs_to_turn(task, r))
                && !(row.status == "done" && r["hostFallback"] == true)
        });
        match row.status.as_str() {
            "question" => {
                let (q, choices) = if let Some(ask) = permission.and_then(|p| p.question.as_ref()) {
                    (&ask["text"], &ask["choices"])
                } else if let Some(r) = run {
                    if r.get("questionCounter").is_some_and(|id| id != &r["qid"]) {
                        // The question that triggered this preview has closed.
                        return json!({"stale":true});
                    }
                    (&r["question"], &r["options"])
                } else {
                    return json!({"stale":true});
                };
                detail["choices"] = json!(choices.as_array().map_or(0, Vec::len));
                if req["preview"] == true {
                    labels = choices
                        .as_array()
                        .filter(|o| (1..=4).contains(&o.len()))
                        .and_then(|o| {
                            o.iter()
                                .map(|item| {
                                    item.as_str()
                                        .or_else(|| item["label"].as_str())
                                        .filter(|s| s.chars().count() <= 40 && !s.contains('\n'))
                                        .map(str::to_owned)
                                })
                                .collect::<Option<Vec<String>>>()
                        });
                }
                body = q.as_str();
            }
            "approval" => {
                detail["action"] = json!(match permission.map(|p| p.tool.as_str()) {
                    Some("Выполнить команду") => "command",
                    Some("Изменить файлы") => "files",
                    Some("Доступ на время запроса") => "access",
                    None if row.profile.is_some() => "proposal",
                    _ => "review",
                });
            }
            "done" | "error" | "stopped" => {
                let mut count = 0;
                for m in task.session.history.iter().rev() {
                    if m.role == "user" {
                        if count > 0 {
                            detail["actions"] = json!(count);
                        }
                        break;
                    }
                    if m.role == "tool" {
                        count += 1;
                    }
                }
                if let Some((start, end)) = task.last_interval {
                    detail["seconds"] = json!(end.saturating_sub(start).div_ceil(1000));
                }
                if let Some(r) = current {
                    detail["step"] = r["step"].clone();
                    detail["total"] = r["total"].clone();
                    detail["results"] = json!(r["results"]
                        .as_u64()
                        .unwrap_or_default()
                        .saturating_sub(r["carried"].as_u64().unwrap_or_default()));
                }
                if row.status == "done" {
                    // progress_finish is the agent's outcome for this specific
                    // task. A later unrelated turn must never reuse that note.
                    body = current
                        .filter(|r| r["status"] == "done")
                        .and_then(|r| r["note"].as_str());
                } else if row.status == "error" {
                    let notice = task
                        .session
                        .history
                        .back()
                        .filter(|m| m.role == "notice")
                        .map(|m| m.text.as_str());
                    detail["action"] = json!(match notice {
                        Some(s) if s.starts_with("Чат Codex занят") => "busy",
                        Some(s)
                            if s.contains("Сообщение не отправлено")
                                || s.starts_with("Не удалось запустить Codex") =>
                            "unsent",
                        Some(s) if s.starts_with("Хост был остановлен") =>
                            "restart",
                        _ if blocked && task.session.status == "done" => {
                            body = current.and_then(|r| r["note"].as_str());
                            "blocked"
                        }
                        _ => "review",
                    });
                }
            }
            _ => {}
        }
        if req["preview"] != true {
            return detail;
        }
        let text = body.map(str::to_owned);
        let reply = (row.status == "done").then(|| task.session.last_public.clone());
        drop(all);
        if let Some(topic) = current.and_then(|r| r["title"].as_str()).and_then(excerpt) {
            detail["topic"] = json!(topic);
        }
        let preview = if row.status == "question" {
            text.as_deref().and_then(excerpt)
        } else {
            text.as_deref()
                .and_then(outcome)
                .or_else(|| reply.as_deref().and_then(outcome))
        };
        if let Some(text) = preview {
            detail["preview"] = json!(text);
            if let Some(labels) = labels
                .and_then(|items| items.iter().map(|s| excerpt(s)).collect::<Option<Vec<_>>>())
            {
                detail["options"] = json!(labels);
            }
        }
        detail
    }
}

fn belongs_to_turn(task: &Task, run: &Value) -> bool {
    task.last_interval.is_some_and(|(start, end)| {
        run["updated"]
            .as_u64()
            .is_some_and(|at| (start..=end).contains(&at))
    })
}

// Skip a bare acknowledgement. Never include a command, link target,
// credential or a second conversation just to fill a preview.
fn outcome(source: &str) -> Option<String> {
    let source = source
        .lines()
        .skip_while(|line| {
            let line = line.trim_matches(|c: char| c.is_whitespace() || "*#_!.:✅".contains(c));
            line.is_empty()
                || matches!(
                    line.to_lowercase().as_str(),
                    "готово"
                        | "всё готово"
                        | "ответ готов"
                        | "задача выполнена"
                        | "done"
                        | "completed"
                        | "all done"
                )
        })
        .take(8)
        .collect::<Vec<_>>()
        .join("\n");
    excerpt(&source)
}

// Render a bounded, plain-text first paragraph. Exclude code, link targets,
// paths and likely credentials. This is a convenience filter, not an assurance
// that arbitrary prose is safe to show. Text requires explicit device opt-in.
fn excerpt(source: &str) -> Option<String> {
    static LINKS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"!?\[([^\]\n]+)\]\([^\n)]*\)").unwrap());
    static HIDDEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)(?:[~\\/]|(?:[a-z][a-z.-]*:|@)[^ \t]+|",
            r"(?:парол|токен|секрет|код доступа|ключ доступа|one.time code)|",
            r"(?:^|[ \t])(?:sudo|curl|ssh|git|npm|bash|zsh|cd)[ \t])"
        ))
        .unwrap()
    });
    let mut parts = Vec::new();
    for line in source.lines() {
        let line = line.trim();
        if line.starts_with("::browser-complete{") || line.contains(":codex-file-citation{") {
            continue;
        }
        if line.starts_with("```") || line.starts_with("~~~") || line.starts_with("$ ") {
            break;
        }
        let line = line.trim_start_matches(['#', '-', '*', '>', '•', ' ']);
        if line.is_empty() {
            if !parts.is_empty() {
                break;
            }
            continue;
        }
        let label = LINKS
            .replace_all(line, "$1")
            .replace("**", "")
            .replace("__", "");
        if label.contains(['`', '[', ']', '<', '>', '|'])
            || activity::sensitive(&label)
            || HIDDEN.is_match(&label)
        {
            break;
        }
        let plain = label.replace(
            [
                '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}', '\u{202e}', '\u{2066}', '\u{2067}',
                '\u{2068}', '\u{2069}',
            ],
            "",
        );
        parts.extend(plain.split_whitespace().map(str::to_owned));
    }
    let text = parts.join(" ");
    if text.is_empty() || text.chars().any(char::is_control) {
        return None;
    }
    if text.chars().count() <= 220 {
        return Some(text);
    }
    let prefix = text.chars().take(219).collect::<String>();
    let end = prefix.rsplit_once(' ').map_or(prefix.as_str(), |(s, _)| {
        if s.chars().count() >= 155 {
            s
        } else {
            &prefix
        }
    });
    Some(format!("{end}…"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn notification_excerpt() {
        assert_eq!(
            excerpt("**Готово**   [Отчёт](https://example.test/a) сохранён.\n\n```\ncd /tmp"),
            Some("Готово Отчёт сохранён.".into())
        );
        assert_eq!(excerpt("::browser-complete{title=\"Checked page\"}"), None);
        assert_eq!(
            excerpt(":codex-file-citation{path=\"note.pdf\"}\nDone").as_deref(),
            Some("Done")
        );
        assert_eq!(
            excerpt("::browser-complete{title=\"Checked page\"}\nDone"),
            Some("Done".into())
        );
        assert_eq!(excerpt("  Quick\n check ✅"), Some("Quick check ✅".into()));
        for private in [
            "```\nprivate\n```",
            "путь /tmp/result",
            "token=abc",
            "Код доступа 012345",
            "Run `some command`",
            "user@example.test",
            "ssh host",
            "https://example.test/raw",
            "",
        ] {
            assert_eq!(excerpt(private), None, "{private}");
        }
        let long = excerpt(&"пример ".repeat(100)).unwrap();
        assert!(long.chars().count() <= 220 && long.ends_with('…'));
    }
}
