//! Adapt one owner-configured Streamable HTTP MCP server to stdio. Only
//! the short catalogue key appears in argv. Endpoints, credentials and
//! HTTP session handles remain in this process on the selected Mac.
use super::filter::Filter;
use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use ureq::http::{HeaderMap, HeaderName, HeaderValue, Uri};

const LIMIT: u64 = 4 * 1024 * 1024;
#[derive(Clone, Deserialize, Default)]
#[serde(default)]
pub(super) struct Endpoint {
    pub url: String,
    #[serde(alias = "http_headers")]
    headers: BTreeMap<String, String>,
    env_http_headers: BTreeMap<String, String>,
    bearer_token_env_var: Option<String>,
    #[serde(rename = "type")]
    kind: String,
}
fn reserved(header: &str) -> bool {
    matches!(
        header,
        "host"
            | "connection"
            | "proxy-authorization"
            | "proxy-connection"
            | "accept"
            | "transfer-encoding"
            | "content-length"
            | "content-type"
            | "mcp-session-id"
            | "mcp-protocol-version"
    )
}
pub(super) fn env_key(k: &str) -> bool {
    !k.is_empty() && k.len() <= 256 && k.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}
impl Endpoint {
    pub fn valid(&self) -> bool {
        if self.url.len() > 4096
            || !matches!(
                self.kind.as_str(),
                "" | "http" | "streamable-http" | "streamableHttp"
            )
        {
            return false;
        }
        let Ok(uri) = self.url.parse::<Uri>() else {
            return false;
        };
        let Some(host) = uri.host() else { return false };
        let local = host.eq_ignore_ascii_case("localhost")
            || host
                .trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback());
        (uri.scheme_str() == Some("https") || (local && uri.scheme_str() == Some("http")))
            && !host.is_empty()
            && !self.url.contains(['#', '\\'])
            && uri.authority().is_some_and(|s| !s.as_str().contains('@'))
            && self.headers.len() + self.env_http_headers.len() <= 32
            && self
                .headers
                .keys()
                .chain(self.env_http_headers.keys())
                .all(|s| HeaderName::from_bytes(s.as_bytes()).is_ok_and(|h| !reserved(h.as_str())))
            && self.vars().all(env_key)
    }
    pub fn vars(&self) -> impl Iterator<Item = &str> {
        self.env_http_headers
            .values()
            .chain(self.bearer_token_env_var.iter())
            .map(String::as_str)
    }
    fn headers(&self) -> Result<HeaderMap> {
        let mut out = HeaderMap::new();
        let env = |name: &str| {
            std::env::var(name)
                .ok()
                .filter(|v| !v.is_empty())
                .context("MCP header variable missing")
        };
        let mut add = |name: &str, text: &str| -> Result<()> {
            ensure!(
                text.len() < 16384 && !reserved(&name.to_ascii_lowercase()),
                "invalid header"
            );
            let mut value = HeaderValue::from_str(text)?;
            value.set_sensitive(true);
            ensure!(
                out.insert(HeaderName::from_bytes(name.as_bytes())?, value)
                    .is_none(),
                "duplicate header"
            );
            Ok(())
        };
        for (k, v) in &self.headers {
            if let Some(var) = v
                .strip_prefix("Bearer ${")
                .and_then(|s| s.strip_suffix('}'))
                .filter(|v| env_key(v))
            {
                add(k, &format!("Bearer {}", env(var)?))?
            } else {
                ensure!(!v.contains("${"), "unresolved header");
                add(k, v)?
            }
        }
        for (k, v) in &self.env_http_headers {
            add(k, &env(v)?)?
        }
        if let Some(key) = &self.bearer_token_env_var {
            add("authorization", &format!("Bearer {}", env(key)?))?
        }
        Ok(out)
    }
    pub fn run(&self, filter: &Filter) -> Result<()> {
        ensure!(self.valid(), "invalid MCP endpoint");
        use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let agent = ureq::Agent::new_with_config(
            ureq::Agent::config_builder()
                .tls_config(tls)
                .timeout_connect(Some(Duration::from_secs(8)))
                .timeout_global(Some(Duration::from_secs(600)))
                .max_redirects(0)
                .proxy(None)
                .http_status_as_error(false)
                .build(),
        );
        let bridge = Arc::new(Bridge {
            agent,
            url: self.url.clone(),
            headers: self
                .headers()
                .map_err(|_| anyhow::anyhow!("MCP headers are unavailable"))?,
            state: Mutex::new(State::default()),
            filter: filter.clone(),
        });
        let mut input = std::io::stdin().lock();
        let mut running = Vec::<std::thread::JoinHandle<()>>::new();
        loop {
            let mut line = String::new();
            if (&mut input).take(LIMIT + 1).read_line(&mut line)? == 0 {
                break;
            }
            ensure!(line.len() <= LIMIT as usize, "MCP request too large");
            let Ok(request) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if request["jsonrpc"] != "2.0" {
                continue;
            }
            // Serialize startup. Normal calls can wait for an elicitation or
            // cancellation on another POST, so keep the input channel open.
            if matches!(
                request["method"].as_str(),
                Some("initialize" | "notifications/initialized")
            ) {
                bridge.forward(request);
                continue;
            }
            running.retain(|t| !t.is_finished());
            if running.len() >= 12 {
                report_error(&request, "MCP queue full");
                continue;
            }
            let copy = bridge.clone();
            running.push(std::thread::spawn(move || copy.forward(request)));
        }
        for task in running {
            let _ = task.join();
        }
        bridge.close();
        Ok(())
    }
}
#[derive(Default)]
struct State {
    session: Option<HeaderValue>,
    version: Option<HeaderValue>,
    initialize: Option<Value>,
}
struct Bridge {
    agent: ureq::Agent,
    url: String,
    headers: HeaderMap,
    state: Mutex<State>,
    filter: Filter,
}
fn output(msg: &Value) -> Result<()> {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{msg}")?;
    out.flush()?;
    Ok(())
}
fn report_error(msg: &Value, description: &str) {
    if msg["method"].is_string() && !msg["id"].is_null() {
        let _ = output(
            &json!({"jsonrpc":"2.0","id":msg["id"],"error":{"code":-32001,"message":description}}),
        );
    }
}
fn valid_header(s: &str) -> bool {
    (1..=4096).contains(&s.len()) && s.bytes().all(|v| (33..=126).contains(&v))
}
impl Bridge {
    fn with_headers(&self, initialize: bool) -> HeaderMap {
        let mut headers = self.headers.clone();
        headers.insert(
            "accept",
            HeaderValue::from_static("application/json, text/event-stream"),
        );
        if !initialize {
            let state = self.state.lock().unwrap();
            if let Some(v) = &state.session {
                headers.insert("mcp-session-id", v.clone());
            }
            if let Some(v) = &state.version {
                headers.insert("mcp-protocol-version", v.clone());
            }
        }
        headers
    }
    fn close(&self) {
        let headers = self.with_headers(false);
        if headers.contains_key("mcp-session-id") {
            let mut req = self.agent.delete(&self.url);
            req.headers_mut().unwrap().extend(headers);
            let _ = req
                .config()
                .timeout_global(Some(Duration::from_secs(2)))
                .build()
                .call();
        }
    }
    fn forward(&self, input: Value) {
        if !self.filter.allows(&input) {
            report_error(&input, "Tool not permitted on this Mac");
        } else if self.post(&input, false).is_err() {
            // Never relay HTTP headers, a server error page or the request URL.
            report_error(&input, "MCP HTTP request failed on this Mac");
        }
    }
    fn post(&self, input: &Value, quiet: bool) -> Result<()> {
        let init = input["method"] == "initialize";
        let request = input["method"].is_string() && !input["id"].is_null();
        let mut http = self
            .agent
            .post(&self.url)
            .header("content-type", "application/json");
        let headers = self.with_headers(init);
        let sent = headers.get("mcp-session-id").cloned();
        http.headers_mut().unwrap().extend(headers);
        let res = http.send(serde_json::to_vec(input)?)?;
        if res.status() == 404 && sent.is_some() && !quiet {
            let initialize = {
                let mut s = self.state.lock().unwrap();
                if s.session != sent {
                    None
                } else {
                    s.session = None;
                    s.initialize.clone()
                }
            };
            // Restore the channel for future operations. Never replay a
            // potentially mutating tool invocation after a lost session.
            if let Some(setup) = initialize {
                self.post(&setup, true)?;
                self.post(
                    &json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
                    true,
                )?;
            }
            bail!("MCP session expired");
        }
        if matches!(res.status().as_u16(), 401 | 403) {
            if !quiet {
                report_error(input, "MCP authorization required on this Mac");
            }
            return Ok(());
        }
        ensure!(res.status().is_success(), "MCP status");
        if !request {
            return Ok(());
        }
        let session = res
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .filter(|v| valid_header(v))
            .map(|s| {
                let mut value = HeaderValue::from_str(s).unwrap();
                value.set_sensitive(true);
                value
            });
        let handle = |mut msg: Value| -> Result<bool> {
            ensure!(msg["jsonrpc"] == "2.0", "expected JSON-RPC");
            let done = msg["method"].is_null();
            if done {
                ensure!(
                    input["id"] == msg["id"]
                        && (msg.get("result").is_some() ^ msg.get("error").is_some()),
                    "unrelated MCP reply"
                );
                if init && msg.get("result").is_some() {
                    let version = msg["result"]["protocolVersion"]
                        .as_str()
                        .filter(|v| valid_header(v))
                        .context("invalid MCP version")?;
                    let mut state = self.state.lock().unwrap();
                    state.version = Some(HeaderValue::from_str(version)?);
                    state.session = session.clone();
                    state.initialize = Some(input.clone());
                }
            }
            if !quiet {
                if done && msg.get("result").is_some() {
                    self.filter.restrict(input, &mut msg["result"])
                }
                output(&msg)?
            }
            Ok(done)
        };
        let ty = res
            .headers()
            .get("content-type")
            .context("missing content type")?
            .to_str()?
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let mut data = res.into_body().into_reader().take(LIMIT + 1);
        match ty.as_str() {
            "application/json" => {
                let mut bytes = Vec::new();
                data.read_to_end(&mut bytes)?;
                ensure!(
                    bytes.len() <= LIMIT as usize && handle(serde_json::from_slice(&bytes)?)?,
                    "invalid MCP body"
                );
                Ok(())
            }
            "text/event-stream" => {
                let mut event = String::new();
                for line in BufReader::new(data).lines() {
                    let line = line?;
                    if let Some(t) = line.strip_prefix("data:") {
                        event.push_str(t.strip_prefix(' ').unwrap_or(t));
                        event.push('\n');
                    } else if line.is_empty() && !event.trim().is_empty() {
                        if handle(serde_json::from_str(&event)?)? {
                            return Ok(());
                        }
                        event.clear();
                    }
                }
                bail!("incomplete event stream")
            }
            _ => bail!("unsupported MCP content type"),
        }
    }
}
