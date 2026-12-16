//! Public releases use HTTPS without credentials. A private feed can still use
//! the user's GitHub CLI profile. Neither source chooses the local filenames.
use super::*;
use std::io::Seek;
use std::process::{Command, Stdio};
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use wait_timeout::ChildExt;

const INDEX_LIMIT: u64 = 2 * 1024 * 1024;

#[derive(Deserialize)]
pub(super) struct Release {
    pub tag_name: String,
    #[serde(default)]
    draft: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
}

impl Release {
    pub fn contains(&self, name: &str, max: u64) -> bool {
        self.assets
            .iter()
            .any(|a| a.name == name && (1..=max).contains(&a.size))
    }
}

fn index(reader: impl Read) -> Result<Vec<Release>> {
    let mut list: Vec<Release> = serde_json::from_reader(reader.take(INDEX_LIMIT + 1))?;
    list.retain(|r| {
        let tag = &r.tag_name;
        !r.draft
            && tag.starts_with('v')
            && tag.len() <= 96
            && tag
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".-+".contains(&c))
    });
    list.truncate(6);
    Ok(list)
}

pub(super) struct Source<'a> {
    repo: &'a str,
    public: Option<ureq::Agent>,
}

impl<'a> Source<'a> {
    pub fn discover(repo: &'a str) -> Result<(Self, Vec<Release>)> {
        ensure!(
            repo.split('/').count() == 2
                && repo
                    .split('/')
                    .all(|s| s.starts_with(|c: char| c.is_ascii_alphanumeric())
                        && s.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))),
            "invalid release source"
        );
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let http = ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .tls_config(tls)
                .https_only(true)
                .user_agent("Riff-updater")
                .timeout_connect(Some(Duration::from_secs(5)))
                .timeout_global(Some(Duration::from_secs(16)))
                .max_redirects(5)
                .build(),
        );
        let path = format!("repos/{repo}/releases?per_page=6");
        if let Ok(mut response) = http
            .get(format!("https://api.github.com/{path}"))
            .header("Accept", "application/vnd.github+json")
            .call()
        {
            ensure!(response.status().is_success(), "release lookup failed");
            let list = index(
                response
                    .body_mut()
                    .with_config()
                    .limit(INDEX_LIMIT)
                    .reader(),
            )?;
            return Ok((
                Self {
                    repo,
                    public: Some(http),
                },
                list,
            ));
        }
        let mut file = tempfile::tempfile()?;
        cli(&["api", &path], &file, 16)?;
        file.rewind()?;
        let list = index(file)?;
        Ok((Self { repo, public: None }, list))
    }

    pub fn download(&self, tag: &str, file: &str, dir: &Path, max: u64) -> Result<()> {
        let timeout = if file.ends_with(".json") { 22 } else { 120 };
        let mut out = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(dir.join(file))?;
        if let Some(http) = &self.public {
            // Derive the HTTPS URL locally. Never follow a URL from a release body or manifest.
            let url = format!(
                "https://github.com/{}/releases/download/{tag}/{file}",
                self.repo
            );
            let mut response = http
                .get(url)
                .config()
                .timeout_global(Some(Duration::from_secs(timeout)))
                .build()
                .call()?;
            ensure!(response.status().is_success(), "release not accessible");
            std::io::copy(
                &mut response.body_mut().with_config().limit(max).reader(),
                &mut out,
            )?;
        } else {
            cli(
                &[
                    "release",
                    "download",
                    tag,
                    "-R",
                    self.repo,
                    "--pattern",
                    file,
                    "--output",
                    "-",
                ],
                &out,
                timeout,
            )?;
        }
        ensure!(out.metadata()?.len() <= max, "oversized release asset");
        Ok(())
    }
}

fn cli(args: &[&str], out: &File, timeout: u64) -> Result<()> {
    let path = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]
        .into_iter()
        .find(|p| Path::new(p).is_file())
        .context("GitHub release unavailable")?;
    let mut child = Command::new(path)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_HOST", "github.com")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::from(out.try_clone()?))
        .spawn()?;
    let Some(status) = child.wait_timeout(Duration::from_secs(timeout))? else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("release lookup timeout")
    };
    ensure!(status.success(), "release not accessible");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_published_tags_and_bounded_artifacts_are_eligible() -> Result<()> {
        let data = json!([
            {"tag_name":"v9","draft":true,"assets":[]},
            {"tag_name":"v/../elsewhere","assets":[]},
            {"tag_name":"--help","assets":[]},
            {"tag_name":"v6-preview","draft":false,"assets":[
                {"name":"test.json","size":4097},
                {"name":"valid.json","size":321,"browser_download_url":"file:///invalid"}
            ]}
        ]);
        let list = index(data.to_string().as_bytes())?;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].tag_name, "v6-preview");
        assert!(!list[0].contains("test.json", 4096));
        assert!(list[0].contains("valid.json", 4096));
        assert!(!list[0].contains("other.json", 4096));
        for invalid in [
            "",
            "owner",
            "org/../name",
            "owner/name?query",
            "/repo",
            "org/--flag",
        ] {
            assert!(Source::discover(invalid).is_err());
        }
        Ok(())
    }
}
