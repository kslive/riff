//! Riff pairing still authenticates both ends. Placement also requires one
//! physical IPv4 LAN, with a bound outgoing interface and a one-hop TTL.
use crate::wire::Client;
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

fn subnet(local: Ipv4Addr, remote: Ipv4Addr, mask: Ipv4Addr) -> bool {
    let mask = u32::from(mask);
    let ip = u32::from(remote);
    local.is_private()
        && remote.is_private()
        && local != remote
        && mask.leading_ones() >= 8
        && mask.count_ones() == mask.leading_ones()
        && u32::from(local) & mask == ip & mask
        && ip & !mask != !mask
        && ip & !mask != 0
}

fn interface(remote: IpAddr, local: Option<IpAddr>) -> Option<(Ipv4Addr, u32)> {
    let IpAddr::V4(ip) = remote else { return None };
    #[cfg(test)]
    if ip == Ipv4Addr::LOCALHOST && local.is_none_or(|v| v == ip) {
        return Some((ip, 0));
    }
    if !ip.is_private() {
        return None;
    }
    if_addrs::get_if_addrs().ok()?.into_iter().find_map(|i| {
        if i.is_p2p || !i.is_oper_up() || i.name.strip_prefix("en")?.parse::<u32>().is_err() {
            return None;
        }
        let if_addrs::IfAddr::V4(addr) = i.addr else {
            return None;
        };
        if local.is_some_and(|v| v != addr.ip) || !subnet(addr.ip, ip, addr.netmask) {
            return None;
        }
        Some((addr.ip, i.index.filter(|v| *v != 0)?))
    })
}

pub(in crate::host) fn accepts(local: SocketAddr, remote: SocketAddr) -> bool {
    interface(remote.ip(), Some(local.ip())).is_some()
}

fn select_endpoint(
    saved: SocketAddr,
    moved: Option<SocketAddr>,
    direct: impl Fn(SocketAddr) -> bool,
) -> Option<SocketAddr> {
    moved.into_iter().chain([saved]).find(|addr| direct(*addr))
}

pub(in crate::host) fn endpoint(client: &Client, host: &str) -> Option<SocketAddr> {
    // Use Riff's existing hint for this paired host after DHCP. The address
    // stays fixed for the full assessment and lease. Each new stream still
    // has to pass both the interface check and the original pairing check.
    let saved = client.address();
    #[cfg(target_os = "macos")]
    let moved = crate::host::network::moved_lan(saved, host);
    #[cfg(not(target_os = "macos"))]
    let moved = {
        let _ = host;
        None
    };
    select_endpoint(saved, moved, |addr| interface(addr.ip(), None).is_some())
}

pub(super) fn connect(addr: SocketAddr) -> Result<TcpStream> {
    let (source, index) = interface(addr.ip(), None).context("lan")?;
    let timeout = Duration::from_millis(1500);
    #[cfg(test)]
    if index == 0 {
        return Ok(TcpStream::connect_timeout(&addr, timeout)?);
    }
    #[cfg(target_os = "macos")]
    {
        use socket2::{Domain, Protocol, Socket, Type};
        let socket = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP))?;
        socket.bind_device_by_index_v4(std::num::NonZeroU32::new(index))?;
        socket.bind(&SocketAddr::new(IpAddr::V4(source), 0).into())?;
        socket.set_ttl_v4(1)?;
        socket.connect_timeout(&addr.into(), timeout)?;
        let socket: TcpStream = socket.into();
        ensure!(
            socket.peer_addr()? == addr && accepts(socket.local_addr()?, addr),
            "lan"
        );
        Ok(socket)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (source, index, timeout);
        anyhow::bail!("unsupported")
    }
}

pub(in crate::host) fn send(
    client: &Client,
    address: SocketAddr,
    op: &str,
    data: Value,
) -> Result<Value> {
    exchange(client, connect(address)?, op, data)
}

pub(super) fn exchange(client: &Client, socket: TcpStream, op: &str, data: Value) -> Result<Value> {
    client.direct(
        socket,
        json!({"type":"power_peer","v":1,"op":op,"data":data}),
        timeout(op),
    )
}

pub(super) fn timeout(op: &str) -> Duration {
    Duration::from_secs(match op {
        "probe" => 20,
        "work" => 75,
        "project" => 3605,
        "part" | "space" => 15,
        _ => 4,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_direct_paired_endpoint_can_follow_a_lan_change() {
        let saved: SocketAddr = "192.168.3.15:1234".parse().unwrap();
        let moved: SocketAddr = "192.168.2.16:5678".parse().unwrap();
        let local = |addr: SocketAddr| {
            matches!(addr.ip(), IpAddr::V4(ip)
            if subnet(Ipv4Addr::new(192,168,2,11), ip, Ipv4Addr::new(255,255,255,0)))
        };
        assert_eq!(select_endpoint(saved, Some(moved), local), Some(moved));
        assert_eq!(select_endpoint(moved, Some(saved), local), Some(moved));
        assert_eq!(select_endpoint(saved, None, local), None);
        assert_eq!(select_endpoint(saved, Some(moved), |_| false), None);
    }
    #[test]
    fn rejects_routed_overlay_public_and_broadcast() {
        let ip = Ipv4Addr::new(192, 168, 2, 11);
        let mask = Ipv4Addr::new(255, 255, 255, 0);
        assert!(subnet(ip, Ipv4Addr::new(192, 168, 2, 16), mask));
        for other in [
            "192.168.3.15",
            "100.88.10.1",
            "127.0.0.1",
            "1.1.1.1",
            "192.168.2.255",
            "192.168.2.0",
            "192.168.2.11",
        ] {
            assert!(!subnet(ip, other.parse().unwrap(), mask));
        }
        assert!(!subnet(
            ip,
            Ipv4Addr::new(10, 0, 0, 1),
            Ipv4Addr::UNSPECIFIED
        ));
        assert!(interface("fd7a:115c:a1e0::3".parse().unwrap(), None).is_none());
    }
}
