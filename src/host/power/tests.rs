//! Real paired hosts, framing, registry, coordinator, workers and artifacts.
//! Only the LAN address, capacity signals and pilot duration are test doubles.
use super::{batch::Input, capacity::Meter, job::Request, recipe::Kind, Host, Pool};
use crate::host::{routes::Directory, Options};
use serde_json::{json, Value};
use std::fs;
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

struct Peer {
    _state: tempfile::TempDir,
    host: Arc<Host>,
    stop: Arc<AtomicBool>,
    join: Option<std::thread::JoinHandle<()>>,
}
impl Peer {
    fn pair(peers: &Directory, name: &str) -> Self {
        Self::new(peers, name, false)
    }
    fn new(peers: &Directory, name: &str, primary: bool) -> Self {
        let temp = tempfile::tempdir().unwrap();
        let options = Options {
            root: temp.path().into(),
            state: temp.path().into(),
            panels: None,
            name: name.into(),
            profiles: vec![],
            scanner: None,
            devices: false,
            desktop: None,
            quotas: false,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let (mut host, invites) = Host::create(options, listener.local_addr().unwrap(), 1).unwrap();
        if primary {
            host.enable_primary()
        }
        host.helper.meter = Meter::free();
        host.helper.enable(true);
        let host = Arc::new(host);
        let stop = Arc::new(AtomicBool::new(false));
        let testing = host.clone();
        let cancel = stop.clone();
        let join = std::thread::spawn(move || {
            while !cancel.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((socket, _)) => {
                        socket.set_nonblocking(false).unwrap();
                        let worker = testing.clone();
                        std::thread::spawn(move || {
                            let _ = worker.exchange(socket);
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(1))
                    }
                    Err(_) => break,
                }
            }
        });
        peers.pair("coordinator", &invites[0].encode()).unwrap();
        Self {
            _state: temp,
            host,
            stop,
            join: Some(join),
        }
    }
}
impl Drop for Peer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        self.join.take().unwrap().join().unwrap()
    }
}

fn request(dir: &tempfile::TempDir, peers: &Directory, count: usize) -> Request {
    let mut files = vec![];
    let mut image = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(96, 96)
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    for index in 0..count {
        let name = format!("still-{index}.png");
        fs::write(dir.path().join(&name), image.get_ref()).unwrap();
        files.push(name);
    }
    Request {
        root: dir.path().to_owned(),
        input: Some(Input {
            tasks: None,
            kind: Kind::Png,
            files: Some(files),
            manifest: None,
        }),
        peers: peers.clone().into(),
        owner: "room".into(),
        turn: "t1".into(),
        kind: Kind::Png,
        stop: Default::default(),
        simulated_ms: Some(5000),
    }
}
fn wait(pool: &Pool, condition: impl Fn(&Value) -> bool) -> Value {
    let start = Instant::now();
    loop {
        let job = pool.read(Some("room"));
        if condition(&job) {
            return job;
        }
        assert!(
            start.elapsed() < Duration::from_secs(30) && job["finished"] != true,
            "unexpected state {job}"
        );
        std::thread::sleep(Duration::from_millis(5))
    }
}
fn finished(pool: &Pool) -> Value {
    wait(pool, |v| v["finished"] == true)
}

#[test]
fn survey_finds_the_only_idle_peer_beyond_the_first_group() {
    let dir = tempfile::tempdir().unwrap();
    let peers = Directory::default();
    let hosts = (0..=super::plan::MAX_HELPERS)
        .map(|_| Peer::pair(&peers, "Helper"))
        .collect::<Vec<_>>();
    let last = peers.all().pop().unwrap().0;
    for h in &hosts {
        h.host.helper.enable(h.host.own_key() == last);
    }
    let mut r = request(&dir, &peers, 0);
    r.input = None;
    let pool = Pool::default();
    pool.begin(r).unwrap();
    let result = finished(&pool);
    let states = result["peers"].as_array().unwrap();
    assert_eq!(states.len(), hosts.len());
    assert_eq!(states.last().unwrap()["status"], "free");
    assert_eq!(
        states.iter().filter(|s| s["status"] == "disabled").count(),
        hosts.len() - 1
    );
}

#[test]
fn paired_mesh_real_jobs_release_and_no_helper_files() {
    let dir = tempfile::tempdir().unwrap();
    let peers = Directory::default();
    let first = Peer::pair(&peers, "Mini");
    let second = Peer::pair(&peers, "Studio");
    let skipped = Peer::pair(&peers, "Laptop");
    skipped.host.helper.meter.return_to_work();
    let pool = Pool::default();
    pool.begin(request(&dir, &peers, 160)).unwrap();
    assert!(pool.read(Some("unrelated")).is_null());
    assert!(pool
        .stop(Some("unrelated"), &json!({"mode":"local"}))
        .is_err());
    let state = finished(&pool);
    assert_eq!(state["phase"], "done", "{state}");
    assert!(!state.to_string().contains("Laptop"));
    let ui = pool.read(None);
    let rows = ui["peers"].as_array().unwrap();
    for peer in rows {
        if peer["name"] == "Laptop" {
            assert_eq!(peer["status"], "active");
            continue;
        }
        assert!(peer["completed"].as_u64().unwrap() > 0, "{state}");
        assert_eq!(peer["status"], "released");
    }
    assert!(state["local"]["completed"].as_u64().unwrap() > 0);
    assert_eq!(state["completed"], 160);
    let path = dir.path().join(state["result"].as_str().unwrap());
    let data: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    assert_eq!(data["units"].as_array().unwrap().len(), 160);
    assert!(pool.read(None).get("result").is_none());
    for p in [&first, &second, &skipped] {
        assert!(!p.host.helper.busy());
        assert_eq!(fs::read_dir(p._state.path()).unwrap().count(), 0);
    }
}
#[test]
fn owner_return_requeues_only_incomplete_units() {
    let dir = tempfile::tempdir().unwrap();
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "Peer");
    let pool = Pool::default();
    pool.begin(request(&dir, &peers, 160)).unwrap();
    wait(&pool, |v| v["phase"] == "sharing");
    peer.host.helper.meter.return_to_work();
    let result = finished(&pool);
    assert_eq!(result["phase"], "done", "{result}");
    assert_eq!(result["completed"], 160);
    assert!(result["retries"].as_u64().unwrap() > 0, "{result}");
    assert_eq!(result["peers"][0]["status"], "active", "{result}");
    assert!(!peer.host.helper.busy());
}
#[test]
fn explicit_local_cancel_and_turn_end_are_scoped() {
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "Peer");
    for mode in ["local", "cancel", "turn"] {
        let dir = tempfile::tempdir().unwrap();
        let pool = Pool::default();
        let job = pool.begin(request(&dir, &peers, 100)).unwrap();
        let id = &job["id"];
        assert!(pool.stop(None, &json!({"id":"stale","mode":mode})).is_err());
        assert!(pool
            .stop(Some("wrong"), &json!({"id":id,"mode":mode}))
            .is_err());
        if mode == "turn" {
            pool.end_turn("room", "t1")
        } else {
            pool.stop(Some("room"), &json!({"id":id,"mode":mode}))
                .unwrap();
        }
        let result = finished(&pool);
        if mode == "local" {
            assert_eq!(result["phase"], "done");
            assert_eq!(result["local"]["completed"], 100);
        } else {
            assert_eq!(result["phase"], "cancelled", "{result}");
            assert!(result["result"].is_null());
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 100);
        }
        assert!(!peer.host.helper.busy());
    }
}
#[test]
fn unsupported_paths_and_capability_boundaries() {
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "Peer");
    let client = peers.all().pop().unwrap().1;
    let set = json!({"type":"power_permission","enabled":false});
    assert!(client.call(set.clone()).is_err());
    assert!(crate::host::routes::allow(&set).is_err());
    for op in ["power_peer", "power_start", "power_assess"] {
        assert!(crate::host::routes::allow(&json!({"type":op})).is_err());
    }
    assert_eq!(
        client.call(json!({"type":"power_status"})).unwrap()["manage"],
        false
    );
    assert!(peer.host.helper.status()["enabled"] == true);
    let dir = tempfile::tempdir().unwrap();
    let mut r = request(&dir, &peers, 0);
    r.input = None;
    let pool = Pool::default();
    pool.begin(r).unwrap();
    let result = finished(&pool);
    assert_eq!(result["phase"], "assessed");
    assert_eq!(result["peers"][0]["status"], "free");
    assert!(!peer.host.helper.busy());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn real_cpp_batch_links_locally() {
    // All sources and both loopback endpoints belong to this isolated test.
    let dir = tempfile::tempdir().unwrap();
    let peers = Directory::default();
    let helper = Peer::pair(&peers, "Compiler");
    let mut r = request(&dir, &peers, 0);
    let mut files = Vec::new();
    let mut main = String::new();
    let mut calls = Vec::new();
    for i in 0..64 {
        let name = format!("part-{i}.ii");
        let body = format!("int part_{i}() {{return {i};}}");
        fs::write(dir.path().join(&name), body).unwrap();
        files.push(name);
        main.push_str(&format!("int part_{i}();\n"));
        calls.push(format!("part_{i}()"));
    }
    main.push_str(&format!(
        "int main(){{return ({})==2016?0:1;}}",
        calls.join("+")
    ));
    fs::write(dir.path().join("entry.cpp"), main).unwrap();
    r.simulated_ms = Some(10000);
    r.kind = Kind::Cpp;
    r.input = Some(Input {
        tasks: None,
        kind: Kind::Cpp,
        files: Some(files),
        manifest: None,
    });
    let pool = Pool::default();
    pool.begin(r).unwrap();
    let job = finished(&pool);
    assert_eq!(job["phase"], "done", "{job}");
    assert!(job["peers"][0]["completed"].as_u64().unwrap() > 0, "{job}");
    assert!(!helper.host.helper.busy());
    let index = dir.path().join(job["result"].as_str().unwrap());
    let root = index.parent().unwrap();
    let binary = dir.path().join("fixture");
    let link = std::process::Command::new("/usr/bin/clang++")
        .current_dir(dir.path())
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args([
            "-std=c++20",
            "-target",
            "arm64-apple-macos14.0",
            "entry.cpp",
        ])
        .args((1..=64).map(|i| root.join(format!("{i:04}.o"))))
        .arg("-o")
        .arg(&binary)
        .output()
        .unwrap();
    assert!(
        link.status.success(),
        "{}",
        String::from_utf8_lossy(&link.stderr)
    );
    assert!(std::process::Command::new(binary)
        .env_clear()
        .status()
        .unwrap()
        .success());
}
#[test]
fn disconnected_peer_and_unpair_return_the_remainder_to_the_primary() {
    for unpair in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let peers = Directory::default();
        let peer = Peer::pair(&peers, "Mini");
        let pool = Pool::default();
        pool.begin(request(&dir, &peers, 160)).unwrap();
        wait(&pool, |v| v["phase"] == "sharing");
        if unpair {
            peers
                .replace("coordinator", r#"{"v":1,"clients":[]}"#)
                .unwrap();
        } else {
            peer.stop.store(true, Ordering::Release);
        }
        let result = finished(&pool);
        assert_eq!(result["phase"], "done", "{result}");
        assert_eq!(result["completed"], 160);
        assert!(result["local"]["completed"].as_u64().unwrap() > 0);
        assert_ne!(result["peers"][0]["status"], "working");
        let file = dir.path().join(result["result"].as_str().unwrap());
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 161);
    }
}
#[test]
fn switch_active_job_to_local_without_losing_completed_results() {
    let dir = tempfile::tempdir().unwrap();
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "Studio");
    let pool = Pool::default();
    pool.begin(request(&dir, &peers, 160)).unwrap();
    let before = wait(&pool, |v| {
        v["peers"][0]["completed"].as_u64().unwrap_or_default() > 0
    });
    pool.stop(Some("room"), &json!({"id":before["id"],"mode":"local"}))
        .unwrap();
    let after = finished(&pool);
    assert_eq!(after["phase"], "done");
    assert_eq!(after["reason"], "local");
    assert!(after["peers"][0]["completed"].as_u64() >= before["peers"][0]["completed"].as_u64());
    assert_eq!(after["completed"], 160);
    assert!(!peer.host.helper.busy());
}

#[path = "project/integration.rs"]
mod projects;

#[test]
fn remembered_primary_cleans_only_recorded_outputs_after_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let open = || {
        let options = Options {
            root: root.clone(),
            state: root.clone(),
            panels: None,
            name: "Fixture".into(),
            profiles: vec![],
            scanner: None,
            devices: false,
            desktop: None,
            quotas: false,
        };
        let (mut host, mut codes) =
            Host::create(options, "127.0.0.1:6789".parse().unwrap(), 1).unwrap();
        host.remember([7u8; 32], &mut codes, true, false).unwrap();
        host
    };
    let folder = root.join("riff-power-unrelated");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("keep.txt"), "keep").unwrap();
    let host = open();
    let pool = host.chats.power();
    pool.begin(request(&tmp, &Directory::default(), 2)).unwrap();
    let v = finished(pool);
    let path = root.join(v["result"].as_str().unwrap());
    assert!(path.exists());
    drop(host);
    let host = open();
    let before = host
        .helper
        .storage(None, &json!({"action":"inspect"}))
        .unwrap();
    assert!(before["outputs"].as_u64().unwrap() > 0);
    let cleared = host
        .helper
        .storage(
            None,
            &json!({"action":"clear","kind":"outputs","snapshot":before["snapshot"]}),
        )
        .unwrap();
    assert_eq!(cleared["cleared"], before["outputs"]);
    assert!(!path.exists());
    assert!(folder.join("keep.txt").is_file());
    drop(host);
    let host = open();
    assert_eq!(
        host.helper
            .storage(None, &json!({"action":"inspect"}))
            .unwrap()["outputs"],
        0
    );
}

// Three separate hosts with only the primary's two original pairings.
// Neither secondary has direct credentials, endpoint hints or a local hub.
fn cluster() -> (Peer, Peer, Peer, super::mesh::Peers) {
    let primary = Peer::new(&Directory::default(), "Primary", true);
    let links = primary.host.primary.as_ref().unwrap();
    let source = Peer::pair(links, "Project");
    let helper = Peer::pair(links, "Helper");
    let device = source.host.registry.lock().unwrap().grants[0]
        .device
        .clone();
    super::mesh::start(&primary.host);
    let started = Instant::now();
    loop {
        if let Some(peers) = source.host.chats.network().peers(&device) {
            assert!(source.host.chats.network().peers("other").is_none());
            assert_eq!(peers.len(), 2);
            assert!(peers
                .entries()
                .iter()
                .all(|(k, _, _)| k != &source.host.own_key()));
            return (primary, source, helper, peers);
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "pairing not visible"
        );
        std::thread::sleep(Duration::from_millis(5))
    }
}
#[test]
fn secondary_reaches_idle_primary_and_other_secondary_over_existing_pairings() {
    let (main, source, helper, peers) = cluster();
    let pool = source.host.chats.power();
    let mut batch = request(&source._state, &Directory::default(), 128);
    batch.peers = peers;
    pool.begin(batch).unwrap();
    let result = finished(pool);
    assert_eq!(result["phase"], "done", "{result}");
    assert_eq!(result["completed"], 128);
    let ui = pool.read(None);
    for name in ["Helper", "Primary"] {
        let n = ui["peers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == name)
            .unwrap();
        assert!(n["completed"].as_u64().unwrap() > 0, "{ui}");
        assert_eq!(n["status"], "released", "{ui}");
    }
    for p in [&main, &helper] {
        assert!(!p.host.helper.busy());
    }
    assert!(source
        ._state
        .path()
        .join(result["result"].as_str().unwrap())
        .is_file());
}
#[test]
fn secondary_cannot_route_other_requests_or_borrow_another_grant() {
    let (main, source, helper, peers) = cluster();
    for (_, _, e) in peers.entries() {
        let e = e.unwrap();
        for op in [
            "turn",
            "space",
            "route",
            "power_link",
            "power_permission",
            "lease",
            "release",
            "work",
            "project",
        ] {
            let value = e
                .send(op, json!({"id":"other","action":"clear"}), || true)
                .unwrap();
            assert!(value["reason"].is_string(), "{op} {value}");
        }
    }
    assert!(super::super::routes::allow(&json!({"type":"power_link"})).is_err());
    assert!(super::super::routes::allow(&json!({"type":"power_result"})).is_err());
    assert!(!main.host.helper.busy());
    assert!(!helper.host.helper.busy());
    let owner = source.host.registry.lock().unwrap().grants[0]
        .device
        .clone();
    source.host.chats.network().forget(Some(&owner));
    assert_eq!(peers.len(), 0);
    assert!(source.host.chats.network().peers(&owner).is_none());
}
