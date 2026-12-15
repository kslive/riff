use super::journal::id;
use serde::{Deserialize, Serialize};
use std::path::Path;
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    pub id: String,
    pub title: String,
    pub version: u32,
    pub rows: Vec<Row>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub label: String,
    pub value: String,
}
pub fn catalog(root: Option<&Path>) -> Vec<Panel> {
    let Some(dir) = root.and_then(|p| p.read_dir().ok()) else {
        return vec![];
    };
    let mut panels = Vec::new();
    for file in dir.flatten().take(128) {
        let name = file.path();
        if name.extension().and_then(|v| v.to_str()) != Some("json")
            || !file.file_type().is_ok_and(|t| t.is_file())
            || !file.metadata().is_ok_and(|m| m.len() <= 8192)
        {
            continue;
        }
        let Some(p) = std::fs::read(&name)
            .ok()
            .and_then(|b| serde_json::from_slice::<Panel>(&b).ok())
        else {
            continue;
        };
        if !id(&p.id)
            || name.file_stem().and_then(|v| v.to_str()) != Some(&p.id)
            || p.version == 0
            || p.title.is_empty()
            || p.title.len() > 96
            || p.rows.len() > 20
            || p.rows
                .iter()
                .any(|r| r.label.len() > 100 || r.value.len() > 512)
        {
            continue;
        }
        panels.push(p);
    }
    panels.sort_by(|a, b| a.id.cmp(&b.id));
    panels.truncate(16);
    panels
}
#[test]
fn no_scripts_or_unknown_rights() {
    let d = tempfile::tempdir().unwrap();
    for s in [
        r#"{"id":"status","title":"Test","version":1,"rows":[],"script":"x"}"#,
        r#"{"id":"../x","title":"Test","version":1,"rows":[]}"#,
    ] {
        std::fs::write(d.path().join("status.json"), s).unwrap();
        assert!(catalog(Some(d.path())).is_empty());
    }
}
