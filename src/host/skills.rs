//! Host-owned instructions. Only the operator's current request is used to
//! suggest a phase. A suggestion never schedules work or changes a grant.
use super::journal;
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

struct Skill {
    name: &'static str,
    description: &'static str,
    body: &'static str,
}
include!(concat!(env!("OUT_DIR"), "/riff_skills.rs"));
const VERSION: &str = "1";
pub(super) fn manifest() -> Value {
    json!({"version":VERSION,"count":PACK.len(),"build":crate::ota::current()})
}
pub(super) fn names() -> Vec<&'static str> {
    PACK.iter().map(|s| s.name).collect()
}
fn get(name: &str) -> Option<&'static Skill> {
    PACK.iter().find(|s| s.name == name)
}
pub(super) fn read(arg: &Value) -> Result<Value> {
    ensure!(
        arg.is_null()
            || arg
                .as_object()
                .is_some_and(|o| o.keys().all(|k| k == "name")),
        "expected only name"
    );
    let mut result = manifest();
    if let Some(name) = arg.get("name") {
        let s = get(name.as_str().context("missing skill name")?)
            .context("unknown built-in Riff skill")?;
        result["name"] = json!(s.name);
        result["description"] = json!(s.description);
        result["instruction"] = json!(s.body.trim());
    } else {
        result["skills"] = Value::Array(
            PACK.iter()
                .map(|s| json!({"name":s.name,"description":s.description}))
                .collect(),
        );
    }
    Ok(result)
}

// Capability contract, independent of model, account and effort. An adapter
// without tool calls can receive a single phase through its text channel.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Channel {
    Tools,
    Text,
    Unavailable,
}
impl Channel {
    pub(super) fn new(input: bool, tools: bool) -> Self {
        match (input, tools) {
            (false, _) => Self::Unavailable,
            (true, true) => Self::Tools,
            (true, false) => Self::Text,
        }
    }
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Delivery {
    version: String,
    build: u32,
    channel: String,
    count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    offered: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    custom: Option<String>,
    discovered: bool,
    reads: Vec<String>,
}
impl Delivery {
    pub(super) fn observed(&mut self, name: Option<&str>) -> Result<()> {
        if let Some(name) = name {
            get(name).context("unknown Riff skill")?;
            self.record(name);
        } else {
            self.discovered = true;
        }
        Ok(())
    }
    // Called only after a successful scoped lookup, never with raw MCP input.
    pub(super) fn record(&mut self, name: &str) {
        if self.reads.len() < 96 && !self.reads.iter().any(|v| v == name) {
            self.reads.push(name.to_owned());
        }
    }
}

mod intent;
pub(super) mod local;
#[cfg(test)]
mod local_tests;
use intent::suggest;
pub(super) use intent::{cancel, quick};

pub(super) fn prepare(
    state: &Path,
    key: &str,
    text: &str,
    plan: bool,
    channel: Channel,
) -> (Delivery, String) {
    let mut d = Delivery {
        version: VERSION.into(),
        build: crate::ota::current(),
        channel: match channel {
            Channel::Tools => "mcp",
            Channel::Text => "text",
            Channel::Unavailable => "unavailable",
        }
        .into(),
        count: if channel == Channel::Unavailable {
            0
        } else {
            PACK.len()
        },
        ..Default::default()
    };
    if channel == Channel::Unavailable || cancel(text) {
        return (d, String::new());
    }
    let mut prompt = String::new();
    if channel == Channel::Text {
        prompt.push_str("Use the user's language. Follow permissions and cancellations first. Preserve active commitments, answer simple questions directly, stop at a requested plan. Check actual outcomes and report any unavailable tools. Give observable progress for multi-step work.\n");
    }
    let run = journal::load(state).ok().and_then(|runs| {
        runs.into_iter()
            .find(|r| r.id == key && r.status == "working")
    });
    if let Some(r) = &run {
        prompt.push_str(&journal::task_context(r, channel == Channel::Tools));
    }
    if let Some(skill) = suggest(text, plan, run.is_some()).and_then(get) {
        d.offered = Some(skill.name.into());
        prompt.push_str(&format!("Riff Skills v{VERSION} · {}. Guidance only for this phase, if relevant. No new permissions.\n{}\n\n",skill.name,skill.body.trim()));
    } else if !quick(text) && channel == Channel::Tools {
        prompt.push_str("Riff Skills: use mcp__cove__skill_read for relevant guidance on substantive work. Honor cancellations and existing permissions.\n\n");
    }
    (d, prompt)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn channels_are_bound_to_the_executing_host() -> Result<()> {
        let home = tempfile::tempdir()?;
        let key = "chat-clean";
        let index = read(&json!({}))?;
        let list = index["skills"].as_array().unwrap();
        assert_eq!(list.len(), 24);
        for skill in list {
            assert!(skill.get("instruction").is_none());
            let full = read(&json!({"name":skill["name"]}))?;
            assert!(!full["instruction"].as_str().unwrap().is_empty());
            assert_eq!(full["build"], crate::ota::current());
        }
        for args in [
            json!({"name":"../../file"}),
            json!({"name":null}),
            json!({"id":"verify-change"}),
        ] {
            assert!(read(&args).is_err());
        }
        for tools in [false, true] {
            let (mut d, hint) = prepare(
                home.path(),
                key,
                "Fix the layout",
                false,
                Channel::new(true, tools),
            );
            assert_eq!(d.offered.as_deref(), Some("verify-change"));
            assert!(hint.contains("verify-change"));
            assert!(d.reads.is_empty());
            assert!(!d.discovered);
            d.observed(None)?;
            d.observed(Some("exercise-ui"))?;
            d.observed(Some("exercise-ui"))?;
            assert_eq!(d.reads, ["exercise-ui"]);
            assert!(d.discovered);
            assert!(d.observed(Some("unknown")).is_err());
            let (none, empty) = prepare(
                home.path(),
                key,
                "Fix the layout",
                false,
                Channel::new(false, tools),
            );
            assert_eq!(none.channel, "unavailable");
            assert_eq!(none.count, 0);
            assert!(empty.is_empty());
        }
        assert_eq!(
            suggest("Исправь дефект и проверь", false, false),
            Some("verify-change")
        );
        assert_eq!(suggest("Почини экран", true, false), Some("plan-work"));
        for text in [
            "What is a token?",
            "ну что?",
            "Translate \"deploy this\"",
            "стоп!",
            "cancel",
        ] {
            assert_eq!(suggest(text, false, true), None);
        }
        assert!(journal::load(home.path())?.is_empty());
        Ok(())
    }

    // Optional routing diagnostic. Pass a JSON array of prompts only. Expected
    // answers and the score belong outside the host and provider contexts.
    #[test]
    fn route_probe() -> Result<()> {
        if let Some(path) = std::env::var_os("RIFF_SKILL_PROBE") {
            let items: Vec<String> = serde_json::from_slice(&std::fs::read(path)?)?;
            let actual: Vec<_> = items.iter().map(|s| suggest(s, false, false)).collect();
            println!("ROUTES {}", json!(actual));
        }
        Ok(())
    }
}
