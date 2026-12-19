//! Per-conversation, local-only control channel for the built-in tools.
//! The caller cannot select its parent, a different host, or a program path.
mod compute;

use super::{worker_slots, Chats, Options, Task, MAX_CONCURRENT_WORKERS};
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
        std::thread::Builder::new()
            .name("cove-chat".into())
            .spawn(move || {
                for connection in socket.incoming().flatten() {
                    if closing.load(Ordering::Acquire) {
                        break;
                    }
                    let Some(state) = weak.upgrade() else { break };
                    let chats = Chats(state, hub.clone(), store.clone());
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
    let path = std::env::var_os("COVE_CONTROL").context("requires an active coordinating chat")?;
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
        "model":s.model,"effort":s.effort,"serviceTier":s.service_tier,"permissionMode":s.permission_mode})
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
                && owner.session.parent.is_none()
                && !owner.stop.load(std::sync::atomic::Ordering::Relaxed),
            "coordinator is inactive"
        );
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
            drop(all);
            let mut rows = self.1.get().map(|h| h.peers.list()).unwrap_or_default();
            if let Some(h) = self.1.get() {
                rows.insert(0,json!({"host":h.own,"name":crate::host::preferences::Preferences::load(options)?.name(options),"local":true}));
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
                    if p.id == owner.session.profile {
                        row["model"] = json!(owner.session.model);
                        row["effort"] = json!(owner.session.effort);
                        row["serviceTier"] = json!(owner.session.service_tier);
                        row["permissionMode"] = json!(owner.session.permission_mode);
                    }
                    row
                })
                .collect();
            let slots = if owner.delegating && !profiles.is_empty() {
                worker_slots(&all, parent)
            } else {
                0
            };
            return Ok(json!({
                "canStart": slots > 0,
                "coordinator":{"profile":owner.session.profile,"model":owner.session.model,
                    "effort":owner.session.effort,"serviceTier":owner.session.service_tier,"permissionMode":owner.session.permission_mode},
                "maxConcurrent": MAX_CONCURRENT_WORKERS,
                "availableSlots": slots,
                "profiles": profiles,
                "workers": workers().map(summary).collect::<Vec<_>>()
            }));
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
                "coordinatorTurn": owner.dispatch.active
            });
            // Use this running turn, never a queued or next-message selection.
            // A different account may offer a different model catalogue.
            if arg["profile"] == owner.session.profile {
                request["model"] = json!(owner.session.model);
                request["effort"] = json!(owner.session.effort);
                request["serviceTier"] = json!(owner.session.service_tier);
            }
            drop(all);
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
    use super::super::MAX_ACTIVE_AGENTS;
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn slots_follow_live_children_and_shared_host_capacity() {
        let mut tasks = BTreeMap::new();
        for i in 0..MAX_ACTIVE_AGENTS {
            let mut task = Task {
                running: true,
                ..Task::default()
            };
            task.session.parent = Some(if i < 3 { "first" } else { "other" }.into());
            tasks.insert(i.to_string(), task);
        }
        assert_eq!(worker_slots(&tasks, "unused"), 0);
        tasks.values_mut().last().unwrap().running = false;
        assert_eq!(worker_slots(&tasks, "unused"), 1);
        assert_eq!(worker_slots(&tasks, "first"), 0);
        tasks["0"].stop.store(true, Ordering::Relaxed);
        assert_eq!(worker_slots(&tasks, "first"), 0);
        tasks.get_mut("0").unwrap().running = false;
        assert_eq!(worker_slots(&tasks, "first"), 1);
        assert_eq!(worker_slots(&tasks, "unused"), 2);
    }
}
