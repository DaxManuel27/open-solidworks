//! `openforge call`: any catalog tool from the command line.

use std::path::Path;
use std::process::{Command, Output};

use serde_json::{Value, json};

fn call(file: &Path, tool: &str, arguments: Value, save: bool) -> Output {
    let mut c = Command::new(env!("CARGO_BIN_EXE_openforge"));
    c.arg("call").arg(file).arg(tool).arg(arguments.to_string());
    if save {
        c.arg("--save");
    }
    c.output().unwrap()
}

#[test]
fn calls_change_the_file_only_when_saving() {
    let dir = std::env::temp_dir().join(format!("openforge-call-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("part.ofp");
    of_model::file::save(&of_model::Document::default(), &file).unwrap();
    let before = std::fs::read(&file).unwrap();
    let style = json!({ "style": "wireframe" });

    let out = call(&file, "set_display_options", style.clone(), false);
    assert!(out.status.success(), "{out:?}");
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(std::fs::read(&file).unwrap(), before);

    // By method name too, and saved.
    let out = call(&file, "display.options.set", style, true);
    assert!(out.status.success(), "{out:?}");
    let out = call(&file, "get_display", json!({}), false);
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(result["result"]["display"]["style"], "wireframe");

    // A refused call says so, fails and saves nothing.
    let saved = std::fs::read(&file).unwrap();
    let out = call(&file, "set_front_view", json!({}), true);
    assert!(!out.status.success());
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(result["ok"], false);
    assert!(
        !call(&file, "no_such_tool", json!({}), true)
            .status
            .success()
    );
    assert_eq!(std::fs::read(&file).unwrap(), saved);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn export_says_what_it_wrote_and_left_out() {
    let dir = std::env::temp_dir().join(format!("openforge-export-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("part.ofp");
    let block = include_str!("../../../bench/fixtures/block.ofp");
    std::fs::write(&file, block).unwrap();
    let oak = json!({ "targets": [{ "type": "part" }], "library": "Oak" });
    assert!(call(&file, "assign_appearance", oak, true).status.success());
    let export = |name: &str| {
        let out = Command::new(env!("CARGO_BIN_EXE_openforge"))
            .arg("export")
            .arg(&file)
            .arg(dir.join(name))
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let said = export("a.obj");
    assert!(said.contains("a.mtl") && said.contains(".png"), "{said}");
    assert!(!said.contains("left out"), "{said}");
    assert!(export("a.3mf").contains("left out: texture Oak"));
    std::fs::remove_dir_all(&dir).ok();
}
