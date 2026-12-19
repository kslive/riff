//! Direct peer RPC and measured, revocable reservations. Never follow a host
//! supplied address or silently jump to a different grant during a job.
use super::{
    capacity::Stats,
    job::{Job, Node},
    link,
    plan::{Candidate, TEST_BYTES},
    recipe::{self, PACKED_LIMIT},
};
use crate::wire::Client;
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

const MAX_PROBES: usize = 8;
pub(super) struct Remote<'a> {
    pub job: &'a Job,
    pub offer: Candidate,
    pub capabilities: BTreeMap<usize, String>,
    pub memory_mb: u32,
    client: Arc<Client>,
    address: SocketAddr,
    pub id: String,
    host: String,
    closed: AtomicBool,
    released: AtomicBool,
    flights: Flights,
}

// Each direct request has its own connection. Retain a handle only for the
// duration of a work RPC so a lost lease can interrupt a blocked receive.
#[derive(Default)]
struct Flights(Mutex<BTreeMap<usize, TcpStream>>);

impl Flights {
    fn track<T>(
        &self,
        index: usize,
        socket: TcpStream,
        live: impl FnOnce() -> bool,
        exchange: impl FnOnce(TcpStream) -> Result<T>,
    ) -> Result<T> {
        {
            let mut active = self.0.lock().unwrap();
            ensure!(live(), "released");
            ensure!(!active.contains_key(&index), "duplicate");
            active.insert(index, socket.try_clone().context("unavailable")?);
        }
        let result = exchange(socket);
        self.0.lock().unwrap().remove(&index);
        result
    }

    fn interrupt(&self) {
        for socket in self.0.lock().unwrap().values() {
            let _ = socket.shutdown(Shutdown::Both);
        }
    }
}

fn stats(v: &Value) -> Result<Stats> {
    let s: Stats = serde_json::from_value(v["stats"].clone()).context("incompatible")?;
    ensure!(s.valid() && s.slots > 0, "incompatible");
    Ok(s)
}
fn call(client: &Client, address: SocketAddr, op: &str, data: Value) -> Result<Value> {
    response(link::send(client, address, op, data))
}
fn response(reply: Result<Value>) -> Result<Value> {
    let reply = reply.context("unavailable")?;
    if let Some(reason) = reply["reason"].as_str() {
        anyhow::bail!(super::public_reason(reason))
    }
    Ok(reply)
}

pub(super) fn probe<'a>(job: &'a Job, runtime: &str) -> Vec<Remote<'a>> {
    let mut peers: Vec<_> = job
        .peers
        .all()
        .into_iter()
        .map(|(host, c)| (link::endpoint(&c, &host), host, c))
        .collect();
    peers.sort_by_key(|(address, ..)| address.is_none());
    let names = peers
        .iter()
        .enumerate()
        .map(|(i, (address, _, c))| {
            let name = c.metadata["name"]
                .as_str()
                .unwrap_or("Mac")
                .chars()
                .filter(|c| !c.is_control())
                .take(48)
                .collect();
            let status = if address.is_none() {
                "lan"
            } else if i >= MAX_PROBES {
                "limited"
            } else {
                "checking"
            };
            Node {
                name,
                status,
                ..Default::default()
            }
        })
        .collect();
    job.edit(|v| {
        v.peers = names;
        v.phase = "assessing";
    });
    std::thread::scope(|s| {
        let handles: Vec<_> = peers
            .into_iter()
            .enumerate()
            .take(MAX_PROBES)
            .filter_map(|(index, (address, host, c))| Some((index, address?, host, c)))
            .map(|(index, address, host, c)| {
                s.spawn(move || {
                    let result = Remote::assess(job, host, c, address, index, runtime);
                    if let Err(e) = &result {
                        job.edit(|v| v.peers[index].status = super::reason(e));
                    }
                    result.ok()
                })
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok().flatten())
            .collect()
    })
}

impl<'a> Remote<'a> {
    fn assess(
        job: &'a Job,
        host: String,
        client: Arc<Client>,
        address: SocketAddr,
        index: usize,
        runtime: &str,
    ) -> Result<Self> {
        ensure!(job.sharing(), "released");
        let mut data = json!({"kind":job.kind,"runtime":runtime});
        if job.kind == recipe::Kind::Project && runtime != super::project::PROBE {
            data["tasks"] = job.edit(|v| json!(v.tasks.iter().map(|t| t.slot).collect::<Vec<_>>()));
        }
        let probe = call(&client, address, "probe", data.clone())?;
        let capabilities = if data["tasks"].is_array() {
            let list: Vec<(usize, String)> =
                serde_json::from_value(probe["capabilities"].clone()).context("incompatible")?;
            ensure!(
                list.len() <= super::project::LIMIT
                    && list
                        .iter()
                        .all(|(i, s)| *i < super::project::LIMIT && s.len() <= 32),
                "incompatible"
            );
            list.into_iter().collect()
        } else {
            BTreeMap::new()
        };
        let stats = stats(&probe)?;
        let id = probe["id"]
            .as_str()
            .filter(|s| s.len() == 22 && crate::host::journal::id(s))
            .context("incompatible")?
            .to_owned();
        let mut r = Self {
            job,
            capabilities,
            memory_mb: stats.memory_mb,
            offer: Candidate {
                index,
                slots: stats.slots,
                round_trip_ms: 0,
            },
            host,
            client,
            address,
            id,
            closed: AtomicBool::new(false),
            released: AtomicBool::new(false),
            flights: Flights::default(),
        };
        ensure!(r.live(), "released");
        let begin = Instant::now();
        let received = call(
            &r.client,
            r.address,
            "rate",
            json!({"id":r.id,"pad":"x".repeat(TEST_BYTES)}),
        )?;
        ensure!(received["received"] == TEST_BYTES, "network");
        let ms = (begin.elapsed().as_millis() as u64).max(1);
        r.offer.round_trip_ms = ms;
        job.edit(|v| {
            let p = &mut v.peers[index];
            p.update(stats);
            p.round_trip_ms = Some(ms);
            p.status = "free";
        });
        Ok(r)
    }
    pub fn live(&self) -> bool {
        self.job.sharing()
            && !self.closed.load(Ordering::Acquire)
            && self
                .job
                .peers
                .client(&self.host)
                .is_ok_and(|c| Arc::ptr_eq(&c, &self.client))
    }
    fn refresh(&self, op: &str) -> Result<()> {
        ensure!(self.live(), "released");
        let data = call(&self.client, self.address, op, json!({"id":self.id}))?;
        let stats = stats(&data)?;
        ensure!(stats.slots == self.offer.slots, "capacity");
        self.job.edit(|v| {
            if self.closed.load(Ordering::Acquire) {
                return;
            }
            let p = &mut v.peers[self.offer.index];
            p.status = "working";
            p.update(stats);
        });
        Ok(())
    }
    pub fn start(&self) -> bool {
        match self.refresh("lease") {
            Ok(()) => true,
            Err(e) => {
                self.close(super::reason(&e));
                false
            }
        }
    }
    pub fn monitor(&self) {
        while self.live() {
            for _ in 0..10 {
                if !self.live() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100))
            }
            if self.live() {
                if let Err(e) = self.refresh("tick") {
                    self.close(super::reason(&e));
                    return;
                }
            }
        }
        self.close("released");
    }
    pub fn close(&self, reason: &'static str) {
        if !self.closed.swap(true, Ordering::AcqRel) {
            self.flights.interrupt();
            let result = self.release();
            let status = match result {
                Err(e) if matches!(reason, "released" | "unused") => super::reason(&e),
                _ => reason,
            };
            self.job.edit(|v| {
                let p = &mut v.peers[self.offer.index];
                if status != "stale"
                    || !matches!(p.status, "active" | "heat" | "power" | "memory" | "busy")
                {
                    p.status = status;
                }
            });
        } else if matches!(reason, "active" | "heat" | "power" | "memory" | "busy") {
            // A concurrent lane may see a stale lease before the health
            // check that closed it reaches the coordinator.
            self.job.edit(|v| {
                let p = &mut v.peers[self.offer.index];
                if matches!(p.status, "stale" | "working") {
                    p.status = reason;
                }
            });
        }
    }
    fn release(&self) -> Result<()> {
        if !self.released.swap(true, Ordering::AcqRel) {
            let ack = call(&self.client, self.address, "release", json!({"id":self.id}))?;
            ensure!(ack["released"] == true, "unavailable");
        }
        Ok(())
    }
    pub fn project_call(&self, index: usize, offset: Option<u64>) -> Result<Value> {
        ensure!(self.live(), "released");
        let socket = link::connect(self.address).context("unavailable")?;
        let mut data = json!({"id":self.id,"index":index});
        let op = if let Some(n) = offset {
            data["offset"] = json!(n);
            "part"
        } else {
            "project"
        };
        let out = self.flights.track(
            index,
            socket,
            || self.live(),
            |socket| response(link::exchange(&self.client, socket, op, data)),
        )?;
        ensure!(self.live(), "released");
        ensure!(
            out["id"] == self.id
                && out["index"] == index
                && offset.is_none_or(|o| out["offset"] == o),
            "integrity"
        );
        Ok(out)
    }
    pub fn unit(&self, index: usize, hash: &str, packed: &[u8]) -> Result<Vec<u8>> {
        ensure!(self.live(), "released");
        let socket = link::connect(self.address).context("unavailable")?;
        let data = json!({"id":self.id,"index":index,"hash":hash,"body":B64.encode(packed)});
        let out = self.flights.track(
            index,
            socket,
            || self.live(),
            |socket| response(link::exchange(&self.client, socket, "work", data)),
        )?;
        ensure!(self.live(), "released");
        ensure!(
            out["id"] == self.id && out["index"] == index && out["input"] == hash,
            "integrity"
        );
        let body = out["body"].as_str().context("integrity")?;
        ensure!(body.len() <= PACKED_LIMIT.div_ceil(3) * 4, "size");
        let bytes = recipe::unpack(body, out["hash"].as_str().context("integrity")?)?;
        self.job.kind.verify(&bytes)?;
        self.job.edit(|v| {
            v.peers[self.offer.index].bytes += (packed.len() + body.len() * 3 / 4) as u64;
        });
        Ok(bytes)
    }
}
impl Drop for Remote<'_> {
    fn drop(&mut self) {
        let _ = self.release();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, net::TcpListener, sync::mpsc};

    #[test]
    fn releasing_a_lease_wakes_blocked_work_without_waiting_for_timeout() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let socket = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (_silent_peer, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let flights = Flights::default();
        let (ready, start) = mpsc::channel();
        std::thread::scope(|s| {
            let task = s.spawn(|| {
                flights.track(
                    1,
                    socket,
                    || true,
                    |mut io| {
                        ready.send(()).unwrap();
                        Ok(io.read(&mut [0u8])?)
                    },
                )
            });
            start.recv_timeout(Duration::from_secs(2)).unwrap();
            let now = Instant::now();
            flights.interrupt();
            assert_eq!(task.join().unwrap().unwrap(), 0);
            assert!(now.elapsed() < Duration::from_secs(2));
            assert!(flights.0.lock().unwrap().is_empty());
        });
    }
}
