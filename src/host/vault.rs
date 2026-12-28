//! Optional private storage for a remembered Mac workspace. The native owner
//! passes the key on an anonymous pipe before sending any control messages.
use super::{Grant, Host, Registry};
use crate::wire::{random, Invitation, Secret};
use anyhow::{ensure, Context, Result};
use chacha20poly1305::{
    aead::{Aead, Payload},
    KeyInit, XChaCha20Poly1305,
};
use fs2::FileExt;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use zeroize::Zeroizing;

pub(super) struct Vault {
    // Serialize local skill edits across paired clients and agent proposals.
    pub(super) skill_edits: std::sync::Mutex<()>,
    root: PathBuf,
    key: Zeroizing<Secret>,
    scope: Vec<u8>,
    _lock: std::fs::File,
}
impl Vault {
    fn payload<'a>(&self, name: &str, msg: &'a [u8]) -> (Vec<u8>, &'a [u8]) {
        let mut aad = b"Cove Mac workspace\x01".to_vec();
        aad.extend(&self.scope);
        aad.push(0);
        aad.extend(name.as_bytes());
        (aad, msg)
    }
    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new((&*self.key).into())
    }
    pub(super) fn write<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        let body = Zeroizing::new(serde_json::to_vec(value)?);
        ensure!(body.len() < 2_000_000, "checkpoint too large");
        let iv: [u8; 24] = random()?[..24].try_into()?;
        let (aad, msg) = self.payload(name, &body);
        let sealed = self
            .cipher()
            .encrypt(&iv.into(), Payload { msg, aad: &aad })
            .map_err(|_| anyhow::anyhow!("could not save private state"))?;
        let mut f = tempfile::NamedTempFile::new_in(&self.root)?;
        f.write_all(&iv)?;
        f.write_all(&sealed)?;
        f.as_file().sync_all()?;
        f.persist(self.root.join(name))?;
        Ok(())
    }
    pub(super) fn read<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>> {
        let path = self.root.join(name);
        if !path.try_exists()? {
            return Ok(None);
        }
        let info = path.symlink_metadata()?;
        ensure!(
            info.is_file() && (40..=2_000_040).contains(&info.len()),
            "invalid private record"
        );
        let bytes = std::fs::read(path)?;
        let iv: [u8; 24] = bytes.get(..24).context("missing nonce")?.try_into()?;
        let (aad, msg) = self.payload(name, &bytes[24..]);
        let raw = Zeroizing::new(
            self.cipher()
                .decrypt(&iv.into(), Payload { msg, aad: &aad })
                .map_err(|_| anyhow::anyhow!("wrong workspace or damaged record"))?,
        );
        Ok(Some(serde_json::from_slice(&raw)?))
    }
    pub(super) fn forget_chats(&self, keys: &[String]) -> Result<()> {
        for entry in self.root.read_dir()? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if keys
                .iter()
                .filter(|key| key.starts_with("chat-"))
                .any(|key| {
                    name == key
                        || name
                            .strip_prefix(&format!("page-{}-{key}-", key.len()))
                            .is_some_and(|suffix| suffix.parse::<u64>().is_ok())
                        || name
                            .strip_prefix(&format!("photo-{}-{key}-", key.len()))
                            .is_some_and(|s| {
                                s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit())
                            })
                })
            {
                std::fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }
    pub(super) fn finish_delete(&self) -> Result<()> {
        std::fs::remove_file(self.root.join("pending-delete"))?;
        Ok(())
    }
    pub(super) fn chats(&self) -> Result<Vec<String>> {
        let mut files = vec![];
        for item in self.root.read_dir()?.flatten() {
            if let Some(name) = item
                .file_name()
                .to_str()
                .filter(|n| n.starts_with("chat-") && super::journal::id(n))
            {
                files.push(name.to_string())
            }
        }
        // Every checkpoint has its own read bound. Completed conversations
        // are durable and must remain loadable regardless of agent capacity.
        Ok(files)
    }
}
#[derive(Serialize, Deserialize)]
struct Identity {
    public: Vec<u8>,
    private: Vec<u8>,
    grants: Vec<Grant>,
}
impl Host {
    pub fn remember(
        &mut self,
        secret: Secret,
        codes: &mut [Invitation],
        primary: bool,
        tools: bool,
    ) -> Result<()> {
        let root = self.options.state.join(".cove-vault");
        if !root.try_exists()? {
            use std::os::unix::fs::DirBuilderExt;
            std::fs::DirBuilder::new().mode(0o700).create(&root)?;
        }
        let info = root.symlink_metadata()?;
        ensure!(
            info.is_dir() && info.permissions().mode() & 0o077 == 0,
            "invalid private directory"
        );
        let lock = std::fs::File::open(&root)?;
        FileExt::try_lock_exclusive(&lock).context("workspace already active")?;
        let scope = serde_json::to_vec(&(
            self.options.root.clone(),
            self.options.panels.clone(),
            primary,
            tools,
            self.options.devices,
            self.options.desktop.is_some(),
            self.updates.is_some(),
        ))?;
        let vault = Arc::new(Vault {
            skill_edits: Default::default(),
            root,
            key: Zeroizing::new(secret),
            scope,
            _lock: lock,
        });
        if let Some(id) = vault.read::<Identity>("identity")? {
            ensure!(
                id.private.len() == 32 && id.public.len() == 32 && id.grants.len() <= 64,
                "invalid owner state"
            );
            self.keys = snow::Keypair {
                private: id.private,
                public: id.public,
            };
            for code in codes.iter_mut() {
                code.pin = self.keys.public.as_slice().try_into()?
            }
            self.registry.get_mut().unwrap().grants = id.grants;
        }
        self.owner_invite = codes.first().map(|i| i.token);
        *self.helper.projects.get_mut().unwrap() =
            vault.read("power-projects-v1")?.unwrap_or_default();
        self.helper.enable(
            vault
                .read::<bool>("power-helper-v1")
                .ok()
                .flatten()
                .unwrap_or(false),
        );
        self.helper.space.outputs.restore(vault.clone());
        self.vault = Some(vault.clone());
        self.save_grants(&self.registry.lock().unwrap())?;
        if primary {
            self.enable_primary()
        }
        self.chats.recover_deletion(&self.options, &vault)?;
        self.chats.restore(vault)?;
        // This is the exclusive vault owner. Restoring chat checkpoints never
        // restarts a worker, a tool or a pending provider operation.
        if super::journal::observe::recover(&self.options.state).is_err() {
            eprintln!("Could not reconcile interrupted Progress operations");
        }
        Ok(())
    }
    pub(super) fn save_grants(&self, reg: &Registry) -> Result<()> {
        if let Some(store) = &self.vault {
            store.write(
                "identity",
                &Identity {
                    public: self.keys.public.clone(),
                    private: self.keys.private.clone(),
                    // A new one-time local grant is consumed inside the Mac process at launch.
                    grants: reg
                        .grants
                        .iter()
                        .filter(|r| r.device != "cove-owner0")
                        .cloned()
                        .collect(),
                },
            )?;
        }
        Ok(())
    }
    pub(super) fn revoke_all(&self) -> Result<()> {
        let mut reg = self.registry.lock().unwrap();
        reg.grants.clear();
        reg.invites.clear();
        self.save_grants(&reg)?;
        drop(reg);
        self.chats.network().forget(None);
        self.helper.revoke(None);
        self.uploads.clear();
        self.terminals.lock().unwrap().clear();
        Ok(())
    }
}
