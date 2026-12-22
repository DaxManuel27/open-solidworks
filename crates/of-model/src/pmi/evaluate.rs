//! Evaluating PMI against the model as it is: each feature's faces and
//! sizes, each annotation's nominal value, display text and placement, and
//! whatever no longer resolves (dangling).

use std::collections::BTreeMap;

use of_geom::{CurveKind, DVec3, FaceInfo, Shape, SurfaceKind};
use serde::Serialize;

use super::model::{
    Annotation3d, AnnotationKind3d, AnnotationView, HoleForm, Measured, Pmi, PmiFeature,
    PmiFeatureKind, Target,
};
use super::symbols::{GtolRow, Modifier};
use super::tolerance::{FitDisplay, Tolerance};
use crate::resolve::{Resolved, resolve};
use crate::{FaceLookup, State, Units};

/// A feature measured on the model.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FeatureState {
    pub id: u32,
    /// Face indices in [`State::everything`]; empty when dangling.
    pub faces: Vec<u32>,
    pub dangling: bool,
    /// Named sizes in mm (or radians for angles): `diameter`, `depth`,
    /// `width`, `length`, `radius`, `angle`, `counterbore_diameter`, ...
    pub sizes: BTreeMap<String, f64>,
    /// Where annotations attach: the axis at the entry, or the centroid.
    pub anchor: [f64; 3],
    /// The axis for round features, else the main face's normal.
    pub direction: [f64; 3],
    /// What distances measure to: `axis`, `plane` or `point`.
    pub form: &'static str,
}

/// One line of a feature control frame, ready to draw.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FrameRow {
    /// The characteristic symbol.
    pub symbol: String,
    /// Tolerance cell: `⌀0.05Ⓜ`.
    pub tolerance: String,
    /// Datum cells: `A`, `BⓂ`.
    pub datums: Vec<String>,
}

/// An annotation laid out for display.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AnnotationState {
    pub id: u32,
    /// `size`, `location`, `gtol`, ...
    pub kind: &'static str,
    /// Text lines; frames use `rows` instead.
    pub text: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<FrameRow>,
    /// The value shown in a box (basic dimensions, datums).
    pub boxed: bool,
    /// Measured value, mm or radians.
    pub nominal: Option<f64>,
    /// The model point it refers to.
    pub anchor: [f64; 3],
    /// Where the text goes.
    pub at: [f64; 3],
    /// The annotation view's normal and up; zero normal faces the viewer.
    pub normal: [f64; 3],
    pub up: [f64; 3],
    /// Ends of a linear or angular dimension, for extension lines.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends: Option<[[f64; 3]; 2]>,
    pub view: Option<u32>,
    pub hidden: bool,
    pub dangling: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PmiState {
    pub features: Vec<FeatureState>,
    pub annotations: Vec<AnnotationState>,
    pub views: Vec<AnnotationView>,
    /// Text height used, model mm.
    pub text_height: f64,
}

/// A feature's geometry for distances: a plane, an axis or a point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Prim {
    Plane { p: DVec3, n: DVec3 },
    Axis { p: DVec3, d: DVec3 },
    Point(DVec3),
}

impl Prim {
    pub fn point(&self) -> DVec3 {
        match *self {
            Prim::Plane { p, .. } | Prim::Axis { p, .. } | Prim::Point(p) => p,
        }
    }
}

fn arr(v: DVec3) -> [f64; 3] {
    [v.x, v.y, v.z]
}

struct Ctx<'a> {
    state: &'a State,
    shape: Option<&'a Shape>,
    features: BTreeMap<u32, FeatureState>,
    units: Units,
    /// The body's box corners: labels sit on its outside in their view.
    corners: Vec<DVec3>,
}

fn info(shape: &Shape, f: u32) -> Option<FaceInfo> {
    shape.face_info(f).ok()
}

/// The axial extent of a face, from its edges (`edges` lists every face's).
fn axial(shape: &Shape, edges: &[Vec<u32>], f: u32, origin: DVec3, axis: DVec3) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for e in edges.get(f as usize).into_iter().flatten() {
        if let Ok(i) = shape.edge_info(*e) {
            for p in [i.start, i.end, i.mid] {
                let t = (p - origin).dot(axis);
                lo = lo.min(t);
                hi = hi.max(t);
            }
        }
    }
    (lo, hi)
}

/// How much a direction points toward the standard views (front +Z, top
/// +Y, right +X): its largest component, signed.
fn facing(d: DVec3) -> f64 {
    let a = d.abs();
    if a.z >= a.x && a.z >= a.y {
        d.z
    } else if a.y >= a.x {
        d.y
    } else {
        d.x
    }
}

/// Sizes and anchor of a feature from its faces. `edges` is the shape's
/// [`Shape::face_edges`], which costs too much to ask for again per feature.
fn measure_feature(
    shape: &Shape,
    edges: &[Vec<u32>],
    f: &PmiFeature,
    faces: &[u32],
) -> (BTreeMap<String, f64>, DVec3, DVec3) {
    let mut sizes = BTreeMap::new();
    let infos: Vec<(u32, FaceInfo)> = faces
        .iter()
        .filter_map(|i| info(shape, *i).map(|x| (*i, x)))
        .collect();
    let Some((_, first)) = infos.first().cloned() else {
        return (sizes, DVec3::ZERO, DVec3::Z);
    };
    let cylinders: Vec<&(u32, FaceInfo)> = infos
        .iter()
        .filter(|(_, i)| i.kind == SurfaceKind::Cylinder)
        .collect();
    let planes: Vec<&(u32, FaceInfo)> = infos
        .iter()
        .filter(|(_, i)| i.kind == SurfaceKind::Plane)
        .collect();
    let centroid = infos
        .iter()
        .map(|(_, i)| i.centroid * i.area)
        .sum::<DVec3>()
        / infos.iter().map(|(_, i)| i.area).sum::<f64>().max(1e-12);
    match &f.kind {
        PmiFeatureKind::Hole { form, .. } => {
            let main = cylinders
                .iter()
                .min_by(|a, b| a.1.radius.total_cmp(&b.1.radius))
                .copied();
            if let Some((face, c)) = main {
                let axis = c.axis_dir;
                // Entry: the end of the hole farthest along the side the
                // hole opens to (where its counterbore or the top is).
                let (lo, hi) = infos
                    .iter()
                    .map(|(g, _)| axial(shape, edges, *g, c.axis_origin, axis))
                    .fold((f64::INFINITY, f64::NEG_INFINITY), |a, b| {
                        (a.0.min(b.0), a.1.max(b.1))
                    });
                sizes.insert("diameter".into(), 2.0 * c.radius);
                let (mlo, mhi) = axial(shape, edges, *face, c.axis_origin, axis);
                sizes.insert("depth".into(), hi - lo);
                if let Some((_, big)) = cylinders
                    .iter()
                    .copied()
                    .max_by(|a, b| a.1.radius.total_cmp(&b.1.radius))
                    .filter(|b| b.1.radius > c.radius + 1e-6)
                {
                    sizes.insert("counterbore_diameter".into(), 2.0 * big.radius);
                    let (blo, bhi) = axial(
                        shape,
                        edges,
                        cylinders
                            .iter()
                            .find(|x| x.1.radius == big.radius)
                            .unwrap()
                            .0,
                        c.axis_origin,
                        axis,
                    );
                    sizes.insert("counterbore_depth".into(), bhi - blo);
                }
                if matches!(form, HoleForm::Countersink | HoleForm::Counterdrill) {
                    // The cone's widest circle and its angle.
                    if let Some((cone, _)) = infos.iter().find(|(_, i)| i.kind == SurfaceKind::Cone)
                    {
                        let circles: Vec<(f64, f64)> = edges
                            .get(*cone as usize)
                            .into_iter()
                            .flatten()
                            .filter_map(|e| shape.edge_info(*e).ok())
                            .filter(|e| e.kind == CurveKind::Circle)
                            .map(|e| (e.radius, (e.center - c.axis_origin).dot(axis)))
                            .collect();
                        if let (Some(a), Some(b)) = (
                            circles.iter().max_by(|x, y| x.0.total_cmp(&y.0)),
                            circles.iter().min_by(|x, y| x.0.total_cmp(&y.0)),
                        ) && (a.1 - b.1).abs() > 1e-9
                        {
                            sizes.insert("countersink_diameter".into(), 2.0 * a.0);
                            sizes.insert(
                                "countersink_angle".into(),
                                2.0 * ((a.0 - b.0) / (a.1 - b.1).abs()).atan(),
                            );
                        }
                    }
                }
                let _ = (mlo, mhi);
                let through = matches!(f.kind, PmiFeatureKind::Hole { through: true, .. });
                // A through hole opens at both ends: anchor it on the end
                // seen from the front, top or right. A blind hole opens
                // away from its bottom, where most of its faces are.
                let (axis, lo, hi) = if through && facing(axis) < 0.0 {
                    (-axis, -hi, -lo)
                } else {
                    (axis, lo, hi)
                };
                let entry = if through || (centroid - c.axis_origin).dot(axis) < (lo + hi) / 2.0 {
                    hi
                } else {
                    lo
                };
                return (sizes, c.axis_origin + axis * entry, axis);
            }
        }
        PmiFeatureKind::Boss | PmiFeatureKind::Cylinder => {
            if let Some((face, c)) = cylinders.first().copied() {
                sizes.insert("diameter".into(), 2.0 * c.radius);
                let (lo, hi) = axial(shape, edges, *face, c.axis_origin, c.axis_dir);
                sizes.insert("length".into(), hi - lo);
                return (sizes, c.axis_origin + c.axis_dir * hi, c.axis_dir);
            }
        }
        PmiFeatureKind::Slot { .. } => {
            if cylinders.len() >= 2 {
                let (a, b) = (&cylinders[0].1, &cylinders[1].1);
                let d = b.axis_origin - a.axis_origin;
                let d = d - a.axis_dir * d.dot(a.axis_dir);
                sizes.insert("width".into(), 2.0 * a.radius);
                sizes.insert("length".into(), d.length() + 2.0 * a.radius);
                let (lo, hi) = axial(shape, edges, cylinders[0].0, a.axis_origin, a.axis_dir);
                sizes.insert("depth".into(), hi - lo);
                let mid = a.axis_origin + d * 0.5;
                return (sizes, mid + a.axis_dir * hi, a.axis_dir);
            }
        }
        PmiFeatureKind::Width | PmiFeatureKind::Notch => {
            if planes.len() >= 2 {
                let (a, b) = (&planes[0].1, &planes[1].1);
                sizes.insert("width".into(), (b.point - a.point).dot(a.normal).abs());
                return (sizes, (a.centroid + b.centroid) * 0.5, a.normal);
            }
        }
        PmiFeatureKind::Pocket { .. } => {
            // Depth from the walls' extent along the pocket's axis.
            if planes.len() >= 2 {
                let axis = planes[0]
                    .1
                    .normal
                    .cross(planes[1].1.normal)
                    .normalize_or_zero();
                let axis = if axis == DVec3::ZERO {
                    planes
                        .iter()
                        .find(|p| p.1.normal.cross(planes[0].1.normal).length() > 1e-3)
                        .map_or(DVec3::Z, |p| {
                            p.1.normal.cross(planes[0].1.normal).normalize()
                        })
                } else {
                    axis
                };
                let (lo, hi) = planes
                    .iter()
                    .filter(|p| p.1.normal.dot(axis).abs() < 1e-6)
                    .map(|p| axial(shape, edges, p.0, centroid, axis))
                    .fold((f64::INFINITY, f64::NEG_INFINITY), |a, b| {
                        (a.0.min(b.0), a.1.max(b.1))
                    });
                if lo.is_finite() {
                    sizes.insert("depth".into(), hi - lo);
                }
                return (sizes, centroid, axis);
            }
        }
        PmiFeatureKind::Cone => {
            // The included angle: the surface leans by half of it.
            let lean = first.normal.dot(first.axis_dir).abs().min(1.0).asin();
            sizes.insert("angle".into(), 2.0 * lean);
            return (sizes, first.axis_origin, first.axis_dir);
        }
        PmiFeatureKind::Sphere => {
            sizes.insert("diameter".into(), 2.0 * first.radius);
            return (sizes, first.axis_origin, first.normal);
        }
        PmiFeatureKind::Fillet => {
            sizes.insert("radius".into(), first.radius);
        }
        PmiFeatureKind::Chamfer => {
            let longest = edges
                .get(*faces.first().unwrap_or(&0) as usize)
                .into_iter()
                .flatten()
                .filter_map(|e| shape.edge_info(*e).ok())
                .map(|e| e.length)
                .fold(0.0, f64::max);
            let width = if first.kind == SurfaceKind::Cone {
                faces
                    .first()
                    .and_then(|f| super::recognize::slant_width(shape, *f, &edges[*f as usize]))
            } else {
                (longest > 0.0).then(|| first.area / longest)
            };
            if let Some(width) = width {
                sizes.insert("width".into(), width);
            }
        }
        _ => {}
    }
    (sizes, centroid, first.normal)
}

impl Ctx<'_> {
    fn feature_prim(&self, id: u32) -> Option<Prim> {
        let f = self.features.get(&id)?;
        if f.dangling {
            return None;
        }
        let a = DVec3::from_array(f.anchor);
        let d = DVec3::from_array(f.direction);
        Some(match f.form {
            "axis" => Prim::Axis { p: a, d },
            "plane" => Prim::Plane { p: a, n: d },
            _ => Prim::Point(a),
        })
    }

    fn target_prim(&self, t: &Target) -> Result<Prim, String> {
        match t {
            Target::Feature { id } => self
                .feature_prim(*id)
                .ok_or_else(|| format!("feature {id} no longer exists")),
            Target::Topology { reference } => Ok(match resolve(self.state, reference)? {
                Resolved::Face { info, .. } => match info.kind {
                    SurfaceKind::Plane => Prim::Plane {
                        p: info.point,
                        n: info.normal,
                    },
                    SurfaceKind::Cylinder | SurfaceKind::Cone => Prim::Axis {
                        p: info.axis_origin
                            + info.axis_dir * (info.centroid - info.axis_origin).dot(info.axis_dir),
                        d: info.axis_dir,
                    },
                    _ => Prim::Point(info.centroid),
                },
                Resolved::Edge { info, .. } => match info.kind {
                    CurveKind::Circle => Prim::Axis {
                        p: info.center,
                        d: info.axis,
                    },
                    CurveKind::Line => Prim::Axis {
                        p: info.mid,
                        d: (info.end - info.start).normalize_or_zero(),
                    },
                    _ => Prim::Point(info.mid),
                },
                Resolved::Plane(p) => Prim::Plane {
                    p: p.origin,
                    n: p.normal,
                },
                Resolved::Axis { origin, dir } => Prim::Axis { p: origin, d: dir },
                other => Prim::Point(other.point()?),
            }),
            Target::Component { .. } => {
                Err("component targets are evaluated in the assembly".into())
            }
        }
    }

    fn len(&self, mm: f64) -> String {
        format_length(self.units, mm)
    }

    fn angle(&self, rad: f64) -> String {
        format_angle(self.units, rad)
    }

    fn toleranced(&self, value: f64, tol: &Tolerance, angle: bool) -> (String, bool) {
        toleranced(self.units, value, tol, angle)
    }

    /// Hole callout lines: `4X ⌀6.6 THRU`, `⌴ ⌀11 ↧6.5`, `⌵ ⌀12 X 90°`.
    fn hole_callout(
        &self,
        f: &PmiFeature,
        s: &FeatureState,
        tol: &Tolerance,
        count: usize,
    ) -> Vec<String> {
        let PmiFeatureKind::Hole {
            form,
            through,
            thread,
        } = &f.kind
        else {
            return vec![];
        };
        let d = s.sizes.get("diameter").copied().unwrap_or(0.0);
        let (main, _) = self.toleranced(d, tol, false);
        let prefix = if count > 1 {
            format!("{count}X ")
        } else {
            String::new()
        };
        let depth = if *through {
            " THRU".to_string()
        } else {
            s.sizes
                .get("depth")
                .map(|x| format!(" ↧{}", self.len(*x)))
                .unwrap_or_default()
        };
        let mut lines = vec![match thread {
            Some(t) => format!("{prefix}{t}{depth}"),
            None => format!("{prefix}⌀{main}{depth}"),
        }];
        match form {
            HoleForm::Counterbore | HoleForm::Counterdrill => {
                if let (Some(cd), Some(cdp)) = (
                    s.sizes.get("counterbore_diameter"),
                    s.sizes.get("counterbore_depth"),
                ) {
                    lines.push(format!("⌴ ⌀{} ↧{}", self.len(*cd), self.len(*cdp)));
                }
            }
            HoleForm::Countersink => {
                if let (Some(cd), Some(a)) = (
                    s.sizes.get("countersink_diameter"),
                    s.sizes.get("countersink_angle"),
                ) {
                    lines.push(format!("⌵ ⌀{} X {}", self.len(*cd), self.angle(*a)));
                }
            }
            HoleForm::Simple => {}
        }
        lines
    }
}

pub fn format_length(units: Units, mm: f64) -> String {
    format!("{:.*}", units.decimals as usize, mm / units.length.mm())
}

pub fn format_angle(units: Units, rad: f64) -> String {
    match units.angle {
        crate::units::AngleUnit::Rad => format!("{rad:.4}"),
        _ => format!(
            "{:.*}°",
            (units.decimals as usize).saturating_sub(1),
            rad.to_degrees()
        ),
    }
}

/// The value with its tolerance, as text; `boxed` for basic values.
pub fn toleranced(units: Units, value: f64, tol: &Tolerance, angle: bool) -> (String, bool) {
    let v = if angle {
        format_angle(units, value)
    } else {
        format_length(units, value)
    };
    let l = |x: f64| {
        if angle {
            format_angle(units, x)
        } else {
            format_length(units, x)
        }
    };
    match tol {
        Tolerance::None | Tolerance::General => (v, false),
        Tolerance::Basic => (v, true),
        Tolerance::Symmetric { value: t } => (format!("{v} ±{}", l(*t)), false),
        Tolerance::Bilateral { plus, minus } => {
            (format!("{v} +{}/-{}", l(*plus), l(minus.abs())), false)
        }
        Tolerance::Limit { plus, minus } => (
            format!("{}/{}", l(value + plus), l(value - minus.abs())),
            false,
        ),
        Tolerance::Min => (format!("{v} MIN"), false),
        Tolerance::Max => (format!("{v} MAX"), false),
        Tolerance::Fit {
            hole,
            shaft,
            display,
        } => {
            let classes = match (hole, shaft) {
                (Some(h), Some(s)) => format!("{h}/{s}"),
                (Some(c), None) | (None, Some(c)) => c.clone(),
                (None, None) => String::new(),
            };
            let limits = hole
                .as_ref()
                .or(shaft.as_ref())
                .and_then(|c| super::fits::deviations(c, value).ok())
                .map(|(hi, lo)| format!("({}/{})", l(value + hi), l(value + lo)));
            let text = match (display, limits) {
                (FitDisplay::Classes, _) | (_, None) => format!("{v} {classes}"),
                (FitDisplay::ClassesWithTolerance, Some(x)) => format!("{v} {classes} {x}"),
                (FitDisplay::ToleranceOnly, Some(x)) => format!("{v} {x}"),
            };
            (text, false)
        }
    }
}

pub fn frame_rows(rows: &[GtolRow]) -> Vec<FrameRow> {
    let modifiers = |m: &[Modifier]| m.iter().map(|m| m.symbol()).collect::<String>();
    rows.iter()
        .map(|r| FrameRow {
            symbol: r.characteristic.symbol().to_string(),
            tolerance: format!(
                "{}{}{}",
                if r.diameter { "⌀" } else { "" },
                r.tolerance,
                modifiers(&r.modifiers)
            ),
            datums: r
                .datums
                .iter()
                .map(|d| {
                    format!(
                        "{}{}",
                        d.label,
                        d.modifier
                            .map(|m| m.symbol().to_string())
                            .unwrap_or_default()
                    )
                })
                .collect(),
        })
        .collect()
}

/// Distance between two primitives, and the two points it runs between.
pub fn distance(a: Prim, b: Prim) -> Result<(f64, DVec3, DVec3), String> {
    let pa = a.point();
    let pb = b.point();
    Ok(match (a, b) {
        (Prim::Plane { p, n }, Prim::Plane { p: q, n: m }) => {
            if n.cross(m).length() > 1e-6 {
                return Err("the planes aren't parallel; measure an angle".into());
            }
            let d = (q - p).dot(n);
            (d.abs(), q - n * d, q)
        }
        (Prim::Plane { p, n }, other) => {
            let q = other.point();
            let d = (q - p).dot(n);
            (d.abs(), q - n * d, q)
        }
        (other, Prim::Plane { p, n }) => {
            let q = other.point();
            let d = (q - p).dot(n);
            (d.abs(), q, q - n * d)
        }
        (Prim::Axis { p, d }, Prim::Axis { p: q, d: e }) if d.cross(e).length() < 1e-6 => {
            let w = q - p;
            let perp = w - d * w.dot(d);
            (perp.length(), pb - perp, pb)
        }
        (Prim::Axis { p, d }, Prim::Point(q)) | (Prim::Point(q), Prim::Axis { p, d }) => {
            let w = q - p;
            let foot = p + d * w.dot(d);
            ((q - foot).length(), foot, q)
        }
        _ => ((pb - pa).length(), pa, pb),
    })
}

pub fn direction(p: Prim) -> Option<DVec3> {
    match p {
        Prim::Plane { n, .. } => Some(n),
        Prim::Axis { d, .. } => Some(d),
        Prim::Point(_) => None,
    }
}

/// Evaluate every feature and annotation.
pub fn evaluate(pmi: &Pmi, state: &State, units: Units) -> PmiState {
    let shape = state.everything().map(|b| &b.shape);
    let size = shape.and_then(|s| s.bbox()).map_or(100.0, |b| b.diagonal());
    let text_height = pmi
        .settings
        .text_height
        .unwrap_or((size * 0.025).clamp(1.5, 25.0));
    let mut ctx = Ctx {
        state,
        shape,
        features: BTreeMap::new(),
        units,
        corners: shape
            .and_then(|s| s.bbox())
            .map(|b| {
                (0..8)
                    .map(|i| {
                        DVec3::new(
                            if i & 1 == 0 { b.min.x } else { b.max.x },
                            if i & 2 == 0 { b.min.y } else { b.max.y },
                            if i & 4 == 0 { b.min.z } else { b.max.z },
                        )
                    })
                    .collect()
            })
            .unwrap_or_default(),
    };
    let edges = match shape {
        Some(s) if !pmi.features.is_empty() => s.face_edges(),
        _ => Vec::new(),
    };
    let mut lookup = FaceLookup::new(state);
    for f in &pmi.features {
        let faces = super::recognize::resolve_faces(&mut lookup, f);
        let (sizes, anchor, dir) = match (&faces, ctx.shape) {
            (Some(faces), Some(s)) if !faces.is_empty() => measure_feature(s, &edges, f, faces),
            _ => (BTreeMap::new(), DVec3::ZERO, DVec3::Z),
        };
        ctx.features.insert(
            f.id,
            FeatureState {
                id: f.id,
                dangling: faces.is_none(),
                faces: faces.unwrap_or_default(),
                sizes,
                anchor: arr(anchor),
                direction: arr(dir),
                form: match f.kind {
                    PmiFeatureKind::Hole { .. }
                    | PmiFeatureKind::Boss
                    | PmiFeatureKind::Cylinder
                    | PmiFeatureKind::Cone
                    | PmiFeatureKind::Slot { .. } => "axis",
                    PmiFeatureKind::Width
                    | PmiFeatureKind::Notch
                    | PmiFeatureKind::Plane
                    | PmiFeatureKind::Chamfer => "plane",
                    _ => "point",
                },
            },
        );
    }
    let views = current_views(pmi, state);
    let mut stack: BTreeMap<Option<u32>, Vec<[f64; 4]>> = BTreeMap::new();
    let annotations = pmi
        .annotations
        .iter()
        .map(|a| annotation(&ctx, pmi, &views, a, text_height, &mut stack))
        .collect();
    PmiState {
        features: ctx.features.into_values().collect(),
        annotations,
        views,
        text_height,
    }
}

/// Every annotation view, with a custom view made on a plane or planar face
/// turned to follow it as the model changes. Its up direction stays as
/// close as it can to the one it was made with. A view whose plane is gone
/// keeps its last direction.
pub fn current_views(pmi: &Pmi, state: &State) -> Vec<AnnotationView> {
    let mut views = pmi.all_views();
    for v in &mut views {
        let Some(r) = &v.plane else { continue };
        let Ok(plane) = resolve(state, r).and_then(|x| x.plane()) else {
            continue;
        };
        let mut n = plane.normal.normalize_or_zero();
        if n == DVec3::ZERO {
            continue;
        }
        let was = DVec3::from_array(v.normal);
        if n.dot(was) < 0.0 {
            n = -n;
        }
        let up = DVec3::from_array(v.up);
        let mut u = up - n * up.dot(n);
        if u.length() < 1e-6 {
            u = n.cross(plane.x_dir);
        }
        v.normal = arr(n);
        v.up = arr(u.normalize_or(DVec3::Y));
    }
    views
}

fn annotation(
    ctx: &Ctx,
    pmi: &Pmi,
    views: &[AnnotationView],
    a: &Annotation3d,
    h: f64,
    stack: &mut BTreeMap<Option<u32>, Vec<[f64; 4]>>,
) -> AnnotationState {
    let view = a.view.and_then(|v| views.iter().find(|x| x.id == v));
    let (normal, up) = view.map_or((DVec3::ZERO, DVec3::Y), |v| {
        (DVec3::from_array(v.normal), DVec3::from_array(v.up))
    });
    let right = if normal == DVec3::ZERO {
        DVec3::X
    } else {
        up.cross(normal).normalize_or(DVec3::X)
    };
    let mut out = AnnotationState {
        id: a.id,
        kind: a.kind.type_name(),
        text: Vec::new(),
        rows: Vec::new(),
        boxed: false,
        nominal: None,
        anchor: [0.0; 3],
        at: [0.0; 3],
        normal: arr(normal),
        up: arr(up),
        ends: None,
        view: a.view,
        hidden: a.hidden,
        dangling: false,
        error: None,
    };
    let result: Result<DVec3, String> = (|| {
        let feature = |id: u32| -> Result<(&PmiFeature, &FeatureState), String> {
            let f = pmi
                .feature(id)
                .ok_or_else(|| format!("feature {id} is missing"))?;
            let s = ctx.features.get(&id).ok_or("feature not evaluated")?;
            if s.dangling {
                return Err(format!("{} no longer exists", f.name));
            }
            Ok((f, s))
        };
        let target_point =
            |t: &Target| -> Result<DVec3, String> { Ok(ctx.target_prim(t)?.point()) };
        Ok(match &a.kind {
            AnnotationKind3d::Size {
                feature: id,
                tolerance,
                size,
            } => {
                let (f, s) = feature(*id)?;
                let count = if f.pattern.is_some() {
                    f.members.len().max(1)
                } else {
                    1
                };
                // A pattern's size is its first member's.
                let s = match f.members.first().and_then(|m| ctx.features.get(m)) {
                    Some(m) if f.pattern.is_some() => m,
                    _ => s,
                };
                let key = if size.is_empty() {
                    match f.kind {
                        PmiFeatureKind::Fillet => "radius",
                        PmiFeatureKind::Width | PmiFeatureKind::Notch | PmiFeatureKind::Chamfer => {
                            "width"
                        }
                        PmiFeatureKind::Pocket { .. } => "depth",
                        PmiFeatureKind::Slot { .. } => "width",
                        PmiFeatureKind::Cone => "angle",
                        _ => "diameter",
                    }
                } else {
                    size.as_str()
                };
                let v = *s
                    .sizes
                    .get(key)
                    .ok_or_else(|| format!("{} has no {key}", f.name))?;
                out.nominal = Some(v);
                if matches!(f.kind, PmiFeatureKind::Hole { .. }) && size.is_empty() {
                    out.text = ctx.hole_callout(f, s, tolerance, count);
                } else {
                    let (t, boxed) = ctx.toleranced(v, tolerance, key.contains("angle"));
                    let prefix = match key {
                        "diameter" | "counterbore_diameter" | "countersink_diameter" => "⌀",
                        "radius" => "R",
                        _ => "",
                    };
                    let count = if count > 1 {
                        format!("{count}X ")
                    } else {
                        String::new()
                    };
                    out.text = vec![format!("{count}{prefix}{t}")];
                    out.boxed = boxed;
                }
                DVec3::from_array(s.anchor)
            }
            AnnotationKind3d::Location {
                from,
                to,
                tolerance,
                measured,
            } => {
                let (pa, pb) = (ctx.target_prim(from)?, ctx.target_prim(to)?);
                let (mut d, a0, b0) = distance(pa, pb)?;
                if matches!(measured, Measured::Horizontal | Measured::Vertical) {
                    let axis = if *measured == Measured::Horizontal {
                        right
                    } else {
                        up
                    };
                    d = (b0 - a0).dot(axis).abs();
                }
                out.nominal = Some(d);
                let (t, boxed) = ctx.toleranced(d, tolerance, false);
                out.text = vec![t];
                out.boxed = boxed;
                out.ends = Some([arr(a0), arr(b0)]);
                (a0 + b0) * 0.5
            }
            AnnotationKind3d::Angle {
                from,
                to,
                tolerance,
            } => {
                let (pa, pb) = (ctx.target_prim(from)?, ctx.target_prim(to)?);
                let (da, db) = (
                    direction(pa).ok_or("pick planes, edges or axes for an angle")?,
                    direction(pb).ok_or("pick planes, edges or axes for an angle")?,
                );
                let ang = da.angle_between(db);
                let ang = ang.min(std::f64::consts::PI - ang);
                out.nominal = Some(ang);
                let (t, boxed) = ctx.toleranced(ang, tolerance, true);
                out.text = vec![t];
                out.boxed = boxed;
                out.ends = Some([arr(pa.point()), arr(pb.point())]);
                (pa.point() + pb.point()) * 0.5
            }
            AnnotationKind3d::Datum { label, target } => {
                out.text = vec![label.clone()];
                out.boxed = true;
                target_point(target)?
            }
            AnnotationKind3d::DatumTarget {
                label,
                size,
                point,
                target,
                ..
            } => {
                target_point(target)?;
                out.text = if size.is_empty() {
                    vec![label.clone()]
                } else {
                    vec![size.clone(), label.clone()]
                };
                DVec3::from_array(*point)
            }
            AnnotationKind3d::Gtol {
                target,
                rows,
                above,
            } => {
                out.rows = frame_rows(rows);
                if !above.is_empty() {
                    out.text = vec![above.clone()];
                }
                target_point(target)?
            }
            AnnotationKind3d::Note { text, leader } => {
                out.text = text.lines().map(str::to_string).collect();
                match leader {
                    Some(t) => target_point(t)?,
                    None => a.at.map(DVec3::from_array).unwrap_or(DVec3::ZERO),
                }
            }
            AnnotationKind3d::SurfaceFinish {
                target,
                roughness,
                method,
                lay,
                ..
            } => {
                out.text = [method.clone(), roughness.clone(), lay.clone()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect();
                target_point(target)?
            }
            AnnotationKind3d::Weld {
                target,
                tail,
                arrow,
                ..
            } => {
                let size = arrow.as_ref().map(|s| s.size.clone()).unwrap_or_default();
                out.text = [size, tail.clone()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect();
                target_point(target)?
            }
        })
    })();
    let anchor = match result {
        Ok(p) => p,
        Err(e) => {
            out.dangling = true;
            out.error = Some(e);
            a.at.map(DVec3::from_array).unwrap_or(DVec3::ZERO)
        }
    };
    out.anchor = arr(anchor);
    // In a view, text lies on the part's face toward the viewer, so each
    // view's labels stay on their own side and don't cross other views'.
    let depth = (normal != DVec3::ZERO && !ctx.corners.is_empty()).then(|| {
        ctx.corners
            .iter()
            .map(|c| c.dot(normal))
            .fold(f64::MIN, f64::max)
            + h * 0.5
    });
    out.at = place(
        stack.entry(a.view).or_default(),
        &out,
        anchor,
        LabelFrame {
            up,
            right,
            h,
            front: depth.map(|d| (normal, d)),
        },
        a.at,
    );
    out
}

/// A view's directions for laying out labels.
#[derive(Debug, Clone, Copy)]
pub struct LabelFrame {
    pub up: DVec3,
    pub right: DVec3,
    /// Text height, mm.
    pub h: f64,
    /// Move text along this normal to this depth.
    pub front: Option<(DVec3, f64)>,
}

/// Where a label's text goes: where the user put it, else above and right
/// of its anchor, lifted until it clears the labels already `placed` in its
/// view (boxes in view coordinates, which this adds to).
pub fn place(
    placed: &mut Vec<[f64; 4]>,
    label: &AnnotationState,
    anchor: DVec3,
    frame: LabelFrame,
    at: Option<[f64; 3]>,
) -> [f64; 3] {
    let LabelFrame {
        up,
        right,
        h,
        front,
    } = frame;
    let (w, ht) = label_size(label, h);
    let at = match at {
        Some(p) => DVec3::from_array(p),
        None => {
            let mut at = anchor + up * (h * 2.5) + right * (h * 2.0);
            if let Some((n, d)) = front {
                at += n * (d - at.dot(n));
            }
            for _ in 0..200 {
                let (x, y) = (at.dot(right), at.dot(up));
                let clear = placed
                    .iter()
                    .all(|b| x + w <= b[0] || b[2] <= x || y + ht <= b[1] || b[3] <= y);
                if clear {
                    break;
                }
                at += up * (h * 0.6);
            }
            at
        }
    };
    let (x, y) = (at.dot(right), at.dot(up));
    // A little margin keeps neighbours from touching.
    placed.push([x - h * 0.3, y - h * 0.3, x + w + h * 0.3, y + ht + h * 0.3]);
    arr(at)
}

/// A label's width and height in its plane, from its text or frame cells,
/// for keeping labels apart. The drafting font is about 0.65 h per glyph.
pub fn label_size(a: &AnnotationState, h: f64) -> (f64, f64) {
    let glyphs = |t: &str| t.chars().count() as f64 * 0.65 * h;
    let text = a.text.iter().map(|t| glyphs(t)).fold(0.0, f64::max);
    let frame = a
        .rows
        .iter()
        .map(|r| {
            let cells = 1 + 1 + r.datums.len();
            glyphs(&r.tolerance) + glyphs(&r.datums.concat()) + cells as f64 * 0.8 * h + 1.5 * h
        })
        .fold(0.0, f64::max);
    let lines = a.text.len() + a.rows.len();
    let w = text.max(frame).max(h);
    (
        w + if a.boxed { h * 0.8 } else { 0.0 },
        lines.max(1) as f64 * 1.6 * h,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distances_between_primitives() {
        let plane = Prim::Plane {
            p: DVec3::ZERO,
            n: DVec3::Z,
        };
        let axis = Prim::Axis {
            p: DVec3::new(0.0, 0.0, 7.0),
            d: DVec3::X,
        };
        assert!((distance(plane, axis).unwrap().0 - 7.0).abs() < 1e-12);
        let other = Prim::Plane {
            p: DVec3::new(0.0, 0.0, 3.0),
            n: DVec3::NEG_Z,
        };
        assert!((distance(plane, other).unwrap().0 - 3.0).abs() < 1e-12);
        let tilted = Prim::Plane {
            p: DVec3::ZERO,
            n: DVec3::X,
        };
        assert!(distance(plane, tilted).is_err());
        let a2 = Prim::Axis {
            p: DVec3::new(0.0, 4.0, 7.0),
            d: DVec3::NEG_X,
        };
        assert!((distance(axis, a2).unwrap().0 - 4.0).abs() < 1e-12);
    }
}
