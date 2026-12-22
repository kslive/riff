//! The agent may propose an interactive process, never send keystrokes or consent.
//! The launch RPC carries a single-use ID. argv stays on the owning Mac.
use super::{Chats, Options, Task};
use crate::host::catalog::Catalog;
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Serialize, Clone)]
pub(super) struct Offer {
    pub id: String,
    pub label: String,
    pub argv: Vec<String>,
    pub resume: bool,
    pub status: &'static str,
}

fn visible(text: &str) -> bool {
    !text.is_empty() && text.len() <= 512 && !text.chars().any(|c| {
        c.is_control()
            || matches!(c,'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
    })
}
impl Task {
    pub(super) fn propose(&mut self, options: &Options, arg: &Value) -> Result<Value> {
        ensure!(
            options.profiles.iter().any(|p| p.id == "shell") && !self.session.plan,
            "terminal not enabled"
        );
        ensure!(
            !self.session.id.starts_with("chat-hub-"),
            "use the original chat"
        );
        ensure!(
            !self
                .session
                .terminal
                .as_ref()
                .is_some_and(|t| matches!(t.status, "offered" | "running")),
            "a terminal request is already active"
        );
        let label = arg["label"]
            .as_str()
            .filter(|v| visible(v) && v.len() <= 192)
            .context("short visible label required")?
            .to_owned();
        let resume = arg["resume"] == true;
        let argv: Vec<String> = serde_json::from_value(arg["argv"].clone())?;
        if resume {
            ensure!(
                argv.is_empty()
                    && options
                        .profiles
                        .iter()
                        .any(|v| v.id == self.session.profile && v.adapter() == Some("claude")),
                "resume is for a Claude chat only"
            );
        } else {
            ensure!(
                !argv.is_empty()
                    && argv.len() <= 22
                    && argv.iter().all(|v| visible(v))
                    && argv.iter().map(|a| a.len()).sum::<usize>() <= 1600,
                "invalid command"
            );
            let program = &argv[0];
            ensure!(
                program.as_bytes()[0].is_ascii_alphanumeric()
                    && program
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)),
                "provide a program name"
            );
            ensure!(
                !matches!(
                    program.as_str(),
                    "sh" | "zsh" | "bash" | "fish" | "env" | "sudo" | "su" | "osascript"
                ),
                "select the interactive program directly"
            )
        }
        let id = format!(
            "{:032x}",
            u128::from_le_bytes(crate::wire::random()?[..16].try_into()?)
        );
        self.terminal_handoff = true;
        self.session.terminal = Some(Offer {
            id: id.clone(),
            label,
            argv,
            resume,
            status: "offered",
        });
        self.session.rev += 1;
        self.session.updated = super::now();
        Ok(json!({"id":id,"status":"offered"}))
    }
}
impl Chats {
    pub fn decline_terminal(&self, req: &Value) -> Result<Value> {
        let mut all = self.0.lock().unwrap();
        let task = all
            .get_mut(req["id"].as_str().context("missing chat")?)
            .context("no session")?;
        let offer = task
            .session
            .terminal
            .as_mut()
            .filter(|o| o.status == "offered" && req["offer"] == o.id)
            .context("Запрос уже закрыт")?;
        offer.status = "declined";
        task.session.rev += 1;
        task.session.updated = super::now();
        Ok(Value::Bool(true))
    }
    pub fn approve_terminal(
        &self,
        opts: &Options,
        chat: &str,
        request: &str,
    ) -> Result<Vec<String>> {
        let mut all = self.0.lock().unwrap();
        let task = all.get_mut(chat).context("no session")?;
        let offer = task
            .session
            .terminal
            .as_mut()
            .filter(|o| o.status == "offered" && o.id == request)
            .context("Запрос уже закрыт")?;
        let argv = if offer.resume {
            ensure!(!task.running, "Дождись завершения ответа Claude");
            let id = task
                .external
                .as_ref()
                .context("Нет завершённой сессии Claude")?;
            let mut profile = opts
                .profiles
                .iter()
                .find(|p| p.id == task.session.profile && p.adapter() == Some("claude"))
                .context("Профиль больше недоступен")?
                .clone();
            profile.model = task.session.model.clone();
            let mut argv = Catalog::for_project(&opts.root.join(&task.session.cwd)).launch(
                &profile,
                &opts.state,
                chat,
                profile.slot(&opts.profiles),
            )?;
            argv.extend(["--resume".to_owned(), id.clone()]);
            argv
        } else {
            offer.argv.clone()
        };
        offer.status = "running";
        task.session.rev += 1;
        task.session.updated = super::now();
        Ok(argv)
    }
    pub fn terminal_ended(&self, id: &str, token: &str, status: &'static str) {
        let mut all = self.0.lock().unwrap();
        if let Some(task) = all.get_mut(id) {
            if let Some(offer) = task
                .session
                .terminal
                .as_mut()
                .filter(|o| o.id == token && o.status == "running")
            {
                offer.status = status;
                task.session.rev += 1;
                task.session.updated = super::now();
            }
        }
    }
}
