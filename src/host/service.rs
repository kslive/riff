//! Per-user background host. The owner socket is local-only. Discovery and
//! the network request dispatcher cannot request, inspect or renew invites.
use super::{Host, Invitation, Secret};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use zeroize::Zeroizing;

const SOCKET: &str = "riff.sock";
const TIMEOUT: Duration = Duration::from_secs(3);

fn owned(m: &fs::Metadata) -> bool {
    m.uid() == rustix::process::geteuid().as_raw() && m.mode() & 0o077 == 0
}
fn directory(dir: &Path) -> Result<()> {
    let m = dir.symlink_metadata()?;
    ensure!(
        m.is_dir() && owned(&m),
        "service state requires a private owner directory (0700)"
    );
    Ok(())
}
pub fn default_state() -> Result<PathBuf> {
    let home = std::env::var_os("HOME").context("missing HOME")?;
    Ok(PathBuf::from(home).join("Library/Application Support/Riff Server/State"))
}
fn key(state: &Path) -> Result<Zeroizing<Secret>> {
    directory(state)?;
    let path = state.join("owner.key");
    if !path.try_exists()? {
        ensure!(
            !state.join(".cove-vault/identity").try_exists()?,
            "missing original service key"
        );
        let initial = Zeroizing::new(crate::wire::random()?);
        let mut file = tempfile::NamedTempFile::new_in(state)?;
        file.write_all(initial.as_ref())?;
        file.as_file().sync_all()?;
        file.persist_noclobber(&path)?;
    }
    let mut f = fs::OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(path)?;
    let info = f.metadata()?;
    ensure!(
        info.is_file() && info.len() == 32 && info.nlink() == 1 && owned(&info),
        "invalid service key"
    );
    let mut secret = Zeroizing::new([0; 32]);
    f.read_exact(secret.as_mut())?;
    Ok(secret)
}

pub fn command(state: &Path, op: &str) -> Result<Value> {
    directory(state)?;
    let path = state.join(SOCKET);
    let meta = path
        .symlink_metadata()
        .context("Riff Server is not running")?;
    ensure!(
        meta.file_type().is_socket() && owned(&meta),
        "invalid owner socket"
    );
    let mut stream = UnixStream::connect(path)?;
    let timeout = match op {
        "myness-status" | "myness-request-access" => Duration::from_secs(20),
        _ => TIMEOUT,
    };
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    ensure!(
        !op.contains(['\n', '\r']) && op.len() < 8192,
        "invalid owner command"
    );
    writeln!(stream, "{op}")?;
    let value: Value = serde_json::from_reader(stream.take(8192))?;
    ensure!(
        value.get("error").is_none(),
        "Riff Server rejected the request"
    );
    Ok(value)
}

pub(super) struct Owner {
    socket: UnixListener,
    dynamic: bool,
}
impl Host {
    pub fn serve_service(
        mut self,
        listener: std::net::TcpListener,
        codes: &mut [Invitation],
        dynamic: bool,
    ) -> Result<()> {
        let state = self.options.state.clone();
        let tools = !self.options.profiles.is_empty();
        self.remember(*key(&state)?, codes, false, tools)?;
        // The GUI-only owner invitation created at startup is never published.
        self.registry.get_mut().unwrap().invites.clear();
        self.owner_invite = None;
        let path = state.join(SOCKET);
        // remember() above has already locked this workspace for our lifetime.
        if let Ok(meta) = path.symlink_metadata() {
            ensure!(
                meta.file_type().is_socket() && owned(&meta),
                "unsafe service control path"
            );
            fs::remove_file(&path)?;
        }
        let socket = UnixListener::bind(&path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        self.serve_inner(listener, false, Some(Owner { socket, dynamic }), None)
    }
    fn local_action(&self, op: &str) -> Result<Value> {
        Ok(match op {
            "invite" => {
                let _guard = self.maintenance.read().unwrap();
                ensure!(!*_guard, "maintenance");
                json!({"code":self.invite()?.encode(),"expires_in":180})
            }
            "status" => {
                let busy = self.busy()
                    || self
                        .updates
                        .as_ref()
                        .is_some_and(super::updates::Cache::busy);
                let keys = self.registry.lock().unwrap();
                json!({"server":"Riff","skills":super::skills::manifest(),"build":crate::ota::current(),"address":self.addr,"name":self.options.name,"busy":busy,
                    "paired":keys.grants.len(),"pending":keys.invites.iter().any(|(t,_)|t.elapsed()<Duration::from_secs(180)),
                    "profiles":self.options.discovered().profiles.iter().filter(|p|p.adapter().is_some()).count()})
            }
            "revoke" => {
                self.revoke_all()?;
                json!({"revoked":true})
            }
            "prepare_update" => json!({"ready":self.reserve_update()}),
            "power-on" | "power-off" => self.helper_permission(op == "power-on")?,
            "power-status" => self.helper.status(),
            "power-projects" => self.project_grants(),
            "power-storage" => self.helper.storage(None, &json!({"action":"inspect"}))?,
            "power-clear-work" | "power-clear-cache" | "power-clear-tools" => self.helper.storage(
                None,
                &json!({"action":"clear","kind":&op["power-clear-".len()..]}),
            )?,
            _ if op.starts_with("power-clear-outputs ") => {
                self.helper.storage(None, &json!({"action":"clear","kind":"outputs","snapshot":&op["power-clear-outputs ".len()..]}))?
            }
            _ if op.starts_with("power-project ") => {
                self.project_permission(&serde_json::from_str(&op["power-project ".len()..])?)?
            }
            "myness-status" => self.options.myness_status()?,
            "myness-request-access" => {
                let _guard = self.maintenance.read().unwrap();
                ensure!(!*_guard, "maintenance");
                self.options
                    .request_screen_access(&json!({"permission":"screenRecording"}))?
            }
            "cancel_update" => {
                self.cancel_update();
                json!({"cancelled":true})
            }
            _ => bail!("unknown command"),
        })
    }
}
impl Owner {
    pub(super) fn start(self, host: &Arc<Host>) -> Result<()> {
        if self.dynamic {
            let weak = Arc::downgrade(host);
            std::thread::Builder::new()
                .name("riff-network".into())
                .spawn(move || {
                    let mut missing = 0;
                    loop {
                        std::thread::sleep(Duration::from_secs(15));
                        let Some(server) = weak.upgrade() else { break };
                        if if_addrs::get_if_addrs()
                            .is_ok_and(|list| list.iter().any(|n| n.ip() == server.addr.ip()))
                        {
                            missing = 0;
                        } else {
                            missing += 1;
                            // launchd will select a new LAN address. Never interrupt a running task.
                            if missing >= 4 && server.reserve_update() {
                                std::process::exit(75)
                            }
                        }
                    }
                })?;
        }
        let weak = Arc::downgrade(host);
        std::thread::Builder::new()
            .name("riff-owner".into())
            .spawn(move || {
                for mut connection in self.socket.incoming().flatten() {
                    let Some(host) = weak.upgrade() else { break };
                    let _ = connection.set_read_timeout(Some(TIMEOUT));
                    let _ = connection.set_write_timeout(Some(TIMEOUT));
                    let mut op = String::new();
                    if BufReader::new((&connection).take(8192))
                        .read_line(&mut op)
                        .is_err()
                        || !op.ends_with('\n')
                    {
                        continue;
                    }
                    let value = host
                        .local_action(op.trim())
                        .unwrap_or_else(|_| json!({"error":"rejected"}));
                    if writeln!(connection, "{value}").is_err() && value["ready"] == true {
                        // The installer went away before receiving its reservation.
                        host.cancel_update();
                    }
                }
            })?;
        Ok(())
    }
}
