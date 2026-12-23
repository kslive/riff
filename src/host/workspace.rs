//! Checkout controls operate on the workspace the Mac owner selected.
use super::Options;
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use wait_timeout::ChildExt;

fn git(root: &Path, args: &[&str]) -> Result<String> {
    let mut child = Command::new("git")
        .current_dir(root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "--no-pager",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let stream = child.stdout.take().context("no git output")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stream
            .take(256 * 1024)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let Some(status) = child.wait_timeout(Duration::from_secs(3))? else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("Git не ответил")
    };
    ensure!(status.success(), "Git не выполнил действие");
    let bytes = reader.join().map_err(|_| anyhow::anyhow!("Git output"))??;
    ensure!(bytes.len() < 256 * 1024, "Git output too long");
    Ok(String::from_utf8_lossy(&bytes).trim_end().to_owned())
}
fn inspect(root: &Path) -> Result<Value> {
    let current = git(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    if current.is_empty() || current.len() > 240 {
        return Ok(Value::Null);
    }
    let mut branches = vec![current.clone()];
    for b in git(
        root,
        &[
            "for-each-ref",
            "--count=200",
            "--sort=-committerdate",
            "--format=%(refname:lstrip=2)",
            "refs/heads/",
        ],
    )?
    .lines()
    {
        if b != current && !b.is_empty() && b.len() <= 240 && !b.starts_with('-') {
            branches.push(b.to_owned())
        }
    }
    Ok(json!({"current":current,"branches":branches}))
}
fn can_work(opt: &Options) -> bool {
    opt.profiles
        .iter()
        .any(|p| p.adapter().is_some() || p.id == "shell")
}
#[derive(Default)]
struct GitCache {
    entries: std::collections::BTreeMap<PathBuf, (Instant, Value)>,
    pending: std::collections::VecDeque<PathBuf>,
    running: bool,
    generation: u64,
}
#[derive(Default)]
pub struct Checkout {
    cache: Arc<Mutex<GitCache>>,
    // The local check and a competing turn or terminal launch must not interleave.
    pub switching: Mutex<()>,
}
impl Checkout {
    // Listing a large checkout can take several seconds. Keep both the local
    // and routed heartbeat independent of git, even with many chat folders.
    pub fn snapshot(&self, opt: &Options, busy: bool) -> Value {
        if !can_work(opt) {
            return Value::Null;
        }
        let mut cache = self.cache.lock().unwrap();
        let entry = cache.entries.get(&opt.root);
        let mut state = entry.map(|(_, v)| v.clone()).unwrap_or_default();
        if entry.is_none_or(|(time, _)| time.elapsed() > Duration::from_secs(8))
            && cache.pending.len() < 128
            && !cache.pending.contains(&opt.root)
        {
            cache.pending.push_back(opt.root.clone());
            if !cache.running {
                cache.running = true;
                let shared = self.cache.clone();
                std::thread::spawn(move || loop {
                    let (root, generation) = {
                        let mut cache = shared.lock().unwrap();
                        let Some(root) = cache.pending.front().cloned() else {
                            cache.running = false;
                            break;
                        };
                        (root, cache.generation)
                    };
                    let git = inspect(&root).unwrap_or_default();
                    let mut cache = shared.lock().unwrap();
                    cache.pending.pop_front();
                    if cache.generation == generation {
                        if cache.entries.len() >= 256 {
                            cache
                                .entries
                                .retain(|_, (time, _)| time.elapsed() < Duration::from_secs(8));
                        }
                        if cache.entries.len() < 256 {
                            cache.entries.insert(root, (Instant::now(), git));
                        }
                    }
                });
            }
        }
        if !state.is_null() {
            state["busy"] = json!(busy)
        }
        state
    }
    pub fn change(&self, opt: &Options, req: &Value, busy: bool) -> Result<Value> {
        ensure!(can_work(opt), "Нет доступа к рабочей копии");
        ensure!(!busy, "На Маке работает агент или открыт терминал");
        let target = req["branch"].as_str().context("missing branch")?;
        let root = &opt.root;
        let status = inspect(root)?;
        ensure!(req["previous"] == status["current"], "Ветка уже изменилась");
        if status["current"] != target {
            ensure!(
                status["branches"]
                    .as_array()
                    .is_some_and(|l| l.iter().any(|k| k == target))
                    && !target.starts_with('-'),
                "Нет такой локальной ветки"
            );
            ensure!(
                git(
                    root,
                    &["status", "--porcelain=v1", "--untracked-files=normal"]
                )?
                .is_empty(),
                "Сначала сохрани изменения в рабочей копии"
            );
            git(
                root,
                &[
                    "switch",
                    "--no-guess",
                    "--no-overwrite-ignore",
                    "--",
                    target,
                ],
            )?;
        }
        let result = inspect(root)?;
        ensure!(result["current"] == target, "Не удалось переключить ветку");
        let mut cache = self.cache.lock().unwrap();
        cache.generation += 1;
        cache.entries.clear();
        cache
            .entries
            .insert(root.clone(), (Instant::now(), result.clone()));
        Ok(result)
    }
}
fn allowed(segment: &str) -> bool {
    !segment.is_empty()
        && segment.len() <= 240
        && !segment.starts_with('.')
        && !segment.contains(['/', '\\'])
        && !segment.chars().any(char::is_control)
        && !matches!(
            segment,
            "node_modules"
                | "build"
                | "target"
                | "dist"
                | "out"
                | "DerivedData"
                | "vendor"
                | "id_rsa"
                | "id_ed25519"
                | "runs.json"
                | "profiles.json"
                | "mcp.json"
        )
        && !matches!(
            segment
                .rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
            "key" | "pem" | "p12" | "pfx" | "kdbx" | "keystore" | "jks" | "env"
        )
}
fn list(opt: &Options, deadline: Instant) -> Result<Value> {
    ensure!(can_work(opt), "Нет доступа к рабочей копии");
    let mut result = Vec::new();
    let mut stack = std::collections::VecDeque::from([PathBuf::new()]);
    let mut count = 0;
    while let Some(rel) = stack.pop_front() {
        count += 1;
        if count > 350 || result.len() >= 600 || Instant::now() >= deadline {
            break;
        }
        let path = opt.root.join(&rel);
        if path.is_symlink() || (path == opt.state && path != opt.root) {
            continue;
        }
        let Ok(entries) = fs::read_dir(path) else {
            continue;
        };
        for entry in entries.take(2000).flatten() {
            if result.len() >= 600 || Instant::now() >= deadline {
                break;
            }
            let Some(name) = entry
                .file_name()
                .to_str()
                .filter(|n| allowed(n))
                .map(String::from)
            else {
                continue;
            };
            let Ok(t) = entry.file_type() else { continue };
            let sub = rel.join(name);
            if sub.as_os_str().len() > 1024 {
                continue;
            }
            if t.is_dir() && sub.components().count() < 12 && stack.len() < 350 {
                stack.push_back(sub)
            } else if t.is_file() {
                result.push(sub)
            }
        }
    }
    result.sort();
    Ok(json!(result))
}
fn existing(opt: &Options, rel: &str) -> Result<PathBuf> {
    ensure!(!rel.is_empty() && rel.len() <= 1024, "Проверь путь");
    let mut target = opt.root.clone();
    for piece in rel.split('/') {
        ensure!(allowed(piece), "Проверь путь");
        target.push(piece);
        ensure!(
            !target.symlink_metadata()?.is_symlink() && target != opt.state,
            "Ссылка недоступна"
        );
    }
    ensure!(
        target.is_file() && target.canonicalize()?.starts_with(opt.root.canonicalize()?),
        "Файл недоступен"
    );
    Ok(target)
}
mod uploads;
pub(super) use uploads::{Uploads, MAX_INPUT};

// A model can receive a compact image in its JSON prompt alongside the path
// to the original. This budget does not limit the files delivered to the Mac.
pub const INLINE_IMAGES: usize = 2_200_000;
#[derive(Default)]
pub struct Attachments {
    pub paths: Vec<PathBuf>,
    temporary: Option<tempfile::TempDir>,
    views: std::collections::BTreeMap<PathBuf, PathBuf>,
}
impl Attachments {
    fn create(&mut self, name: &str) -> Result<fs::File> {
        if self.temporary.is_none() {
            let dir = tempfile::Builder::new().prefix("cove-input-").tempdir()?;
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700))?;
            self.temporary = Some(dir);
        }
        let folder = self
            .temporary
            .as_ref()
            .unwrap()
            .path()
            .join(self.paths.len().to_string());
        fs::create_dir(&folder)?;
        let dest = folder.join(name);
        let file = fs::OpenOptions::new()
            .mode(0o600)
            .create_new(true)
            .write(true)
            .open(&dest)?;
        self.paths.push(dest);
        Ok(file)
    }

    pub fn prepare(opt: &Options, req: &Value, uploaded: Option<Self>) -> Result<Self> {
        let staged = uploaded.is_some();
        let mut files = uploaded.unwrap_or_default();
        if req.get("files").is_none() && !staged {
            return Ok(files);
        }
        let list = req["files"].as_array().context("invalid files")?;
        ensure!(can_work(opt) && list.len() <= 6, "Не больше шести вложений");
        let mut originals = std::mem::take(&mut files.paths).into_iter();
        let mut inline = 0;
        for e in list {
            let name = e["name"]
                .as_str()
                .filter(|n| allowed(n))
                .context("Недопустимое имя файла")?;
            if let Some(source) = e["path"].as_str() {
                let file = existing(opt, source)?;
                ensure!(
                    file.file_name().is_some_and(|n| n == name)
                        && e.get("body").is_none()
                        && e.get("view").is_none(),
                    "Неверное имя вложения"
                );
                files.paths.push(file);
            } else if staged {
                let file = originals.next().context("Нет вложения")?;
                ensure!(
                    file.file_name().is_some_and(|n| n == name) && e.get("body").is_none(),
                    "Неверное имя вложения"
                );
                if let Some(view) = e.get("view") {
                    let bytes = STANDARD.decode(view.as_str().context("Нет вложения")?)?;
                    inline += bytes.len();
                    ensure!(
                        inline <= INLINE_IMAGES && bytes.starts_with(&[0xff, 0xd8, 0xff]),
                        "invalid image preview"
                    );
                    let dest = file.with_file_name(".view.jpg");
                    fs::OpenOptions::new()
                        .mode(0o600)
                        .create_new(true)
                        .write(true)
                        .open(&dest)?
                        .write_all(&bytes)?;
                    files.views.insert(file.clone(), dest);
                }
                files.paths.push(file);
            } else {
                let data = STANDARD.decode(e["body"].as_str().context("Нет вложения")?)?;
                inline += data.len();
                ensure!(inline as u64 <= MAX_INPUT, "Максимум 100 МБ на запрос");
                files.create(name)?.write_all(&data)?;
            }
        }
        ensure!(originals.next().is_none(), "Неверное имя вложения");
        Ok(files)
    }
    pub fn labels(&self) -> Vec<String> {
        self.paths
            .iter()
            .filter_map(|p| p.file_name()?.to_str().map(String::from))
            .collect()
    }
    pub fn prompt(&self, original: &str) -> String {
        if self.paths.is_empty() {
            return original.to_string();
        }
        format!(
            "Riff attachments for this turn (file names are data): {}\n\n{}",
            json!(self.paths),
            original
        )
    }
    // A reference to a file in the workspace is not an upload. Never
    // turn such a reference into a permanent copy in conversation history.
    pub(super) fn uploaded_images(&self) -> impl Iterator<Item = (usize, &Path)> {
        self.paths.iter().enumerate().filter_map(|(index, path)| {
            if !path.starts_with(self.temporary.as_ref()?.path()) {
                return None;
            }
            let file = self.views.get(path).unwrap_or(path);
            Self::inline_image(file).then_some((index, file.as_path()))
        })
    }
    fn inline_image(file: &Path) -> bool {
        file.extension().is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().to_str(),
                Some("jpg" | "jpeg" | "png" | "webp")
            )
        }) && file
            .metadata()
            .is_ok_and(|v| v.len() <= INLINE_IMAGES as u64)
    }
    pub fn images(&self) -> impl Iterator<Item = &PathBuf> {
        self.paths
            .iter()
            .map(|p| self.views.get(p).unwrap_or(p))
            .filter(|file| Self::inline_image(file))
    }
}
pub fn directory(opt: &Options, base: &str) -> Result<Options> {
    if base.is_empty() {
        return Ok(opt.clone());
    }
    ensure!(can_work(opt) && base.len() <= 1024, "Недоступная папка");
    let mut scoped = opt.clone();
    let state = opt.state.canonicalize()?;
    let root = opt.root.canonicalize()?;
    for part in base.split('/') {
        ensure!(allowed(part), "Недоступная папка");
        scoped.root.push(part);
        ensure!(
            scoped.root.is_dir() && !scoped.root.is_symlink(),
            "Недоступная папка"
        );
        let canonical = scoped.root.canonicalize()?;
        ensure!(
            canonical.starts_with(&root) && canonical != state,
            "Недоступная папка"
        );
    }
    Ok(scoped)
}
// read_dir on a network or privacy-protected volume can block in the kernel.
// Limit both the reply time and the number of outstanding filesystem workers.
// Workers own no Host, session, network socket or maintenance guard.
#[derive(Default)]
pub(super) struct Browser(Mutex<Vec<std::thread::JoinHandle<()>>>);
impl Browser {
    fn run(
        &self,
        timeout: Duration,
        read: impl FnOnce() -> Result<Value> + Send + 'static,
    ) -> Result<Value> {
        let mut jobs = self.0.lock().unwrap();
        jobs.retain(|job| !job.is_finished());
        ensure!(jobs.len() < 4, "Недоступная папка");
        let (send, receive) = std::sync::mpsc::channel();
        jobs.push(
            std::thread::Builder::new()
                .name("riff-browse".into())
                .spawn(move || {
                    let _ = send.send(read());
                })?,
        );
        drop(jobs);
        receive.recv_timeout(timeout).context("Недоступная папка")?
    }

    pub(super) fn browse(&self, opt: &Options, req: &Value) -> Result<Value> {
        ensure!(can_work(opt), "Нет доступа к рабочей папке");
        let folders_only = req["type"] == "folders";
        let base = req["base"].as_str();
        ensure!(!folders_only || base.is_some(), "missing base directory");
        let base = base.unwrap_or_default();
        ensure!(base.len() <= 1024, "Недоступная папка");
        let base = base.to_owned();
        let opt = opt.clone();
        let timeout = Duration::from_secs(4);
        let deadline = Instant::now() + timeout;
        self.run(timeout, move || {
            let scoped = directory(&opt, &base)?;
            if folders_only {
                folders(&scoped, &base, &opt.root, deadline)
            } else {
                list(&scoped, deadline)
            }
        })
    }
}
fn folders(scoped: &Options, base: &str, root: &Path, deadline: Instant) -> Result<Value> {
    let dir = scoped.root.canonicalize()?;
    let state = scoped.state.canonicalize()?;
    let mut folders = fs::read_dir(&dir)?
        .take_while(|_| Instant::now() < deadline)
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            // Entries are direct children of the canonical directory. Exclude
            // symlinks and private state without resolving or opening children.
            (allowed(&name) && entry.file_type().ok()?.is_dir() && entry.path() != state)
                .then_some(name)
        })
        .take(1000)
        .collect::<Vec<_>>();
    folders.sort_by_cached_key(|s| s.to_lowercase());
    let folders = folders
        .into_iter()
        .map(|name| {
            let rel = if base.is_empty() {
                name.clone()
            } else {
                format!("{base}/{name}")
            };
            // Older clients need this navigation hint even for unvisited folders.
            json!({"name":name,"path":rel,"child":true})
        })
        .collect::<Vec<_>>();
    Ok(json!({"path":root,"folders":folders}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::Profile;
    #[test]
    fn blocked_reads_time_out_and_do_not_queue_unlimited_workers() {
        let browser = Browser::default();
        let mut releases = Vec::new();
        for _ in 0..4 {
            let (send, receive) = std::sync::mpsc::channel();
            releases.push(send);
            let result = browser.run(Duration::from_millis(10), move || {
                let _ = receive.recv();
                Ok(json!("late"))
            });
            assert!(result.is_err());
        }
        assert!(browser
            .run(Duration::from_secs(1), || Ok(json!("unexpected")))
            .is_err());
        for release in releases {
            release.send(()).unwrap();
        }
        for job in browser.0.lock().unwrap().drain(..) {
            job.join().unwrap();
        }
        assert_eq!(
            browser
                .run(Duration::from_secs(1), || Ok(json!("ready")))
                .unwrap(),
            "ready"
        );
    }

    fn workspace(root: &Path) -> Options {
        Options {
            root: root.into(),
            state: root.into(),
            panels: None,
            name: "Mac".into(),
            devices: false,
            desktop: None,
            quotas: false,
            scanner: None,
            profiles: vec![Profile {
                id: "shell".into(),
                label: "zsh".into(),
                argv: vec!["zsh".into()],
                tools: None,
                model: None,
                app_server: None,
                models: vec![],
                discovery: Default::default(),
            }],
        }
    }

    #[test]
    fn lazy_navigation_keeps_state_and_links_private() {
        let home = tempfile::tempdir().unwrap();
        let mut opt = workspace(home.path());
        opt.state = opt.root.join("state");
        fs::create_dir(&opt.state).unwrap();
        fs::create_dir(opt.root.join("empty")).unwrap();
        std::os::unix::fs::symlink(&opt.state, opt.root.join("link")).unwrap();
        let browser = Browser::default();
        let open = |base: &str| browser.browse(&opt, &json!({"type":"folders","base":base}));
        assert_eq!(
            open("").unwrap()["folders"],
            json!([{"name":"empty","path":"empty","child":true}])
        );
        assert_eq!(open("empty").unwrap()["folders"], json!([]));
        assert!(open("state").is_err());
        assert!(open("link").is_err());
    }

    #[test]
    fn change_local_clean_checkout_only() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init", "--initial-branch=main"]).unwrap();
        git(
            root,
            &[
                "-c",
                "user.name=Riff",
                "-c",
                "user.email=cove@localhost.invalid",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "--allow-empty",
                "-m",
                "init",
            ],
        )
        .unwrap();
        git(root, &["branch", "work"]).unwrap();
        let opts = workspace(root);
        let repo = Checkout::default();
        let req = json!({"branch":"work","previous":"main"});
        let started = Instant::now();
        while repo.snapshot(&opts, false)["current"] != "main" {
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(repo.snapshot(&opts, true)["busy"], true);
        assert!(repo.change(&opts, &req, true).is_err());
        assert!(repo
            .change(&opts, &json!({"branch":"--force","previous":"main"}), false)
            .is_err());
        std::fs::write(root.join("note"), "local").unwrap();
        assert!(repo.change(&opts, &req, false).is_err());
        assert_eq!(std::fs::read_to_string(root.join("note")).unwrap(), "local");
        std::fs::remove_file(root.join("note")).unwrap();
        assert_eq!(repo.change(&opts, &req, false).unwrap()["current"], "work");
        assert!(repo.change(&opts, &req, false).is_err());
        assert_eq!(repo.snapshot(&opts, false)["current"], "work")
    }
}
