//! Deletion is an explicit device action. Agents cannot issue it over MCP.
//! Only private worker chats belong to the parent. User-created branches
//! have their own transcripts and remain independent.
use super::{assistant, journal, Chats, Options};
use crate::host::{plugins, preferences::Preferences, vault::Vault};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};

fn clear_settings(opt: &Options, ids: &[String]) -> Result<()> {
    let req = json!({"type":"clear_chats","key":"chats","ids":ids});
    Preferences::update(opt, &req)?;
    plugins::update(
        opt.panels.as_deref().unwrap_or(&opt.state),
        opt.panels.as_deref(),
        &req,
    )?;
    Ok(())
}

// The caller holds the journal lock. Each step is idempotent on restart.
fn clear(
    opt: &Options,
    vault: Option<&Vault>,
    runs: &mut Vec<journal::Run>,
    ids: &[String],
) -> Result<()> {
    journal::forget_chats(&opt.state, runs, ids)?;
    clear_settings(opt, ids)?;
    if let Some(vault) = vault {
        vault.forget_chats(ids)?;
        vault.finish_delete()?;
    }
    Ok(())
}

impl Chats {
    pub(in crate::host) fn recover_deletion(&self, opt: &Options, vault: &Vault) -> Result<()> {
        if let Some(ids) = vault.read::<Vec<String>>("pending-delete")? {
            let _guard = journal::lock(&opt.state)?;
            clear(opt, Some(vault), &mut journal::load(&opt.state)?, &ids)?;
        }
        Ok(())
    }

    pub(in crate::host) fn delete(
        &self,
        opt: &Options,
        req: &Value,
        terminals: &[String],
    ) -> Result<Value> {
        let id = req["id"].as_str().context("missing chat")?;
        ensure!(journal::id(id) && !assistant::reserved(id), "Invalid chat");
        let mut all = self.0.lock().unwrap();
        let _guard = journal::lock(&opt.state)?;
        let mut runs = journal::load(&opt.state)?;
        let session = all.get(id).map(|t| &t.session);
        let run = runs.iter().find(|r| r.id == id);
        let draft = req["draft"] == true;

        if session.is_none() && run.is_none() && journal::deleted(&opt.state, id)? {
            return Ok(json!({"deleted":[id]}));
        }
        ensure!(session.is_none_or(|s| s.parent.is_none()), "Invalid chat");
        ensure!(
            if draft {
                id.starts_with("chat-") && session.is_none() && run.is_none()
            } else {
                session.is_some() || run.is_some()
            },
            "Chat changed"
        );
        // Compare both revisions from the confirmation, not a second snapshot.
        ensure!(
            req["rev"].as_u64() == Some(session.map_or(0, |s| s.rev))
                && req["progress"].as_u64() == Some(run.map_or(0, |r| r.rev)),
            "Chat changed"
        );
        let mut ids = vec![id.to_string()];
        ids.extend(
            all.values()
                .filter(|t| t.session.parent.as_deref() == Some(id))
                .map(|t| t.session.id.clone()),
        );
        ensure!(
            !terminals.iter().any(|key| ids.contains(key)),
            "Chat terminal open"
        );
        ensure!(
            !ids.iter().filter_map(|k| all.get(k)).any(|t| t.running
                || t.pending.is_some()
                || !t.queue.is_empty()
                || t.session.permission.is_some())
                && !(session.is_none() && run.is_some_and(|r| r.status == "working")),
            "Chat busy"
        );

        if draft {
            // Unsent local drafts may already have an alias, folder or pin.
            clear_settings(opt, &ids)?;
        } else {
            let vault = self.2.get().map(|v| v.as_ref());
            if let Some(vault) = vault {
                // Commit the delete intent first. Finish it before restoring
                // sessions if macOS stops the host between file operations.
                ensure!(
                    vault
                        .read::<Vec<String>>("pending-delete")?
                        .as_ref()
                        .is_none_or(|pending| pending == &ids),
                    "Delete pending"
                );
                vault.write("pending-delete", &ids)?;
            }
            clear(opt, vault, &mut runs, &ids)?;
        }
        let retired = ids
            .iter()
            .filter_map(|key| all.remove(key))
            .collect::<Vec<_>>();
        drop(_guard);
        drop(all);
        // Shutting down an idle provider must never block other conversations.
        drop(retired);
        Ok(json!({"deleted":ids}))
    }
}
