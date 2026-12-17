//! Some OMP versions ignore environment-only credentials in usage --json.
//! Read the dedicated, owner-only credential for that particular profile on its Mac.
//! No custom URL, redirect, CLI argument or response body reaches the client.
use super::{epoch_ms, Report, Window};
use crate::host::catalog::omp::owner_file;
use serde_json::Value;
use std::io::Read;
use std::path::Path;
use zeroize::Zeroizing;

fn project(value: &Value) -> Option<Report> {
    if value["success"] != true {
        return None;
    }
    let mut windows: Vec<Window> = vec![];
    for limit in value["data"]["limits"].as_array()? {
        if !matches!(
            limit["type"].as_str(),
            Some("CREDIT_LIMIT" | "TOKENS_LIMIT")
        ) {
            continue;
        }
        let n = limit["number"].as_u64().unwrap_or(1).clamp(1, 365) as f64;
        let hours = match limit["unit"].as_u64() {
            Some(3) => n,
            Some(4) => 24. * n,
            Some(5) => 720. * n,
            Some(6) => 168.,
            _ => continue,
        };
        let maximum = limit["usage"].as_f64().filter(|n| *n > 0.);
        let Some(remaining) = maximum
            .and_then(|m| {
                limit["currentValue"]
                    .as_f64()
                    .map(|spent| 100. * (1. - spent / m))
                    .or_else(|| limit["remaining"].as_f64().map(|v| 100. * v / m))
            })
            .or_else(|| limit["percentage"].as_f64().map(|p| 100. - p))
        else {
            continue;
        };
        let candidate = Window {
            count: None,
            kind: None,
            hours,
            remaining: remaining.clamp(0., 100.),
            reset: epoch_ms(&limit["nextResetTime"]),
        };
        if let Some(earlier) = windows.iter_mut().find(|old| old.hours == hours) {
            if earlier.remaining > candidate.remaining {
                *earlier = candidate
            }
        } else {
            windows.push(candidate)
        }
    }
    windows.sort_by(|a, b| a.hours.total_cmp(&b.hours));
    let report = Report::new("omp-zai-1".into(), "GLM", "1".into(), windows);
    report.valid().then_some(report)
}
pub(super) fn query(home: &Path) -> Option<Report> {
    let mut key = Zeroizing::new(String::new());
    owner_file(home, ".config/zai/api-key", true, 4096)?
        .take(4097)
        .read_to_string(&mut key)
        .ok()?;
    let token = key.trim();
    if !(12..=4096).contains(&token.len()) || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return None;
    }
    project(&super::provider_json(
        "https://api.z.ai/api/monitor/usage/quota/limit",
        token,
    )?)
}
#[test]
fn quota_projection_has_no_raw_fields() {
    let x = serde_json::json!({"success":true,"data":{"account":"ignored","limits":[
        {"type":"CREDIT_LIMIT","unit":6,"percentage":74,"nextResetTime":1811111111},
        {"type":"TIME_LIMIT","unit":5,"number":1,"percentage":32},
        {"type":"CREDIT_LIMIT","unit":3,"number":5,"usage":1000,"currentValue":45,"percentage":4},
        {"type":"TOKENS_LIMIT","unit":3,"number":5,"percentage":4}
    ]}});
    let record = project(&x).unwrap();
    assert_eq!(record.windows.len(), 2);
    assert_eq!(record.windows[0].remaining, 95.5);
    assert_eq!(record.windows[1].hours, 168.);
    assert_eq!(record.windows[1].reset, Some(1811111111000));
    assert!(!serde_json::json!(record).to_string().contains("ignored"));
    assert!(project(&Value::Null).is_none());
}
