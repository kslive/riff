//! Version inventory is scoped to the Mac running this host. A client can
//! select an advertised version. No command, path, package or URL comes from it.
use anyhow::{bail, ensure, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Read, Seek};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use wait_timeout::ChildExt;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Tool {
    id: &'static str,
    package: &'static str,
}
const TOOLS: [Tool; 4] = [
    Tool {
        id: "claude",
        package: "@anthropic-ai/claude-code",
    },
    Tool {
        id: "codex",
        package: "@openai/codex",
    },
    Tool {
        id: "kimi",
        package: "@moonshot-ai/kimi-code",
    },
    Tool {
        id: "omp",
        package: "@oh-my-pi/pi-coding-agent",
    },
];
fn numeric(version: &str) -> Option<[u32; 3]> {
    if version.len() > 24 {
        return None;
    }
    let mut parts = version.split('.');
    let mut number = || {
        let text = parts.next()?;
        if text.is_empty()
            || (text.len() > 1 && text.starts_with('0'))
            || !text.bytes().all(|c| c.is_ascii_digit())
        {
            return None;
        }
        text.parse().ok()
    };
    let v = [number()?, number()?, number()?];
    parts.next().is_none().then_some(v)
}
#[derive(Clone, Debug, Eq, PartialEq)]
enum Manager {
    Native(PathBuf),
    Bun(PathBuf, PathBuf),
    Npm(PathBuf, PathBuf),
    Manual,
}
#[derive(Clone, Debug, Eq, PartialEq)]
struct Local {
    tool: Tool,
    current: String,
    launch: PathBuf,
    manager: Manager,
}
struct System {
    home: PathBuf,
    paths: Vec<PathBuf>,
}
impl System {
    fn binary(&self, name: &str) -> Option<PathBuf> {
        self.paths
            .iter()
            .filter(|p| p.is_absolute())
            .map(|p| p.join(name))
            .find(|p| {
                p.metadata()
                    .is_ok_and(|f| f.is_file() && f.permissions().mode() & 0o111 != 0)
            })
    }
    fn identify(&self, tool: Tool) -> Option<Local> {
        let link = self.binary(tool.id)?;
        let launch = link.canonicalize().ok()?;
        let mut local = Local {
            tool,
            current: String::new(),
            launch: launch.clone(),
            manager: Manager::Manual,
        };
        if tool.id == "claude"
            && launch.parent() == Some(&self.home.join(".local/share/claude/versions"))
            && link == self.home.join(".local/bin/claude")
        {
            let name = launch.file_name()?.to_str()?;
            if numeric(name).is_some() {
                local.current = name.to_string();
                local.manager = Manager::Native(launch);
            }
            return Some(local);
        }
        let suffix = Path::new("node_modules").join(tool.package);
        if let Some(pkg) = launch
            .ancestors()
            .skip(1)
            .take(6)
            .find(|p| p.ends_with(&suffix))
        {
            let source = pkg.join("package.json");
            if let Some(info) = source
                .symlink_metadata()
                .ok()
                .filter(|m| m.is_file() && m.len() < 512_000)
                .and_then(|_| std::fs::read(source).ok())
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            {
                let version = info["version"].as_str().unwrap_or_default();
                if info["name"] != tool.package || numeric(version).is_none() {
                    return Some(local);
                }
                local.current = version.to_string();
                let bin = info["bin"][tool.id]
                    .as_str()
                    .or_else(|| info["bin"].as_str())
                    .unwrap_or_default();
                if pkg.join(bin).canonicalize().ok().as_ref() != Some(&launch) {
                    return Some(local);
                }
                let bun = self.home.join(".bun");
                if pkg == bun.join("install/global").join(&suffix)
                    && link == bun.join("bin").join(tool.id)
                {
                    if let Some(path) = self.binary("bun") {
                        local.manager = Manager::Bun(path, bun)
                    }
                } else if let Some(prefix) = link.parent().and_then(Path::parent) {
                    if pkg == prefix.join("lib").join(&suffix)
                        && link == prefix.join("bin").join(tool.id)
                    {
                        if let Some(path) = self.binary("npm") {
                            local.manager = Manager::Npm(path, prefix.to_owned())
                        }
                    }
                }
            }
        }
        Some(local)
    }
}
fn run(mut cmd: Command, seconds: u64, capture: bool) -> Result<Vec<u8>> {
    let dir = tempfile::tempdir()?;
    let mut out = tempfile::tempfile()?;
    cmd.current_dir(dir.path())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(if capture {
            Stdio::from(out.try_clone()?)
        } else {
            Stdio::null()
        });
    // A project .npmrc or local bunfig must not control a global install.
    let mut child = cmd.spawn()?;
    if let Some(exit) = child.wait_timeout(Duration::from_secs(seconds))? {
        ensure!(exit.success(), "command failed");
    } else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("timed out")
    }
    out.rewind()?;
    let mut buf = vec![];
    out.take(512_000).read_to_end(&mut buf)?;
    Ok(buf)
}
trait Source: Send + Sync {
    fn local(&self, tool: Tool) -> Option<Local>;
    fn latest(&self, tool: Tool) -> Result<String>;
    fn install(&self, local: &Local, version: &str) -> Result<()>;
}
impl Source for System {
    fn local(&self, tool: Tool) -> Option<Local> {
        self.identify(tool)
    }
    fn latest(&self, tool: Tool) -> Result<String> {
        let url = format!(
            "https://registry.npmjs.org/{}/latest",
            tool.package.replace('/', "%2f")
        );
        let mut get = Command::new("/usr/bin/curl");
        get.env_clear().args([
            "-q",
            "--proto",
            "=https",
            "--connect-timeout",
            "4",
            "--max-time",
            "8",
            "--max-filesize",
            "500000",
            "-fsS",
            &url,
        ]);
        let record: Value = serde_json::from_slice(&run(get, 9, true)?)?;
        ensure!(record["name"] == tool.package, "unexpected package");
        let v = record["version"].as_str().context("missing version")?;
        ensure!(numeric(v).is_some(), "not a stable release");
        Ok(v.to_owned())
    }
    fn install(&self, local: &Local, version: &str) -> Result<()> {
        let spec = format!("{}@{version}", local.tool.package);
        let mut install = match &local.manager {
            Manager::Native(path) => {
                let mut cmd = Command::new(path);
                cmd.args(["install", version]);
                cmd
            }
            Manager::Bun(path, dir) => {
                let mut cmd = Command::new(path);
                cmd.env("BUN_INSTALL", dir).args([
                    "add",
                    "-g",
                    "--registry",
                    "https://registry.npmjs.org/",
                    &spec,
                ]);
                cmd
            }
            Manager::Npm(path, prefix) => {
                let mut cmd = Command::new(path);
                cmd.args([
                    "install",
                    "--global",
                    "--no-audit",
                    "--no-fund",
                    "--registry=https://registry.npmjs.org/",
                    "--prefix",
                ])
                .arg(prefix)
                .arg(&spec);
                cmd
            }
            Manager::Manual => bail!("manual installation"),
        };
        install
            .env_remove("NODE_OPTIONS")
            .env_remove("BUN_OPTIONS")
            .env_remove("COVE_CONTROL");
        run(install, 180, false)?;
        Ok(())
    }
}
#[derive(Clone, Serialize)]
struct Row {
    id: &'static str,
    current: String,
    latest: String,
    status: &'static str,
    #[serde(skip)]
    local: Local,
}
#[derive(Default)]
struct State {
    rows: Vec<Row>,
    check: Option<Instant>,
    checking: bool,
}
struct Inner {
    source: Box<dyn Source>,
    state: Mutex<State>,
    gate: Mutex<()>,
}
#[derive(Clone)]
pub struct Cache(Arc<Inner>);
impl Cache {
    pub fn system() -> Result<Self> {
        let home = PathBuf::from(std::env::var_os("HOME").context("missing home")?);
        let paths = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
        Ok(Self::new(Box::new(System { home, paths })))
    }
    fn new(source: Box<dyn Source>) -> Self {
        Self(Arc::new(Inner {
            source,
            state: Default::default(),
            gate: Default::default(),
        }))
    }
    pub fn rows(&self, force: bool) -> Value {
        let mut s = self.0.state.lock().unwrap();
        let age = if force { 3 } else { 6 * 3600 };
        if !s.checking
            && !s.rows.iter().any(|r| r.status == "installing")
            && s.check
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(age))
        {
            s.checking = true;
            s.check = Some(Instant::now());
            let src = &self.0.source;
            s.rows = TOOLS
                .iter()
                .filter_map(|tool| {
                    let local = src.local(*tool)?;
                    Some(Row {
                        id: tool.id,
                        current: local.current.clone(),
                        latest: String::new(),
                        status: if local.manager == Manager::Manual {
                            "disabled"
                        } else {
                            "checking"
                        },
                        local,
                    })
                })
                .collect();
            let this = self.clone();
            let tools: Vec<_> = s
                .rows
                .iter()
                .filter(|r| r.status == "checking")
                .map(|r| r.local.tool)
                .collect();
            std::thread::spawn(move || {
                std::thread::scope(|scope| {
                    for tool in tools {
                        let root = &this.0;
                        scope.spawn(move || {
                            let version = root.source.latest(tool).ok();
                            let mut state = root.state.lock().unwrap();
                            let Some(r) = state.rows.iter_mut().find(|r| r.id == tool.id) else {
                                return;
                            };
                            r.status = match version.filter(|s| numeric(s).is_some()) {
                                Some(v) if numeric(&v) > numeric(&r.current) => {
                                    r.latest = v;
                                    "ready"
                                }
                                Some(_) => "current",
                                None => "unknown",
                            };
                        });
                    }
                });
                this.0.state.lock().unwrap().checking = false;
            });
        }
        json!(s.rows)
    }
    pub fn busy(&self) -> bool {
        self.0
            .state
            .try_lock()
            .map(|state| state.rows.iter().any(|r| r.status == "installing"))
            .unwrap_or(true)
    }
    pub fn update(&self, req: &Value) -> Result<Value> {
        let mut state = self.0.state.lock().unwrap();
        let row = state
            .rows
            .iter_mut()
            .find(|r| req["tool"] == r.id)
            .context("unknown tool")?;
        ensure!(
            matches!(row.status, "ready" | "failed")
                && req["version"] == row.latest
                && numeric(&row.latest) > numeric(&row.current),
            "stale or unavailable version"
        );
        row.status = "installing";
        let job = row.clone();
        let root = self.0.clone();
        std::thread::spawn(move || {
            let _slot = root.gate.lock().unwrap();
            let source = &root.source;
            let tool = job.local.tool;
            let before = source.local(tool);
            let accepted = before.as_ref() == Some(&job.local)
                && source.latest(tool).as_ref().is_ok_and(|v| v == &job.latest);
            if accepted {
                let _ = source.install(&job.local, &job.latest);
            }
            let after = source.local(tool);
            let mut s = root.state.lock().unwrap();
            if let Some(r) = s.rows.iter_mut().find(|r| r.id == tool.id) {
                if let Some(current) = after.filter(|a| numeric(&a.current) >= numeric(&job.latest))
                {
                    r.current = current.current.clone();
                    r.local = current;
                    r.latest.clear();
                    r.status = "current";
                } else if !accepted {
                    r.latest.clear();
                    r.status = "unknown";
                    s.check = None;
                } else {
                    r.status = "failed";
                }
            }
        });
        Ok(json!(true))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    #[test]
    fn only_a_higher_stable_version() {
        assert!(numeric("2.10.0") > numeric("2.6.1"));
        for bad in [
            "2.0.0-beta",
            "1.2",
            "3.04.1",
            "v2",
            "+4.0.0",
            "3.2.1 /tmp",
            "1.2.4\n",
            "0.0.0;echo hi",
        ] {
            assert!(numeric(bad).is_none());
        }
    }
    fn executable(file: &Path, script: &str) {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, script).unwrap();
        fs::set_permissions(file, fs::Permissions::from_mode(0o700)).unwrap();
    }
    #[test]
    fn wrappers_are_never_run_and_global_packages_are_scoped() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().canonicalize().unwrap();
        let log = home.join("arguments");
        let first = home.join(".local/bin");
        let second = home.join(".bun/bin");
        let env = System {
            home: home.clone(),
            paths: vec![first.clone(), second.clone()],
        };
        executable(
            &first.join("codex"),
            &format!("#!/bin/sh\ntouch '{}'\n", log.display()),
        );
        let manager = format!("#!/bin/sh\nprintf '%s\\n' \"$@\" >'{}'\n", log.display());
        let installed = home.join(".local/share/claude/versions/2.1.0");
        executable(&installed, &manager);
        symlink(&installed, first.join("claude")).unwrap();
        let wrapper = env.local(TOOLS[1]).unwrap();
        assert_eq!(wrapper.manager, Manager::Manual);
        assert!(env.install(&wrapper, "9.0.0").is_err());
        assert!(!log.exists());
        let original = env.local(TOOLS[0]).unwrap();
        assert_eq!(original.current, "2.1.0");
        env.install(&original, "2.2.0").unwrap();
        assert_eq!(fs::read_to_string(&log).unwrap(), "install\n2.2.0\n");
        for (i, manager_id, base, bin) in [
            (2, "bun", ".bun/install/global", &second),
            (3, "npm", ".local/lib", &first),
        ] {
            let pkg = home.join(base).join("node_modules").join(TOOLS[i].package);
            let cli = pkg.join("dist/entry.mjs");
            executable(&cli, "#!/bin/sh\nexit 1\n");
            executable(&bin.join(manager_id), &manager);
            fs::write(pkg.join("package.json"),json!({"name":TOOLS[i].package,"bin":{(TOOLS[i].id):"dist/entry.mjs"},"version":"1.0.0"}).to_string()).unwrap();
            symlink(&cli, bin.join(TOOLS[i].id)).unwrap();
            let local = env.local(TOOLS[i]).unwrap();
            assert_eq!(local.current, "1.0.0");
            env.install(&local, "2.0.1").unwrap();
            let got = fs::read_to_string(&log).unwrap();
            assert_eq!(
                got.lines().last().unwrap(),
                format!("{}@2.0.1", TOOLS[i].package)
            );
            fs::write(
                pkg.join("package.json"),
                r#"{"name":"unrelated-package","version":"1.0.0"}"#,
            )
            .unwrap();
            assert_eq!(env.local(TOOLS[i]).unwrap().manager, Manager::Manual);
        }
    }
    #[derive(Default)]
    struct Fixtures {
        installs: AtomicUsize,
        channel: Mutex<String>,
        current: Mutex<String>,
    }
    impl Source for Arc<Fixtures> {
        fn local(&self, tool: Tool) -> Option<Local> {
            (tool.id == "claude").then(|| Local {
                tool,
                current: self.current.lock().unwrap().clone(),
                manager: Manager::Native("/test".into()),
                launch: "/test".into(),
            })
        }
        fn latest(&self, _: Tool) -> Result<String> {
            Ok(self.channel.lock().unwrap().clone())
        }
        fn install(&self, _: &Local, version: &str) -> Result<()> {
            if self.installs.fetch_add(1, Ordering::SeqCst) > 0 {
                *self.current.lock().unwrap() = version.to_string();
            }
            Ok(())
        }
    }
    fn wait(c: &Cache, status: &str) {
        let now = Instant::now();
        loop {
            if c.0
                .state
                .lock()
                .unwrap()
                .rows
                .iter()
                .any(|r| r.status == status)
            {
                return;
            }
            assert!(now.elapsed() < Duration::from_secs(2), "missing {status}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    #[test]
    fn do_not_trust_a_successful_exit_or_a_stale_request() {
        let src = Arc::new(Fixtures::default());
        *src.current.lock().unwrap() = "1.0.0".into();
        *src.channel.lock().unwrap() = "1.2.0".into();
        let c = Cache::new(Box::new(src.clone()));
        let instruction = json!({"tool":"claude","version":"1.2.0"});
        assert!(c.update(&instruction).is_err());
        c.rows(true);
        wait(&c, "ready");
        assert!(c
            .update(&json!({"tool":"claude","version":"1.2.0 --flag"}))
            .is_err());
        assert!(c
            .update(&json!({"tool":"other","version":"1.2.0"}))
            .is_err());
        assert!(!c.rows(false).to_string().contains("/test"));
        c.update(&instruction).unwrap();
        wait(&c, "failed");
        c.update(&instruction).unwrap();
        wait(&c, "current");
        assert!(c.update(&instruction).is_err());
        assert_eq!(src.installs.load(Ordering::SeqCst), 2);
        let other = Cache::new(Box::new(src.clone()));
        *src.channel.lock().unwrap() = "1.3.0".into();
        other.rows(true);
        wait(&other, "ready");
        *src.channel.lock().unwrap() = "1.4.0".into();
        other
            .update(&json!({"tool":"claude","version":"1.3.0"}))
            .unwrap();
        wait(&other, "unknown");
        assert_eq!(src.installs.load(Ordering::SeqCst), 2);
    }
}
