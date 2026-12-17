//! Public activity only carries a label and a per-chat key. Details are read
//! on demand over the connection that can already read this chat.
use super::{now, Launch, Session, Task};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::LazyLock;

#[derive(Clone, Debug, Serialize)]
pub(super) struct Active {
    #[serde(skip)]
    key: String,
    #[serde(skip)]
    detail: Details,
    title: &'static str,
    started: u64,
    id: u64,
}
#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct Details {
    command: String,
    output: String,
    exit_code: Option<i64>,
    duration_ms: Option<u64>,
    truncated: bool,
    redacted: bool,
    done: bool,
}

const OUTPUT_LIMIT: usize = 24 * 1024;
static PATH_SETUP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?-u:\b)export[ \t]+PATH=").unwrap());
static PRIVATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)(?:authorization|bearer[ \t]+|cookie|credential|password|passwd|secret|",
        r"access[_-]?key|api[_-]?key|[a-z0-9_-]*token|private[_-]?key|",
        r#"(?-u:\b)export[ \t]+|(?:^|[ \t'"])--?u(?:ser)?[ \t=]+|"#,
        r"https?://[^/ \t]+:[^/ \t]+@|[?&](?:code|key|auth|sig)=|cove1/|",
        r"(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-|eyJ)[a-zA-Z0-9._+/=-]{10,}|",
        r"[A-Za-z0-9+/=_-]{48,})"
    ))
    .unwrap()
});
static FILES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)(?:\.env|\.ssh/|auth\.json|credentials|keychain|id_rsa|id_ed25519|\.netrc|printenv|security find-|-----BEGIN|\.pem)").unwrap()
});
pub(super) fn sensitive(text: &str) -> bool {
    PRIVATE.is_match(text) || FILES.is_match(text)
}
static ANSI: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\x1b(?:\[[0-9;?]*[a-zA-Z]|\][^\x07]*\x07)|[\x00-\x08\x0b-\x1f\x7f]").unwrap()
});
fn clean(input: &str, redacted: &mut bool) -> String {
    let stripped = ANSI.replace_all(input, "");
    if stripped.contains("-----BEGIN") {
        *redacted = true;
        return "•••".into();
    }
    stripped
        .lines()
        .map(|line| {
            // The common shell prelude is harmless. Still scan its value and
            // the rest of the line, including additional export statements.
            if PRIVATE.is_match(&PATH_SETUP.replace_all(line, "PATH=")) {
                *redacted = true;
                "•••"
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

impl Details {
    fn insert_command(&mut self, item: &Value) {
        if let Some(cmd) = item["command"].as_str().filter(|s| !s.is_empty()) {
            self.command = cmd[..cmd.floor_char_boundary(8192)].into();
            self.truncated |= cmd.len() > 8192;
        }
    }
    fn append(&mut self, text: &str) {
        let size = text.floor_char_boundary(OUTPUT_LIMIT.saturating_sub(self.output.len()));
        self.output.push_str(&text[..size]);
        self.truncated |= size < text.len();
    }
    fn complete(&mut self, item: &Value) {
        self.insert_command(item);
        let raw = &item["rawOutput"];
        let out = [
            &item["aggregatedOutput"],
            &item["aggregated_output"],
            &item["content"],
            &raw["output"],
            raw,
        ]
        .into_iter()
        .find(|v| {
            v.as_str().is_some_and(|s| !s.is_empty()) || v.as_array().is_some_and(|a| !a.is_empty())
        });
        if let Some(v) = out {
            self.output.clear();
            if let Some(text) = v.as_str() {
                self.append(text)
            }
            if let Some(parts) = v.as_array() {
                for p in parts.iter().take(128) {
                    if let Some(text) = p["text"].as_str().or_else(|| p["content"]["text"].as_str())
                    {
                        self.append(text);
                        self.append("\n");
                    }
                }
            }
        }
        self.exit_code = item["exitCode"]
            .as_i64()
            .or_else(|| item["exit_code"].as_i64())
            .or_else(|| raw["exitCode"].as_i64());
        self.duration_ms = item["durationMs"].as_u64().or(self.duration_ms);
        self.done = true;
    }
    fn filtered(&self) -> Details {
        let mut v = self.clone();
        let private_file = FILES.is_match(&self.command);
        v.command = clean(&self.command, &mut v.redacted);
        v.output = if private_file && !self.output.is_empty() {
            v.redacted = true;
            "•••".to_string()
        } else {
            clean(&self.output, &mut v.redacted)
        };
        v
    }
}
impl Session {
    pub(super) fn trace_key(&self, number: u64) -> String {
        format!("command-{}-{}-{number}", self.id.len(), self.id)
    }
}
impl Task {
    pub(super) fn trace(&self, number: u64) -> Option<Value> {
        if let Some(command) = self.session.active_commands.iter().find(|a| a.id == number) {
            let mut v = command.detail.filtered();
            v.duration_ms = Some(now().saturating_sub(command.started));
            return Some(json!(v));
        }
        self.traces
            .iter()
            .find(|(id, _)| *id == number)
            .map(|(_, d)| json!(d))
    }
}
fn purpose(command: &str) -> &'static str {
    let chunks = command.split([';', '&', '\n', '|']);
    for raw in chunks {
        let mut words = raw
            .split_ascii_whitespace()
            .map(|w| w.trim_matches(['\'', '"']));
        while let Some(word) = words.next() {
            let name = word.rsplit('/').next().unwrap_or("");
            if matches!(
                name,
                "zsh" | "sh" | "bash" | "env" | "-c" | "-lc" | "command" | "exec"
            ) || word.contains('=')
            {
                continue;
            }
            let second = words.next().unwrap_or("");
            return match (name, second) {
                ("cd" | "export" | "set" | "source", _) => break,
                ("git", "status") => "git status",
                ("git", "diff") => "git diff",
                ("git", "log") => "git log",
                ("git", _) => "Git",
                ("cargo", "test") => "cargo test",
                ("cargo", "check") => "cargo check",
                ("cargo", "fmt") => "cargo fmt",
                ("cargo", "build") => "cargo build",
                ("cargo", "clippy") => "cargo clippy",
                ("cargo", _) => "Cargo",
                ("npm", "test") => "npm test",
                ("npm", "run") => "npm run",
                ("npm", _) => "npm",
                ("xcodebuild", _) => "xcodebuild",
                ("swift", "test") => "swift test",
                ("swift", _) => "Swift",
                ("adb", _) => "Android Debug Bridge",
                ("gradle" | "gradlew", _) => "Gradle",
                ("ls" | "find" | "fd" | "tree", _) => "Поиск файлов",
                ("cat" | "head" | "tail" | "sed" | "wc" | "less", _) => "Чтение файлов",
                ("grep" | "rg" | "ag", _) => "Поиск по тексту",
                ("python3" | "python", _) => "Python",
                ("node", _) => "Node.js",
                ("pytest", _) => "pytest",
                ("curl" | "wget", _) => "Сетевой запрос",
                _ => "Команда в терминале",
            };
        }
    }
    "Команда в терминале"
}
fn describe(item: &Value) -> &'static str {
    let action = &item["commandActions"][0]["type"];
    let command = item["command"].as_str().unwrap_or_default();
    match action.as_str() {
        Some("read") => "Чтение файла",
        Some("listFiles") => "Просмотр файлов",
        Some("search") => "Поиск по тексту",
        _ => purpose(&command[..command.floor_char_boundary(2048)]),
    }
}
impl Launch {
    pub(super) fn begin_command(&self, key: &str, item: &Value) {
        if key.is_empty() || key.len() > 256 {
            return;
        }
        let title = describe(item);
        let mut all = self.chats.0.lock().unwrap();
        let Some(t) = all.get_mut(&self.id) else {
            return;
        };
        let s = &mut t.session;
        if s.active_commands.len() >= 32 || s.active_commands.iter().any(|a| a.key == key) {
            return;
        }
        s.rev += 1;
        s.updated = now();
        let mut detail = Details::default();
        detail.insert_command(item);
        s.active_commands.push(Active {
            key: key.into(),
            detail,
            title,
            started: s.updated,
            id: s.rev,
        })
    }
    pub(super) fn append_output(&self, key: &str, data: &str) {
        if let Some(active) = self
            .chats
            .0
            .lock()
            .unwrap()
            .get_mut(&self.id)
            .and_then(|t| t.session.active_commands.iter_mut().find(|v| v.key == key))
        {
            active.detail.append(data)
        }
    }
    pub(super) fn finish_command(&self, key: &str, ok: bool, item: &Value, require_active: bool) {
        let mut all = self.chats.0.lock().unwrap();
        let Some(t) = all.get_mut(&self.id) else {
            return;
        };
        let s = &mut t.session;
        let (id, mut detail, title) =
            if let Some(i) = s.active_commands.iter().position(|a| a.key == key) {
                let a = s.active_commands.remove(i);
                let mut detail = a.detail;
                detail.duration_ms = Some(now().saturating_sub(a.started));
                (a.id, detail, a.title)
            } else if require_active {
                return;
            } else {
                (s.rev + 1, Details::default(), describe(item))
            };
        drop(all);
        detail.complete(item);
        let has_info =
            !detail.command.is_empty() || !detail.output.is_empty() || detail.exit_code.is_some();
        let detail = detail.filtered();
        let label = if ok {
            title.to_owned()
        } else {
            format!("Ошибка · {title}")
        };
        let mut all = self.chats.0.lock().unwrap();
        let Some(t) = all.get_mut(&self.id) else {
            return;
        };
        let s = &mut t.session;
        s.push("tool", &label, false);
        if has_info {
            s.history.back_mut().unwrap().command = Some(id);
            t.traces.push_back((id, detail.clone()));
            let limit = if self.chats.2.get().is_some() { 4 } else { 40 };
            while t.traces.len() > limit {
                t.traces.pop_front();
            }
        }
        self.chats.save_pages(s);
        let name = s.trace_key(id);
        drop(all);
        if has_info {
            if let Some(vault) = self.chats.2.get() {
                if vault.write(&name, &detail).is_err() {
                    eprintln!("Riff could not save command details")
                }
            }
        }
    }
    pub(super) fn claude_commands(&self, e: &Value) {
        if let Some(parts) = e["message"]["content"].as_array() {
            for part in parts {
                if e["type"] == "assistant" && part["type"] == "tool_use" && part["name"] == "Bash"
                {
                    self.begin_command(part["id"].as_str().unwrap_or_default(), &part["input"])
                } else if e["type"] == "user" && part["type"] == "tool_result" {
                    self.finish_command(
                        part["tool_use_id"].as_str().unwrap_or_default(),
                        part["is_error"] != true,
                        part,
                        true,
                    )
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn details_are_bounded_and_filter_private_material() {
        let mut trace = Details::default();
        trace.insert_command(&json!({"command":"export SECRET=abc\npython3 test.py"}));
        trace.append("Authorization: Bearer abc\n");
        trace.append(&"✅".repeat(OUTPUT_LIMIT));
        let out = trace.filtered();
        assert!(out.truncated && out.redacted && !json!(out).to_string().contains("abc"));
        assert!(out.command.contains("test.py"));
        trace.complete(&json!({"command":"cat .env","aggregatedOutput":"hidden","exitCode":2}));
        assert_eq!(trace.filtered().output, "•••");
        assert_eq!(trace.exit_code, Some(2));
    }
    #[test]
    fn path_setup_does_not_hide_ordinary_commands() {
        let line = r#"/bin/zsh -lc 'export PATH="$HOME/.cargo/bin:$PATH"; cargo test'"#;
        assert_eq!(clean(line, &mut false), line);
        for private in [
            "echo bearer short",
            "curl -u me:abc example.com",
            "curl --user=me:abc example.com",
            "/bin/zsh -lc 'export CUSTOM=abc; cargo test'",
            "export PATH=/bin; export CUSTOM=abc",
        ] {
            assert_eq!(clean(private, &mut false), "•••");
        }
    }
    #[test]
    fn activity_never_exposes_shell_arguments() {
        for (line, result) in [
            (
                r#"/bin/zsh -lc 'export PATH=$HOME/.cargo/bin; cd demo && cargo test secret'"#,
                "cargo test",
            ),
            ("TOKEN=secret git diff -- file", "git diff"),
            ("curl -H 'Authorization: secret'", "Сетевой запрос"),
            ("./secret --token key", "Команда в терминале"),
        ] {
            assert_eq!(purpose(line), result);
        }
        let active = Active {
            key: "secret".into(),
            detail: Details::default(),
            title: "git diff",
            started: 42,
            id: 2,
        };
        assert_eq!(
            serde_json::to_value(active).unwrap(),
            serde_json::json!({"title":"git diff","started":42,"id":2})
        );
    }
}
