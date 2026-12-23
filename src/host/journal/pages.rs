//! The ordinary journal is the latest plan plus its recent changes. Large
//! event streams are checkpointed, never truncated. The first event carries
//! the page cursor so an older writer can still append to the live projection.
use super::{id, Run};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

pub(super) const ROTATE: usize = 96 * 1024;
const PRESSURE: usize = 1200 * 1024;
const PAGE: usize = 192 * 1024;
// Defensive read bound for the index, independent of the wire frame and
// history size. Do not write an index that the next process cannot open.
pub(super) const INDEX_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Cursor {
    // First revision spilled in this plan. Revisions never reset in a chat.
    generation: u64,
    pages: u64,
    // Prefix of the live log represented by the archived pages.
    skip: usize,
}

fn cursor(events: &[Value]) -> Result<Cursor> {
    let Some(c) = events.first().and_then(|v| v.get("eventArchive")) else {
        return Ok(Cursor::default());
    };
    let c: Cursor = serde_json::from_value(c.clone())?;
    ensure!(
        c.skip > 0 && c.skip <= events.len() && c.pages > 0,
        "invalid progress checkpoint"
    );
    Ok(c)
}

fn path(dir: &Path, key: &str, generation: u64, page: u64) -> Result<PathBuf> {
    ensure!(id(key), "invalid run");
    Ok(dir.join(format!(
        ".progress-{}-{key}-{generation}-{page}.json",
        key.len()
    )))
}

pub(super) fn belongs(name: &str, key: &str) -> bool {
    name.strip_prefix(&format!(".progress-{}-{key}-", key.len()))
        .and_then(|s| s.strip_suffix(".json"))
        .and_then(|s| s.split_once('-'))
        .is_some_and(|(a, b)| {
            [a, b]
                .iter()
                .all(|n| !n.is_empty() && n.bytes().all(|x| x.is_ascii_digit()))
        })
}

// No client supplies a path. Only pages already committed for this plan can
// be read, even after a crash between writing a page and replacing runs.json.
pub(in crate::host) fn read(dir: &Path, key: &str, events: &[Value], req: &Value) -> Result<Value> {
    let c = cursor(events)?;
    let page = req["page"].as_u64().context("missing progress page")?;
    ensure!(
        req["generation"] == c.generation && page < c.pages,
        "progress history changed"
    );
    let file = std::fs::File::options()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(path(dir, key, c.generation, page)?)?;
    let info = file.metadata()?;
    ensure!(
        info.is_file() && info.len() <= PAGE as u64,
        "invalid progress page"
    );
    let data: Vec<Value> = serde_json::from_reader(std::io::BufReader::new(file))?;
    Ok(json!({"id":key,"generation":c.generation,"page":page,"events":data}))
}

// Keep all transitions at their original timestamps (including parallel and
// paused intervals), the most recent value of each independent field, every
// deliverable and every decision. The complete timeline lives in the pages.
fn projection(events: &[Value]) -> Vec<Value> {
    let mut fields = BTreeMap::<&str, BTreeSet<&str>>::new();
    let mut activity = 0;
    let mut ticker = false;
    let mut live = Vec::new();
    for e in events.iter().rev() {
        let row = match e["type"].as_str() {
            Some("activity.add") => {
                if e["host"] == true || activity >= 8 {
                    continue;
                }
                activity += 1;
                e.clone()
            }
            Some("ticker.set" | "ticker.clear") => {
                if ticker {
                    continue;
                }
                ticker = true;
                e.clone()
            }
            Some("ticket.update") => {
                let key = e["id"].as_str().unwrap_or_default();
                let seen = fields.entry(key).or_default();
                let mut row = json!({"type":"ticket.update","at":e["at"],"id":key});
                let obj = row.as_object_mut().unwrap();
                for (field, val) in e.as_object().unwrap() {
                    if !matches!(field.as_str(), "id" | "type" | "at")
                        && (field == "status" || seen.insert(field.as_str()))
                    {
                        obj.insert(field.clone(), val.clone());
                    }
                }
                if obj.len() == 3 {
                    continue;
                }
                row
            }
            _ => e.clone(),
        };
        live.push(row);
    }
    live.reverse();
    live
}

fn write_page(dir: &Path, key: &str, c: &mut Cursor, data: &[u8]) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path(dir, key, c.generation, c.pages)?)?;
    c.pages = c.pages.checked_add(1).context("invalid progress page")?;
    Ok(())
}

fn rotate(dir: &Path, r: &mut Run, mut c: Cursor) -> Result<()> {
    let mut live = projection(&r.events);
    ensure!(
        super::plan::same_plan(&r.events, &live),
        "progress checkpoint changed the plan"
    );
    if c.pages == 0 {
        c.generation = r.rev;
    }
    // Never archive a reconstructed prefix twice. Retry overwrites only
    // unreferenced pages left by a failed commit, under journal.lock.
    let mut page = vec![b'['];
    for event in &r.events[c.skip..] {
        let data = serde_json::to_vec(event)?;
        ensure!(data.len() + 2 <= PAGE, "progress event too large");
        if page.len() + data.len() + 2 > PAGE {
            page.push(b']');
            write_page(dir, &r.id, &mut c, &page)?;
            page = vec![b'['];
        }
        if page.len() > 1 {
            page.push(b',');
        }
        page.extend_from_slice(&data);
    }
    if page.len() > 1 {
        page.push(b']');
        write_page(dir, &r.id, &mut c, &page)?;
    }
    c.skip = live.len();
    live[0]["eventArchive"] = json!(c);
    r.events = live;
    Ok(())
}

// The caller holds journal.lock. A single atomic rename commits all pages
// and the logical change together. Readers see either snapshot intact.
pub(super) fn prepare(dir: &Path, runs: &mut [Run]) -> Result<(Vec<u8>, bool)> {
    let current = serde_json::to_vec(runs)?;
    if current.len() < ROTATE {
        return Ok((current, false));
    }
    let pressure = current.len() >= PRESSURE;
    let mut changed = false;
    for run in runs.iter_mut() {
        if run.events.first().is_none_or(|e| e["type"] != "run.start") {
            continue;
        }
        let c = cursor(&run.events)?;
        let tail = &run.events[c.skip..];
        if tail.is_empty() {
            continue;
        }
        let limit = if pressure { 12 * 1024 } else { ROTATE };
        if serde_json::to_vec(tail)?.len() < limit {
            continue;
        }
        rotate(dir, run, c)?;
        changed = true;
    }
    let data = if changed {
        serde_json::to_vec(runs)?
    } else {
        current
    };
    ensure!(
        (data.len() as u64) < INDEX_LIMIT,
        "progress index too large"
    );
    Ok((data, changed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::journal::{change, compact, forget_chats, load, plan};
    use std::fs;

    fn run(key: &str) -> Run {
        let mut r = Run {
            id: key.into(),
            status: "working".into(),
            rev: 12,
            total: 2,
            qid: 1,
            question_rev: Some(11),
            results: 1,
            detailed: true,
            ..Default::default()
        };
        r.events = vec![
            json!({"type":"run.start","at":0}),
            json!({"type":"ticket.add","id":"T01","title":"A","estimateMin":15,"at":0,"status":"working"}),
            json!({"type":"ticket.add","id":"T02","title":"B","estimateMin":15,"at":0,"status":"not_started"}),
            json!({"type":"ticket.update","id":"T01","stage":"One","progress":20,"at":10000}),
            json!({"type":"ticket.update","id":"T02","status":"working","at":60000}),
            json!({"type":"ticket.update","id":"T01","status":"blocked","at":120000}),
            json!({"type":"ticket.update","id":"T02","estimateMin":13,"note":"A","at":150000}),
            json!({"type":"ticket.update","id":"T01","status":"working","at":240000,"stage":"Two"}),
            json!({"type":"ticket.update","id":"T02","status":"done","at":300000}),
            json!({"type":"ticket.update","id":"T02","note":"B","at":360000}),
            json!({"type":"deliverable.add","id":"D1","at":370000,"title":"Report","path":"report.txt"}),
            json!({"type":"question.ask","id":"Q1","at":380000,"question":"Choose","options":[]}),
        ];
        r.events.extend(activities(0));
        r
    }

    fn activities(start: u64) -> impl Iterator<Item = Value> {
        (start..start+420).map(|i|json!({"type":"activity.add","at":400000+i,"text":"x".repeat(576),"id":format!("A{i}")}))
    }

    fn restored(dir: &Path, r: &Run) -> Vec<Value> {
        let c = cursor(&r.events).unwrap();
        let mut result = Vec::new();
        for page in 0..c.pages {
            let req = json!({"generation":c.generation,"page":page});
            let body = read(dir, &r.id, &r.events, &req).unwrap();
            result.extend_from_slice(body["events"].as_array().unwrap());
        }
        result.extend_from_slice(&r.events[c.skip..]);
        result
    }

    #[test]
    fn repeated_checkpoints_preserve_clocks_history_and_decisions() -> Result<()> {
        let d = tempfile::tempdir()?;
        let dir = d.path();
        let file = dir.join("runs.json");
        let mut original = run("parallel");
        fs::write(&file, serde_json::to_vec(&[&original])?)?;
        assert!(compact(dir)?);
        assert!(!compact(dir)?);
        let mut projected = load(dir)?.remove(0);
        assert_eq!(projected.rev, original.rev);
        assert_eq!(projected.updated, original.updated);
        assert_eq!(restored(dir, &projected), original.events);
        let view = plan::view(&projected, 600000);
        assert_eq!(view["plan"], plan::view(&original, 600000)["plan"]);
        assert_eq!(view["plan"][0]["elapsedMinutes"], 8);
        assert_eq!(view["plan"][1]["elapsedMinutes"], 4);
        assert_eq!(view["plan"][0]["minutes"], Value::Null);
        assert_eq!(view["plan"][1]["minutes"], 13);
        assert_eq!(view["pendingQuestion"], "Q1");
        assert_eq!(
            projected.events.iter().filter(|e| e["id"] == "D1").count(),
            1
        );
        assert!(projected.events.len() < 25);
        assert!(read(
            dir,
            &projected.id,
            &projected.events,
            &json!({"generation":99,"page":0})
        )
        .is_err());
        assert!(read(
            dir,
            &projected.id,
            &projected.events,
            &json!({"generation":12,"page":100})
        )
        .is_err());
        projected.events.extend(activities(420));
        original.events.extend(activities(420));
        projected.rev += 1;
        fs::write(&file, serde_json::to_vec(&[&projected])?)?;
        assert!(compact(dir)?);
        let r = load(dir)?.remove(0);
        assert_eq!(restored(dir, &r), original.events);
        let answer = change(dir, &r.id, "answer", &json!({"rev":11,"answer":"Chosen"}))?;
        assert_eq!(answer["answer"], "Chosen");
        assert!(change(dir, &r.id, "answer", &json!({"rev":11,"answer":"Again"})).is_err());
        let next = load(dir)?.remove(0);
        let all = restored(dir, &next);
        assert_eq!(&all[..all.len() - 1], original.events);
        assert_eq!(all.last().unwrap()["type"], "question.answer");
        Ok(())
    }

    #[test]
    fn concurrent_maintenance_and_reports_share_the_lock() -> Result<()> {
        let d = tempfile::tempdir()?;
        let dir = d.path();
        let original = run("parallel");
        fs::write(dir.join("runs.json"), serde_json::to_vec(&[&original])?)?;
        let gate = std::sync::Barrier::new(9);
        std::thread::scope(|s| {
            for i in 0..8 {
                let ready = &gate;
                s.spawn(move || {
                    ready.wait();
                    change(
                        dir,
                        "parallel",
                        "progress_report",
                        &json!({"note":format!("report-{i}")}),
                    )
                    .unwrap();
                });
            }
            gate.wait();
            compact(dir).unwrap();
        });
        let latest = load(dir)?.remove(0);
        assert_eq!(latest.rev, original.rev + 8);
        assert_eq!(latest.question_rev, original.question_rev);
        let all = restored(dir, &latest);
        assert_eq!(&all[..original.events.len()], original.events);
        for i in 0..8 {
            let note = format!("report-{i}");
            assert_eq!(
                all.iter()
                    .filter(|e| e["type"] == "activity.add" && e["text"] == note)
                    .count(),
                1
            );
        }
        Ok(())
    }

    #[test]
    fn interrupted_rotation_keeps_index_and_orphans_invisible() -> Result<()> {
        let d = tempfile::tempdir()?;
        let dir = d.path();
        let file = dir.join("runs.json");
        let r = run("a");
        let old = serde_json::to_vec(&[&r])?;
        fs::write(&file, &old)?;
        let second = path(dir, &r.id, r.rev, 1)?;
        fs::create_dir(&second)?;
        assert!(compact(dir).is_err());
        assert_eq!(fs::read(&file)?, old);
        assert!(path(dir, &r.id, r.rev, 0)?.is_file());
        assert!(read(dir, &r.id, &r.events, &json!({"generation":12,"page":0})).is_err());
        fs::remove_dir(second)?;
        assert!(compact(dir)?);
        assert_eq!(restored(dir, &load(dir)?[0]), r.events);
        let first = path(dir, &r.id, r.rev, 0)?;
        fs::remove_file(&first)?;
        std::os::unix::fs::symlink(&file, &first)?;
        assert!(read(
            dir,
            &r.id,
            &load(dir)?[0].events,
            &json!({"generation":12,"page":0})
        )
        .is_err());
        Ok(())
    }

    #[test]
    fn deletion_removes_only_matching_history_pages() -> Result<()> {
        let d = tempfile::tempdir()?;
        let dir = d.path();
        let neighbor = run("a-1");
        fs::write(
            dir.join("runs.json"),
            serde_json::to_vec(&[run("a"), neighbor.clone()])?,
        )?;
        assert!(compact(dir)?);
        let unrelated = dir.join(".progress-1-a-12-0.json.bak");
        fs::write(&unrelated, b"unrelated")?;
        let mut runs = load(dir)?;
        forget_chats(dir, &mut runs, &["a".into()])?;
        assert!(unrelated.is_file());
        assert!(!path(dir, "a", 12, 0)?.exists());
        assert_eq!(restored(dir, &load(dir)?[0]), neighbor.events);
        Ok(())
    }
}
