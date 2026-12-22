use of_model::mesh;
use serde_json::{Value, json};

use super::*;
use crate::session::Session;

fn ok(s: &mut Session, method: &str, params: Value) -> Value {
    s.handle(method, params)
        .unwrap_or_else(|e| panic!("{method}: {}", e.message))
}

struct Dir(PathBuf);

impl Dir {
    fn new(name: &str) -> Dir {
        let d = std::env::temp_dir().join(format!("openforge-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        Dir(d)
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).ok();
    }
}

/// A 60 × 40 × 5 plate (feature 2) with a boss of radius 5, 20 tall (4).
fn part() -> Session {
    let mut s = Session::new();
    let plane = json!({ "type": "front_plane" });
    for (id, op, depth) in [
        (
            1,
            json!({ "op": "rectangle", "a": [0, 0], "b": [60, 40] }),
            5,
        ),
        (
            3,
            json!({ "op": "add_circle", "center": { "at": [30, 20] }, "radius": 5 }),
            20,
        ),
    ] {
        ok(&mut s, "sketch.new", json!({ "plane": plane }));
        ok(&mut s, "sketch.edit", json!({ "id": id, "op": op }));
        ok(&mut s, "sketch.close", json!({}));
        let f =
            json!({ "type": "extrude", "sketch": id, "end1": { "type": "blind", "depth": depth } });
        ok(&mut s, "feature.add", json!({ "feature": f }));
    }
    s
}

fn boss_side(s: &mut Session) -> Value {
    let state = s.visible();
    let faces = &state.everything().unwrap().names.faces;
    let name = faces
        .iter()
        .map(|n| n[0].clone())
        .find(|n| n.starts_with("4.s"));
    json!({ "type": "face", "name": name.unwrap() })
}

/// Add an image: white with a clear border, 4 × 4.
fn logo(s: &mut Session) -> Value {
    let rgba: Vec<u8> = (0..16)
        .flat_map(|i| {
            let inside = (1..3).contains(&(i % 4)) && (1..3).contains(&(i / 4));
            [255, 255, 255, if inside { 255 } else { 0 }]
        })
        .collect();
    let data = image::encode_base64(&image::encode_png(4, 4, &rgba));
    let v = ok(
        s,
        "appearance.texture.add",
        json!({ "data": data, "name": "Logo" }),
    );
    json!({ "type": "stored", "id": v["texture"]["id"] })
}

/// The acceptance example: brushed aluminium on the part, red paint on the
/// boss, oak in a box mapping on the plate's top, a masked decal on the
/// boss's side and two cameras.
fn dressed() -> Session {
    let mut s = part();
    let mut assign = |target: Value, look: Value| {
        let mut p = look;
        p["targets"] = json!([target]);
        ok(&mut s, "appearance.assign", p);
    };
    let oak = json!({
        "name": "Oak box",
        "texture": { "type": "builtin", "name": "wood_oak" },
        "mapping": { "kind": "box", "size": [50, 50] },
    });
    assign(
        json!({ "type": "part" }),
        json!({ "library": "Brushed Aluminum" }),
    );
    assign(
        json!({ "type": "feature", "id": 4 }),
        json!({ "appearance": { "name": "Red paint", "color": [0.8, 0.05, 0.05], "clearcoat": 1.0 } }),
    );
    assign(
        json!({ "type": "face", "face": { "type": "face", "name": "2.end" } }),
        json!({ "appearance": oak }),
    );
    let image = logo(&mut s);
    let side = boss_side(&mut s);
    ok(
        &mut s,
        "appearance.decal.add",
        json!({ "image": image, "faces": [side], "name": "Badge", "mask": { "type": "image_alpha" } }),
    );
    for (name, pose) in [
        (
            "Front",
            json!({ "position": [30, 20, 200], "target": [30, 20, 0], "up": [0, 1, 0], "fov": 0.6 }),
        ),
        (
            "Flat",
            json!({ "position": [200, 20, 0], "target": [30, 20, 0], "up": [0, 1, 0], "height": 80 }),
        ),
    ] {
        ok(
            &mut s,
            "display.camera.add",
            json!({ "name": name, "pose": pose }),
        );
    }
    s
}

/// A parsed glTF file with its data.
struct Gltf {
    doc: Value,
    bytes: Vec<u8>,
}

impl Gltf {
    fn read(path: &Path) -> Gltf {
        let file = std::fs::read(path).unwrap();
        let g = if path.extension().unwrap() == "glb" {
            let u = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().unwrap()) as usize;
            assert_eq!(&file[..4], b"glTF");
            assert_eq!((u(4), u(8)), (2, file.len()));
            assert_eq!(&file[16..20], b"JSON");
            let end = 20 + u(12);
            assert_eq!(&file[end + 4..end + 8], b"BIN\0");
            assert_eq!(end + 8 + u(end), file.len());
            assert_eq!(end % 4, 0);
            Gltf {
                doc: serde_json::from_slice(&file[20..end]).unwrap(),
                bytes: file[end + 8..].to_vec(),
            }
        } else {
            let doc: Value = serde_json::from_slice(&file).unwrap();
            let bytes = image::base64_bytes(doc["buffers"][0]["uri"].as_str().unwrap()).unwrap();
            Gltf { doc, bytes }
        };
        g.check();
        g
    }

    fn floats(&self, accessor: &Value) -> Vec<Vec<f32>> {
        let a = &self.doc["accessors"][accessor.as_u64().unwrap() as usize];
        assert_eq!(a["componentType"], 5126);
        let n = if a["type"] == "VEC2" { 2 } else { 3 };
        let v = &self.doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let (at, len) = (
            v["byteOffset"].as_u64().unwrap() as usize,
            v["byteLength"].as_u64().unwrap() as usize,
        );
        assert_eq!(at % 4, 0);
        assert_eq!(len, a["count"].as_u64().unwrap() as usize * n * 4);
        let values: Vec<f32> = self.bytes[at..at + len]
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
            .collect();
        assert!(values.iter().all(|v| v.is_finite()));
        values.chunks_exact(n).map(<[f32]>::to_vec).collect()
    }

    fn triangles(&self, p: &Value) -> Vec<[usize; 3]> {
        let a = &self.doc["accessors"][p["indices"].as_u64().unwrap() as usize];
        assert_eq!(a["componentType"], 5125);
        let v = &self.doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
        let at = v["byteOffset"].as_u64().unwrap() as usize;
        let n = a["count"].as_u64().unwrap() as usize;
        let i: Vec<usize> = self.bytes[at..at + n * 4]
            .chunks_exact(4)
            .map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize)
            .collect();
        i.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
    }

    /// The rules of the format that a viewer relies on.
    fn check(&self) {
        let d = &self.doc;
        assert_eq!(d["asset"]["version"], "2.0");
        let used = d["extensionsUsed"].as_array().cloned().unwrap_or_default();
        for m in d["materials"].as_array().unwrap() {
            for (name, _) in m["extensions"].as_object().into_iter().flatten() {
                assert!(used.contains(&json!(name)), "{name} isn't declared");
            }
        }
        for m in d["meshes"].as_array().unwrap() {
            for p in m["primitives"].as_array().unwrap() {
                let a = &p["attributes"];
                let positions = self.floats(&a["POSITION"]);
                let accessor = &d["accessors"][a["POSITION"].as_u64().unwrap() as usize];
                for k in 0..3 {
                    let of = |f: fn(f32, f32) -> f32| positions.iter().map(|p| p[k]).reduce(f);
                    let said = |s: &str| accessor[s][k].as_f64().unwrap() as f32;
                    assert_eq!(of(f32::min), Some(said("min")));
                    assert_eq!(of(f32::max), Some(said("max")));
                }
                for n in a.get("NORMAL").map(|n| self.floats(n)).unwrap_or_default() {
                    let l = n.iter().map(|v| v * v).sum::<f32>().sqrt();
                    assert!((l - 1.0).abs() < 1e-4, "{n:?}");
                }
                for t in self.triangles(p) {
                    assert!(t.iter().all(|i| *i < positions.len()));
                }
            }
        }
    }

    /// The pixels behind a `{index}` of a texture.
    fn image(&self, texture: &Value) -> Pixels {
        let t = &self.doc["textures"][texture["index"].as_u64().unwrap() as usize];
        let i = &self.doc["images"][t["source"].as_u64().unwrap() as usize];
        let v = &self.doc["bufferViews"][i["bufferView"].as_u64().unwrap() as usize];
        let at = v["byteOffset"].as_u64().unwrap() as usize;
        let len = v["byteLength"].as_u64().unwrap() as usize;
        image::decode(&self.bytes[at..at + len]).unwrap().pixels
    }

    fn primitive(&self, material: &str) -> (&Value, &Value) {
        let mut all = self.doc["meshes"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|m| m["primitives"].as_array().unwrap());
        all.find_map(|p| {
            let m = &self.doc["materials"][p["material"].as_u64().unwrap() as usize];
            (m["name"] == material).then_some((p, m))
        })
        .unwrap_or_else(|| panic!("no {material}"))
    }
}

fn near(a: &[f32], b: [f64; 3], e: f64) -> bool {
    a.iter().zip(b).all(|(a, b)| (f64::from(*a) - b).abs() < e)
}

#[test]
fn a_dressed_part_as_gltf() {
    let dir = Dir::new("gltf");
    let mut s = dressed();
    let glb = dir.0.join("part.glb");
    let r = ok(&mut s, "export", json!({ "path": glb }));
    assert_eq!(r["files"], json!([glb]));
    assert_eq!(r["skipped"], json!([]));
    assert_eq!(r["written"]["decals"], 1);
    assert_eq!(r["written"]["cameras"], 2);
    let g = Gltf::read(&glb);

    // Metres, with the model's own Y up.
    let (p, aluminium) = g.primitive("Brushed Aluminum");
    let positions = g.floats(&p["attributes"]["POSITION"]);
    assert!(positions.iter().any(|p| near(p, [0.06, 0.04, 0.0], 1e-7)));
    let pbr = &aluminium["pbrMetallicRoughness"];
    assert_eq!(pbr["metallicFactor"], 1.0);

    // The boss is red, in linear light, over the part's aluminium.
    let (p, red) = g.primitive("Red paint");
    let c = &red["pbrMetallicRoughness"]["baseColorFactor"];
    assert!((c[0].as_f64().unwrap() - 0.6038).abs() < 1e-3, "{c}");
    assert_eq!(
        red["extensions"]["KHR_materials_clearcoat"]["clearcoatFactor"],
        1.0
    );
    assert!(red.get("alphaMode").is_none());
    for v in g.floats(&p["attributes"]["POSITION"]) {
        let r = f64::from(v[0] - 0.03).hypot(f64::from(v[1] - 0.02));
        assert!(r < 0.00501 && v[2] > 0.00499);
    }

    // The top's wood is projected along Z: 50 mm tiles from the origin, v
    // down the image.
    let (p, _) = g.primitive("Oak box");
    let a = &p["attributes"];
    let uvs = g.floats(&a["TEXCOORD_0"]);
    for (p, uv) in g.floats(&a["POSITION"]).iter().zip(&uvs) {
        assert!((p[0] / 0.05 - uv[0]).abs() < 1e-5);
        assert!((1.0 - p[1] / 0.05 - uv[1]).abs() < 1e-5);
    }

    // The decal is a picture of its own just off the boss.
    let (p, badge) = g.primitive("Badge");
    assert_eq!(badge["alphaMode"], "BLEND");
    let a = &p["attributes"];
    let (positions, uvs) = (g.floats(&a["POSITION"]), g.floats(&a["TEXCOORD_0"]));
    for v in &positions {
        let r = f64::from(v[0] - 0.03).hypot(f64::from(v[1] - 0.02));
        assert!(r > 0.005 && r < 0.0052, "{r}");
    }
    assert!(uvs.iter().flatten().all(|v| (0.0..=1.0).contains(v)));
    // Unwrapped, never folded back over a seam: every triangle's share of
    // the image matches its share of the face, the same way round.
    let mut shown = 0.0;
    for t in g.triangles(p) {
        let [a, b, c] = t.map(|i| &uvs[i]);
        let area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        assert!(area < 1e-6);
        shown -= area / 2.0;
    }
    assert!((shown - 1.0).abs() < 1e-3, "{shown}");

    let cameras = g.doc["cameras"].as_array().unwrap();
    assert_eq!(cameras[0]["perspective"]["yfov"], 0.6);
    assert_eq!(cameras[1]["orthographic"]["ymag"], 0.04);
    let node = |name: &str| {
        let mut n = g.doc["nodes"].as_array().unwrap().iter();
        n.find(|n| n["name"] == name).unwrap().clone()
    };
    assert_eq!(node("Front")["translation"], json!([0.03, 0.02, 0.2]));
    // Looking along -X is a quarter turn about Y.
    let q = node("Flat")["rotation"].clone();
    let q: Vec<f64> = (0..4).map(|i| q[i].as_f64().unwrap()).collect();
    let half = std::f64::consts::FRAC_1_SQRT_2;
    let turn = q[3].signum();
    for (a, b) in q.iter().zip([0.0, half, 0.0, half]) {
        assert!((a * turn - b).abs() < 1e-12, "{q:?}");
    }

    // The text form says the same.
    let gltf = dir.0.join("part.gltf");
    ok(&mut s, "export", json!({ "path": gltf }));
    let mut t = Gltf::read(&gltf);
    t.doc["buffers"] = g.doc["buffers"].clone();
    assert_eq!(t.doc["meshes"], g.doc["meshes"]);
    assert_eq!(t.bytes, g.bytes);
}

#[test]
fn cameras_roll_as_the_viewport_does() {
    let pose = serde_json::from_value(
        json!({ "position": [0, 0, 10], "target": [0, 0, 0], "up": [0, 1, 0] }),
    )
    .unwrap();
    let c = camera(&display::Camera {
        id: 1,
        name: "C".into(),
        pose,
        roll: 0.5,
        locked: false,
    });
    // The picture turns anticlockwise, so the camera turns clockwise as seen
    // from behind it.
    let up = c.rotation * DVec3::Y;
    assert!((up - DVec3::new(0.5f64.sin(), 0.5f64.cos(), 0.0)).length() < 1e-12);
    assert!((c.rotation * DVec3::NEG_Z - DVec3::NEG_Z).length() < 1e-12);
}

#[test]
fn decals_that_cannot_be_written_are_reported() {
    let dir = Dir::new("decals");
    let mut s = dressed();
    let jpeg = [
        0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0, 4, 0, 4, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3,
        0x11, 1,
    ];
    let v = ok(
        &mut s,
        "appearance.texture.add",
        json!({ "data": image::encode_base64(&jpeg) }),
    );
    let photo = json!({ "type": "stored", "id": v["texture"]["id"] });
    let png = logo(&mut s);
    let top = json!([{ "type": "face", "name": "2.end" }]);
    let mask = json!({ "type": "color", "color": [1, 1, 1], "tolerance": 0.1 });
    let away = json!({ "kind": "projection", "origin": [500, 0, 0], "size": [5, 5] });
    for p in [
        json!({ "name": "Photo", "image": photo, "faces": top, "mask": mask }),
        json!({ "name": "Away", "image": png, "faces": top, "mapping": away }),
        json!({ "name": "Keyed", "image": png, "faces": top, "mask": mask }),
        json!({ "name": "Hidden", "image": png, "faces": top }),
    ] {
        ok(&mut s, "appearance.decal.add", p);
    }
    ok(
        &mut s,
        "appearance.decal.update",
        json!({ "id": 5, "hidden": true }),
    );
    let glb = dir.0.join("p.glb");
    let r = ok(&mut s, "export", json!({ "path": glb }));
    let why = |r: &Value, name: &str| {
        let mut all = r["skipped"].as_array().unwrap().iter();
        all.find(|s| s["name"] == name)
            .map(|s| s["reason"].as_str().unwrap().to_string())
    };
    assert_eq!(r["written"]["decals"], 2);
    assert!(why(&r, "Photo").unwrap().contains("JPEG"));
    assert!(why(&r, "Away").unwrap().contains("no part of it"));
    assert!(why(&r, "Hidden").unwrap().contains("hidden"));
    assert_eq!(r["skipped"].as_array().unwrap().len(), 3);
    // The colour mask became the image's alpha: all of the logo is white.
    let g = Gltf::read(&glb);
    let (_, m) = g.primitive("Keyed");
    let Pixels::Rgb { alpha, .. } = g.image(&m["pbrMetallicRoughness"]["baseColorTexture"]) else {
        panic!("a PNG")
    };
    assert_eq!(alpha.unwrap(), [0; 16]);

    // 3MF has room for none of them.
    let r = ok(&mut s, "export", json!({ "path": dir.0.join("p.3mf") }));
    for name in [
        "Photo", "Away", "Keyed", "Badge", "Hidden", "Front", "Oak box",
    ] {
        assert!(why(&r, name).is_some(), "{name}");
    }
}

#[test]
fn obj_has_materials_and_images_beside_it() {
    let dir = Dir::new("obj");
    let mut s = dressed();
    let path = dir.0.join("my part.obj");
    let r = ok(&mut s, "export", json!({ "path": path }));
    let files: Vec<PathBuf> = serde_json::from_value(r["files"].clone()).unwrap();
    assert!(files.iter().all(|f| f.is_file()));
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("mtllib my_part.mtl\n"));
    let mtl = std::fs::read_to_string(dir.0.join("my_part.mtl")).unwrap();
    for line in text.lines().filter_map(|l| l.strip_prefix("usemtl ")) {
        assert!(mtl.contains(&format!("newmtl {line}\n")), "{line}");
    }
    let images: Vec<&str> = mtl
        .lines()
        .filter(|l| l.starts_with("map_") || l.starts_with("norm"))
        .filter_map(|l| l.split(' ').next_back())
        .collect();
    assert!(images.len() >= 4, "{mtl}");
    for i in images {
        assert!(files.contains(&dir.0.join(i)), "{i}");
    }
    assert!(mtl.contains("Kd 0.80000 0.05000 0.05000"));
    // Millimetres; the decal only adds an open patch.
    let m = mesh::io::read(mesh::io::Format::Obj, text.as_bytes()).unwrap();
    let b = m.bounds();
    assert!((b.max - DVec3::new(60.0, 40.0, 20.0)).length() < 1e-4);
    // Cameras don't fit and that is said.
    assert_eq!(r["skipped"].as_array().unwrap().len(), 2);
    assert_eq!(r["skipped"][0]["kind"], "camera");
}

/// The 3MF's model file.
fn model_xml(path: &Path) -> String {
    let files = mesh::io::unzip(&std::fs::read(path).unwrap(), |_| true).unwrap();
    assert_eq!(files[0].0, "[Content_Types].xml");
    let (_, xml) = files
        .into_iter()
        .find(|f| f.0 == "3D/3dmodel.model")
        .unwrap();
    String::from_utf8(xml).unwrap()
}

#[test]
fn threemf_is_watertight_with_a_colour_per_face() {
    let dir = Dir::new("3mf");
    let mut s = dressed();
    let path = dir.0.join("part.3mf");
    ok(&mut s, "export", json!({ "path": path }));
    let m = mesh::io::read(mesh::io::Format::ThreeMf, &std::fs::read(&path).unwrap()).unwrap();
    let volume = 60.0 * 40.0 * 5.0 + std::f64::consts::PI * 25.0 * 15.0;
    assert!(
        (m.volume() - volume).abs() < 1e-3 * volume,
        "{}",
        m.volume()
    );
    let mut edges = HashMap::new();
    for t in &m.triangles {
        for i in 0..3 {
            let (a, b) = (t[i], t[(i + 1) % 3]);
            *edges.entry((a.min(b), a.max(b))).or_insert(0) += if a < b { 1 } else { -1 };
        }
    }
    assert!(edges.values().all(|n| *n == 0), "open edges");
    let xml = model_xml(&path);
    assert!(xml.contains(r##"<base name="Red paint" displaycolor="#CC0D0DFF"/>"##));
    let bases: Vec<&str> = xml.split("<base name=\"").skip(1).collect();
    let red = bases.iter().position(|b| b.starts_with("Red")).unwrap();
    assert!(xml.contains(&format!(r#"pid="1" p1="{red}""#)));
    // Wood shows its average colour rather than the white under it.
    let oak = bases.iter().find(|b| b.starts_with("Oak")).unwrap();
    assert!(!oak.contains("#FFFFFF"), "{oak}");
}

#[test]
fn assemblies_share_meshes_and_show_overrides() {
    let dir = Dir::new("asm-gltf");
    let mut s = dressed();
    let file = dir.0.join("p.ofp");
    ok(&mut s, "doc.save", json!({ "path": file }));
    ok(&mut s, "asm.new", json!({}));
    // Turned about different axes at each level, so mixing up an order shows.
    let h = std::f64::consts::FRAC_1_SQRT_2;
    let x = json!({ "translation": [100, 0, 7], "rotation": [h, 0, 0, h] });
    let y = json!({ "translation": [0, 30, 200], "rotation": [0, h, 0, h] });
    ok(&mut s, "asm.insert", json!({ "path": file }));
    ok(
        &mut s,
        "asm.insert",
        json!({ "path": file, "transform": x }),
    );
    let sub = dir.0.join("sub.ofa");
    ok(&mut s, "doc.save", json!({ "path": sub }));
    ok(&mut s, "asm.new", json!({}));
    ok(&mut s, "asm.insert", json!({ "path": sub, "transform": y }));
    ok(&mut s, "asm.insert", json!({ "path": file }));
    ok(
        &mut s,
        "appearance.assign",
        json!({ "components": [["2"]], "library": "Gold" }),
    );
    let glb = dir.0.join("top.glb");
    let r = ok(&mut s, "export", json!({ "path": glb }));
    assert_eq!(r["skipped"], json!([]));
    let g = Gltf::read(&glb);
    // One mesh as the part looks and one in gold, still with the decal.
    assert_eq!(g.doc["meshes"].as_array().unwrap().len(), 2);
    assert_eq!(
        g.doc["meshes"][1]["primitives"].as_array().unwrap().len(),
        2
    );
    g.primitive("Gold");
    let nodes = g.doc["nodes"].as_array().unwrap();
    assert_eq!(nodes[0]["children"], json!([1, 2]));
    assert_eq!(
        (&nodes[1]["mesh"], &nodes[2]["mesh"]),
        (&json!(0), &json!(0))
    );
    assert_eq!(nodes[3]["mesh"], 1);
    assert_eq!(g.doc["scenes"][0]["nodes"], json!([0, 3]));

    // Each instance ends up where the assembly has it: walk the nodes to
    // the turned part in the turned subassembly.
    let place = |n: &Value| {
        let v = |k: &str| -> Vec<f64> { serde_json::from_value(n[k].clone()).unwrap_or_default() };
        let (t, r) = (v("translation"), v("rotation"));
        Pose::new(
            DVec3::from_slice(if t.is_empty() { &[0.0; 3] } else { &t }),
            DQuat::from_slice(if r.is_empty() {
                &[0.0, 0.0, 0.0, 1.0]
            } else {
                &r
            }),
        )
    };
    let at = place(&nodes[0]).then(&place(&nodes[2]));
    let corner = at.point(DVec3::new(0.06, 0.04, 0.0));
    // (60, 40, 0) turned about X is (60, 0, 40), moved (160, 0, 47), turned
    // about Y (47, 0, -160), moved (47, 30, 40).
    assert!(
        (corner - DVec3::new(0.047, 0.03, 0.04)).length() < 1e-9,
        "{corner}"
    );
    let three = dir.0.join("top.3mf");
    ok(&mut s, "export", json!({ "path": three }));
    let stl = dir.0.join("top.stl");
    ok(&mut s, "export", json!({ "path": stl }));
    let xml = model_xml(&three);
    assert_eq!(xml.matches("<object ").count(), 2);
    assert_eq!(xml.matches("<item ").count(), 3);
    // The same corner through the item's matrix, whose rows are the axes.
    let item = xml.split("<item ").nth(2).unwrap();
    let m: Vec<f64> = item
        .split('"')
        .nth(3)
        .unwrap()
        .split(' ')
        .map(|v| v.parse().unwrap())
        .collect();
    let corner: [f64; 3] = std::array::from_fn(|k| 60.0 * m[k] + 40.0 * m[3 + k] + m[9 + k]);
    assert!((DVec3::from_array(corner) - DVec3::new(47.0, 30.0, 40.0)).length() < 1e-6);
    // Placed as in the other formats: compare the bounds of OBJ and STL.
    let obj = dir.0.join("top.obj");
    ok(&mut s, "export", json!({ "path": obj }));
    let bounds = |f, p: &Path| {
        mesh::io::read(f, &std::fs::read(p).unwrap())
            .unwrap()
            .bounds()
    };
    let (a, b) = (
        bounds(mesh::io::Format::Obj, &obj),
        bounds(mesh::io::Format::Stl, &stl),
    );
    // Decals stand off by hundredths.
    assert!((a.min - b.min).abs().max_element() < 0.1, "{a:?} {b:?}");
    assert!((a.max - b.max).abs().max_element() < 0.1, "{a:?} {b:?}");
}

#[test]
fn mesh_bodies_keep_their_colours() {
    let dir = Dir::new("scan");
    let ply = dir.0.join("scan.obj");
    std::fs::write(
        &ply,
        "v 0 0 0 1 0 0\nv 10 0 0 0 1 0\nv 0 10 0 0 0 1\nv 0 0 10 1 1 1\n\
         f 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n",
    )
    .unwrap();
    let mut s = Session::new();
    ok(&mut s, "import", json!({ "path": ply }));
    let glb = dir.0.join("scan.glb");
    ok(&mut s, "export", json!({ "path": glb }));
    let g = Gltf::read(&glb);
    let (p, m) = g.primitive("Vertex colours");
    assert_eq!(m["doubleSided"], true);
    assert!(p["attributes"].get("NORMAL").is_none());
    let colors = g.floats(&p["attributes"]["COLOR_0"]);
    assert!(colors.contains(&vec![0.0, 1.0, 0.0]), "{colors:?}");
    let three = dir.0.join("scan.3mf");
    ok(&mut s, "export", json!({ "path": three }));
    let xml = model_xml(&three);
    assert!(xml.contains("<m:color color=\"#00FF00FF\"/>"), "{xml}");
    // A textured one gets a box mapping, having no surface of its own.
    ok(
        &mut s,
        "appearance.assign",
        json!({ "targets": [{ "type": "part" }], "library": "Oak" }),
    );
    ok(&mut s, "export", json!({ "path": glb }));
    let g = Gltf::read(&glb);
    let (p, _) = g.primitive("Oak");
    let uvs = g.floats(&p["attributes"]["TEXCOORD_0"]);
    assert!(uvs.iter().any(|v| *v != uvs[0]));
}

/// Heights leave as normals of a relief 3 % of the tile deep, as the viewport
/// shows them, whether the map is stored or built in.
#[test]
fn bump_maps_are_three_percent_of_the_tile_deep() {
    // The slope along u in each pixel of a normal map, and its greatest.
    let slopes = |image: Pixels| -> Vec<f64> {
        let Pixels::Rgb { rgb, .. } = image else {
            panic!("not a PNG");
        };
        rgb.chunks_exact(3)
            .map(|p| {
                let [x, _, z] = std::array::from_fn(|k| f64::from(p[k]) / 127.5 - 1.0);
                -x / z
            })
            .collect()
    };
    // Black to white and back over the tile: 2 up per tile, then 2 down.
    let n = 64;
    let grey: Vec<u8> = (0..n * n)
        .map(|i| {
            let u = f64::from(i % n) / f64::from(n);
            ((1.0 - (2.0 * u - 1.0).abs()) * 255.0).round() as u8
        })
        .collect();
    let file = of_model::png::encode(n, n, 1, &grey);
    let mut s = part();
    let v = ok(
        &mut s,
        "appearance.texture.add",
        json!({ "data": image::encode_base64(&file), "name": "Ridge" }),
    );
    let id = v["texture"]["id"].clone();
    ok(
        &mut s,
        "appearance.assign",
        json!({ "targets": [{ "type": "part" }], "appearance": {
            "name": "Ridged", "bump_map": { "type": "stored", "id": id }, "bump_scale": 2.0,
        } }),
    );
    let dir = Dir::new("bump-gltf");
    let glb = dir.0.join("p.glb");
    ok(&mut s, "export", json!({ "path": glb }));
    let g = Gltf::read(&glb);
    let normal = &g.primitive("Ridged").1["normalTexture"];
    assert_eq!(normal["scale"], 2.0);
    let rows = slopes(g.image(normal));
    let middle = |from: usize| rows[from + 4..from + 28].iter().sum::<f64>() / 24.0;
    assert!((middle(0) - 0.06).abs() < 0.005, "{}", middle(0));
    assert!((middle(32) + 0.06).abs() < 0.005, "{}", middle(32));

    let knurl = TextureRef::Builtin {
        name: "knurl".into(),
    };
    let made = pixels(&knurl, &Use::Bump, &|_| None).unwrap();
    let heights = textures::png("knurl", TextureMap::Bump).unwrap();
    let Pixels::Rgb { rgb, .. } = image::decode(&heights).unwrap().pixels else {
        panic!("not a PNG");
    };
    let h = |x: usize| f64::from(rgb[x * 3]) / 255.0;
    let got = slopes(image::decode(&made.data).unwrap().pixels);
    for (x, got) in got.iter().enumerate().take(500).skip(1) {
        let want = (h(x + 1) - h(x - 1)) / 2.0 * f64::from(textures::SIZE) * 0.03;
        assert!((got - want).abs() < 0.03 * (1.0 + want * want), "{x}");
    }
}

/// Only a mask makes a decal clear, and OBJ readers get that as greys: they
/// would take an opaque image's own colours for its alpha.
#[test]
fn obj_decals_are_clear_only_where_masked() {
    let dir = Dir::new("obj-alpha");
    let mut s = part();
    let image = logo(&mut s);
    let color = |c: [f64; 3]| json!({ "type": "color", "color": c, "tolerance": 0.1 });
    for (name, mask) in [
        ("Whole", json!({ "type": "none" })),
        ("Alpha", json!({ "type": "image_alpha" })),
        ("White", color([1.0; 3])),
        // Matches nothing, and the image's own clear border doesn't count.
        ("Black", color([0.0; 3])),
    ] {
        ok(
            &mut s,
            "appearance.decal.add",
            json!({ "image": image, "faces": [{ "type": "face", "name": "2.end" }],
                    "name": name, "mask": mask }),
        );
    }
    let path = dir.0.join("p.obj");
    ok(&mut s, "export", json!({ "path": path }));
    let mtl = std::fs::read_to_string(dir.0.join("p.mtl")).unwrap();
    let line = |material: &str, key: &str| {
        let own = mtl.split("newmtl ").find(|m| m.starts_with(material));
        let mut lines = own.unwrap().lines();
        lines
            .find_map(|l| l.strip_prefix(key))
            .map(|f| f.trim().to_string())
    };
    let greys = |file: String| {
        let data = std::fs::read(dir.0.join(file)).unwrap();
        let Pixels::Rgb { rgb, alpha: None } = image::decode(&data).unwrap().pixels else {
            panic!("greys without alpha")
        };
        rgb.chunks_exact(3).map(|p| p[0]).collect::<Vec<u8>>()
    };
    for name in ["Whole", "Black"] {
        assert!(line(name, "map_Kd").is_some());
        assert_eq!(line(name, "map_d"), None, "{name}");
    }
    let border: Vec<u8> = (0..16)
        .map(|i| if [5, 6, 9, 10].contains(&i) { 255 } else { 0 })
        .collect();
    assert_eq!(greys(line("Alpha", "map_d").unwrap()), border);
    assert_eq!(greys(line("White", "map_d").unwrap()), [0; 16]);
}

#[test]
fn a_base_textures_alpha_is_left_out() {
    let dir = Dir::new("base-alpha");
    let mut s = part();
    let image = logo(&mut s);
    ok(
        &mut s,
        "appearance.assign",
        json!({ "targets": [{ "type": "part" }], "appearance": {
            "name": "Film", "texture": image, "opacity": 0.5,
        } }),
    );
    let glb = dir.0.join("p.glb");
    ok(&mut s, "export", json!({ "path": glb }));
    let g = Gltf::read(&glb);
    let (_, m) = g.primitive("Film");
    assert_eq!(m["alphaMode"], "BLEND");
    let pixels = g.image(&m["pbrMetallicRoughness"]["baseColorTexture"]);
    assert!(matches!(pixels, Pixels::Rgb { alpha: None, .. }));
}

#[test]
fn surface_bodies_have_their_names_and_decals_on_both_sides() {
    let dir = Dir::new("sheet");
    let mut s = part();
    let top = json!({ "type": "face", "name": "2.end" });
    let f = json!({ "type": "offset_surface", "faces": [top], "distance": 5 });
    ok(&mut s, "feature.add", json!({ "feature": f }));
    let name = {
        let state = s.visible();
        assert_eq!(state.surfaces.len(), 1);
        let faces = &state.everything().unwrap().names.faces;
        let own = faces.iter().map(|n| n[0].clone());
        own.into_iter().find(|n| n.starts_with("5.")).unwrap()
    };
    let image = logo(&mut s);
    ok(
        &mut s,
        "appearance.decal.add",
        json!({ "image": image, "faces": [{ "type": "face", "name": name }], "name": "Badge",
                "mapping": { "kind": "projection", "origin": [10, 10, 10], "size": [5, 5] } }),
    );
    let glb = dir.0.join("p.glb");
    ok(&mut s, "export", json!({ "path": glb }));
    let g = Gltf::read(&glb);
    g.check();
    let names: Vec<&Value> = g.doc["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| &m["name"])
        .collect();
    assert_eq!(names, ["Body 1", "Surface-Body 1"]);
    let (p, _) = g.primitive("Badge");
    let at = g.floats(&p["attributes"]["POSITION"]);
    let normals = g.floats(&p["attributes"]["NORMAL"]);
    let side = |up: bool| -> Vec<f32> {
        let on = at.iter().zip(&normals).filter(|(_, n)| (n[2] > 0.0) == up);
        on.map(|(p, _)| p[2] * 1000.0).collect()
    };
    let (front, back) = (side(true), side(false));
    assert_eq!(front.len(), back.len());
    assert!(!front.is_empty());
    assert!(front.iter().all(|z| *z > 10.005), "{front:?}");
    assert!(back.iter().all(|z| *z < 9.995), "{back:?}");
}
