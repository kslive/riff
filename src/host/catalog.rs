//! User-scoped sources and explicitly enabled tools in trusted project folders.
//! Never send server credentials or command lines to a connected client.
mod filter;
mod sources;
pub(super) use sources::Inventory;
mod http;
pub mod models;
pub(super) mod omp;
use super::{journal, Profile};
use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Clone, Deserialize)]
struct Entry {
    #[serde(flatten)]
    endpoint: http::Endpoint,
    #[serde(skip)]
    filter: filter::Filter,
    #[serde(default)]
    env_vars: Vec<String>,
    #[serde(default)]
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    cwd: Option<PathBuf>,
}
#[derive(Default)]
pub struct Catalog {
    servers: BTreeMap<String, Entry>,
    disabled: BTreeSet<String>,
    codex_urls: BTreeSet<String>,
    project: Option<PathBuf>,
    scopes: BTreeMap<PathBuf, Value>,
    watch: Vec<PathBuf>,
    pub unavailable: usize,
    pub(crate) control: Option<PathBuf>,
    pub(crate) skill_control: Option<PathBuf>,
    pub(crate) worker_actions: bool,
    pub(crate) power_actions: bool,
    pub(crate) claude_progress: bool,
}
fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default()
}
pub fn search_path() -> Option<std::ffi::OsString> {
    let base = home();
    let mut bins = Vec::new();
    if base.is_absolute() {
        for dir in [
            ".local/bin",
            ".bun/bin",
            ".cargo/bin",
            ".npm-global/bin",
            "Library/pnpm",
            ".volta/bin",
            ".local/share/mise/shims",
            ".asdf/shims",
            ".npm/bin",
            "Library/Android/sdk/platform-tools",
        ] {
            bins.push(base.join(dir));
        }
    }
    bins.extend(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ));
    if base.is_absolute() {
        let mut nodes = Vec::new();
        if let Ok(entries) = base.join(".nvm/versions/node").read_dir() {
            for ent in entries.flatten().take(256) {
                let name = ent.file_name();
                let Some(version) = name.to_str().and_then(|s| s.strip_prefix('v')) else {
                    continue;
                };
                let Ok(nums) = version
                    .split('.')
                    .map(str::parse::<u32>)
                    .collect::<Result<Vec<_>, _>>()
                else {
                    continue;
                };
                if nums.len() == 3 {
                    nodes.push((nums, ent.path().join("bin")))
                }
            }
        }
        nodes.sort_unstable();
        bins.extend(nodes.into_iter().rev().take(8).map(|(_, d)| d))
    }
    let mut seen = BTreeSet::new();
    bins.retain(|p| {
        p.is_absolute()
            && !p.as_os_str().as_encoded_bytes().contains(&b':')
            && seen.insert(p.clone())
    });
    std::env::join_paths(bins).ok()
}
pub fn directory() -> PathBuf {
    std::env::var_os("COVE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".config/cove"))
}
fn expand(s: &str) -> String {
    s.strip_prefix("~/")
        .map(|v| home().join(v).to_string_lossy().to_string())
        .unwrap_or_else(|| s.to_string())
}
fn server_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 54
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        && s != "cove"
}
fn user_file(path: &Path) -> Result<Value> {
    let stat = path.metadata()?;
    ensure!(
        stat.is_file() && stat.len() < 8_388_608,
        "unexpected config size"
    );
    let text = std::fs::read_to_string(path)?;
    if path.extension() == Some(OsStr::new("toml")) {
        Ok(toml::from_str::<Value>(&text)?)
    } else {
        Ok(serde_json::from_str(&text)?)
    }
}
impl Catalog {
    pub fn load() -> Self {
        Self::read(&home(), &directory())
    }
    fn import(&mut self, raw: &Value, explicit: bool) {
        let Some(items) = raw.as_object() else { return };
        for (name, v) in items {
            if !server_name(name) {
                continue;
            }
            if v["enabled"] == false || v["disabled"] == true {
                self.servers.remove(name);
                self.disabled.insert(name.clone());
                continue;
            }
            if self.disabled.contains(name) && !explicit {
                continue;
            }
            if self.servers.contains_key(name) && !explicit {
                continue;
            }
            if self.servers.len() >= 64 {
                self.unavailable += 1;
                continue;
            }
            let Ok(mut srv) = serde_json::from_value::<Entry>(v.clone()) else {
                self.unavailable += 1;
                continue;
            };
            let Ok(filter) = filter::Filter::from_entry(v) else {
                self.unavailable += 1;
                continue;
            };
            srv.filter = filter;
            let http = !srv.endpoint.url.is_empty();
            if (http && (!srv.command.trim().is_empty() || !srv.endpoint.valid()))
                || (!http && srv.command.trim().is_empty())
                || !srv.env_vars.iter().all(|v| http::env_key(v))
                || srv.command.contains('\0')
                || srv
                    .env
                    .keys()
                    .any(|k| k.contains(['=', '\0']) || k.is_empty())
            {
                self.unavailable += 1;
                continue;
            }
            self.servers.insert(name.clone(), srv);
        }
    }
    pub fn count(&self) -> usize {
        self.servers.len()
    }
    pub fn http_count(&self) -> usize {
        self.servers
            .values()
            .filter(|s| !s.endpoint.url.is_empty())
            .count()
    }
    pub fn run(&self, key: &str) -> Result<()> {
        let entry = self.servers.get(key).context("MCP server unavailable")?;
        if !entry.endpoint.url.is_empty() {
            return entry.endpoint.run(&entry.filter);
        }
        let mut command = Command::new(expand(&entry.command));
        command.args(&entry.args);
        command.envs(&entry.env);
        if let Some(dir) = entry.cwd.as_ref() {
            command.current_dir(expand(&dir.to_string_lossy()));
        }
        if entry.filter.active() {
            return entry.filter.stdio(&mut command);
        }
        Err(command.exec().into())
    }
    pub fn manifest(&self, state: &Path, run: &str) -> Result<Value> {
        ensure!(
            journal::id(run) && state.is_absolute(),
            "invalid session binding"
        );
        let executable = std::env::current_exe()?.to_string_lossy().to_string();
        let mut servers = serde_json::Map::new();
        servers.insert(
            "cove".into(),
            json!({"command":executable,"args":["mcp","--state",state,"--run",run]}),
        );
        if let Some(path) = &self.control {
            servers.get_mut("cove").unwrap()["args"]
                .as_array_mut()
                .unwrap()
                .extend([json!("--control"), json!(path)]);
        } else if let Some(path) = &self.skill_control {
            servers.get_mut("cove").unwrap()["args"]
                .as_array_mut()
                .unwrap()
                .extend([json!("--skill-control"), json!(path)]);
        }
        for (name, entry) in &self.servers {
            if entry.filter.inventory_only {
                continue;
            }
            let args = match &self.project {
                Some(root) => json!(["attach", name, "--project", root]),
                None => json!(["attach", name]),
            };
            servers.insert(name.clone(), json!({"command":executable,"args":args}));
        }
        Ok(Value::Object(servers))
    }
    pub fn acp(&self, state: &Path, run: &str) -> Result<Vec<Value>> {
        Ok(self
            .manifest(state, run)?
            .as_object()
            .unwrap()
            .iter()
            .map(|(name, v)| json!({"name":name,"command":v["command"],"args":v["args"],"env":[]}))
            .collect())
    }
    pub fn launch(&self, p: &Profile, state: &Path, run: &str, slot: usize) -> Result<Vec<String>> {
        let mut args = p.command_line();
        if let Some(model) = &p.model {
            args.extend(["--model".into(), model.clone()]);
        }
        let servers = self.manifest(state, run)?;
        // Only the run-bound, built-in stdio server receives this preset. These
        // tools update the active run or read state available to this room.
        // Never infer trust from a prompt or apply it to a user-supplied server.
        let mut tools = vec![
            "skill_read",
            "progress_read",
            "progress_start",
            "progress_question",
            "progress_report",
            "progress_finish",
            "terminal_status",
            "worker_list",
            "worker_read",
            "plugin_list",
            "plugin_open",
            "myness_open",
            "visual_show",
            "sessions_list",
            "session_read",
            "agent_catalog",
            "agent_connect",
            "agent_group_create",
        ];
        if self.worker_actions {
            tools.extend(["worker_start", "worker_stop"]);
        }
        if super::chats::assistant::reserved(run) && self.control.is_some() {
            tools.extend([
                "workspace_sessions",
                "workspace_status",
                "tasks_list",
                "macs_list",
            ]);
        } else if self.control.is_some() {
            tools.extend(["myness_status", "power_open", "power_read"]);
            if self.power_actions {
                tools.extend(["power_assess", "power_start", "power_stop"])
            }
        }
        match p.adapter() {
            Some("claude") => {
                let exe = std::env::current_exe()?;
                let slot = super::usage::claude::slot(p, slot);
                let status = format!(
                    "{} claude-status --state {} --slot {slot}",
                    quote(&exe),
                    quote(state)
                );
                // Ask the CLI for the provider's display summaries only in this Riff process.
                let mut settings = json!({"showThinkingSummaries":true,"statusLine":{"type":"command","command":status}});
                let instructions: String = if self.claude_progress {
                    settings["hooks"] = json!({"PostToolUse":[{
                        "matcher":"^(Bash|Read|Write|Edit|MultiEdit|Glob|Grep|Agent|Task|TaskOutput|TaskUpdate|mcp__cove__worker_read)$",
                        "hooks":[{"type":"command","command":format!("{} claude-progress",quote(&exe)),"timeout":3}]
                    }]});
                    for event in ["SubagentStart", "SubagentStop"] {
                        settings["hooks"][event] = json!([{"hooks":[{
                            "type":"command","command":format!("{} claude-subagent",quote(&exe)),"timeout":3
                        }]}]);
                    }
                    concat!(include_str!("../../agents/guide.md"), "\n\nIn Claude Code, TodoWrite, TaskUpdate, agent messages and chat text do not update Riff Progress. Use mcp__cove__progress_read and mcp__cove__progress_report directly. Confirm the returned revision and step IDs before saying Progress was updated.").to_owned()
                } else {
                    include_str!("../../agents/guide.md").into()
                };
                args.extend([
                    "--allowedTools".into(),
                    tools
                        .iter()
                        .map(|name| format!("mcp__cove__{name}"))
                        .collect::<Vec<_>>()
                        .join(" "),
                    "--settings".into(),
                    settings.to_string(),
                    "--append-system-prompt".into(),
                    instructions,
                    "--mcp-config".into(),
                    json!({"mcpServers":servers}).to_string(),
                ]);
            }
            Some("codex") => {
                // Orca's Progress and Myness Bridge skills target a different
                // application. Scope the exclusions to this Riff child process.
                args.extend([
                    "-c".into(),
                    r#"skills.config=[{name="orca-progress",enabled=false},{name="myness",enabled=false}]"#.into(),
                ]);
                for name in tools {
                    args.extend([
                        "-c".into(),
                        format!("mcp_servers.cove.tools.{name}.approval_mode=\"approve\""),
                    ]);
                }
                for (name, v) in servers.as_object().unwrap() {
                    if name != "cove"
                        && self.codex_urls.contains(name)
                        && !p.argv.iter().any(|a| a.starts_with("CODEX_HOME="))
                    {
                        // Leave the provider's own URL/OAuth transport intact.
                        continue;
                    }
                    if let Some(server) = self.servers.get(name) {
                        let env: Vec<_> = server
                            .env_vars
                            .iter()
                            .map(|s| s.as_str())
                            .chain(server.endpoint.vars())
                            .collect();
                        if !env.is_empty() {
                            args.extend([
                                "-c".into(),
                                format!("mcp_servers.{name}.env_vars={}", json!(env)),
                            ]);
                        }
                    }
                    for field in ["command", "args"] {
                        args.extend([
                            "-c".into(),
                            format!("mcp_servers.{name}.{field}={}", v[field]),
                        ])
                    }
                }
                args.extend([
                    "-c".into(),
                    format!(
                        "developer_instructions={}",
                        json!(include_str!("../../agents/guide.md"))
                    ),
                ]);
            }
            Some("omp" | "kimi") => bail!("this profile uses the structured chat adapter"),
            None => {}
            _ => bail!("unknown profile adapter"),
        }
        Ok(args)
    }
}
fn quote(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
}
impl Profile {
    pub fn command_line(&self) -> Vec<String> {
        self.argv
            .iter()
            .map(|arg| {
                if let Some((key, value)) = arg.split_once('=') {
                    if matches!(
                        key,
                        "CLAUDE_CONFIG_DIR"
                            | "CODEX_HOME"
                            | "OMP_HOME"
                            | "KIMI_HOME"
                            | "KIMI_CODE_HOME"
                    ) {
                        return format!("{key}={}", expand(value));
                    }
                }
                expand(arg)
            })
            .collect()
    }
    pub fn adapter(&self) -> Option<&str> {
        self.tools.as_deref().or_else(|| {
            let bin = Path::new(self.argv.first()?).file_name()?.to_str()?;
            matches!(bin, "codex" | "claude" | "omp" | "kimi").then_some(bin)
        })
    }
    pub(super) fn can_login(&self) -> bool {
        matches!(self.adapter(), Some("codex" | "claude"))
            || (self.argv == ["kimi"] && self.adapter() == Some("kimi"))
            || (self.argv == ["omp"] && self.adapter() == Some("omp"))
    }
    pub fn codex_server(&self) -> bool {
        self.adapter() == Some("codex") && self.app_server.unwrap_or(true)
    }
    pub fn permissions(&self, opt: &super::Options) -> Vec<&'static str> {
        let mut list = vec!["ask"];
        let claude = self.adapter() == Some("claude");
        if claude {
            list.push("accept-edits");
        }
        if claude || self.codex_server() {
            list.push("auto");
        }
        if claude || self.codex_server() || matches!(self.adapter(), Some("kimi" | "omp")) {
            // Only a workspace with an interactive shell already granted by
            // the owner may advertise full file and network access.
            if opt
                .profiles
                .iter()
                .any(|p| p.id == "shell" && p.adapter().is_none())
            {
                if self.adapter() == Some("kimi") {
                    list.push("auto");
                }
                list.push("full-access");
            }
        }
        list
    }
    pub fn slot(&self, profiles: &[Self]) -> usize {
        // Model shortcuts using the same native CLI share one login.
        let profile = if self.adapter() == Some("claude") && self.argv == ["claude"] {
            profiles
                .iter()
                .find(|p| p.adapter() == Some("claude") && p.argv == self.argv)
                .unwrap_or(self)
        } else {
            self
        };
        1 + profiles
            .iter()
            .take_while(|r| r.id != profile.id)
            .filter(|r| r.adapter() == self.adapter())
            .count()
    }
}
#[derive(Clone)]
pub struct Scanner(std::sync::Arc<ScanState>);
struct ScanState {
    fixed: Vec<Profile>,
    snapshot: std::sync::RwLock<Vec<Profile>>,
    scanned: std::sync::Mutex<Option<std::time::Instant>>,
}
impl Scanner {
    fn read(fixed: &[Profile]) -> Result<Vec<Profile>> {
        let mut list = profiles()?;
        for p in &mut list {
            if p.tools.is_none() {
                p.tools = p.adapter().map(str::to_string)
            }
        }
        // Explicit and terminal launchers retain their original semantics.
        list.extend_from_slice(fixed);
        super::Host::validate_profiles(&list)?;
        Ok(list)
    }
    pub fn new(fixed: Vec<Profile>) -> Result<Self> {
        let initial = Self::read(&fixed)?;
        Ok(Self(std::sync::Arc::new(ScanState {
            fixed,
            snapshot: std::sync::RwLock::new(initial),
            scanned: Default::default(),
        })))
    }
    pub fn current(&self) -> Vec<Profile> {
        self.0.snapshot.read().unwrap().clone()
    }
    pub(super) fn rescan(&self) -> Result<()> {
        let mut last = self.0.scanned.lock().unwrap();
        if last.is_some_and(|t| t.elapsed().as_secs() < 4) {
            return Ok(());
        }
        let mut next = Self::read(&self.0.fixed)?;
        if let Some(old) = self
            .0
            .snapshot
            .read()
            .unwrap()
            .iter()
            .find(|p| p.argv == ["claude"])
        {
            for p in next.iter_mut().filter(|p| p.argv == ["claude"]) {
                p.discovery.reuse_claude(&old.discovery);
            }
        }
        models::refresh(&next);
        *self.0.snapshot.write().unwrap() = next;
        *last = Some(std::time::Instant::now());
        Ok(())
    }
}
pub fn profiles() -> Result<Vec<Profile>> {
    let path = directory().join("profiles.json");
    let mut list: Vec<Profile> = if path.exists() {
        serde_json::from_value(user_file(&path)?)
            .map_err(|_| anyhow::anyhow!("invalid profiles.json"))?
    } else {
        vec![]
    };
    for (program, label) in [
        ("codex", "Codex"),
        ("claude", "Claude"),
        ("omp", "OMP"),
        ("kimi", "Kimi"),
    ] {
        if list.iter().any(|v| v.id == program) {
            continue;
        }
        let installed = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute())
            .map(|p| p.join(program))
            .any(|p| p.is_file() && rustix::fs::access(p, rustix::fs::Access::EXEC_OK).is_ok());
        if installed {
            list.push(Profile {
                id: program.into(),
                label: label.into(),
                argv: vec![program.into()],
                tools: Some(program.into()),
                model: None,
                app_server: None,
                models: vec![],
                discovery: Default::default(),
            })
        }
    }
    if list.iter().any(|p| p.id == "omp" && p.argv == ["omp"]) {
        omp::discover(&home(), &mut list);
    }
    models::populate(&home(), &mut list);
    Ok(list)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_catalog_for_every_route() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join(".config/cove");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir(home.path().join(".codex")).unwrap();
        std::fs::write(home.path().join(".codex/config.toml"),"[mcp_servers.test]\ncommand = 'first'\n[mcp_servers.off]\ncommand='missing'\nenabled=false").unwrap();
        std::fs::write(dir.join("mcp.json"),r#"{"mcpServers":{"test":{"command":"other","env":{"SECRET":"never-in-arguments"}},"with_url":{"url":"https://example.invalid"}}}"#).unwrap();
        let src = Catalog::read(home.path(), &dir);
        assert_eq!(src.count(), 2);
        assert_eq!(src.http_count(), 1);
        assert_eq!(src.servers["test"].command, "other");
        let entries = src.acp(home.path(), "sample").unwrap();
        assert_eq!(entries.len(), 3);
        assert!(!json!(entries).to_string().contains("SECRET"));
        for cmd in ["claude", "codex"] {
            let p = Profile {
                id: cmd.into(),
                label: cmd.into(),
                tools: None,
                model: None,
                app_server: None,
                models: vec![],
                discovery: Default::default(),
                argv: vec![cmd.into()],
            };
            let launch = src.launch(&p, home.path(), "sample", 1).unwrap().join(" ");
            assert_eq!(
                launch.contains(r#"skills.config=[{name="orca-progress",enabled=false},{name="myness",enabled=false}]"#),
                cmd == "codex"
            );
            assert!(launch.contains("mcp__cove__progress_read"));
            let allowed = |tool: &str| {
                if cmd == "codex" {
                    format!("mcp_servers.cove.tools.{tool}.approval_mode=\"approve\"")
                } else {
                    format!("mcp__cove__{tool}")
                }
            };
            assert!(
                launch.contains(&allowed("progress_report"))
                    && !launch.contains(&allowed("workspace_sessions"))
            );
            assert!(
                !launch.contains(&allowed("worker_start"))
                    && !launch.contains(&allowed("plugin_publish"))
            );
            let hub = Catalog {
                control: Some(home.path().join("control")),
                ..Default::default()
            };
            let regular = hub.launch(&p, home.path(), "sample", 1).unwrap();
            let preset = |tool: &str| {
                if cmd == "codex" {
                    regular.contains(&allowed(tool))
                } else {
                    regular.windows(2).any(|a| {
                        a[0] == "--allowedTools"
                            && a[1].split_whitespace().any(|t| t == allowed(tool))
                    })
                }
            };
            assert!(preset("myness_status") && !preset("myness_request_access"));
            assert!(preset("power_read") && preset("power_open") && !preset("power_start"));
            let assistant = hub
                .launch(&p, home.path(), "chat-hub-demo", 1)
                .unwrap()
                .join(" ");
            assert!(
                assistant.contains(&allowed("workspace_sessions"))
                    && assistant.contains(&allowed("workspace_status"))
            );
            assert!(!assistant.contains(&allowed("workspace_prompt")));
            assert!(
                launch.contains("test")
                    && launch.contains("cove")
                    && !launch.contains("never-in-arguments")
                    && !launch.contains("https://example.invalid")
            )
        }
    }
}
