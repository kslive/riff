#[cfg(not(target_os = "android"))]
pub mod host;
pub mod wire;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
};

type Devices = Mutex<HashMap<String, Arc<wire::Client>>>;
fn dispatch(input: &str) -> Result<Value> {
    static DEVICES: OnceLock<Devices> = OnceLock::new();
    let devices = DEVICES.get_or_init(Default::default);
    let cmd: Value = serde_json::from_str(input)?;
    let host = cmd["host"].as_str().unwrap_or("");
    match cmd["op"].as_str() {
        #[cfg(not(target_os = "android"))]
        Some("peers") => Ok(json!(host::network::nearby()?)),
        #[cfg(not(target_os = "android"))]
        Some("interfaces") => Ok(json!(host::network::interfaces())),
        Some("join") => {
            let (client, meta) =
                wire::Client::pair(cmd["code"].as_str().context("missing invite")?)?;
            let key = meta["host"].as_str().context("invalid host")?.to_string();
            devices.lock().unwrap().insert(key, Arc::new(client));
            Ok(meta)
        }
        Some("call") => {
            let client = devices
                .lock()
                .unwrap()
                .get(host)
                .cloned()
                .context("not paired")?;
            client.call(cmd["request"].clone())
        }
        Some("forget") => {
            devices.lock().unwrap().remove(host);
            Ok(json!(true))
        }
        _ => bail!("unsupported request"),
    }
}
pub fn invoke(input: &str) -> String {
    match std::panic::catch_unwind(|| dispatch(input)) {
        Ok(Ok(v)) => json!({"data":v}),
        Ok(Err(e)) => json!({"error":e.to_string()}),
        Err(_) => json!({"error":"native failure"}),
    }
    .to_string()
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_char, CStr, CString};
    /// # Safety
    /// Input must be a live, NUL-terminated string for the duration of this call.
    #[no_mangle]
    pub unsafe extern "C" fn cove_call(input: *const c_char) -> *mut c_char {
        if input.is_null() {
            return std::ptr::null_mut();
        }
        let s = CStr::from_ptr(input).to_string_lossy();
        CString::new(super::invoke(&s))
            .unwrap_or_default()
            .into_raw()
    }
    /// # Safety
    /// Only pass a pointer returned by cove_call, exactly once.
    #[no_mangle]
    pub unsafe extern "C" fn cove_release(s: *mut c_char) {
        if !s.is_null() {
            drop(CString::from_raw(s))
        }
    }
}
#[cfg(target_os = "android")]
mod android {
    use jni::{
        objects::{JClass, JString},
        sys::jstring,
        JNIEnv,
    };
    #[no_mangle]
    pub extern "system" fn Java_app_cove_workspace_MainActivity_call(
        mut env: JNIEnv,
        _: JClass,
        s: JString,
    ) -> jstring {
        let Ok(text) = env.get_string(&s) else {
            return std::ptr::null_mut();
        };
        env.new_string(super::invoke(&text.to_string_lossy()))
            .map(|s| s.into_raw())
            .unwrap_or_default()
    }
}
