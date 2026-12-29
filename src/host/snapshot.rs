//! Hot path shared by phones, tablets and the local desktop. The journal
//! is updated atomically by independent MCP processes. Recheck its identity
//! on every read so an agent's update is visible without restarting Riff.
use super::catalog::Inventory;
use super::{catalog::Catalog, chats, journal, plugins, workspace, Host, Options, Preferences};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

fn digest(data: &Value) -> String {
    let mut hash = DefaultHasher::new();
    data.hash(&mut hash);
    format!("{:016x}", hash.finish())
}
type Stamp = Option<(u64, u64, i64, i64, i64, i64, u64)>;
fn stamp(path: &Path) -> Stamp {
    let f = path.metadata().ok()?;
    Some((
        f.dev(),
        f.ino(),
        f.mtime(),
        f.mtime_nsec(),
        f.ctime(),
        f.ctime_nsec(),
        f.len(),
    ))
}
pub(super) struct Journal {
    stamp: Stamp,
    revision: String,
    pub(super) runs: Value,
    pub(super) blocked: BTreeSet<String>,
}

// An agent can fail between progress calls. Show the interruption on the
// wire only. The original journal, attachment ids and optimistic revision
// must remain usable by the next user-initiated turn.
type Interruptions = BTreeMap<String, (String, u64)>;

impl Journal {
    fn version(&self, stops: &Interruptions) -> String {
        if stops.is_empty() {
            self.revision.clone()
        } else {
            digest(&json!([self.revision, stops]))
        }
    }
}

fn interruptions(sessions: &[Value]) -> Interruptions {
    sessions
        .iter()
        .filter_map(|s| {
            let why = s["interruption"].as_str()?;
            Some((
                s["id"].as_str()?.to_owned(),
                (
                    why.to_owned(),
                    s["progressStoppedAt"]
                        .as_u64()
                        .unwrap_or(s["updated"].as_u64()?),
                ),
            ))
        })
        .collect()
}

fn pause_working_steps(runs: &mut Value, stops: &Interruptions) {
    if stops.is_empty() {
        return;
    }
    for r in runs.as_array_mut().into_iter().flatten() {
        let Some((why, at)) = r["id"].as_str().and_then(|id| stops.get(id)) else {
            continue;
        };
        if (r["status"] != "working" && r["questionRev"].is_null())
            || r["started"].as_u64().unwrap_or(0) > *at
        {
            continue;
        }
        let at = (*at).max(
            r["lastWorkAt"]
                .as_u64()
                .or_else(|| r["updated"].as_u64())
                .unwrap_or(0),
        );
        let Some(events) = r["events"].as_array_mut() else {
            continue;
        };
        let mut active = std::collections::BTreeSet::new();
        for e in events.iter() {
            if e["type"] == "run.start" || e["type"] == "run.finish" {
                active.clear();
            }
            if !matches!(e["type"].as_str(), Some("ticket.add" | "ticket.update")) {
                continue;
            }
            let (Some(id), Some(status)) = (e["id"].as_str(), e["status"].as_str()) else {
                continue;
            };
            if status == "working" {
                active.insert(id.to_owned());
            } else {
                active.remove(id);
            }
        }
        if active.is_empty() {
            continue;
        }
        let text = match why.as_str() {
            "cyberPolicy" => "Пауза · проверка безопасности Codex",
            "workspaceRouting" => "Пауза · нет связи с рабочим пространством Codex",
            "stopped" => "Пауза · запрос остановлен",
            "usageLimit" => "Пауза · исчерпан лимит запросов",
            _ => why
                .strip_prefix("kimi.")
                .and_then(super::chats::kimi::reason)
                .unwrap_or("Пауза · агент не завершил ход"),
        };
        for id in active {
            events.push(
                json!({"type":"ticket.update","at":at,"id":id,"status":"blocked","note":text,"interruption":why}),
            );
        }
        events.push(json!({"type":"ticker.set","at":at,"text":text,"interruption":why}));
        r["status"] = json!("paused");
    }
}
#[test]
fn interruption_only_pauses_active_steps_of_the_affected_plan() {
    let active = json!({"status":"working","id":"one","started":1,"rev":20,"events":[
        {"type":"ticket.add","id":"old","status":"working"},
        {"type":"run.start"},
        {"type":"ticket.add","id":"a","status":"working"},
        {"type":"ticket.update","id":"a","status":"done"},
        {"type":"ticket.add","id":"b","status":"working"},
        {"type":"ticket.update","id":"b","progress":42},
        {"type":"ticket.add","id":"c","status":"not_started"},
        {"type":"ticket.add","id":"d","status":"working"}
    ]});
    let stops = interruptions(&[json!({"id":"one","updated":3,"interruption":"stopped"})]);
    let mut rows = json!([active]);
    pause_working_steps(&mut rows, &stops);
    let events = rows[0]["events"].as_array().unwrap();
    assert_eq!(events.len(), 11);
    assert_eq!(events[8]["id"], "b");
    assert_eq!(events[9]["id"], "d");
    assert_eq!(events[10]["interruption"], "stopped");
    assert_eq!(rows[0]["rev"], 20);
    let mut kimi = json!([active]);
    let cause = "kimi.provider.api_error";
    let stops_kimi = interruptions(&[json!({"id":"one","updated":3,"interruption":cause})]);
    pause_working_steps(&mut kimi, &stops_kimi);
    assert_eq!(kimi[0]["events"][8]["interruption"], cause);
    assert!(kimi[0]["events"][10]["text"]
        .as_str()
        .unwrap()
        .contains("provider.api_error"));
    for (field, value) in [
        ("status", json!("waiting")),
        ("status", json!("done")),
        ("id", json!("other")),
        ("started", json!(5)),
        (
            "events",
            json!([{"type":"ticket.add","id":"parked","status":"not_started"}]),
        ),
    ] {
        let mut data = json!([active]);
        data[0][field] = value;
        let original = data.clone();
        pause_working_steps(&mut data, &stops);
        assert_eq!(data, original);
    }
}
struct Names {
    tags: Vec<(PathBuf, Stamp)>,
    inventory: Inventory,
}
// Leave space for the rest of the snapshot and the primary's routing envelope.
// The transport itself still enforces the same maximum frame for every peer.
const RUN_BATCH: usize = 1024 * 1024;
// Keep the bytes of a page and the routing envelope inside the wire bound.
// Finished sessions have their own revision so a streaming turn cannot
// invalidate each older page before the client has a chance to read it.
fn finished(row: &Value) -> bool {
    matches!(row["status"].as_str(), Some("done" | "error"))
}

fn split_chats(result: &mut Value, sessions: Vec<Value>, paging: bool) -> Option<(String, Value)> {
    if !paging {
        result["chats"] = Value::Array(sessions);
        return None;
    }
    let (past, live) = sessions.into_iter().partition(finished);
    result["chats"] = Value::Array(live);
    let past = Value::Array(past);
    let revision = digest(&past);
    result["pastRevision"] = json!(revision);
    Some((revision, past))
}

fn include_past(result: &mut Value, req: &Value, revision: &str, past: Value) -> Result<()> {
    if req["pastRevision"] == revision {
        result["pastSame"] = json!(true);
    } else {
        let data = serde_json::to_vec(&past)?;
        if data.len() > RUN_BATCH {
            result["pastPart"] = run_batch(&data, 0, revision)?;
        } else {
            result["past"] = past;
        }
    }
    Ok(())
}

fn past_page(sessions: Vec<Value>, part: &Value) -> Result<Value> {
    let rows = Value::Array(sessions.into_iter().filter(finished).collect());
    let revision = digest(&rows);
    if part["revision"] != revision {
        return Ok(json!({"changed":true}));
    }
    let offset = part["offset"].as_u64().context("missing chat offset")?;
    run_batch(&serde_json::to_vec(&rows)?, offset.try_into()?, &revision)
}

#[test]
fn paged_chat_index_survives_streaming_and_invalidates_after_deletion() {
    let mut sessions = (0..4096)
        .map(|i| {
            json!({"id":format!("chat-{i}"),"status":if i%2==0 {"error"} else {"done"},
            "lastPublic":"⭐".repeat(350),"updated":i})
        })
        .collect::<Vec<_>>();
    let expected = sessions.clone();
    sessions.push(json!({"id":"chat-active","status":"working","rev":1}));
    let mut reply = json!({});
    let (version, past) = split_chats(&mut reply, sessions.clone(), true).unwrap();
    assert_eq!(reply["chats"].as_array().unwrap().len(), 1);
    include_past(&mut reply, &json!({}), &version, past.clone()).unwrap();
    let mut data = STANDARD
        .decode(reply["pastPart"]["body"].as_str().unwrap())
        .unwrap();
    assert!(reply["pastPart"]["size"].as_u64().unwrap() > 4 * 1024 * 1024);
    sessions.last_mut().unwrap()["rev"] = json!(2);
    while data.len() < reply["pastPart"]["size"].as_u64().unwrap() as usize {
        let part = past_page(
            sessions.clone(),
            &json!({"offset":data.len(),"revision":version}),
        )
        .unwrap();
        assert_eq!(part["offset"], data.len());
        data.extend(STANDARD.decode(part["body"].as_str().unwrap()).unwrap());
    }
    assert_eq!(
        serde_json::from_slice::<Vec<Value>>(&data).unwrap(),
        expected
    );
    let mut reuse = json!({});
    include_past(&mut reuse, &json!({"pastRevision":version}), &version, past).unwrap();
    assert_eq!(reuse, json!({"pastSame":true}));
    assert!(past_page(sessions.clone(), &json!({"revision":version,"offset":1})).is_err());
    sessions.remove(0);
    assert_eq!(
        past_page(sessions, &json!({"revision":version,"offset":0})).unwrap(),
        json!({"changed":true})
    );
}

fn run_batch(data: &[u8], offset: usize, revision: &str) -> Result<Value> {
    ensure!(
        offset < data.len() && offset.is_multiple_of(RUN_BATCH),
        "invalid progress offset"
    );
    let end = (offset + RUN_BATCH).min(data.len());
    Ok(
        json!({"offset":offset,"revision":revision,"size":data.len(),
        "body":STANDARD.encode(&data[offset..end])}),
    )
}

fn include_runs(result: &mut Value, mut rows: Value, paging: bool, revision: &str) -> Result<()> {
    let data = serde_json::to_vec(&rows)?;
    if paging && data.len() > RUN_BATCH {
        result["runsPart"] = run_batch(&data, 0, revision)?;
        return Ok(());
    }
    if !paging && data.len() >= 2_000_000 {
        // Old clients cannot request the rest. Keep each chat, its current
        // state and open decision. Prefer full details for recent active runs.
        let list = rows.as_array_mut().context("missing progress")?;
        let mut size = data.len();
        let mut order: Vec<_> = list.iter_mut().collect();
        order.sort_by_key(|r| {
            (
                r["status"] == "waiting",
                r["status"] != "done",
                r["updated"].as_u64(),
            )
        });
        for r in order {
            if size < 2_000_000 {
                break;
            }
            if let Some(events) = r["events"].as_array_mut() {
                size -= serde_json::to_vec(&events)?.len() - 2;
                events.clear();
            }
        }
    }
    result["runs"] = rows;
    Ok(())
}
// Only agent notes belong in Activity. Preserve the journal and the separate
// hostProgress status, and adjust a projected prefix before any page is joined.
fn visible_activity(row: &mut Value) {
    let Some(events) = row["events"].as_array_mut() else {
        return;
    };
    let skip = events
        .first()
        .and_then(|e| e["eventArchive"]["skip"].as_u64())
        .unwrap_or(0);
    let mut prefix = 0;
    let mut index = 0;
    let original = events.len();
    events.retain(|e| {
        let keep = e["type"] != "activity.add" || e["host"] != true;
        if keep && index < skip {
            prefix += 1;
        }
        index += 1;
        keep
    });
    if skip > 0 && skip <= original as u64 && prefix > 0 {
        events[0]["eventArchive"]["skip"] = json!(prefix);
    }
    if original > 0 && events.is_empty() {
        row["hostOnly"] = json!(true);
    }
}

#[test]
fn activity_filter_preserves_agent_notes_and_paged_cursor() {
    let host = json!({"type":"activity.add","host":true,"text":"same"});
    let note = json!({"type":"activity.add","id":"A1","text":"same"});
    let mut row = json!({"events":[
        {"type":"run.start","eventArchive":{"skip":4,"generation":7,"pages":3}},
        host, {"type":"ticket.update","host":true}, note, host, {"type":"deliverable.add"}
    ]});
    visible_activity(&mut row);
    assert_eq!(row["events"][0]["eventArchive"]["skip"], 3);
    assert_eq!(row["events"][2], note);
    assert_eq!(row["events"][3]["type"], "deliverable.add");
    let mut old = json!({"events":[host,host]});
    visible_activity(&mut old);
    assert_eq!(old, json!({"events":[],"hostOnly":true}));
}

#[derive(Default)]
pub(super) struct Cache {
    runs: Mutex<Option<Arc<Journal>>>,
    names: Mutex<Option<Names>>,
    preferences: Mutex<Option<(Stamp, Arc<Preferences>)>>,
}
impl Cache {
    pub(super) fn preferences(&self, opt: &Options) -> Result<Arc<Preferences>> {
        let mut current = self.preferences.lock().unwrap();
        let tag = stamp(&Preferences::path(opt));
        if let Some((_, prefs)) = current.as_ref().filter(|(old, _)| *old == tag) {
            return Ok(prefs.clone());
        }
        let prefs = Arc::new(Preferences::load(opt)?);
        *current = Some((tag, prefs.clone()));
        Ok(prefs)
    }
    pub(super) fn journal(&self, dir: &Path) -> Result<Arc<Journal>> {
        let mut cached = self.runs.lock().unwrap();
        let tag = stamp(&dir.join("runs.json"));
        if let Some(old) = cached.as_ref().filter(|v| v.stamp == tag) {
            return Ok(old.clone());
        }
        let mut blocked = BTreeSet::new();
        let runs = Value::Array(
            journal::load(dir)?
                .into_iter()
                .filter(|r| !chats::assistant::reserved(&r.id))
                .map(|r| {
                    if r.blocked() {
                        blocked.insert(r.id.clone());
                    }
                    let mut row = json!(r);
                    visible_activity(&mut row);
                    row.as_object_mut().unwrap().remove("writeReceipts");
                    // Closed rows have no running clocks. Keep their wire
                    // representation identical, including paged responses.
                    if r.status == "working" {
                        row["lastWorkAt"] = json!(r.last_work_at());
                    }
                    // Legacy clients route answers and notifications by this wire status.
                    // New clients also see the independent lifetime of the question.
                    if r.question_rev.is_some() {
                        row["status"] = json!("waiting");
                    }
                    row
                })
                .collect(),
        );
        let next = Arc::new(Journal {
            blocked,
            stamp: tag,
            revision: digest(&runs),
            runs,
        });
        *cached = Some(next.clone());
        Ok(next)
    }
    fn names(&self, opt: &Options) -> Inventory {
        if !opt.profiles.iter().any(|p| p.adapter().is_some()) {
            return Inventory::default();
        }
        let mut cache = self.names.lock().unwrap();
        if let Some(old) = cache.as_ref() {
            if old.tags.iter().all(|(p, t)| stamp(p) == *t) {
                return old.inventory.clone();
            }
        }
        let (files, inventory) = Catalog::load().inventory(&opt.root);
        let tags = files
            .into_iter()
            .map(|p| {
                let v = stamp(&p);
                (p, v)
            })
            .collect();
        *cache = Some(Names {
            tags,
            inventory: inventory.clone(),
        });
        inventory
    }
}
impl Host {
    pub(super) fn snapshot(&self, req: &Value, indirect: bool) -> Result<Value> {
        if let Some(part) = req.get("pastPart") {
            return past_page(self.chats.list(), part);
        }
        if let Some(page) = req.get("progressPage") {
            let key = page["id"].as_str().context("missing progress id")?;
            let history = self.snapshots.journal(&self.options.state)?;
            let events = history
                .runs
                .as_array()
                .and_then(|runs| runs.iter().find(|r| r["id"] == key))
                .and_then(|r| r["events"].as_array())
                .context("progress unavailable")?;
            let mut result = journal::pages::read(&self.options.state, key, events, page)?;
            visible_activity(&mut result);
            return Ok(result);
        }
        if let Some(part) = req.get("runsPart") {
            let history = self.snapshots.journal(&self.options.state)?;
            let stops = interruptions(&self.chats.list());
            let revision = history.version(&stops);
            if part["revision"] != revision {
                return Ok(json!({"changed":true}));
            }
            let offset = part["offset"].as_u64().context("missing progress offset")?;
            let mut rows = history.runs.clone();
            pause_working_steps(&mut rows, &stops);
            return run_batch(&serde_json::to_vec(&rows)?, offset.try_into()?, &revision);
        }
        let prefs = self.snapshots.preferences(&self.options)?;
        let effective = prefs.options(&self.options)?;
        let panels = plugins::catalog(self.options.panels.as_deref());
        let layout = plugins::preferences(
            self.options
                .panels
                .as_deref()
                .unwrap_or(&self.options.state),
            &panels,
        );
        let mut sessions = self.chats.list();
        let busy = self.busy();
        let mut folders = BTreeMap::new();
        for session in &mut sessions {
            if let Some(cwd) = session["cwd"].as_str().filter(|s| !s.is_empty()) {
                let git = folders.entry(cwd.to_owned()).or_insert_with(|| {
                    workspace::directory(&effective, cwd)
                        .map(|p| self.checkout.snapshot(&p, busy))
                        .unwrap_or_default()
                });
                if req["chatPaging"] != true {
                    // Legacy clients open the parent when selecting a child.
                    // Avoid copying the full branch inventory into every child.
                    session["git"] = if session["parent"].is_string() && git.is_object() {
                        json!({"current":git["current"],"busy":git["busy"]})
                    } else {
                        git.clone()
                    };
                }
            }
        }
        let history = self.snapshots.journal(&self.options.state)?;
        let stops = interruptions(&sessions);
        let runs_revision = history.version(&stops);
        let inventory = self.snapshots.names(&effective);
        let mut result = json!({
            "power":1,"runsRevision":runs_revision,"progressPaging":true,"choiceSync":true,"chatDelete":true,
            "folderSync":true,"sessionIds":true,"resultSync":true,"workerAccessSync":true,
            "messageReplies":true,
            "limitContinueSince":prefs.limit_continue_since,
            "attachmentLimit":workspace::MAX_INPUT,
            "remotes":self.primary.as_ref().filter(|_|!indirect).map(|p|p.list()),
            "assistant":if indirect{Value::Null}else{self.chats.dashboard(&self.options,req["assistant"]==true)},
            "riffSkills":super::skills::manifest(),
            "localSkills":self.vault.is_some(),
            "organization":prefs.organization,"groups":prefs.groups,"profiles":prefs.public(&effective),"agentScan":self.options.scanner.is_some(),
            "git":self.checkout.snapshot(&effective,busy),"mcp":inventory.names,"mcpProjects":inventory.projects,"mcpRestricted":inventory.restricted,
            "desktop":self.options.desktop.as_ref().map(|d|d.snapshot(req)),
            "panels":panels,"placements":layout.placements,"pins":layout.pins,
            "simulators":(self.options.devices&&req["simulators"]!=false).then(||self.simulators.read(req["scan"]==true)),
            "updates":self.updates.as_ref().map(|u|u.rows(false)),
            "usage":self.quotas.read(&self.options.state,self.options.quotas,false,&effective.profiles)
        });
        if req["chatPaging"] == true {
            result["chatGit"] = serde_json::to_value(folders)?;
        }
        let past = split_chats(&mut result, sessions, req["chatPaging"] == true);
        let revision = digest(&result);
        if req["since"] == revision {
            return Ok(json!({"same":true}));
        }
        if let Some((version, rows)) = past {
            include_past(&mut result, req, &version, rows)?;
        }
        result["revision"] = Value::String(revision);
        if req["runsRevision"] == runs_revision {
            result["runsSame"] = Value::Bool(true);
        } else {
            let mut rows = history.runs.clone();
            pause_working_steps(&mut rows, &stops);
            include_runs(
                &mut result,
                rows,
                req["progressPaging"] == true,
                &runs_revision,
            )?;
        }
        Ok(result)
    }
}
