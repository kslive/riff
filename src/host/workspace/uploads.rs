//! Staging for one authenticated chat turn. The client never chooses a
//! destination path. Only a complete batch can become a queued turn.
use super::{allowed, can_work, Attachments, Options};
use crate::host::journal;
use anyhow::{ensure, Context, Result};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const MAX_INPUT: u64 = 100 * 1024 * 1024;
// Even with base64 and both routing envelopes a chunk fits one bridge message.
const PART: usize = 1024 * 1024;
const EXPIRY: Duration = Duration::from_secs(300);
const UNAVAILABLE: &str = "Загрузка прервана. Отправь сообщение ещё раз";

struct Part {
    file: File,
    size: u64,
    written: u64,
}

struct Batch {
    device: String,
    chat: String,
    nonce: String,
    updated: Instant,
    files: Attachments,
    parts: Vec<Part>,
}

#[derive(Default)]
pub struct Uploads(Mutex<HashMap<String, Batch>>);

impl Uploads {
    pub fn begin(&self, opt: &Options, device: &str, req: &Value) -> Result<Value> {
        let chat = req["id"].as_str().context("missing session")?;
        let nonce = req["nonce"].as_str().context("missing nonce")?;
        ensure!(
            can_work(opt) && journal::id(chat) && chat.starts_with("chat-") && journal::id(nonce),
            "invalid turn"
        );
        let list = req["files"].as_array().context("invalid files")?;
        ensure!((1..=6).contains(&list.len()), "Не больше шести вложений");
        let mut batch = Batch {
            device: device.into(),
            chat: chat.into(),
            nonce: nonce.into(),
            updated: Instant::now(),
            files: Attachments::default(),
            parts: Vec::new(),
        };
        let mut remaining = MAX_INPUT;
        for info in list {
            let name = info["name"]
                .as_str()
                .filter(|n| allowed(n))
                .context("Недопустимое имя файла")?;
            let size = info["size"].as_u64().context("invalid file size")?;
            ensure!(size <= remaining, "Максимум 100 МБ на запрос");
            remaining -= size;
            let file = batch.files.create(name)?;
            batch.parts.push(Part {
                file,
                size,
                written: 0,
            });
        }
        let upload = URL_SAFE_NO_PAD.encode(crate::wire::random()?);
        let mut all = self.0.lock().unwrap();
        // A retry can only replace this device's own interrupted attempt.
        all.retain(|_, b| b.device != device || b.chat != chat || b.nonce != nonce);
        ensure!(
            all.len() < 8 && all.values().filter(|b| b.device == device).count() < 2,
            "Дождись завершения других загрузок"
        );
        all.insert(upload.clone(), batch);
        Ok(json!({"upload":upload,"chunkSize":PART}))
    }

    pub fn write(&self, device: &str, req: &Value) -> Result<Value> {
        let key = req["upload"].as_str().context(UNAVAILABLE)?;
        if req["type"] == "upload_cancel" {
            let mut all = self.0.lock().unwrap();
            if all.get(key).is_some_and(|b| b.device == device) {
                all.remove(key);
            }
            return Ok(json!(true));
        }
        let data = req["body"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= PART.div_ceil(3) * 4)
            .context(UNAVAILABLE)?;
        let bytes = STANDARD.decode(data)?;
        let index = req["index"]
            .as_u64()
            .filter(|i| *i < 6)
            .context(UNAVAILABLE)? as usize;
        let mut all = self.0.lock().unwrap();
        let batch = all
            .get_mut(key)
            .filter(|b| b.device == device)
            .context(UNAVAILABLE)?;
        let part = batch.parts.get_mut(index).context(UNAVAILABLE)?;
        ensure!(
            req["offset"].as_u64() == Some(part.written)
                && bytes.len() <= PART
                && bytes.len() as u64 <= part.size - part.written,
            UNAVAILABLE
        );
        if part.file.write_all(&bytes).is_err() {
            all.remove(key);
            anyhow::bail!("Не удалось записать вложение на Мак");
        }
        part.written += bytes.len() as u64;
        batch.updated = Instant::now();
        Ok(json!({"offset":part.written}))
    }

    pub fn take(&self, device: &str, req: &Value) -> Result<Option<Attachments>> {
        let Some(upload) = req.get("upload") else {
            return Ok(None);
        };
        let key = upload.as_str().context(UNAVAILABLE)?;
        let mut all = self.0.lock().unwrap();
        let batch = all.get(key).context(UNAVAILABLE)?;
        ensure!(
            batch.device == device
                && req["id"] == batch.chat
                && req["nonce"] == batch.nonce
                && batch.parts.iter().all(|p| p.written == p.size),
            UNAVAILABLE
        );
        Ok(Some(all.remove(key).context(UNAVAILABLE)?.files))
    }
    pub fn busy(&self) -> bool {
        self.0.try_lock().map_or(true, |v| !v.is_empty())
    }
    pub fn expire(&self) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, b| b.updated.elapsed() < EXPIRY);
    }
    pub fn release(&self, device: &str) {
        let prefix = format!("{device}.");
        self.0
            .lock()
            .unwrap()
            .retain(|_, b| b.device != device && !b.device.starts_with(&prefix));
    }
    pub fn clear(&self) {
        self.0.lock().unwrap().clear()
    }
}
