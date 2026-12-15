//! Use the same Bonjour responder as macOS rather than contending for
//! multicast port 5353 with mDNSResponder. Only the listening LAN interface
//! is eligible. The TXT record never contains an invitation or a grant.
use super::{safe_name, Engine, Result, SocketAddr, URL};
use anyhow::{ensure, Context};
use std::ffi::{c_char, c_void, CString};
use std::ptr::{null, null_mut, NonNull};

type Reply = unsafe extern "C" fn(
    *mut c_void,
    u32,
    i32,
    *const c_char,
    *const c_char,
    *const c_char,
    *mut c_void,
);

// The implementations are exported by libSystem on macOS (dns_sd.h).
extern "C" {
    fn DNSServiceRegister(
        result: *mut *mut c_void,
        flags: u32,
        interface: u32,
        name: *const c_char,
        kind: *const c_char,
        domain: *const c_char,
        hostname: *const c_char,
        port: u16,
        size: u16,
        data: *const c_void,
        callback: Option<Reply>,
        context: *mut c_void,
    ) -> i32;
    fn DNSServiceRefDeallocate(service: *mut c_void);
}

pub(super) struct Registration(NonNull<c_void>);
impl Drop for Registration {
    fn drop(&mut self) {
        // SAFETY: this value is the unique owner of the handle returned on success.
        unsafe { DNSServiceRefDeallocate(self.0.as_ptr()) }
    }
}
pub(super) fn advertise(
    addr: SocketAddr,
    name: &str,
    key: &[u8],
    server: bool,
) -> Result<Registration> {
    let index = if_addrs::get_if_addrs()?
        .into_iter()
        .find(|i| i.ip() == addr.ip())
        .and_then(|i| i.index)
        .filter(|i| *i != 0)
        .context("missing Bonjour interface")?;
    let instance = CString::new(format!("Riff-{}", URL.encode(&key[..key.len().min(9)])))?;
    let mut label = safe_name(name);
    if label.is_empty() {
        label = "Mac".into()
    }
    let mut data = vec![];
    for txt in [
        "v=1".to_string(),
        format!("name={label}"),
        format!("key={}", URL.encode(key)),
        format!("mode={}", if server { "server" } else { "app" }),
        format!("ip={}", addr.ip()),
    ] {
        data.push(txt.len().try_into()?);
        data.extend_from_slice(txt.as_bytes());
    }
    let size = data.len().try_into()?;
    let mut reference = null_mut();
    // SAFETY: lengths are checked, parameters are copied before the call
    // returns. No context or callback is installed. A live registration
    // belongs to the local listener and ends with it.
    let code = unsafe {
        DNSServiceRegister(
            &mut reference,
            0,
            index,
            instance.as_ptr(),
            c"_cove._tcp".as_ptr(),
            c"local.".as_ptr(),
            null(),
            addr.port().to_be(),
            size,
            data.as_ptr().cast(),
            None,
            null_mut(),
        )
    };
    ensure!(code == 0, "Bonjour registration failed ({code})");
    Ok(Registration(
        NonNull::new(reference).context("missing Bonjour registration")?,
    ))
}
pub(super) mod browse;
