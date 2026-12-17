#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod host;
pub mod ota;
pub mod wire;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
};

type Devices = Mutex<HashMap<String, Arc<wire::Client>>>;
fn clients() -> &'static Devices {
    static DEVICES: OnceLock<Devices> = OnceLock::new();
    DEVICES.get_or_init(Default::default)
}
fn save_native() -> String {
    let list = clients()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .map(|client| client.saved())
        .collect::<Vec<_>>();
    json!({"v":1,"clients":list}).to_string()
}
fn load_native(text: &str) -> Result<()> {
    anyhow::ensure!(text.len() < 1_048_576, "saved data too large");
    let v: Value = serde_json::from_str(text)?;
    let list = v["clients"].as_array().context("invalid data")?;
    anyhow::ensure!(v["v"] == 1 && list.len() <= 64, "unknown data");
    let mut parsed = HashMap::new();
    for record in list {
        let c = wire::Client::restore(record)?;
        parsed.insert(
            c.metadata["host"]
                .as_str()
                .context("missing host")?
                .to_string(),
            Arc::new(c),
        );
    }
    let mut store = clients().lock().unwrap_or_else(|e| e.into_inner());
    if store.is_empty() {
        *store = parsed;
    }
    Ok(())
}
fn dispatch(input: &str) -> Result<Value> {
    let devices = clients();
    let cmd: Value = serde_json::from_str(input)?;
    let host = cmd["host"].as_str().unwrap_or("");
    match cmd["op"].as_str() {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        Some("peers") => Ok(json!(host::network::nearby()?)),
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        Some("interfaces") => Ok(json!(host::network::interfaces())),
        Some("hosts") => {
            let mut list = devices
                .lock()
                .unwrap()
                .values()
                .map(|c| c.metadata.clone())
                .collect::<Vec<_>>();
            list.sort_by(|a, b| {
                a["name"]
                    .as_str()
                    .cmp(&b["name"].as_str())
                    .then(a["host"].as_str().cmp(&b["host"].as_str()))
            });
            Ok(Value::Array(list))
        }
        #[cfg(target_os = "macos")]
        Some("join_server") => {
            let selected = host::network::nearby()?
                .into_iter()
                .find(|p| {
                    p.server
                        && p.host.as_deref() == Some(host)
                        && cmd["address"] == p.address.to_string()
                })
                .context("Mac больше не виден в сети")?;
            anyhow::ensure!(
                !devices.lock().unwrap().contains_key(host),
                "Mac уже подключён"
            );
            let (client, meta) = host::service_pair::connect(&selected)?;
            devices
                .lock()
                .unwrap()
                .insert(host.to_string(), Arc::new(client));
            Ok(meta)
        }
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

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple {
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
    /// Pass two NUL-terminated inputs. Only the native shell supplies the directory.
    #[no_mangle]
    pub unsafe extern "C" fn cove_update_native(
        request: *const c_char,
        storage: *const c_char,
    ) -> *mut c_char {
        if request.is_null() || storage.is_null() {
            return std::ptr::null_mut();
        }
        let s = super::ota::native(
            &CStr::from_ptr(request).to_string_lossy(),
            &CStr::from_ptr(storage).to_string_lossy(),
        );
        CString::new(s).unwrap_or_default().into_raw()
    }
    #[no_mangle]
    pub extern "C" fn cove_save_native() -> *mut c_char {
        CString::new(super::save_native())
            .unwrap_or_default()
            .into_raw()
    }
    /// # Safety
    /// Pass a valid NUL-terminated string obtained from the OS key store.
    #[no_mangle]
    pub unsafe extern "C" fn cove_load_native(input: *const c_char) -> bool {
        if input.is_null() {
            return false;
        }
        super::load_native(&CStr::from_ptr(input).to_string_lossy()).is_ok()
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
    // Only DNS-SD from the native client can suggest a different LAN address.
    // The Rust transport still authenticates the originally paired Mac.
    #[no_mangle]
    pub extern "system" fn Java_app_cove_workspace_Nearby_address(
        mut env: JNIEnv,
        _: JClass,
        key: JString,
        endpoint: JString,
    ) {
        let Ok(host) = env.get_string(&key).map(String::from) else {
            return;
        };
        let Ok(addr) = env.get_string(&endpoint).map(String::from) else {
            return;
        };
        let client = super::clients()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&host)
            .cloned();
        if let Some(client) = client {
            client.discovered(addr.parse().ok());
        }
    }
    #[no_mangle]
    pub extern "system" fn Java_app_cove_workspace_MainActivity_updateNative(
        mut env: JNIEnv,
        _: JClass,
        s: JString,
        storage: JString,
    ) -> jstring {
        let Ok(cmd) = env.get_string(&s) else {
            return std::ptr::null_mut();
        };
        let Ok(path) = env.get_string(&storage) else {
            return std::ptr::null_mut();
        };
        env.new_string(super::ota::native(
            &cmd.to_string_lossy(),
            &path.to_string_lossy(),
        ))
        .map(|r| r.into_raw())
        .unwrap_or_default()
    }
    #[no_mangle]
    pub extern "system" fn Java_app_cove_workspace_MainActivity_saveNative(
        env: JNIEnv,
        _: JClass,
    ) -> jstring {
        env.new_string(super::save_native())
            .map(|s| s.into_raw())
            .unwrap_or_default()
    }
    #[no_mangle]
    pub extern "system" fn Java_app_cove_workspace_MainActivity_loadNative(
        mut env: JNIEnv,
        _: JClass,
        s: JString,
    ) -> jni::sys::jboolean {
        let Ok(input) = env.get_string(&s) else {
            return 0;
        };
        u8::from(super::load_native(&input.to_string_lossy()).is_ok())
    }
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
#[test]
fn no_private_storage_via_webview() {
    for method in [
        "save",
        "load",
        "backup",
        "saveNative",
        "loadNative",
        "access",
        "ota_prepare",
        "updateNative",
    ] {
        assert!(dispatch(&json!({"op":method}).to_string()).is_err());
    }
}
