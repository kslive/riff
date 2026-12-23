//! Only the provider's display channels reach a chat. A phase boundary, a
//! signature, a redacted block or a raw reasoning item has no display text.
use super::{now, Launch, Session};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const LIMIT: usize = 16 * 1024;

#[derive(Clone, Debug, Default, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Phase {
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    summary: String,
    // A final block replaces only its streamed prefix, not previous phases.
    #[serde(skip)]
    streamed: Option<usize>,
}

fn append(dst: &mut String, text: &str) {
    for ch in text.chars() {
        if dst.len() + ch.len_utf8() > LIMIT {
            break;
        }
        if !ch.is_control() || matches!(ch, '\n' | '\t') {
            dst.push(ch);
        }
    }
}

impl Phase {
    pub(super) fn len(&self) -> usize {
        self.summary.len()
    }
    pub(super) fn visible(&self) -> bool {
        !self.summary.trim().is_empty()
    }
    pub(super) fn finish(mut self) -> Option<Self> {
        self.streamed = None;
        self.visible().then_some(self)
    }
    fn new_line(&mut self) {
        if !self.summary.is_empty() && !self.summary.ends_with('\n') {
            append(&mut self.summary, "\n");
        }
    }
    fn delta(&mut self, text: &str) {
        if self.streamed.is_none() {
            self.new_line();
            self.streamed = Some(self.summary.len());
        }
        append(&mut self.summary, text);
    }
    fn complete(&mut self, parts: &[Value], source: Source) {
        let mut final_text = String::new();
        for part in parts {
            let text = match source {
                Source::Codex if part["type"] == "summary_text" => part["text"].as_str(),
                Source::Codex => part.as_str(),
                Source::Claude if part["type"] == "thinking" => part["thinking"].as_str(),
                _ => None,
            };
            let Some(text) = text.map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            if !final_text.is_empty() {
                append(&mut final_text, "\n");
            }
            append(&mut final_text, text);
            if final_text.len() >= LIMIT {
                break;
            }
        }
        let start = self.streamed.take();
        if final_text.is_empty() {
            return;
        }
        if let Some(at) = start {
            self.summary.truncate(at);
        }
        if self.summary == final_text
            || self
                .summary
                .strip_suffix(&final_text)
                .is_some_and(|s| s.ends_with('\n'))
        {
            return;
        }
        self.new_line();
        append(&mut self.summary, &final_text);
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Source {
    Claude,
    Codex,
}
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Signal<'a> {
    Start,
    Delta(&'a str),
    Complete(&'a [Value], Source),
    End,
}
use Signal::*;

pub(super) fn codex<'a>(method: &str, params: &'a Value) -> Option<Signal<'a>> {
    let item = &params["item"];
    match (method, item["type"].as_str()) {
        ("item/started" | "item.started", Some("reasoning")) => Some(Start),
        ("item/completed" | "item.completed", Some("reasoning")) => Some(Complete(
            item["summary"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default(),
            Source::Codex,
        )),
        ("item/reasoning/summaryTextDelta", _) => params["delta"].as_str().map(Delta),
        ("item/reasoning/summaryPartAdded", _)
            if params["summaryIndex"].as_u64().unwrap_or(0) > 0 =>
        {
            Some(Delta("\n"))
        }
        ("item/reasoning/summaryPartAdded" | "item/reasoning/textDelta", _) => Some(Start),
        ("item/started" | "item.started" | "item/agentMessage/delta" | "turn/completed", _) => {
            Some(End)
        }
        _ => None,
    }
}

pub(super) fn claude(frame: &Value) -> Option<Signal<'_>> {
    if frame["parent_tool_use_id"].is_string()
        || frame["agent_id"].is_string()
        || frame["message"]["model"] == "<synthetic>"
        || frame["is_error"] == true
        || !frame["error"].is_null()
    {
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
            // Claude Code runs with showThinkingSummaries. A signature,
            // redacted content or a generic text delta isn't a summary.
            "content_block_delta" if event["delta"]["type"] == "thinking_delta" => {
                event["delta"]["thinking"].as_str().map(Delta)
            }
            "content_block_start" | "content_block_stop" | "message_stop" => Some(End),
            _ => None,
        },
        "assistant" => {
            let parts = frame["message"]["content"].as_array()?;
            if parts.iter().any(|b| b["type"] == "thinking") {
                Some(Complete(parts, Source::Claude))
            } else {
                Some(End)
            }
        }
        "result" => Some(End),
        _ => None,
    }
}

pub(super) fn acp(update: &Value) -> Option<Signal<'_>> {
    match update["sessionUpdate"].as_str()? {
        "agent_thought_chunk" => {
            let part = &update["content"];
            let audience = &part["annotations"]["audience"];
            let public = audience.is_null()
                || audience
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v == "user"));
            if public && part["type"] == "text" {
                part["text"].as_str().map(Delta)
            } else {
                Some(Start)
            }
        }
        "tool_call" | "agent_message_chunk" | "plan" => Some(End),
        _ => None,
    }
}

impl Session {
    fn signal(&mut self, signal: Signal<'_>, at: u64) {
        match signal {
            Start | Delta(_) => {
                if self.thinking_since.is_none() {
                    self.thinking_since = Some(at);
                    if let Some(phase) = self.pending_thinking.as_mut() {
                        phase.streamed = None;
                    }
                } else if signal == Start {
                    return;
                }
                if let Delta(text) = signal {
                    self.pending_thinking
                        .get_or_insert_with(Default::default)
                        .delta(text);
                }
            }
            End | Complete(..) => {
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
                if let Complete(parts, source) = signal {
                    phase.complete(parts, source);
                }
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
    fn time_or_protected_content_never_creates_a_disclosure() {
        let mut s = Session::default();
        for start in [
            claude(&json!({"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"redacted_thinking","data":"private"}}})).unwrap(),
            acp(&json!({"sessionUpdate":"agent_thought_chunk","content":{"type":"text","annotations":{"audience":["assistant"]},"text":"private"}})).unwrap(),
            codex("item/reasoning/textDelta", &json!({"delta":"private"})).unwrap(),
        ] {
            s.signal(start, 11);
            s.signal(Start, 12);
            assert_eq!(json!(s)["thinkingSince"], 11);
            s.signal(End, 62);
            s.push("assistant", "ok", false);
            assert!(s.history.back().unwrap().thinking.is_none());
            assert!(s.thinking_since.is_none());
        }
        let item = json!({"item":{"type":"reasoning","text":"private","content":["private"],"encrypted_content":"private","summary":[{"type":"reasoning_text","text":"private"}]}});
        s.signal(codex("item/completed", &item).unwrap(), 70);
        s.push("tool", "diff", false);
        assert!(s.history.back().unwrap().thinking.is_none());
        for hidden in [
            json!({"parent_tool_use_id":"a"}),
            json!({"agent_id":"b"}),
            json!({"error":"bad"}),
        ] {
            let mut item = hidden;
            item["type"] = json!("assistant");
            item["message"] = json!({"content":[{"type":"thinking","thinking":"private"}]});
            assert!(claude(&item).is_none());
        }
        assert!(!json!(s.history).to_string().contains("private"));
    }

    #[test]
    fn summary_deltas_are_reconciled_with_the_final_block_only_once() {
        let mut s = Session::default();
        let delta = json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Сверяю "}}});
        let complete = json!({"type":"assistant","message":{"content":[
            {"type":"redacted_thinking","data":"private"},
            {"type":"thinking","thinking":"Сверяю детали.","signature":"private"},
            {"type":"text","text":"The answer"}
        ]}});
        s.signal(Start, 10);
        s.signal(claude(&delta).unwrap(), 15);
        assert_eq!(s.pending_thinking.as_ref().unwrap().summary, "Сверяю ");
        assert!(!json!(s).to_string().contains("Сверяю"));
        s.signal(End, 121);
        s.signal(claude(&complete).unwrap(), 125);
        s.signal(claude(&complete).unwrap(), 129);
        s.signal(Delta("Файлы"), 130);
        s.signal(End, 150);
        s.push("tool", "diff", false);
        let last = json!(s.history.back());
        assert_eq!(last["thinking"]["durationMs"], 131);
        assert_eq!(last["thinking"]["summary"], "Сверяю детали.\nФайлы");
        assert!(!last.to_string().contains("private"));
        s.signal(Delta("Next"), 160);
        let item = json!({"item":{"type":"reasoning","summary":[{"type":"summary_text","text":"Next step"},"Draft"],"content":["private"]}});
        s.signal(codex("item/completed", &item).unwrap(), 175);
        s.push("assistant", "Reply", true);
        assert_eq!(
            json!(s.history.back())["thinking"]["summary"],
            "Next step\nDraft"
        );
        s.signal(Delta("Hello "), 180);
        s.signal(Delta("world"), 190);
        s.signal(End, 201);
        s.push("assistant", "New ", true);
        s.push("assistant", "answer", true);
        let last = json!(s.history.back());
        assert_eq!(last["thinking"]["summary"], "Hello world");
        assert_eq!(last["text"], "New answer");
    }

    #[test]
    fn long_summaries_share_the_history_budget_and_keep_utf8_boundaries() {
        let mut s = Session::default();
        let text = "а🔧".repeat(LIMIT);
        for i in 0..28 {
            s.signal(Delta(&text), i);
            s.signal(End, i + 1);
            s.push("tool", "git diff", false);
        }
        assert!(s.pages > 0);
        let last = s.history.back().unwrap().thinking.as_ref().unwrap();
        assert!(last.len() <= LIMIT && last.len() > LIMIT - 4);
        assert!(s.history.iter().map(|m| m.body_bytes()).sum::<usize>() <= 192 * 1024);
        for (_, page) in &s.pending_pages {
            assert!(page.iter().map(|m| m.body_bytes()).sum::<usize>() <= 96 * 1024);
            let restored: Phase = serde_json::from_value(json!(page[0].thinking)).unwrap();
            assert_eq!(restored.summary, last.summary);
        }
    }
}
