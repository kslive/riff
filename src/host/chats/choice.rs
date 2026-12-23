//! The next message has its own settings. Changing them does not create a turn,
//! invalidate a transcript cursor, or change a running or queued request.
use super::{Chats, Options, Profile, Session, Turn};
use crate::host::preferences;
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Choice {
    pub rev: u64,
    pub model: Option<String>,
    pub effort: String,
    pub service_tier: String,
}

impl Choice {
    pub fn parse(opt: &Options, p: &Profile, v: &Value) -> Result<Self> {
        let model = if let Some(name) = v["model"].as_str().filter(|s| !s.is_empty()) {
            ensure!(
                preferences::valid_model(name)
                    && preferences::choices(p, &opt.profiles)
                        .iter()
                        .any(|m| m == name),
                "Модель недоступна на этом Маке"
            );
            Some(name.to_string())
        } else {
            p.model.clone()
        };
        let effort = v["effort"].as_str().unwrap_or_default();
        let caps = preferences::capabilities(p, model.as_deref());
        ensure!(
            effort.is_empty() || caps.efforts.iter().any(|e| e == effort),
            "Недоступный уровень рассуждения"
        );
        let tier = v["serviceTier"].as_str().unwrap_or_default();
        ensure!(
            caps.allows_tier(tier),
            "Скорость недоступна для этой модели"
        );
        Ok(Self {
            rev: 0,
            model,
            effort: effort.into(),
            service_tier: tier.into(),
        })
    }
}

impl Session {
    pub(super) fn choice_rev(&self) -> u64 {
        self.choice.as_ref().map_or(0, |c| c.rev)
    }
    // Record a choice at acceptance, never when the queue drains.
    pub(super) fn accept_choice(&mut self, turn: &Turn) {
        let mut next = Choice {
            rev: self.choice_rev(),
            model: turn.model.clone(),
            effort: turn.effort.clone(),
            service_tier: turn.service_tier.clone(),
        };
        if self.choice.as_ref() != Some(&next) {
            next.rev += 1;
            self.choice = Some(next);
        }
    }
}

impl Chats {
    pub fn set_choice(&self, opt: &Options, v: &Value) -> Result<Value> {
        let id = v["id"].as_str().context("missing session")?;
        let base = v["choiceRev"].as_u64().context("missing choice revision")?;
        let profile = opt
            .profiles
            .iter()
            .find(|p| v["profile"] == p.id && p.adapter().is_some())
            .context("profile unavailable")?;
        ensure!(
            (v["model"].is_string() || v["model"].is_null())
                && v["effort"].is_string()
                && v["serviceTier"].is_string(),
            "invalid model settings"
        );
        let mut next = Choice::parse(opt, profile, v)?;
        let mut all = self.0.lock().unwrap();
        let task = all.get_mut(id).context("unknown session")?;
        let s = &mut task.session;
        ensure!(
            s.parent.is_none() && s.profile == profile.id,
            "profile mismatch"
        );
        next.rev = s.choice_rev();
        // A lost reply can be retried. A stale writer must not revert a newer
        // selection, even if it reconnects after being offline for a long time.
        if s.choice.as_ref() == Some(&next) {
            return Ok(json!({"choice":next}));
        }
        if base != next.rev {
            return Ok(json!({"choice":s.choice,"conflict":true}));
        }
        next.rev += 1;
        let wait = task.limit.take();
        if wait.is_some() {
            s.rev += 1;
        }
        let old = s.choice.replace(next);
        if let Err(e) = self.write_checkpoint(task) {
            task.session.choice = old;
            if wait.is_some() {
                task.session.rev -= 1;
                task.limit = wait;
            }
            return Err(e);
        }
        Ok(json!({"choice":task.session.choice}))
    }
}
