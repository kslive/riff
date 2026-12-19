//! Prefer the selected app-server's model/list over a cache shared by other
//! Codex installations. A refresh never runs a chat or a profile wrapper.
use super::{valid_model, ModelCapabilities, Models, Profile};
use crate::host::{catalog::omp::owner_file, rpc::StdioClient};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

fn advertised(item: &Value, app_server: bool) -> ModelCapabilities {
    let mut efforts = Vec::new();
    for level in item["supported_reasoning_levels"]
        .as_array()
        .or_else(|| item["supportedReasoningEfforts"].as_array())
        .into_iter()
        .flatten()
        .take(24)
    {
        if let Some(level) = level["effort"]
            .as_str()
            .or_else(|| level["reasoningEffort"].as_str())
            .or_else(|| level.as_str())
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 32
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            })
        {
            if !efforts.iter().any(|e| e == level) {
                efforts.push(level.to_owned());
            }
        }
    }
    let default_effort = item["default_reasoning_level"]
        .as_str()
        .or_else(|| item["defaultReasoningEffort"].as_str())
        .filter(|level| efforts.iter().any(|e| e == level))
        .map(str::to_owned);
    // The modern catalogue wins even when it deliberately advertises no
    // extra tiers. Older clients used "fast" for the priority tier.
    let modern = item["serviceTiers"]
        .as_array()
        .or_else(|| item["service_tiers"].as_array());
    let source = modern
        .or_else(|| item["additionalSpeedTiers"].as_array())
        .or_else(|| item["additional_speed_tiers"].as_array());
    let mut service_tiers: Vec<super::ServiceTier> = Vec::new();
    if app_server {
        for tier in source.into_iter().flatten().take(16) {
            let Some(id) = tier["id"].as_str().or_else(|| tier.as_str()).filter(|id| {
                !id.is_empty()
                    && !matches!(*id, "default" | "auto")
                    && id.len() <= 48
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
            }) else {
                continue;
            };
            let id = if id == "fast" && tier.is_string() {
                "priority"
            } else {
                id
            };
            if service_tiers.iter().any(|t| t.id == id) {
                continue;
            }
            let name = tier["name"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 80 && !s.chars().any(char::is_control))
                .unwrap_or(id);
            service_tiers.push(super::ServiceTier {
                id: id.into(),
                name: name.into(),
            });
        }
    }
    let fast = service_tiers.iter().any(|t| t.id == "priority");
    let title = item["displayName"]
        .as_str()
        .or_else(|| item["display_name"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control))
        .map(str::to_owned);
    ModelCapabilities {
        title,
        service_tiers,
        window: item["context_window"].as_u64().filter(|n| *n > 0),
        efforts,
        default_effort,
        fast,
    }
}
type Stamp = Option<(SystemTime, u64)>;
fn stamp(path: &Path) -> Stamp {
    let m = fs::symlink_metadata(path).ok()?;
    m.is_file().then_some((m.modified().ok()?, m.len()))
}

#[derive(Default)]
struct Entry {
    stamp: Stamp,
    reading: bool,
    disk: Models,
    listed: Models,
    attempted: Option<Instant>,
    pending: bool,
}
static MODELS: OnceLock<Mutex<BTreeMap<PathBuf, Entry>>> = OnceLock::new();

fn from_disk(home: &Path) -> Option<Models> {
    let file = owner_file(home, "models_cache.json", false, 8_000_000)?;
    let value: Value =
        serde_json::from_reader(std::io::BufReader::new(file.take(8_000_001))).ok()?;
    let mut models = Models::new();
    for item in value["models"]
        .as_array()?
        .iter()
        .filter(|v| v["visibility"] != "hide" && v["supported_in_api"] != false)
        .take(96)
    {
        if let Some(slug) = item["slug"].as_str().filter(|name| valid_model(name)) {
            models.insert(slug.to_owned(), advertised(item, true));
        }
    }
    (!models.is_empty()).then_some(models)
}

fn list(home: &Path, separate: bool) -> Result<Models> {
    let mut cmd = Command::new("codex");
    cmd.arg("app-server")
        .current_dir(std::env::temp_dir())
        .env("CODEX_HOME", home);
    if separate {
        cmd.env_remove("CODEX_API_KEY").env_remove("OPENAI_API_KEY");
    }
    let mut cli = StdioClient::spawn(&mut cmd)?;
    let wait = Duration::from_secs(12);
    cli.call(
        "initialize",
        json!({"clientInfo":{"name":"riff","version":env!("CARGO_PKG_VERSION")}}),
        wait,
    )?;
    cli.notify("initialized")?;
    let mut out = Models::new();
    let mut params = json!({"limit":96});
    for _ in 0..4 {
        let v = cli.call("model/list", params.clone(), wait)?;
        for model in v["data"]
            .as_array()
            .context("missing model list")?
            .iter()
            .filter(|v| v["hidden"] != true)
            .take(96)
        {
            let Some(name) = model["model"]
                .as_str()
                .or_else(|| model["id"].as_str())
                .filter(|id| valid_model(id))
            else {
                continue;
            };
            let caps = advertised(model, true);
            if model["isDefault"] == true {
                out.insert(String::new(), caps.clone());
            }
            out.insert(name.to_owned(), caps);
            if out.len() >= 96 {
                break;
            }
        }
        let Some(cursor) = v["nextCursor"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 1024)
        else {
            break;
        };
        if out.len() >= 96 {
            break;
        }
        params["cursor"] = json!(cursor);
    }
    ensure!(!out.is_empty(), "empty model list");
    Ok(out)
}

// An explicit rescan should refresh the source of truth even if the
// on-disk cache is unchanged. Coalesce repeated taps on the same profile.
pub(in crate::host) fn refresh_catalogues() {
    if let Some(cache) = MODELS.get() {
        for entry in cache.lock().unwrap().values_mut() {
            if !entry.pending
                && entry
                    .attempted
                    .is_some_and(|t| t.elapsed() >= Duration::from_secs(5))
            {
                entry.attempted = None;
            }
        }
    }
}

pub(in crate::host) fn codex_home(args: &[String]) -> PathBuf {
    args.iter()
        .find_map(|v| v.strip_prefix("CODEX_HOME=").map(PathBuf::from))
        .or_else(|| std::env::var_os("CODEX_HOME").map(PathBuf::from))
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".codex")
        })
}

pub(in crate::host) fn refresh_login(home: &Path) {
    if let Some(cache) = MODELS.get() {
        if let Some(state) = cache.lock().unwrap().get_mut(home) {
            state.attempted = None;
            state.listed.clear();
        }
    }
}

pub(in crate::host) fn codex_models(p: &Profile) -> Models {
    let args = p.command_line();
    let home = codex_home(&args);
    if !home.is_absolute() {
        return Models::new();
    }
    let managed = matches!(args.as_slice(), [prefix @ .., var, cmd]
        if prefix == super::CODEX_ENV && var.starts_with("CODEX_HOME=") && cmd=="codex");
    let can_list = p.codex_server() && (args == ["codex"] || managed);
    let stamp = stamp(&home.join("models_cache.json"));
    let cache = MODELS.get_or_init(Default::default);
    let mut lock = cache.lock().unwrap();
    if lock.len() >= 64 && !lock.contains_key(&home) {
        lock.retain(|_, v| v.pending || v.reading);
    }
    let state = lock.entry(home.clone()).or_default();
    if stamp != state.stamp && !state.reading {
        state.reading = true;
        drop(lock);
        // File I/O and JSON decoding must not serialize unrelated accounts.
        let rows = stamp.and_then(|_| from_disk(&home));
        lock = cache.lock().unwrap();
        let state = lock.entry(home.clone()).or_default();
        state.reading = false;
        state.stamp = stamp;
        // A writer may truncate or replace the shared cache during a poll.
        // Never replace a complete catalogue with a parse failure.
        if let Some(rows) = rows {
            state.disk = rows;
        }
    }
    let state = lock.get_mut(&home).unwrap();
    let mut models = state.disk.clone();
    if can_list {
        let ttl = if state.listed.is_empty() { 30 } else { 300 };
        if !state.pending && state.attempted.is_none_or(|t| t.elapsed().as_secs() >= ttl) {
            state.pending = true;
            state.attempted = Some(Instant::now());
            std::thread::spawn(move || {
                let found = list(&home, managed);
                let mut lock = cache.lock().unwrap();
                if let Some(state) = lock.get_mut(&home) {
                    if let (Some(_), Ok(rows)) = (state.attempted, found) {
                        state.listed = rows;
                    }
                    state.pending = false;
                }
            });
        }
        // A successful live listing is authoritative for this account.
        // Never reintroduce a removed model or its speed from an old cache.
        if !state.listed.is_empty() {
            models.clone_from(&state.listed);
            for (name, caps) in &mut models {
                if let Some(disk) = state.disk.get(name) {
                    caps.window = caps.window.or(disk.window);
                    if caps.title.is_none() {
                        caps.title.clone_from(&disk.title);
                    }
                }
            }
        }
    }
    drop(lock);
    if p.model.is_some() {
        models.remove("");
    }
    for (name, caps) in &mut models {
        if let Some(pref) = p
            .discovery
            .get(name)
            .and_then(|v| v.default_effort.as_ref())
            .filter(|v| caps.efforts.contains(v))
        {
            caps.default_effort = Some(pref.clone());
        }
        if !p.codex_server() {
            caps.clear_tiers();
        }
    }
    models
}
