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
                .map(|r| json!(r))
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
        let inventory = self.snapshots.names(&effective);
        let mut result = json!({
            "runsRevision":history.revision,"choiceSync":true,"chatDelete":true,
            "remotes":self.primary.as_ref().filter(|_|!indirect).map(|p|p.list()),
            "assistant":if indirect{Value::Null}else{self.chats.dashboard(&self.options,req["assistant"]==true)},
            "organization":prefs.organization,"groups":prefs.groups,"profiles":prefs.public(&effective),"agentScan":self.options.scanner.is_some(),
            "git":self.checkout.snapshot(&effective,busy),"mcp":inventory.names,"mcpProjects":inventory.projects,"mcpRestricted":inventory.restricted,
            "desktop":self.desktop.as_ref().map(|d|d.snapshot(req)),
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
        if req["runsRevision"] == history.revision {
            result["runsSame"] = Value::Bool(true);
        } else {
            result["runs"] = history.runs.clone()
        }
        Ok(result)
    }
}
