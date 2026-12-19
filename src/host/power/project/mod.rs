//! Project jobs. The wire carries a content identity and small integers, never
//! commands, environment variables, repository addresses or working paths.
mod artifacts;
mod dispatch;
mod runner;

use super::{batch, recipe::digest};
use anyhow::{ensure, Context, Result};
pub(super) use artifacts::{Product, CHUNK};
pub(super) use dispatch::{dispatch, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;

pub(super) const PROBE: &str = "project-v1";
pub(super) const LIMIT: usize = 64;
const FILE: &str = "riff.compute.json";
const STORE: &str = "power-projects-v1";

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Debug)]
#[serde(rename_all = "kebab-case")]
enum Runner {
    Web,
    Android,
    AndroidDevice,
    Ios,
    IosSimulator,
    Tool,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Task {
    id: String,
    runner: Runner,
    target: String,
    seconds: u32,
    #[serde(rename = "memoryMiB")]
    memory: u32,
    directory: Option<String>,
    project: Option<String>,
    device: Option<String>,
    os: Option<String>,
    only_testing: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    artifact: Option<String>,
    #[serde(default, rename = "outputMiB")]
    output: u32,
    timeout_seconds: Option<u32>,
    #[serde(default)]
    requires: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u8,
    tasks: Vec<Task>,
    prepare: Option<Setup>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Setup {
    program: String,
    seconds: u32,
}
#[derive(Clone, Deserialize, Serialize)]
pub(in crate::host) struct Grant {
    root: PathBuf,
    hash: String,
    #[serde(default)]
    setup: Option<String>,
}

impl Grant {
    // Separate owner-local grants for unrelated checkouts that share a recipe.
    fn local_key(&self) -> String {
        let mut identity = self.root.as_os_str().as_encoded_bytes().to_vec();
        identity.push(0);
        identity.extend_from_slice(self.hash.as_bytes());
        digest(&identity)
    }
}

pub(super) struct Project {
    grant: Grant,
    tasks: Vec<Task>,
    revision: String,
    prepare: Option<Setup>,
    dirs: Option<super::space::Dirs>,
    preparing: std::sync::Mutex<bool>,
}

fn safe_id(s: &str) -> bool {
    (1..=48).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
}

pub(super) fn requested(tasks: &[String]) -> Result<()> {
    ensure!(
        (1..=LIMIT).contains(&tasks.len()),
        "Expected 1–64 independent project tasks"
    );
    let mut ids = BTreeSet::new();
    ensure!(
        tasks
            .iter()
            .all(|id| safe_id(id) && ids.insert(id.to_ascii_lowercase())),
        "Expected distinct task IDs from power_read"
    );
    Ok(())
}

fn relative(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 512
        && !s.contains('\\')
        && !s.chars().any(char::is_control)
        && s.split('/')
            .all(|c| !c.is_empty() && !c.starts_with(['.', '-']) && c.len() <= 255)
}
fn beneath(root: &Path, rel: &str) -> Result<PathBuf> {
    ensure!(relative(rel), "path");
    let mut p = root.to_owned();
    for c in rel.split('/') {
        p.push(c);
        ensure!(!p.symlink_metadata().context("path")?.is_symlink(), "path");
    }
    Ok(p)
}

impl Task {
    fn validate(&self) -> Result<()> {
        let ios = matches!(self.runner, Runner::Ios | Runner::IosSimulator);
        let sim = self.runner == Runner::IosSimulator;
        ensure!(
            (1..=3600).contains(&self.seconds)
                && (256..=262144).contains(&self.memory)
                && self.timeout_seconds.is_none_or(|t| (1..=3500).contains(&t)),
            "manifest"
        );
        ensure!(
            self.directory.as_deref().is_none_or(relative)
                && self.artifact.as_deref().is_none_or(relative)
                && self.output <= 512
                && self.artifact.is_some() == (self.output > 0),
            "manifest"
        );
        ensure!(
            self.project.is_some() == ios
                && self.device.is_some() == sim
                && self.os.is_some() == sim
                && (sim || self.only_testing.is_none()),
            "manifest"
        );
        let text = |v: &str| {
            !v.is_empty()
                && v.len() <= 160
                && !v.starts_with('-')
                && !v.chars().any(char::is_control)
        };
        ensure!(
            self.requires.len() <= 16
                && self.requires.iter().all(|s| relative(s) && s.len() <= 80)
                && text(&self.target)
                && (self.runner == Runner::Tool || self.args.is_empty()),
            "manifest"
        );
        match self.runner {
            Runner::Ios | Runner::IosSimulator => {
                let file = self.project.as_deref().context("manifest")?;
                ensure!(
                    relative(file)
                        && (file.ends_with(".xcodeproj") || file.ends_with(".xcworkspace")),
                    "manifest"
                );
                if sim {
                    let os = self.os.as_deref().context("manifest")?;
                    let name = self.device.as_deref().context("manifest")?;
                    ensure!(
                        text(name)
                            && !name.contains([',', '='])
                            && text(os)
                            && os
                                .split('.')
                                .all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
                            && self
                                .only_testing
                                .as_deref()
                                .is_none_or(|v| text(v) && relative(v)),
                        "manifest"
                    );
                }
            }
            Runner::Tool => ensure!(
                relative(&self.target)
                    && self.args.len() <= 32
                    && self.args.iter().all(|s| text(s.trim_start_matches('-'))),
                "manifest"
            ),
            _ => {
                ensure!(
                    self.target
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b":_.-".contains(&b)),
                    "manifest"
                );
                if self.runner == Runner::AndroidDevice {
                    let name = self.target.rsplit(':').next().context("manifest")?;
                    ensure!(
                        name.strip_suffix("AndroidTest")
                            .is_some_and(|s| !s.is_empty())
                            && !name.to_ascii_lowercase().starts_with("connected"),
                        "manifest"
                    )
                }
            }
        }
        Ok(())
    }
    fn summary(&self) -> Value {
        json!({"id":self.id,"runner":self.runner,"seconds":self.seconds,"memoryMiB":self.memory,
            "outputMiB":self.output,"device":self.device.as_ref().map(|_|"simulator")})
    }
}

// Read only the fixed, bounded manifest. Discovery never runs Git or build tools.
fn load(root: &Path) -> Result<(Grant, Manifest)> {
    let root = root.canonicalize().context("project")?;
    let raw = batch::read(&File::open(&root)?, FILE, "json", 64 << 10).context("project")?;
    let m: Manifest = serde_json::from_slice(&raw).context("manifest")?;
    ensure!(m.version == 1, "manifest");
    requested(&m.tasks.iter().map(|t| t.id.clone()).collect::<Vec<_>>()).context("manifest")?;
    if let Some(setup) = &m.prepare {
        ensure!(
            relative(&setup.program) && (1..=1200).contains(&setup.seconds),
            "manifest"
        );
    }
    for task in &m.tasks {
        task.validate()?
    }
    Ok((
        Grant {
            root,
            hash: digest(&raw),
            setup: None,
        },
        m,
    ))
}

pub(super) fn catalog(root: &Path, ids: &[String]) -> Result<Value> {
    let tasks = load(root)?.1.tasks;
    ensure!(
        ids.iter().all(|id| tasks.iter().any(|t| t.id == *id)),
        "Unknown project task. Check power_read"
    );
    Ok(json!(tasks.iter().map(Task::summary).collect::<Vec<_>>()))
}

fn revision(root: &Path, scratch: Option<&Path>) -> Result<String> {
    ensure!(
        root.join(".git")
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() || m.is_dir()),
        "revision"
    );
    let git = |args: &[&str]| -> Result<Vec<u8>> {
        let result = Command::new("/usr/bin/git")
            .current_dir(root)
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_TERMINAL_PROMPT", "0")
            .args([
                "--no-optional-locks",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.hooksPath=/dev/null",
            ])
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .context("revision")?;
        ensure!(result.status.success(), "revision");
        Ok(result.stdout)
    };
    git(&["ls-files", "--error-unmatch", "--", FILE])?;
    let head = git(&["rev-parse", "--verify", "HEAD^{commit}"])?;
    let status = git(&[
        "status",
        "--porcelain=v1",
        "-z",
        "--ignore-submodules=none",
        "--untracked-files=normal",
    ])?;
    let temporary = scratch
        .and_then(Path::file_name)
        .and_then(|n| n.to_str())
        .filter(|s| s.starts_with(".riff-result-"))
        .map(|s| format!("?? {s}/"));
    for item in status.split(|b| *b == 0).filter(|v| !v.is_empty()) {
        if temporary.as_ref().is_some_and(|t| t.as_bytes() == item) {
            continue;
        }
        // Ignore only a prior result directory, never changed tracked files.
        let name = std::str::from_utf8(item)
            .context("revision")?
            .strip_prefix("?? riff-power-")
            .and_then(|v| v.strip_suffix('/'))
            .context("revision")?;
        ensure!(
            name.len() == 22
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)),
            "revision"
        );
    }
    ensure!(
        [41, 65].contains(&head.len()) && head[..head.len() - 1].iter().all(u8::is_ascii_hexdigit),
        "revision"
    );
    Ok(digest(&head))
}

impl Project {
    fn open(root: &Path) -> Result<Self> {
        let (grant, manifest) = load(root)?;
        let revision = revision(&grant.root, None)?;
        Ok(Self {
            grant,
            tasks: manifest.tasks,
            prepare: manifest.prepare,
            dirs: None,
            preparing: Default::default(),
            revision,
        })
    }
    fn key(&self) -> String {
        format!("{PROBE}:{}:{}", self.grant.hash, self.revision)
    }
    pub(super) fn check(&self) -> Result<()> {
        self.check_for(None)
    }
    fn check_for(&self, scratch: Option<&Path>) -> Result<()> {
        ensure!(
            self.grant.root.canonicalize().ok().as_ref() == Some(&self.grant.root)
                && load(&self.grant.root)?.0.hash == self.grant.hash
                && revision(&self.grant.root, scratch)? == self.revision,
            "revision"
        );
        Ok(())
    }
    fn setup_hash(&self) -> Result<String> {
        use std::io::Read;
        let s = self.prepare.as_ref().context("setup")?;
        let p = beneath(&self.grant.root, &s.program).context("setup")?;
        ensure!(p.is_file(), "setup");
        let mut bytes = Vec::new();
        File::open(p)?.take((1 << 20) + 1).read_to_end(&mut bytes)?;
        ensure!(!bytes.is_empty() && bytes.len() <= 1 << 20, "setup");
        Ok(digest(&bytes))
    }
    pub(super) fn resolve(
        grants: &[Grant],
        runtime: &str,
        space: &super::space::Space,
        owner: &str,
    ) -> Result<Arc<Self>> {
        let mut parts = runtime.split(':');
        ensure!(parts.next() == Some(PROBE), "incompatible");
        let hash = parts.next().context("incompatible")?;
        let mut matches = grants.iter().filter(|g| g.hash == hash).peekable();
        ensure!(matches.peek().is_some(), "untrusted");
        for grant in matches {
            let Ok(mut p) = Self::open(&grant.root) else {
                continue;
            };
            if p.grant.root != grant.root || p.key() != runtime {
                continue;
            }
            p.dirs = Some(space.for_project(owner, &grant.local_key())?);
            p.grant.setup = grant.setup.clone();
            return Ok(Arc::new(p));
        }
        anyhow::bail!("revision")
    }
    // Concurrent simulator lanes require disjoint destinations. Other build
    // systems can share generated files, so only run those on separate Macs.
    pub(super) fn fits(&self, index: usize, running: &BTreeSet<usize>, memory: u32) -> bool {
        let task = &self.tasks[index];
        let mut used = 1536 + task.memory;
        for &i in running {
            let active = &self.tasks[i];
            used += active.memory;
            if task.runner != Runner::IosSimulator
                || active.runner != Runner::IosSimulator
                || (active.device == task.device && active.os == task.os)
            {
                return false;
            }
        }
        used <= memory
    }
    pub(super) fn cost(&self, index: usize) -> Result<u32> {
        Ok(self.tasks.get(index).context("unit")?.memory)
    }
}

impl super::Host {
    pub(in crate::host) fn project_grants(&self) -> Value {
        let grants = self.helper.projects.lock().unwrap();
        json!(grants.iter().map(|g|json!({"key":g.local_key(),"label":g.root.file_name().unwrap_or_default().to_string_lossy(),"setup":g.setup.is_some()})).collect::<Vec<_>>())
    }
    pub(in crate::host) fn project_permission(&self, req: &Value) -> Result<Value> {
        let vault = self
            .vault
            .as_ref()
            .context("requires local owner storage")?;
        match req["action"].as_str() {
            Some("inspect" | "allow") => {
                let dir = Path::new(req["path"].as_str().context("path")?);
                ensure!(dir.is_absolute() && dir.components().count() > 1, "path");
                let mut p = Project::open(dir)?;
                if req["action"] == "inspect" {
                    return Ok(
                        json!({"key":p.grant.local_key(),"tasks":p.tasks.iter().map(Task::summary).collect::<Vec<_>>(),
                        "prepare":p.prepare.as_ref().map(|s|&s.program),"setupKey":p.setup_hash().ok()}),
                    );
                }
                ensure!(req["key"] == p.grant.local_key(), "changed");
                if let Some(setup) = req["setupKey"].as_str() {
                    ensure!(p.setup_hash()? == setup, "changed");
                    p.grant.setup = Some(setup.into());
                }
                let mut grants = self.helper.projects.lock().unwrap();
                let mut next = grants.clone();
                next.retain(|g| g.root != p.grant.root);
                ensure!(next.len() < 32, "count");
                next.push(p.grant);
                vault.write(STORE, &next)?;
                *grants = next;
            }
            Some("remove") => {
                let mut grants = self.helper.projects.lock().unwrap();
                let mut next = grants.clone();
                next.retain(|g| req["key"] != g.local_key());
                ensure!(next.len() != grants.len(), "project");
                vault.write(STORE, &next)?;
                *grants = next;
            }
            _ => anyhow::bail!("unsupported"),
        }
        self.helper.revoke(None);
        Ok(self.project_grants())
    }
}

#[cfg(test)]
pub(super) fn test_grant(dir: &Path) -> Grant {
    Project::open(dir).unwrap().grant
}

#[cfg(test)]
pub(super) fn test_setup(dir: &Path) -> Grant {
    let mut p = Project::open(dir).unwrap();
    p.grant.setup = Some(p.setup_hash().unwrap());
    p.grant
}
