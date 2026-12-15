//! Codex app-server v2. Each process, thread and pending choice belongs to
//! exactly one Riff conversation. Never fall back to exec after sending a turn.
use super::{journal, Acp, Catalog, Launch, StdioClient, Turn};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

fn policy(turn: &Turn) -> (&'static str, &'static str, &'static str, Value) {
    if turn.plan {
        return (
            "never",
            "user",
            "read-only",
            json!({"type":"readOnly","networkAccess":false}),
        );
    }
    if turn.permission_mode == "full-access" {
        return (
            "never",
            "user",
            "danger-full-access",
            json!({"type":"dangerFullAccess"}),
        );
    }
    let reviewer = if turn.permission_mode == "auto" {
        "auto_review"
    } else {
        "user"
    };
    (
        "on-request",
        reviewer,
        "workspace-write",
        json!({"type":"workspaceWrite","networkAccess":false}),
    )
}
impl Launch {
    fn connect_codex(
        &self,
        catalog: &Catalog,
        turn: &Turn,
        external: &mut Option<String>,
    ) -> Result<Acp> {
        let mut profile = self.profile.clone();
        profile.model = None;
        let argv = catalog.launch(&profile, &self.state, &self.id, self.slot)?;
        let mut cmd = self.command(&argv)?;
        let mut client = StdioClient::spawn(cmd.arg("app-server"))?;
        client.call("initialize",json!({"clientInfo":{"name":"cove","title":"Riff","version":env!("CARGO_PKG_VERSION")}}),Duration::from_secs(30))?;
        client.notify("initialized")?;
        let (approval, reviewer, sandbox, _) = policy(turn);
        let mut params = json!({"cwd":self.root,"sandbox":sandbox,"approvalPolicy":approval,"approvalsReviewer":reviewer});
        if let Some(model) = &turn.model {
            params["model"] = json!(model);
        }
        let method = if let Some(id) = external.as_ref() {
            params["threadId"] = json!(id);
            params["excludeTurns"] = json!(true);
            "thread/resume"
        } else {
            "thread/start"
        };
        let started = client.call(method, params, Duration::from_secs(60))?;
        let id = started["thread"]["id"]
            .as_str()
            .filter(|s| journal::id(s))
            .context("missing thread")?;
        ensure!(external.as_deref().is_none_or(|v| v == id), "wrong thread");
        *external = Some(id.to_owned());
        Ok(Acp {
            client,
            id: id.to_owned(),
            model: turn.model.clone(),
            default_model: None,
            config: json!({"workerActions":catalog.worker_actions}),
        })
    }
    fn codex_request(
        &self,
        method: &str,
        p: &Value,
        details: &HashMap<String, Value>,
    ) -> Result<Value> {
        let detail = details.get(p["itemId"].as_str().unwrap_or_default());
        let reply = match method {
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
                let file = method.contains("fileChange");
                let input = if file {
                    json!({"changes":detail,"grantRoot":p["grantRoot"],"reason":p["reason"]})
                } else {
                    json!({"command":p.get("command").filter(|v|v.is_string()).or(detail),"cwd":p["cwd"],"reason":p["reason"],"network":p["networkApprovalContext"]})
                };
                let known = if file {
                    detail.is_some() || p["grantRoot"].is_string()
                } else {
                    input["command"].is_string() || p["networkApprovalContext"].is_object()
                };
                let yes = known
                    && self.chats.confirm(
                        &self.id,
                        if file {
                            "Изменить файлы"
                        } else {
                            "Выполнить команду"
                        },
                        &input,
                    );
                json!({"decision":if yes{"accept"}else{"decline"}})
            }
            "item/permissions/requestApproval" => {
                let perms = &p["permissions"];
                let yes = perms.is_object()
                    && self.chats.confirm(
                        &self.id,
                        "Доступ на время запроса",
                        &json!({"permissions":perms,"reason":p["reason"],"cwd":p["cwd"]}),
                    );
                json!({"scope":"turn","permissions":if yes{perms.clone()}else{json!({})}})
            }
            "item/tool/requestUserInput" => {
                let mut answers = BTreeMap::new();
                let questions = p["questions"]
                    .as_array()
                    .filter(|list| list.len() <= 3)
                    .context("invalid questions")?;
                for q in questions {
                    let id = q["id"]
                        .as_str()
                        .filter(|id| !id.is_empty() && id.len() <= 256)
                        .context("missing question ID")?;
                    let answer = self.chats.answer_question(&self.id, q);
                    answers.insert(
                        id,
                        json!({"answers":answer.into_iter().collect::<Vec<_>>()}),
                    );
                }
                json!({"answers":answers})
            }
            "mcpServer/elicitation/request" => {
                let empty = p["requestedSchema"]["properties"]
                    .as_object()
                    .is_some_and(|t| t.is_empty());
                let yes = empty
                    && p["mode"] == "form"
                    && self.chats.confirm(
                        &self.id,
                        "Запрос MCP",
                        &json!({"server":p["serverName"],"message":p["message"]}),
                    );
                if yes {
                    json!({"action":"accept","content":{}})
                } else {
                    json!({"action":"decline"})
                }
            }
            _ => bail!("unsupported provider request"),
        };
        Ok(reply)
    }
    pub(super) fn codex_turn(
        &self,
        catalog: &Catalog,
        turn: &Turn,
        stop: &AtomicBool,
        slot: &mut Option<Acp>,
        external: &mut Option<String>,
        mut push: impl FnMut(&'static str, &str, bool),
    ) -> Result<()> {
        if slot.as_mut().is_some_and(|s| {
            s.model != turn.model
                || s.config["workerActions"] != catalog.worker_actions
                || !s.client.alive()
        }) {
            *slot = None
        }
        if slot.is_none() {
            *slot = Some(self.connect_codex(catalog, turn, external)?)
        }
        let link = slot.as_mut().unwrap();
        let thread = &link.id;
        let client = &mut link.client;
        ensure!(!stop.load(Ordering::Relaxed), "stopped before submission");
        let (approval, reviewer, _, sandbox) = policy(turn);
        let mut items = vec![json!({"type":"text","text":turn.prompt()})];
        items.extend(
            turn.files
                .images()
                .map(|p| json!({"type":"localImage","path":p})),
        );
        let mut params = json!({"threadId":thread,"input":items,"approvalPolicy":approval,"approvalsReviewer":reviewer,"sandboxPolicy":sandbox});
        let caps = super::super::preferences::capabilities(&self.profile, turn.model.as_deref());
        // The server carries effort into later turns. Restore the advertised
        // default explicitly when the user has reset the selector.
        if !turn.effort.is_empty() {
            params["effort"] = json!(turn.effort)
        } else if let Some(default) = caps.default_effort {
            params["effort"] = json!(default)
        }
        if !turn.service_tier.is_empty() {
            params["serviceTierForTurn"] = json!(turn.service_tier)
        }
        if let Some(model) = &turn.model {
            params["model"] = json!(model)
        }
        let seq = client.start_request("turn/start", params)?;
        let mut turn_id = None::<String>;
        let deadline = Instant::now() + Duration::from_secs(75);
        let mut messages = HashMap::<String, String>::new();
        let mut details = HashMap::<String, Value>::new();
        loop {
            if stop.load(Ordering::Relaxed) {
                if let Some(id) = turn_id {
                    let _ = client
                        .start_request("turn/interrupt", json!({"threadId":thread,"turnId":id}));
                }
                bail!("stopped")
            }
            ensure!(
                turn_id.is_some() || Instant::now() < deadline,
                "no turn response"
            );
            let Some(frame) = client.receive(Duration::from_millis(100))? else {
                continue;
            };
            let Some(method) = frame["method"].as_str() else {
                if frame["id"] == seq {
                    ensure!(frame.get("error").is_none(), "turn rejected");
                    let id = frame["result"]["turn"]["id"]
                        .as_str()
                        .context("missing turn ID")?;
                    ensure!(
                        turn_id.as_deref().is_none_or(|s| s == id),
                        "unexpected turn ID"
                    );
                    turn_id = Some(id.to_owned());
                }
                continue;
            };
            let p = &frame["params"];
            let incoming = p["turnId"].as_str().or_else(|| p["turn"]["id"].as_str());
            if method == "turn/started" && p["threadId"] == *thread && turn_id.is_none() {
                turn_id = incoming.map(str::to_string)
            }
            let belongs = p["threadId"] == *thread
                && turn_id
                    .as_deref()
                    .is_some_and(|current| incoming.is_none_or(|id| current == id));
            if let Some(id) = frame.get("id") {
                let safe = belongs && incoming.is_some();
                let answer = safe
                    .then(|| self.codex_request(method, p, &details))
                    .and_then(Result::ok);
                let body = if let Some(v) = answer {
                    json!({"jsonrpc":"2.0","id":id,"result":v})
                } else {
                    json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unsupported or expired request"}})
                };
                client.send(body)?;
                continue;
            }
            if !belongs {
                continue;
            }
            let item = &p["item"];
            let id = item["id"].as_str().unwrap_or_default();
            match method {
                "thread/tokenUsage/updated" => {
                    let u = &p["tokenUsage"];
                    self.usage(
                        u["last"]["totalTokens"].as_u64(),
                        u["modelContextWindow"].as_u64(),
                    );
                }
                "item/commandExecution/outputDelta" => {
                    if let (Some(key), Some(data)) = (p["itemId"].as_str(), p["delta"].as_str()) {
                        self.append_output(key, data);
                    }
                }
                "item/agentMessage/delta" => {
                    let Some(key) = p["itemId"].as_str() else {
                        continue;
                    };
                    let delta = p["delta"].as_str().unwrap_or_default();
                    if !delta.is_empty() && messages.len() < 64 {
                        let current = messages.entry(key.into()).or_default();
                        if current.len() + delta.len() <= 64 * 1024 {
                            push("assistant", delta, !current.is_empty());
                            current.push_str(delta);
                        }
                    }
                }
                "item/started" | "item/completed" => {
                    let kind = item["type"].as_str().unwrap_or_default();
                    if kind == "collabAgentToolCall" || kind == "subAgentActivity" {
                        self.observe_workers("codex", p);
                    }
                    if method == "item/started" {
                        if kind == "commandExecution" {
                            self.begin_command(id, item)
                        }
                        if details.len() < 64 {
                            let data = match kind {
                                "commandExecution" => &item["command"],
                                "fileChange" => &item["changes"],
                                _ => continue,
                            };
                            if !data.is_null() && data.to_string().len() <= 8192 {
                                details.insert(id.to_owned(), data.clone());
                            }
                        }
                        continue;
                    }
                    details.remove(id);
                    match kind {
                        "agentMessage" | "plan" => {
                            let body = item["text"].as_str().unwrap_or_default();
                            let prior = messages.remove(id).unwrap_or_default();
                            if let Some(rest) = body.strip_prefix(&prior) {
                                if !rest.is_empty() {
                                    push("assistant", rest, !prior.is_empty())
                                }
                            } else if !body.is_empty() {
                                push("assistant", body, false)
                            }
                        }
                        "commandExecution" => self.finish_command(
                            id,
                            item["status"] == "completed"
                                && item["exitCode"].as_i64().unwrap_or(0) == 0,
                            item,
                            false,
                        ),
                        "fileChange" => push(
                            "tool",
                            if item["status"] == "completed" {
                                "Изменены файлы"
                            } else {
                                "Изменения не внесены"
                            },
                            false,
                        ),
                        "contextCompaction" => push("notice", "Контекст сокращён", false),
                        _ => {}
                    }
                }
                "turn/completed" if incoming.is_some() => {
                    ensure!(p["turn"]["status"] == "completed", "turn did not complete");
                    return Ok(());
                }
                _ => {}
            }
        }
    }
}
