//! Release trust lives in each application. The selected Mac only transports
//! signed, bounded files. No URI, destination or executable is supplied by JS.
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{File, OpenOptions};
use std::io::{BufReader, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod publisher;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use publisher::{command, serve, Inbox, Sender};
const MAX: u64 = 160 * 1024 * 1024;
const CHUNK: u64 = 384 * 1024;
const DOMAIN: &[u8] = b"Cove signed application update v1\0";
const BUNDLE: &str = "app.cove.workspace";
pub const ANDROID: &str = "android-arm64";
pub const MAC: &str = "macos-arm64";
pub fn current() -> u32 {
    option_env!("COVE_BUILD")
        .unwrap_or("1")
        .parse()
        .unwrap_or(1)
}
fn version() -> &'static str {
    option_env!("COVE_VERSION").unwrap_or("0.1.0-preview")
}
fn target() -> &'static str {
    if cfg!(target_os = "android") {
        ANDROID
    } else {
        MAC
    }
}
fn channel() -> &'static str {
    option_env!("COVE_CHANNEL").unwrap_or("preview")
}
fn asset(target: &str) -> Result<&'static str> {
    match target {
        ANDROID => Ok("Cove-arm64.apk"),
        MAC => Ok("Riff-macOS.zip"),
        _ => bail!("unsupported build target"),
    }
}
fn trust() -> Result<VerifyingKey> {
    let s = option_env!("COVE_RELEASE_KEY").context("no signing channel")?;
    let b: [u8; 32] = URL.decode(s)?.as_slice().try_into()?;
    Ok(VerifyingKey::from_bytes(&b)?)
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Info {
    schema: u8,
    bundle: String,
    channel: String,
    target: String,
    build: u32,
    version: String,
    size: u64,
    sha256: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Signed {
    info: Info,
    signature: String,
}
impl Info {
    fn validate(&self, platform: &str) -> Result<()> {
        let _ = asset(platform)?;
        ensure!(
            self.schema == 1
                && self.bundle == BUNDLE
                && self.channel == channel()
                && self.target == platform,
            "wrong update target"
        );
        ensure!(
            (1..=2_100_000_000).contains(&self.build) && (1..=MAX).contains(&self.size),
            "invalid update size or number"
        );
        ensure!(
            !self.version.is_empty()
                && self.version.len() <= 48
                && self
                    .version
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b".-+".contains(&c)),
            "invalid version"
        );
        ensure!(
            self.sha256.len() == 64
                && self
                    .sha256
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
            "invalid checksum"
        );
        Ok(())
    }
    fn canonical(&self) -> Result<Vec<u8>> {
        let mut bytes = DOMAIN.to_vec();
        serde_json::to_writer(&mut bytes, self)?;
        Ok(bytes)
    }
    fn newer(&self, the_build: u32) -> Result<()> {
        ensure!(
            self.build > the_build,
            "installed build is current or newer"
        );
        Ok(())
    }
    fn matches(&self, path: &Path) -> Result<()> {
        let f = regular(path, self.size)?;
        ensure!(
            f.metadata()?.len() == self.size && hash(f)? == self.sha256,
            "release checksum differs"
        );
        Ok(())
    }
}
impl Signed {
    fn verify(&self, key: &VerifyingKey, platform: &str) -> Result<()> {
        self.info.validate(platform)?;
        ensure!(self.signature.len() == 86, "invalid signature length");
        let s = Signature::from_slice(&URL.decode(&self.signature)?)?;
        key.verify_strict(&self.info.canonical()?, &s)
            .context("invalid release signature")?;
        Ok(())
    }
}
fn regular(p: &Path, max: u64) -> Result<File> {
    ensure!(
        p.symlink_metadata()?.file_type().is_file(),
        "expected regular release file"
    );
    let file = File::open(p)?;
    let m = file.metadata()?;
    ensure!(m.is_file() && m.len() <= max, "invalid release file");
    Ok(file)
}
fn finish(sha: Sha256) -> String {
    use std::fmt::Write as _;
    let mut result = String::with_capacity(64);
    for b in sha.finalize() {
        write!(result, "{b:02x}").expect("write to string")
    }
    result
}
fn hash(mut file: File) -> Result<String> {
    let mut sha = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        sha.update(&buf[..n])
    }
    Ok(finish(sha))
}
fn manifest(dir: &Path, platform: &str, key: &VerifyingKey) -> Result<Signed> {
    let path = dir.join(format!("{}.json", asset(platform)?));
    let m: Signed = serde_json::from_reader(BufReader::new(regular(&path, 4096)?))?;
    m.verify(key, platform)?;
    Ok(m)
}
fn unique(dir: &Path) -> Result<PathBuf> {
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| anyhow::anyhow!("no entropy"))?;
    Ok(dir.join(format!(".stage-{}", URL.encode(nonce))))
}
fn atomic<F>(dest: &Path, write: F) -> Result<()>
where
    F: FnOnce(&mut File) -> Result<()>,
{
    let dir = dest.parent().context("missing update folder")?;
    let temp = unique(dir)?;
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temp)?;
    let result = (|| {
        write(&mut f)?;
        f.sync_all()?;
        std::fs::rename(&temp, dest)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temp);
    }
    result
}
static BYTES: AtomicU64 = AtomicU64::new(0);
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn collect<F>(dir: &Path, m: &Signed, mut part: F) -> Result<()>
where
    F: FnMut(u64, u64) -> Result<Vec<u8>>,
{
    let info = &m.info;
    let dest = dir.join(asset(&info.target)?);
    BYTES.store(0, Ordering::Relaxed);
    atomic(&dest, |f| {
        let mut digest = Sha256::new();
        let mut offset = 0;
        while offset < info.size {
            let n = (info.size - offset).min(CHUNK);
            let block = part(offset, n)?;
            ensure!(block.len() as u64 == n, "incomplete release block");
            digest.update(&block);
            f.write_all(&block)?;
            offset += n;
            BYTES.store(offset, Ordering::Relaxed);
        }
        ensure!(finish(digest) == info.sha256, "release checksum differs");
        Ok(())
    })
}
fn update(input: &str, storage: &Path) -> Result<Value> {
    let req: Value = serde_json::from_str(input)?;
    let op = req["op"].as_str().context("update action")?;
    if op == "ota_progress" {
        return Ok(json!(BYTES.load(Ordering::Relaxed)));
    }
    ensure!(
        matches!(op, "ota_check" | "ota_prepare"),
        "unknown update action"
    );
    let _guard = LOCK
        .try_lock()
        .map_err(|_| anyhow::anyhow!("Выполняется проверка обновлений"))?;
    let mut response =
        json!({"current":current(),"version":version(),"platform":target(),"channel":channel()});
    let Ok(key) = trust() else {
        response["disabled"] = json!(true);
        return Ok(response);
    };
    let platform = target();
    let mut peer = None;
    let item = if platform == ANDROID {
        let id = req["host"].as_str().context("Подключи основной Mac")?;
        let c = super::clients()
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .context("Нет связи с основным Маком")?;
        let ans = c.call(json!({"type":"release_info","target":platform}))?;
        peer = Some(c);
        if ans.is_null() {
            response["source"] = json!("empty");
            None
        } else {
            Some(serde_json::from_value::<Signed>(ans)?)
        }
    } else {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if op == "ota_check" && req["refresh"] == true {
            let status = publisher::fetch(storage, &key);
            response["source"] = json!(match status {
                Ok(true) => "checked",
                Ok(false) => "local",
                Err(_) => "unavailable",
            });
        }
        if storage.join(format!("{}.json", asset(platform)?)).exists() {
            Some(manifest(storage, platform, &key)?)
        } else {
            None
        }
    };
    let Some(m) = item else {
        ensure!(op == "ota_check", "no update");
        return Ok(response);
    };
    m.verify(&key, platform)?;
    let info = &m.info;
    if op == "ota_check" {
        if info.build > current() {
            response["available"] = json!(info)
        }
        return Ok(response);
    }
    info.newer(current())?;
    ensure!(
        req["build"] == info.build && req["sha256"] == info.sha256,
        "Версия изменилась. Проверь обновления ещё раз"
    );
    let dir = storage.join("verified");
    std::fs::create_dir_all(&dir)?;
    ensure!(
        dir.symlink_metadata()?.is_dir(),
        "invalid staging directory"
    );
    if let Some(c) = peer {
        collect(&dir, &m, |offset, n| {
            let part=c.call(json!({"type":"release_chunk","target":platform,"sha256":info.sha256,"offset":offset}))?;
            let data = part["data"].as_str().context("no release bytes")?;
            ensure!(
                part["offset"] == offset && data.len() as u64 <= n.div_ceil(3) * 4,
                "invalid release chunk"
            );
            Ok(URL.decode(data)?)
        })?;
    } else {
        let mut f = regular(&storage.join(asset(platform)?), info.size)?;
        collect(&dir, &m, |_, n| {
            let mut b = vec![0u8; n as usize];
            f.read_exact(&mut b)?;
            Ok(b)
        })?;
    }
    info.matches(&dir.join(asset(platform)?))?;
    Ok(json!(info))
}
pub(super) fn native(input: &str, storage: &str) -> String {
    match std::panic::catch_unwind(|| update(input, Path::new(storage))) {
        Ok(Ok(v)) => json!({"data":v}),
        Ok(Err(e)) => {
            let msg = e.to_string();
            let text = if msg.starts_with(|c: char| !c.is_ascii()) {
                msg
            } else {
                "Не удалось проверить обновление. Проверь подключение и подпись пакета".to_owned()
            };
            json!({"error":text})
        }
        Err(_) => json!({"error":"Ошибка обновления"}),
    }
    .to_string()
}
