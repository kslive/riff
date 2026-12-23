use super::*;
use crate::{host::Options, wire::Client};
use serde_json::json;
use std::net::TcpStream;
use std::sync::mpsc;
use std::thread;

const OLD: &str = "10.42.7.11";
const NEW: &str = "10.42.7.22";

fn lease(name: &str, ip: &str) -> Address {
    Address {
        name: name.into(),
        index: 4,
        ip: ip.parse().unwrap(),
        mask: Ipv4Addr::new(255, 255, 255, 0),
        physical: physical(name),
    }
}

fn saved(interface: &str) -> FollowLan {
    FollowLan::new(format!("{OLD}:43210").parse().unwrap(), interface).unwrap()
}

#[test]
fn legacy_config_only_migrates_on_one_matching_lan_then_follows_that_interface() {
    let mut lan = saved("auto");
    let a = lease("en0", NEW);
    let b = lease("en1", "10.42.7.33");
    let c = lease("en0", "10.0.20.2");
    let vpn = lease("utun4", NEW);
    assert!(lan.target(&[]).is_none());
    assert!(lan.target(&[vpn.clone(), c.clone()]).is_none());
    assert!(lan.target(&[a.clone(), b.clone()]).is_none());
    assert!(lan.target(&[a.clone(), lease("en1", NEW)]).is_none());
    assert!(lan.interface.is_none());
    assert_eq!(
        lan.target(&[a, vpn]).unwrap().0.to_string(),
        format!("{NEW}:43210")
    );
    assert_eq!(lan.interface.as_deref(), Some("en0"));
    assert!(lan.target(&[b, lease("en1", NEW)]).is_none());
    assert!(lan.target(&[lease("en0", "203.0.113.15")]).is_none());
    assert_eq!(lan.target(&[c]).unwrap().0.to_string(), "10.0.20.2:43210");
    let mut exact = saved("auto");
    assert_eq!(
        exact
            .target(&[lease("en1", NEW), lease("en0", OLD)])
            .unwrap()
            .0
            .ip(),
        OLD.parse::<IpAddr>().unwrap()
    );
    assert_eq!(exact.interface.as_deref(), Some("en0"));
    assert_eq!(
        saved("en0")
            .target(&[lease("en1", OLD), lease("en0", NEW)])
            .unwrap()
            .0
            .ip(),
        NEW.parse::<IpAddr>().unwrap()
    );
}

#[test]
fn invalid_scopes_and_non_lan_addresses_never_enable_following() {
    for name in ["", "en", "en0/1", "utun1", "lo0", "en1\n", "all", "en١"] {
        assert!(FollowLan::new("10.0.0.1:0".parse().unwrap(), name).is_err());
    }
    for addr in [
        "127.0.0.1:0",
        "0.0.0.0:0",
        "100.64.0.1:0",
        "[::1]:0",
        "192.0.2.1:0",
    ] {
        assert!(FollowLan::new(addr.parse().unwrap(), "en0").is_err());
    }
    let mut fixed = saved("auto");
    assert!(fixed.target(&[lease("bridge0", OLD)]).is_some());
    assert!(fixed
        .target(&[lease("bridge0", NEW), lease("en0", OLD)])
        .is_none());
    let mut ambiguous = saved("auto");
    let mut bad = lease("en0", NEW);
    bad.mask = "255.0.255.0".parse().unwrap();
    assert!(ambiguous.target(&[bad]).is_none());
}

// Exercise the production poll loop, grants, registry, recovery and PTY with
// real TCP connections. Only the interface inventory and socket addresses
// are simulated. No listener in this test is exposed to the LAN.
#[test]
fn dhcp_preserves_owner_active_work_and_grants_and_eof_needs_no_tcp() {
    let tmp = tempfile::tempdir().unwrap();
    let options = Options {
        root: tmp.path().into(),
        state: tmp.path().into(),
        panels: None,
        name: "LAN test".into(),
        devices: false,
        desktop: None,
        quotas: false,
        scanner: None,
        profiles: vec![serde_json::from_value(
            json!({"id":"shell","label":"Test","argv":["/bin/cat"]}),
        )
        .unwrap()],
    };
    let owner = TcpListener::bind("127.0.0.1:0").unwrap();
    let local = owner.local_addr().unwrap();
    let (mut host, mut codes) = Host::create(options, local, 1).unwrap();
    host.remember([45; 32], &mut codes, true, true).unwrap();
    host.registry.get_mut().unwrap().lan = Some(LanStatus::default());
    let host = Arc::new(host);
    let poller = host.clone();
    let (closed, lifetime) = UnixStream::pair().unwrap();
    let (tx, rx) = mpsc::channel::<(Option<&'static str>, bool)>();
    let (ack, observed) = mpsc::channel();
    let (finished, done) = mpsc::channel();
    let worker = thread::spawn(move || {
        let lan = FollowLan::new(format!("{OLD}:0").parse().unwrap(), "auto").unwrap();
        let result = serve_with(
            &poller,
            owner,
            closed,
            Some(lan),
            Duration::from_millis(10),
            |lan, current| {
                if let Ok((ip, fail)) = rx.try_recv() {
                    let list = ip.map(|s| lease("en0", s)).into_iter().collect::<Vec<_>>();
                    lan.refresh(&poller, current, &list, |addr, _| {
                        if fail {
                            return Err(ErrorKind::AddrNotAvailable.into());
                        }
                        let socket = if ip == Some(OLD) {
                            TcpListener::bind((Ipv4Addr::LOCALHOST, addr.port()))?
                        } else {
                            TcpListener::bind((std::net::Ipv6Addr::LOCALHOST, addr.port()))?
                        };
                        socket.set_nonblocking(true)?;
                        Ok(socket)
                    });
                    ack.send(()).unwrap();
                }
            },
        );
        finished.send(result).unwrap();
    });
    let change = |ip, fail| {
        tx.send((ip, fail)).unwrap();
        observed.recv_timeout(Duration::from_secs(3)).unwrap();
        host.registry.lock().unwrap().lan.as_ref().unwrap().address
    };
    let first = change(Some(OLD), false).unwrap();
    let mut owner_invite = codes.remove(0);
    owner_invite.addr = first;
    assert!(Client::pair(&owner_invite.encode()).is_err());
    owner_invite.addr = local;
    let (desk, _) = Client::pair(&owner_invite.encode()).unwrap();
    let mut remote = host.invite().unwrap();
    remote.addr = local;
    assert!(Client::pair(&remote.encode()).is_err());
    remote.addr = first;
    let (phone, _) = Client::pair(&remote.encode()).unwrap();
    let mut saved = phone.saved();
    let remote_snapshot = json!({"access":saved["access"],"request":{"type":"snapshot"}});
    let owner_snapshot = json!({"access":desk.saved()["access"],"request":{"type":"snapshot"}});
    assert!(host
        .handle_on(remote_snapshot.clone(), Some((local, first)))
        .is_err());
    assert!(host
        .handle_on(owner_snapshot.clone(), Some((first, local)))
        .is_err());
    let mut old_qr = host.invite().unwrap();
    assert_eq!(change(Some(OLD), false), Some(first));
    assert!(!host.registry.lock().unwrap().lan.as_ref().unwrap().expired);
    let opened = phone
        .call(json!({"type":"terminal","profile":"shell","open":true,"input":"one\n","seq":1}))
        .unwrap();
    assert_eq!(opened["ack"], 1);
    drop(phone);
    assert!(!host.reserve_update());
    assert_eq!(change(None, false), None);
    assert!(host.registry.lock().unwrap().lan.as_ref().unwrap().expired);
    assert!(host.invite().is_err());
    assert!(host
        .handle_on(remote_snapshot.clone(), Some((first, local)))
        .is_err());
    assert!(TcpStream::connect_timeout(&first, Duration::from_millis(500)).is_err());
    assert!(desk.call(json!({"type":"snapshot"})).is_ok());
    assert_eq!(change(Some(NEW), true), None);
    assert!(host.invite().is_err());
    assert!(!host.reserve_update());
    let second = change(Some(NEW), false).unwrap();
    assert_ne!(first.ip(), second.ip());
    assert_eq!(first.port(), second.port());
    assert!(host
        .handle_on(remote_snapshot.clone(), Some((first, local)))
        .is_err());
    old_qr.addr = second;
    assert!(Client::pair(&old_qr.encode()).is_err());
    assert_eq!(host.invite().unwrap().addr, second);
    assert!(desk.call(json!({"type":"snapshot"})).is_ok());
    saved["address"] = json!(second);
    let phone = Client::restore(&saved).unwrap();
    let term = phone
        .call(json!({"type":"terminal","profile":"shell","input":"two\n","seq":2}))
        .unwrap();
    assert_eq!(term["ack"], 2);
    assert!(!host.reserve_update());
    phone
        .call(json!({"type":"terminal","profile":"shell","close":true}))
        .unwrap();
    assert!(host.reserve_update());
    host.cancel_update();
    assert_eq!(change(None, false), None);
    drop(lifetime);
    done.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
    worker.join().unwrap();
    assert!(TcpStream::connect_timeout(&local, Duration::from_millis(500)).is_err());

    // Reopen the same workspace. Owner access is per process, whereas a
    // paired device keeps its grant after reconnecting to the current address.
    let options = host.options.clone();
    let public = host.own_key();
    drop(desk);
    drop(phone);
    let deadline = Instant::now() + Duration::from_secs(3);
    while Arc::strong_count(&host) != 1 {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(10));
    }
    drop(host);
    let (mut reopened, mut codes) = Host::create(options, local, 1).unwrap();
    reopened.remember([45; 32], &mut codes, true, true).unwrap();
    reopened.registry.get_mut().unwrap().lan = Some(LanStatus {
        address: Some(second),
        ..Default::default()
    });
    assert_eq!(public, reopened.own_key());
    assert!(reopened
        .handle_on(remote_snapshot, Some((second, local)))
        .is_ok());
    assert!(reopened
        .handle_on(owner_snapshot, Some((local, second)))
        .is_err());
}
