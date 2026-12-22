//! Wavefront OBJ with an MTL file and images beside it. Millimetres, Y up.
//! The material file carries the common physically based additions (`Pr`,
//! `Pm`, `Pc`, `norm`) next to the classic properties.

use std::fmt::Write;

use crate::scene::{File, Material, Scene, encoded, linear};

/// A name without spaces or characters OBJ readers trip over.
fn word(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || "-_.".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() { "_".into() } else { s }
}

/// `name`, or with a number when it was taken.
fn unique(used: &mut Vec<String>, name: String) -> String {
    let taken = |n: &str| used.iter().any(|u| u.eq_ignore_ascii_case(n));
    let mut out = name.clone();
    let mut k = 2;
    while taken(&out) {
        out = format!("{name}_{k}");
        k += 1;
    }
    used.push(out.clone());
    out
}

fn mtl(m: &Material, name: &str, images: &[String]) -> String {
    let mut out = format!("newmtl {name}\n");
    let three = |v: [f64; 3]| format!("{:.5} {:.5} {:.5}", v[0], v[1], v[2]);
    // The classic model's highlight for this roughness, and a metal's in its
    // own colour.
    let shine = (2.0 / m.roughness.max(0.04).powi(4) - 2.0).clamp(0.0, 1000.0);
    let specular = m.color.map(|c| 0.04 + (c - 0.04) * m.metalness);
    let _ = writeln!(out, "Kd {}", three(m.color));
    let _ = writeln!(out, "Ks {}", three(specular));
    let _ = writeln!(out, "Ns {shine:.2}");
    if m.emissive != [0.0; 3] {
        // The strength multiplies light, not the encoded colour.
        let light = |c: f64| encoded(linear(c) * m.emissive_strength);
        let _ = writeln!(out, "Ke {}", three(m.emissive.map(light)));
    }
    let _ = writeln!(out, "Ni {:.4}", m.ior);
    let _ = writeln!(out, "d {:.4}", m.opacity * (1.0 - 0.8 * m.transmission));
    let _ = writeln!(out, "illum 2");
    let _ = writeln!(out, "Pr {:.4}\nPm {:.4}", m.roughness, m.metalness);
    if m.clearcoat > 0.0 {
        let _ = writeln!(
            out,
            "Pc {:.4}\nPcr {:.4}",
            m.clearcoat, m.clearcoat_roughness
        );
    }
    if let Some(t) = m.texture {
        let _ = writeln!(out, "map_Kd {}", images[t]);
    }
    if let Some(t) = m.alpha {
        // Greys: readers take a colour channel of it, not its alpha.
        let _ = writeln!(out, "map_d {}", images[t]);
    }
    if let Some((t, scale)) = m.normal {
        let _ = writeln!(out, "norm -bm {scale:.4} {}", images[t]);
    }
    out.push('\n');
    out
}

/// The OBJ file's text, then the files that go beside it. `stem` is its name
/// without the extension.
pub fn write(scene: &Scene, stem: &str) -> (Vec<u8>, Vec<File>) {
    let stem = word(stem);
    let mut taken = Vec::new();
    let images: Vec<String> = scene
        .images
        .iter()
        .map(|i| {
            let own = i.name.rsplit_once('.').map_or(&*i.name, |(n, _)| n);
            let ext = if i.mime == "image/jpeg" { "jpg" } else { "png" };
            let name = unique(&mut taken, format!("{stem}-{}", word(own)));
            format!("{name}.{ext}")
        })
        .collect();
    let mut taken = Vec::new();
    let materials: Vec<String> = scene
        .materials
        .iter()
        .map(|m| unique(&mut taken, word(&m.name)))
        .collect();
    let mut out = format!("# OpenForge. Units: mm, Y up\nmtllib {stem}.mtl\n");
    let (mut v, mut vt, mut vn) = (1, 1, 1);
    let mut taken = Vec::new();
    for (node, at) in scene.placed() {
        let node = &scene.nodes[node];
        let mesh = &scene.meshes[node.mesh.unwrap_or_default()];
        let name = if node.name == mesh.name {
            word(&node.name)
        } else {
            word(&format!("{}-{}", node.name, mesh.name))
        };
        let _ = writeln!(out, "o {}", unique(&mut taken, name));
        for p in &mesh.primitives {
            for (i, c) in p.positions.iter().enumerate() {
                let c = at.transform_point3(glam::Vec3::from(*c).as_dvec3());
                let _ = write!(out, "v {:.6} {:.6} {:.6}", c.x, c.y, c.z);
                if let Some(c) = p.colors.get(i) {
                    let [r, g, b] = c.map(|v| f64::from(v) / 255.0);
                    let _ = write!(out, " {r:.4} {g:.4} {b:.4}");
                }
                out.push('\n');
            }
            for [a, b] in &p.uvs {
                let _ = writeln!(out, "vt {a:.6} {b:.6}");
            }
            for n in &p.normals {
                let n = at.transform_vector3(glam::Vec3::from(*n).as_dvec3());
                let _ = writeln!(out, "vn {:.5} {:.5} {:.5}", n.x, n.y, n.z);
            }
            let _ = writeln!(out, "usemtl {}", materials[p.material]);
            for t in &p.triangles {
                out.push('f');
                for i in t {
                    let _ = write!(out, " {}", v + i);
                    match (p.uvs.is_empty(), p.normals.is_empty()) {
                        (true, true) => {}
                        (false, true) => {
                            let _ = write!(out, "/{}", vt + i);
                        }
                        (true, false) => {
                            let _ = write!(out, "//{}", vn + i);
                        }
                        (false, false) => {
                            let _ = write!(out, "/{}/{}", vt + i, vn + i);
                        }
                    }
                }
                out.push('\n');
            }
            v += p.positions.len() as u32;
            vt += p.uvs.len() as u32;
            vn += p.normals.len() as u32;
        }
    }
    let text: String = scene
        .materials
        .iter()
        .zip(&materials)
        .map(|(m, name)| mtl(m, name, &images))
        .collect();
    let mut beside = vec![(format!("{stem}.mtl"), text.into_bytes())];
    beside.extend(
        images
            .into_iter()
            .zip(scene.images.iter().map(|i| i.data.to_vec())),
    );
    (out.into_bytes(), beside)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emission_is_scaled_as_light() {
        let m = Material {
            name: "Lamp".into(),
            color: [0.0; 3],
            opacity: 1.0,
            metalness: 0.0,
            roughness: 0.5,
            transmission: 0.0,
            ior: 1.5,
            clearcoat: 0.0,
            clearcoat_roughness: 0.0,
            emissive: [0.5, 1.0, 0.0],
            emissive_strength: 0.5,
            texture: None,
            alpha: None,
            normal: None,
            double_sided: false,
            decal: false,
        };
        // Half the light of white is 0.735 in sRGB.
        let text = mtl(&m, "Lamp", &[]);
        assert!(text.contains("Ke 0.36078 0.73536 0.00000\n"), "{text}");
    }
}
