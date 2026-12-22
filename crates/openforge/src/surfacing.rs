//! Phase 6 queries and commands: draft, undercut, deviation, projected area
//! and body comparison; saving bodies as parts; mirrored parts.

use std::path::{Path, PathBuf};

use of_model::body_tools::{InsertPart, InsertTransfer};
use of_model::geom::{DVec3, Kind, Shape, SurfaceKind};
use of_model::quality::{self, CurvatureKind, ThicknessMethod, ThicknessMode};
use of_model::{BodyId, Document, FeatureKind, Model, Ref, State};
use of_protocol::{b64_f32, b64_u32};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};

/// What to analyse.
#[derive(Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Analysis {
    /// Draft of every solid face against a pull direction (plane, face or edge).
    Draft {
        pull: Ref,
        #[serde(default)]
        reverse: bool,
        /// Required draft, radians.
        angle: f64,
    },
    /// Faces a mould opening along the pull direction would trap.
    Undercut {
        pull: Ref,
        #[serde(default)]
        reverse: bool,
    },
    /// Distances from a mesh body's vertices to a solid or surface body (or
    /// all of them).
    Deviation {
        mesh: BodyId,
        #[serde(default)]
        body: Option<BodyId>,
        /// Report the share of vertices within each distance, mm.
        #[serde(default)]
        limits: Vec<f64>,
    },
    /// Area of faces seen along a plane's normal; with `hidden`, overlaps
    /// count twice.
    ProjectedArea {
        faces: Vec<Ref>,
        plane: Ref,
        #[serde(default)]
        hidden: bool,
    },
    /// Which faces two bodies share, which changed, and how their volumes
    /// differ.
    Compare { a: BodyId, b: BodyId },
    /// Exact curvature at every vertex of a fine tessellation: 1/mm, or
    /// 1/mm² for Gaussian. Convex is positive.
    Curvature {
        #[serde(default = "mean_curvature")]
        kind: CurvatureKind,
        /// 0 display quality to 1 about ten times finer.
        #[serde(default = "default_precision")]
        precision: f64,
    },
    /// The tessellation zebra stripes are drawn on.
    Zebra {
        #[serde(default = "default_precision")]
        precision: f64,
    },
    /// Wall thickness at every vertex, with the regions thinner (or
    /// thicker) than `target` mm.
    Thickness {
        #[serde(default)]
        method: ThicknessMethod,
        target: f64,
        #[serde(default)]
        mode: ThicknessMode,
        #[serde(default = "default_precision")]
        precision: f64,
        /// Sphere method: let sharp convex edges read zero.
        #[serde(default)]
        corners_zero: bool,
    },
    /// The angle between faces along edges; every edge shared by two faces
    /// when `edges` is empty.
    EdgeDeviation {
        #[serde(default)]
        edges: Vec<Ref>,
        #[serde(default = "default_samples")]
        samples: u32,
    },
    /// Curvature combs on model edges or sketch entities: teeth `scale` mm
    /// long per 1/mm of curvature.
    CurvatureCombs {
        #[serde(default)]
        edges: Vec<Ref>,
        /// A sketch whose curves get combs, all of them when `entities` is
        /// empty.
        #[serde(default)]
        sketch: Option<of_model::FeatureId>,
        #[serde(default)]
        entities: Vec<u32>,
        #[serde(default = "default_density")]
        density: u32,
        #[serde(default = "default_scale")]
        scale: f64,
    },
    /// Faces whose mirror image in a plane is (or isn't) on the model.
    Symmetry {
        plane: Ref,
        /// mm.
        #[serde(default = "default_tolerance")]
        tolerance: f64,
    },
    /// Draft angle at every vertex against a pull direction, radians.
    DraftField {
        pull: Ref,
        #[serde(default)]
        reverse: bool,
        #[serde(default = "default_precision")]
        precision: f64,
    },
}

fn mean_curvature() -> CurvatureKind {
    CurvatureKind::Mean
}
fn default_precision() -> f64 {
    0.3
}
fn default_samples() -> u32 {
    24
}
fn default_density() -> u32 {
    40
}
fn default_scale() -> f64 {
    50.0
}
fn default_tolerance() -> f64 {
    0.01
}

#[derive(Deserialize, JsonSchema)]
pub struct AnalysisParams {
    pub analysis: Analysis,
}

fn round(v: f64) -> f64 {
    (v * 1e6).round() / 1e6
}

fn pull_of(state: &State, pull: &Ref, reverse: bool) -> Result<DVec3, String> {
    let d = of_model::resolve(state, pull)?.direction()?.normalize();
    Ok(if reverse { -d } else { d })
}

pub fn analysis(model: &Model, p: &AnalysisParams) -> Result<Value, String> {
    let state = model.state();
    let face_ref = |i: u32| state.ref_for(Kind::Face, i);
    match &p.analysis {
        Analysis::Draft {
            pull,
            reverse,
            angle,
        } => {
            let faces = of_model::analysis::draft(state, pull_of(state, pull, *reverse)?, *angle)?;
            let mut counts = std::collections::BTreeMap::<String, usize>::new();
            let list: Vec<Value> = faces
                .iter()
                .map(|f| {
                    let class = serde_json::to_value(f.class).unwrap();
                    *counts
                        .entry(class.as_str().unwrap().to_string())
                        .or_default() += 1;
                    json!({ "face": f.face, "ref": face_ref(f.face), "class": class,
                            "min": round(f.min), "max": round(f.max), "steep": f.steep })
                })
                .collect();
            Ok(json!({ "faces": list, "counts": counts }))
        }
        Analysis::Undercut { pull, reverse } => {
            let faces = of_model::analysis::undercut(state, pull_of(state, pull, *reverse)?)?;
            let list: Vec<Value> = faces
                .iter()
                .map(|f| json!({ "face": f.face, "ref": face_ref(f.face), "class": f.class }))
                .collect();
            Ok(json!({ "faces": list }))
        }
        Analysis::Deviation { mesh, body, limits } => {
            let m = &state.mesh(mesh)?.mesh;
            let shape = match body {
                Some(id) => state.any_body(id)?.0.geometry.shape.clone(),
                None => state
                    .everything()
                    .map(|b| b.shape.clone())
                    .ok_or("there's no body to measure against")?,
            };
            let d = of_model::analysis::deviation(m, &shape, limits)?;
            Ok(json!({
                "mean": round(d.mean), "rms": round(d.rms), "max": round(d.max),
                "within": d.within.iter().map(|(l, f)| json!({ "distance": l, "fraction": round(*f) })).collect::<Vec<_>>(),
                "distances": d.distances.iter().map(|v| round(*v)).collect::<Vec<_>>(),
            }))
        }
        Analysis::ProjectedArea {
            faces,
            plane,
            hidden,
        } => {
            let normal = of_model::resolve(state, plane)?.plane()?.normal;
            let indices = faces
                .iter()
                .map(|r| match state.any_index_of(r)? {
                    (Kind::Face, i) => Ok(i),
                    _ => Err("select faces".to_string()),
                })
                .collect::<Result<Vec<_>, String>>()?;
            let (area, error) =
                of_model::analysis::projected_area(state, &indices, normal, *hidden)?;
            Ok(json!({ "area": round(area), "error": round(error) }))
        }
        Analysis::Compare { a, b } => compare(state, a, b),
        Analysis::Curvature { kind, precision } => {
            let f = quality::curvature(whole(state)?, *kind, *precision)?;
            Ok(json!({ "field": field_json(&f) }))
        }
        Analysis::Zebra { precision } => {
            let m = quality::field_mesh(whole(state)?, *precision)?;
            Ok(json!({ "mesh": mesh_json(&m) }))
        }
        Analysis::Thickness {
            method,
            target,
            mode,
            precision,
            corners_zero,
        } => {
            let t = quality::thickness(
                whole(state)?,
                *method,
                *target,
                *mode,
                *precision,
                *corners_zero,
            )?;
            let regions: Vec<Value> = t
                .regions
                .iter()
                .map(|r| {
                    json!({
                        "faces": r.faces.iter().map(|f| face_ref(*f)).collect::<Vec<_>>(),
                        "area": round(r.area), "volume": round(r.volume),
                        "min": round(r.min), "max": round(r.max),
                    })
                })
                .collect();
            Ok(json!({ "field": field_json(&t.field), "regions": regions, "accuracy": t.accuracy }))
        }
        Analysis::EdgeDeviation { edges, samples } => {
            let shape = whole(state)?;
            let indices = if edges.is_empty() {
                quality::shared_edges(shape)
            } else {
                edges
                    .iter()
                    .map(|r| match state.any_index_of(r)? {
                        (Kind::Edge, i) => Ok(i),
                        _ => Err("select edges".to_string()),
                    })
                    .collect::<Result<Vec<_>, String>>()?
            };
            let list = quality::edge_deviation(shape, &indices, *samples)?;
            let worst = list.iter().map(|d| d.max).fold(0.0, f64::max);
            Ok(json!({
                "max": round(worst),
                "edges": list.iter().map(|d| json!({
                    "edge": d.edge, "ref": state.ref_for(Kind::Edge, d.edge),
                    "max": round(d.max), "min": round(d.min), "mean": round(d.mean),
                    "worst": d.worst, "samples": d.samples,
                })).collect::<Vec<_>>(),
            }))
        }
        Analysis::CurvatureCombs {
            edges,
            sketch,
            entities,
            density,
            scale,
        } => {
            let mut combs = Vec::new();
            if !edges.is_empty() {
                let shape = whole(state)?;
                let indices = edges
                    .iter()
                    .map(|r| match state.any_index_of(r)? {
                        (Kind::Edge, i) => Ok(i),
                        _ => Err("select edges".to_string()),
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                combs.extend(quality::edge_combs(shape, &indices, *density, *scale)?);
            }
            if let Some(id) = sketch {
                let (plane, sk) = state
                    .sketches
                    .get(id)
                    .ok_or_else(|| format!("feature {id} is not a sketch"))?;
                let ids: Vec<u32> = if entities.is_empty() {
                    sk.curve_ids().collect()
                } else {
                    entities.clone()
                };
                for e in ids {
                    let curve = sk.curve(e).map_err(|e| e.to_string())?;
                    let pts: Vec<DVec3> = curve
                        .sample(0.002)
                        .iter()
                        .map(|p| plane.to_world(*p))
                        .collect();
                    combs.push(quality::polyline_comb(&pts, *scale, *density as usize));
                }
            }
            if combs.is_empty() {
                return Err("select edges or a sketch to draw combs on".into());
            }
            Ok(json!({ "combs": combs }))
        }
        Analysis::Symmetry { plane, tolerance } => {
            let plane = of_model::resolve(state, plane)?.plane()?;
            let classes = quality::symmetry(whole(state)?, &plane, *tolerance)?;
            let list: Vec<Value> = classes
                .iter()
                .enumerate()
                .map(|(f, c)| json!({ "face": f, "ref": face_ref(f as u32), "class": c }))
                .collect();
            Ok(json!({ "faces": list }))
        }
        Analysis::DraftField {
            pull,
            reverse,
            precision,
        } => {
            let f =
                quality::draft_field(whole(state)?, pull_of(state, pull, *reverse)?, *precision)?;
            Ok(json!({ "field": field_json(&f) }))
        }
    }
}

/// Every solid and surface body in one shape, as the viewport shows them.
fn whole(state: &State) -> Result<&Shape, String> {
    state
        .everything()
        .map(|b| &b.shape)
        .ok_or_else(|| "there's no body to analyse".to_string())
}

fn mesh_json(m: &quality::FieldMesh) -> Value {
    json!({
        "positions": b64_f32(&m.positions),
        "normals": b64_f32(&m.normals),
        "indices": b64_u32(&m.indices),
        "face_ranges": b64_u32(&m.face_ranges),
    })
}

/// A field for the viewport: its mesh, one value per vertex and the range.
fn field_json(f: &quality::Field) -> Value {
    let mut v = mesh_json(&f.mesh);
    v["values"] = json!(b64_f32(&f.values));
    v["min"] = json!(f.min);
    v["max"] = json!(f.max);
    v
}

/// Faces of `b`'s whole-model indices, with their info.
fn face_list(state: &State, id: &BodyId) -> Result<(Shape, Vec<u32>), String> {
    let (body, _) = state.any_body(id)?;
    let whole = &state.everything().ok_or("there's no body")?.shape;
    let ix = body
        .geometry
        .shape
        .indices_in(whole, Kind::Face)
        .map_err(|e| e.0)?;
    Ok((body.geometry.shape.clone(), ix))
}

fn compare(state: &State, a: &BodyId, b: &BodyId) -> Result<Value, String> {
    let (sa, ia) = face_list(state, a)?;
    let (sb, ib) = face_list(state, b)?;
    let size = Shape::compound([&sa, &sb])
        .bbox()
        .map_or(1.0, |x| x.diagonal());
    let tol = size * 1e-7;
    let class_of = |s: &Shape, other: &Shape, f: u32| -> Result<&'static str, String> {
        let face = s.sub_shape(Kind::Face, f).map_err(|e| e.0)?;
        let info = s.face_info(f).map_err(|e| e.0)?;
        let same = (0..other.count(Kind::Face)).any(|g| {
            other.face_info(g).is_ok_and(|o| {
                o.kind == info.kind
                    && (o.area - info.area).abs() <= 1e-6 * info.area.max(1.0)
                    && (o.centroid - info.centroid).length() <= tol
            })
        });
        if same {
            return Ok("matching");
        }
        let on = other.faces_on(&face, tol).map_err(|e| e.0)?;
        let touching = !on.is_empty()
            || (0..other.count(Kind::Face)).any(|g| {
                other.face_info(g).is_ok_and(|o| {
                    o.kind == info.kind
                        && o.kind == SurfaceKind::Plane
                        && o.normal.cross(info.normal).length() < 1e-9
                        && (o.point - info.point).dot(info.normal).abs() < tol
                })
            });
        Ok(if touching { "modified" } else { "unique" })
    };
    let list = |s: &Shape, other: &Shape, ix: &[u32]| -> Result<Vec<Value>, String> {
        (0..s.count(Kind::Face))
            .map(|f| {
                let g = ix[f as usize];
                Ok(json!({ "face": g, "ref": state.ref_for(Kind::Face, g), "class": class_of(s, other, f)? }))
            })
            .collect()
    };
    let volume = |s: &Shape| s.mass_props().map(|m| m.volume).unwrap_or(0.0);
    let only = |x: &Shape, y: &Shape| {
        x.boolean(of_model::geom::BoolOp::Cut, y)
            .map(|r| volume(&r.shape))
            .unwrap_or(0.0)
    };
    Ok(json!({
        "a": list(&sa, &sb, &ia)?,
        "b": list(&sb, &sa, &ib)?,
        "only_a": round(only(&sa, &sb)),
        "only_b": round(only(&sb, &sa)),
    }))
}

#[derive(Deserialize, JsonSchema)]
pub struct SaveBodies {
    /// The folder the new part files go in, one per body, named after it.
    pub folder: PathBuf,
    pub bodies: Vec<BodyId>,
    /// Also write an assembly of this name placing the new parts.
    #[serde(default)]
    pub assembly: Option<String>,
}

/// A derived part file holding one body of `source`, linked to it.
fn derived(source: &Path, bodies: Vec<BodyId>, mirror: Option<Ref>) -> Document {
    let mut doc = Document::new();
    doc.add(FeatureKind::InsertPart(InsertPart {
        path: source.display().to_string(),
        configuration: None,
        transfer: InsertTransfer::default(),
        bodies,
        mirror,
        translation: [0.0; 3],
        rotation: [0.0; 3],
    }));
    doc
}

/// A file name for a body: its display name, without characters files
/// can't hold.
fn file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " -_.".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let clean = clean.trim().trim_matches('.');
    if clean.is_empty() {
        "body".into()
    } else {
        clean.into()
    }
}

pub fn save_bodies(model: &Model, source: Option<&Path>, p: &SaveBodies) -> Result<Value, String> {
    let source = source.ok_or("save the part first: saved bodies stay linked to its file")?;
    if p.bodies.is_empty() {
        return Err("choose bodies to save".into());
    }
    std::fs::create_dir_all(&p.folder)
        .map_err(|e| format!("can't make {}: {e}", p.folder.display()))?;
    let state = model.state();
    let mut written = Vec::new();
    for id in &p.bodies {
        // The name the tree shows.
        let name = match state.any_body(id)? {
            (_, false) => {
                let i = state.bodies.iter().position(|b| &b.id == id).unwrap();
                crate::views::body_name(&model.doc, state, i)
            }
            (_, true) => {
                let i = state.surfaces.iter().position(|b| &b.id == id).unwrap();
                crate::views::surface_name(&model.doc, state, i)
            }
        };
        let mut path = p.folder.join(format!("{}.ofp", file_name(&name)));
        let mut n = 2;
        while written.contains(&path) {
            path = p.folder.join(format!("{} ({n}).ofp", file_name(&name)));
            n += 1;
        }
        let doc = derived(source, vec![id.clone()], None);
        let check = Model::new(doc.clone());
        if let Some(e) = check.statuses().into_iter().find_map(|s| s.error) {
            return Err(format!("{} can't be saved: {e}", id.0));
        }
        of_model::file::save(&doc, &path)?;
        written.push(path);
    }
    let mut assembly = None;
    if let Some(name) = &p.assembly {
        let path = p
            .folder
            .join(format!("{}.ofa", file_name(name.trim_end_matches(".ofa"))));
        let mut asm = of_assembly::Assembly::default();
        asm.save(&path)?;
        for part in &written {
            asm.insert(part, None, None)?;
        }
        asm.save(&path)?;
        assembly = Some(path);
    }
    Ok(json!({ "parts": written, "assembly": assembly }))
}

#[derive(Deserialize, JsonSchema)]
pub struct MirrorPart {
    /// The new, opposite-hand `.ofp` file.
    pub path: PathBuf,
    /// The plane to mirror in; defaults to the right plane.
    #[serde(default)]
    pub plane: Option<Ref>,
}

pub fn mirror_part(source: Option<&Path>, p: &MirrorPart) -> Result<Value, String> {
    let source = source.ok_or("save the part first: the mirrored part stays linked to its file")?;
    let doc = derived(
        source,
        vec![],
        Some(p.plane.clone().unwrap_or(Ref::RightPlane)),
    );
    let check = Model::new(doc.clone());
    if let Some(e) = check.statuses().into_iter().find_map(|s| s.error) {
        return Err(format!("the mirrored part doesn't build: {e}"));
    }
    of_model::file::save(&doc, &p.path)?;
    Ok(json!({ "path": p.path }))
}
