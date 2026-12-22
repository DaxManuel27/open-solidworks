//! Section views against the open model: `display.section.planes` resolves
//! the cut to world planes for clipping, and `display.section.geometry` also
//! makes the cut faces, with a mesh to draw and pick and their area
//! properties. Neither changes the document or rebuilds.

use of_assembly::CompRef;
use of_assembly::geometry::Geo;
use of_model::display::{SectionPlane, SectionView};
use of_model::evaluate::{Frame, planar_properties};
use of_model::geom::{Kind, Plane, Shape};
use of_model::section_view::{self, CutPlane, SectionError, Source};
use of_model::{Ref, State};
use of_protocol::{ErrorCode, MeshPayload, RpcError, b64_f32, b64_u32};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};

use super::args;
use crate::asm::AsmSession;
use crate::evaluate::section_json;
use crate::session::Session;
use crate::views;

type R = Result<Value, RpcError>;

const PLANES: &str = "display.section.planes";
const GEOMETRY: &str = "display.section.geometry";

#[derive(Deserialize, JsonSchema)]
pub struct SectionPlanes {
    /// The section to resolve; the document's section view when omitted.
    #[serde(default)]
    pub section: Option<SectionView>,
}

#[derive(Deserialize, JsonSchema)]
pub struct SectionGeometry {
    /// The section to cut; the document's section view when omitted.
    #[serde(default)]
    pub section: Option<SectionView>,
    /// Coordinate system for the centroids and in-plane axes; the world when
    /// omitted.
    #[serde(default)]
    pub frame: Option<Ref>,
}

fn refused(e: SectionError) -> RpcError {
    match e {
        SectionError::Missing(m) => RpcError::coded(ErrorCode::UnknownRef, m),
        SectionError::NotPlanar(m) => RpcError::params(m),
        SectionError::UnknownBody(m) => RpcError::coded(ErrorCode::UnknownBody, m),
    }
}

/// The section asked for: the one given, checked, or the document's.
fn chosen(
    given: Option<SectionView>,
    stored: &Option<SectionView>,
) -> Result<SectionView, RpcError> {
    let s = given.or_else(|| stored.clone()).ok_or_else(|| {
        RpcError::params("there is no section view; pass `section` or set one first")
    })?;
    s.validate().map_err(RpcError::params)?;
    Ok(s)
}

fn plane_json(p: &CutPlane) -> Value {
    let (source, index) = match p.source {
        Source::Plane(i) => ("plane", i),
        Source::Zone(i) => ("zone", i),
    };
    json!({
        "source": source,
        "index": index,
        "origin": p.plane.origin.to_array(),
        "x_dir": p.plane.x_dir.to_array(),
        "normal": p.plane.normal.to_array(),
        "clip": p.clip(),
    })
}

fn planes_json(planes: &[CutPlane]) -> Value {
    json!({ "planes": planes.iter().map(plane_json).collect::<Vec<_>>() })
}

/// Cut faces' meshes joined into one, a mesh face per cut face.
#[derive(Default)]
struct Caps {
    positions: Vec<f32>,
    normals: Vec<f32>,
    indices: Vec<u32>,
    face_ranges: Vec<u32>,
    edge_points: Vec<f32>,
    edge_ranges: Vec<u32>,
    vertices: Vec<f32>,
    uvs: Vec<f32>,
}

impl Caps {
    fn add(&mut self, face: &Shape, plane: &Plane, linear: f64) -> Result<(), String> {
        let mut m = face.mesh(linear, views::ANGULAR).map_err(|e| e.0)?;
        // Caps face the hidden side, where the viewer is.
        let n = plane.normal.as_vec3().to_array();
        let at = |i: u32| {
            let i = i as usize * 3;
            [0, 1, 2].map(|k| m.positions[i + k] as f64)
        };
        let mut wound = 0.0;
        for t in m.indices.chunks_exact(3) {
            let [a, b, c] = [at(t[0]), at(t[1]), at(t[2])].map(of_model::geom::DVec3::from);
            wound += (b - a).cross(c - a).dot(plane.normal);
        }
        if wound < 0.0 {
            for t in m.indices.chunks_exact_mut(3) {
                t.swap(1, 2);
            }
        }
        if self.face_ranges.is_empty() {
            self.face_ranges.push(0);
            self.edge_ranges.push(0);
        }
        let base = (self.positions.len() / 3) as u32;
        self.normals
            .extend((0..m.positions.len() / 3).flat_map(|_| n));
        self.positions.extend(&m.positions);
        self.uvs.extend(&m.uvs);
        self.indices.extend(m.indices.iter().map(|i| base + i));
        self.face_ranges.push((self.indices.len() / 3) as u32);
        let points = (self.edge_points.len() / 3) as u32;
        self.edge_points.extend(&m.edge_points);
        self.edge_ranges
            .extend(m.edge_start.iter().skip(1).map(|e| points + e));
        for v in 0..face.count(Kind::Vertex) {
            let p = face.vertex_point(v).map_err(|e| e.0)?;
            self.vertices.extend(p.as_vec3().to_array());
        }
        Ok(())
    }

    fn payload(self) -> Option<MeshPayload> {
        if self.face_ranges.is_empty() {
            return None;
        }
        let edges = self.edge_ranges.len() - 1;
        Some(MeshPayload {
            positions: b64_f32(&self.positions),
            normals: b64_f32(&self.normals),
            indices: b64_u32(&self.indices),
            face_count: (self.face_ranges.len() - 1) as u32,
            face_ranges: b64_u32(&self.face_ranges),
            edge_points: b64_f32(&self.edge_points),
            edge_ranges: b64_u32(&self.edge_ranges),
            edge_flags: b64_u32(&vec![0; edges]),
            vertices: b64_f32(&self.vertices),
            uvs: b64_f32(&self.uvs),
            edge_count: edges as u32,
        })
    }
}

/// A solid to cut, in world coordinates, and what results call it.
struct Solid {
    owner: Value,
    shape: Shape,
    /// Chord deviation its model is drawn with, so outlines line up.
    linear: f64,
}

/// `owner` with more fields.
fn with(owner: &Value, more: Value) -> Value {
    let mut v = owner.clone();
    if let (Value::Object(o), Value::Object(m)) = (&mut v, more) {
        o.extend(m);
    }
    v
}

fn cut_all(
    solids: &[Solid],
    planes: &[CutPlane],
    frame: &Frame,
    mut uncapped: Vec<Value>,
) -> Result<Value, String> {
    let mut caps = Caps::default();
    let mut faces: Vec<Value> = Vec::new();
    let mut by_plane: Vec<Vec<Shape>> = vec![Vec::new(); planes.len()];
    for s in solids {
        let cut = match section_view::cut(&s.shape, planes) {
            Ok(c) => c,
            // One bad body doesn't take the others' caps away.
            Err(e) => {
                let reason = format!("the kernel could not cut it: {e}");
                uncapped.push(with(&s.owner, json!({ "reason": reason })));
                continue;
            }
        };
        for f in cut {
            let plane = &planes[f.plane].plane;
            let p = planar_properties(&f.shape, plane, frame)?;
            caps.add(&f.shape, plane, s.linear)?;
            let perimeter: f64 = (0..f.shape.count(Kind::Edge))
                .filter_map(|e| f.shape.edge_info(e).ok())
                .map(|e| e.length)
                .sum();
            let mut v = with(&s.owner, section_json(&p));
            v["plane"] = json!(f.plane);
            v["perimeter"] = json!(perimeter);
            faces.push(v);
            by_plane[f.plane].push(f.shape);
        }
    }
    let mut out = planes_json(planes);
    for (i, shapes) in by_plane.iter().enumerate() {
        out["planes"][i]["properties"] = if shapes.is_empty() {
            Value::Null
        } else {
            let all = Shape::compound(shapes);
            section_json(&planar_properties(&all, &planes[i].plane, frame)?)
        };
    }
    out["faces"] = json!(faces);
    out["mesh"] = json!(caps.payload());
    out["uncapped"] = json!(uncapped);
    Ok(out)
}

/// The section an edit's parameters set, if any.
pub(super) fn in_params(params: &Value) -> Option<SectionView> {
    // A malformed one is refused when the edit itself is read.
    serde_json::from_value(params.get("section")?.clone()).ok()
}

/// A part's planes, refusing what only assemblies have.
fn part_planes(state: &State, s: &SectionView) -> Result<Vec<CutPlane>, RpcError> {
    if !s.exclude_components.is_empty() || s.planes.iter().any(|p| !p.component.is_empty()) {
        return Err(RpcError::params(
            "a part has no components; use `exclude` for bodies and leave out `component` and `exclude_components`",
        ));
    }
    section_view::part_planes(state, s).map_err(refused)
}

impl Session {
    /// Refuse a section that names something the part doesn't have.
    pub(super) fn check_section(&mut self, s: &SectionView) -> Result<(), RpcError> {
        part_planes(&self.visible(), s).map(drop)
    }

    /// The `display.section.*` methods that read, or `None`.
    pub(super) fn section_request(&mut self, method: &str, params: &Value) -> Option<R> {
        match method {
            PLANES => Some(self.section_planes(params.clone())),
            GEOMETRY => Some(self.section_geometry(params.clone())),
            _ => None,
        }
    }

    fn section_planes(&mut self, params: Value) -> R {
        let p: SectionPlanes = args(params)?;
        let s = chosen(p.section, &self.model().doc.display.section)?;
        Ok(planes_json(&part_planes(&self.visible(), &s)?))
    }

    fn section_geometry(&mut self, params: Value) -> R {
        let p: SectionGeometry = args(params)?;
        let s = chosen(p.section, &self.model().doc.display.section)?;
        let state = self.visible();
        let planes = part_planes(&state, &s)?;
        let frame = Frame::of(&state, p.frame.as_ref())
            .map_err(|e| RpcError::coded(ErrorCode::UnknownRef, e))?;
        let doc = &self.model().doc;
        let shown = |id: &of_model::BodyId| {
            !s.exclude.contains(id) && !doc.body_display.get(id).is_some_and(|d| d.hidden)
        };
        let linear = state
            .everything()
            .map_or(0.1, |b| views::deflection(&b.shape));
        let solids: Vec<Solid> = state
            .bodies
            .iter()
            .filter(|b| shown(&b.id))
            .map(|b| Solid {
                owner: json!({ "body": b.id }),
                shape: b.geometry.shape.clone(),
                linear,
            })
            .collect();
        let surfaces = state.surfaces.iter().filter_map(|b| {
            Some((
                &b.id,
                b.geometry.shape.bbox()?,
                "surface bodies have no inside to cap",
            ))
        });
        let meshes = state.meshes.iter().map(|m| {
            let b = m.mesh.bounds();
            let bounds = of_model::geom::BBox {
                min: b.min,
                max: b.max,
            };
            (&m.id, bounds, "mesh bodies are cut by graphics only")
        });
        let uncapped = surfaces
            .chain(meshes)
            .filter(|(id, bounds, _)| shown(id) && section_view::crosses(&planes, bounds))
            .map(|(id, _, reason)| json!({ "body": id, "reason": reason }))
            .collect();
        cut_all(&solids, &planes, &frame, uncapped).map_err(RpcError::failed)
    }
}

impl AsmSession {
    /// Refuse a section that names something the assembly doesn't have.
    pub(super) fn check_section(&mut self, s: &SectionView) -> Result<(), RpcError> {
        self.world_planes(s).map(drop)
    }

    /// The `display.section.*` methods that read, or `None`.
    pub(super) fn section_request(&mut self, method: &str, params: &Value) -> Option<R> {
        match method {
            PLANES => Some(self.section_planes(params.clone())),
            GEOMETRY => Some(self.section_geometry(params.clone())),
            _ => None,
        }
    }

    /// The section's planes where the components are drawn, exploded or not.
    fn world_planes(&mut self, s: &SectionView) -> Result<Vec<CutPlane>, RpcError> {
        if !s.exclude.is_empty() {
            return Err(RpcError::params(
                "`exclude` lists a part's bodies; list components in `exclude_components` in an assembly",
            ));
        }
        let instances = self.asm.instances();
        for c in &s.exclude_components {
            // A suppressed component is still in the document.
            let suppressed = c
                .first()
                .and_then(|k| self.asm.doc.component(k))
                .is_some_and(|c| self.asm.doc.is_suppressed(c));
            if !suppressed && !instances.iter().any(|i| i.key == *c) {
                return Err(RpcError::coded(
                    ErrorCode::UnknownRef,
                    format!(
                        "the section excludes component {}, which isn't in the assembly; leave it out of `exclude_components`",
                        c.join("/")
                    ),
                ));
            }
        }
        section_view::planes(s, |p, r| self.component_plane(p, r)).map_err(refused)
    }

    fn component_plane(&mut self, p: &SectionPlane, r: &Ref) -> Result<Plane, SectionError> {
        if p.component.is_empty() {
            return section_view::base_plane(self.asm.reference_state(), r);
        }
        let geo = self
            .asm
            .world_geometry(&CompRef {
                component: p.component.clone(),
                entity: r.clone(),
            })
            .map_err(SectionError::Missing)?;
        let geo = match (
            self.asm.world_pose(&p.component),
            self.shown_poses().get(&p.component).copied(),
        ) {
            (Some(at), Some(shown)) if at != shown => geo.transformed(&shown.then(&at.inverse())),
            _ => geo,
        };
        match geo {
            Geo::Plane {
                normal, x, center, ..
            } => Ok(Plane::new(center, x, normal)),
            other => Err(SectionError::NotPlanar(format!(
                "the reference is a {}, not a plane",
                other.name()
            ))),
        }
    }

    fn section_planes(&mut self, params: Value) -> R {
        let p: SectionPlanes = args(params)?;
        let s = chosen(p.section, &self.asm.doc.display.section)?;
        Ok(planes_json(&self.world_planes(&s)?))
    }

    fn section_geometry(&mut self, params: Value) -> R {
        let p: SectionGeometry = args(params)?;
        let s = chosen(p.section, &self.asm.doc.display.section)?;
        let planes = self.world_planes(&s)?;
        let frame = Frame::of(self.asm.reference_state(), p.frame.as_ref())
            .map_err(|e| RpcError::coded(ErrorCode::UnknownRef, e))?;
        let poses = self.shown_poses();
        let mut solids = Vec::new();
        for i in self.asm.instances() {
            let skip = i.hidden || s.exclude_components.iter().any(|c| i.key.starts_with(c));
            let Some(part) = i.part().filter(|_| !skip) else {
                continue;
            };
            let Some(whole) = part.shape() else {
                continue;
            };
            let linear = views::deflection(whole);
            let pose = poses.get(&i.key).copied().unwrap_or(i.pose).affine();
            for b in &part.state().bodies {
                solids.push(Solid {
                    owner: json!({ "component": i.key, "body": b.id }),
                    shape: b
                        .geometry
                        .shape
                        .located(&pose)
                        .map_err(|e| RpcError::failed(e.0))?,
                    linear,
                });
            }
        }
        cut_all(&solids, &planes, &frame, Vec::new()).map_err(RpcError::failed)
    }
}
