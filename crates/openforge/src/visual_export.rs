//! What a part or assembly looks like as a scene for glTF, OBJ and 3MF:
//! tessellated bodies with their resolved appearances, texture coordinates
//! baked onto them, decals as triangles of their own just above the faces
//! they are on, and the document's cameras. Whatever a format can't hold is
//! reported in `skipped`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use of_assembly::{Assembly, DQuat, Loaded, Pose};
use of_drawing::image::{self, Pixels};
use of_io::ExportFormat;
use of_io::scene::{Camera, Image, Lens, Material, Mesh, Node, Primitive, Scene};
use of_model::appearance::{Appearance, DecalMask, MappingKind, TextureRef};
use of_model::geom::{DAffine3, DMat3, DVec3, Kind};
use of_model::look::{self, DecalLook};
use of_model::mesh::TriMesh;
use of_model::texture_bake::{self, Baked, Corner};
use of_model::textures::{self, TextureMap};
use of_model::{Document, Model, State, display, progress};
use of_protocol::{ErrorCode, RpcError};
use serde::Serialize;
use serde_json::{Value, json};

use crate::views;

/// Height of a bump map's white over its black at a `bump_scale` of 1, as a
/// fraction of the tile. The viewport has the same number.
const RELIEF: f64 = 0.03;

fn fail(e: impl std::fmt::Display) -> RpcError {
    let e = e.to_string();
    if e == progress::CANCELLED {
        RpcError::coded(ErrorCode::Cancelled, "the export was cancelled")
    } else {
        RpcError::failed(e)
    }
}

/// Something the file leaves out.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Skipped {
    /// `decal`, `texture`, `camera` or `component`.
    kind: &'static str,
    name: String,
    reason: String,
}

/// What the format takes besides plain colours.
#[derive(Clone, Copy)]
struct Takes {
    textures: bool,
    cameras: bool,
    /// Clear parts of a decal come from an image of their own.
    alpha_images: bool,
}

/// A scene ready to write.
pub struct Export {
    scene: Scene,
    decals: usize,
    skipped: Vec<Skipped>,
}

impl Export {
    pub fn write(self, path: &Path, format: ExportFormat) -> Result<Value, RpcError> {
        let files = of_io::export_scene(&self.scene, path, format).map_err(fail)?;
        Ok(json!({
            "path": path,
            "files": files,
            "written": {
                "materials": self.scene.materials.len(),
                "images": self.scene.images.len(),
                "decals": self.decals,
                "cameras": self.scene.cameras.len(),
            },
            "skipped": self.skipped,
        }))
    }
}

/// How an image is used, which decides the pixels written.
#[derive(Debug, Clone, PartialEq)]
enum Use {
    Color,
    Normal,
    Bump,
    Decal(DecalMask),
}

type Stored<'a> = &'a dyn Fn(&str) -> Option<of_model::appearance::Texture>;

struct Builder {
    scene: Scene,
    takes: Takes,
    tolerance: (f64, f64),
    skipped: Vec<Skipped>,
    decals: usize,
    /// Images already in the scene, or why they can't be.
    images: Vec<(TextureRef, Use, Result<usize, String>)>,
    /// The alpha of images of `scene.images` as images there, if they have any.
    alphas: HashMap<usize, Option<usize>>,
    /// Table of appearances behind `scene.materials`; decals have none.
    materials: Vec<(Appearance, bool, usize)>,
}

/// The bits of a corner's position, normal and texture coordinates.
type CornerKey = ([u32; 3], [u32; 3], [u32; 2]);

/// Triangles of one material, with each distinct corner once.
#[derive(Default)]
struct Corners {
    out: Primitive,
    index: HashMap<CornerKey, u32>,
}

impl Corners {
    fn add(&mut self, position: DVec3, normal: DVec3, uv: Option<[f64; 2]>) -> u32 {
        // Adding zero turns -0 into 0.
        let p = position.to_array().map(|v| v as f32 + 0.0);
        let n = normal.to_array().map(|v| v as f32 + 0.0);
        let t = uv.unwrap_or_default().map(|v| v as f32 + 0.0);
        let key = (
            p.map(f32::to_bits),
            n.map(f32::to_bits),
            t.map(f32::to_bits),
        );
        *self.index.entry(key).or_insert_with(|| {
            self.out.positions.push(p);
            self.out.normals.push(n);
            if uv.is_some() {
                self.out.uvs.push(t);
            }
            self.out.positions.len() as u32 - 1
        })
    }

    /// Add a triangle unless rounding has left nothing of it.
    fn triangle(&mut self, corners: &[Corner; 3], uv: Option<[[f64; 2]; 3]>, lift: f64) {
        let place = |c: &Corner| c.position + c.normal * lift;
        let [a, b, c] = [0, 1, 2].map(|i| place(&corners[i]).as_vec3());
        if a == b || b == c || c == a {
            return;
        }
        let t = [0, 1, 2].map(|i| {
            let k = &corners[i];
            self.add(place(k), k.normal, uv.map(|uv| uv[i]))
        });
        self.out.triangles.push(t);
    }
}

/// The corners of a triangle with usable normals; `None` for a sliver
/// without an area.
fn corners(p: [DVec3; 3], n: [DVec3; 3], surface: [[f64; 2]; 3]) -> Option<[Corner; 3]> {
    let flat = (p[1] - p[0]).cross(p[2] - p[0]).try_normalize()?;
    Some([0, 1, 2].map(|i| Corner {
        position: p[i],
        // There is none at the tip of a cone.
        normal: n[i].try_normalize().unwrap_or(flat),
        surface: surface[i],
    }))
}

impl Builder {
    fn new(path: &Path, format: ExportFormat, tolerance: (f64, f64)) -> Result<Builder, RpcError> {
        if ![tolerance.0, tolerance.1]
            .iter()
            .all(|v| v.is_finite() && *v > 0.0)
        {
            return Err(RpcError::params("deviation and angle must be positive"));
        }
        let stem = path.file_stem().and_then(|s| s.to_str());
        Ok(Builder {
            scene: Scene {
                name: stem.unwrap_or("Model").into(),
                ..Default::default()
            },
            takes: Takes {
                textures: !matches!(format, ExportFormat::ThreeMf { .. }),
                cameras: matches!(format, ExportFormat::Gltf { .. } | ExportFormat::Glb { .. }),
                alpha_images: matches!(format, ExportFormat::Obj { .. }),
            },
            tolerance,
            skipped: Vec::new(),
            decals: 0,
            images: Vec::new(),
            alphas: HashMap::new(),
            materials: Vec::new(),
        })
    }

    fn skip(&mut self, kind: &'static str, name: &str, reason: impl Into<String>) {
        let s = Skipped {
            kind,
            name: name.into(),
            reason: reason.into(),
        };
        if !self.skipped.contains(&s) {
            self.skipped.push(s);
        }
    }

    fn image(&mut self, t: &TextureRef, how: Use, stored: Stored) -> Result<usize, String> {
        if let Some((.., i)) = self.images.iter().find(|(r, u, _)| r == t && *u == how) {
            return i.clone();
        }
        let made = pixels(t, &how, stored).map(|image| {
            self.scene.images.push(image);
            self.scene.images.len() - 1
        });
        self.images.push((t.clone(), how, made.clone()));
        made
    }

    /// An image in the scene holding the alpha of image `i` as greys, unless
    /// that is opaque.
    fn alpha(&mut self, i: usize) -> Option<usize> {
        if let Some(a) = self.alphas.get(&i) {
            return *a;
        }
        let own = &self.scene.images[i];
        let made = image::decode(&own.data).ok().and_then(|d| match d.pixels {
            Pixels::Rgb { alpha: Some(a), .. } if a.iter().any(|v| *v < 255) => Some(Image {
                name: format!("{} alpha", own.name),
                mime: "image/png",
                data: of_model::png::encode(d.width, d.height, 1, &a).into(),
            }),
            _ => None,
        });
        let made = made.map(|image| {
            self.scene.images.push(image);
            self.scene.images.len() - 1
        });
        self.alphas.insert(i, made);
        made
    }

    /// The material for an appearance.
    fn material(&mut self, a: &Appearance, double_sided: bool, stored: Stored) -> usize {
        if let Some((.., i)) = self
            .materials
            .iter()
            .find(|(b, d, _)| b == a && *d == double_sided)
        {
            return *i;
        }
        let mut color = a.color;
        let (mut texture, mut normal) = (None, None);
        if self.takes.textures {
            let mut get = |t: &TextureRef, how: Use| {
                let r = self.image(t, how, stored);
                if let Err(e) = &r {
                    self.skip("texture", &a.name, e.clone());
                }
                r.ok()
            };
            texture = a.texture.as_ref().and_then(|t| get(t, Use::Color));
            normal = match (&a.normal_map, &a.bump_map) {
                (Some(t), _) => get(t, Use::Normal).map(|i| (i, a.normal_scale)),
                (None, Some(t)) => get(t, Use::Bump).map(|i| (i, a.bump_scale)),
                _ => None,
            };
        } else if a.textured() {
            let mut reason = "3MF files are written with plain colours";
            if let Some(t) = &a.texture {
                match average(t, stored) {
                    Some(tint) => {
                        color = std::array::from_fn(|i| color[i] * tint[i]);
                        reason = "3MF files are written with plain colours; \
                                  the texture's average colour is used";
                    }
                    None => {
                        reason = "3MF files are written with plain colours; \
                                      the appearance's own colour is used"
                    }
                }
            }
            self.skip("texture", &a.name, reason);
        }
        let i = self.scene.materials.len();
        self.scene.materials.push(Material {
            name: a.name.clone(),
            color,
            opacity: a.opacity,
            metalness: a.metalness,
            roughness: a.roughness,
            transmission: a.transmission,
            ior: a.ior,
            clearcoat: a.clearcoat,
            clearcoat_roughness: a.clearcoat_roughness,
            emissive: a.emissive,
            emissive_strength: a.emissive_strength,
            texture,
            alpha: None,
            normal,
            double_sided,
            decal: false,
        });
        self.materials.push((a.clone(), double_sided, i));
        i
    }

    /// The material of a decal, or why it can't be written.
    fn decal_material(&mut self, d: &DecalLook, stored: Stored) -> Result<usize, String> {
        let d = &d.decal;
        let texture = self.image(&d.image, Use::Decal(d.mask.clone()), stored)?;
        let alpha = if self.takes.alpha_images {
            self.alpha(texture)
        } else {
            None
        };
        let paint = Appearance::default();
        let m = Material {
            name: d.name.clone(),
            color: [1.0; 3],
            opacity: d.opacity,
            metalness: paint.metalness,
            roughness: paint.roughness,
            transmission: 0.0,
            ior: paint.ior,
            clearcoat: 0.0,
            clearcoat_roughness: 0.0,
            emissive: [0.0; 3],
            emissive_strength: 1.0,
            texture: Some(texture),
            alpha,
            normal: None,
            double_sided: false,
            decal: true,
        };
        let materials = &mut self.scene.materials;
        Ok(materials.iter().position(|o| *o == m).unwrap_or_else(|| {
            materials.push(m);
            materials.len() - 1
        }))
    }

    /// A part's bodies as meshes. `over` replaces every appearance; decals
    /// still show on top of it.
    fn part(
        &mut self,
        name: &str,
        doc: &Document,
        state: &State,
        over: Option<(&Appearance, Stored)>,
    ) -> Result<Vec<usize>, RpcError> {
        let own = |id: &str| doc.appearances.textures.get(id).cloned();
        let look = look::look(doc, state);
        let mut wanted = Vec::new();
        for (k, d) in look.decals.iter().enumerate() {
            let label = &d.decal.name;
            let reason = if d.decal.hidden {
                "it is hidden".to_string()
            } else if !self.takes.textures {
                "3MF files are written with plain colours".to_string()
            } else if d.face_indices.is_empty() {
                "its faces no longer exist".to_string()
            } else {
                match self.decal_material(d, &own) {
                    Ok(m) => {
                        wanted.push((d, m, k, 0usize));
                        continue;
                    }
                    Err(e) => e,
                }
            };
            self.skip("decal", label, format!("{reason} ({name})"));
        }
        // High enough above the faces, and above each other, to stay in
        // front in a viewer's depth buffer.
        let size = state
            .everything()
            .and_then(|b| b.shape.bbox())
            .map_or(0.0, |b| b.diagonal());
        let step = (size * 2e-4).clamp(0.01, 0.5);
        let mut out = Vec::new();
        for (n, body) in state.bodies.iter().chain(&state.surfaces).enumerate() {
            progress::check().map_err(fail)?;
            let sheet = n >= state.bodies.len();
            let shape = &body.geometry.shape;
            let faces = match state.everything() {
                Some(all) => shape
                    .indices_in(&all.shape, Kind::Face)
                    .map_err(|e| fail(e.0))?,
                None => Vec::new(),
            };
            let m = shape
                .mesh(self.tolerance.0, self.tolerance.1)
                .map_err(|e| fail(e.0))?;
            let at = |v: &[f32], i: u32| {
                let i = i as usize * 3;
                DVec3::new(v[i].into(), v[i + 1].into(), v[i + 2].into())
            };
            // In the order the materials are first used.
            let mut groups: Vec<(usize, Corners)> = Vec::new();
            let mut group = |material: usize| match groups.iter().position(|g| g.0 == material) {
                Some(i) => i,
                None => {
                    groups.push((material, Corners::default()));
                    groups.len() - 1
                }
            };
            let mut plan = Vec::new();
            for f in 0..m.face_tri_start.len().saturating_sub(1) {
                let index = faces.get(f).copied().unwrap_or(u32::MAX);
                let a = match over {
                    Some((a, _)) => a.clone(),
                    None => look.face(index as usize),
                };
                let material = match over {
                    Some((_, stored)) => self.material(&a, sheet, stored),
                    None => self.material(&a, sheet, &own),
                };
                plan.push((index, material, group(material), a.mapping));
            }
            let first_decal = groups.len();
            for (_, material, ..) in &wanted {
                groups.push((*material, Corners::default()));
            }
            let mut baked: Vec<Baked> = Vec::new();
            for (f, (index, material, slot, mapping)) in plan.iter().enumerate() {
                let m_ = &self.scene.materials[*material];
                let textured = m_.texture.is_some() || m_.normal.is_some();
                let on_face: Vec<usize> = (0..wanted.len())
                    .filter(|w| wanted[*w].0.face_indices.contains(index))
                    .collect();
                for t in m.face_tri_start[f]..m.face_tri_start[f + 1] {
                    let t = t as usize * 3;
                    let i = [0, 1, 2].map(|k| m.indices[t + k]);
                    let surface = i.map(|i| {
                        let i = i as usize * 2;
                        [f64::from(m.uvs[i]), f64::from(m.uvs[i + 1])]
                    });
                    let positions = i.map(|i| at(&m.positions, i));
                    let normals = i.map(|i| at(&m.normals, i));
                    let Some(c) = corners(positions, normals, surface) else {
                        continue;
                    };
                    if textured {
                        baked.clear();
                        texture_bake::texture(mapping, c, &mut baked);
                        for b in &baked {
                            groups[*slot].1.triangle(&b.corners, Some(b.uv), 0.0);
                        }
                    } else {
                        groups[*slot].1.triangle(&c, None, 0.0);
                    }
                    for w in &on_face {
                        baked.clear();
                        let (d, _, k, _) = wanted[*w];
                        texture_bake::decal(&d.decal.mapping, c, &mut baked);
                        for b in &baked {
                            let lift = step * (k + 1) as f64;
                            let g = &mut groups[first_decal + w].1;
                            g.triangle(&b.corners, Some(b.uv), lift);
                            if sheet {
                                // It shows from behind as well.
                                let ([a, b, c], [p, q, r]) = (b.corners, b.uv);
                                let back = [a, c, b].map(|k| Corner {
                                    normal: -k.normal,
                                    ..k
                                });
                                g.triangle(&back, Some([p, r, q]), lift);
                            }
                        }
                    }
                }
            }
            for (w, g) in groups[first_decal..].iter().enumerate() {
                wanted[w].3 += g.1.out.triangles.len();
            }
            let label = match n.checked_sub(state.bodies.len()) {
                Some(n) => views::surface_name(doc, state, n),
                None => views::body_name(doc, state, n),
            };
            out.extend(self.mesh(label, groups, sheet));
        }
        for (i, m) in state.meshes.iter().enumerate() {
            progress::check().map_err(fail)?;
            let (a, colors) = match (over, look.mesh(&m.id)) {
                (Some((a, _)), _) => (a.clone(), None),
                (None, Some(a)) => (a.clone(), None),
                (None, None) => (Appearance::default(), m.mesh.colors.as_deref()),
            };
            // Colours at the corners multiply the material's.
            let a = match colors {
                Some(_) => Appearance {
                    name: "Vertex colours".into(),
                    color: [1.0; 3],
                    ..a
                },
                None => a,
            };
            let material = match over {
                Some((_, stored)) => self.material(&a, true, stored),
                None => self.material(&a, true, &own),
            };
            let p = self.mesh_body(&m.mesh, material, &a, colors);
            let group = Corners {
                out: p,
                ..Default::default()
            };
            out.extend(self.mesh(
                views::mesh_name(doc, state, i),
                vec![(material, group)],
                false,
            ));
        }
        for (d, _, _, triangles) in wanted {
            if triangles == 0 {
                let reason = format!("no part of it is on its faces ({name})");
                self.skip("decal", &d.decal.name, reason);
            } else {
                self.decals += 1;
            }
        }
        Ok(out)
    }

    /// A graphics mesh body, whose facets are flat as in the viewport.
    fn mesh_body(
        &self,
        mesh: &TriMesh,
        material: usize,
        a: &Appearance,
        colors: Option<&[[u8; 3]]>,
    ) -> Primitive {
        let m = &self.scene.materials[material];
        let mut mapping = a.mapping.clone();
        if mapping.kind == MappingKind::Surface {
            // Scans have no surface to lay a texture along.
            mapping.kind = MappingKind::Box;
        }
        if m.texture.is_none() && m.normal.is_none() {
            let flat = |t: &[u32; 3]| {
                let [a, b, c] = t.map(|i| mesh.positions[i as usize]);
                (b - a).cross(c - a).length() > 0.0
            };
            return Primitive {
                positions: mesh
                    .positions
                    .iter()
                    .map(|p| p.as_vec3().to_array())
                    .collect(),
                colors: colors.map(<[_]>::to_vec).unwrap_or_default(),
                triangles: mesh.triangles.iter().copied().filter(flat).collect(),
                ..Default::default()
            };
        }
        let mut out = Corners::default();
        let mut baked = Vec::new();
        for t in 0..mesh.triangles.len() {
            let n = mesh.normal(t);
            if let Some(c) = corners(mesh.corners(t), [n; 3], [[0.0; 2]; 3]) {
                texture_bake::texture(&mapping, c, &mut baked);
            }
        }
        for b in &baked {
            out.triangle(&b.corners, Some(b.uv), 0.0);
        }
        out.out
    }

    /// Add a mesh of the groups that have triangles.
    fn mesh(&mut self, name: String, groups: Vec<(usize, Corners)>, sheet: bool) -> Option<usize> {
        let primitives: Vec<Primitive> = groups
            .into_iter()
            .filter(|(_, g)| !g.out.triangles.is_empty())
            .map(|(material, g)| Primitive { material, ..g.out })
            .collect();
        if primitives.is_empty() {
            return None;
        }
        self.scene.meshes.push(Mesh {
            name,
            primitives,
            sheet,
        });
        Some(self.scene.meshes.len() - 1)
    }

    fn node(&mut self, node: Node, parent: Option<usize>) -> usize {
        self.scene.nodes.push(node);
        let i = self.scene.nodes.len() - 1;
        match parent {
            Some(p) => self.scene.nodes[p].children.push(i),
            None => self.scene.roots.push(i),
        }
        i
    }

    /// A node showing a part's meshes: one node, or one per body under it.
    fn part_node(&mut self, name: &str, at: &Pose, meshes: &[usize], parent: Option<usize>) {
        let node = Node {
            name: name.into(),
            translation: at.translation,
            rotation: at.rotation,
            ..Default::default()
        };
        if let [mesh] = meshes {
            let mesh = Some(*mesh);
            self.node(Node { mesh, ..node }, parent);
            return;
        }
        let top = self.node(node, parent);
        for m in meshes {
            let child = Node {
                name: self.scene.meshes[*m].name.clone(),
                mesh: Some(*m),
                ..Default::default()
            };
            self.node(child, Some(top));
        }
    }

    fn cameras(&mut self, cameras: &[display::Camera]) {
        for c in cameras {
            if self.takes.cameras {
                self.scene.cameras.push(camera(c));
            } else {
                self.skip("camera", &c.name, "the format has no cameras");
            }
        }
    }

    fn done(self) -> Result<Export, RpcError> {
        if self.scene.meshes.is_empty() {
            return Err(fail("there's nothing to export"));
        }
        Ok(Export {
            scene: self.scene,
            decals: self.decals,
            skipped: self.skipped,
        })
    }
}

fn camera(c: &display::Camera) -> Camera {
    let p = &c.pose;
    let position = DVec3::from_array(p.position);
    let away = position - DVec3::from_array(p.target);
    let back = away.normalize_or(DVec3::Z);
    let right = DVec3::from_array(p.up).cross(back).normalize_or(DVec3::X);
    let basis = DMat3::from_cols(right, back.cross(right), back);
    Camera {
        name: c.name.clone(),
        position,
        // The camera turns about its line of sight, which runs along -back.
        rotation: DQuat::from_axis_angle(back, -c.roll) * DQuat::from_mat3(&basis),
        distance: away.length(),
        lens: match (p.fov, p.height) {
            (Some(fov), _) => Lens::Perspective(fov),
            (None, Some(height)) => Lens::Orthographic(height),
            // As the viewport's perspective views start.
            (None, None) => Lens::Perspective(30f64.to_radians()),
        },
    }
}

/// An image's file, unchanged, and its name.
fn file(t: &TextureRef, map: TextureMap, stored: Stored) -> Result<(String, Arc<[u8]>), String> {
    match t {
        TextureRef::Builtin { name } => {
            let file = textures::png(name, map).ok_or("the texture is unknown")?;
            Ok((name.clone(), file))
        }
        TextureRef::Stored { id } => {
            let t = stored(id).ok_or("the image is missing")?;
            Ok((t.name.clone(), image::base64_bytes(&t.data)?.into()))
        }
    }
}

/// An image as it goes into the file.
fn pixels(t: &TextureRef, how: &Use, stored: Stored) -> Result<Image, String> {
    let map = match how {
        Use::Normal => TextureMap::Normal,
        Use::Bump => TextureMap::Bump,
        _ => TextureMap::Color,
    };
    let (mut name, data) = file(t, map, stored)?;
    let png = |name: String, data: Vec<u8>| Image {
        name,
        mime: "image/png",
        data: data.into(),
    };
    let decoded = image::decode(&data)?;
    let (width, height) = (decoded.width, decoded.height);
    let jpeg = matches!(decoded.pixels, Pixels::Jpeg { .. });
    match (how, decoded.pixels) {
        (Use::Bump, Pixels::Jpeg { .. }) => {
            Err("its bump map is a JPEG image, which can't be turned into normals; use PNG".into())
        }
        (Use::Bump, Pixels::Rgb { rgb, .. }) => {
            let heights: Vec<f64> = rgb
                .chunks_exact(3)
                .map(|p| p.iter().map(|v| f64::from(*v)).sum::<f64>() / 765.0)
                .collect();
            let normals = textures::normals(width as usize, height as usize, &heights, RELIEF);
            Ok(png(
                format!("{name} normals"),
                of_model::png::encode(width, height, 3, &normals),
            ))
        }
        (Use::Decal(DecalMask::Color { .. }), Pixels::Jpeg { .. }) => {
            Err("its image is a JPEG, which can't be given a colour mask; use PNG".into())
        }
        (Use::Decal(DecalMask::Color { color, tolerance }), Pixels::Rgb { rgb, .. }) => {
            let rgba: Vec<u8> = rgb
                .chunks_exact(3)
                .flat_map(|p| {
                    // As a fraction of the way from black to white.
                    let d: f64 = (0..3)
                        .map(|k| (f64::from(p[k]) / 255.0 - color[k]).powi(2))
                        .sum();
                    let clear = (d / 3.0).sqrt() <= *tolerance + 1e-9;
                    // The image's own alpha doesn't count.
                    [p[0], p[1], p[2], if clear { 0 } else { 255 }]
                })
                .collect();
            name.push_str(" masked");
            Ok(png(name, of_model::png::encode(width, height, 4, &rgba)))
        }
        (
            Use::Color | Use::Decal(DecalMask::None),
            Pixels::Rgb {
                rgb,
                alpha: Some(_),
            },
        ) => {
            name.push_str(" opaque");
            Ok(png(name, of_model::png::encode(width, height, 3, &rgb)))
        }
        _ => {
            if *how == Use::Normal {
                name.push_str(" normals");
            }
            Ok(Image {
                name,
                mime: if jpeg { "image/jpeg" } else { "image/png" },
                data,
            })
        }
    }
}

/// A texture's average colour; `None` when it can't be read.
fn average(t: &TextureRef, stored: Stored) -> Option<[f64; 3]> {
    let (_, data) = file(t, TextureMap::Color, stored).ok()?;
    let Pixels::Rgb { rgb, .. } = image::decode(&data).ok()?.pixels else {
        return None;
    };
    // Mixed as light, near enough.
    let mut sum = [0.0; 3];
    for p in rgb.chunks_exact(3) {
        for k in 0..3 {
            sum[k] += (f64::from(p[k]) / 255.0).powf(2.2);
        }
    }
    let n = (rgb.len() / 3).max(1) as f64;
    Some(sum.map(|s| (s / n).powf(1.0 / 2.2)))
}

/// A part as a scene.
pub fn part(
    model: &Model,
    path: &Path,
    format: ExportFormat,
    tolerance: (f64, f64),
) -> Result<Export, RpcError> {
    let mut b = Builder::new(path, format, tolerance)?;
    let name = b.scene.name.clone();
    let meshes = b.part(&name, &model.doc, model.state(), None)?;
    b.part_node(&name, &Pose::IDENTITY, &meshes, None);
    b.cameras(&model.doc.display.cameras);
    b.done()
}

/// An assembly as a scene with a node per component, nested like its
/// subassemblies. Instances that look the same share their meshes.
pub fn assembly(
    asm: &mut Assembly,
    path: &Path,
    format: ExportFormat,
    tolerance: (f64, f64),
) -> Result<Export, RpcError> {
    let mut b = Builder::new(path, format, tolerance)?;
    let instances = asm.instances();
    let overrides = of_assembly::appearance::overrides(&asm.doc, &instances);
    // Images are named by their content, so it doesn't matter whose it is.
    let stored = |id: &str| {
        asm.doc.textures.get(id).cloned().or_else(|| {
            instances.iter().find_map(|i| match &i.loaded {
                Loaded::Assembly(a) => a.doc.textures.get(id).cloned(),
                _ => None,
            })
        })
    };
    type Shown = (PathBuf, Option<u32>, Option<Appearance>);
    let mut parts: Vec<(Shown, Vec<usize>)> = Vec::new();
    let mut nodes: HashMap<Vec<String>, (usize, DAffine3)> = HashMap::new();
    for i in &instances {
        let parent = match i.key.len() {
            1 => None,
            n => match nodes.get(&i.key[..n - 1]) {
                Some(p) => Some(*p),
                // Under a component that is missing.
                None => continue,
            },
        };
        let within = parent.map_or(DAffine3::IDENTITY, |(_, at)| at.inverse());
        let at = Pose::from_affine(&(within * i.pose.affine()));
        let parent = parent.map(|p| p.0);
        match &i.loaded {
            Loaded::Part(p) => {
                let over = overrides.get(&i.key);
                let shown = (
                    of_assembly::cache::canonical(&i.file),
                    i.configuration,
                    over.cloned(),
                );
                let meshes = match parts.iter().find(|(s, _)| *s == shown) {
                    Some((_, m)) => m.clone(),
                    None => {
                        let over = over.map(|a| (a, &stored as Stored));
                        let m = b.part(&p.stem(), p.doc(), p.state(), over)?;
                        parts.push((shown, m.clone()));
                        m
                    }
                };
                b.part_node(&i.name, &at, &meshes, parent);
            }
            Loaded::Assembly(_) => {
                let node = Node {
                    name: i.name.clone(),
                    translation: at.translation,
                    rotation: at.rotation,
                    ..Default::default()
                };
                let n = b.node(node, parent);
                nodes.insert(i.key.clone(), (n, i.pose.affine()));
            }
            Loaded::Missing(e) => b.skip("component", &i.name, e.clone()),
        }
    }
    b.cameras(&asm.doc.display.cameras);
    b.done()
}

#[cfg(test)]
mod tests;
