//! Owner-only CLI and the Mac's local update feed. A machine running Riff
//! needs the public verification key. Only the publisher holds the private key.
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use std::io::{Seek, SeekFrom};
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Stdio};
use std::time::Duration;
use wait_timeout::ChildExt;
use zeroize::Zeroizing;

fn signing_key(path: &Path, create: bool) -> Result<SigningKey> {
    if create && !path.exists() {
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(path)?;
        let mut b = Zeroizing::new([0u8; 32]);
        getrandom::fill(b.as_mut()).map_err(|_| anyhow::anyhow!("no entropy"))?;
        f.write_all(b.as_ref())?;
        f.sync_all()?;
    }
    let mut f = regular(path, 32)?;
    ensure!(
        f.metadata()?.permissions().mode() & 0o077 == 0,
        "private key must have mode 0600"
    );
    let mut data = Zeroizing::new([0u8; 32]);
    f.read_exact(data.as_mut())?;
    Ok(SigningKey::from_bytes(&data))
}
fn sign(key: &SigningKey, platform: &str, dir: &Path, build: u32, name: &str) -> Result<Signed> {
    let file = regular(&dir.join(asset(platform)?), MAX)?;
    let info = Info {
        schema: 1,
        bundle: BUNDLE.into(),
        channel: channel().into(),
        target: platform.into(),
        build,
        version: name.into(),
        size: file.metadata()?.len(),
        sha256: hash(file)?,
    };
    info.validate(platform)?;
    let signature = URL.encode(key.sign(&info.canonical()?).to_bytes());
    let m = Signed { info, signature };
    m.verify(&key.verifying_key(), platform)?;
    let path = dir.join(format!("{}.json", asset(platform)?));
    atomic(&path, |f| {
        serde_json::to_writer(f, &m)?;
        Ok(())
    })?;
    Ok(m)
}
fn installed(root: &Path, target: &str, key: &VerifyingKey) -> Option<Signed> {
    let m = manifest(root, target, key).ok()?;
    let path = root.join(asset(target).ok()?);
    if regular(&path, m.info.size).ok()?.metadata().ok()?.len() != m.info.size {
        return None;
    }
    Some(m)
}
pub fn serve(root: Option<&Path>, req: &Value) -> Result<Value> {
    let target = req["target"].as_str().context("missing target")?;
    let name = asset(target)?;
    let Some(root) = root else {
        return Ok(Value::Null);
    };
    let key = trust()?;
    let Some(m) = installed(root, target, &key) else {
        return Ok(Value::Null);
    };
    match req["type"].as_str() {
        Some("release_info") => Ok(json!(m)),
        Some("release_chunk") => {
            let n = req["offset"].as_u64().context("chunk offset")?;
            ensure!(
                req["sha256"] == m.info.sha256 && n < m.info.size && n.is_multiple_of(CHUNK),
                "release or offset changed"
            );
            let mut f = regular(&root.join(name), m.info.size)?;
            f.seek(SeekFrom::Start(n))?;
            let mut b = vec![0; (m.info.size - n).min(CHUNK) as usize];
            f.read_exact(&mut b)?;
            Ok(json!({"offset":n,"data":URL.encode(b)}))
        }
        _ => bail!("unknown request"),
    }
}
fn adopt(source: &Path, root: &Path, target: &str, key: &VerifyingKey) -> Result<bool> {
    let name = asset(target)?;
    let m = manifest(source, target, key)?;
    let src = source.join(name);
    m.info.matches(&src)?;
    std::fs::create_dir_all(root)?;
    let lock = fs2::FileExt::try_lock_exclusive;
    let owner = File::open(root)?;
    lock(&owner).context("feed is busy")?;
    if let Ok(prev) = manifest(root, target, key) {
        if prev.info.build > m.info.build {
            return Ok(false);
        }
        if prev.info.build == m.info.build {
            ensure!(prev == m, "release number already in use");
            if prev.info.matches(&root.join(name)).is_ok() {
                return Ok(false);
            }
        }
    }
    let mut f = regular(&src, MAX)?;
    atomic(&root.join(name), |dest| {
        ensure!(
            std::io::copy(&mut f, dest)? == m.info.size,
            "incomplete release"
        );
        Ok(())
    })?;
    m.info.matches(&root.join(name))?;
    atomic(&root.join(format!("{name}.json")), |f| {
        serde_json::to_writer(f, &m)?;
        Ok(())
    })?;
    Ok(true)
}
fn github(args: &[&str], stdout: Option<&File>, timeout: u64) -> Result<()> {
    let path = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]
        .into_iter()
        .find(|p| Path::new(p).is_file())
        .context("GitHub CLI required")?;
    let mut child = Command::new(path)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_HOST", "github.com")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(if let Some(dest) = stdout {
            Stdio::from(dest.try_clone()?)
        } else {
            Stdio::null()
        })
        .spawn()?;
    let Some(status) = child.wait_timeout(Duration::from_secs(timeout))? else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("release lookup timeout")
    };
    ensure!(status.success(), "release not accessible");
    Ok(())
}
pub(super) fn fetch(root: &Path, key: &VerifyingKey) -> Result<bool> {
    let Some(repo) = option_env!("COVE_RELEASE_REPO").filter(|s| !s.is_empty()) else {
        return Ok(false);
    };
    fetch_with(root, key, repo, current(), github)
}

fn fetch_with(
    root: &Path,
    key: &VerifyingKey,
    repo: &str,
    current_build: u32,
    mut run: impl FnMut(&[&str], Option<&File>, u64) -> Result<()>,
) -> Result<bool> {
    ensure!(
        repo.split('/').count() == 2
            && repo
                .split('/')
                .all(|s| s.starts_with(|c: char| c.is_ascii_alphanumeric())
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))),
        "invalid release source"
    );
    let mut tags = tempfile::tempfile()?;
    run(
        &[
            "release",
            "list",
            "--repo",
            repo,
            "--exclude-drafts",
            "--limit",
            "6",
            "--json",
            "tagName",
        ],
        Some(&tags),
        16,
    )?;
    tags.rewind()?;
    let list: Vec<Value> = serde_json::from_reader(tags.take(16384))?;
    // Releases can ship either platform separately. Resolve each independently
    // before fetching binaries, including when a hotfix for an older build is
    // published last. The signed build number is authoritative.
    let mut candidates = std::collections::BTreeMap::<_, (&str, Signed)>::new();
    for tag in list
        .iter()
        .filter_map(|v| v["tagName"].as_str())
        .filter(|s| {
            s.starts_with("v")
                && s.len() <= 96
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b".-+".contains(&c))
        })
        .take(6)
    {
        let dir = tempfile::tempdir()?;
        let path = dir.path().to_str().context("release temp path")?;
        if run(
            &[
                "release",
                "download",
                tag,
                "-R",
                repo,
                "--pattern",
                "Cove-arm64.apk.json",
                "--pattern",
                "Riff-macOS.zip.json",
                "--dir",
                path,
            ],
            None,
            22,
        )
        .is_err()
        {
            continue;
        }
        for target in [ANDROID, MAC] {
            let Ok(m) = manifest(dir.path(), target, key) else {
                continue;
            };
            if let Some((_, previous)) = candidates.get(&target) {
                if previous.info.build >= m.info.build {
                    ensure!(
                        previous.info.build != m.info.build || previous == &m,
                        "conflicting release manifests"
                    );
                    continue;
                }
            }
            candidates.insert(target, (tag, m));
        }
    }
    ensure!(
        !candidates.is_empty() || list.is_empty(),
        "no verified release"
    );
    // A broken Android asset must not prevent a verified Mac update, or vice versa.
    let mut result = Ok(true);
    for (target, (tag, m)) in candidates {
        let filename = asset(target)?;
        if (target == MAC && m.info.build <= current_build)
            || installed(root, target, key).is_some_and(|old| {
                old.info.build > m.info.build
                    || (old == m && old.info.matches(&root.join(filename)).is_ok())
            })
        {
            continue;
        }
        let mut download = || -> Result<()> {
            let dir = tempfile::tempdir()?;
            let path = dir.path().to_str().context("release temp path")?;
            std::fs::write(
                dir.path().join(format!("{filename}.json")),
                serde_json::to_vec(&m)?,
            )?;
            run(
                &[
                    "release",
                    "download",
                    tag,
                    "-R",
                    repo,
                    "--pattern",
                    filename,
                    "--dir",
                    path,
                ],
                None,
                120,
            )?;
            adopt(dir.path(), root, target, key)?;
            Ok(())
        };
        if let Err(e) = download() {
            result = Err(e);
        }
    }
    result
}
pub fn command(args: &[String]) -> Result<()> {
    let a: Vec<_> = args.iter().map(|s| s.as_str()).collect();
    match a.as_slice(){
        ["key",path]=>println!("{}",URL.encode(signing_key(Path::new(path),true)?.verifying_key().as_bytes())),
        ["sign",key,target,dir,build,name]=>{
            let key=signing_key(Path::new(key),false)?;
            if let Ok(compiled)=trust(){ensure!(compiled==key.verifying_key(),"wrong signing key")}
            let result=sign(&key,target,Path::new(dir),build.parse()?,name)?;
            println!("{}",json!(result.info))
        },
        ["verify",target,dir]=>{
            let folder=Path::new(dir);
            let m=manifest(folder,target,&trust()?)?;
            m.info.matches(&folder.join(asset(target)?))?;
            println!("{}",json!(m.info))
        },
        ["import",target,source,dest]=>println!("{}",adopt(Path::new(source),Path::new(dest),target,&trust()?)?),
        ["fetch",dir]=>println!("{}",fetch(Path::new(dir),&trust()?)?),
        _=>bail!("release key KEY | sign KEY TARGET DIR BUILD VERSION | verify TARGET DIR | import TARGET SOURCE DIR | fetch DIR")
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resolves_split_releases_and_skips_redundant_downloads() -> Result<()> {
        let t = tempfile::tempdir()?;
        let key = SigningKey::from_bytes(&[7; 32]);
        let pk = key.verifying_key();
        let feed = t.path().join("feed");
        let releases = [("v5", MAC, 5), ("v4", ANDROID, 4), ("v6", MAC, 6)];
        for (tag, target, build) in releases {
            let folder = t.path().join(tag);
            std::fs::create_dir(&folder)?;
            std::fs::write(folder.join(asset(target)?), tag)?;
            sign(&key, target, &folder, build, &format!("0.1.{build}"))?;
        }
        let mut downloads = Vec::new();
        let mut check = |corrupt_android: bool| -> Result<bool> {
            fetch_with(&feed, &pk, "owner/riff", 3, |args, stdout, _| {
                if let Some(mut out) = stdout {
                    out.write_all(br#"[{"tagName":"v5"},{"tagName":"v4"},{"tagName":"v6"}]"#)?;
                    return Ok(());
                }
                let tag = args[2];
                let src = t.path().join(tag);
                let dest = Path::new(args.last().unwrap());
                for pattern in args.windows(2).filter(|pair| pair[0] == "--pattern") {
                    let name = pattern[1];
                    if !src.join(name).exists() {
                        continue;
                    }
                    std::fs::copy(src.join(name), dest.join(name))?;
                    if !name.ends_with(".json") {
                        downloads.push(tag.to_owned());
                        if corrupt_android && name == asset(ANDROID)? {
                            std::fs::write(dest.join(name), "XX")?;
                        }
                    }
                }
                Ok(())
            })
        };
        assert!(check(true).is_err());
        assert_eq!(manifest(&feed, MAC, &pk)?.info.build, 6);
        assert!(!feed.join(asset(ANDROID)?).exists());
        assert!(check(false)?);
        assert_eq!(manifest(&feed, ANDROID, &pk)?.info.build, 4);
        assert!(check(false)?);
        assert_eq!(downloads, ["v4", "v6", "v4"]);
        Ok(())
    }

    #[test]
    fn authenticate_entire_release() -> Result<()> {
        let t = tempfile::tempdir()?;
        let dir = t.path();
        let key = signing_key(&dir.join("signing"), true)?;
        let pk = key.verifying_key();
        let path = dir.join(asset(ANDROID)?);
        std::fs::write(&path, b"signed payload")?;
        let m = sign(&key, ANDROID, dir, 20, "0.1.1")?;
        m.verify(&pk, ANDROID)?;
        assert!(m.verify(&pk, MAC).is_err());
        assert!(m
            .verify(&SigningKey::from_bytes(&[3; 32]).verifying_key(), ANDROID)
            .is_err());
        assert!(m.info.newer(19).is_ok() && m.info.newer(20).is_err() && m.info.newer(21).is_err());
        for field in [
            "version", "channel", "bundle", "target", "sha256", "build", "size", "schema",
        ] {
            let mut val = json!(m);
            val["info"][field] = if val["info"][field].is_string() {
                json!("other")
            } else {
                json!(23)
            };
            assert!(serde_json::from_value::<Signed>(val)?
                .verify(&pk, ANDROID)
                .is_err());
        }
        let feed = dir.join("feed");
        assert!(adopt(dir, &feed, ANDROID, &pk)?);
        assert!(!adopt(dir, &feed, ANDROID, &pk)?);
        sign(&key, ANDROID, dir, 19, "0.1.0")?;
        assert!(!adopt(dir, &feed, ANDROID, &pk)?);
        std::fs::write(&path, b"broken payload")?;
        assert!(adopt(dir, &feed, ANDROID, &pk).is_err());
        sign(&key, ANDROID, dir, 20, "0.1.1")?;
        assert!(adopt(dir, &feed, ANDROID, &pk).is_err());
        assert_eq!(
            std::fs::read(feed.join(asset(ANDROID)?))?,
            b"signed payload"
        );
        Ok(())
    }
    #[test]
    fn verify_stream_before_replacing() -> Result<()> {
        let t = tempfile::tempdir()?;
        let p = t.path();
        let stage = p.join("stage");
        std::fs::create_dir(&stage)?;
        let bytes = vec![32u8; (2 * CHUNK + 19) as usize];
        std::fs::write(p.join(asset(MAC)?), &bytes)?;
        let m = sign(
            &SigningKey::from_bytes(&[5; 32]),
            MAC,
            p,
            2,
            "0.1.0-preview",
        )?;
        let dest = stage.join(asset(MAC)?);
        std::fs::write(&dest, b"old")?;
        for len in [0, 1] {
            assert!(collect(&stage, &m, |_, n| Ok(vec![0; (n * len) as usize])).is_err());
            assert_eq!(std::fs::read(&dest)?, b"old");
            assert_eq!(std::fs::read_dir(&stage)?.count(), 1);
        }
        collect(&stage, &m, |n, count| {
            Ok(bytes[(n as usize)..((n + count) as usize)].to_vec())
        })?;
        assert_eq!(std::fs::read(&dest)?, bytes);
        Ok(())
    }
}
// The primary connects out to linked Macs. Send them the signed Mac archive
// on that same connection. No code ever installs on the receiving Mac here.
struct Pending {
    id: String,
    device: String,
    position: u64,
    dir: tempfile::TempDir,
    signed: Signed,
}
#[derive(Default)]
pub struct Inbox(std::sync::Mutex<Option<Pending>>);
impl Inbox {
    pub fn accept(&self, root: &Path, device: &str, request: &Value) -> Result<Value> {
        let key = trust()?;
        let mut slot = self.0.lock().unwrap();
        if request["type"] == "release_offer" {
            let signed: Signed = serde_json::from_value(request["manifest"].clone())?;
            signed.verify(&key, MAC)?;
            let info = &signed.info;
            if info.build <= current()
                || installed(root, MAC, &key).is_some_and(|last| last.info.build >= info.build)
            {
                return Ok(json!({"current":true}));
            }
            if let Some(old) = slot.as_ref() {
                ensure!(
                    old.signed.info.build < info.build
                        || (old.signed == signed && old.device == device),
                    "another update in progress"
                )
            }
            let dir = tempfile::Builder::new().prefix("cove-update-").tempdir()?;
            let id = URL.encode(&crate::wire::random()?[..16]);
            let receipt = json!({"receipt":id});
            *slot = Some(Pending {
                id,
                device: device.into(),
                position: 0,
                dir,
                signed,
            });
            return Ok(receipt);
        }
        let job = slot.as_mut().context("missing update offer")?;
        ensure!(
            job.device == device
                && request["receipt"] == job.id
                && request["offset"] == job.position,
            "unmatched release block"
        );
        let text = request["data"].as_str().context("missing update block")?;
        let n = (job.signed.info.size - job.position).min(CHUNK);
        ensure!(
            text.len() as u64 <= n.div_ceil(3) * 4,
            "oversized update block"
        );
        let block = URL.decode(text)?;
        ensure!(block.len() as u64 == n, "incomplete block");
        let name = asset(MAC)?;
        let dest = job.dir.path().join(name);
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(&dest)?;
        ensure!(
            file.metadata()?.len() == job.position,
            "interrupted update stream"
        );
        file.write_all(&block)?;
        job.position += n;
        let next = job.position;
        if next == job.signed.info.size {
            let job = slot.take().unwrap();
            let folder = job.dir.path();
            atomic(&folder.join(format!("{name}.json")), |f| {
                serde_json::to_writer(f, &job.signed)?;
                Ok(())
            })?;
            adopt(folder, root, MAC, &key)?;
        }
        Ok(json!({"received":next}))
    }
}
#[derive(Default)]
pub struct Sender(std::collections::HashMap<String, String>);
impl Sender {
    pub fn tick(
        &mut self,
        root: &Path,
        recipients: Vec<(String, std::sync::Arc<crate::wire::Client>)>,
    ) {
        let Ok(key) = trust() else { return };
        let Some(m) = installed(root, MAC, &key) else {
            return;
        };
        self.0
            .retain(|id, _| recipients.iter().any(|(key, _)| key == id));
        for (id, client) in recipients {
            if self.0.get(&id) == Some(&m.info.sha256) {
                continue;
            }
            if self.deliver(root, &client, &m).is_ok() {
                self.0.insert(id, m.info.sha256.clone());
            }
        }
    }
    fn deliver(&self, root: &Path, client: &crate::wire::Client, m: &Signed) -> Result<()> {
        let result = client.call(json!({"type":"release_offer","manifest":m}))?;
        if result["current"] == true {
            return Ok(());
        }
        let receipt = result["receipt"]
            .as_str()
            .context("missing transfer receipt")?;
        ensure!(receipt.len() == 22, "invalid receipt");
        let source = root.join(asset(MAC)?);
        m.info.matches(&source)?;
        let mut f = regular(&source, m.info.size)?;
        let mut offset = 0;
        while offset < m.info.size {
            let n = (m.info.size - offset).min(CHUNK);
            let mut bytes = vec![0; n as usize];
            f.read_exact(&mut bytes)?;
            let ack=client.call(json!({"type":"release_push","receipt":receipt,"data":URL.encode(bytes),"offset":offset}))?;
            offset += n;
            ensure!(ack["received"] == offset, "block not acknowledged")
        }
        Ok(())
    }
}
