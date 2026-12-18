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
    pub detail: String,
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
    file.take(16_000_001).read_to_end(&mut out)?;
    ensure!(out.len() <= 16_000_000, "capture too large");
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
                name: format!("Android {number}"),
                detail: format!("Android · {number}"),
                control: true,
            })
        })
        .collect()
}
fn emulators() -> Result<Vec<Device>> {
    let bytes = run("adb", &["devices", "-l"])?;
    let raw = String::from_utf8_lossy(&bytes);
    ensure!(raw.contains("List of devices attached"), "invalid adb list");
    Ok(android_list(&raw))
}
fn simulators() -> Result<Vec<Device>> {
    let mut out = Vec::new();
    let bytes = run("xcrun", &["simctl", "list", "devices", "booted", "--json"])?;
    let v: Value = serde_json::from_slice(&bytes)?;
    for d in v["devices"]
        .as_object()
        .context("invalid simctl list")?
        .values()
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
                    name: name.into(),
                    detail: format!("iOS · {}", &key[..6]),
                    control: false,
                })
            }
        }
    }
    Ok(out)
}

// Counts are all a chat needs to distinguish an empty picker from a missing
// tool. Keep serial numbers, display names, window titles and frames out.
pub(super) fn status() -> Value {
    fn summary(devices: Result<Vec<Device>>, control: bool) -> Value {
        json!({"available":devices.is_ok(), "active":devices.ok().map(|d| d.len()), "control":control})
    }
    std::thread::scope(|scope| {
        let ios = scope.spawn(simulators);
        let android = emulators();
        json!({"ios":summary(ios.join().unwrap(), false), "android":summary(android, true)})
    })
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
fn shot(dev: &Device) -> Result<(Vec<u8>, u32, u32, String)> {
    let mut screen = dev.id.clone();
    let data = if let Some(tid) = dev.id.strip_prefix("android-") {
        let info = run("adb", &["-t", tid, "shell", "dumpsys", "display"])?;
        if let Some(display) = android_display(&String::from_utf8_lossy(&info))? {
            screen.push_str(&format!("-{display}"));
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
        (1..=8192).contains(&w) && (1..=8192).contains(&h) && w * h <= 20_000_000,
        "invalid size"
    );
    Ok((data, w, h, screen))
}
fn preview(data: Vec<u8>, w: u32, h: u32, screen: &str, req: &Value) -> Result<Value> {
    use std::hash::{Hash, Hasher};
    let edge = req["edge"].as_u64().unwrap_or(1600).clamp(480, 2048) as u32;
    let mut stamp = std::hash::DefaultHasher::new();
    (&data, screen, edge).hash(&mut stamp);
    let stamp = format!("{:x}", stamp.finish());
    if req["stamp"] == stamp {
        return Ok(json!({"unchanged":true,"stamp":stamp}));
    }
    if w.max(h) <= edge && data.len() < 2_700_000 {
        return Ok(json!({"png":B64.encode(data),"w":w,"h":h,"screen":screen,"stamp":stamp}));
    }
    let img = image::load_from_memory_with_format(&data, image::ImageFormat::Png)?;
    let scaled = img.thumbnail(edge, edge).to_rgb8();
    let mut bytes = Vec::new();
    jpeg_encoder::Encoder::new(&mut bytes, 82).encode(
        scaled.as_raw(),
        scaled.width() as u16,
        scaled.height() as u16,
        jpeg_encoder::ColorType::Rgb,
    )?;
    ensure!(bytes.len() < 2_900_000, "reduce preview size");
    Ok(json!({"jpeg":B64.encode(bytes),"w":w,"h":h,"screen":screen,"stamp":stamp}))
}
fn gesture(req: &Value, w: u32, h: u32, screen: &str) -> Result<Vec<String>> {
    ensure!(
        req["w"] == w && req["h"] == h && req["screen"] == screen,
        "display changed; refresh first"
    );
    let point = |x: &str, y: &str| -> Result<[String; 2]> {
        let x = req[x].as_u64().context("missing x")?;
        let y = req[y].as_u64().context("missing y")?;
        ensure!(
            x < u64::from(w) && y < u64::from(h),
            "coordinate outside image"
        );
        Ok([x.to_string(), y.to_string()])
    };
    let [x, y] = point("x", "y")?;
    if req["type"] == "tap" {
        return Ok(vec!["tap".into(), x, y]);
    }
    ensure!(req["type"] == "swipe", "unsupported input");
    let [end_x, end_y] = point("endX", "endY")?;
    let ms = req["ms"]
        .as_u64()
        .filter(|n| (40..=2000).contains(n))
        .context("invalid gesture duration")?;
    Ok(vec!["swipe".into(), x, y, end_x, end_y, ms.to_string()])
}
pub fn request(req: &Value) -> Result<Value> {
    if req["type"] == "devices" {
        let mut list = emulators().unwrap_or_default();
        for device in list.iter_mut().take(16) {
            if let Some(tid) = device.id.strip_prefix("android-") {
                if let Ok(value) = run(
                    "adb",
                    &["-t", tid, "shell", "getprop", "ro.boot.qemu.avd_name"],
                ) {
                    let name = String::from_utf8_lossy(&value);
                    let name = name.trim();
                    if !name.is_empty() && name.len() <= 96 && !name.chars().any(|c| c.is_control())
                    {
                        device.name = name.replace('_', " ");
                    }
                }
            }
        }
        list.extend(simulators().unwrap_or_default());
        return Ok(json!(list));
    }
    let key = req["device"].as_str().context("no device selected")?;
    let list = if key.starts_with("android-") {
        emulators()?
    } else {
        simulators()?
    };
    let d = list.iter().find(|d| d.id == key).context("device closed")?;
    let (data, w, h, screen) = shot(d)?;
    if req["type"] == "frame" {
        return preview(data, w, h, &screen, req);
    }
    ensure!(d.control, "read-only simulator");
    let tid = d.id.strip_prefix("android-").context("not android")?;
    let command = gesture(req, w, h, &screen)?;
    let mut args = vec!["-t", tid, "shell", "input"];
    args.extend(command.iter().map(String::as_str));
    run("adb", &args)?;
    Ok(json!(true))
}
#[test]
fn validate_android_gestures() {
    let req = json!({"type":"swipe","w":1080,"h":2092,"screen":"a","x":780,"y":1932,"endX":658,"endY":312,"ms":260});
    assert_eq!(
        gesture(&req, 1080, 2092, "a").unwrap(),
        ["swipe", "780", "1932", "658", "312", "260"]
    );
    assert!(gesture(&req, 2092, 1080, "a").is_err());
    assert!(gesture(&req, 1080, 2092, "b").is_err());
    for (key, invalid) in [("endX", 1080), ("ms", 2001), ("endY", -1)] {
        let mut altered = req.clone();
        altered[key] = json!(invalid);
        assert!(gesture(&altered, 1080, 2092, "a").is_err())
    }
}
#[test]
fn only_encode_changed_frames() {
    use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder};
    let mut data = Vec::new();
    PngEncoder::new(&mut data)
        .write_image(&vec![128; 600 * 400 * 3], 600, 400, ExtendedColorType::Rgb8)
        .unwrap();
    let picture = preview(data.clone(), 600, 400, "a", &json!({"edge":480})).unwrap();
    let jpg = B64.decode(picture["jpeg"].as_str().unwrap()).unwrap();
    assert!(jpg.starts_with(&[255, 216]));
    assert_eq!(picture["w"], 600);
    let same = preview(
        data.clone(),
        600,
        400,
        "a",
        &json!({"stamp":picture["stamp"],"edge":480}),
    )
    .unwrap();
    assert_eq!(same["unchanged"], true);
    let large = preview(
        data,
        600,
        400,
        "a",
        &json!({"stamp":picture["stamp"],"edge":1200}),
    )
    .unwrap();
    assert!(large["png"].is_string());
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
// One inexpensive catalog per host. A phone and a tablet requesting the normal
// workspace snapshot cannot start two parallel adb/simctl scans.
#[derive(Clone, Default)]
pub struct Catalog(std::sync::Arc<std::sync::Mutex<Scan>>);
#[derive(Default)]
struct Scan {
    result: Option<Value>,
    last: Option<std::time::Instant>,
    running: bool,
}
impl Catalog {
    pub fn read(&self, refresh: bool) -> Option<Value> {
        let mut scan = self.0.lock().unwrap();
        let delay = if refresh {
            Duration::from_secs(1)
        } else {
            Duration::from_secs(6)
        };
        if !scan.running && scan.last.is_none_or(|t| t.elapsed() >= delay) {
            scan.running = true;
            let receiver = self.clone();
            std::thread::spawn(move || {
                let result = request(&json!({"type":"devices"})).unwrap_or_else(|_| json!([]));
                let mut next = receiver.0.lock().unwrap();
                next.result = Some(result);
                next.last = Some(std::time::Instant::now());
                next.running = false;
            });
        }
        scan.result.clone()
    }
}
