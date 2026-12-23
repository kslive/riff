//! The Mac owner always reaches its host on a private loopback socket. Only
//! the secondary listener and its Bonjour registration follow DHCP. Neither
//! an address change nor an offline interval replaces the host or its vault.
use super::{announce, Announcement};
use crate::host::Host;
use anyhow::{ensure, Result};
use rustix::event::{poll, PollFd, PollFlags, Timespec};
use serde::Serialize;
use std::io::{self, ErrorKind, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener};
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::time::{Duration, Instant};

pub(super) fn physical(name: &str) -> bool {
    name.strip_prefix("en")
        .is_some_and(|s| !s.is_empty() && s.len() <= 10 && s.bytes().all(|c| c.is_ascii_digit()))
}

#[derive(Default, Serialize)]
pub(in crate::host) struct LanStatus {
    pub address: Option<SocketAddr>,
    pub interface: Option<String>,
    #[serde(skip)]
    pub expired: bool,
}

#[derive(Clone)]
struct Address {
    name: String,
    index: u32,
    ip: Ipv4Addr,
    mask: Ipv4Addr,
    physical: bool,
}

fn addresses() -> io::Result<Vec<Address>> {
    Ok(if_addrs::get_if_addrs()?
        .into_iter()
        .filter_map(|i| {
            let if_addrs::IfAddr::V4(v) = &i.addr else {
                return None;
            };
            if !v.ip.is_private() || !i.is_oper_up() {
                return None;
            }
            Some(Address {
                index: i.index.filter(|&n| n != 0)?,
                ip: v.ip,
                mask: v.netmask,
                physical: physical(&i.name) && !i.is_p2p,
                name: i.name,
            })
        })
        .collect())
}

pub struct FollowLan {
    preferred: Ipv4Addr,
    port: u16,
    interface: Option<String>,
}

impl FollowLan {
    pub fn new(saved: SocketAddr, interface: &str) -> Result<Self> {
        let IpAddr::V4(preferred) = saved.ip() else {
            anyhow::bail!("IPv4 LAN required")
        };
        ensure!(
            preferred.is_private() && (interface == "auto" || physical(interface)),
            "expected one private LAN interface"
        );
        Ok(Self {
            preferred,
            port: saved.port(),
            interface: (interface != "auto").then(|| interface.to_owned()),
        })
    }

    fn target(&mut self, list: &[Address]) -> Option<(SocketAddr, u32)> {
        let preferred = self.preferred;
        let mut exact = list.iter().filter(|v| {
            v.ip == preferred
                && self.interface.as_ref().is_none_or(|name| name == &v.name)
                && (v.physical || !physical(&v.name))
        });
        let address = if let Some(v) = exact.next() {
            if exact.next().is_some() {
                return None;
            }
            v
        } else {
            // 0.1.50 saved only the address. Infer its interface only on a
            // single unambiguous match in the previous private subnet.
            let mut matching = list.iter().filter(|v| {
                if !v.physical || !v.ip.is_private() {
                    return false;
                }
                if let Some(name) = &self.interface {
                    return name == &v.name;
                }
                let mask = u32::from(v.mask);
                mask.leading_ones() >= 8
                    && mask.leading_ones() == mask.count_ones()
                    && (u32::from(v.ip) ^ u32::from(preferred)) & mask == 0
            });
            let one = matching.next()?;
            if matching.next().is_some() {
                return None;
            }
            one
        };
        // A legacy non-physical selection remains tied to that exact IP.
        self.interface = Some(address.name.clone());
        self.preferred = address.ip;
        Some((SocketAddr::new(address.ip.into(), self.port), address.index))
    }
}

struct PublicSocket {
    listener: TcpListener,
    target: (SocketAddr, u32),
    _discovery: Option<Announcement>,
}

fn bind(addr: SocketAddr, index: u32) -> io::Result<TcpListener> {
    #[cfg(target_os = "macos")]
    let listener: TcpListener = {
        use socket2::{Domain, Protocol, Socket, Type};
        let socket = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP))?;
        socket.set_reuse_address(true)?;
        let index = std::num::NonZeroU32::new(index)
            .ok_or_else(|| io::Error::from(ErrorKind::InvalidInput))?;
        socket.bind_device_by_index_v4(Some(index))?;
        socket.bind(&addr.into())?;
        socket.listen(128)?;
        socket.into()
    };
    #[cfg(not(target_os = "macos"))]
    let listener = {
        let _ = index;
        TcpListener::bind(addr)?
    };
    listener.set_nonblocking(true)?;
    Ok(listener)
}

impl FollowLan {
    fn refresh(
        &mut self,
        host: &Host,
        current: &mut Option<PublicSocket>,
        list: &[Address],
        listen: impl FnOnce(SocketAddr, u32) -> io::Result<TcpListener>,
    ) {
        let next = self.target(list);
        if current.as_ref().map(|l| l.target) == next {
            return;
        }
        // Withdraw stale DNS-SD immediately. A leased IP can disappear
        // between enumeration and bind. Keep serving the owner and retry.
        *current = None;
        let opened = next.and_then(|(mut addr, index)| {
            let listener = listen(addr, index).ok()?;
            let bound = listener.local_addr().ok()?;
            self.port = bound.port();
            addr.set_port(self.port);
            *current = Some(PublicSocket {
                listener,
                target: (addr, index),
                _discovery: announce(bound, &host.options.name, &host.keys.public, false),
            });
            Some(bound)
        });
        self.publish(host, opened);
    }

    fn publish(&self, host: &Host, address: Option<SocketAddr>) {
        let mut registry = host.registry.lock().unwrap();
        let count = registry.invites.len();
        registry
            .invites
            .retain(|(_, token)| Some(*token) == host.owner_invite);
        let expired = count != registry.invites.len();
        let status = registry.lan.as_mut().expect("owner LAN");
        let interface = self
            .interface
            .as_deref()
            .map(|n| if physical(n) { n } else { "fixed" });
        status.expired |= expired;
        if status.address != address || status.interface.as_deref() != interface {
            status.address = address;
            status.interface = interface.map(str::to_owned);
            drop(registry);
            // Only a change signal, no address or credentials in diagnostics.
            if std::env::var_os("RIFF_WORK_SIGNALS").as_deref() == Some(std::ffi::OsStr::new("1")) {
                let _ = std::io::stderr().lock().write_all(b"riff:lan\n");
            }
        }
    }
}

fn accept(host: &Arc<Host>, listener: &TcpListener) -> io::Result<()> {
    match listener.accept() {
        Ok((socket, _)) => {
            // On Darwin accept inherits the listener's nonblocking flag.
            socket.set_nonblocking(false)?;
            host.dispatch_socket(socket);
        }
        Err(e)
            if matches!(
                e.kind(),
                ErrorKind::WouldBlock | ErrorKind::Interrupted | ErrorKind::ConnectionAborted
            ) => {}
        Err(e) => return Err(e),
    }
    Ok(())
}

pub(in crate::host) fn serve_controlled(
    host: &Arc<Host>,
    owner: TcpListener,
    closed: UnixStream,
    lan: Option<FollowLan>,
) -> Result<()> {
    serve_with(
        host,
        owner,
        closed,
        lan,
        Duration::from_secs(3),
        |lan, public| {
            if let Ok(list) = addresses() {
                lan.refresh(host, public, &list, bind);
            }
        },
    )
}

fn serve_with(
    host: &Arc<Host>,
    owner: TcpListener,
    closed: UnixStream,
    mut lan: Option<FollowLan>,
    interval: Duration,
    mut refresh: impl FnMut(&mut FollowLan, &mut Option<PublicSocket>),
) -> Result<()> {
    owner.set_nonblocking(true)?;
    let mut public = None;
    let mut check = Instant::now();
    loop {
        let timeout = if let Some(lan) = &mut lan {
            if Instant::now() >= check {
                refresh(lan, &mut public);
                check = Instant::now() + interval;
            }
            Some(Timespec::try_from(
                check.saturating_duration_since(Instant::now()),
            )?)
        } else {
            None
        };
        let mut fds = Vec::with_capacity(3);
        fds.push(PollFd::new(&closed, PollFlags::IN));
        fds.push(PollFd::new(&owner, PollFlags::IN));
        if let Some(l) = &public {
            fds.push(PollFd::new(&l.listener, PollFlags::IN));
        }
        match poll(&mut fds, timeout.as_ref()) {
            Err(rustix::io::Errno::INTR) | Ok(0) => continue,
            Err(e) => return Err(e.into()),
            Ok(_) => {}
        }
        if !fds[0].revents().is_empty() {
            return Ok(());
        }
        let owner_ready = fds[1].revents();
        if owner_ready.contains(PollFlags::IN) {
            accept(host, &owner)?;
        } else if !owner_ready.is_empty() {
            anyhow::bail!("owner listener unavailable")
        }
        if let Some(l) = &public {
            let ready = fds[2].revents();
            if !ready.is_empty()
                && (!ready.contains(PollFlags::IN) || accept(host, &l.listener).is_err())
            {
                // A failed remote socket must never unwind the owner process.
                public = None;
                if let Some(lan) = &lan {
                    lan.publish(host, None);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests;
