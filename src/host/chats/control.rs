//! Per-conversation, local-only control channel for the built-in tools.
//! The caller cannot select its parent, a different host, or a program path.
mod compute;

use super::{agent_capacity, worker_slots, Chats, Options, Task};
use crate::host::journal::id;
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;

// A link is data in the transcript. Only a client that initiated this turn can
// present it automatically. Never accept executable code, a host or an app path.
#[derive(Clone, serde::Serialize, serde::Deserialize, Hash)]
pub(super) struct PanelLink {
    key: String,
    platform: String,
    target: String,
    focus: bool,
}
impl Task {
    fn present(&mut self, title: &str, link: PanelLink) {
        let nonce = self
            .receipts
            .iter()
            .rev()
            .find(|r| r.status == "working")
            .map(|r| r.nonce.clone())
            .unwrap_or_default();
        self.session.push("notice", title, false);
        if let Some(m) = self.session.history.back_mut() {
            m.nonce = nonce;
            m.panel = Some(link);
        }
    }
}

pub(super) struct Control {
    _directory: tempfile::TempDir,
    pub path: PathBuf,
    closed: Arc<AtomicBool>,
}

impl Control {
    pub fn spawn(parent: String, chats: &Chats, opts: Options) -> Result<Self> {
        let directory = tempfile::Builder::new()
            .prefix("cove-chat-")
            .permissions(std::fs::Permissions::from_mode(0o700))
            .tempdir_in("/tmp")?;
        let path = directory.path().join("control");
        let socket = UnixListener::bind(&path)?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        let weak = std::sync::Arc::downgrade(&chats.0);
        let closed = Arc::new(AtomicBool::new(false));
        let closing = closed.clone();
        let origin = path.clone();
        let hub = chats.1.clone();
        let store = chats.2.clone();
        let pool = chats.power().clone();
        let network = chats.network().clone();
        std::thread::Builder::new()
            .name("cove-chat".into())
            .spawn(move || {
                for connection in socket.incoming().flatten() {
                    if closing.load(Ordering::Acquire) {
                        break;
                    }
                    let Some(state) = weak.upgrade() else { break };
                    let chats = Chats(
                        state,
                        hub.clone(),
                        store.clone(),
                        pool.clone(),
                        network.clone(),
                    );
                    let mut out = &connection;
                    let reply = receive(&connection, 3)
                        .and_then(|call| chats.route(&opts, &parent, &call, &origin));
                    let payload = match reply {
                        Ok(data) => json!({"data":data}),
                        Err(e) => json!({"error":e.to_string()}),
                    };
                    let _ = writeln!(out, "{payload}");
                }
            })?;
        Ok(Self {
            _directory: directory,
            closed,
            path,
        })
    }
}
impl Drop for Control {
    fn drop(&mut self) {
        // Unblock accept even if the host still has other conversations.
        self.closed.store(true, Ordering::Release);
        let _ = UnixStream::connect(&self.path);
    }
}

fn receive(stream: &UnixStream, timeout: u64) -> Result<Value> {
    stream.set_read_timeout(Some(Duration::from_secs(timeout)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    let mut data = String::new();
    BufReader::new(stream.take(128 * 1024)).read_line(&mut data)?;
    ensure!(data.ends_with('\n'), "invalid control request");
    Ok(serde_json::from_str(&data)?)
}
pub(crate) fn call(key: &str, name: &str, args: &Value) -> Result<Value> {
    let path = std::env::var_os("COVE_CONTROL")
        .or_else(|| {
            if name == "skill_read" {
                std::env::var_os("COVE_SKILL_CONTROL")
            } else {
                None
            }
        })
        .context("requires an active coordinating chat")?;
    let mut stream = UnixStream::connect(path)?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    let request = json!({"name":name,"key":key,"args":args});
    ensure!(
        request.to_string().len()
            < if matches!(name, "plugin_publish" | "visual_show") {
                108 * 1024
            } else {
                24000
            },
        "control request too large"
    );
    writeln!(stream, "{request}")?;
    let timeout = match name {
        "session_import" | "sessions_list" => 45,
        "myness_status" | "myness_request_access" => 20,
        _ => 3,
    };
    let reply = receive(&stream, timeout)?;
    if let Some(error) = reply["error"].as_str() {
        bail!("{}", error)
    }
    Ok(reply["data"].clone())
}
fn summary(t: &Task) -> Value {
    let s = &t.session;
    json!({"id":s.id,"profile":s.profile,"title":s.title,"status":s.status,"running":t.running,"updated":s.updated,"parent":s.parent,
        "model":s.model,"skills":s.skills,"effort":s.effort,"serviceTier":s.service_tier,"permissionMode":s.permission_mode})
}
// The control connection reads a bounded line. A large history must not
// prevent a coordinator from checking its live capacity or finding a worker.
fn worker_page(mut reply: Value, mut children: Vec<&Task>, args: &Value) -> Result<Value> {
    let offset = match args.get("offset") {
        None => 0,
        Some(v) => usize::try_from(v.as_u64().context("invalid worker offset")?)?,
    };
    children.sort_by_key(|t| (!t.running, std::cmp::Reverse(t.session.updated)));
    reply["totalWorkers"] = json!(children.len());
    let mut budget = (120 * 1024usize).saturating_sub(serde_json::to_vec(&reply)?.len());
    let mut rows = vec![];
    for t in children.iter().skip(offset).take(64) {
        let row = summary(t);
        let bytes = serde_json::to_vec(&row)?.len() + 1;
        if bytes > budget {
            ensure!(!rows.is_empty(), "worker metadata too large");
            break;
        }
        budget -= bytes;
        rows.push(row);
    }
    let next = offset + rows.len();
    if next < children.len() {
        reply["nextOffset"] = json!(next);
    }
    reply["workers"] = Value::Array(rows);
    Ok(reply)
}
impl Chats {
    fn route(
        &self,
        options: &Options,
        parent: &str,
        msg: &Value,
        origin: &std::path::Path,
    ) -> Result<Value> {
        ensure!(msg["key"] == parent, "wrong conversation");
        let name = msg["name"].as_str().context("missing action")?;
        let arg = &msg["args"];
        let resolved;
        let options = if matches!(name, "worker_list" | "terminal_status" | "terminal_request") {
            resolved = crate::host::preferences::Preferences::load(options)?.options(options)?;
            &resolved
        } else {
            options
        };
        let mut all = self.0.lock().unwrap();
        let owner = all.get(parent).context("unknown coordinator")?;
        ensure!(
            owner.running
                && owner.control.as_ref().is_some_and(|c| c.path == origin)
                && (owner.session.parent.is_none() || name == "skill_read")
                && !owner.stop.load(std::sync::atomic::Ordering::Relaxed),
            "coordinator is inactive"
        );
        if matches!(name, "skill_read" | "skill_propose") {
            use crate::host::skills::local;
            let cwd = owner.session.cwd.clone();
            let turn = owner.dispatch.active.clone();
            let vault = self.2.get().map(AsRef::as_ref);
            if name == "skill_read" {
                drop(all);
                let result = local::read(vault, &cwd, arg)?;
                let mut all = self.0.lock().unwrap();
                let t = all
                    .get_mut(parent)
                    .filter(|t| t.dispatch.active == turn && t.running)
                    .context("conversation changed")?;
                let delivery = t
                    .session
                    .skills
                    .as_mut()
                    .context("missing skills context")?;
                if result["custom"] == true {
                    delivery.record(result["name"].as_str().context("missing skill name")?);
                } else {
                    delivery.observed(result["name"].as_str())?;
                }
                t.session.rev += 1;
                return Ok(result);
            }
            ensure!(
                !owner.session.plan && !turn.starts_with("job-"),
                "requires a user turn outside plan mode"
            );
            drop(all);
            let offer =
                local::propose(vault.context("Riff local storage unavailable")?, &cwd, arg)?;
            let mut all = self.0.lock().unwrap();
            let t = all
                .get_mut(parent)
                .filter(|t| {
                    t.running && t.dispatch.active == turn && !t.stop.load(Ordering::Relaxed)
                })
                .context("conversation changed")?;
            if !t
                .session
                .history
                .iter()
                .any(|m| m.skill_offer.as_ref() == Some(&offer))
            {
                t.session.push("notice", &offer.name, false);
                t.session.history.back_mut().unwrap().skill_offer = Some(offer);
                self.checkpoint(t);
            }
            return Ok(json!({"proposed":true,"active":false,
                "note":"Pending user review in this chat or Settings → Skills on this Mac. The saved version has not changed. Do not approve the draft for the user."}));
        }
        // Private timing metadata for this turn's own journal process.
        if name == "progress_clock" {
            return Ok(json!(owner.session.progress_stopped_at));
        }
        if name == "claude_subagent" {
            // Only a hook from this exact running Claude turn can supply metadata.
            if arg["turn"] != owner.dispatch.active || owner.dispatch.claude_checkpoint.is_none() {
                return Ok(json!(false));
            }
            let t = all.get_mut(parent).context("missing chat")?;
            if t.session.claude_lifecycle(arg) {
                self.checkpoint(t);
            }
            return Ok(json!(true));
        }
        if name == "progress_checkpoint" {
            if arg["turn"] != owner.dispatch.active || owner.session.plan {
                return Ok(json!(false));
            }
            let now = super::now();
            let due = all
                .get_mut(parent)
                .and_then(|t| t.dispatch.claude_checkpoint.as_mut())
                .and_then(|c| c.due(now));
            drop(all);
            return Ok(json!(due.is_some_and(|since| {
                crate::host::claude_progress::needs_report(&options.state, parent, since, now)
            })));
        }
        if name == "session_read" {
            let turn = owner.dispatch.active.clone();
            drop(all);
            return self.read_reference(parent, &turn, arg);
        }
        if matches!(name, "sessions_list" | "session_import") {
            ensure!(
                owner.session.group.is_none(),
                "Unavailable in a restricted group"
            );
            ensure!(
                name == "sessions_list" || !owner.session.plan,
                "Cannot import in plan mode"
            );
            let turn = owner.dispatch.active.clone();
            drop(all);
            let effective =
                crate::host::preferences::Preferences::load(options)?.options(options)?;
            return self.import_session(&effective, parent, &turn, name, arg);
        }
        if name == "agent_group_create" {
            ensure!(!owner.session.plan, "Недоступно в режиме плана");
            let mut request = arg.clone();
            let fields = request.as_object_mut().context("invalid group")?;
            ensure!(
                fields
                    .keys()
                    .all(|k| matches!(k.as_str(), "label" | "profiles")),
                "Укажи только название и профили"
            );
            if let Some(g) = owner.session.group.as_ref() {
                ensure!(
                    arg["profiles"]
                        .as_array()
                        .is_some_and(|ids| ids.iter().all(|k| k
                            .as_str()
                            .is_some_and(|id| g.profiles.iter().any(|m| m == id)))),
                    "Только участники группы"
                )
            }
            fields.insert("type".into(), json!("group_save"));
            return crate::host::preferences::Preferences::update(options, &request);
        }
        if matches!(name, "agent_catalog" | "agent_connect") {
            let group = owner.session.group.clone();
            ensure!(
                group.is_none() || name == "agent_catalog",
                "Этот чат ограничен группой OMP"
            );
            let turn = owner.session.started;
            drop(all);
            let prefs = crate::host::preferences::Preferences::load(options)?;
            let mut effective = prefs.options(options)?;
            if name == "agent_catalog" {
                if let Some(group) = group {
                    effective.profiles.retain(|p| group.contains(p))
                }
                return Ok(json!(prefs.agent_catalog(&effective)));
            }
            let offer = prefs.offer(&effective, arg)?;
            let mut all = self.0.lock().unwrap();
            let task = all
                .get_mut(parent)
                .filter(|t| {
                    t.session.started == turn && t.running && !t.stop.load(Ordering::Relaxed)
                })
                .context("conversation changed")?;
            task.session.push("notice", &offer.label, false);
            task.session.history.back_mut().unwrap().profile_offer = Some(offer);
            self.checkpoint(task);
            return Ok(
                json!({"proposed":true,"note":"The user can review and save this profile in the current chat. No account has been created or signed in."}),
            );
        }
        if name == "visual_show" {
            let turn = owner.session.started;
            drop(all);
            return self.illustrate(parent, turn, arg);
        }
        if name == "macs_list" {
            let source = owner.dispatch.power_source.clone();
            drop(all);
            let mut rows = self.1.get().map(|h| h.peers.list()).unwrap_or_default();
            if let Some(h) = self.1.get() {
                rows.insert(0,json!({"host":h.own,"name":crate::host::preferences::Preferences::load(options)?.name(options),"local":true}));
            } else {
                rows = self.network().list(
                    &source,
                    crate::host::preferences::Preferences::load(options)?.name(options),
                );
            }
            return Ok(
                json!({"connected":rows,"nearby":crate::host::network::scan(Duration::from_millis(650)).unwrap_or_default()}),
            );
        }
        if name == "tasks_list" {
            drop(all);
            return self.visible_tasks(options, arg);
        }
        if name.starts_with("workspace_") {
            let user = owner
                .session
                .history
                .iter()
                .rev()
                .find(|m| m.role == "user")
                .cloned()
                .context("missing user request")?;
            drop(all);
            return self.assistant_action(options, parent, &user, name, arg);
        }
        if name == "terminal_status" {
            return Ok(
                json!({"available":options.profiles.iter().any(|p|p.id=="shell"),"request":owner.session.terminal}),
            );
        }
        if name == "terminal_request" {
            return all.get_mut(parent).unwrap().propose(options, arg);
        }
        if super::assistant::reserved(parent) {
            bail!("requires a regular conversation")
        }
        if matches!(name, "myness_status" | "myness_request_access") {
            ensure!(
                name == "myness_status" || (!owner.session.plan && owner.session.group.is_none()),
                "Only a regular chat outside plan mode may request screen access"
            );
            drop(all);
            if name == "myness_status" {
                ensure!(
                    arg.is_null() || arg == &json!({}),
                    "status takes no arguments"
                );
                return options.myness_status();
            }
            ensure!(
                arg == &json!({"permission":"screenRecording"}),
                "invalid Myness access request"
            );
            return options.request_screen_access(arg);
        }
        if matches!(
            name,
            "power_assess" | "power_start" | "power_read" | "power_stop" | "power_open"
        ) {
            return self.compute_action(options, parent, msg, origin, all);
        }
        if name == "myness_open" {
            ensure!(options.devices, "Simulator access is off on this Mac");
            let platform = arg["platform"].as_str().unwrap_or("any");
            let target = arg["target"].as_str().unwrap_or("").trim();
            ensure!(
                matches!(platform, "any" | "ios" | "android")
                    && target.len() <= 160
                    && !target.contains(char::is_control),
                "Invalid simulator"
            );
            all.get_mut(parent).unwrap().present(
                "Myness",
                PanelLink {
                    key: "myness".into(),
                    platform: platform.into(),
                    target: target.into(),
                    focus: true,
                },
            );
            return Ok(
                json!({"requested":true,"platform":platform,"target":target,"note":"The requesting Riff client shows one matching active simulator directly, or a picker. Do not instruct the user to click a link or claim a stream has started."}),
            );
        }
        if matches!(name, "plugin_open" | "plugin_publish") {
            let publish = name == "plugin_publish";
            let root = options.panels.as_deref();
            let turn = owner.session.started;
            drop(all);
            let panel = if publish {
                super::super::plugins::create(root, arg)?
            } else {
                super::super::plugins::catalog(root)
                    .into_iter()
                    .find(|p| arg["id"] == p.id)
                    .context("No such panel on this Mac")?
            };
            if let Some(task) = self
                .0
                .lock()
                .unwrap()
                .get_mut(parent)
                .filter(|t| t.session.started == turn && t.running)
            {
                task.present(
                    &panel.title,
                    PanelLink {
                        key: format!("ext.{}", panel.id),
                        platform: String::new(),
                        target: String::new(),
                        focus: !publish,
                    },
                );
            }
            return Ok(json!(panel));
        }
        if name == "plugin_list" {
            drop(all);
            return Ok(json!(super::super::plugins::catalog(
                options.panels.as_deref()
            )));
        }
        let child = |t: &&Task| t.session.parent.as_deref() == Some(parent);
        let workers = || all.values().filter(child);
        if name == "worker_list" {
            let profiles: Vec<_> = options
                .profiles
                .iter()
                .filter(|p| {
                    p.adapter().is_some()
                        && owner.session.group.as_ref().is_none_or(|g| g.contains(p))
                        && (owner.workers.is_empty() || owner.workers.contains(&p.id))
                })
                .map(|p| {
                    let mut row = json!(p);
                    row["permissionMode"] = json!(owner.session.worker_mode(options, p));
                    if p.id == owner.session.profile {
                        row["model"] = json!(owner.session.model);
                        row["effort"] = json!(owner.session.effort);
                        row["serviceTier"] = json!(owner.session.service_tier);
                    }
                    row
                })
                .collect();
            let capacity = agent_capacity();
            let running = workers().filter(|t| t.running).count();
            let slots = if owner.delegating && !profiles.is_empty() {
                worker_slots(&all, capacity)
            } else {
                0
            };
            let reply = json!({
                "canStart": slots > 0,
                "coordinator":{"profile":owner.session.profile,"model":owner.session.model,
                    "effort":owner.session.effort,"serviceTier":owner.session.service_tier,"permissionMode":owner.session.permission_mode},
                "hostLimit":capacity, "hostActive":all.values().filter(|t| t.running).count(),
                "activeWorkers":running, "maxConcurrent":running+slots,
                "availableSlots": slots,
                "profiles": profiles
            });
            return worker_page(reply, workers().collect(), arg);
        }
        if name == "worker_start" {
            ensure!(owner.delegating, "enable delegation for this turn first");
            let nonce = arg["nonce"]
                .as_str()
                .filter(|v| id(v))
                .context("missing unique task nonce")?;
            if let Some(prev) =
                workers().find(|t| t.session.requests.front().is_some_and(|s| s == nonce))
            {
                return Ok(json!({"id":prev.session.id,"duplicate":true}));
            }
            let child_id = format!(
                "chat-{:032x}",
                u128::from_le_bytes(crate::wire::random()?[..16].try_into()?)
            );
            let mut request = json!({
                "id": child_id, "profile": arg["profile"], "text": arg["task"], "nonce": nonce,
                "coordinatorTurn": owner.dispatch.active, "stepId": arg["stepId"]
            });
            // Use this running turn, never a queued or next-message selection.
            // A different account may offer a different model catalogue.
            if arg["profile"] == owner.session.profile {
                request["model"] = json!(owner.session.model);
                request["effort"] = json!(owner.session.effort);
                request["serviceTier"] = json!(owner.session.service_tier);
            }
            drop(all);
            if let Some(step) = arg.get("stepId") {
                crate::host::journal::worker_step(
                    &options.state,
                    parent,
                    step.as_str().context("missing stepId")?,
                )?;
            }
            return self.submit(options, &request, Some(parent.into()), None);
        }
        let key = arg["id"].as_str().context("worker id required")?;
        let t = workers()
            .find(|t| t.session.id == key)
            .context("not a worker of this chat")?;
        if name == "worker_read" {
            let last = t
                .session
                .history
                .iter()
                .rev()
                .find(|m| matches!(m.role, "assistant" | "notice"));
            return Ok(
                json!({"worker":summary(t),"latest":last.map(|m|m.text.chars().take(12000).collect::<String>())}),
            );
        }
        if name == "worker_stop" {
            drop(all);
            return self.stop(key);
        }
        bail!("unknown worker operation")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn project_chat_can_only_use_the_grant_that_delivered_the_turn() {
        let temp = tempfile::tempdir().unwrap();
        let options = Options {
            root: temp.path().into(),
            state: temp.path().into(),
            panels: None,
            name: "Project".into(),
            devices: false,
            desktop: None,
            quotas: false,
            profiles: vec![],
            scanner: None,
        };
        let chats = Chats::default();
        let key = "chat-source";
        let control = Control::spawn(key.into(), &chats, options.clone()).unwrap();
        let origin = control.path.clone();
        let device = "project-mac";
        let mut owner = Task {
            running: true,
            control: Some(control),
            ..Task::default()
        };
        owner.session.id = key.into();
        owner.dispatch.active = "turn1".into();
        owner.dispatch.power =
            crate::host::power::Intent::user("Check idle Macs for C++ compilation");
        owner.dispatch.power_source = "other".into();
        chats.0.lock().unwrap().insert(key.into(), owner);
        let route = |name: &str, args: Value| {
            chats.route(
                &options,
                key,
                &json!({"key":key, "name":name, "args":args}),
                &origin,
            )
        };
        let network = chats.network().clone();
        let lane = "a".repeat(22);
        let incoming = std::thread::spawn(move || {
            let req = network
                .receive(
                    "project",
                    device,
                    &json!({
                        "type":"power_link","v":1,"lane":lane,
                        "nodes":[{"host":"b".repeat(43),"name":"Remote"}]
                    }),
                )
                .unwrap();
            assert_eq!(req["op"], "probe");
            network
                .receive(
                    "project",
                    device,
                    &json!({"type":"power_result","v":1,
                "lane":lane,"id":req["id"],"result":{"reason":"disabled"}}),
                )
                .unwrap();
        });
        let start = std::time::Instant::now();
        while !chats.network().available() {
            assert!(start.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(route("power_read", json!({})).unwrap()["paired"], 0);
        assert!(route("power_assess", json!({"kind":"png"})).is_err());
        chats
            .0
            .lock()
            .unwrap()
            .get_mut(key)
            .unwrap()
            .dispatch
            .power_source = device.into();
        let read = route("power_read", json!({})).unwrap();
        assert_eq!(read["paired"], 1);
        assert_eq!(read["canAssess"], true);
        assert_eq!(read["canStart"], false);
        assert!(route(
            "power_start",
            json!({"kind":"png","files":["a.png","b.png"]})
        )
        .is_err());
        route("power_assess", json!({"kind":"png"})).unwrap();
        incoming.join().unwrap();
        while !route("power_read", json!({})).unwrap()["job"]["finished"]
            .as_bool()
            .unwrap_or(false)
        {
            assert!(start.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(5));
        }
        let read = route("power_read", json!({})).unwrap();
        assert_eq!(read["job"]["phase"], "assessed");
        assert_eq!(read["job"]["peers"][0]["status"], "disabled");
        assert_eq!(read["canAssess"], false);
        chats.network().forget(Some(device));
        assert_eq!(route("power_read", json!({})).unwrap()["paired"], 0);
    }

    fn capacity_options(temp: &tempfile::TempDir) -> Options {
        Options {
            root: temp.path().into(),
            state: temp.path().into(),
            panels: None,
            name: "Capacity".into(),
            devices: false,
            desktop: None,
            quotas: false,
            // Exercise the real admission and cleanup paths with a local
            // failing stub. No network, provider account or model required.
            profiles: vec![serde_json::from_value(json!({
                "id":"stub","label":"Stub","tools":"codex","appServer":false,
                "argv":["/usr/bin/false"]
            }))
            .unwrap()],
            scanner: None,
        }
    }

    #[test]
    fn full_worker_pool_allows_new_and_idle_chats_but_not_more_workers() {
        let temp = tempfile::tempdir().unwrap();
        let options = capacity_options(&temp);
        let chats = Chats::default();
        let key = "chat-source";
        {
            let mut all = chats.0.lock().unwrap();
            for i in 0..agent_capacity() {
                let mut task = Task {
                    running: true,
                    delegating: i == 0,
                    ..Task::default()
                };
                task.session.id = if i == 0 {
                    key.into()
                } else {
                    format!("chat-busy-{i}")
                };
                task.session.profile = "stub".into();
                task.dispatch.active = "active".into();
                all.insert(task.session.id.clone(), task);
            }
        }
        let send = |id: &str, nonce: &str| {
            chats
                .submit(
                    &options,
                    &json!({
                        "id":id, "nonce":nonce, "profile":"stub", "text":"test"
                    }),
                    None,
                    None,
                )
                .unwrap()
        };
        // A queued follow-up in an active chat must still be idempotent.
        assert_eq!(send(key, "followup")["id"], key);
        assert_eq!(send(key, "followup")["duplicate"], true);
        assert_eq!(chats.0.lock().unwrap()[key].queue.len(), 1);
        for nonce in ["new", "again"] {
            assert_eq!(send("chat-direct", nonce)["id"], "chat-direct");
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
            while chats.0.lock().unwrap()["chat-direct"].running {
                assert!(std::time::Instant::now() < deadline, "stub did not exit");
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            assert_eq!(send("chat-direct", nonce)["duplicate"], true);
        }
        let err = chats
            .submit(
                &options,
                &json!({
                    "id":"chat-child", "nonce":"worker", "profile":"stub",
                    "text":"test", "coordinatorTurn":"active"
                }),
                Some(key.into()),
                None,
            )
            .unwrap_err();
        assert!(err.to_string().contains("No free slots"), "{err}");
        assert!(!chats.0.lock().unwrap().contains_key("chat-child"));
    }

    #[test]
    fn a_full_legacy_archive_does_not_block_either_kind_of_turn() {
        let temp = tempfile::tempdir().unwrap();
        let options = capacity_options(&temp);
        let chats = Chats::default();
        let key = "chat-source";
        let control = Control::spawn(key.into(), &chats, options.clone()).unwrap();
        let origin = control.path.clone();
        let mut owner = Task {
            running: true,
            delegating: true,
            control: Some(control),
            ..Task::default()
        };
        owner.session.id = key.into();
        owner.session.profile = "stub".into();
        owner.session.permission_mode = "ask".into();
        owner.dispatch.active = "turn1".into();
        {
            let mut all = chats.0.lock().unwrap();
            all.insert(key.into(), owner);
            for i in 1..256 {
                let mut old = Task::default();
                old.session.id = format!("chat-old-{i}");
                old.session.parent = Some(key.into());
                old.session.status = "done";
                all.insert(old.session.id.clone(), old);
            }
        }
        let route = |name: &str, args: Value| {
            chats
                .route(
                    &options,
                    key,
                    &json!({"key":key, "name":name, "args":args}),
                    &origin,
                )
                .unwrap()
        };
        let list = route("worker_list", json!({}));
        assert_eq!(list["canStart"], true);
        assert_eq!(list["availableSlots"], agent_capacity() - 1);
        let args = json!({"nonce":"first","profile":"stub","task":"test"});
        let start = route("worker_start", args.clone());
        assert_eq!(route("worker_start", args)["duplicate"], true);
        chats
            .submit(
                &options,
                &json!({"id":"chat-new","profile":"stub","text":"test","nonce":"second"}),
                None,
                None,
            )
            .unwrap();
        let limit = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while route("worker_list", json!({}))["hostActive"] != 1 {
            assert!(std::time::Instant::now() < limit, "stub did not exit");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(
            route("worker_read", json!({"id":start["id"]}))["worker"]["status"],
            "error"
        );
        let after = route("worker_list", json!({}));
        assert_eq!(after["totalWorkers"], 256);
        assert_eq!(after["availableSlots"], list["availableSlots"]);
        assert_eq!(chats.0.lock().unwrap().len(), 258);
    }

    #[test]
    fn older_workers_remain_readable_without_filling_the_control_pipe() {
        let tasks: Vec<_> = (0..640)
            .map(|i| {
                let mut task = Task::default();
                task.session.id = format!("chat-{i}");
                task.session.updated = i;
                task.session.title = "⭐".repeat(52);
                task.running = i == 0;
                task
            })
            .collect();
        let mut offset = 0;
        let mut seen = std::collections::BTreeSet::new();
        loop {
            let page = worker_page(
                json!({"availableSlots":7}),
                tasks.iter().collect(),
                &json!({"offset":offset}),
            )
            .unwrap();
            assert_eq!(page["totalWorkers"], tasks.len());
            assert_eq!(page["availableSlots"], 7);
            assert!(serde_json::to_vec(&page).unwrap().len() < 128 * 1024);
            if offset == 0 {
                assert_eq!(page["workers"][0]["id"], "chat-0");
            }
            for row in page["workers"].as_array().unwrap() {
                assert!(seen.insert(row["id"].as_str().unwrap().to_string()));
            }
            let Some(next) = page["nextOffset"].as_u64() else {
                break;
            };
            assert!(next > offset);
            offset = next;
        }
        assert_eq!(seen.len(), tasks.len());
        assert!(worker_page(json!({}), vec![], &json!({"offset":-1})).is_err());
    }

    #[test]
    fn slots_follow_live_children_and_shared_host_capacity() {
        let mut tasks = BTreeMap::new();
        let capacity = 12;
        for i in 0..capacity {
            let mut task = Task {
                running: true,
                ..Task::default()
            };
            task.session.parent = Some(if i < 3 { "first" } else { "other" }.into());
            tasks.insert(i.to_string(), task);
        }
        assert_eq!(worker_slots(&tasks, capacity), 0);
        assert_eq!(worker_slots(&tasks, 20), 8);
        tasks.get_mut("11").unwrap().running = false;
        assert_eq!(worker_slots(&tasks, capacity), 1);
        tasks["0"].stop.store(true, Ordering::Relaxed);
        assert_eq!(worker_slots(&tasks, capacity), 1);
        tasks.get_mut("0").unwrap().running = false;
        assert_eq!(worker_slots(&tasks, capacity), 2);
        for i in 3..capacity {
            tasks.get_mut(&i.to_string()).unwrap().running = false;
        }
        assert_eq!(worker_slots(&tasks, capacity), 10);
        for i in capacity..1024 {
            let mut task = Task::default();
            task.session.parent = Some("first".into());
            task.session.status = if i % 2 == 0 { "done" } else { "error" };
            tasks.insert(i.to_string(), task);
        }
        assert_eq!(worker_slots(&tasks, capacity), 10);
        for t in tasks.values_mut() {
            t.running = false;
        }
        assert_eq!(worker_slots(&tasks, capacity), capacity);
    }
}
