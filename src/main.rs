use anyhow::{bail, ensure, Context, Result};
use cove_core::host::{catalog, journal, Host, Options, Profile};
use cove_core::wire;
use qrcode::{
    render::{svg, unicode::Dense1x2},
    QrCode,
};
use serde_json::{json, Value};
use std::io::{BufRead, Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

const HELP: &str = r#"Riff preview

cove host [--bind 127.0.0.1:0] [--name Mac] [--project DIR] [--state DIR]
          [--primary] [--releases DIR] [--clients 1] [--panels DIR] [--profiles FILE] [--terminal] [--agents [--updates]] [--devices [--desktop]] [--usage] [--json] [--control]
riff-host host --service --state DIR --bind lan:48376  background server for one account
riff-host status|invite|revoke [--state DIR]            local server administration
riff-host compact-progress --state DIR                 checkpoint Progress without interrupting chats
riff-host power-on|power-off|power-status [--state DIR]  allow or stop helping paired LAN Macs
riff-host power-storage | power-clear-work | power-clear-cache | power-clear-tools | power-clear-outputs SNAPSHOT [--state DIR]
riff-host power-projects | power-project inspect PATH | power-project allow PATH KEY [SETUP_KEY] | power-project remove KEY [--state DIR]
riff-host myness-status [--state DIR]                 check screen access and active simulators
riff-host myness-request-access [--state DIR]         ask macOS for screen recording on this server
riff-host plugin-state --panels DIR --id ID --version N [--revision R]
                                    read state, or with R replace it from stdin
cove release key KEY                create or read the publisher public key
cove release sign KEY TARGET DIR BUILD VERSION
cove release verify TARGET DIR
cove release import TARGET SOURCE DIR
cove release fetch DIR
cove catalog                        local MCP and agent counts without credentials
cove peers                          discover Riff Macs on this LAN without MCP
cove updates                        read-only CLI inventory and available versions
cove usage                          normalized quotas from Codex, Claude Code and OMP
cove mcp --state DIR --run ID
cove report --state DIR --run ID TOOL 'JSON'
cove client                         read invitation, then requests as JSON lines on stdin

Default access is to the run list and answers in this host instance.
--terminal and --profiles grant full user-level access to trusted devices.
--devices allows emulator screenshots and Android taps. Never share invitation output.
Use only a private network you trust. Use revoke to invalidate remembered grants."#;

fn parse(args: &mut Vec<String>, key: &str) -> Result<Option<String>> {
    if let Some(i) = args.iter().position(|v| v == key) {
        ensure!(i + 1 < args.len(), "missing value for {key}");
        args.remove(i);
        Ok(Some(args.remove(i)))
    } else {
        Ok(None)
    }
}
fn flag(args: &mut Vec<String>, k: &str) -> bool {
    if let Some(n) = args.iter().position(|v| v == k) {
        args.remove(n);
        true
    } else {
        false
    }
}
fn main() -> Result<()> {
    let mut args: Vec<_> = std::env::args().skip(1).collect();
    if args.is_empty() || flag(&mut args, "--help") {
        println!("{HELP}");
        return Ok(());
    }
    let op = args.remove(0);
    // Single-threaded startup. Finder and launchd do not run shell initialization.
    if matches!(
        op.as_str(),
        "host" | "catalog" | "attach" | "updates" | "usage"
    ) {
        if let Some(paths) = catalog::search_path() {
            std::env::set_var("PATH", paths);
        }
    }
    if op == "release" {
        return cove_core::ota::command(&args);
    }
    if op == "plugin-state" {
        let root = PathBuf::from(parse(&mut args, "--panels")?.context("missing --panels")?);
        let id = parse(&mut args, "--id")?.context("missing --id")?;
        let version = parse(&mut args, "--version")?
            .context("missing --version")?
            .parse()?;
        let revision = parse(&mut args, "--revision")?
            .map(|s| s.parse::<u64>())
            .transpose()?;
        ensure!(args.is_empty(), "unexpected plugin-state arguments");
        let result = cove_core::host::plugin_state(
            &root,
            &id,
            version,
            revision.map(|r| (r, std::io::stdin().lock())),
        )?;
        println!("{result}");
        return Ok(());
    }
    if op == "attach" {
        let workspace = parse(&mut args, "--project")?.map(PathBuf::from);
        ensure!(args.len() == 1, "expected one server name");
        let list = workspace
            .as_deref()
            .map(catalog::Catalog::for_project)
            .unwrap_or_else(catalog::Catalog::load);
        return list.run(&args[0]);
    }
    if op == "catalog" {
        let entries = catalog::Catalog::load();
        println!(
            "{}",
            json!({"stdio":entries.count()-entries.http_count(),"http":entries.http_count(),"unavailable":entries.unavailable,"builtin":1,"profiles":catalog::profiles()?.len()})
        );
        return Ok(());
    }
    if op == "peers" {
        println!(
            "{}",
            json!(cove_core::host::network::scan(
                std::time::Duration::from_millis(1700)
            )?)
        );
        return Ok(());
    }
    if op == "updates" {
        println!("{}", cove_core::host::update_inventory()?);
        return Ok(());
    }
    if op == "usage" {
        println!("{}", cove_core::host::usage::current());
        return Ok(());
    }
    if op == "client" {
        let mut lines = std::io::stdin().lock().lines();
        let (client, meta) = wire::Client::pair(&lines.next().context("missing invitation")??)?;
        println!("{meta}");
        for line in lines {
            let req: Value = serde_json::from_str(&line?)?;
            match client.call(req) {
                Ok(v) => println!("{v}"),
                Err(e) => println!("{}", json!({"error":e.to_string()})),
            }
        }
        return Ok(());
    }
    let base = parse(&mut args, "--state")?
        .or_else(|| std::env::var("COVE_STATE").ok())
        .map(PathBuf::from);
    if op == "compact-progress" {
        let dir = base.context("set --state")?;
        ensure!(
            args.is_empty() && dir.is_dir(),
            "expected a state directory"
        );
        println!("{}", json!({"changed":journal::compact(&dir)?}));
        return Ok(());
    }
    if op == "power-clear-outputs" {
        ensure!(
            args.len() == 1
                && args[0].len() == 44
                && args[0]
                    .bytes()
                    .all(|v| v.is_ascii_alphanumeric() || b"+/=".contains(&v)),
            "expected a snapshot from power-storage"
        );
        let dir = match base {
            Some(p) => p,
            None => cove_core::host::service::default_state()?,
        };
        let result =
            cove_core::host::service::command(&dir, &format!("power-clear-outputs {}", args[0]))?;
        println!("{result}");
        return Ok(());
    }
    if op == "power-project" {
        let req = match args.as_slice() {
            [action, path] if action == "inspect" => {
                json!({"action":action,"path":std::fs::canonicalize(path)?})
            }
            [action, path, key] if action == "allow" => {
                json!({"action":action,"path":std::fs::canonicalize(path)?,"key":key})
            }
            [action, path, key, setup] if action == "allow" => {
                json!({"action":action,"path":std::fs::canonicalize(path)?,"key":key,"setupKey":setup})
            }
            [action, key] if action == "remove" => json!({"action":action,"key":key}),
            _ => anyhow::bail!("Expected inspect PATH, allow PATH KEY or remove KEY"),
        };
        let dir = match base {
            Some(p) => p,
            None => cove_core::host::service::default_state()?,
        };
        let result = cove_core::host::service::command(&dir, &format!("power-project {req}"))?;
        println!("{result}");
        return Ok(());
    }
    if matches!(
        op.as_str(),
        "status"
            | "invite"
            | "revoke"
            | "prepare_update"
            | "cancel_update"
            | "power-on"
            | "power-off"
            | "power-status"
            | "power-storage"
            | "power-clear-work"
            | "power-clear-cache"
            | "power-clear-tools"
            | "power-projects"
            | "myness-status"
            | "myness-request-access"
    ) {
        ensure!(args.is_empty(), "unexpected arguments");
        let dir = match base {
            Some(path) => path,
            None => cove_core::host::service::default_state()?,
        };
        let result = cove_core::host::service::command(&dir, &op)?;
        if op == "invite" {
            println!("{}", result["code"].as_str().context("missing invitation")?)
        } else {
            println!("{result}")
        }
        return Ok(());
    }
    if op == "claude-subagent" {
        cove_core::host::claude_progress::subagent();
        return Ok(());
    }
    if op == "claude-progress" {
        if let Some(reply) = cove_core::host::claude_progress::post_tool() {
            println!("{reply}");
        }
        return Ok(());
    }
    if op == "claude-status" {
        let dir = base.context("missing state")?;
        let slot = parse(&mut args, "--slot")?.context("missing slot")?;
        let raw: Value = serde_json::from_reader(std::io::stdin().lock().take(524288))?;
        return cove_core::host::usage::capture_claude(&dir, &slot, &raw);
    }
    if op == "mcp" || op == "report" {
        let key = parse(&mut args, "--run")?
            .or_else(|| std::env::var("COVE_RUN").ok())
            .context("set --run")?;
        let dir = base.context("set --state")?;
        ensure!(
            journal::id(&key) && dir.is_dir(),
            "invalid host state or run id"
        );
        if let Some(path) = parse(&mut args, "--control")? {
            std::env::set_var("COVE_CONTROL", path)
        } else if let Some(path) = parse(&mut args, "--skill-control")? {
            std::env::remove_var("COVE_CONTROL");
            std::env::set_var("COVE_SKILL_CONTROL", path)
        }
        if op == "mcp" {
            return journal::serve(&dir, &key);
        }
        ensure!(args.len() == 2, "expected TOOL and JSON");
        println!(
            "{}",
            journal::agent_call(&dir, &key, &args[0], &serde_json::from_str(&args[1])?)?
        );
        return Ok(());
    }
    if op != "host" {
        bail!("{HELP}")
    }
    let service = flag(&mut args, "--service");
    let follow_lan = parse(&mut args, "--follow-lan")?;
    let bind = parse(&mut args, "--bind")?.unwrap_or_else(|| "127.0.0.1:0".to_string());
    let dynamic = bind.starts_with("lan:");
    let addr: SocketAddr = if let Some(port) = bind.strip_prefix("lan:") {
        ensure!(service, "lan: requires --service");
        cove_core::host::network::service_address(port.parse()?)?
    } else {
        bind.parse()?
    };
    ensure!(
        wire::allowed(addr),
        "bind only to a private, tailnet or loopback address"
    );
    let name = parse(&mut args, "--name")?.unwrap_or_else(|| "Mac".into());
    let root = PathBuf::from(parse(&mut args, "--project")?.unwrap_or_else(|| ".".into()))
        .canonicalize()?;
    let count = parse(&mut args, "--clients")?
        .as_deref()
        .unwrap_or("1")
        .parse()?;
    let panels = parse(&mut args, "--panels")?.map(PathBuf::from);
    if let Some(dir) = panels.as_ref() {
        ensure!(dir.is_dir(), "missing panel directory")
    }
    let mut profiles: Vec<Profile> = if let Some(file) = parse(&mut args, "--profiles")? {
        serde_json::from_reader(std::io::BufReader::new(std::fs::File::open(file)?))?
    } else {
        vec![]
    };
    let agents = flag(&mut args, "--agents");
    let updates = flag(&mut args, "--updates");
    ensure!(!updates || agents, "--updates requires --agents");
    if flag(&mut args, "--terminal") {
        profiles.push(Profile {
            id: "shell".into(),
            label: "Terminal".into(),
            argv: vec![
                std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into()),
                "-l".into(),
            ],
            tools: None,
            model: None,
            app_server: None,
            models: vec![],
            discovery: Default::default(),
        })
    }
    for profile in &mut profiles {
        if profile.tools.is_none() {
            profile.tools = profile.adapter().map(str::to_string)
        }
    }
    let scanner = if agents {
        let scan = catalog::Scanner::new(profiles)?;
        profiles = scan.current();
        Some(scan)
    } else {
        None
    };
    let remember = flag(&mut args, "--remember");
    let releases = parse(&mut args, "--releases")?.map(PathBuf::from);
    let primary = flag(&mut args, "--primary");
    let devices = flag(&mut args, "--devices");
    let desktop = flag(&mut args, "--desktop");
    ensure!(!desktop || devices, "--desktop requires --devices");
    let quotas = flag(&mut args, "--usage")
        || profiles
            .iter()
            .any(|p| matches!(p.tools.as_deref(), Some("codex" | "omp")));
    let machine = flag(&mut args, "--json");
    let control = flag(&mut args, "--control");
    ensure!(!control || machine, "--control requires --json");
    ensure!(
        !service
            || (base.is_some()
                && !primary
                && !control
                && !machine
                && !remember
                && count == 1
                && releases.is_none()),
        "service needs a dedicated --state and local owner socket"
    );
    ensure!(
        !remember || (control && base.is_some() && count >= 1),
        "private storage needs --state and owner control"
    );
    // The Mac app consumes one private invitation over loopback. LAN invites
    // are requested separately over the control pipe after the owner joins.
    let lan = if let Some(interface) = follow_lan {
        ensure!(
            remember && count == 1,
            "--follow-lan requires one remembered owner"
        );
        Some(cove_core::host::network::FollowLan::new(addr, &interface)?)
    } else {
        None
    };
    ensure!(args.is_empty(), "unexpected argument, see --help");
    let tmp = tempfile::Builder::new().prefix("cove-").tempdir()?;
    let state = base.unwrap_or_else(|| tmp.path().into());
    if !state.exists() {
        std::fs::create_dir(&state)?;
        std::fs::set_permissions(&state, std::fs::Permissions::from_mode(0o700))?;
    }
    let state = state.canonicalize()?;
    let socket = if lan.is_some() {
        TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))?
    } else {
        TcpListener::bind(addr)?
    };
    let options = Options {
        root,
        state: state.clone(),
        name,
        devices,
        desktop: None,
        quotas,
        profiles,
        scanner,
        panels,
    };
    if !machine && !service && !options.profiles.is_empty() {
        eprintln!("Trusted clients can run programs as this user. Do not share the QR.")
    }
    let tools = !options.profiles.is_empty();
    let (mut host, mut codes) = Host::create(options, socket.local_addr()?, count)?;
    if let Some(dir) = releases {
        host.enable_releases(dir)?;
    }
    if updates {
        host.enable_updates()?;
    }
    if desktop && service {
        host.enable_server_desktop()?
    } else if desktop {
        host.enable_desktop()?
    }
    if service {
        return host.serve_service(socket, &mut codes, dynamic);
    }
    if remember {
        let mut secret = zeroize::Zeroizing::new([0u8; 32]);
        std::io::stdin().read_exact(secret.as_mut())?;
        host.remember(*secret, &mut codes, primary, tools)?;
    } else if primary {
        host.enable_primary()
    }
    for invite in codes {
        let code = invite.encode();
        let qr = QrCode::new(code.as_bytes())?;
        if machine {
            let svg = qr.render::<svg::Color>().min_dimensions(400, 400).build();
            println!("{}", json!({"code":code,"qr":svg,"expires_in":180}))
        } else {
            let rendered = qr
                .render::<Dense1x2>()
                .dark_color(Dense1x2::Light)
                .light_color(Dense1x2::Dark)
                .build();
            println!(
                "Pair one device within 3 min. Treat this code as a secret.\n{rendered}\n{code}"
            );
        }
    }
    std::io::stdout().flush()?;
    match lan {
        Some(lan) => host.serve_on_lan(socket, lan),
        None => host.serve(socket, control),
    }
}
