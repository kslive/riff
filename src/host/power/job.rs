//! One in-memory job per coordinating host. A job outlives a single MCP call,
//! never the turn that requested it. No telemetry or project paths in the journal.
use super::{
    super::routes::Directory,
    batch::Input,
    capacity::{Meter, Stats},
    plan::Estimate,
    recipe::Kind,
};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct Node {
    pub name: String,
    pub status: &'static str,
    pub stats: Option<Stats>,
    pub round_trip_ms: Option<u64>,
    pub history: VecDeque<u32>,
    pub completed: usize,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct View {
    pub id: String,
    pub phase: &'static str,
    pub reason: Option<&'static str>,
    pub kind: Kind,
    pub assessment: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tasks: Vec<super::project::Row>,
    pub total: usize,
    pub completed: usize,
    pub local_slots: u32,
    pub local: Node,
    pub peers: Vec<Node>,
    pub estimate: Option<Estimate>,
    pub retries: usize,
    pub result: Option<String>,
    #[serde(skip)]
    end: Option<Instant>,
}

impl Node {
    pub fn update(&mut self, stats: Stats) {
        if let Some(n) = stats.cpu {
            self.history.push_back(n);
            if self.history.len() > 60 {
                self.history.pop_front();
            }
        }
        self.stats = Some(stats);
    }
}

pub(super) struct Job {
    pub view: Mutex<View>,
    pub start: Instant,
    pub peers: Directory,
    pub kind: Kind,
    pub meter: Meter,
    owner: String,
    turn: String,
    stop: Arc<AtomicBool>,
    cancel: AtomicBool,
    pub local: AtomicBool,
    pub done: AtomicBool,
    #[cfg(test)]
    pub simulated_ms: Option<u64>,
}

pub(super) struct Request {
    pub owner: String,
    pub turn: String,
    pub stop: Arc<AtomicBool>,
    pub root: PathBuf,
    pub kind: Kind,
    pub input: Option<Input>,
    pub peers: Directory,
    #[cfg(test)]
    pub simulated_ms: Option<u64>,
}

impl Job {
    fn new(r: &Request) -> Result<Self> {
        Ok(Self {
            view: Mutex::new(View {
                id: super::new_id()?,
                phase: "preparing",
                reason: None,
                kind: r.kind,
                assessment: r.input.is_none(),
                tasks: Vec::new(),
                total: 0,
                completed: 0,
                local_slots: 0,
                local: Default::default(),
                peers: Vec::new(),
                estimate: None,
                retries: 0,
                result: None,
                end: None,
            }),
            start: Instant::now(),
            peers: r.peers.clone(),
            kind: r.kind,
            #[cfg(test)]
            meter: if r.simulated_ms.is_some() {
                Meter::free()
            } else {
                Meter::default()
            },
            #[cfg(not(test))]
            meter: Meter::default(),
            owner: r.owner.clone(),
            turn: r.turn.clone(),
            stop: r.stop.clone(),
            cancel: AtomicBool::new(false),
            local: AtomicBool::new(false),
            done: AtomicBool::new(false),
            #[cfg(test)]
            simulated_ms: r.simulated_ms,
        })
    }
    pub fn alive(&self) -> bool {
        !self.cancel.load(Ordering::Acquire)
            && !self.stop.load(Ordering::Acquire)
            && self.start.elapsed() < Duration::from_secs(3600)
    }
    pub fn sharing(&self) -> bool {
        self.alive() && !self.local.load(Ordering::Acquire)
    }
    pub fn edit<T>(&self, f: impl FnOnce(&mut View) -> T) -> T {
        f(&mut self.view.lock().unwrap())
    }
    pub fn phase(&self, p: &'static str) {
        self.edit(|v| v.phase = p)
    }
    pub fn snapshot(&self, agent: bool) -> Value {
        self.edit(|v| {
            let mut out = json!(&v);
            out["elapsedSeconds"] = json!(v
                .end
                .unwrap_or_else(Instant::now)
                .duration_since(self.start)
                .as_secs());
            out["localOnly"] = json!(self.local.load(Ordering::Acquire));
            out["finished"] = json!(v.end.is_some());
            if agent {
                // A user-defined Mac label may contain names or instructions.
                // Keep it in the local UI and use ordinals in model context.
                if let Some(peers) = out["peers"].as_array_mut() {
                    for (i, p) in peers.iter_mut().enumerate() {
                        p["name"] = json!(format!("Mac {}", i + 1));
                    }
                }
            } else {
                out.as_object_mut().unwrap().remove("result");
            }
            out
        })
    }
    pub fn sample(&self) {
        let mut previous = self.meter.read().ok();
        while !self.done.load(Ordering::Acquire) && self.alive() {
            for _ in 0..10 {
                if self.done.load(Ordering::Acquire) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(100))
            }
            if let Ok(now) = self.meter.read() {
                let stats = now.stats(previous.and_then(|p| now.delta(p)));
                self.edit(|v| v.local.update(stats));
                previous = Some(now)
            }
        }
    }
    fn finish(&self, result: Result<Option<String>>) {
        self.edit(|v| {
            match result {
                Ok(path) => {
                    v.result = path;
                    v.phase = if v.assessment {
                        "assessed"
                    } else if v.kind == Kind::Project && v.completed < v.total {
                        "failed"
                    } else {
                        "done"
                    };
                }
                Err(e) => {
                    let why = if self.start.elapsed() >= Duration::from_secs(3600) {
                        "timeout"
                    } else if !self.alive() {
                        "cancelled"
                    } else {
                        super::reason(&e)
                    };
                    v.phase = if why == "cancelled" {
                        "cancelled"
                    } else {
                        "failed"
                    };
                    v.reason = Some(why);
                    for row in &mut v.tasks {
                        row.unpublished(why, &v.peers);
                    }
                }
            }
            v.end = Some(Instant::now());
            self.done.store(true, Ordering::Release);
        });
    }
}

#[derive(Default, Clone)]
pub(in crate::host) struct Pool(
    Arc<Mutex<Option<Arc<Job>>>>,
    Arc<std::sync::OnceLock<super::outputs::Outputs>>,
);

impl Pool {
    pub(in crate::host) fn set_outputs(&self, outputs: super::outputs::Outputs) {
        let _ = self.1.set(outputs);
    }
    fn current(&self) -> Option<Arc<Job>> {
        self.0.lock().unwrap().clone()
    }
    pub(in crate::host) fn busy(&self) -> bool {
        self.current()
            .is_some_and(|job| !job.done.load(Ordering::Acquire))
    }
    pub(in crate::host) fn read(&self, owner: Option<&str>) -> Value {
        self.current()
            .filter(|j| owner.is_none_or(|o| o == j.owner))
            .map(|job| job.snapshot(owner.is_some()))
            .unwrap_or(Value::Null)
    }
    pub(super) fn begin(&self, r: Request) -> Result<Value> {
        let mut slot = self.0.lock().unwrap();
        if let Some(active) = slot.as_ref() {
            if active.owner == r.owner
                && active.turn == r.turn
                && active.edit(|v| v.assessment == r.input.is_none())
            {
                return Ok(active.snapshot(true));
            }
            ensure!(
                active.done.load(Ordering::Acquire),
                "A Riff Compute job is already active"
            );
        }
        let job = Arc::new(Job::new(&r)?);
        let work = job.clone();
        let outputs = self.1.get().cloned();
        let root = r.root.canonicalize().ok();
        std::thread::Builder::new()
            .name("riff-compute".into())
            .spawn(move || {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    std::thread::scope(|s| {
                        let runner = &work;
                        s.spawn(move || runner.sample());
                        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            super::run::execute(&work, &r.root, r.input)
                        }))
                        .unwrap_or_else(|_| Err(anyhow::anyhow!("failed")));
                        if let (Ok(Some(index)), Some(store), Some(root)) = (&result, outputs, root)
                        {
                            let folder = work.edit(|v| format!("riff-power-{}", v.id));
                            if index == &format!("{folder}/index.json") {
                                let _ = store.record("@primary", root.join(folder));
                            }
                        }
                        work.finish(result);
                    });
                }));
                if result.is_err() {
                    work.finish(Err(anyhow::anyhow!("failed")))
                }
            })?;
        *slot = Some(job.clone());
        Ok(job.snapshot(true))
    }
    pub(in crate::host) fn stop(&self, owner: Option<&str>, args: &Value) -> Result<Value> {
        let job = self
            .current()
            .filter(|j| owner.is_none_or(|o| o == j.owner) && j.edit(|v| args["id"] == v.id))
            .context("Unknown Riff Compute job")?;
        if !job.done.load(Ordering::Acquire) {
            match args["mode"].as_str() {
                Some("local") => job.local.store(true, Ordering::Release),
                Some("cancel") => job.cancel.store(true, Ordering::Release),
                _ => anyhow::bail!("Choose local or cancel"),
            }
        }
        Ok(job.snapshot(owner.is_some()))
    }
    pub(in crate::host) fn end_turn(&self, owner: &str, turn: &str) {
        if let Some(j) = self
            .current()
            .filter(|j| j.owner == owner && j.turn == turn)
        {
            j.cancel.store(true, Ordering::Release)
        }
    }
}
