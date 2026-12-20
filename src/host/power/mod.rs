//! Bounded LAN jobs, scoped to a trusted Riff conversation.
mod batch;
mod capacity;
mod consent;
mod helper;
mod job;
pub(super) mod link;
pub(super) mod mesh;
mod outputs;
mod plan;
mod project;
mod recipe;
mod remote;
mod run;
mod space;
mod tools;
pub(super) use consent::Intent;
pub(super) use helper::Helper;
pub(super) use job::Pool;
pub(super) fn project_targets(root: &std::path::Path) -> Value {
    project::catalog(root, &[]).unwrap_or_else(|e| json!({"reason":reason(&e)}))
}
pub(super) use tools::tools;

use super::Host;
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use serde_json::{json, Value};

fn new_id() -> Result<String> {
    Ok(URL.encode(&crate::wire::random()?[..16]))
}

fn reason(error: &anyhow::Error) -> &'static str {
    public_reason(&error.to_string())
}
// Do not serialize paths, diagnostics or arbitrary error text across devices.
fn public_reason(code: &str) -> &'static str {
    [
        "path",
        "size",
        "duplicate",
        "manifest",
        "count",
        "changed",
        "write",
        "image",
        "animation",
        "compiler",
        "compile",
        "object",
        "source",
        "private",
        "preprocess",
        "cancelled",
        "lan",
        "disk",
        "unknown",
        "active",
        "power",
        "memory",
        "heat",
        "busy",
        "capacity",
        "stale",
        "revoked",
        "occupied",
        "disabled",
        "incompatible",
        "integrity",
        "unsupported",
        "unit",
        "kind",
        "unavailable",
        "network",
        "local",
        "small",
        "released",
        "notPrimary",
        "unprofitable",
        "noPeers",
        "failed",
        "lost",
        "noHelp",
        "limited",
        "timeout",
        "project",
        "revision",
        "untrusted",
        "toolchain",
        "destination",
        "artifact",
        "build",
        "partial",
        "noMatch",
        "uncertain",
        "setup",
        "setupRequired",
    ]
    .into_iter()
    .find(|v| *v == code)
    .unwrap_or("failed")
}

pub(super) struct Scope<'a> {
    pub owner: &'a str,
    pub turn: &'a str,
    pub stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    pub root: std::path::PathBuf,
    pub peers: mesh::Peers,
}

impl Pool {
    pub(super) fn launch(&self, ctx: Scope<'_>, start: bool, args: &Value) -> Result<Value> {
        let kind = serde_json::from_value(args["kind"].clone())
            .context("Choose c, cpp, png or project")?;
        let input = if start {
            let b: batch::Input =
                serde_json::from_value(args.clone()).context("Invalid Riff Compute inputs")?;
            if kind == recipe::Kind::Project {
                ensure!(
                    b.files.is_none() && b.manifest.is_none(),
                    "Project jobs take tasks only"
                );
                project::requested(b.tasks.as_deref().unwrap_or_default())?;
                project::catalog(&ctx.root, b.tasks.as_deref().unwrap_or_default())?;
            } else {
                ensure!(
                    b.tasks.is_none() && (b.files.is_some() != b.manifest.is_some()),
                    "Use either files or manifest"
                );
            }
            if let Some(names) = &b.files {
                ensure!(
                    (2..=batch::MAX_UNITS).contains(&names.len()),
                    "Expected 2 to 4096 files"
                );
            }
            Some(b)
        } else {
            ensure!(
                args == &json!({"kind":kind}),
                "Assessment takes a kind only"
            );
            None
        };
        self.begin(job::Request {
            owner: ctx.owner.to_owned(),
            turn: ctx.turn.to_owned(),
            root: ctx.root,
            stop: ctx.stop,
            kind,
            input,
            peers: ctx.peers,
            #[cfg(test)]
            simulated_ms: None,
        })
    }
}

impl Host {
    pub(super) fn helper_permission(&self, on: bool) -> Result<Value> {
        let vault = self
            .vault
            .as_ref()
            .context("requires local owner storage")?;
        ensure!(!on || cfg!(target_os = "macos"), "unsupported");
        vault.write("power-helper-v1", &on)?;
        self.helper.enable(on);
        Ok(self.helper.status())
    }
    pub(super) fn compute_panel(&self, owner: bool) -> Value {
        let pool = self.chats.power();
        json!({"coordinator":self.primary.is_some() || self.chats.network().available(),"manage":owner && self.vault.is_some(),"storageVersion":1,
            "helper":self.helper.status(),"job":pool.read(None),
            "projects":owner.then(||self.project_grants())})
    }
}
#[cfg(test)]
mod tests;
