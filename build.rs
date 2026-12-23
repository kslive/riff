// Compile the reviewed pack, not a path in a user's home or project.
// No host filesystem, network or YAML interpreter is involved at runtime.
fn skills() {
    use std::{collections::BTreeMap, fs, path::Path};
    const ROOT: &str = "agents/riff-skills";
    println!("cargo:rerun-if-changed={ROOT}");
    let mut index = BTreeMap::new();
    for entry in fs::read_dir(ROOT).unwrap() {
        let path = entry.unwrap().path();
        assert!(
            path.is_dir() && !path.is_symlink(),
            "invalid skill directory"
        );
        let file = path.join("SKILL.md");
        assert!(file.is_file() && !file.is_symlink());
        let source = fs::read_to_string(&file).unwrap().replace("\r\n", "\n");
        let (header, body) = source
            .strip_prefix("---\n")
            .unwrap()
            .split_once("\n---\n")
            .unwrap();
        let (name, description) = header.split_once("\ndescription: ").unwrap();
        let name = name.strip_prefix("name: ").unwrap();
        assert!(
            name.len() <= 64
                && name.split('-').all(|part| !part.is_empty()
                    && part
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
        );
        assert_eq!(path.file_name().unwrap(), name);
        assert!(!description.is_empty() && description.len() < 1024 && !description.contains('\n'));
        assert!(body.trim().starts_with("# ") && source.len() <= 8192);
        let row =
            format!("Skill {{ name: {name:?}, description: {description:?}, body: {body:?} }},\n");
        assert!(index.insert(name.to_owned(), row).is_none());
    }
    assert_eq!(index.len(), 24, "incomplete Riff Skills release");
    let rows = index.into_values().collect::<String>();
    let out = std::env::var_os("OUT_DIR").unwrap();
    fs::write(
        Path::new(&out).join("riff_skills.rs"),
        format!("const PACK: &[Skill] = &[\n{rows}];\n"),
    )
    .unwrap();
}

fn main() {
    skills();
    println!("cargo:rerun-if-changed=src/host/power/sensors.m");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        cc::Build::new()
            .file("src/host/power/sensors.m")
            .flag("-fobjc-arc")
            .compile("riff_power_sensors");
        for framework in ["Foundation", "IOKit", "CoreGraphics"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
}
