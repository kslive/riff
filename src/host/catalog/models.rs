//! Public model metadata. Read only model declarations. Never evaluate provider
//! settings, launch a chat, or run account wrappers to populate a picker.
use super::{omp::owner_file, Profile};
use crate::host::preferences::{valid_model, ModelCapabilities};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::io::{Read, Seek};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use wait_timeout::ChildExt;

type Table = BTreeMap<String, ModelCapabilities>;
type ClaudeTables = Arc<Mutex<BTreeMap<String, Arc<Table>>>>;
#[derive(Clone, Default)]
pub struct Discovery {
    local: Arc<Table>,
    // Every profile of the same OMP install shares one asynchronous query.
    fresh: Option<Arc<OnceLock<Table>>>,
    // Login-specific tables shared by clones of this scanner. A snapshot
    // always uses a single immutable table for both choices and capabilities.
    claude: Option<ClaudeTables>,
}
impl Discovery {
    pub(super) fn reuse_claude(&mut self, older: &Self) {
        if self.claude.is_some() && older.claude.is_some() {
            self.claude.clone_from(&older.claude);
        }
    }
    pub(in crate::host) fn select_claude(&mut self, id: &str) {
        if let Some(tables) = &self.claude {
            self.local = tables.lock().unwrap().get(id).cloned().unwrap_or_default();
        }
    }
    pub(in crate::host) fn update_claude(&self, id: &str, models: Table) {
        if let Some(tables) = &self.claude {
            let mut tables = tables.lock().unwrap();
            if models.is_empty() {
                tables.remove(id);
            } else {
                tables.insert(id.to_owned(), Arc::new(models));
            }
        }
    }
    pub(in crate::host) fn claude_choices(&self) -> impl Iterator<Item = &String> {
        self.local.keys().filter(|s| !s.is_empty())
    }
    pub(in crate::host) fn get(&self, name: &str) -> Option<&ModelCapabilities> {
        self.fresh
            .as_ref()
            .and_then(|v| v.get())
            .and_then(|v| v.get(name))
            .or_else(|| self.local.get(name))
    }
    pub(crate) fn available(&self) -> Option<impl Iterator<Item = &String>> {
        Some(self.fresh.as_ref()?.get()?.keys())
    }
}
fn label(name: &str) -> Option<String> {
    let s = name.trim();
    (!s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control)).then(|| s.to_owned())
}
fn levels(values: &[String]) -> Vec<String> {
    let mut levels = Vec::new();
    for level in values.iter().take(24) {
        if !level.is_empty()
            && level.len() <= 32
            && level
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            && !matches!(level.as_str(), "auto" | "off")
            && !levels.contains(level)
        {
            levels.push(level.clone());
        }
    }
    levels
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct KimiConfig {
    default_model: String,
    models: BTreeMap<String, KimiModel>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct KimiModel {
    display_name: String,
    max_context_size: Option<u64>,
    capabilities: Vec<String>,
    support_efforts: Vec<String>,
    default_effort: Option<String>,
}
fn kimi(home: &Path, p: &mut Profile) -> Option<()> {
    let path = home.join(".kimi-code");
    let path = p
        .command_line()
        .iter()
        .find_map(|s| {
            s.strip_prefix("KIMI_CODE_HOME=")
                .map(std::path::PathBuf::from)
        })
        .or_else(|| std::env::var_os("KIMI_CODE_HOME").map(Into::into))
        .unwrap_or(path);
    let mut raw = zeroize::Zeroizing::new(String::new());
    owner_file(&path, "config.toml", false, 1_048_576)
        .or_else(|| {
            if path == home.join(".kimi-code") {
                owner_file(home, ".kimi/config.toml", false, 1_048_576)
            } else {
                None
            }
        })?
        .take(1_048_577)
        .read_to_string(&mut raw)
        .ok()?;
    let config = toml::from_str::<KimiConfig>(&raw).ok()?;
    let mut table = Table::new();
    for (id, m) in config
        .models
        .into_iter()
        .filter(|(k, _)| valid_model(k))
        .take(96)
    {
        let mut efforts = levels(&m.support_efforts);
        let always = m.capabilities.iter().any(|s| s == "always_thinking");
        if !always && (m.capabilities.iter().any(|s| s == "thinking") || !efforts.is_empty()) {
            if efforts.is_empty() {
                efforts.push("on".to_owned());
            }
            efforts.insert(0, "off".into());
        }
        let default_effort = m
            .default_effort
            .filter(|s| efforts.contains(s))
            .or_else(|| efforts.get(efforts.len() / 2).cloned());
        table.insert(
            id,
            ModelCapabilities {
                title: label(&m.display_name),
                window: m.max_context_size.filter(|v| *v > 0),
                efforts,
                default_effort,
                ..Default::default()
            },
        );
    }
    if p.models.is_empty() {
        p.models = table.keys().cloned().collect();
    }
    if p.model.is_none() && p.models.contains(&config.default_model) {
        p.model = Some(config.default_model);
    }
    p.discovery.local = Arc::new(table);
    Some(())
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct FileModels {
    providers: BTreeMap<String, Provider>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Provider {
    models: Vec<Entry>,
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Entry {
    provider: String,
    id: String,
    name: String,
    context_window: Option<u64>,
    reasoning: bool,
    thinking: Option<Thinking>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Thinking {
    List(Vec<String>),
    Object {
        #[serde(default)]
        efforts: Vec<String>,
    },
}
impl Entry {
    fn insert(self, provider: &str, table: &mut Table) {
        let id = format!("{provider}/{}", self.id);
        if self.id.is_empty() || !valid_model(&id) || provider.is_empty() || provider.contains('/')
        {
            return;
        }
        let mut efforts = match self.thinking {
            Some(Thinking::List(list) | Thinking::Object { efforts: list }) => levels(&list),
            _ => vec![],
        };
        let default_effort = if self.reasoning || !efforts.is_empty() {
            efforts.insert(0, "auto".into());
            efforts.insert(0, "off".into());
            Some("auto".into())
        } else {
            None
        };
        table.insert(
            id,
            ModelCapabilities {
                title: label(&self.name),
                window: self.context_window.filter(|n| *n > 0),
                efforts,
                default_effort,
                ..Default::default()
            },
        );
    }
}
fn read_yaml(home: &Path, file: &str) -> Option<FileModels> {
    serde_yaml_ng::from_reader(owner_file(home, file, false, 1_048_576)?.take(1_048_577)).ok()
}
fn extend_omp(home: &Path, file: &str, table: &mut Table) {
    if let Some(settings) = read_yaml(home, file) {
        for (provider, items) in settings.providers.into_iter().take(64) {
            for item in items.models.into_iter().take(96) {
                item.insert(&provider, table);
            }
        }
    }
}
pub(super) fn import_omp(home: &Path, file: &str, profile: &mut Profile) {
    let path = Path::new(file);
    if path.file_name().is_none_or(|s| s != "models.yml")
        || !path
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return;
    }
    let mut table = Table::new();
    extend_omp(home, file, &mut table);
    table.retain(|name, _| profile.models.contains(name));
    profile.discovery.local = Arc::new(table);
}
fn query(mut cmd: Command, seconds: u64) -> Option<Vec<u8>> {
    let mut file = tempfile::tempfile().ok()?;
    let mut child = cmd
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(file.try_clone().ok()?)
        .spawn()
        .ok()?;
    if !matches!(child.wait_timeout(Duration::from_secs(seconds)),Ok(Some(status)) if status.success())
    {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    if file.metadata().ok()?.len() > 4_194_304 {
        return None;
    }
    file.rewind().ok()?;
    let mut buf = Vec::new();
    file.take(4_194_305).read_to_end(&mut buf).ok()?;
    Some(buf)
}
// Dedicated profiles don't appear in the main OMP catalogue. Project only
// model columns from the installed cache, never headers, URLs or auth data.
fn from_cache(home: &Path, file: &str, provider: &str) -> Table {
    let mut table = Table::new();
    if owner_file(home, file, false, 128 * 1024 * 1024).is_none()
        || !matches!(provider, "anthropic" | "zai" | "kimi-code")
    {
        return table;
    }
    let mut cmd = Command::new("/usr/bin/sqlite3");
    cmd.args(["-batch","-init","/dev/null","-safe","-readonly","-json"]).arg(home.join(file)).arg(format!(
        "SELECT value->>'$.id' AS id,value->>'$.name' AS name,value->>'$.contextWindow' AS contextWindow,
        value->>'$.reasoning' AS reasoning,value->>'$.thinking.efforts' AS levels
        FROM json_each((SELECT models FROM model_cache WHERE provider_id='{provider}' ORDER BY updated_at DESC LIMIT 1)) LIMIT 96"));
    if let Some(items) =
        query(cmd, 2).and_then(|buf| serde_json::from_slice::<Vec<serde_json::Value>>(&buf).ok())
    {
        for m in items {
            let Some(id) = m["id"].as_str() else { continue };
            Entry {
                id: id.into(),
                name: m["name"].as_str().unwrap_or_default().into(),
                context_window: m["contextWindow"].as_u64(),
                reasoning: m["reasoning"] == 1,
                thinking: m["levels"]
                    .as_str()
                    .and_then(|v| serde_json::from_str(v).ok()),
                ..Default::default()
            }
            .insert(provider, &mut table);
        }
    }
    table
}
fn codex_default(home: &Path, p: &mut Profile) -> Option<()> {
    #[derive(Deserialize)]
    struct Defaults {
        model: String,
        model_reasoning_effort: Option<String>,
    }
    let path = p
        .command_line()
        .iter()
        .find_map(|s| s.strip_prefix("CODEX_HOME=").map(std::path::PathBuf::from))
        .or_else(|| std::env::var_os("CODEX_HOME").map(Into::into))
        .unwrap_or_else(|| home.join(".codex"));
    let mut raw = zeroize::Zeroizing::new(String::new());
    owner_file(&path, "config.toml", false, 1_048_576)?
        .take(1_048_577)
        .read_to_string(&mut raw)
        .ok()?;
    let defaults = toml::from_str::<Defaults>(&raw).ok()?;
    if !valid_model(&defaults.model) {
        return None;
    }
    // Preserve only the explicit preference, never a frozen list of capabilities.
    let caps = ModelCapabilities {
        default_effort: defaults.model_reasoning_effort,
        ..Default::default()
    };
    p.discovery.local = Arc::new(Table::from([(defaults.model.clone(), caps)]));
    p.model = Some(defaults.model);
    Some(())
}
pub(super) fn populate(home: &Path, profiles: &mut [Profile]) {
    let claude: ClaudeTables = Default::default();
    for p in profiles
        .iter_mut()
        .filter(|p| p.adapter() == Some("claude") && p.argv == ["claude"])
    {
        p.discovery.claude = Some(claude.clone());
    }
    for p in profiles
        .iter_mut()
        .filter(|p| p.adapter() == Some("codex") && p.model.is_none() && p.id == "codex")
    {
        let _ = codex_default(home, p);
    }
    for p in profiles.iter_mut().filter(|p| p.adapter() == Some("kimi")) {
        let _ = kimi(home, p);
    }
    if !profiles.iter().any(|p| p.argv == ["omp"] && p.id == "omp") {
        return;
    }
    let mut main = Table::new();
    let mut zai = Table::new();
    let mut claude = Table::new();
    for (family, file, provider, table) in [
        (
            "omp-claude-",
            ".omp/agent/models.db",
            "anthropic",
            &mut claude,
        ),
        ("omp-zai", ".config/zai/omp/models.db", "zai", &mut zai),
        ("omp-kimi", ".omp/agent/models.db", "kimi-code", &mut main),
    ] {
        if profiles.iter().any(|p| p.id.starts_with(family)) {
            table.extend(from_cache(home, file, provider));
        }
    }
    for (file, table) in [
        (".omp/agent/models.yml", &mut main),
        (".config/zai/omp/models.yml", &mut zai),
    ] {
        extend_omp(home, file, table);
    }
    let main = Arc::new(main);
    let zai = Arc::new(zai);
    let claude = Arc::new(claude);
    let fresh = Arc::new(OnceLock::new());
    let initial: Vec<String> = profiles
        .iter()
        .filter(|v| v.argv == ["omp"] && matches!(v.id.as_str(), "omp-kimi" | "omp-deepseek"))
        .flat_map(|p| p.models.iter().cloned())
        .collect();
    for p in profiles.iter_mut().filter(|p| p.adapter() == Some("omp")) {
        if p.argv == ["omp"] && matches!(p.id.as_str(), "omp" | "omp-deepseek" | "omp-kimi") {
            p.discovery = Discovery {
                local: main.clone(),
                fresh: Some(fresh.clone()),
                ..Default::default()
            };
            if p.id == "omp" && p.models.is_empty() {
                p.models = initial.clone();
            }
        } else if p.id == "omp-zai" {
            p.discovery.local = zai.clone();
            for id in zai.keys().rev().filter(|s| s.starts_with("zai/glm-")) {
                if p.models.len() < 96 && !p.models.contains(id) {
                    p.models.push(id.clone())
                }
            }
        } else if p.id.starts_with("omp-claude-") {
            p.discovery.local = claude.clone();
        }
    }
}
// A regular OMP install is sufficient. Aliases refer to the same executable,
// and remain scoped to one provider. Imported account routes win on collision.
pub(in crate::host) fn include_families(profiles: &mut Vec<Profile>) {
    let Some(base) = profiles
        .iter()
        .find(|v| v.id == "omp" && v.argv == ["omp"] && v.discovery.fresh.is_some())
        .cloned()
    else {
        return;
    };
    let names = base
        .discovery
        .fresh
        .as_ref()
        .and_then(|v| v.get())
        .unwrap_or(&base.discovery.local);
    for (provider, id, title) in [
        ("deepseek-api", "omp-deepseek", "DeepSeek"),
        ("deepseek", "omp-deepseek", "DeepSeek"),
        ("kimi-code", "omp-kimi", "Kimi"),
        ("moonshot", "omp-kimi", "Kimi"),
        ("zai", "omp-zai", "GLM"),
        ("zai-coding-plan", "omp-zai", "GLM"),
        ("glm", "omp-zai", "GLM"),
        ("anthropic", "omp-anthropic", "Claude"),
    ] {
        if profiles.len() >= 32
            || profiles.iter().any(|p| {
                p.id == id
                    || p.adapter() == Some("omp")
                        && p.id != "omp"
                        && p.model
                            .as_deref()
                            .and_then(|v| v.split_once('/'))
                            .is_some_and(|(key, _)| key == provider)
            })
        {
            continue;
        }
        let mut models = names
            .keys()
            .filter(|s| s.split_once('/').is_some_and(|(f, _)| f == provider))
            .take(96)
            .cloned()
            .collect::<Vec<_>>();
        if models.is_empty() {
            continue;
        }
        models.sort_by(|a, b| b.cmp(a));
        let mut v = base.clone();
        v.id = id.into();
        v.label = if profiles.iter().any(|v| v.label == title) {
            format!("{title} · OMP")
        } else {
            title.into()
        };
        v.model = models.first().cloned();
        v.models = models;
        profiles.push(v)
    }
}
pub(crate) fn refresh(profiles: &[Profile]) {
    let Some(index) = profiles.iter().find_map(|p| p.discovery.fresh.clone()) else {
        return;
    };
    std::thread::spawn(move || {
        #[derive(Deserialize)]
        struct List {
            models: Vec<Entry>,
        }
        let mut cmd = Command::new("omp");
        cmd.args(["models", "--json", "--no-extensions"]);
        let Some(list) = query(cmd, 18).and_then(|v| serde_json::from_slice::<List>(&v).ok())
        else {
            return;
        };
        let mut table = Table::new();
        for m in list.models.into_iter().take(2048) {
            let provider = m.provider.clone();
            m.insert(&provider, &mut table);
        }
        let _ = index.set(table);
    });
}
