//! Small bounded JSON-lines client for locally installed stdio services.
use super::chats::kimi;
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver};
use std::time::{Duration, Instant};
use wait_timeout::ChildExt;

const MAX_LINE: u64 = 4 * 1024 * 1024;
// This rejection precedes turn/start. No other error is safe to retry.
#[derive(Debug)]
pub(super) struct ActiveWriter;
impl std::fmt::Display for ActiveWriter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("another client is writing to this chat")
    }
}
impl std::error::Error for ActiveWriter {}

pub(super) enum StreamAction {
    Read,
    // The last background job finished. Give the CLI a chance to start
    // its notification turn on the same input and permission channel.
    AwaitFollowUp,
    Finish,
}

pub struct StdioClient {
    process: Child,
    input: Option<ChildStdin>,
    replies: Receiver<Value>,
    seq: u64,
    pub(super) kimi_background_updates: bool,
    background: kimi::Background,
    deferred: VecDeque<Value>,
    deferred_bytes: usize,
}
impl StdioClient {
    pub fn spawn(cmd: &mut Command) -> Result<Self> {
        let mut process = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let input = process.stdin.take();
        let mut stream = BufReader::new(process.stdout.take().context("missing service pipe")?);
        let (send, replies) = sync_channel(16);
        std::thread::spawn(move || loop {
            let mut line = String::new();
            if !matches!(stream.by_ref().take(MAX_LINE+1).read_line(&mut line),Ok(n) if n>0&&n<=MAX_LINE as usize)
            {
                break;
            }
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                if send.send(value).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            process,
            input,
            replies,
            seq: 0,
            kimi_background_updates: false,
            background: Default::default(),
            deferred: VecDeque::new(),
            deferred_bytes: 0,
        })
    }
    // End the Claude turn through its control protocol before closing stdin.
    // Drain in-flight output without accepting more tools or appending it to
    // the next turn. Old clients can still be reaped by Drop after the bound.
    fn interrupt_claude(&mut self) {
        if self
            .send(json!({"type":"control_request","request_id":"riff-stop",
            "request":{"subtype":"interrupt"}}))
            .is_err()
        {
            return;
        }
        let deadline = Instant::now() + Duration::from_secs(2);
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            let Ok(event) = self.replies.recv_timeout(left) else {
                break;
            };
            if event["type"] == "result" {
                break;
            }
            if event["type"] == "control_response" && event["response"]["request_id"] == "riff-stop"
            {
                self.input.take();
            }
        }
    }
    pub fn stream(
        &mut self,
        interactive: Option<Value>,
        prompt: &str,
        mut event: impl FnMut(&Value) -> Result<StreamAction>,
        mut confirm: impl FnMut(&str, &Value) -> bool,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let structured = interactive.is_some();
        if let Some(message) = interactive {
            self.send(message)?;
        } else {
            let mut input = self.input.take().context("missing stdin")?;
            input.write_all(prompt.as_bytes())?;
        }
        let mut follow_up_deadline = None;
        loop {
            if cancel.load(Ordering::Relaxed) {
                if structured {
                    self.interrupt_claude();
                }
                bail!("cancelled");
            }
            match self.replies.recv_timeout(Duration::from_millis(250)) {
                Ok(item) if structured && item["type"] == "control_request" => {
                    let id = &item["request_id"];
                    let req = &item["request"];
                    let reply = if req["subtype"] == "can_use_tool" && req["input"].is_object() {
                        let allow =
                            confirm(req["tool_name"].as_str().unwrap_or_default(), &req["input"]);
                        let result = if allow {
                            json!({"behavior":"allow","updatedInput":req["input"]})
                        } else {
                            json!({"behavior":"deny","message":"Permission was not granted by the user."})
                        };
                        json!({"subtype":"success","request_id":id,"response":result})
                    } else {
                        json!({"subtype":"error","request_id":id,"error":"Unsupported control request"})
                    };
                    self.send(json!({"type":"control_response","response":reply}))?;
                    // Time waiting for the user must not consume the grace period.
                    if let Some(deadline) = &mut follow_up_deadline {
                        *deadline = Instant::now() + Duration::from_secs(3);
                    }
                }
                Ok(item) => {
                    // Only the adapter can distinguish the main prompt's
                    // terminal result from background or child results.
                    match event(&item)? {
                        StreamAction::Finish if structured => {
                            self.input.take();
                            break;
                        }
                        StreamAction::AwaitFollowUp => {
                            follow_up_deadline
                                .get_or_insert_with(|| Instant::now() + Duration::from_secs(3));
                        }
                        _ => follow_up_deadline = None,
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => {}
            }
            if follow_up_deadline.is_some_and(|until| Instant::now() >= until) {
                self.input.take();
                break;
            }
        }
        let status = self
            .process
            .wait_timeout(Duration::from_secs(3))?
            .context("agent did not exit")?;
        ensure!(status.success(), "agent failed");
        Ok(())
    }
    // ACP cancellation is a notification. Only the matching terminal response
    // releases this pipe for another prompt. Discard late output, never grant
    // pending permissions and fall back to reaping an unresponsive process.
    fn cancel_kimi(&mut self, session: &str, resume: bool) -> Result<()> {
        self.send(
            json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":session}}),
        )?;
        // A standalone Stop will retire this process anyway. Do not
        // hold up the whole queue waiting on a non-cooperative provider.
        ensure!(resume, "cancelled");
        let deadline = Instant::now() + Duration::from_secs(2);
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            let Some(frame) = self.receive(left)? else {
                break;
            };
            if let Some(method) = frame.get("method") {
                if let Some(id) = frame.get("id") {
                    let response = if method == "session/request_permission" {
                        json!({"jsonrpc":"2.0","id":id,"result":{"outcome":{"outcome":"cancelled"}}})
                    } else {
                        json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"unsupported client request"}})
                    };
                    self.send(response)?;
                }
            } else if frame["id"] == self.seq {
                ensure!(
                    frame["jsonrpc"] == "2.0"
                        && frame.get("error").is_none()
                        && frame["result"]["stopReason"] == "cancelled",
                    "unconfirmed cancellation"
                );
                return Ok(());
            }
        }
        bail!("Kimi cancellation timed out")
    }
    pub fn prompt(
        &mut self,
        session: &str,
        prompt: Vec<Value>,
        kimi_interrupt: Option<impl Fn() -> bool>,
        mut event: impl FnMut(&Value, bool) -> Result<()>,
        mut confirm: impl FnMut(&str, &Value, &str) -> bool,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let is_kimi = kimi_interrupt.is_some();
        self.background = Default::default();
        let mut admission = is_kimi.then(|| kimi::Admission::new(self.kimi_background_updates));
        let mut frame = json!({"jsonrpc":"2.0","method":"session/prompt","params":{"sessionId":session,"prompt":prompt}});
        let mut send_prompt = true;
        // The pipe reader outlives each individual prompt. Account for
        // already buffered background events before opening a new request.
        // Bound draining so a noisy session cannot starve the user.
        let mut drain_budget = if is_kimi { 256 } else { 0 };
        loop {
            if cancel.load(Ordering::Relaxed) {
                if !send_prompt && admission.as_ref().is_some_and(|s| s.retry_at.is_none()) {
                    return self
                        .cancel_kimi(session, kimi_interrupt.is_some_and(|pending| pending()));
                }
                bail!("cancelled");
            }
            // Keep draining updates and control requests during backoff. Only a
            // matched, explicitly unaccepted request may get a new RPC id.
            let mut wait = Duration::from_millis(250);
            if let Some(state) = &mut admission {
                if let Some(at) = state.retry_at {
                    wait = wait.min(at.saturating_duration_since(Instant::now()));
                    if wait.is_zero() {
                        state.retry_at = None;
                        send_prompt = true;
                    }
                }
            }
            let buffered = if send_prompt && drain_budget > 0 {
                if let Some(item) = self.next_deferred() {
                    Some(item)
                } else {
                    match self.replies.try_recv() {
                        Ok(frame) => Some(frame),
                        Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                            return Err(kimi::disconnected().context(kimi::Unaccepted));
                        }
                        Err(std::sync::mpsc::TryRecvError::Empty) => None,
                    }
                }
            } else {
                None
            };
            if send_prompt && buffered.is_none() {
                self.seq += 1;
                frame["id"] = self.seq.into();
                if let Err(e) = self.send(&frame) {
                    return Err(if is_kimi { kimi::disconnected() } else { e });
                }
                send_prompt = false;
                if !is_kimi {
                    frame = Value::Null;
                }
                continue;
            }
            let item = if let Some(item) = buffered {
                drain_budget -= 1;
                item
            } else {
                match self.replies.recv_timeout(wait) {
                    Ok(item) => item,
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(_) if admission.as_ref().is_some_and(|s| s.retry_at.is_some()) => {
                        return Err(kimi::disconnected().context(kimi::Unaccepted));
                    }
                    Err(_) if is_kimi => return Err(kimi::disconnected()),
                    Err(_) => bail!("ACP session ended"),
                }
            };
            let in_flight = !send_prompt && admission.as_ref().is_none_or(|s| s.retry_at.is_none());
            let tracking = admission.as_mut().filter(|_| in_flight);
            if item["method"] == "session/update" && item["params"]["sessionId"] == session {
                let update = &item["params"]["update"];
                if let Some(state) = tracking {
                    state.observe(update);
                    if self.kimi_background_updates {
                        self.background.observe(update, false);
                    }
                }
                // Kimi may finish an independent task while the new prompt
                // is still unsent. Its text belongs only to the transcript.
                event(update, in_flight)?;
            } else if !item["method"].is_null() {
                if let Some(id) = item.get("id") {
                    if let Some(state) = tracking {
                        state.observe(&Value::Null);
                    }
                    self.acp_request(session, &item, id, in_flight, &mut event, &mut confirm)?;
                }
            } else if in_flight && item["id"] == self.seq {
                if let Some(limit) = super::chats::limit::failure(&item["error"]) {
                    return Err(limit.into());
                }
                if let Some(state) = tracking {
                    if !item["error"].is_null() {
                        if state.rejected(&item, Instant::now())? {
                            let kind = if item["error"]["data"]["code"] == "session.occupied" {
                                "riff_kimi_occupied"
                            } else {
                                "riff_kimi_waiting"
                            };
                            event(&json!({"sessionUpdate":kind}), false)?;
                        }
                        continue;
                    }
                    return kimi::stopped(item["result"]["stopReason"].as_str());
                }
                ensure!(
                    item["result"]["stopReason"].is_string(),
                    "ACP prompt failed"
                );
                return Ok(());
            }
        }
    }
    fn acp_request(
        &mut self,
        session: &str,
        item: &Value,
        id: &Value,
        in_flight: bool,
        event: &mut impl FnMut(&Value, bool) -> Result<()>,
        confirm: &mut impl FnMut(&str, &Value, &str) -> bool,
    ) -> Result<()> {
        if item["method"] == "session/request_permission" {
            let params = &item["params"];
            let tool = &params["toolCall"];
            let mut outcome = json!({"outcome":"cancelled"});
            if params["sessionId"] == session {
                if let Some(choice) = params["options"].as_array().and_then(|l| {
                    l.iter()
                        .find(|x| x["kind"] == "allow_once" && x["optionId"].is_string())
                }) {
                    let title = tool["title"].as_str().unwrap_or_default();
                    let detail = if tool.get("rawInput").is_some() {
                        &tool["rawInput"]
                    } else {
                        tool
                    };
                    if confirm(title, detail, tool["kind"].as_str().unwrap_or_default()) {
                        outcome = json!({"outcome":"selected","optionId":choice["optionId"]});
                    }
                } else {
                    event(
                        &json!({"sessionUpdate":"permission_unavailable"}),
                        in_flight,
                    )?;
                }
                if outcome["outcome"] == "cancelled" {
                    self.background.declined(tool);
                }
            }
            self.send(json!({"jsonrpc":"2.0","id":id,"result":{"outcome":outcome}}))?;
        } else {
            self.send(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"unsupported client request"}}))?
        }
        Ok(())
    }

    fn next_deferred(&mut self) -> Option<Value> {
        let item = self.deferred.pop_front();
        if self.deferred.is_empty() {
            self.deferred_bytes = 0;
        }
        item
    }

    pub(super) fn kimi_pending(&self) -> bool {
        self.background.pending()
    }

    // Only the Kimi 2.11 structured launch flag enters this loop. This is
    // receiving an existing operation, never an extra session/prompt.
    pub(super) fn kimi_followups(
        &mut self,
        session: &str,
        mut event: impl FnMut(&Value, bool) -> Result<()>,
        mut confirm: impl FnMut(&str, &Value, &str) -> bool,
        stop: &AtomicBool,
    ) -> Result<()> {
        let deadline = Instant::now() + Duration::from_secs(30 * 60);
        while self.background.pending() {
            if stop.load(Ordering::Relaxed) {
                let _ = self.send(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":session}}));
                bail!("cancelled");
            }
            if Instant::now() >= deadline {
                return Err(kimi::Background::lost());
            }
            let item = if let Some(frame) = self.next_deferred() {
                frame
            } else {
                match self.receive(Duration::from_millis(150)) {
                    Ok(Some(frame)) => frame,
                    Ok(None) => continue,
                    Err(_) => return Err(kimi::Background::lost()),
                }
            };
            if item["method"] == "session/update" && item["params"]["sessionId"] == session {
                let update = &item["params"]["update"];
                self.background.observe(update, true);
                event(update, false)?;
            } else if !item["method"].is_null() {
                if let Some(id) = item.get("id") {
                    self.acp_request(session, &item, id, false, &mut event, &mut confirm)?;
                }
            }
        }
        Ok(())
    }

    pub(super) fn alive(&mut self) -> bool {
        matches!(self.process.try_wait(), Ok(None))
    }
    pub(super) fn start_request(&mut self, method: &str, params: Value) -> Result<u64> {
        self.seq += 1;
        self.send(json!({"jsonrpc":"2.0","method":method,"params":params,"id":self.seq}))?;
        Ok(self.seq)
    }
    pub(super) fn receive(&self, wait: Duration) -> Result<Option<Value>> {
        match self.replies.recv_timeout(wait) {
            Ok(v) => Ok(Some(v)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "agent service disconnected",
            )
            .into()),
        }
    }
    pub(super) fn send(&mut self, frame: impl serde::Serialize) -> Result<()> {
        let w = self.input.as_mut().context("closed service")?;
        serde_json::to_writer(&mut *w, &frame)?;
        w.write_all(b"\n")?;
        w.flush()?;
        Ok(())
    }
    pub fn notify(&mut self, method: &str) -> Result<()> {
        self.send(json!({"jsonrpc":"2.0","method":method,"params":{}}))
    }
    pub fn call(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        self.call_until(method, params, timeout, &AtomicBool::new(false))
    }
    // A cold resume can spend over a minute starting MCP servers. Let the
    // user stop it promptly and never start a second request to recover.
    pub(super) fn call_until(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
        stop: &AtomicBool,
    ) -> Result<Value> {
        ensure!(!stop.load(Ordering::Relaxed), "cancelled");
        let conflict = (method == "thread/resume")
            .then(|| params["threadId"].as_str())
            .flatten()
            .map(|id| format!("thread {id} already has an active writer"));
        // A following task can send its answer between the mode change and
        // its acknowledgement. Don't discard those frames as session replay.
        let listening = self.kimi_background_updates
            && matches!(method, "session/set_config_option" | "session/set_model");
        let notification_session = if listening {
            params["sessionId"].as_str().map(str::to_owned)
        } else {
            None
        };
        let seq = self.start_request(method, params)?;
        let deadline = Instant::now() + timeout;
        loop {
            ensure!(!stop.load(Ordering::Relaxed), "cancelled");
            let Some(left) = deadline.checked_duration_since(Instant::now()) else {
                return Err(std::io::Error::from(std::io::ErrorKind::TimedOut).into());
            };
            let Some(frame) = self.receive(left.min(Duration::from_millis(200)))? else {
                continue;
            };
            if !frame["method"].is_null() {
                if notification_session
                    .as_deref()
                    .is_some_and(|id| frame["params"]["sessionId"] == id)
                    && frame["method"] == "session/update"
                    && frame.get("id").is_none()
                    && matches!(
                        frame["params"]["update"]["sessionUpdate"].as_str(),
                        Some(
                            "agent_message_chunk"
                                | "agent_thought_chunk"
                                | "tool_call"
                                | "tool_call_update"
                                | "notice"
                                | "usage_update"
                        )
                    )
                {
                    self.deferred_bytes += serde_json::to_vec(&frame)?.len();
                    ensure!(
                        self.deferred.len() < 128 && self.deferred_bytes <= MAX_LINE as usize,
                        "too many queued Kimi updates"
                    );
                    self.deferred.push_back(frame);
                } else if let Some(id) = frame.get("id") {
                    self.send(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"unsupported client request"}}))?
                }
                continue;
            }
            if frame["id"] != seq {
                continue;
            }
            if frame["error"]["code"] == -32600
                && conflict
                    .as_ref()
                    .is_some_and(|expected| frame["error"]["message"] == *expected)
            {
                return Err(ActiveWriter.into());
            }
            ensure!(frame.get("error").is_none(), "service rejected {method}");
            if let Some(result) = frame.get("result") {
                return Ok(result.clone());
            }
            bail!("invalid service response");
        }
    }
}
impl Drop for StdioClient {
    fn drop(&mut self) {
        drop(self.input.take());
        if !matches!(
            self.process.wait_timeout(Duration::from_millis(300)),
            Ok(Some(_))
        ) {
            let _ = self.process.kill();
            let _ = self.process.wait();
        }
    }
}
