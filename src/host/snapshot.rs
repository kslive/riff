//! Hot path shared by phones, tablets and the local desktop. The journal
//! is updated atomically by independent MCP processes. Recheck its identity
//! on every read so an agent's update is visible without restarting Riff.
use super::catalog::Inventory;
use super::{catalog::Catalog, chats, journal, plugins, workspace, Host, Options, Preferences};
use anyhow::Result;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

fn digest(data: &Value) -> String {
    let mut hash = DefaultHasher::new();
    data.hash(&mut hash);
    format!("{:016x}", hash.finish())
}
type Stamp = Option<(u64, u64, i64, i64, i64, i64, u64)>;
fn stamp(path: &Path) -> Stamp {
    let f = path.metadata().ok()?;
    Some((
        f.dev(),
        f.ino(),
        f.mtime(),
        f.mtime_nsec(),
        f.ctime(),
        f.ctime_nsec(),
        f.len(),
    ))
}
pub(super) struct Journal {
    stamp: Stamp,
    revision: String,
    pub(super) runs: Value,
}

// An agent can fail between progress calls. Show the interruption on the
// wire only. The original journal, attachment ids and optimistic revision
// must remain usable by the next user-initiated turn.
type Interruptions = BTreeMap<String, (String, u64)>;

fn interruptions(sessions: &[Value]) -> Interruptions {
    sessions
        .iter()
        .filter_map(|s| {
            let why = s["interruption"].as_str()?;
            Some((
                s["id"].as_str()?.to_owned(),
                (why.to_owned(), s["updated"].as_u64()?),
            ))
        })
        .collect()
}

fn pause_working_steps(runs: &mut Value, stops: &Interruptions) {
    if stops.is_empty() {
        return;
    }
    for r in runs.as_array_mut().into_iter().flatten() {
        let Some((why, at)) = r["id"].as_str().and_then(|id| stops.get(id)) else {
            continue;
        };
        if (r["status"] != "working" && r["questionRev"].is_null())
            || r["started"].as_u64().unwrap_or(0) > *at
        {
            continue;
        }
        let at = (*at).max(r["updated"].as_u64().unwrap_or(0));
        let Some(events) = r["events"].as_array_mut() else {
            continue;
        };
        let mut active = std::collections::BTreeSet::new();
        for e in events.iter() {
            if e["type"] == "run.start" || e["type"] == "run.finish" {
                active.clear();
            }
            if !matches!(e["type"].as_str(), Some("ticket.add" | "ticket.update")) {
                continue;
            }
            let (Some(id), Some(status)) = (e["id"].as_str(), e["status"].as_str()) else {
                continue;
            };
            if status == "working" {
                active.insert(id.to_owned());
            } else {
                active.remove(id);
            }
        }
        if active.is_empty() {
            continue;
        }
        let text = match why.as_str() {
            "cyberPolicy" => "Пауза · проверка безопасности Codex",
            "workspaceRouting" => "Пауза · нет связи с рабочим пространством Codex",
            "stopped" => "Пауза · запрос остановлен",
            _ => "Пауза · агент не завершил ход",
        };
        for id in active {
            events.push(
                json!({"type":"ticket.update","at":at,"id":id,"status":"blocked","note":text,"interruption":why}),
            );
        }
        events.push(json!({"type":"ticker.set","at":at,"text":text,"interruption":why}));
        r["status"] = json!("paused");
    }
}
#[test]
fn interruption_only_pauses_active_steps_of_the_affected_plan() {
    let active = json!({"status":"working","id":"one","started":1,"rev":20,"events":[
        {"type":"ticket.add","id":"old","status":"working"},
        {"type":"run.start"},
        {"type":"ticket.add","id":"a","status":"working"},
        {"type":"ticket.update","id":"a","status":"done"},
        {"type":"ticket.add","id":"b","status":"working"},
        {"type":"ticket.update","id":"b","progress":42},
        {"type":"ticket.add","id":"c","status":"not_started"},
        {"type":"ticket.add","id":"d","status":"working"}
    ]});
    let stops = interruptions(&[json!({"id":"one","updated":3,"interruption":"stopped"})]);
    let mut rows = json!([active]);
    pause_working_steps(&mut rows, &stops);
    let events = rows[0]["events"].as_array().unwrap();
    assert_eq!(events.len(), 11);
    assert_eq!(events[8]["id"], "b");
    assert_eq!(events[9]["id"], "d");
    assert_eq!(events[10]["interruption"], "stopped");
    assert_eq!(rows[0]["rev"], 20);
    for (field, value) in [
        ("status", json!("waiting")),
        ("status", json!("done")),
        ("id", json!("other")),
        ("started", json!(5)),
        (
            "events",
            json!([{"type":"ticket.add","id":"parked","status":"not_started"}]),
        ),
    ] {
        let mut data = json!([active]);
        data[0][field] = value;
        let original = data.clone();
        pause_working_steps(&mut data, &stops);
        assert_eq!(data, original);
    }
}
struct Names {
    tags: Vec<(PathBuf, Stamp)>,
    inventory: Inventory,
}
#[derive(Default)]
pub(super) struct Cache {
    runs: Mutex<Option<Arc<Journal>>>,
    names: Mutex<Option<Names>>,
    preferences: Mutex<Option<(Stamp, Arc<Preferences>)>>,
}
impl Cache {
    pub(super) fn preferences(&self, opt: &Options) -> Result<Arc<Preferences>> {
        let mut current = self.preferences.lock().unwrap();
        let tag = stamp(&Preferences::path(opt));
        if let Some((_, prefs)) = current.as_ref().filter(|(old, _)| *old == tag) {
            return Ok(prefs.clone());
        }
        let prefs = Arc::new(Preferences::load(opt)?);
        *current = Some((tag, prefs.clone()));
        Ok(prefs)
    }
    pub(super) fn journal(&self, dir: &Path) -> Result<Arc<Journal>> {
        let mut cached = self.runs.lock().unwrap();
        let tag = stamp(&dir.join("runs.json"));
        if let Some(old) = cached.as_ref().filter(|v| v.stamp == tag) {
            return Ok(old.clone());
        }
        let runs = Value::Array(
            journal::load(dir)?
                .into_iter()
                .filter(|r| !chats::assistant::reserved(&r.id))
                .map(|r| {
                    let mut row = json!(r);
                    // Legacy clients route answers and notifications by this wire status.
                    // New clients also see the independent lifetime of the question.
                    if r.question_rev.is_some() {
                        row["status"] = json!("waiting");
                    }
                    row
                })
                .collect(),
        );
        let next = Arc::new(Journal {
            stamp: tag,
            revision: digest(&runs),
            runs,
        });
        *cached = Some(next.clone());
        Ok(next)
    }
    fn names(&self, opt: &Options) -> Inventory {
        if !opt.profiles.iter().any(|p| p.adapter().is_some()) {
            return Inventory::default();
        }
        let mut cache = self.names.lock().unwrap();
        if let Some(old) = cache.as_ref() {
            if old.tags.iter().all(|(p, t)| stamp(p) == *t) {
                return old.inventory.clone();
            }
        }
        let (files, inventory) = Catalog::load().inventory(&opt.root);
        let tags = files
            .into_iter()
            .map(|p| {
                let v = stamp(&p);
                (p, v)
            })
            .collect();
        *cache = Some(Names {
            tags,
            inventory: inventory.clone(),
        });
        inventory
    }
}
impl Host {
    pub(super) fn snapshot(&self, req: &Value, indirect: bool) -> Result<Value> {
        let prefs = self.snapshots.preferences(&self.options)?;
        let effective = prefs.options(&self.options)?;
        let panels = plugins::catalog(self.options.panels.as_deref());
        let layout = plugins::preferences(
            self.options
                .panels
                .as_deref()
                .unwrap_or(&self.options.state),
            &panels,
        );
        let mut sessions = self.chats.list();
        let busy = self.busy();
        let mut folders = BTreeMap::new();
        for session in &mut sessions {
            if let Some(cwd) = session["cwd"].as_str().filter(|s| !s.is_empty()) {
                let git = folders.entry(cwd.to_owned()).or_insert_with(|| {
                    workspace::directory(&effective, cwd)
                        .map(|p| self.checkout.snapshot(&p, busy))
                        .unwrap_or_default()
                });
                session["git"] = git.clone();
            }
        }
        let history = self.snapshots.journal(&self.options.state)?;
        let stops = interruptions(&sessions);
        let runs_revision = if stops.is_empty() {
            history.revision.clone()
        } else {
            digest(&json!([history.revision, stops]))
        };
        let inventory = self.snapshots.names(&effective);
        let mut result = json!({
            "power":1,"runsRevision":runs_revision,"choiceSync":true,"chatDelete":true,
            "folderSync":true,
            "attachmentLimit":workspace::MAX_INPUT,
            "remotes":self.primary.as_ref().filter(|_|!indirect).map(|p|p.list()),
            "assistant":if indirect{Value::Null}else{self.chats.dashboard(&self.options,req["assistant"]==true)},
            "organization":prefs.organization,"groups":prefs.groups,"profiles":prefs.public(&effective),"agentScan":self.options.scanner.is_some(),
            "git":self.checkout.snapshot(&effective,busy),"mcp":inventory.names,"mcpProjects":inventory.projects,"mcpRestricted":inventory.restricted,
            "desktop":self.options.desktop.as_ref().map(|d|d.snapshot(req)),
            "panels":panels,"placements":layout.placements,"pins":layout.pins,
            "simulators":(self.options.devices&&req["simulators"]!=false).then(||self.simulators.read(req["scan"]==true)),
            "updates":self.updates.as_ref().map(|u|u.rows(false)),
            "usage":self.quotas.read(&self.options.state,self.options.quotas,false,&effective.profiles)
        });
        result["chats"] = Value::Array(sessions);
        let revision = digest(&result);
        if req["since"] == revision {
            return Ok(json!({"same":true}));
        }
        result["revision"] = Value::String(revision);
        if req["runsRevision"] == runs_revision {
            result["runsSame"] = Value::Bool(true);
        } else {
            let mut rows = history.runs.clone();
            pause_working_steps(&mut rows, &stops);
            result["runs"] = rows;
        }
        Ok(result)
    }
}
