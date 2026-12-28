use super::local::*;
use crate::host::{Host, Options};
use anyhow::Result;
use serde_json::{json, Value};
use std::path::Path;

fn host(root: &Path) -> Result<Host> {
    let opts = Options {
        root: root.into(),
        state: root.into(),
        name: "Fixture".into(),
        panels: None,
        profiles: vec![],
        scanner: None,
        devices: false,
        desktop: None,
        quotas: false,
    };
    let (mut h, mut codes) = Host::create(opts, "127.0.0.1:6789".parse()?, 1)?;
    h.remember([8; 32], &mut codes, false, false)?;
    Ok(h)
}

fn edit(name: &str, scope: &str) -> Value {
    json!({"name":name, "scope":scope, "description":"Проверь макет афиши", "instruction":"Test rule 731"})
}

#[test]
fn active_skills_follow_the_executing_vault_and_exact_project() -> Result<()> {
    let a = tempfile::tempdir()?;
    let b = tempfile::tempdir()?;
    let other = host(b.path())?;
    let project = edit("poster-check", "project");
    let mac = edit("shared", "mac");
    let by_name = json!({"name":"poster-check"});
    {
        let h = host(a.path())?;
        let vault = h.vault.as_deref().unwrap();
        let receipt = propose(vault, "work", &project)?;
        assert_eq!(receipt, propose(vault, "work", &project)?);
        assert!(read(Some(vault), "work", &by_name).is_err());
        assert_eq!(read(Some(vault), "work", &Value::Null)?["count"], 24);
        assert!(settings(
            vault,
            "elsewhere",
            &json!({"action":"view","name":receipt.name,
            "expectedVersion":receipt.version})
        )
        .is_err());
        let mut accepted = project.clone();
        accepted["expectedVersion"] = json!(receipt.version);
        settings(vault, "work", &json!({"action":"save","edit":accepted}))?;
        settings(vault, "", &json!({"action":"save","edit":mac}))?;
        let catalog = read(Some(vault), "work", &json!({}))?;
        assert_eq!(catalog["count"], 26);
        assert!(!catalog.to_string().contains("Test rule"));
        assert!(!settings(vault, "work", &json!({"action":"list"}))?
            .to_string()
            .contains("Test rule"));
        let bytes = std::fs::read(a.path().join(".cove-vault/local-skills-v1"))?;
        assert!(!String::from_utf8_lossy(&bytes).contains("Test rule"));
    }
    let h = host(a.path())?;
    let vault = h.vault.as_deref();
    assert_eq!(
        read(vault, "work", &by_name)?["instruction"],
        "Test rule 731"
    );
    for cwd in ["work/sub", "work2", "other", ""] {
        assert!(read(vault, cwd, &by_name).is_err());
        assert_eq!(read(vault, cwd, &json!({"name":"shared"}))?["scope"], "mac");
    }
    for name in ["shared", "poster-check"] {
        assert!(read(other.vault.as_deref(), "work", &json!({"name":name})).is_err());
        assert!(read(None, "work", &json!({"name":name})).is_err());
    }
    assert!(read(vault, "other", &json!({"name":"poster-check","cwd":"work"})).is_err());
    Ok(())
}

#[test]
fn stale_writes_and_draft_edits_cannot_replace_live_guidance() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let h = host(dir.path())?;
    let v = h.vault.as_deref().unwrap();
    let mut entry = edit("proof", "mac");
    let read_proof = || read(Some(v), "", &json!({"name":"proof"}));
    let save = |x: &Value| settings(v, "work", &json!({"action":"save","edit":x}));
    save(&entry)?;
    assert!(save(&entry).is_err());
    entry["instruction"] = json!("Edited rule");
    entry["expectedVersion"] = read_proof()?["version"].clone();
    let proposal = propose(v, "work", &entry)?;
    assert_eq!(read_proof()?["instruction"], "Test rule 731");
    assert!(save(&entry).is_err());
    let action = |op: &str, version: u64| {
        settings(
            v,
            "work",
            &json!({"action":op,
        "name":"proof","expectedVersion":version,"enabled":false}),
        )
    };
    action("discard", proposal.version)?;
    assert_eq!(read_proof()?["instruction"], "Test rule 731");
    entry["expectedVersion"] = read_proof()?["version"].clone();
    let proposal = propose(v, "", &entry)?;
    entry["expectedVersion"] = json!(proposal.version);
    let list = save(&entry)?;
    assert_eq!(read_proof()?["instruction"], "Edited rule");
    let list = action("toggle", list["items"][0]["version"].as_u64().unwrap())?;
    assert!(read_proof().is_err());
    assert!(validate(Some(v), "", "/skill proof run").is_err());
    let deleted = action("delete", list["items"][0]["version"].as_u64().unwrap())?;
    assert_eq!(deleted["items"], json!([]));
    save(&edit("proof", "mac"))?;
    assert!(action("delete", 1).is_err());
    assert_eq!(read_proof()?["instruction"], "Test rule 731");
    Ok(())
}

#[test]
fn custom_routing_does_not_match_quotes_cancellations_or_ties() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let h = host(dir.path())?;
    let v = h.vault.as_deref().unwrap();
    let offer = |cwd: &str, text: &str| hint(Some(v), cwd, text, &mut super::Delivery::default());
    settings(
        v,
        "docs",
        &json!({"action":"save","edit":edit("proof","project")}),
    )?;
    assert!(offer("docs", "/skill proof")?.contains("Test rule 731"));
    assert!(offer("docs", "/Skill proof")?.contains("Test rule 731"));
    assert!(offer("docs", "Проверь макет афиши для фестиваля")?.contains("Test rule 731"));
    assert!(offer("docs", "Проверь макет афиши в среду")?.contains("Suggested"));
    assert!(offer("docs", "/skill missing hello").is_err());
    assert!(offer("other", "/skill proof hello").is_err());
    assert!(offer("other", "Проверь макет афиши")?.is_empty());
    for prompt in [
        "стоп",
        "ну что?",
        "Translate «проверь макет афиши»",
        "не проверяй макет афиши",
        "Создай скилл проверь макет афиши",
        "Пример\nпроверь макет афиши",
        "Проверь код",
    ] {
        assert!(offer("docs", prompt)?.is_empty(), "{prompt}");
    }
    settings(
        v,
        "docs",
        &json!({"action":"save","edit":edit("proof-two","mac")}),
    )?;
    assert!(offer("docs", "Проверь макет афиши")?.is_empty());
    assert!(offer("docs", "/skill proof-two")?.contains("Requested"));
    Ok(())
}

#[test]
fn invalid_reserved_or_overlapping_names_are_rejected() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let h = host(dir.path())?;
    let v = h.vault.as_deref().unwrap();
    for key in [
        "verify-change",
        "continue-task",
        "",
        " X ",
        "../../other",
        "a--b",
        "Upper",
        "1a",
    ] {
        assert!(propose(v, "", &edit(key, "mac")).is_err());
    }
    let mut args = edit("release", "mac");
    for bad in [" ", "\u{202e}hidden", "\u{0}", &"a".repeat(10241)] {
        args["instruction"] = json!(bad);
        assert!(propose(v, "", &args).is_err());
    }
    let mut extra = edit("release", "project");
    extra["cwd"] = json!("other");
    assert!(propose(v, "", &extra).is_err());
    propose(v, "a", &edit("release", "project"))?;
    propose(v, "b", &edit("release", "project"))?;
    assert!(propose(v, "c", &edit("release", "mac")).is_err());
    assert_eq!(
        read(Some(v), "a", &json!({"name":"verify-change"}))?,
        super::read(&json!({"name":"verify-change"}))?
    );
    Ok(())
}
