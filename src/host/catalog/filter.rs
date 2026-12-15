//! Enforce the importing CLI's tool restrictions at the bridge, including direct
//! tools/call requests. Filtering the list alone is not an access boundary.
use crate::host::rpc::StdioClient;
use anyhow::{ensure, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufRead, Read, Write};
use std::process::Command;
use std::time::Duration;

#[derive(Default, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Filter {
    include: Option<Vec<String>>,
    exclude: Vec<String>,
    #[serde(skip)]
    pub(super) inventory_only: bool,
}
impl Filter {
    pub fn from_entry(v: &Value) -> Result<Self> {
        let mut f = match v.get("toolFilter") {
            Some(data) => serde_json::from_value(data.clone())?,
            None => Self::default(),
        };
        if let Some(tools) = v.get("enabled_tools") {
            let enabled: Vec<String> = serde_json::from_value(tools.clone())?;
            if let Some(allowed) = &mut f.include {
                allowed.retain(|name| enabled.contains(name))
            } else {
                f.include = Some(enabled)
            }
        }
        if let Some(blocked) = v.get("disabled_tools") {
            f.exclude
                .extend(serde_json::from_value::<Vec<String>>(blocked.clone())?)
        }
        // OpenClaw agent allowlists and approval prompts cannot be transferred to
        // a different runtime. Expose their presence, never delegate their tools.
        f.inventory_only = v["codex"].get("agents").is_some()
            || v["codex"].get("defaultToolsApprovalMode").is_some();
        Ok(f)
    }
    pub fn active(&self) -> bool {
        self.inventory_only || self.include.is_some() || !self.exclude.is_empty()
    }
    fn tool(&self, key: &Value) -> bool {
        key.as_str().is_some_and(|s| {
            !s.is_empty()
                && self
                    .include
                    .as_ref()
                    .is_none_or(|entries| entries.iter().any(|name| name == s))
                && !self.exclude.iter().any(|name| name == s)
        })
    }
    pub fn allows(&self, req: &Value) -> bool {
        if !self.active() {
            return true;
        }
        match req["method"].as_str() {
            Some("tools/call") => !self.inventory_only && self.tool(&req["params"]["name"]),
            Some(
                "initialize"
                | "notifications/initialized"
                | "ping"
                | "tools/list"
                | "notifications/cancelled",
            ) => true,
            _ => false,
        }
    }
    pub fn restrict(&self, req: &Value, result: &mut Value) {
        if self.active() && req["method"] == "tools/list" {
            if let Some(l) = result["tools"].as_array_mut() {
                l.retain(|t| self.tool(&t["name"]))
            }
        }
    }
    pub fn stdio(&self, cmd: &mut Command) -> Result<()> {
        const LIMIT: u64 = 4 * 1024 * 1024;
        let mut service = StdioClient::spawn(cmd)?;
        let mut input = std::io::stdin().lock();
        let mut output = std::io::stdout().lock();
        loop {
            let mut line = String::new();
            if (&mut input).take(LIMIT + 1).read_line(&mut line)? == 0 {
                break;
            }
            ensure!(line.len() <= LIMIT as usize, "MCP request too large");
            let Ok(q) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let Some(method) = q["method"].as_str() else {
                continue;
            };
            if q["jsonrpc"] != "2.0" {
                continue;
            }
            if q["id"].is_null() {
                if method == "notifications/initialized" {
                    service.notify(method)?;
                }
                continue;
            }
            let mut ans = json!({"jsonrpc":"2.0","id":q["id"]});
            if !self.allows(&q) {
                ans["error"] = json!({"code":-32601,"message":"Tool not permitted on this Mac"});
            } else {
                match service.call(
                    method,
                    q.get("params").cloned().unwrap_or_else(|| json!({})),
                    Duration::from_secs(600),
                ) {
                    Ok(mut result) => {
                        self.restrict(&q, &mut result);
                        ans["result"] = result
                    }
                    Err(_) => {
                        ans["error"] =
                            json!({"code":-32001,"message":"MCP request failed on this Mac"})
                    }
                }
            }
            writeln!(output, "{ans}")?;
            output.flush()?;
        }
        Ok(())
    }
}
