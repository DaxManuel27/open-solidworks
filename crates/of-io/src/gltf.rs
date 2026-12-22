//! glTF 2.0: `.glb`, or `.gltf` with everything inside the one file. Metres,
//! Y up as the model already is.

use base64::Engine;
use glam::{DQuat, DVec3, Vec3};
use serde_json::{Map, Value, json};

use crate::scene::{Lens, Material, Primitive, Scene, linear};

const FLOAT: u32 = 5126;
const UNSIGNED_INT: u32 = 5125;
const ARRAY_BUFFER: u32 = 34962;
const ELEMENT_ARRAY_BUFFER: u32 = 34963;
/// Metres per mm.
const METRE: f64 = 1e-3;

/// Binary data with the views and accessors into it.
#[derive(Default)]
struct Buffer {
    bytes: Vec<u8>,
    views: Vec<Value>,
    accessors: Vec<Value>,
}

impl Buffer {
    fn view(&mut self, bytes: impl IntoIterator<Item = u8>, target: Option<u32>) -> usize {
        let start = self.bytes.len();
        self.bytes.extend(bytes);
        let mut v = json!({
            "buffer": 0, "byteOffset": start, "byteLength": self.bytes.len() - start,
        });
        if let Some(t) = target {
            v["target"] = json!(t);
        }
        self.views.push(v);
        while self.bytes.len() % 4 != 0 {
            self.bytes.push(0);
        }
        self.views.len() - 1
    }

    fn floats<const N: usize>(&mut self, data: &[[f32; N]], bounds: bool) -> usize {
        let view = self.view(
            data.iter().flatten().flat_map(|v| v.to_le_bytes()),
            Some(ARRAY_BUFFER),
        );
        let mut a = json!({
            "bufferView": view, "componentType": FLOAT, "count": data.len(),
            "type": format!("VEC{N}"),
        });
        if bounds {
            let fold = |f: fn(f32, f32) -> f32| {
                data.iter()
                    .copied()
                    .reduce(|a, b| std::array::from_fn(|i| f(a[i], b[i])))
                    .map(|v| v.to_vec())
            };
            a["min"] = json!(fold(f32::min));
            a["max"] = json!(fold(f32::max));
        }
        self.accessors.push(a);
        self.accessors.len() - 1
    }

    fn indices(&mut self, triangles: &[[u32; 3]]) -> usize {
        let view = self.view(
            triangles.iter().flatten().flat_map(|v| v.to_le_bytes()),
            Some(ELEMENT_ARRAY_BUFFER),
        );
        self.accessors.push(json!({
            "bufferView": view, "componentType": UNSIGNED_INT,
            "count": triangles.len() * 3, "type": "SCALAR",
        }));
        self.accessors.len() - 1
    }
}

/// Each vertex's direction along the image's right, and in the fourth place
/// which way round its up lies. Worked out here because the mapping can leave
/// viewers nothing to do it from, as on walls along a projection.
fn tangents(p: &Primitive) -> Vec<[f32; 4]> {
    let at = |i: u32| Vec3::from(p.positions[i as usize]).as_dvec3();
    let mut right = vec![DVec3::ZERO; p.positions.len()];
    let mut up = right.clone();
    for t in &p.triangles {
        let [a, b, c] = t.map(at);
        let [ta, tb, tc] = t.map(|i| p.uvs[i as usize].map(f64::from));
        let (e, f) = (b - a, c - a);
        let (eu, ev) = (tb[0] - ta[0], tb[1] - ta[1]);
        let (fu, fv) = (tc[0] - ta[0], tc[1] - ta[1]);
        // Its sign alone matters; larger triangles weigh more.
        let side = (eu * fv - fu * ev).signum();
        let weight = e.cross(f).length();
        let r = (e * fv - f * ev).normalize_or_zero() * side * weight;
        let u = (f * eu - e * fu).normalize_or_zero() * side * weight;
        for i in t {
            right[*i as usize] += r;
            up[*i as usize] += u;
        }
    }
    p.normals
        .iter()
        .zip(right.iter().zip(&up))
        .map(|(n, (r, u))| {
            let n = Vec3::from(*n).as_dvec3();
            let across = n.any_orthonormal_vector();
            let r = r.reject_from(n).try_normalize().unwrap_or(across);
            let w = if n.cross(r).dot(*u) < 0.0 { -1.0 } else { 1.0 };
            [r.x as f32, r.y as f32, r.z as f32, w]
        })
        .collect()
}

fn primitive(p: &Primitive, materials: &[Material], buffer: &mut Buffer) -> Value {
    let mut attributes = Map::new();
    let metres: Vec<[f32; 3]> = p
        .positions
        .iter()
        .map(|v| v.map(|c| (f64::from(c) * METRE) as f32))
        .collect();
    attributes.insert("POSITION".into(), json!(buffer.floats(&metres, true)));
    if !p.normals.is_empty() {
        attributes.insert("NORMAL".into(), json!(buffer.floats(&p.normals, false)));
    }
    if !p.uvs.is_empty() {
        // Images start at their top-left corner here.
        let uvs: Vec<[f32; 2]> = p.uvs.iter().map(|[u, v]| [*u, 1.0 - v]).collect();
        attributes.insert("TEXCOORD_0".into(), json!(buffer.floats(&uvs, false)));
    }
    if materials[p.material].normal.is_some() && !p.normals.is_empty() && !p.uvs.is_empty() {
        attributes.insert("TANGENT".into(), json!(buffer.floats(&tangents(p), false)));
    }
    if !p.colors.is_empty() {
        let colors: Vec<[f32; 3]> = p
            .colors
            .iter()
            .map(|c| c.map(|v| linear(f64::from(v) / 255.0) as f32))
            .collect();
        attributes.insert("COLOR_0".into(), json!(buffer.floats(&colors, false)));
    }
    json!({
        "attributes": attributes,
        "indices": buffer.indices(&p.triangles),
        "material": p.material,
    })
}

fn material(m: &Material, used: &mut Vec<&'static str>) -> Value {
    let [r, g, b] = m.color.map(linear);
    let mut pbr = json!({
        "baseColorFactor": [r, g, b, m.opacity],
        "metallicFactor": m.metalness,
        "roughnessFactor": m.roughness,
    });
    if let Some(t) = m.texture {
        pbr["baseColorTexture"] = json!({ "index": t });
    }
    let mut out = json!({ "name": m.name, "pbrMetallicRoughness": pbr });
    if let Some((t, scale)) = m.normal {
        out["normalTexture"] = json!({ "index": t, "scale": scale });
    }
    if m.opacity < 1.0 || m.decal {
        out["alphaMode"] = json!("BLEND");
    }
    if m.double_sided {
        out["doubleSided"] = json!(true);
    }
    let mut extensions = Map::new();
    let mut extend = |name: &'static str, v: Value| {
        extensions.insert(name.into(), v);
        if !used.contains(&name) {
            used.push(name);
        }
    };
    if m.emissive != [0.0; 3] {
        out["emissiveFactor"] = json!(m.emissive.map(linear));
        if m.emissive_strength != 1.0 {
            extend(
                "KHR_materials_emissive_strength",
                json!({ "emissiveStrength": m.emissive_strength }),
            );
        }
    }
    if m.transmission > 0.0 {
        extend(
            "KHR_materials_transmission",
            json!({ "transmissionFactor": m.transmission }),
        );
    }
    if m.ior != 1.5 {
        extend("KHR_materials_ior", json!({ "ior": m.ior }));
    }
    if m.clearcoat > 0.0 {
        extend(
            "KHR_materials_clearcoat",
            json!({
                "clearcoatFactor": m.clearcoat,
                "clearcoatRoughnessFactor": m.clearcoat_roughness,
            }),
        );
    }
    if !extensions.is_empty() {
        out["extensions"] = json!(extensions);
    }
    out
}

/// The document and its binary data.
fn document(scene: &Scene) -> (Value, Vec<u8>) {
    let mut buffer = Buffer::default();
    let mut used = Vec::new();
    let meshes: Vec<Value> = scene
        .meshes
        .iter()
        .map(|m| {
            let primitives: Vec<Value> = m
                .primitives
                .iter()
                .map(|p| primitive(p, &scene.materials, &mut buffer))
                .collect();
            json!({ "name": m.name, "primitives": primitives })
        })
        .collect();
    let materials: Vec<Value> = scene
        .materials
        .iter()
        .map(|m| material(m, &mut used))
        .collect();
    let images: Vec<Value> = scene
        .images
        .iter()
        .map(|i| {
            let view = buffer.view(i.data.iter().copied(), None);
            json!({ "name": i.name, "mimeType": i.mime, "bufferView": view })
        })
        .collect();
    let mut nodes: Vec<Value> = scene
        .nodes
        .iter()
        .map(|n| {
            let mut v = json!({ "name": n.name });
            if n.translation != DVec3::ZERO {
                v["translation"] = json!((n.translation * METRE).to_array());
            }
            if n.rotation != DQuat::IDENTITY {
                v["rotation"] = json!(n.rotation.normalize().to_array());
            }
            if let Some(m) = n.mesh {
                v["mesh"] = json!(m);
            }
            if !n.children.is_empty() {
                v["children"] = json!(n.children);
            }
            v
        })
        .collect();
    let mut roots = scene.roots.clone();
    let mut cameras = Vec::new();
    for c in &scene.cameras {
        let distance = c.distance * METRE;
        cameras.push(match c.lens {
            // Without a far plane, so nothing is cut off behind the target.
            Lens::Perspective(fov) => json!({
                "name": c.name, "type": "perspective",
                "perspective": { "yfov": fov, "znear": (distance * 1e-3).max(1e-5) },
            }),
            // Viewers widen it to their own window; this is 16:9.
            Lens::Orthographic(height) => {
                let half = height * METRE / 2.0;
                json!({
                    "name": c.name, "type": "orthographic",
                    "orthographic": {
                        "xmag": half * 16.0 / 9.0, "ymag": half,
                        "znear": 0.0, "zfar": distance * 100.0 + 10.0,
                    },
                })
            }
        });
        roots.push(nodes.len());
        nodes.push(json!({
            "name": c.name,
            "camera": cameras.len() - 1,
            "translation": (c.position * METRE).to_array(),
            "rotation": c.rotation.normalize().to_array(),
        }));
    }
    let mut doc = json!({
        "asset": {
            "version": "2.0",
            "generator": concat!("OpenForge ", env!("CARGO_PKG_VERSION")),
        },
        "scene": 0,
        "scenes": [{ "name": scene.name, "nodes": roots }],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": buffer.accessors,
        "bufferViews": buffer.views,
        "buffers": [{ "byteLength": buffer.bytes.len() }],
    });
    // Empty lists aren't allowed.
    if !images.is_empty() {
        doc["textures"] = (0..images.len())
            .map(|i| json!({ "sampler": 0, "source": i }))
            .collect();
        // Smooth with mipmaps, repeating.
        doc["samplers"] = json!([
            { "magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497 }
        ]);
        doc["images"] = json!(images);
    }
    if !cameras.is_empty() {
        doc["cameras"] = json!(cameras);
    }
    if !used.is_empty() {
        used.sort_unstable();
        doc["extensionsUsed"] = json!(used);
    }
    (doc, buffer.bytes)
}

/// A `.gltf` file, with its data and images inside.
pub fn text(scene: &Scene) -> Vec<u8> {
    let (mut doc, bytes) = document(scene);
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    doc["buffers"][0]["uri"] = json!(format!("data:application/octet-stream;base64,{data}"));
    doc.to_string().into_bytes()
}

/// A `.glb` file.
pub fn binary(scene: &Scene) -> Result<Vec<u8>, String> {
    let (doc, bytes) = document(scene);
    let mut head = doc.to_string().into_bytes();
    while head.len() % 4 != 0 {
        head.push(b' ');
    }
    let total = 12 + 8 + head.len() + 8 + bytes.len();
    let total = u32::try_from(total).map_err(|_| "the model is too large for a GLB file")?;
    let mut out = Vec::with_capacity(total as usize);
    out.extend(b"glTF");
    out.extend(2u32.to_le_bytes());
    out.extend(total.to_le_bytes());
    for (kind, chunk) in [(b"JSON", &head), (b"BIN\0", &bytes)] {
        out.extend((chunk.len() as u32).to_le_bytes());
        out.extend(kind);
        out.extend(chunk);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tangents_follow_the_image() {
        // A square facing +Z whose image runs right along +Y and up along -X,
        // then the same mirrored.
        let mut p = Primitive {
            positions: vec![[0.0; 3], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0]],
            normals: vec![[0.0, 0.0, 1.0]; 4],
            uvs: vec![[0.0, 0.0], [0.0, -1.0], [1.0, -1.0], [1.0, 0.0]],
            triangles: vec![[0, 1, 2], [0, 2, 3]],
            ..Default::default()
        };
        assert_eq!(tangents(&p), [[0.0, 1.0, 0.0, 1.0]; 4]);
        p.uvs.iter_mut().for_each(|t| t[0] = -t[0]);
        assert_eq!(tangents(&p), [[0.0, -1.0, 0.0, -1.0]; 4]);
        // Nothing to go by still gives a unit vector along the face.
        p.uvs.fill([0.5; 2]);
        for t in tangents(&p) {
            assert_eq!((t[0].hypot(t[1]), t[2]), (1.0, 0.0));
        }
    }
}
