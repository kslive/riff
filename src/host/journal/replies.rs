//! Bound repeated tool replies independently of client snapshots and disk.
//! A current plan and a pending answer must survive a provider output limit.
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};

const EVENT_BYTES: usize = 12 * 1024;
const PLAN_BYTES: usize = 18 * 1024;

// Keep answers attributable after a new ask or a compact read. All
// decisions are retained by pages::projection, including older formats.
pub(super) fn recent_answers(run: &super::Run, value: &mut Value) {
    let mut answers = vec![];
    let mut bytes = 0;
    let mut asks = std::collections::HashMap::new();
    for event in &run.events {
        if event["type"] == "question.ask" {
            if let Some(id) = event["id"].as_str() {
                asks.insert(id, event);
            }
        }
    }
    for e in run
        .events
        .iter()
        .rev()
        .filter(|e| e["type"] == "question.answer")
    {
        let Some(id) = e["id"].as_str() else { continue };
        let ask = asks.get(id).copied().unwrap_or(&Value::Null);
        let text = e["words"].as_str().or_else(|| {
            ask["options"]
                .as_array()?
                .iter()
                .find(|o| o["letter"] == e["choice"])?["label"]
                .as_str()
        });
        let row = json!({"id":id,"question":ask["question"],"choice":e["choice"],"answer":text,"at":e["at"]});
        bytes += row.to_string().len() + 1;
        if bytes > EVENT_BYTES && !answers.is_empty() {
            value["answerGuidance"] = json!("Older answers remain available with progress_read eventOffset=0. Match question.ask and question.answer by id.");
            break;
        }
        answers.push(row);
    }
    if !answers.is_empty() {
        answers.reverse();
        value["recentAnswers"] = Value::Array(answers);
    }
}

// Only the stdio agent receives this preview. The CLI, native clients and
// explicitly requested archive pages continue to receive the original events.
pub(super) fn for_agent(name: &str, args: &Value, mut value: Value) -> Result<Value> {
    // A bare null looks like an empty or unavailable tool response in some
    // clients. Keep the raw journal and UI unchanged until the agent starts.
    if name == "progress_read" && value.is_null() {
        return Ok(json!({
            "status":"not_started","plan":[],
            "guidance":"No Riff plan exists for this chat. For multi-step work or an explicit progress request, call progress_start now, before other work. Supply title, total, steps and minutes for each step. Then mark active steps working with progress_report by id. Quick replies need no plan."
        }));
    }
    if !name.starts_with("progress_") || value.is_null() {
        return Ok(value);
    }
    if name == "progress_read" {
        if let Some(offset) = args.get("questionOffset") {
            ensure!(
                args.get("planOffset").is_none()
                    && args.get("eventOffset").is_none()
                    && args.get("page").is_none(),
                "read decisions, plan and history separately"
            );
            let rows = value["pendingQuestions"]
                .as_array()
                .context("no pending questions")?;
            let start = offset
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .filter(|&n| n < rows.len())
                .context("invalid question offset")?;
            ensure!(
                args.get("questionsRev")
                    .is_none_or(|rev| rev == &value["rev"]),
                "decisions changed. Read progress_read again"
            );
            let end = bounded_end(rows, start)?;
            let mut reply = json!({"questionsRev":value["rev"],"pendingQuestionCount":rows.len(),"questionOffset":start,"pendingQuestions":&rows[start..end]});
            if end < rows.len() {
                reply["nextQuestionOffset"] = json!(end);
            }
            return Ok(reply);
        }
        if let Some(offset) = args.get("planOffset") {
            ensure!(
                args.get("eventOffset").is_none() && args.get("page").is_none(),
                "read plan and history separately"
            );
            return plan_window(value, offset, args.get("planRev"));
        }
        if let Some(offset) = args.get("eventOffset") {
            return window(value, offset, args.get("eventCursor"));
        }
        if args["includeEvents"] == true || args.get("page").is_some() {
            return Ok(value);
        }
    }
    if let Some(rows) = value
        .get_mut("pendingQuestions")
        .and_then(Value::as_array_mut)
    {
        let end = bounded_end(rows, 0)?;
        if end < rows.len() {
            rows.truncate(end);
            value["nextQuestionOffset"] = json!(end);
            value["questionsRev"] = value["rev"].clone();
            value["questionGuidance"] = json!("More decisions are open. Use progress_read with questionOffset=nextQuestionOffset and questionsRev. Only the user can answer. Match recentAnswers by id.");
        }
    }
    let compact = compact_plan(&mut value)?;
    let pending = value["pendingQuestion"].clone();
    let Some(events) = value.get_mut("events").and_then(Value::as_array_mut) else {
        return Ok(value);
    };
    if events.len() < 2 || (serde_json::to_vec(events)?.len() <= EVENT_BYTES && !compact) {
        return Ok(value);
    }
    let total = events.len();
    let mut recent = events
        .iter()
        .rev()
        .filter(|e| e["type"] == "deliverable.add")
        .take(5)
        .cloned()
        .collect::<Vec<_>>();
    recent.reverse();
    let question = events
        .iter()
        .rev()
        .find(|e| e["type"] == "question.ask" && e["id"] == pending)
        .and_then(|e| e.get("recommend"))
        .cloned();
    // Keep run.start and its archive pointer in the documented location.
    // The skip index refers to the full live log, accessible via eventOffset.
    events.truncate(1);
    value["eventsOmitted"] = json!(total - 1);
    value["historyGuidance"] = json!("Only run.start is shown. Read the current log with progress_read eventOffset=0, then nextOffset and eventCursor. includeEvents=true returns the entire live log. For an older page add generation and page.");
    value["recentResults"] = Value::Array(recent);
    if value.get("pendingQuestion").is_some() {
        if let Some(rec) = question {
            value["recommend"] = rec;
        }
    }
    Ok(value)
}

// Never lose a step ID, status, measured progress or clock. Prefer to keep
// the active steps verbatim. Full rows are available without replaying logs.
fn compact_plan(value: &mut Value) -> Result<bool> {
    let Some(plan) = value.get_mut("plan").and_then(Value::as_array_mut) else {
        return Ok(false);
    };
    if serde_json::to_vec(plan)?.len() <= PLAN_BYTES {
        return Ok(false);
    }
    'trim: for settled_only in [true, false] {
        for keep_title in [true, false] {
            for step in plan.iter_mut() {
                if settled_only && !matches!(step["status"].as_str(), Some("done" | "skipped")) {
                    continue;
                }
                if let Some(obj) = step.as_object_mut() {
                    obj.retain(|k, _| {
                        !matches!(k.as_str(), "stage" | "detail" | "note")
                            && (keep_title || k != "title")
                    });
                }
            }
            if serde_json::to_vec(plan)?.len() <= PLAN_BYTES {
                break 'trim;
            }
        }
    }
    value["planGuidance"] = json!("Long plan. Some descriptive text is omitted. For full rows use progress_read with planOffset (zero-based), then nextPlanOffset and planRev. Keep this plan and use updates by id.");
    Ok(true)
}

fn plan_window(value: Value, offset: &Value, rev: Option<&Value>) -> Result<Value> {
    let plan = value["plan"].as_array().context("missing plan")?;
    let start = offset
        .as_u64()
        .and_then(|v| usize::try_from(v).ok())
        .filter(|&v| v < plan.len())
        .context("invalid plan offset")?;
    ensure!(
        rev.is_none_or(|v| v == &value["rev"]),
        "plan changed. Read progress_read again"
    );
    let end = bounded_end(plan, start)?;
    let mut reply = json!({"planRev":value["rev"],"planOffset":start,"total":plan.len(),"plan":&plan[start..end]});
    if end < plan.len() {
        reply["nextPlanOffset"] = json!(end);
    }
    Ok(reply)
}

fn bounded_end(rows: &[Value], start: usize) -> Result<usize> {
    let mut size = 0;
    for (i, row) in rows.iter().enumerate().skip(start) {
        size += serde_json::to_vec(row)?.len() + 1;
        if size > EVENT_BYTES && i > start {
            return Ok(i);
        }
    }
    Ok(rows.len())
}

// A rotation can replace the live projection without increasing this run's
// revision. Bind offsets to the archive boundary too. One event is indivisible.
fn window(mut value: Value, offset: &Value, cursor: Option<&Value>) -> Result<Value> {
    let events = value["events"].as_array().context("missing events")?;
    let total = events.len();
    let start = offset
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|&n| n < total)
        .context("invalid event offset")?;
    let archive = &events[0]["eventArchive"];
    let token = if value.get("page").is_some() {
        format!("page-{}-{}-{total}", value["generation"], value["page"])
    } else {
        format!(
            "live-{}-{}-{}-{}-{total}",
            value["rev"], archive["generation"], archive["pages"], archive["skip"]
        )
    };
    ensure!(
        cursor.is_none_or(|v| v == &token),
        "progress changed. Restart at eventOffset=0"
    );
    let end = bounded_end(events, start)?;
    let slice = events[start..end].to_vec();
    let v = value.as_object_mut().context("missing progress")?;
    v.retain(|k, _| matches!(k.as_str(), "id" | "generation" | "page" | "rev"));
    v.insert("eventCursor".into(), json!(token));
    v.insert("eventOffset".into(), json!(start));
    v.insert("totalEvents".into(), json!(total));
    v.insert("events".into(), Value::Array(slice));
    if end < total {
        v.insert("nextOffset".into(), json!(end));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_plan_guides_the_agent_without_creating_a_run() {
        let empty = for_agent("progress_read", &json!({}), Value::Null).unwrap();
        assert_eq!(empty["status"], "not_started");
        assert_eq!(empty["plan"], json!([]));
        assert!(empty["guidance"]
            .as_str()
            .unwrap()
            .contains("progress_start"));
        assert!(empty.get("id").is_none());
        assert_eq!(
            for_agent("other", &json!({}), Value::Null).unwrap(),
            Value::Null
        );
    }
    #[test]
    fn large_replies_keep_the_live_plan_answer_and_last_result() {
        let start = json!({"type":"run.start","eventArchive":{"generation":4,"pages":5,"skip":7}});
        let mut events = vec![start.clone()];
        for i in 0..120 {
            events.push(json!({"type":"activity.add","text":"А".repeat(150),"id":format!("A{i}")}));
        }
        events.push(json!({"type":"deliverable.add","id":"D17","title":"file","path":"result.md"}));
        events.push(json!({"type":"question.ask","id":"Q4","recommend":"B"}));
        let full = json!({"id":"test","rev":81,"plan":[{"id":"T13","stage":"ready"}],
            "events":events,"pendingQuestion":"Q4","question":"Target","options":["A","B"],
            "reviewEstimates":["T13"],"answer":"","results":17});
        let read = |args: Value| for_agent("progress_read", &args, full.clone());
        let reply = read(json!({})).unwrap();
        assert_eq!(reply["events"], json!([start]));
        assert_eq!(reply["recommend"], "B");
        assert_eq!(reply["recentResults"][0]["id"], "D17");
        for field in [
            "plan",
            "rev",
            "reviewEstimates",
            "pendingQuestion",
            "options",
            "results",
            "question",
        ] {
            assert_eq!(reply[field], full[field]);
        }
        assert!(reply.to_string().len() < 2048);
        assert_eq!(read(json!({"includeEvents":true})).unwrap(), full);
        let mut next = json!({"eventOffset":0});
        let mut recovered = vec![];
        loop {
            let slice = read(next).unwrap();
            assert_eq!(slice["eventOffset"], recovered.len());
            assert!(slice.to_string().len() <= EVENT_BYTES + 512);
            recovered.extend_from_slice(slice["events"].as_array().unwrap());
            if slice["nextOffset"].is_null() {
                break;
            }
            next = json!({"eventOffset":slice["nextOffset"],"eventCursor":slice["eventCursor"]});
        }
        assert_eq!(recovered, events);
        assert!(read(json!({"eventOffset":1,"eventCursor":"obsolete"})).is_err());
        assert!(read(json!({"eventOffset":events.len()})).is_err());
        let mut answered = full.clone();
        answered.as_object_mut().unwrap().remove("pendingQuestion");
        answered["answer"] = json!("Выбрано");
        let done = for_agent("progress_report", &Value::Null, answered).unwrap();
        assert_eq!(done["answer"], "Выбрано");
        assert!(done.get("recommend").is_none());
        let page = json!({"id":"test","generation":4,"page":3,"events":events});
        assert_eq!(
            for_agent("progress_read", &json!({"page":3}), page.clone()).unwrap(),
            page
        );
        let slice = for_agent("progress_read", &json!({"eventOffset":0,"page":3}), page).unwrap();
        assert_eq!(slice["page"], 3);
        assert_eq!(slice["generation"], 4);
        assert!(slice["nextOffset"].is_number());
        assert_eq!(
            for_agent("tasks_list", &json!({}), full.clone()).unwrap(),
            full
        );
    }
}
