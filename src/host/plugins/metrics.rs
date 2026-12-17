//! Only explicitly published measurements can leave the panel in a snapshot.
use super::{state_path, Panel, State};
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::Path;
use std::time::UNIX_EPOCH;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Metric {
    id: String,
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    short: Option<String>,
    #[serde(default)]
    value: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    divisor: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    unit: Option<String>,
}

fn text(s: &str, limit: usize) -> bool {
    !s.trim().is_empty()
        && s.chars().count() <= limit
        && !s.chars().any(|c| {
            c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

pub(super) fn valid(metrics: &[Metric], interactive: bool) -> bool {
    let mut ids = BTreeSet::new();
    metrics.len() <= 24
        && metrics.iter().all(|m| {
            // A pin is ext.<panel>.<metric>. Only the panel id can contain dots.
            !m.id.is_empty()
                && m.id.len() <= 30
                && m.id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
                && ids.insert(&m.id)
                && text(&m.label, 48)
                && m.short.as_ref().is_none_or(|s| text(s, 8))
                && m.unit.as_ref().is_none_or(|s| text(s, 8))
                && match &m.source {
                    Some(path) => {
                        interactive
                            && m.value.is_null()
                            && text(path, 192)
                            && path.starts_with('/')
                            && m.divisor.is_none_or(|d| d.is_finite() && d > 0.0)
                    }
                    None => {
                        m.divisor.is_none()
                            && (m.value.is_null() || m.value.as_f64().is_some_and(f64::is_finite))
                    }
                }
        })
}

pub(super) fn published(value: &Value) -> Result<Option<Vec<Metric>>> {
    let Some(rows) = value.get("riffMetrics") else {
        return Ok(None);
    };
    let metrics: Vec<Metric> = serde_json::from_value(rows.clone())?;
    ensure!(valid(&metrics, false), "invalid or duplicate plugin metric");
    Ok(Some(metrics))
}

impl Panel {
    pub(super) fn project(&mut self, root: &Path, data: State) {
        self.state_revision = data.revision;
        // An explicit list replaces the defaults, even when empty. A broken
        // external sample must not hide a panel or show old defaults as live.
        match published(&data.value) {
            Ok(Some(metrics)) => {
                self.metrics = metrics;
                self.metrics_at = data.value["riffMetricsAt"]
                    .as_u64()
                    .filter(|t| (1..=8_640_000_000_000_000).contains(t));
            }
            Ok(None) => {
                // Source pointers are local declarations. Only numbers, labels and
                // units are serialized for clients. Missing readings stay pinnable.
                let mut mapped = false;
                for m in &mut self.metrics {
                    if let Some(path) = m.source.take() {
                        mapped = true;
                        let scale = m.divisor.take().unwrap_or(1.0);
                        m.value = data
                            .value
                            .pointer(&path)
                            .and_then(Value::as_f64)
                            .map(|n| Value::from(n / scale))
                            .unwrap_or(Value::Null);
                    }
                }
                if mapped {
                    self.metrics_at = state_path(root, self)
                        .symlink_metadata()
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64);
                }
            }
            Err(_) => self.metrics.clear(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::plugins::{catalog, create, interactive, state_path, valid_pin};
    use serde_json::json;

    #[test]
    fn metrics_only_update_preserves_view_and_never_exposes_paths() {
        let d = tempfile::tempdir().unwrap();
        let root = Some(d.path());
        let initial = create(
            root,
            &json!({
                "title":"Queue", "rows":[{"label":"Items","value":"Pending"}],
                "icon":"activity", "motion":"pulse", "color":"#aaccee",
                "view":{"script":"Riff.onState(() => Riff.render('Hi'))"}
            }),
        )
        .unwrap();
        let view = |version| {
            interactive(
                root,
                &json!({
                    "type":"panel","id":initial.id,"version":version
                }),
            )
            .unwrap()
        };
        let sample = json!({"queue":{"duration":1475,"path":"local only"}});
        interactive(
            root,
            &json!({"type":"panel_action","id":initial.id,
            "version":1,"revision":0,"value":sample}),
        )
        .unwrap();
        let old = view(1);
        let metric = json!({"id":"delay","label":"Wait","source":"/queue/duration","divisor":1000,"unit":"s"});
        let req = json!({"id":initial.id,"expectedVersion":1,"title":"Queue","metrics":[metric]});
        for bad in [
            json!({"divisor":0}),
            json!({"value":5}),
            json!({"source":"bad"}),
        ] {
            let mut invalid = req.clone();
            for (k, v) in bad.as_object().unwrap() {
                invalid["metrics"][0][k] = v.clone();
            }
            assert!(create(root, &invalid).is_err());
        }
        let updated = json!(create(root, &req).unwrap());
        assert_eq!(updated, json!(catalog(root))[0]);
        assert_eq!(updated["metrics"][0]["value"], 1.475);
        assert!(updated["metrics"][0].get("source").is_none());
        assert!(updated["metrics"][0].get("divisor").is_none());
        assert!(!updated.to_string().contains("local only"));
        for key in [
            "id",
            "title",
            "icon",
            "motion",
            "color",
            "rows",
            "interactive",
        ] {
            assert_eq!(updated[key], json!(initial)[key]);
        }
        assert_eq!(view(2)["view"], old["view"]);
        assert_eq!(view(2)["state"], old["state"]);
        assert!(create(root, &req).is_err());
        let path = state_path(d.path(), &initial);
        std::fs::write(path, "bad sample").unwrap();
        let missing = json!(catalog(root));
        assert!(missing[0]["metrics"][0]["value"].is_null());
        assert!(!missing.to_string().contains("/queue"));
    }

    #[test]
    fn only_valid_explicit_metrics_leave_the_panel() {
        let d = tempfile::tempdir().unwrap();
        let root = Some(d.path());
        let sample = json!({"id":"cpu_0", "label":"Load", "short":"CPU", "value":0, "unit":"%"});
        let panel = create(
            root,
            &json!({"title":"Build", "metrics":[sample],
            "view":{"html":"<p>Build</p>"}}),
        )
        .unwrap();
        let catalog_json = || json!(catalog(root))[0].clone();
        assert_eq!(catalog_json()["metrics"][0], sample);
        assert!(valid_pin(&format!(
            "ext.{}.{}",
            "p".repeat(64),
            "i".repeat(30)
        )));
        for (field, bad) in [
            ("id", json!("a.b")),
            ("id", json!("x".repeat(31))),
            ("value", json!("credential")),
            ("value", json!({"a": 5})),
            ("label", json!("a\nb")),
            ("short", json!(" \u{202e}")),
            ("unit", json!("x".repeat(9))),
            ("script", json!("run")),
        ] {
            let mut metric = sample.clone();
            metric[field] = bad;
            assert!(published(&json!({"riffMetrics":[metric]})).is_err());
        }
        assert!(published(&json!({"riffMetrics":vec![sample.clone();25]})).is_err());
        assert!(create(root, &json!({"title":"Dups", "metrics":[sample,sample]})).is_err());
        let action = |revision: u64, value: Value| {
            interactive(
                root,
                &json!({
                    "type":"panel_action","id":panel.id,"version":1,"revision":revision,"value":value
                }),
            )
        };
        action(0, json!({"metrics":[sample],"name":"internal"})).unwrap();
        assert_eq!(catalog_json()["metrics"][0], sample);
        assert!(action(1, json!({"riffMetrics":[sample,sample]})).is_err());
        let mut missing = sample.clone();
        missing["value"] = Value::Null;
        action(1, json!({"riffMetrics":[missing],"private":"internal"})).unwrap();
        assert_eq!(catalog_json()["metrics"][0], missing);
        assert!(!catalog_json().to_string().contains("internal"));
        let renewed = create(
            root,
            &json!({"id":panel.id, "expectedVersion":1, "title":"New",
            "view":{"html":"<p>New</p>"}}),
        )
        .unwrap();
        assert_eq!(json!(renewed), catalog_json());
        assert_eq!(catalog_json()["metrics"][0], missing);
        let path = state_path(d.path(), &renewed);
        for rows in [json!([]), json!("invalid")] {
            std::fs::write(
                &path,
                json!({"revision":3,"value":{"riffMetrics":rows}}).to_string(),
            )
            .unwrap();
            let current = catalog_json();
            assert_eq!(current["stateRevision"], 3);
            assert!(current.get("metrics").is_none());
        }
    }
}
