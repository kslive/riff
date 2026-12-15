//! Per-conversation, local-only control channel for the built-in tools.
//! The caller cannot select its parent, a different host, or a program path.
use super::{Chats, Options, Task};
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
                    let reply =
                        receive(&connection).and_then(|call| chats.route(&opts, &parent, &call));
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

fn receive(stream: &UnixStream) -> Result<Value> {
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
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
            < if name == "plugin_publish" {
                108 * 1024
            } else {
                24000
            },
        "control request too large"
    );
    writeln!(stream, "{request}")?;
    let reply = receive(&stream)?;
    if let Some(error) = reply["error"].as_str() {
        bail!("{}", error)
    }
    Ok(reply["data"].clone())
}
fn summary(t: &Task) -> Value {
    let s = &t.session;
    json!({"id":s.id,"profile":s.profile,"title":s.title,"status":s.status,"updated":s.updated,"parent":s.parent})
}
impl Chats {
    fn route(&self, options: &Options, parent: &str, msg: &Value) -> Result<Value> {
        ensure!(msg["key"] == parent, "wrong conversation");
        let name = msg["name"].as_str().context("missing action")?;
        let arg = &msg["args"];
        let mut all = self.0.lock().unwrap();
        let owner = all.get(parent).context("unknown coordinator")?;
        ensure!(
            owner.running
                && owner.session.parent.is_none()
                && !owner.stop.load(std::sync::atomic::Ordering::Relaxed),
            "coordinator is inactive"
        );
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
        if name == "plugin_publish" {
            drop(all);
            return Ok(json!(super::super::plugins::create(
                options.panels.as_deref(),
                arg
            )?));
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
            return Ok(
                json!({"canStart":owner.delegating&&owner.delegated<3,"maxConcurrent":3,"remainingThisTurn":if owner.delegating{3-owner.delegated}else{0},
                "profiles":options.profiles.iter().filter(|p|p.adapter().is_some()&&(owner.workers.is_empty()||owner.workers.contains(&p.id))).collect::<Vec<_>>(),
                "workers":workers().map(summary).collect::<Vec<_>>() }),
            );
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
            ensure!(
                workers().filter(|t| t.running).count() < 3,
                "three workers already running"
            );
            let child_id = format!(
                "chat-{:032x}",
                u128::from_le_bytes(crate::wire::random()?[..16].try_into()?)
            );
            let request =
                json!({"id":child_id,"profile":arg["profile"],"text":arg["task"],"nonce":nonce});
            drop(all);
            return self.submit(options, &request, Some(parent.into()));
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
