//! Project the existing event log. Never replace a live run or renumber its steps.
use super::{field, Run};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

// This bounds the live plan, independent of file and worker limits. Settled
// steps keep their original IDs for history, questions and references.
pub(super) const MAX_STEPS: usize = 256;
// Match the Progress event reader. A revised total includes elapsed work,
// which can already exceed a day when a long job is still running.
const MAX_MINUTES: u64 = 100_000;
const STATUSES: [&str; 5] = ["not_started", "working", "blocked", "done", "skipped"];

#[derive(Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Ticket {
    id: String,
    title: String,
    status: String,
    minutes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<u64>,
    #[serde(skip)]
    since: u64,
    #[serde(skip)]
    spent: u64,
}

impl Ticket {
    fn settled(&self) -> bool {
        matches!(self.status.as_str(), "done" | "skipped")
    }

    fn elapsed(&self, now: u64) -> u64 {
        self.spent.saturating_add(if self.status == "working" {
            now.saturating_sub(self.since)
        } else {
            0
        })
    }

    fn apply(&mut self, e: &Value) {
        if let Some(s) = e["status"].as_str().filter(|s| *s != self.status) {
            let at = e["at"].as_u64().unwrap_or_default();
            self.spent = self.elapsed(at);
            self.since = at;
            self.status = s.to_owned();
        }
        if let Some(s) = e["title"].as_str() {
            self.title = s.to_owned();
        }
        if let Some(n) = e["estimateMin"].as_u64() {
            self.minutes = Some(n).filter(|v| *v > 0);
        }
        if let Some(s) = e["stage"].as_str() {
            self.stage = (!s.is_empty()).then(|| s.to_owned());
        }
        if let Some(s) = e["note"].as_str() {
            self.note = (!s.is_empty()).then(|| s.to_owned());
        }
        if let Some(s) = e["detail"].as_str() {
            self.detail = (!s.is_empty()).then(|| s.to_owned());
        }
        if e.get("progress").is_some() {
            self.progress = e["progress"].as_u64();
        }
        if self.settled() {
            self.progress = None;
            self.detail = None;
        }
    }
}

// Older servers synthesized exactly 15 for *every* step when minutes were
// absent. Such unmarked plans cannot be distinguished from explicit equal
// estimates. Preserve the journal and let individual corrections confirm them.
fn tickets(run: &Run) -> Vec<Ticket> {
    project(&run.events)
}

impl Run {
    // A single blocked branch does not mean the agent has run out of work.
    pub(in crate::host) fn blocked(&self) -> bool {
        if self.status != "working"
            || self.question_rev.is_some()
            || self
                .events
                .last()
                .is_some_and(|e| e["type"] == "question.answer")
        {
            return false;
        }
        let steps = tickets(self);
        steps.iter().any(|t| t.status == "blocked") && !steps.iter().any(|t| t.status == "working")
    }
}

pub(super) fn same_plan(before: &[Value], after: &[Value]) -> bool {
    project(before) == project(after)
}

// The count alone is ambiguous after parallel or out-of-order work. Use
// the same rule for tool guidance and validation to avoid a failed write.
fn sequential(list: &[Ticket], completed: u64) -> bool {
    list.iter().enumerate().all(|(i, t)| {
        if i < completed as usize {
            t.settled()
        } else if i == completed as usize {
            matches!(t.status.as_str(), "working" | "not_started")
        } else {
            t.status == "not_started"
        }
    })
}

fn project(events: &[Value]) -> Vec<Ticket> {
    let legacy = events.first().is_none_or(|e| e["estimates"] != "explicit")
        && events
            .iter()
            .filter(|e| e["type"] == "ticket.add" && e["explicit"] != true)
            .all(|e| e["estimateMin"] == 15);
    let mut list = Vec::<Ticket>::new();
    for e in events {
        let Some(id) = e["id"].as_str() else { continue };
        match e["type"].as_str() {
            Some("ticket.add") => {
                let mut t = Ticket {
                    id: id.into(),
                    status: "not_started".into(),
                    ..Default::default()
                };
                t.apply(e);
                if legacy && e["explicit"] != true {
                    t.minutes = None;
                }
                list.push(t);
            }
            Some("ticket.update") => {
                if let Some(t) = list.iter_mut().find(|t| t.id == id) {
                    t.apply(e);
                }
            }
            Some("ticket.remove") => list.retain(|t| t.id != id),
            _ => {}
        }
    }
    list
}

pub(super) fn view(run: &Run, now: u64) -> Value {
    let mut value = json!(run);
    value["remainingAttachments"] = json!(run.remaining_attachments());
    let mut review = Vec::new();
    let mut plan = Vec::new();
    let rows = tickets(run);
    if run.detailed {
        value["remainingSteps"] = json!(MAX_STEPS.saturating_sub(rows.len()));
    }
    if run.detailed && run.status != "done" && !sequential(&rows, run.step) {
        value["updateGuidance"] = json!("Parallel or out-of-order plan. Omit step. Send updates with exact ids and statuses. Only finish when all steps are done or explicitly skipped.");
    }
    for t in rows {
        let mut item = json!(t);
        let spent = t.elapsed(now);
        item["elapsedMinutes"] = json!(spent / 60000);
        if !t.settled() && t.minutes.is_none_or(|n| spent >= n.saturating_mul(60000)) {
            review.push(t.id);
        }
        plan.push(item);
    }
    value["plan"] = json!(plan);
    if !review.is_empty() && run.status != "done" {
        value["reviewEstimates"] = json!(review);
        value["action"] = json!("Reassess these steps now. Use progress_report updates with revised total minutes including work already spent, or mark completed steps done. Do not restart the plan.");
    }
    if run.question_rev.is_some() {
        value["pendingQuestion"] = json!(format!("Q{}", run.qid));
        value["questionGuidance"] = json!("Continue independent steps now. Check progress_read before acting on the decision. Only the user can answer.");
    }
    value
}

fn estimate(v: &Value) -> Result<u64> {
    v.as_u64()
        .filter(|m| (1..=MAX_MINUTES).contains(m))
        .with_context(|| format!("minutes must be whole numbers from 1 to {MAX_MINUTES}"))
}

fn title(v: &Value) -> Result<&str> {
    v.as_str()
        .map(str::trim)
        .filter(|t| !t.is_empty() && t.chars().count() <= 320)
        .context("each step needs a title of 1..320 characters")
}

fn entries<'a>(v: &'a Value, name: &str) -> Result<&'a [Value]> {
    let a = v[name]
        .as_array()
        .with_context(|| format!("provide {name} as an array"))?;
    ensure!(
        (1..=MAX_STEPS).contains(&a.len()),
        "expected 1..{MAX_STEPS} entries in {name}"
    );
    Ok(a)
}

pub(super) fn assignable(r: &Run, id: &str) -> bool {
    r.status == "working" && tickets(r).iter().any(|t| t.id == id && !t.settled())
}

pub(super) fn single_active(r: &Run) -> Option<String> {
    let mut active = tickets(r).into_iter().filter(|t| t.status == "working");
    let first = active.next()?;
    active.next().is_none().then_some(first.id)
}

pub(super) fn refine(r: &mut Run, arg: &Value, now: u64) -> Result<()> {
    ensure!(r.host_fallback, "only a provisional plan can be refined");
    let mut revised = Run {
        total: arg["total"].as_u64().context("missing total")?,
        ..Default::default()
    };
    start(&mut revised, arg, now)?;
    r.title = field(arg, "title")?;
    r.events[0]["title"] = json!(r.title);
    r.events[0]["provisional"] = json!(false);
    for mut step in revised.events {
        if r.events
            .iter()
            .any(|e| e["type"] == "ticket.add" && e["id"] == step["id"])
        {
            step["type"] = json!("ticket.update");
        }
        r.events.push(step);
    }
    for i in revised.total + 1..=r.total {
        r.events
            .push(json!({"type":"ticket.remove","at":now,"id":format!("T{i:02}")}));
    }
    r.host_fallback = false;
    r.total = revised.total;
    Ok(())
}

pub(super) fn start(r: &mut Run, arg: &Value, now: u64) -> Result<()> {
    let steps = entries(arg, "steps")?;
    let minutes = entries(arg, "minutes").context(
        "provide estimated minutes for each step based on the scope, dependencies and verification",
    )?;
    ensure!(
        steps.len() == r.total as usize && minutes.len() == steps.len(),
        "total, steps and minutes must match. Estimate each step individually"
    );
    r.detailed = true;
    for (i, (name, m)) in steps.iter().zip(minutes).enumerate() {
        r.events.push(json!({"type":"ticket.add","at":now,"id":format!("T{:02}",i+1),
            "title":title(name)?,"estimateMin":estimate(m)?,"status":if i==0{"working"}else{"not_started"}}));
    }
    Ok(())
}

fn edit(ticket: &mut Ticket, fields: &Value, now: u64, events: &mut Vec<Value>) -> Result<()> {
    let obj = fields.as_object().context("expected a step update")?;
    ensure!(obj.len() > 1, "supply changed fields with the step id");
    let mut event = json!({"type":"ticket.update","at":now,"id":ticket.id});
    for (key, value) in obj {
        match key.as_str() {
            "id" => (),
            "minutes" => {
                let m = estimate(value)?;
                if ticket.minutes != Some(m) {
                    event["estimateMin"] = json!(m);
                }
            }
            "title" => event["title"] = json!(title(value)?),
            "status" => {
                let status = value
                    .as_str()
                    .filter(|s| STATUSES.contains(s))
                    .context("invalid step status")?;
                if status != ticket.status {
                    event["status"] = json!(status);
                }
            }
            "stage" | "note" | "detail" => {
                event[key] = json!(field(fields, key)?);
            }
            "progress" => {
                ensure!(
                    value.as_u64().is_some_and(|p| p <= 100),
                    "measured progress must be 0..100"
                );
                event["progress"] = value.clone();
            }
            _ => anyhow::bail!("unknown step field"),
        }
    }
    // A concurrent check-in can explicitly confirm an unchanged status.
    // A shared activity line has no single ticket id in that case. Retain
    // the timestamp without restarting the timer or copying a global note.
    if fields["status"] == "working" && event.as_object().unwrap().len() == 3 {
        event["checkIn"] = json!(true);
    }
    if event.as_object().unwrap().len() > 3 {
        ticket.apply(&event);
        ensure!(
            event.get("progress").is_none() || ticket.status == "working",
            "report measured progress on a working step"
        );
        events.push(event);
    }
    Ok(())
}

// Persist the gap only alongside the first accepted report. A failed
// validation, an answer, and a read-only follow-up all leave it untouched.
// Ordinary status transitions also work on earlier paired clients.
pub(super) fn resume(r: &mut Run, at: u64, now: u64) {
    let active = tickets(r)
        .into_iter()
        .filter(|t| t.status == "working")
        .map(|t| t.id)
        .collect::<Vec<_>>();
    for (time, status) in [(at, "blocked"), (now, "working")] {
        for id in &active {
            r.events.push(json!({"type":"ticket.update","id":id,"at":time,"status":status,"betweenTurns":true}));
        }
    }
}

pub(super) fn report(r: &mut Run, arg: &Value, now: u64) -> Result<()> {
    ensure!(
        arg.as_object()
            .is_some_and(|obj| obj.keys().all(|k| matches!(
                k.as_str(),
                "note" | "step" | "minutes" | "updates" | "add" | "dismissQuestion"
            ))),
        "unknown report field. Use updates with step id and minutes to revise estimates"
    );
    r.note = field(arg, "note")?;
    let mut list = tickets(r);
    let mut changed = BTreeSet::new();
    if let Some(qid) = arg.get("dismissQuestion") {
        ensure!(
            r.question_rev.is_some() && qid == &format!("Q{}", r.qid),
            "only the exact current question can be withdrawn"
        );
        r.events
            .push(json!({"type":"question.remove","at":now,"id":qid}));
        r.question_rev = None;
        r.question.clear();
        r.options.clear();
        r.asked = 0;
    }
    if arg.get("minutes").is_some() {
        let minutes = entries(arg, "minutes")?;
        ensure!(
            minutes.len() == list.len(),
            "supply one estimate per existing step, or update individual ids with updates"
        );
        for (t, v) in list.iter_mut().zip(minutes).filter(|(_, v)| !v.is_null()) {
            let item = json!({"id":t.id,"minutes":v});
            edit(t, &item, now, &mut r.events)?;
        }
    }
    if arg.get("add").is_some() {
        let add = entries(arg, "add")?;
        ensure!(r.detailed, "only named plans support adding steps");
        let available = MAX_STEPS.saturating_sub(list.len());
        ensure!(
            add.len() <= available,
            "Plan limit is {MAX_STEPS} steps. Room for {available} more. No changes were saved. Read progress_read, then report existing IDs without add. Group further work into their stages."
        );
        for item in add {
            ensure!(
                item.as_object().is_some_and(|o| o.len() == 2),
                "append steps with title and minutes"
            );
            r.total += 1;
            let id = format!("T{:02}", r.total);
            let e = json!({"type":"ticket.add","at":now,"id":id,"title":title(&item["title"])?,
                "estimateMin":estimate(&item["minutes"])?,"explicit":true,"status":"not_started"});
            let mut t = Ticket {
                id,
                ..Default::default()
            };
            t.apply(&e);
            list.push(t);
            r.events.push(e);
        }
    }
    if let Some(v) = arg.get("step") {
        ensure!(
            arg.get("updates").is_none(),
            "use step for sequential work or updates for independent ids"
        );
        let step = v.as_u64().context("step must be a completed count")?;
        ensure!(step <= r.total && step >= r.step, "invalid completed count");
        if r.detailed {
            // The prefix shortcut must never close an unrelated active ticket.
            if step > r.step {
                ensure!(
                    sequential(&list, r.step),
                    "this plan is not sequential. Omit step. Use progress_report updates with exact step ids from progress_read. Working or blocked: {}",
                    list.iter().filter(|t| matches!(t.status.as_str(),"working"|"blocked")).map(|t|t.id.as_str()).collect::<Vec<_>>().join(", ")
                );
                for t in &mut list[r.step as usize..step as usize] {
                    let update = json!({"id":t.id,"status":"done"});
                    edit(t, &update, now, &mut r.events)?;
                }
            }
            // A global note should not be attributed to an arbitrary
            // concurrent step when the completed count hasn't changed.
            let single = list.iter().filter(|t| t.status == "working").count() == 1;
            if let Some(t) = list.get_mut(step as usize) {
                if step > r.step || single && t.status == "working" {
                    let update = json!({"id":t.id,"status":"working","note":r.note});
                    edit(t, &update, now, &mut r.events)?;
                }
            }
        } else {
            // Pre-existing summary plans have a single aggregate ticket.
            r.events
                .push(json!({"type":"ticket.update","at":now,"id":"T01",
                "detail":format!("{step} / {}",r.total),"progress":step*100/r.total}));
        }
        r.step = step;
    }
    if arg.get("updates").is_some() {
        for update in entries(arg, "updates")? {
            let id = update["id"]
                .as_str()
                .context("supply the step id from progress_read")?;
            ensure!(changed.insert(id), "duplicate step id");
            let ticket = list
                .iter_mut()
                .find(|t| t.id == id)
                .context("unknown step id. Check progress_read")?;
            ensure!(
                r.detailed || update.get("status").is_none(),
                "use step for an older summary plan"
            );
            ensure!(
                arg.get("minutes").is_none() || update.get("minutes").is_none(),
                "use one estimate format per report"
            );
            edit(ticket, update, now, &mut r.events)?;
        }
        r.step = if r.detailed {
            list.iter().filter(|t| t.settled()).count() as u64
        } else {
            r.step
        };
    }
    r.events
        .push(json!({"type":"ticker.set","at":now,"text":r.note}));
    let mut activity =
        json!({"type":"activity.add","at":now,"id":format!("A{}",r.rev),"text":r.note});
    if changed.len() == 1 {
        activity["ticket"] = json!(changed.first());
    }
    r.events.push(activity);
    Ok(())
}

pub(super) fn finish(r: &mut Run, now: u64) -> Result<()> {
    ensure!(r.question_rev.is_none(), "a decision remains open. Continue independent work. Withdraw an obsolete question by exact id with progress_report");
    let remaining = tickets(r)
        .into_iter()
        .filter(|t| !t.settled())
        .map(|t| t.id)
        .collect::<Vec<_>>();
    ensure!(r.step == r.total && (!r.detailed || remaining.is_empty()),
        "unfinished steps remain ({}). Use progress_report to update actual statuses, append scope or revise minutes in this plan", remaining.join(", "));
    if !r.detailed {
        r.events
            .push(json!({"type":"ticket.update","at":now,"id":"T01","status":"done"}));
    }
    r.status = "done".into();
    Ok(())
}

pub(super) fn schema(t: &mut Value) {
    let minutes = json!({"type":"integer","minimum":1,"maximum":MAX_MINUTES});
    let title = json!({"type":"string","minLength":1,"maxLength":320});
    let text = json!({"type":"string","minLength":1,"maxLength":640});
    let array = |items: Value, description: &str| json!({"type":"array","minItems":1,"maxItems":MAX_STEPS,"items":items,"description":description});
    if t["name"] == "progress_start" {
        t["inputSchema"]["required"] = json!(["title", "total", "steps", "minutes"]);
        let p = &mut t["inputSchema"]["properties"];
        p["total"] = json!({"type":"integer","minimum":1,"maximum":MAX_STEPS});
        p["steps"] = array(
            title,
            "Every step in the current scope, including verification. The first starts working.",
        );
        p["minutes"] = array(minutes, "Realistic whole minutes per step in the same order. Estimate scope, checks and uncertainty individually. No defaults.");
    } else {
        t["inputSchema"]["required"] = json!(["note"]);
        let p = &mut t["inputSchema"]["properties"];
        p["step"]["description"] = json!("Optional sequential shortcut only. Number of completed steps from the start. Omit when using updates.");
        p["minutes"] = array(json!({"type":["integer","null"],"minimum":1,"maximum":MAX_MINUTES}),"Revise total minutes per existing step in order. Null keeps a value. Include time already spent.");
        p["updates"] = array(json!({"type":"object","additionalProperties":false,"required":["id"],"properties":{
            "id":{"type":"string","description":"Exact id from progress_read, e.g. T03"},
            "status":{"type":"string","enum":STATUSES},"title":title,"minutes":minutes,"stage":text,"note":text,
            "progress":{"type":"integer","minimum":0,"maximum":100,"description":"Only measured percent of an active job"},"detail":text
        }}), "Update individual steps in any order. Multiple steps may work at once. Set minutes to re-estimate a step in place. Omitted fields stay unchanged.");
        p["add"] = array(
            json!({"type":"object","additionalProperties":false,"required":["title","minutes"],"properties":{"title":title,"minutes":minutes}}),
            "Append newly discovered steps without restarting.",
        );
        p["dismissQuestion"] = json!({"type":"string","pattern":"^Q[1-9][0-9]*$","description":"Withdraw only a question that is no longer needed, with the reason in note. Never use as an answer or approval."});
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::journal::{agent_call, change, load};

    fn new_plan() -> Value {
        json!({"title":"Build","steps":["Research","Build","Check"],"minutes":[3,24,7],"total":3})
    }

    #[test]
    fn parallel_check_ins_preserve_elapsed_time_and_distinct_steps() {
        let mut r = Run {
            total: 3,
            events: vec![json!({"type":"run.start","at":0,"estimates":"explicit"})],
            ..Default::default()
        };
        start(&mut r, &new_plan(), 0).unwrap();
        report(
            &mut r,
            &json!({"note":"Start two","updates":[
            {"id":"T02","status":"working"},{"id":"T03","status":"working"}]}),
            60_000,
        )
        .unwrap();
        let prior = r.events.len();
        report(
            &mut r,
            &json!({"note":"Two checks","updates":[
            {"id":"T01","status":"working"},{"id":"T02","status":"working"}]}),
            180_000,
        )
        .unwrap();
        let ids = r.events[prior..]
            .iter()
            .filter(|e| e["checkIn"] == true)
            .map(|e| e["id"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(ids, ["T01", "T02"]);
        let plan = view(&r, 240_000);
        assert!(plan["updateGuidance"].is_string());
        assert_eq!(plan["plan"][0]["elapsedMinutes"], 4);
        assert_eq!(plan["plan"][1]["elapsedMinutes"], 3);
        assert_eq!(plan["plan"][2]["elapsedMinutes"], 3);
    }

    #[test]
    fn new_plans_need_estimates_and_partial_finishes_are_atomic() {
        let temp = tempfile::tempdir().unwrap();
        let call = |op, arg| agent_call(temp.path(), "chat-one", op, &arg);
        let mut bad = new_plan();
        bad.as_object_mut().unwrap().remove("minutes");
        assert!(call("progress_start", bad).is_err());
        for v in [
            json!(null),
            json!("8"),
            json!([]),
            json!([1, 2]),
            json!([0, 5, 7]),
            json!([2, 4, MAX_MINUTES + 1]),
        ] {
            let mut bad = new_plan();
            bad["minutes"] = v;
            assert!(call("progress_start", bad).is_err());
        }
        let mut good = new_plan();
        good["minutes"] = json!([15, 15, 15]);
        let started = call("progress_start", good).unwrap();
        assert_eq!(started["plan"][1]["minutes"], 15);
        for bad in [
            json!({"note":"x","updates":[{"id":"T02","minutes":3},{"id":"T04","minutes":7}]}),
            json!({"note":"x","updates":[{"id":"T02","minutes":3},{"id":"T02","minutes":2}]}),
            json!({"note":"x","updates":[{"id":"T02","status":"finished"}]}),
            json!({"note":"x","updates":[{"id":"T01","progress":101}]}),
            json!({"note":"x","estimateMin":48}),
            json!({"note":"x","updates":[{"id":"T02","progress":40}]}),
            json!({"note":"x","add":[{"title":"extra","minutes":0}]}),
            json!({"note":"x","minutes":[32,4,0]}),
        ] {
            assert!(call("progress_report", bad).is_err());
        }
        assert!(call("progress_finish", json!({"note":"early"})).is_err());
        assert_eq!(call("progress_read", json!({})).unwrap(), started);
    }

    #[test]
    fn parallel_steps_and_live_revisions_preserve_question_and_order() {
        let temp = tempfile::tempdir().unwrap();
        let call = |op, arg| agent_call(temp.path(), "chat-plan", op, &arg);
        let ask = json!({"question":"Choose","options":["A","B"]});
        let start = call("progress_start", new_plan()).unwrap();
        let question = call("progress_question", ask.clone()).unwrap();
        assert_eq!(question["status"], "working");
        assert_eq!(question["pendingQuestion"], "Q1");
        assert!(call("progress_question", ask.clone()).is_err());
        let next = call(
            "progress_report",
            json!({"note":"Checking",
            "updates":[{"id":"T03","status":"working","stage":"Verify","progress":32},
                {"id":"T02","minutes":38,"title":"Compile"}]}),
        )
        .unwrap();
        assert_eq!(next["plan"][0]["status"], "working");
        assert_eq!(next["plan"][2]["status"], "working");
        assert_eq!(next["plan"][2]["progress"], 32);
        assert!(call("progress_report", json!({"step":1,"note":"Wrong order"})).is_err());
        let revised = call(
            "progress_report",
            json!({"note":"New scope",
            "minutes":[null,44,10],"add":[{"title":"Sign","minutes":12}]}),
        )
        .unwrap();
        assert_eq!(revised["total"], 4);
        assert_eq!(revised["plan"][1]["title"], "Compile");
        assert_eq!(revised["plan"][1]["minutes"], 44);
        assert_eq!(revised["started"], start["started"]);
        assert_eq!(revised["questionRev"], question["rev"]);
        assert_eq!(revised["plan"][2]["progress"], 32);
        let done = call(
            "progress_report",
            json!({"note":"Check passed",
            "updates":[{"id":"T03","status":"done"},{"id":"T01","status":"blocked"}]}),
        )
        .unwrap();
        assert_eq!(done["step"], 1);
        assert_eq!(done["plan"][2]["status"], "done");
        assert_eq!(done["plan"][1]["status"], "not_started");
        let answer = |rev| {
            change(
                temp.path(),
                "chat-plan",
                "answer",
                &json!({"rev":rev,"answer":"B"}),
            )
        };
        assert!(answer(start["rev"].clone()).is_err());
        assert_eq!(answer(question["rev"].clone()).unwrap()["answer"], "B");
        assert!(answer(revised["rev"].clone()).is_err());
        call("progress_question", ask).unwrap();
        assert!(answer(done["rev"].clone()).is_err());
        let revised = call("progress_report",json!({"dismissQuestion":"Q2","note":"No longer needed",
            "updates":[{"id":"T03","status":"working"},{"id":"T01","status":"done"},{"id":"T02","status":"working"}]})).unwrap();
        assert_eq!(revised["step"], 1);
        assert!(revised["pendingQuestion"].is_null());
        assert!(answer(revised["rev"].clone()).is_err());
        call("progress_report",json!({"note":"Verified","updates":[
            {"id":"T03","status":"done"},{"id":"T04","status":"skipped"},{"id":"T02","status":"done"}]})).unwrap();
        let closed = call("progress_finish", json!({"note":"ok"})).unwrap();
        assert_eq!(closed["step"], 4);
        assert_eq!(closed["plan"][3]["status"], "skipped");
        assert_eq!(
            closed["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|e| e["type"] == "question.answer")
                .count(),
            1
        );
    }

    #[test]
    fn old_unconfirmed_estimates_are_repairable_without_touching_original_events() {
        let d = tempfile::tempdir().unwrap();
        let old = json!({"id":"chat-old","status":"waiting","rev":8,"qid":4,"question":"Which?", "options":["a","b"],
            "results":1, "step":1, "total":2, "detailed":true,"events":[
            {"type":"run.start","at":1},
            {"type":"ticket.add","id":"T01","at":1,"title":"Read","status":"working","estimateMin":15},
            {"type":"ticket.add","id":"T02","at":1,"title":"Test","status":"not_started","estimateMin":15},
            {"type":"ticket.update","id":"T01","at":120001,"status":"done"},
            {"type":"ticket.update","id":"T02","at":120001,"status":"working"},
            {"type":"deliverable.add","id":"D1","at":120002},
            {"type":"question.ask","id":"Q4","at":120003}]});
        std::fs::write(d.path().join("runs.json"), json!([old]).to_string()).unwrap();
        let r = load(d.path()).unwrap().remove(0);
        let first = view(&r, 180001);
        assert_eq!(first["plan"][0]["elapsedMinutes"], 2);
        assert_eq!(first["reviewEstimates"], json!(["T02"]));
        assert!(first["plan"][0]["minutes"].is_null());
        let edited = change(
            d.path(),
            "chat-old",
            "progress_report",
            &json!({"note":"revised","minutes":[null,45]}),
        )
        .unwrap();
        assert_eq!(edited["step"], 1);
        assert_eq!(edited["results"], 1);
        assert_eq!(edited["plan"][1]["minutes"], 45);
        assert_eq!(edited["pendingQuestion"], "Q4");
        assert!(edited["events"]
            .as_array()
            .unwrap()
            .starts_with(old["events"].as_array().unwrap()));
        assert!(change(
            d.path(),
            "chat-old",
            "answer",
            &json!({"rev":8,"answer":"a"})
        )
        .is_ok());
    }
}
