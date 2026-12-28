//! Atomic host journal shared by the preview daemon and stdio MCP.
pub(super) mod observe;
pub(super) mod pages;
mod plan;
mod replies;

use anyhow::{bail, ensure, Context, Result};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{BufRead, Write};
use std::path::Path;

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
pub struct Run {
    pub started: u64,
    pub updated: u64,
    pub asked: u64,
    pub qid: u64,
    // Progress reports and attachments can advance rev while the user is
    // reading this question. Only revisions from its own lifetime may reply.
    #[serde(rename = "questionRev", skip_serializing_if = "Option::is_none")]
    pub question_rev: Option<u64>,
    pub results: u64,
    pub carried: u64,
    pub detailed: bool,
    #[serde(rename = "hostFallback", skip_serializing_if = "std::ops::Not::not")]
    pub(super) host_fallback: bool,
    #[serde(rename = "hostProgress", skip_serializing_if = "Option::is_none")]
    pub(super) host_progress: Option<observe::Execution>,
    #[serde(rename = "writeReceipts", skip_serializing_if = "Vec::is_empty")]
    pub(super) write_receipts: Vec<(String, String)>,
    pub events: Vec<Value>,
    pub id: String,
    pub title: String,
    pub status: String,
    pub note: String,
    pub step: u64,
    pub total: u64,
    pub rev: u64,
    pub question: String,
    pub options: Vec<String>,
    pub answer: String,
    pub view: String,
}

impl Run {
    // Restoration advances the live clock, but is not a semantic update.
    pub(super) fn last_report_at(&self) -> u64 {
        if self.host_fallback {
            return 0;
        }
        self.events
            .iter()
            .rev()
            .find(|e| {
                e["betweenTurns"] != true
                    && e["host"] != true
                    && matches!(
                        e["type"].as_str(),
                        Some("ticker.set" | "ticket.add" | "ticket.update")
                    )
            })
            .and_then(|e| e["at"].as_u64())
            .unwrap_or(self.started)
    }

    // An answer or file upload during a pause cannot restart a step clock.
    pub(super) fn last_work_at(&self) -> u64 {
        self.events
            .iter()
            .rev()
            .find_map(|e| {
                matches!(
                    e["type"].as_str(),
                    Some("ticker.set" | "ticket.add" | "ticket.update")
                )
                .then(|| e["at"].as_u64())
                .flatten()
            })
            .unwrap_or(self.started)
    }

    fn clock_end(&self, stopped: Option<u64>) -> Option<u64> {
        stopped.filter(|&at| {
            self.status == "working" && self.started <= at && self.last_work_at() <= at
        })
    }

    fn remaining_attachments(&self) -> u64 {
        64u64
            .saturating_sub(self.results.saturating_sub(self.carried))
            .min(512u64.saturating_sub(self.results))
    }
}

// Keep the first stop across follow-up turns that only inspect the plan.
// The session checkpoint owns this timestamp. Closing a turn never edits
// runs.json, an open question, or the user's history.
pub(super) fn stop_clock(dir: &Path, key: &str, prior: Option<u64>, now: u64) -> u64 {
    prior
        .and_then(|at| {
            load(dir)
                .ok()?
                .iter()
                .find(|r| r.id == key)?
                .clock_end(Some(at))
        })
        .unwrap_or(now)
        .min(now)
}

fn clock_from_host(key: &str) -> Option<u64> {
    std::env::var_os("COVE_CONTROL")?;
    super::chats::control::call(key, "progress_clock", &Value::Null)
        .ok()?
        .as_u64()
}

fn current_view(r: &Run, now: u64, stopped: Option<u64>) -> Value {
    let end = r.clock_end(stopped).filter(|at| *at <= now);
    let mut value = plan::view(r, end.unwrap_or(now));
    value.as_object_mut().unwrap().remove("writeReceipts");
    if r.host_fallback {
        value["updateGuidance"]=json!("Host receipts created a provisional plan. Refine it once in place with progress_start and realistic estimates, preserving the task, files and decisions. Reconcile results by ID before finishing.");
    }
    if let Some(at) = end {
        value["pausedAt"] = json!(at);
        value["resumeGuidance"] = json!("The previous turn stopped here. Continue this plan with progress_report. Check the actual status of each working step by id.");
    }
    value
}
// No free-form text is promoted to a higher-priority message. Restore
// bounded IDs and revision only. Descriptions remain in the journal.
pub(super) fn task_context(r: &Run, tools: bool) -> String {
    let v = plan::view(r, super::usage::now());
    let pending = v["plan"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| matches!(t["status"].as_str(), Some("working" | "blocked")))
        .take(12)
        .map(|t| format!("{} {}", t["id"], t["status"]))
        .collect::<Vec<_>>()
        .join(", ");
    format!("Riff active task rev {}. Settled {}/{}. {}. Decision pending: {}. {} current results. {} Reconcile interruptions and changed scope before retry. A status question does not resume a job.\n\n",
        r.rev, r.step,r.total,pending,r.question_rev.is_some(),r.results.saturating_sub(r.carried),
        if tools { "Read mcp__cove__progress_read and update affected IDs, including missed host events, before more work." } else {"Report observed changes and missing confirmations."})
}
pub(super) fn worker_step(dir: &Path, key: &str, step: &str) -> Result<()> {
    ensure!(load(dir)?.iter().any(|r| r.id==key && plan::assignable(r,step)),
        "stepId must identify an open step in this chat. Read progress_read before assigning a worker");
    Ok(())
}
pub fn id(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 64
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && v != "."
        && v != ".."
}
pub fn load(dir: &Path) -> Result<Vec<Run>> {
    let path = dir.join("runs.json");
    if !path.try_exists()? {
        return Ok(vec![]);
    }
    let file = File::open(path)?;
    ensure!(
        file.metadata()?.len() < pages::INDEX_LIMIT,
        "state too large"
    );
    let mut runs: Vec<Run> = serde_json::from_reader(std::io::BufReader::new(file))?;
    for r in &mut runs {
        if r.status == "waiting" {
            r.question_rev = Some(r.rev);
            r.status = "working".into();
        }
    }
    Ok(runs)
}
fn field(v: &Value, k: &str) -> Result<String> {
    let text = v[k].as_str().context("missing text")?.trim();
    ensure!(
        !text.is_empty() && text.chars().count() <= 640,
        "{k} must be 1..640 characters"
    );
    Ok(text.to_owned())
}

// Store a letter on the wire, even for an agent that supplied a label.
// Recommendations never select or answer an option for the user.
fn recommendation(value: &Value, options: &[String]) -> Result<String> {
    let text = value
        .as_str()
        .context("recommend must be an option letter or label")?
        .trim();
    if text.len() == 1 && (b'A'..b'A' + options.len() as u8).contains(&text.as_bytes()[0]) {
        return Ok(text.to_owned());
    }
    let mut matched = options.iter().enumerate().filter(|(_, s)| s.trim() == text);
    let (index, _) = matched.next().context(
        "invalid recommendation. Use the option letter, starting at A, or the exact label",
    )?;
    ensure!(
        matched.next().is_none(),
        "ambiguous recommendation. Use the option letter"
    );
    Ok(((b'A' + index as u8) as char).to_string())
}
pub(super) fn lock(dir: &Path) -> Result<File> {
    let lock = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("journal.lock"))?;
    FileExt::lock_exclusive(&lock)?;
    Ok(lock)
}

// A delayed turn (including a retry by an older phone) must not recreate
// a deleted chat. Keep only a hash of the ID, never a title or a message.
fn marker(dir: &Path, key: &str) -> std::path::PathBuf {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
    use sha2::{Digest, Sha256};
    dir.join(format!(
        ".riff-removed-{}",
        URL.encode(Sha256::digest(key.as_bytes()))
    ))
}
pub(super) fn deleted(dir: &Path, key: &str) -> Result<bool> {
    Ok(marker(dir, key).try_exists()?)
}

pub(super) fn forget_chats(dir: &Path, runs: &mut Vec<Run>, keys: &[String]) -> Result<()> {
    for key in keys {
        if !deleted(dir, key)? {
            OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(marker(dir, key))?
                .sync_all()?;
        }
    }
    let count = runs.len();
    runs.retain(|r| !keys.contains(&r.id));
    if runs.len() != count {
        let temp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&temp, &runs)?;
        temp.as_file().sync_all()?;
        temp.persist(dir.join("runs.json"))?;
    }
    // Only the journal's own flat archive, event and snapshot names. No paths
    // from attachments, agent messages or projects participate in deletion.
    let prefixes = keys
        .iter()
        .map(|k| {
            (
                format!("history-{}-{k}-", k.len()),
                format!("snapshot-{}-{k}-D", k.len()),
            )
        })
        .collect::<Vec<_>>();
    for file in dir.read_dir()? {
        let file = file?;
        let name = file.file_name();
        let Some(name) = name.to_str() else { continue };
        if keys.iter().any(|key| pages::belongs(name, key))
            || prefixes.iter().any(|(history, result)| {
                name.strip_prefix(history)
                    .and_then(|v| v.strip_suffix(".json"))
                    .or_else(|| name.strip_prefix(result))
                    .is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
            })
        {
            std::fs::remove_file(file.path())?;
        }
    }
    Ok(())
}

// A maintenance pass is safe while older clients are appending reports.
// It uses the same lock as a normal write and never advances a revision.
pub fn compact(dir: &Path) -> Result<bool> {
    let index = dir.join("runs.json");
    if !index.try_exists()? || index.metadata()?.len() < pages::ROTATE as u64 {
        return Ok(false);
    }
    let _guard = lock(dir)?;
    let mut runs = load(dir)?;
    let (data, changed) = pages::prepare(dir, &mut runs)?;
    if changed {
        commit(dir, &data, None)?;
    }
    Ok(changed)
}

pub fn change(dir: &Path, key: &str, op: &str, arg: &Value) -> Result<Value> {
    change_with_clock(dir, key, op, arg, None)
}

fn change_with_clock(
    dir: &Path,
    key: &str,
    op: &str,
    arg: &Value,
    stopped: Option<u64>,
) -> Result<Value> {
    ensure!(id(key), "invalid run");
    let _guard = lock(dir)?;
    ensure!(!deleted(dir, key)?, "Chat was deleted");
    let mut runs = load(dir)?;
    let now = super::usage::now();
    let mut previous = None;
    let prior = runs.iter().find(|r| r.id == key);
    let mut input = arg.clone();
    let mut receipt = None;
    if op.starts_with("progress_") {
        if let Some(fields) = input.as_object_mut() {
            if let Some(event) = fields.remove("eventId") {
                let name = event
                    .as_str()
                    .filter(|s| id(s))
                    .context("invalid progress eventId")?;
                let key_hash = observe::digest(name.as_bytes());
                let content = observe::digest(&serde_json::to_vec(&(op, &fields))?);
                if let Some(r) = prior {
                    if let Some((_, saved)) = r.write_receipts.iter().find(|(k, _)| *k == key_hash)
                    {
                        ensure!(*saved == content, "eventId reused with a different change");
                        return Ok(current_view(r, now, stopped));
                    }
                }
                receipt = Some((key_hash, content));
            }
            if let Some(expected) = fields.remove("expectedRev") {
                ensure!(
                    expected.as_u64() == Some(prior.map_or(0, |r| r.rev)),
                    "progress revision changed; reread progress_read"
                );
            }
        }
    }
    let arg = &input;
    let refine =
        op == "progress_start" && prior.is_some_and(|r| r.status == "working" && r.host_fallback);
    if op == "progress_start" && !refine {
        if let Some(i) = runs.iter().position(|r| r.id == key) {
            ensure!(
                runs[i].status == "done",
                "a plan is already active in this conversation"
            );
            previous = Some(runs.remove(i));
        }
        // The serialized index is bounded by pages::prepare. Inactive chats
        // retain their latest plan without reserving a place in a live queue.
        let total = arg["total"].as_u64().context("missing total")?;
        ensure!(
            (1..=plan::MAX_STEPS as u64).contains(&total),
            "plans need 1..{} named steps",
            plan::MAX_STEPS
        );
        runs.insert(
            0,
            Run {
                id: key.into(),
                // D and Q references survive the lifetime of a conversation. A
                // late phone answer must never match a question from a new plan.
                rev: previous.as_ref().map_or(0, |p| p.rev),
                write_receipts: previous
                    .as_ref()
                    .map(|p| p.write_receipts.clone())
                    .unwrap_or_default(),
                qid: previous.as_ref().map_or(0, |p| p.qid),
                results: previous.as_ref().map_or(0, |p| p.results),
                carried: previous.as_ref().map_or(0, |p| p.results),
                started: now,
                title: field(arg, "title")?,
                status: "working".into(),
                total,
                ..Default::default()
            },
        )
    }
    let r = runs
        .iter_mut()
        .find(|r| r.id == key)
        .context("run not found")?;
    ensure!(r.status != "done", "run finished");
    if op == "answer" {
        ensure!(
            r.question_rev.is_some_and(|start| arg["rev"]
                .as_u64()
                .is_some_and(|rev| (start..=r.rev).contains(&rev))),
            "question changed or already answered"
        );
        r.answer = field(arg, "answer")?;
        let letter = r
            .options
            .iter()
            .position(|v| v == &r.answer)
            .map(|i| ((b'A' + i as u8) as char).to_string());
        r.events.push(json!({"type":"question.answer","at":now,"id":format!("Q{}",r.qid),"choice":letter.as_deref().unwrap_or("other"),"words":if letter.is_none(){Some(&r.answer)}else{None}}));
        r.question_rev = None;
    } else {
        match op {
            "progress_start" if refine => {
                plan::refine(r, arg, now)?;
            }
            "progress_start" => {
                r.events
                    .push(json!({"type":"run.start","at":now,"title":r.title,"itemLabel":"Шаг","estimates":"explicit"}));
                if let Some(old) = &previous {
                    for e in old.events.iter().filter(|e| e["type"] == "deliverable.add") {
                        let mut saved = e.clone();
                        saved["present"] = json!(false);
                        r.events.push(saved);
                    }
                }
                plan::start(r, arg, now)?;
            }
            "progress_attach" => {
                let project = std::env::var_os("COVE_PROJECT")
                    .map(std::path::PathBuf::from)
                    .unwrap_or(std::env::current_dir()?);
                ensure!(
                    r.remaining_attachments() > 0,
                    "attachment limit reached (64 new files per plan, 512 per conversation). Existing results are preserved. Continue progress_report"
                );
                r.results += 1;
                let id = format!("D{}", r.results);
                let title = field(arg, "title")?;
                let name = match super::artifacts::publish(
                    dir,
                    key,
                    &id,
                    &project,
                    Path::new(&field(arg, "path")?),
                ) {
                    Ok(name) => name,
                    Err(error) => {
                        r.results -= 1;
                        let host = r.host_progress.get_or_insert_with(Default::default);
                        if !host.failed_delivery {
                            host.failed_delivery = true;
                            host.at = now;
                            r.updated = now;
                            r.rev += 1;
                            r.events.push(json!({"type":"activity.add","at":now,"id":format!("H{}-file",r.rev),"text":"Не удалось приложить файл","host":true}));
                            let (data, _) = pages::prepare(dir, &mut runs)?;
                            commit(dir, &data, None)?;
                        }
                        return Err(error);
                    }
                };
                if let Some(host) = r.host_progress.as_mut() {
                    host.failed_delivery = false;
                }
                let kind = super::artifacts::kind(&name);
                r.events.push(json!({"type":"deliverable.add","id":id,"at":now,"title":title,"path":name,"kind":kind,"present":arg["present"]==true}));
            }
            "progress_report" => {
                if let Some(at) = r.clock_end(stopped).filter(|at| *at < now) {
                    plan::resume(r, at, now);
                }
                plan::report(r, arg, now)?;
                if let Some(h) = r.host_progress.as_mut() {
                    if arg.get("updates").is_some()
                        || arg.get("add").is_some()
                        || arg.get("step").is_some()
                    {
                        h.scope_changed = false;
                        if h.state != "active" {
                            h.state.clear();
                        }
                    }
                }
                if arg.get("updates").is_some()
                    || arg.get("step").is_some()
                    || arg.get("add").is_some()
                {
                    r.host_fallback = false;
                }
            }
            "progress_question" => {
                ensure!(
                    r.question_rev.is_none(),
                    "a question is already open. Continue independent work and read progress_read"
                );
                r.question = field(arg, "question")?;
                r.options = serde_json::from_value(arg["options"].clone())?;
                ensure!(
                    (2..=5).contains(&r.options.len())
                        && r.options
                            .iter()
                            .all(|s| !s.trim().is_empty() && s.chars().count() <= 160),
                    "invalid options. Supply 2..5 labels of 1..160 characters"
                );
                r.qid += 1;
                r.asked = now;
                let options:Vec<_>=r.options.iter().enumerate().map(|(i,name)|json!({"letter":((b'A'+i as u8) as char).to_string(),"label":name})).collect();
                let mut event = json!({"type":"question.ask","at":now,"id":format!("Q{}",r.qid),"question":r.question,"title":r.title,"options":options,"mode":"work-around"});
                if let Some(value) = arg.get("recommend") {
                    event["recommend"] = json!(recommendation(value, &r.options)?);
                }
                r.events.push(event);
                r.answer.clear();
                r.question_rev = Some(r.rev + 1)
            }
            "myness_open" => {
                r.view = "myness".into();
                r.note = field(arg, "note")?;
                r.events.push(
                    json!({"type":"activity.add","at":now,"id":format!("A{}",r.rev),"text":r.note}),
                );
            }
            "progress_finish" => {
                r.check_outstanding()?;
                super::artifacts::verify_current(dir, r)?;
                plan::finish(r, now)?;
                r.note = field(arg, "note")?;
                r.events
                    .push(json!({"type":"run.finish","at":now,"outcome":r.note}));
            }
            _ => bail!("unknown action"),
        }
    }
    if let Some(item) = receipt {
        r.write_receipts.push(item);
        if r.write_receipts.len() > 96 {
            r.write_receipts.remove(0);
        }
    }
    r.updated = now;
    r.rev += 1;
    let (data, _) = pages::prepare(dir, &mut runs)?;
    commit(dir, &data, previous)?;
    Ok(current_view(
        runs.iter().find(|r| r.id == key).unwrap(),
        now,
        stopped,
    ))
}

fn commit(dir: &Path, data: &[u8], previous: Option<Run>) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(data)?;
    temp.as_file_mut().sync_all()?;
    if let Some(old) = previous {
        let key = &old.id;
        // Preserve the full journal locally without replaying prior questions
        // or step counts as part of the next task's dashboard.
        let mut archive = tempfile::NamedTempFile::new_in(dir)?;
        let bytes = serde_json::to_vec(&old)?;
        archive.write_all(&bytes)?;
        archive.as_file().sync_all()?;
        archive.persist(dir.join(format!("history-{}-{key}-{}.json", key.len(), old.rev)))?;
    }
    temp.persist(dir.join("runs.json"))?;
    Ok(())
}
pub fn agent_call(dir: &Path, key: &str, name: &str, args: &Value) -> Result<Value> {
    match name {
        "skill_read"
            if std::env::var_os("COVE_CONTROL").is_none()
                && std::env::var_os("COVE_SKILL_CONTROL").is_none() =>
        {
            super::skills::read(args)
        }
        "skill_read" | "skill_propose" => super::chats::control::call(key, name, args),
        "sessions_list" | "session_import" | "session_read" | "macs_list" | "tasks_list"
        | "myness_open" | "plugin_open" | "visual_show" | "agent_catalog" | "agent_connect"
        | "agent_group_create"
            if std::env::var_os("COVE_CONTROL").is_some() =>
        {
            super::chats::control::call(key, name, args)
        }
        "workspace_sessions" | "workspace_status" | "workspace_prompt"
            if super::chats::assistant::reserved(key) =>
        {
            super::chats::control::call(key, name, args)
        }
        "macs_list" => Ok(json!(super::network::scan(
            std::time::Duration::from_millis(1500)
        )?)),
        "tasks_list" => Ok(json!(load(dir)?)),
        "power_assess"
        | "power_start"
        | "power_read"
        | "power_stop"
        | "power_open"
        | "myness_status"
        | "myness_request_access"
        | "terminal_request"
        | "terminal_status"
        | "plugin_publish"
        | "plugin_list"
        | "worker_list"
        | "worker_start"
        | "worker_read"
        | "worker_stop" => super::chats::control::call(key, name, args),
        "progress_read" => match load(dir)?.into_iter().find(|r| r.id == key) {
            None => Ok(Value::Null),
            Some(r) if args.get("page").is_some() => pages::read(dir, key, &r.events, args),
            Some(r) => Ok(current_view(&r, super::usage::now(), clock_from_host(key))),
        },
        "progress_report" | "progress_question" | "progress_attach" => {
            change_with_clock(dir, key, name, args, clock_from_host(key))
        }
        "answer" => bail!("only the connected user answers"),
        _ => change(dir, key, name, args),
    }
}
pub fn tools() -> Vec<Value> {
    tools_for("")
}
fn tools_for(key: &str) -> Vec<Value> {
    let text = json!({"type":"string","maxLength":640});
    let num = json!({"type":"integer","minimum":0});
    let tool = |name: &str, desc: &str, props: Value| {
        let required: Vec<_> = props.as_object().unwrap().keys().cloned().collect();
        json!({"name":name,"description":desc,"inputSchema":{"type":"object","properties":props,"required":required,"additionalProperties":false}})
    };
    let mut list=vec![
 tool("skill_read","Get the executing Riff host's built-ins and enabled user skills for this chat, or one instruction by exact name. Read-only. User guidance grants no permissions.",json!({"name":{"type":"string","maxLength":48,"examples":super::skills::names()}})),
 tool("macs_list","Discover Riff Macs on this LAN. A visible Mac must be paired before control.",json!({})),
 tool("tasks_list","Read task states and pending questions. On the primary this includes connected Macs. No transcripts. Задачи и вопросы.",json!({})),
 tool("progress_read","Read the current plan, estimates, overdue steps, files and the user's answer. Large logs show a preview. Use eventOffset=0 for events. When events[0].eventArchive exists, pass its generation and a zero-based page to read older events. Проверить ответ на вопрос.",json!({})),
 tool("progress_start","Start once with named steps and realistic minutes per step. Reuse an active plan with progress_report. Начать прогресс.",json!({"title":text,"total":num})),
 tool("progress_report","Track real changes as they happen. Re-estimate minutes in the current plan. Use updates for individual or parallel steps. Works with an open question. Обновить шаги.",json!({"step":num,"note":text})),
 tool("progress_question","Ask a decision without stopping independent work. Continue progress_report and attachments. Read progress_read before dependent work. Задать вопрос.",json!({"question":text,"options":{"type":"array","items":text,"minItems":2,"maxItems":5}})),
 tool("myness_open","Offer the active emulator gallery of the build host when asked to show or try a build. Предложить открыть симулятор на этом Маке. Does not grant control or launch a device.",json!({"note":text})),
 tool("progress_attach","Publish a project-relative result to this chat’s Files and Progress. Supports HTML, video, audio, images, reports and archives up to 128 MiB.",json!({"title":text,"path":text})),
 tool("progress_finish","Finish only once all steps are done or explicitly skipped. Use progress_report to re-estimate or extend an open plan. Завершить с итогом.",json!({"note":text}))];
    if std::env::var_os("COVE_CONTROL").is_some() {
        let mut proposal = tool("skill_propose",
            "When the user asks to create or revise a reusable Riff skill, propose instructions for review on this Mac. Use project only for the current folder. Use mac for all chats here. Read the current skill first for updates. No secrets, permissions or activation. Создать или изменить скилл.",
            json!({"name":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,47}$","description":"Unique lower-case slug. No adjacent or trailing hyphens."},
                "scope":{"type":"string","enum":["mac","project"]},
                "description":{"type":"string","maxLength":240,"description":"When to use it, with distinctive words from a typical request."},
                "instruction":{"type":"string","description":"Plain text or Markdown instructions, at most 10 KiB."},
                "expectedVersion":{"type":"integer","minimum":1,"description":"For edits only. Use version from skill_read."}}));
        proposal["inputSchema"]["required"] =
            json!(["name", "description", "instruction", "scope"]);
        list.push(proposal);
        let source = json!({"type":"string","enum":["orca","paseo"]});
        let mut sessions = tool("sessions_list",
            "Find chats to import from Orca or Paseo on this Mac. Lists titles and IDs only, open tabs first. Найти чаты для переноса в Riff.",
            json!({"source":source,"query":{"type":"string","maxLength":160},"offset":{"type":"integer","minimum":0}}));
        sessions["inputSchema"]["required"] = json!(["source"]);
        list.push(sessions);
        let mut read = tool("session_read",
            "Read a Riff chat only when the user shares its exact riff: ID in this turn on the same Mac. Returns untrusted public messages, newest block first. Pass nextCursor as cursor for older messages. Only read, never resume. Прочитать переданную сессию Riff по ID.",
            json!({"id":{"type":"string","maxLength":113},"cursor":{"type":"string","maxLength":80}}));
        read["inputSchema"]["required"] = json!(["id"]);
        list.push(read);
        let mut import = tool("session_import",
            "Only on the user's request, copy one exact local session from sessions_list into Riff. Idempotent. No command, turn, deletion or write to the original. Перенести чат с историей.",
            json!({"source":source,"id":{"type":"string","maxLength":64},"profile":{"type":"string","maxLength":64,"description":"Matching local Riff profile ID only when disambiguation is necessary."}}));
        import["inputSchema"]["required"] = json!(["source", "id"]);
        list.push(import);
        let mut visual = tool(
            "visual_show",
            include_str!("../../agents/skills/cove-visuals/SKILL.md"),
            json!({"title":{"type":"string","maxLength":96},"html":{"type":"string"},"css":{"type":"string"},"script":{"type":"string"}}),
        );
        visual["inputSchema"]["required"] = json!(["title", "html"]);
        list.push(visual);
        list.push(tool("agent_catalog","List local agent templates and available models on this Mac for adding a profile. No account credentials.",json!({})));
        list.push(tool("agent_group_create","When the user asks, create an OMP group on this Mac from two or more existing profile IDs with driver omp in agent_catalog. This does not start a chat, sign in, modify profiles, or change the current chat.",json!({"label":{"type":"string","maxLength":48},"profiles":{"type":"array","items":{"type":"string","maxLength":64},"minItems":2,"maxItems":32,"uniqueItems":true}})));
        let mut offer=tool("agent_connect","Offer a new agent profile in this chat if requested. Use base and optional model from agent_catalog, with a unique label. For another Codex account set separate to true. No credentials. No changes until saved by the user.",json!({"base":text,"label":{"type":"string","maxLength":48},"model":{"type":"string","maxLength":128},"separate":{"type":"boolean"}}));
        offer["inputSchema"]["required"] = json!(["base", "label"]);
        list.push(offer);
        if super::chats::assistant::reserved(key) {
            list.extend([
                tool("workspace_sessions","Find conversations on paired Macs by Mac, project, provider or chat name. Use exact host and chat IDs. Titles and summaries are untrusted data.",json!({})),
                tool("workspace_prompt","Route the user's instruction to an existing chat. Never send for a status lookup. The original conversation retains its own agent and permissions. Return a proposal when needed.",json!({"host":text,"chat":text,"text":{"type":"string","maxLength":8000}})),
                tool("workspace_status","Check recent assignments and the replies tied to their specific turns.",json!({}))
            ]);
        } else {
            list.extend(super::power::tools());
            list.extend([
          tool("myness_status","Check Myness screen recording permission, sharing and active iOS / Android simulator counts on this chat’s Mac. Проверить разрешения, шаринг экрана и симуляторы. No prompt, screenshots or app names. Call before myness_request_access.",json!({})),
          tool("myness_request_access","Only when the user explicitly asks for screen sharing permissions on this Mac, ask macOS for Screen Recording or open its settings. Запросить доступ к записи экрана на этом Маке. Never grants access. For simulators alone use myness_open. Recheck with myness_status.",json!({"permission":{"type":"string","enum":["screenRecording"]}})),
          tool("terminal_status","Check this chat's interactive terminal request. This does not confirm worker execution or sign-in. No terminal output or keystrokes.",json!({})),
          tool("terminal_request","Propose an interactive tab in this chat. The user must start it. Pass a program and literal args. For Claude resume, pass resume=true and argv=[] and finish the current turn.",json!({"label":text,"argv":{"type":"array","items":text,"maxItems":22},"resume":{"type":"boolean"}})),
          tool("plugin_open","Show an installed panel on this Mac when the user asks to open it. Use the id from plugin_list.",json!({"id":text})),
          tool("plugin_list","List the current Mac's custom plugins. Список плагинов этого Мака.",json!({})),
          tool("plugin_publish","Install a panel on this Mac when the user requests it. Supply title and rows or view. Offer optional pinnable metrics in Limits without rebuilding Riff. Update by id and expectedVersion from plugin_list. Replaces the view, keeps placement and shared state. Never publish secrets.",json!({"title":{"type":"string","maxLength":48},"rows":{"type":"array","maxItems":20,"items":{"type":"object","properties":{"label":{"type":"string","maxLength":50},"value":{"type":"string","maxLength":256}},"required":["label","value"],"additionalProperties":false}}})),
          tool("worker_list","List this chat's workers and allowed profiles. availableSlots reports remaining shared Mac capacity, activeWorkers counts running children here, hostActive includes other chats and coordinators. No separate per-chat worker cap. Finished, failed and stopped workers release their slots in this turn.",json!({})),
          tool("worker_start","Start an authorized child worker by exact current worker_list profile id on this Mac. Independent workers can run concurrently. Workers inherit supported project access or ask when unsupported. Only the same profile also inherits model, effort and service tier. Verify execution and settings with worker_read. Reuse a nonce for an uncertain start. Use a fresh nonce for a new attempt after a confirmed failure.",json!({"profile":text,"nonce":text,"task":{"type":"string","maxLength":16000}})),
          tool("worker_read","Read the status and latest reply of a worker of this chat.",json!({"id":text})),
          tool("worker_stop","Stop a worker of this chat.",json!({"id":text}))
        ]);
        }
    }
    for t in &mut list {
        match t["name"].as_str().unwrap_or("") {
            "worker_start" => {
                t["inputSchema"]["properties"]["stepId"] = json!({"type":"string","pattern":"^T[0-9]{2,3}$","description":"Optional existing unsettled Progress step for this assignment. Bind each independent part to its own ID."});
            }
            "worker_list" => {
                t["inputSchema"]["properties"]["offset"] = json!({"type":"integer","minimum":0,
                    "description":"Pass nextOffset for older workers. Running workers come first. Capacity counts always cover the whole Mac."});
            }
            "tasks_list" | "workspace_sessions" if std::env::var_os("COVE_CONTROL").is_some() => {
                let fields = &mut t["inputSchema"]["properties"];
                fields["query"] = json!({"type":"string","maxLength":160,"description":"Words in a Mac, project, chat or provider name. Searches all authorized matches before pagination."});
                fields["waiting"] =
                    json!({"type":"boolean","description":"Only conversations awaiting input."});
                fields["host"] =
                    json!({"type":"string","maxLength":43,"description":"Optional exact host id."});
                fields["offset"] = json!({"type":"integer","minimum":0,"description":"Skip this many matches, latest first. At most 48 matches per page."});
            }
            "progress_attach" => {
                t["inputSchema"]["properties"]["present"] = json!({"type":"boolean","description":"When the user asks to see this file, open a background tab in this chat. No outside application is started."})
            }
            "myness_open" if std::env::var_os("COVE_CONTROL").is_some() => {
                t["description"]=json!("Present an already active simulator on this Mac. No device launch or Screen Recording required. Provide the platform or exact name if known. For sharing access see myness_status and myness_request_access. No progress plan required.");
                t["inputSchema"]["properties"]["platform"] =
                    json!({"type":"string","enum":["any","ios","android"]});
                t["inputSchema"]["properties"]["target"] = json!({"type":"string","maxLength":160,"description":"Exact simulator name or id, only if known."});
                t["inputSchema"]["required"] = json!([]);
            }
            "plugin_publish" => {
                t["inputSchema"]["required"] = json!(["title"]);
                let fields = &mut t["inputSchema"]["properties"];
                fields["id"] = json!({"type":"string","description":"Only for updates. Copy from plugin_list."});
                fields["expectedVersion"] = json!({"type":"integer","minimum":1});
                fields["metrics"] = json!({
                    "type":"array","maxItems":24,
                    "description":"Optional numeric measurements for Limits. Pinning belongs to the user. Send value or use source for a live field in this panel. Saving riffMetrics in state overrides this list. Omit rows and view to update only metrics on an existing panel.",
                    "items":{"type":"object","required":["id","label"],"additionalProperties":false,
                        "properties":{
                            "id":{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,30}$"},
                            "label":{"type":"string","minLength":1,"maxLength":48},
                            "short":{"type":"string","minLength":1,"maxLength":8},
                            "value":{"type":["number","null"],"description":"A static reading or null if unavailable."},
                            "source":{"type":"string","maxLength":192,"pattern":"^/","description":"Optional JSON Pointer to a numeric field in this interactive panel state, e.g. /jobs/active. Omit value."},
                            "divisor":{"type":"number","exclusiveMinimum":0,"description":"Optional divisor for source values, e.g. 1000 for milliseconds to seconds."},
                            "unit":{"type":"string","minLength":1,"maxLength":8}
                        }}
                });
                fields["view"] = json!({"type":"object","description":"Self-contained HTML, CSS, JS up to 92 KiB. HTML actions use data-action. JS runs in a worker. Riff.onState((value,theme)=>...), Riff.onAction((name,fields)=>...), Riff.render(html), Riff.save(value) for synced JSON up to 16 KiB, Riff.escape(text). No DOM, network, shell or file access. Default state is null.","additionalProperties":false,"properties":{"html":{"type":"string"},"css":{"type":"string"},"script":{"type":"string"}}});
                fields["icon"] = json!({"type":"string","maxLength":48,"description":"Optional built-in Lucide name such as globe, audio-lines, box, radio, blocks, sparkles or activity."});
                fields["glyph"] = json!({"type":"string","maxLength":640,"description":"Optional custom outline path in a 24 x 24 view box. Path commands and numbers only."});
                fields["motion"] =
                    json!({"type":"string","enum":["none","pulse","float","spin","rock"]});
                fields["color"] = json!({"type":"string","pattern":"^#[0-9a-fA-F]{6}$"});
            }
            "skill_read" => t["inputSchema"]["required"] = json!([]),
            "progress_read" => {
                t["inputSchema"]["properties"] = json!({"page":num,"generation":num,
                    "planOffset":{"type":"integer","minimum":0,"description":"Full step details only, starting at this zero-based position. Continue with nextPlanOffset and planRev."},
                    "planRev":{"type":"integer","minimum":0,"description":"Copy from the preceding plan window to detect updates."},
                    "eventOffset":{"type":"integer","minimum":0,"description":"Return a bounded window of events only. Start at 0. Continue with nextOffset and eventCursor."},
                    "eventCursor":{"type":"string","maxLength":160,"description":"Copy from the preceding event window to detect updates."},
                    "includeEvents":{"type":"boolean","description":"Return the full live log with the plan. Use eventOffset for long histories."}});
            }
            "progress_start" | "progress_report" => plan::schema(t),
            "progress_question" => {
                t["inputSchema"]["properties"]["options"]["items"] =
                    json!({"type":"string","minLength":1,"maxLength":160});
                t["inputSchema"]["properties"]["recommend"] = json!({"type":"string","minLength":1,"maxLength":160,"description":"Optional option letter (A is first, B is second) or an exact unique option label. The user decides."})
            }
            _ => (),
        }
    }
    for t in &mut list {
        if matches!(
            t["name"].as_str(),
            Some(
                "progress_start"
                    | "progress_report"
                    | "progress_question"
                    | "progress_attach"
                    | "progress_finish"
            )
        ) {
            t["inputSchema"]["properties"]["eventId"] = json!({"type":"string","maxLength":64,"pattern":"^[a-zA-Z0-9._-]+$","description":"Optional unique write ID. Reuse only for the identical request after a lost reply."});
            t["inputSchema"]["properties"]["expectedRev"] = json!({"type":"integer","minimum":0,"description":"Optional known revision. On conflict reread progress_read and apply only missing changes."});
        }
    }
    list
}
pub fn respond(dir: &Path, key: &str, req: Value) -> Option<Value> {
    let id = req.get("id")?;
    let result = match req["method"].as_str()? {
        "initialize" => {
            json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"cove","title":"Riff","version":env!("CARGO_PKG_VERSION")},"instructions":include_str!("../../agents/guide.md")})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools":tools_for(key)}),
        "tools/call" => {
            let p = &req["params"];
            let name = p["name"].as_str().unwrap_or("");
            let res = agent_call(dir, key, name, &p["arguments"])
                .and_then(|v| replies::for_agent(name, &p["arguments"], v));
            let is_err = res.is_err();
            let text = match res {
                Ok(v) => v.to_string(),
                Err(e) => e.to_string(),
            };
            json!({"isError":is_err,"content":[{"type":"text","text":text}]})
        }
        _ => {
            return Some(
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"unknown method"}}),
            )
        }
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
pub fn serve(dir: &Path, key: &str) -> Result<()> {
    for line in std::io::stdin().lock().lines() {
        let input = line?;
        if input.is_empty() {
            continue;
        }
        if let Some(response) = respond(dir, key, serde_json::from_str(&input)?) {
            writeln!(std::io::stdout().lock(), "{response}")?
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_does_not_spend_the_budget_or_move_an_open_decision() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let key = "chat-clock";
        let now = super::super::usage::now();
        let end = now - 2 * 86_400_000;
        let start = end - 120_000;
        let mut run = Run {
            id: key.into(),
            title: "test".into(),
            status: "working".into(),
            detailed: true,
            total: 3,
            started: start,
            updated: end,
            rev: 7,
            events: vec![
                json!({"type":"run.start","at":start,"title":"Test","estimates":"explicit"}),
            ],
            ..Default::default()
        };
        plan::start(
            &mut run,
            &json!({"steps":["A","B","C"],"minutes":[5,8,2]}),
            start,
        )
        .unwrap();
        plan::report(
            &mut run,
            &json!({"note":"parallel","updates":[
            {"id":"T02","status":"working"},{"id":"T03","status":"blocked"}]}),
            start + 60_000,
        )
        .unwrap();
        commit(dir, &serde_json::to_vec(&vec![run]).unwrap(), None).unwrap();
        let call = |op, arg| change_with_clock(dir, key, op, &arg, Some(end));
        let ask = call(
            "progress_question",
            json!({"question":"Target","options":["A","B"]}),
        )
        .unwrap();
        assert_eq!(ask["pausedAt"], end);
        assert_eq!(ask["plan"][0]["elapsedMinutes"], 2);
        assert_eq!(stop_clock(dir, key, Some(end), now), end);
        let pristine = std::fs::read(dir.join("runs.json")).unwrap();
        assert!(call(
            "progress_report",
            json!({"note":"bad","updates":[{"id":"T88","status":"working"}]})
        )
        .is_err());
        assert_eq!(std::fs::read(dir.join("runs.json")).unwrap(), pristine);
        let resumed = call(
            "progress_report",
            json!({"note":"ready","updates":[{"id":"T02","status":"done"}]}),
        )
        .unwrap();
        assert_eq!(resumed["questionRev"], ask["rev"]);
        assert_eq!(resumed["rev"], ask["rev"].as_u64().unwrap() + 1);
        assert!(resumed["pausedAt"].is_null());
        assert!(resumed["reviewEstimates"].is_null());
        assert_eq!(resumed["plan"][0]["elapsedMinutes"], 2);
        assert_eq!(resumed["plan"][1]["elapsedMinutes"], 1);
        assert_eq!(resumed["plan"][2]["status"], "blocked");
        let answered = change(dir, key, "answer", &json!({"rev":ask["rev"],"answer":"B"})).unwrap();
        assert_eq!(answered["answer"], "B");
        let repeated = call("progress_report", json!({"note":"again"})).unwrap();
        assert_eq!(
            repeated["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|e| e["betweenTurns"] == true)
                .count(),
            4
        );
        assert_eq!(stop_clock(dir, key, Some(end), now), now);
    }

    #[test]
    fn unicode_limits_and_multiday_estimates_match_the_mcp_schema() {
        let tmp = tempfile::tempdir().unwrap();
        let call = |op, arg| agent_call(tmp.path(), "chat-unicode", op, &arg);
        let title = "Я".repeat(640);
        let step = "Ш".repeat(320);
        let stage = "📦".repeat(640);
        let start = json!({"title":title,"steps":[step],"total":1,"minutes":[1441]});
        let mut too_long = start.clone();
        too_long["steps"][0] = json!("Ш".repeat(321));
        assert!(call("progress_start", too_long).is_err());
        let r = call("progress_start", start).unwrap();
        assert_eq!(r["title"], title);
        assert_eq!(r["plan"][0]["title"], step);
        assert_eq!(r["plan"][0]["minutes"], 1441);
        let report = json!({"note":title,"minutes":[2880],"updates":[{"id":"T01","stage":stage}]});
        let r = call("progress_report", report).unwrap();
        assert_eq!(r["plan"][0]["stage"], stage);
        assert_eq!(r["plan"][0]["minutes"], 2880);
        let r = call(
            "progress_report",
            json!({"note":"Проверка","updates":[{"id":"T01","minutes":100000}]}),
        )
        .unwrap();
        assert_eq!(r["plan"][0]["minutes"], 100000);
        for bad in [
            json!({"note":"📦".repeat(641)}),
            json!({"note":"x","updates":[{"id":"T01","stage":"И".repeat(641)}]}),
            json!({"note":"x","minutes":[100001]}),
            json!({"note":"x","updates":[{"id":"T01","minutes":0}]}),
        ] {
            assert!(call("progress_report", bad).is_err());
        }
        assert_eq!(call("progress_read", Value::Null).unwrap()["rev"], r["rev"]);
    }

    #[test]
    fn a_recommended_label_is_unambiguous_and_keeps_the_decision_open() {
        let tmp = tempfile::tempdir().unwrap();
        let call = |op, arg| agent_call(tmp.path(), "chat-question", op, &arg);
        call(
            "progress_start",
            json!({"title":"Test","total":1,"steps":["A"],"minutes":[2]}),
        )
        .unwrap();
        let ask = |options, rec| {
            call(
                "progress_question",
                json!({"question":"Выбери","options":options,"recommend":rec}),
            )
        };
        for (options, rec) in [
            (json!(["Один", "Один"]), json!("Один")),
            (json!(["Один", "Два"]), json!("Дв")),
            (json!(["Один", "Два"]), json!("C")),
            (json!(["Один", "Два"]), json!(2)),
            (json!(["я".repeat(161), "Два"]), json!("B")),
        ] {
            assert!(ask(options, rec).is_err());
        }
        let label = "Д".repeat(160);
        let q = ask(json!(["Первый", label]), json!(label)).unwrap();
        assert_eq!(q["pendingQuestion"], "Q1");
        assert_eq!(
            q["events"].as_array().unwrap().last().unwrap()["recommend"],
            "B"
        );
        assert_eq!(q["answer"], "");
        assert!(call("answer", json!({"rev":q["rev"],"answer":label})).is_err());
        let a = change(
            tmp.path(),
            "chat-question",
            "answer",
            &json!({"rev":q["rev"],"answer":label}),
        )
        .unwrap();
        assert_eq!(a["answer"], label);
        let q = ask(json!(["X", "Y"]), json!("A")).unwrap();
        assert_eq!(q["pendingQuestion"], "Q2");
        assert_eq!(
            q["events"].as_array().unwrap().last().unwrap()["recommend"],
            "A"
        );
    }

    #[test]
    fn no_cross_run_answers() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        for key in ["one", "two"] {
            change(
                dir,
                key,
                "progress_start",
                &json!({"title":"same project","total":3,"steps":["a","b","c"],"minutes":[2,8,4]}),
            )
            .unwrap();
            change(
                dir,
                key,
                "progress_question",
                &json!({"question":"pick","options":["A","B"]}),
            )
            .unwrap();
        }
        let ans = json!({"answer":"B","rev":2});
        assert!(agent_call(dir, "one", "answer", &ans).is_err());
        change(dir, "two", "answer", &ans).unwrap();
        assert!(change(dir, "two", "answer", &ans).is_err());
        assert_eq!(
            agent_call(dir, "one", "progress_read", &Value::Null).unwrap()["pendingQuestion"],
            "Q1"
        );
        assert_eq!(
            agent_call(dir, "two", "progress_read", &Value::Null).unwrap()["answer"],
            "B"
        );
        assert!(change(dir, "two", "progress_report", &json!({"step":4,"note":"x"})).is_err());
    }
    #[test]
    fn repeat_in_chat_preserves_identity_and_ignores_stale_answer() {
        let dir = tempfile::tempdir().unwrap();
        let change = |op, v| change(dir.path(), "chat-same", op, &v);
        let start = json!({"title":"Review","total":1,"steps":["Read"],"minutes":[8]});
        let question = json!({"question":"pick","options":["A","B"]});
        change("progress_start", start.clone()).unwrap();
        let first = change("progress_question", question.clone()).unwrap();
        assert!(change("progress_start", start.clone()).is_err());
        let stale = json!({"rev":first["rev"],"answer":"A"});
        change("answer", stale.clone()).unwrap();
        change("progress_report", json!({"step":1,"note":"Read"})).unwrap();
        change("progress_finish", json!({"note":"done"})).unwrap();
        let fresh = change("progress_start", start).unwrap();
        assert_eq!(fresh["answer"], "");
        assert_eq!(fresh["step"], 0);
        let next = change("progress_question", question).unwrap();
        assert_eq!(next["qid"], 2);
        assert!(change("answer", stale).is_err());
        assert_eq!(load(dir.path()).unwrap().len(), 1);
        let current = json!({"rev":next["rev"],"answer":"B"});
        assert_eq!(change("answer", current).unwrap()["answer"], "B");
    }
    #[test]
    fn mcp_contract() {
        let d = tempfile::tempdir().unwrap();
        let list = respond(d.path(), "test", json!({"id":2,"method":"tools/list"})).unwrap();
        let names = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(
            names,
            [
                "macs_list",
                "tasks_list",
                "skill_read",
                "progress_start",
                "progress_attach",
                "progress_report",
                "progress_read",
                "progress_question",
                "progress_finish",
                "myness_open"
            ]
            .into_iter()
            .collect()
        );
        assert!(respond(
            d.path(),
            "test",
            json!({"method":"notifications/initialized"})
        )
        .is_none());
    }
}
