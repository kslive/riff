//! Optional macOS screen and app picker. One private service for the host,
//! one chosen source per client. Normal snapshot polling never captures frames.
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{hash_map::DefaultHasher, HashMap};
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

struct Pipe {
    child: Child,
    input: ChildStdin,
    response: mpsc::Receiver<Vec<u8>>,
}
impl Drop for Pipe {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Pipe {
    fn start(path: &Path) -> Result<Self> {
        let mut child = Command::new(path)
            .arg("--surface-service")
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let input = child.stdin.take().context("missing service pipe")?;
        let mut reader = BufReader::new(child.stdout.take().context("missing service pipe")?);
        let (send, response) = mpsc::sync_channel(1);
        std::thread::spawn(move || loop {
            let mut line = Vec::new();
            if reader
                .by_ref()
                .take(3_200_000)
                .read_until(b'\n', &mut line)
                .is_err()
                || line.last() != Some(&b'\n')
                || send.send(line).is_err()
            {
                break;
            }
        });
        Ok(Self {
            child,
            input,
            response,
        })
    }
    fn exchange(&mut self, req: Value) -> Result<Value> {
        let encoded = serde_json::to_vec(&req)?;
        ensure!(encoded.len() < 8192, "surface parameters too large");
        self.input.write_all(&encoded)?;
        self.input.write_all(b"\n")?;
        self.input.flush()?;
        let raw = self
            .response
            .recv_timeout(Duration::from_secs(8))
            .context("surface service unavailable")?;
        let response: Value = serde_json::from_slice(&raw)?;
        ensure!(response.is_object(), "invalid surface response");
        Ok(response)
    }
}
#[derive(Default)]
struct State {
    pipe: Option<Pipe>,
    catalog: Value,
    last: Option<Instant>,
    chosen: HashMap<String, String>,
}
pub struct Desktop {
    path: PathBuf,
    state: Mutex<State>,
}
impl super::Options {
    fn screen_access(&self, request: bool) -> Value {
        let Some(desktop) = self.desktop.as_deref().filter(|_| self.devices) else {
            return json!({"enabled":false,"screenRecording":"disabled"});
        };
        let state = desktop.access(request).unwrap_or("unavailable");
        json!({"enabled":true, "source":desktop.source(), "screenRecording":state})
    }

    pub(super) fn myness_status(&self) -> Result<Value> {
        let name = super::Preferences::load(self)?.name(self).to_owned();
        let desktop = self.screen_access(false);
        Ok(json!({
            "mac":name, "desktop":desktop, "devicesEnabled":self.devices,
            "simulators":self.devices.then(super::devices::status),
            "note":"Screen Recording is only for Mac windows and displays. Use myness_open for a running simulator. No Accessibility permission is required. A null count means the tool is unavailable."
        }))
    }

    pub(super) fn request_screen_access(&self, req: &Value) -> Result<Value> {
        ensure!(
            req["permission"] == "screenRecording",
            "only Screen Recording can be requested"
        );
        let name = super::Preferences::load(self)?.name(self).to_owned();
        Ok(json!({"mac":name, "desktop":self.screen_access(true),
            "note":"Only the user can approve on this Mac. Verify with myness_status. No screen or device was opened."}))
    }
}
fn named(row: &Value, id: &str) -> bool {
    row.as_array()
        .is_some_and(|items| items.iter().any(|r| r["id"] == id))
}
impl Desktop {
    pub fn bundled() -> Result<Self> {
        let bin = std::env::current_exe()?;
        ensure!(
            cfg!(target_os = "macos")
                && bin.file_name().is_some_and(|n| n == "riff-host")
                && bin.ends_with("Contents/MacOS/riff-host"),
            "desktop sharing requires Riff.app"
        );
        let path = bin.with_file_name("Riff");
        ensure!(
            path.is_file() && !path.is_symlink(),
            "missing Riff executable"
        );
        Ok(Self {
            path,
            state: Default::default(),
        })
    }
    pub(super) fn service() -> Result<Self> {
        use std::os::unix::fs::MetadataExt;
        let bin = std::env::current_exe()?;
        ensure!(
            cfg!(target_os = "macos") && bin.file_name().is_some_and(|n| n == "riff-host"),
            "invalid server executable"
        );
        let path = bin.with_file_name("riff-surfaces");
        let m = path.symlink_metadata()?;
        ensure!(
            m.is_file()
                && m.uid() == rustix::process::geteuid().as_raw()
                && m.mode() & 0o022 == 0
                && m.mode() & 0o100 != 0,
            "invalid server helper"
        );
        Ok(Self {
            path,
            state: Default::default(),
        })
    }
    fn call(&self, s: &mut State, req: Value) -> Result<Value> {
        if s.pipe.is_none() {
            s.pipe = Some(Pipe::start(&self.path)?)
        }
        let result = s.pipe.as_mut().unwrap().exchange(req);
        if result.is_err() {
            s.pipe = None;
            s.last = None;
            s.catalog = Value::Null;
            s.chosen.clear();
        }
        let reply = result?;
        if let Some(e) = reply["error"].as_str() {
            if e == "capture permission" {
                bail!("capture permission")
            }
            bail!("source unavailable")
        }
        Ok(reply)
    }
    fn source(&self) -> &'static str {
        if self.path.file_name().is_some_and(|p| p == "riff-surfaces") {
            // macOS attributes the capture helper to the responsible launchd job.
            "riff-host"
        } else {
            "Riff"
        }
    }
    // Permission checks share the capture process with the current viewer.
    // They never scan apps, pick a source or return a frame to an agent.
    fn access(&self, request: bool) -> Result<&'static str> {
        let mut s = self.state.lock().unwrap();
        let reply = self.call(&mut s, json!({"type":"access","request":request}))?;
        let state = match reply["screenAccess"].as_str() {
            Some("granted") => "granted",
            Some("notGranted") => "notGranted",
            Some("requesting") => "requesting",
            Some("needsSettings") => "needsSettings",
            Some("settingsOpened") => "settingsOpened",
            _ => bail!("invalid screen access response"),
        };
        if request || s.catalog["screenAccess"] != state {
            s.last = None;
        }
        Ok(state)
    }
    fn scan(&self, s: &mut State, force: bool) -> Result<()> {
        if s.last
            .is_some_and(|t| t.elapsed() < Duration::from_secs(if force { 1 } else { 10 }))
        {
            return Ok(());
        }
        let mut row = self.call(s, json!({"type":"scan","force":force}))?;
        ensure!(
            row["apps"].is_array() && row["screens"].is_array(),
            "invalid source list"
        );
        row["source"] = json!(self.source());
        let mut digest = DefaultHasher::new();
        row.hash(&mut digest);
        row["version"] = json!(format!("{:016x}", digest.finish()));
        s.catalog = row;
        s.last = Some(Instant::now());
        Ok(())
    }
    pub fn snapshot(&self, req: &Value) -> Value {
        // Do not enumerate private windows for ordinary conversations.
        if req["surfaces"] != true {
            return json!({"available":true});
        }
        let mut s = self.state.lock().unwrap();
        if self.scan(&mut s, req["scan"] == true).is_err() {
            return json!({"unavailable":true});
        }
        if s.catalog["version"] == req["desktopVersion"] {
            return json!({"version":s.catalog["version"]});
        }
        s.catalog.clone()
    }
    pub fn release(&self, device: &str) {
        self.state
            .lock()
            .unwrap()
            .chosen
            .retain(|d, _| d != device && !d.starts_with(&format!("{device}.")))
    }
    pub fn request(&self, device: &str, req: &Value) -> Result<Value> {
        let mut s = self.state.lock().unwrap();
        if req["type"] == "surface_frame" {
            let id = req["device"].as_str().context("missing screen")?;
            ensure!(
                s.chosen.get(device).is_some_and(|v| v == id),
                "select a screen first"
            );
            let edge = req["edge"].as_u64().unwrap_or(1024).clamp(480, 2048);
            let stamp = req["stamp"].as_str().filter(|v| v.len() <= 64);
            return self.call(
                &mut s,
                json!({"type":"frame","id":id,"edge":edge,"stamp":stamp}),
            );
        }
        let id = req["id"]
            .as_str()
            .filter(|id| !id.is_empty() && id.len() <= 96)
            .context("invalid source")?;
        let kind = req["kind"].as_str().context("missing source type")?;
        ensure!(
            match kind {
                "application" => named(&s.catalog["apps"], id),
                "display" => named(&s.catalog["screens"], id),
                "window" => s.catalog["apps"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|r| named(&r["windows"], id))),
                _ => false,
            },
            "unknown source"
        );
        s.chosen.remove(device);
        let row = self.call(&mut s, json!({"type":"open","id":id,"kind":kind}))?;
        if let Some(selected) = row["id"].as_str() {
            ensure!(
                if kind == "application" {
                    selected.starts_with('w')
                } else {
                    selected == id
                },
                "unexpected source"
            );
            s.chosen.insert(device.into(), selected.into());
        } else {
            s.last = None
        }
        Ok(row)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    #[test]
    fn only_selected_device_can_request_a_frame() {
        let base = tempfile::tempdir().unwrap();
        let path = base.path().join("Riff");
        std::fs::write(&path,r#"#!/bin/sh
while read -r line;do
case "$line" in
 *scan*) echo '{"apps":[{"id":"a1","name":"Example","windows":[{"id":"w1"}]}],"screens":[{"id":"d1"}],"capture":true}' ;;
 *open*) echo '{"id":"w1","name":"Window"}' ;;
 *frame*) echo '{"stamp":"xyz","w":160,"h":90,"jpeg":"AQ=="}' ;;
esac
done
"#).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let svc = Desktop {
            path,
            state: Default::default(),
        };
        assert_eq!(svc.snapshot(&json!({})), json!({"available":true}));
        assert!(svc.state.lock().unwrap().pipe.is_none());
        let list = svc.snapshot(&json!({"surfaces":true}));
        assert_eq!(list["apps"][0]["id"], "a1");
        assert!(
            svc.snapshot(&json!({"surfaces":true,"desktopVersion":list["version"]}))["apps"]
                .is_null()
        );
        let shot = json!({"type":"surface_frame","device":"w1"});
        assert!(svc.request("a.b", &shot).is_err());
        assert!(svc
            .request(
                "a.b",
                &json!({"type":"open_surface","id":"/Applications/X","kind":"application"})
            )
            .is_err());
        svc.request(
            "a.b",
            &json!({"type":"open_surface","id":"a1","kind":"application"}),
        )
        .unwrap();
        assert_eq!(svc.request("a.b", &shot).unwrap()["stamp"], "xyz");
        assert!(svc.request("a.c", &shot).is_err());
        svc.release("a");
        assert!(svc.request("a.b", &shot).is_err());
    }
}
