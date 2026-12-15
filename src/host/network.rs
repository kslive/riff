//! DNS-SD is only a way to find the Mac. Authentication always uses the
//! independent, single-use invitation and its full public key.
use crate::wire::allowed;
use anyhow::{ensure, Result};
use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent, ServiceInfo};
use serde::Serialize;
use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const TYPE: &str = "_cove._tcp.local.";
fn tail(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => matches!(v.octets(), [100, 64..=127, _, _]),
        IpAddr::V6(v) => v.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}
fn local(ip: IpAddr) -> bool {
    !ip.is_loopback() && !tail(ip) && allowed(SocketAddr::new(ip, 1))
}
pub fn interfaces() -> Vec<serde_json::Value> {
    let mut addresses = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .map(|n| n.ip())
        .filter(|ip| ip.is_ipv4() && !ip.is_loopback() && allowed(SocketAddr::new(*ip, 1)))
        .collect::<Vec<_>>();
    addresses.sort_by_key(|ip| (tail(*ip), *ip));
    addresses.dedup();
    addresses.push([127, 0, 0, 1].into());
    addresses.into_iter().map(|ip|serde_json::json!({"address":ip.to_string(),"kind":if ip.is_loopback(){"local"}else if tail(ip){"tailnet"}else{"lan"}})).collect()
}
#[derive(Clone, Debug, Serialize)]
pub struct Nearby {
    pub name: String,
    pub address: SocketAddr,
}
fn safe_name(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | ' ' | '_'))
        .take(26)
        .collect::<String>()
        .trim()
        .to_string()
}
fn daemon(interface: Option<IpAddr>) -> Result<ServiceDaemon> {
    let service = ServiceDaemon::new()?;
    service.disable_interface(IfKind::All)?;
    if let Some(ip) = interface {
        service.enable_interface(if ip.is_loopback() {
            IfKind::LoopbackV4
        } else {
            IfKind::Addr(ip)
        })?;
    } else {
        for i in if_addrs::get_if_addrs()? {
            if local(i.ip()) {
                service.enable_interface(IfKind::Addr(i.ip()))?
            }
        }
    }
    Ok(service)
}
fn advertise(addr: SocketAddr, name: &str, key: &[u8]) -> Result<ServiceDaemon> {
    let instance = safe_name(name);
    let name = if instance.is_empty() {
        "Mac"
    } else {
        &instance
    };
    let prefix = key
        .iter()
        .take(5)
        .map(|p| format!("{p:02x}"))
        .collect::<String>();
    let server = daemon(Some(addr.ip()))?;
    let info = ServiceInfo::new(
        TYPE,
        &format!("{name} · {prefix}"),
        &format!("cove-{prefix}.local."),
        addr.ip(),
        addr.port(),
        [("v", "1"), ("name", name)].as_slice(),
    )?;
    server.register(info)?;
    Ok(server)
}
pub fn announce(addr: SocketAddr, name: &str, key: &[u8]) -> Option<ServiceDaemon> {
    if !local(addr.ip()) {
        return None;
    }
    advertise(addr, name, key).ok()
}
#[derive(Default)]
struct Seen(BTreeMap<String, Nearby>);
impl Seen {
    fn update(&mut self, ev: ServiceEvent, loopback: bool) {
        match ev {
            ServiceEvent::ServiceResolved(info) => {
                self.0.remove(&info.fullname);
                if info.get_property_val_str("v") != Some("1")
                    || info.port == 0
                    || self.0.len() >= 64
                {
                    return;
                }
                let name = safe_name(info.get_property_val_str("name").unwrap_or(""));
                if name.is_empty() {
                    return;
                }
                let Some(ip) = info
                    .addresses
                    .iter()
                    .map(|x| x.to_ip_addr())
                    .find(|ip| local(*ip) || loopback && ip.is_loopback())
                else {
                    return;
                };
                self.0.insert(
                    info.fullname.clone(),
                    Nearby {
                        name,
                        address: SocketAddr::new(ip, info.port),
                    },
                );
            }
            ServiceEvent::ServiceRemoved(_, id) => {
                self.0.remove(&id);
            }
            _ => {}
        }
    }
    fn list(&self) -> Vec<Nearby> {
        self.0.values().cloned().collect()
    }
}
pub fn scan(duration: Duration) -> Result<Vec<Nearby>> {
    let d = daemon(None)?;
    let events = d.browse(TYPE)?;
    let end = Instant::now() + duration;
    let mut seen = Seen::default();
    while let Some(left) = end.checked_duration_since(Instant::now()) {
        let Ok(ev) = events.recv_timeout(left) else {
            break;
        };
        seen.update(ev, false);
    }
    let _ = d.shutdown();
    Ok(seen.list())
}
pub fn nearby() -> Result<Vec<Nearby>> {
    static LIST: OnceLock<Arc<Mutex<Seen>>> = OnceLock::new();
    if LIST.get().is_none() {
        let d = daemon(None)?;
        let events = d.browse(TYPE)?;
        let list = Arc::new(Mutex::new(Seen::default()));
        if LIST.set(list.clone()).is_ok() {
            std::thread::spawn(move || {
                let _guard = d;
                while let Ok(ev) = events.recv() {
                    list.lock().unwrap().update(ev, false)
                }
            });
        } else {
            let _ = d.shutdown();
        }
    }
    ensure!(LIST.get().is_some(), "discovery not available");
    Ok(LIST.get().unwrap().lock().unwrap().list())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn narrow_scope() {
        assert!(!local("100.100.100.100".parse().unwrap()));
        assert!(!local("127.0.0.1".parse().unwrap()));
        assert!(!local("203.0.113.1".parse().unwrap()));
        assert!(local("192.168.3.8".parse().unwrap()));
        assert_eq!(safe_name(" Mac <2>\r\n"), "Mac 2");
    }
    #[test]
    #[ignore = "requires local multicast on the loopback interface"]
    fn resolve_is_not_trust() {
        let addr = "127.0.0.1:48254".parse::<SocketAddr>().unwrap();
        let browse = daemon(Some(addr.ip())).unwrap();
        let events = browse.browse(TYPE).unwrap();
        let reg = advertise(addr, "Cove Lab", &[9, 19, 29, 39, 49]).unwrap();
        let end = Instant::now() + Duration::from_secs(8);
        let mut list = Seen::default();
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            let Ok(ev) = events.recv_timeout(left) else {
                break;
            };
            list.update(ev, true);
            if list
                .0
                .values()
                .any(|v| v.address == addr && v.name == "Cove Lab")
            {
                break;
            }
        }
        let _ = reg.shutdown();
        let _ = browse.shutdown();
        assert!(list
            .0
            .values()
            .any(|v| v.address == addr && v.name == "Cove Lab"));
    }
}
