//! `display.section.planes` and `.geometry` through the session, and the
//! sections edits refuse.

use base64::Engine;
use serde_json::{Value, json};

use crate::session::Session;
use crate::tools::EXAMPLE_BODY;
use crate::tools::tests::{example_assembly, example_part};

fn ok(s: &mut Session, method: &str, params: Value) -> Value {
    s.handle(method, params)
        .unwrap_or_else(|e| panic!("{method}: {}", e.message))
}

fn refused(s: &mut Session, method: &str, params: Value, want: &str) {
    let e = s.handle(method, params.clone()).expect_err(want);
    assert!(e.message.contains(want), "{method} {params}: {}", e.message);
}

fn bytes(v: &Value) -> Vec<[u8; 4]> {
    base64::engine::general_purpose::STANDARD
        .decode(v.as_str().unwrap())
        .unwrap()
        .chunks_exact(4)
        .map(|c| c.try_into().unwrap())
        .collect()
}
fn floats(v: &Value) -> Vec<f64> {
    bytes(v)
        .into_iter()
        .map(|b| f32::from_le_bytes(b) as f64)
        .collect()
}
fn ints(v: &Value) -> Vec<usize> {
    bytes(v)
        .into_iter()
        .map(|b| u32::from_le_bytes(b) as usize)
        .collect()
}

fn front(offset: f64) -> Value {
    json!({ "planes": [{ "reference": { "type": "front_plane" }, "offset": offset }] })
}

fn total(r: &Value) -> f64 {
    r["faces"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["area"].as_f64().unwrap())
        .sum()
}

fn near(v: &Value, want: [f64; 3]) {
    let got: [f64; 3] = serde_json::from_value(v.clone()).unwrap();
    for (a, b) in got.iter().zip(want) {
        assert!((a - b).abs() < 1e-6, "{got:?} != {want:?}");
    }
}

/// Each mesh face covers its cut face, lies in its plane and is wound
/// toward the hidden side; outlines are as long as the perimeter.
fn check_mesh(r: &Value) {
    let faces = r["faces"].as_array().unwrap();
    let m = &r["mesh"];
    assert_eq!(m["face_count"], faces.len());
    let (p, i) = (floats(&m["positions"]), ints(&m["indices"]));
    let (at, e) = (ints(&m["face_ranges"]), ints(&m["edge_ranges"]));
    assert_eq!(floats(&m["normals"]).len(), p.len());
    assert_eq!(m["edge_count"], e.len() - 1);
    let point = |p: &[f64], k: usize| [p[k * 3], p[k * 3 + 1], p[k * 3 + 2]];
    let sub = |a: [f64; 3], b: [f64; 3]| [0, 1, 2].map(|k| a[k] - b[k]);
    for (f, face) in faces.iter().enumerate() {
        let plane = &r["planes"][face["plane"].as_u64().unwrap() as usize];
        let n: Vec<f64> = serde_json::from_value(plane["normal"].clone()).unwrap();
        let clip: Vec<f64> = serde_json::from_value(plane["clip"].clone()).unwrap();
        let mut area = 0.0;
        for t in at[f]..at[f + 1] {
            let [a, b, c] = [0, 1, 2].map(|k| point(&p, i[t * 3 + k]));
            let (u, v) = (sub(b, a), sub(c, a));
            let x = [
                u[1] * v[2] - u[2] * v[1],
                u[2] * v[0] - u[0] * v[2],
                u[0] * v[1] - u[1] * v[0],
            ];
            area += 0.5 * (0..3).map(|k| x[k] * n[k]).sum::<f64>();
            let off = (0..3).map(|k| clip[k] * a[k]).sum::<f64>() + clip[3];
            assert!(off.abs() < 1e-4, "{off}");
        }
        let want = face["area"].as_f64().unwrap();
        assert!((area - want).abs() < 0.01 * want, "{area} != {want}");
    }
    let q = floats(&m["edge_points"]);
    let mut length = 0.0;
    for w in e.windows(2) {
        for k in w[0]..w[1] - 1 {
            let d = sub(point(&q, k + 1), point(&q, k));
            length += d.iter().map(|x| x * x).sum::<f64>().sqrt();
        }
    }
    let want: f64 = faces.iter().map(|f| f["perimeter"].as_f64().unwrap()).sum();
    assert!((length - want).abs() < 0.01 * want, "{length} != {want}");
}

#[test]
fn a_part_section_is_measured_without_rebuilding() {
    let mut s = example_part();
    refused(
        &mut s,
        "display.section.planes",
        json!({}),
        "no section view",
    );
    let built = s.model().build_count();
    let revision = ok(&mut s, "doc.info", json!({}))["revision"].clone();
    let r = ok(
        &mut s,
        "display.section.geometry",
        json!({ "section": front(2.0) }),
    );
    let f = &r["faces"][0];
    assert_eq!(f["body"], EXAMPLE_BODY);
    assert!((total(&r) - 2400.0).abs() < 1e-6);
    assert!((f["perimeter"].as_f64().unwrap() - 200.0).abs() < 1e-6);
    assert_eq!(f["centroid"], json!([30.0, 20.0, 2.0]));
    let ixx = 60.0 * 40f64.powi(3) / 12.0;
    assert!((f["ixx"].as_f64().unwrap() - ixx).abs() < 1e-3);
    assert_eq!(r["planes"][0]["properties"]["area"], f["area"]);
    assert_eq!(r["planes"][0]["clip"], json!([0.0, 0.0, -1.0, 2.0]));
    check_mesh(&r);
    // A plane past the model cuts nothing, which is no error.
    let r = ok(
        &mut s,
        "display.section.geometry",
        json!({ "section": front(9.0) }),
    );
    assert_eq!(r["faces"], json!([]));
    assert_eq!(r["mesh"], Value::Null);
    assert_eq!(r["planes"][0]["properties"], Value::Null);
    // Three tilted and flipped planes still give sound caps.
    let three = json!({ "planes": [
        { "reference": { "type": "front_plane" }, "offset": 3, "rotation": [0.05, 0.02] },
        { "reference": { "type": "right_plane" }, "offset": 30, "flip": true },
        { "origin": [0, 20, 0], "normal": [0.2, 1, 0] },
    ] });
    let r = ok(
        &mut s,
        "display.section.geometry",
        json!({ "section": three }),
    );
    assert_eq!(r["faces"].as_array().unwrap().len(), 3);
    check_mesh(&r);
    assert_eq!(s.model().build_count(), built);
    assert_eq!(ok(&mut s, "doc.info", json!({}))["revision"], revision);
    // The stored section is the default, whether or not it is by geometry.
    ok(
        &mut s,
        "display.section.set",
        json!({ "section": front(2.0) }),
    );
    let stored = ok(&mut s, "display.section.planes", json!({}));
    assert_eq!(stored["planes"][0]["origin"], json!([0.0, 0.0, 2.0]));
    assert!((total(&ok(&mut s, "display.section.geometry", json!({}))) - 2400.0).abs() < 1e-6);
    // A mesh body has no kernel cut, and says so when the plane crosses it.
    let mesh = json!({ "type": "convert_to_mesh", "body": EXAMPLE_BODY, "keep": true });
    ok(&mut s, "feature.add", json!({ "feature": mesh }));
    let r = ok(&mut s, "display.section.geometry", json!({}));
    assert_eq!(r["faces"].as_array().unwrap().len(), 1);
    assert_eq!(r["uncapped"].as_array().unwrap().len(), 1);
    assert_ne!(r["uncapped"][0]["body"], EXAMPLE_BODY);
    let r = ok(
        &mut s,
        "display.section.geometry",
        json!({ "section": front(9.0) }),
    );
    assert_eq!(r["uncapped"], json!([]));
    ok(&mut s, "doc.undo", json!({}));
    // Hidden and excluded bodies aren't cut.
    let mut whole = front(2.0);
    whole["exclude"] = json!([EXAMPLE_BODY]);
    let r = ok(
        &mut s,
        "display.section.geometry",
        json!({ "section": whole }),
    );
    assert_eq!(r["faces"], json!([]));
    ok(
        &mut s,
        "body.display",
        json!({ "id": EXAMPLE_BODY, "hidden": true }),
    );
    let r = ok(&mut s, "display.section.geometry", json!({}));
    assert_eq!(r["faces"], json!([]));
}

#[test]
fn edits_refuse_sections_the_part_cannot_make() {
    let mut s = example_part();
    let pose = json!({ "position": [0, 0, 200], "target": [0, 0, 0], "up": [0, 1, 0] });
    let gone = json!({ "planes": [{ "reference": { "type": "face", "name": "9.end" } }] });
    let point = json!({ "planes": [{ "reference": { "type": "origin" } }] });
    let mut body = front(1.0);
    body["exclude"] = json!(["b9:0"]);
    let mut component = front(1.0);
    component["exclude_components"] = json!([["1"]]);
    for (section, want) in [
        (gone, "pick another plane"),
        (point, "flat face"),
        (body, "excludes body b9:0"),
        (component, "no components"),
    ] {
        for (method, params) in [
            ("display.section.set", json!({ "section": section })),
            ("display.section.planes", json!({ "section": section })),
            ("display.section.geometry", json!({ "section": section })),
            (
                "display.named_view.add",
                json!({ "name": "Cut", "pose": pose, "section": section }),
            ),
            (
                "display.snapshot.add",
                json!({ "pose": pose, "section": section }),
            ),
            (
                "display.view3d.add",
                json!({ "pose": pose, "section": section }),
            ),
        ] {
            refused(&mut s, method, params, want);
        }
    }
    let d = &ok(&mut s, "display.get", json!({}))["display"];
    assert_eq!(d["section"], Value::Null);
    assert_eq!(d["named_views"], json!([]));
}

#[test]
fn an_assembly_section_cuts_components_where_they_are_drawn() {
    let dir = std::env::temp_dir().join(format!("openforge-section-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // Two 60 × 40 × 5 plates, stacked from z 0 to 10.
    let mut s = example_assembly(&dir);
    let right = json!({ "planes": [{ "reference": { "type": "right_plane" }, "offset": 20 }] });
    let cut = |s: &mut Session, section: &Value| {
        ok(s, "display.section.geometry", json!({ "section": section }))
    };
    let r = cut(&mut s, &right);
    assert!((total(&r) - 2.0 * 200.0).abs() < 1e-6);
    assert_eq!(r["faces"][1]["component"], json!(["2"]));
    assert_eq!(r["faces"][1]["body"], EXAMPLE_BODY);
    assert!(
        (r["planes"][0]["properties"]["centroid"][2]
            .as_f64()
            .unwrap()
            - 5.0)
            .abs()
            < 1e-6
    );
    check_mesh(&r);
    let mut one = right.clone();
    one["exclude_components"] = json!([["1"]]);
    let r = cut(&mut s, &one);
    assert_eq!(r["faces"].as_array().unwrap().len(), 1);
    assert_eq!(r["faces"][0]["component"], json!(["2"]));
    // On a component's face, moved into its material.
    let face = json!({ "planes": [{
        "component": ["2"], "reference": { "type": "face", "name": "2.end" }, "offset": -1,
    }] });
    let r = cut(&mut s, &face);
    near(&r["planes"][0]["origin"], [30.0, 20.0, 9.0]);
    assert!((total(&r) - 2400.0).abs() < 1e-6);
    // Exploded, the cut follows the drawn position.
    ok(
        &mut s,
        "asm.explode.add",
        json!({
            "components": [["2"]],
            "motion": { "type": "translate", "direction": [0, 0, 1], "distance": 30 },
        }),
    );
    ok(&mut s, "asm.explode.show", json!({ "steps": 1 }));
    let r = cut(&mut s, &face);
    near(&r["planes"][0]["origin"], [30.0, 20.0, 39.0]);
    assert!((total(&r) - 2400.0).abs() < 1e-6);
    ok(&mut s, "asm.explode.show", json!({ "steps": null }));

    let mut bodies = right.clone();
    bodies["exclude"] = json!([EXAMPLE_BODY]);
    let mut nobody = right.clone();
    nobody["exclude_components"] = json!([["9"]]);
    let lost =
        json!({ "planes": [{ "component": ["9"], "reference": { "type": "front_plane" } }] });
    let point = json!({ "planes": [{ "component": ["1"], "reference": { "type": "origin" } }] });
    for (section, want) in [
        (bodies, "exclude_components"),
        (nobody, "component 9"),
        (lost, "pick another plane"),
        (point, "flat face"),
    ] {
        for method in ["display.section.set", "display.section.planes"] {
            refused(&mut s, method, json!({ "section": section }), want);
        }
    }
    ok(&mut s, "display.section.set", json!({ "section": one }));
    let r = ok(&mut s, "display.section.geometry", json!({}));
    assert_eq!(r["faces"].as_array().unwrap().len(), 1);
    // Hiding the other plate leaves nothing to cut.
    ok(
        &mut s,
        "asm.component.update",
        json!({ "key": "2", "hidden": true }),
    );
    let r = ok(&mut s, "display.section.geometry", json!({}));
    assert_eq!(r["faces"], json!([]));
    // A component with a hole, whose wall can only be refused once resolved.
    let mut part = example_part();
    let drill = json!({ "type": "extrude", "sketch": 3, "cut": true, "end1": { "type": "through_all" }, "end2": { "type": "through_all" } });
    ok(&mut part, "feature.add", json!({ "feature": drill }));
    let path = dir.join("drilled.ofp");
    ok(&mut part, "doc.save", json!({ "path": path }));
    let r = ok(&mut s, "asm.insert", json!({ "path": path }));
    let key = r["components"].as_array().unwrap().last().unwrap()["key"][0].clone();
    let wall = json!({ "type": "face", "name": "5.s2" });
    let hole = json!({ "planes": [{ "component": [key], "reference": wall }] });
    refused(
        &mut s,
        "display.section.set",
        json!({ "section": hole }),
        "is a cylinder, not a plane",
    );
    std::fs::remove_dir_all(&dir).ok();
}
