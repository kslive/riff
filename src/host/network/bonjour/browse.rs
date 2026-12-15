//! Use mDNSResponder's cache on macOS, including for a short-lived `peers` command.
//! A second subscriber to port 5353 can miss unicast answers. The shared
//! connection below serves every browse, resolve and address subscription.
use super::super::{local, safe_name, Engine, Nearby, Seen, URL};
use super::{Registration, Result};
use anyhow::{ensure, Context};
use std::cell::UnsafeCell;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{c_char, c_void, CStr, CString};
use std::net::{IpAddr, SocketAddr};
use std::ptr::{null_mut, NonNull};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

type Ref = *mut c_void;
type Label = *const c_char;
const ADD: u32 = 0x2;
const SHARED: u32 = 0x4000;
const A: u16 = 1;
const AAAA: u16 = 28;
const INTERNET: u16 = 1;

// Signatures and callback lifetimes follow dns_sd.h. No dispatch queue is
// installed. Only our worker thread can invoke a reply via ProcessResult.
extern "C" {
    fn DNSServiceCreateConnection(service: *mut Ref) -> i32;
    fn DNSServiceProcessResult(service: Ref) -> i32;
    fn DNSServiceBrowse(
        service: *mut Ref,
        flags: u32,
        interface: u32,
        kind: Label,
        domain: Label,
        callback: unsafe extern "C" fn(Ref, u32, u32, i32, Label, Label, Label, Ref),
        context: Ref,
    ) -> i32;
    fn DNSServiceResolve(
        service: *mut Ref,
        flags: u32,
        interface: u32,
        name: Label,
        kind: Label,
        domain: Label,
        callback: unsafe extern "C" fn(Ref, u32, u32, i32, Label, Label, u16, u16, *const u8, Ref),
        context: Ref,
    ) -> i32;
    fn DNSServiceQueryRecord(
        service: *mut Ref,
        flags: u32,
        interface: u32,
        name: Label,
        kind: u16,
        class: u16,
        callback: unsafe extern "C" fn(
            Ref,
            u32,
            u32,
            i32,
            Label,
            u16,
            u16,
            u16,
            *const c_void,
            u32,
            Ref,
        ),
        context: Ref,
    ) -> i32;
}
type Key = (u32, CString);
enum Event {
    Service(Key, bool),
    Resolve(Ref, Option<(CString, Record)>),
    Address(Ref, IpAddr, bool),
    Failed(Ref),
}
struct Record {
    name: String,
    host: Option<String>,
    server: bool,
    port: u16,
    bound: Option<IpAddr>,
}
fn parse_txt(mut data: &[u8], port: u16) -> Option<Record> {
    if port == 0 || data.len() > 4096 {
        return None;
    }
    let mut props = BTreeMap::new();
    while let Some((&n, rest)) = data.split_first() {
        let field = std::str::from_utf8(rest.get(..n as usize)?).ok()?;
        data = &rest[n as usize..];
        if let Some((key, value)) = field.split_once('=') {
            if props.insert(key, value).is_some() {
                return None;
            }
        }
    }
    let name = safe_name(props.get("name")?);
    if name.is_empty() || props.get("v") != Some(&"1") {
        return None;
    }
    let bound = match props.get("ip") {
        Some(raw) => Some(raw.parse().ok().filter(|v| local(*v))?),
        None => None,
    };
    let host = match props.get("key") {
        Some(s) if s.len() == 43 && URL.decode(s.as_bytes()).is_ok_and(|v| v.len() == 32) => {
            Some(s.to_string())
        }
        Some(_) => return None,
        None => None,
    };
    let server = props.get("mode") == Some(&"server");
    if server && host.is_none() {
        return None;
    }
    Some(Record {
        name,
        host,
        server,
        port,
        bound,
    })
}

// SAFETY: context points at the event queue in monitor. All strings and
// record bytes exist for the duration of this callback, so copy before return.
unsafe extern "C" fn browsed(
    _s: Ref,
    flags: u32,
    index: u32,
    error: i32,
    name: Label,
    _kind: Label,
    _domain: Label,
    ctx: Ref,
) {
    let queue = &mut *ctx.cast::<Vec<Event>>();
    if error != 0 {
        queue.push(Event::Failed(_s));
        return;
    }
    if !name.is_null() {
        queue.push(Event::Service(
            (index, CStr::from_ptr(name).to_owned()),
            flags & ADD != 0,
        ));
    }
}
unsafe extern "C" fn resolved(
    s: Ref,
    _flags: u32,
    _index: u32,
    error: i32,
    _full: Label,
    target: Label,
    port: u16,
    size: u16,
    data: *const u8,
    ctx: Ref,
) {
    let queue = &mut *ctx.cast::<Vec<Event>>();
    let result = if error == 0 && !data.is_null() && !target.is_null() {
        let host = CStr::from_ptr(target);
        if host.to_bytes().to_ascii_lowercase().ends_with(b".local.") {
            parse_txt(
                std::slice::from_raw_parts(data, size.into()),
                u16::from_be(port),
            )
            .map(|r| (host.to_owned(), r))
        } else {
            None
        }
    } else {
        None
    };
    queue.push(Event::Resolve(s, result));
}
unsafe extern "C" fn addressed(
    s: Ref,
    flags: u32,
    _index: u32,
    error: i32,
    _full: Label,
    kind: u16,
    class: u16,
    len: u16,
    bytes: *const c_void,
    _ttl: u32,
    ctx: Ref,
) {
    let queue = &mut *ctx.cast::<Vec<Event>>();
    if error != 0 {
        queue.push(Event::Failed(s));
        return;
    }
    if class != INTERNET || bytes.is_null() {
        return;
    }
    let address = match (kind, len) {
        (A, 4) => IpAddr::from(*bytes.cast::<[u8; 4]>()),
        (AAAA, 16) => IpAddr::from(*bytes.cast::<[u8; 16]>()),
        _ => return,
    };
    if local(address) {
        queue.push(Event::Address(s, address, flags & ADD != 0))
    }
}

struct Watch {
    resolve: Registration,
    query: Option<Query>,
}
struct Query {
    subscription: Registration,
    target: CString,
    record: Record,
    addresses: BTreeSet<IpAddr>,
}
impl Record {
    fn entry(&self, addresses: &BTreeSet<IpAddr>) -> Option<Nearby> {
        let r = self;
        let ip = addresses
            .iter()
            .find(|ip| r.bound.is_none_or(|v| v == **ip))?;
        Some(Nearby {
            name: r.name.clone(),
            host: r.host.clone(),
            server: r.server,
            address: SocketAddr::new(*ip, r.port),
        })
    }
}
fn handle(code: i32, service: Ref) -> Result<Registration> {
    ensure!(code == 0, "Bonjour returned {code}");
    Ok(Registration(
        NonNull::new(service).context("missing DNS-SD reference")?,
    ))
}

fn monitor(list: &Mutex<Seen>) -> Result<()> {
    // The event buffer outlives every service. Subordinate handles must be
    // deallocated before the shared reference, so declare them after the parent.
    let events = UnsafeCell::new(Vec::<Event>::new());
    let ctx = events.get().cast();
    let mut raw = null_mut();
    // SAFETY: each call receives a valid out parameter and an owned context.
    // A callback only enqueues data. Changes to live references are made after
    // ProcessResult returns, never from the callbacks or from another thread.
    let shared = handle(unsafe { DNSServiceCreateConnection(&mut raw) }, raw)?;
    let parent = shared.0.as_ptr();
    let mut child = parent;
    let browse = handle(
        unsafe {
            DNSServiceBrowse(
                &mut child,
                SHARED,
                0,
                c"_cove._tcp".as_ptr(),
                c"local.".as_ptr(),
                browsed,
                ctx,
            )
        },
        child,
    )?;
    let mut watches = BTreeMap::<Key, Watch>::new();
    loop {
        ensure!(
            unsafe { DNSServiceProcessResult(parent) } == 0,
            "Bonjour disconnected"
        );
        // SAFETY: ProcessResult has returned. Nothing can enqueue an event
        // until we invoke it again. Keep retired handles alive for this batch
        // to prevent reusing an address referenced by a later event.
        let mut retired = Vec::new();
        for ev in unsafe { &mut *events.get() }.drain(..) {
            match ev {
                Event::Service(key, add) => {
                    if !add {
                        if let Some(w) = watches.remove(&key) {
                            retired.push(w.resolve);
                            if let Some(q) = w.query {
                                retired.push(q.subscription);
                            }
                        }
                        continue;
                    }
                    if watches.len() >= 64 || watches.contains_key(&key) {
                        continue;
                    }
                    let mut child = parent;
                    let code = unsafe {
                        DNSServiceResolve(
                            &mut child,
                            SHARED,
                            key.0,
                            key.1.as_ptr(),
                            c"_cove._tcp".as_ptr(),
                            c"local.".as_ptr(),
                            resolved,
                            ctx,
                        )
                    };
                    if let Ok(resolve) = handle(code, child) {
                        watches.insert(
                            key,
                            Watch {
                                resolve,
                                query: None,
                            },
                        );
                    }
                }
                Event::Resolve(id, result) => {
                    let Some((key, w)) =
                        watches.iter_mut().find(|(_, w)| w.resolve.0.as_ptr() == id)
                    else {
                        continue;
                    };

                    let Some((target, record)) = result else {
                        if let Some(q) = w.query.take() {
                            retired.push(q.subscription);
                        }
                        continue;
                    };
                    if let Some(q) = &mut w.query {
                        if target == q.target && record.bound == q.record.bound {
                            q.record = record;
                            continue;
                        }
                    }
                    if let Some(q) = w.query.take() {
                        retired.push(q.subscription);
                    }
                    let kind = if matches!(record.bound, Some(IpAddr::V6(_))) {
                        AAAA
                    } else {
                        A
                    };
                    let mut child = parent;
                    let code = unsafe {
                        DNSServiceQueryRecord(
                            &mut child,
                            SHARED,
                            key.0,
                            target.as_ptr(),
                            kind,
                            INTERNET,
                            addressed,
                            ctx,
                        )
                    };
                    if let Ok(query) = handle(code, child) {
                        w.query = Some(Query {
                            subscription: query,
                            target,
                            record,
                            addresses: BTreeSet::new(),
                        })
                    }
                }
                Event::Address(id, ip, add) => {
                    if let Some(q) = watches
                        .values_mut()
                        .filter_map(|w| w.query.as_mut())
                        .find(|q| q.subscription.0.as_ptr() == id)
                    {
                        let addresses = &mut q.addresses;
                        if !add {
                            addresses.remove(&ip);
                        } else if addresses.len() < 64 {
                            addresses.insert(ip);
                        }
                    }
                }
                Event::Failed(id) => {
                    ensure!(id != browse.0.as_ptr(), "Bonjour browse ended");
                    for w in watches.values_mut() {
                        if let Some(q) = w.query.take_if(|q| q.subscription.0.as_ptr() == id) {
                            retired.push(q.subscription);
                        }
                    }
                }
            }
        }
        let peers = watches
            .values()
            .filter_map(|w| w.query.as_ref())
            .filter_map(|q| q.record.entry(&q.addresses))
            .map(|p| {
                let id = format!("{}:{}", p.host.as_deref().unwrap_or(&p.name), p.address);
                (id, p)
            })
            .collect();
        list.lock().unwrap().0 = peers;
    }
}

pub(in crate::host::network) fn nearby() -> Result<Vec<Nearby>> {
    static LIST: OnceLock<Option<Arc<Mutex<Seen>>>> = OnceLock::new();
    let list = LIST.get_or_init(|| {
        let list = Arc::new(Mutex::new(Seen::default()));
        let worker = Arc::clone(&list);
        std::thread::Builder::new()
            .name("riff-bonjour".into())
            .spawn(move || loop {
                let _ = monitor(&worker);
                worker.lock().unwrap().0.clear();
                std::thread::sleep(Duration::from_secs(2));
            })
            .ok()?;
        Some(list)
    });
    let list = list.as_ref().context("missing Bonjour browser")?;
    Ok(list.lock().unwrap().list())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn txt(fields: &[&str]) -> Vec<u8> {
        let mut bytes = Vec::new();
        for field in fields {
            bytes.push(field.len().try_into().unwrap());
            bytes.extend_from_slice(field.as_bytes());
        }
        bytes
    }
    #[test]
    fn only_a_matching_interface_address_is_advertised() {
        let key = format!("key={}", URL.encode([10u8; 32]));
        let packet = txt(&[
            "name=Office (2)",
            "v=1",
            "mode=server",
            &key,
            "ip=192.168.3.8",
        ]);
        let record = parse_txt(&packet, 48376).unwrap();
        let mut confirmed = BTreeSet::from(["192.168.3.7".parse().unwrap()]);
        assert!(record.entry(&confirmed).is_none());
        let addr = "192.168.3.8".parse().unwrap();
        confirmed.insert(addr);
        let peer = record.entry(&confirmed).unwrap();
        assert_eq!(peer.name, "Office (2)");
        assert_eq!(peer.address, SocketAddr::new(addr, 48376));
        assert!(peer.server);
        confirmed.remove(&addr);
        assert!(record.entry(&confirmed).is_none());
        assert!(parse_txt(&packet, 0).is_none());
        assert!(parse_txt(&packet[..packet.len() - 1], 48376).is_none());
    }
    #[test]
    fn invalid_or_ambiguous_hints_never_create_a_server() {
        for bad in [
            "mode=server",
            "key=bad",
            "ip=127.0.0.1",
            "ip=203.0.113.8",
            "v=2",
            "name=Another",
        ] {
            assert!(parse_txt(&txt(&["name=Office", "v=1", bad]), 3300).is_none());
        }
        let app = parse_txt(&txt(&["v=1", "name=Дом"]), 3300).unwrap();
        assert!(!app.server && app.host.is_none());
    }
}
