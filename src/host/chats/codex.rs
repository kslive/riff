//! Codex app-server v2. Each process, thread and pending choice belongs to
//! exactly one Riff conversation. Never fall back to exec after sending a turn.
use super::{journal, limit, queue::Priority, Acp, Catalog, Launch, Piece, StdioClient, Turn};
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
fn user_input(turn: &Turn, steering: Option<&str>) -> Vec<Value> {
    let text = if let Some(hint) = steering {
        format!("{hint}{}", turn.files.prompt(&turn.text))
    } else {
        turn.prompt()
    };
    let mut items = vec![json!({"type":"text","text":text})];
    items.extend(
        turn.files
            .images()
            .map(|p| json!({"type":"localImage","path":p})),
    );
    items
}

#[derive(Debug)]
pub(super) struct UserFailure(pub &'static str);
impl std::fmt::Display for UserFailure {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str(self.0)
    }
}

pub(super) const POLICY_NOTICE: &str =
    "Codex остановил запрос при проверке кибербезопасности. Проверь последние действия и границы задачи.";
pub(super) const ROUTING_NOTICE: &str =
    "Codex не смог подключиться к рабочему пространству. Проверь последние действия перед повторной отправкой.";

// Keep only the classification. Diagnostics can echo private input.
fn terminal_notice(error: &Value, prior: Option<&'static str>) -> Option<&'static str> {
    let info = error
        .get("codexErrorInfo")
        .or_else(|| error.get("codex_error_info"));
    let message = error["message"].as_str().unwrap_or_default();
    if prior == Some(POLICY_NOTICE)
        || matches!(
            info.and_then(Value::as_str),
            Some("cyberPolicy" | "cyber_policy")
        )
        || message.starts_with("This content was flagged for possible cybersecurity risk.")
    {
        Some(POLICY_NOTICE)
    } else if message == "workspace routing discovery failed" {
        Some(ROUTING_NOTICE)
    } else {
        prior
    }
}

fn terminal_error(
    error: &Value,
    prior: Option<&'static str>,
    previous: Option<limit::Exhausted>,
    window: Option<u64>,
) -> anyhow::Error {
    let cause = anyhow::anyhow!("turn did not complete");
    if let Some(notice) = terminal_notice(error, prior) {
        return cause.context(UserFailure(notice));
    }
    if let Some(mut limit) =
        limit::failure(error).or_else(|| error.is_null().then_some(previous).flatten())
    {
        limit.reset_at = limit
            .reset_at
            .max(window)
            .max(previous.and_then(|v| v.reset_at));
        return limit.into();
    }
    cause
}

#[test]
fn terminal_notice_is_specific_and_private() {
    for data in [
        json!({"codexErrorInfo":"cyberPolicy","message":"private"}),
        json!({"codex_error_info":"cyber_policy","message":"private"}),
        json!({"message":"This content was flagged for possible cybersecurity risk. private"}),
    ] {
        let err = terminal_error(&data, Some(ROUTING_NOTICE), None, None);
        let msg = err.downcast_ref::<UserFailure>().unwrap().0;
        assert!(msg.contains("кибербезопасности") && !msg.contains("private"));
    }
    let routing = json!({"message":"workspace routing discovery failed","details":"private"});
    assert_eq!(terminal_notice(&routing, None), Some(ROUTING_NOTICE));
    assert_eq!(
        terminal_notice(&routing, Some(POLICY_NOTICE)),
        Some(POLICY_NOTICE)
    );
    for other in [
        Value::Null,
        json!({"message":"private"}),
        json!({"message":"private: workspace routing discovery failed"}),
        json!({"codexErrorInfo":"other"}),
    ] {
        assert!(terminal_error(&other, None, None, None)
            .downcast_ref::<UserFailure>()
            .is_none());
    }
}

enum Delivery {
    Accepted,
    Rejected,
    Unknown,
}

impl Launch {
    fn steer_input(&self) -> Option<(String, Vec<Value>)> {
        let mut all = self.chats.0.lock().unwrap();
        let task = all.get_mut(&self.id)?;
        if task.dispatch.priority != Priority::Steer {
            return None;
        }
        let message = task.queue.front()?;
        // A steer skips Launch::turn. Resolve its current rule just like a
        // normal turn. A removed rule leaves the message queued for review.
        let Ok(hint) = crate::host::skills::local::hint(
            self.chats.2.get().map(AsRef::as_ref),
            &self.cwd,
            &message.text,
            task.session.skills.as_mut()?,
        ) else {
            task.dispatch.priority = Priority::Normal;
            task.session.push(
                "notice",
                "Скилл недоступен. Проверь его в настройках.",
                false,
            );
            task.queue_changed();
            return None;
        };
        Some((message.nonce.clone(), user_input(message, Some(&hint))))
    }

    fn finish_steer(&self, nonce: &str, outcome: Delivery) -> Option<Turn> {
        let mut all = self.chats.0.lock().unwrap();
        let task = all.get_mut(&self.id)?;
        if task.dispatch.priority != Priority::Steer || task.queue.front()?.nonce != nonce {
            return None;
        }
        task.dispatch.priority = Priority::Normal;
        if matches!(outcome, Delivery::Rejected) {
            task.dispatch.steer = false;
            task.session.push(
                "notice",
                "Codex не принял уточнение. Сообщение осталось первым в очереди.",
                false,
            );
            task.queue_changed();
            return None;
        }
        let message = task.queue.pop_front()?;
        if matches!(outcome, Delivery::Accepted) {
            let intent = message.power_intent();
            if intent == crate::host::power::Intent::Local {
                task.dispatch.power = intent;
                let pool = self.chats.power();
                let state = pool.read(Some(&self.id));
                let _ = pool.stop(Some(&self.id), &json!({"id":state["id"],"mode":"local"}));
            } else if intent.allowed(false) && !task.dispatch.power_started {
                task.dispatch.power = intent;
                task.dispatch.power_source = message.power_source.clone();
            }
            task.dispatch.references.extend(message.references());
            self.chats.push_user(task, &message);
            task.set_receipt(nonce, "done", "");
        } else {
            // An unconfirmed write may have reached the agent. Never retry it automatically.
            task.session.push(
                "notice",
                &format!(
                    "Codex не подтвердил отправку. Проверь ответ перед повтором.\n{}",
                    message.label()
                ),
                false,
            );
            if let Some(notice) = task.session.history.back_mut() {
                notice.nonce.clone_from(&message.nonce);
            }
            task.set_receipt(nonce, "error", "Отправка не подтверждена");
        }
        task.queue_changed();
        self.chats.checkpoint(task);
        drop(all);
        if matches!(outcome, Delivery::Accepted)
            && !crate::host::skills::quick(&message.text)
            && !crate::host::skills::cancel(&message.text)
        {
            self.observe_operation(nonce, "scope", "returned");
        }
        Some(message)
    }

    fn resume_waiting(&self, waiting: bool) {
        let mut all = self.chats.0.lock().unwrap();
        if let Some(task) = all.get_mut(&self.id) {
            if task.session.resume_waiting != waiting {
                task.session.resume_waiting = waiting;
                task.session.rev += 1;
            }
        }
    }

    fn connect_codex(
        &self,
        catalog: &Catalog,
        turn: &Turn,
        external: &mut Option<String>,
        stop: &AtomicBool,
    ) -> Result<Acp> {
        let mut profile = self.profile.clone();
        profile.model = None;
        let argv = catalog.launch(&profile, &self.state, &self.id, self.slot)?;
        let mut cmd = self.command(&argv)?;
        let mut client = StdioClient::spawn(cmd.arg("app-server"))?;
        client.call_until("initialize",json!({"clientInfo":{"name":"cove","title":"Riff","version":env!("CARGO_PKG_VERSION")}}),Duration::from_secs(45),stop)?;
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
        } else if let Some((branch, _)) = &turn.import {
            params["threadId"] = json!(branch.id);
            params["excludeTurns"] = json!(true);
            params["developerInstructions"] = json!(include_str!("../../../agents/guide.md"));
            "thread/fork"
        } else {
            "thread/start"
        };
        // An external writer may still be releasing the thread. Keep this
        // turn (including temporary attachments) in memory, retain the original
        // deadline and retry only a confirmed refusal to acquire that thread.
        let until = Instant::now() + Duration::from_secs(180);
        let mut delay = Duration::from_millis(350);
        let started = loop {
            let result = client.call_until(
                method,
                params.clone(),
                until.saturating_duration_since(Instant::now()),
                stop,
            );
            match result {
                Err(e) if e.is::<super::super::rpc::ActiveWriter>() => {
                    self.resume_waiting(true);
                    let retry = (Instant::now() + delay).min(until);
                    while Instant::now() < retry && !stop.load(Ordering::Relaxed) {
                        std::thread::sleep(
                            retry
                                .saturating_duration_since(Instant::now())
                                .min(Duration::from_millis(100)),
                        );
                    }
                    if stop.load(Ordering::Relaxed) || Instant::now() >= until {
                        break Err(e);
                    }
                    delay = (delay * 2).min(Duration::from_secs(3));
                }
                other => break other,
            }
        };
        self.resume_waiting(false);
        let started = started?;
        let id = started["thread"]["id"]
            .as_str()
            .filter(|s| journal::id(s))
            .context("missing thread")?;
        ensure!(external.as_deref().is_none_or(|v| v == id), "wrong thread");
        ensure!(
            turn.import.as_ref().is_none_or(|(src, _)| src.id != id),
            "provider returned original conversation"
        );
        *external = Some(id.to_owned());
        self.observe_session_id(id);
        Ok(Acp {
            client,
            image_input: false,
            id: id.to_owned(),
            model: turn.model.clone(),
            default_model: None,
            config: json!({"workerActions":catalog.worker_actions,"powerActions":catalog.power_actions}),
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
        turn: &mut Turn,
        stop: &AtomicBool,
        slot: &mut Option<Acp>,
        external: &mut Option<String>,
        mut push: impl FnMut(&'static str, &str, Piece<'_>),
    ) -> Result<()> {
        if slot.as_mut().is_some_and(|s| {
            s.model != turn.model
                || s.config["workerActions"] != catalog.worker_actions
                || s.config["powerActions"] != catalog.power_actions
                || !s.client.alive()
        }) {
            *slot = None
        }
        if slot.is_none() {
            let resuming = external.is_some();
            let mut connection = self.connect_codex(catalog, turn, external, stop);
            // A missing rollout or an older server can reject thread/fork.
            // No input has been sent yet. Start an independent text-backed
            // thread in that case, never resume or write to the original.
            if connection.is_err() && !stop.load(Ordering::Relaxed) {
                if let Some((_, fallback)) = turn.import.take() {
                    turn.context.push_str(&fallback);
                    connection = self.connect_codex(catalog, turn, external, stop);
                }
            }
            *slot = Some(connection.map_err(|error| {
                let timed_out = error
                    .downcast_ref::<std::io::Error>()
                    .is_some_and(|e| e.kind() == std::io::ErrorKind::TimedOut);
                let message = if error.is::<super::super::rpc::ActiveWriter>() {
                    "Чат Codex занят в другом окне. Освободи чат и отправь сообщение ещё раз."
                } else if timed_out {
                    "Codex не успел открыть чат. Сообщение не отправлено. Повтори попытку."
                } else if resuming {
                    "Codex не смог восстановить чат. Сообщение не отправлено."
                } else {
                    "Не удалось запустить Codex на Маке. Сообщение не отправлено."
                };
                error.context(UserFailure(message))
            })?)
        }
        let link = slot.as_mut().unwrap();
        let thread = &link.id;
        let client = &mut link.client;
        ensure!(!stop.load(Ordering::Relaxed), "stopped before submission");
        let (approval, reviewer, _, sandbox) = policy(turn);
        let items = user_input(turn, None);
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
        params["summary"] = json!("auto");
        let seq = client.start_request("turn/start", params)?;
        let mut turn_id = None::<String>;
        let deadline = Instant::now() + Duration::from_secs(75);
        #[derive(Default)]
        struct Answer {
            text: String,
            origin: Option<u64>,
        }
        let mut messages = HashMap::<String, Answer>::new();
        let mut details = HashMap::<String, Value>::new();
        let mut steering: Option<(u64, String, Instant)> = None;
        let mut next_check = Instant::now();
        let mut completed = false;
        let mut failure_notice = None;
        let mut exhausted = None;
        let mut window = None;
        // A provider can still read temporary attachments after acknowledging a steer.
        let mut attachments = Vec::new();
        loop {
            if completed && steering.is_none() {
                return Ok(());
            }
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
            if steering.is_none() && Instant::now() >= next_check {
                next_check = Instant::now() + Duration::from_millis(45);
                if let Some(id) = &turn_id {
                    if let Some((nonce, input)) = self.steer_input() {
                        let request = client.start_request(
                            "turn/steer",
                            json!({
                                "threadId":thread, "expectedTurnId":id, "input":input
                            }),
                        )?;
                        steering = Some((request, nonce, Instant::now()));
                    }
                }
            }
            let frame = client.receive(Duration::from_millis(90))?;
            if let Some((request, nonce, sent)) = &steering {
                let response = frame
                    .as_ref()
                    .filter(|v| v.get("method").is_none() && v["id"] == *request);
                if response.is_some() || sent.elapsed() >= Duration::from_secs(15) {
                    let outcome = match response {
                        Some(v) if v.get("error").is_some() => Delivery::Rejected,
                        Some(v) if v["result"]["turnId"].as_str() == turn_id.as_deref() => {
                            Delivery::Accepted
                        }
                        _ => Delivery::Unknown,
                    };
                    if let Some(message) = self.finish_steer(nonce, outcome) {
                        if !message.files.paths.is_empty() {
                            attachments.push(message.files);
                        }
                    }
                    steering = None;
                    if response.is_some() {
                        continue;
                    }
                }
            }
            let Some(frame) = frame else {
                continue;
            };
            let Some(method) = frame["method"].as_str() else {
                if frame["id"] == seq {
                    if let Some(error) = frame.get("error") {
                        return Err(terminal_error(error, None, None, window));
                    }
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
            if method == "account/rateLimits/updated" && frame.get("id").is_none() {
                window = limit::codex_event(&p["rateLimits"]);
            }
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
            self.observe_thinking(super::thinking::codex(method, p));
            match method {
                // Some app-server versions send the typed reason separately
                // and leave turn.error null. Only the matching terminal turn
                // decides the outcome, never a retry or a background thread.
                "error" if incoming.is_some() && p["willRetry"] == false => {
                    failure_notice = terminal_notice(&p["error"], failure_notice);
                    exhausted = limit::failure(&p["error"]);
                }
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
                    if !delta.is_empty() && (messages.len() < 64 || messages.contains_key(key)) {
                        let current = messages.entry(key.into()).or_default();
                        if current.text.len() + delta.len() <= 64 * 1024 {
                            push("assistant", delta, Piece::Item(&mut current.origin));
                            current.text.push_str(delta);
                        }
                    }
                }
                "item/started" | "item/completed" => {
                    let kind = item["type"].as_str().unwrap_or_default();
                    if matches!(
                        kind,
                        "fileChange" | "webSearch" | "dynamicToolCall" | "mcpToolCall"
                    ) {
                        let group = if kind == "fileChange" { "file" } else { "tool" };
                        if method == "item/started" && item["server"] != "cove" {
                            self.observe_operation(id, group, "running");
                        } else if method == "item/completed" && self.observer.started(id, group) {
                            self.observe_operation(
                                id,
                                group,
                                if item["status"] == "failed" || item["error"].is_object() {
                                    "failed"
                                } else {
                                    "returned"
                                },
                            );
                        }
                    }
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
                            let mut prior = messages.remove(id).unwrap_or_default();
                            if let Some(rest) = body.strip_prefix(&prior.text) {
                                if !rest.is_empty() {
                                    push("assistant", rest, Piece::Item(&mut prior.origin))
                                }
                            } else if !body.is_empty() {
                                push("assistant", body, Piece::Item(&mut None))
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
                            Piece::New,
                        ),
                        "contextCompaction" => push("notice", "Контекст сокращён", Piece::New),
                        _ => {}
                    }
                }
                "turn/completed" if incoming.is_some() => {
                    if p["turn"]["status"] != "completed" {
                        return Err(terminal_error(
                            &p["turn"]["error"],
                            failure_notice,
                            exhausted,
                            window,
                        ));
                    }
                    completed = true;
                }
                _ => {}
            }
        }
    }
}
