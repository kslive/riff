//! Only normalized numbers and local profile aliases cross the wire.
use super::rpc::StdioClient;
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Seek};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use wait_timeout::ChildExt;

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Window {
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
            && self
                .windows
                .iter()
                .all(|w| (0.0..=100.0).contains(&w.remaining) && (0.0..=8760.0).contains(&w.hours))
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
                hours: w["windowDurationMins"].as_f64().unwrap_or(0.0) / 60.0,
                remaining: (100.0 - w["usedPercent"].as_f64()?).clamp(0.0, 100.0),
                reset: epoch_ms(&w["resetsAt"]),
            })
        })
        .collect()
}
fn codex() -> Result<Vec<Report>> {
    let mut cli = StdioClient::spawn(
        Command::new("codex")
            .arg("app-server")
            .current_dir(std::env::temp_dir()),
    )?;
    let timeout = Duration::from_secs(10);
    cli.call(
        "initialize",
        json!({"clientInfo":{"name":"Cove","version":env!("CARGO_PKG_VERSION")}}),
        timeout,
    )?;
    cli.notify("initialized")?;
    let response = cli.call("account/rateLimits/read", json!({}), timeout)?;
    let windows = codex_windows(&response["rateLimits"]);
    ensure!(!windows.is_empty(), "Codex did not supply rate limits");
    Ok(vec![Report::new(
        "codex".into(),
        "Codex",
        String::new(),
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
        .args(["usage", "--json", "--redact"])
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
    ensure!(
        slot.len() <= 3 && slot.parse::<u16>().is_ok(),
        "invalid slot"
    );
    let windows: Vec<_> = [("five_hour", 5.), ("seven_day", 168.)]
        .iter()
        .filter_map(|(k, h)| {
            let w = &raw["rate_limits"][k];
            Some(Window {
                hours: *h,
                remaining: (100. - w["used_percentage"].as_f64()?).clamp(0., 100.),
                reset: epoch_ms(&w["resets_at"]),
            })
        })
        .collect();
    if windows.is_empty() {
        return Ok(());
    }
    let report = Report::new(format!("claude-{slot}"), "Claude", slot.into(), windows);
    let name = dir.join(format!("usage-{}.json", report.id));
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut tmp, &report)?;
    tmp.persist(name)?;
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
    reports.sort_by(|a, b| a.id.cmp(&b.id));
    reports
}
pub fn current() -> Value {
    let (a, b) = std::thread::scope(|scope| {
        let a = scope.spawn(codex);
        let b = scope.spawn(omp);
        (
            a.join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Codex unavailable"))),
            b.join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("OMP unavailable"))),
        )
    });
    let missing = a.is_err() || b.is_err();
    let mut reports = a.unwrap_or_default();
    reports.extend(b.unwrap_or_default());
    json!({"reports":reports,"partial":missing,"at":now()})
}
#[derive(Default)]
struct Snapshot {
    when: Option<Instant>,
    busy: bool,
    values: Value,
}
#[derive(Clone, Default)]
pub struct Cache(Arc<Mutex<Snapshot>>);
impl Cache {
    pub fn read(&self, dir: &Path, enabled: bool, force: bool) -> Value {
        let mut data = self.0.lock().unwrap();
        let age = if force { 15 } else { 300 };
        if enabled
            && !data.busy
            && data
                .when
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(age))
        {
            data.busy = true;
            let cache = self.clone();
            std::thread::spawn(move || {
                let mut values = current();
                let mut data = cache.0.lock().unwrap();
                if values["partial"] == true {
                    if let Some(old) = data.values["reports"].as_array() {
                        for report in old {
                            if let Some(rows) = values["reports"].as_array_mut() {
                                if rows.iter().all(|new| new["id"] != report["id"]) {
                                    rows.push(report.clone())
                                }
                            }
                        }
                    }
                }
                data.when = Some(Instant::now());
                data.busy = false;
                data.values = values;
            });
        }
        let mut values = data.values.clone();
        values["busy"] = json!(data.busy);
        let mut rows = values["reports"].as_array().cloned().unwrap_or_default();
        drop(data);
        rows.extend(local(dir).into_iter().map(|r| json!(r)));
        values["reports"] = Value::Array(rows);
        values
    }
}
#[cfg(test)]
mod tests {
    use super::*;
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
    fn status_line_is_projected() {
        let d = tempfile::tempdir().unwrap();
        capture_claude(d.path(),"2",&json!({"rate_limits":{"five_hour":{"used_percentage":17}},"secret":"omit-me","email":"private"})).unwrap();
        let val = Cache::default().read(d.path(), false, false);
        assert_eq!(val["reports"][0]["windows"][0]["remaining"], 83.);
        assert!(!val.to_string().contains("omit-me"));
        assert!(!val.to_string().contains("private"));
    }
}
