//! Explicit opt-in, active virtual devices only. No desktop or USB fallback.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::Duration;
use wait_timeout::ChildExt;

#[derive(Clone, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub control: bool,
}

fn run(name: &str, args: &[&str]) -> Result<Vec<u8>> {
    let mut file = tempfile::tempfile()?;
    let mut child = Command::new(name)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(file.try_clone()?)
        .spawn()?;
    if let Some(result) = child.wait_timeout(Duration::from_secs(5))? {
        ensure!(result.success(), "device operation failed")
    } else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("device timeout")
    }
    use std::io::Seek;
    file.rewind()?;
    let mut out = Vec::new();
    file.take(2_900_001).read_to_end(&mut out)?;
    ensure!(out.len() <= 2_900_000, "image exceeds preview limit");
    Ok(out)
}

fn android_list(raw: &str) -> Vec<Device> {
    raw.lines()
        .filter_map(|line| {
            let mut p = line.split_whitespace();
            let number = p.next()?.strip_prefix("emulator-")?.parse::<u16>().ok()?;
            if p.next()? != "device" {
                return None;
            }
            let tid = p
                .find_map(|s| s.strip_prefix("transport_id:"))?
                .parse::<u64>()
                .ok()?;
            Some(Device {
                id: format!("android-{tid}"),
                name: format!("Android Emulator · {number}"),
                control: true,
            })
        })
        .collect()
}
pub fn list() -> Vec<Device> {
    let mut out = run("adb", &["devices", "-l"])
        .ok()
        .map(|bytes| android_list(&String::from_utf8_lossy(&bytes)))
        .unwrap_or_default();
    if let Ok(bytes) = run("xcrun", &["simctl", "list", "devices", "booted", "--json"]) {
        if let Ok(v) = serde_json::from_slice::<Value>(&bytes) {
            for d in v["devices"]
                .as_object()
                .into_iter()
                .flat_map(|x| x.values())
                .filter_map(Value::as_array)
                .flatten()
            {
                if let (Some(key), Some(name)) = (d["udid"].as_str(), d["name"].as_str()) {
                    if d["state"] == "Booted"
                        && key.len() == 36
                        && key.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                    {
                        out.push(Device {
                            id: format!("ios-{key}"),
                            name: format!("Simulator · {name}"),
                            control: false,
                        })
                    }
                }
            }
        }
    }
    out
}
fn android_display(raw: &str) -> Result<Option<u64>> {
    let hardware: Vec<_> = raw
        .lines()
        .filter(|l| l.contains("DisplayDeviceInfo{") && l.contains("uniqueId=\"local:"))
        .collect();
    if hardware.is_empty() {
        return Ok(None);
    }
    let active: Vec<_> = hardware
        .iter()
        .filter(|l| l.contains("state ON,"))
        .collect();
    ensure!(active.len() == 1, "Cannot choose a single active display");
    let value = active[0]
        .split("uniqueId=\"local:")
        .nth(1)
        .context("display id")?
        .split('"')
        .next()
        .context("missing display id")?;
    Ok(Some(value.parse()?))
}
fn shot(dev: &Device) -> Result<(Vec<u8>, u32, u32)> {
    let data = if let Some(tid) = dev.id.strip_prefix("android-") {
        let info = run("adb", &["-t", tid, "shell", "dumpsys", "display"])?;
        if let Some(display) = android_display(&String::from_utf8_lossy(&info))? {
            run(
                "adb",
                &[
                    "-t",
                    tid,
                    "exec-out",
                    "screencap",
                    "-p",
                    "-d",
                    &display.to_string(),
                ],
            )?
        } else {
            run("adb", &["-t", tid, "exec-out", "screencap", "-p"])?
        }
    } else {
        run(
            "xcrun",
            &[
                "simctl",
                "io",
                dev.id.strip_prefix("ios-").context("unknown target")?,
                "screenshot",
                "--type=png",
                "-",
            ],
        )?
    };
    ensure!(
        data.starts_with(b"\x89PNG\r\n\x1a\n") && data.len() > 24,
        "missing image"
    );
    let w = u32::from_be_bytes(data[16..20].try_into()?);
    let h = u32::from_be_bytes(data[20..24].try_into()?);
    ensure!(
        (1..=8192).contains(&w) && (1..=8192).contains(&h),
        "invalid size"
    );
    Ok((data, w, h))
}
pub fn request(req: &Value) -> Result<Value> {
    let devices = list();
    if req["type"] == "devices" {
        return Ok(json!(devices));
    }
    let d = devices
        .iter()
        .find(|d| req["device"] == d.id)
        .context("device closed")?;
    let (data, w, h) = shot(d)?;
    if req["type"] == "frame" {
        return Ok(json!({"png":B64.encode(data),"w":w,"h":h}));
    }
    ensure!(d.control && req["type"] == "tap", "read-only simulator");
    ensure!(
        req["w"] == w && req["h"] == h,
        "display changed; refresh first"
    );
    let (x, y) = (
        req["x"].as_u64().context("missing x")?,
        req["y"].as_u64().context("missing y")?,
    );
    ensure!(x < u64::from(w) && y < u64::from(h), "tap outside image");
    let tid = d.id.strip_prefix("android-").context("not android")?;
    run(
        "adb",
        &[
            "-t",
            tid,
            "shell",
            "input",
            "tap",
            &x.to_string(),
            &y.to_string(),
        ],
    )?;
    Ok(json!(true))
}
#[test]
fn fold_display() {
    let raw="DisplayDeviceInfo{uniqueId=\"local:123\", state OFF, x}\nDisplayDeviceInfo{uniqueId=\"local:456\", state ON, x}";
    assert_eq!(android_display(raw).unwrap(), Some(456));
    assert!(android_display(&raw.replace("OFF", "ON")).is_err());
}
#[test]
fn no_usb_or_offline() {
    let v=android_list("unrelated device transport_id:5\nemulator-5554 offline transport_id:6\nemulator-5556 device product:emu transport_id:9\n");
    assert_eq!(v.len(), 1);
    assert_eq!(v[0].id, "android-9");
}
