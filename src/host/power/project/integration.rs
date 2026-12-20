//! Synthetic, local-only Git fixtures. No user's project or helper is used.
use super::super::project;
use super::*;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;

fn git(dir: &Path, args: &[&str]) {
    let status = Command::new("/usr/bin/git")
        .current_dir(dir)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_AUTHOR_DATE", "2001-01-01T10:00:00Z")
        .env("GIT_COMMITTER_DATE", "2001-01-01T10:00:00Z")
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@localhost.invalid",
        ])
        .args(args)
        .status()
        .unwrap();
    assert!(status.success())
}

fn fixture(tasks: Value) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::write(
        root.join("riff.compute.json"),
        json!({"version":1,"tasks":tasks}).to_string(),
    )
    .unwrap();
    fs::write(
        root.join("package.json"),
        json!({"name":"test","scripts":{"build":"node build.cjs"}}).to_string(),
    )
    .unwrap();
    fs::write(root.join("build.cjs"),r#"const fs=require("fs"); fs.mkdirSync("dist",{recursive:true}); fs.writeFileSync("dist/index.html","<h1>Built with npm</h1>");"#).unwrap();
    fs::write(root.join(".gitignore"), "dist/\n").unwrap();
    fs::write(
        root.join("job"),
        r#"#!/bin/sh
set -eu
test -z "${COVE_RUN:-}"
case "$1" in
    file) dd if=/dev/zero of="$RIFF_OUTPUT_DIR/test.bin" bs=1024 count=1025 2>/dev/null ;;
    wait) sleep 20 ;;
    fail) exit 2 ;;
    *) sleep 0.4 ;;
esac
"#,
    )
    .unwrap();
    fs::set_permissions(root.join("job"), fs::Permissions::from_mode(0o700)).unwrap();
    git(root, &["init", "--quiet"]);
    git(
        root,
        &[
            "add",
            "--",
            ".gitignore",
            "riff.compute.json",
            "package.json",
            "build.cjs",
            "job",
        ],
    );
    git(root, &["commit", "--quiet", "-m", "fixture"]);
    dir
}

fn trust(peer: &Peer, dir: &tempfile::TempDir) {
    peer.host
        .helper
        .projects
        .lock()
        .unwrap()
        .push(project::test_grant(dir.path()));
}
fn build(dir: &tempfile::TempDir, peers: &Directory, tasks: &[&str]) -> Request {
    Request {
        root: dir.path().to_owned(),
        input: Some(Input {
            kind: Kind::Project,
            tasks: Some(tasks.iter().map(|t| t.to_string()).collect()),
            files: None,
            manifest: None,
        }),
        peers: peers.clone().into(),
        owner: "room".into(),
        turn: "start".into(),
        kind: Kind::Project,
        stop: Default::default(),
        simulated_ms: Some(1),
    }
}
fn task(id: &str, arg: &str) -> Value {
    json!({"id":id,"runner":"tool","target":"job","args":[arg],"seconds":80,"memoryMiB":1024})
}
#[test]
fn single_remote_build_streams_verified_large_file() {
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "Test helper");
    let mut op = task("target", "file");
    op["outputMiB"] = json!(2);
    op["artifact"] = json!("result/out/test.bin");
    let dir = fixture(json!([op]));
    let remote = fixture(json!([op]));
    trust(&peer, &remote);
    let pool = Pool::default();
    pool.begin(build(&dir, &peers, &["target"])).unwrap();
    let v = finished(&pool);
    assert_eq!(v["phase"], "done", "{v}");
    assert_eq!(v["peers"][0]["completed"], 1);
    assert_eq!(v["local"]["completed"], 0);
    assert_eq!(v["tasks"][0]["bytes"], 1025 * 1024);
    let result = dir.path().join(v["result"].as_str().unwrap());
    assert_eq!(
        fs::read(result.with_file_name("target.bin")).unwrap(),
        vec![0; 1025 * 1024]
    );
    assert!(!peer.host.helper.busy());
    assert!(!v.to_string().contains("job\""));
}
#[test]
fn secondary_builds_website_on_paired_peer_and_returns_archive() {
    if Command::new("npm").arg("--version").output().is_err() {
        return;
    }
    let tasks = json!([{"id":"site","runner":"web","target":"build","artifact":"dist","outputMiB":1,"memoryMiB":768,"seconds":60}]);
    let dir = fixture(tasks.clone());
    let remote = fixture(tasks);
    let (main, source, peer, peers) = cluster();
    main.host.helper.enable(false);
    trust(&peer, &remote);
    let mut job = build(&dir, &Directory::default(), &["site"]);
    job.peers = peers;
    let pool = source.host.chats.power();
    pool.begin(job).unwrap();
    let v = finished(pool);
    assert_eq!(v["phase"], "done", "{v}");
    assert_eq!(v["local"]["completed"], 0);
    let archive = dir
        .path()
        .join(v["result"].as_str().unwrap())
        .with_file_name("site.zip");
    let html = Command::new("/usr/bin/unzip")
        .arg("-p")
        .arg(archive)
        .arg("dist/index.html")
        .output()
        .unwrap();
    assert_eq!(html.stdout, b"<h1>Built with npm</h1>");
    assert!(!dir.path().join("dist").exists());
    assert!(!peer.host.helper.busy());
    assert!(!main.host.helper.busy());
}
#[test]
fn builds_real_website_only_on_helper_and_returns_archive() {
    if Command::new("npm").arg("--version").output().is_err() {
        return;
    }
    let tasks = json!([{"id":"site","runner":"web","target":"build","artifact":"dist","outputMiB":1,"memoryMiB":768,"seconds":60}]);
    let dir = fixture(tasks.clone());
    let remote = fixture(tasks);
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    trust(&peer, &remote);
    let pool = Pool::default();
    let local = super::super::outputs::Outputs::default();
    pool.set_outputs(local.clone());
    pool.begin(build(&dir, &peers, &["site"])).unwrap();
    let v = finished(&pool);
    assert_eq!(v["phase"], "done", "{v}");
    assert!(!dir.path().join("dist").exists());
    let path = dir
        .path()
        .join(v["result"].as_str().unwrap())
        .with_file_name("site.zip");
    let contents = Command::new("/usr/bin/unzip")
        .arg("-p")
        .arg(&path)
        .arg("dist/index.html")
        .output()
        .unwrap();
    assert_eq!(contents.stdout, b"<h1>Built with npm</h1>");
    let storage = |q| peer.host.helper.storage(None, &q);
    let summary = storage(json!({"action":"inspect"})).unwrap();
    assert_eq!(summary["outputs"], contents.stdout.len());
    assert!(storage(json!({"action":"clear","kind":"outputs"})).is_err());
    let cleared =
        storage(json!({"action":"clear","kind":"outputs","snapshot":summary["snapshot"]})).unwrap();
    assert_eq!(cleared["cleared"], contents.stdout.len());
    assert!(!remote.path().join("dist").exists());
    assert!(remote.path().join("build.cjs").exists());
    assert!(path.exists());
    let mut report = json!({});
    local.usage(None, &mut report, false, &Value::Null).unwrap();
    assert!(report["outputs"].as_u64().unwrap() > contents.stdout.len() as u64);
    let snapshot = report["snapshot"].clone();
    local.usage(None, &mut report, true, &snapshot).unwrap();
    assert!(!path.exists());
    assert!(dir.path().join("package.json").is_file());
}
#[test]
fn six_jobs_split_across_free_macs_and_failures_are_independent() {
    let tasks = json!([
        task("one", "ok"),
        task("two", "ok"),
        task("three", "ok"),
        task("four", "ok"),
        task("five", "ok"),
        task("six", "fail")
    ]);
    let dir = fixture(tasks.clone());
    let a = fixture(tasks.clone());
    let b = fixture(tasks);
    let peers = Directory::default();
    let first = Peer::pair(&peers, "one");
    let second = Peer::pair(&peers, "two");
    let idle = Peer::pair(&peers, "disabled");
    trust(&first, &a);
    trust(&second, &b);
    idle.host.helper.enable(false);
    let pool = Pool::default();
    pool.begin(build(
        &dir,
        &peers,
        &["one", "two", "three", "four", "five", "six"],
    ))
    .unwrap();
    let concurrent = wait(&pool, |v| {
        v["tasks"]
            .as_array()
            .is_some_and(|rows| rows.iter().filter(|r| r["status"] == "working").count() >= 2)
    });
    assert_ne!(
        concurrent["tasks"][0]["peer"],
        concurrent["tasks"][1]["peer"]
    );
    let state = finished(&pool);
    assert_eq!(state["phase"], "failed", "{state}");
    assert_eq!(state["reason"], "partial");
    assert_eq!(state["completed"], 5);
    assert_eq!(state["tasks"][5]["reason"], "build");
    assert!(dir.path().join(state["result"].as_str().unwrap()).exists());
}
#[test]
fn idle_file_helper_is_not_a_trusted_project_and_revisions_must_match() {
    let tasks = json!([task("alpha", "ok")]);
    let dir = fixture(tasks.clone());
    let remote = fixture(tasks);
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    for expected in ["untrusted", "revision", "revision"] {
        let pool = Pool::default();
        pool.begin(build(&dir, &peers, &["alpha"])).unwrap();
        let state = finished(&pool);
        assert_eq!(state["peers"][0]["status"], expected, "{state}");
        assert_eq!(state["completed"], 0);
        if expected == "untrusted" {
            trust(&peer, &remote);
            fs::write(remote.path().join("build.cjs"), "").unwrap();
        } else if remote.path().join("build.cjs").metadata().unwrap().len() == 0 {
            git(remote.path(), &["commit", "-qam", "updated"]);
            fs::write(remote.path().join("build.cjs"), "different").unwrap();
            git(remote.path(), &["commit", "-qam", "another change"]);
        }
    }
}
#[test]
fn cancellation_does_not_repeat_a_project_job_or_publish_a_partial_result() {
    let tasks = json!([task("slow", "wait")]);
    let dir = fixture(tasks.clone());
    let remote = fixture(tasks);
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    trust(&peer, &remote);
    let pool = Pool::default();
    pool.begin(build(&dir, &peers, &["slow"])).unwrap();
    let job = wait(&pool, |_| peer.host.helper.status()["running"] == 1);
    assert!(peer
        .host
        .helper
        .storage(None, &json!({"action":"clear","kind":"work"}))
        .is_err());
    pool.stop(Some("room"), &json!({"mode":"cancel","id":job["id"]}))
        .unwrap();
    let state = finished(&pool);
    assert_eq!(state["phase"], "cancelled", "{state}");
    assert_eq!(state["tasks"][0]["status"], "failed");
    assert_eq!(state["tasks"][0]["reason"], "cancelled");
    assert!(state["result"].is_null());
    assert_eq!(state["retries"], 0);
    assert_eq!(peer.host.helper.status()["running"], 0);
}

#[test]
fn routed_cancellation_and_loss_of_route_release_the_helper_without_replay() {
    for cancel in [true, false] {
        let tasks = json!([task("slow", "wait")]);
        let dir = fixture(tasks.clone());
        let remote = fixture(tasks);
        let (main, source, peer, peers) = cluster();
        main.host.helper.enable(false);
        trust(&peer, &remote);
        let mut job = build(&dir, &Directory::default(), &["slow"]);
        job.peers = peers;
        let pool = source.host.chats.power();
        pool.begin(job).unwrap();
        let state = wait(pool, |_| peer.host.helper.status()["running"] == 1);
        let now = Instant::now();
        if cancel {
            pool.stop(Some("room"), &json!({"mode":"cancel","id":state["id"]}))
                .unwrap();
        } else {
            // Revoke the original direct grant while the command is still running.
            source.host.revoke_all().unwrap();
        }
        let result = finished(pool);
        if cancel {
            assert_eq!(result["phase"], "cancelled", "{result}");
        }
        assert_eq!(result["tasks"][0]["status"], "failed", "{result}");
        assert_eq!(result["retries"], 0);
        assert!(result["result"].is_null());
        while peer.host.helper.busy() && now.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(!peer.host.helper.busy());
        assert_eq!(peer.host.helper.status()["running"], 0);
        assert!(now.elapsed() < Duration::from_secs(12));
    }
}

fn install_fixture() -> tempfile::TempDir {
    let dir = fixture(json!([]));
    let root = dir.path();
    fs::write(root.join("riff.compute.json"),json!({"version":1,"prepare":{"program":"install","seconds":30},"tasks":[
        {"id":"data","runner":"tool","target":"@/bin/convert","requires":["convert-fixture"],"seconds":60,"memoryMiB":1024,"artifact":"result/out/data.txt","outputMiB":1}
    ]}).to_string()).unwrap();
    fs::write(root.join("install"),r#"#!/bin/sh
set -eu
mkdir -p "$RIFF_TOOLS_DIR/bin"
printf ready >"$RIFF_CACHE_DIR/metadata"
printf '%s\n' '#!/bin/sh' 'printf prepared >"$RIFF_OUTPUT_DIR/data.txt"' >"$RIFF_TOOLS_DIR/bin/convert"
chmod 700 "$RIFF_TOOLS_DIR/bin/convert"
cp "$RIFF_TOOLS_DIR/bin/convert" "$RIFF_TOOLS_DIR/bin/convert-fixture"
"#).unwrap();
    fs::set_permissions(root.join("install"), fs::Permissions::from_mode(0o700)).unwrap();
    git(root, &["add", "--", "install", "riff.compute.json"]);
    git(root, &["commit", "--quiet", "-m", "setup"]);
    dir
}

#[test]
fn provision_only_once_with_separate_permission_then_cleanup_by_category() {
    let dir = install_fixture();
    let remote = install_fixture();
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    trust(&peer, &remote);
    let helper = &peer.host.helper;
    let run = || {
        let pool = Pool::default();
        pool.begin(build(&dir, &peers, &["data"])).unwrap();
        finished(&pool)
    };
    let inspect = || helper.storage(None, &json!({"action":"inspect"})).unwrap();
    let v = run();
    assert_eq!(v["tasks"][0]["reason"], "setupRequired", "{v}");
    assert_eq!(inspect()["tools"], 0);
    *helper.projects.lock().unwrap() = vec![project::test_setup(remote.path())];
    let v = run();
    assert_eq!(v["phase"], "done", "{v}");
    assert_eq!(v["tasks"][0]["needsSetup"], true);
    let output = dir
        .path()
        .join(v["result"].as_str().unwrap())
        .with_file_name("data.txt");
    assert_eq!(fs::read_to_string(&output).unwrap(), "prepared");
    let usage = inspect();
    assert_eq!(usage["work"], 0);
    assert_eq!(usage["cache"], 5);
    assert!(usage["tools"].as_u64().unwrap() > 30);
    let other = helper
        .storage(Some("unrelated"), &json!({"action":"clear","kind":"tools"}))
        .unwrap();
    assert_eq!(other["cleared"], 0);
    let v = run();
    assert_eq!(v["phase"], "done", "{v}");
    assert_eq!(v["tasks"][0]["needsSetup"], false);
    assert!(helper
        .storage(None, &json!({"action":"clear","kind":"../"}))
        .is_err());
    let cleared = helper
        .storage(None, &json!({"action":"clear","kind":"cache"}))
        .unwrap();
    assert_eq!(cleared["cleared"], 5);
    assert_eq!(cleared["tools"], usage["tools"]);
    assert_eq!(
        helper
            .storage(None, &json!({"action":"clear","kind":"tools"}))
            .unwrap()["cleared"],
        usage["tools"]
    );
    assert_eq!(inspect()["tools"], 0);
    assert!(output.is_file() && remote.path().join("install").is_file());
    assert_eq!(run()["tasks"][0]["needsSetup"], true);
}
#[test]
fn registry_rejects_mixed_inputs_unbound_tasks_and_shell_commands() {
    use super::super::batch::Input;
    for data in [
        json!({"kind":"project","tasks":["site"],"args":["--force"]}),
        json!({"kind":"project","tasks":["site"],"command":"build"}),
        json!({"kind":"project","tasks":["site"],"cwd":"."}),
    ] {
        assert!(serde_json::from_value::<Input>(data).is_err())
    }
    assert!(project::requested(&[]).is_err());
    for id in ["../other", ";build", "--help", "DATA", "", "x y"] {
        assert!(project::requested(&["data".into(), id.to_string()]).is_err());
    }
    let dir = fixture(json!([task("one", "ok")]));
    assert!(project::catalog(dir.path(), &["absent".into()]).is_err());
    assert!(!project::catalog(dir.path(), &[])
        .unwrap()
        .to_string()
        .contains("job"));
}

// Optional end-to-end check for a Mac with a cached Android SDK & Gradle.
// No emulator, development project, publisher identity or network is required.
#[test]
#[ignore = "requires cached Gradle 8.14.3, AGP 8.12.0, JDK 17 and Android SDK 36"]
fn builds_unsigned_android_application() {
    let gradle = std::env::var("RIFF_TEST_GRADLE").unwrap();
    assert!(Path::new(&gradle).is_absolute() && !gradle.contains('\''));
    let sample = || {
        let d = fixture(
            json!([{"id":"apk","runner":"android","target":"assembleDebug","seconds":180,"outputMiB":2,"memoryMiB":2048,
            "artifact":"build/outputs/apk/debug/sample-debug-unsigned.apk","timeoutSeconds":240}]),
        );
        let p = d.path();
        fs::create_dir_all(p.join("src/main")).unwrap();
        fs::write(p.join("src/main/AndroidManifest.xml"),r#"<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:label="Sample" /></manifest>"#).unwrap();
        fs::write(p.join(".gitignore"), "build/\n.gradle/\nlocal.properties\n").unwrap();
        fs::write(
            p.join("gradlew"),
            format!("#!/bin/sh\nexec '{gradle}' \"$@\"\n"),
        )
        .unwrap();
        fs::set_permissions(p.join("gradlew"), fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(p.join("settings.gradle"),"pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\nrootProject.name='sample'").unwrap();
        fs::write(
            p.join("build.gradle"),
            r#"
plugins { id 'com.android.application' version '8.12.0' }
repositories { google(); mavenCentral() }
android {
    namespace 'example.sample'
    compileSdk 36
    defaultConfig { minSdk 26; targetSdk 36 }
    buildTypes { debug { signingConfig = null } }
}"#,
        )
        .unwrap();
        git(
            p,
            &[
                "add",
                "--",
                ".gitignore",
                "src/main/AndroidManifest.xml",
                "settings.gradle",
                "build.gradle",
                "gradlew",
            ],
        );
        git(p, &["commit", "--quiet", "-m", "fixture"]);
        d
    };
    let dir = sample();
    let remote = sample();
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    trust(&peer, &remote);
    let pool = Pool::default();
    pool.begin(build(&dir, &peers, &["apk"])).unwrap();
    let now = Instant::now();
    loop {
        let v = pool.read(Some("room"));
        if v["finished"] == true {
            if v["phase"] != "done" {
                let result = Command::new(remote.path().join("gradlew"))
                    .current_dir(remote.path())
                    .args([
                        "--offline",
                        "--no-daemon",
                        "--max-workers=2",
                        "assembleDebug",
                    ])
                    .output()
                    .unwrap();
                eprintln!(
                    "{}",
                    String::from_utf8_lossy(&result.stderr)
                        .chars()
                        .take(900)
                        .collect::<String>()
                );
            }
            assert_eq!(v["phase"], "done", "{v}");
            let apk = dir
                .path()
                .join(v["result"].as_str().unwrap())
                .with_file_name("apk.apk");
            let contents = Command::new("/usr/bin/unzip")
                .arg("-Z1")
                .arg(apk)
                .output()
                .unwrap();
            assert!(String::from_utf8_lossy(&contents.stdout).contains("AndroidManifest.xml"));
            assert!(!dir.path().join("build").exists());
            break;
        }
        assert!(now.elapsed().as_secs() < 260);
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn same_recipe_resolves_by_revision_and_rechecks_local_sources_before_publish() {
    let peers = Directory::default();
    let peer = Peer::pair(&peers, "test");
    let tasks = json!([task("one", "ok")]);
    let dir = fixture(tasks.clone());
    let other = fixture(tasks.clone());
    fs::write(other.path().join("build.cjs"), "different").unwrap();
    git(other.path(), &["commit", "-qam", "second project"]);
    let matching = fixture(tasks);
    trust(&peer, &other);
    trust(&peer, &matching);
    let pool = Pool::default();
    pool.begin(build(&dir, &peers, &["one"])).unwrap();
    wait(&pool, |_| peer.host.helper.status()["running"] == 1);
    fs::write(dir.path().join("build.cjs"), "editing").unwrap();
    let v = finished(&pool);
    assert_eq!(v["phase"], "failed", "{v}");
    assert_eq!(v["reason"], "revision");
    assert!(v["result"].is_null());
    assert_eq!(
        fs::read_to_string(dir.path().join("build.cjs")).unwrap(),
        "editing"
    );
}
