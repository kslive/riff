//! Per-Mac manifests, versioned interactive views and optimistic shared state.
//! Code runs only inside an isolated UI worker, never on this host.
mod metrics;
use super::journal::id;
use anyhow::{bail, ensure, Context, Result};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
const MAX_PANELS: usize = 64;
const MAX_VIEW: usize = 92 * 1024;
const MAX_STATE: usize = 16 * 1024;
const MAX_BYTES: usize = 8192;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    pub id: String,
    pub title: String,
    pub version: u32,
    #[serde(default)]
    pub rows: Vec<Row>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    metrics: Vec<metrics::Metric>,
    #[serde(
        skip_deserializing,
        skip_serializing_if = "Option::is_none",
        rename = "metricsAt"
    )]
    metrics_at: Option<u64>,
    #[serde(default)]
    pub interactive: bool,
    #[serde(
        default,
        skip_deserializing,
        skip_serializing_if = "is_zero",
        rename = "stateRevision"
    )]
    pub state_revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glyph: Option<String>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub label: String,
    pub value: String,
}
impl Panel {
    fn valid(&self) -> bool {
        id(&self.id)
            && !self.id.starts_with('.')
            && self.version > 0
            && !self.title.trim().is_empty()
            && self.title.len() <= 96
            && !self.title.chars().any(char::is_control)
            && self.icon.as_ref().is_none_or(|key| {
                !key.is_empty()
                    && key.len() <= 48
                    && key
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            })
            && self
                .motion
                .as_ref()
                .is_none_or(|s| matches!(s.as_str(), "pulse" | "float" | "spin" | "rock" | "none"))
            && self.color.as_ref().is_none_or(|s| {
                s.len() == 7
                    && s.starts_with('#')
                    && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
            })
            && self.glyph.as_ref().is_none_or(|s| {
                !s.is_empty()
                    && s.len() <= 640
                    && s.bytes()
                        .all(|c| b"MLHVCSQTAZmlhvcsqtaz0-9 ,.+-".contains(&c) || c.is_ascii_digit())
            })
            && metrics::valid(&self.metrics, self.interactive)
            && self.rows.len() <= 20
            && self
                .rows
                .iter()
                .all(|r| !r.label.trim().is_empty() && r.label.len() <= 100 && r.value.len() <= 512)
    }
}
pub fn catalog(root: Option<&Path>) -> Vec<Panel> {
    let Some(dir) = root.and_then(|p| p.read_dir().ok()) else {
        return vec![];
    };
    let mut panels = Vec::new();
    for file in dir.flatten().take(256) {
        let name = file.path();
        if name.extension().and_then(|v| v.to_str()) != Some("json")
            || !file.file_type().is_ok_and(|t| t.is_file())
            || !file.metadata().is_ok_and(|m| m.len() <= MAX_BYTES as u64)
        {
            continue;
        }
        let Some(mut p) = fs::read(&name)
            .ok()
            .and_then(|b| serde_json::from_slice::<Panel>(&b).ok())
        else {
            continue;
        };
        if p.valid() && name.file_stem().and_then(|v| v.to_str()) == Some(&p.id) {
            if p.interactive {
                let root = name.parent().unwrap();
                if !view_path(root, &p).is_file() {
                    continue;
                }
                p.project(root, state(root, &p).unwrap_or_default());
            }
            panels.push(p)
        }
    }
    panels.sort_by(|a, b| a.id.cmp(&b.id));
    panels.truncate(MAX_PANELS);
    panels
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Layout {
    pub placements: BTreeMap<String, Placement>,
    pub pins: BTreeMap<String, Vec<String>>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    place: Location,
    full: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Location {
    Left,
    Top,
    Right,
    Bottom,
    Drawer,
}
fn allowed(key: &str, panels: &[Panel]) -> bool {
    matches!(key, "progress" | "myness" | "power")
        || key
            .strip_prefix("ext.")
            .is_some_and(|id| panels.iter().any(|t| t.id == id))
}
fn layout(dir: &Path) -> Result<Layout> {
    let path = dir.join(".cove-layout");
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Layout::default()),
        Ok(m) => ensure!(m.is_file() && m.len() <= 65536, "invalid layout file"),
        Err(e) => return Err(e.into()),
    }
    Ok(serde_json::from_reader(std::io::BufReader::new(
        fs::File::open(path)?.take(65536),
    ))?)
}
pub fn preferences(dir: &Path, panels: &[Panel]) -> Layout {
    let mut value = layout(dir).unwrap_or_default();
    value.placements.retain(|key, _| allowed(key, panels));
    value.pins.retain(|key, items| {
        matches!(key.as_str(), "limits" | "chats" | "models" | "metrics")
            && items.len() <= 64
            && items.iter().all(|id| valid_pin(id))
    });
    value
}
fn valid_pin(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 100
        && v.bytes()
            .all(|x| x.is_ascii_alphanumeric() || b"._-".contains(&x))
}
fn lock(dir: &Path) -> Result<fs::File> {
    let path = dir.join(".cove-layout.lock");
    ensure!(!path.is_symlink(), "invalid layout lock");
    let f = OpenOptions::new().create(true).append(true).open(path)?;
    FileExt::lock_exclusive(&f)?;
    Ok(f)
}
/// Update a single placement or pin. Two devices cannot overwrite other entries.
pub fn update(dir: &Path, root: Option<&Path>, req: &Value) -> Result<Value> {
    let _guard = lock(dir)?;
    let mut view = layout(dir)?;
    let key = req["key"].as_str().context("missing key")?;
    let out = match req["type"].as_str() {
        Some("clear_chats") => {
            if let Some(chats) = view.pins.get_mut("chats") {
                let ids = req["ids"].as_array().context("missing IDs")?;
                chats.retain(|id| !ids.iter().any(|key| key == id));
            }
            Value::Null
        }
        Some("place") => {
            let panels = catalog(root);
            ensure!(allowed(key, &panels), "unknown plugin");
            view.placements.retain(|k, _| allowed(k, &panels));
            view.placements.insert(
                key.to_string(),
                Placement {
                    place: serde_json::from_value(req["place"].clone())?,
                    full: req["full"].as_bool().context("missing display mode")?,
                },
            );
            json!(view.placements)
        }
        Some("pin") => {
            ensure!(
                matches!(key, "limits" | "chats" | "models" | "metrics"),
                "invalid pin group"
            );
            let item = req["item"].as_str().context("missing item")?;
            ensure!(valid_pin(item), "invalid pin");
            let items = view.pins.entry(key.to_string()).or_insert_with(|| {
                // The first limit click starts with the currently displayed default windows.
                let mut initial = vec![];
                if key == "limits" {
                    for v in req["initial"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .take(12)
                        .filter_map(Value::as_str)
                    {
                        if valid_pin(v) && !initial.iter().any(|x| x == v) {
                            initial.push(v.to_string());
                        }
                    }
                }
                initial
            });
            let on = req["on"].as_bool().context("missing pin state")?;
            if !on {
                items.retain(|x| x != item)
            } else if !items.iter().any(|x| x == item) {
                ensure!(items.len() < 64, "too many pins");
                items.push(item.to_string());
            }
            json!(view.pins)
        }
        _ => bail!("unknown preference"),
    };
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut temp, &view)?;
    temp.as_file().sync_all()?;
    temp.persist(dir.join(".cove-layout"))?;
    Ok(out)
}
fn is_zero(v: &u64) -> bool {
    *v == 0
}
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, default)]
struct View {
    html: String,
    css: String,
    script: String,
}
#[derive(Default, Serialize, Deserialize)]
struct State {
    revision: u64,
    value: Value,
}
fn view_path(root: &Path, panel: &Panel) -> std::path::PathBuf {
    root.join(format!(".cove-view-{}-{}", panel.id, panel.version))
}
fn state_path(root: &Path, panel: &Panel) -> std::path::PathBuf {
    root.join(format!(".cove-state-{}", panel.id))
}
fn load<T: serde::de::DeserializeOwned>(path: &Path, max: usize) -> Result<T> {
    let meta = path.symlink_metadata()?;
    ensure!(
        meta.is_file() && meta.len() <= max as u64,
        "invalid plugin file"
    );
    Ok(serde_json::from_reader(std::io::BufReader::new(
        fs::File::open(path)?.take(max as u64 + 1),
    ))?)
}
fn state(root: &Path, panel: &Panel) -> Result<State> {
    let path = state_path(root, panel);
    if path.try_exists()? {
        load(&path, MAX_STATE + 96)
    } else {
        Ok(State::default())
    }
}
fn write_atomic(root: &Path, path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let mut f = tempfile::NamedTempFile::new_in(root)?;
    f.write_all(bytes)?;
    f.as_file().sync_all()?;
    if replace {
        f.persist(path)?;
    } else {
        f.persist_noclobber(path)?;
    }
    Ok(())
}
pub fn interactive(root: Option<&Path>, req: &Value) -> Result<Value> {
    let dir = root.context("custom panels disabled")?;
    let key = req["id"]
        .as_str()
        .filter(|v| id(v) && !v.starts_with('.'))
        .context("invalid plugin key")?;
    let _guard = lock(dir)?;
    let panel: Panel = load(&dir.join(format!("{key}.json")), MAX_BYTES)?;
    ensure!(
        panel.id == key && panel.valid() && panel.interactive && req["version"] == panel.version,
        "Обнови версию плагина"
    );
    let mut data = state(dir, &panel)?;
    if req["type"] == "panel_action" {
        ensure!(
            req["revision"] == data.revision,
            "Данные плагина уже изменились"
        );
        let value = req.get("value").context("missing plugin state")?;
        ensure!(
            serde_json::to_vec(value)?.len() <= MAX_STATE,
            "Слишком много данных для плагина"
        );
        metrics::published(value)?;
        data.revision = data
            .revision
            .checked_add(1)
            .context("state revision limit")?;
        data.value = value.clone();
        write_atomic(
            dir,
            &state_path(dir, &panel),
            &serde_json::to_vec(&data)?,
            true,
        )?;
        return Ok(json!(data));
    }
    let view: View = load(&view_path(dir, &panel), MAX_VIEW)?;
    Ok(json!({"view":view,"state":data,"version":panel.version}))
}
/// Local collectors can use the same lock, size limits and optimistic
/// concurrency as the sandbox. Never put the state in command line arguments.
pub fn plugin_state(
    root: &Path,
    id: &str,
    version: u32,
    write: Option<(u64, impl Read)>,
) -> Result<Value> {
    let mut req = json!({"type":"panel","id":id,"version":version});
    if let Some((revision, reader)) = write {
        let mut bytes = Vec::new();
        reader.take(MAX_STATE as u64 + 1).read_to_end(&mut bytes)?;
        ensure!(bytes.len() <= MAX_STATE, "plugin state exceeds 16 KiB");
        req["type"] = json!("panel_action");
        req["revision"] = json!(revision);
        req["value"] = serde_json::from_slice(&bytes)?;
        let result = interactive(Some(root), &req)?;
        Ok(json!({"revision":result["revision"]}))
    } else {
        Ok(interactive(Some(root), &req)?["state"].take())
    }
}
pub fn create(root: Option<&Path>, req: &Value) -> Result<Panel> {
    let dir = root.context("custom panels disabled")?;
    let _guard = lock(dir)?;
    let existing = catalog(Some(dir));
    let mut args = req.clone();
    let data = args.as_object_mut().context("expected object")?;
    data.remove("type");
    let mut spec = data
        .remove("view")
        .map(serde_json::from_value::<View>)
        .transpose()?;
    let expected = data.remove("expectedVersion");
    let previous = match data.remove("id") {
        Some(key) => {
            let v = existing
                .iter()
                .find(|p| key == p.id)
                .context("No such plugin on this Mac")?;
            ensure!(
                v.id.starts_with("custom-") && expected == Some(json!(v.version)),
                "Supply the current expectedVersion from plugin_list"
            );
            Some(v)
        }
        None => {
            ensure!(
                expected.is_none() && existing.len() < MAX_PANELS,
                "panel limit or missing id"
            );
            None
        }
    };
    ensure!(
        data.keys().all(|k| matches!(
            k.as_str(),
            "title" | "rows" | "metrics" | "icon" | "motion" | "color" | "glyph"
        )),
        "unexpected plugin field"
    );
    let (key, version) = if let Some(prev) = previous {
        // A metrics-only update keeps the existing view and styling. Never
        // persist the projected catalog in place of its original declarations.
        if spec.is_none() && data.contains_key("metrics") && !data.contains_key("rows") {
            if prev.interactive {
                spec = Some(load(&view_path(dir, prev), MAX_VIEW)?);
            }
            for (name, value) in json!(prev).as_object().unwrap() {
                if matches!(
                    name.as_str(),
                    "rows" | "icon" | "motion" | "color" | "glyph"
                ) {
                    data.entry(name).or_insert_with(|| value.clone());
                }
            }
        }
        (
            prev.id.clone(),
            prev.version
                .checked_add(1)
                .context("plugin version limit")?,
        )
    } else {
        (
            format!(
                "custom-{:016x}",
                u64::from_be_bytes(crate::wire::random()?[..8].try_into()?)
            ),
            1,
        )
    };
    data.insert("id".into(), json!(key));
    data.insert("version".into(), json!(version));
    data.insert("interactive".into(), json!(spec.is_some()));
    let mut panel: Panel = serde_json::from_value(args)?;
    ensure!(
        panel.valid()
            && !existing
                .iter()
                .any(|e| e.id != key && e.title == panel.title),
        "invalid or duplicate panel"
    );
    let body = serde_json::to_vec(&panel)?;
    ensure!(body.len() <= MAX_BYTES, "metadata too large");
    if let Some(view) = spec {
        ensure!(
            !view.html.trim().is_empty() || !view.script.trim().is_empty(),
            "empty plugin view"
        );
        let code = serde_json::to_vec(&view)?;
        ensure!(code.len() <= MAX_VIEW, "plugin view too large");
        // Manifest switches only after the new view has been flushed completely.
        write_atomic(dir, &view_path(dir, &panel), &code, true)?;
        panel.project(dir, state(dir, &panel)?);
    }
    write_atomic(
        dir,
        &dir.join(format!("{key}.json")),
        &body,
        previous.is_some(),
    )?;
    if let Some(prev) = previous.filter(|p| p.interactive) {
        let _ = fs::remove_file(view_path(dir, prev));
    }
    Ok(panel)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_scripts_or_unknown_rights() {
        let d = tempfile::tempdir().unwrap();
        for s in [
            r#"{"id":"status","title":"Test","version":1,"rows":[],"script":"x"}"#,
            r#"{"id":"../x","title":"Test","version":1,"rows":[]}"#,
        ] {
            fs::write(d.path().join("status.json"), s).unwrap();
            assert!(catalog(Some(d.path())).is_empty());
        }
        let req = json!({"type":"plugin_create","title":"Test","rows":[]});
        assert!(create(None, &req).is_err());
        for key in ["path", "script", "id", "url", "permissions"] {
            let mut bad = req.clone();
            bad[key] = json!("test");
            assert!(create(Some(d.path()), &bad).is_err());
        }
    }
    #[test]
    fn isolated_host_layout() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let p=create(Some(a.path()),&json!({"type":"plugin_create","title":"Build","rows":[{"label":"Tests","value":"OK"}]})).unwrap();
        let mut req =
            json!({"type":"place","key":format!("ext.{}",p.id),"place":"top","full":true});
        assert!(update(b.path(), Some(b.path()), &req).is_err());
        update(a.path(), Some(a.path()), &req).unwrap();
        req["key"] = json!("tasks");
        req["place"] = json!("other");
        assert!(update(a.path(), Some(a.path()), &req).is_err());
        for item in ["sample.0", "sample.1"] {
            update(
                a.path(),
                None,
                &json!({"type":"pin","key":"limits","initial":["default.0"],"item":item,"on":true}),
            )
            .unwrap();
        }
        let view = preferences(a.path(), &catalog(Some(a.path())));
        assert_eq!(view.placements.len(), 1);
        assert_eq!(view.pins["limits"], ["default.0", "sample.0", "sample.1"]);
        assert!(preferences(b.path(), &[]).pins.is_empty());
        assert!(catalog(Some(b.path())).is_empty());
    }
}
