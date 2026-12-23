//! Classify Claude stream events. Never forward provider errors, as these
//! can contain private excerpts of the request or account details.
use super::super::rpc::StreamAction;
use serde_json::Value;
use std::collections::BTreeMap;

pub(super) const LOST: &str =
    "Claude Code закрыл поток без результата. Проверь последние действия перед продолжением.";
pub(super) const START: &str = "Не удалось запустить Claude Code на Маке. Сообщение не отправлено.";
pub(super) const EXIT: &str = "Ответ Claude получен, но Claude Code завершился с ошибкой. Проверь результат перед продолжением.";
pub(super) const BACKGROUND_LOST: &str =
    "Claude Code закрыл поток во время фоновой работы. Проверь её состояние перед продолжением.";
const AUTH: &str = "Claude Code не подтвердил вход. Проверь аккаунт Claude на этом Маке.";
pub(super) const LIMIT: &str =
    "Claude сообщил об ограничении запросов. Проверь лимиты перед продолжением.";
const CONTEXT: &str =
    "Claude сообщил, что контекст переполнен. Сократи контекст или начни новую ветку.";
const BUSY: &str = "Claude временно недоступен. Проверь последние действия перед продолжением.";
const RESUME: &str =
    "Claude Code не смог открыть сохранённую сессию. Проверь профиль и папку чата.";
const REJECTED: &str =
    "Claude отклонил запрос. Проверь модель и последние действия перед продолжением.";
pub(super) const ERROR: &str =
    "Claude Code вернул ошибку. Проверь последние действия перед продолжением.";

fn classify(s: &str) -> Option<&'static str> {
    let lower = s[..s.floor_char_boundary(4096)].to_ascii_lowercase();
    let has = |parts: &[&str]| parts.iter().any(|needle| lower.contains(needle));
    if has(&[
        "authentication_failed",
        "authentication_error",
        "not logged in",
        "api error: 401",
        "invalid api key",
    ]) {
        Some(AUTH)
    } else if has(&[
        "context_length",
        "context window",
        "prompt is too long",
        "context too long",
    ]) {
        Some(CONTEXT)
    } else if has(&[
        "overloaded",
        "api error: 529",
        "api error: 503",
        "connection error",
        "timed out",
    ]) {
        Some(BUSY)
    } else if has(&[
        "insufficient_quota",
        "credit balance",
        "billing",
        "payment required",
    ]) {
        Some(REJECTED)
    } else if has(&[
        "rate_limit",
        "rate limit",
        "usage limit",
        "api error: 429",
        "hit your limit",
        "too many requests",
    ]) {
        Some(LIMIT)
    } else if has(&[
        "no conversation found",
        "session not found",
        "failed to resume",
    ]) {
        Some(RESUME)
    } else if has(&[
        "invalid_request_error",
        "api error: 400",
        "permission_error",
        "model_not_found",
    ]) {
        Some(REJECTED)
    } else {
        None
    }
}

pub(super) fn assistant_error(event: &Value) -> bool {
    event["type"] == "assistant"
        && (event["error"].is_string()
            || event["error"].is_object()
            || event["isApiErrorMessage"] == true)
}

// A Claude SDK result ends one model exchange. A background shell command or
// agent can still trigger another exchange without another user message.
// Track only task identity, never command lines, descriptions or output paths.
#[derive(Default)]
pub(super) struct Background {
    active: BTreeMap<String, String>,
    settled: bool,
}

impl Background {
    pub(super) fn pending(&self) -> bool {
        !self.active.is_empty()
    }

    fn start(&mut self, task: &Value) {
        let Some(id) = task["task_id"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 160)
        else {
            return;
        };
        let run = task["run_id"]
            .as_str()
            .filter(|s| s.len() <= 160)
            .unwrap_or_default();
        if self.active.len() < 256 || self.active.contains_key(id) {
            self.active.insert(id.to_owned(), run.to_owned());
        }
    }

    pub(super) fn observe(&mut self, e: &Value) {
        if e["type"] != "system" || e["ambient"] == true {
            return;
        }
        let was_active = self.pending();
        match e["subtype"].as_str() {
            Some("background_tasks_changed") => {
                if let Some(tasks) = e["tasks"].as_array() {
                    self.active.clear();
                    for task in tasks {
                        self.start(task);
                    }
                }
            }
            Some("task_started") if e["is_backgrounded"] == true => self.start(e),
            Some("task_notification" | "task_updated") => {
                if e["subtype"] == "task_updated"
                    && !matches!(
                        e["patch"]["status"].as_str(),
                        Some("completed" | "failed" | "killed" | "stopped" | "cancelled")
                    )
                {
                    return;
                }
                if let Some(id) = e["task_id"].as_str() {
                    let run = e["run_id"].as_str().unwrap_or_default();
                    if self
                        .active
                        .get(id)
                        .is_some_and(|known| known.is_empty() || run.is_empty() || known == run)
                    {
                        self.active.remove(id);
                    }
                }
            }
            _ => {}
        }
        // A fast command can finish *before* the first result is printed.
        // Claude may still emit init, tool requests and another result for it.
        self.settled |= was_active && !self.pending();
    }

    pub(super) fn next(&self, complete: bool) -> StreamAction {
        if !complete || self.pending() {
            StreamAction::Read
        } else if self.settled {
            StreamAction::AwaitFollowUp
        } else {
            StreamAction::Finish
        }
    }

    pub(super) fn follow_up(&mut self) {
        self.settled = false;
    }
}

// On --resume, Claude Code can finish a stopped background command before
// processing stdin. Its empty result has no model turn or termination reason.
// The same process will still need stdin for the real prompt and permissions.
pub(super) fn background_result(e: &Value) -> bool {
    e["type"] == "result"
        && e["subtype"] == "success"
        && e["is_error"] == false
        && e["num_turns"] == 0
        && e["duration_api_ms"].as_u64().unwrap_or(0) == 0
        && e["stop_reason"].is_null()
        && e["terminal_reason"].is_null()
        && (e["result"].is_null() || e["result"] == "")
        && e["errors"].as_array().is_none_or(Vec::is_empty)
}

pub(super) fn result_error(e: &Value) -> bool {
    e["type"] == "result"
        && (e["is_error"] == true
            || e["subtype"]
                .as_str()
                .is_some_and(|s| s.starts_with("error_")))
}

pub(super) fn notice(event: &Value, prior: Option<&'static str>) -> Option<&'static str> {
    if !(assistant_error(event) || result_error(event)) {
        return prior;
    }
    let details = [
        &event["error"],
        &event["error"]["type"],
        &event["error"]["message"],
        &event["result"],
        &event["message"]["content"][0]["text"],
    ];
    let mut reason = prior.unwrap_or(ERROR);
    for next in details
        .into_iter()
        .chain(event["errors"].as_array().into_iter().flatten().take(16))
        .filter_map(Value::as_str)
        .filter_map(classify)
    {
        // Never allow an incidental 'rate limit' in a payment or login
        // diagnostic to turn an interactive failure into a scheduled turn.
        if next != LIMIT || reason == ERROR {
            reason = next;
        }
    }
    Some(reason)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn wait_only_for_active_background_runs() {
        let mut jobs = Background::default();
        let start = json!({"type":"system","subtype":"task_started","task_id":"a",
            "task_type":"local_bash","is_backgrounded":false,"run_id":"new"});
        jobs.observe(&start);
        jobs.observe(&json!({"type":"system","subtype":"task_notification","task_id":"old"}));
        assert!(matches!(jobs.next(true), StreamAction::Finish));
        jobs.observe(
            &json!({"type":"system","subtype":"background_tasks_changed",
            "tasks":[{"task_id":"a","run_id":"new"},{"task_id":"b","run_id":"2"}]}),
        );
        let mut background = start;
        background["is_backgrounded"] = json!(true);
        jobs.observe(&background);
        jobs.observe(
            &json!({"type":"system","subtype":"task_notification","task_id":"a","run_id":"old"}),
        );
        jobs.observe(&json!({"type":"system","subtype":"task_updated","task_id":"b","patch":{"status":"completed"}}));
        jobs.observe(&json!({"type":"system","subtype":"background_tasks_changed","ambient":true,"tasks":[]}));
        assert!(matches!(jobs.next(true), StreamAction::Read));
        jobs.observe(
            &json!({"type":"system","subtype":"task_notification","task_id":"a","run_id":"new"}),
        );
        assert!(matches!(jobs.next(false), StreamAction::Read));
        assert!(matches!(jobs.next(true), StreamAction::AwaitFollowUp));
        jobs.follow_up();
        assert!(matches!(jobs.next(true), StreamAction::Finish));
    }

    #[test]
    fn only_a_zero_turn_background_ack_is_nonterminal() {
        let ack = json!({"type":"result","subtype":"success","num_turns":0,
            "is_error":false,"result":"","duration_api_ms":0,"stop_reason":null});
        assert!(background_result(&ack));
        for (key, value) in [
            ("is_error", json!(true)),
            ("num_turns", json!(1)),
            ("duration_api_ms", json!(22)),
            ("result", json!("answer")),
            ("stop_reason", json!("end_turn")),
            ("terminal_reason", json!("completed")),
            ("subtype", json!("error_during_execution")),
            ("errors", json!(["rate_limit"])),
        ] {
            let mut real = ack.clone();
            real[key] = value;
            assert!(!background_result(&real), "{key}");
        }
        assert!(!background_result(
            &json!({"type":"result","is_error":false})
        ));
    }

    #[test]
    fn only_diagnostics_are_considered() {
        let text = json!({"type":"assistant","message":{"content":[{"text":"API Error: 429"}]}});
        assert_eq!(notice(&text, None), None);
        for (detail, expected) in [
            ("authentication_failed", AUTH),
            ("rate_limit", LIMIT),
            ("API Error: 400 prompt is too long", CONTEXT),
            ("no conversation found", RESUME),
            ("overloaded_error", BUSY),
            ("invalid_request_error", REJECTED),
            ("private", ERROR),
        ] {
            let err = json!({"type":"result","is_error":true,"errors":[detail]});
            assert_eq!(notice(&err, None), Some(expected));
        }
    }
}
