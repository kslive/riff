//! Admission is exclusive, short lived, and tied to the paired device. No
//! passive polling. The owner can revoke help even with a compiler running.
use super::{
    batch::MAX_UNITS,
    capacity::{Meter, Reading, Stats},
    plan::TEST_BYTES,
    project::{self, Product, Project},
    recipe::{self, Kind, PACKED_LIMIT},
};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const OFFER_TTL: Duration = Duration::from_secs(18);
const LEASE_TTL: Duration = Duration::from_secs(6);
const SESSION_LIMIT: Duration = Duration::from_secs(60 * 60);

#[derive(Default)]
pub(in crate::host) struct Helper {
    state: Mutex<State>,
    drained: Condvar,
    pub(super) meter: Meter,
    pub(in crate::host) space: super::space::Space,
    pub(in crate::host) projects: Mutex<Vec<super::project::Grant>>,
}
struct Offer {
    owner: String,
    id: String,
    sampled: Instant,
    reading: Reading,
    stats: Stats,
    kind: Kind,
    project: Option<Arc<Project>>,
    ready: BTreeSet<usize>,
}
struct Lease {
    offer: Offer,
    touched: Instant,
    sampled: Instant,
    seen: BTreeSet<usize>,
    builds: BTreeSet<usize>,
    products: BTreeMap<usize, Arc<Product>>,
    running: u32,
    busy: u8,
    closed: bool,
    bytes: u64,
}
impl Lease {
    fn live(&self) -> bool {
        !self.closed
            && self.touched.elapsed() < LEASE_TTL
            && self.offer.sampled.elapsed() < SESSION_LIMIT
    }
    fn matches(&self, owner: &str, id: &Value) -> bool {
        self.offer.owner == owner && *id == self.offer.id
    }
}
#[derive(Default)]
struct State {
    enabled: bool,
    probing: Option<(String, String)>,
    offer: Option<Offer>,
    lease: Option<Lease>,
}
impl State {
    fn expire(&mut self) {
        if self
            .lease
            .as_ref()
            .is_some_and(|l| !l.live() && l.running == 0)
        {
            self.lease = None
        }
        if self
            .offer
            .as_ref()
            .is_some_and(|o| o.sampled.elapsed() >= OFFER_TTL)
        {
            self.offer = None
        }
    }
    fn interrupt(&mut self, owner: Option<&str>) {
        if self
            .probing
            .as_ref()
            .is_some_and(|p| owner.is_none_or(|v| v == p.0))
        {
            self.probing = None
        }
        if self
            .offer
            .as_ref()
            .is_some_and(|o| owner.is_none_or(|v| v == o.owner))
        {
            self.offer = None
        }
        if let Some(l) = self
            .lease
            .as_mut()
            .filter(|l| owner.is_none_or(|v| v == l.offer.owner))
        {
            l.closed = true
        }
        self.expire();
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Unit {
    id: String,
    index: usize,
    hash: String,
    body: String,
}

impl Helper {
    pub(in crate::host) fn at(state: &std::path::Path) -> Self {
        Self {
            space: super::space::Space::at(state),
            ..Default::default()
        }
    }
    pub(super) fn while_idle(&self, f: impl FnOnce() -> Result<Value>) -> Result<Value> {
        let mut s = self.state.lock().unwrap();
        s.expire();
        ensure!(
            s.probing.is_none() && s.offer.is_none() && s.lease.is_none(),
            "occupied"
        );
        f()
    }
    pub(in crate::host) fn enable(&self, on: bool) {
        let mut state = self.state.lock().unwrap();
        state.enabled = on;
        if !on {
            state.interrupt(None)
        }
    }
    pub(in crate::host) fn revoke(&self, owner: Option<&str>) {
        self.state.lock().unwrap().interrupt(owner);
    }
    pub(in crate::host) fn status(&self) -> Value {
        let mut state = self.state.lock().unwrap();
        state.expire();
        let lease = state.lease.as_ref();
        json!({"enabled":state.enabled,"probing":state.probing.is_some(),
              "helping":lease.is_some(),"running":lease.map_or(0,|l|l.running),
              "slots":lease.map_or(0,|l|l.offer.stats.slots)})
    }
    pub(in crate::host) fn busy(&self) -> bool {
        let mut state = self.state.lock().unwrap();
        state.expire();
        state.probing.is_some() || state.lease.is_some()
    }

    fn probe(&self, owner: &str, args: &Value, busy: &impl Fn() -> bool) -> Result<Value> {
        let kind: Kind = serde_json::from_value(args["kind"].clone()).context("kind")?;
        let key = (owner.to_owned(), super::new_id()?);
        {
            let mut s = self.state.lock().unwrap();
            s.expire();
            ensure!(s.enabled, "disabled");
            ensure!(s.probing.is_none() && s.lease.is_none(), "occupied");
            ensure!(
                s.offer.as_ref().is_none_or(|o| o.owner == owner),
                "occupied"
            );
            s.probing = Some(key.clone());
            s.offer = None;
        }
        let measured = (|| -> Result<_> {
            ensure!(!busy(), "busy");
            let (project, capabilities) =
                if kind == Kind::Project && args["runtime"] != project::PROBE {
                    let key = args["runtime"].as_str().context("project")?;
                    let indices: Vec<usize> =
                        serde_json::from_value(args["tasks"].clone()).context("unit")?;
                    ensure!(
                        indices.len() <= project::LIMIT
                            && indices.iter().collect::<BTreeSet<_>>().len() == indices.len(),
                        "count"
                    );
                    let grants = self.projects.lock().unwrap().clone();
                    let p = Project::resolve(&grants, key, &self.space, owner)?;
                    let capabilities = p.capabilities(&indices)?;
                    (Some(p), capabilities)
                } else {
                    ensure!(kind.runtime()? == args["runtime"], "incompatible");
                    (None, Vec::new())
                };
            let (reading, stats) = self.meter.survey(|| {
                ensure!(!busy(), "busy");
                ensure!(
                    self.state.lock().unwrap().probing.as_ref() == Some(&key),
                    "revoked"
                );
                Ok(())
            })?;
            Ok((reading, stats, project, capabilities))
        })();
        let mut s = self.state.lock().unwrap();
        ensure!(s.probing.as_ref() == Some(&key), "revoked");
        s.probing = None;
        let (reading, stats, project, capabilities) = measured?;
        let response = json!({"id":key.1,"stats":stats,"capabilities":capabilities});
        let ready = capabilities
            .into_iter()
            .filter_map(|(i, s)| matches!(s, "ready" | "setup").then_some(i))
            .collect();
        s.offer = Some(Offer {
            owner: key.0,
            id: key.1,
            sampled: Instant::now(),
            reading,
            stats,
            kind,
            project,
            ready,
        });
        Ok(response)
    }

    fn lease(&self, owner: &str, id: &Value) -> Result<Value> {
        let mut s = self.state.lock().unwrap();
        ensure!(s.enabled, "disabled");
        s.expire();
        ensure!(s.lease.is_none(), "occupied");
        let o = s
            .offer
            .as_ref()
            .filter(|o| o.owner == owner && *id == o.id)
            .context("stale")?;
        ensure!(
            o.kind != Kind::Project || (o.project.is_some() && !o.ready.is_empty()),
            "noMatch"
        );
        let sample = self.meter.read()?;
        // A very short interval here includes the link test itself.
        let cpu = if o.sampled.elapsed() < Duration::from_millis(500) {
            o.stats.cpu
        } else {
            Some(sample.delta(o.reading).context("unknown")?)
        };
        sample.admission(cpu)?;
        ensure!(sample.stats(cpu).slots >= o.stats.slots, "capacity");
        let mut offer = s.offer.take().unwrap();
        offer.reading = sample;
        let response = json!({"stats":offer.stats});
        s.lease = Some(Lease {
            offer,
            touched: Instant::now(),
            sampled: Instant::now(),
            seen: Default::default(),
            builds: Default::default(),
            products: Default::default(),
            running: 0,
            busy: 0,
            closed: false,
            bytes: 0,
        });
        Ok(response)
    }
    fn tick(&self, owner: &str, id: &Value) -> Result<Value> {
        let mut s = self.state.lock().unwrap();
        let l = s
            .lease
            .as_mut()
            .filter(|l| l.matches(owner, id) && l.live())
            .context("stale")?;
        let reading = self.meter.read()?;
        if let Err(e) = reading.health() {
            l.closed = true;
            return Err(e);
        }
        if l.sampled.elapsed() >= Duration::from_millis(700) {
            let cpu = reading.delta(l.offer.reading).context("unknown")?;
            // A build can saturate its own CPU budget. Owner activity, heat,
            // pressure, power and other Riff work still revoke the entire lease.
            l.busy = if cpu >= 90 && l.builds.is_empty() {
                l.busy + 1
            } else {
                0
            };
            if l.busy >= 2 {
                l.closed = true;
                anyhow::bail!("busy")
            }
            let mut stats = reading.stats(Some(cpu));
            stats.slots = l.offer.stats.slots;
            l.offer.stats = stats;
            l.offer.reading = reading;
            l.sampled = Instant::now();
        }
        l.touched = Instant::now();
        Ok(json!({"stats":l.offer.stats}))
    }
    fn work(&self, owner: &str, args: &Value) -> Result<Value> {
        let unit: Unit = serde_json::from_value(args.clone()).context("unit")?;
        ensure!(
            unit.index < MAX_UNITS && unit.body.len() <= PACKED_LIMIT.div_ceil(3) * 4,
            "size"
        );
        let id = &args["id"];
        let kind = {
            let mut s = self.state.lock().unwrap();
            let l = s
                .lease
                .as_mut()
                .filter(|l| l.live() && l.matches(owner, id))
                .context("stale")?;
            self.meter.read()?.health()?;
            ensure!(l.offer.kind != Kind::Project, "kind");
            ensure!(l.running < l.offer.stats.slots, "occupied");
            ensure!(l.seen.insert(unit.index), "duplicate");
            l.bytes += unit.body.len() as u64;
            ensure!(l.bytes <= 3 << 30, "size");
            l.running += 1;
            l.offer.kind
        };
        let live = || {
            self.state
                .lock()
                .unwrap()
                .lease
                .as_ref()
                .is_some_and(|l| l.live() && l.matches(owner, id))
        };
        let result = (|| -> Result<Value> {
            let raw = recipe::unpack(&unit.body, &unit.hash)?;
            let raw = kind.prepare(raw)?;
            ensure!(recipe::digest(&raw) == unit.hash, "integrity");
            let out = kind.run(&raw, live)?;
            let packed = recipe::pack(&out)?;
            ensure!(packed.len() <= PACKED_LIMIT, "size");
            Ok(
                json!({"id":unit.id,"index":unit.index,"input":unit.hash,"hash":recipe::digest(&out),"body":B64.encode(packed)}),
            )
        })();
        self.finish_unit(owner, id)?;
        result
    }

    fn build(&self, owner: &str, args: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Unit {
            id: String,
            index: usize,
        }
        let Unit { id, index } = serde_json::from_value(args.clone()).context("unit")?;
        let key = &args["id"];
        let project = {
            let mut s = self.state.lock().unwrap();
            let l = s
                .lease
                .as_mut()
                .filter(|l| l.matches(owner, key) && l.live())
                .context("stale")?;
            let project = l.offer.project.as_ref().context("kind")?.clone();
            ensure!(l.offer.ready.contains(&index), "unit");
            let reading = self.meter.read()?;
            reading.health()?;
            let cost = project.cost(index)?;
            ensure!(reading.stats(None).memory_mb >= cost + 1536, "memory");
            ensure!(
                l.running < l.offer.stats.slots
                    && project.fits(index, &l.builds, l.offer.stats.memory_mb),
                "capacity"
            );
            ensure!(l.seen.insert(index), "duplicate");
            l.builds.insert(index);
            l.running += 1;
            project
        };
        let live = || {
            self.state
                .lock()
                .unwrap()
                .lease
                .as_ref()
                .is_some_and(|l| l.matches(owner, key) && l.live())
        };
        let result =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| project.run(index, live)))
                .unwrap_or_else(|_| Err(anyhow::anyhow!("build")));
        {
            let mut s = self.state.lock().unwrap();
            if let Some(l) = s.lease.as_mut().filter(|l| l.matches(owner, key)) {
                l.builds.remove(&index);
            }
        }
        self.finish_unit(owner, key)?;
        let product = result?;
        let summary = product.summary();
        if product.bytes > 0 {
            let mut s = self.state.lock().unwrap();
            let l = s
                .lease
                .as_mut()
                .filter(|l| l.matches(owner, key) && l.live())
                .context("stale")?;
            l.bytes += product.bytes;
            ensure!(
                l.bytes <= 2 << 30 && l.products.len() < l.offer.stats.slots as usize,
                "size"
            );
            l.products.insert(index, Arc::new(product));
        }
        Ok(json!({"id":id,"index":index,"product":summary}))
    }

    fn part(&self, owner: &str, args: &Value) -> Result<Value> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Part {
            id: String,
            index: usize,
            offset: u64,
        }
        let Part { id, index, offset } = serde_json::from_value(args.clone()).context("unit")?;
        let product = {
            let mut s = self.state.lock().unwrap();
            let l = s
                .lease
                .as_mut()
                .filter(|l| l.matches(owner, &args["id"]) && l.live())
                .context("stale")?;
            let p = l.products.get(&index).context("artifact")?.clone();
            ensure!(
                offset < p.bytes && offset.is_multiple_of(project::CHUNK),
                "size"
            );
            if p.bytes - offset <= project::CHUNK {
                l.products.remove(&index);
            }
            p
        };
        Ok(json!({"id":id,"index":index,"offset":offset,"body":product.part(offset)?}))
    }
    fn finish_unit(&self, owner: &str, id: &Value) -> Result<()> {
        let mut s = self.state.lock().unwrap();
        let l = s
            .lease
            .as_mut()
            .filter(|l| l.matches(owner, id))
            .context("stale")?;
        l.running = l.running.checked_sub(1).context("stale")?;
        let live = l.live();
        if l.running == 0 {
            s.expire();
            self.drained.notify_all()
        }
        ensure!(live, "stale");
        Ok(())
    }

    fn release(&self, owner: &str, id: &Value) -> Result<Value> {
        let mut s = self.state.lock().unwrap();
        if s.lease.as_ref().is_some_and(|l| l.matches(owner, id))
            || s.offer
                .as_ref()
                .is_some_and(|o| o.owner == owner && *id == o.id)
        {
            s.interrupt(Some(owner));
            // Closing the work socket does not stop a resize or compiler
            // synchronously. Acknowledge release only after all lanes exit.
            let running = |state: &State| {
                state
                    .lease
                    .as_ref()
                    .is_some_and(|l| l.matches(owner, id) && l.running > 0)
            };
            let (mut s, _) = self
                .drained
                .wait_timeout_while(s, Duration::from_secs(3), |state| running(state))
                .unwrap();
            ensure!(!running(&s), "busy");
            s.expire();
        }
        Ok(json!({"released":true}))
    }

    pub(in crate::host) fn handle(
        &self,
        owner: &str,
        request: &Value,
        busy: impl Fn() -> bool,
    ) -> Value {
        let op = request["op"].as_str().unwrap_or("");
        let args = &request["data"];
        let result = (|| -> Result<Value> {
            ensure!(request["v"] == 1, "incompatible");
            if op != "release" && busy() {
                self.revoke(Some(owner));
                anyhow::bail!("busy")
            }
            match op {
                "probe" => self.probe(owner, args, &busy),
                "space" => self.storage(Some(owner), args),
                "rate" => {
                    let s = self.state.lock().unwrap();
                    ensure!(
                        s.offer.as_ref().is_some_and(|o| o.owner == owner
                            && args["id"] == o.id
                            && o.sampled.elapsed() < OFFER_TTL),
                        "stale"
                    );
                    ensure!(
                        args["pad"].as_str().is_some_and(|v| v.len() == TEST_BYTES),
                        "size"
                    );
                    Ok(json!({"received":TEST_BYTES}))
                }
                "lease" => self.lease(owner, &args["id"]),
                "tick" => self.tick(owner, &args["id"]),
                "work" => self.work(owner, args),
                "project" => self.build(owner, args),
                "part" => self.part(owner, args),
                "release" => self.release(owner, &args["id"]),
                _ => anyhow::bail!("unsupported"),
            }
        })();
        result.unwrap_or_else(|e| json!({"reason":super::reason(&e)}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rpc(h: &Helper, owner: &str, op: &str, data: Value) -> Value {
        h.handle(owner, &json!({"v":1,"op":op,"data":data}), || false)
    }
    fn probe(h: &Helper) -> Value {
        rpc(
            h,
            "one",
            "probe",
            json!({"kind":"png","runtime":Kind::Png.runtime().unwrap()}),
        )
    }
    #[test]
    fn exclusive_fresh_device_bound_and_interruptible() {
        let h = Helper {
            meter: Meter::free(),
            ..Default::default()
        };
        assert_eq!(probe(&h)["reason"], "disabled");
        h.enable(true);
        assert_eq!(
            rpc(&h, "one", "probe", json!({"kind":"png","runtime":"old"}))["reason"],
            "incompatible"
        );
        let probe_data = probe(&h);
        let id = json!({"id":probe_data["id"]});
        assert!(probe_data["stats"]["slots"].as_u64().unwrap() > 0);
        assert!(!h.busy());
        assert_eq!(rpc(&h, "other", "lease", id.clone())["reason"], "stale");
        assert!(rpc(&h, "one", "lease", id.clone())["stats"].is_object());
        assert!(h.busy());
        assert_eq!(probe(&h)["reason"], "occupied");
        rpc(&h, "other", "release", id.clone());
        assert!(h.busy());
        assert_eq!(rpc(&h, "other", "tick", id.clone())["reason"], "stale");
        h.meter.return_to_work();
        assert_eq!(rpc(&h, "one", "tick", id.clone())["reason"], "active");
        assert!(!h.busy());
        assert_eq!(rpc(&h, "one", "lease", id)["reason"], "stale");
        assert_eq!(probe(&h)["reason"], "active");
    }
    #[test]
    fn release_waits_for_the_last_running_unit_and_rejects_late_output() {
        let h = Helper {
            meter: Meter::free(),
            ..Default::default()
        };
        h.enable(true);
        let id = json!({"id":probe(&h)["id"]});
        assert!(rpc(&h, "one", "lease", id.clone())["stats"].is_object());
        h.state.lock().unwrap().lease.as_mut().unwrap().running = 2;
        std::thread::scope(|s| {
            let ack = s.spawn(|| rpc(&h, "one", "release", id.clone()));
            let start = Instant::now();
            while !h.state.lock().unwrap().lease.as_ref().unwrap().closed {
                assert!(start.elapsed() < Duration::from_secs(1));
                std::thread::sleep(Duration::from_millis(1));
            }
            assert!(h.finish_unit("one", &id["id"]).is_err());
            assert!(h.busy());
            assert!(!ack.is_finished());
            assert!(h.finish_unit("one", &id["id"]).is_err());
            assert_eq!(ack.join().unwrap()["released"], true);
        });
        assert!(!h.busy());
        assert_eq!(rpc(&h, "one", "release", id)["released"], true);
    }
    #[test]
    fn stale_offers_deadlines_and_disabled_helpers() {
        let h = Helper {
            meter: Meter::free(),
            ..Default::default()
        };
        h.enable(true);
        let id = json!({"id":probe(&h)["id"]});
        h.state.lock().unwrap().offer.as_mut().unwrap().sampled -= OFFER_TTL;
        assert_eq!(rpc(&h, "one", "lease", id)["reason"], "stale");
        for n in 0..3 {
            let id = json!({"id":probe(&h)["id"]});
            rpc(&h, "one", "lease", id.clone());
            assert!(h.busy());
            match n {
                0 => h.state.lock().unwrap().lease.as_mut().unwrap().touched -= LEASE_TTL,
                1 => h.revoke(Some("one")),
                _ => h.enable(false),
            }
            assert!(!h.busy());
            assert_eq!(rpc(&h, "one", "tick", id)["reason"], "stale");
        }
    }
}
