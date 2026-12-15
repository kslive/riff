//! Explicit desktop selection of an already trusted Mac. DNS-SD names are
//! display-only. The sole command sent over SSH is a fixed invite request.
use super::network::Nearby;
use crate::wire::{Client, Invitation};
use anyhow::{bail, ensure, Context, Result};
use serde_json::Value;
use std::io::Read;
use std::net::IpAddr;
use std::os::unix::fs::MetadataExt;
use std::process::{Command, Stdio};
use std::time::Duration;
use wait_timeout::ChildExt;
use zeroize::Zeroizing;

// Read literal aliases only (for per-host User and HostKeyAlias). Do not
// expand shell syntax, wildcard hosts, Match directives or includes here.
fn alias(config: &str, ip: IpAddr) -> Option<&str> {
    let mut name = None;
    for line in config.lines() {
        let mut fields = line
            .split('#')
            .next()?
            .split(|c: char| c.is_ascii_whitespace() || c == '=')
            .filter(|s| !s.is_empty());
        let Some(key) = fields.next() else { continue };
        if key.eq_ignore_ascii_case("host") || key.eq_ignore_ascii_case("match") {
            name = None;
            if key.eq_ignore_ascii_case("host") {
                name = fields.find(|v| {
                    v.len() <= 150
                        && !v.starts_with('-')
                        && v.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                });
            }
        } else if key.eq_ignore_ascii_case("hostname")
            && name.is_some()
            && fields.next().and_then(|v| v.parse().ok()) == Some(ip)
        {
            return name;
        }
    }
    None
}
fn destination(ip: IpAddr) -> String {
    let config = std::env::var_os("HOME")
        .map(|h| std::path::PathBuf::from(h).join(".ssh/config"))
        .and_then(|p| {
            let m = p.symlink_metadata().ok()?;
            if !m.is_file()
                || m.uid() != rustix::process::geteuid().as_raw()
                || m.mode() & 0o022 != 0
                || m.len() > 256 * 1024
            {
                return None;
            }
            std::fs::read_to_string(p).ok()
        });
    config
        .as_deref()
        .and_then(|s| alias(s, ip))
        .map(str::to_string)
        .unwrap_or_else(|| ip.to_string())
}
fn check(invite: &str, remote: &Nearby) -> Result<()> {
    let code = Invitation::parse(invite)?;
    ensure!(
        code.addr == remote.address && remote.host.as_deref() == Some(code.host_key().as_str()),
        "Адрес или ключ Мака изменился. Обнови список"
    );
    Ok(())
}
pub(crate) fn connect(remote: &Nearby) -> Result<(Client, Value)> {
    ensure!(
        remote.server && matches!(remote.address.ip(),IpAddr::V4(ip) if ip.is_private()),
        "Для этого адреса нужен код приглашения"
    );
    let ip = remote.address.ip();
    let mut child = Command::new("/usr/bin/ssh")
        .args([
            "-T",
            "-x",
            "-a",
            "-S",
            "none",
            "-oBatchMode=yes",
            "-oStrictHostKeyChecking=yes",
            "-oUpdateHostKeys=no",
            "-oConnectTimeout=5",
            "-oClearAllForwardings=yes",
            "-oPermitLocalCommand=no",
            "-oRemoteCommand=none",
            "-oProxyCommand=none",
            "-oRequestTTY=no",
        ])
        .arg(format!("-oHostName={ip}"))
        .arg(destination(ip))
        .arg(r#""$HOME/Library/Application Support/Riff Server/bin/riff-host" invite"#)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    match child.wait_timeout(Duration::from_secs(10))? {
        None => {
            let _ = child.kill();
            let _ = child.wait();
            bail!("Mac не ответил по SSH")
        }
        Some(status) => ensure!(
            status.success(),
            "Проверь доверенное подключение SSH или введи код вручную"
        ),
    }
    let mut code = Zeroizing::new(String::new());
    child
        .stdout
        .take()
        .context("missing invitation")?
        .take(256)
        .read_to_string(&mut code)?;
    check(code.trim(), remote)?;
    Client::pair(code.trim())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_literal_alias_for_this_ip() {
        let ip = "192.168.3.8".parse().unwrap();
        assert_eq!(alias("Host *\n Port 22\nHost other\n HostName 192.168.3.9\nHOST local-book\n HostName=192.168.3.8 # LAN",ip),Some("local-book"));
        for k in ["*", "-flag", "$(something)", "../item", "user@name", "a;b"] {
            assert!(alias(&format!("Host {k}\n HostName {ip}"), ip).is_none());
        }
        assert!(alias("Host ok\nMatch all\nHostName 192.168.3.8", ip).is_none());
    }
    #[test]
    fn invitation_must_match_selection() {
        let mut invite = Invitation {
            addr: "192.168.3.8:1223".parse().unwrap(),
            pin: [1; 32],
            token: [2; 32],
        };
        let row = Nearby {
            name: "Test".into(),
            address: invite.addr,
            host: Some(invite.host_key()),
            server: true,
        };
        assert!(check(&invite.encode(), &row).is_ok());
        invite.pin.fill(4);
        assert!(check(&invite.encode(), &row).is_err());
        invite.pin.fill(1);
        invite.addr.set_port(78);
        assert!(check(&invite.encode(), &row).is_err());
    }
}
