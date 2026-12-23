//! Short, turn-scoped Claude reminders. Never write a report on the agent's
//! behalf, pass tool output to the host, or change the user's Claude settings.
use super::{chats::control, journal};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufReader, Read};
use std::path::Path;

const GAP: u64 = 120_000;
const ACTIONS: u32 = 12;

// A resumed CLI can reuse the previous system prompt. Send the live plan
// marker with the turn, separate from the user's saved message. Use only
// server-owned numbers, never user-supplied step text or tool output.
pub(super) fn context(state: &Path, key: &str) -> Option<String> {
    let run = journal::load(state)
        .ok()?
        .into_iter()
        .find(|r| r.id == key && r.status != "done")?;
    Some(format!("This chat has an unfinished Riff plan ({} steps, revision {}). Call mcp__cove__progress_read first. If work continues, reconcile active steps and estimates with mcp__cove__progress_report by id before further project work, including after an interruption. Only report verified changes. A status question does not by itself resume work.", run.total, run.rev))
}

pub(super) struct Checkpoint {
    since: u64,
    actions: u32,
    reminded: bool,
}

impl Checkpoint {
    pub(super) fn new(now: u64) -> Self {
        Self {
            since: now,
            actions: 0,
            reminded: false,
        }
    }

    // At most one reminder in a burst, even when parallel tools finish at
    // the same time. Only read the journal at a checkpoint, outside the lock.
    pub(super) fn due(&mut self, now: u64) -> Option<u64> {
        self.actions = self.actions.saturating_add(1);
        let age = now.saturating_sub(self.since);
        if age < GAP && (self.actions < ACTIONS || self.reminded && age < 60_000) {
            return None;
        }
        self.actions = 0;
        self.reminded = true;
        Some(std::mem::replace(&mut self.since, now))
    }
}

pub(super) fn needs_report(dir: &Path, key: &str, since: u64, now: u64) -> bool {
    journal::load(dir).is_ok_and(|runs| {
        runs.iter().any(|r| {
            r.id == key
                && r.status == "working"
                && r.detailed
                && r.step < r.total
                && !r.blocked()
                && (r.last_report_at() < since || now.saturating_sub(r.last_report_at()) >= GAP)
        })
    })
}

// Claude supplies tool inputs and results on stdin. Ignore them, including
// nested agent calls. A missing or retired coordinator is a silent no-op.
#[derive(Deserialize)]
struct Event {
    hook_event_name: String,
    agent_id: Option<serde::de::IgnoredAny>,
}

pub fn post_tool() -> Option<Value> {
    let input = BufReader::new(std::io::stdin().lock().take(1024 * 1024));
    let event: Event = serde_json::from_reader(input).ok()?;
    if event.hook_event_name != "PostToolUse" || event.agent_id.is_some() {
        return None;
    }
    let key = std::env::var("COVE_RUN").ok()?;
    let turn = std::env::var("COVE_PROGRESS_TURN").ok()?;
    if control::call(&key, "progress_checkpoint", &json!({"turn":turn})).ok()? != true {
        return None;
    }
    Some(json!({"hookSpecificOutput": {
        "hookEventName":"PostToolUse",
        "additionalContext":"Riff Progress checkpoint. Read mcp__cove__progress_read now. If work advanced, report verified changes with mcp__cove__progress_report using updates by exact id before more project work. Check every active branch, keep the same plan and revise elapsed estimates. Do not invent progress or retry completed actions."
    }}))
}

// A CLI hook is a fallback for transports which don't emit a full Agent
// tool call. Use only its lifecycle metadata. Never open the transcript
// or forward the hook's prompt, result, filesystem paths or session ID.
#[derive(Deserialize)]
struct SubagentEvent {
    hook_event_name: String,
    agent_id: String,
    agent_type: String,
}

pub fn subagent() {
    let input = BufReader::new(std::io::stdin().lock().take(1024 * 1024));
    let Ok(event) = serde_json::from_reader::<_, SubagentEvent>(input) else {
        return;
    };
    let (Ok(key), Ok(turn)) = (
        std::env::var("COVE_RUN"),
        std::env::var("COVE_PROGRESS_TURN"),
    ) else {
        return;
    };
    if !matches!(
        event.hook_event_name.as_str(),
        "SubagentStart" | "SubagentStop"
    ) || event.agent_id.is_empty()
        || event.agent_id.len() > 150
        || event.agent_type.len() > 108
    {
        return;
    }
    let _ = control::call(
        &key,
        "claude_subagent",
        &json!({
            "turn":turn, "event":event.hook_event_name,
            "id":event.agent_id, "kind":event.agent_type,
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn throttle_bursts_and_remind_after_a_long_command() {
        let mut checkpoint = Checkpoint::new(1);
        for _ in 1..ACTIONS {
            assert_eq!(checkpoint.due(500), None);
        }
        assert_eq!(checkpoint.due(501), Some(1));
        for _ in 0..50 {
            assert_eq!(checkpoint.due(502), None);
        }
        assert_eq!(checkpoint.due(61_000), Some(501));
        assert_eq!(checkpoint.due(61_000 + GAP), Some(61_000));
    }

    #[test]
    fn check_only_the_active_plan_and_never_repeat_its_content() -> anyhow::Result<()> {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path();
        let change = |op, args| journal::change(dir, "current", op, &args);
        let state = change(
            "progress_start",
            json!({
                "title":"untrusted", "total":1, "steps":["untrusted"], "minutes":[3]
            }),
        )?;
        let start = state["started"].as_u64().unwrap();
        assert!(context(dir, "other").is_none());
        assert!(!context(dir, "current").unwrap().contains("untrusted"));
        assert!(!needs_report(dir, "current", start, start + 1));
        assert!(needs_report(dir, "current", start, start + GAP));
        assert!(!needs_report(dir, "other", start, start + GAP));
        assert_eq!(journal::load(dir)?[0].rev, 1);
        change(
            "progress_report",
            json!({"note":"Wait","updates":[{"id":"T01","status":"blocked"}]}),
        )?;
        assert!(!needs_report(dir, "current", start, start + 2 * GAP));
        change(
            "progress_report",
            json!({"note":"Checked","updates":[{"id":"T01","status":"done"}]}),
        )?;
        change("progress_finish", json!({"note":"Finished"}))?;
        assert!(!needs_report(dir, "current", start, start + 3 * GAP));
        assert!(context(dir, "current").is_none());
        Ok(())
    }
}
