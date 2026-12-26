//! Kimi Code ACP. A task notification can start its own turn between two
//! prompts. The ACP adapter rejects the next prompt *before* taking it.
use super::codex::UserFailure;
use anyhow::{anyhow, Result};
use serde_json::Value;
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

const MAX_WAIT: Duration = Duration::from_secs(120);

// Known public codes only. Provider error messages and unknown strings
// can contain excerpts from the prompt, file names and credentials.
const REASONS: &[(&str, &str)] = &[
    ("turn.agent_busy", "Kimi сообщил, что занят (turn.agent_busy). Проверь последние действия перед повтором."),
    ("session.occupied", "Сеанс Kimi занят другим клиентом (session.occupied). Дождись его завершения."),
    ("session.stale", "Сеанс Kimi изменился в другом клиенте (session.stale). Проверь последние действия."),
    ("session.closed", "Kimi закрыл сеанс (session.closed). Проверь последние действия."),
    ("provider.api_error", "Сервис Kimi вернул ошибку запроса (provider.api_error). Проверь последние действия перед повтором."),
    ("provider.filtered", "Сервис Kimi отклонил ответ (provider.filtered). Проверь запрос."),
    ("provider.connection_error", "Kimi потерял связь с провайдером (provider.connection_error). Проверь последние действия перед повтором."),
    ("provider.auth_error", "Kimi отклонил авторизацию (provider.auth_error). Проверь вход на этом Маке."),
    ("model.not_configured", "Модель Kimi не настроена (model.not_configured). Проверь выбор модели."),
    ("model.config_invalid", "Kimi отклонил настройки модели (model.config_invalid)."),
    ("context.overflow", "Входные данные не поместились в контекст Kimi (context.overflow). Сократи сообщение или вложения."),
    ("loop.max_steps_exceeded", "Kimi достиг лимита шагов за один ход (loop.max_steps_exceeded)."),
    ("records.write_failed", "Kimi не смог сохранить ход (records.write_failed). Проверь свободное место и последние действия."),
    ("compaction.failed", "Kimi не смог сократить контекст (compaction.failed). Проверь последние действия."),
    ("compaction.unable", "В этом сеансе Kimi не может сократить контекст (compaction.unable)."),
    ("refusal", "Kimi отклонил запрос (refusal)."),
    ("cancelled", "Kimi отменил ход (cancelled). Проверь последние действия перед повтором."),
    ("max_tokens", "Kimi достиг лимита токенов ответа (max_tokens)."),
    ("max_turn_requests", "Kimi достиг лимита запросов за ход (max_turn_requests)."),
    ("invalid_result", "Kimi не подтвердил завершение хода (stopReason). Проверь последние действия перед повтором."),
    ("-32603", "Внутренняя ошибка Kimi (ACP -32603). Проверь последние действия перед повтором."),
    ("-32600", "Kimi отклонил запрос (ACP -32600). Проверь последние действия перед повтором."),
    ("-32602", "Kimi отклонил параметры запроса (ACP -32602)."),
    ("-32000", "Kimi сообщил об ошибке авторизации. Проверь вход на этом Маке."),
    ("connection_closed", "Соединение с Kimi прервалось. Проверь последние действия перед повторной отправкой."),
    ("background_lost", "Kimi не подтвердил завершение фоновой работы. Проверь последние действия перед повтором."),
    ("unconfirmed", "Kimi не сообщил причину ошибки. Проверь последние действия перед повтором."),
];

pub(in crate::host) fn reason(code: &str) -> Option<&'static str> {
    REASONS.iter().find(|r| r.0 == code).map(|r| r.1)
}

pub(super) fn interruption(note: &str) -> Option<String> {
    REASONS
        .iter()
        .find(|r| r.1 == note)
        .map(|r| format!("kimi.{}", r.0))
}

fn problem(code: &str) -> anyhow::Error {
    failure(reason(code).unwrap_or_else(|| reason("unconfirmed").unwrap()))
}

pub(in crate::host) fn stopped(reason: Option<&str>) -> Result<()> {
    match reason {
        Some("end_turn") => Ok(()),
        Some(code @ ("refusal" | "cancelled" | "max_tokens" | "max_turn_requests")) => {
            Err(problem(code))
        }
        _ => Err(problem("invalid_result")),
    }
}

// Marker carried only by a proven pre-launch refusal. It is never inferred
// from free-form stderr, an RPC timeout or a disconnect after a write.
#[derive(Debug)]
pub(in crate::host) struct Unaccepted;
impl std::fmt::Display for Unaccepted {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("Kimi did not accept the prompt")
    }
}

#[derive(Default)]
pub(in crate::host) struct Admission {
    started: Option<Instant>,
    delay_ms: u64,
    pub(in crate::host) retry_at: Option<Instant>,
    activity: bool,
    background_updates: bool,
}

impl Admission {
    pub(in crate::host) fn new(background_updates: bool) -> Self {
        Self {
            background_updates,
            ..Default::default()
        }
    }

    pub(in crate::host) fn observe(&mut self, update: &Value) {
        let kind = update["sessionUpdate"].as_str();
        // Kimi Code 2.11 forwards unscoped background completions and
        // thinking before assertNoActiveTurn rejects a racing prompt.
        // Never relax the guard for a new tool, permission, text or unknown event.
        if self.background_updates
            && (kind == Some("agent_thought_chunk")
                || kind == Some("tool_call_update")
                    && update["toolCallId"].is_string()
                    && matches!(
                        update["status"].as_str(),
                        Some("completed" | "failed" | "cancelled")
                    ))
        {
            return;
        }
        if !matches!(
            kind,
            Some(
                "usage_update"
                    | "session_info_update"
                    | "config_option_update"
                    | "current_mode_update"
                    | "available_commands_update"
            )
        ) {
            self.activity = true;
        }
    }

    // Only the explicit pre-launch error from Kimi's assertNoActiveTurn /
    // mapPromptLaunchError is safe. A provider failure after launch uses
    // -32603, even if its nested code looks similar. Never match prose.
    pub(in crate::host) fn rejected(&mut self, frame: &Value, now: Instant) -> Result<bool> {
        let error = &frame["error"];
        let code = error["data"]["code"].as_str().unwrap_or_default();
        let launch_refused = frame["jsonrpc"] == "2.0"
            && frame.get("method").is_none()
            && frame.get("result").is_none()
            && error["message"].is_string()
            && error["code"] == -32600
            && !self.activity;
        if launch_refused && code == "session.stale" {
            return Err(problem(code).context(Unaccepted));
        }
        if launch_refused && matches!(code, "turn.agent_busy" | "session.occupied") {
            let first = self.started.is_none();
            let start = *self.started.get_or_insert(now);
            self.delay_ms = if first {
                300
            } else {
                (self.delay_ms * 2).min(4000)
            };
            let next = now + Duration::from_millis(self.delay_ms);
            let budget = if code == "session.occupied" {
                Duration::from_secs(15)
            } else {
                MAX_WAIT
            };
            if next <= start + budget {
                self.retry_at = Some(next);
                return Ok(first);
            }
            if code == "session.occupied" {
                return Err(problem(code));
            }
            return Err(failure("Kimi всё ещё занят. Сообщение не принято. Дождись завершения фоновой работы и отправь его снова."));
        }
        let safe = match error["code"].as_i64() {
            Some(-32000) => "-32000",
            Some(-32600)
                if matches!(
                    code,
                    "turn.agent_busy" | "session.occupied" | "session.stale"
                ) =>
            {
                code
            }
            Some(-32600) => "-32600",
            Some(-32602) => "-32602",
            Some(-32603) if code.contains('.') && reason(code).is_some() => code,
            Some(-32603) => "-32603",
            _ => "unconfirmed",
        };
        Err(problem(safe))
    }
}

fn failure(message: &'static str) -> anyhow::Error {
    anyhow!("Kimi ACP prompt failed").context(UserFailure(message))
}

pub(super) fn startup(error: anyhow::Error) -> anyhow::Error {
    let timeout = error
        .downcast_ref::<std::io::Error>()
        .is_some_and(|e| e.kind() == std::io::ErrorKind::TimedOut);
    failure(if timeout {
        "Kimi не успел открыть сеанс. Сообщение не отправлено. Повтори отправку, когда нагрузка на Мак снизится."
    } else {
        "Не удалось открыть сеанс Kimi. Сообщение не отправлено."
    })
}

pub(in crate::host) fn disconnected() -> anyhow::Error {
    problem("connection_closed")
}

// Kimi Code 2.11 returns end_turn for the initiating prompt. Each background
// notification then runs on the same connection and ends with usage_update,
// WITHOUT another RPC result. A fast command can even report completed before
// the initiating end_turn. Its notification is still outstanding.
#[derive(Default)]
pub(in crate::host) struct Background {
    pending: BTreeSet<String>,
    agents: BTreeSet<String>,
    declined: BTreeSet<String>,
    saw_usage: bool,
    output: bool,
}

impl Background {
    pub(in crate::host) fn pending(&self) -> bool {
        !self.pending.is_empty()
    }

    pub(in crate::host) fn declined(&mut self, tool: &Value) {
        if let Some(id) = tool["toolCallId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 256)
        {
            self.pending.remove(id);
            self.agents.remove(id);
            // The permission request can precede the in_progress update.
            if self.declined.len() < 64 {
                self.declined.insert(id.to_owned());
            }
        }
    }

    pub(in crate::host) fn observe(&mut self, update: &Value, following: bool) {
        let kind = update["sessionUpdate"].as_str();
        if matches!(kind, Some("tool_call" | "tool_call_update")) {
            if let Some(key) = update["toolCallId"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 256)
            {
                if kind == Some("tool_call") && update["title"] == "Agent" && self.agents.len() < 64
                {
                    self.agents.insert(key.to_owned());
                }
                match update["status"].as_str() {
                    // A non-zero exit with output still generates its own
                    // notification. A declined launch never starts a task.
                    Some("cancelled") => {
                        self.pending.remove(key);
                    }
                    Some("failed") if update["rawOutput"].is_null() => {
                        self.pending.remove(key);
                    }
                    Some("in_progress")
                        if update["rawInput"]["run_in_background"] == true
                            && !self.declined.contains(key)
                            && ((update["kind"] == "execute"
                                && update["rawInput"]["command"].is_string())
                                || self.agents.contains(key))
                            && self.pending.len() < 64 =>
                    {
                        self.pending.insert(key.to_owned());
                    }
                    _ => {}
                }
            }
        }
        if !following {
            return;
        }
        match kind {
            Some("agent_message_chunk" | "agent_thought_chunk" | "tool_call") => self.output = true,
            Some("usage_update") => {
                // The original prompt emits usage too. If that optional frame
                // never arrived, new output still identifies a follow-up.
                if self.saw_usage || self.output {
                    self.pending.pop_first();
                    self.output = false;
                }
                self.saw_usage = true;
            }
            _ => {}
        }
    }

    pub(in crate::host) fn lost() -> anyhow::Error {
        problem("background_lost")
    }
}

// Only before writing the prompt, never for a provider refusal or timeout.
pub(super) fn transport_lost(e: &anyhow::Error) -> bool {
    use std::io::{Error, ErrorKind};
    let kind = e.downcast_ref::<Error>().map(Error::kind).or_else(|| {
        e.downcast_ref::<serde_json::Error>()
            .and_then(serde_json::Error::io_error_kind)
    });
    matches!(
        kind,
        Some(ErrorKind::BrokenPipe | ErrorKind::UnexpectedEof | ErrorKind::ConnectionReset)
    )
}

// 2.11 emits these local events as complete assistant chunks. Match only
// the exact built-in format so normal answers and quoted text stay intact.
pub(super) fn compaction(text: &str) -> Option<&'static str> {
    if text == "Compacting conversation context…" {
        return Some("Kimi сокращает контекст диалога…");
    }
    let mut lines = text.strip_prefix("Compaction completed.\n")?.split('\n');
    for field in [
        "- Messages compacted: ",
        "- Tokens before: ",
        "- Tokens after: ",
    ] {
        let count = lines.next()?.strip_prefix(field)?;
        let mut groups = count.split(',');
        let first = groups.next()?;
        if !(1..=3).contains(&first.len())
            || !first.bytes().all(|b| b.is_ascii_digit())
            || !groups.all(|g| g.len() == 3 && g.bytes().all(|b| b.is_ascii_digit()))
        {
            return None;
        }
    }
    lines.next().is_none().then_some("Контекст сокращён")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_bounded_pre_launch_refusal_can_retry() {
        let frame = json!({"jsonrpc":"2.0","id":9,"error":{"code":-32600,"message":"busy","data":{"code":"turn.agent_busy"}}});
        let mut a = Admission::default();
        let start = Instant::now();
        assert!(a.rejected(&frame, start).unwrap());
        assert!(!a.rejected(&frame, start + Duration::from_secs(1)).unwrap());
        assert!(a.rejected(&frame, start + MAX_WAIT).is_err());
        let mut a = Admission {
            activity: true,
            ..Default::default()
        };
        assert!(a.rejected(&frame, start).is_err());
        assert!(a.retry_at.is_none());
    }

    #[test]
    fn late_completion_is_not_a_blanket_retry_grant() {
        let frame = json!({"jsonrpc":"2.0","id":9,"error":{"code":-32600,"message":"busy","data":{"code":"turn.agent_busy"}}});
        for update in [
            json!({"sessionUpdate":"tool_call_update","toolCallId":"new","status":"in_progress"}),
            json!({"sessionUpdate":"tool_call","kind":"execute"}),
            json!({"sessionUpdate":"agent_message_chunk"}),
            json!({"sessionUpdate":"notice"}),
            Value::Null,
        ] {
            let mut observed = Admission::new(true);
            observed.observe(&update);
            assert!(observed.rejected(&frame, Instant::now()).is_err());
            assert!(observed.retry_at.is_none());
        }
        let mut legacy = Admission::default();
        legacy.observe(
            &json!({"sessionUpdate":"tool_call_update","toolCallId":"old","status":"completed"}),
        );
        assert!(legacy.rejected(&frame, Instant::now()).is_err());
        let mut occupied = Admission::default();
        let mut other = frame;
        other["error"]["data"]["code"] = json!("session.occupied");
        let now = Instant::now();
        assert!(occupied.rejected(&other, now).unwrap());
        assert!(occupied
            .rejected(&other, now + Duration::from_secs(15))
            .is_err());
    }

    #[test]
    fn compaction_is_a_whole_local_status_only() {
        let text = "Compaction completed.\n- Messages compacted: 32\n- Tokens before: 82,345\n- Tokens after: 1,111";
        assert_eq!(compaction(text), Some("Контекст сокращён"));
        assert!(compaction(&format!("{text}\nAnswer")).is_none());
        assert!(compaction(&text.replace("82,345", "example")).is_none());
        assert!(compaction("Compacting conversation context… still here").is_none());
    }
}
