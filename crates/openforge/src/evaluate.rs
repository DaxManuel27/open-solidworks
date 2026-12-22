//! Phase 7 evaluate methods: mass properties in a frame, section
//! properties, sensors, check entity, geometry analysis, statistics,
//! document compare and material libraries.

use std::path::PathBuf;

use of_model::evaluate::{
    self, CheckOptions, GeometryLimits, MassOptions, MeasureOptions, SectionTarget,
};
use of_model::geom::Kind;
use of_model::materials::{self, LibraryFile, Material};
use of_model::sensors::{MassOverride, SensorKind, SensorLimit};
use of_model::{BodyId, Model, Ref, State};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize, JsonSchema)]
pub struct MeasureParams {
    /// One to four face, edge or vertex refs.
    #[schemars(length(min = 1, max = 4))]
    pub refs: Vec<Ref>,
    #[serde(default)]
    pub options: MeasureOptions,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct MassParams {
    #[serde(default, flatten)]
    pub options: MassOptions,
}

#[derive(Deserialize, JsonSchema)]
pub struct SectionParams {
    pub target: SectionTarget,
    /// Coordinate system for the centroid and in-plane axes.
    #[serde(default)]
    pub frame: Option<Ref>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddSensor {
    pub name: Option<String>,
    /// What to watch.
    pub sensor: SensorKind,
    #[serde(default)]
    pub limit: Option<SensorLimit>,
}

#[derive(Deserialize, JsonSchema)]
pub struct UpdateSensor {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    /// Replaces the limit; `null` removes it.
    #[serde(default, deserialize_with = "some")]
    pub limit: Option<Option<SensorLimit>>,
    #[serde(default)]
    pub enabled: Option<bool>,
}

fn some<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(d).map(Some)
}

#[derive(Deserialize, JsonSchema)]
pub struct SensorRef {
    pub id: u32,
}

#[derive(Deserialize, JsonSchema)]
pub struct SetMassOverride {
    /// The typed values; `null` uses computed mass properties again.
    pub value: Option<MassOverride>,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct CheckParams {
    #[serde(default, flatten)]
    pub options: CheckOptions,
    /// Bodies to check; all when empty.
    #[serde(default)]
    pub bodies: Vec<BodyId>,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct GeometryParams {
    #[serde(default, flatten)]
    pub limits: GeometryLimits,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct StatisticsParams {
    /// Rebuild every feature first, to time each one.
    #[serde(default)]
    pub rebuild: bool,
}

#[derive(Deserialize, JsonSchema)]
pub struct CompareParams {
    /// The other `.ofp` file.
    pub path: PathBuf,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct ListMaterials {
    /// Custom library files (`.ofmat`) to include.
    #[serde(default)]
    pub libraries: Vec<PathBuf>,
}

#[derive(Deserialize, JsonSchema)]
pub struct SaveLibrary {
    pub path: PathBuf,
    pub name: String,
    pub materials: Vec<Material>,
}

#[derive(Deserialize, JsonSchema)]
pub struct SetBodyMaterial {
    pub body: BodyId,
    /// `null` uses the part's material.
    pub material: Option<Material>,
}

fn r3(v: of_model::geom::DVec3) -> [f64; 3] {
    let r = |x: f64| (x * 1e9).round() / 1e9;
    [r(v.x), r(v.y), r(v.z)]
}

fn m3(m: of_model::geom::DMat3) -> [[f64; 3]; 3] {
    let r = |x: f64| (x * 1e9).round() / 1e9;
    // Row-major.
    [0, 1, 2].map(|i| [0, 1, 2].map(|j| r(m.col(j)[i])))
}

pub fn mass(model: &Model, p: &MassParams) -> Result<Value, String> {
    let r = evaluate::mass(&model.doc, model.state(), &p.options)?;
    Ok(json!({
        "material": r.material,
        "density": r.density,
        "mass": r.mass,
        "volume": r.volume,
        "area": r.area,
        "center": r3(r.center),
        "inertia": m3(r.inertia),
        "inertia_at_origin": m3(r.inertia_at_origin),
        "products": r3(r.products),
        "principal_moments": r3(r.principal_moments),
        "principal_axes": r.principal_axes.map(r3),
        "bodies": r.bodies,
        "overridden": r.overridden,
    }))
}

pub fn section(model: &Model, p: &SectionParams) -> Result<Value, String> {
    let s = evaluate::section_properties(model.state(), &p.target, p.frame.as_ref())?;
    Ok(section_json(&s))
}

pub fn section_json(s: &evaluate::SectionProperties) -> Value {
    json!({
        "area": s.area, "centroid": r3(s.centroid), "normal": r3(s.normal),
        "u": r3(s.u), "v": r3(s.v), "ixx": s.ixx, "iyy": s.iyy, "ixy": s.ixy,
        "polar": s.polar, "principal": s.principal, "angle": s.angle,
    })
}

fn the_shape(state: &State, bodies: &[BodyId]) -> Result<of_model::geom::Shape, String> {
    if bodies.is_empty() {
        return state
            .everything()
            .map(|b| b.shape.clone())
            .ok_or_else(|| "there's no body to check".into());
    }
    let shapes = bodies
        .iter()
        .map(|id| state.any_body(id).map(|(b, _)| b.geometry.shape.clone()))
        .collect::<Result<Vec<_>, String>>()?;
    Ok(of_model::geom::Shape::compound(&shapes))
}

/// Indices into the whole model for sub-shapes of `shape`.
fn whole_indices(
    state: &State,
    shape: &of_model::geom::Shape,
    kind: Kind,
) -> Result<Vec<u32>, String> {
    let all = &state.everything().ok_or("there's no body")?.shape;
    shape.indices_in(all, kind).map_err(|e| e.0)
}

pub fn check(model: &Model, p: &CheckParams) -> Result<Value, String> {
    let state = model.state();
    let shape = the_shape(state, &p.bodies)?;
    let r = evaluate::check(&shape, &p.options)?;
    let faces = whole_indices(state, &shape, Kind::Face)?;
    let edges = whole_indices(state, &shape, Kind::Edge)?;
    let face = |i: &u32| json!({ "face": faces[*i as usize], "ref": state.ref_for(Kind::Face, faces[*i as usize]) });
    let edge = |i: &u32| json!({ "edge": edges[*i as usize], "ref": state.ref_for(Kind::Edge, edges[*i as usize]) });
    Ok(json!({
        "ok": r.ok(),
        "invalid_faces": r.invalid_faces.iter().map(face).collect::<Vec<_>>(),
        "invalid_edges": r.invalid_edges.iter().map(edge).collect::<Vec<_>>(),
        "short_edges": r.short_edges.iter().map(edge).collect::<Vec<_>>(),
        "edge_gaps": r.edge_gaps.iter().map(|(e, t)| { let mut v = edge(e); v["gap"] = json!(t); v }).collect::<Vec<_>>(),
        "vertex_gaps": r.vertex_gaps.len(),
        "open_edges": r.open_edges.iter().map(edge).collect::<Vec<_>>(),
        "max_edge_gap": r.max_edge_gap,
        "max_vertex_gap": r.max_vertex_gap,
        "min_radius": r.min_radius.map(|(radius, f)| json!({ "radius": radius, "face": faces[f as usize] })),
        "solids": r.solids,
    }))
}

pub fn geometry(model: &Model, p: &GeometryParams) -> Result<Value, String> {
    let state = model.state();
    let shape = the_shape(state, &[])?;
    let r = evaluate::geometry_analysis(&shape, &p.limits)?;
    let refs = |kind: Kind, list: &[u32]| -> Vec<Value> {
        list.iter()
            .map(|i| json!({ "index": i, "ref": state.ref_for(kind, *i) }))
            .collect()
    };
    Ok(json!({
        "small_edges": refs(Kind::Edge, &r.small_edges),
        "small_faces": refs(Kind::Face, &r.small_faces),
        "sliver_faces": refs(Kind::Face, &r.sliver_faces),
        "knife_edges": refs(Kind::Edge, &r.knife_edges),
        "knife_vertices": refs(Kind::Vertex, &r.knife_vertices),
        "discontinuous_faces": refs(Kind::Face, &r.discontinuous_faces),
        "discontinuous_edges": refs(Kind::Edge, &r.discontinuous_edges),
    }))
}

pub fn statistics(model: &Model) -> Value {
    let s = evaluate::statistics(model);
    let name = |id: u32| {
        model
            .doc
            .feature(id)
            .map(|f| f.name.clone())
            .unwrap_or_default()
    };
    let total = s.rebuild_total.max(1e-12);
    json!({
        "features": s.features,
        "solids": s.solids, "surfaces": s.surfaces, "meshes": s.meshes,
        "faces": s.faces, "edges": s.edges, "vertices": s.vertices, "triangles": s.triangles,
        "rebuild_total": s.rebuild_total,
        "rebuild": s.rebuild.iter().map(|(id, t)| json!({
            "id": id, "name": name(*id), "seconds": t, "share": t / total,
        })).collect::<Vec<_>>(),
    })
}

pub fn compare(model: &Model, p: &CompareParams) -> Result<Value, String> {
    let mut other = Model::new(of_model::file::load(&p.path)?);
    let c = evaluate::compare(model, &other)?;
    let mut v = json!(c);
    // PMI changes from the other file to this one.
    if !model.doc.pmi.annotations.is_empty() || !other.doc.pmi.annotations.is_empty() {
        other.rebuild();
        v["pmi"] = json!(of_model::pmi::compare::compare(
            &other.doc.pmi,
            other.state(),
            &model.doc.pmi,
            model.state(),
            model.doc.units,
        ));
    }
    Ok(v)
}

pub fn list_materials(p: &ListMaterials) -> Value {
    let mut libraries = vec![
        json!({ "name": "OpenForge Materials", "path": null, "materials": materials::library() }),
    ];
    for path in &p.libraries {
        let entry = std::fs::read_to_string(path)
            .map_err(|e| format!("could not open {}: {e}", path.display()))
            .and_then(|t| LibraryFile::parse(&t));
        libraries.push(match entry {
            Ok(f) => json!({ "name": f.name, "path": path, "materials": f.materials }),
            Err(error) => json!({ "name": path.file_stem().map(|s| s.to_string_lossy()), "path": path, "error": error, "materials": [] }),
        });
    }
    json!({ "libraries": libraries })
}

pub fn save_library(p: &SaveLibrary) -> Result<Value, String> {
    let file = LibraryFile::new(&p.name, p.materials.clone());
    // Validate by parsing what would be written.
    LibraryFile::parse(&file.to_json())?;
    std::fs::write(&p.path, file.to_json())
        .map_err(|e| format!("could not save {}: {e}", p.path.display()))?;
    Ok(json!({ "path": p.path }))
}
