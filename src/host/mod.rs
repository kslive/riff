mod artifacts;
pub mod catalog;
mod chats;
mod devices;
pub mod journal;
pub mod network;
mod plugins;
mod pty;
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
    invites: Vec<Secret>,
    issued: Instant,
    grants: Vec<Grant>,
}
pub struct Host {
    options: Options,
    keys: snow::Keypair,
    quotas: usage::Cache,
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
            invites.push(token);
            codes.push(Invitation { addr, pin, token })
        }
        let registry = Mutex::new(Registry {
            invites,
            issued: Instant::now(),
            grants: Vec::new(),
        });
        Ok((
            Self {
                options,
                keys,
                quotas: Default::default(),
                chats: Default::default(),
                registry,
                terminals: Default::default(),
            },
            codes,
        ))
    }
    fn handle(&self, v: Value) -> Result<Value> {
        let device = {
            let mut registry = self.registry.lock().unwrap();
            if let Some(text) = v["invite"].as_str() {
                ensure!(
                    registry.issued.elapsed() < Duration::from_secs(180),
                    "invite expired"
                );
                let key = URL.decode(text)?;
                let index = registry
                    .invites
                    .iter()
                    .position(|k| bool::from(k.ct_eq(&key)))
                    .context("invalid invitation")?;
                registry.invites.swap_remove(index);
                let token = random()?;
                let device = URL.encode(&random()?[..8]);
                registry.grants.push(Grant { token, device });
                return Ok(
                    json!({"access":URL.encode(token),"name":self.options.name,"version":1,"project":self.options.root.file_name().unwrap_or_default().to_string_lossy(),"profiles":self.options.profiles,"devices":self.options.devices}),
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
            Some("snapshot") => Ok(
                json!({"runs":journal::load(&self.options.state)?,"chats":self.chats.list(),"panels":plugins::catalog(self.options.panels.as_deref()),"usage":self.quotas.read(&self.options.state,self.options.quotas,false)}),
            ),
            Some("usage") => Ok(self
                .quotas
                .read(&self.options.state, self.options.quotas, true)),
            Some("preview") => artifacts::preview(
                &self.options.state,
                req["id"].as_str().context("missing session")?,
                req["ref"].as_str().context("missing attachment")?,
            ),
            Some("turn") => self.chats.submit(&self.options, req, None),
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
            Some("devices" | "frame" | "tap") if self.options.devices => devices::request(req),
            Some("terminal") => self.terminal(&device, req),
            _ => bail!("operation unavailable"),
        };
        out.map(|r| json!({"data":r}))
    }
    fn terminal(&self, device: &str, req: &Value) -> Result<Value> {
        let p = self
            .options
            .profiles
            .iter()
            .find(|p| req["profile"] == p.id)
            .context("profile not enabled on this Mac")?;
        let key = format!("{}:{}", device, p.id);
        let term = {
            let mut terms = self.terminals.lock().unwrap();
            if req["close"] == true {
                terms.remove(&key);
                return Ok(json!(true));
            }
            if let Some(v) = terms.get(&key) {
                v.clone()
            } else {
                ensure!(req["open"] == true, "session closed");
                let run = URL.encode(&random()?[..12]);
                let argv = catalog::Catalog::load().launch(
                    p,
                    &self.options.state,
                    &run,
                    p.slot(&self.options.profiles),
                )?;
                let value = Arc::new(Mutex::new(Terminal::open(
                    &self.options.root,
                    req,
                    &argv,
                    &run,
                    &self.options.state,
                )?));
                terms.insert(key, value.clone());
                value
            }
        };
        let out = term.lock().unwrap().exchange(req);
        out
    }
    pub fn exchange(&self, socket: TcpStream) -> Result<()> {
        let mut channel = Channel::accept(socket, &self.keys.private)?;
        let request = channel.read(64 * 1024)?;
        let result = match self.handle(request) {
            Ok(value) => value,
            Err(e) => json!({"error":e.to_string()}),
        };
        channel.write(&result)
    }
    pub fn run(self, listener: TcpListener) -> Result<()> {
        let _discovery = network::announce(
            listener.local_addr()?,
            &self.options.name,
            &self.keys.public,
        );
        let shared = Arc::new(self);
        for socket in listener.incoming() {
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
