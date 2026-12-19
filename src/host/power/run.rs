//! Shared queue with exactly one writer per unit. A remote attempt never
//! publishes directly. A lost or rejected unit can only be retried locally.
use super::{
    batch::{Batch, Input},
    job::Job,
    plan, recipe,
    remote::{self, Remote},
};
use anyhow::{ensure, Context, Result};
use std::collections::VecDeque;
use std::path::Path;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use std::time::Instant;

struct Queue<'a> {
    job: &'a Job,
    batch: &'a Batch,
    pending: Mutex<VecDeque<usize>>,
    fallback: Mutex<VecDeque<usize>>,
    error: Mutex<Option<&'static str>>,
    written: AtomicU64,
}

impl Queue<'_> {
    fn alive(&self) -> bool {
        self.job.alive() && self.error.lock().unwrap().is_none()
    }
    fn check(&self) -> Result<()> {
        if let Some(code) = *self.error.lock().unwrap() {
            anyhow::bail!(code)
        }
        ensure!(self.job.alive(), "cancelled");
        Ok(())
    }
    fn store(&self, index: usize, bytes: &[u8], peer: Option<usize>) -> Result<()> {
        self.check()?;
        let size = self
            .written
            .fetch_add(bytes.len() as u64, Ordering::Relaxed);
        ensure!(size + bytes.len() as u64 <= 2 << 30, "size");
        self.batch.store(index, bytes)?;
        self.job.edit(|v| {
            v.completed += 1;
            if let Some(i) = peer {
                v.peers[i].completed += 1;
            } else {
                v.local.completed += 1;
            }
        });
        Ok(())
    }
    fn local_unit(&self, index: usize) -> Result<()> {
        #[cfg(test)]
        if self.job.simulated_ms.is_some() {
            // Reserve a deterministic window for loopback probes on fast CI.
            std::thread::sleep(std::time::Duration::from_millis(12));
        }
        let raw = self.batch.get(index)?;
        let result = self.batch.kind.run(&raw, || self.alive())?;
        self.store(index, &result, None)
    }
    fn lane(&self, remote: Option<&Remote<'_>>) -> Result<()> {
        loop {
            self.check()?;
            if remote.is_some_and(|r| !r.live()) {
                break;
            }
            let retry = if remote.is_none() {
                self.fallback.lock().unwrap().pop_front()
            } else {
                None
            };
            let Some(i) = retry.or_else(|| self.pending.lock().unwrap().pop_front()) else {
                break;
            };
            let Some(r) = remote else {
                self.local_unit(i)?;
                continue;
            };
            let raw = self.batch.get(i)?;
            let packed = recipe::pack(&raw)?;
            if packed.len() > recipe::PACKED_LIMIT {
                self.fallback.lock().unwrap().push_back(i);
                continue;
            }
            match r.unit(i, self.batch.hash(i), &packed) {
                Ok(data) => self.store(i, &data, Some(r.offer.index))?,
                Err(e) => {
                    self.fallback.lock().unwrap().push_back(i);
                    self.job.edit(|v| v.retries += 1);
                    r.close(super::reason(&e));
                    break;
                }
            }
        }
        Ok(())
    }
    fn worker(&self, r: Option<&Remote<'_>>) {
        if let Err(e) = self.lane(r) {
            self.error.lock().unwrap().get_or_insert(super::reason(&e));
        }
    }
    fn reserve(&self, r: &Remote<'_>) {
        if !self.alive() || self.pending.lock().unwrap().is_empty() || !r.start() {
            return;
        }
        self.job.phase("sharing");
        std::thread::scope(|s| {
            let watch = s.spawn(|| r.monitor());
            // Always release the monitor before propagating a failed lane.
            let workers = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                std::thread::scope(|lanes| {
                    for _ in 0..r.offer.slots {
                        lanes.spawn(|| self.worker(Some(r)));
                    }
                });
            }));
            if workers.is_err() {
                self.error.lock().unwrap().get_or_insert("failed");
            }
            r.close("released");
            let _ = watch.join();
        });
        self.job.edit(|v| {
            if !v.peers.iter().any(|p| p.status == "working") {
                v.phase = "local"
            }
        });
    }
    fn assign(&self, runtime: &str, ms: u64, local: u32) {
        let peers = remote::probe(self.job, runtime);
        if !self.alive() {
            return;
        }
        let remaining = self.pending.lock().unwrap().len();
        let candidates: Vec<_> = peers.iter().map(|r| r.offer).collect();
        let plan = plan::choose(
            remaining,
            ms,
            self.batch.bytes / self.batch.len() as u64,
            local,
            &candidates,
        );
        self.job.edit(|v| {
            v.estimate = Some(plan.estimate);
            v.phase = "local";
            if plan.chosen.is_empty() {
                v.reason = Some(if peers.is_empty() {
                    "noHelp"
                } else {
                    "unprofitable"
                });
            }
        });
        std::thread::scope(|s| {
            for r in &peers {
                if plan.chosen.contains(&r.offer.index) {
                    s.spawn(move || self.reserve(r));
                } else {
                    s.spawn(move || r.close("unused"));
                }
            }
        });
    }
}

pub(super) fn execute(job: &Job, root: &Path, input: Option<Input>) -> Result<Option<String>> {
    ensure!(job.alive(), "cancelled");
    let runtime = job.kind.runtime()?;
    let local = job.meter.read().ok().map(|r| r.stats(None));
    let slots = local.as_ref().map_or(1, |s| s.slots.max(1));
    job.edit(|v| {
        v.local.stats = local;
        v.local_slots = slots;
    });
    let Some(input) = input else {
        let peers = remote::probe(job, &runtime);
        ensure!(job.alive(), "cancelled");
        if peers.is_empty() {
            job.edit(|v| {
                v.reason = Some(if v.peers.is_empty() {
                    "noPeers"
                } else {
                    "noHelp"
                })
            });
        }
        return Ok(None);
    };
    if job.kind == recipe::Kind::Project {
        return super::project::dispatch(job, root, input.tasks.context("project")?);
    }
    let batch = Batch::snapshot(root, input, || job.alive())?;
    let queue = Queue {
        job,
        batch: &batch,
        pending: Mutex::new((1..batch.len()).collect()),
        fallback: Default::default(),
        error: Default::default(),
        written: AtomicU64::new(0),
    };
    job.edit(|v| {
        v.total = batch.len();
        v.phase = "measuring";
    });
    // The pilot produces the first real output. Local lanes keep working
    // during the measurement window, even if every helper declines.
    let start = Instant::now();
    queue.local_unit(0)?;
    let ms = (start.elapsed().as_millis() as u64).max(1);
    #[cfg(test)]
    let ms = job.simulated_ms.unwrap_or(ms);
    let remaining = batch.len() - 1;
    let small = remaining.div_ceil(slots as usize) as u64 * ms < 30_000;
    let reason = if !job.sharing() {
        Some("local")
    } else if job.peers.all().is_empty() {
        Some("noPeers")
    } else if small {
        Some("small")
    } else {
        None
    };
    job.edit(|v| {
        v.phase = "local";
        v.reason = reason;
    });
    std::thread::scope(|s| {
        if reason.is_none() {
            s.spawn(|| queue.assign(&runtime, ms, slots));
        }
        for _ in 0..slots.min(remaining as u32) {
            s.spawn(|| queue.worker(None));
        }
    });
    // The last remote lane may finish after every local lane has stopped.
    queue.check()?;
    queue.lane(None)?;
    queue.check()?;
    let id = job.edit(|v| {
        if v.peers.iter().all(|p| p.completed == 0) && v.reason.is_none() {
            v.reason = Some("noHelp")
        }
        if job.local.load(Ordering::Acquire) {
            v.reason = Some("local")
        }
        if v.completed == v.total {
            Some(v.id.clone())
        } else {
            None
        }
    });
    job.phase("verifying");
    let dir = batch.publish(&id.ok_or_else(|| anyhow::anyhow!("integrity"))?, || {
        job.alive()
    })?;
    Ok(Some(dir))
}
