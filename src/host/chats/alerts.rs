//! The shared watch is metadata-only. Each paired device can separately
//! request a short excerpt for a single current question or final reply.
use super::{activity, assistant, Chats, Task};
use crate::host::alerts::{stamp, Row};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::LazyLock;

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
            rows.push(self.chat_alert(task, reports.remove(task.session.id.as_str())));
        }
        drop(all);
        rows.extend(
            reports
                .into_iter()
                .map(|(chat, run)| progress_alert(chat, run)),
        );
        rows
    }

    fn chat_alert(&self, task: &Task, run: Option<&Value>) -> Row {
        let s = &task.session;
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
        row
    }
    // A detail read is bound to the exact event. Never use an older answer or
    // a later question if the state changed while Android was reconnecting.
    pub(in crate::host) fn alert_detail(&self, req: &Value, runs: &Value) -> Value {
        let chat = req["id"].as_str().unwrap_or_default();
        let run = runs
            .as_array()
            .into_iter()
            .flatten()
            .find(|r| r["id"] == chat);
        let all = self.0.lock().unwrap();
        let task = all.get(chat);
        let row = if let Some(t) = task {
            self.chat_alert(t, run)
        } else if let Some(r) = run {
            progress_alert(chat, r)
        } else {
            return json!({"stale":true});
        };
        if req["status"] != row.status
            || req["event"] != row.event
            || req["profile"].as_str().unwrap_or_default()
                != row.profile.as_deref().unwrap_or_default()
        {
            return json!({"stale":true});
        }
        let mut detail = json!({});
        let mut body = None;
        let mut labels = None;
        let permission = task.and_then(|t| t.session.permission.as_ref());
        match row.status.as_str() {
            "question" => {
                let (q, choices) = if let Some(ask) = permission.and_then(|p| p.question.as_ref()) {
                    (&ask["text"], &ask["choices"])
                } else if let Some(r) = run {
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
                if let Some(t) = task {
                    let mut count = 0;
                    for m in t.session.history.iter().rev() {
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
                }
                let interval = task.and_then(|t| t.last_interval);
                if let Some((start, end)) = interval {
                    detail["seconds"] = json!(end.saturating_sub(start).div_ceil(1000));
                }
                // A previous plan in the same chat may outlive its turn.
                if let Some(r) = run.filter(|r| {
                    task.is_none()
                        || interval.is_some_and(|(start, _)| {
                            r["updated"].as_u64().is_some_and(|at| at >= start)
                        })
                }) {
                    // Answering a progress question may reveal an already
                    // completed turn. The old reply is not a new result.
                    if row.status == "done"
                        && r["status"] == "working"
                        && r["events"]
                            .as_array()
                            .and_then(|events| events.last())
                            .is_some_and(|ev| {
                                ev["type"] == "question.answer"
                                    && interval.is_some_and(|(_, end)| {
                                        ev["at"].as_u64().is_some_and(|at| at > end)
                                    })
                            })
                    {
                        return json!({"stale":true});
                    }
                    detail["step"] = r["step"].clone();
                    detail["total"] = r["total"].clone();
                    detail["results"] = json!(r["results"]
                        .as_u64()
                        .unwrap_or_default()
                        .saturating_sub(r["carried"].as_u64().unwrap_or_default()));
                    if task.is_none() && row.status == "done" {
                        body = r["note"].as_str();
                    }
                }
                if let Some(t) = task {
                    if row.status == "done" {
                        // This field is replaced on every successful turn, even
                        // when the final answer is empty or the turn was steered.
                        body = Some(t.session.last_public.as_str());
                    } else if row.status == "error" {
                        let notice = t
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
                            _ => "review",
                        });
                    }
                }
            }
            _ => {}
        }
        let text = body.filter(|_| req["preview"] == true).map(str::to_owned);
        drop(all);
        if let Some(text) = text.and_then(|s| excerpt(&s)) {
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

fn progress_alert(chat: &str, r: &Value) -> Row {
    Row {
        chat: chat.into(),
        status: if r["status"] == "waiting" {
            "question".into()
        } else {
            r["status"].as_str().unwrap_or("working").into()
        },
        event: stamp(&(&r["started"], &r["qid"])),
        ..Default::default()
    }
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
        if line.starts_with("::browser-complete{") {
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
