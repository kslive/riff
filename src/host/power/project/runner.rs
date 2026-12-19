//! Only the locally approved manifest can construct a child process.
//! No command strings, inherited agent environment, stdin or raw logs over RPC.
use super::{artifacts, beneath, Product, Project, Runner, Task};
use anyhow::{ensure, Context, Result};
use rustix::process::{kill_process_group, Pid, Signal};
use serde_json::Value;
use std::ffi::OsString;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

fn executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

struct Tools {
    path: OsString,
    tools: PathBuf,
    cache: PathBuf,
    home: PathBuf,
    java: Option<PathBuf>,
    sdk: PathBuf,
    xcode: Option<PathBuf>,
    devices: Option<Value>,
}

fn available(path: &OsString, name: &str) -> Option<PathBuf> {
    std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(name))
        .find(|p| executable(p))
}
fn xcrun(args: &[&str]) -> Option<Vec<u8>> {
    let output = Command::new("/usr/bin/xcrun")
        .args(args)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", std::env::var_os("HOME")?)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    output.status.success().then_some(output.stdout)
}
impl Tools {
    fn new(dirs: &super::super::space::Dirs, ios: bool, devices: bool) -> Result<Self> {
        let home = PathBuf::from(std::env::var_os("HOME").context("toolchain")?);
        let path = crate::host::catalog::search_path().context("toolchain")?;
        let path = std::env::join_paths(
            std::iter::once(dirs.tools.join("bin"))
                .chain(std::env::split_paths(&path).filter(|p| p.is_absolute())),
        )
        .context("toolchain")?;
        let java = std::iter::once(dirs.tools.join("java"))
            .chain(std::env::var_os("JAVA_HOME").map(PathBuf::from))
            .chain(
                [
                    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
                    "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
                    "/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home",
                ]
                .into_iter()
                .map(PathBuf::from),
            )
            .find(|p| p.is_absolute() && executable(&p.join("bin/java")));
        let sdk = if dirs.tools.join("android").is_dir() {
            dirs.tools.join("android")
        } else {
            std::env::var_os("ANDROID_HOME")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .unwrap_or_else(|| home.join("Library/Android/sdk"))
        };
        let xcode = ios
            .then(|| xcrun(&["--find", "xcodebuild"]))
            .flatten()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .map(|s| PathBuf::from(s.trim()))
            .filter(|p| p.is_absolute() && executable(p));
        let devices = devices
            .then(|| xcrun(&["simctl", "list", "devices", "available", "-j"]))
            .flatten()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        Ok(Self {
            home,
            path,
            tools: dirs.tools.clone(),
            cache: dirs.cache.clone(),
            java,
            sdk,
            xcode,
            devices,
        })
    }
}

fn simulator(task: &Task, devices: &Value) -> Result<String> {
    let os = task.os.as_deref().context("destination")?.replace('.', "-");
    let runtime = format!("com.apple.CoreSimulator.SimRuntime.iOS-{os}");
    let mut matching = devices["devices"][&runtime]
        .as_array()
        .context("toolchain")?
        .iter()
        .filter(|d| d["name"].as_str() == task.device.as_deref() && d["isAvailable"] == true);
    let device = matching.next().context("toolchain")?;
    ensure!(
        matching.next().is_none() && device["state"] == "Shutdown",
        "destination"
    );
    let udid = device["udid"].as_str().context("destination")?;
    ensure!(
        udid.len() == 36 && udid.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'),
        "destination"
    );
    Ok(format!("platform=iOS Simulator,id={udid}"))
}

impl Task {
    fn build(&self, tools: &Tools, dir: &Path, scratch: &Path) -> Result<Command> {
        // A busy or ambiguous destination is never a reason to run setup.
        let destination = if self.runner == Runner::IosSimulator {
            simulator(self, tools.devices.as_ref().context("toolchain")?)?
        } else {
            "generic/platform=iOS Simulator".into()
        };
        for dep in &self.requires {
            let found = if let Some(path) = dep.strip_prefix("@sdk/") {
                beneath(&tools.sdk, path).is_ok()
            } else if let Some(path) = dep.strip_prefix("@/") {
                beneath(&tools.tools, path).is_ok()
            } else if dep.contains('/') {
                beneath(dir, dep).is_ok()
            } else {
                available(&tools.path, dep).is_some()
            };
            ensure!(found, "toolchain");
        }
        let mut cmd = match self.runner {
            Runner::Web => {
                let pkg = beneath(dir, "package.json").context("toolchain")?;
                ensure!(
                    pkg.is_file() && pkg.metadata()?.len() <= 2 << 20,
                    "toolchain"
                );
                let json: Value =
                    serde_json::from_reader(std::fs::File::open(pkg)?).context("toolchain")?;
                ensure!(
                    json["scripts"][&self.target].is_string()
                        && available(&tools.path, "node").is_some(),
                    "toolchain"
                );
                let mut cmd = Command::new(available(&tools.path, "npm").context("toolchain")?);
                cmd.args(["run", &self.target]);
                cmd
            }
            Runner::Android | Runner::AndroidDevice => {
                let gradle = beneath(dir, "gradlew").context("toolchain")?;
                ensure!(
                    executable(&gradle) && tools.java.is_some() && tools.sdk.is_dir(),
                    "toolchain"
                );
                if self.runner == Runner::AndroidDevice {
                    ensure!(
                        executable(&tools.sdk.join("emulator/emulator"))
                            && tools
                                .sdk
                                .join("system-images")
                                .read_dir()
                                .is_ok_and(|images| images
                                    .flatten()
                                    .any(|entry| entry.file_type().is_ok_and(|ty| ty.is_dir()))),
                        "toolchain"
                    );
                }
                let mut cmd = Command::new(gradle);
                cmd.args([
                    "--offline",
                    "--no-daemon",
                    "--max-workers=2",
                    "--console=plain",
                    &self.target,
                ]);
                cmd
            }
            Runner::Ios | Runner::IosSimulator => {
                let file = self.project.as_deref().context("manifest")?;
                ensure!(beneath(dir, file)?.is_dir(), "toolchain");
                let mut cmd = Command::new(tools.xcode.as_ref().context("toolchain")?);
                let testing = self.runner == Runner::IosSimulator;
                cmd.args([
                    if file.ends_with(".xcworkspace") {
                        "-workspace"
                    } else {
                        "-project"
                    },
                    file,
                    "-scheme",
                    &self.target,
                    "-destination",
                    &destination,
                    "-disableAutomaticPackageResolution",
                    "-jobs",
                    "2",
                    "-derivedDataPath",
                ])
                .arg(scratch.join("DerivedData"));
                if testing {
                    cmd.args(["-parallel-testing-enabled", "NO"]);
                    if let Some(only) = &self.only_testing {
                        cmd.arg(format!("-only-testing:{only}"));
                    }
                    cmd.arg("test");
                } else {
                    cmd.args(["CODE_SIGNING_ALLOWED=NO", "build"]);
                }
                cmd
            }
            Runner::Tool => {
                let path = if let Some(target) = self.target.strip_prefix("@/") {
                    beneath(&tools.tools, target)
                } else {
                    beneath(dir, &self.target)
                }
                .context("toolchain")?;
                ensure!(executable(&path), "toolchain");
                let mut cmd = Command::new(path);
                cmd.args(&self.args);
                cmd
            }
        };
        cmd.current_dir(dir)
            .env_clear()
            .env("PATH", &tools.path)
            .env("HOME", &tools.home)
            .env("LANG", "en_US.UTF-8")
            .env("TMPDIR", scratch)
            .env("CI", "1")
            .env("RIFF_OUTPUT_DIR", scratch.join("out"))
            .env("RIFF_TOOLS_DIR", &tools.tools)
            .env("RIFF_CACHE_DIR", &tools.cache)
            .env("XDG_CACHE_HOME", &tools.cache)
            .env("npm_config_cache", tools.cache.join("npm"))
            .env("PIP_CACHE_DIR", tools.cache.join("pip"))
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("npm_config_offline", "true");
        if let Some(java) = &tools.java {
            cmd.env("JAVA_HOME", java);
        }
        if tools.sdk.is_dir() {
            cmd.env("ANDROID_HOME", &tools.sdk);
        }
        Ok(cmd)
    }
    fn dir(&self, root: &Path) -> Result<PathBuf> {
        self.directory
            .as_deref()
            .map_or_else(|| Ok(root.to_path_buf()), |rel| beneath(root, rel))
    }
}

pub(super) fn execute(
    cmd: &mut Command,
    live: &impl Fn() -> bool,
    deadline: Instant,
) -> Result<()> {
    ensure!(live(), "cancelled");
    ensure!(Instant::now() < deadline, "timeout");
    let mut child = cmd
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .context("toolchain")?;
    loop {
        if let Ok(Some(exit)) = child.try_wait() {
            ensure!(exit.success(), "build");
            ensure!(live(), "cancelled");
            return Ok(());
        }
        let expired = Instant::now() >= deadline;
        if expired || !live() {
            if let Some(pid) = Pid::from_raw(child.id() as i32) {
                let _ = kill_process_group(pid, Signal::KILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            anyhow::bail!(if expired { "timeout" } else { "cancelled" })
        }
        std::thread::sleep(Duration::from_millis(80));
    }
}

impl Project {
    pub(in crate::host::power) fn capabilities(
        &self,
        indices: &[usize],
    ) -> Result<Vec<(usize, &'static str)>> {
        ensure!(
            !indices.is_empty() && indices.len() <= self.tasks.len(),
            "count"
        );
        let runners: Vec<_> = indices
            .iter()
            .map(|&i| self.tasks.get(i).context("unit").map(|t| t.runner))
            .collect::<Result<_>>()?;
        let tools = Tools::new(
            self.dirs.as_ref().context("project")?,
            runners
                .iter()
                .any(|r| matches!(r, Runner::Ios | Runner::IosSimulator)),
            runners.contains(&Runner::IosSimulator),
        )?;
        let dir = &self.grant.root;
        Ok(indices
            .iter()
            .map(|&i| {
                let task = &self.tasks[i];
                let status = match task.dir(dir).and_then(|d| task.build(&tools, &d, dir)) {
                    Ok(_) => "ready",
                    Err(e) if super::super::reason(&e) == "toolchain" && self.prepare.is_some() => {
                        if self.preparation_allowed() {
                            "setup"
                        } else {
                            "setupRequired"
                        }
                    }
                    Err(e) => super::super::reason(&e),
                };
                (i, status)
            })
            .collect())
    }

    fn preparation_allowed(&self) -> bool {
        self.grant.setup.as_ref().is_some_and(|expected| {
            self.setup_hash()
                .as_ref()
                .is_ok_and(|hash| hash == expected)
        })
    }
    fn prepare_once(
        &self,
        task: &Task,
        dir: &Path,
        scratch: &Path,
        live: &impl Fn() -> bool,
    ) -> Result<Command> {
        let dirs = self.dirs.as_ref().context("project")?;
        let build = || {
            let tools = Tools::new(
                dirs,
                matches!(task.runner, Runner::Ios | Runner::IosSimulator),
                task.runner == Runner::IosSimulator,
            )?;
            task.build(&tools, dir, scratch)
        };
        let mut attempted = self.preparing.lock().unwrap();
        match build() {
            Err(e) if super::super::reason(&e) == "toolchain" && self.prepare.is_some() => (),
            result => return result,
        }
        ensure!(!*attempted && self.preparation_allowed(), "setupRequired");
        *attempted = true;
        let setup = self.prepare.as_ref().context("setup")?;
        let program = beneath(&self.grant.root, &setup.program).context("setup")?;
        let tools = Tools::new(dirs, false, false)?;
        let mut cmd = Command::new(program);
        cmd.current_dir(&self.grant.root)
            .env_clear()
            .env("PATH", tools.path)
            .env("HOME", tools.home)
            .env("TMPDIR", scratch)
            .env("CI", "1")
            .env("LANG", "en_US.UTF-8")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("RIFF_TOOLS_DIR", &dirs.tools)
            .env("RIFF_CACHE_DIR", &dirs.cache)
            .env("XDG_CACHE_HOME", &dirs.cache)
            .env("npm_config_cache", dirs.cache.join("npm"))
            .env("PIP_CACHE_DIR", dirs.cache.join("pip"));
        let deadline = Instant::now() + Duration::from_secs(u64::from(setup.seconds));
        execute(&mut cmd, live, deadline).context("setup")?;
        self.check()?;
        dirs.check(false)?;
        build().context("setup")
    }
    pub(in crate::host::power) fn run(
        &self,
        index: usize,
        live: impl Fn() -> bool,
    ) -> Result<Product> {
        let task = self.tasks.get(index).context("unit")?;
        self.check()?;
        let dir = task.dir(&self.grant.root)?;
        let dirs = self.dirs.as_ref().context("project")?;
        dirs.check(true)?;
        let scratch = tempfile::Builder::new()
            .prefix("riff-build-")
            .tempdir_in(&dirs.work)
            .context("disk")?;
        std::fs::create_dir(scratch.path().join("out")).context("disk")?;
        let mut cmd = self.prepare_once(task, &dir, scratch.path(), &live)?;
        let retained = task
            .artifact
            .as_deref()
            .filter(|s| !s.starts_with("result/"))
            .map(|s| dir.join(s))
            .filter(|p| dirs.outputs.may_record(&dirs.owner, p));
        let deadline =
            Instant::now() + Duration::from_secs(u64::from(task.timeout_seconds.unwrap_or(3300)));
        let start = SystemTime::now();
        execute(&mut cmd, &live, deadline)?;
        self.check()?;
        let output = artifacts::collect(task, &dir, scratch.path(), start, &live, deadline)?;
        ensure!(live(), "cancelled");
        if let Some(path) = retained {
            // Failure to register an output must leave it untouched.
            let _ = dirs.outputs.record(&dirs.owner, path);
        }
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::BTreeSet;
    use std::fs;

    fn stub(root: &Path) -> Tools {
        Tools {
            path: root.to_owned().into_os_string(),
            tools: root.join("tools"),
            cache: root.join("cache"),
            home: root.to_owned(),
            java: Some(root.into()),
            sdk: root.join("sdk"),
            xcode: Some(root.join("xcodebuild")),
            devices: Some(
                json!({"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-18-1":[
                    {"name":"Fixture Phone","isAvailable":true,"state":"Shutdown","udid":"01234567-0123-4567-89ab-cdef01234567"}
                ]}}),
            ),
        }
    }

    fn args(cmd: &Command) -> Vec<String> {
        cmd.get_args()
            .map(|a| a.to_str().unwrap().to_owned())
            .collect()
    }
    fn sim(device: &str) -> Task {
        serde_json::from_value(
            json!({"id":"suite","runner":"ios-simulator","project":"Example.xcworkspace",
            "target":"Example","seconds":420,"memoryMiB":3072,"device":device,"os":"18.1",
            "onlyTesting":"Suite/Case/testOne"}),
        )
        .unwrap()
    }

    #[test]
    fn exact_idle_simulator_or_no_run() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        let mut tools = stub(root);
        let mut task = sim("Fixture Phone");
        task.validate().unwrap();
        fs::create_dir(root.join("Example.xcworkspace")).unwrap();
        let cmd = task.build(&tools, root, root).unwrap();
        assert_eq!(cmd.get_program(), root.join("xcodebuild"));
        assert_eq!(
            args(&cmd),
            [
                "-workspace",
                "Example.xcworkspace",
                "-scheme",
                "Example",
                "-destination",
                "platform=iOS Simulator,id=01234567-0123-4567-89ab-cdef01234567",
                "-disableAutomaticPackageResolution",
                "-jobs",
                "2",
                "-derivedDataPath",
                root.join("DerivedData").to_str().unwrap(),
                "-parallel-testing-enabled",
                "NO",
                "-only-testing:Suite/Case/testOne",
                "test"
            ]
        );
        task.os = Some("17.5".into());
        assert_eq!(
            task.build(&tools, root, root).unwrap_err().to_string(),
            "toolchain"
        );
        task.os = Some("18.1".into());
        let devices = tools.devices.as_mut().unwrap();
        let rows = devices["devices"]["com.apple.CoreSimulator.SimRuntime.iOS-18-1"]
            .as_array_mut()
            .unwrap();
        rows.push(rows[0].clone());
        assert_eq!(
            task.build(&tools, root, root).unwrap_err().to_string(),
            "destination"
        );
        tools.devices.as_mut().unwrap()["devices"]["com.apple.CoreSimulator.SimRuntime.iOS-18-1"] = json!([{"name":"Fixture Phone","state":"Booted","isAvailable":true,"udid":"01234567-0123-4567-89ab-cdef01234567"}]);
        assert!(task.build(&tools, root, root).is_err());

        let build: Task =
            serde_json::from_value(json!({"id":"app","runner":"ios","target":"Sample",
            "project":"Example.xcodeproj","seconds":180,"memoryMiB":2048}))
            .unwrap();
        build.validate().unwrap();
        fs::create_dir(root.join("Example.xcodeproj")).unwrap();
        let flags = args(&build.build(&tools, root, root).unwrap());
        assert_eq!(flags[0], "-project");
        assert_eq!(flags[5], "generic/platform=iOS Simulator");
        assert!(flags.ends_with(&["CODE_SIGNING_ALLOWED=NO".into(), "build".into()]));
    }

    #[test]
    fn independent_destinations_and_memory_reserve() {
        let p = Project {
            grant: super::super::Grant {
                root: PathBuf::new(),
                hash: String::new(),
                setup: None,
            },
            tasks: vec![sim("Phone A"), sim("Phone B"), sim("Phone A")],
            revision: String::new(),
            prepare: None,
            dirs: None,
            preparing: Default::default(),
        };
        let running = BTreeSet::from([0]);
        assert!(p.fits(1, &running, 7680));
        assert!(!p.fits(1, &running, 7679));
        assert!(!p.fits(2, &running, 32000));
    }

    #[test]
    fn managed_android_task_needs_emulator_and_images() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let tools = stub(root);
        let mut task: Task =
            serde_json::from_value(json!({"id":"checks","runner":"android-device",
            "target":":app:phoneApi35DebugAndroidTest","seconds":540,"memoryMiB":4096}))
            .unwrap();
        task.validate().unwrap();
        fs::create_dir_all(tools.sdk.join("emulator")).unwrap();
        let binary = |p: PathBuf| {
            fs::write(&p, b"fixture").unwrap();
            fs::set_permissions(p, fs::Permissions::from_mode(0o700)).unwrap();
        };
        binary(root.join("gradlew"));
        assert!(task.build(&tools, root, root).is_err());
        binary(tools.sdk.join("emulator/emulator"));
        assert!(task.build(&tools, root, root).is_err());
        fs::create_dir(tools.sdk.join("system-images")).unwrap();
        assert_eq!(
            task.build(&tools, root, root).unwrap_err().to_string(),
            "toolchain"
        );
        fs::create_dir(tools.sdk.join("system-images/android-34")).unwrap();
        task.requires.push("@sdk/system-images/android-35".into());
        assert_eq!(
            task.build(&tools, root, root).unwrap_err().to_string(),
            "toolchain"
        );
        fs::create_dir(tools.sdk.join("system-images/android-35")).unwrap();
        let cmd = task.build(&tools, root, root).unwrap();
        assert_eq!(cmd.get_program(), root.join("gradlew"));
        assert_eq!(
            args(&cmd),
            [
                "--offline",
                "--no-daemon",
                "--max-workers=2",
                "--console=plain",
                ":app:phoneApi35DebugAndroidTest"
            ]
        );
        task.target = ":app:connectedDebugAndroidTest".into();
        assert!(task.validate().is_err());
    }
}
