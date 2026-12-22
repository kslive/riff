//! Native long polling. One read per connected Mac is shared by all phones.
//! The primary is the only fan-out point. Existing grants are rechecked
//! during a wait, and an unavailable Mac cannot block any other Mac.
use super::{journal, Host};
use crate::wire::Client;
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

pub(super) fn stamp(value: &impl Hash) -> String {
    let mut h = DefaultHasher::new();
    value.hash(&mut h);
    format!("{:016x}", h.finish())
}

#[derive(Default, Deserialize, Hash, Serialize)]
pub(super) struct Row {
    pub chat: String,
    pub status: String,
    pub event: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub alias: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub agent: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct State {
    mac: String,
    rows: Vec<Row>,
    rev: String,
    #[serde(default, rename = "mainOnly")]
    main_only: bool,
}
impl State {
    fn new(mac: String, rows: Vec<Row>) -> Self {
        let rev = stamp(&("main-only", &mac, &rows));
        Self {
            mac,
            rows,
            rev,
            main_only: true,
        }
    }

    fn from_peer(value: Value, index: impl FnOnce() -> Result<State>) -> Result<Self> {
        let mut state: Self = serde_json::from_value(value)?;
        if !state.main_only {
            // Pre-0.1.45 notification feeds include workers without any parent
            // field. The ranked chat index already excludes them. Match ids,
            // never infer parentage from a name, provider or id length.
            let roots: BTreeSet<_> = index()?.rows.into_iter().map(|row| row.chat).collect();
            state.rows.retain(|row| roots.contains(&row.chat));
            state.main_only = true;
            // Keep the peer's original revision for its next long poll.
        }
        Ok(state)
    }
}

// Older servers have a compact session index. Whitelist its fields here
// rather than passing summaries or approval requests to a phone.
fn previous(client: &Client) -> Result<State> {
    let data = client.call(json!({"type":"assistant_index","queries":[]}))?;
    let sessions = data["sessions"].as_array().context("missing index")?;
    let mac = sessions
        .first()
        .and_then(|r| r["mac"].as_str())
        .or_else(|| client.metadata["name"].as_str())
        .unwrap_or("Mac")
        .to_owned();
    let rows = sessions
        .iter()
        .filter_map(|s| {
            let status = s["status"].as_str()?;
            Some(Row {
                chat: s["chat"].as_str()?.into(),
                status: if status == "waiting" {
                    "question"
                } else {
                    status
                }
                .into(),
                event: if status == "working" {
                    String::new()
                } else {
                    format!("index-{}", stamp(&s["updated"]))
                },
                agent: s["provider"].as_str().unwrap_or("").into(),
                ..Default::default()
            })
        })
        .collect();
    Ok(State::new(mac, rows))
}

#[derive(Default)]
struct Remote {
    latest: Option<Arc<State>>,
    polling: bool,
    received: Option<Instant>,
    retry: Option<Instant>,
    legacy: Option<Instant>,
}
impl Remote {
    fn poll(shared: &Arc<Mutex<Self>>, client: Arc<Client>) -> Option<Arc<State>> {
        let mut r = shared.lock().unwrap();
        let latest = r
            .latest
            .as_ref()
            .filter(|_| {
                r.received
                    .is_some_and(|t| t.elapsed() < Duration::from_secs(30))
            })
            .cloned();
        if r.polling || r.retry.is_some_and(|t| t > Instant::now()) {
            return latest;
        }
        let since = latest.as_ref().map(|s| s.rev.clone());
        r.polling = true;
        let mut legacy = r.legacy.filter(|t| *t > Instant::now());
        let reply = shared.clone();
        std::thread::spawn(move || {
            let result = if legacy.is_some() {
                previous(&client).map(Some)
            } else {
                let v = client.call(json!({"type":"notification_state","since":since,"wait":20}));
                match v {
                    Err(e) if e.to_string() == "operation unavailable" => {
                        legacy = Some(Instant::now() + Duration::from_secs(60));
                        previous(&client).map(Some)
                    }
                    Ok(v) if v["same"] == true => Ok(None),
                    Ok(v) => State::from_peer(v, || previous(&client)).map(Some),
                    Err(e) => Err(e),
                }
            };
            let mut r = reply.lock().unwrap();
            r.polling = false;
            r.legacy = legacy;
            let pause = if result.is_err() {
                4
            } else if legacy.is_some() {
                2
            } else {
                0
            };
            r.retry = Some(Instant::now() + Duration::from_secs(pause));
            if result.is_ok() {
                r.received = Some(Instant::now());
            } else {
                // A disconnected or revoked peer cannot seed a newly paired phone with stale data.
                r.latest = None;
            }
            if let Ok(Some(mut state)) = result {
                // A remote must not redirect a notification to the primary's Assistant.
                state
                    .rows
                    .retain(|row| row.profile.is_none() && journal::id(&row.chat));
                r.latest = Some(Arc::new(state));
            }
        });
        latest
    }
}

// A new grant for the same host key must never inherit information
// or a pending reply from the previous connection.
#[derive(Default)]
struct Link {
    client: Weak<Client>,
    state: Arc<Mutex<Remote>>,
}
impl Link {
    fn poll(&mut self, client: Arc<Client>) -> Option<Arc<State>> {
        let next = Arc::downgrade(&client);
        if !self.client.ptr_eq(&next) {
            self.client = next;
            self.state = Arc::default();
        }
        Remote::poll(&self.state, client)
    }
}

#[derive(Default)]
pub(super) struct Broker {
    peers: Mutex<BTreeMap<String, Link>>,
}

impl Host {
    fn alert_state(&self) -> Result<State> {
        let prefs = self.snapshots.preferences(&self.options)?;
        let runs = self.snapshots.journal(&self.options.state)?;
        let mut rows = self.chats.alert_rows(&runs);
        for row in &mut rows {
            if let Some(alias) = prefs.organization.aliases.get(&row.chat) {
                row.alias.clone_from(alias)
            }
        }
        Ok(State::new(prefs.name(&self.options).into(), rows))
    }
    pub(super) fn notifications(&self, req: &Value, grant: &[u8]) -> Result<Value> {
        let fan_out = req["type"] == "notification_watch";
        let since = &req["since"];
        let wait = req["wait"].as_u64().unwrap_or_default().min(25);
        let until = Instant::now() + Duration::from_secs(wait);
        let own = self.own_key();
        loop {
            let result = {
                ensure!(!*self.maintenance.read().unwrap(), "Riff is restarting");
                let local = self.alert_state()?;
                if !fan_out {
                    if *since != local.rev {
                        Some(json!(local))
                    } else if Instant::now() >= until {
                        Some(json!({"same":true}))
                    } else {
                        None
                    }
                } else {
                    let mut keys = vec![own.clone()];
                    let mut online = vec![own.clone()];
                    let mut nodes = Vec::new();
                    if since[&own] != local.rev {
                        nodes.push(json!({"host":own,"state":local}));
                    }
                    let mut peers = self.alerts.peers.lock().unwrap();
                    if let Some(directory) = &self.primary {
                        for (host, client) in directory.all() {
                            keys.push(host.clone());
                            if let Some(remote) =
                                peers.entry(host.clone()).or_default().poll(client)
                            {
                                online.push(host.clone());
                                if since[&host] != remote.rev {
                                    nodes.push(json!({"host":host,"state":remote.as_ref()}));
                                }
                            }
                        }
                    }
                    peers.retain(|host, _| keys.contains(host));
                    let removed = since
                        .as_object()
                        .is_some_and(|map| map.keys().any(|key| !keys.contains(key)));
                    let link_changed = req.get("online").is_some_and(|last| last != &json!(online));
                    if nodes.is_empty() && !removed && !link_changed && Instant::now() < until {
                        None
                    } else {
                        Some(json!({"hosts":keys,"nodes":nodes,"online":online}))
                    }
                }
            };
            ensure!(
                self.registry
                    .lock()
                    .unwrap()
                    .grants
                    .iter()
                    .any(|g| bool::from(g.token.ct_eq(grant))),
                "revoked session"
            );
            if let Some(value) = result {
                return Ok(value);
            }
            std::thread::sleep(Duration::from_millis(650));
        }
    }
}

#[test]
fn old_peers_only_notify_ids_in_the_main_chat_index() {
    let old = json!({"mac":"Mac","rev":"old-rev","rows":[
        {"chat":"chat-main","status":"question","event":"1"},
        {"chat":"chat-child","status":"done","event":"2"},
        {"chat":"chat-unknown","status":"error","event":"3"}
    ]});
    let filtered = State::from_peer(old.clone(), || {
        Ok(State::new(
            "Mac".into(),
            vec![Row {
                chat: "chat-main".into(),
                ..Default::default()
            }],
        ))
    })
    .unwrap();
    assert_eq!(filtered.rows.len(), 1);
    assert_eq!(filtered.rows[0].chat, "chat-main");
    assert_eq!(filtered.rev, "old-rev");
    assert!(State::from_peer(old, || anyhow::bail!("index unavailable")).is_err());
    let current = State::from_peer(json!(filtered), || panic!("duplicate index call")).unwrap();
    assert!(current.main_only);
}
