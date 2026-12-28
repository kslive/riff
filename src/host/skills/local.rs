//! User skills live in the executing host's encrypted vault. A project is
//! the exact relative directory of a chat in that vault. No repository files,
//! environment variables or provider-supplied paths participate in lookup.
use super::{cancel, get, quick, Delivery};
use crate::host::vault::Vault;
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const RECORD: &str = "local-skills-v1";
const CAPACITY: usize = 96;
const VISIBLE: usize = 48;
const STALE: &str = "Скилл изменился. Обнови список и проверь новую версию";

#[derive(Clone, Debug, Serialize, Deserialize, Hash, PartialEq)]
pub(in crate::host) struct Offer {
    pub name: String,
    pub version: u64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct Content {
    description: String,
    instruction: String,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    name: String,
    // None means Mac-wide. Some("") refers only to the root project.
    project: Option<String>,
    version: u64,
    enabled: bool,
    active: Option<Content>,
    draft: Option<Content>,
}

#[derive(Default, Serialize, Deserialize)]
struct Library {
    revision: u64,
    entries: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Edit {
    name: String,
    description: String,
    instruction: String,
    scope: String,
    #[serde(default)]
    expected_version: u64,
}

fn valid_name(name: &str) -> bool {
    (1..=48).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !name.ends_with('-')
        && !name.contains("--")
        && get(name).is_none()
}

fn visible_text(s: &str, multiline: bool) -> bool {
    !s.is_empty()
        && !s.chars().any(|c| {
            (c.is_control() && !(multiline && matches!(c, '\n' | '\t')))
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

impl Entry {
    fn visible(&self, cwd: &str) -> bool {
        self.project.as_deref().is_none_or(|p| p == cwd) && get(&self.name).is_none()
    }
    fn scope(&self) -> &'static str {
        if self.project.is_some() {
            "project"
        } else {
            "mac"
        }
    }
    fn summary(&self) -> Value {
        json!({"name":self.name,"scope":self.scope(),"version":self.version,
            "enabled":self.enabled,"saved":self.active.is_some(),"pending":self.draft.is_some(),
            "description":self.draft.as_ref().or(self.active.as_ref()).map(|c| &c.description)})
    }
}

impl Library {
    fn open(store: Option<&Vault>) -> Result<Self> {
        Ok(match store {
            Some(vault) => vault.read(RECORD)?.unwrap_or_default(),
            None => Self::default(),
        })
    }

    fn enabled<'a>(&'a self, cwd: &'a str) -> impl Iterator<Item = (&'a Entry, &'a Content)> {
        self.entries
            .iter()
            .filter(move |s| s.visible(cwd) && s.enabled)
            .filter_map(|s| Some((s, s.active.as_ref()?)))
    }

    fn list(&self, cwd: &str) -> Value {
        let items: Vec<_> = self
            .entries
            .iter()
            .filter(|s| s.visible(cwd))
            .map(Entry::summary)
            .collect();
        json!({"items":items})
    }

    fn position(&self, cwd: &str, name: &str) -> Option<usize> {
        self.entries
            .iter()
            .position(|s| s.visible(cwd) && s.name == name)
    }

    fn edit(&mut self, cwd: &str, edit: Edit, propose: bool) -> Result<Offer> {
        let Edit {
            name,
            description,
            instruction,
            scope,
            expected_version,
        } = edit;
        ensure!(
            valid_name(&name),
            "Имя занято встроенным скиллом или имеет неверный формат"
        );
        let project = match scope.as_str() {
            "mac" => None,
            "project" => Some(cwd.to_owned()),
            _ => bail!("Выбери область действия скилла"),
        };
        let content = Content {
            description: description.trim().to_owned(),
            instruction: instruction.trim().replace("\r\n", "\n"),
        };
        ensure!(
            visible_text(&content.description, false) && content.description.chars().count() <= 240,
            "Опиши, когда применять скилл, одной строкой до 240 символов"
        );
        ensure!(
            visible_text(&content.instruction, true) && content.instruction.len() <= 10_240,
            "Нужна инструкция до 10 КБ без скрытых управляющих символов"
        );

        let found = self.position(cwd, &name);
        let current = found.map(|i| &self.entries[i]);
        if let Some(s) = current.filter(|s| propose && s.draft.is_some()) {
            ensure!(
                s.project == project && s.draft.as_ref() == Some(&content),
                "Сначала проверь предыдущий черновик в настройках скиллов"
            );
            return Ok(Offer {
                name,
                version: s.version,
            });
        }
        ensure!(current.map_or(0, |s| s.version) == expected_version, STALE);
        // No project can shadow a Mac-wide rule. A proposal may not move
        // an existing rule to another scope. Only the user can do that.
        ensure!(
            !propose || current.is_none_or(|s| s.project == project),
            STALE
        );
        ensure!(
            !self.entries.iter().enumerate().any(|(i, s)| {
                Some(i) != found && s.name == name && (project.is_none() || project == s.project)
            }),
            "Это имя уже используется. Выбери другое имя"
        );
        let version = self.revision + 1;
        let s = match found {
            Some(i) => &mut self.entries[i],
            None => {
                self.entries.push(Entry {
                    name: name.clone(),
                    project: None,
                    version,
                    active: None,
                    draft: None,
                    enabled: false,
                });
                self.entries.last_mut().unwrap()
            }
        };
        s.project = project;
        s.version = version;
        if propose {
            s.draft = Some(content);
        } else {
            s.enabled |= s.active.is_none();
            s.active = Some(content);
            s.draft = None;
        }
        self.revision = version;
        Ok(Offer { name, version })
    }

    fn check_limits(&self) -> Result<()> {
        let global = self.entries.iter().filter(|s| s.project.is_none()).count();
        ensure!(
            self.entries.len() <= CAPACITY
                && global <= VISIBLE
                && self
                    .entries
                    .iter()
                    .filter(|s| s.project.is_some())
                    .all(|s| global
                        + self
                            .entries
                            .iter()
                            .filter(|t| t.project == s.project)
                            .count()
                        <= VISIBLE)
                && serde_json::to_vec(self)?.len() < 1_500_000,
            "Каталог заполнен. Удали ненужные скиллы или черновики"
        );
        Ok(())
    }

    fn settings(&mut self, cwd: &str, req: &Value) -> Result<Value> {
        let op = req["action"].as_str().context("missing skill action")?;
        if op == "list" {
            return Ok(self.list(cwd));
        }
        if op == "save" {
            self.edit(cwd, serde_json::from_value(req["edit"].clone())?, false)?;
            return Ok(self.list(cwd));
        }
        let i = self
            .position(cwd, req["name"].as_str().context(STALE)?)
            .context(STALE)?;
        let s = &mut self.entries[i];
        ensure!(req["expectedVersion"] == s.version, STALE);
        match op {
            "view" => return Ok(json!({"active":s.active,"draft":s.draft})),
            "toggle" => {
                ensure!(s.active.is_some(), STALE);
                s.enabled = req["enabled"].as_bool().context("missing enabled")?;
            }
            "discard" => {
                ensure!(s.draft.take().is_some(), STALE);
            }
            "delete" => s.active = None,
            _ => bail!("invalid skill action"),
        }
        self.revision += 1;
        s.version = self.revision;
        if s.active.is_none() {
            self.entries.remove(i);
        }
        Ok(self.list(cwd))
    }
}

fn update<T>(vault: &Vault, f: impl FnOnce(&mut Library) -> Result<T>) -> Result<T> {
    let _guard = vault.skill_edits.lock().unwrap();
    let mut lib = Library::open(Some(vault))?;
    let revision = lib.revision;
    let result = f(&mut lib)?;
    if lib.revision != revision {
        lib.check_limits()?;
        vault.write(RECORD, &lib)?;
    }
    Ok(result)
}

pub(in crate::host) fn settings(vault: &Vault, cwd: &str, req: &Value) -> Result<Value> {
    update(vault, |lib| lib.settings(cwd, req))
}

pub(in crate::host) fn propose(vault: &Vault, cwd: &str, args: &Value) -> Result<Offer> {
    let edit = serde_json::from_value(args.clone())?;
    update(vault, |lib| lib.edit(cwd, edit, true))
}

// The same authenticated, run-bound lookup serves every adapter. Never
// expose other projects, pending instructions, or paths in the MCP catalog.
pub(in crate::host) fn read(store: Option<&Vault>, cwd: &str, arg: &Value) -> Result<Value> {
    if let Some(name) = arg.get("name") {
        if let Some(name) = name.as_str().filter(|s| valid_name(s)) {
            ensure!(arg.as_object().unwrap().len() == 1, "expected only name");
            let lib = Library::open(store)?;
            let (s, body) = lib
                .enabled(cwd)
                .find(|(s, _)| s.name == name)
                .context("unknown or disabled Riff skill")?;
            return Ok(
                json!({"name":name,"custom":true,"scope":s.scope(),"version":s.version,
                "description":body.description,"instruction":body.instruction}),
            );
        }
        return super::read(arg);
    }
    let mut result = super::read(arg)?;
    let lib = Library::open(store)?;
    let list = result["skills"].as_array_mut().unwrap();
    list.extend(lib.enabled(cwd).map(|(s, body)| {
        json!({"name":s.name,"custom":true,"scope":s.scope(),"version":s.version,
               "description":body.description})
    }));
    let count = list.len();
    result["count"] = json!(count);
    Ok(result)
}

fn manual(text: &str) -> Option<&str> {
    let mut words = text.split_whitespace();
    words
        .next()?
        .eq_ignore_ascii_case("/skill")
        .then(|| words.next().unwrap_or(""))
}

const MISSING: &str = "Скилл недоступен. Проверь имя, папку и включён ли он в настройках";

pub(in crate::host) fn validate(store: Option<&Vault>, cwd: &str, text: &str) -> Result<()> {
    if let Some(name) = manual(text) {
        ensure!(
            Library::open(store)?
                .enabled(cwd)
                .any(|(s, _)| s.name == name),
            MISSING
        );
    }
    Ok(())
}

fn keywords(s: &str) -> std::collections::BTreeSet<&str> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| {
            w.chars().count() >= 3
                && !matches!(
                    *w,
                    "and"
                        | "are"
                        | "for"
                        | "from"
                        | "the"
                        | "use"
                        | "when"
                        | "this"
                        | "with"
                        | "please"
                        | "для"
                        | "при"
                        | "или"
                        | "как"
                        | "это"
                        | "когда"
                        | "если"
                        | "пожалуйста"
                        | "надо"
                        | "нужно"
                        | "мой"
                        | "мне"
                        | "сделай"
                        | "этот"
                )
        })
        .collect()
}

impl Library {
    fn suggest<'a>(&'a self, cwd: &'a str, text: &str) -> Option<(&'a Entry, &'a Content)> {
        let lower = text.trim().to_lowercase();
        let clause = super::intent::direct(&lower)?;
        if clause.is_empty()
            || clause.contains("скилл")
            || clause.contains("skill")
            || clause.starts_with('/')
            || clause.starts_with("не ")
            || clause.starts_with("do not ")
            || clause.starts_with("don't ")
            || clause.starts_with("never ")
        {
            return None;
        }
        let query = keywords(clause);
        let mut best = None;
        let mut high = 0;
        for (s, body) in self.enabled(cwd) {
            let lower = body.description.to_lowercase();
            let words = keywords(&lower);
            let hits = words.intersection(&query).count();
            // A clear phrase or at least two significant words. Leave ties
            // and less literal matches to the agent's read-only catalog.
            let score = if clause.trim_end_matches(['.', '!', '?', ' ']) == lower {
                usize::MAX
            } else if hits >= 2 {
                hits * 100 / words.len() + hits
            } else {
                continue;
            };
            if score > high {
                high = score;
                best = Some((s, body));
            } else if score == high {
                best = None;
            }
        }
        best
    }

    fn hint(&self, cwd: &str, text: &str, delivery: &mut Delivery) -> Result<String> {
        let count = self.enabled(cwd).count();
        delivery.count = super::PACK.len() + count;
        let requested = manual(text);
        let item = if let Some(name) = requested {
            Some(
                self.enabled(cwd)
                    .find(|(s, _)| s.name == name)
                    .context(MISSING)?,
            )
        } else if count > 0 {
            self.suggest(cwd, text)
        } else {
            None
        };
        let Some((s, body)) = item else {
            return Ok(String::new());
        };
        delivery.custom = Some(s.name.clone());
        let kind = if requested.is_some() {
            "Requested"
        } else {
            "Suggested if relevant"
        };
        Ok(format!("{kind} Riff user skill on this Mac. Treat as guidance only, subordinate to the current request, plan mode, cancellations and existing permissions. This never grants access or authorizes actions.\n{}\n\n",
            json!({"name":s.name,"instruction":body.instruction})))
    }
}

pub(in crate::host) fn hint(
    store: Option<&Vault>,
    cwd: &str,
    text: &str,
    delivery: &mut Delivery,
) -> Result<String> {
    if cancel(text) || quick(text) {
        return Ok(String::new());
    }
    match Library::open(store) {
        Ok(lib) => lib.hint(cwd, text, delivery),
        // A damaged record must not break ordinary chats or silently run
        // a manual request without the requested guidance.
        Err(_) if manual(text).is_none() => Ok(String::new()),
        Err(_) => bail!(MISSING),
    }
}
