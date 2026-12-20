//! The primary already has outbound, paired connections. Keep that direction
//! for Compute too. A server can answer a LAN-only long poll with one bounded
//! Compute operation. It never receives another Mac's address or credentials.
//! No route to a shell, settings, pairing, storage operations or another hub.
use super::{link, new_id, Host};
use crate::{host::routes::Directory, wire::Client};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, VecDeque};
use std::net::SocketAddr;
use std::sync::{mpsc, Arc, Condvar, Mutex, RwLock, Weak};
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_secs(6);
const STALE: Duration = Duration::from_secs(15);
const MAX_PENDING: usize = 32;

#[derive(Clone)]
pub(in crate::host) enum Peers {
    Direct(Directory),
    Via(Arc<Relay>),
}
impl From<Directory> for Peers {
    fn from(dir: Directory) -> Self {
        Self::Direct(dir)
    }
}

pub(super) enum Endpoint {
    Direct(Arc<Client>, SocketAddr),
    Via(Arc<Relay>, String),
}
impl Peers {
    pub(in crate::host) fn len(&self) -> usize {
        match self {
            Self::Direct(d) => d.all().len(),
            Self::Via(r) => {
                if r.live() {
                    r.nodes.read().unwrap().len()
                } else {
                    0
                }
            }
        }
    }
    pub(super) fn entries(&self) -> Vec<(String, String, Option<Endpoint>)> {
        match self {
            Self::Direct(d) => d
                .all()
                .into_iter()
                .map(|(key, client)| {
                    let name = client.metadata["name"].as_str().unwrap_or("Mac").to_owned();
                    let endpoint =
                        link::endpoint(&client, &key).map(|a| Endpoint::Direct(client, a));
                    (key, name, endpoint)
                })
                .collect(),
            Self::Via(r) => r
                .nodes
                .read()
                .unwrap()
                .iter()
                .map(|(k, n)| {
                    (
                        k.clone(),
                        n.clone(),
                        r.live().then(|| Endpoint::Via(r.clone(), k.clone())),
                    )
                })
                .collect(),
        }
    }
}
impl Endpoint {
    pub(super) fn live(&self, peers: &Peers, key: &str) -> bool {
        match (self, peers) {
            (Self::Direct(c, _), Peers::Direct(d)) => {
                d.client(key).is_ok_and(|v| Arc::ptr_eq(&v, c))
            }
            (Self::Via(r, k), Peers::Via(v)) => {
                k == key
                    && Arc::ptr_eq(r, v)
                    && r.live()
                    && r.nodes.read().unwrap().contains_key(key)
            }
            _ => false,
        }
    }
    pub(super) fn send(&self, op: &str, data: Value, live: impl Fn() -> bool) -> Result<Value> {
        match self {
            Self::Direct(c, a) => link::send(c, *a, op, data),
            Self::Via(r, k) => r.send(k, op, data, live),
        }
    }
}

struct Pending {
    id: String,
    request: Option<Value>,
    reply: mpsc::Sender<Value>,
}
struct Mail {
    last: Instant,
    closed: bool,
    queue: VecDeque<Pending>,
}
pub(in crate::host) struct Relay {
    own: String,
    lane: String,
    nodes: RwLock<BTreeMap<String, String>>,
    mail: Mutex<Mail>,
    ready: Condvar,
}
impl Relay {
    fn live(&self) -> bool {
        let mail = self.mail.lock().unwrap();
        !mail.closed && mail.last.elapsed() < STALE
    }
    fn close(&self) {
        let mut mail = self.mail.lock().unwrap();
        mail.closed = true;
        mail.queue.clear();
        self.ready.notify_all();
    }
    fn send(&self, target: &str, op: &str, data: Value, live: impl Fn() -> bool) -> Result<Value> {
        let id = new_id()?;
        let (reply, rx) = mpsc::channel();
        {
            let mut mail = self.mail.lock().unwrap();
            ensure!(!mail.closed && mail.last.elapsed() < STALE, "unavailable");
            ensure!(mail.queue.len() < MAX_PENDING, "busy");
            mail.queue.push_back(Pending {
                id: id.clone(),
                request: Some(json!({"id":id,"target":target,"op":op,"data":data})),
                reply,
            });
            self.ready.notify_one();
        }
        let deadline = Instant::now() + link::timeout(op) + Duration::from_secs(2);
        let result = loop {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(v) => break Ok(v),
                Err(mpsc::RecvTimeoutError::Timeout)
                    if Instant::now() < deadline && self.live() && live() => {}
                _ => break Err(anyhow::anyhow!("unavailable")),
            }
        };
        self.mail.lock().unwrap().queue.retain(|p| p.id != id);
        result
    }
    fn poll(&self) -> Result<Value> {
        let mut mail = self.mail.lock().unwrap();
        mail.last = Instant::now();
        let (mut mail, _) = self
            .ready
            .wait_timeout_while(mail, POLL, |m| {
                !m.closed && !m.queue.iter().any(|p| p.request.is_some())
            })
            .unwrap();
        ensure!(!mail.closed, "closed");
        // Delivery is at most once. No replay if the connection breaks after dequeue.
        Ok(mail
            .queue
            .iter_mut()
            .find_map(|p| p.request.take())
            .unwrap_or(Value::Null))
    }
    fn reply(&self, req: &Value) -> Result<Value> {
        let mut mail = self.mail.lock().unwrap();
        let pos = mail
            .queue
            .iter()
            .position(|p| req["id"] == p.id && p.request.is_none())
            .context("expired")?;
        let pending = mail.queue.remove(pos).unwrap();
        let _ = pending.reply.send(req["result"].clone());
        Ok(json!(true))
    }
}

// One relay per authenticated direct grant. A second paired client cannot
// claim an existing turn, submit its results, or receive any of its inputs.
#[derive(Default, Clone)]
pub(in crate::host) struct Network(Arc<Mutex<BTreeMap<String, Arc<Relay>>>>);
impl Network {
    pub(in crate::host) fn peers(&self, source: &str) -> Option<Peers> {
        self.0
            .lock()
            .unwrap()
            .get(source)
            .filter(|r| r.live())
            .cloned()
            .map(Peers::Via)
    }
    pub(in crate::host) fn available(&self) -> bool {
        self.0.lock().unwrap().values().any(|r| r.live())
    }
    pub(in crate::host) fn list(&self, source: &str, local: &str) -> Vec<Value> {
        if let Some(Peers::Via(r)) = self.peers(source) {
            let mut rows = vec![json!({"host":r.own,"name":local,"local":true})];
            rows.extend(
                r.nodes
                    .read()
                    .unwrap()
                    .iter()
                    .map(|(host, name)| json!({"host":host,"name":name,"computeOnly":true})),
            );
            rows
        } else {
            Vec::new()
        }
    }
    pub(in crate::host) fn forget(&self, device: Option<&str>) {
        self.0.lock().unwrap().retain(|d, r| {
            if device.is_some_and(|id| id != d) {
                true
            } else {
                r.close();
                false
            }
        });
    }
    pub(in crate::host) fn receive(&self, own: &str, device: &str, req: &Value) -> Result<Value> {
        ensure!(req["v"] == 1, "incompatible");
        let lane = req["lane"]
            .as_str()
            .filter(|s| s.len() == 22 && crate::host::journal::id(s))
            .context("invalid link")?;
        let mut map = self.0.lock().unwrap();
        if req["type"] == "power_result" {
            return map
                .get(device)
                .filter(|r| r.lane == lane)
                .context("expired")?
                .reply(req);
        }
        let rows = req["nodes"]
            .as_array()
            .filter(|v| (1..=64).contains(&v.len()))
            .context("invalid link")?;
        let mut nodes = BTreeMap::new();
        for row in rows {
            let key = row["host"]
                .as_str()
                .filter(|s| s.len() == 43 && *s != own && crate::host::journal::id(s))
                .context("invalid peer")?;
            let label = row["name"]
                .as_str()
                .context("missing name")?
                .chars()
                .filter(|c| !c.is_control())
                .take(48)
                .collect();
            ensure!(nodes.insert(key.to_owned(), label).is_none(), "duplicate");
        }
        let relay = match map.get(device) {
            Some(r) if r.lane == lane && r.live() => {
                // A label change or a new helper must not cancel unrelated jobs.
                // Each target still has to match the grant that offered its lease.
                *r.nodes.write().unwrap() = nodes;
                r.clone()
            }
            _ => {
                let r = Arc::new(Relay {
                    own: own.to_owned(),
                    lane: lane.to_owned(),
                    nodes: RwLock::new(nodes),
                    mail: Mutex::new(Mail {
                        last: Instant::now(),
                        closed: false,
                        queue: VecDeque::new(),
                    }),
                    ready: Condvar::new(),
                });
                if let Some(old) = map.insert(device.to_owned(), r.clone()) {
                    old.close()
                }
                r
            }
        };
        drop(map);
        relay.poll()
    }
}

// The primary only resolves a host key against its own current pairing table.
// Probe IDs are scoped to this source connection and the exact helper grant.
// A disconnected source stops heartbeats, so the ordinary lease expires.
type TargetGrant = (String, Option<Weak<Client>>);
struct Lane {
    primary: Weak<Host>,
    directory: Directory,
    source: String,
    client: Arc<Client>,
    id: String,
    offers: Mutex<BTreeMap<String, TargetGrant>>,
    inflight: std::sync::atomic::AtomicUsize,
}
impl Lane {
    fn connected(&self) -> bool {
        self.primary.strong_count() > 0
            && self
                .directory
                .client(&self.source)
                .is_ok_and(|c| Arc::ptr_eq(&c, &self.client))
    }
    fn forward(&self, req: &Value) -> Result<Value> {
        ensure!(self.connected(), "unavailable");
        let primary = self.primary.upgrade().context("unavailable")?;
        let target = req["target"].as_str().context("missing target")?;
        ensure!(target != self.source, "unsupported");
        let op = req["op"].as_str().context("unsupported")?;
        ensure!(
            matches!(
                op,
                "probe" | "rate" | "lease" | "tick" | "work" | "project" | "part" | "release"
            ),
            "unsupported"
        );
        let client = if target == primary.own_key() {
            None
        } else {
            Some(self.directory.client(target)?)
        };
        let grant = client.as_ref().map(Arc::downgrade);
        let data = &req["data"];
        if op != "probe" {
            let offers = self.offers.lock().unwrap();
            let (id, prior) = offers.get(target).context("stale")?;
            ensure!(
                data["id"] == *id
                    && match (prior, &grant) {
                        (Some(a), Some(b)) => Weak::ptr_eq(a, b),
                        (None, None) => true,
                        _ => false,
                    },
                "stale"
            );
        }
        let reply = if let Some(client) = client {
            drop(primary);
            let address = link::endpoint(&client, target).context("lan")?;
            link::send(&client, address, op, data.clone())?
        } else {
            let guard = primary.maintenance.read().unwrap();
            ensure!(!*guard, "busy");
            primary.helper.handle(
                &format!("mesh-{}", self.source),
                &json!({"v":1,"op":op,"data":data}),
                || primary.compute_workload(),
            )
        };
        if op == "probe" {
            if let Some(id) = reply["id"].as_str().filter(|v| v.len() == 22) {
                self.offers
                    .lock()
                    .unwrap()
                    .insert(target.to_owned(), (id.to_owned(), grant));
            }
        }
        Ok(reply)
    }
    fn poll(self: &Arc<Self>) -> Result<()> {
        let address = link::endpoint(&self.client, &self.source).context("lan")?;
        let mut nodes = {
            let h = self.primary.upgrade().context("unavailable")?;
            vec![json!({"host":h.own_key(),"name":h.options.name})]
        };
        for (host, c) in self.directory.all() {
            if host != self.source && link::endpoint(&c, &host).is_some() {
                nodes.push(json!({"host":host,"name":c.metadata["name"]}));
            }
        }
        let req = self.client.direct(
            link::connect(address)?,
            json!({"type":"power_link","v":1,"lane":self.id,"nodes":nodes}),
            POLL + Duration::from_secs(3),
        )?;
        if req.is_null() {
            return Ok(());
        }
        let id = req["id"]
            .as_str()
            .filter(|id| id.len() == 22)
            .context("invalid reply")?
            .to_owned();
        ensure!(self.connected(), "unavailable");
        use std::sync::atomic::Ordering;
        self.inflight
            .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                (n < MAX_PENDING).then_some(n + 1)
            })
            .map_err(|_| anyhow::anyhow!("busy"))?;
        let lane = self.clone();
        std::thread::spawn(move || {
            let result = lane
                .forward(&req)
                .unwrap_or_else(|e| json!({"reason":super::reason(&e)}));
            if lane.connected() {
                // A failed response is never replayed, even for long project runs.
                if let Ok(socket) = link::connect(address) {
                    let _ = lane.client.direct(
                        socket,
                        json!({"type":"power_result","v":1,"lane":lane.id,"id":id,"result":result}),
                        Duration::from_secs(5),
                    );
                }
            }
            lane.inflight.fetch_sub(1, Ordering::AcqRel);
        });
        Ok(())
    }
    fn run(self: Arc<Self>) {
        while self.connected() {
            let at = Instant::now();
            let failed = self.poll().is_err();
            if failed {
                std::thread::sleep(Duration::from_secs(4));
            } else if at.elapsed() < Duration::from_millis(5) {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    }
}

pub(in crate::host) fn start(primary: &Arc<Host>) {
    let Some(directory) = primary.primary.clone() else {
        return;
    };
    let weak = Arc::downgrade(primary);
    std::thread::spawn(move || {
        let mut lanes: BTreeMap<String, Weak<Lane>> = BTreeMap::new();
        while weak.strong_count() > 0 {
            lanes.retain(|_, lane| lane.upgrade().is_some_and(|l| l.connected()));
            for (source, client) in directory.all() {
                if lanes.contains_key(&source) {
                    continue;
                }
                let Ok(id) = new_id() else { continue };
                let lane = Arc::new(Lane {
                    primary: weak.clone(),
                    directory: directory.clone(),
                    source: source.clone(),
                    client,
                    id,
                    offers: Mutex::default(),
                    inflight: Default::default(),
                });
                lanes.insert(source, Arc::downgrade(&lane));
                std::thread::spawn(move || lane.run());
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}
