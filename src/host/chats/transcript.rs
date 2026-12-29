//! A device can identify a prefix of its *own* last response. Recheck all
//! those messages, including the previous length of a possibly streaming
//! final message. A miss or an old client gets a complete replacement.
use super::{Chats, Message, Session};
use anyhow::{Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::hash::{DefaultHasher, Hash, Hasher};

#[derive(Serialize, serde::Deserialize, PartialEq, Debug)]
struct Cursor {
    count: usize,
    bytes: usize,
    stamp: String,
}

fn prefix(id: &str, messages: &VecDeque<Message>, count: usize, bytes: usize) -> Option<Cursor> {
    let last = messages.get(count.checked_sub(1)?)?;
    let tail = last.text.get(..bytes)?;
    let mut hash = DefaultHasher::new();
    id.hash(&mut hash);
    for (i, m) in messages.iter().take(count).enumerate() {
        m.role.hash(&mut hash);
        m.nonce.hash(&mut hash);
        m.reply_to.hash(&mut hash);
        m.item.hash(&mut hash);
        m.command.hash(&mut hash);
        m.thinking.hash(&mut hash);
        m.panel.hash(&mut hash);
        m.visual.hash(&mut hash);
        m.attachments.hash(&mut hash);
        m.profile_offer.hash(&mut hash);
        m.skill_offer.hash(&mut hash);
        if i + 1 == count {
            tail.hash(&mut hash)
        } else {
            m.text.hash(&mut hash)
        }
    }
    Some(Cursor {
        count,
        bytes,
        stamp: format!("{:016x}", hash.finish()),
    })
}
fn page(id: &str, messages: &VecDeque<Message>, request: &Value) -> Value {
    let given = serde_json::from_value::<Cursor>(request.clone())
        .ok()
        .filter(|c| prefix(id, messages, c.count, c.bytes).as_ref() == Some(c));
    let (skip, append) = given.map_or((0, ""), |c| {
        (c.count, &messages[c.count - 1].text[c.bytes..])
    });
    let next = prefix(
        id,
        messages,
        messages.len(),
        messages.back().map_or(0, |m| m.text.len()),
    );
    json!({"skip":skip,"append":append,"cursor":next,"messages":messages.iter().skip(skip).collect::<Vec<_>>()})
}
impl Session {
    pub(super) fn page_key(&self, page: u64) -> String {
        format!("page-{}-{}-{page}", self.id.len(), self.id)
    }
}
// Fetch newest pages first, returning one chronological block. Bound disk
// reads and encoded bytes per request so a very long chat never monopolizes
// the encrypted channel or the foreground update loop.
fn history_block(
    first: u64,
    last: u64,
    mut read: impl FnMut(u64) -> Result<Vec<Message>>,
) -> Result<Value> {
    let mut pages = Vec::new();
    let mut bytes = 0;
    for n in (first..=last).rev().take(128) {
        let chunk = match read(n) {
            Ok(messages) => messages,
            Err(e) if pages.is_empty() => return Err(e),
            Err(_) => break, // Keep accessible pages. The next request can retry this one.
        };
        bytes += serde_json::to_vec(&chunk)?.len();
        if bytes > 384 * 1024 && !pages.is_empty() {
            break;
        }
        pages.push(chunk);
    }
    let from = last + 1 - pages.len() as u64;
    let messages: Vec<_> = pages.into_iter().rev().flatten().collect();
    Ok(json!({"page":last, "fromPage":from, "messages":messages}))
}

impl Chats {
    pub(super) fn archived_page(&self, id: &str, number: u64) -> Result<Vec<Message>> {
        let key = {
            let all = self.0.lock().unwrap();
            let s = &all.get(id).context("unknown session")?.session;
            if let Some((_, chunk)) = s.pending_pages.iter().find(|(i, _)| *i == number) {
                return Ok(chunk.clone());
            }
            s.page_key(number)
        };
        let rows: Vec<Message> = self
            .2
            .get()
            .context("history not available")?
            .read(&key)?
            .context("missing history")?;
        if let Some(task) = self.0.lock().unwrap().get_mut(id) {
            task.page_rows.insert(number, rows.len() as u64);
        }
        Ok(rows)
    }

    pub fn read(&self, id: &str, req: &Value) -> Result<Value> {
        if let Some(token) = req.get("photo") {
            return self.photo(id, token, req["full"] == true);
        }
        if let Some(token) = req.get("visual") {
            return self.visual(id, token);
        }
        let all = self.0.lock().unwrap();
        let task = all.get(id).context("unknown session")?;
        let s = &task.session;
        if let Some(cmd) = req.get("command") {
            let number = cmd.as_u64().context("missing command")?;
            if let Some(details) = task.trace(number) {
                return Ok(details);
            }
            let key = s.trace_key(number);
            drop(all);
            return self
                .2
                .get()
                .context("Команда уже недоступна")?
                .read(&key)?
                .context("Команда уже недоступна");
        }
        let first = if self.2.get().is_none() {
            s.pending_pages.front().map_or(s.pages + 1, |(p, _)| *p)
        } else {
            1
        };
        let history = req["history"] == true;
        if let Some(request) = req.get("page") {
            let n = request
                .as_u64()
                .filter(|p| *p >= first && *p <= s.pages)
                .context("unknown message page")?;
            drop(all);
            if history {
                // A scrolling client needs only a few screens. Leave the
                // rotation delta and the default for older clients unchanged.
                let count = req["maxPages"].as_u64().unwrap_or(128).clamp(1, 128);
                return history_block(first.max(n.saturating_sub(count - 1)), n, |page| {
                    self.archived_page(id, page)
                });
            }
            return Ok(json!({"page":n,"messages":self.archived_page(id, n)?}));
        }
        // A foreground stream polls only its own revision. Avoid hashing and
        // serializing a 192 KiB history when the provider is still thinking.
        if req.get("since").and_then(Value::as_u64) == Some(s.rev) {
            return Ok(json!({"same":true}));
        }
        let mut reply = page(id, &s.history, &req["cursor"]);
        reply["firstPage"] = json!(first);
        reply["session"] = task.public_session();
        // Keep streamed text out of the global chat index, alerts and progress.
        if let Some(phase) = s.pending_thinking.as_ref().filter(|p| p.visible()) {
            reply["thinkingPreview"] = json!(phase);
        }
        task.describe_queue(&mut reply, req);
        let last = s.pages;
        drop(all);
        // Keep the live cursor scoped to the recent window. A damaged archive
        // must never hide the latest messages or disable the composer.
        // A row could still have changed just before it left the recent
        // window. Send its final contents once, without resending the archive.
        let after = req["afterPage"]
            .as_u64()
            .unwrap_or(if req["cursor"].is_null() { 0 } else { last });
        if history && first <= last && after < last {
            if let Ok(block) =
                history_block(first.max(after + 1), last, |n| self.archived_page(id, n))
            {
                reply["history"] = block;
            }
        }
        Ok(reply)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn message(text: &str) -> Message {
        Message {
            role: "assistant",
            item: None,
            command: None,
            thinking: None,
            panel: None,
            visual: None,
            attachments: Vec::new(),
            profile_offer: None,
            skill_offer: None,
            text: text.into(),
            nonce: String::new(),
            reply_to: None,
            target: Value::Null,
        }
    }
    #[test]
    fn archived_ranges_are_bounded_ordered_and_contiguous() {
        let batch = history_block(1, 200, |n| Ok(vec![message(&n.to_string())])).unwrap();
        assert_eq!(batch["page"], 200);
        assert_eq!(batch["fromPage"], 73);
        assert_eq!(batch["messages"][0]["text"], "73");
        assert_eq!(batch["messages"][127]["text"], "200");
        let prior = history_block(64, 72, |n| Ok(vec![message(&n.to_string())])).unwrap();
        assert_eq!(prior["fromPage"], 64);
        assert_eq!(prior["messages"].as_array().unwrap().len(), 9);
        let large = history_block(1, 9, |_| Ok(vec![message(&"\n".repeat(64 * 1024))])).unwrap();
        assert_eq!(large["fromPage"], 8);
        let missing = history_block(1, 5, |n| {
            anyhow::ensure!(n != 3, "missing");
            Ok(vec![message(&n.to_string())])
        })
        .unwrap();
        assert_eq!(missing["fromPage"], 4);
        assert!(history_block(1, 3, |_| anyhow::bail!("missing")).is_err());
    }
    #[test]
    fn delta_handles_multibyte_appends_rotation_and_bad_cursors() {
        let mut h = VecDeque::from([message("Первый"), message("Привет")]);
        let old = page("a", &h, &Value::Null);
        assert_eq!(old["messages"].as_array().unwrap().len(), 2);
        let cursor = &old["cursor"];
        h[1].text.push_str(" 👋");
        h.push_back(message("готово"));
        let next = page("a", &h, cursor);
        assert_eq!(next["skip"], 2);
        assert_eq!(next["append"], " 👋");
        assert_eq!(next["messages"][0]["text"], "готово");
        assert_eq!(page("b", &h, cursor)["skip"], 0);
        for bad in [
            json!({"count":1,"bytes":3,"stamp":"abc"}),
            json!({"count":0,"bytes":0,"stamp":""}),
            json!({"count":u64::MAX,"bytes":0,"stamp":""}),
        ] {
            assert_eq!(page("a", &h, &bad)["skip"], 0);
        }
        let same = page("a", &h, &next["cursor"]);
        assert_eq!(same["append"], "");
        assert_eq!(same["messages"], json!([]));
        h.pop_front();
        assert_eq!(page("a", &h, cursor)["skip"], 0);
        assert_eq!(page("a", &h, &next["cursor"])["skip"], 0);
        h.clear();
        assert_eq!(page("a", &h, &next["cursor"])["cursor"], Value::Null);
    }
}
