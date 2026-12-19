//! Only explicit assessments and active jobs sample hardware. Raw activity
//! time, power source and disk counters never leave the machine.
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub(super) const MAX_SLOTS: u32 = 4;
const SAMPLES: usize = 12;

#[derive(Default, Debug, Clone, Copy)]
#[repr(C)]
pub(super) struct Counters {
    user: u32,
    system: u32,
    idle: u32,
    nice: u32,
    cores: u32,
    memory: u32,
    away: u32,
    heat: u32,
    ac: u32,
    economy: u32,
    pressure: u32,
}
impl Counters {
    fn cpu(self, old: Self) -> Option<u32> {
        let work = u64::from(self.user.wrapping_sub(old.user))
            + u64::from(self.system.wrapping_sub(old.system))
            + u64::from(self.nice.wrapping_sub(old.nice));
        let total = work + u64::from(self.idle.wrapping_sub(old.idle));
        (total > 0).then(|| ((100 * work + total / 2) / total) as u32)
    }
}

#[derive(Clone, Copy, Default, Debug)]
pub(super) struct Reading {
    pub counters: Counters,
    pub disk: u64,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Stats {
    pub cpu: Option<u32>,
    pub cores: u32,
    pub memory_mb: u32,
    pub heat: u32,
    pub slots: u32,
}

impl Stats {
    pub fn valid(&self) -> bool {
        self.cpu.is_some_and(|v| v <= 100)
            && self.heat <= 3
            && (1..=512).contains(&self.cores)
            && self.memory_mb < 16 * 1024 * 1024
            && self.slots <= self.cores.min(MAX_SLOTS)
    }
}

impl Reading {
    pub fn stats(self, cpu: Option<u32>) -> Stats {
        let c = self.counters;
        let cpu_slots = c
            .cores
            .saturating_sub(2 + (cpu.unwrap_or_default() * c.cores).div_ceil(100));
        let ram_slots = c.memory.saturating_sub(2048) / 1024;
        Stats {
            cpu,
            cores: c.cores,
            heat: c.heat,
            memory_mb: c.memory,
            slots: cpu_slots.min(ram_slots).min(MAX_SLOTS),
        }
    }
    pub fn admission(self, cpu: Option<u32>) -> Result<()> {
        self.health()?;
        ensure!(cpu.is_none_or(|n| n <= 30), "busy");
        ensure!(self.stats(cpu).slots > 0, "capacity");
        Ok(())
    }
    // Own compiler threads may raise CPU utilization. Do not penalize this
    // twice. Never ignore an owner returning, heat or memory pressure.
    pub fn health(self) -> Result<()> {
        let c = self.counters;
        ensure!(c.away >= 120, "active");
        ensure!(c.ac == 1 && c.economy == 0, "power");
        ensure!(c.heat < 2, "heat");
        ensure!(c.pressure == 1 && c.memory >= 1536, "memory");
        ensure!(self.disk >= 4 << 30, "disk");
        Ok(())
    }
    pub fn delta(self, previous: Self) -> Option<u32> {
        self.counters.cpu(previous.counters)
    }
}

#[derive(Default, Clone)]
pub(super) struct Meter {
    #[cfg(test)]
    pub simulated: Option<std::sync::Arc<std::sync::Mutex<Reading>>>,
}

impl Meter {
    pub fn read(&self) -> Result<Reading> {
        #[cfg(test)]
        if let Some(ref sim) = self.simulated {
            let mut r = sim.lock().unwrap();
            r.counters.user = r.counters.user.wrapping_add(5);
            r.counters.idle = r.counters.idle.wrapping_add(95);
            return Ok(*r);
        }
        #[cfg(target_os = "macos")]
        {
            extern "C" {
                fn riff_power_counters(out: *mut Counters) -> i32;
            }
            let mut counters = Counters::default();
            // SAFETY: sensors.m fills a matching repr(C) struct synchronously,
            // does not retain the pointer and returns zero on failure.
            ensure!(
                unsafe { riff_power_counters(&mut counters) } == 1,
                "unknown"
            );
            let disk = fs2::available_space(std::env::temp_dir()).context("disk")?;
            Ok(Reading { counters, disk })
        }
        #[cfg(not(target_os = "macos"))]
        anyhow::bail!("unsupported")
    }
    pub fn survey(&self, mut check: impl FnMut() -> Result<()>) -> Result<(Reading, Stats)> {
        let mut r = self.read()?;
        r.admission(None)?;
        let mut loads = [0; SAMPLES];
        let started = Instant::now();
        for load in &mut loads {
            std::thread::sleep(self.interval());
            check()?;
            let next = self.read()?;
            next.admission(None)?;
            *load = next.delta(r).context("unknown")?;
            r = next;
        }
        ensure!(started.elapsed() < Duration::from_secs(16), "stale");
        loads.sort_unstable();
        let p90 = Some(loads[(SAMPLES * 9).div_ceil(10) - 1]);
        r.admission(p90)?;
        Ok((r, r.stats(p90)))
    }
    fn interval(&self) -> Duration {
        #[cfg(test)]
        if self.simulated.is_some() {
            return Duration::from_millis(2);
        }
        Duration::from_secs(1)
    }
}

#[cfg(test)]
impl Meter {
    pub fn free() -> Self {
        let counters = Counters {
            cores: 10,
            memory: 8192,
            ac: 1,
            away: 160,
            pressure: 1,
            ..Default::default()
        };
        Self {
            simulated: Some(std::sync::Arc::new(std::sync::Mutex::new(Reading {
                counters,
                disk: 12 << 30,
            }))),
        }
    }
    pub fn return_to_work(&self) {
        self.simulated
            .as_ref()
            .unwrap()
            .lock()
            .unwrap()
            .counters
            .away = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_requires_all_signals_and_headroom() {
        let m = Meter::free();
        let (r, s) = m.survey(|| Ok(())).unwrap();
        assert_eq!((s.cpu, s.slots), (Some(5), 4));
        for (code, adjust) in [
            (
                "active",
                (|r: &mut Reading| r.counters.away = 119) as fn(&mut Reading),
            ),
            ("power", |r| r.counters.ac = 0),
            ("power", |r| r.counters.economy = 1),
            ("heat", |r| r.counters.heat = 2),
            ("memory", |r| r.counters.pressure = 2),
            ("capacity", |r| r.counters.memory = 3000),
            ("disk", |r| r.disk = 0),
            ("capacity", |r| r.counters.cores = 2),
        ] {
            let mut bad = r;
            adjust(&mut bad);
            assert_eq!(bad.admission(None).unwrap_err().to_string(), code);
        }
        assert!(r.admission(Some(31)).is_err());
        assert_eq!(r.stats(Some(30)).slots, 4);
        assert!(r.delta(r).is_none());
        let old = Counters {
            user: u32::MAX,
            idle: 0,
            ..Default::default()
        };
        let next = Counters {
            user: 1,
            idle: 3,
            ..Default::default()
        };
        assert_eq!(next.cpu(old), Some(40));
    }
    #[test]
    #[cfg(target_os = "macos")]
    fn mac_sensor_smoke_without_persisting_telemetry() {
        let a = Meter::default().read().unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let b = Meter::default().read().unwrap();
        assert!(b.stats(b.delta(a)).valid());
    }
}
