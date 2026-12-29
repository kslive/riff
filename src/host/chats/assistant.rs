//! Assistant conversations live on the primary. A job addresses one immutable
//! (Mac key, conversation, turn nonce) tuple. Polling a job never re-sends it.
use super::{Chats, Message, Options};
use crate::host::{journal, preferences::Preferences, routes::Directory};
use crate::wire::random;
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const PREFIX: &str = "chat-hub-";
pub fn reserved(id: &str) -> bool {
    id.starts_with(PREFIX)
}
fn key(profile: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut digest = std::collections::hash_map::DefaultHasher::new();
    profile.hash(&mut digest);
    format!("{PREFIX}{:016x}", digest.finish())
}
fn active(status: &Value) -> bool {
    matches!(
        status.as_str(),
        Some("sent" | "working" | "queued" | "waiting" | "offline")
    )
}
fn identity(v: &Value) -> Result<(&str, &str)> {
    let host = v["host"]
        .as_str()
        .filter(|v| v.len() == 43)
        .context("invalid Mac")?;
    let chat = v["chat"]
        .as_str()
        .filter(|v| journal::id(v) && v.starts_with("chat-") && !reserved(v))
        .context("invalid chat")?;
    Ok((host, chat))
}
fn same(a: &Value, b: &Value) -> bool {
    a["host"] == b["host"] && a["chat"] == b["chat"]
}
// Treat ambiguous or negative requests conservatively even if a model calls
// the tool. A status question must not turn into a command by substring match.
fn asks_to_send(text: &str) -> bool {
    if text.contains('?') {
        return false;
    }
    let mut action = false;
    for word in text.split(|c: char| !c.is_alphanumeric()) {
        if matches!(
            word,
            "статус"
                | "статусы"
                | "только"
                | "как"
                | "не"
                | "ничего"
                | "нет"
                | "зачем"
                | "можно"
                | "ли"
                | "status"
                | "how"
                | "never"
                | "not"
                | "without"
                | "don"
        ) {
            return false;
        }
        action |= matches!(
            word,
            "отправь"
                | "проверь"
                | "запусти"
                | "передай"
                | "напиши"
                | "сделай"
                | "попроси"
                | "исправь"
                | "обнови"
                | "собери"
                | "протестируй"
                | "check"
                | "send"
                | "run"
                | "fix"
        );
    }
    action
}
fn named_sessions<'a>(rows: &'a [Value], text: &str) -> Vec<&'a Value> {
    let mentions = |r: &&Value, key: &str| {
        let n = r[key].as_str().unwrap_or_default().trim().to_lowercase();
        n.chars().count() >= 3 && text.contains(&n)
    };
    let named_host = rows.iter().any(|r| mentions(&r, "mac"));
    rows.iter()
        .filter(|r| (!named_host || mentions(r, "mac")) && mentions(r, "title"))
        .collect()
}
// Search before slicing so a rarely used chat can always be addressed.
// Bound both row count and serialized size for the local control channel.
fn session_page(rows: Vec<Value>, args: &Value, assistant: bool) -> Result<Value> {
    let query = args["query"].as_str().unwrap_or("");
    ensure!(query.chars().count() <= 160, "search too long");
    let clean = |s: &str| s.to_lowercase().replace('ё', "е");
    let q = clean(query);
    let offset = args["offset"].as_u64().unwrap_or(0).min(65536) as usize;
    let host = args["host"].as_str().filter(|s| !s.is_empty());
    let mut page = Vec::new();
    let mut bytes = 0;
    for mut item in rows
        .into_iter()
        .filter(|row| {
            if host.is_some_and(|h| row["host"] != h)
                || (args["waiting"] == true
                    && row["status"] != "waiting"
                    && row["pendingQuestion"] != true)
            {
                return false;
            }
            if q.is_empty() {
                return true;
            }
            let search = clean(
                &["title", "mac", "project", "provider"]
                    .iter()
                    .filter_map(|k| row[k].as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            );
            q.split_whitespace().all(|word| search.contains(word))
        })
        .skip(offset)
        .take(48)
    {
        if !assistant && item["status"] != "waiting" && item["pendingQuestion"] != true {
            if let Some(obj) = item.as_object_mut() {
                obj.remove("summary");
            }
        }
        bytes += serde_json::to_vec(&item)?.len() + 1;
        if bytes > 108 * 1024 {
            break;
        }
        page.push(item);
    }
    Ok(Value::Array(page))
}
struct Remote {
    at: Instant,
    loading: bool,
    rows: Vec<Value>,
}
#[derive(Default)]
struct Ledger {
    remotes: BTreeMap<String, Remote>,
    jobs: VecDeque<Value>,
}
pub(super) struct Hub {
    pub(super) own: String,
    pub(super) peers: Directory,
    ledger: Arc<Mutex<Ledger>>,
}
impl Hub {
    pub(super) fn restore_jobs(&self, id: &str, jobs: Vec<Value>) {
        let mut l = self.ledger.lock().unwrap();
        for mut j in jobs
            .into_iter()
            .filter(|j| j["room"] == id && identity(j).is_ok())
        {
            if j["status"] == "sent" {
                j["status"] = json!("offline")
            }
            if l.jobs.len() < 64 {
                l.jobs.push_back(j)
            }
        }
    }
    pub(super) fn handed_off(&self, room: &str, nonce: &str) -> bool {
        self.ledger
            .lock()
            .unwrap()
            .jobs
            .iter()
            .rev()
            .any(|j| j["room"] == room && j["nonce"] == nonce)
    }
    pub(super) fn proposal(&self, room: &str) -> Option<String> {
        self.ledger
            .lock()
            .unwrap()
            .jobs
            .iter()
            .rev()
            .find(|j| j["room"] == room && j["status"] == "proposal")?["id"]
            .as_str()
            .map(str::to_owned)
    }
    pub(super) fn jobs(&self, id: &str) -> Vec<Value> {
        self.ledger
            .lock()
            .unwrap()
            .jobs
            .iter()
            .filter(|j| j["room"] == id)
            .cloned()
            .collect()
    }
    // One cached request per Mac combines the index and receipts across
    // all rooms and mobile devices. No peer I/O on the UI snapshot thread.
    fn tick(&self, all: bool) {
        let peers = self.peers.all();
        let mut ledger = self.ledger.lock().unwrap();
        ledger
            .remotes
            .retain(|host, _| peers.iter().any(|(h, _)| h == host));
        for j in ledger.jobs.iter_mut().filter(|j| active(&j["status"])) {
            if j["host"] != self.own && !peers.iter().any(|(h, _)| j["host"] == *h) {
                j["status"] = json!("offline")
            }
        }
        for (host, client) in peers {
            if ledger
                .remotes
                .get(&host)
                .is_some_and(|r| r.loading || r.at.elapsed() < Duration::from_millis(1250))
            {
                continue;
            }
            let queries = queries(&ledger, &host);
            if !all && queries.is_empty() {
                continue;
            }
            let shared = self.ledger.clone();
            let entry = ledger
                .remotes
                .entry(host.clone())
                .or_insert_with(|| Remote {
                    loading: false,
                    at: Instant::now(),
                    rows: vec![],
                });
            entry.loading = true;
            std::thread::spawn(move || {
                let answer = client
                    .call(json!({"type":"assistant_index","queries":queries}))
                    .ok();
                let mut l = shared.lock().unwrap();
                let Some(entry) = l.remotes.get_mut(&host) else {
                    return;
                };
                entry.at = Instant::now();
                entry.loading = false;
                entry.rows = answer
                    .as_ref()
                    .and_then(|v| v["sessions"].as_array())
                    .into_iter()
                    .flatten()
                    .take(256)
                    .map(|row| {
                        let mut r = row.clone();
                        if let Some(obj) = r.as_object_mut() {
                            obj.insert("host".into(), json!(host));
                        }
                        r
                    })
                    .filter(|v| identity(v).is_ok())
                    .collect();
                apply_receipts(&mut l, &host, &queries, answer.as_ref());
            });
        }
    }
    fn sessions(&self, chats: &Chats, opt: &Options, wait: bool) -> Vec<Value> {
        self.tick(true);
        let mut result = chats.index(opt, &self.own, &[])["sessions"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if wait {
            let until = Instant::now() + Duration::from_millis(1250);
            while Instant::now() < until
                && self
                    .ledger
                    .lock()
                    .unwrap()
                    .remotes
                    .values()
                    .any(|v| v.loading && v.rows.is_empty())
            {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        let ledger = self.ledger.lock().unwrap();
        for host in ledger.remotes.values() {
            result.extend(host.rows.iter().cloned())
        }
        result.sort_by_key(|r| std::cmp::Reverse(r["updated"].as_u64().unwrap_or(0)));
        result
    }
    fn send(&self, chats: &Chats, opt: &Options, job: &Value) -> Result<Value> {
        let (host, chat) = identity(job)?;
        let payload =
            json!({"type":"assistant_deliver","chat":chat,"nonce":job["id"],"text":job["prompt"]});
        let receipt = if host == self.own {
            chats.deliver(opt, &payload)
        } else {
            self.peers.client(host).and_then(|peer| peer.call(payload))
        };
        let mut l = self.ledger.lock().unwrap();
        let row = l
            .jobs
            .iter_mut()
            .find(|r| r["id"] == job["id"])
            .context("unknown job")?;
        if receipt.is_err() {
            // The remote may have accepted the turn despite the lost reply.
            // Query this nonce only. Never retry a mutation to infer success.
            row["status"] = json!("offline");
            row["note"] = json!("Проверяю доставку");
        } else if row["status"] == "sent" {
            row["status"] = json!("queued");
        }
        Ok(row.clone())
    }
    fn propose(
        &self,
        chats: &Chats,
        opt: &Options,
        parent: &str,
        user: &Message,
        args: &Value,
    ) -> Result<Value> {
        let (host, chat) = identity(args)?;
        let text = args["text"]
            .as_str()
            .map(str::trim)
            .filter(|v| !v.is_empty() && v.len() <= 8000)
            .context("missing prompt")?;
        let rows = self.sessions(chats, opt, true);
        let target = rows
            .iter()
            .find(|t| same(t, args))
            .context("Нет такого чата на подключённом Маке")?;
        let instruction = user.text.to_lowercase();
        let matches = named_sessions(&rows, &instruction);
        let by_name = matches.len() == 1 && same(matches[0], args);
        let chosen = user.target.is_object();
        ensure!(
            !chosen || same(&user.target, args),
            "Используй выбранный пользователем чат"
        );
        // A status lookup or an ambiguous match is never permission to send.
        let direct = (chosen || by_name) && asks_to_send(&instruction);
        let mut l = self.ledger.lock().unwrap();
        let mut existing = l
            .jobs
            .iter()
            .filter(|v| v["room"] == parent && v["nonce"] == user.nonce);
        if let Some(prev) = existing.find(|v| same(v, args)) {
            ensure!(
                prev["prompt"] == text,
                "Поручение уже отправлено в этот чат"
            );
            return Ok(prev.clone());
        }
        ensure!(
            l.jobs
                .iter()
                .filter(|v| v["room"] == parent && v["nonce"] == user.nonce)
                .count()
                < 8,
            "too many destinations"
        );
        if l.jobs.len() >= 64 {
            let old = l
                .jobs
                .iter()
                .position(|v| !active(&v["status"]) && v["status"] != "proposal")
                .context("Слишком много активных поручений")?;
            l.jobs.remove(old);
        }
        let id = format!(
            "job-{}",
            random()?[..16]
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        );
        let job = json!({"id":id,"room":parent,"nonce":user.nonce,"host":host,"chat":chat,"prompt":text,
            "mac":target["mac"],"provider":target["provider"],"title":target["title"],"status":if direct{"sent"}else{"proposal"}});
        l.jobs.push_back(job.clone());
        drop(l);
        if direct {
            self.send(chats, opt, &job)
        } else {
            Ok(job)
        }
    }
}
fn queries(l: &Ledger, host: &str) -> Vec<Value> {
    l.jobs
        .iter()
        .filter(|j| j["host"] == host && active(&j["status"]) && j["status"] != "sent")
        .map(|j| json!({"id":j["id"],"chat":j["chat"]}))
        .collect()
}
fn apply_receipts(l: &mut Ledger, host: &str, queries: &[Value], response: Option<&Value>) {
    let table = response.and_then(|r| r["receipts"].as_object());
    for row in l
        .jobs
        .iter_mut()
        .filter(|j| j["host"] == host && active(&j["status"]))
    {
        if !queries.iter().any(|q| q["id"] == row["id"]) {
            continue;
        }
        let Some(table) = table else {
            row["status"] = json!("offline");
            continue;
        };
        let Some(receipt) = row["id"].as_str().and_then(|id| table.get(id)) else {
            row["status"] = json!("error");
            row["note"] = json!("Доставка не подтверждена. Проверь исходный чат.");
            continue;
        };
        row["status"] = receipt["status"].clone();
        row["note"] = receipt["note"].clone();
        row["result"] = receipt["result"].clone();
    }
}
impl Chats {
    pub fn enable_hub(&self, own: String, peers: Directory) {
        let _ = self.1.set(Hub {
            own,
            peers,
            ledger: Default::default(),
        });
    }
    pub fn index(&self, opt: &Options, key: &str, queries: &[Value]) -> Value {
        let prefs = Preferences::load(opt).unwrap_or_default();
        let runs: HashMap<_, _> = journal::load(&opt.state)
            .unwrap_or_default()
            .into_iter()
            .filter(|r| r.question_rev.is_some())
            .map(|r| (r.id, r.question))
            .collect();
        let all = self.0.lock().unwrap();
        let mut rows = Vec::new();
        let mut receipts = BTreeMap::new();
        for t in all.values() {
            let s = &t.session;
            if s.parent.is_some() || reserved(&s.id) {
                continue;
            }
            let waiting = runs.get(&s.id).map(String::as_str).or_else(|| {
                s.permission
                    .as_ref()
                    .map(|_| "Нужно разрешение в исходном чате")
            });
            let needs_input = waiting.is_some() && (s.permission.is_some() || !t.running);
            let status = if needs_input { "waiting" } else { s.status };
            rows.push(json!({"host":key,"mac":prefs.name(opt),"chat":s.id,"title":prefs.organization.aliases.get(&s.id).unwrap_or(&s.title),"provider":s.agent,"project":s.project,
                "status":status,"pendingQuestion":runs.contains_key(&s.id),"updated":s.updated,"summary":waiting.unwrap_or(&s.last_public)}));
            for q in queries.iter().take(64).filter(|q| q["chat"] == s.id) {
                if let Some(r) = t.receipts.iter().find(|r| q["id"] == r.nonce) {
                    let needs_input = needs_input
                        && r.status != "queued"
                        && t.receipts.back().is_some_and(|end| end.nonce == r.nonce);
                    receipts.insert(&r.nonce,json!({"status":if needs_input{"waiting"}else{r.status},"result":r.result.chars().take(1400).collect::<String>(),"note":if needs_input{waiting}else{None}}));
                }
            }
        }
        json!({"sessions":rows,"receipts":receipts})
    }
    pub fn deliver(&self, opt: &Options, v: &Value) -> Result<Value> {
        let id = v["chat"]
            .as_str()
            .filter(|v| !reserved(v))
            .context("missing destination")?;
        let request = {
            let all = self.0.lock().unwrap();
            let t = all
                .get(id)
                .filter(|t| t.session.parent.is_none())
                .context("unknown destination")?;
            let s = &t.session;
            ensure!(
                v["nonce"].as_str().is_some_and(|n| n.starts_with("job-")),
                "invalid job id"
            );
            let (model, effort, tier) = match &s.choice {
                Some(c) => (&c.model, &c.effort, &c.service_tier),
                None => (&s.model, &s.effort, &s.service_tier),
            };
            json!({"id":id,"nonce":v["nonce"],"text":v["text"],"profile":s.profile,"model":model,"plan":s.plan,
                "effort":effort,"serviceTier":tier,"choiceRev":s.choice_rev(),"cwd":s.cwd,"permissionMode":"ask"})
        };
        self.submit(opt, &request, None, None)
    }
    pub fn assistant_turn(&self, opt: &Options, v: &Value) -> Result<Value> {
        let h = self
            .1
            .get()
            .context("Ассистент доступен на основном Маке")?;
        let profile = v["profile"].as_str().context("Нет агента")?;
        let mut target = Value::Null;
        if !v["target"].is_null() {
            let (host, chat) = identity(&v["target"])?;
            ensure!(
                h.sessions(self, opt, true)
                    .iter()
                    .any(|t| same(t, &v["target"])),
                "Чат больше недоступен"
            );
            target = json!({"host":host,"chat":chat})
        }
        let id = key(profile);
        if target.is_null() {
            let text = v["text"].as_str().unwrap_or_default().to_lowercase();
            if asks_to_send(&text) {
                let rows = h.sessions(self, opt, true);
                let choices = named_sessions(&rows, &text);
                if choices.len() > 1 {
                    let options = choices
                        .iter()
                        .take(32)
                        .map(|t| {
                            json!({
                                "host":t["host"],"chat":t["chat"],"title":t["title"],
                                "mac":t["mac"],"provider":t["provider"],"project":t["project"],
                            })
                        })
                        .collect::<Vec<_>>();
                    return Ok(json!({"choose":options}));
                }
            }
        }
        let request = json!({"id":id,"profile":profile,"text":v["text"],"replyTo":v["replyTo"],"model":v["model"],"effort":v["effort"],"serviceTier":v["serviceTier"],"choiceRev":v["choiceRev"],"nonce":v["nonce"],"target":target});
        self.submit(opt, &request, None, None)
    }
    pub fn assistant_decide(&self, opt: &Options, v: &Value) -> Result<Value> {
        let h = self.1.get().context("not primary")?;
        let approve = v["approve"].as_bool().context("missing decision")?;
        let mut l = h.ledger.lock().unwrap();
        let job = l
            .jobs
            .iter_mut()
            .find(|j| j["id"] == v["job"] && j["status"] == "proposal")
            .context("Поручение уже обработано")?;
        job["status"] = json!(if approve { "sent" } else { "denied" });
        let job = job.clone();
        drop(l);
        // Persist the user's one-time decision before delivering the instruction.
        // On restart a pending delivery is looked up by nonce, never repeated.
        if let Some(task) = self
            .0
            .lock()
            .unwrap()
            .get_mut(job["room"].as_str().context("missing room")?)
        {
            self.checkpoint(task);
        }
        if approve {
            h.send(self, opt, &job)
        } else {
            Ok(job)
        }
    }
    pub(super) fn visible_tasks(&self, opt: &Options, args: &Value) -> Result<Value> {
        let entries = if let Some(h) = self.1.get() {
            h.sessions(self, opt, true)
        } else {
            self.index(opt, "local", &[])["sessions"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        };
        // A regular agent sees identifiers, task state and outstanding questions,
        // never the latest reply of an unrelated conversation.
        session_page(entries, args, false)
    }
    pub(super) fn assistant_action(
        &self,
        opt: &Options,
        parent: &str,
        user: &Message,
        name: &str,
        args: &Value,
    ) -> Result<Value> {
        let h = self.1.get().context("not primary")?;
        ensure!(
            reserved(parent) && !user.nonce.is_empty(),
            "requires the assistant room"
        );
        match name {
            "workspace_sessions" => session_page(h.sessions(self, opt, true), args, true),
            "workspace_prompt" => h.propose(self, opt, parent, user, args),
            "workspace_status" => {
                let _ = self.dashboard(opt, false);
                let l = h.ledger.lock().unwrap();
                Ok(json!(l
                    .jobs
                    .iter()
                    .rev()
                    .filter(|j| j["room"] == parent)
                    .take(12)
                    .collect::<Vec<_>>()))
            }
            _ => bail!("unknown assistant action"),
        }
    }
    pub fn dashboard(&self, opt: &Options, visible: bool) -> Value {
        let Some(h) = self.1.get() else {
            return Value::Null;
        };
        let sessions = if visible {
            h.sessions(self, opt, false)
        } else {
            h.tick(false);
            vec![]
        };
        let lookups = queries(&h.ledger.lock().unwrap(), &h.own);
        if !lookups.is_empty() {
            let index = self.index(opt, &h.own, &lookups);
            apply_receipts(
                &mut h.ledger.lock().unwrap(),
                &h.own,
                &lookups,
                Some(&index),
            );
        }
        let all = self.0.lock().unwrap();
        let l = h.ledger.lock().unwrap();
        let rooms=all.values().filter(|t|reserved(&t.session.id)).map(|t|{
            let s=&t.session;
            let jobs=l.jobs.iter().filter(|j|j["room"]==s.id).filter(|j|visible||active(&j["status"])||j["status"]=="proposal").collect::<Vec<_>>();
            let messages=if visible{s.history.iter().enumerate().filter(|(_,v)|matches!(v.role,"user"|"assistant"|"notice")).rev().take(24).map(|(i,m)|{
                let mut row=json!(m);
                row["index"]=json!(s.archived+i as u64);
                row
            }).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>()}else{vec![]};
            json!({"id":s.id,"rev":s.rev,"profile":s.profile,"model":s.model,"effort":s.effort,"serviceTier":s.service_tier,"choice":s.choice,"messages":messages,"status":s.status,"permission":s.permission,"jobs":jobs})
        }).collect::<Vec<_>>();
        json!({"sessions":sessions,"rooms":rooms})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn search_first_and_bound_cross_mac_metadata() {
        let rows=(0..185).map(|i|json!({"host":"abc","mac":"Mini","title":if i==180 {"Лёша Fold"}else{"Work"},"chat":i,"summary":"reply","status":if i==39{"waiting"}else{"done"}})).collect::<Vec<_>>();
        let by_name = session_page(rows.clone(), &json!({"query":"MINI лЕШа"}), false).unwrap();
        assert_eq!(by_name[0]["chat"], 180);
        assert!(by_name[0].get("summary").is_none());
        let next = session_page(rows.clone(), &json!({"offset":48}), true).unwrap();
        assert_eq!(next[0]["chat"], 48);
        assert_eq!(next[0]["summary"], "reply");
        assert_eq!(next.as_array().unwrap().len(), 48);
        let pending = session_page(rows.clone(), &json!({"waiting":true}), false).unwrap();
        assert_eq!(pending[0]["chat"], 39);
        assert_eq!(pending[0]["summary"], "reply");
        assert_eq!(
            session_page(rows, &json!({"host":"other"}), false).unwrap(),
            json!([])
        );
    }
    #[test]
    fn exact_target_and_command() {
        for text in [
            "не отправляй в чат",
            "проверили",
            "как запустить тесты",
            "покажи статус",
            "check status",
            "можно проверь?",
            "do not send",
            "don't send",
            "проверь статус",
        ] {
            assert!(!asks_to_send(text), "{text}")
        }
        for text in [
            "отправь в чат",
            "проверь тесты",
            "check the player",
            "запусти тесты",
        ] {
            assert!(asks_to_send(text), "{text}")
        }
        let rows = [
            json!({"mac":"Mac mini","title":"Плеер"}),
            json!({"mac":"Mac Studio","title":"Плеер"}),
        ];
        assert_eq!(named_sessions(&rows, "проверь плеер").len(), 2);
        assert_eq!(
            named_sessions(&rows, "проверь плеер на mac studio")[0]["mac"],
            "Mac Studio"
        );
    }
}
