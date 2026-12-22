//! Evaluate tools: measuring with options, mass properties per body and in
//! an output coordinate system, section properties, sensors, checking and
//! analysing geometry, statistics and comparing documents.

use std::collections::BTreeMap;

use of_geom::{CurveKind, DMat3, DVec3, Kind, Plane, Shape, SurfaceKind};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::build::State;
use crate::materials::DEFAULT_DENSITY;
use crate::measure::{Measurement, Quantity, Value};
use crate::resolve::{Resolved, resolve};
use crate::sensors::{MassQuantity, MeasureQuantity, Reading, Sensor, SensorKind};
use crate::{BodyId, Document, Model, Ref};

/// An orthonormal frame: the world, or a coordinate system feature.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub origin: DVec3,
    pub x: DVec3,
    pub y: DVec3,
    pub z: DVec3,
}

impl Frame {
    pub const WORLD: Frame = Frame {
        origin: DVec3::ZERO,
        x: DVec3::X,
        y: DVec3::Y,
        z: DVec3::Z,
    };

    /// The frame of a coordinate system reference; the world when `None`.
    pub fn of(state: &State, r: Option<&Ref>) -> Result<Frame, String> {
        let Some(r) = r else { return Ok(Frame::WORLD) };
        match resolve(state, r)? {
            Resolved::CoordSys { origin, x, y, z } => Ok(Frame {
                origin,
                x: x.normalize(),
                y: y.normalize(),
                z: z.normalize(),
            }),
            _ => Err("the output frame must be a coordinate system".into()),
        }
    }

    pub fn point(&self, p: DVec3) -> DVec3 {
        self.vector(p - self.origin)
    }

    pub fn vector(&self, v: DVec3) -> DVec3 {
        DVec3::new(v.dot(self.x), v.dot(self.y), v.dot(self.z))
    }

    /// Columns are the frame's axes in world coordinates.
    fn rotation(&self) -> DMat3 {
        DMat3::from_cols(self.x, self.y, self.z)
    }

    /// A world tensor expressed in this frame's axes.
    pub fn tensor(&self, t: DMat3) -> DMat3 {
        let r = self.rotation();
        r.transpose() * t * r
    }
}

// ---- Measure ----

/// How distances to arcs and circles are taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ArcMode {
    /// From the centre (or the axis of a cylinder).
    Center,
    /// The closest points.
    #[default]
    Minimum,
    /// The farthest points of the circles.
    Maximum,
}

/// Measure distances projected onto a plane.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "MeasureProjection")]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum Projection {
    /// The screen: give the view direction.
    Screen { normal: [f64; 3] },
    /// A plane or planar face.
    Plane { plane: Ref },
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct MeasureOptions {
    #[serde(default)]
    pub arc: ArcMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projection: Option<Projection>,
    /// Coordinate system for coordinates and dX/dY/dZ.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<Ref>,
}

fn val(label: &str, quantity: Quantity, value: f64) -> Value {
    Value {
        label: label.into(),
        quantity,
        value,
    }
}

/// A circle or cylinder: centre (a point on the axis), axis and radius.
fn round_of(r: &Resolved) -> Option<(DVec3, DVec3, f64)> {
    match r {
        Resolved::Edge { info, .. } if info.kind == CurveKind::Circle => {
            Some((info.center, info.axis, info.radius))
        }
        Resolved::Face { info, .. } if info.kind == SurfaceKind::Cylinder => {
            Some((info.axis_origin, info.axis_dir, info.radius))
        }
        _ => None,
    }
}

/// Measure with options. Without options it matches [`crate::measure::measure`].
pub fn measure(state: &State, refs: &[Ref], opts: &MeasureOptions) -> Result<Measurement, String> {
    let mut m = crate::measure::measure(state, refs)?;
    let frame = Frame::of(state, opts.frame.as_ref())?;
    let resolved: Vec<Resolved> = refs
        .iter()
        .map(|r| resolve(state, r))
        .collect::<Result<_, _>>()?;
    // Coordinates in the frame.
    if opts.frame.is_some() {
        for chunk in m
            .values
            .iter_mut()
            .filter(|v| v.quantity == Quantity::Coordinate)
            .collect::<Vec<_>>()
            .chunks_mut(3)
        {
            if let [x, y, z] = chunk {
                let p = frame.point(DVec3::new(x.value, y.value, z.value));
                (x.value, y.value, z.value) = (p.x, p.y, p.z);
            }
        }
    }
    let [a, b] = resolved.as_slice() else {
        return Ok(m);
    };
    // The two points the distance runs between, by arc mode.
    let (pa, pb) = match (opts.arc, m.points) {
        (ArcMode::Minimum, Some(pts)) => pts,
        (_, Some((p, q))) => {
            let centre = |r: &Resolved, near: DVec3| {
                round_of(r).map(|(c, axis, _)| {
                    // The point on the axis nearest the other end.
                    c + axis * (near - c).dot(axis)
                })
            };
            let (mut p2, mut q2) = (centre(a, q).unwrap_or(p), centre(b, p).unwrap_or(q));
            // Recompute against the other centre once both moved.
            if let Some(c) = centre(a, q2) {
                p2 = c;
            }
            if let Some(c) = centre(b, p2) {
                q2 = c;
            }
            if opts.arc == ArcMode::Maximum {
                let d = (q2 - p2).normalize_or_zero();
                if let Some((_, _, r)) = round_of(a) {
                    p2 -= d * r;
                }
                if let Some((_, _, r)) = round_of(b) {
                    q2 += d * r;
                }
            }
            (p2, q2)
        }
        (_, None) => return Ok(m),
    };
    let d = pb - pa;
    m.values
        .retain(|v| !matches!(v.label.as_str(), "Distance" | "dX" | "dY" | "dZ"));
    let mut head = vec![val(
        match opts.arc {
            ArcMode::Center => "Center distance",
            ArcMode::Minimum => "Distance",
            ArcMode::Maximum => "Maximum distance",
        },
        Quantity::Length,
        d.length(),
    )];
    let local = frame.vector(d);
    for (label, v) in [("dX", local.x), ("dY", local.y), ("dZ", local.z)] {
        head.push(val(label, Quantity::Length, v.abs()));
    }
    if let Some(p) = &opts.projection {
        let n = match p {
            Projection::Screen { normal } => DVec3::from_array(*normal),
            Projection::Plane { plane } => resolve(state, plane)?.plane()?.normal,
        }
        .normalize_or_zero();
        if n == DVec3::ZERO {
            return Err("the projection direction is zero".into());
        }
        head.push(val(
            "Projected distance",
            Quantity::Length,
            (d - n * d.dot(n)).length(),
        ));
    }
    if opts.arc == ArcMode::Center {
        m.values.retain(|v| v.label != "Center distance");
    }
    head.append(&mut m.values);
    m.values = head;
    m.points = Some((pa, pb));
    Ok(m)
}

// ---- Mass properties ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct MassOptions {
    /// Coordinate system the results are given in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<Ref>,
    /// Count hidden bodies.
    #[serde(default = "yes")]
    pub include_hidden: bool,
    /// Only these bodies; every solid when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bodies: Vec<BodyId>,
}

fn yes() -> bool {
    true
}

impl Default for MassOptions {
    fn default() -> Self {
        MassOptions {
            frame: None,
            include_hidden: true,
            bodies: Vec::new(),
        }
    }
}

/// One body's share.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BodyMass {
    pub body: BodyId,
    pub material: Option<String>,
    /// kg/m³.
    pub density: f64,
    /// kg.
    pub mass: f64,
    /// mm³.
    pub volume: f64,
}

/// Mass properties in an output frame. Tensors are kg·mm².
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MassReport {
    /// The material, `Multiple` when bodies differ.
    pub material: Option<String>,
    /// Mass over volume, kg/m³.
    pub density: f64,
    pub mass: f64,
    pub volume: f64,
    pub area: f64,
    /// Centre of mass in the frame, mm.
    pub center: DVec3,
    /// Inertia tensor about the centre of mass, in the frame's axes.
    pub inertia: DMat3,
    /// Inertia tensor about the frame's origin, in its axes.
    pub inertia_at_origin: DMat3,
    /// Products of inertia ∫xy, ∫yz, ∫zx dm about the centre of mass.
    pub products: DVec3,
    /// Principal moments about the centre of mass, smallest first.
    pub principal_moments: DVec3,
    /// Principal axes in the frame.
    pub principal_axes: [DVec3; 3],
    pub bodies: Vec<BodyMass>,
    /// Some value was typed in rather than computed.
    pub overridden: bool,
}

/// Principal moments and axes of a symmetric tensor, smallest moment first.
pub fn principal(t: DMat3) -> (DVec3, [DVec3; 3]) {
    let m = nalgebra::Matrix3::from_fn(|r, c| t.col(c)[r]);
    let e = nalgebra::SymmetricEigen::new(m);
    let mut order = [0usize, 1, 2];
    order.sort_by(|a, b| e.eigenvalues[*a].total_cmp(&e.eigenvalues[*b]));
    let axis = |i: usize| {
        let v = e.eigenvectors.column(i);
        DVec3::new(v[0], v[1], v[2]).normalize()
    };
    (
        DVec3::new(
            e.eigenvalues[order[0]],
            e.eigenvalues[order[1]],
            e.eigenvalues[order[2]],
        ),
        [axis(order[0]), axis(order[1]), axis(order[2])],
    )
}

/// `m (|d|² E - d dᵀ)`: the parallel-axis term.
fn shift(m: f64, d: DVec3) -> DMat3 {
    let outer = DMat3::from_cols(d * d.x, d * d.y, d * d.z);
    (DMat3::IDENTITY * d.length_squared() - outer) * m
}

/// Mass properties of the part's solids, each with its own material, with
/// any override applied, in the output frame.
pub fn mass(doc: &Document, state: &State, opts: &MassOptions) -> Result<MassReport, String> {
    let effective = crate::configurations::resolve(doc)?;
    let part_material = effective.material.as_ref();
    let frame = Frame::of(state, opts.frame.as_ref())?;
    let mut bodies = Vec::new();
    let mut total = 0.0;
    let mut volume = 0.0;
    let mut area = 0.0;
    let mut moment = DVec3::ZERO;
    let mut parts: Vec<(f64, DVec3, DMat3)> = Vec::new();
    for b in &state.bodies {
        if !opts.bodies.is_empty() && !opts.bodies.contains(&b.id) {
            continue;
        }
        if !opts.include_hidden && doc.body_display.get(&b.id).is_some_and(|d| d.hidden) {
            continue;
        }
        let material = doc.body_materials.get(&b.id).or(part_material);
        let density = material.map_or(DEFAULT_DENSITY, |m| m.density);
        let p = b.geometry.shape.mass_props().map_err(|e| e.0)?;
        let k = density * 1e-9;
        let m = p.volume * k;
        total += m;
        volume += p.volume;
        area += p.area;
        moment += p.center * m;
        parts.push((m, p.center, p.inertia * k));
        bodies.push(BodyMass {
            body: b.id.clone(),
            material: material.map(|m| m.name.clone()),
            density,
            mass: m,
            volume: p.volume,
        });
    }
    if bodies.is_empty() {
        return Err("there's no solid body to weigh".into());
    }
    let mut center = if total > 0.0 {
        moment / total
    } else {
        DVec3::ZERO
    };
    let mut inertia = parts.iter().fold(DMat3::ZERO, |acc, (m, c, i)| {
        acc + *i + shift(*m, *c - center)
    });
    let mut overridden = false;
    if let Some(o) = &doc.mass_override {
        if let Some(m) = o.mass {
            if total > 0.0 {
                inertia *= m / total;
            }
            total = m;
            overridden = true;
        }
        if let Some(c) = o.center {
            center = DVec3::from_array(c);
            overridden = true;
        }
        if let Some(i) = o.inertia {
            inertia = DMat3::from_cols_array_2d(&i).transpose();
            overridden = true;
        }
    }
    let local_center = frame.point(center);
    let local = frame.tensor(inertia);
    let at_origin = frame.tensor(inertia + shift(total, center - frame.origin));
    let (moments, axes) = principal(local);
    let names: std::collections::BTreeSet<Option<&String>> =
        bodies.iter().map(|b| b.material.as_ref()).collect();
    let material = match names.len() {
        1 => bodies[0].material.clone(),
        _ => Some("Multiple".into()),
    };
    Ok(MassReport {
        material,
        density: if volume > 0.0 {
            total / volume * 1e9
        } else {
            0.0
        },
        mass: total,
        volume,
        area,
        center: local_center,
        inertia: local,
        inertia_at_origin: at_origin,
        products: DVec3::new(-local.col(1).x, -local.col(2).y, -local.col(0).z),
        principal_moments: moments,
        principal_axes: axes,
        bodies,
        overridden,
    })
}

// ---- Section properties ----

/// What to take section properties of.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum SectionTarget {
    /// Coplanar planar faces.
    Faces { faces: Vec<Ref> },
    /// The closed regions of a sketch.
    Sketch { sketch: crate::FeatureId },
    /// The cut a plane makes through the solids.
    Plane { plane: Ref },
}

/// Area properties of a planar section. Second moments are mm⁴ about the
/// centroid, along the section's in-plane axes `u` and `v`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SectionProperties {
    /// mm².
    pub area: f64,
    /// Centroid in the output frame.
    pub centroid: DVec3,
    pub normal: DVec3,
    /// In-plane axes in world coordinates.
    pub u: DVec3,
    pub v: DVec3,
    /// ∫v² dA.
    pub ixx: f64,
    /// ∫u² dA.
    pub iyy: f64,
    /// ∫uv dA.
    pub ixy: f64,
    /// Polar moment ∫(u² + v²) dA.
    pub polar: f64,
    /// Principal moments, smallest first.
    pub principal: [f64; 2],
    /// Angle from `u` to the first principal axis, radians.
    pub angle: f64,
}

pub fn section_properties(
    state: &State,
    target: &SectionTarget,
    frame: Option<&Ref>,
) -> Result<SectionProperties, String> {
    let frame = Frame::of(state, frame)?;
    let (shape, plane) = match target {
        SectionTarget::Faces { faces } => {
            let all = state.everything().ok_or("there's no body")?;
            let mut list = Vec::new();
            let mut plane: Option<Plane> = None;
            for r in faces {
                let Resolved::Face { index, info } = resolve(state, r)? else {
                    return Err("select planar faces".into());
                };
                if info.kind != SurfaceKind::Plane {
                    return Err("section properties need planar faces".into());
                }
                if let Some(p) = &plane
                    && (p.normal.cross(info.normal).length() > 1e-6
                        || (info.point - p.origin).dot(p.normal).abs() > 1e-6)
                {
                    return Err("the faces must lie in one plane".into());
                }
                plane.get_or_insert(Plane::new(info.point, DVec3::ZERO, info.normal));
                list.push(all.shape.sub_shape(Kind::Face, index).map_err(|e| e.0)?);
            }
            let plane = plane.ok_or("select planar faces")?;
            (Shape::compound(&list), plane)
        }
        SectionTarget::Sketch { sketch } => {
            let (plane, sk) = state
                .sketches
                .get(sketch)
                .ok_or_else(|| format!("feature {sketch} is not a sketch"))?;
            let contours = sk.contours().map_err(|e| e.to_string())?;
            let profile = of_geom::Profile {
                plane: *plane,
                faces: crate::ops::closed_regions(&contours)?,
            };
            (profile.to_shape().map_err(|e| e.0)?, *plane)
        }
        SectionTarget::Plane { plane } => {
            let plane = resolve(state, plane)?.plane()?;
            let body = state.body.as_ref().ok_or("there's no solid to cut")?;
            let cut = body
                .shape
                .common(&Shape::plane_face(&plane).map_err(|e| e.0)?)
                .map_err(|e| e.0)?;
            if cut.count(Kind::Face) == 0 {
                return Err("the plane doesn't cut the solids".into());
            }
            (cut, plane)
        }
    };
    planar_properties(&shape, &plane, &frame)
}

/// Area properties of faces that lie in `plane`, with the centroid in
/// `frame`.
pub fn planar_properties(
    shape: &Shape,
    plane: &Plane,
    frame: &Frame,
) -> Result<SectionProperties, String> {
    let p = shape.surface_props().map_err(|e| e.0)?;
    let n = plane.normal.normalize();
    // In-plane axes: the frame's X and Y when the section lies in its XY
    // plane, else the plane's own.
    let (u, v) = if frame.z.cross(n).length() < 1e-9 {
        (frame.x, frame.y)
    } else {
        (plane.x_dir, n.cross(plane.x_dir))
    };
    let r = DMat3::from_cols(u, v, n);
    let local = r.transpose() * p.inertia * r;
    let ixx = local.col(0).x;
    let iyy = local.col(1).y;
    let ixy = -local.col(1).x;
    // Principal moments of [[ixx, -ixy], [-ixy, iyy]].
    let mean = 0.5 * (ixx + iyy);
    let radius = (0.25 * (ixx - iyy).powi(2) + ixy * ixy).sqrt();
    let angle = 0.5 * (-2.0 * ixy).atan2(ixx - iyy);
    Ok(SectionProperties {
        area: p.area,
        centroid: frame.point(p.center),
        normal: n,
        u,
        v,
        ixx,
        iyy,
        ixy,
        polar: local.col(2).z,
        principal: [mean - radius, mean + radius],
        angle: if ixx <= iyy {
            angle
        } else {
            angle + std::f64::consts::FRAC_PI_2
        },
    })
}

// ---- Sensors ----

fn read_one(doc: &Document, state: &State, sensor: &Sensor) -> Result<f64, String> {
    match &sensor.kind {
        SensorKind::MassProperty { quantity, bodies } => {
            let r = mass(
                doc,
                state,
                &MassOptions {
                    bodies: bodies.clone(),
                    ..Default::default()
                },
            )?;
            Ok(match quantity {
                MassQuantity::Mass => r.mass,
                MassQuantity::Volume => r.volume,
                MassQuantity::SurfaceArea => r.area,
                MassQuantity::CenterX => r.center.x,
                MassQuantity::CenterY => r.center.y,
                MassQuantity::CenterZ => r.center.z,
            })
        }
        SensorKind::Measurement { quantity, a, b } => {
            let refs: Vec<Ref> = std::iter::once(a.clone()).chain(b.clone()).collect();
            let m = crate::measure::measure(state, &refs)?;
            let label = match quantity {
                MeasureQuantity::Distance => "Distance",
                MeasureQuantity::Angle => "Angle",
                MeasureQuantity::Length => "Length",
                MeasureQuantity::Area => "Area",
                MeasureQuantity::Radius => "Radius",
            };
            m.values
                .iter()
                .find(|v| v.label == label)
                .map(|v| v.value)
                .ok_or_else(|| format!("the selection has no {}", label.to_lowercase()))
        }
        SensorKind::Dimension { key } => doc
            .features
            .iter()
            .flat_map(crate::equations::parameters)
            .find(|p| &p.key == key)
            .map(|p| p.value.value)
            .ok_or_else(|| format!("dimension {key} no longer exists")),
        SensorKind::Interference { .. } => Err("interference sensors work in assemblies".into()),
    }
}

/// Read every enabled sensor.
pub fn read_sensors(doc: &Document, state: &State) -> Vec<Reading> {
    doc.sensors
        .iter()
        .filter(|s| s.enabled)
        .map(|s| match read_one(doc, state, s) {
            Ok(v) => Reading {
                id: s.id,
                value: Some(v),
                alert: s.limit.is_some_and(|l| l.alerts(v)),
                error: None,
            },
            Err(e) => Reading {
                id: s.id,
                value: None,
                alert: true,
                error: Some(e),
            },
        })
        .collect()
}

// ---- Check entity and geometry analysis ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct CheckOptions {
    /// Edges shorter than this are reported, mm.
    #[serde(default = "short_edge")]
    pub short_edge: f64,
    /// Edge or vertex tolerances above this are gaps, mm.
    #[serde(default = "gap")]
    pub gap: f64,
    /// Report the tightest radius of curvature.
    #[serde(default = "yes")]
    pub min_radius: bool,
}

fn short_edge() -> f64 {
    0.01
}
fn gap() -> f64 {
    0.001
}

impl Default for CheckOptions {
    fn default() -> Self {
        CheckOptions {
            short_edge: short_edge(),
            gap: gap(),
            min_radius: true,
        }
    }
}

/// Problems found by check entity, by index into the analysed shape.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct CheckReport {
    pub invalid_faces: Vec<u32>,
    pub invalid_edges: Vec<u32>,
    pub short_edges: Vec<u32>,
    /// `(edge, tolerance)` over the gap limit.
    pub edge_gaps: Vec<(u32, f64)>,
    /// `(vertex, tolerance)` over the gap limit.
    pub vertex_gaps: Vec<(u32, f64)>,
    /// Edges with one face: openings in surfaces or broken solids.
    pub open_edges: Vec<u32>,
    pub max_edge_gap: f64,
    pub max_vertex_gap: f64,
    /// Tightest radius of curvature and its face.
    pub min_radius: Option<(f64, u32)>,
    pub solids: u32,
}

impl CheckReport {
    pub fn ok(&self) -> bool {
        self.invalid_faces.is_empty() && self.invalid_edges.is_empty()
    }
}

pub fn check(shape: &Shape, opts: &CheckOptions) -> Result<CheckReport, String> {
    crate::progress::report(0.0, "Checking faces and edges");
    let r = shape.entity_report().map_err(|e| e.0)?;
    let mut out = CheckReport {
        solids: shape.count(Kind::Solid),
        ..Default::default()
    };
    for (i, f) in r.faces.iter().enumerate() {
        if !f.valid {
            out.invalid_faces.push(i as u32);
        }
    }
    for (i, e) in r.edges.iter().enumerate() {
        let i = i as u32;
        if !e.valid {
            out.invalid_edges.push(i);
        }
        if !e.degenerate && e.length < opts.short_edge {
            out.short_edges.push(i);
        }
        if e.tolerance > opts.gap {
            out.edge_gaps.push((i, e.tolerance));
        }
        out.max_edge_gap = out.max_edge_gap.max(e.tolerance);
    }
    for (i, t) in r.vertex_tolerances.iter().enumerate() {
        if *t > opts.gap {
            out.vertex_gaps.push((i as u32, *t));
        }
        out.max_vertex_gap = out.max_vertex_gap.max(*t);
    }
    let faces_of = shape.edge_faces();
    for (i, f) in faces_of.iter().enumerate() {
        if f.len() == 1 && !r.edges[i].degenerate {
            out.open_edges.push(i as u32);
        }
    }
    if opts.min_radius {
        crate::progress::report(0.5, "Finding the tightest curvature");
        let (linear, angular) = crate::quality::tolerances(shape, 0.0);
        let mesh = shape.mesh(linear, angular).map_err(|e| e.0)?;
        let k = shape.vertex_curvatures(linear, angular).map_err(|e| e.0)?;
        let mut best: Option<(f64, u32)> = None;
        for f in 0..mesh.face_tri_start.len().saturating_sub(1) {
            let (a, b) = (
                mesh.face_tri_start[f] as usize,
                mesh.face_tri_start[f + 1] as usize,
            );
            for i in &mesh.indices[3 * a..3 * b] {
                let [k1, k2] = k[*i as usize];
                let kmax = k1.abs().max(k2.abs());
                if kmax.is_finite() && kmax > 1e-9 && best.is_none_or(|(r, _)| 1.0 / kmax < r) {
                    best = Some((1.0 / kmax, f as u32));
                }
            }
        }
        out.min_radius = best;
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct GeometryLimits {
    /// mm.
    #[serde(default = "small_edge")]
    pub small_edge: f64,
    /// mm².
    #[serde(default = "small_face")]
    pub small_face: f64,
    /// Faces narrower than this are slivers, mm.
    #[serde(default = "sliver")]
    pub sliver_width: f64,
    /// Faces or edges meeting at less than this are knife-like, radians.
    #[serde(default = "knife")]
    pub knife_angle: f64,
}

fn small_edge() -> f64 {
    0.1
}
fn small_face() -> f64 {
    0.01
}
fn sliver() -> f64 {
    0.1
}
fn knife() -> f64 {
    10f64.to_radians()
}

impl Default for GeometryLimits {
    fn default() -> Self {
        GeometryLimits {
            small_edge: small_edge(),
            small_face: small_face(),
            sliver_width: sliver(),
            knife_angle: knife(),
        }
    }
}

/// Problem areas found by geometry analysis, by index.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct GeometryReport {
    pub small_edges: Vec<u32>,
    pub small_faces: Vec<u32>,
    pub sliver_faces: Vec<u32>,
    pub knife_edges: Vec<u32>,
    pub knife_vertices: Vec<u32>,
    pub discontinuous_faces: Vec<u32>,
    pub discontinuous_edges: Vec<u32>,
}

pub fn geometry_analysis(shape: &Shape, limits: &GeometryLimits) -> Result<GeometryReport, String> {
    let r = shape.entity_report().map_err(|e| e.0)?;
    let mut out = GeometryReport::default();
    for (i, e) in r.edges.iter().enumerate() {
        if e.degenerate {
            continue;
        }
        if e.length < limits.small_edge {
            out.small_edges.push(i as u32);
        }
        if e.continuity == 0 {
            out.discontinuous_edges.push(i as u32);
        }
    }
    for (i, f) in r.faces.iter().enumerate() {
        if f.area < limits.small_face {
            out.small_faces.push(i as u32);
        }
        // A strip of width w and length l has area w l and perimeter about 2 l.
        if f.perimeter > 0.0 && 2.0 * f.area / f.perimeter < limits.sliver_width {
            out.sliver_faces.push(i as u32);
        }
        if f.continuity == 0 {
            out.discontinuous_faces.push(i as u32);
        }
    }
    // Knife edges: the faces fold back on each other, so their outward
    // normals point nearly opposite ways.
    let shared = crate::quality::shared_edges(shape);
    for (n, e) in shared.iter().enumerate() {
        crate::progress::step(n, shared.len(), 32, "Looking for knife edges")?;
        if let Ok(pts) = shape.edge_continuity(*e, 5) {
            let finite: Vec<f64> = pts.iter().map(|p| p.1).filter(|a| a.is_finite()).collect();
            if !finite.is_empty()
                && finite.iter().sum::<f64>() / finite.len() as f64
                    > std::f64::consts::PI - limits.knife_angle
            {
                out.knife_edges.push(*e);
            }
        }
    }
    // Knife vertices: two edges of a face leave a vertex at a sharp angle.
    let size = shape.bbox().map_or(100.0, |b| b.diagonal());
    let tangents: Vec<Option<(DVec3, DVec3, DVec3, DVec3)>> = (0..shape.count(Kind::Edge))
        .map(|e| {
            let pts = shape.edge_samples(e, size * 1e-4, 0.05).ok()?;
            let n = pts.len();
            (n >= 2).then(|| {
                (
                    pts[0],
                    (pts[1] - pts[0]).normalize_or_zero(),
                    pts[n - 1],
                    (pts[n - 2] - pts[n - 1]).normalize_or_zero(),
                )
            })
        })
        .collect();
    let face_edges = shape.face_edges();
    let mut knife_vertices = std::collections::BTreeSet::new();
    let eps = size * 1e-7;
    for v in 0..shape.count(Kind::Vertex) {
        let Ok(p) = shape.vertex_point(v) else {
            continue;
        };
        // Leaving directions of each face's edges at this vertex.
        for edges in &face_edges {
            let dirs: Vec<DVec3> = edges
                .iter()
                .filter_map(|e| tangents[*e as usize])
                .flat_map(|(s, ds, e, de)| {
                    [
                        ((s - p).length() < eps).then_some(ds),
                        ((e - p).length() < eps).then_some(de),
                    ]
                })
                .flatten()
                .collect();
            for i in 0..dirs.len() {
                for j in i + 1..dirs.len() {
                    if dirs[i].angle_between(dirs[j]) < limits.knife_angle {
                        knife_vertices.insert(v);
                    }
                }
            }
        }
    }
    out.knife_vertices = knife_vertices.into_iter().collect();
    Ok(out)
}

// ---- Statistics ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Statistics {
    /// Feature count by type.
    pub features: BTreeMap<String, usize>,
    pub solids: usize,
    pub surfaces: usize,
    pub meshes: usize,
    pub faces: u32,
    pub edges: u32,
    pub vertices: u32,
    /// Mesh body triangles.
    pub triangles: usize,
    /// Seconds per feature for the last rebuild, slowest first.
    pub rebuild: Vec<(crate::FeatureId, f64)>,
    pub rebuild_total: f64,
}

pub fn statistics(model: &Model) -> Statistics {
    let state = model.state();
    let mut features = BTreeMap::new();
    for f in &model.doc.features {
        *features.entry(f.kind.base_name().to_string()).or_default() += 1;
    }
    let count = |k| state.everything().map_or(0, |b| b.shape.count(k));
    let mut rebuild = model.build_times();
    let rebuild_total = rebuild.iter().map(|(_, t)| t).sum();
    rebuild.sort_by(|a, b| b.1.total_cmp(&a.1));
    Statistics {
        features,
        solids: state.bodies.len(),
        surfaces: state.surfaces.len(),
        meshes: state.meshes.len(),
        faces: count(Kind::Face),
        edges: count(Kind::Edge),
        vertices: count(Kind::Vertex),
        triangles: state.meshes.iter().map(|m| m.mesh.triangles.len()).sum(),
        rebuild,
        rebuild_total,
    }
}

// ---- Compare documents ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub key: String,
    pub a: Option<String>,
    pub b: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeatureChange {
    pub id: crate::FeatureId,
    pub name: String,
    /// `added`, `deleted` or `modified`.
    pub change: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Comparison {
    pub properties: Vec<Change>,
    pub features: Vec<FeatureChange>,
    /// Volume of A and B, mm³.
    pub volume: (f64, f64),
    pub area: (f64, f64),
    pub faces: (u32, u32),
    /// Volume only in A and only in B.
    pub only_a: f64,
    pub only_b: f64,
}

/// Compare document properties, the feature trees and the geometry of two
/// parts.
pub fn compare(a: &Model, b: &Model) -> Result<Comparison, String> {
    let mut properties = Vec::new();
    let text = |v: &serde_json::Value| match v {
        serde_json::Value::Null => None,
        serde_json::Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    };
    let mut keys = std::collections::BTreeSet::new();
    keys.extend(a.doc.properties.keys().cloned());
    keys.extend(b.doc.properties.keys().cloned());
    for k in keys {
        let va = a
            .doc
            .properties
            .get(&k)
            .map(|p| serde_json::to_value(p).unwrap());
        let vb = b
            .doc
            .properties
            .get(&k)
            .map(|p| serde_json::to_value(p).unwrap());
        if va != vb {
            properties.push(Change {
                key: k,
                a: va.as_ref().and_then(text),
                b: vb.as_ref().and_then(text),
            });
        }
    }
    for (key, va, vb) in [
        (
            "Material",
            a.doc.material.as_ref().map(|m| m.name.clone()),
            b.doc.material.as_ref().map(|m| m.name.clone()),
        ),
        (
            "Units",
            Some(serde_json::to_string(&a.doc.units).unwrap()),
            Some(serde_json::to_string(&b.doc.units).unwrap()),
        ),
    ] {
        if va != vb {
            properties.push(Change {
                key: key.into(),
                a: va,
                b: vb,
            });
        }
    }
    let mut features = Vec::new();
    for f in &a.doc.features {
        match b.doc.feature(f.id) {
            None => features.push(FeatureChange {
                id: f.id,
                name: f.name.clone(),
                change: "deleted".into(),
            }),
            Some(g) if g != f => features.push(FeatureChange {
                id: f.id,
                name: g.name.clone(),
                change: "modified".into(),
            }),
            _ => {}
        }
    }
    for g in &b.doc.features {
        if a.doc.feature(g.id).is_none() {
            features.push(FeatureChange {
                id: g.id,
                name: g.name.clone(),
                change: "added".into(),
            });
        }
    }
    let props = |m: &Model| {
        m.state()
            .body
            .as_ref()
            .and_then(|b| b.shape.mass_props().ok())
            .map_or((0.0, 0.0), |p| (p.volume, p.area))
    };
    let faces = |m: &Model| {
        m.state()
            .everything()
            .map_or(0, |b| b.shape.count(Kind::Face))
    };
    let (va, aa) = props(a);
    let (vb, ab) = props(b);
    let only = |x: &Model, y: &Model| -> f64 {
        match (&x.state().body, &y.state().body) {
            (Some(p), Some(q)) => p
                .shape
                .boolean(of_geom::BoolOp::Cut, &q.shape)
                .ok()
                .and_then(|r| r.shape.mass_props().ok())
                .map_or(0.0, |m| m.volume),
            (Some(p), None) => p.shape.mass_props().map_or(0.0, |m| m.volume),
            _ => 0.0,
        }
    };
    Ok(Comparison {
        properties,
        features,
        volume: (va, vb),
        area: (aa, ab),
        faces: (faces(a), faces(b)),
        only_a: only(a, b),
        only_b: only(b, a),
    })
}
