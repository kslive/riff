//! Decisions are scoped to a conversation and have independent lifetimes.
//! Keep old readers safe while newer clients address a specific question.
use super::{field, recommendation, Run};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(super) struct Question {
    id: String,
    question: String,
    options: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recommend: Option<String>,
    asked: u64,
    question_rev: u64,
}

impl Run {
    pub(super) fn last_qid(&self) -> u64 {
        self.qid.max(self.question_counter.unwrap_or_default())
    }

    // Pre-list journals have the question and its lifetime in the header.
    // Preserve the original events, including any archived prefix.
    pub(super) fn restore_question(&mut self) {
        let Some(question_rev) = self.question_rev else {
            return;
        };
        if !self.pending_questions.is_empty() {
            return;
        }
        let id = format!("Q{}", self.qid);
        let event = self
            .events
            .iter()
            .rev()
            .find(|e| e["type"] == "question.ask" && e["id"] == id);
        if self.asked == 0 {
            self.asked = event.and_then(|e| e["at"].as_u64()).unwrap_or(self.updated);
        }
        self.pending_questions.push(Question {
            id,
            question: self.question.clone(),
            options: self.options.clone(),
            recommend: event
                .and_then(|e| e["recommend"].as_str())
                .map(str::to_owned),
            asked: self.asked,
            question_rev,
        });
    }

    // Legacy writes omit the id. Their revision must belong to this exact
    // projection, even if a newer question briefly obscured an older one.
    fn project_question(&mut self) -> Result<()> {
        self.answer.clear();
        if let Some(q) = self.pending_questions.last() {
            let number =
                q.id.strip_prefix('Q')
                    .context("invalid question")?
                    .parse()?;
            if self.qid != number || self.question_rev.is_none() {
                self.question_counter = Some(self.last_qid().max(number));
                self.qid = number;
                self.question_rev = Some(self.rev + 1);
            }
            self.asked = q.asked;
            self.question.clone_from(&q.question);
            self.options.clone_from(&q.options);
        } else {
            self.question_rev = None;
        }
        Ok(())
    }

    pub(super) fn ask_questions(&mut self, arg: &Value, now: u64) -> Result<()> {
        let list = if let Some(batch) = arg.get("questions") {
            ensure!(
                arg.as_object().is_some_and(|o| o.len() == 1),
                "use questions or a single question"
            );
            batch
                .as_array()
                .filter(|v| !v.is_empty())
                .context("supply at least one question")?
                .as_slice()
        } else {
            std::slice::from_ref(arg)
        };
        // The entire write is under journal.lock. A bad item aborts the
        // change before the journal or the eventId receipt is committed.
        let mut number = self.last_qid();
        for entry in list {
            ensure!(
                entry.as_object().is_some_and(|o| o
                    .keys()
                    .all(|k| matches!(k.as_str(), "question" | "options" | "recommend"))),
                "invalid question fields"
            );
            let question = field(entry, "question")?;
            let options: Vec<String> = serde_json::from_value(entry["options"].clone())?;
            ensure!(
                (2..=5).contains(&options.len())
                    && options
                        .iter()
                        .all(|s| !s.trim().is_empty() && s.chars().count() <= 160),
                "invalid options. Supply 2..5 labels of 1..160 characters"
            );
            ensure!(
                !self
                    .pending_questions
                    .iter()
                    .any(|q| q.question == question && q.options == options),
                "this question is already open. Read pendingQuestions with progress_read"
            );
            let recommend = entry
                .get("recommend")
                .map(|v| recommendation(v, &options))
                .transpose()?;
            number = number.checked_add(1).context("question id exhausted")?;
            let id = format!("Q{number}");
            let labels: Vec<_> = options
                .iter()
                .enumerate()
                .map(
                    |(i, name)| json!({"letter":((b'A'+i as u8) as char).to_string(),"label":name}),
                )
                .collect();
            let mut event = json!({"type":"question.ask","at":now,"id":id,"question":question,"title":self.title,"options":labels,"mode":"work-around"});
            if let Some(rec) = &recommend {
                event["recommend"] = json!(rec);
            }
            self.events.push(event);
            self.pending_questions.push(Question {
                id,
                question,
                options,
                recommend,
                asked: now,
                question_rev: self.rev + 1,
            });
        }
        self.project_question()
    }

    pub(super) fn record_answer(&mut self, arg: &Value, now: u64) -> Result<()> {
        let closed = "question changed or already answered";
        let rev = arg["rev"].as_u64().context(closed)?;
        let index = if let Some(id) = arg.get("questionId") {
            self.pending_questions
                .iter()
                .position(|q| id == &q.id)
                .context(closed)?
        } else {
            ensure!(
                self.pending_questions.len() == 1
                    && self.question_rev.is_some_and(|since| rev >= since)
                    && arg.get("askedAt").is_none(),
                "answer requires the open question id and current revision"
            );
            0
        };
        let q = &self.pending_questions[index];
        ensure!(
            (q.question_rev..=self.rev).contains(&rev)
                && arg.get("askedAt").is_none_or(|at| at == q.asked),
            "{closed}"
        );
        let answer = field(arg, "answer")?;
        let letter = q
            .options
            .iter()
            .position(|v| v == &answer)
            .map(|i| ((b'A' + i as u8) as char).to_string());
        self.events.push(json!({"type":"question.answer","at":now,"id":q.id,"choice":letter.as_deref().unwrap_or("other"),"words":if letter.is_none(){Some(&answer)}else{None}}));
        self.pending_questions.remove(index);
        self.project_question()?;
        // Never pair an answer with a different outstanding question.
        if self.pending_questions.is_empty() {
            self.answer = answer;
        }
        Ok(())
    }

    pub(super) fn dismiss_question(&mut self, id: &Value, now: u64) -> Result<()> {
        let index = self
            .pending_questions
            .iter()
            .position(|q| id == &q.id)
            .context("only an exact open question id can be withdrawn")?;
        self.events
            .push(json!({"type":"question.remove","at":now,"id":id}));
        self.pending_questions.remove(index);
        self.project_question()?;
        if self.pending_questions.is_empty() {
            self.question.clear();
            self.options.clear();
            self.asked = 0;
        }
        Ok(())
    }
}

pub(super) fn schema(t: &mut Value) {
    let schema = &mut t["inputSchema"];
    schema["properties"]["options"]["items"] =
        json!({"type":"string","minLength":1,"maxLength":160});
    schema["properties"]["recommend"] = json!({"type":"string","minLength":1,"maxLength":160,"description":"Optional option letter (A is first, B is second) or an exact unique option label. The user decides."});
    let single = schema.clone();
    schema["properties"]["questions"] = json!({"type":"array","minItems":1,"items":single,"description":"Independent decisions to ask together. Omit top-level question, options and recommend when using this form."});
    // Some agent drivers accept only a top-level object without oneOf.
    schema["required"] = json!([]);
}
