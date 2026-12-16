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
        m.item.hash(&mut hash);
        m.command.hash(&mut hash);
        m.panel.hash(&mut hash);
        m.visual.hash(&mut hash);
        m.profile_offer.hash(&mut hash);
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
impl Chats {
    pub fn read(&self, id: &str, req: &Value) -> Result<Value> {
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
        if let Some(request) = req.get("page") {
            let n = request
                .as_u64()
                .filter(|p| *p >= first && *p <= s.pages)
                .context("unknown message page")?;
            if let Some((_, chunk)) = s.pending_pages.iter().find(|(i, _)| *i == n) {
                return Ok(json!({"page":n,"messages":chunk}));
            }
            let key = s.page_key(n);
            drop(all);
            let chunk = self
                .2
                .get()
                .context("history not available")?
                .read::<Vec<Message>>(&key)?
                .context("missing history")?;
            return Ok(json!({"page":n,"messages":chunk}));
        }
        // A foreground stream polls only its own revision. Avoid hashing and
        // serializing a 192 KiB history when the provider is still thinking.
        if req.get("since").and_then(Value::as_u64) == Some(s.rev) {
            return Ok(json!({"same":true}));
        }
        let mut reply = page(id, &s.history, &req["cursor"]);
        reply["firstPage"] = json!(first);
        reply["session"] = json!(task.session);
        task.describe_queue(&mut reply, req);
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
            panel: None,
            visual: None,
            profile_offer: None,
            text: text.into(),
            nonce: String::new(),
            target: Value::Null,
        }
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
