//! Phase 7 analyses, progress and cancellation over `openforge serve`.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{Value, json};

struct Core {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next: u64,
    /// Progress notifications seen, by request ID.
    progress: Vec<(u64, f64, String)>,
}

impl Core {
    fn start() -> Core {
        let mut child = Command::new(env!("CARGO_BIN_EXE_openforge"))
            .arg("serve")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Core {
            child,
            stdin,
            stdout,
            next: 1,
            progress: Vec::new(),
        }
    }

    fn send(&mut self, method: &str, params: Value) -> u64 {
        let id = self.next;
        self.next += 1;
        let req = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        writeln!(self.stdin, "{req}").unwrap();
        self.stdin.flush().unwrap();
        id
    }

    fn cancel(&mut self, id: u64) {
        let note = json!({ "jsonrpc": "2.0", "method": "$/cancelRequest", "params": { "id": id } });
        writeln!(self.stdin, "{note}").unwrap();
        self.stdin.flush().unwrap();
    }

    /// Read until `id` reports progress with this message prefix.
    fn wait_progress(&mut self, id: u64, prefix: &str) {
        loop {
            let mut line = String::new();
            self.stdout.read_line(&mut line).unwrap();
            let msg: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(
                msg["method"], "$/progress",
                "finished before reporting: {msg}"
            );
            let p = &msg["params"];
            let message = p["message"].as_str().unwrap().to_string();
            let mine = p["id"].as_u64() == Some(id);
            self.progress.push((
                p["id"].as_u64().unwrap(),
                p["fraction"].as_f64().unwrap(),
                message.clone(),
            ));
            if mine && message.starts_with(prefix) {
                return;
            }
        }
    }

    /// The response to `id`, collecting progress on the way.
    fn wait(&mut self, id: u64) -> Value {
        loop {
            let mut line = String::new();
            self.stdout.read_line(&mut line).unwrap();
            let msg: Value = serde_json::from_str(&line).unwrap();
            if msg["method"] == "$/progress" {
                let p = &msg["params"];
                self.progress.push((
                    p["id"].as_u64().unwrap(),
                    p["fraction"].as_f64().unwrap(),
                    p["message"].as_str().unwrap().to_string(),
                ));
                continue;
            }
            assert_eq!(msg["id"], json!(id));
            return msg;
        }
    }

    fn ok(&mut self, method: &str, params: Value) -> Value {
        let id = self.send(method, params);
        let msg = self.wait(id);
        assert!(msg.get("error").is_none(), "{method}: {}", msg["error"]);
        msg["result"].clone()
    }
}

impl Drop for Core {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A 10 mm cube with one edge rounded.
fn rounded_block(core: &mut Core) {
    core.ok("doc.new", json!({}));
    let sketch = core.ok("sketch.new", json!({"plane": {"type": "front_plane"}}))["id"].clone();
    core.ok(
        "sketch.edit",
        json!({"id": sketch, "op": { "op": "rectangle", "a": [0, 0], "b": [10, 10] }}),
    );
    core.ok("sketch.close", json!({}));
    core.ok(
        "feature.add",
        json!({"feature": {"type": "extrude", "sketch": sketch, "end1": {"type": "blind", "depth": 10}}}),
    );
    let topology = core.ok("doc.topology", json!({}));
    let edge = topology["edges"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| {
            let hi = |p: &Value, k: usize| p[k].as_f64().unwrap() > 9.9;
            e["curve"] == "line"
                && hi(&e["start"], 2)
                && hi(&e["end"], 2)
                && hi(&e["start"], 1)
                && hi(&e["end"], 1)
        })
        .unwrap()["ref"]
        .clone();
    let r = core.ok(
        "feature.add",
        json!({"feature": {"type": "fillet", "edges": [edge], "radius": 3}}),
    );
    for f in r["features"].as_array().unwrap() {
        assert!(f["error"].is_null(), "{}", f["error"]);
    }
}

fn decode_f32(s: &str) -> Vec<f32> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .unwrap()
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
}

#[test]
fn analyses_answer_over_rpc_and_cache() {
    let mut core = Core::start();
    rounded_block(&mut core);
    let curvature = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "curvature", "kind": "maximum"}}),
    );
    let field = &curvature["field"];
    let values = decode_f32(field["values"].as_str().unwrap());
    assert_eq!(
        values.len() * 3,
        decode_f32(field["positions"].as_str().unwrap()).len()
    );
    // The fillet's radius is 3 mm.
    assert!(
        (field["max"].as_f64().unwrap() - 1.0 / 3.0).abs() < 1e-6,
        "{}",
        field["max"]
    );
    // A second identical request comes from the cache, unchanged.
    let again = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "curvature", "kind": "maximum"}}),
    );
    assert_eq!(again["field"], curvature["field"]);

    let zebra = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "zebra", "precision": 0.8}}),
    );
    assert!(zebra["mesh"]["normals"].is_string());

    let thickness = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "thickness", "target": 20, "method": "ray"}}),
    );
    assert!(!thickness["regions"].as_array().unwrap().is_empty());
    assert!(thickness["field"]["max"].as_f64().unwrap() <= 10.0 * 3f64.sqrt() + 1e-3);

    let deviation = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "edge_deviation"}}),
    );
    let edges = deviation["edges"].as_array().unwrap();
    assert!(
        edges.iter().any(|e| e["max"].as_f64().unwrap() < 1e-4),
        "tangent fillet edges"
    );
    assert!((deviation["max"].as_f64().unwrap() - std::f64::consts::FRAC_PI_2).abs() < 1e-6);

    let fillet_edge = edges
        .iter()
        .find(|e| e["max"].as_f64().unwrap() < 1e-4)
        .unwrap()["ref"]
        .clone();
    let combs = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "curvature_combs", "edges": [fillet_edge]}}),
    );
    assert_eq!(combs["combs"].as_array().unwrap().len(), 1);

    let sym = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "symmetry", "plane": {"type": "right_plane"}}}),
    );
    assert_eq!(sym["faces"].as_array().unwrap().len(), 7);

    let draft = core.ok(
        "doc.analysis",
        json!({"analysis": {"type": "draft_field", "pull": {"type": "front_plane"}}}),
    );
    assert!((draft["field"]["max"].as_f64().unwrap() - std::f64::consts::FRAC_PI_2).abs() < 1e-4);

    let err = core.send(
        "doc.analysis",
        json!({"analysis": {"type": "thickness", "target": -1}}),
    );
    assert!(
        core.wait(err)["error"]["message"]
            .as_str()
            .unwrap()
            .contains("positive")
    );
}

#[test]
fn long_requests_report_progress_and_cancel() {
    let mut core = Core::start();
    rounded_block(&mut core);
    // Fine sphere thickness takes minutes; cancel it while it measures.
    let id = core.send(
        "doc.analysis",
        json!({"analysis": {"type": "thickness", "target": 5, "method": "sphere", "precision": 1.0}}),
    );
    core.wait_progress(id, "Measuring");
    let asked = std::time::Instant::now();
    core.cancel(id);
    let msg = core.wait(id);
    assert_eq!(msg["error"]["data"]["code"], "E_CANCELLED", "{msg}");
    assert!(
        asked.elapsed().as_secs_f64() < 2.0,
        "cancel took {:?}",
        asked.elapsed()
    );
    // Nothing changed and the core keeps answering.
    let info = core.ok("doc.info", json!({}));
    assert_eq!(info["features"].as_array().unwrap().len(), 3);
    // Cancelling something already finished does nothing.
    core.cancel(1);
    // Coarser: long enough to pass the first-report delay (100 ms), short
    // enough that the suite stays quick.
    let id = core.send(
        "doc.analysis",
        json!({"analysis": {"type": "thickness", "target": 5, "method": "ray", "precision": 0.6}}),
    );
    let done = core.wait(id);
    assert!(done.get("error").is_none(), "{done}");
    assert!(
        core.progress.iter().any(|(r, _, _)| *r == id),
        "{:?}",
        core.progress
    );
}

#[test]
fn pmi_round_trips_over_rpc() {
    let mut core = Core::start();
    rounded_block(&mut core);
    let r = core.ok("pmi.recognize", json!({}));
    let features = r["pmi"]["features"].as_array().unwrap();
    assert!(!features.is_empty());
    let fillet = features
        .iter()
        .find(|f| f["feature"]["type"] == "fillet")
        .unwrap()["id"]
        .clone();
    let added = core.ok(
        "pmi.add_annotation",
        json!({"annotation": {"type": "size", "feature": fillet}, "view": 1}),
    );
    let id = added["created"].clone();
    let a = added["pmi"]["annotations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["id"] == id)
        .unwrap()
        .clone();
    assert_eq!(a["text"], json!(["R3.00"]));
    assert_eq!(a["dangling"], false);
    // Moving the text keeps the annotation and doesn't rebuild.
    core.ok("pmi.update_annotation", json!({"id": id, "at": [1, 2, 3]}));
    let s = core.ok("pmi.state", json!({}));
    assert_eq!(s["annotations"][0]["at"], json!([1.0, 2.0, 3.0]));
    // Undo restores the old position; a dangling target is refused.
    core.ok("doc.undo", json!({}));
    let s = core.ok("pmi.state", json!({}));
    assert_ne!(s["annotations"][0]["at"], json!([1.0, 2.0, 3.0]));
    let bad = core.send(
        "pmi.add_annotation",
        json!({"annotation": {"type": "datum", "label": "A", "target": {"type": "topology", "reference": {"type": "face", "name": "99.nope"}}}}),
    );
    assert!(core.wait(bad).get("error").is_some());
    core.ok("pmi.delete", json!({"ids": [id]}));
    let s = core.ok("pmi.state", json!({}));
    assert_eq!(s["annotations"].as_array().unwrap().len(), 0);
}

#[test]
fn annotations_move_between_views_and_flip() {
    let mut core = Core::start();
    rounded_block(&mut core);
    let note = core.ok(
        "pmi.add_annotation",
        json!({"annotation": {"type": "note", "text": "DEBURR"}, "view": 1}),
    )["created"]
        .as_u64()
        .unwrap();
    // A custom view on the top plane; the note moves into it, flipped.
    let view = core.ok(
        "pmi.add_view",
        json!({"name": "Top A", "normal": [0, 1, 0], "up": [0, 0, -1], "plane": {"type": "top_plane"}}),
    )["created"]
        .as_u64()
        .unwrap();
    core.ok(
        "pmi.update_annotation",
        json!({"id": note, "view": view, "flipped": true}),
    );
    let s = core.ok("pmi.state", json!({}));
    let a = &s["annotations"][0];
    assert_eq!(
        (a["view"].as_u64(), a["normal"].clone()),
        (Some(view), json!([0.0, 1.0, 0.0]))
    );
    assert_eq!(a["annotation"]["flipped"], true);
    // Rename and turn the view; standard views and half a frame are refused.
    core.ok("pmi.update_view", json!({"id": view, "name": "Top B"}));
    let s = core.ok("pmi.state", json!({}));
    assert!(
        s["views"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["name"] == "Top B")
    );
    for bad in [
        json!({"id": 1, "name": "Mine"}),
        json!({"id": view, "normal": [1, 0, 0]}),
        json!({"id": view, "name": " "}),
        json!({"id": 99, "name": "Nope"}),
    ] {
        let r = core.send("pmi.update_view", bad.clone());
        assert!(core.wait(r).get("error").is_some(), "{bad}");
    }
    core.ok(
        "pmi.update_view",
        json!({"id": view, "normal": [1, 0, 0], "up": [0, 1, 1], "plane": null}),
    );
    let s = core.ok("pmi.state", json!({}));
    let v = s["views"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == view)
        .unwrap()
        .clone();
    assert_eq!(v["normal"], json!([1.0, 0.0, 0.0]));
    assert!(v.get("plane").is_none_or(Value::is_null));
    // Deleting the view leaves its annotations unassigned.
    core.ok("pmi.delete", json!({"ids": [view]}));
    let s = core.ok("pmi.state", json!({}));
    assert!(s["annotations"][0]["view"].is_null());
}

#[test]
fn auto_tolerance_fully_constrains_and_undoes() {
    let mut core = Core::start();
    rounded_block(&mut core);
    // Recognises first, since nothing has been.
    let r = core.ok("pmi.auto_scheme", json!({}));
    assert!(r["added"].as_u64().unwrap() > 0, "{r}");
    let status = core.ok("pmi.status", json!({}));
    let items = status["features"].as_array().unwrap();
    assert!(!items.is_empty());
    let loose: Vec<_> = items.iter().filter(|s| s["status"] != "fully").collect();
    assert!(loose.is_empty(), "{loose:#?}");
    // Running again with replace doesn't pile annotations up.
    let n = r["pmi"]["annotations"].as_array().unwrap().len();
    let again = core.ok("pmi.auto_scheme", json!({"replace": true}));
    assert_eq!(again["pmi"]["annotations"].as_array().unwrap().len(), n);
    // The state reports status for the panel.
    let s = core.ok("pmi.state", json!({}));
    assert_eq!(s["status"].as_array().unwrap().len(), items.len());
    core.ok("doc.undo", json!({}));
    core.ok("doc.undo", json!({}));
    let s = core.ok("pmi.state", json!({}));
    assert_eq!(s["annotations"].as_array().unwrap().len(), 0);
}

#[test]
fn step_export_and_import_carry_pmi_and_views() {
    let dir = std::env::temp_dir().join(format!("of-step-pmi-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("block.step");
    let mut core = Core::start();
    rounded_block(&mut core);
    core.ok("pmi.auto_scheme", json!({}));
    core.ok(
        "pmi.add_annotation",
        json!({"annotation": {"type": "note", "text": "DEBURR"}}),
    );
    core.ok(
        "display.view3d.add",
        json!({"name": "Front", "annotation_view": 1, "pose": {"position": [0, 0, 300], "target": [0, 0, 0], "up": [0, 1, 0], "height": 80}}),
    );
    let before_state = core.ok("pmi.state", json!({}));
    let before = before_state["annotations"].as_array().unwrap().len();
    let text = |v: &Value| -> Vec<String> {
        let mut t: Vec<String> = v["annotations"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|a| a["kind"] != "note" && a["kind"] != "datum")
            .map(|a| format!("{} {}", a["kind"], a["text"]))
            .collect();
        t.sort();
        t
    };
    let out = core.ok("export", json!({"path": path}));
    // The note can't go, nor datum C, which no tolerance refers to.
    let pmi = &out["pmi"];
    let skipped: Vec<&str> = pmi["skipped"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["kind"].as_str().unwrap())
        .collect();
    assert_eq!(skipped, ["note", "datum"], "{out}");
    let written = pmi["written"].as_u64().unwrap() as usize;
    assert_eq!(written, before - 2, "{out}");
    assert_eq!(pmi["views"], 1);

    core.ok("doc.new", json!({}));
    let r = core.ok("import", json!({"path": path}));
    let report = &r["pmi_import"];
    assert!(report["skipped"].as_array().unwrap().is_empty(), "{report}");
    assert_eq!(report["views"], 1, "{report}");
    let s = core.ok("pmi.state", json!({}));
    let annotations = s["annotations"].as_array().unwrap();
    assert_eq!(annotations.len(), written);
    assert_eq!(text(&s), text(&before_state));
    assert!(annotations.iter().all(|a| a["dangling"] == false), "{s}");
    let views = r["display"]["views3d"].as_array().unwrap();
    assert_eq!(views[0]["name"], "Front");
    assert!(!views[0]["annotations"].as_array().unwrap().is_empty());
    // Undo removes the import with its PMI and views together.
    let u = core.ok("doc.undo", json!({}));
    assert!(
        u["display"]["views3d"]
            .as_array()
            .is_none_or(|v| v.is_empty())
    );
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn colours_travel_through_step_with_pmi_and_through_iges() {
    let dir = std::env::temp_dir().join(format!("of-colours-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut core = Core::start();
    rounded_block(&mut core);
    let face = core.ok("doc.topology", json!({}))["faces"][0]["ref"].clone();
    core.ok(
        "appearance.assign",
        json!({"targets": [{"type": "part"}], "appearance": {"name": "Blue", "color": [0.1, 0.25, 0.8]}}),
    );
    core.ok(
        "appearance.assign",
        json!({"targets": [{"type": "face", "face": face}], "appearance": {"name": "Red", "color": [0.8, 0.2, 0.1], "opacity": 0.5}}),
    );
    core.ok("pmi.auto_scheme", json!({}));
    let files = ["pmi.step", "plain.step", "part.igs"];
    for f in files {
        core.ok(
            "export",
            json!({"path": dir.join(f), "pmi": f == "pmi.step"}),
        );
    }
    for f in files {
        core.ok("doc.new", json!({}));
        let r = core.ok("import", json!({"path": dir.join(f)}));
        assert_eq!(
            r["color_import"],
            json!({"bodies": 1, "faces": 1, "unmatched": 0}),
            "{f}"
        );
        assert_eq!(r["pmi_import"]["added"].is_u64(), f == "pmi.step", "{f}");
        let list = core.ok("appearance.list", json!({}));
        let list = list["assignments"].as_array().unwrap();
        assert_eq!(list.len(), 2, "{f}");
        assert!(list.iter().all(|a| a["missing"] == false), "{f}");
        let of = |kind: &str| {
            let a = list.iter().find(|a| a["target"]["type"] == kind).unwrap();
            a["appearance"].clone()
        };
        let close = |a: &Value, want: [f64; 3]| {
            (0..3).all(|k| (a["color"][k].as_f64().unwrap() - want[k]).abs() < 1e-3)
        };
        assert!(close(&of("body"), [0.1, 0.25, 0.8]), "{f}: {list:?}");
        assert!(close(&of("face"), [0.8, 0.2, 0.1]), "{f}: {list:?}");
        let opacity = if f == "part.igs" { 1.0 } else { 0.5 };
        assert_eq!(of("face")["opacity"], opacity, "{f}");
        // One undo takes the import and its colours away.
        core.ok("doc.undo", json!({}));
        let list = core.ok("appearance.list", json!({}));
        assert!(list["assignments"].as_array().unwrap().is_empty(), "{f}");
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn publishes_a_3d_pdf_with_views_pmi_and_step() {
    let dir = std::env::temp_dir().join(format!("of-publish-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut core = Core::start();
    rounded_block(&mut core);
    core.ok("doc.save", json!({"path": dir.join("block.ofp")}));
    core.ok("pmi.auto_scheme", json!({}));
    let pose = |p: [f64; 3], up: [f64; 3]| json!({"position": p, "target": [0, 0, 0], "up": up, "height": 90});
    for (name, p, up, view) in [
        (
            "Isometric",
            [150.0, 150.0, 150.0],
            [0.0, 1.0, 0.0],
            Value::Null,
        ),
        ("Front", [0.0, 0.0, 300.0], [0.0, 1.0, 0.0], json!(1)),
        ("Top", [0.0, 300.0, 0.0], [0.0, 0.0, -1.0], json!(2)),
    ] {
        core.ok(
            "display.view3d.add",
            json!({"name": name, "pose": pose(p, up), "annotation_view": view}),
        );
    }
    let before = core.ok("doc.info", json!({}))["revision"].clone();
    // The preview shows the page as it will print: view buttons, notes and
    // title, with the model and image areas for the editor to draw.
    let t = core.ok("publish.templates", json!({}))["templates"][1]["template"].clone();
    let r = core.ok(
        "publish.preview",
        json!({"template": "Model, views and notes", "notes": ["DEBURR"], "title": "Block"}),
    );
    assert_eq!(r["views"], json!(["Isometric", "Front", "Top"]), "{r}");
    let model_rect = t["regions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["type"] == "model")
        .unwrap()["rect"]
        .clone();
    assert_eq!(r["model"], model_rect);
    assert_eq!(
        (r["width"].as_f64(), r["height"].as_f64()),
        (Some(420.0), Some(297.0))
    );
    let texts: Vec<&str> = r["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["prim"]["text"].as_str())
        .collect();
    for want in ["DEBURR", "Block", "Front", "Top", "Isometric"] {
        assert!(texts.contains(&want), "{want} in {texts:?}");
    }
    // An edited template is previewed as given, and a bad one is refused.
    let mut edited = t.clone();
    edited["regions"].as_array_mut().unwrap().push(json!({
        "type": "text", "rect": [10, 290, 100, 296], "text": "$PRP:\"Maker\"",
    }));
    core.ok("publish.preview", json!({"template_data": edited}));
    let mut bad = t.clone();
    bad["regions"]
        .as_array_mut()
        .unwrap()
        .push(json!({"type": "frame", "rect": [400, 10, 500, 20]}));
    let e = core.send("publish.preview", json!({"template_data": bad}));
    assert!(
        core.wait(e)["error"]["message"]
            .as_str()
            .unwrap()
            .contains("off the page")
    );
    let path = dir.join("block.pdf");
    let r = core.ok(
        "publish.pdf",
        json!({"path": path, "template": "Model, views and notes", "notes": ["DEBURR"], "attach_step": true}),
    );
    assert_eq!(r["views"], json!(["Isometric", "Front", "Top"]), "{r}");
    assert!(r["annotations"].as_u64().unwrap() > 3, "{r}");
    assert_eq!(r["attachments"], json!(["block.step"]));
    let bytes = std::fs::read(&path).unwrap();
    let text = String::from_utf8_lossy(&bytes);
    assert!(text.contains("/Subtype /U3D"));
    assert_eq!(text.matches("/S /GoTo3DView").count(), 3);
    assert!(text.contains("ISO-10303-21") || text.contains("/EmbeddedFiles"));
    // Publishing changes nothing.
    assert_eq!(core.ok("doc.info", json!({}))["revision"], before);
    // A template file next to the part works by relative name.
    let t = core.ok("publish.templates", json!({}))["templates"][0]["template"].clone();
    core.ok(
        "publish.template.save",
        json!({"path": dir.join("mine.oft3d"), "template": t}),
    );
    let r = core.ok(
        "publish.pdf",
        json!({"path": path, "template": "mine.oft3d", "views": [2]}),
    );
    assert_eq!(r["views"], json!(["Front"]));
    let bad = core.send("publish.pdf", json!({"path": dir.join("block.txt")}));
    assert!(core.wait(bad).get("error").is_some());
    std::fs::remove_dir_all(&dir).ok();
}
