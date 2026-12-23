//! Public progress metadata for provider-internal agents. No child chat, prompt or
//! private assistant output is forwarded. Only a stream owned by this turn can update it.
use super::{now, Launch};
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
pub(super) struct Active {
    #[serde(skip)]
    id: String,
    #[serde(skip)]
    run: String,
    #[serde(skip)]
    tool: String,
    #[serde(skip)]
    background: bool,
    title: String,
    note: String,
    provider: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    model: String,
    status: u8,
    native: bool,
}
impl Active {
    // Providers can omit the worker model or send only an inheritance hint.
    // Never use the coordinator's selected next model as a worker model.
    fn observe_model(&mut self, value: &Value) {
        let Some(model) = value.as_str() else { return };
        if (1..=96).contains(&model.len())
            && !matches!(model, "inherit" | "default")
            && model
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
        {
            self.model = model.to_owned();
        }
    }
}
fn label(v: &Value) -> String {
    v.as_str()
        .unwrap_or("")
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(108)
        .collect()
}
fn key(v: &Value) -> String {
    v.as_str()
        .filter(|s| s.len() <= 150 && !s.chars().any(char::is_control))
        .unwrap_or_default()
        .into()
}
fn register(
    items: &mut Vec<Active>,
    id: String,
    provider: &'static str,
    mut title: String,
) -> Option<usize> {
    if id.is_empty() {
        return None;
    }
    if let Some(i) = items.iter().position(|v| v.id == id) {
        return Some(i);
    }
    if items.len() >= 24 {
        return None;
    }
    if title.is_empty() {
        title = format!("Субагент {}", items.len() + 1)
    }
    items.push(Active {
        id,
        run: String::new(),
        tool: String::new(),
        background: false,
        title,
        note: String::new(),
        provider,
        model: String::new(),
        status: 1,
        native: true,
    });
    Some(items.len() - 1)
}
fn claude(items: &mut Vec<Active>, event: &Value) {
    let kind = event["type"].as_str().unwrap_or_default();
    if kind == "system" && event["ambient"] != true {
        let id = key(&event["task_id"]);
        let run = key(&event["run_id"]);
        let tool = key(&event["tool_use_id"]);
        if id.is_empty() {
            return;
        }
        let existing = items
            .iter()
            .position(|i| i.id == id || (!tool.is_empty() && i.id == tool));
        let phase = event["subtype"].as_str().unwrap_or("");
        if phase == "task_started" {
            if event["task_type"] != "local_agent" && event["subagent_type"].as_str().is_none() {
                return;
            }
            let title = label(&event["description"]);
            let Some(i) = existing.or_else(|| register(items, id.clone(), "Claude", title.clone()))
            else {
                return;
            };
            let w = &mut items[i];
            w.id = id;
            w.tool = tool;
            w.run = run;
            w.observe_model(&event["model"]);
            w.background = event["is_backgrounded"] == true;
            if !title.is_empty() {
                w.title = title
            }
            w.note = label(&event["subagent_type"]);
        } else if let Some(i) = existing {
            let w = &mut items[i];
            if !run.is_empty() && !w.run.is_empty() && run != w.run {
                return;
            }
            if phase == "task_notification"
                || phase == "task_updated"
                    && matches!(
                        event["patch"]["status"].as_str(),
                        Some("completed" | "failed" | "killed")
                    )
            {
                items.remove(i);
            } else if phase == "task_progress" {
                w.observe_model(&event["model"]);
                let desc = label(&event["description"]);
                let tool = label(&event["last_tool_name"]);
                if !desc.is_empty() && desc != w.title {
                    w.note = desc
                } else if !tool.is_empty() {
                    w.note = tool
                }
            }
        }
        return;
    }
    if !matches!(kind, "assistant" | "user") {
        return;
    }
    if kind == "assistant" {
        let parent = key(&event["parent_tool_use_id"]);
        if !parent.is_empty() {
            if let Some(worker) = items.iter_mut().find(|w| w.tool == parent) {
                worker.observe_model(&event["message"]["model"]);
            }
        }
    }
    for block in event["message"]["content"].as_array().into_iter().flatten() {
        if block["type"] == "tool_use" && matches!(block["name"].as_str(), Some("Agent" | "Task")) {
            let id = key(&block["id"]);
            if id.is_empty() {
                continue;
            }
            let input = &block["input"];
            if let Some(worker) = items.iter_mut().find(|w| w.tool == id) {
                if worker.model.is_empty() {
                    worker.observe_model(&input["model"]);
                }
                continue;
            }
            if let Some(i) = register(items, id.clone(), "Claude", label(&input["description"])) {
                items[i].tool = id;
                items[i].observe_model(&input["model"]);
                items[i].background = input["run_in_background"] == true;
                items[i].note = label(&input["subagent_type"]);
            }
        } else if block["type"] == "tool_result" {
            let id = key(&block["tool_use_id"]);
            if !id.is_empty() {
                items.retain(|w| w.tool != id || w.background)
            }
        }
    }
}
fn codex(items: &mut Vec<Active>, event: &Value) {
    let action = &event["item"];
    if action["type"] == "subAgentActivity" {
        let id = key(&action["agentThreadId"]);
        if id.is_empty() {
            return;
        }
        match action["kind"].as_str() {
            Some("started" | "interacted") => {
                if let Some(i) = register(items, id, "Codex", label(&action["agentPath"])) {
                    items[i].observe_model(&action["model"]);
                }
            }
            Some("interrupted" | "completed") => items.retain(|w| w.id != id),
            _ => {}
        }
        return;
    }
    if !matches!(
        action["type"].as_str(),
        Some("collabAgentToolCall" | "collab_tool_call")
    ) {
        return;
    }
    let Some(agents) = action["agents_states"]
        .as_object()
        .or_else(|| action["agentsStates"].as_object())
    else {
        return;
    };
    for (id, agent) in agents {
        if id.is_empty() || id.len() > 160 {
            continue;
        }
        match agent["status"].as_str() {
            Some("running" | "pending_init" | "pendingInit") => {
                if let Some(i) = register(items, id.clone(), "Codex", String::new()) {
                    if matches!(action["tool"].as_str(), Some("spawnAgent" | "spawn_agent")) {
                        items[i].observe_model(&action["model"]);
                    }
                    items[i].observe_model(&agent["model"]);
                    items[i].note = if agent["status"] != "running" {
                        "Запускается"
                    } else {
                        "В работе"
                    }
                    .into()
                }
            }
            Some(
                "completed" | "interrupted" | "shutdown" | "errored" | "not_found" | "notFound",
            ) => items.retain(|w| &w.id != id),
            _ => {}
        }
    }
}
impl Launch {
    pub(super) fn observe_workers(&self, provider: &str, event: &Value) {
        if provider == "codex"
            && !matches!(
                event["item"]["type"].as_str(),
                Some("collabAgentToolCall" | "collab_tool_call" | "subAgentActivity")
            )
        {
            return;
        }
        if provider == "claude"
            && !matches!(
                event["type"].as_str(),
                Some("user" | "system" | "assistant")
            )
        {
            return;
        }
        let mut all = self.chats.0.lock().unwrap();
        let Some(t) = all.get_mut(&self.id) else {
            return;
        };
        let active = &mut t.session.native_workers;
        let old = active.clone();
        match provider {
            "claude" => claude(active, event),
            "codex" => codex(active, event),
            _ => return,
        }
        if old != *active {
            t.session.rev += 1;
            t.session.updated = now()
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn model_belongs_to_the_worker_and_never_uses_parent_or_private_content() {
        let mut w = vec![];
        claude(
            &mut w,
            &json!({"type":"assistant","message":{"model":"coordinator","content":[
                {"type":"tool_use","id":"a","name":"Agent","input":{"model":"sonnet","prompt":"private"}},
                {"type":"tool_use","id":"b","name":"Agent","input":{"model":"inherit"}}
            ]}}),
        );
        assert_eq!(json!(w)[0]["model"], "sonnet");
        assert!(json!(w)[1].get("model").is_none());
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_started","task_type":"local_agent","task_id":"job","tool_use_id":"a"}),
        );
        claude(
            &mut w,
            &json!({"type":"assistant","parent_tool_use_id":"a","message":{"model":"claude-sonnet-4-6","content":[{"type":"text","text":"private"}]}}),
        );
        assert_eq!(w.len(), 2);
        assert_eq!(w[0].model, "claude-sonnet-4-6");
        codex(
            &mut w,
            &json!({"item":{"type":"collabAgentToolCall","tool":"spawnAgent","model":"gpt-5.4","agentsStates":{"codex-id":{"status":"running","message":"private"}}}}),
        );
        assert_eq!(w[2].model, "gpt-5.4");
        codex(
            &mut w,
            &json!({"item":{"type":"subAgentActivity","agentThreadId":"codex-id","kind":"started","model":"gpt-5.4-mini"}}),
        );
        codex(
            &mut w,
            &json!({"item":{"type":"collab_tool_call","agents_states":{"codex-id":{"status":"running","model":"private/invalid"}}}}),
        );
        assert_eq!(w.len(), 3);
        assert_eq!(w[2].model, "gpt-5.4-mini");
        assert!(!json!(w).to_string().contains("private"));
        assert!(!json!(w).to_string().contains("coordinator"));
    }
    #[test]
    fn native_lifecycle() {
        let mut w = vec![];
        claude(
            &mut w,
            &json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"a","name":"Agent","input":{"description":"Review","prompt":"secret"}}]}}),
        );
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_started","task_type":"local_bash","task_id":"b","description":"Shell"}),
        );
        for run in ["old", "new"] {
            claude(
                &mut w,
                &json!({"type":"system","subtype":"task_started","task_type":"local_agent","run_id":run,"task_id":"child","tool_use_id":"a","description":"Review"}),
            );
        }
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_notification","task_id":"child","run_id":"old"}),
        );
        assert_eq!(w.len(), 1);
        assert!(!json!(w).to_string().contains("secret"));
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_updated","task_id":"child","run_id":"new","patch":{"status":"completed"}}),
        );
        assert!(w.is_empty());
        for status in ["running", "pending_init", "completed"] {
            codex(
                &mut w,
                &json!({"item":{"type":"collab_tool_call","agents_states":{"id":{"status":status,"message":"secret"}}}}),
            );
            assert_eq!(w.is_empty(), status == "completed")
        }
    }
}
