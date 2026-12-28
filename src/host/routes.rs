//! Only the primary's owner can edit this directory, over the private control
//! pipe. Paired clients address a host by public key, never by URL or endpoint.
//! There is one hop. A downstream connection cannot issue new grants or add hops.
use crate::wire::Client;
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};

#[derive(Clone, Default)]
pub(crate) struct Directory(Arc<RwLock<BTreeMap<String, Arc<Client>>>>);
impl Directory {
    pub fn replace(&self, own: &str, raw: &str) -> Result<()> {
        ensure!(raw.len() < 1_048_576, "directory limit");
        let payload: Value = serde_json::from_str(raw)?;
        let records = payload["clients"].as_array().context("missing links")?;
        ensure!(
            payload["v"] == 1 && records.len() <= 64,
            "invalid directory"
        );
        let mut next = BTreeMap::new();
        for record in records {
            let target = Client::restore(record)?;
            let key = target.metadata["host"].as_str().context("missing Mac")?;
            if own != key {
                next.insert(key.to_owned(), Arc::new(target));
            }
        }
        *self.0.write().unwrap() = next;
        Ok(())
    }
    pub fn pair(&self, own: &str, invite: &str) -> Result<Value> {
        let (client, meta) = Client::pair(invite)?;
        let key = meta["host"].as_str().context("missing Mac")?;
        ensure!(key != own, "self-pairing");
        let mut members = self.0.write().unwrap();
        ensure!(
            members.len() < 64 || members.contains_key(key),
            "directory full"
        );
        members.insert(key.to_owned(), Arc::new(client));
        Ok(json!({"host":key,"name":meta["name"]}))
    }
    pub fn list(&self) -> Vec<Value> {
        self.0.read().unwrap().values().map(|client|{
       let m=&client.metadata;
       json!({"host":m["host"],"name":m["name"],"profiles":m["profiles"],"devices":m["devices"],"project":m["project"]})
    }).collect()
    }
    pub fn all(&self) -> Vec<(String, Arc<Client>)> {
        self.0
            .read()
            .unwrap()
            .iter()
            .map(|(id, c)| (id.clone(), c.clone()))
            .collect()
    }
    pub fn client(&self, key: &str) -> Result<Arc<Client>> {
        self.0
            .read()
            .unwrap()
            .get(key)
            .cloned()
            .context("Мак больше не подключён к основному")
    }
    pub fn forward(&self, device: &str, req: &Value) -> Result<Value> {
        let key = req["host"].as_str().context("missing target")?;
        let request = &req["request"];
        allow(request)?;
        let client = self.client(key)?;
        client.call(json!({"type":"through","client":device,"operation":request}))
    }
    pub fn release(&self, device: &str) {
        for (_, peer) in self.all() {
            let id = device.to_owned();
            std::thread::spawn(move || {
                let _ = peer.call(json!({"type":"release_view","client":id}));
            });
        }
    }
}
pub fn allow(v: &Value) -> Result<()> {
    match v["type"].as_str() {
        Some(
            "snapshot"
            | "project_files"
            | "folders"
            | "switch_branch"
            | "change_directory"
            | "chat"
            | "notification_detail"
            | "chat_choice"
            | "result_seen"
            | "limit_continue"
            | "limit_default"
            | "upload_begin"
            | "upload_chunk"
            | "upload_cancel"
            | "turn"
            | "queue"
            | "stop"
            | "answer"
            | "decision"
            | "terminal"
            | "terminal_decline"
            | "artifact"
            | "preview"
            | "devices"
            | "frame"
            | "swipe"
            | "tap"
            | "open_surface"
            | "myness_request_access"
            | "surface_frame"
            | "pin"
            | "place"
            | "appearance"
            | "folder_save"
            | "folder_remove"
            | "folder_fold"
            | "rename_chat"
            | "delete_chat"
            | "file_chat"
            | "profile_save"
            | "skill_settings"
            | "profile_remove"
            | "profile_scan"
            | "group_save"
            | "group_remove"
            | "usage"
            | "cli_check"
            | "cli_update"
            | "panel"
            | "power_status"
            | "power_stop"
            | "panel_action",
        ) => Ok(()),
        _ => bail!("operation unavailable through primary"),
    }
}
pub fn endpoint_id(direct: &str, req: &Value) -> Result<String> {
    let id = req["client"]
        .as_str()
        .filter(|s| {
            s.len() == 11
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        })
        .context("invalid routed device")?;
    Ok(format!("{direct}.{id}"))
}
