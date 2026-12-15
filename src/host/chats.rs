//! Agent conversations are owned by the Mac and multiplexed to paired clients.
//! Remote clients select a profile id. Only local configuration chooses argv.
use super::{catalog::Catalog, journal, rpc::StdioClient, usage::now, Options, Profile};
use anyhow::{bail, ensure, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, VecDeque};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Serialize)]
struct Message {
    role: &'static str,
    text: String,
}
#[derive(Clone, Serialize)]
pub struct Session {
    id: String,
    profile: String,
    agent: String,
    model: Option<String>,
    title: String,
    project: String,
    status: &'static str,
    started: u64,
    updated: u64,
    rev: u64,
    queued: usize,
    parent: Option<String>,
    #[serde(skip)]
    history: VecDeque<Message>,
    #[serde(skip)]
    requests: VecDeque<String>,
}
impl Session {
    fn push(&mut self, role: &'static str, text: &str, delta: bool) {
        if delta && self.history.back().is_some_and(|m| m.role == role) {
            if let Some(last) = self.history.back_mut() {
                if last.text.len() < 64 * 1024 {
                    last.text.push_str(text)
                }
            }
        } else {
            self.history.push_back(Message {
                role,
                text: text.chars().take(16384).collect(),
            });
        }
        while self.history.len() > 60
            || self.history.iter().map(|m| m.text.len()).sum::<usize>() > 192 * 1024
        {
            self.history.pop_front();
        }
        self.rev += 1;
        self.updated = now();
    }
}
struct Task {
    session: Session,
    queue: VecDeque<String>,
    stop: Arc<AtomicBool>,
    running: bool,
    acp: Option<Acp>,
    external: Option<String>,
}
struct Acp {
    client: StdioClient,
    id: String,
}
#[derive(Default, Clone)]
pub struct Chats(Arc<Mutex<BTreeMap<String, Task>>>);
struct Launch {
    profile: Profile,
    slot: usize,
    id: String,
    root: PathBuf,
    state: PathBuf,
}
impl Chats {
    pub fn list(&self) -> Vec<Session> {
        let all = self.0.lock().unwrap();
        let mut list = all
            .values()
            .map(|item| {
                let mut s = item.session.clone();
                s.history.clear();
                s.requests.clear();
                s
            })
            .collect::<Vec<_>>();
        list.sort_by_key(|s| std::cmp::Reverse(s.updated));
        list
    }
    pub fn read(&self, id: &str) -> Result<Value> {
        let all = self.0.lock().unwrap();
        let task = all.get(id).context("unknown session")?;
        Ok(json!({"session":task.session,"messages":task.session.history}))
    }
    pub fn stop(&self, id: &str) -> Result<Value> {
        let mut all = self.0.lock().unwrap();
        let t = all.get_mut(id).context("no session")?;
        t.queue.clear();
        t.session.queued = 0;
        t.stop.store(true, Ordering::Relaxed);
        t.acp = None;
        Ok(json!(true))
    }
    pub fn submit(&self, opt: &Options, v: &Value, parent: Option<String>) -> Result<Value> {
        let get = |k: &str| v[k].as_str().unwrap_or("");
        let id = get("id");
        let nonce = get("nonce");
        let text = get("text").trim();
        ensure!(
            journal::id(id)
                && id.starts_with("chat-")
                && journal::id(nonce)
                && !text.is_empty()
                && text.len() <= 16_384,
            "invalid turn"
        );
        let profile = opt
            .profiles
            .iter()
            .find(|p| p.id == get("profile") && p.adapter().is_some())
            .context("profile unavailable")?;
        let mut all = self.0.lock().unwrap();
        if let Some(ref parent) = parent {
            let root = all.get(parent).context("unknown coordinator")?;
            ensure!(
                root.session.parent.is_none()
                    && all
                        .values()
                        .filter(|v| v.session.parent.as_ref() == Some(parent) && v.running)
                        .count()
                        < 3,
                "worker limit"
            );
        }
        ensure!(all.len() < 48 || all.contains_key(id), "session limit");
        if let Some(t) = all.get(id) {
            ensure!(t.session.profile == profile.id, "profile mismatch");
            if t.session.requests.iter().any(|r| r == nonce) {
                return Ok(json!({"id":id,"duplicate":true}));
            }
        }
        ensure!(
            all.values().filter(|t| t.running).count() < 8
                || all.get(id).is_some_and(|t| t.running),
            "all agent slots busy"
        );
        let t = all.entry(id.into()).or_insert_with(|| Task {
            session: Session {
                id: id.into(),
                agent: profile.label.clone(),
                model: profile.model.clone(),
                title: text
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(52)
                    .collect(),
                project: opt
                    .root
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string(),
                profile: profile.id.clone(),
                status: "working",
                started: now(),
                updated: now(),
                rev: 0,
                queued: 0,
                parent,
                history: VecDeque::new(),
                requests: VecDeque::new(),
            },
            queue: VecDeque::new(),
            stop: Arc::default(),
            running: false,
            acp: None,
            external: None,
        });
        ensure!(t.queue.len() < 6, "message queue is full");
        t.session.requests.push_back(nonce.into());
        if t.session.requests.len() > 256 {
            t.session.requests.pop_front();
        }
        t.queue.push_back(text.into());
        t.session.queued = t.queue.len();
        t.session.rev += 1;
        if !t.running {
            t.running = true;
            t.stop = Arc::default();
            t.session.status = "working";
            let launch = Launch {
                profile: profile.clone(),
                id: id.into(),
                root: opt.root.clone(),
                state: opt.state.clone(),
                slot: profile.slot(&opt.profiles),
            };
            let handle = self.clone();
            std::thread::spawn(move || handle.work(launch));
        }
        Ok(json!({"id":id}))
    }
    fn work(&self, launch: Launch) {
        loop {
            let (text, stop, mut acp, mut external) = {
                let mut all = self.0.lock().unwrap();
                let item = all.get_mut(&launch.id).unwrap();
                let Some(text) = item.queue.pop_front() else {
                    item.running = false;
                    if item.session.status == "working" {
                        item.session.status = "done"
                    }
                    item.session.rev += 1;
                    item.session.updated = now();
                    return;
                };
                item.session.queued = item.queue.len();
                item.session.status = "working";
                item.session.push("user", &text, false);
                (
                    text,
                    item.stop.clone(),
                    item.acp.take(),
                    item.external.take(),
                )
            };
            let result = launch.turn(
                &text,
                &stop,
                &mut acp,
                &mut external,
                |role, body, delta| {
                    if body.is_empty() {
                        return;
                    }
                    if let Some(task) = self.0.lock().unwrap().get_mut(&launch.id) {
                        task.session.push(role, body, delta);
                    }
                },
            );
            let mut all = self.0.lock().unwrap();
            let t = all.get_mut(&launch.id).unwrap();
            t.external = external;
            if result.is_err() || stop.load(Ordering::Relaxed) {
                t.session.status = "error";
                t.queue.clear();
                t.session.queued = 0;
                t.session.push(
                    "notice",
                    if stop.load(Ordering::Relaxed) {
                        "Остановлено"
                    } else {
                        "Не удалось завершить ход. Проверь вход и разрешения профиля на Маке."
                    },
                    false,
                );
            } else {
                t.acp = acp
            }
        }
    }
}
fn remember_id(external: &mut Option<String>, id: &Value) {
    if let Some(s) = id
        .as_str()
        .filter(|v| journal::id(v) && !v.starts_with('-'))
    {
        *external = Some(s.into())
    }
}
impl Launch {
    fn command(&self, argv: &[String]) -> Result<Command> {
        let mut cmd = Command::new(argv.first().context("missing program")?);
        cmd.args(&argv[1..]).current_dir(&self.root);
        for (key, _) in std::env::vars_os() {
            if key.to_string_lossy().starts_with("ORCA_")
                || key.to_string_lossy().starts_with("COVE_INVITE")
            {
                cmd.env_remove(key);
            }
        }
        cmd.env("COVE_PROJECT", &self.root);
        cmd.env("COVE_RUN", &self.id)
            .env("COVE_STATE", &self.state)
            .env("COVE_CLI", std::env::current_exe()?);
        Ok(cmd)
    }
    fn acp(&self, catalog: &Catalog) -> Result<Acp> {
        let mut cmd = self.command(&self.profile.command_line())?;
        cmd.arg("acp");
        let mut acp = StdioClient::spawn(&mut cmd)?;
        let init=acp.call("initialize",json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"Cove","version":env!("CARGO_PKG_VERSION")}}),Duration::from_secs(30))?;
        ensure!(init["protocolVersion"] == 1, "unsupported ACP version");
        let servers = catalog.acp(&self.state, &self.id)?;
        let start = acp.call(
            "session/new",
            json!({"cwd":self.root,"mcpServers":servers}),
            Duration::from_secs(60),
        )?;
        let id = start["sessionId"]
            .as_str()
            .context("no ACP session")?
            .to_owned();
        if let Some(model) = &self.profile.model {
            let config = start["configOptions"].as_array().and_then(|list| {
                list.iter()
                    .find(|c| c["category"] == "model" || c["id"] == "model")
            });
            if let Some(config) = config {
                if config["currentValue"] != model.as_str() {
                    let result = acp.call(
                        "session/set_config_option",
                        json!({"sessionId":id,"configId":config["id"],"value":model}),
                        Duration::from_secs(30),
                    )?;
                    ensure!(
                        result["configOptions"]
                            .as_array()
                            .is_some_and(|opts| opts
                                .iter()
                                .any(|v| v["id"] == config["id"]
                                    && v["currentValue"] == model.as_str())),
                        "ACP did not confirm the requested model"
                    )
                }
            } else if start["models"]["currentModelId"] != model.as_str() {
                ensure!(
                    start["models"]["availableModels"]
                        .as_array()
                        .is_some_and(|opts| opts.iter().any(|v| v["modelId"] == model.as_str())),
                    "requested ACP model is unavailable"
                );
                acp.call(
                    "session/set_model",
                    json!({"sessionId":id,"modelId":model}),
                    Duration::from_secs(30),
                )?;
            }
        }
        Ok(Acp { client: acp, id })
    }
    fn turn(
        &self,
        text: &str,
        stop: &AtomicBool,
        acp: &mut Option<Acp>,
        external: &mut Option<String>,
        mut push: impl FnMut(&'static str, &str, bool),
    ) -> Result<()> {
        let catalog = Catalog::load();
        let adapter = self.profile.adapter().context("missing adapter")?;
        if matches!(adapter, "omp" | "kimi") {
            let first = acp.is_none();
            if first {
                *acp = Some(self.acp(&catalog)?)
            }
            let s = acp.as_mut().unwrap();
            let prompt = if first {
                format!("{}\n\n{}", include_str!("../../agents/guide.md"), text)
            } else {
                text.to_string()
            };
            return s.client.prompt(&s.id,&prompt,|chunk|{
         match chunk["sessionUpdate"].as_str(){
            Some("agent_message_chunk") if chunk["content"]["type"]=="text"=>push("assistant",chunk["content"]["text"].as_str().unwrap_or_default(),true),
            Some("permission_required")=>push("notice","Агент запросил разрешение. Запрос отклонён. Открой интерактивную сессию для ручного подтверждения.",false),
            Some("tool_call")=>push("tool","Вызов инструмента",false),
            _=>{}
         }
         Ok(())
       },stop);
        }
        let argv = catalog.launch(&self.profile, &self.state, &self.id, self.slot)?;
        let mut cli = self.command(&argv)?;
        match adapter {
            "codex" => {
                cli.args(["exec", "--sandbox", "workspace-write"]);
                if let Some(id) = external.as_ref() {
                    cli.args(["resume", id]);
                }
                cli.args(["--json", "--skip-git-repo-check", "-"]);
            }
            "claude" => {
                cli.args(["--print", "--output-format", "stream-json", "--verbose"]);
                if let Some(id) = external.as_ref() {
                    cli.args(["--resume", id]);
                }
            }
            _ => bail!("unsupported provider"),
        };
        let mut process = StdioClient::spawn(&mut cli)?;
        let mut complete = false;
        let mut output = false;
        process.stream(
            text,
            |e| {
                if adapter == "codex" {
                    match e["type"].as_str() {
                        Some("thread.started") => remember_id(external, &e["thread_id"]),
                        Some("item.completed") if e["item"]["type"] == "agent_message" => {
                            push("assistant", e["item"]["text"].as_str().unwrap_or(""), false);
                            output = true;
                        }
                        Some("item.completed") if e["item"]["type"] == "command_execution" => {
                            push("tool", "Выполнена команда на Маке", false)
                        }
                        Some("turn.completed") => complete = true,
                        _ => {}
                    }
                } else {
                    remember_id(external, &e["session_id"]);
                    if e["type"] == "assistant" {
                        if let Some(parts) = e["message"]["content"].as_array() {
                            for part in parts {
                                if part["type"] == "text" {
                                    push("assistant", part["text"].as_str().unwrap_or(""), false);
                                    output = true
                                }
                                if part["type"] == "tool_use" {
                                    push("tool", "Вызов инструмента", false)
                                }
                            }
                        }
                    }
                    if e["type"] == "result" && e["is_error"] != true {
                        if !output {
                            push("assistant", e["result"].as_str().unwrap_or(""), false)
                        }
                        complete = true
                    }
                }
                Ok(())
            },
            stop,
        )?;
        ensure!(complete, "incomplete agent turn");
        Ok(())
    }
}
