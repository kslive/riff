//! Observe phase boundaries only. Never copy a provider's private thinking,
//! encrypted content, signatures or thought deltas to a session or message.
use super::{now, Launch, Session};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Phase {
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    summary: String,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Signal<'a> {
    Start,
    End,
    // Codex exposes this explicitly as the public summary, separate from content.
    Summary(&'a [Value]),
    Observed,
}
use Signal::*;

pub(super) fn codex<'a>(method: &str, item: &'a Value) -> Option<Signal<'a>> {
    match (method, item["type"].as_str()) {
        ("item/started" | "item.started", Some("reasoning")) => Some(Start),
        ("item/completed" | "item.completed", Some("reasoning")) => Some(Summary(
            item["summary"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default(),
        )),
        (
            "item/reasoning/summaryTextDelta"
            | "item/reasoning/summaryPartAdded"
            | "item/reasoning/textDelta",
            _,
        ) => Some(Start),
        ("item/started" | "item.started" | "item/agentMessage/delta" | "turn/completed", _) => {
            Some(End)
        }
        _ => None,
    }
}

pub(super) fn claude(frame: &Value) -> Option<Signal<'static>> {
    if frame["parent_tool_use_id"].is_string() || frame["agent_id"].is_string() {
        return None;
    }
    let event = &frame["event"];
    match frame["type"].as_str()? {
        "stream_event" => match event["type"].as_str()? {
            "content_block_start"
                if matches!(
                    event["content_block"]["type"].as_str(),
                    Some("thinking" | "redacted_thinking")
                ) =>
            {
                Some(Start)
            }
            "content_block_delta" if event["delta"]["type"] == "thinking_delta" => Some(Start),
            "content_block_start" | "content_block_stop" | "message_stop" => Some(End),
            _ => None,
        },
        "assistant" => {
            if frame["message"]["content"]
                .as_array()?
                .iter()
                .any(|b| matches!(b["type"].as_str(), Some("thinking" | "redacted_thinking")))
            {
                Some(Observed)
            } else {
                Some(End)
            }
        }
        "result" => Some(End),
        _ => None,
    }
}
pub(super) fn acp(update: &Value) -> Option<Signal<'static>> {
    match update["sessionUpdate"].as_str()? {
        "agent_thought_chunk" => Some(Start),
        "tool_call" | "agent_message_chunk" | "plan" => Some(End),
        _ => None,
    }
}

impl Session {
    fn signal(&mut self, signal: Signal<'_>, at: u64) {
        if signal == Start {
            if self.thinking_since.is_some() {
                return;
            }
            self.thinking_since = Some(at);
        } else {
            let since = self.thinking_since.take();
            if since.is_none() && signal == End {
                return;
            }
            let phase = self.pending_thinking.get_or_insert_with(Default::default);
            if let Some(start) = since {
                let ms = at.saturating_sub(start);
                if ms > 0 {
                    phase.duration_ms = Some(phase.duration_ms.unwrap_or(0).saturating_add(ms));
                }
            }
            if let Summary(parts) = signal {
                // Only the typed summary channel. A free-form CLI reasoning
                // item, thought body or model-generated tool name isn't one.
                phase.summary = parts
                    .iter()
                    .filter_map(Value::as_str)
                    .take(4)
                    .flat_map(|s| s.chars().chain(['\n']))
                    .take(800)
                    .filter(|c| !c.is_control() || *c == '\n')
                    .collect::<String>()
                    .trim()
                    .into();
            }
        }
        self.rev += 1;
        self.updated = at;
    }
}

impl Launch {
    pub(super) fn observe_thinking(&self, signal: Option<Signal<'_>>) {
        let Some(signal) = signal else { return };
        if let Some(t) = self.chats.0.lock().unwrap().get_mut(&self.id) {
            if !t.stop.load(std::sync::atomic::Ordering::Relaxed) {
                t.session.signal(signal, now());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn thinking_is_observed_without_retaining_private_payloads() {
        let mut s = Session::default();
        for start in [
            claude(
                &json!({"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"thinking","thinking":"private"}}}),
            ),
            acp(&json!({"sessionUpdate":"agent_thought_chunk","content":{"text":"private"}})),
            codex(
                "item/started",
                &json!({"type":"reasoning","content":["private"]}),
            ),
        ] {
            s.signal(start.unwrap(), 11);
            s.signal(Start, 12);
            assert_eq!(json!(s)["thinkingSince"], 11);
            s.signal(End, 62);
            s.push("assistant", "ok", false);
            assert_eq!(json!(s.history.back())["thinking"]["durationMs"], 51);
            assert!(!json!(s.history).to_string().contains("private"));
            assert!(s.thinking_since.is_none());
        }
        let item = json!({"type":"reasoning","summary":["Reviewing files"],"content":["private"]});
        s.signal(codex("item/completed", &item).unwrap(), 70);
        s.push("tool", "git diff", false);
        assert_eq!(
            json!(s.history.back())["thinking"]["summary"],
            "Reviewing files"
        );
        assert!(!json!(s.history).to_string().contains("private"));
        assert!(claude(&json!({"type":"assistant","parent_tool_use_id":"a","message":{"content":[{"type":"thinking"}]}})).is_none());
    }
}
