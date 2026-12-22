//! Display settings on parts and assemblies through the session: every edit
//! is one undo step and none rebuilds the model.

use serde_json::{Value, json};

use crate::session::Session;
use crate::tools::EXAMPLE_BODY;
use crate::tools::tests::{example_assembly, example_part};

fn pose(x: f64) -> Value {
    json!({ "position": [x, 0, 200], "target": [0, 0, 0], "up": [0, 1, 0] })
}

fn ok(s: &mut Session, method: &str, params: Value) -> Value {
    s.handle(method, params)
        .unwrap_or_else(|e| panic!("{method}: {}", e.message))
}

fn refused(s: &mut Session, method: &str, params: Value) -> String {
    let before = ok(s, "display.get", json!({}));
    let revision = ok(s, "doc.info", json!({}))["revision"].clone();
    let e = s
        .handle(method, params.clone())
        .expect_err(&format!("{method} accepted {params}"));
    assert_eq!(
        ok(s, "display.get", json!({}))["display"],
        before["display"]
    );
    assert_eq!(ok(s, "doc.info", json!({}))["revision"], revision);
    e.message
}

/// Each edit, and a JSON pointer into `display` with the value it leaves.
/// Parts hide bodies in a snapshot, assemblies components.
fn edits(assembly: bool) -> Vec<(&'static str, Value, &'static str, Value)> {
    let snapshot = |bodies: Value, components: Value| {
        if assembly {
            ("hidden_components", components)
        } else {
            ("hidden", bodies)
        }
    };
    let (hidden, some) = snapshot(json!([EXAMPLE_BODY]), json!([["2"]]));
    let none = json!([]);
    vec![
        (
            "display.scene.set",
            json!({ "library": "Outdoor" }),
            "/scene/environment",
            json!("outdoor"),
        ),
        (
            "display.light.add",
            json!({ "kind": { "type": "point", "position": [1, 2, 3] } }),
            "/lights/3/name",
            json!("Point 4"),
        ),
        (
            "display.light.update",
            json!({ "id": 2, "intensity": 0.5 }),
            "/lights/1/intensity",
            json!(0.5),
        ),
        (
            "display.light.delete",
            json!({ "ids": [1, 2, 3, 4] }),
            "/lights",
            json!([]),
        ),
        (
            "display.camera.add",
            json!({ "pose": pose(0.0), "locked": true }),
            "/cameras/0/id",
            json!(5),
        ),
        (
            "display.render.set",
            json!({ "camera": 5, "width": 64 }),
            "/render/camera",
            json!(5),
        ),
        (
            "display.camera.update",
            json!({ "id": 5, "locked": false, "roll": 0.5 }),
            "/cameras/0/roll",
            json!(0.5),
        ),
        (
            "display.camera.delete",
            json!({ "ids": [5] }),
            "/render/camera",
            Value::Null,
        ),
        (
            "display.section.set",
            json!({ "section": { "planes": [{ "reference": { "type": "front_plane" }, "offset": 2 }] } }),
            "/section/planes/0/offset",
            json!(2.0),
        ),
        (
            "display.named_view.add",
            json!({ "name": "Cut", "pose": pose(1.0), "section": { "zonal": [[0, 0, 0], [1, 1, 1]] } }),
            "/named_views/0/section/caps",
            json!(true),
        ),
        (
            "display.named_view.update",
            json!({ "name": "Cut", "new_name": "Whole", "section": null }),
            "/named_views/0/name",
            json!("Whole"),
        ),
        (
            "display.named_view.delete",
            json!({ "names": ["Whole"] }),
            "/named_views",
            json!([]),
        ),
        ("display.section.clear", json!({}), "/section", Value::Null),
        (
            "display.snapshot.add",
            json!({ "pose": pose(2.0), "style": "wireframe", (hidden): some, "thumbnail": "aGk=" }),
            "/snapshots/0/style",
            json!("wireframe"),
        ),
        (
            "display.snapshot.update",
            json!({ "id": 6, "name": "Bare", (hidden): none }),
            "/snapshots/0/name",
            json!("Bare"),
        ),
        (
            "display.snapshot.delete",
            json!({ "ids": [6] }),
            "/snapshots",
            json!([]),
        ),
        (
            "display.walk.add",
            json!({ "keys": [{ "time": 0, "pose": pose(0.0) }, { "time": 2, "pose": pose(9.0) }] }),
            "/walks/0/keys/1/time",
            json!(2.0),
        ),
        (
            "display.walk.update",
            json!({ "name": "Walk 1", "new_name": "Tour" }),
            "/walks/0/name",
            json!("Tour"),
        ),
        (
            "display.walk.delete",
            json!({ "names": ["Tour"] }),
            "/walks",
            json!([]),
        ),
        (
            "display.options.set",
            json!({ "hidden_types": { "planes": true }, "tangent_edges": "phantom", "realistic": true }),
            "/hidden_types/planes",
            json!(true),
        ),
        (
            "display.options.set",
            json!({ "cartoon": true, "perspective": true, "viewports": { "layout": "four" } }),
            "/realistic",
            json!(false),
        ),
        (
            "display.options.set",
            json!({ "style": "hidden_lines_removed" }),
            "/style",
            json!("hidden_lines_removed"),
        ),
        (
            "display.options.set",
            json!({ "style": null }),
            "/style",
            Value::Null,
        ),
        (
            "display.model_break.set",
            json!({ "model_break": { "normal": [1, 0, 0], "start": 10, "end": 50, "gap": 5 } }),
            "/model_break/line",
            json!("zigzag"),
        ),
        (
            "display.model_break.set",
            json!({ "model_break": null }),
            "/model_break",
            Value::Null,
        ),
        (
            "display.front.set",
            json!({ "pose": pose(3.0) }),
            "/front/position/0",
            json!(3.0),
        ),
    ]
}

/// Run every edit, then undo and redo them all, comparing each state.
fn check_edits(s: &mut Session) {
    let assembly = s.assembly().is_some();
    // Assemblies have no build count: there a missing scene is the proof.
    let count = s.model().build_count();
    let mut states = vec![ok(s, "display.get", json!({}))["display"].clone()];
    for (method, params, at, want) in edits(assembly) {
        let r = ok(s, method, params.clone());
        let got = r["display"].pointer(at).unwrap_or(&Value::Null);
        assert_eq!(*got, want, "{method} {params}");
        assert!(r.get("scene").is_none(), "{method} sent the scene");
        states.push(ok(s, "display.get", json!({ "thumbnails": true }))["display"].clone());
    }
    let all = json!({ "thumbnails": true });
    for want in states[..states.len() - 1].iter().rev() {
        let r = ok(s, "doc.undo", json!({}));
        assert!(r.get("scene").is_none(), "undo sent the scene");
        assert_eq!(ok(s, "display.get", all.clone())["display"], *want);
    }
    for want in &states[1..] {
        let r = ok(s, "doc.redo", json!({}));
        assert!(r.get("scene").is_none(), "redo sent the scene");
        assert_eq!(ok(s, "display.get", all.clone())["display"], *want);
    }
    assert_eq!(
        s.model().build_count(),
        count,
        "a display edit rebuilt the model"
    );
}

#[test]
fn part_edits_undo_and_never_rebuild() {
    let mut s = example_part();
    check_edits(&mut s);
    let style = json!({ "bodies": [EXAMPLE_BODY], "style": "hidden_lines_visible" });
    let r = ok(&mut s, "display.body_style.set", style);
    assert_eq!(
        r["display"]["body_styles"][EXAMPLE_BODY],
        "hidden_lines_visible"
    );
    let off = json!({ "bodies": [EXAMPLE_BODY], "style": null });
    let r = ok(&mut s, "display.body_style.set", off.clone());
    assert_eq!(r["display"]["body_styles"], json!({}));
    // An edit that changes nothing is no undo step.
    let r2 = ok(&mut s, "display.body_style.set", off);
    assert_eq!(r2["revision"], r["revision"]);
    ok(&mut s, "doc.undo", json!({}));
    let r = ok(&mut s, "display.get", json!({}));
    assert_eq!(
        r["display"]["body_styles"][EXAMPLE_BODY],
        "hidden_lines_visible"
    );
    // Undoing past the display edits into geometry still redraws.
    let mut s = example_part();
    ok(
        &mut s,
        "parameter.set",
        json!({ "key": "f2.end1.depth", "value": 8 }),
    );
    ok(
        &mut s,
        "display.options.set",
        json!({ "perspective": true }),
    );
    assert!(ok(&mut s, "doc.undo", json!({})).get("scene").is_none());
    assert!(ok(&mut s, "doc.undo", json!({}))["scene"].is_object());
}

#[test]
fn assembly_edits_undo_and_style_components() {
    let dir = std::env::temp_dir().join(format!("openforge-display-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut s = example_assembly(&dir);
    check_edits(&mut s);
    let r = ok(
        &mut s,
        "display.component_style.set",
        json!({ "component": ["2"], "style": "wireframe" }),
    );
    let styled = json!([{ "component": ["2"], "style": "wireframe" }]);
    assert_eq!(r["display"]["component_styles"], styled);
    let r = ok(&mut s, "doc.undo", json!({}));
    assert!(r.get("scene").is_none());
    assert_eq!(r["display"]["component_styles"], json!([]));
    let r = ok(&mut s, "doc.redo", json!({}));
    assert_eq!(r["display"]["component_styles"], styled);
    // Saved with the assembly.
    let path = dir.join("styled.ofa");
    ok(&mut s, "doc.save", json!({ "path": path }));
    let r = ok(&mut s, "doc.open", json!({ "path": path }));
    assert_eq!(r["display"]["component_styles"], styled);
    assert_eq!(r["display"]["cartoon"], true);
    refused(
        &mut s,
        "display.component_style.set",
        json!({ "component": ["9"], "style": "wireframe" }),
    );
    refused(
        &mut s,
        "display.body_style.set",
        json!({ "bodies": [EXAMPLE_BODY], "style": "wireframe" }),
    );
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn bad_edits_change_nothing() {
    let mut s = example_part();
    ok(
        &mut s,
        "display.camera.add",
        json!({ "pose": pose(0.0), "locked": true }),
    );
    ok(
        &mut s,
        "display.named_view.add",
        json!({ "name": "A", "pose": pose(0.0) }),
    );
    let light = |kind: Value| json!({ "kind": kind });
    let cases = [
        (
            "display.scene.set",
            json!({ "library": "Nowhere" }),
            "no scene",
        ),
        ("display.scene.set", json!({}), "either"),
        (
            "display.scene.set",
            json!({ "scene": { "name": "X", "background": { "type": "image", "image": { "type": "stored", "id": "t0" } }, "environment": "studio" } }),
            "no texture",
        ),
        (
            "display.light.add",
            light(json!({ "type": "directional", "direction": [0, 0, 0] })),
            "zero",
        ),
        (
            "display.light.add",
            light(
                json!({ "type": "sun", "latitude": 95, "longitude": 0, "time": "2026-06-21T10:00" }),
            ),
            "latitude",
        ),
        (
            "display.light.update",
            json!({ "id": 9, "intensity": 1 }),
            "no light 9",
        ),
        (
            "display.light.delete",
            json!({ "ids": [1, 9] }),
            "no light 9",
        ),
        (
            "display.camera.update",
            json!({ "id": 1, "roll": 1 }),
            "locked",
        ),
        (
            "display.named_view.add",
            json!({ "name": " A ", "pose": pose(0.0) }),
            "two views",
        ),
        (
            "display.walk.add",
            json!({ "keys": [{ "time": 1, "pose": pose(0.0) }, { "time": 1, "pose": pose(0.0) }] }),
            "increase",
        ),
        (
            "display.section.set",
            json!({ "section": {} }),
            "plane or a zone",
        ),
        (
            "display.options.set",
            json!({ "realistic": true, "cartoon": true }),
            "both",
        ),
        ("display.model_break.set", json!({}), "model_break"),
        (
            "display.model_break.set",
            json!({ "model_break": { "normal": [1, 0, 0], "start": 5, "end": 5 } }),
            "past its start",
        ),
        (
            "display.render.set",
            json!({ "camera": 7 }),
            "does not exist",
        ),
        ("display.render.set", json!({ "format": "gif" }), "format"),
        (
            "display.render.set",
            json!({ "samples": 4_000_000_000u32 }),
            "samples",
        ),
        (
            "display.section.set",
            json!({ "section": { "planes": [{ "reference": { "type": "origin" } }] } }),
            "flat face",
        ),
        (
            "display.section.set",
            json!({ "section": { "zonal": [[0, 0, 0], [1, 1, 1]], "exclude_components": [["1"]] } }),
            "no components",
        ),
        (
            "display.front.set",
            json!({ "pose": { "position": [0, 0, 200], "target": [0, 0, 0], "up": [0, 0, 1] } }),
            "line of sight",
        ),
        (
            "display.body_style.set",
            json!({ "bodies": ["b9:0"], "style": "shaded" }),
            "no body",
        ),
        (
            "display.component_style.set",
            json!({ "component": ["1"], "style": "shaded" }),
            "needs an assembly",
        ),
        ("display.nothing", json!({}), "unknown method"),
        (
            "display.sun",
            json!({ "latitude": 0, "longitude": 0, "time": "noon" }),
            "not YYYY",
        ),
        (
            "display.sun.path",
            json!({ "latitude": 0, "longitude": 0, "date": "2026-02-30" }),
            "not YYYY",
        ),
        (
            "display.sun.path",
            json!({ "latitude": 0, "longitude": 0, "date": "2026-6-1" }),
            "not YYYY",
        ),
        (
            "display.sun.path",
            json!({ "latitude": 0, "longitude": 0, "date": "2026-02-03", "step": 0 }),
            "step",
        ),
    ];
    for (method, params, want) in cases {
        let message = refused(&mut s, method, params);
        assert!(message.contains(want), "{method}: {message}");
    }
}

#[test]
fn reads_leave_out_thumbnails_and_resolve_sun_lights() {
    let mut s = example_part();
    ok(
        &mut s,
        "display.snapshot.add",
        json!({ "pose": pose(0.0), "thumbnail": "aGk=" }),
    );
    let r = ok(&mut s, "display.get", json!({}));
    assert!(r["display"]["snapshots"][0].get("thumbnail").is_none());
    let r = ok(&mut s, "display.get", json!({ "thumbnails": true }));
    assert_eq!(r["display"]["snapshots"][0]["thumbnail"], "aGk=");

    let sun = |time: &str| json!({ "type": "sun", "latitude": 40, "longitude": -105, "time": time, "utc_offset": -6 });
    let r = ok(
        &mut s,
        "display.light.add",
        json!({ "kind": sun("2010-06-21T13:02") }),
    );
    let l = &r["display"]["lights"][3];
    assert_eq!(l["id"], r["created"]);
    let p = ok(
        &mut s,
        "display.sun",
        json!({ "latitude": 40, "longitude": -105, "time": "2010-06-21T13:02", "utc_offset": -6 }),
    );
    assert_eq!(l["direction"], p["direction"]);
    assert!((p["elevation"].as_f64().unwrap().to_degrees() - 73.44).abs() < 0.1);
    let r = ok(
        &mut s,
        "display.light.update",
        json!({ "id": l["id"], "kind": sun("2010-06-21T01:00") }),
    );
    assert_eq!(r["display"]["lights"][3]["direction"], Value::Null);
}

#[test]
fn sun_path_covers_a_day() {
    let mut s = example_part();
    // Boulder on the summer solstice: NOAA gives sunrise 5:32 and sunset
    // 20:32 daylight time with refraction and the sun's radius, which move
    // each about five minutes outward.
    let r = ok(
        &mut s,
        "display.sun.path",
        json!({ "latitude": 40, "longitude": -105, "date": "2010-06-21", "utc_offset": -6, "from": "06:00", "to": "12:00", "step": 60 }),
    );
    let samples = r["samples"].as_array().unwrap();
    assert_eq!(samples.len(), 7);
    assert_eq!(samples[6]["time"], "2010-06-21T12:00");
    assert!(samples.iter().all(|x| x["direction"].is_array()));
    let minutes = |v: &Value| {
        let t = v.as_str().unwrap();
        t[11..13].parse::<i32>().unwrap() * 60 + t[14..16].parse::<i32>().unwrap()
    };
    assert!((minutes(&r["sunrise"]) - (5 * 60 + 37)).abs() <= 3, "{r}");
    assert!((minutes(&r["sunset"]) - (20 * 60 + 27)).abs() <= 3, "{r}");
    let north = |date: &str| json!({ "latitude": 80, "longitude": 0, "date": date });
    let r = ok(&mut s, "display.sun.path", north("2026-06-21"));
    assert_eq!(
        (&r["sunrise"], &r["daylight_minutes"]),
        (&Value::Null, &json!(1440))
    );
    let r = ok(&mut s, "display.sun.path", north("2026-12-21"));
    assert_eq!(r["daylight_minutes"], 0);
    assert_eq!(r["samples"].as_array().unwrap().len(), 48);
}

#[test]
fn meshes_flag_tangent_edges() {
    use base64::Engine;
    let flags = |mesh: &Value| -> Vec<u32> {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(mesh["edge_flags"].as_str().unwrap())
            .unwrap();
        raw.chunks_exact(4)
            .map(|c| u32::from_le_bytes(c.try_into().unwrap()))
            .collect()
    };
    let mut s = example_part();
    let r = ok(
        &mut s,
        "feature.add",
        json!({ "feature": { "type": "fillet", "edges": [{ "type": "edge", "name": "E(2.end|2.s5)" }], "radius": 1 } }),
    );
    let body = &r["scene"]["body"];
    let f = flags(body);
    assert_eq!(f.len() as u64, body["edge_count"].as_u64().unwrap());
    assert_eq!(f.iter().filter(|x| **x == 1).count(), 2);

    let dir = std::env::temp_dir().join(format!("openforge-flags-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let r = ok(&mut example_assembly(&dir), "doc.info", json!({}));
    for mesh in r["scene"]["parts"].as_object().unwrap().values() {
        assert_eq!(flags(mesh), vec![0; 12]);
    }
    std::fs::remove_dir_all(&dir).ok();
}

/// The appearance target for the whole part.
fn whole() -> Value {
    json!({ "type": "part" })
}

fn image_scene(id: &Value) -> Value {
    json!({ "scene": { "name": "Photo", "environment": "studio",
        "background": { "type": "image", "image": { "type": "stored", "id": id } } } })
}

/// Undo or redo; returns whether the model was rebuilt or its scene resent.
fn step(s: &mut Session, method: &str) -> bool {
    let doc = s.model().build_count();
    let scene = ok(s, method, json!({})).get("scene").is_some();
    assert!(scene || s.model().build_count() == doc, "{method} rebuilt");
    scene
}

#[test]
fn undo_rebuilds_for_geometry_only() {
    let mut s = example_part();
    let appearance = |s: &mut Session, library: &str| {
        let params = json!({ "targets": [whole()], "library": library });
        ok(s, "appearance.assign", params);
    };
    let display = |s: &mut Session, on: bool| {
        let params = json!({ "perspective": on });
        ok(s, "display.options.set", params);
    };
    let depth = |s: &mut Session, value: f64| {
        let params = json!({ "key": "f2.end1.depth", "value": value });
        ok(s, "parameter.set", params);
    };
    // Appearance only, display only, both in turn, then geometry between them.
    appearance(&mut s, "Gold");
    appearance(&mut s, "Oak");
    display(&mut s, true);
    display(&mut s, false);
    appearance(&mut s, "Chrome");
    display(&mut s, true);
    depth(&mut s, 8.0);
    appearance(&mut s, "Gold");
    let redraws = [false, false, false, false, false, false, true, false];
    let look = |s: &mut Session| {
        let v = ok(s, "doc.info", json!({}));
        (v["appearances"].clone(), v["display"].clone())
    };
    let end = look(&mut s);
    for redraw in redraws.iter().rev() {
        assert_eq!(step(&mut s, "doc.undo"), *redraw);
    }
    assert_eq!(look(&mut s).0["assignments"], json!([]));
    for redraw in redraws {
        assert_eq!(step(&mut s, "doc.redo"), redraw);
    }
    assert_eq!(look(&mut s), end);
}

#[test]
fn one_step_changing_appearance_and_display_needs_no_rebuild() {
    let a = example_part().model().doc.clone();
    let with = |method: &str, params: Value| {
        let mut s = example_part();
        ok(&mut s, method, params);
        s.model().doc.clone()
    };
    let assign = json!({ "targets": [whole()], "library": "Gold" });
    let mut both = with("appearance.assign", assign);
    both.display = with("display.options.set", json!({ "cartoon": true })).display;
    let differs = |b: &of_model::Document| {
        let (mut a, mut b) = (a.clone(), b.clone());
        let (was_a, was_b) = (a.clone(), b.clone());
        let r = crate::appearance::only_display_differs(&mut a, &mut b);
        assert!(a == was_a && b == was_b, "comparing changed a document");
        r
    };
    assert!(differs(&both));
    let deeper = json!({ "key": "f2.end1.depth", "value": 8 });
    let mut all = with("parameter.set", deeper);
    all.display = both.display.clone();
    all.appearances = both.appearances.clone();
    assert!(!differs(&all));
}

/// A stored 1 × 1 image; returns its ID.
fn add_image(s: &mut Session) -> Value {
    let png = of_drawing::image::encode_base64(&of_model::png::encode(1, 1, 3, &[9, 9, 9]));
    ok(s, "appearance.texture.add", json!({ "data": png }))["texture"]["id"].clone()
}

#[test]
fn a_background_image_outlives_the_appearance_that_shared_it() {
    let mut s = example_part();
    let id = add_image(&mut s);
    let label = json!({ "name": "Label", "texture": { "type": "stored", "id": id } });
    let params = json!({ "targets": [whole()], "appearance": label });
    ok(&mut s, "appearance.assign", params);
    ok(&mut s, "display.scene.set", image_scene(&id));
    ok(&mut s, "appearance.clear", json!({ "all": true }));
    let texture = json!({ "texture": { "type": "stored", "id": id } });
    ok(&mut s, "appearance.texture.get", texture);
}

#[test]
fn component_appearance_and_style_clear_separately() {
    let dir = std::env::temp_dir().join(format!("openforge-overrides-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut s = example_assembly(&dir);
    let id = add_image(&mut s);
    let label = json!({ "name": "Label", "texture": { "type": "stored", "id": id } });
    let assign = json!({ "components": [["2"]], "appearance": label });
    let style = |v: Value| json!({ "component": ["2"], "style": v });
    let styled = json!([style(json!("wireframe"))]);
    ok(&mut s, "display.scene.set", image_scene(&id));
    ok(&mut s, "appearance.assign", assign.clone());
    let method = "display.component_style.set";
    ok(&mut s, method, style(json!("wireframe")));

    // Without its appearance the component keeps its style, and the scene
    // its background.
    let clear = json!({ "components": [["2"]] });
    let v = ok(&mut s, "appearance.clear", clear);
    assert_eq!(v["display"]["component_styles"], styled);
    assert_eq!(v["look"]["component_appearance"], json!({}));
    let texture = json!({ "texture": { "type": "stored", "id": id } });
    ok(&mut s, "appearance.texture.get", texture);
    // And the other way round.
    ok(&mut s, "appearance.assign", assign);
    let v = ok(&mut s, method, style(Value::Null));
    assert_eq!(v["display"]["component_styles"], json!([]));
    assert_eq!(v["look"]["component_appearance"], json!({ "2": 0 }));

    // Undo crosses both kinds without a new scene, then into the mate.
    for _ in 0..6 {
        let v = ok(&mut s, "doc.undo", json!({}));
        assert!(v.get("scene").is_none(), "{v}");
    }
    let v = ok(&mut s, "doc.redo", json!({}));
    assert!(v.get("scene").is_none());
    ok(&mut s, "doc.undo", json!({}));
    ok(&mut s, "doc.undo", json!({}));
    let v = ok(&mut s, "doc.undo", json!({}));
    assert!(v["scene"].is_object(), "undoing the mate redraws");
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn unused_default_names_and_unchanged_lights() {
    let mut s = example_part();
    let add = |s: &mut Session, method: &str| ok(s, method, json!({ "pose": pose(0.0) }));
    for (kind, list) in [
        ("camera", "cameras"),
        ("snapshot", "snapshots"),
        ("view3d", "views3d"),
    ] {
        let first = add(&mut s, &format!("display.{kind}.add"))["created"].clone();
        add(&mut s, &format!("display.{kind}.add"));
        let gone = json!({ "ids": [first] });
        ok(&mut s, &format!("display.{kind}.delete"), gone);
        let r = add(&mut s, &format!("display.{kind}.add"));
        let name = |i: usize| r["display"][list][i]["name"].as_str().unwrap().to_owned();
        assert!(name(0).ends_with(" 2") && name(1).ends_with(" 3"), "{r}");
    }
    let before = ok(&mut s, "display.get", json!({}));
    let same = json!({ "id": 2, "intensity": 1.0, "name": "Key" });
    let r = ok(&mut s, "display.light.update", same);
    assert_eq!(r["revision"], before["revision"]);
    assert_eq!(r["display"]["lights_edited"], false);
}

#[test]
fn assemblies_hide_and_leave_out_components_not_bodies() {
    let dir = std::env::temp_dir().join(format!("openforge-hidden-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut s = example_assembly(&dir);
    let section = json!({ "planes": [{ "reference": { "type": "front_plane" } }], "exclude_components": [["1"]] });
    let r = ok(
        &mut s,
        "display.view3d.add",
        json!({ "pose": pose(0.0), "hidden_components": [["2"]], "section": section }),
    );
    let view = &r["display"]["views3d"][0];
    assert_eq!(view["hidden_components"], json!([["2"]]));
    assert_eq!(view["section"]["exclude_components"], json!([["1"]]));
    let id = view["id"].clone();
    for (method, params, want) in [
        (
            "display.view3d.update",
            json!({ "id": id, "hidden_components": [["2"], ["9"]] }),
            "no component 9",
        ),
        (
            "display.snapshot.add",
            json!({ "pose": pose(0.0), "hidden": [EXAMPLE_BODY] }),
            "hidden_components",
        ),
        (
            "display.section.set",
            json!({ "section": { "zonal": [[0, 0, 0], [1, 1, 1]], "exclude": [EXAMPLE_BODY] } }),
            "exclude_components",
        ),
    ] {
        let message = refused(&mut s, method, params);
        assert!(message.contains(want), "{method}: {message}");
    }
    // A component deleted since doesn't block editing the view it was in.
    ok(&mut s, "asm.component.delete", json!({ "keys": ["2"] }));
    let rename = json!({ "id": id, "name": "Base" });
    ok(&mut s, "display.view3d.update", rename);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn replaced_backgrounds_leave_and_missing_ones_block_nothing() {
    let dir = std::env::temp_dir().join(format!("openforge-scenes-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut part = example_part();
    ok(
        &mut part,
        "display.scene.set",
        json!({ "library": "Outdoor" }),
    );
    for mut s in [part, example_assembly(&dir)] {
        let stored = |s: &Session| match s.assembly() {
            Some(a) => a.doc().textures.len(),
            None => s.model().doc.appearances.textures.len(),
        };
        let id = add_image(&mut s);
        ok(&mut s, "display.scene.set", image_scene(&id));
        ok(&mut s, "display.scene.set", json!({ "library": "Outdoor" }));
        assert_eq!(stored(&s), 0);
        ok(&mut s, "doc.undo", json!({}));
        assert_eq!(stored(&s), 1);
    }
    let mut s = example_part();
    let id = add_image(&mut s);
    ok(&mut s, "display.scene.set", image_scene(&id));
    s.model_mut().doc.appearances.textures.clear();
    ok(&mut s, "display.camera.add", json!({ "pose": pose(0.0) }));
    refused(&mut s, "display.scene.set", {
        let mut scene = image_scene(&id);
        scene["scene"]["floor"] = json!(false);
        scene
    });
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_draft_that_only_changes_looks_commits_without_a_scene() {
    let mut s = example_part();
    let built = s.model().build_count();
    let begin = |s: &mut Session| {
        let at = ok(s, "display.get", json!({}));
        let params = json!({ "generation": at["generation"], "revision": at["revision"] });
        ok(s, "draft.begin", params)["id"].clone()
    };
    let apply = |s: &mut Session, id: &Value, method: &str, params: Value| {
        let params = json!({ "id": id, "method": method, "params": params });
        s.handle("draft.apply", params)
    };
    let id = begin(&mut s);
    let perspective = json!({ "perspective": true });
    apply(&mut s, &id, "display.options.set", perspective.clone()).unwrap();
    let gold = json!({ "targets": [whole()], "library": "Gold" });
    apply(&mut s, &id, "appearance.assign", gold).unwrap();
    // Components need an assembly, which has no drafts.
    let style = json!({ "component": ["1"], "style": "shaded" });
    assert!(apply(&mut s, &id, "display.component_style.set", style).is_err());
    let r = ok(&mut s, "draft.commit", json!({ "id": id }));
    assert!(r.get("scene").is_none(), "sent the scene");
    assert_eq!(r["display"]["perspective"], true);
    assert_eq!(r["look"]["appearance_table"][0]["name"], "Gold");
    assert_eq!(s.model().build_count(), built);
    let again = ok(&mut s, "draft.commit", json!({ "id": id }));
    assert_eq!(again["already_committed"], true);
    // One undo step for the whole draft.
    let r = ok(&mut s, "doc.undo", json!({}));
    assert!(r.get("scene").is_none());
    assert_eq!(r["display"]["perspective"], false);
    assert_eq!(r["look"]["appearance_table"], json!([]));

    // Geometry in the draft still rebuilds and redraws.
    let id = begin(&mut s);
    apply(&mut s, &id, "display.options.set", perspective).unwrap();
    let deeper = json!({ "key": "f2.end1.depth", "value": 8 });
    apply(&mut s, &id, "parameter.set", deeper).unwrap();
    let r = ok(&mut s, "draft.commit", json!({ "id": id }));
    assert!(r["scene"].is_object());
}

#[test]
fn every_display_setting_is_saved() {
    let dir = std::env::temp_dir().join(format!("openforge-saved-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for (mut s, file) in [
        (example_part(), "views.ofp"),
        (example_assembly(&dir), "views.ofa"),
    ] {
        let assembly = s.assembly().is_some();
        for (method, params, ..) in edits(assembly) {
            if !method.ends_with(".delete") && !method.ends_with(".clear") {
                // Renames and later IDs differ when nothing is deleted.
                if method == "display.snapshot.update" || params["camera"] == 5 {
                    continue;
                }
                ok(&mut s, method, params);
            }
        }
        let break_at = json!({ "normal": [0, 1, 0], "start": 1, "end": 9 });
        ok(
            &mut s,
            "display.model_break.set",
            json!({ "model_break": break_at }),
        );
        ok(
            &mut s,
            "display.options.set",
            json!({ "style": "wireframe" }),
        );
        ok(
            &mut s,
            "display.view3d.add",
            json!({ "pose": pose(4.0), "name": "MBD" }),
        );
        let all = json!({ "thumbnails": true });
        let want = ok(&mut s, "display.get", all.clone())["display"].clone();
        for list in ["cameras", "named_views", "views3d", "snapshots", "walks"] {
            assert_eq!(want[list].as_array().unwrap().len(), 1, "{list}");
        }
        assert!(want["section"].is_object() && want["front"].is_object());
        let path = dir.join(file);
        ok(&mut s, "doc.save", json!({ "path": path }));
        let mut s = Session::new();
        ok(&mut s, "doc.open", json!({ "path": path }));
        assert_eq!(ok(&mut s, "display.get", all)["display"], want);
    }
    std::fs::remove_dir_all(&dir).ok();
}
