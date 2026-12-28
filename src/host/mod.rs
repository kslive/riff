mod alerts;
mod artifacts;
pub mod catalog;
mod chats;
pub mod claude_progress;
mod desktop;
mod devices;
pub mod journal;
pub mod network;
mod plugins;
pub use plugins::plugin_state;
mod power;
mod preferences;
mod pty;
pub mod service;
#[cfg(target_os = "macos")]
pub(crate) mod service_pair;
mod updates;
pub fn update_inventory() -> Result<Value> {
    let list = updates::Cache::system()?;
    let start = Instant::now();
    loop {
        let rows = list.rows(false);
        if start.elapsed() >= Duration::from_secs(10)
            || !rows
                .as_array()
                .is_some_and(|r| r.iter().any(|v| v["status"] == "checking"))
        {
            return Ok(rows);
        }
        std::thread::sleep(Duration::from_millis(80));
    }
}
mod vault;
mod workspace;
use preferences::Preferences;
mod routes;
mod rpc;
mod skills;
mod snapshot;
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
    #[serde(default, rename = "appServer", skip_serializing_if = "Option::is_none")]
    pub app_server: Option<bool>,
    #[serde(default, skip_serializing)]
    pub models: Vec<String>,
    #[serde(skip)]
    pub discovery: catalog::models::Discovery,
}
#[derive(Clone)]
pub struct Options {
    pub root: PathBuf,
    pub state: PathBuf,
    pub panels: Option<PathBuf>,
    pub name: String,
    pub devices: bool,
    // Chat tools and paired clients must talk to the same signed capture process.
    pub desktop: Option<Arc<desktop::Desktop>>,
    pub quotas: bool,
    pub profiles: Vec<Profile>,
    pub scanner: Option<catalog::Scanner>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Grant {
    token: Secret,
    device: String,
}
struct Registry {
    invites: Vec<(Instant, Secret)>,
    grants: Vec<Grant>,
    lan: Option<network::LanStatus>,
}
pub struct Host {
    addr: SocketAddr,
    options: Options,
    keys: snow::Keypair,
    primary: Option<routes::Directory>,
    vault: Option<Arc<vault::Vault>>,
    owner_invite: Option<Secret>,
    snapshots: snapshot::Cache,
    alerts: alerts::Broker,
    quotas: usage::Cache,
    maintenance: std::sync::RwLock<bool>,
    release_inbox: crate::ota::Inbox,
    uploads: workspace::Uploads,
    releases: Option<std::path::PathBuf>,
    updates: Option<updates::Cache>,
    simulators: devices::Catalog,
    checkout: workspace::Checkout,
    browser: workspace::Browser,
    chats: chats::Chats,
    helper: power::Helper,
    registry: Mutex<Registry>,
    terminals: Mutex<HashMap<String, Arc<Mutex<Terminal>>>>,
}

impl Options {
    // Capture one immutable profile list for the duration of a request or turn.
    pub(super) fn discovered(&self) -> Self {
        let mut opt = self.clone();
        if let Some(scan) = opt.scanner.take() {
            opt.profiles = scan.current();
        }
        catalog::models::include_families(&mut opt.profiles);
        opt
    }
}
impl Host {
    fn validate_profiles(profiles: &[Profile]) -> Result<()> {
        ensure!(profiles.len() <= 32, "too many launch profiles");
        for (i, p) in profiles.iter().enumerate() {
            ensure!(
                journal::id(&p.id)
                    && p.label.len() <= 96
                    && !p.argv.is_empty()
                    && p.models.len() <= 96
                    && p.models.iter().all(|m| preferences::valid_model(m)),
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
                !profiles[..i].iter().any(|e| e.id == p.id),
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
        Ok(())
    }

    fn own_key(&self) -> String {
        URL.encode(&self.keys.public)
    }
    pub fn enable_releases(&mut self, dir: std::path::PathBuf) -> Result<()> {
        ensure!(dir.is_dir(), "missing release feed");
        self.releases = Some(dir.canonicalize()?);
        Ok(())
    }
    pub fn enable_updates(&mut self) -> Result<()> {
        self.updates = Some(updates::Cache::system()?);
        Ok(())
    }
    pub fn enable_desktop(&mut self) -> Result<()> {
        self.options.desktop = Some(Arc::new(desktop::Desktop::bundled()?));
        Ok(())
    }
    pub fn enable_server_desktop(&mut self) -> Result<()> {
        self.options.desktop = Some(Arc::new(desktop::Desktop::service()?));
        Ok(())
    }
    pub fn enable_primary(&mut self) {
        let peers = routes::Directory::default();
        self.chats.enable_hub(self.own_key(), peers.clone());
        self.primary = Some(peers)
    }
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
        Self::validate_profiles(&options.profiles)?;
        // Upgrade existing journals before the first snapshot. A storage
        // failure must not prevent chat access. Writes retry under the lock.
        if journal::compact(&options.state).is_err() {
            eprintln!("Could not checkpoint Progress during startup");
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
            lan: None,
        });
        let helper = power::Helper::at(&options.state);
        let chats = chats::Chats::default();
        chats.power().set_outputs(helper.space.outputs.clone());
        Ok((
            Self {
                addr,
                helper,
                options,
                keys,
                primary: None,
                vault: None,
                owner_invite: None,
                snapshots: Default::default(),
                alerts: Default::default(),
                quotas: Default::default(),
                maintenance: std::sync::RwLock::new(false),
                release_inbox: crate::ota::Inbox::default(),
                uploads: Default::default(),
                releases: None,
                updates: None,
                simulators: Default::default(),
                checkout: Default::default(),
                browser: Default::default(),
                chats,
                registry,
                terminals: Default::default(),
            },
            codes,
        ))
    }
    // Only the owning process can issue invitations via the control pipe or local owner socket.
    pub fn invite(&self) -> Result<Invitation> {
        let mut registry = self.registry.lock().unwrap();
        let addr = if let Some(lan) = &mut registry.lan {
            let addr = lan.address.context("LAN unavailable")?;
            lan.expired = false;
            addr
        } else {
            self.addr
        };
        registry
            .invites
            .retain(|(at, _)| at.elapsed() < Duration::from_secs(180));
        ensure!(registry.grants.len() < 64, "device limit reached");
        // Replace the previous unredeemed code, leaving all granted sessions intact.
        registry.invites.clear();
        let token = random()?;
        registry.invites.push((Instant::now(), token));
        Ok(Invitation {
            addr,
            pin: self.keys.public.as_slice().try_into()?,
            token,
        })
    }
    #[cfg(test)]
    fn handle(&self, v: Value) -> Result<Value> {
        self.handle_on(v, None)
    }
    fn handle_on(&self, v: Value, path: Option<(SocketAddr, SocketAddr)>) -> Result<Value> {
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
                let owner = self.owner_invite.is_some_and(|v| bool::from(v.ct_eq(&key)));
                if let Some(lan) = &registry.lan {
                    let endpoint = if owner { Some(self.addr) } else { lan.address };
                    ensure!(
                        path.is_some_and(|(local, _)| Some(local) == endpoint),
                        "wrong invitation endpoint"
                    );
                }
                registry.invites.swap_remove(index);
                let prefs = Preferences::load(&self.options)?;
                let effective = prefs.options(&self.options)?;
                let token = random()?;
                ensure!(owner || registry.grants.len() < 64, "device limit");
                let device = if owner {
                    "cove-owner0".to_owned()
                } else {
                    URL.encode(&random()?[..8])
                };
                registry.grants.push(Grant { token, device });
                if let Err(e) = self.save_grants(&registry) {
                    registry.grants.pop();
                    return Err(e);
                }
                return Ok(
                    json!({"primary":self.primary.is_some(),"access":URL.encode(token),"name":prefs.name(&self.options),"version":1,"project":self.options.root.file_name().unwrap_or_default().to_string_lossy(),"profiles":effective.profiles,"devices":self.options.devices}),
                );
            }
            let key = URL.decode(v["access"].as_str().context("missing access")?)?;
            let i = registry
                .grants
                .iter()
                .position(|k| bool::from(k.token.ct_eq(&key)))
                .context("revoked session")?;
            if let Some(lan) = &registry.lan {
                let owner = registry.grants[i].device == "cove-owner0";
                // A previously accepted connection can outlive its listener.
                // Recheck the current address for each frame after a lease change.
                let endpoint = if owner { Some(self.addr) } else { lan.address };
                ensure!(
                    path.is_some_and(|(local, _)| Some(local) == endpoint),
                    "wrong session endpoint"
                );
            }
            if v["request"]["type"] == "forget" {
                let g = registry.grants.swap_remove(i);
                self.save_grants(&registry)?;
                drop(registry);
                self.chats.network().forget(Some(&g.device));
                self.helper.revoke(Some(&g.device));
                self.uploads.release(&g.device);
                self.terminals.lock().unwrap().retain(|key, _| {
                    let owner = key.split(':').next().unwrap_or_default();
                    owner != g.device && !owner.starts_with(&format!("{}.", g.device))
                });
                if let Some(peers) = &self.primary {
                    peers.release(&g.device)
                }
                if let Some(d) = &self.options.desktop {
                    d.release(&g.device)
                }
                return Ok(json!({"data":true}));
            }
            registry.grants[i].device.clone()
        };
        let guard = self.maintenance.read().unwrap();
        ensure!(!*guard, "Riff is restarting");
        let req = &v["request"];
        // Long polls never hold the maintenance lock or follow a second hop.
        if matches!(
            req["type"].as_str(),
            Some("notification_watch" | "notification_state")
        ) {
            drop(guard);
            let grant = URL.decode(v["access"].as_str().context("missing access")?)?;
            let data = self.notifications(req, &grant)?;
            return Ok(json!({"data":data}));
        }
        if matches!(req["type"].as_str(), Some("power_link" | "power_result")) {
            let (local, remote) = path.context("direct LAN required")?;
            ensure!(power::link::accepts(local, remote), "direct LAN required");
            // Do not block a host update or hold a registry lock during long polls.
            drop(guard);
            let result = self
                .chats
                .network()
                .receive(&self.own_key(), &device, req)?;
            ensure!(
                self.registry
                    .lock()
                    .unwrap()
                    .grants
                    .iter()
                    .any(|g| g.device == device),
                "revoked session"
            );
            return Ok(json!({"data":result}));
        }
        let indirect = req["type"] == "through";
        let (device, req) = if indirect {
            routes::allow(&req["operation"])?;
            (routes::endpoint_id(&device, req)?, &req["operation"])
        } else {
            (device, req)
        };
        // Browsing cannot change a checkout or start work. A slow volume must
        // not block maintenance on either the primary or the serving Mac.
        let operation = if req["type"] == "route" {
            &req["request"]
        } else {
            req
        };
        if matches!(
            operation["type"].as_str(),
            Some("folders" | "project_files")
        ) {
            drop(guard);
        }
        let out = match req["type"].as_str() {
            Some(
                "appearance" | "folder_save" | "folder_remove" | "folder_fold" | "rename_chat"
                | "file_chat" | "profile_save" | "profile_remove" | "group_save" | "group_remove",
            ) => Preferences::update(&self.options, req),
            Some("skill_settings") => {
                let vault = self
                    .vault
                    .as_deref()
                    .context("Хранилище скиллов недоступно")?;
                let cwd = req["cwd"].as_str().context("Нет папки чата")?;
                workspace::directory(&self.options, cwd)?;
                skills::local::settings(vault, cwd, req)
            }
            Some("power_status") => Ok(self.compute_panel(!indirect && device == "cove-owner0")),
            Some("power_stop") => self.chats.power().stop(None, req),
            Some("power_peer") if !indirect => {
                let (local, remote) = path.context("direct LAN required")?;
                ensure!(power::link::accepts(local, remote), "direct LAN required");
                Ok(self.helper.handle(&device, req, || self.compute_workload()))
            }
            Some("power_storage") if !indirect => {
                if let Some(host) = req["host"].as_str() {
                    let client = self
                        .primary
                        .as_ref()
                        .context("not a primary Mac")?
                        .client(host)?;
                    let addr =
                        power::link::endpoint(&client, host).context("direct LAN required")?;
                    let reply = power::link::send(
                        &client,
                        addr,
                        "space",
                        json!({"action":req["action"],"kind":req["kind"],"snapshot":req["snapshot"]}),
                    )?;
                    ensure!(reply["reason"].is_null(), "helper storage unavailable");
                    Ok(reply)
                } else {
                    ensure!(device == "cove-owner0", "requires local owner");
                    ensure!(
                        req["action"] != "clear" || !self.chats.power().busy(),
                        "busy"
                    );
                    self.helper.storage(None, req)
                }
            }
            Some("power_project") if !indirect && device == "cove-owner0" => {
                self.project_permission(req)
            }
            Some("power_permission") if !indirect && device == "cove-owner0" => {
                self.helper_permission(req["enabled"].as_bool().context("missing preference")?)
            }
            Some("route") => self
                .primary
                .as_ref()
                .context("not a primary Mac")?
                .forward(&device, req),
            Some("release_view") => {
                let endpoint = routes::endpoint_id(&device, req)?;
                self.uploads.release(&endpoint);
                if let Some(d) = &self.options.desktop {
                    d.release(&endpoint)
                }
                let owner = endpoint + ":";
                self.terminals
                    .lock()
                    .unwrap()
                    .retain(|key, _| !key.starts_with(&owner));
                Ok(json!(true))
            }
            Some("release_offer" | "release_push") if !indirect => self.release_inbox.accept(
                self.releases.as_deref().context("updates not configured")?,
                &device,
                req,
            ),
            Some("release_info" | "release_chunk") if !indirect => {
                crate::ota::serve(self.releases.as_deref(), req)
            }
            Some("snapshot") => self.snapshot(req, indirect),
            Some("panel" | "panel_action") => {
                plugins::interactive(self.options.panels.as_deref(), req)
            }
            Some("pin") if req["key"] == "chats" => {
                let _guard = self.checkout.switching.lock().unwrap();
                let id = req["item"].as_str().context("missing chat")?;
                ensure!(
                    !journal::deleted(&self.options.state, id)?,
                    "Chat was deleted"
                );
                plugins::update(
                    self.options
                        .panels
                        .as_deref()
                        .unwrap_or(&self.options.state),
                    self.options.panels.as_deref(),
                    req,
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
            Some("profile_scan") => {
                let scan = self
                    .options
                    .scanner
                    .as_ref()
                    .context("На этом Маке поиск агентов выключен")?;
                scan.rescan()?;
                preferences::refresh_catalogues();
                let prefs = Preferences::load(&self.options)?;
                let effective = prefs.options(&self.options)?;
                if effective.profiles.iter().any(|p| p.argv == ["claude"]) {
                    self.quotas.read(
                        &effective.state,
                        effective.quotas,
                        true,
                        &effective.profiles,
                    );
                }
                Ok(json!(prefs.public(&effective)))
            }
            Some("cli_check") => Ok(self
                .updates
                .as_ref()
                .context("updates disabled")?
                .rows(true)),
            Some("cli_update") => self
                .updates
                .as_ref()
                .context("updates disabled")?
                .update(req),
            Some("usage") => Ok(self.quotas.read(
                &self.options.state,
                self.options.quotas,
                true,
                &Preferences::load(&self.options)?
                    .options(&self.options)?
                    .profiles,
            )),
            Some("artifact") => artifacts::read_part(&self.options.state, req),
            Some("preview") => artifacts::preview(
                &self.options.state,
                req["id"].as_str().context("missing session")?,
                req["ref"].as_str().context("missing attachment")?,
            ),
            Some("folders" | "project_files") => self.browser.browse(&self.options, req),
            Some("delete_chat") => {
                // A new turn or terminal must not open between validation and deletion.
                let _guard = self.checkout.switching.lock().unwrap();
                let open = self
                    .terminals
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|(_, term)| !term.lock().unwrap().closed())
                    .filter_map(|(key, _)| key.split(':').nth(1).map(str::to_owned))
                    .collect::<Vec<_>>();
                self.chats.delete(&self.options, req, &open)
            }
            Some("change_directory") => {
                let _guard = self.checkout.switching.lock().unwrap();
                let base = req["base"].as_str().context("missing folder")?;
                let next = workspace::directory(&self.options, base)?;
                let name = next.root.file_name().unwrap_or_default().to_string_lossy();
                self.chats.change_directory(req, base, &name)?;
                Ok(json!({"git":self.checkout.snapshot(&next,self.busy()),"name":name}))
            }
            Some("switch_branch") => {
                let _guard = self.checkout.switching.lock().unwrap();
                self.checkout.change(
                    &workspace::directory(&self.options, req["base"].as_str().unwrap_or_default())?,
                    req,
                    self.busy(),
                )
            }
            Some("terminal_decline") => self.chats.decline_terminal(req),
            Some("decision") => self.chats.decide(req),
            Some("notification_detail") => {
                let journal = self.snapshots.journal(&self.options.state)?;
                Ok(self.chats.alert_detail(req, &journal))
            }
            Some("assistant_index") => Ok(self.chats.index(
                &self.options,
                &self.own_key(),
                req["queries"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default(),
            )),
            Some("assistant_turn") => self.chats.assistant_turn(&self.options, req),
            Some("assistant_decide") => self.chats.assistant_decide(&self.options, req),
            Some("assistant_deliver") => {
                let _guard = self.checkout.switching.lock().unwrap();
                self.chats.deliver(&self.options, req)
            }
            Some("chat_choice") => {
                if chats::assistant::reserved(req["id"].as_str().unwrap_or("")) {
                    ensure!(!indirect && self.primary.is_some(), "reserved chat");
                }
                self.chats.set_choice(
                    &Preferences::load(&self.options)?.options(&self.options)?,
                    req,
                )
            }
            Some("result_seen") => self.chats.mark_result_seen(req),
            Some("limit_continue") => self.chats.set_limit(req),
            Some("limit_default") => {
                let _guard = self.checkout.switching.lock().unwrap();
                Preferences::update(&self.options, req)
            }
            Some("upload_begin") => {
                let id = req["id"].as_str().context("missing session")?;
                ensure!(!chats::assistant::reserved(id), "reserved chat");
                self.uploads.begin(
                    &Preferences::load(&self.options)?.options(&self.options)?,
                    &device,
                    req,
                )
            }
            Some("upload_chunk" | "upload_cancel") => self.uploads.write(&device, req),
            Some("turn") => {
                ensure!(
                    !chats::assistant::reserved(req["id"].as_str().unwrap_or("")),
                    "reserved chat"
                );
                let _guard = self.checkout.switching.lock().unwrap();
                self.chats.submit_from(
                    device.split('.').next().unwrap_or_default(),
                    &self.own_key(),
                    &self.options,
                    req,
                    None,
                    self.uploads.take(&device, req)?,
                )
            }
            Some("chat") if req["sessionId"] == true => self.chats.session_id(
                &Preferences::load(&self.options)?.options(&self.options)?,
                req["id"].as_str().context("missing session")?,
            ),
            Some("chat") => self
                .chats
                .read(req["id"].as_str().context("missing session")?, req),
            Some("queue") => self.chats.queue_action(req),
            Some("stop") => self
                .chats
                .stop(req["id"].as_str().context("missing session")?),
            Some("answer") => journal::change(
                &self.options.state,
                req["id"].as_str().context("missing run")?,
                "answer",
                req,
            ),
            Some("myness_request_access") => self.options.request_screen_access(req),
            Some("open_surface" | "surface_frame") => self
                .options
                .desktop
                .as_ref()
                .context("screen sharing disabled")?
                .request(&device, req),
            Some("devices" | "frame" | "tap" | "swipe") if self.options.devices => {
                devices::request(req)
            }
            Some("terminal") => self.terminal(&device, req),
            _ => bail!("operation unavailable"),
        };
        out.map(|r| json!({"data":r}))
    }
    fn busy(&self) -> bool {
        self.helper.busy() || self.chats.power().busy() || self.workload()
    }
    fn compute_workload(&self) -> bool {
        // try_lock reports contention as busy. Concurrent health checks can
        // overlap briefly. A real foreground task still preempts the helper.
        if !self.workload() {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
        self.workload()
    }
    fn workload(&self) -> bool {
        self.uploads.busy()
            || self.chats.busy()
            || self
                .terminals
                .try_lock()
                .map(|terms| {
                    terms
                        .values()
                        .any(|t| t.try_lock().map(|term| !term.closed()).unwrap_or(true))
                })
                .unwrap_or(true)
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
        let login = req["login"] == true;
        ensure!(
            !login
                || (offer.is_empty()
                    && chat.is_some()
                    && effective.profiles.iter().any(|a| a.id == "shell")
                    && p.can_login()),
            "profile login unavailable"
        );
        let key = format!("{device}:{}:{}:{}:{login}", chat.unwrap_or(""), p.id, offer);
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
                ensure!(
                    req["open"] == true && req["inspect"] != true && req.get("interrupt").is_none(),
                    "session closed"
                );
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
                if let Some(id) = chat {
                    ensure!(
                        !journal::deleted(&self.options.state, id)?,
                        "Chat was deleted"
                    );
                }
                let location = chat.and_then(|id| self.chats.location(id));
                let base = location
                    .as_deref()
                    .unwrap_or_else(|| req["cwd"].as_str().unwrap_or_default());
                let scoped = workspace::directory(&effective, base)?;
                let argv = if login {
                    // Login is user-initiated and runs in an isolated PTY.
                    // Do not feed codes or login output to a model or journal.
                    let mut args = p.command_line();
                    match p.adapter() {
                        Some("codex") => args.extend(["login".into(), "--device-auth".into()]),
                        Some("claude") => args.extend(["auth".into(), "login".into()]),
                        Some("kimi" | "omp") => args.push("login".into()),
                        _ => bail!("unsupported login"),
                    }
                    args
                } else if offer.is_empty() {
                    catalog::Catalog::for_project(&scoped.root).launch(
                        p,
                        &self.options.state,
                        &run,
                        p.slot(&effective.profiles),
                    )?
                } else {
                    self.chats.approve_terminal(&effective, &run, offer)?
                };
                let on_exit = if login && p.adapter() == Some("claude") {
                    let quotas = self.quotas.clone();
                    let discovery = p.discovery.clone();
                    let key = usage::claude::id(p, &effective.profiles);
                    let state = self.options.state.clone();
                    Some(Box::new(move || {
                        for suffix in ["", "-week"] {
                            let _ = std::fs::remove_file(
                                state.join(format!("usage-{key}{suffix}.json")),
                            );
                        }
                        quotas.login_ended(&key);
                        discovery.update_claude(&key, Default::default());
                    }) as Box<dyn FnOnce() + Send>)
                } else {
                    (login && p.codex_server()).then(|| {
                        let quotas = self.quotas.clone();
                        let id = if p.argv.iter().any(|s| s.starts_with("CODEX_HOME=")) {
                            p.id.clone()
                        } else {
                            "codex".into()
                        };
                        let home = preferences::codex_home(&argv);
                        Box::new(move || {
                            preferences::refresh_login(&home);
                            quotas.login_ended(&id);
                        }) as Box<dyn FnOnce() + Send>
                    })
                };
                let opened =
                    Terminal::open(&scoped.root, req, &argv, &run, &self.options.state, on_exit);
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
        let path = Some((socket.local_addr()?, socket.peer_addr()?));
        let mut channel = Channel::accept(socket, &self.keys.private)?;
        for n in 0..256 {
            let request = channel.read(3_200_000)?;
            let again = request["keep"] == true && request["access"].is_string() && n < 255;
            // Each frame goes through the registry, including existing connections
            // after revocation. A failed operation does not desync the transport.
            let mut result = match self.handle_on(request, path) {
                Ok(value) => value,
                Err(e) => json!({"error":e.to_string()}),
            };
            if again {
                result["keep"] = json!(true);
            }
            channel.write(&result)?;
            if !again {
                break;
            }
        }
        Ok(())
    }
    pub fn run(self, listener: TcpListener) -> Result<()> {
        self.serve(listener, false)
    }
    fn reserve_update(&self) -> bool {
        // A queued writer can block later readers on macOS, including heartbeats.
        // Tolerate a short concurrent request without ever queuing that writer.
        let until = Instant::now() + Duration::from_millis(200);
        loop {
            if let Ok(mut hold) = self.maintenance.try_write() {
                if *hold || self.busy() || self.updates.as_ref().is_some_and(updates::Cache::busy) {
                    return false;
                }
                *hold = true;
                return true;
            }
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn cancel_update(&self) {
        // A cancelled or timed-out check need not wait for outstanding work.
        if *self.maintenance.read().unwrap() {
            *self.maintenance.write().unwrap() = false;
        }
    }
    pub fn serve(self, listener: TcpListener, control: bool) -> Result<()> {
        self.serve_inner(listener, control, None, None)
    }
    pub fn serve_on_lan(mut self, listener: TcpListener, lan: network::FollowLan) -> Result<()> {
        ensure!(
            listener.local_addr()?.ip().is_loopback() && self.owner_invite.is_some(),
            "LAN sharing needs a local owner"
        );
        self.registry.get_mut().unwrap().lan = Some(network::LanStatus::default());
        self.serve_inner(listener, true, None, Some(lan))
    }
    fn serve_inner(
        self,
        listener: TcpListener,
        control: bool,
        service: Option<service::Owner>,
        lan: Option<network::FollowLan>,
    ) -> Result<()> {
        let _discovery = network::announce(
            listener.local_addr()?,
            &self.options.name,
            &self.keys.public,
            service.is_some(),
        );
        catalog::models::refresh(&self.options.profiles);
        let shared = Arc::new(self);
        power::mesh::start(&shared);
        if let Some(owner) = service {
            owner.start(&shared)?;
        }
        if let (Some(dir), Some(peers)) = (shared.releases.clone(), shared.primary.clone()) {
            let active = Arc::downgrade(&shared);
            std::thread::spawn(move || {
                let mut sender = crate::ota::Sender::default();
                std::thread::sleep(Duration::from_secs(2));
                while active.strong_count() > 0 {
                    sender.tick(&dir, peers.all());
                    std::thread::sleep(Duration::from_secs(45));
                }
            });
        }
        let idle = Arc::downgrade(&shared);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(10));
            let Some(host) = idle.upgrade() else {
                break;
            };
            host.uploads.expire();
            host.chats.clean_idle(usage::now());
            host.poll_limits();
        });
        if control {
            // Closing the private socket wakes poll even with Wi-Fi off, an
            // unassigned IP or a full TCP backlog. Never dial the old address.
            let (closed, lifetime) = std::os::unix::net::UnixStream::pair()?;
            let owner = shared.clone();
            std::thread::spawn(move || {
                let _lifetime = lifetime;
                use std::io::{BufRead, Write};
                for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                    if let Some(records) = line.strip_prefix("links ") {
                        if let Some(peers) = &owner.primary {
                            let _ = peers.replace(&owner.own_key(), records);
                        }
                        continue;
                    }
                    let result = if let Some(invite) = line.strip_prefix("link ") {
                        owner
                            .primary
                            .as_ref()
                            .context("not primary")
                            .and_then(|d| d.pair(&owner.own_key(), invite))
                            .unwrap_or_else(|_| json!({"error":"link failed"}))
                    } else if line == "prepare_update" {
                        json!({"ready":owner.reserve_update()})
                    } else if line == "cancel_update" {
                        owner.cancel_update();
                        continue;
                    } else if line == "revoke" {
                        owner
                            .revoke_all()
                            .map(|_| json!({"revoked":true}))
                            .unwrap_or_else(|_| json!({"error":"revocation failed"}))
                    } else if line == "lan_status" {
                        json!(owner.registry.lock().unwrap().lan)
                    } else if line == "invite_status" {
                        // Only the owner control pipe can observe redemption. No
                        // token, device identity or client record leaves the host.
                        let registry = owner.registry.lock().unwrap();
                        let usable = registry
                            .invites
                            .iter()
                            .any(|(at, _)| at.elapsed() < Duration::from_secs(180));
                        let moved = registry.lan.as_ref().is_some_and(|v| v.expired);
                        json!({"pending":usable,"redeemed":registry.invites.is_empty() && !moved})
                    } else if line == "invite" {
                        owner
                            .invite()
                            .map(|i| json!({"code":i.encode(),"expires_in":180}))
                            .unwrap_or_else(|_| {
                                let registry = owner.registry.lock().unwrap();
                                if registry.lan.as_ref().is_some_and(|l| l.address.is_none()) {
                                    json!({"error":"lan_unavailable"})
                                } else {
                                    json!({"error":"cannot issue invitation"})
                                }
                            })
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
            });
            return network::serve_controlled(&shared, listener, closed, lan);
        }
        for socket in listener.incoming() {
            shared.dispatch_socket(socket?);
        }
        Ok(())
    }
    fn dispatch_socket(self: &Arc<Self>, socket: TcpStream) {
        if Arc::strong_count(self) > 24 {
            return;
        }
        let host = self.clone();
        std::thread::spawn(move || {
            let _ = host.exchange(socket);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::Client;
    #[test]
    fn update_check_cannot_wait_on_an_outstanding_request_or_block_new_clients() {
        let tmp = tempfile::tempdir().unwrap();
        let opt = Options {
            root: tmp.path().into(),
            state: tmp.path().into(),
            panels: None,
            name: "Test".into(),
            profiles: vec![],
            scanner: None,
            devices: false,
            desktop: None,
            quotas: false,
        };
        let (host, invites) = Host::create(opt, "127.0.0.1:8000".parse().unwrap(), 1).unwrap();
        let host = Arc::new(host);
        let auth = host
            .handle(json!({"invite":URL.encode(invites[0].token)}))
            .unwrap();
        let heartbeat =
            || host.handle(json!({"access":auth["access"],"request":{"type":"snapshot"}}));
        let in_flight = host.maintenance.read().unwrap();
        let (send, receive) = std::sync::mpsc::channel();
        let owner = host.clone();
        let worker = std::thread::spawn(move || {
            let ready = owner.reserve_update();
            owner.cancel_update();
            let _ = send.send(ready);
        });
        assert!(!receive.recv_timeout(Duration::from_secs(2)).unwrap());
        worker.join().unwrap();
        assert!(heartbeat().is_ok());
        drop(in_flight);
        assert!(host.reserve_update());
        assert!(!host.reserve_update());
        assert!(heartbeat().is_err());
        host.cancel_update();
        assert!(heartbeat().is_ok());
    }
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
            scanner: None,
            devices: false,
            desktop: None,
            quotas: false,
        };
        let (host, codes) = Host::create(opt, listener.local_addr().unwrap(), 1).unwrap();
        let invite = codes[0].encode();
        let bad = invite.replace(&codes[0].host_key(), &URL.encode([1; 32]));
        let worker = std::thread::spawn(move || {
            for socket in listener.incoming().take(4).flatten() {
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
        drop(c);
        worker.join().unwrap()
    }
}
