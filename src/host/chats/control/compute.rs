//! Only the live, authenticated project coordinator reaches this handler.
//! Recheck the turn after resolving the workspace without the task lock.
use super::{Chats, Options, PanelLink, Task};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{atomic::Ordering, MutexGuard};

impl Chats {
    pub(super) fn compute_action(
        &self,
        options: &Options,
        parent: &str,
        msg: &Value,
        origin: &std::path::Path,
        mut all: MutexGuard<'_, BTreeMap<String, Task>>,
    ) -> Result<Value> {
        let name = msg["name"].as_str().context("missing action")?;
        let arg = &msg["args"];
        let owner = all.get(parent).context("unknown coordinator")?;
        let hub = self
            .1
            .get()
            .context("Riff Compute requires a project chat on the primary Mac")?;
        if name == "power_read" {
            ensure!(arg == &json!({}), "No arguments expected");
            let mut out = json!({"job":hub.power.read(Some(parent)),"paired":hub.peers.all().len(),
                "canAssess":owner.dispatch.power.allowed(false) && !owner.dispatch.power_assessed && !owner.dispatch.power_started,
                "canStart":owner.dispatch.power.allowed(true) && !owner.dispatch.power_started});
            if out["canStart"] == true {
                let cwd = owner.session.cwd.clone();
                drop(all);
                if let Ok(workspace) = crate::host::workspace::directory(options, &cwd) {
                    out["projectTasks"] = crate::host::power::project_targets(&workspace.root);
                }
            }
            return Ok(out);
        }
        ensure!(
            !owner.session.plan && !owner.dispatch.active.is_empty(),
            "Unavailable in plan mode"
        );
        if name == "power_stop" {
            return hub.power.stop(Some(parent), arg);
        }
        ensure!(
            !hub.peers.all().is_empty(),
            "No paired Mac on this coordinator"
        );
        if name == "power_open" {
            ensure!(arg == &json!({}), "No arguments expected");
            all.get_mut(parent).unwrap().present(
                "Riff Compute",
                PanelLink {
                    key: "power".into(),
                    platform: String::new(),
                    target: String::new(),
                    focus: true,
                },
            );
            return Ok(json!({"requested":true,"requiresTwoConnectedMacs":true}));
        }
        let start = name == "power_start";
        ensure!(
            owner.dispatch.power.allowed(start),
            "This turn has no explicit request for this Riff Compute operation"
        );
        if owner.dispatch.power_started || !start && owner.dispatch.power_assessed {
            let prior = hub.power.read(Some(parent));
            ensure!(
                prior.is_object(),
                "The permission for this turn has already been used"
            );
            return Ok(prior);
        }
        let turn = owner.dispatch.active.clone();
        let cwd = owner.session.cwd.clone();
        drop(all);
        let root = crate::host::workspace::directory(options, &cwd)?.root;
        let mut all = self.0.lock().unwrap();
        let task = all
            .get_mut(parent)
            .filter(|t| {
                t.control.as_ref().is_some_and(|c| c.path == origin)
                    && t.running
                    && t.dispatch.active == turn
                    && !t.stop.load(Ordering::Acquire)
                    && !t.dispatch.power_started
                    && t.dispatch.power.allowed(start)
            })
            .context("Turn changed")?;
        let reply = hub.power.launch(
            crate::host::power::Scope {
                owner: parent,
                turn: &turn,
                stop: task.stop.clone(),
                root,
                peers: hub.peers.clone(),
            },
            start,
            arg,
        )?;
        if start {
            task.dispatch.power_started = true
        } else {
            task.dispatch.power_assessed = true
        }
        Ok(reply)
    }
}
