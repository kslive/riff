//! Direct, authenticated channel. No application request is sent in handshake data.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use serde_json::{json, Value};
use snow::{Builder, HandshakeState, TransportState};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const SUITE: &str = "Noise_NK_25519_ChaChaPoly_BLAKE2s";
const PROLOGUE: &[u8] = b"cove/workspace/v1";
const CAP: usize = 4 * 1024 * 1024;
const PART: usize = 60 * 1024;
pub type Secret = [u8; 32];

pub fn random() -> Result<Secret> {
    let mut out = [0; 32];
    getrandom::fill(&mut out).map_err(|_| anyhow::anyhow!("random source unavailable"))?;
    Ok(out)
}

pub fn keypair() -> Result<snow::Keypair> {
    Ok(Builder::new(SUITE.parse()?).generate_keypair()?)
}

pub fn allowed(addr: SocketAddr) -> bool {
    match addr.ip() {
        std::net::IpAddr::V4(ip) => {
            ip.is_loopback() || ip.is_private() || matches!(ip.octets(), [100, 64..=127, _, _])
        }
        std::net::IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
    }
}

pub struct Invitation {
    pub addr: SocketAddr,
    pub pin: Secret,
    pub token: Secret,
}
impl Invitation {
    pub fn encode(&self) -> String {
        format!(
            "cove1/{}/{}/{}",
            self.addr,
            URL.encode(self.pin),
            URL.encode(self.token)
        )
    }
    pub fn parse(raw: &str) -> Result<Self> {
        ensure!(raw.len() < 220, "code too long");
        let mut parts = raw.trim().split('/');
        ensure!(parts.next() == Some("cove1"), "unsupported invitation");
        let addr: SocketAddr = parts.next().context("missing address")?.parse()?;
        ensure!(
            addr.port() != 0 && allowed(addr),
            "use LAN, Tailscale or loopback"
        );
        let decode = |field: Option<&str>| -> Result<Secret> {
            URL.decode(field.context("missing field")?)?
                .try_into()
                .map_err(|_| anyhow::anyhow!("invalid field length"))
        };
        let pin = decode(parts.next())?;
        let token = decode(parts.next())?;
        ensure!(parts.next().is_none(), "unexpected suffix");
        Ok(Self { addr, pin, token })
    }
    pub fn host_key(&self) -> String {
        URL.encode(self.pin)
    }
}

fn send(stream: &mut TcpStream, data: &[u8]) -> Result<()> {
    stream.write_all(&u16::try_from(data.len())?.to_be_bytes())?;
    stream.write_all(data)?;
    Ok(())
}
fn receive(stream: &mut TcpStream, out: &mut [u8]) -> Result<usize> {
    let mut size = [0; 2];
    stream.read_exact(&mut size)?;
    let n = u16::from_be_bytes(size) as usize;
    ensure!(n > 0 && n <= out.len(), "bad frame size");
    stream.read_exact(&mut out[..n])?;
    Ok(n)
}

pub struct Channel {
    socket: TcpStream,
    crypto: TransportState,
}
impl Channel {
    pub fn dial(inv: &Invitation) -> Result<Self> {
        let socket = TcpStream::connect_timeout(&inv.addr, Duration::from_secs(5))?;
        let handshake = Builder::new(SUITE.parse()?)
            .prologue(PROLOGUE)?
            .remote_public_key(&inv.pin)?
            .build_initiator()?;
        Self::init(socket, handshake, true)
    }
    pub fn accept(socket: TcpStream, key: &[u8]) -> Result<Self> {
        let handshake = Builder::new(SUITE.parse()?)
            .prologue(PROLOGUE)?
            .local_private_key(key)?
            .build_responder()?;
        Self::init(socket, handshake, false)
    }
    fn init(mut socket: TcpStream, mut handshake: HandshakeState, initiator: bool) -> Result<Self> {
        socket.set_nodelay(true)?;
        socket.set_read_timeout(Some(Duration::from_secs(8)))?;
        socket.set_write_timeout(Some(Duration::from_secs(8)))?;
        let mut frame = [0; 256];
        for writing in [initiator, !initiator] {
            if writing {
                let n = handshake.write_message(&[], &mut frame)?;
                send(&mut socket, &frame[..n])?;
            } else {
                let n = receive(&mut socket, &mut frame)?;
                ensure!(
                    handshake.read_message(&frame[..n], &mut [0; 256])? == 0,
                    "early data refused"
                );
            }
        }
        Ok(Self {
            socket,
            crypto: handshake.into_transport_mode()?,
        })
    }
    pub fn write(&mut self, v: &Value) -> Result<()> {
        let raw = serde_json::to_vec(v)?;
        ensure!(raw.len() <= CAP, "response too large");
        let mut frame = vec![0; PART + 17];
        let mut data = vec![0; PART + 1];
        let mut chunks = raw.chunks(PART).peekable();
        while let Some(slice) = chunks.next() {
            data[0] = u8::from(chunks.peek().is_some());
            data[1..=slice.len()].copy_from_slice(slice);
            let n = self
                .crypto
                .write_message(&data[..=slice.len()], &mut frame)?;
            send(&mut self.socket, &frame[..n])?;
        }
        Ok(())
    }
    pub fn read(&mut self, limit: usize) -> Result<Value> {
        let mut raw = Vec::new();
        let mut frame = vec![0; PART + 17];
        let mut data = vec![0; PART + 1];
        loop {
            let n = receive(&mut self.socket, &mut frame)?;
            let len = self.crypto.read_message(&frame[..n], &mut data)?;
            ensure!(
                len > 1 && len <= PART + 1 && raw.len() + len - 1 <= CAP.min(limit),
                "oversized message"
            );
            raw.extend_from_slice(&data[1..len]);
            match data[0] {
                0 => break,
                1 if len == PART + 1 => {}
                _ => bail!("invalid segment"),
            }
        }
        Ok(serde_json::from_slice(&raw)?)
    }
}

pub struct Client {
    endpoint: Invitation,
    session: String,
    pub(crate) metadata: Value,
    idle: Mutex<Vec<(Instant, Channel)>>,
}
impl Client {
    pub fn pair(raw: &str) -> Result<(Self, Value)> {
        let mut endpoint = Invitation::parse(raw)?;
        let mut link = Channel::dial(&endpoint)?;
        link.write(&json!({"invite":URL.encode(endpoint.token)}))?;
        let mut reply = link.read(32 * 1024)?;
        let session = reply["access"]
            .take()
            .as_str()
            .context("invalid or expired invite")?
            .to_owned();
        ensure!(URL.decode(&session)?.len() == 32, "invalid access");
        if let Some(fields) = reply.as_object_mut() {
            fields.remove("access");
        }
        endpoint.token.fill(0);
        reply["host"] = json!(endpoint.host_key());
        ensure!(
            reply["profiles"].is_array() && reply["name"].is_string(),
            "invalid host"
        );
        Ok((
            Self {
                endpoint,
                session,
                metadata: reply.clone(),
                idle: Default::default(),
            },
            reply,
        ))
    }
    // Only the native key store may serialize this. Never return it from the JS bridge.
    pub(crate) fn saved(&self) -> Value {
        json!({"address":self.endpoint.addr.to_string(),"host":self.endpoint.host_key(),"access":self.session,"meta":self.metadata})
    }
    pub(crate) fn restore(v: &Value) -> Result<Self> {
        let addr: SocketAddr = v["address"].as_str().context("missing address")?.parse()?;
        ensure!(addr.port() != 0 && allowed(addr), "invalid stored address");
        let pin: Secret = URL
            .decode(v["host"].as_str().context("missing public key")?)?
            .try_into()
            .map_err(|_| anyhow::anyhow!("invalid public key"))?;
        let session = v["access"].as_str().context("missing grant")?.to_owned();
        ensure!(URL.decode(&session)?.len() == 32, "invalid grant");
        let metadata = v["meta"].clone();
        ensure!(
            metadata["host"] == v["host"]
                && metadata["profiles"].is_array()
                && metadata["name"].is_string()
                && metadata.get("access").is_none(),
            "invalid stored host"
        );
        Ok(Self {
            endpoint: Invitation {
                addr,
                pin,
                token: [0; 32],
            },
            session,
            metadata,
            idle: Default::default(),
        })
    }
    fn connect(&self) -> Result<Channel> {
        #[cfg(target_os = "macos")]
        if let Some(addr) =
            crate::host::network::moved_lan(self.endpoint.addr, &self.endpoint.host_key())
        {
            let moved = Invitation {
                addr,
                pin: self.endpoint.pin,
                token: [0; 32],
            };
            if let Ok(link) = Channel::dial(&moved) {
                return Ok(link);
            }
        }
        Channel::dial(&self.endpoint)
    }
    pub fn call(&self, request: Value) -> Result<Value> {
        // A transport is checked out by a single request. Don't hold a lock
        // during I/O or replay input if a response was lost on a stale connection.
        let warm = {
            let mut active = self.idle.lock().unwrap();
            active.retain(|(at, _)| at.elapsed() < Duration::from_secs(3));
            active.pop()
        };
        let mut link = match warm {
            Some((_, c)) => c,
            None => self.connect()?,
        };
        link.write(&json!({"access":self.session,"request":request,"keep":true}))?;
        let mut msg = link.read(CAP)?;
        if msg["keep"] == true {
            let mut active = self.idle.lock().unwrap();
            if active.len() < 2 {
                active.push((Instant::now(), link))
            }
        }
        if let Some(error) = msg["error"].as_str() {
            bail!("{}", error)
        }
        Ok(msg["data"].take())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invitation_only_private_numeric() {
        let v = Invitation {
            addr: "100.64.5.1:4123".parse().unwrap(),
            pin: [9; 32],
            token: [2; 32],
        }
        .encode();
        assert!(Invitation::parse(&v).is_ok());
        for a in [
            "0.0.0.0:0",
            "example.test:123",
            "8.8.8.8:12",
            "127.0.0.1:0",
            "100.128.0.1:99",
        ] {
            assert!(Invitation::parse(&v.replace("100.64.5.1:4123", a)).is_err());
        }
        assert!(Invitation::parse(&(v + "/x")).is_err());
    }
}
