//! Host receipts live on the same Run as model reports and use its write lock,
//! revision, archive, cancellation boundary and step IDs. No command bodies,
//! prompts, arguments, assistant messages or provider session IDs are stored.
use super::{commit, deleted, load, lock, pages, plan, Run};
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;
use std::sync::Mutex;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(in crate::host) struct Execution {
    pub(super) recent: Vec<Operation>,
    pub(super) at: u64,
    pub(super) state: String,
    pub(super) turn: String,
    pub(super) failed_delivery: bool,
    pub(super) scope_changed: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Operation {
    id: String,
    kind: String,
    status: String,
    started: u64,
    at: u64,
    #[serde(skip_serializing_if = "String::is_empty")]
    ticket: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    child: String,
}

pub(super) fn digest(value: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(value)[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Default)]
struct Buffer {
    first: Vec<Operation>,
    seen: std::collections::BTreeSet<String>,
    observed: bool,
}

// A short answer and a status lookup do not open a plan. Buffer the first
// operation until there's evidence of multi-step work. On an existing plan
// every operation is eligible, including the first.
#[derive(Default)]
pub(in crate::host) struct Observer {
    turn: String,
    since: u64,
    step: String,
    paused: Option<u64>,
    enabled: bool,
    compound: bool,
    ru: bool,
    buffer: Mutex<Buffer>,
}

impl Observer {
    pub(in crate::host) fn new(nonce: &str, text: &str, paused: Option<u64>, start: u64) -> Self {
        let v = text.to_lowercase();
        let ru = v.chars().any(|c| ('а'..='я').contains(&c) || c == 'ё');
        Self {
            turn: digest(nonce.as_bytes()),
            since: start,
            paused,
            ru,
            enabled: !crate::host::skills::quick(text) && !crate::host::skills::cancel(text),
            compound: [
                " и проверь",
                " и протестируй",
                " и собери",
                " затем ",
                " потом ",
                " and verify",
                " and test",
                " then ",
                " and build",
            ]
            .iter()
            .any(|s| v.contains(s)),
            ..Default::default()
        }
    }

    pub(in crate::host) fn started(&self, id: &str, kind: &str) -> bool {
        let opid = digest(format!("{}:{kind}:{id}", self.turn).as_bytes());
        self.buffer
            .lock()
            .unwrap()
            .seen
            .contains(&format!("{opid}:running"))
    }
    pub(in crate::host) fn record(
        &self,
        dir: &Path,
        key: &str,
        id: &str,
        kind: &str,
        status: &str,
    ) {
        if let Err(e) = self.write(dir, key, id, kind, status, "") {
            eprintln!("Riff progress event not saved: {e}");
        }
    }

    fn write(
        &self,
        dir: &Path,
        key: &str,
        id: &str,
        kind: &str,
        status: &str,
        child: &str,
    ) -> Result<()> {
        if !self.enabled || id.is_empty() || id.len() > 256 || !super::id(key) {
            return Ok(());
        }
        let mut b = self.buffer.lock().unwrap();
        let now = crate::host::usage::now();
        let opid = digest(format!("{}:{kind}:{id}", self.turn).as_bytes());
        let event_key = format!("{opid}:{status}");
        if b.seen.contains(&event_key) {
            return Ok(());
        }
        let signal = Operation {
            id: opid,
            kind: kind.into(),
            status: status.into(),
            started: now,
            at: now,
            child: child.into(),
            ticket: self.step.clone(),
        };
        let _guard = lock(dir)?;
        if deleted(dir, key)? {
            return Ok(());
        }
        let mut runs = load(dir)?;
        let existing = runs.iter().position(|r| r.id == key);
        let active = existing.filter(|&i| runs[i].status == "working");
        let boundary = matches!(kind, "turn" | "scope");
        if boundary && !b.observed && kind != "scope" && active.is_none() {
            return Ok(());
        }
        if active.is_none() {
            if boundary || existing.is_some_and(|i| runs[i].updated >= self.since) {
                return Ok(());
            }
            if !self.compound && kind != "worker" && b.first.iter().all(|p| p.id == signal.id) {
                if b.first.len() < 3 {
                    b.first.push(signal);
                    b.seen.insert(event_key);
                }
                return Ok(());
            }
        }
        let mut old = None;
        let index = match active {
            Some(i) => i,
            None => {
                old = existing.map(|i| runs.remove(i));
                let at = b.first.first().map_or(now, |s| s.started);
                runs.insert(0, provisional(key, at, old.as_ref(), self.ru));
                0
            }
        };
        let r = &mut runs[index];
        // Never revive an ended turn on a late child result. The launch owns
        // the nonce. A subsequent turn can bind only its own new operations.
        if kind == "turn"
            && !b.observed
            && !r
                .host_progress
                .as_ref()
                .is_some_and(|x| x.turn == self.turn)
        {
            return Ok(());
        }
        let mut exec = r.host_progress.take().unwrap_or_default();
        let child_reply = !child.is_empty() && status != "running";
        if child_reply {
            // A late worker result is a receipt only. Never reactivate its
            // parent, nor bind an old worker to a replacement plan.
            if !exec
                .recent
                .iter()
                .any(|op| op.child == child && op.status == "running")
            {
                return Ok(());
            }
            if apply(r, &mut exec, &signal) {
                exec.at = now;
                r.events.push(json!({"type":"activity.add","at":now,"id":format!("H{}-worker",r.rev),"operation":signal.id,
                    "text":label(&signal,self.ru),"host":true}));
                r.host_progress = Some(exec);
                r.updated = now;
                r.rev += 1;
                return save(dir, key, &mut runs, old);
            }
            return Ok(());
        }
        if exec.turn == self.turn
            && matches!(exec.state.as_str(), "cancelled" | "ended" | "interrupted")
        {
            return Ok(());
        }
        if exec.turn != self.turn {
            if boundary && kind != "scope" {
                return Ok(());
            }
            for p in &mut exec.recent {
                if p.status == "running" && p.child.is_empty() {
                    p.status = "unknown".into();
                }
            }
            if let Some(at) = r.clock_end(self.paused).filter(|at| *at < now) {
                plan::resume(r, at, now);
            }
            exec.turn = self.turn.clone();
        }
        let mut changed = false;
        for s in b.first.iter().chain([&signal]) {
            if kind == "turn" {
                exec.state = status.into();
                for op in &mut exec.recent {
                    if op.status == "running" && op.child.is_empty() {
                        op.status = "unknown".into();
                    }
                }
            } else if kind == "scope" {
                exec.scope_changed = true;
                exec.state = "active".into();
            } else {
                if !apply(r, &mut exec, s) {
                    continue;
                }
                exec.state = "active".into();
            }
            changed = true;
            exec.at = s.at;
            let source = exec.recent.iter().find(|p| p.id == s.id);
            let mut line = json!({"type":"activity.add","at":s.at,"id":format!("H{}-{}",r.rev,r.events.len()),
                "text":label(s,self.ru),"operation":s.id,"host":true});
            if let Some(op) = source.filter(|v| !v.ticket.is_empty()) {
                line["ticket"] = json!(op.ticket)
            }
            r.events.push(line);
        }
        if !changed {
            return Ok(());
        }
        r.host_progress = Some(exec);
        r.updated = now;
        r.rev += 1;
        save(dir, key, &mut runs, old)?;
        b.first.clear();
        b.observed = true;
        if b.seen.len() < 4096 {
            b.seen.insert(event_key);
        }
        Ok(())
    }
}

fn save(dir: &Path, key: &str, runs: &mut [Run], old: Option<Run>) -> Result<()> {
    let (data, _) = pages::prepare(dir, runs)?;
    commit(dir, &data, old)?;
    let rev = runs.iter().find(|r| r.id == key).unwrap().rev;
    ensure!(
        load(dir)?.iter().any(|r| r.id == key && r.rev == rev),
        "journal revision mismatch"
    );
    Ok(())
}

fn label(s: &Operation, ru: bool) -> String {
    let (en, local) = match s.kind.as_str() {
        "worker" => ("Worker", "Субагент"),
        "command" => ("Command", "Команда"),
        "file" => ("File operation", "Работа с файлами"),
        "scope" => {
            return if ru {
                "Уточнение доставлено. Нужна сверка плана"
            } else {
                "Follow-up delivered. Check affected steps"
            }
            .into()
        }
        "turn" => {
            return match (s.status.as_str(), ru) {
                ("cancelled", true) => "Остановлено. Проверьте незавершённые операции",
                ("cancelled", false) => "Stopped. Reconcile outstanding operations",
                ("interrupted", true) => "Ход прерван. Результат не подтверждён",
                ("interrupted", false) => "Turn interrupted. Outcome unconfirmed",
                (_, true) => "Ответ получен. Итог задачи ещё не подтверждён",
                (_, false) => "Turn ended. Task outcome not confirmed",
            }
            .into()
        }
        _ => ("Tool", "Инструмент"),
    };
    let (a, b) = match s.status.as_str() {
        "running" => ("started", "запуск"),
        "returned" => (
            "returned, pending verification",
            "ответ получен, нужна проверка",
        ),
        "failed" => ("error", "ошибка"),
        "cancelled" => ("cancelled", "остановлено"),
        _ => ("outcome unknown", "результат неизвестен"),
    };
    if ru {
        format!("{local} · {b}")
    } else {
        format!("{en} · {a}")
    }
}

fn provisional(key: &str, at: u64, old: Option<&Run>, ru: bool) -> Run {
    let mut r = Run {
        id: key.into(),
        status: "working".into(),
        started: at,
        updated: at,
        title: if ru {
            "Выполнение задачи"
        } else {
            "Task in progress"
        }
        .into(),
        rev: old.map_or(0, |p| p.rev),
        qid: old.map_or(0, Run::last_qid),
        results: old.map_or(0, |p| p.results),
        carried: old.map_or(0, |p| p.results),
        write_receipts: old.map(|r| r.write_receipts.clone()).unwrap_or_default(),
        total: 2,
        detailed: true,
        host_fallback: true,
        ..Default::default()
    };
    r.events.push(json!({"type":"run.start","at":at,"title":r.title,"itemLabel":if ru {"Шаг"} else {"Step"},"estimates":"explicit","provisional":true}));
    if let Some(prior) = old {
        for e in prior
            .events
            .iter()
            .filter(|e| e["type"] == "deliverable.add")
        {
            let mut saved = e.clone();
            saved["present"] = json!(false);
            r.events.push(saved);
        }
    }
    // Never invent an ETA or percentage. These are observations awaiting
    // the agent's semantic plan, not completed tasks.
    for (id, title, status) in [
        (
            "T01",
            if ru {
                "Действия агента"
            } else {
                "Agent operations"
            },
            "working",
        ),
        (
            "T02",
            if ru {
                "Проверка результата"
            } else {
                "Verify the result"
            },
            "not_started",
        ),
    ] {
        r.events.push(json!({"type":"ticket.add","id":id,"title":title,"at":at,"status":status,"explicit":true}));
    }
    r
}

fn apply(r: &Run, exec: &mut Execution, op: &Operation) -> bool {
    if let Some(p) = exec.recent.iter_mut().find(|p| p.id == op.id) {
        if p.status != "running" || p.status == op.status {
            return false;
        }
        p.status = op.status.clone();
        p.at = op.at;
        return true;
    }
    let mut s = op.clone();
    if s.ticket.is_empty() {
        if s.kind != "worker" || r.host_fallback {
            s.ticket = plan::single_active(r).unwrap_or_default();
        }
    } else if !plan::assignable(r, &s.ticket) {
        s.ticket.clear();
    }
    if exec.recent.len() >= 64 {
        let Some(i) = exec.recent.iter().position(|x| x.status != "running") else {
            return false;
        };
        exec.recent.remove(i);
    }
    exec.recent.push(s);
    true
}

impl Run {
    pub(super) fn check_outstanding(&self) -> Result<()> {
        if let Some(exec) = &self.host_progress {
            ensure!(!exec.recent.iter().any(|p|p.status=="running"),"An operation is still running. Check progress_read and worker_read before finishing");
            ensure!(!exec.failed_delivery,"A file could not be delivered. Verify its destination and attach the corrected file");
        }
        Ok(())
    }
}

pub(in crate::host) fn worker(
    dir: &Path,
    key: &str,
    parent_turn: &str,
    child: &str,
    step: &str,
    status: &str,
    start: u64,
) {
    let observer = Observer {
        step: step.to_owned(),
        ..Observer::new(parent_turn, "Субагент", None, start)
    };
    if let Err(e) = observer.write(dir, key, child, "worker", status, child) {
        eprintln!("Riff worker progress unavailable: {e}");
    }
}

// Called only by the exclusive vault owner after chat recovery. Reconcile
// all active receipts in one transaction. Preserve the last confirmed time
// and questions. A restart is not new work, a success, or a retry.
pub(in crate::host) fn recover(dir: &Path) -> Result<()> {
    let _guard = lock(dir)?;
    let mut runs = load(dir)?;
    let mut changed = false;
    for r in runs.iter_mut().filter(|r| r.status == "working") {
        let Some(exec) = r.host_progress.as_mut() else {
            continue;
        };
        if exec.state != "active" && !exec.recent.iter().any(|op| op.status == "running") {
            continue;
        }
        for op in &mut exec.recent {
            if op.status == "running" {
                op.status = "unknown".into();
            }
        }
        if exec.state != "cancelled" {
            exec.state = "interrupted".into();
        }
        r.rev += 1;
        r.events.push(json!({"type":"activity.add","at":crate::host::usage::now(),"id":format!("H{}-restore",r.rev),
            "text":if r.title.chars().any(|c|('А'..='я').contains(&c)){"После перезапуска результат операций неизвестен"}else{"Operation outcome unknown after restart"},
            "host":true}));
        changed = true;
    }
    if changed {
        let (data, _) = pages::prepare(dir, &mut runs)?;
        commit(dir, &data, None)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::journal::{change, current_view};
    const KEY: &str = "chat-automatic";
    fn read(path: &Path) -> Result<Run> {
        Ok(load(path)?.remove(0))
    }
    #[test]
    fn one_plan_on_retries_and_no_plan_for_a_lookup() -> Result<()> {
        let home = tempfile::tempdir()?;
        let path = home.path();
        for prompt in ["what is Rust?", "ну что?", "отмени", "hello"] {
            let quiet = Observer::new("lookup", prompt, None, 1);
            quiet.record(path, KEY, "one", "command", "running");
            quiet.record(path, KEY, "two", "command", "running");
            assert!(load(path)?.is_empty());
        }
        let observer = Observer::new("original", "edit the layout", None, 1);
        observer.record(path, KEY, "1", "command", "running");
        observer.record(path, KEY, "1", "command", "returned");
        assert!(load(path)?.is_empty());
        observer.record(path, KEY, "2", "file", "running");
        observer.record(path, KEY, "2", "file", "running");
        let run = read(path)?;
        assert_eq!(run.rev, 1);
        assert!(run.host_fallback && run.check_outstanding().is_err());
        assert_eq!(run.host_progress.as_ref().unwrap().recent.len(), 2);
        observer.record(path, KEY, "2", "file", "returned");
        let rerun = Observer::new("original", "edit the layout", None, 1);
        rerun.record(path, KEY, "1", "command", "running");
        rerun.record(path, KEY, "2", "file", "returned");
        let run = read(path)?;
        assert_eq!(run.rev, 2);
        assert_eq!(run.step, 0);
        let v = current_view(&run, run.updated + 600_000, None);
        assert!(v["plan"][0]["minutes"].is_null());
        assert!(v["plan"][0]["progress"].is_null());
        let data = json!({"title":"Delivery","total":1,"minutes":[6],"steps":["Open copy"],
            "eventId":"retry","expectedRev":2});
        let saved = change(path, KEY, "progress_start", &data)?;
        let replay = change(path, KEY, "progress_start", &data)?;
        assert_eq!(saved["rev"], 3);
        assert_eq!(saved["rev"], replay["rev"]);
        assert_eq!(replay["plan"].as_array().unwrap().len(), 1);
        assert_eq!(replay["plan"][0]["title"], "Open copy");
        assert_eq!(replay["plan"][0]["minutes"], 6);
        assert!(replay.get("writeReceipts").is_none());
        assert!(change(path, KEY, "progress_finish", &json!({"note":"done"})).is_err());
        Ok(())
    }

    #[test]
    fn crash_reconciles_every_running_receipt_once_preserving_question() -> Result<()> {
        let home = tempfile::tempdir()?;
        let path = home.path();
        let observer = Observer::new("old", "build and test", None, 1);
        observer.record(path, KEY, "a", "command", "running");
        worker(path, KEY, "old", "chat-child", "T01", "running", 1);
        let q = json!({"eventId":"question","question":"Which target?","options":["A","B"]});
        let before = change(path, KEY, "progress_question", &q)?;
        assert_eq!(
            before["rev"],
            change(path, KEY, "progress_question", &q)?["rev"]
        );
        recover(path)?;
        recover(path)?;
        let run = read(path)?;
        let exec = run.host_progress.as_ref().unwrap();
        assert_eq!(run.rev, before["rev"].as_u64().unwrap() + 1);
        assert!(run.question_rev.is_some());
        assert_eq!(exec.state, "interrupted");
        assert!(exec.recent.iter().all(|op| op.status == "unknown"));
        run.check_outstanding()?;
        worker(path, KEY, "old", "chat-child", "T01", "returned", 1);
        assert_eq!(read(path)?.rev, run.rev);
        let next = Observer::new("new", "continue", None, 1);
        next.record(path, KEY, "a", "command", "running");
        let next = read(path)?;
        let exec = next.host_progress.as_ref().unwrap();
        assert_eq!(exec.state, "active");
        assert_eq!(exec.recent.len(), 3);
        assert_eq!(next.question_rev, run.question_rev);
        Ok(())
    }

    #[test]
    fn cancellation_keeps_only_the_late_worker_receipt() -> Result<()> {
        let home = tempfile::tempdir()?;
        let dir = home.path();
        let root = Observer::new("parent", "fix and test", None, 1);
        root.record(dir, KEY, "c", "command", "running");
        worker(dir, KEY, "parent", "chat-child", "T01", "running", 1);
        root.record(dir, KEY, "boundary", "turn", "cancelled");
        root.record(dir, KEY, "c", "command", "returned");
        worker(dir, KEY, "parent", "chat-child", "T01", "returned", 1);
        let r = read(dir)?;
        let progress = r.host_progress.unwrap();
        assert_eq!(progress.state, "cancelled");
        assert_eq!(progress.recent[0].status, "unknown");
        assert_eq!(progress.recent[1].status, "returned");
        assert_eq!(r.step, 0);
        assert_eq!(r.rev, 4);
        Ok(())
    }
}
