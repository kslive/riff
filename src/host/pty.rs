use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

const HISTORY: usize = 512 * 1024;
#[derive(Default)]
struct Log {
    head: u64,
    bytes: VecDeque<u8>,
    closed: bool,
}
impl Log {
    fn push(&mut self, chunk: &[u8]) {
        self.bytes.extend(chunk);
        let excess = self.bytes.len().saturating_sub(HISTORY);
        self.bytes.drain(..excess);
        self.head += excess as u64;
    }
    fn after(&self, cursor: u64) -> Value {
        let offset = cursor.saturating_sub(self.head) as usize;
        let lost = cursor < self.head || offset > self.bytes.len();
        let start = if lost { 0 } else { offset };
        let bytes: Vec<_> = self
            .bytes
            .iter()
            .skip(start)
            .take(100 * 1024)
            .copied()
            .collect();
        json!({"output":B64.encode(&bytes),"cursor":self.head+(start+bytes.len()) as u64,"gap":lost,"closed":self.closed&&start+bytes.len()==self.bytes.len()})
    }
}

pub struct Terminal {
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    sink: Box<dyn Write + Send>,
    log: Arc<Mutex<Log>>,
    last_input: u64,
    size: PtySize,
    foreground: Option<(i32, String, u64)>,
}
fn size(req: &Value) -> PtySize {
    PtySize {
        rows: req["rows"].as_u64().unwrap_or(24).clamp(4, 240) as u16,
        cols: req["cols"].as_u64().unwrap_or(80).clamp(10, 480) as u16,
        pixel_width: 0,
        pixel_height: 0,
    }
}
impl Terminal {
    pub fn open(
        path: &Path,
        req: &Value,
        command: &[String],
        run: &str,
        root: &Path,
        on_exit: Option<Box<dyn FnOnce() + Send>>,
    ) -> Result<Self> {
        let size = size(req);
        let pair = native_pty_system().openpty(size)?;
        let mut cmd = CommandBuilder::new(command.first().context("missing command")?);
        for arg in &command[1..] {
            cmd.arg(arg)
        }
        cmd.cwd(path);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COVE_RUN", run);
        cmd.env("COVE_PROJECT", path);
        cmd.env("COVE_STATE", root);
        cmd.env("COVE_CLI", std::env::current_exe()?);
        cmd.env("COVE_TOOLS", "progress, tasks, myness, macs_list");
        cmd.env("COVE_MACS_COMMAND", "\"$COVE_CLI\" peers");
        // A host can itself be started from a chat. Never forward its session binding.
        for (k, _) in std::env::vars_os() {
            let name = k.to_string_lossy();
            if name.starts_with("ORCA_")
                || name.starts_with("COVE_INVITE")
                || name == "COVE_CONTROL"
            {
                cmd.env_remove(k)
            }
        }
        let mut reader = pair.master.try_clone_reader()?;
        let sink = pair.master.take_writer()?;
        let child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);
        let log = Arc::new(Mutex::new(Log::default()));
        let output = log.clone();
        std::thread::spawn(move || {
            let mut buf = [0; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                output.lock().unwrap().push(&buf[..n])
            }
            if let Some(finish) = on_exit {
                finish();
            }
            output.lock().unwrap().closed = true;
        });
        Ok(Self {
            master: pair.master,
            child,
            sink,
            log,
            last_input: 0,
            foreground: None,
            size,
        })
    }
    pub fn closed(&self) -> bool {
        self.log.lock().unwrap().closed
    }
    // Never accept a process ID from a client. Inspect the terminal we already
    // own and expire the UI control whenever its foreground job changes.
    fn inspect(&mut self, req: &Value) -> Result<Value> {
        let closed = self.closed();
        let direct =
            req["profile"] != "shell" || req["offer"].as_str().is_some_and(|s| !s.is_empty());
        #[cfg(unix)]
        let group = self
            .master
            .process_group_leader()
            .filter(|pid| !closed && (direct || self.child.process_id() != Some(*pid as u32)));
        #[cfg(not(unix))]
        let group = None::<i32>;
        if self.foreground.as_ref().map(|f| f.0) != group {
            self.foreground = if let Some(pid) = group {
                Some((
                    pid,
                    format!(
                        "{:032x}",
                        u128::from_le_bytes(crate::wire::random()?[..16].try_into()?)
                    ),
                    super::usage::now(),
                ))
            } else {
                None
            };
        }
        if let Some(key) = req.get("interrupt") {
            ensure!(
                self.foreground.as_ref().is_some_and(|job| key == &job.1),
                "Команда уже завершилась"
            );
            // Equivalent to Ctrl-C in this PTY. Do not close the shell, terminate
            // the conversation or signal any unrelated system process.
            self.sink.write_all(&[3])?;
            self.sink.flush()?;
        }
        Ok(
            json!({"closed":closed,"job":self.foreground.as_ref().map(|(_,key,started)|json!({"key":key,"started":started}))}),
        )
    }
    pub fn exchange(&mut self, req: &Value) -> Result<Value> {
        if req["inspect"] == true || req.get("interrupt").is_some() {
            return self.inspect(req);
        }
        let next = size(req);
        if self.size.cols != next.cols || self.size.rows != next.rows {
            self.master.resize(next)?;
            self.size = next
        }
        if let Some(input) = req["input"].as_str().filter(|v| !v.is_empty()) {
            ensure!(input.len() <= 16 * 1024, "paste too large");
            let seq = req["seq"].as_u64().context("input number required")?;
            if seq > self.last_input {
                ensure!(seq == self.last_input + 1, "unexpected input number");
                // Fence first. On an uncertain partial write the client must inspect before sending more.
                self.last_input = seq;
                self.sink.write_all(input.as_bytes())?;
                self.sink.flush()?;
            }
        }
        let mut out = self
            .log
            .lock()
            .unwrap()
            .after(req["cursor"].as_u64().unwrap_or(0));
        out["ack"] = json!(self.last_input);
        out["job"] = self.inspect(req)?["job"].take();
        Ok(out)
    }
}
impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.try_wait();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gaps_are_explicit() {
        let mut l = Log::default();
        l.push(&vec![4; HISTORY]);
        l.push(b"tail");
        assert_eq!(l.after(0)["gap"], true);
        assert_eq!(l.after(HISTORY as u64)["output"], B64.encode("tail"));
        assert_eq!(l.after(HISTORY as u64 + 4)["output"], "");
    }
    #[test]
    fn duplicate_input_is_fenced() {
        let tmp = tempfile::tempdir().unwrap();
        let mut t = Terminal::open(
            tmp.path(),
            &json!({}),
            &["/bin/cat".into()],
            "sample",
            tmp.path(),
            None,
        )
        .unwrap();
        let req = json!({"input":"cove-probe\r","seq":1});
        t.exchange(&req).unwrap();
        t.exchange(&req).unwrap();
        let mut out = String::new();
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(10));
            out = String::from_utf8_lossy(
                &B64.decode(t.exchange(&json!({})).unwrap()["output"].as_str().unwrap())
                    .unwrap(),
            )
            .into_owned();
            if out.matches("cove-probe").count() >= 2 {
                break;
            }
        }
        assert_eq!(out.matches("cove-probe").count(), 2); // tty echo, then cat
        assert!(t.exchange(&json!({"input":"gap","seq":3})).is_err())
    }
}
