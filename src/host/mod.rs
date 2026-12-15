mod artifacts;
pub mod catalog;
mod chats;
mod devices;
pub mod journal;
pub mod network;
mod plugins;
mod preferences;
mod pty;
mod workspace;
use preferences::Preferences;
mod rpc;
pub mod usage;

use crate::wire::{allowed, keypair, random, Channel, Invitation, Secret};
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use pty::Terminal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing)]
    pub argv: Vec<String>,
    #[serde(default)]
    pub tools: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}
#[derive(Clone)]
pub struct Options {
    pub root: PathBuf,
    pub state: PathBuf,
    pub panels: Option<PathBuf>,
    pub name: String,
    pub devices: bool,
    pub quotas: bool,
    pub profiles: Vec<Profile>,
}
struct Grant {
    token: Secret,
    device: String,
}
struct Registry {
    invites: Vec<(Instant, Secret)>,
    grants: Vec<Grant>,
}
pub struct Host {
    addr: SocketAddr,
    options: Options,
    keys: snow::Keypair,
    quotas: usage::Cache,
    simulators: devices::Catalog,
    checkout: workspace::Checkout,
    chats: chats::Chats,
    registry: Mutex<Registry>,
    terminals: Mutex<HashMap<String, Arc<Mutex<Terminal>>>>,
}

impl Host {
    pub fn create(
        options: Options,
        addr: SocketAddr,
        count: usize,
    ) -> Result<(Self, Vec<Invitation>)> {
        ensure!(
            allowed(addr) && addr.port() > 0,
            "choose a specific private address"
        );
        ensure!(
            (1..=12).contains(&count),
            "choose 1 to 12 separate invitations"
        );
        ensure!(
            options.name.len() <= 96 && !options.name.is_empty(),
            "invalid name"
        );
        ensure!(
            options.state.is_dir() && options.root.is_dir(),
            "missing project or state"
        );
        ensure!(options.profiles.len() <= 12, "too many launch profiles");
        for (i, p) in options.profiles.iter().enumerate() {
            ensure!(
                journal::id(&p.id) && p.label.len() <= 96 && !p.argv.is_empty(),
                "invalid profile"
            );
            ensure!(
                p.model.as_ref().is_none_or(|s| !s.is_empty()
                    && s.len() <= 128
                    && !s.chars().any(|c| c.is_control() || c.is_whitespace())
                    && !s.starts_with('-')
                    && p.adapter().is_some()),
                "invalid model id"
            );
            ensure!(
                !options.profiles[..i].iter().any(|e| e.id == p.id),
                "duplicate profile"
            );
            ensure!(
                matches!(
                    p.tools.as_deref(),
                    None | Some("codex" | "claude" | "omp" | "kimi")
                ),
                "unsupported MCP adapter"
            );
        }
        let keys = keypair()?;
        let pin = keys.public.as_slice().try_into()?;
        let mut invites = Vec::new();
        let mut codes = Vec::new();
        for _ in 0..count {
            let token = random()?;
            invites.push((Instant::now(), token));
            codes.push(Invitation { addr, pin, token })
        }
        let registry = Mutex::new(Registry {
            invites,
            grants: Vec::new(),
        });
        Ok((
            Self {
                addr,
                options,
                keys,
                quotas: Default::default(),
                simulators: Default::default(),
                checkout: Default::default(),
                chats: Default::default(),
                registry,
                terminals: Default::default(),
            },
            codes,
        ))
    }
    // Only the owning process can issue another invitation via its private stdin.
    pub fn invite(&self) -> Result<Invitation> {
        let mut registry = self.registry.lock().unwrap();
        registry
            .invites
            .retain(|(at, _)| at.elapsed() < Duration::from_secs(180));
        ensure!(registry.grants.len() < 64, "device limit reached");
        // Replace the previous unredeemed code, leaving all granted sessions intact.
        registry.invites.clear();
        let token = random()?;
        registry.invites.push((Instant::now(), token));
        Ok(Invitation {
            addr: self.addr,
            pin: self.keys.public.as_slice().try_into()?,
            token,
        })
    }
    fn handle(&self, v: Value) -> Result<Value> {
        let device = {
            let mut registry = self.registry.lock().unwrap();
            if let Some(text) = v["invite"].as_str() {
                registry
                    .invites
                    .retain(|(at, _)| at.elapsed() < Duration::from_secs(180));
                let key = URL.decode(text)?;
                let index = registry
                    .invites
                    .iter()
                    .position(|(_, k)| bool::from(k.ct_eq(&key)))
                    .context("invalid invitation")?;
                registry.invites.swap_remove(index);
                let prefs = Preferences::load(&self.options)?;
                let effective = prefs.options(&self.options)?;
                let token = random()?;
                let device = URL.encode(&random()?[..8]);
                registry.grants.push(Grant { token, device });
                return Ok(
                    json!({"access":URL.encode(token),"name":prefs.name(&self.options),"version":1,"project":self.options.root.file_name().unwrap_or_default().to_string_lossy(),"profiles":effective.profiles,"devices":self.options.devices}),
                );
            }
            let key = URL.decode(v["access"].as_str().context("missing access")?)?;
            let i = registry
                .grants
                .iter()
                .position(|k| bool::from(k.token.ct_eq(&key)))
                .context("revoked session")?;
            if v["request"]["type"] == "forget" {
                let g = registry.grants.swap_remove(i);
                self.terminals
                    .lock()
                    .unwrap()
                    .retain(|key, _| !key.starts_with(&format!("{}:", g.device)));
                return Ok(json!({"data":true}));
            }
            registry.grants[i].device.clone()
        };
        let req = &v["request"];
        let out = match req["type"].as_str() {
            Some(
                "appearance" | "folder_save" | "folder_remove" | "file_chat" | "profile_save"
                | "profile_remove",
            ) => Preferences::update(&self.options, req),
            Some("snapshot") => {
                let prefs = Preferences::load(&self.options)?;
                let effective = prefs.options(&self.options)?;
                let panels = plugins::catalog(self.options.panels.as_deref());
                let layout = plugins::preferences(
                    self.options
                        .panels
                        .as_deref()
                        .unwrap_or(&self.options.state),
                    &panels,
                );
                Ok(
                    json!({"runs":journal::load(&self.options.state)?,"chats":self.chats.list(),"panels":panels,
                    "organization":prefs.organization,"profiles":prefs.public(&effective),
                    "git":self.checkout.snapshot(&effective,self.busy()),"mcp":catalog::Catalog::names(&effective),
                    "placements":layout.placements,"pins":layout.pins,"simulators":self.options.devices.then(||self.simulators.read(req["scan"]==true)),
                    "usage":self.quotas.read(&self.options.state,self.options.quotas,false)}),
                )
            }
            Some("place" | "pin") => plugins::update(
                self.options
                    .panels
                    .as_deref()
                    .unwrap_or(&self.options.state),
                self.options.panels.as_deref(),
                req,
            ),
            Some("usage") => Ok(self
                .quotas
                .read(&self.options.state, self.options.quotas, true)),
            Some("artifact") => artifacts::read_part(&self.options.state, req),
            Some("preview") => artifacts::preview(
                &self.options.state,
                req["id"].as_str().context("missing session")?,
                req["ref"].as_str().context("missing attachment")?,
            ),
            Some("project_files") => workspace::list(&self.options),
            Some("switch_branch") => {
                let _guard = self.checkout.switching.lock().unwrap();
                self.checkout.change(&self.options, req, self.busy())
            }
            Some("terminal_decline") => self.chats.decline_terminal(req),
            Some("decision") => self.chats.decide(req),
            Some("turn") => {
                let _guard = self.checkout.switching.lock().unwrap();
                self.chats.submit(
                    &Preferences::load(&self.options)?.options(&self.options)?,
                    req,
                    None,
                )
            }
            Some("chat") => self
                .chats
                .read(req["id"].as_str().context("missing session")?),
            Some("stop") => self
                .chats
                .stop(req["id"].as_str().context("missing session")?),
            Some("answer") => journal::change(
                &self.options.state,
                req["id"].as_str().context("missing run")?,
                "answer",
                req,
            ),
            Some("devices" | "frame" | "tap" | "swipe") if self.options.devices => {
                devices::request(req)
            }
            Some("terminal") => self.terminal(&device, req),
            _ => bail!("operation unavailable"),
        };
        out.map(|r| json!({"data":r}))
    }
    fn busy(&self) -> bool {
        self.chats.busy()
            || self
                .terminals
                .lock()
                .unwrap()
                .values()
                .any(|t| !t.lock().unwrap().closed())
    }
    fn terminal(&self, device: &str, req: &Value) -> Result<Value> {
        let effective = Preferences::load(&self.options)?.options(&self.options)?;
        let p = effective
            .profiles
            .iter()
            .find(|p| req["profile"] == p.id)
            .context("profile not enabled on this Mac")?;
        let chat = req["chat"].as_str().filter(|v| !v.is_empty());
        ensure!(chat.is_none_or(journal::id), "invalid terminal chat");
        let offer = req["offer"].as_str().unwrap_or("");
        ensure!(
            offer.is_empty() || (p.id == "shell" && chat.is_some() && journal::id(offer)),
            "Неверный запрос терминала"
        );
        let key = format!("{device}:{}:{}:{}", chat.unwrap_or(""), p.id, offer);
        let term = {
            let _guard = self.checkout.switching.lock().unwrap();
            let mut terms = self.terminals.lock().unwrap();
            if req["close"] == true {
                terms.remove(&key);
                return Ok(json!(true));
            }
            if req["open"] == true
                && offer.is_empty()
                && terms.get(&key).is_some_and(|t| t.lock().unwrap().closed())
            {
                terms.remove(&key);
            }
            if let Some(v) = terms.get(&key) {
                v.clone()
            } else {
                ensure!(req["open"] == true, "session closed");
                ensure!(
                    terms.len() < 64
                        && terms
                            .keys()
                            .filter(|k| k.starts_with(&format!("{device}:")))
                            .count()
                            < 20,
                    "terminal limit reached"
                );
                let run = match chat {
                    Some(id) => id.to_string(),
                    None => URL.encode(&random()?[..12]),
                };
                let argv = if offer.is_empty() {
                    catalog::Catalog::load().launch(
                        p,
                        &self.options.state,
                        &run,
                        p.slot(&effective.profiles),
                    )?
                } else {
                    self.chats.approve_terminal(&effective, &run, offer)?
                };
                let opened =
                    Terminal::open(&self.options.root, req, &argv, &run, &self.options.state);
                if opened.is_err() && !offer.is_empty() {
                    self.chats.terminal_ended(&run, offer, "failed")
                }
                let value = Arc::new(Mutex::new(opened?));
                terms.insert(key, value.clone());
                if !offer.is_empty() {
                    let weak = Arc::downgrade(&value);
                    let handle = self.chats.clone();
                    let token = offer.to_string();
                    std::thread::spawn(move || {
                        while weak.upgrade().is_some_and(|v| !v.lock().unwrap().closed()) {
                            std::thread::sleep(Duration::from_millis(220))
                        }
                        handle.terminal_ended(&run, &token, "closed");
                    });
                }
                value
            }
        };
        let out = term.lock().unwrap().exchange(req);
        out
    }
    pub fn exchange(&self, socket: TcpStream) -> Result<()> {
        let mut channel = Channel::accept(socket, &self.keys.private)?;
        let request = channel.read(3_200_000)?;
        let result = match self.handle(request) {
            Ok(value) => value,
            Err(e) => json!({"error":e.to_string()}),
        };
        channel.write(&result)
    }
    pub fn run(self, listener: TcpListener) -> Result<()> {
        self.serve(listener, false)
    }
    pub fn serve(self, listener: TcpListener, control: bool) -> Result<()> {
        let _discovery = network::announce(
            listener.local_addr()?,
            &self.options.name,
            &self.keys.public,
        );
        let shared = Arc::new(self);
        let ended = Arc::new(std::sync::atomic::AtomicBool::new(false));
        if control {
            let finished = ended.clone();
            let owner = shared.clone();
            std::thread::spawn(move || {
                use std::io::{BufRead, Write};
                for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                    let result = if line == "invite" {
                        owner
                            .invite()
                            .map(|i| json!({"code":i.encode(),"expires_in":180}))
                            .unwrap_or_else(|_| json!({"error":"cannot issue invitation"}))
                    } else {
                        json!({"error":"unknown command"})
                    };
                    let mut stdout = std::io::stdout().lock();
                    if writeln!(stdout, "{result}")
                        .and_then(|_| stdout.flush())
                        .is_err()
                    {
                        break;
                    }
                }
                // Owner closed the control pipe. A detached host must not outlive the app.
                finished.store(true, std::sync::atomic::Ordering::Release);
                let _ = TcpStream::connect_timeout(&owner.addr, Duration::from_secs(2));
            });
        }
        for socket in listener.incoming() {
            if ended.load(std::sync::atomic::Ordering::Acquire) {
                break;
            }
            let socket = socket?;
            if Arc::strong_count(&shared) > 24 {
                continue;
            }
            let host = shared.clone();
            std::thread::spawn(move || {
                let _ = host.exchange(socket);
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::Client;
    #[test]
    fn exchange_and_rotation() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let opt = Options {
            root: dir.into(),
            state: dir.into(),
            panels: Some(dir.into()),
            name: "Sample".into(),
            profiles: vec![],
            devices: false,
            quotas: false,
        };
        let (host, codes) = Host::create(opt, listener.local_addr().unwrap(), 1).unwrap();
        let invite = codes[0].encode();
        let bad = invite.replace(&codes[0].host_key(), &URL.encode([1; 32]));
        let worker = std::thread::spawn(move || {
            for socket in listener.incoming().take(9).flatten() {
                let _ = host.exchange(socket);
            }
        });
        assert!(Client::pair(&bad).is_err());
        let (c, meta) = Client::pair(&invite).unwrap();
        assert!(meta["access"].is_null());
        let mut stored = c.saved();
        assert!(!stored.to_string().contains(&URL.encode(codes[0].token)));
        assert_eq!(stored["meta"], meta);
        let c = Client::restore(&stored).unwrap();
        stored["address"] = json!("192.0.2.1:8000");
        assert!(Client::restore(&stored).is_err());
        assert!(Client::pair(&invite).is_err());
        assert_eq!(
            c.call(json!({"type":"snapshot"})).unwrap()["panels"],
            json!([])
        );
        for id in 0..14 {
            std::fs::write(dir.join(format!("p{id}.json")),json!({"id":format!("p{id}"),"title":"new","version":1,"rows":vec![json!({"label":"size","value":"x".repeat(480)});10]}).to_string()).unwrap();
        }
        assert_eq!(
            c.call(json!({"type":"snapshot"})).unwrap()["panels"]
                .as_array()
                .unwrap()
                .len(),
            14
        );
        assert!(c
            .call(json!({"type":"terminal","profile":"shell","open":true}))
            .is_err());
        assert!(c.call(json!({"type":"devices"})).is_err());
        c.call(json!({"type":"forget"})).unwrap();
        assert!(c.call(json!({"type":"snapshot"})).is_err());
        worker.join().unwrap()
    }
}
