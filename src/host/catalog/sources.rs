//! Discovery never walks a source tree. Read only the project roots recorded
//! in the owner's client, and only the servers they have explicitly enabled.
use super::{omp::owner_file, user_file, Catalog};
use serde_json::{json, Value};
use std::io::BufReader;
use std::path::{Path, PathBuf};

#[derive(Default, Clone)]
pub(in crate::host) struct Inventory {
    pub names: Vec<String>,
    pub projects: Vec<Value>,
    pub restricted: Vec<String>,
}

fn has(list: &Value, name: &str) -> bool {
    list.as_array().is_some_and(|l| l.iter().any(|k| k == name))
}

impl Catalog {
    fn json(&mut self, home: &Path, path: &Path) -> Option<Value> {
        let file = path.strip_prefix(home).ok()?.to_str()?;
        self.watch.push(path.to_owned());
        let r = owner_file(home, file, false, 8_388_608)?;
        serde_json::from_reader(BufReader::new(r)).ok()
    }
    fn projects(&mut self, home: &Path, doc: &Value, settings: &Value) {
        let Some(items) = doc["projects"].as_object() else {
            return;
        };
        let Ok(owner) = home.canonicalize() else {
            return;
        };
        for (root, consent) in items
            .iter()
            .filter(|(_, v)| v["hasTrustDialogAccepted"] == true)
            .take(128)
        {
            let root = Path::new(root);
            if !root.starts_with(home)
                || root == home
                || root
                    .components()
                    .any(|p| matches!(p, std::path::Component::ParentDir))
            {
                continue;
            }
            let Ok(real) = root.canonicalize() else {
                continue;
            };
            if Some(real.as_path())
                != root
                    .strip_prefix(home)
                    .ok()
                    .map(|p| owner.join(p))
                    .as_deref()
            {
                continue;
            }
            let mut rows = serde_json::Map::new();
            if let Some(local) = consent["mcpServers"].as_object() {
                rows.extend(local.clone())
            }
            if let Some(project) = self.json(home, &root.join(".mcp.json")) {
                let local = self
                    .json(home, &root.join(".claude/settings.local.json"))
                    .unwrap_or_default();
                if let Some(mcp) = project["mcpServers"].as_object() {
                    for (name, v) in mcp {
                        let enabled = [&local, consent, settings].iter().any(|v| {
                            v["enableAllProjectMcpServers"] == true
                                || has(&v["enabledMcpjsonServers"], name)
                        });
                        let blocked = [&local, consent, settings].iter().any(|v| {
                            has(&v["disabledMcpjsonServers"], name)
                                || has(&v["disabledMcpServers"], name)
                        });
                        if enabled && !blocked {
                            rows.entry(name.clone()).or_insert_with(|| v.clone());
                        }
                    }
                }
            }
            rows.retain(|k, _| !has(&consent["disabledMcpServers"], k));
            if !rows.is_empty() {
                self.scopes.insert(real, Value::Object(rows));
            }
        }
    }
    fn plugins(&mut self, home: &Path, settings: &Value) {
        let Some(enabled) = settings["enabledPlugins"].as_object() else {
            return;
        };
        let Some(plugins) = self.json(home, &home.join(".claude/plugins/installed_plugins.json"))
        else {
            return;
        };
        let base = home.join(".claude/plugins/cache");
        let Ok(real_base) = base.canonicalize() else {
            return;
        };
        for (name, _) in enabled.iter().filter(|(_, v)| **v == true).take(64) {
            let Some(entries) = plugins["plugins"][name].as_array() else {
                continue;
            };
            let Some(folder) = entries
                .iter()
                .find(|p| p["scope"] == "user")
                .and_then(|p| p["installPath"].as_str())
            else {
                continue;
            };
            let folder = Path::new(folder);
            if !folder.starts_with(&base)
                || !folder
                    .canonicalize()
                    .is_ok_and(|v| v.starts_with(&real_base))
            {
                continue;
            }
            if let Some(doc) = self.json(home, &folder.join(".mcp.json")) {
                self.import(doc.get("mcpServers").unwrap_or(&doc), false);
            }
        }
    }
    pub(super) fn read(home: &Path, dir: &Path) -> Self {
        let mut list = Self::default();
        list.watch
            .extend([dir.join("isolated"), dir.join("mcp.json")]);
        if !dir.join("isolated").is_file() && home.is_absolute() {
            let settings = list
                .json(home, &home.join(".claude/settings.json"))
                .unwrap_or_default();
            if let Some(doc) = list.json(home, &home.join(".claude.json")) {
                list.import(&doc["mcpServers"], false);
                list.projects(home, &doc, &settings);
            }
            for file in [
                ".omp/agent/mcp.json",
                ".kimi/mcp.json",
                ".kimi-code/mcp.json",
            ] {
                if let Some(doc) = list.json(home, &home.join(file)) {
                    list.import(&doc["mcpServers"], false)
                }
            }
            let codex = home.join(".codex/config.toml");
            list.watch.push(codex.clone());
            if let Ok(doc) = user_file(&codex) {
                if let Some(entries) = doc["mcp_servers"].as_object() {
                    list.codex_urls.extend(
                        entries
                            .iter()
                            .filter(|(_, v)| v["url"].is_string())
                            .map(|(k, _)| k.clone()),
                    );
                }
                list.import(&doc["mcp_servers"], false);
            }
            if let Some(doc) = list.json(home, &home.join(".openclaw/openclaw.json")) {
                list.import(&doc["mcp"]["servers"], false)
            }
            list.plugins(home, &settings);
        }
        if dir.is_absolute() {
            if let Ok(doc) = user_file(&dir.join("mcp.json")) {
                list.import(&doc["mcpServers"], true)
            }
        }
        list
    }
    fn scope(&mut self, root: &Path) {
        let scopes = std::mem::take(&mut self.scopes);
        if let Some((folder, entries)) = scopes
            .iter()
            .filter(|(p, _)| root.starts_with(p))
            .max_by_key(|(p, _)| p.components().count())
        {
            self.import(entries, false);
            self.project = Some(folder.clone())
        }
    }
    pub fn for_project(root: &Path) -> Self {
        let mut list = Self::load();
        if let Ok(real) = root.canonicalize() {
            list.scope(&real);
        }
        list
    }
    pub(in crate::host) fn inventory(mut self, root: &Path) -> (Vec<PathBuf>, Inventory) {
        let mut inventory = Inventory::default();
        for (project, raw) in &self.scopes {
            let Ok(relative) = project.strip_prefix(root) else {
                continue;
            };
            if relative.as_os_str().is_empty() {
                continue;
            }
            let mut scoped = Self {
                disabled: self.disabled.clone(),
                ..Self::default()
            };
            scoped.import(raw, false);
            let extra: Vec<_> = scoped
                .servers
                .keys()
                .filter(|k| !self.servers.contains_key(*k))
                .collect();
            if !extra.is_empty() {
                inventory
                    .projects
                    .push(json!({"folder":relative,"names":extra}))
            }
        }
        self.scope(root);
        inventory.names.push("Riff".into());
        for (key, server) in self.servers {
            if server.filter.inventory_only {
                inventory.restricted.push(key.clone())
            }
            inventory.names.push(key)
        }
        (self.watch, inventory)
    }
}
