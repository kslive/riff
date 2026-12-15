//! Inline illustrations are private conversation content, not installed panels.
//! Only opaque references and captions travel with the transcript.
use super::{Chats, Session};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;

#[derive(Default)]
pub(super) struct Gallery {
    pub issued: u8,
    recent: VecDeque<(String, Value)>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Visual {
    title: String,
    html: String,
    #[serde(default)]
    css: String,
    #[serde(default)]
    script: String,
}
fn parse(arg: &Value) -> Result<(String, Value)> {
    ensure!(
        serde_json::to_vec(arg)?.len() <= 92 * 1024,
        "visual exceeds 92 KiB"
    );
    let v: Visual = serde_json::from_value(arg.clone())?;
    let title = v.title.trim();
    ensure!(
        !title.is_empty() && title.chars().count() <= 96 && !title.contains(char::is_control),
        "invalid visual title"
    );
    ensure!(
        !v.html.trim().is_empty(),
        "provide an initial HTML fragment"
    );
    Ok((
        title.to_owned(),
        json!({"html":v.html,"css":v.css,"script":v.script}),
    ))
}
impl Session {
    fn visual_key(&self, token: &str) -> String {
        format!("visual-{}-{}-{token}", self.id.len(), self.id)
    }
}
impl Chats {
    pub(super) fn illustrate(&self, id: &str, turn: u64, arg: &Value) -> Result<Value> {
        let (title, view) = parse(arg)?;
        let token = format!(
            "{:032x}",
            u128::from_be_bytes(crate::wire::random()?[..16].try_into()?)
        );
        let active = |t: &&mut super::Task| {
            t.session.started == turn
                && t.running
                && !t.stop.load(std::sync::atomic::Ordering::Relaxed)
                && t.session.parent.is_none()
        };
        let key = {
            let mut all = self.0.lock().unwrap();
            let task = all
                .get_mut(id)
                .filter(active)
                .context("inactive conversation")?;
            ensure!(task.visuals.issued < 8, "eight visuals per turn");
            task.visuals.issued += 1;
            task.session.visual_key(&token)
        };
        // Do not block unrelated conversations on encryption or fsync.
        if let Some(vault) = self.2.get() {
            vault.write(&key, &view)?
        }
        let mut all = self.0.lock().unwrap();
        let task = all
            .get_mut(id)
            .filter(active)
            .context("conversation changed")?;
        if self.2.get().is_none() {
            if task.visuals.recent.len() >= 8 {
                task.visuals.recent.pop_front();
            }
            task.visuals.recent.push_back((token.clone(), view));
        }
        task.session.push("notice", &title, false);
        task.session.history.back_mut().unwrap().visual = Some(token);
        self.checkpoint(task);
        Ok(json!({"shown":true,"title":title}))
    }
    pub(super) fn visual(&self, id: &str, token: &Value) -> Result<Value> {
        let token = token
            .as_str()
            .filter(|t| t.len() == 32 && t.bytes().all(|v| v.is_ascii_hexdigit()))
            .context("invalid visual reference")?;
        let key = {
            let all = self.0.lock().unwrap();
            let task = all.get(id).context("unknown session")?;
            if let Some((_, view)) = task.visuals.recent.iter().find(|(t, _)| t == token) {
                return Ok(view.clone());
            }
            task.session.visual_key(token)
        };
        self.2
            .get()
            .context("visual unavailable")?
            .read(&key)?
            .context("visual unavailable")
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inline_view_requires_valid_metadata_and_bounded_content() {
        let (caption, view) = parse(&json!({"title":"  Идеи  ","html":"<p>А</p>"})).unwrap();
        assert_eq!(caption, "Идеи");
        assert_eq!(view["script"], "");
        for bad in [
            json!({"title":"\\n","html":"  "}),
            json!({"title":"X","html":"a","host":"other"}),
            json!({"title":"X","html":"a","script":"x".repeat(92*1024)}),
            json!({"title":"X","html":4}),
            json!({"title":"X","html":"a","path":"."}),
        ] {
            assert!(parse(&bad).is_err());
        }
    }
}
