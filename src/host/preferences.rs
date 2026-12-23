//! Device-independent settings owned by one Mac. Labels never identify a grant or run.
use super::{catalog, journal::id, Options, Profile};
use anyhow::{bail, ensure, Context, Result};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD as URL},
    Engine,
};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};

#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Preferences {
    #[serde(skip_serializing_if = "is_zero")]
    pub(super) limit_continue_since: u64,
    pub organization: Organization,
    agents: Vec<Agent>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<Group>,
}
fn is_zero(v: &u64) -> bool {
    *v == 0
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Group {
    pub id: String,
    pub label: String,
    pub profiles: Vec<String>,
}
impl Group {
    pub fn contains(&self, p: &Profile) -> bool {
        p.adapter() == Some("omp") && self.profiles.contains(&p.id)
    }
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Organization {
    identity: Option<Identity>,
    folders: Vec<Folder>,
    chats: BTreeMap<String, String>,
    pub(super) aliases: BTreeMap<String, String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Identity {
    name: String,
    kind: String,
    color: String,
    #[serde(default)]
    emoji: String,
    #[serde(default)]
    photo: String,
}
#[derive(Serialize, Deserialize)]
struct Folder {
    id: String,
    kind: String,
    name: String,
    parent: String,
    icon: String,
    color: String,
    #[serde(default)]
    emoji: String,
    #[serde(default)]
    pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fold: Option<FolderFold>,
}
// A separate revision per folder keeps independent offline edits mergeable.
// The per-edit nonce identifies an acknowledged write even if its reply was lost.
#[derive(Serialize, Deserialize)]
struct FolderFold {
    rev: u64,
    collapsed: bool,
    change: String,
}
fn short(s: &str, n: usize) -> bool {
    !s.trim().is_empty()
        && s.len() <= n
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}
fn tint(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}
fn symbol(s: &str) -> bool {
    s.is_empty() || short(s, 64) && s.chars().count() <= 16
}
fn generated(prefix: &str) -> Result<String> {
    Ok(format!(
        "{}-{}",
        prefix,
        URL.encode(&crate::wire::random()?[..12])
    ))
}
fn slot(v: &Value, key: &str) -> Result<String> {
    Ok(v[key].as_str().context("missing preference")?.to_owned())
}
impl Organization {
    fn check_folders(&self) -> Result<()> {
        for f in &self.folders {
            let mut next = f;
            let mut depth = 1;
            while !next.parent.is_empty() {
                depth += 1;
                ensure!(depth <= 8, "Слишком много уровней вложенности");
                next = self
                    .folders
                    .iter()
                    .find(|x| x.id == next.parent)
                    .context("Папка не найдена")?;
                ensure!(next.id != f.id, "Папку нельзя вложить в саму себя");
            }
        }
        Ok(())
    }
    fn edit(&mut self, req: &Value) -> Result<()> {
        match req["type"].as_str() {
            Some("appearance") => {
                let mut f: Identity = serde_json::from_value(req["identity"].clone())?;
                ensure!(
                    short(&f.name, 144) && tint(&f.color) && symbol(&f.emoji),
                    "Проверь имя и цвет Мака"
                );
                f.name = f.name.trim().to_string();
                ensure!(
                    matches!(
                        f.kind.as_str(),
                        "studio" | "notebook" | "mini" | "auto" | "emoji" | "photo"
                    ),
                    "invalid Mac icon"
                );
                if f.kind == "photo" {
                    ensure!(f.photo.len() <= 24576, "image too large");
                    let body = f
                        .photo
                        .strip_prefix("data:image/jpeg;base64,")
                        .context("JPEG required")?;
                    let image = STANDARD.decode(body)?;
                    ensure!(
                        image.starts_with(&[255, 216, 255]) && image.ends_with(&[255, 217]),
                        "invalid avatar"
                    );
                } else {
                    f.photo.clear()
                }
                if f.kind != "emoji" {
                    f.emoji.clear()
                }
                self.identity = Some(f)
            }
            Some("folder_save") => {
                let mut f: Folder = serde_json::from_value(req.clone())?;
                ensure!(
                    short(&f.name, 180)
                        && matches!(f.kind.as_str(), "project" | "folder")
                        && tint(&f.color)
                        && symbol(&f.emoji)
                        && id(&f.icon),
                    "Проверь имя и значок папки"
                );
                f.name = f.name.trim().to_string();
                // Appearance edits from an older client may omit or echo stale fold data.
                f.fold = None;
                if f.id.is_empty() {
                    ensure!(self.folders.len() < 192, "Слишком много папок");
                    f.id = generated("group")?;
                    self.folders.push(f);
                } else {
                    let old = self
                        .folders
                        .iter_mut()
                        .find(|v| v.id == f.id)
                        .context("Папка удалена")?;
                    f.fold = old.fold.take();
                    *old = f;
                }
                self.check_folders()?;
            }
            Some("folder_remove") => {
                let key = slot(req, "id")?;
                let i = self
                    .folders
                    .iter()
                    .position(|v| v.id == key)
                    .context("Папка не найдена")?;
                let parent = self.folders.remove(i).parent;
                for f in &mut self.folders {
                    if f.parent == key {
                        f.parent = parent.clone()
                    }
                }
                for value in self.chats.values_mut() {
                    if *value == key {
                        *value = parent.clone()
                    }
                }
                self.chats.retain(|_, v| !v.is_empty());
            }
            Some("rename_chat") => {
                let key = slot(req, "chat")?;
                let name = slot(req, "name")?.trim().to_owned();
                ensure!(
                    id(&key)
                        && !matches!(key.as_str(), "__proto__" | "constructor" | "prototype")
                        && !super::chats::assistant::reserved(&key),
                    "invalid chat"
                );
                ensure!(
                    req["previous"].as_str()
                        == Some(self.aliases.get(&key).map_or("", String::as_str)),
                    "Имя изменилось на другом устройстве. Открой чат ещё раз."
                );
                if name.is_empty() {
                    self.aliases.remove(&key);
                } else {
                    ensure!(
                        short(&name, 240) && name.chars().count() <= 80,
                        "Выбери имя короче 81 символа"
                    );
                    ensure!(
                        self.aliases.len() < 768 || self.aliases.contains_key(&key),
                        "Слишком много имён"
                    );
                    self.aliases.insert(key, name);
                }
            }
            Some("file_chat") => {
                let key = slot(req, "chat")?;
                let dest = slot(req, "folder")?;
                ensure!(
                    id(&key) && !matches!(key.as_str(), "__proto__" | "constructor" | "prototype"),
                    "invalid chat"
                );
                if dest.is_empty() {
                    self.chats.remove(&key);
                } else {
                    ensure!(
                        self.folders.iter().any(|f| f.id == dest),
                        "Выбери существующую папку"
                    );
                    ensure!(
                        self.chats.len() < 768 || self.chats.contains_key(&key),
                        "Слишком много чатов"
                    );
                    self.chats.insert(key, dest);
                }
            }
            _ => bail!("unknown preference"),
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Agent {
    id: String,
    tools: String,
    label: String,
    model: Option<String>,
    separate: bool,
    custom: bool,
    base: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    effort: String,
    #[serde(
        default,
        rename = "serviceTier",
        skip_serializing_if = "String::is_empty"
    )]
    service_tier: String,
}
pub fn valid_model(s: &str) -> bool {
    short(s, 128) && !s.starts_with('-') && !s.chars().any(char::is_whitespace)
}
pub(super) fn account_dir(id: &str) -> PathBuf {
    catalog::directory().join("accounts").join(id)
}
// Apply the same isolation to interactive login, chat, resume and worker
// launches. An unsigned-in secondary account must not use a host API key.
const CODEX_ENV: &[&str] = &[
    "/usr/bin/env",
    "-u",
    "OPENAI_API_KEY",
    "-u",
    "CODEX_API_KEY",
];
fn with_account(mut args: Vec<String>, kind: &str, key: &str) -> Result<Vec<String>> {
    ensure!(id(key) && key.starts_with("profile-"), "invalid profile id");
    let var = match kind {
        "claude" => "CLAUDE_CONFIG_DIR",
        "codex" => "CODEX_HOME",
        _ => bail!("no login driver"),
    };
    let path = account_dir(key);
    ensure!(
        path.is_absolute() && !path.is_symlink(),
        "invalid profile directory"
    );
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&path)?;
    // Remove an environment override only in the leading env assignment list.
    if args
        .first()
        .and_then(|v| Path::new(v).file_name())
        .is_some_and(|k| k == "env")
    {
        let n = args.iter().skip(1).take_while(|v| v.contains('=')).count();
        let list = args
            .drain(1..1 + n)
            .filter(|v| {
                !v.starts_with(&format!("{var}="))
                    && !(kind == "codex"
                        && (v.starts_with("OPENAI_API_KEY=") || v.starts_with("CODEX_API_KEY=")))
            })
            .collect::<Vec<_>>();
        args.splice(1..1, list);
    }
    let prefix = if kind == "codex" {
        CODEX_ENV
    } else {
        &["/usr/bin/env"]
    };
    let mut command: Vec<String> = prefix.iter().map(|s| s.to_string()).collect();
    command.push(format!("{var}={}", path.display()));
    command.extend(args);
    Ok(command)
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ModelCapabilities {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub window: Option<u64>,
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    // Keep fast for clients predating per-model service tiers.
    pub fast: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub service_tiers: Vec<ServiceTier>,
}
#[derive(Clone, Serialize)]
pub(super) struct ServiceTier {
    id: String,
    name: String,
}
impl ModelCapabilities {
    pub(super) fn allows_tier(&self, tier: &str) -> bool {
        tier.is_empty()
            || (!self.service_tiers.is_empty()
                && (tier == "default" || self.service_tiers.iter().any(|t| t.id == tier)))
    }
    fn clear_tiers(&mut self) {
        self.fast = false;
        self.service_tiers.clear();
    }
}
type Models = BTreeMap<String, ModelCapabilities>;

mod codex;
use codex::codex_models;
pub(super) use codex::{codex_home, refresh_catalogues, refresh_login};
pub(super) fn capabilities(p: &Profile, model: Option<&str>) -> ModelCapabilities {
    if p.adapter() != Some("codex") {
        if let Some(caps) = p.discovery.get(model.unwrap_or_default()) {
            return caps.clone();
        }
    }
    match p.adapter() {
        Some("codex") => {
            if let Some(mut found) = codex_models(p).remove(model.unwrap_or_default()) {
                if !p.codex_server() {
                    found.clear_tiers();
                }
                return found;
            }
            // Legacy exec profiles have no model/list API.
            if !p.codex_server() {
                return ModelCapabilities {
                    efforts: ["low", "medium", "high", "xhigh"]
                        .map(String::from)
                        .to_vec(),
                    ..Default::default()
                };
            }
        }
        Some("claude") if model.is_none_or(|m| !m.to_ascii_lowercase().contains("haiku")) => {
            return ModelCapabilities {
                efforts: ["low", "medium", "high"].map(String::from).to_vec(),
                ..Default::default()
            }
        }
        _ => (),
    }
    ModelCapabilities::default()
}
pub(super) fn model_window(p: &Profile) -> Option<u64> {
    let model = p.model.as_ref()?;
    if p.adapter() != Some("codex") {
        return p.discovery.get(model)?.window;
    }
    codex_models(p).get(model).and_then(|caps| caps.window)
}
pub fn choices(p: &Profile, profiles: &[Profile]) -> Vec<String> {
    if p.adapter() == Some("omp") {
        let mut options = p.models.clone();
        if let Some(m) = p.model.as_ref() {
            if !options.contains(m) {
                options.insert(0, m.clone());
            }
        }
        let family = p
            .model
            .as_deref()
            .filter(|_| p.id != "omp")
            .and_then(|v| v.split_once('/'))
            .map(|(f, _)| f);
        if let Some(ids) = p.discovery.available() {
            for name in ids.filter(|id| {
                family.is_none_or(|f| id.split_once('/').is_some_and(|(key, _)| key == f))
            }) {
                if options.len() < 96 && !options.contains(name) {
                    options.push(name.clone())
                }
            }
        }
        if !options.is_empty() && (!p.models.is_empty() || p.discovery.available().is_some()) {
            return options;
        }
    }
    let mut models = p.models.iter().cloned().collect::<BTreeSet<_>>();
    if let Some(model) = &p.model {
        models.insert(model.clone());
    }
    match p.adapter() {
        Some("claude") => {
            let mut advertised = p.discovery.claude_choices().peekable();
            if advertised.peek().is_some() {
                models.extend(advertised.cloned());
            } else {
                models.extend(["opus", "sonnet", "haiku"].map(String::from));
            }
        }
        Some("codex") => {
            models.extend(codex_models(p).into_keys().filter(|v| !v.is_empty()));
        }
        _ => {}
    }
    // An OMP driver may serve unrelated providers. Do not mix their model families.
    let prefix = p
        .model
        .as_deref()
        .and_then(|s| s.split_once('/'))
        .map(|(v, _)| v);
    for model in profiles
        .iter()
        .filter(|v| v.adapter() == p.adapter())
        .filter_map(|v| v.model.as_ref())
    {
        if matches!(p.adapter(), Some("codex" | "claude")) && !models.contains(model) {
            // Separate logins can expose different catalogues.
            continue;
        }
        if p.adapter() == Some("omp")
            && !prefix.is_some_and(|s| model.starts_with(&format!("{s}/")))
        {
            continue;
        }
        models.insert(model.clone());
    }
    models.into_iter().collect()
}
#[derive(Clone, Debug, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ProfileOffer {
    base: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    separate: bool,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
}
impl Preferences {
    fn templates<'a>(&'a self, opt: &'a Options) -> impl Iterator<Item = &'a Profile> {
        opt.profiles.iter().filter(|p| {
            p.adapter().is_some() && !self.agents.iter().any(|a| a.id == p.id && a.custom)
        })
    }
    // Return only launcher identifiers and model names. New logins, environment
    // variables and the executable itself remain outside the agent's tool API.
    pub(super) fn agent_catalog(&self, opt: &Options) -> Vec<Value> {
        opt.profiles.iter().filter(|p|p.adapter().is_some()).map(|p|{
            let template=self.templates(opt).any(|t|t.id==p.id);
            json!({"base":template.then_some(&p.id),"id":p.id,"label":p.label,"driver":p.adapter(),"model":p.model,"models":choices(p,&opt.profiles)})
        }).collect()
    }
    pub(super) fn offer(&self, opt: &Options, args: &Value) -> Result<ProfileOffer> {
        let mut offer: ProfileOffer = serde_json::from_value(args.clone())?;
        offer.label = offer.label.trim().to_owned();
        ensure!(short(&offer.label, 96), "invalid profile name");
        let p = self
            .templates(opt)
            .find(|p| p.id == offer.base)
            .context("unknown local agent")?;
        ensure!(
            !offer.separate || p.adapter() == Some("codex"),
            "a separate Codex login needs a Codex template"
        );
        if let Some(model) = &offer.model {
            ensure!(
                valid_model(model) && choices(p, &opt.profiles).contains(model),
                "choose a listed model"
            );
        } else if !offer.separate {
            offer.model.clone_from(&p.model);
        }
        Ok(offer)
    }
    pub(super) fn path(opt: &Options) -> PathBuf {
        opt.panels
            .as_ref()
            .unwrap_or(&opt.state)
            .join(".cove-preferences")
    }
    pub fn load(opt: &Options) -> Result<Self> {
        let path = Self::path(opt);
        match path.symlink_metadata() {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Ok(m) => ensure!(m.is_file() && m.len() < 262144, "invalid settings"),
            Err(e) => return Err(e.into()),
        }
        Ok(serde_json::from_reader(std::io::BufReader::new(
            fs::File::open(path)?,
        ))?)
    }
    pub fn name<'a>(&'a self, opt: &'a Options) -> &'a str {
        self.organization
            .identity
            .as_ref()
            .map(|f| f.name.as_str())
            .unwrap_or(&opt.name)
    }
    pub fn options(&self, base: &Options) -> Result<Options> {
        let base = &base.discovered();
        let mut options = base.clone();
        for a in &self.agents {
            let Some(template) = base
                .profiles
                .iter()
                .find(|p| p.id == a.base && p.adapter() == Some(&a.tools))
            else {
                continue;
            };
            ensure!(
                id(&a.id) && short(&a.label, 96) && a.model.as_deref().is_none_or(valid_model),
                "invalid agent"
            );
            let mut profile = template.clone();
            profile.id = a.id.clone();
            profile.model = a.model.clone();
            if a.separate && a.tools != "claude" {
                profile.discovery = Default::default();
            }
            profile.label = a.label.clone();
            profile.tools = Some(a.tools.clone());
            if a.separate {
                profile.argv = with_account(profile.argv, &a.tools, &a.id)?
            }
            if a.custom {
                if !base.profiles.iter().any(|p| p.id == a.id) {
                    options.profiles.push(profile)
                }
            } else if a.id == a.base {
                if let Some(p) = options.profiles.iter_mut().find(|p| p.id == a.id) {
                    *p = profile
                }
            }
        }
        for i in 0..options.profiles.len() {
            let p = &options.profiles[i];
            if p.adapter() == Some("claude") {
                let key = super::usage::claude::id(p, &options.profiles);
                options.profiles[i].discovery.select_claude(&key);
            }
        }
        Ok(options)
    }
    pub fn public(&self, opt: &Options) -> Vec<Value> {
        opt.profiles
            .iter()
            .map(|p| {
                let mut v = json!(p);
                if let Some(info) = self.agents.iter().find(|a| a.id == p.id) {
                    v["custom"] = json!(info.custom);
                    v["base"] = json!(info.base);
                    v["separate"] = json!(info.separate);
                }
                if let Some(info) = self.agents.iter().find(|a| a.id == p.id) {
                    let allowed = capabilities(p, p.model.as_deref());
                    if allowed.efforts.contains(&info.effort) {
                        v["effort"] = json!(info.effort)
                    }
                    if !info.service_tier.is_empty() && allowed.allows_tier(&info.service_tier) {
                        v["serviceTier"] = json!(info.service_tier)
                    }
                }
                if p.adapter().is_some() {
                    if p.adapter() == Some("claude") {
                        v["usageId"] = json!(super::usage::claude::id(p, &opt.profiles));
                    }
                    let names = choices(p, &opt.profiles);
                    let mut caps = if p.adapter() == Some("codex") {
                        codex_models(p)
                    } else {
                        Models::new()
                    };
                    if !p.codex_server() {
                        for name in &names {
                            let current = caps
                                .entry(name.clone())
                                .or_insert_with(|| capabilities(p, Some(name)));
                            current.clear_tiers();
                        }
                    }
                    if p.model.is_none() && p.adapter() == Some("claude") {
                        caps.insert(String::new(), capabilities(p, None));
                    }
                    v["models"] = json!(names);
                    v["capabilities"] = json!(caps);
                    v["permissions"] = json!(p.permissions(opt));
                    v["login"] = json!(p.can_login());
                }
                v
            })
            .collect()
    }
    fn edit_profile(&mut self, opt: &Options, req: &Value) -> Result<Vec<Value>> {
        let key = req["id"].as_str().unwrap_or("");
        ensure!(req.get("argv").is_none(), "profile commands must be local");
        if req["type"] == "profile_remove" {
            let i = self
                .agents
                .iter()
                .position(|a| a.custom && a.id == key)
                .context("Удалить можно только добавленный профиль")?;
            self.agents.remove(i);
        } else {
            let label = slot(req, "label")?.trim().to_string();
            let tools = slot(req, "tools")?;
            let model = match &req["model"] {
                Value::Null => None,
                Value::String(m) if valid_model(m) => Some(m.clone()),
                _ => bail!("Проверь модель"),
            };
            ensure!(short(&label, 96), "Проверь имя");
            let separate = req["separate"].as_bool().unwrap_or(false);
            let current = self.options(opt)?;
            ensure!(
                !current
                    .profiles
                    .iter()
                    .any(|p| p.id != key && p.label.to_lowercase() == label.to_lowercase()),
                "Укажи уникальное имя профиля"
            );
            let previous = self.agents.iter().position(|a| a.id == key);
            let custom = key.is_empty() || previous.is_some_and(|i| self.agents[i].custom);
            let base = if key.is_empty() && req["base"].is_string() {
                opt.profiles
                    .iter()
                    .find(|p| req["base"] == p.id && p.adapter() == Some(&tools))
            } else if key.is_empty() {
                opt.profiles
                    .iter()
                    .find(|p| p.adapter() == Some(&tools) && p.id == tools)
                    .or_else(|| opt.profiles.iter().find(|p| p.adapter() == Some(&tools)))
            } else {
                let base_id = previous
                    .map(|i| self.agents[i].base.as_str())
                    .unwrap_or(key);
                opt.profiles
                    .iter()
                    .find(|p| p.id == base_id && p.adapter() == Some(&tools))
            }
            .context("Такой агент не установлен на Маке")?;
            ensure!(
                !separate || custom && matches!(tools.as_str(), "claude" | "codex"),
                "Для этого агента нет отдельного входа"
            );
            if tools == "omp" && !base.models.is_empty() && base.id != "omp" {
                ensure!(
                    model
                        .as_ref()
                        .is_some_and(|m| choices(base, &opt.profiles).contains(m)),
                    "Выбери модель из этого профиля OMP"
                );
            }
            let saved = previous
                .map(|i| &self.agents[i])
                .filter(|a| a.model == model && a.separate == separate);
            let effort = req["effort"]
                .as_str()
                .or_else(|| saved.map(|v| v.effort.as_str()))
                .unwrap_or_default();
            let service_tier = req["serviceTier"]
                .as_str()
                .or_else(|| saved.map(|v| v.service_tier.as_str()))
                .unwrap_or_default();
            if !effort.is_empty() || !service_tier.is_empty() {
                let active = current
                    .profiles
                    .iter()
                    .find(|p| p.id == key)
                    .unwrap_or(base);
                let caps = capabilities(active, model.as_deref());
                ensure!(
                    effort.is_empty() || caps.efforts.iter().any(|item| item == effort),
                    "Недоступный уровень рассуждения"
                );
                ensure!(
                    caps.allows_tier(service_tier),
                    "Скорость недоступна для этой модели"
                );
            }
            let a = Agent {
                effort: effort.into(),
                service_tier: service_tier.into(),
                id: if key.is_empty() {
                    generated("profile")?
                } else {
                    key.to_string()
                },
                label,
                model,
                tools,
                separate,
                custom,
                base: base.id.clone(),
            };
            if let Some(i) = previous {
                self.agents[i] = a
            } else {
                ensure!(self.agents.len() < 32, "Слишком много профилей");
                self.agents.push(a)
            }
        }
        let current = self.options(opt)?;
        Ok(self.public(&current))
    }
    fn edit_group(&mut self, base: &Options, req: &Value) -> Result<Value> {
        let fields = req.as_object().context("Требуется группа OMP")?;
        ensure!(
            fields
                .keys()
                .all(|k| matches!(k.as_str(), "type" | "id" | "profiles" | "label")),
            "Некорректная группа OMP"
        );
        let key = req
            .get("id")
            .map(|v| v.as_str().context("Некорректный идентификатор"))
            .transpose()?
            .unwrap_or("");
        let existing = self.groups.iter().position(|g| g.id == key);
        if req["type"] == "group_remove" {
            self.groups.remove(existing.context("Группа уже удалена")?);
            return Ok(json!(true));
        }
        let title = slot(req, "label")?.trim().to_owned();
        ensure!(
            short(&title, 96) && title.chars().count() <= 48,
            "Укажи название до 48 знаков"
        );
        let profiles: Vec<String> =
            serde_json::from_value(req["profiles"].clone()).context("Нужны профили OMP")?;
        let options = self.options(base)?;
        let mut unique = BTreeSet::new();
        ensure!(
            (2..=32).contains(&profiles.len())
                && profiles.iter().all(|k| id(k)
                    && unique.insert(k)
                    && options
                        .profiles
                        .iter()
                        .any(|p| p.id == *k && p.adapter() == Some("omp"))),
            "Выбери от двух разных профилей OMP на этом Маке"
        );
        if let Some(same) = self
            .groups
            .iter()
            .find(|g| g.label.to_lowercase() == title.to_lowercase() && g.id != key)
        {
            // A retried creation for the same membership is harmless.
            ensure!(
                key.is_empty() && same.profiles == profiles,
                "Группа с этим названием уже существует"
            );
            return Ok(json!(same));
        }
        let group = Group {
            id: if key.is_empty() {
                generated("group")?
            } else {
                key.to_string()
            },
            label: title,
            profiles,
        };
        if let Some(index) = existing {
            self.groups[index] = group.clone();
        } else {
            ensure!(key.is_empty(), "Группа уже удалена");
            ensure!(self.groups.len() < 32, "Слишком много групп");
            self.groups.push(group.clone());
        }
        Ok(json!(group))
    }
    pub fn update(opt: &Options, req: &Value) -> Result<Value> {
        let path = Self::path(opt);
        let dir = path.parent().context("missing folder")?;
        let guard = dir.join(".cove-preferences.lock");
        ensure!(!guard.is_symlink(), "invalid settings lock");
        let lock = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(guard)?;
        FileExt::lock_exclusive(&lock)?;
        let mut prefs = Self::load(opt)?;
        if matches!(req["type"].as_str(), Some("file_chat" | "rename_chat")) {
            ensure!(
                !super::journal::deleted(&opt.state, &slot(req, "chat")?)?,
                "Chat was deleted"
            );
        }
        let value = if req["type"] == "limit_default" {
            let enabled = req["enabled"].as_bool().context("missing preference")?;
            ensure!(
                req["since"] == prefs.limit_continue_since,
                "Настройка лимитов уже изменилась"
            );
            if enabled != (prefs.limit_continue_since != 0) {
                prefs.limit_continue_since = if enabled { super::usage::now() } else { 0 };
            }
            json!({"limitContinueSince":prefs.limit_continue_since})
        } else if req["type"] == "folder_fold" {
            let key = slot(req, "id")?;
            let collapsed = req["collapsed"].as_bool().context("missing folder state")?;
            let rev = req["rev"].as_u64().context("missing folder revision")?;
            let change = slot(req, "change")?;
            ensure!(
                rev < (1 << 53) - 1
                    && change.len() == 24
                    && change.bytes().all(|c| c.is_ascii_hexdigit()),
                "invalid folder update"
            );
            let folder = prefs
                .organization
                .folders
                .iter_mut()
                .find(|f| f.id == key)
                .context("Папка удалена")?;
            if let Some(old) = &folder.fold {
                if old.change == change {
                    ensure!(old.collapsed == collapsed, "inconsistent folder update");
                    return Ok(json!({"fold":old}));
                }
            }
            if folder.fold.as_ref().map_or(0, |f| f.rev) != rev {
                return Ok(json!({"fold":folder.fold,"conflict":true}));
            }
            folder.fold = Some(FolderFold {
                rev: rev + 1,
                collapsed,
                change,
            });
            json!({"fold":folder.fold})
        } else if req["type"] == "clear_chats" {
            // Internal operation. The device cannot supply this list directly.
            for key in req["ids"].as_array().context("missing IDs")? {
                let key = key.as_str().context("invalid ID")?;
                prefs.organization.chats.remove(key);
                prefs.organization.aliases.remove(key);
            }
            Value::Null
        } else if matches!(
            req["type"].as_str(),
            Some("profile_save" | "profile_remove")
        ) {
            json!(prefs.edit_profile(&opt.discovered(), req)?)
        } else if matches!(req["type"].as_str(), Some("group_save" | "group_remove")) {
            prefs.edit_group(opt, req)?
        } else {
            prefs.organization.edit(req)?;
            json!(prefs.organization)
        };
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&tmp, &prefs)?;
        ensure!(
            tmp.as_file().metadata()?.len() < 262144,
            "settings too large"
        );
        tmp.as_file_mut().sync_data()?;
        tmp.persist(path)?;
        Ok(value)
    }
}
