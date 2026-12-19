use super::super::{
    job::Job,
    plan, public_reason, reason,
    remote::{self, Remote},
};
use super::{
    artifacts::{CHUNK, MAX_BYTES},
    Project, Runner, Task,
};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use std::time::Instant;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::host::power) struct Row {
    #[serde(skip)]
    pub slot: usize,
    id: String,
    runner: Runner,
    status: &'static str,
    needs_setup: bool,
    reason: Option<&'static str>,
    peer: Option<usize>,
    seconds: u32,
    started_at: Option<u64>,
    elapsed_seconds: Option<u64>,
    bytes: u64,
    file: Option<String>,
    sha256: Option<String>,
}
impl Row {
    pub(in crate::host::power) fn unpublished(
        &mut self,
        reason: &'static str,
        peers: &[super::super::job::Node],
    ) {
        let released = self
            .peer
            .and_then(|i| peers.get(i))
            .is_some_and(|p| p.status == "released");
        if matches!(self.status, "queued" | "working" | "receiving")
            || self.file.is_some()
            || (self.reason == Some("uncertain")
                && released
                && matches!(reason, "cancelled" | "timeout"))
        {
            self.status = if self.status == "queued" {
                "skipped"
            } else {
                "failed"
            };
            self.reason = Some(reason);
        }
        self.file = None;
        self.sha256 = None;
    }
    fn new(slot: usize, task: &Task) -> Self {
        Self {
            slot,
            id: task.id.clone(),
            runner: task.runner,
            status: "queued",
            needs_setup: false,
            reason: None,
            peer: None,
            seconds: task.seconds,
            started_at: None,
            elapsed_seconds: None,
            bytes: 0,
            file: None,
            sha256: None,
        }
    }
}
fn eligible(remote: &Remote<'_>, index: usize, task: &Task) -> Result<()> {
    match remote.capabilities.get(&index).map(String::as_str) {
        Some("ready" | "setup") => (),
        Some(code) => anyhow::bail!(public_reason(code)),
        None => anyhow::bail!("incompatible"),
    }
    ensure!(remote.memory_mb >= task.memory + 1536, "memory");
    // This mode optimizes primary-Mac occupancy, not a fictional local speedup.
    // Avoid dispatching work smaller than the survey and expected return trip.
    let bytes = u64::from(task.output) << 20;
    let frames = bytes.div_ceil(plan::TEST_BYTES as u64);
    let overhead = 12_000 + remote.offer.round_trip_ms.saturating_mul(1 + frames);
    ensure!(u64::from(task.seconds) * 1000 > overhead, "unprofitable");
    Ok(())
}
#[derive(Default)]
struct Queue {
    pending: Vec<usize>,
    running: BTreeMap<usize, BTreeSet<usize>>,
}
struct Work<'a> {
    project: &'a Project,
    job: &'a Job,
    dir: &'a Path,
    queue: Mutex<Queue>,
    bytes: AtomicU64,
}

impl Work<'_> {
    fn take(&self, remote: &Remote<'_>) -> Option<usize> {
        let mut q = self.queue.lock().unwrap();
        let Queue { pending, running } = &mut *q;
        let active = running.entry(remote.offer.index).or_default();
        let pos = pending.iter().position(|&i| {
            eligible(remote, i, &self.project.tasks[i]).is_ok()
                && self.project.fits(i, active, remote.memory_mb)
        })?;
        let i = pending.remove(pos);
        active.insert(i);
        Some(i)
    }
    fn edit(&self, i: usize, f: impl FnOnce(&mut Row)) {
        self.job
            .edit(|v| f(v.tasks.iter_mut().find(|r| r.slot == i).unwrap()))
    }
    fn receive(&self, r: &Remote<'_>, i: usize, product: &Value) -> Result<()> {
        let task = &self.project.tasks[i];
        let size = product["bytes"].as_u64().context("integrity")?;
        let hash = product["hash"].as_str().context("integrity")?;
        let archive = product["archive"].as_bool().context("integrity")?;
        if task.artifact.is_none() {
            ensure!(size == 0 && hash.is_empty() && !archive, "integrity");
            return Ok(());
        }
        ensure!(
            (1..=MAX_BYTES).contains(&size) && hash.len() == 44,
            "integrity"
        );
        ensure!(
            self.bytes.fetch_add(size, Ordering::Relaxed) + size <= 2 << 30,
            "size"
        );
        ensure!(
            fs2::available_space(self.dir).context("disk")? > size + (512 << 20),
            "disk"
        );
        self.edit(i, |row| row.status = "receiving");
        let suffix = if archive {
            "zip"
        } else {
            // Derive a safe name solely from the coordinator's manifest.
            Path::new(task.artifact.as_ref().unwrap())
                .extension()
                .and_then(|s| s.to_str())
                .filter(|s| {
                    matches!(
                        *s,
                        "apk"
                            | "aab"
                            | "json"
                            | "xml"
                            | "zip"
                            | "tar"
                            | "gz"
                            | "txt"
                            | "png"
                            | "pdf"
                            | "csv"
                            | "wasm"
                            | "mp4"
                            | "webp"
                            | "jar"
                            | "whl"
                    )
                })
                .unwrap_or("bin")
        };
        let name = format!("{}.{}", task.id, suffix);
        let mut file = tempfile::NamedTempFile::new_in(self.dir).context("write")?;
        let mut sha = Sha256::new();
        let mut count = 0;
        while count < size {
            let reply = r.project_call(i, Some(count))?;
            let body = reply["body"].as_str().context("integrity")?;
            let len = (size - count).min(CHUNK);
            ensure!(body.len() == len.div_ceil(3) as usize * 4, "integrity");
            let data = B64.decode(body).context("integrity")?;
            ensure!(data.len() == len as usize, "integrity");
            file.write_all(&data).context("write")?;
            sha.update(&data);
            count += len;
            self.job.edit(|v| v.peers[r.offer.index].bytes += len);
            self.edit(i, |row| row.bytes = count);
        }
        ensure!(B64.encode(sha.finalize()) == hash, "integrity");
        ensure!(r.live(), "released");
        file.as_file().sync_all().context("write")?;
        file.persist_noclobber(self.dir.join(&name))
            .context("write")?;
        self.edit(i, |row| {
            row.file = Some(name);
            row.sha256 = Some(hash.into());
        });
        Ok(())
    }
    fn lane(&self, r: &Remote<'_>) {
        while r.live() {
            let Some(i) = self.take(r) else { break };
            let start = Instant::now();
            let peer = r.offer.index;
            self.edit(i, |row| {
                row.peer = Some(peer);
                row.status = "working";
                row.needs_setup = r.capabilities.get(&i).is_some_and(|v| v == "setup");
                row.started_at = Some(self.job.start.elapsed().as_secs());
            });
            let result = r
                .project_call(i, None)
                .and_then(|out| self.receive(r, i, &out["product"]));
            let error = result.as_ref().err().map(reason);
            let lost = matches!(
                error,
                Some("unavailable" | "released" | "stale" | "network" | "lost" | "integrity")
            );
            self.job.edit(|v| {
                let row = v.tasks.iter_mut().find(|row| row.slot == i).unwrap();
                row.elapsed_seconds = Some(start.elapsed().as_secs());
                if let Some(code) = error {
                    row.status = "failed";
                    row.reason = Some(if lost { "uncertain" } else { code });
                } else {
                    row.status = "done";
                    v.peers[peer].completed += 1;
                    v.completed += 1;
                }
            });
            self.queue
                .lock()
                .unwrap()
                .running
                .get_mut(&peer)
                .unwrap()
                .remove(&i);
            if lost {
                r.close(if self.job.sharing() {
                    "lost"
                } else {
                    "released"
                });
                break;
            }
        }
    }
    fn reserve(&self, r: &Remote<'_>) {
        if !r.start() {
            return;
        }
        self.job.phase("sharing");
        std::thread::scope(|s| {
            let monitor = s.spawn(|| r.monitor());
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                std::thread::scope(|lanes| {
                    for _ in 0..r.offer.slots {
                        lanes.spawn(|| self.lane(r));
                    }
                });
            }));
            r.close(if result.is_ok() { "released" } else { "failed" });
            let _ = monitor.join();
        })
    }
}
fn schedule<'a>(
    project: &Project,
    mut peers: Vec<Remote<'a>>,
    slots: &mut [usize],
) -> Vec<Remote<'a>> {
    let ready = |r: &Remote<'_>, i: usize| eligible(r, i, &project.tasks[i]).is_ok();
    // Never install a dependency when a ready, suitable Mac already exists.
    for &slot in slots.iter() {
        let prepared = peers
            .iter()
            .any(|r| ready(r, slot) && r.capabilities[&slot] == "ready");
        if prepared {
            for r in &mut peers {
                if r.capabilities.get(&slot).is_some_and(|s| s == "setup") {
                    r.capabilities.insert(slot, "unused".into());
                }
            }
        }
    }
    // Protect tasks with just one viable host. For the rest, start the longest first.
    slots.sort_by_key(|&i| {
        (
            peers.iter().filter(|r| ready(r, i)).count(),
            std::cmp::Reverse(project.tasks[i].seconds),
        )
    });
    let mut uncovered = slots.iter().copied().collect::<BTreeSet<_>>();
    let mut chosen = Vec::new();
    while !peers.is_empty() && chosen.len() < plan::MAX_HELPERS.min(slots.len()) {
        let (index, score) = peers
            .iter()
            .enumerate()
            .map(|(i, r)| {
                let count = |ids: &[usize]| ids.iter().filter(|&&slot| ready(r, slot)).count();
                let unique = uncovered.iter().filter(|&&slot| ready(r, slot)).count();
                (
                    i,
                    (
                        unique,
                        count(slots),
                        r.offer.slots,
                        r.memory_mb,
                        std::cmp::Reverse(r.offer.round_trip_ms),
                    ),
                )
            })
            .max_by_key(|(_, score)| *score)
            .unwrap();
        if score.1 == 0 {
            break;
        }
        let r = peers.swap_remove(index);
        uncovered.retain(|&slot| !ready(&r, slot));
        chosen.push(r)
    }
    for r in peers {
        let cause = slots
            .iter()
            .map(|&i| eligible(&r, i, &project.tasks[i]))
            .find_map(|res| res.err());
        r.close(cause.as_ref().map_or("unused", reason));
    }
    chosen
}

pub(in crate::host::power) fn dispatch(
    job: &Job,
    root: &Path,
    ids: Vec<String>,
) -> Result<Option<String>> {
    super::requested(&ids)?;
    let p = Project::open(root)?;
    let mut slots = ids
        .iter()
        .map(|id| p.tasks.iter().position(|t| t.id == *id).context("project"))
        .collect::<Result<Vec<_>>>()?;
    let id = job.edit(|v| {
        v.local_slots = 0;
        v.total = slots.len();
        v.tasks = slots.iter().map(|&i| Row::new(i, &p.tasks[i])).collect();
        v.id.clone()
    });
    let peers = remote::probe(job, &p.key());
    ensure!(job.alive(), "cancelled");
    p.check()?;
    job.edit(|v| {
        for row in &mut v.tasks {
            let i = row.slot;
            if !peers.iter().any(|r| eligible(r, i, &p.tasks[i]).is_ok()) {
                row.status = "skipped";
                row.reason = Some(
                    peers
                        .iter()
                        .find_map(|r| eligible(r, i, &p.tasks[i]).err().map(|e| reason(&e)))
                        .unwrap_or("noHelp"),
                );
            }
        }
    });
    let selected = schedule(&p, peers, &mut slots);
    if selected.is_empty() {
        anyhow::bail!(if job.sharing() { "noMatch" } else { "local" })
    }
    let scratch = tempfile::Builder::new()
        .prefix(".riff-result-")
        .tempdir_in(root)
        .context("write")?;
    let work = Work {
        project: &p,
        job,
        dir: scratch.path(),
        queue: Mutex::new(Queue {
            pending: slots,
            ..Default::default()
        }),
        bytes: Default::default(),
    };
    std::thread::scope(|s| {
        for r in &selected {
            s.spawn(|| work.reserve(r));
        }
    });
    ensure!(job.alive(), "cancelled");
    job.phase("verifying");
    // Do not publish a result against sources that changed during a long run.
    p.check_for(Some(scratch.path()))?;
    let (index, completed) = job.edit(|v| {
        for row in &mut v.tasks {
            if matches!(row.status, "queued" | "working" | "receiving") {
                row.status = "skipped";
                row.reason = Some(if job.sharing() { "noHelp" } else { "local" });
            }
        }
        if v.completed < v.total {
            v.reason = Some(if job.sharing() { "partial" } else { "local" });
        }
        (
            json!({"version":1,"kind":"project","revision":p.revision,"tasks":v.tasks}),
            v.completed,
        )
    });
    if completed == 0 {
        anyhow::bail!(job.edit(|v| v.tasks.iter().find_map(|r| r.reason).unwrap_or("build")))
    }
    File::create_new(scratch.path().join("index.json"))
        .context("write")?
        .write_all(&serde_json::to_vec_pretty(&index)?)
        .context("write")?;
    let dir = format!("riff-power-{id}");
    let target = File::open(root)?;
    ensure!(job.alive(), "cancelled");
    #[cfg(any(target_vendor = "apple", target_os = "linux"))]
    rustix::fs::renameat_with(
        &target,
        scratch.path().file_name().context("write")?,
        &target,
        dir.as_str(),
        rustix::fs::RenameFlags::NOREPLACE,
    )
    .context("write")?;
    #[cfg(not(any(target_vendor = "apple", target_os = "linux")))]
    anyhow::bail!("unsupported");
    Ok(Some(format!("{dir}/index.json")))
}
