//! 3MF: each body an object with watertight triangles and a base colour per
//! triangle. Millimetres.

use std::collections::HashMap;
use std::fmt::Write;

use glam::DAffine3;

use crate::scene::{Mesh, Scene};

const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>"#;
const RELATIONSHIPS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>"#;

/// Text for an XML attribute.
fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn hex(c: [f64; 3], alpha: f64) -> String {
    let [r, g, b, a] = [c[0], c[1], c[2], alpha].map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8);
    format!("#{r:02X}{g:02X}{b:02X}{a:02X}")
}

/// Colours at a mesh's corners, each once.
#[derive(Default)]
struct Colors {
    list: Vec<[u8; 3]>,
    index: HashMap<[u8; 3], usize>,
}

impl Colors {
    fn get(&mut self, c: [u8; 3]) -> usize {
        *self.index.entry(c).or_insert_with(|| {
            self.list.push(c);
            self.list.len() - 1
        })
    }
}

/// One mesh as an object, after the colours it needs. Returns its ID, or
/// `None` when nothing is left of it.
fn object(mesh: &Mesh, next: &mut u32, out: &mut String) -> Option<u32> {
    let mut points: HashMap<[u32; 3], u32> = HashMap::new();
    let mut vertices = String::new();
    let mut triangles = String::new();
    let mut colors = Colors::default();
    let group = *next;
    let pid = mesh.primitives.first()?.material;
    for p in &mesh.primitives {
        // The faces of a body share their corners here, whatever their look.
        let index: Vec<u32> = p
            .positions
            .iter()
            .map(|v| {
                let v = v.map(|c| c + 0.0);
                let n = points.len() as u32;
                *points.entry(v.map(f32::to_bits)).or_insert_with(|| {
                    let _ = write!(
                        vertices,
                        r#"<vertex x="{}" y="{}" z="{}"/>"#,
                        v[0], v[1], v[2]
                    );
                    n
                })
            })
            .collect();
        for t in &p.triangles {
            let [a, b, c] = t.map(|i| index[i as usize]);
            if a == b || b == c || c == a {
                continue;
            }
            let _ = write!(triangles, r#"<triangle v1="{a}" v2="{b}" v3="{c}""#);
            if !p.colors.is_empty() {
                let [a, b, c] = t.map(|i| colors.get(p.colors[i as usize]));
                let _ = write!(triangles, r#" pid="{group}" p1="{a}" p2="{b}" p3="{c}""#);
            } else if p.material != pid {
                let _ = write!(triangles, r#" pid="1" p1="{}""#, p.material);
            }
            triangles.push_str("/>");
        }
    }
    if triangles.is_empty() {
        return None;
    }
    if !colors.list.is_empty() {
        let _ = write!(out, r#"<m:colorgroup id="{group}">"#);
        for c in &colors.list {
            let c = hex(c.map(|v| f64::from(v) / 255.0), 1.0);
            let _ = write!(out, r#"<m:color color="{c}"/>"#);
        }
        out.push_str("</m:colorgroup>\n");
        *next += 1;
    }
    let id = *next;
    *next += 1;
    let _ = writeln!(
        out,
        r#"<object id="{id}" type="{}" name="{}" pid="1" pindex="{pid}"><mesh><vertices>{vertices}</vertices><triangles>{triangles}</triangles></mesh></object>"#,
        if mesh.sheet { "surface" } else { "model" },
        escape(&mesh.name),
    );
    Some(id)
}

/// The `transform` attribute of a place; nothing for the identity.
fn transform(at: &DAffine3) -> String {
    if at.abs_diff_eq(DAffine3::IDENTITY, 1e-12) {
        return String::new();
    }
    let v: Vec<String> = at
        .to_cols_array()
        .iter()
        .map(|v| format!("{:.9}", v + 0.0))
        .collect();
    format!(r#" transform="{}""#, v.join(" "))
}

pub fn write(scene: &Scene) -> Result<Vec<u8>, String> {
    let mut resources = String::from("<basematerials id=\"1\">");
    for m in &scene.materials {
        let _ = write!(
            resources,
            r#"<base name="{}" displaycolor="{}"/>"#,
            escape(&m.name),
            hex(m.color, m.opacity)
        );
    }
    resources.push_str("</basematerials>\n");
    let mut next = 2;
    let objects: Vec<Option<u32>> = scene
        .meshes
        .iter()
        .map(|m| object(m, &mut next, &mut resources))
        .collect();
    let mut build = String::new();
    for (node, at) in scene.placed() {
        if let Some(id) = scene.nodes[node].mesh.and_then(|m| objects[m]) {
            let _ = write!(build, r#"<item objectid="{id}"{}/>"#, transform(&at));
        }
    }
    let model = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
<metadata name="Title">{}</metadata><metadata name="Application">OpenForge</metadata>
<resources>{resources}</resources>
<build>{build}</build>
</model>"#,
        escape(&scene.name)
    );
    of_mesh::io::zip(
        &[
            ("[Content_Types].xml", CONTENT_TYPES.as_bytes()),
            ("_rels/.rels", RELATIONSHIPS.as_bytes()),
            ("3D/3dmodel.model", model.as_bytes()),
        ],
        true,
    )
    .map_err(|e| e.to_string())
}
