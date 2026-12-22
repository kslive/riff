//! Claude Code's non-interactive control protocol. A probe never sends a user
//! turn, reads credentials, runs a project hook or invokes a profile wrapper.
use super::{epoch_ms, now, Profile, Report, StdioClient, Window};
use crate::host::preferences::{account_dir, valid_model, ModelCapabilities};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

pub(super) type Models = BTreeMap<String, ModelCapabilities>;

fn managed(p: &Profile) -> Option<PathBuf> {
    let [env, var, bin] = p.argv.as_slice() else {
        return None;
    };
    let dir = account_dir(&p.id);
    (p.id.starts_with("profile-")
        && crate::host::journal::id(&p.id)
        && env == "/usr/bin/env"
        && bin == "claude"
        && var.strip_prefix("CLAUDE_CONFIG_DIR=").map(Path::new) == Some(&dir)
        && dir.is_absolute()
        && dir.is_dir()
        && !dir.is_symlink())
    .then_some(dir)
}

// Separate logins use stable keys even when another profile is removed.
// Preserve the numeric slots used by existing terminal status lines.
pub(in crate::host) fn slot(p: &Profile, index: usize) -> String {
    if managed(p).is_some() {
        p.id.clone()
    } else {
        index.to_string()
    }
}
pub(in crate::host) fn id(p: &Profile, profiles: &[Profile]) -> String {
    format!("claude-{}", slot(p, p.slot(profiles)))
}
pub(super) fn accounts(profiles: &[Profile]) -> Vec<(String, &Profile)> {
    let mut list = Vec::new();
    for p in profiles.iter().filter(|p| p.adapter() == Some("claude")) {
        if p.argv != ["claude"] && managed(p).is_none() {
            continue;
        }
        let key = id(p, profiles);
        if !list.iter().any(|(k, _)| k == &key) {
            list.push((key, p));
        }
        if list.len() >= 8 {
            break;
        }
    }
    list
}

fn control(cli: &mut StdioClient, kind: &str) -> Result<Value> {
    let id = format!("riff-info-{kind}");
    cli.send(json!({"type":"control_request","request_id":id,"request":{"subtype":kind}}))?;
    let end = Instant::now() + Duration::from_secs(10);
    for _ in 0..32 {
        let frame = cli
            .receive(end.saturating_duration_since(Instant::now()))?
            .context("Claude Code control timeout")?;
        ensure!(frame["type"] != "control_request", "unexpected interaction");
        let reply = &frame["response"];
        if frame["type"] != "control_response" || reply["request_id"] != id {
            continue;
        }
        ensure!(
            reply["subtype"] == "success",
            "Claude Code control unavailable"
        );
        return Ok(reply["response"].clone());
    }
    bail!("Claude Code control response missing")
}

fn models(init: &Value) -> Models {
    let mut result = Models::new();
    for entry in init["models"].as_array().into_iter().flatten().take(96) {
        let Some(alias) = entry["value"].as_str().filter(|s| valid_model(s)) else {
            continue;
        };
        let key = if alias == "default" { "" } else { alias };
        let title = entry["resolvedModel"]
            .as_str()
            .filter(|s| valid_model(s))
            .or_else(|| {
                entry["displayName"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control))
            })
            .map(str::to_owned);
        let mut efforts = Vec::new();
        if entry["supportsEffort"] != false {
            for level in entry["supportedEffortLevels"]
                .as_array()
                .into_iter()
                .flatten()
                .take(16)
            {
                if let Some(level) = level
                    .as_str()
                    .filter(|s| matches!(*s, "low" | "medium" | "high" | "xhigh" | "max"))
                {
                    if !efforts.iter().any(|v| v == level) {
                        efforts.push(level.to_owned());
                    }
                }
            }
            if efforts.is_empty()
                && entry["supportsEffort"] == true
                && !entry["supportedEffortLevels"].is_array()
            {
                efforts = ["low", "medium", "high"].map(String::from).to_vec();
            }
        }
        result.insert(
            key.to_owned(),
            ModelCapabilities {
                title,
                efforts,
                ..Default::default()
            },
        );
    }
    result
}

pub(super) fn query(p: &Profile, publish: impl FnOnce(Models)) -> Result<Vec<Window>> {
    let tmp = tempfile::tempdir()?;
    let mut cmd = Command::new("claude");
    if p.argv != ["claude"] {
        let dir = managed(p).context("not a native Claude login")?;
        cmd.env("CLAUDE_CONFIG_DIR", dir)
            .env_remove("ANTHROPIC_API_KEY")
            .env_remove("ANTHROPIC_AUTH_TOKEN")
            .env_remove("CLAUDE_CODE_OAUTH_TOKEN");
    }
    cmd.current_dir(tmp.path())
        .env("DISABLE_AUTOUPDATER", "1")
        .env("DISABLE_TELEMETRY", "1")
        .args([
            "--print",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--no-session-persistence",
            "--tools",
            "",
            "--disable-slash-commands",
            "--strict-mcp-config",
            "--mcp-config",
            r#"{"mcpServers":{}}"#,
            "--settings",
            r#"{"disableAllHooks":true}"#,
        ]);
    let mut cli = StdioClient::spawn(&mut cmd)?;
    let table = models(&control(&mut cli, "initialize")?);
    // Publish before any network-bound usage lookup. Older CLIs and some
    // logins can return a valid catalogue but no rate limits.
    if !table.is_empty() {
        publish(table);
    }
    let limits = windows(&control(&mut cli, "get_usage")?);
    ensure!(!limits.is_empty(), "Claude Code did not report limits");
    Ok(limits)
}

// get_usage gives an RFC3339 instant. Terminal and SDK events give Unix time.
fn reset(v: &Value) -> Option<u64> {
    if let Some(ms) = epoch_ms(v) {
        return Some(ms);
    }
    use toml::value::{Datetime, Offset};
    let date = v.as_str()?.parse::<Datetime>().ok()?;
    let (d, t) = (date.date?, date.time?);
    let offset = match date.offset? {
        Offset::Z => 0,
        Offset::Custom { minutes } => i64::from(minutes),
    };
    // Days from 1970-01-01. Start the year in March, after leap day.
    let year = i64::from(d.year) - i64::from(d.month <= 2);
    let month = (i64::from(d.month) + 9) % 12;
    let days =
        year * 365 + year / 4 - year / 100 + year / 400 + (153 * month + 2) / 5 + i64::from(d.day)
            - 719469;
    let minutes = (days * 24 + i64::from(t.hour)) * 60 + i64::from(t.minute) - offset;
    let ms = (minutes * 60 + i64::from(t.second?)) * 1000
        + i64::from(t.nanosecond.unwrap_or(0) / 1_000_000);
    u64::try_from(ms).ok()
}

pub(super) fn windows(raw: &Value) -> Vec<Window> {
    if raw["rate_limits_available"] == false {
        return Vec::new();
    }
    let event = &raw["rate_limit_info"];
    [
        ("five_hour", "fiveHour", 5.),
        ("seven_day", "sevenDay", 168.),
    ]
    .into_iter()
    .filter_map(|(name, camel, hours)| {
        let (used, until) = if event.is_object() {
            // SDK utilization is a fraction. The control response and
            // statusLine use percentages, including values below 1%.
            let buckets = &event["unifiedWindows"];
            let w = buckets
                .get(name)
                .or_else(|| buckets.get(camel))
                .or_else(|| (event["rateLimitType"] == name).then_some(event))?;
            (w["utilization"].as_f64()? * 100., reset(&w["resetsAt"]))
        } else {
            let w = &raw["rate_limits"][name];
            (
                w["used_percentage"]
                    .as_f64()
                    .or_else(|| w["utilization"].as_f64())?,
                reset(&w["resets_at"]),
            )
        };
        if !(0.0..=100.0).contains(&used) || until.is_some_and(|t| t <= now()) {
            return None;
        }
        Some(Window {
            count: None,
            kind: None,
            hours,
            remaining: 100. - used,
            reset: until,
        })
    })
    .collect()
}

pub(super) fn report(id: &str, index: usize, windows: Vec<Window>) -> Report {
    Report::new(id.to_owned(), "Claude", index.to_string(), windows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sdk_and_usage_do_not_share_units() {
        let limits = windows(&json!({"rate_limits_available":true,"rate_limits":{
            "five_hour":{"utilization":0.41}, "seven_day":{"utilization":0}
        }}));
        assert_eq!(limits.len(), 2);
        assert_eq!(limits[0].remaining, 99.59);
        assert_eq!(limits[1].remaining, 100.);
        let event = windows(
            &json!({"rate_limit_info":{"status":"allowed","unifiedWindows":{
                "five_hour":{"utilization":0.41}, "seven_day":{"utilization":1}
            }}}),
        );
        assert_eq!(event.len(), 2);
        assert_eq!(event[0].remaining, 59.);
        assert_eq!(event[1].remaining, 0.);
        let top =
            windows(&json!({"rate_limit_info":{"rateLimitType":"seven_day","utilization":0.25}}));
        assert_eq!(top[0].hours, 168.);
        assert_eq!(top[0].remaining, 75.);
    }
    #[test]
    fn invalid_expired_and_unknown_are_not_zero() {
        for empty in [
            json!({"rate_limits_available":false,"rate_limits":{"seven_day":{"utilization":0}}}),
            json!({"rate_limits":{"five_hour":{"utilization":null},"seven_day":{"utilization":-1}}}),
            json!({"rate_limits":{"five_hour":{"utilization":106},"seven_day":{"used_percentage":38,"resets_at":1}}}),
            json!({"rate_limit_info":{"status":"allowed","rateLimitType":"five_hour"}}),
            json!({"rate_limit_info":{"rateLimitType":"five_hour","utilization":3}}),
            json!({"rate_limit_info":{"rateLimitType":"seven_day_opus","utilization":0.8}}),
        ] {
            assert!(windows(&empty).is_empty());
        }
    }
    #[test]
    fn reset_timestamps_are_utc_milliseconds() {
        for instant in [
            json!("2028-02-29T21:16:09.125Z"),
            json!("2028-03-01T00:16:09.125000+03:00"),
            json!("2028-02-29T15:46:09.125-05:30"),
            json!(1835471769125_u64),
        ] {
            assert_eq!(reset(&instant), Some(1835471769125));
        }
        assert_eq!(reset(&json!(1835471769)), Some(1835471769000));
        assert_eq!(reset(&json!("2028-02-29T21:16:09")), None);
        assert_eq!(reset(&json!("not a date")), None);
    }
    #[test]
    fn catalogue_preserves_cli_aliases_without_account_details() {
        let table = models(&json!({"account":{"email":"omit-me"},"models":[
            {"value":"default","resolvedModel":"claude-opus-5-6","displayName":"Default"},
            {"value":"opus","resolvedModel":"claude-opus-5-6","description":"omit-me","supportsEffort":true,
                "supportedEffortLevels":["low","high","xhigh","max","max","--unsafe"]},
            {"value":"fable","displayName":"Fable 5.2","supportsEffort":false,"supportedEffortLevels":["high"]},
            {"value":"--invalid","displayName":"omit-me"}
        ]}));
        assert_eq!(table.len(), 3);
        assert_eq!(table[""].title.as_deref(), Some("claude-opus-5-6"));
        assert_eq!(table["opus"].efforts, ["low", "high", "xhigh", "max"]);
        assert!(table["fable"].efforts.is_empty());
        assert!(!json!(table).to_string().contains("omit-me"));
    }
    #[test]
    fn partial_chat_events_keep_the_other_window_and_no_private_fields() {
        let tmp = tempfile::tempdir().unwrap();
        let save = |kind, fraction| {
            super::super::capture_claude(tmp.path(), "1", &json!({"type":"rate_limit_event",
                "rate_limit_info":{"rateLimitType":kind,"utilization":fraction,"private":"not-public"}})).unwrap();
        };
        save("seven_day", 0.1);
        save("five_hour", 0.5);
        save("five_hour", 0.7);
        let snap = super::super::Cache::default().read(tmp.path(), false, false, &[]);
        let reports = snap["reports"].as_array().unwrap();
        assert_eq!(reports.len(), 1);
        assert_eq!(reports[0]["id"], "claude-1");
        assert_eq!(reports[0]["windows"][0]["remaining"], 30.);
        assert_eq!(reports[0]["windows"][1]["remaining"], 90.);
        assert!(!snap.to_string().contains("not-public"));
        assert!(
            super::super::capture_claude(tmp.path(), "profile-../../invalid", &json!({})).is_err()
        );
    }
}
