//! Public progress metadata for provider-internal agents. No child chat, prompt or
//! private assistant output is forwarded. Only a stream owned by this turn can update it.
use super::{now, Launch, Session};
use serde::{Deserialize, Serialize};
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
    #[serde(skip)]
    hook: String,
    #[serde(skip)]
    hook_only: bool,
    title: String,
    note: String,
    provider: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    model: String,
    status: u8,
    native: bool,
}
// Store a bounded public history separately from the live slot count. No
// provider run IDs, tool inputs, responses or prompts leave this adapter.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Recent {
    title: String,
    provider: String,
    model: String,
    outcome: String,
    at: u64,
}
impl Session {
    // Hook IDs are for local correlation only. A matching stream row takes
    // precedence because its terminal event also includes the actual result.
    pub(super) fn claude_lifecycle(&mut self, arg: &Value) -> bool {
        let id = key(&arg["id"]);
        let kind = label(&arg["kind"]);
        if id.is_empty() || kind.is_empty() {
            return false;
        }
        let workers = &mut self.native_workers;
        match arg["event"].as_str() {
            Some("SubagentStart") => {
                if workers.iter().any(|w| w.id == id || w.hook == id) {
                    return false;
                }
                if let Some(w) = workers.iter_mut().find(|w| {
                    !w.tool.is_empty()
                        && w.id == w.tool
                        && w.hook.is_empty()
                        && (w.note.is_empty() || w.note == kind)
                }) {
                    w.hook = id;
                    return false;
                }
                let Some(i) = register(workers, id.clone(), "Claude", kind) else {
                    return false;
                };
                workers[i].hook = id;
                workers[i].hook_only = true;
            }
            Some("SubagentStop") => {
                let Some(i) = workers.iter().position(|w| w.hook_only && w.hook == id) else {
                    return false;
                };
                let worker = workers.remove(i);
                // Stop alone says nothing about the success of the assignment.
                self.remember_worker(&worker, "unknown");
            }
            _ => return false,
        }
        self.rev += 1;
        self.updated = now();
        true
    }
    fn remember_worker(&mut self, w: &Active, outcome: &str) {
        self.recent_workers.insert(
            0,
            Recent {
                title: w.title.clone(),
                provider: w.provider.into(),
                model: w.model.clone(),
                outcome: outcome.to_owned(),
                at: now(),
            },
        );
        self.recent_workers.truncate(16);
    }
    pub(super) fn retire_workers(&mut self, cancelled: bool) {
        for worker in std::mem::take(&mut self.native_workers) {
            self.remember_worker(&worker, if cancelled { "interrupted" } else { "unknown" });
        }
    }
}

fn terminal(s: &str) -> bool {
    matches!(
        s,
        "completed"
            | "failed"
            | "killed"
            | "cancelled"
            | "stopped"
            | "interrupted"
            | "errored"
            | "shutdown"
    )
}
fn outcome(w: &Active, e: &Value) -> &'static str {
    let item = &e["item"];
    let result = e["message"]["content"].as_array().and_then(|a| {
        a.iter()
            .find(|r| r["type"] == "tool_result" && r["tool_use_id"] == w.tool)
    });
    if let Some(result) = result {
        return if result["is_error"] == true {
            "failed"
        } else {
            "completed"
        };
    }
    let status = [
        &e["status"],
        &e["patch"]["status"],
        &item["kind"],
        &item["agentsStates"][&w.id]["status"],
        &item["agents_states"][&w.id]["status"],
    ]
    .into_iter()
    .find_map(Value::as_str);
    match status {
        Some("completed") => "completed",
        Some("failed" | "errored") => "failed",
        Some("cancelled" | "interrupted" | "killed" | "shutdown" | "stopped") => "interrupted",
        _ => "unknown",
    }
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
        hook: String::new(),
        hook_only: false,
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
        if event["subtype"] == "background_tasks_changed" {
            // A resumed stream may receive a snapshot without task_started.
            // A background shell command is never evidence of a subagent.
            if let Some(tasks) = event["tasks"].as_array() {
                for task in tasks.iter().take(64) {
                    if !task.is_object()
                        || task["ambient"] == true
                        || task["status"].as_str().is_some_and(terminal)
                    {
                        continue;
                    }
                    let mut row = task.clone();
                    if row["task_type"].is_null() {
                        row["task_type"] = row["type"].clone();
                    }
                    row["type"] = "system".into();
                    row["subtype"] = "task_started".into();
                    row["is_backgrounded"] = true.into();
                    claude(items, &row);
                }
                items.retain(|w| {
                    !w.background
                        || w.id == w.tool // awaiting the task ID for an Agent call
                        || tasks.iter().any(|t| {
                            t["task_id"] == w.id && t["ambient"] != true && !t["status"].as_str().is_some_and(terminal)
                        })
                });
            }
            return;
        }
        let id = key(&event["task_id"]);
        let run = key(&event["run_id"]);
        let tool = key(&event["tool_use_id"]);
        if id.is_empty() {
            return;
        }
        let existing = items
            .iter()
            .position(|i| i.id == id || i.hook == id)
            .or_else(|| {
                items
                    .iter()
                    .position(|i| !tool.is_empty() && (i.id == tool || i.tool == tool))
            });
        let phase = event["subtype"].as_str().unwrap_or("");
        if phase == "task_started" || phase == "task_progress" && existing.is_none() {
            if existing.is_none()
                && !matches!(
                    event["task_type"].as_str(),
                    Some("local_agent" | "agent" | "remote_agent" | "teammate")
                )
                && event["subagent_type"].as_str().is_none()
            {
                return;
            }
            let title = label(&event["description"]);
            let Some(i) = existing.or_else(|| register(items, id.clone(), "Claude", title.clone()))
            else {
                return;
            };
            let w = &mut items[i];
            // Run identifiers sort in start order. A delayed snapshot or
            // duplicate start must not restore a superseded run.
            if !run.is_empty() && !w.run.is_empty() && run < w.run {
                return;
            }
            if !run.is_empty() && !w.run.is_empty() && run != w.run {
                w.background = false;
                w.model.clear();
                w.note.clear();
                w.tool.clear();
                w.hook.clear();
            }
            w.hook_only = false;
            w.id = id;
            if !tool.is_empty() {
                w.tool = tool;
            }
            if !run.is_empty() {
                w.run = run;
            }
            w.observe_model(&event["model"]);
            w.background |= event["is_backgrounded"] == true;
            if !title.is_empty() {
                w.title = title
            }
            let kind = label(&event["subagent_type"]);
            if !kind.is_empty() {
                w.note = kind;
            }
        } else if let Some(i) = existing {
            let w = &mut items[i];
            if !run.is_empty() && !w.run.is_empty() && run != w.run {
                return;
            }
            if phase == "task_progress" && !run.is_empty() && w.run.is_empty() {
                w.run = run;
            }
            if phase == "task_updated" && event["patch"]["is_backgrounded"] == true {
                w.background = true;
            }
            if phase == "task_notification"
                || phase == "task_updated"
                    && event["patch"]["status"].as_str().is_some_and(terminal)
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
                if worker.title.starts_with("Субагент ") {
                    let description = label(&input["description"]);
                    if !description.is_empty() {
                        worker.title = description;
                    }
                }
                if worker.note.is_empty() {
                    worker.note = label(&input["subagent_type"]);
                }
                worker.background |= input["run_in_background"] == true;
                if worker.model.is_empty() {
                    worker.observe_model(&input["model"]);
                }
                continue;
            }
            let kind = label(&input["subagent_type"]);
            let hook = items
                .iter()
                .position(|w| w.hook_only && (w.title == kind || kind.is_empty()));
            if let Some(i) =
                hook.or_else(|| register(items, id.clone(), "Claude", label(&input["description"])))
            {
                if items[i].hook_only {
                    let title = label(&input["description"]);
                    if !title.is_empty() {
                        items[i].title = title;
                    }
                    items[i].hook_only = false;
                }
                items[i].tool = id;
                items[i].observe_model(&input["model"]);
                items[i].background = input["run_in_background"] == true;
                items[i].note = label(&input["subagent_type"]);
            }
        } else if block["type"] == "tool_result" {
            let id = key(&block["tool_use_id"]);
            if !id.is_empty() {
                items.retain(|w| w.tool != id || (w.background && block["is_error"] != true))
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
            let removed = old
                .iter()
                .filter(|w| {
                    !active
                        .iter()
                        .any(|live| w.id == live.id || !w.tool.is_empty() && w.tool == live.tool)
                })
                .collect::<Vec<_>>();
            let changed = !removed.is_empty() || active.len() != old.len();
            let receipt = |w: &Active| {
                if w.tool.is_empty() {
                    w.id.clone()
                } else {
                    w.tool.clone()
                }
            };
            let mut events = active
                .iter()
                .filter(|w| {
                    !old.iter()
                        .any(|v| v.id == w.id || !v.tool.is_empty() && v.tool == w.tool)
                })
                .map(|w| (receipt(w), "running"))
                .collect::<Vec<_>>();
            for w in removed {
                let result = outcome(w, event);
                events.push((
                    receipt(w),
                    if result == "completed" {
                        "returned"
                    } else {
                        result
                    },
                ));
                t.session.remember_worker(w, result);
            }
            t.session.rev += 1;
            t.session.updated = now();
            if changed {
                self.chats.checkpoint(t);
            }
            drop(all);
            for (id, status) in events {
                self.observe_operation(&id, "worker", status);
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn claude_hook_reconciles_tool_then_task_then_completion() {
        let start = json!({"event":"SubagentStart","id":"id-1","kind":"review"});
        let end = json!({"event":"SubagentStop","id":"id-1","kind":"review"});
        let tool = json!({"type":"assistant","message":{"content":[
            {"type":"tool_use","id":"tool-1","name":"Agent","input":{"description":"Review UI","subagent_type":"review"}}
        ]}});
        let task = json!({"type":"system","subtype":"task_started","task_type":"local_agent","tool_use_id":"tool-1","task_id":"id-1","description":"Review UI"});
        for order in [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [2, 0, 1],
            [2, 1, 0],
            [1, 2, 0],
        ] {
            let mut s = Session::default();
            for action in order {
                match action {
                    0 => {
                        s.claude_lifecycle(&start);
                    }
                    1 => claude(&mut s.native_workers, &tool),
                    _ => claude(&mut s.native_workers, &task),
                }
                assert_eq!(s.native_workers.len(), 1);
            }
            assert_eq!(s.native_workers[0].title, "Review UI");
            assert!(!s.claude_lifecycle(&end));
            claude(
                &mut s.native_workers,
                &json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool-1"}]}}),
            );
            assert!(s.native_workers.is_empty());
            assert!(!s.claude_lifecycle(&end));
        }
    }

    #[test]
    fn claude_background_without_run_id_has_authoritative_membership() {
        let mut workers = vec![];
        let snapshot = json!({"type":"system","subtype":"background_tasks_changed","tasks":[
            {"task_type":"local_agent","task_id":"a","subagent_type":"Explore","description":"Task A"},
            {"task_type":"local_agent","task_id":"b","ambient":true},
            {"task_type":"local_bash","task_id":"shell"},
            {"task_type":"mcp_task","task_id":"tool"}
        ]});
        claude(&mut workers, &snapshot);
        claude(&mut workers, &snapshot);
        assert_eq!(workers.len(), 1);
        assert_eq!(workers[0].title, "Task A");
        claude(
            &mut workers,
            &json!({"type":"system","subtype":"background_tasks_changed","tasks":[]}),
        );
        assert!(workers.is_empty());
    }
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
    fn resumed_background_agents_are_not_shells_or_active_after_restore() {
        let mut s = Session::default();
        let snapshot = json!({"type":"system","subtype":"background_tasks_changed","tasks":[
            {"type":"local_bash","task_id":"ignore","run_id":"s","status":"running"},
            {"type":"local_agent","task_id":"agent1","run_id":"r","description":"Verify UI","status":"running"},
            {"type":"local_agent","task_id":"agent2","run_id":"r","status":"completed"}
        ]});
        claude(&mut s.native_workers, &snapshot);
        claude(&mut s.native_workers, &snapshot);
        assert_eq!(s.native_workers.len(), 1);
        assert_eq!(s.native_workers[0].title, "Verify UI");
        let mut copy = s.clone();
        copy.retire_workers(false);
        assert!(copy.native_workers.is_empty());
        assert_eq!(copy.recent_workers[0].outcome, "unknown");
        assert!(!json!(copy.recent_workers).to_string().contains("agent1"));
        assert_eq!(s.native_workers.len(), 1);
        claude(
            &mut s.native_workers,
            &json!({"type":"system","subtype":"background_tasks_changed","tasks":[]}),
        );
        assert!(s.native_workers.is_empty());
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
        for run in ["run01", "run02", "run01"] {
            claude(
                &mut w,
                &json!({"type":"system","subtype":"task_started","task_type":"local_agent","run_id":run,"task_id":"child","tool_use_id":"a","description":"Review"}),
            );
        }
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_notification","task_id":"child","run_id":"run01"}),
        );
        assert_eq!(w.len(), 1);
        assert!(!json!(w).to_string().contains("secret"));
        claude(
            &mut w,
            &json!({"type":"system","subtype":"task_updated","task_id":"child","run_id":"run02","patch":{"status":"completed"}}),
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
