//! Only terminal provider protocol errors reach this module. Assistant text,
//! tool output and quota *warnings* cannot authorize a follow-up turn.
use crate::host::usage::{claude::reset, now};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default)]
pub(in crate::host) struct Exhausted {
    pub reset_at: Option<u64>,
}
impl std::fmt::Display for Exhausted {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("provider usage limit")
    }
}
impl std::error::Error for Exhausted {}

pub(super) const DAY: u64 = 86_400_000;
pub(super) fn plausible(at: u64, time: u64) -> bool {
    time > at && time <= at.saturating_add(32 * DAY)
}

fn deadline(v: &Value, at: u64) -> Option<u64> {
    let epochs = [
        "resetsAt",
        "resets_at",
        "resetAt",
        "reset_at",
        "retryAt",
        "retry_at",
    ]
    .into_iter()
    .filter_map(|k| reset(&v[k]));
    let delays = [
        ("retryAfterMs", 1),
        ("retry_after_ms", 1),
        ("retryAfterSeconds", 1000),
        ("retry_after_seconds", 1000),
        ("retryAfter", 1000),
        ("retry_after", 1000),
    ]
    .into_iter()
    .filter_map(|(k, scale)| {
        let n = v[k].as_u64().or_else(|| v[k].as_str()?.parse().ok())?;
        at.checked_add(n.checked_mul(scale)?)
    });
    epochs.chain(delays).filter(|&t| plausible(at, t)).max()
}

// A secondary weekly or monthly cap may outlast the first window.
fn window_end<'a>(windows: impl Iterator<Item = &'a Value>, at: u64) -> Option<u64> {
    windows
        .filter_map(|w| {
            if w["status"] == "rejected"
                || w["usedPercent"].as_f64().is_some_and(|n| n >= 100.)
                || w["utilization"].as_f64().is_some_and(|n| n >= 1.)
            {
                deadline(w, at)
            } else {
                None
            }
        })
        .max()
}

pub(in crate::host) fn claude_event(e: &Value) -> Option<u64> {
    let info = &e["rate_limit_info"];
    let at = now();
    window_end(
        std::iter::once(info).chain(
            info["unifiedWindows"]
                .as_object()
                .into_iter()
                .flat_map(|m| m.values()),
        ),
        at,
    )
}

pub(in crate::host) fn codex_event(e: &Value) -> Option<u64> {
    window_end(["primary", "secondary"].iter().map(|k| &e[*k]), now())
}

pub(in crate::host) fn time(v: &Value) -> Option<u64> {
    let at = now();
    [
        v,
        &v["data"],
        &v["error"],
        &v["data"]["error"],
        &v["rate_limit_info"],
    ]
    .into_iter()
    .filter_map(|r| deadline(r, at))
    .max()
    .or_else(|| {
        [
            v,
            &v["message"],
            &v["message"]["content"][0]["text"],
            &v["result"],
            &v["error"]["message"],
            &v["data"]["message"],
        ]
        .into_iter()
        .chain(v["errors"].as_array().into_iter().flatten())
        .take(16)
        .filter_map(Value::as_str)
        .find_map(|s| super::clock::deadline(s, at))
    })
}

pub(in crate::host) fn failure(error: &Value) -> Option<Exhausted> {
    let mut matched = false;
    for v in [
        error,
        &error["data"],
        &error["error"],
        &error["data"]["error"],
    ] {
        for field in ["code", "httpStatus", "status", "statusCode", "http_status"] {
            match v[field]
                .as_u64()
                .or_else(|| v[field].as_str()?.parse().ok())
            {
                Some(401..=403) => return None,
                Some(429) => matched = true,
                _ => {}
            }
        }
        for text in [
            v,
            &v["codexErrorInfo"],
            &v["codex_error_info"],
            &v["code"],
            &v["type"],
            &v["message"],
        ]
        .into_iter()
        .filter_map(Value::as_str)
        {
            let s = text[..text.floor_char_boundary(2048)].to_lowercase();
            let has = |phrases: &[&str]| phrases.iter().any(|k| s.contains(k));
            if has(&[
                "cyberpolicy",
                "cyber_policy",
                "context_length",
                "context window",
                "context length",
                "invalid api key",
                "authentication",
                "unauthorized",
                "insufficient_quota",
                "insufficient balance",
                "billing",
                "payment required",
                "overloaded",
                "credit balance",
                "permission denied",
                "permission_denied",
                "invalid_api_key",
                "not authenticated",
                "not logged in",
                "disk quota",
                "quota for disk",
            ]) {
                return None;
            }
            matched |= has(&[
                "usagelimitexceeded",
                "usage_limit_exceeded",
                "usage_limit_reached",
                "rate_limit",
                "ratelimitexceeded",
                "rate limit exceeded",
                "rate limit reached",
                "usage limit reached",
                "usage limit exceeded",
                "hit your usage limit",
                "hit your limit",
                "quota_exceeded",
                "quota exceeded",
                "resource_exhausted",
                "too many requests",
                "http 429",
                "api error: 429",
                "исчерпан лимит запросов",
                "лимит запросов исчерпан",
            ]);
        }
    }
    matched.then(|| Exhausted {
        reset_at: time(error),
    })
}
