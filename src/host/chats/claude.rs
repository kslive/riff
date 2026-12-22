//! Classify Claude stream events. Never forward provider errors, as these
//! can contain private excerpts of the request or account details.
use serde_json::Value;

pub(super) const LOST: &str =
    "Claude Code закрыл поток без результата. Проверь последние действия перед продолжением.";
pub(super) const START: &str = "Не удалось запустить Claude Code на Маке. Сообщение не отправлено.";
pub(super) const EXIT: &str = "Ответ Claude получен, но Claude Code завершился с ошибкой. Проверь результат перед продолжением.";
const AUTH: &str = "Claude Code не подтвердил вход. Проверь аккаунт Claude на этом Маке.";
const LIMIT: &str = "Claude сообщил об ограничении запросов. Проверь лимиты перед продолжением.";
const CONTEXT: &str =
    "Claude сообщил, что контекст переполнен. Сократи контекст или начни новую ветку.";
const BUSY: &str = "Claude временно недоступен. Проверь последние действия перед продолжением.";
const RESUME: &str =
    "Claude Code не смог открыть сохранённую сессию. Проверь профиль и папку чата.";
const REJECTED: &str =
    "Claude отклонил запрос. Проверь модель и последние действия перед продолжением.";
const ERROR: &str = "Claude Code вернул ошибку. Проверь последние действия перед продолжением.";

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
    } else if has(&["rate_limit", "rate limit", "usage limit", "api error: 429"]) {
        Some(LIMIT)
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
        && (event["error"].is_string() || event["isApiErrorMessage"] == true)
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
        &event["result"],
        &event["message"]["content"][0]["text"],
    ];
    details
        .into_iter()
        .chain(event["errors"].as_array().into_iter().flatten())
        .filter_map(Value::as_str)
        .find_map(classify)
        .or(prior)
        .or(Some(ERROR))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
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
