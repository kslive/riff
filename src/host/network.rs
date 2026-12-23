//! DNS-SD is only a way to find the Mac. Authentication always uses the
//! independent, single-use invitation and its full public key.
use crate::wire::allowed;
use anyhow::{ensure, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent, ServiceInfo};
use serde::Serialize;
use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

mod lan;
pub use lan::FollowLan;
pub(super) use lan::{serve_controlled, LanStatus};

#[cfg(target_os = "macos")]
mod bonjour;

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
// Prefer a physical Mac interface over bridges and virtual networks. Never
// silently bind 0.0.0.0 or a publicly routed address while Wi-Fi reconnects.
pub fn service_address(port: u16) -> Result<SocketAddr> {
    let ip = if_addrs::get_if_addrs()?
        .into_iter()
        .filter(|n| n.ip().is_ipv4() && local(n.ip()) && n.name.starts_with("en"))
        .min_by_key(|n| {
            (
                n.name
                    .trim_start_matches("en")
                    .parse::<u32>()
                    .unwrap_or(u32::MAX),
                n.ip(),
            )
        })
        .ok_or_else(|| anyhow::anyhow!("no active private interface"))?
        .ip();
    Ok(SocketAddr::new(ip, port))
}
pub fn interfaces() -> Vec<serde_json::Value> {
    let interfaces = if_addrs::get_if_addrs().unwrap_or_default();
    let mut addresses = interfaces
        .iter()
        .map(|n| n.ip())
        .filter(|ip| ip.is_ipv4() && !ip.is_loopback() && allowed(SocketAddr::new(*ip, 1)))
        .collect::<Vec<_>>();
    addresses.sort_by_key(|ip| (tail(*ip), *ip));
    addresses.dedup();
    addresses.push([127, 0, 0, 1].into());
    addresses
        .into_iter()
        .map(|ip| {
            let kind = if ip.is_loopback() {
                "local"
            } else if tail(ip) {
                "tailnet"
            } else {
                "lan"
            };
            let mut row = serde_json::json!({"address":ip.to_string(),"kind":kind});
            if kind == "lan" {
                // Only a unique physical interface can follow future leases.
                let mut matching = interfaces.iter().filter(|n| n.ip() == ip);
                let name = matching
                    .next()
                    .filter(|n| lan::physical(&n.name) && !n.is_p2p)
                    .filter(|_| matching.next().is_none())
                    .map_or("fixed", |n| n.name.as_str());
                row["interface"] = serde_json::json!(name);
            }
            row
        })
        .collect()
}
#[derive(Clone, Debug, Serialize)]
pub struct Nearby {
    pub name: String,
    pub address: SocketAddr,
    // These are discovery hints. Only an authenticated handshake using the
    // invitation or a saved key proves the identity of a host.
    pub host: Option<String>,
    pub server: bool,
}
fn safe_name(s: &str) -> String {
    s.chars()
        .map(|c| if c == '\u{00a0}' { ' ' } else { c })
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | ' ' | '_' | '(' | ')' | '—' | '–'))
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
fn advertise(addr: SocketAddr, name: &str, key: &[u8], server_mode: bool) -> Result<ServiceDaemon> {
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
    let public = URL.encode(key);
    let bound = addr.ip().to_string();
    let info = ServiceInfo::new(
        TYPE,
        &format!("{name} · {prefix}"),
        &format!("cove-{prefix}.local."),
        addr.ip(),
        addr.port(),
        [
            ("v", "1"),
            ("name", name),
            ("key", public.as_str()),
            ("ip", bound.as_str()),
            ("mode", if server_mode { "server" } else { "app" }),
        ]
        .as_slice(),
    )?;
    server.register(info)?;
    Ok(server)
}
pub(super) struct Announcement {
    #[cfg(target_os = "macos")]
    _native: Option<bonjour::Registration>,
    _portable: Option<ServiceDaemon>,
}
impl Drop for Announcement {
    fn drop(&mut self) {
        if let Some(service) = &self._portable {
            let _ = service.shutdown();
        }
    }
}
pub(super) fn announce(
    addr: SocketAddr,
    name: &str,
    key: &[u8],
    server: bool,
) -> Option<Announcement> {
    if !local(addr.ip()) {
        return None;
    }
    #[cfg(target_os = "macos")]
    match bonjour::advertise(addr, name, key, server) {
        Ok(v) => {
            return Some(Announcement {
                _native: Some(v),
                _portable: None,
            })
        }
        Err(e) => eprintln!("Riff · {e}"),
    }
    advertise(addr, name, key, server)
        .ok()
        .map(|v| Announcement {
            #[cfg(target_os = "macos")]
            _native: None,
            _portable: Some(v),
        })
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
                let bound = info
                    .get_property_val_str("ip")
                    .and_then(|s| s.parse::<IpAddr>().ok());
                let Some(ip) = info
                    .addresses
                    .iter()
                    .map(|x| x.to_ip_addr())
                    .filter(|ip| local(*ip) || loopback && ip.is_loopback())
                    .filter(|ip| bound.is_none_or(|v| v == *ip))
                    .min_by_key(|ip| !ip.is_ipv4())
                else {
                    return;
                };
                let host = info
                    .get_property_val_str("key")
                    .filter(|s| s.len() == 43 && URL.decode(s).is_ok_and(|b| b.len() == 32))
                    .map(str::to_string);
                let server = host.is_some() && info.get_property_val_str("mode") == Some("server");
                self.0.insert(
                    info.fullname.clone(),
                    Nearby {
                        name,
                        address: SocketAddr::new(ip, info.port),
                        server,
                        host,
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
    #[cfg(target_os = "macos")]
    if nearby().is_ok() {
        std::thread::sleep(duration);
        return nearby();
    }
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
// Discovery may suggest a new LAN endpoint after DHCP. The caller still has
// to authenticate that address with the original Noise key before sending data.
#[cfg(target_os = "macos")]
pub(crate) fn moved_lan(addr: SocketAddr, key: &str) -> Option<SocketAddr> {
    if !local(addr.ip()) {
        return None;
    }
    known_alternative(addr, key, &nearby().ok()?)
}
#[cfg(any(test, target_os = "macos"))]
fn known_alternative(addr: SocketAddr, key: &str, list: &[Nearby]) -> Option<SocketAddr> {
    if !local(addr.ip()) {
        return None;
    }
    list.iter()
        .find(|peer| {
            peer.host.as_deref() == Some(key) && local(peer.address.ip()) && peer.address != addr
        })
        .map(|p| p.address)
}
pub fn nearby() -> Result<Vec<Nearby>> {
    #[cfg(target_os = "macos")]
    if let Ok(v) = bonjour::browse::nearby() {
        return Ok(v);
    }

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
    fn moving_a_known_host_never_changes_a_fallback_route() {
        let address = "192.168.3.8:31003".parse().unwrap();
        let peers = [Nearby {
            name: "Office".into(),
            host: Some("seen".into()),
            address,
            server: true,
        }];
        let saved = "192.168.3.9:31003".parse().unwrap();
        assert_eq!(known_alternative(saved, "seen", &peers), Some(address));
        assert_eq!(known_alternative(address, "seen", &peers), None);
        assert_eq!(known_alternative(saved, "other", &peers), None);
        for fixed in ["127.0.0.1:31003", "100.65.4.3:5180"] {
            assert_eq!(
                known_alternative(fixed.parse().unwrap(), "seen", &peers),
                None
            );
        }
    }
    #[test]
    fn narrow_scope() {
        assert!(!local("100.100.100.100".parse().unwrap()));
        assert!(!local("127.0.0.1".parse().unwrap()));
        assert!(!local("203.0.113.1".parse().unwrap()));
        assert!(local("192.168.3.8".parse().unwrap()));
        assert_eq!(safe_name(" Mac <2>\r\n"), "Mac 2");
        assert_eq!(safe_name("MacBook Pro (2)"), "MacBook Pro (2)");
    }
    #[test]
    #[ignore = "requires local multicast on the loopback interface"]
    fn resolve_is_not_trust() {
        let addr = "127.0.0.1:48254".parse::<SocketAddr>().unwrap();
        let browse = daemon(Some(addr.ip())).unwrap();
        let events = browse.browse(TYPE).unwrap();
        let reg = advertise(addr, "Riff Lab", &[9; 32], true).unwrap();
        let end = Instant::now() + Duration::from_secs(8);
        let mut list = Seen::default();
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            let Ok(ev) = events.recv_timeout(left) else {
                break;
            };
            list.update(ev, true);
            if list.0.values().any(|v| {
                v.address == addr
                    && v.name == "Riff Lab"
                    && v.server
                    && v.host.as_deref() == Some(URL.encode([9; 32]).as_str())
            }) {
                break;
            }
        }
        let _ = reg.shutdown();
        let _ = browse.shutdown();
        assert!(list.0.values().any(|v| v.address == addr
            && v.name == "Riff Lab"
            && v.server
            && v.host.as_deref() == Some(URL.encode([9; 32]).as_str())));
    }
}
