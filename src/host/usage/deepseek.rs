//! https://api-docs.deepseek.com/api/get-user-balance/
use super::{provider_json, Report};
use crate::host::catalog::omp::owner_file;
use serde::Deserialize;
use serde_json::Value;
use std::io::Read;
use std::path::Path;
use zeroize::Zeroizing;
pub(super) const ID: &str = "deepseek-balance";

fn project(data: &Value) -> Option<Report> {
    // Zero and negative balances are meaningful when is_available is false.
    let mut rows = data["balance_infos"].as_array()?.iter().filter_map(|row| {
        let currency = row["currency"].as_str()?;
        if !matches!(currency, "USD" | "CNY") {
            return None;
        }
        let amount = &row["total_balance"];
        let value = amount
            .as_str()
            .and_then(|s| s.parse::<f64>().ok())
            .or_else(|| amount.as_f64())?;
        if !value.is_finite() {
            return None;
        }
        Some((currency, value))
    });
    let (currency, value) = rows.next()?;
    let mut report = Report::new(ID.into(), "DeepSeek", "1".into(), vec![]);
    report.currency = Some(currency.to_owned());
    report.balance = Some(value);
    report.valid().then_some(report)
}

#[derive(Deserialize)]
struct Models {
    providers: Providers,
}
#[derive(Deserialize)]
struct Providers {
    #[serde(rename = "deepseek-api", alias = "deepseek")]
    deepseek: DeepSeek,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeepSeek {
    base_url: String,
    api_key: String,
}

// Recognize the exact, read-only Keychain reference used by OMP on macOS.
// Never interpret ! commands or forward options, shell syntax or environment.
fn service(input: &str) -> Option<&str> {
    let mut parts = input.split_ascii_whitespace();
    if parts.next() != Some("!/usr/bin/security")
        || parts.next() != Some("find-generic-password")
        || parts.next() != Some("-s")
    {
        return None;
    }
    let key = parts.next()?;
    if parts.next() != Some("-w")
        || parts.next().is_some()
        || key.len() > 120
        || key.starts_with('-')
        || !(key.eq_ignore_ascii_case("deepseek")
            || key.to_ascii_lowercase().ends_with(".deepseek"))
        || !key
            .bytes()
            .all(|v| v.is_ascii_alphanumeric() || b"._-".contains(&v))
    {
        return None;
    }
    Some(key)
}

#[cfg(target_os = "macos")]
fn keychain(name: &str) -> Option<Zeroizing<String>> {
    use std::{
        process::{Command, Stdio},
        time::Duration,
    };
    use wait_timeout::ChildExt;
    let mut process = Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", name, "-w"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    if !matches!(process.wait_timeout(Duration::from_secs(5)),Ok(Some(s)) if s.success()) {
        let _ = process.kill();
        let _ = process.wait();
        return None;
    }
    let mut key = Zeroizing::new(String::new());
    process
        .stdout
        .take()?
        .take(4097)
        .read_to_string(&mut key)
        .ok()?;
    Some(key)
}
#[cfg(not(target_os = "macos"))]
fn keychain(_: &str) -> Option<Zeroizing<String>> {
    None
}

fn from_omp(home: &Path) -> Option<Zeroizing<String>> {
    let path = ".omp/agent/models.yml";
    let config: Models =
        serde_yaml_ng::from_reader(owner_file(home, path, false, 1_048_576)?.take(1_048_577))
            .ok()?;
    let provider = config.providers.deepseek;
    let source = Zeroizing::new(provider.api_key);
    if !matches!(
        provider.base_url.trim_end_matches('/'),
        "https://api.deepseek.com" | "https://api.deepseek.com/v1"
    ) {
        return None;
    }
    if let Some(key) = service(&source) {
        return keychain(key);
    }
    if source.starts_with("sk-") && owner_file(home, path, true, 1_048_576).is_some() {
        return Some(source);
    }
    None
}

pub(super) fn query(home: &Path) -> Option<Report> {
    let key = std::env::var("DEEPSEEK_API_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(Zeroizing::new)
        .or_else(|| {
            let mut key = Zeroizing::new(String::new());
            owner_file(home, ".config/deepseek/api-key", true, 4096)?
                .take(4097)
                .read_to_string(&mut key)
                .ok()?;
            Some(key)
        })
        .or_else(|| from_omp(home))?;
    let token = key.trim();
    if !(12..=4096).contains(&token.len()) || !token.bytes().all(|c| c.is_ascii_graphic()) {
        return None;
    }
    let authorization = Zeroizing::new(format!("Bearer {token}"));
    project(&provider_json(
        "https://api.deepseek.com/user/balance",
        &authorization,
    )?)
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn keeps_only_totals() {
        for (currency, value, expected) in [
            ("USD", "18.42", 18.42),
            ("CNY", "0.00", 0.),
            ("USD", "-0.50", -0.5),
        ] {
            let row=project(&json!({"is_available":false,"balance_infos":[{"currency":currency,"total_balance":value,"granted_balance":"9.99","account":"omit"}]})).unwrap();
            assert_eq!(row.balance, Some(expected));
            assert_eq!(row.currency.as_deref(), Some(currency));
            assert!(!serde_json::to_string(&row).unwrap().contains("omit"))
        }
        for value in [
            json!({"currency":"ABC","total_balance":"18.2"}),
            json!({"currency":"USD","total_balance":"NaN"}),
            json!({}),
        ] {
            assert!(project(&json!({"balance_infos":[value]})).is_none());
        }
    }
    #[test]
    fn only_deepseek_service_refs() {
        let query = "!/usr/bin/security find-generic-password -s local.deepseek -w";
        assert_eq!(service(query), Some("local.deepseek"));
        assert!(service(&(query.to_owned() + " ; echo")).is_none());
        for name in [
            "main",
            "$(anything).deepseek",
            "foo;name.deepseek",
            "-a.deepseek",
            "path/to.deepseek",
        ] {
            assert!(service(&query.replace("local.deepseek", name)).is_none())
        }
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join(".omp/agent");
        std::fs::create_dir_all(&folder).unwrap();
        for url in [
            "https://example.com",
            "https://api.deepseek.com.example.com",
            "http://api.deepseek.com",
            "https://api.deepseek.com/",
        ] {
            std::fs::write(
                folder.join("models.yml"),
                format!(
                    "providers:\n  deepseek-api:\n    baseUrl: {url}\n    apiKey: '!echo unsafe'\n"
                ),
            )
            .unwrap();
            assert!(from_omp(dir.path()).is_none());
        }
    }
}
