//! Only normalized numbers and local profile aliases cross the wire.
use super::{rpc::StdioClient, Profile};
pub(super) mod claude;
mod deepseek;
mod zai;
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Seek};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use wait_timeout::ChildExt;

// The address is compiled into each provider. Never send a local secret to
// a URL taken from a profile, proxy setting or redirect response.
fn provider_json(url: &'static str, authorization: &str) -> Option<Value> {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .tls_config(tls)
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_global(Some(Duration::from_secs(12)))
            .max_redirects(0)
            .proxy(None)
            .build(),
    );
    let mut res = agent
        .get(url)
        .header("Authorization", authorization)
        .header("Accept", "application/json")
        .call()
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let bytes = res
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_vec()
        .ok()?;
    serde_json::from_slice(&bytes).ok()
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Total,
    Code,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Count {
    available: u32,
    total: u32,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Window {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    count: Option<Count>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<Kind>,
    hours: f64,
    remaining: f64,
    reset: Option<u64>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    id: String,
    provider: String,
    account: String,
    at: u64,
    #[serde(default)]
    windows: Vec<Window>,
    balance: Option<f64>,
    currency: Option<String>,
}
impl Report {
    fn new(id: String, provider: &str, account: String, windows: Vec<Window>) -> Self {
        Self {
            id,
            provider: provider.into(),
            account,
            at: now(),
            windows,
            balance: None,
            currency: None,
        }
    }
    fn valid(&self) -> bool {
        super::journal::id(&self.id)
            && self.provider.len() <= 24
            && self.account.len() <= 12
            && self
                .provider
                .chars()
                .chain(self.account.chars())
                .all(|ch| ch.is_alphanumeric() || matches!(ch, '-' | ' ' | '.'))
            && self.windows.len() <= 12
            && self.windows.iter().all(|w| {
                (0.0..=100.0).contains(&w.remaining)
                    && (0.0..=8760.0).contains(&w.hours)
                    && w.count.as_ref().is_none_or(|n| {
                        n.total > 0
                            && n.available <= n.total
                            && (f64::from(n.available) * 100. / f64::from(n.total) - w.remaining)
                                .abs()
                                <= 0.5
                    })
            })
            && self.balance.is_none_or(|x| x.is_finite())
            && (self.balance.is_none()
                || matches!(self.currency.as_deref(), Some("USD" | "CNY" | "EUR")))
            && (!self.windows.is_empty() || self.balance.is_some())
    }
}
fn epoch_ms(v: &Value) -> Option<u64> {
    let n = v.as_u64().filter(|n| *n > 0)?;
    Some(if n < 100_000_000_000 { n * 1000 } else { n })
}
fn codex_windows(raw: &Value) -> Vec<Window> {
    ["primary", "secondary"]
        .iter()
        .filter_map(|k| {
            let w = &raw[k];
            Some(Window {
                count: None,
                kind: None,
                hours: w["windowDurationMins"].as_f64().unwrap_or(0.0) / 60.0,
                remaining: (100.0 - w["usedPercent"].as_f64()?).clamp(0.0, 100.0),
                reset: epoch_ms(&w["resetsAt"]),
            })
        })
        .collect()
}
fn codex(extra: Option<(&str, &Path, usize)>) -> Result<Vec<Report>> {
    let mut cmd = Command::new("codex");
    cmd.arg("app-server").current_dir(std::env::temp_dir());
    if let Some((_, home, _)) = extra {
        cmd.env("CODEX_HOME", home)
            .env_remove("CODEX_API_KEY")
            .env_remove("OPENAI_API_KEY");
    }
    let mut cli = StdioClient::spawn(&mut cmd)?;
    let timeout = Duration::from_secs(10);
    cli.call(
        "initialize",
        json!({"clientInfo":{"name":"Riff","version":env!("CARGO_PKG_VERSION")}}),
        timeout,
    )?;
    cli.notify("initialized")?;
    let response = cli.call("account/rateLimits/read", json!({}), timeout)?;
    let windows = codex_windows(&response["rateLimits"]);
    ensure!(!windows.is_empty(), "Codex did not supply rate limits");
    Ok(vec![Report::new(
        extra.map_or("codex", |e| e.0).into(),
        "Codex",
        extra.map(|e| e.2.to_string()).unwrap_or_default(),
        windows,
    )])
}
fn omp_windows(raw: &Value) -> Vec<Window> {
    let Some(limits) = raw["limits"].as_array() else {
        return vec![];
    };
    limits
        .iter()
        .filter_map(|l| {
            let w = &l["window"];
            let a = &l["amount"];
            let fraction = a["remainingFraction"]
                .as_f64()
                .or_else(|| a["usedFraction"].as_f64().map(|u| 1. - u))
                .or_else(|| {
                    let max = a["limit"].as_f64().filter(|n| *n > 0.)?;
                    a["remaining"]
                        .as_f64()
                        .or_else(|| a["used"].as_f64().map(|used| max - used))
                        .map(|n| n / max)
                })?;
            let hours = w["durationMs"]
                .as_f64()
                .map(|ms| ms / 3_600_000.)
                .unwrap_or_else(|| match w["id"].as_str() {
                    Some("limit_month_code" | "limit_month_total" | "monthly") => 720.,
                    Some("weekly" | "seven_day") => 168.,
                    Some("five_hour") => 5.,
                    _ => 0.,
                });
            Some(Window {
                count: None,
                kind: match w["id"].as_str() {
                    Some("limit_month_code") => Some(Kind::Code),
                    Some("limit_month_total") => Some(Kind::Total),
                    _ => None,
                },
                hours,
                remaining: (fraction * 100.).clamp(0., 100.),
                reset: epoch_ms(&w["resetsAt"]),
            })
        })
        .take(12)
        .collect()
}
fn omp() -> Result<Vec<Report>> {
    let mut buf = tempfile::tempfile()?;
    let mut child = Command::new("omp")
        .args(["usage", "--json", "--redact", "--no-extensions"])
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(buf.try_clone()?)
        .spawn()?;
    if let Some(status) = child.wait_timeout(Duration::from_secs(18))? {
        ensure!(status.success(), "OMP could not read its usage")
    } else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("OMP timeout")
    }
    buf.rewind()?;
    let value: Value = serde_json::from_reader(std::io::BufReader::new(buf.take(2_000_000)))?;
    let mut out: Vec<Report> = Vec::new();
    for r in value["reports"]
        .as_array()
        .context("missing OMP reports")?
        .iter()
        .take(36)
    {
        let Some(p) = r["provider"].as_str() else {
            continue;
        };
        let name = match p {
            "anthropic" | "claude" => "Claude",
            "kimi" | "kimi-code" => "Kimi",
            "openai-codex" | "codex" => "Codex",
            "zai" | "zai-coding-plan" | "glm" => "GLM",
            "deepseek-api" | "deepseek" => "DeepSeek",
            _ => continue,
        };
        let windows = omp_windows(r);
        if windows.is_empty() {
            continue;
        }
        let num = out.iter().filter(|v| v.provider == name).count() + 1;
        let mut report = Report::new(format!("omp-{p}-{num}"), name, num.to_string(), windows);
        report.at = epoch_ms(&r["fetchedAt"]).unwrap_or(report.at);
        if report.valid() {
            out.push(report)
        }
    }
    Ok(out)
}
pub fn capture_claude(dir: &Path, slot: &str, raw: &Value) -> Result<()> {
    let id = format!("claude-{slot}");
    ensure!(
        super::journal::id(&id)
            && (slot.starts_with("profile-")
                || (slot.len() <= 3
                    && slot.bytes().all(|b| b.is_ascii_digit())
                    && !slot.is_empty())),
        "invalid slot"
    );
    let windows = claude::windows(raw);
    if windows.is_empty() {
        return Ok(());
    }
    let account = if slot.starts_with("profile-") {
        ""
    } else {
        slot
    };
    // A rate_limit_event can update just one window. Give the two readings
    // independent timestamps and atomic writes, even across concurrent chats.
    for window in windows {
        let suffix = if window.hours == 168. { "-week" } else { "" };
        let name = dir.join(format!("usage-{id}{suffix}.json"));
        let report = Report::new(id.clone(), "Claude", account.into(), vec![window]);
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&mut tmp, &report)?;
        tmp.persist(name)?;
    }
    Ok(())
}
fn local(dir: &Path) -> Vec<Report> {
    let Ok(files) = dir.read_dir() else {
        return vec![];
    };
    let mut reports = files
        .flatten()
        .filter(|p| {
            p.file_name()
                .to_str()
                .is_some_and(|s| s.starts_with("usage-") && s.ends_with(".json"))
                && p.file_type().is_ok_and(|f| f.is_file())
                && p.metadata().is_ok_and(|m| m.len() <= 16384)
        })
        .take(24)
        .filter_map(|p| {
            serde_json::from_reader::<_, Report>(std::fs::File::open(p.path()).ok()?).ok()
        })
        .filter(Report::valid)
        .collect::<Vec<_>>();
    reports.sort_by(|a, b| a.id.cmp(&b.id).then(a.at.cmp(&b.at)));
    reports
}
pub fn current() -> Value {
    current_for(&super::catalog::profiles().unwrap_or_default(), None)
}
fn current_for(profiles: &[Profile], cache: Option<&Cache>) -> Value {
    let mut reports = Vec::new();
    let mut missing = Vec::new();
    let accounts = claude::accounts(profiles);
    std::thread::scope(|scope| {
        let native: Vec<_> = accounts
            .iter()
            .map(|(id, p)| {
                let p = *p;
                let task = scope.spawn(move || {
                    claude::query(p, |table| {
                        if let Some(cache) = cache {
                            let data = cache.0.lock().unwrap();
                            if data.when.is_some() {
                                p.discovery.update_claude(id, table);
                            }
                        }
                    })
                });
                (id, p, task)
            })
            .collect();
        let mut calls = vec![
            ("codex", scope.spawn(|| codex(None))),
            ("omp", scope.spawn(omp)),
        ];
        if profiles.iter().any(|p| {
            p.id == "omp-deepseek"
                || p.model
                    .iter()
                    .chain(&p.models)
                    .any(|s| s.starts_with("deepseek/") || s.starts_with("deepseek-api/"))
        }) {
            calls.push((
                deepseek::ID,
                scope.spawn(|| {
                    std::env::var_os("HOME")
                        .and_then(|h| deepseek::query(Path::new(&h)))
                        .map(|report| vec![report])
                        .context("DeepSeek balance unavailable")
                }),
            ));
        }
        let mut dirs = Vec::new();
        for p in profiles.iter().filter(|p| p.codex_server()) {
            let Some(dir) = p
                .argv
                .iter()
                .find_map(|s| s.strip_prefix("CODEX_HOME=").map(Path::new))
                .filter(|s| s.is_absolute() && s.is_dir() && !s.is_symlink())
            else {
                continue;
            };
            if dirs.contains(&dir) || dirs.len() >= 8 {
                continue;
            }
            dirs.push(dir);
            let slot = dirs.len() + 1;
            let name = &p.id;
            calls.push((name, scope.spawn(move || codex(Some((name, dir, slot))))));
        }
        for (src, thread) in calls {
            match thread.join() {
                Ok(Ok(new)) => reports.extend(new),
                _ => missing.push(src),
            }
        }
        for (id, p, task) in native {
            if let Ok(Ok(windows)) = task.join() {
                reports.push(claude::report(id, p.slot(profiles), windows));
            } else {
                missing.push(id);
            }
        }
    });
    if profiles.iter().any(|p| p.id == "omp-zai") && !reports.iter().any(|r| r.provider == "GLM") {
        if let Some(record) = std::env::var_os("HOME").and_then(|h| zai::query(Path::new(&h))) {
            reports.push(record)
        } else {
            missing.push("omp-zai-1")
        }
    }
    if let Some(i) = reports.iter().position(|r| r.id == deepseek::ID) {
        if let Some(other) = reports
            .iter()
            .position(|r| r.provider == "DeepSeek" && r.id != deepseek::ID)
        {
            reports[i].windows = std::mem::take(&mut reports[other].windows);
            reports.remove(other);
        }
    }
    json!({"reports":reports,"partial":!missing.is_empty(),"missing":missing,"at":now()})
}
fn merge(rows: &mut Vec<Value>, incoming: impl IntoIterator<Item = Value>) {
    let now = now();
    for mut item in incoming {
        if let Some(old) = rows.iter_mut().find(|r| r["id"] == item["id"]) {
            if item["at"].as_u64() > old["at"].as_u64() {
                std::mem::swap(old, &mut item);
            }
            if old["provider"] == "Claude"
                && old["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("claude-"))
            {
                if let Some(windows) = old["windows"].as_array_mut() {
                    for w in item["windows"].as_array().into_iter().flatten() {
                        if !windows
                            .iter()
                            .any(|existing| existing["hours"] == w["hours"])
                        {
                            windows.push(w.clone());
                        }
                    }
                    windows.sort_by_key(|w| w["hours"].as_f64().unwrap_or_default() as u32);
                }
            }
        } else {
            rows.push(item)
        }
    }
    rows.retain_mut(|r| {
        if r["provider"] != "Claude"
            || !r["id"].as_str().is_some_and(|id| id.starts_with("claude-"))
        {
            return true;
        }
        r["windows"].as_array_mut().is_some_and(|windows| {
            windows.retain(|w| w["reset"].as_u64().is_none_or(|t| t > now));
            !windows.is_empty()
        })
    });
}
// A failed refresh may reuse only that source's last value. Dropping a
// profile must not resurrect its limits when a different provider is down.
fn preserve_failed(current: &mut Value, previous: &Value) {
    let Some(missing) = current["missing"].as_array() else {
        return;
    };
    let now = current["at"].as_u64().unwrap_or_default();
    let mut previous_rows = vec![];
    for v in previous["reports"].as_array().into_iter().flatten() {
        let id = v["id"].as_str().unwrap_or_default();
        let fallback = missing
            .iter()
            .any(|key| key == id || (key == "omp" && id.starts_with("omp-")));
        let at = v["at"].as_u64().unwrap_or_default();
        if !fallback || now.saturating_sub(at) > 3600000 {
            continue;
        }
        let mut row = v.clone();
        if let Some(windows) = row["windows"].as_array_mut() {
            windows.retain(|w| w["reset"].as_u64().is_none_or(|t| t > now));
            if windows.is_empty() && row["balance"].is_null() {
                continue;
            }
        }
        if current["reports"]
            .as_array()
            .is_some_and(|rows| rows.iter().all(|n| n["id"] != id))
        {
            previous_rows.push(row);
        }
    }
    if let Some(rows) = current["reports"].as_array_mut() {
        rows.extend(previous_rows)
    }
}
#[derive(Default)]
struct Snapshot {
    when: Option<Instant>,
    busy: bool,
    values: Value,
    logins: Vec<String>,
}
#[derive(Clone, Default)]
pub struct Cache(Arc<Mutex<Snapshot>>);
impl Cache {
    // A login can finish while a pre-login request is still in flight.
    // Discard that request and the old limits for just this account.
    pub(super) fn login_ended(&self, id: &str) {
        let mut data = self.0.lock().unwrap();
        data.when = None;
        if let Some(rows) = data.values["reports"].as_array_mut() {
            rows.retain(|row| row["id"] != id);
        }
    }
    pub fn read(&self, dir: &Path, enabled: bool, force: bool, profiles: &[Profile]) -> Value {
        let native = claude::accounts(profiles);
        // A rescan may have found Claude Code after the host was started.
        let enabled = enabled || !native.is_empty();
        let logins: Vec<_> = profiles
            .iter()
            .filter(|p| p.codex_server() && p.argv.iter().any(|a| a.starts_with("CODEX_HOME=")))
            .map(|p| p.id.clone())
            .chain(native.into_iter().map(|(id, _)| id))
            .collect();
        let mut data = self.0.lock().unwrap();
        if logins != data.logins {
            data.logins = logins;
            data.when = None;
        }
        let age = if force { 15 } else { 300 };
        if enabled
            && !data.busy
            && data
                .when
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(age))
        {
            data.busy = true;
            data.when = Some(Instant::now());
            let cache = self.clone();
            let profiles = profiles.to_owned();
            std::thread::spawn(move || {
                let mut values = current_for(&profiles, Some(&cache));
                let mut data = cache.0.lock().unwrap();
                data.busy = false;
                if data.when.is_none() {
                    return;
                }
                if values["partial"] == true {
                    preserve_failed(&mut values, &data.values);
                }
                data.when = Some(Instant::now());
                data.values = values;
            });
        }
        let mut values = data.values.clone();
        values["busy"] = json!(data.busy);
        let mut rows = values["reports"].as_array().cloned().unwrap_or_default();
        drop(data);
        let now = now();
        let local = local(dir)
            .into_iter()
            .filter(|r| !r.id.starts_with("claude-") || now.saturating_sub(r.at) <= 3_600_000);
        merge(&mut rows, local.map(|r| json!(r)));
        values["reports"] = Value::Array(rows);
        values
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_failed_source_keeps_its_unexpired_limits() {
        let prev = json!({"reports":[{"id":"omp-zai-1","at":5000000,"windows":[{"reset":5000002},{"reset":6000000}]},{"id":"codex","at":0},{"id":"account-removed","at":5000000}]});
        let mut current = json!({"reports":[],"at":5050000,"missing":["omp","codex"]});
        preserve_failed(&mut current, &prev);
        assert_eq!(
            current["reports"],
            json!([{"id":"omp-zai-1","at":5000000,"windows":[{"reset":6000000}]}])
        );
        preserve_failed(&mut current, &prev);
        assert_eq!(current["reports"].as_array().unwrap().len(), 1);
    }
    #[test]
    fn amounts_and_missing_values() {
        let raw = json!({"primary":{"usedPercent":38,"windowDurationMins":300,"resetsAt":1700000000},"secondary":{"usedPercent":100},"accountId":"private"});
        let windows = codex_windows(&raw);
        assert_eq!(windows.len(), 2);
        assert_eq!(windows[0].remaining, 62.);
        assert_eq!(windows[0].reset, Some(1700000000000));
        assert_eq!(windows[1].remaining, 0.);
        let w = omp_windows(
            &json!({"limits":[{"window":{"durationMs":18000000},"amount":{"limit":200,"used":40}},{"amount":{"usedFraction":0.55}},{"amount":{"limit":0,"used":0}}]}),
        );
        assert_eq!(w.len(), 2);
        assert_eq!(w[0].remaining, 80.);
        assert_eq!(w[0].hours, 5.);
    }
    #[test]
    fn availability_counts_are_optional_and_match_the_reported_percentage() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("usage-example.json");
        for (available, total, remaining, valid) in [
            (0, 0, 0, false),
            (4, 3, 100, false),
            (-1, 3, 0, false),
            (2, 3, 33, false),
            (1, 3, 33, true),
            (0, 3, 0, true),
            (3, 3, 100, true),
        ] {
            let count = json!({"available":available,"total":total});
            let report = json!({"id":"example","provider":"Example","account":"","at":now(),
                "windows":[{"hours":0,"remaining":remaining,"count":count}]});
            std::fs::write(&file, report.to_string()).unwrap();
            let rows = local(d.path());
            assert_eq!(rows.len(), usize::from(valid));
            if valid {
                assert_eq!(json!(rows[0])["windows"][0]["count"], count);
            }
        }
    }
    #[test]
    fn status_line_is_projected() {
        let d = tempfile::tempdir().unwrap();
        capture_claude(d.path(),"2",&json!({"rate_limits":{"five_hour":{"used_percentage":17}},"secret":"omit-me","email":"private"})).unwrap();
        let val = Cache::default().read(d.path(), false, false, &[]);
        assert_eq!(val["reports"][0]["windows"][0]["remaining"], 83.);
        assert!(!val.to_string().contains("omit-me"));
        assert!(!val.to_string().contains("private"));
    }
}
