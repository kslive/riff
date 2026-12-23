//! Import model IDs, never arbitrary launch commands, from an existing OMP setup.
use super::Profile;
use crate::host::preferences::valid_model;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Config {
    main_groups: BTreeMap<String, String>,
    model_order: Vec<String>,
    hidden: Vec<String>,
    variants: Vec<Variant>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Variant {
    id: String,
    command: Vec<String>,
    models: Vec<Model>,
}
#[derive(Deserialize)]
struct Model {
    id: String,
}

pub(crate) fn owner_file(home: &Path, file: &str, private: bool, max: u64) -> Option<File> {
    if !home.is_absolute() {
        return None;
    }
    let path = home.join(file);
    if !path
        .canonicalize()
        .ok()?
        .starts_with(home.canonicalize().ok()?)
    {
        return None;
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(path)
        .ok()?;
    let m = f.metadata().ok()?;
    let required = if private { 0o077 } else { 0o022 };
    (m.is_file()
        && m.uid() == rustix::process::geteuid().as_raw()
        && m.mode() & required == 0
        && m.len() <= max)
        .then_some(f)
}
fn wrapper(home: &Path, file: &str, n: Option<u8>, actual: &[String]) -> Option<Vec<String>> {
    let mut args = vec![home.join(file).to_str()?.to_owned()];
    if let Some(n) = n {
        args.push(n.to_string())
    }
    if args != actual {
        return None;
    }
    let f = owner_file(home, file, false, 1_048_576)?;
    (f.metadata().ok()?.mode() & 0o100 != 0).then_some(args)
}
// A provider inventory can supply model ids, but never authorize a command.
// Custom wrappers must be pinned in a private, user-owned Riff config.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Import {
    label: String,
    command: Vec<String>,
    models_file: Option<String>,
}

fn imports(config: &Path) -> BTreeMap<String, Import> {
    owner_file(config, "omp-imports.json", true, 65_536)
        .and_then(|f| serde_json::from_reader(f).ok())
        .unwrap_or_default()
}

fn python_wrapper(home: &Path, actual: &[String], approved: &Import) -> Option<Vec<String>> {
    if actual != approved.command
        || approved.label.trim().is_empty()
        || approved.label.len() > 80
        || approved.label.chars().any(char::is_control)
    {
        return None;
    }
    let [python, script] = actual else {
        return None;
    };
    let path = Path::new(python);
    let known = matches!(
        python.as_str(),
        "/usr/bin/python3"
            | "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"
            | "/Library/Developer/CommandLineTools/usr/bin/python3"
            | "/opt/homebrew/bin/python3"
            | "/usr/local/bin/python3"
    );
    let brew = ["/opt/homebrew/opt/", "/usr/local/opt/"]
        .iter()
        .any(|prefix| {
            python
                .strip_prefix(prefix)
                .and_then(|p| p.strip_prefix("python@3."))
                .and_then(|s| s.split_once('/'))
                .is_some_and(|(minor, bin)| {
                    (1..=2).contains(&minor.len())
                        && minor.bytes().all(|v| v.is_ascii_digit())
                        && bin == format!("bin/python3.{minor}")
                })
        });
    let meta = path.metadata().ok()?;
    if !(known || brew)
        || !meta.is_file()
        || meta.mode() & 0o022 != 0
        || !(meta.uid() == 0 || meta.uid() == rustix::process::geteuid().as_raw())
        || rustix::fs::access(path, rustix::fs::Access::EXEC_OK).is_err()
    {
        return None;
    }
    let relative = Path::new(script).strip_prefix(home).ok()?;
    if relative.extension()? != "py"
        || !relative
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return None;
    }
    owner_file(home, relative.to_str()?, false, 1_048_576)?;
    Some(actual.to_vec())
}

fn hidden(rule: &str, id: &str) -> bool {
    let Some((head, tail)) = rule.split_once('*') else {
        return rule == id;
    };
    let Some(mut text) = id.strip_prefix(head) else {
        return false;
    };
    let mut rest = tail;
    while let Some((piece, after)) = rest.split_once('*') {
        let Some((_, end)) = text.split_once(piece) else {
            return false;
        };
        text = end;
        rest = after;
    }
    text.ends_with(rest)
}
impl Config {
    fn models(&self, provider: &str, entries: &[Model]) -> Vec<String> {
        let mut models = vec![];
        let prefix = format!("{provider}/");
        for s in self.model_order.iter().chain(entries.iter().map(|m| &m.id)) {
            if !s.starts_with(&prefix)
                || !valid_model(s)
                || s.len() == prefix.len()
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.:/+".contains(&b))
            {
                continue;
            }
            if !entries.is_empty() && !entries.iter().any(|m| &m.id == s) {
                continue;
            }
            if models.contains(s) || self.hidden.iter().any(|rule| hidden(rule, s)) {
                continue;
            }
            models.push(s.clone());
            if models.len() == 64 {
                break;
            }
        }
        models
    }
}
fn add(list: &mut Vec<Profile>, id: &str, label: &str, argv: Vec<String>, models: Vec<String>) {
    let Some(model) = models.first().cloned() else {
        return;
    };
    if list.len() >= 30
        || list
            .iter()
            .any(|p| p.id == id || p.model.as_ref() == Some(&model) && p.argv == argv)
    {
        return;
    }
    let label = if list.iter().any(|p| p.label == label) {
        format!("{label} · OMP")
    } else {
        label.to_owned()
    };
    list.push(Profile {
        id: id.to_owned(),
        label,
        argv,
        tools: Some("omp".into()),
        model: Some(model),
        app_server: None,
        models,
        discovery: Default::default(),
    });
}
pub(super) fn discover(home: &Path, list: &mut Vec<Profile>) {
    discover_from(home, &super::directory(), list)
}

fn discover_from(home: &Path, config: &Path, list: &mut Vec<Profile>) {
    let Some(file) = owner_file(home, ".config/orca-omp/variants.json", false, 524_288) else {
        return;
    };
    let Ok(data) = serde_json::from_reader::<_, Config>(std::io::BufReader::new(file)) else {
        return;
    };
    if data.model_order.len() > 1024 || data.hidden.len() > 256 || data.variants.len() > 64 {
        return;
    }
    for (provider, id, name) in [
        ("kimi-code", "omp-kimi", "Kimi"),
        ("deepseek-api", "omp-deepseek", "DeepSeek"),
    ] {
        if data.main_groups.contains_key(provider) {
            add(
                list,
                id,
                name,
                vec!["omp".into()],
                data.models(provider, &[]),
            )
        }
    }
    let approved = imports(config);
    for v in &data.variants {
        if !(1..=256).contains(&v.models.len()) {
            continue;
        }
        let (provider, path, slot, label) = if v.id == "zai" {
            ("zai", ".config/zai/paseo-omp", None, "GLM".into())
        } else if let Some(n) =
            v.id.strip_prefix("claude-")
                .and_then(|s| s.parse::<u8>().ok())
                .filter(|n| (1..=12).contains(n))
        {
            (
                "anthropic",
                ".local/bin/paseo-omp-claude",
                Some(n),
                format!("Claude {n} · OMP"),
            )
        } else {
            let Some(entry) = approved.get(&v.id) else {
                continue;
            };
            let id = format!("omp-{}", v.id);
            if !super::journal::id(&v.id) || !super::journal::id(&id) {
                continue;
            }
            if let Some(argv) = python_wrapper(home, &v.command, entry) {
                let before = list.len();
                add(list, &id, &entry.label, argv, data.models(&v.id, &v.models));
                if let (Some(p), Some(file)) = (list.get_mut(before), &entry.models_file) {
                    super::models::import_omp(home, file, p);
                }
            }
            continue;
        };
        if let Some(argv) = wrapper(home, path, slot, &v.command) {
            add(
                list,
                &format!("omp-{}", v.id),
                &label,
                argv,
                data.models(provider, &v.models),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, os::unix::fs::PermissionsExt};
    #[test]
    fn custom_inventory_needs_an_exact_private_approval() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let config = home.join("settings");
        let inventory = home.join(".config/orca-omp/variants.json");
        let script = home.join("example/launch.py");
        let policy = config.join("omp-imports.json");
        for file in [&policy, &inventory, &script] {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
        }
        let args = json!(["/usr/bin/python3", script]);
        let mut data = json!({"variants":[{"id":"sample","command":args,"models":[
            {"id":"sample/demo"},{"id":"other/wrong"}
        ]}]});
        let read = |data: &serde_json::Value| {
            fs::write(&inventory, data.to_string()).unwrap();
            let mut list = Vec::new();
            discover_from(home, &config, &mut list);
            list
        };
        fs::write(&script, "raise RuntimeError('not for discovery')").unwrap();
        fs::write(
            home.join("example/models.yml"),
            "providers:\n  sample:\n    models:\n      - id: demo\n        contextWindow: 5000\n",
        )
        .unwrap();
        assert!(read(&data).is_empty());
        fs::write(
            &policy,
            json!({"sample":{"label":"Example","command":args,
                  "modelsFile":"example/models.yml"}})
            .to_string(),
        )
        .unwrap();
        fs::set_permissions(&policy, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(read(&data).is_empty());
        fs::set_permissions(&policy, fs::Permissions::from_mode(0o600)).unwrap();
        if Path::new("/usr/bin/python3").is_file() {
            let list = read(&data);
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].id, "omp-sample");
            assert_eq!(list[0].models, ["sample/demo"]);
            assert_eq!(
                list[0].discovery.get("sample/demo").unwrap().window,
                Some(5000)
            );
            let public = json!(list).to_string();
            assert!(!public.contains("launch.py") && !public.contains("models.yml"));
        }
        data["variants"][0]["command"] = json!(["/bin/sh", script]);
        assert!(read(&data).is_empty());
        data["variants"][0]["command"] = json!(["/usr/bin/python3", script, "-c"]);
        assert!(read(&data).is_empty());
        data["variants"][0]["command"] = args;
        fs::set_permissions(&script, fs::Permissions::from_mode(0o666)).unwrap();
        assert!(read(&data).is_empty());
        fs::remove_file(&script).unwrap();
        assert!(read(&data).is_empty());
    }
    #[test]
    fn only_known_owned_wrappers_and_projected_ids() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let conf = home.join(".config/orca-omp/variants.json");
        let exe = home.join(".config/zai/paseo-omp");
        for f in [&exe, &conf] {
            fs::create_dir_all(f.parent().unwrap()).unwrap()
        }
        fs::write(&exe, "#!/bin/sh\nexit 1\n").unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o700)).unwrap();
        let mut meta = json!({"mainGroups":{"kimi-code":"Alias"},"modelOrder":["kimi-code/visible","kimi-code/hidden","-wrong","zai/ok"],"hidden":["*/hid*"],"variants":[{"id":"zai","command":[exe],"models":[{"id":"zai/ok"},{"id":"other/wrong"}]},{"id":"claude-1","command":["/bin/sh","-c","evil"],"models":[{"id":"anthropic/anything"}]}]});
        let read = |q: &serde_json::Value| {
            fs::write(&conf, q.to_string()).unwrap();
            let mut list = vec![];
            discover(home, &mut list);
            list
        };
        let list = read(&meta);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].models, ["kimi-code/visible"]);
        assert_eq!(list[1].models, ["zai/ok"]);
        assert!(!json!(list).to_string().contains("paseo-omp"));
        meta["variants"][0]["command"] = json!([exe, "--extension", "evil"]);
        assert_eq!(read(&meta).len(), 1);
        fs::set_permissions(&conf, fs::Permissions::from_mode(0o666)).unwrap();
        assert!(read(&meta).is_empty())
    }
}
