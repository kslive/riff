//! Read-only import from local conversation stores. The tool accepts an
//! application's session ID, never a path, command, credential or transcript.
//! Reading a source or importing it never starts a provider turn.
mod native;
mod orca;
mod paseo;

use super::{choice::Choice, now, Chats, Options, Profile, Session, Task};
use crate::host::{catalog::omp::owner_file, workspace};
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

const MAX_TEXT: usize = 16 * 1024 * 1024;
const MAX_ROWS: usize = 20_000;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Branch {
    pub id: String,
    // Do not pick up a later turn in the source after the user made a copy.
    size: u64,
    modified: std::time::SystemTime,
}

#[derive(Default)]
struct Conversation {
    id: String,
    title: String,
    provider: String,
    cwd: PathBuf,
    native: String,
    settings: Value,
    open: bool,
    busy: bool,
    updated: String,
    account: Option<PathBuf>,
}

fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

fn label(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(96).collect()
}

#[derive(Default)]
struct Transcript {
    rows: Vec<(&'static str, String)>,
    bytes: usize,
}

impl Transcript {
    fn push(&mut self, role: &str, body: String) -> Result<()> {
        let role = match role {
            "user" => "user",
            "assistant" => "assistant",
            _ => return Ok(()),
        };
        if body.trim().is_empty() {
            return Ok(());
        }
        self.bytes += body.len();
        ensure!(
            self.rows.len() < MAX_ROWS && self.bytes <= MAX_TEXT,
            "Conversation too large to import safely"
        );
        self.rows.push((role, body));
        Ok(())
    }
}

impl Conversation {
    fn profiles<'a>(&self, opt: &'a Options) -> Vec<&'a Profile> {
        opt.profiles
            .iter()
            .filter(|p| p.adapter() == Some(&self.provider))
            .collect()
    }
    fn profile<'a>(&self, opt: &'a Options, arg: &Value) -> Result<&'a Profile> {
        let profiles = self.profiles(opt);
        if let Some(id) = arg.get("profile") {
            return profiles
                .into_iter()
                .find(|p| id == &p.id)
                .context("Select a matching local Riff profile");
        }
        match profiles.as_slice() {
            [] => bail!("No matching local Riff profile"),
            [only] => Ok(*only),
            _ => bail!("Multiple matching profiles. Ask which one to use and pass its profile ID"),
        }
    }

    fn task(
        &self,
        opt: &Options,
        p: &Profile,
        id: &str,
        history: Transcript,
        branch: Option<Branch>,
    ) -> Result<Task> {
        ensure!(
            !history.rows.is_empty(),
            "No visible messages found. Nothing was imported"
        );
        let cwd = self
            .cwd
            .strip_prefix(&opt.root)
            .ok()
            .and_then(Path::to_str)
            .filter(|s| workspace::directory(opt, s).is_ok())
            .unwrap_or_default();
        let scoped = workspace::directory(opt, cwd)?;
        let mut settings = json!({});
        let mut choice = Choice::parse(opt, p, &settings)?;
        // Validate each preference against the installed profile. An unknown
        // speed option must not wipe a valid model or reasoning level.
        for key in ["model", "effort", "serviceTier"] {
            if let Some(value) = self.settings[key].as_str().filter(|v| !v.is_empty()) {
                settings[key] = json!(value);
                if let Ok(valid) = Choice::parse(opt, p, &settings) {
                    choice = valid;
                } else {
                    settings[key] = Value::Null;
                }
            }
        }
        choice.rev = 1;
        let mut session = Session {
            id: id.into(),
            agent: p.label.clone(),
            profile: p.id.clone(),
            title: if self.title.trim().is_empty() {
                self.provider.clone()
            } else {
                self.title.clone()
            },
            model: choice.model.clone(),
            effort: choice.effort.clone(),
            service_tier: choice.service_tier.clone(),
            choice: Some(choice),
            status: "done",
            started: now(),
            updated: now(),
            permission_mode: "ask".into(),
            cwd: cwd.into(),
            project: scoped
                .root
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            ..Default::default()
        };
        for (role, body) in history.rows {
            if role == "assistant" {
                session.last_public = body.chars().take(350).collect();
            }
            session.push(role, &body, false);
        }
        Ok(Task {
            session,
            rebase: true,
            import_branch: branch.filter(|_| scoped.root == self.cwd),
            ..Default::default()
        })
    }
}

impl Chats {
    pub(super) fn import_session(
        &self,
        opt: &Options,
        parent: &str,
        turn: &str,
        name: &str,
        arg: &Value,
    ) -> Result<Value> {
        let home = PathBuf::from(std::env::var_os("HOME").context("No local home directory")?);
        let source = text(arg, "source");
        let listing = name == "sessions_list";
        let fields = if listing {
            ["source", "query", "offset"]
        } else {
            ["source", "id", "profile"]
        };
        ensure!(
            arg.as_object()
                .is_some_and(|o| o.keys().all(|k| fields.contains(&k.as_str()))),
            "Unexpected import field"
        );
        let id = text(arg, "id");
        ensure!(
            listing || uuid(id),
            "Copy the exact session ID from sessions_list"
        );
        ensure!(matches!(source, "orca" | "paseo"), "Choose orca or paseo");
        // The source identity stays in the encrypted checkpoint. Explicitly
        // importing after deletion creates a fresh chat, so old clients cannot
        // accidentally deliver messages or decisions to its replacement.
        let identity = |id: &str| format!("{source}/{id}");
        let key = identity(id);
        let existing = |t: &Task| t.import_key.as_ref() == Some(&key);
        let found =
            |t: &Task| json!({"status":"existing","chat":t.session.id,"title":t.session.title});
        if !listing {
            if let Some(t) = self.0.lock().unwrap().values().find(|t| existing(t)) {
                return Ok(found(t));
            }
        }
        let mut entries = if source == "orca" {
            orca::index(&home)?
        } else {
            paseo::index(&home)?
        };
        if listing {
            let query = text(arg, "query").trim().to_lowercase();
            ensure!(query.chars().count() <= 160, "Search query too long");
            let offset = arg["offset"].as_u64().unwrap_or_default() as usize;
            entries.retain(|r| r.title.to_lowercase().contains(&query) || r.id == query);
            entries.sort_by(|a, b| (b.open, &b.updated).cmp(&(a.open, &a.updated)));
            let end = offset.saturating_add(32).min(entries.len());
            let keys: std::collections::BTreeSet<_> = self
                .0
                .lock()
                .unwrap()
                .values()
                .filter_map(|t| t.import_key.clone())
                .collect();
            let sessions = entries
                .iter()
                .skip(offset)
                .take(32)
                .map(|r| {
                    json!({"id":r.id,"title":r.title,"provider":r.provider,"updated":r.updated,
                    "open":r.open,"busy":r.busy,"imported":keys.contains(&identity(&r.id))})
                })
                .collect::<Vec<_>>();
            let profiles = opt
                .profiles
                .iter()
                .filter(|p| p.adapter().is_some())
                .map(|p| json!({"id":p.id,"provider":p.adapter(),"label":p.label}))
                .collect::<Vec<_>>();
            return Ok(
                json!({"source":source,"sessions":sessions,"profiles":profiles,
                "nextOffset":(end<entries.len()).then_some(end)}),
            );
        }
        let mut matches = entries.into_iter().filter(|r| r.id == id);
        let mut row = matches.next().context("No such local session")?;
        ensure!(matches.next().is_none(), "Duplicate source ID");
        ensure!(
            !row.busy,
            "The source session is active. Wait for the turn to finish"
        );
        let profile = row.profile(opt, arg)?;
        let mut history = Transcript::default();
        if source == "orca" {
            orca::messages(&home, id, &mut history)?;
            // A cleared or hidden journal is not permission to recover raw logs.
            ensure!(!history.rows.is_empty(), "No visible messages in Orca");
        }
        let branch = native::read(&home, profile, &mut row, &mut history)?;
        let chat = format!(
            "chat-in-{source}-{}",
            URL.encode(&crate::wire::random()?[..16])
        );
        let mut task = row.task(opt, profile, &chat, history, branch)?;
        task.import_key = Some(key.clone());
        let count = task.session.history.len() as u64 + task.session.archived;
        ensure!(
            self.2.get().is_some() || task.session.pending_pages.len() <= 8,
            "Long imports require persistent storage"
        );
        // Source reads can be slow. Only serialize the final host mutation,
        // rechecking the initiating turn and idempotency before writing.
        let mut all = self.0.lock().unwrap();
        let owner = all.get(parent).context("Missing coordinator")?;
        ensure!(
            owner.running
                && owner.dispatch.active == turn
                && !turn.is_empty()
                && !owner.stop.load(Ordering::Relaxed)
                && !owner.session.plan
                && owner.session.group.is_none(),
            "The initiating turn is no longer active"
        );
        if let Some(t) = all.values().find(|t| existing(t)) {
            return Ok(found(t));
        }
        ensure!(!all.contains_key(&chat), "Chat ID conflict");
        ensure!(all.len() < super::MAX_SESSIONS, "Session limit reached");
        self.write_checkpoint(&mut task)?;
        let result = json!({"status":"imported","chat":chat,"title":task.session.title,"messages":count,
            "profile":profile.id,"folderRestored":opt.root.join(&task.session.cwd)==row.cwd,
            "continuation":if task.import_branch.is_some() {"fork-on-next-message"} else {"recent-text-context"}});
        all.insert(chat, task);
        Ok(result)
    }
}
