//! Use measured local work and a round trip on the actual paired link.
//! Include dispatch costs and cap shared bandwidth. Never use a hardware
//! name, a historical speedup or an agent-provided performance claim.
use serde::Serialize;

pub(super) const MAX_HELPERS: usize = 3;
pub(super) const TEST_BYTES: usize = 192 * 1024;
const MIN_SECONDS: f64 = 30.0;
const MIN_GAIN: f64 = 0.15;

#[derive(Clone, Copy)]
pub(super) struct Candidate {
    pub index: usize,
    pub slots: u32,
    pub round_trip_ms: u64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Estimate {
    pub local_seconds: u64,
    pub shared_seconds: u64,
    pub saved_seconds: u64,
}
pub(super) struct Plan {
    pub chosen: Vec<usize>,
    pub estimate: Estimate,
}

pub(super) fn choose(
    units: usize,
    millis: u64,
    bytes: u64,
    local: u32,
    peers: &[Candidate],
) -> Plan {
    let ms = millis.max(1) as f64;
    let local = local.max(1) as usize;
    let baseline = units.div_ceil(local) as f64 * ms;
    let local_rate = local as f64 / ms;
    let mut ranked = Vec::new();
    for p in peers {
        if p.slots == 0 || p.round_trip_ms == 0 {
            continue;
        }
        // Allow one connection per unit, both directions, and 25% slower
        // compilation on an unknown peer. Use uncompressed size estimates.
        let network = p.round_trip_ms as f64 * (1.0 + 2.0 * bytes as f64 / TEST_BYTES as f64);
        if network >= ms * 0.75 {
            continue;
        }
        let rate = (p.slots as f64 / (1.25 * ms + network)).min(1.0 / network);
        ranked.push((p.index, rate, network));
    }
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut fastest = baseline;
    let mut chosen = vec![];
    let mut total_rate = 0.0;
    let mut budget = 0.0;
    for (index, rate, network) in ranked {
        if chosen.len() == MAX_HELPERS {
            break;
        }
        let extra = rate.min((1.0 - budget) / network);
        if extra <= 0.0 {
            break;
        }
        let shared = units as f64 / (local_rate + total_rate + extra) + ms * 1.25 + network + 500.0;
        if shared < fastest {
            total_rate += extra;
            budget += extra * network;
            fastest = shared;
            chosen.push(index);
        }
    }
    if baseline - fastest < MIN_SECONDS * 1000.0 || fastest > baseline * (1.0 - MIN_GAIN) {
        chosen.clear();
        fastest = baseline;
    }
    let local_seconds = (baseline / 1000.0).ceil() as u64;
    let shared_seconds = (fastest / 1000.0).ceil() as u64;
    Plan {
        chosen,
        estimate: Estimate {
            local_seconds,
            shared_seconds,
            saved_seconds: local_seconds.saturating_sub(shared_seconds),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_realistic_net_gain_qualifies() {
        let peers = [
            Candidate {
                index: 3,
                slots: 2,
                round_trip_ms: 8,
            },
            Candidate {
                index: 4,
                slots: 4,
                round_trip_ms: 4,
            },
            Candidate {
                index: 5,
                slots: 4,
                round_trip_ms: 1800,
            },
        ];
        let normal = choose(700, 850, 64000, 4, &peers);
        assert_eq!(normal.chosen, vec![4, 3]);
        assert!(normal.estimate.saved_seconds >= 30);
        assert!(choose(6, 850, 64000, 4, &peers).chosen.is_empty());
        assert!(choose(6000, 30, 1 << 20, 2, &peers).chosen.is_empty());
        assert!(choose(2000, 15, 80, 2, &[]).chosen.is_empty());
        assert_eq!(choose(0, 0, 0, 0, &peers).estimate.local_seconds, 0);
    }
}
