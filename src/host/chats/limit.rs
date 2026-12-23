//! A paused request belongs to one failed root turn. The Mac that owns it
//! can issue one new continuation, never replay the original payload.
mod clock;
mod detect;
use super::{assistant, claude, journal, now, Chats, Profile, Task, Turn};
use crate::host::{alerts::stamp, Host};
use anyhow::{ensure, Context, Result};
pub(in crate::host) use detect::{claude_event, codex_event, failure, time, Exhausted};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(super) const NOTICE: &str = "Лимит запросов исчерпан.";
const CONTINUE: &str = "Лимит обновился. Продолжи задачу с последней подтверждённой точки с теми же моделями. Сначала сверь действующий план и результаты. Не повторяй выполненные действия и отправки. Соблюдай прежние ограничения.";
const PREFIX: &str = "limit-";

// Only public() crosses the wire. The workflow options and local profile
// signature travel with the encrypted transcript, never with a notification.
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
pub(super) struct Pause {
    at: u64,
    reset: Option<u64>,
    selected: Option<bool>,
    profile: Option<String>,
    delegate: bool,
    automatic: bool,
    workers: Vec<String>,
    // Each exhausted window without a reset needs its own fresh reading.
    unconfirmed: BTreeMap<String, u64>,
}
fn identity(p: &Profile) -> String {
    stamp(&(&p.id, p.adapter(), &p.argv, p.codex_server()))
}

impl Pause {
    pub(super) fn from_failure(
        s: &super::Session,
        p: &Profile,
        turn: &Turn,
        error: &Exhausted,
        at: u64,
    ) -> Option<Self> {
        if s.parent.is_some() || assistant::reserved(&s.id) || turn.nonce.starts_with("job-") {
            return None;
        }
        Some(Self {
            at,
            reset: error.reset_at.filter(|&t| detect::plausible(at, t)),
            // A second denial must not cause a retry loop, even with the default on.
            selected: turn.nonce.starts_with(PREFIX).then_some(false),
            profile: Some(identity(p)),
            delegate: turn.delegate,
            automatic: turn.automatic,
            workers: turn.workers.clone(),
            ..Default::default()
        })
    }

    // Version 0.1.49 saved a typed Claude notice but no timer. Require both
    // the receipt and the final host row and never silently opt in old chats.
    pub(super) fn legacy(t: &Task) -> Option<Self> {
        let s = &t.session;
        if s.status != "error"
            || s.parent.is_some()
            || assistant::reserved(&s.id)
            || t.terminal_handoff
            || !s
                .history
                .back()
                .is_some_and(|m| m.role == "notice" && m.text == claude::LIMIT)
            || !t.receipts.back().is_some_and(|r| {
                r.status == "error" && r.result == claude::LIMIT && !r.nonce.starts_with("job-")
            })
        {
            return None;
        }
        Some(Self {
            at: s.updated,
            selected: Some(false),
            ..Default::default()
        })
    }

    fn enabled(&self, since: u64) -> bool {
        self.selected.unwrap_or(since != 0 && self.at >= since)
    }

    fn due(&self, at: u64) -> bool {
        self.deadline()
            .is_some_and(|t| t <= at && at - t <= detect::DAY)
    }

    fn deadline(&self) -> Option<u64> {
        self.reset.filter(|_| self.unconfirmed.is_empty())
    }

    fn public(&self) -> Value {
        json!({"at":self.at,"resetAt":self.deadline(),"selected":self.selected})
    }
}

impl Task {
    pub(super) fn public_session(&self) -> Value {
        let mut row = json!(self.session);
        if let Some(wait) = &self.limit {
            row["limitPause"] = wait.public();
        }
        row
    }

    fn idle_for_limit(&self) -> bool {
        let s = &self.session;
        !self.running
            && self.queue.is_empty()
            && s.status == "error"
            && s.parent.is_none()
            && !assistant::reserved(&s.id)
            && self.pending.is_none()
            && !self.terminal_handoff
            && s.permission.is_none()
            && s.terminal
                .as_ref()
                .is_none_or(|o| !matches!(o.status, "offered" | "running"))
    }

    fn request(&self) -> Option<Value> {
        let s = &self.session;
        let pause = self.limit.as_ref()?;
        let delegate = if pause.automatic {
            json!("auto")
        } else {
            json!(pause.delegate)
        };
        Some(json!({
            "id":s.id,"profile":s.profile,"cwd":s.cwd,"ifLimitRev":s.rev,"choiceRev":s.choice_rev(),
            "nonce":format!("{PREFIX}{}",self.turn_event()),"text":CONTINUE,
            "model":s.model,"permissionMode":s.permission_mode,"plan":s.plan,
            "effort":s.effort,"serviceTier":s.service_tier,"workers":pause.workers,"delegate":delegate
        }))
    }
}

impl Chats {
    fn save_limit(&self, t: &mut Task, next: Option<Pause>) -> Result<()> {
        let old = std::mem::replace(&mut t.limit, next);
        t.session.rev += 1;
        if let Err(e) = self.write_checkpoint(t) {
            t.session.rev -= 1;
            t.limit = old;
            return Err(e);
        }
        Ok(())
    }

    // Persist consumption under the same lock as turn admission. A crash
    // before acknowledgement must never submit a second automatic turn.
    pub(super) fn clear_limit(&self, t: &mut Task) -> Result<()> {
        if t.limit.is_some() {
            self.save_limit(t, None)?;
        }
        Ok(())
    }

    pub(in crate::host) fn set_limit(&self, req: &Value) -> Result<Value> {
        let id = req["id"].as_str().context("missing chat")?;
        let enabled = req["enabled"].as_bool().context("missing limit choice")?;
        let mut all = self.0.lock().unwrap();
        let t = all.get_mut(id).context("no session")?;
        ensure!(
            t.idle_for_limit() && req["rev"] == t.session.rev,
            "Пауза уже изменилась. Обнови чат"
        );
        let mut pause = t.limit.clone().context("no limit pause")?;
        ensure!(
            !enabled
                || pause
                    .deadline()
                    .is_none_or(|end| now().saturating_sub(end) <= detect::DAY),
            "Срок продолжения истёк"
        );
        pause.selected = Some(enabled);
        self.save_limit(t, Some(pause))?;
        Ok(json!({"rev":t.session.rev,"limitPause":t.limit.as_ref().map(Pause::public)}))
    }

    pub(super) fn check_limit(
        &self,
        all: &BTreeMap<String, Task>,
        req: &Value,
        profile: &Profile,
        turn: &Turn,
        since: u64,
    ) -> Result<()> {
        if let Some(rev) = req.get("ifLimitRev") {
            let id = req["id"].as_str().context("missing session")?;
            let t = all.get(id).context("missing session")?;
            let pause = t.limit.as_ref().context("cancelled limit continuation")?;
            ensure!(
                t.idle_for_limit()
                    && *rev == t.session.rev
                    && pause.enabled(since)
                    && pause.due(now())
                    && pause
                        .profile
                        .as_ref()
                        .is_none_or(|key| *key == identity(profile))
                    && t.session.profile == profile.id
                    && t.session.model == turn.model
                    && !all
                        .values()
                        .any(|child| child.running && child.session.parent.as_deref() == Some(id)),
                "stale limit continuation"
            );
        }
        Ok(())
    }
}

// Resolve the same account that produced the failure. In particular a
// separate login must never inherit the first account's reset deadline.
fn report<'a>(
    usage: &'a Value,
    p: &Profile,
    profiles: &[Profile],
    model: Option<&str>,
) -> Option<&'a Value> {
    let rows = usage["reports"].as_array()?;
    let key = match p.adapter()? {
        "claude" => crate::host::usage::claude::id(p, profiles),
        "codex" if p.argv.iter().any(|a| a.starts_with("CODEX_HOME=")) => p.id.clone(),
        "codex" if p.argv == ["codex"] => "codex".into(),
        // A Kimi CLI login is independent of the accounts in 'omp usage'.
        // A custom wrapper may likewise use different credentials.
        "codex" | "kimi" => p.id.clone(),
        "omp" => {
            let family = model?.split('/').next()?;
            let provider = match family {
                "anthropic" | "claude" => "Claude",
                "kimi" | "kimi-code" => "Kimi",
                "openai-codex" | "codex" => "Codex",
                "zai" | "zai-coding-plan" | "glm" => "GLM",
                "deepseek" | "deepseek-api" => "DeepSeek",
                _ => return None,
            };
            let mut matching = rows.iter().filter(|r| {
                r["provider"] == provider
                    && r["id"].as_str().is_some_and(|id| id.starts_with("omp-"))
            });
            if let Some(slot) =
                p.id.strip_prefix("omp-claude-")
                    .filter(|_| provider == "Claude")
            {
                return matching.find(|r| r["account"] == slot);
            }
            if p.argv != ["omp"] && p.id != "omp-zai" {
                return matching.find(|r| r["id"] == p.id);
            }
            let first = matching.next()?;
            return matching.next().is_none().then_some(first);
        }
        _ => return None,
    };
    rows.iter().find(|r| r["id"] == key)
}

impl Pause {
    // A cached positive balance or an unrelated window is not a reset.
    // Accept a deadline, or a fresh positive reading of the same exhausted
    // window if the provider never supplied a time.
    fn observe(&mut self, report: &Value, at: u64) {
        let Some(sample) = report["at"]
            .as_u64()
            .filter(|&t| t <= at && at - t <= 3_600_000)
        else {
            return;
        };
        let Some(windows) = report["windows"].as_array() else {
            return;
        };
        for w in windows {
            let Some(remaining) = w["remaining"].as_f64() else {
                continue;
            };
            let key = format!("{}:{}", w["kind"], w["hours"]);
            if remaining > 0. {
                if sample > self.at
                    && self
                        .unconfirmed
                        .get(&key)
                        .is_some_and(|&seen| sample > seen)
                {
                    self.unconfirmed.remove(&key);
                    self.reset = self.reset.max(Some(sample));
                }
                continue;
            }
            if let Some(t) = w["reset"].as_u64() {
                if detect::plausible(self.at, t) {
                    self.reset = self.reset.max(Some(t));
                    if self
                        .unconfirmed
                        .get(&key)
                        .is_some_and(|&seen| sample >= seen)
                    {
                        self.unconfirmed.remove(&key);
                    }
                }
            } else if sample >= self.at.saturating_sub(300_000) {
                if let Some(seen) = self.unconfirmed.get_mut(&key) {
                    *seen = (*seen).max(sample);
                } else if self.unconfirmed.len() < 32 {
                    self.unconfirmed.insert(key, sample);
                }
            }
        }
    }
}

impl Host {
    // Reuse the host's maintenance heartbeat. This works when all clients are
    // disconnected and holds no provider process or active slot while waiting.
    pub(in crate::host) fn poll_limits(&self) {
        let Ok(maintenance) = self.maintenance.try_read() else {
            return;
        };
        if *maintenance
            || !self
                .chats
                .0
                .lock()
                .unwrap()
                .values()
                .any(|t| t.limit.is_some())
        {
            return;
        }
        let Ok(prefs) = self.snapshots.preferences(&self.options) else {
            return;
        };
        let at = now();
        let since = prefs.limit_continue_since;
        let ids = self
            .chats
            .0
            .lock()
            .unwrap()
            .values()
            .filter(|t| t.idle_for_limit() && t.limit.as_ref().is_some_and(|w| w.enabled(since)))
            .map(|t| t.session.id.clone())
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return;
        }
        let Ok(opt) = prefs.options(&self.options) else {
            return;
        };
        let usage = self
            .quotas
            .read(&opt.state, opt.quotas, false, &opt.profiles);
        for id in ids {
            let req = {
                let mut all = self.chats.0.lock().unwrap();
                let Some(t) = all.get_mut(&id) else { continue };
                let Some(mut wait) = t.limit.clone() else {
                    continue;
                };
                if !t.idle_for_limit() || !wait.enabled(since) {
                    continue;
                }
                let Some(p) = opt.profiles.iter().find(|p| p.id == t.session.profile) else {
                    wait.selected = Some(false);
                    let _ = self.chats.save_limit(t, Some(wait));
                    continue;
                };
                // A legacy pause has no signature until the user opts in.
                wait.profile.get_or_insert_with(|| identity(p));
                if let Some(row) = report(&usage, p, &opt.profiles, t.session.model.as_deref()) {
                    wait.observe(row, at);
                }
                if wait
                    .deadline()
                    .is_some_and(|end| at.saturating_sub(end) > detect::DAY)
                    || wait.profile.as_ref().is_some_and(|old| *old != identity(p))
                {
                    wait.selected = Some(false);
                }
                let ready = wait.due(at) && wait.enabled(since);
                if Some(&wait) != t.limit.as_ref() && self.chats.save_limit(t, Some(wait)).is_err()
                {
                    continue;
                }
                if !ready
                    || super::worker_slots(&all, super::agent_capacity()) == 0
                    || all
                        .values()
                        .any(|c| c.running && c.session.parent.as_deref() == Some(&id))
                {
                    continue;
                }
                let Some(req) = all[&id].request() else {
                    continue;
                };
                req
            };
            let Ok(_guard) = self.checkout.switching.try_lock() else {
                continue;
            };
            let Ok(runs) = journal::load(&self.options.state) else {
                continue;
            };
            if runs.iter().any(|r| r.id == id && r.question_rev.is_some()) {
                continue;
            }
            // The admission path revalidates the turn, global choice and
            // profile while holding the chat map lock. No command is retried
            // on a lost response, a changed model or a failed checkpoint.
            if self.chats.submit(&self.options, &req, None, None).is_err() {
                let _ = self
                    .chats
                    .set_limit(&json!({"id":id,"rev":req["ifLimitRev"],"enabled":false}));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const START: u64 = 1_900_000_000_000;

    fn pause() -> Pause {
        Pause {
            at: START,
            ..Default::default()
        }
    }

    fn profile(id: &str, driver: &str, argv: Value) -> Profile {
        serde_json::from_value(json!({"id":id,"label":"A","tools":driver,"argv":argv})).unwrap()
    }

    #[test]
    fn old_pauses_expire_and_manual_override_wins() {
        let mut p = pause();
        assert!(!p.enabled(0));
        assert!(!p.enabled(START + 1));
        assert!(p.enabled(START - 1));
        p.selected = Some(false);
        assert!(!p.enabled(START - 1));
        p.selected = Some(true);
        assert!(p.enabled(0));
        assert!(!p.due(START + 1));
        p.reset = Some(START + 10);
        assert!(!p.due(START + 9));
        assert!(p.due(START + 10));
        assert!(!p.due(START + 11 + detect::DAY));
    }

    #[test]
    fn wait_for_every_exhausted_window_and_ignore_old_or_unrelated_balances() {
        let mut p = pause();
        p.observe(
            &json!({"at":START,"windows":[
                {"hours":5,"remaining":0,"reset":START+5},
                {"hours":168,"remaining":0,"reset":START+10},
                {"hours":720,"remaining":42,"reset":START+1000}
            ]}),
            START,
        );
        assert_eq!(p.deadline(), Some(START + 10));
        let reading = |delta, hours, remaining| {
            json!({"at": START+delta, "windows":[
                {"kind":"code","hours":hours,"remaining":remaining}
            ]})
        };
        p.observe(&reading(1u64, 5, 0), START + 1);
        p.observe(&reading(6, 5, 0), START + 6);
        p.observe(&reading(2, 5, 55), START + 6);
        p.observe(&reading(7, 168, 12), START + 7);
        p.observe(&reading(20, 5, 20), START + 10);
        assert_eq!(p.deadline(), None);
        assert!(!p.due(START + 10));
        p.observe(&reading(12, 5, 2), START + 12);
        assert_eq!(p.deadline(), Some(START + 12));
        assert!(p.due(START + 12));
        assert_eq!(
            p.public(),
            json!({"at":START,"resetAt":START+12,"selected":null})
        );
    }

    #[test]
    fn never_use_another_account_or_ambiguous_usage() {
        let usage = json!({"reports":[
            {"id":"codex","provider":"Codex"},
            {"id":"second","provider":"Codex"},
            {"id":"omp-anthropic-1","provider":"Claude","account":"1"},
            {"id":"omp-anthropic-2","provider":"Claude","account":"2"},
            {"id":"omp-kimi-code-1","provider":"Kimi","account":"1"}
        ]});
        let native = profile("main", "codex", json!(["codex"]));
        let separate = profile(
            "second",
            "codex",
            json!(["/usr/bin/env", "CODEX_HOME=/two", "codex"]),
        );
        let missing = profile(
            "third",
            "codex",
            json!(["/usr/bin/env", "CODEX_HOME=/three", "codex"]),
        );
        let omp = profile("omp", "omp", json!(["omp"]));
        let slot = profile("omp-claude-2", "omp", json!(["second-wrapper"]));
        let kimi = profile("kimi", "kimi", json!(["kimi"]));
        assert_eq!(report(&usage, &native, &[], None).unwrap()["id"], "codex");
        assert_eq!(
            report(&usage, &separate, &[], None).unwrap()["id"],
            "second"
        );
        assert_ne!(
            identity(&separate),
            identity(&profile("second", "codex", json!(["codex"])))
        );
        assert!(report(&usage, &missing, &[], None).is_none());
        assert!(report(&usage, &omp, &[], Some("anthropic/opus")).is_none());
        assert_eq!(
            report(&usage, &slot, &[], Some("anthropic/opus")).unwrap()["account"],
            "2"
        );
        assert!(report(&usage, &kimi, &[], None).is_none());
        assert_eq!(
            report(&usage, &omp, &[], Some("kimi-code/kimi")).unwrap()["id"],
            "omp-kimi-code-1"
        );
    }

    #[test]
    fn explicit_terminal_limits_only() {
        let end = now() + 50_000;
        for v in [
            json!({"code":"429","data":{"error":{"reset_at":end}}}),
            json!({"codexErrorInfo":"usageLimitExceeded","resetsAt":end}),
            json!({"message":"Исчерпан лимит запросов","resetAt":end}),
        ] {
            assert_eq!(failure(&v).unwrap().reset_at, Some(end));
        }
        for v in [
            json!({"code":429,"data":{"status":"403"}}),
            json!({"message":"rate_limit","error":{"type":"insufficient_quota"}}),
            json!({"code":429,"message":"context length exceeded"}),
            json!({"message":"disk quota exceeded"}),
            json!({"code":429,"codexErrorInfo":"cyberPolicy"}),
            json!({"message":"authentication required","status":429}),
            json!({"message":"billing","data":{"error":{"type":"rate_limit"}}}),
            json!({"private":{"status":429,"message":"usage limit reached"}}),
        ] {
            assert!(failure(&v).is_none());
        }
        assert_eq!(
            claude_event(&json!({"rate_limit_info":{"status":"allowed_warning","resetsAt":end}})),
            None
        );
        assert_eq!(
            claude_event(&json!({"rate_limit_info":{"status":"rejected","resetsAt":end}})),
            Some(end)
        );
        assert_eq!(
            codex_event(
                &json!({"primary":{"usedPercent":100,"resetsAt":end},"secondary":{"usedPercent":100,"resetsAt":end+100}})
            ),
            Some(end + 100)
        );
    }
}
