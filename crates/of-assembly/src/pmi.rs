//! PMI in assemblies: annotations on component faces, laid out in the
//! assembly frame, and auto pair tolerances, which give mating pins and
//! holes matching ISO 286 fits in their own parts.

use std::path::PathBuf;

use of_mate::DVec3;
use of_model::Units;
use of_model::pmi::evaluate::{
    AnnotationState, LabelFrame, Prim, distance, format_length, frame_rows, place, toleranced,
};
use of_model::pmi::{
    Annotation3d, AnnotationKind3d, FitDisplay, Measured, PmiFeature, PmiFeatureKind, Target,
    Tolerance,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::geometry::Geo;
use crate::{Assembly, CompRef, Loaded, MateKind};

fn arr(v: DVec3) -> [f64; 3] {
    v.to_array()
}

fn prim(g: &Geo) -> Prim {
    match g {
        Geo::Plane { origin, normal, .. } => Prim::Plane {
            p: *origin,
            n: *normal,
        },
        Geo::Line { origin, dir, .. }
        | Geo::Cylinder { origin, dir, .. }
        | Geo::Cone { origin, dir } => Prim::Axis {
            p: *origin,
            d: *dir,
        },
        Geo::Sphere { center, .. } | Geo::Circle { center, .. } => Prim::Point(*center),
        Geo::Point(p) => Prim::Point(*p),
        Geo::Curve { points, .. } => Prim::Point(points.first().copied().unwrap_or(DVec3::ZERO)),
    }
}

fn comp_ref(t: &Target) -> Result<CompRef, String> {
    match t {
        Target::Component {
            component,
            reference,
        } => Ok(CompRef {
            component: component.clone(),
            entity: reference.clone(),
        }),
        Target::Topology { reference } => Ok(CompRef {
            component: vec![],
            entity: reference.clone(),
        }),
        Target::Feature { .. } => {
            Err("assembly annotations target component faces, not features".into())
        }
    }
}

/// Lay out the assembly's annotations in its frame.
pub fn evaluate(asm: &mut Assembly) -> Vec<AnnotationState> {
    let pmi = asm.doc.pmi.clone();
    let units: Units = asm.doc.units;
    let views = pmi.all_views();
    let text_height = pmi.settings.text_height.unwrap_or(3.0);
    let mut placed: std::collections::BTreeMap<Option<u32>, Vec<[f64; 4]>> = Default::default();
    pmi.annotations
        .iter()
        .map(|a| {
            let view = a.view.and_then(|v| views.iter().find(|x| x.id == v));
            let (normal, up) = view.map_or((DVec3::ZERO, DVec3::Y), |v| {
                (DVec3::from_array(v.normal), DVec3::from_array(v.up))
            });
            let mut out = AnnotationState {
                id: a.id,
                kind: a.kind.type_name(),
                text: vec![],
                rows: vec![],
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
            let mut locate = |t: &Target| -> Result<Prim, String> {
                Ok(prim(&asm.world_geometry(&comp_ref(t)?)?))
            };
            let r: Result<DVec3, String> = (|| {
                Ok(match &a.kind {
                    AnnotationKind3d::Location {
                        from,
                        to,
                        tolerance,
                        ..
                    } => {
                        let (pa, pb) = (locate(from)?, locate(to)?);
                        let (d, p, q) = distance(pa, pb)?;
                        out.nominal = Some(d);
                        let (t, boxed) = toleranced(units, d, tolerance, false);
                        out.text = vec![t];
                        out.boxed = boxed;
                        out.ends = Some([arr(p), arr(q)]);
                        (p + q) * 0.5
                    }
                    AnnotationKind3d::Datum { label, target } => {
                        out.text = vec![label.clone()];
                        out.boxed = true;
                        locate(target)?.point()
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
                        locate(target)?.point()
                    }
                    AnnotationKind3d::Note { text, leader } => {
                        out.text = text.lines().map(str::to_string).collect();
                        match leader {
                            Some(t) => locate(t)?.point(),
                            None => a.at.map(DVec3::from_array).unwrap_or(DVec3::ZERO),
                        }
                    }
                    AnnotationKind3d::SurfaceFinish {
                        target, roughness, ..
                    } => {
                        out.text = vec![roughness.clone()];
                        locate(target)?.point()
                    }
                    AnnotationKind3d::Weld { target, tail, .. } => {
                        out.text = vec![tail.clone()];
                        locate(target)?.point()
                    }
                    other => {
                        return Err(format!("{} annotations belong in parts", other.type_name()));
                    }
                })
            })();
            let anchor = match r {
                Ok(p) => p,
                Err(e) => {
                    out.dangling = true;
                    out.error = Some(e);
                    DVec3::ZERO
                }
            };
            out.anchor = arr(anchor);
            let right = if normal == DVec3::ZERO {
                DVec3::X
            } else {
                up.cross(normal).normalize_or(DVec3::X)
            };
            out.at = place(
                placed.entry(a.view).or_default(),
                &out,
                anchor,
                LabelFrame {
                    up,
                    right,
                    h: text_height,
                    front: None,
                },
                a.at,
            );
            out
        })
        .collect()
}

/// How a pin should fit its hole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[schemars(rename = "PairFit")]
pub enum FitKind {
    /// Slides or turns freely: H7/g6.
    #[default]
    Clearance,
    /// Located accurately, assembled by hand: H7/k6.
    Transition,
    /// Pressed in: H7/p6.
    Interference,
}

impl FitKind {
    pub fn classes(self) -> (&'static str, &'static str) {
        match self {
            FitKind::Clearance => ("H7", "g6"),
            FitKind::Transition => ("H7", "k6"),
            FitKind::Interference => ("H7", "p6"),
        }
    }
}

/// A proposed matching tolerance on a pin and its hole.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PairProposal {
    pub mate: u32,
    pub mate_name: String,
    /// Nominal diameter, mm.
    pub diameter: f64,
    pub hole: CompRef,
    pub pin: CompRef,
    pub hole_class: String,
    pub shaft_class: String,
    /// The part files the tolerances go into.
    pub hole_file: PathBuf,
    pub pin_file: PathBuf,
}

/// Pins and holes joined by concentric mates, with the fit for each.
pub fn pair_tolerances(asm: &mut Assembly, fit: FitKind) -> Vec<PairProposal> {
    let (h, s) = fit.classes();
    let mates = asm.doc.mates.clone();
    let mut out = Vec::new();
    for m in &mates {
        let MateKind::Concentric { a, b, .. } = &m.kind else {
            continue;
        };
        let (Ok(ga), Ok(gb)) = (asm.world_geometry(a), asm.world_geometry(b)) else {
            continue;
        };
        let (Geo::Cylinder { radius: ra, .. }, Geo::Cylinder { radius: rb, .. }) = (&ga, &gb)
        else {
            continue;
        };
        // A pair of the same nominal size; the hollow one is the hole.
        if (ra - rb).abs() > 0.05 * ra.max(*rb) {
            continue;
        }
        let mut hollow = |r: &CompRef| -> Option<bool> {
            let c = asm.doc.component(r.component.first()?)?.clone();
            let Loaded::Part(p) = asm.load(&c) else {
                return None;
            };
            match of_model::resolve(p.state(), &r.entity).ok()? {
                of_model::Resolved::Face { info, .. } => {
                    let d = info.point - info.axis_origin;
                    let radial = d - info.axis_dir * d.dot(info.axis_dir);
                    Some(radial.dot(info.normal) < 0.0)
                }
                _ => None,
            }
        };
        let (hole, pin) = match (hollow(a), hollow(b)) {
            (Some(true), Some(false)) => (a, b),
            (Some(false), Some(true)) => (b, a),
            _ => continue,
        };
        let file = |r: &CompRef| -> Option<PathBuf> {
            let c = asm.doc.component(r.component.first()?)?;
            Some(asm.file_of(c))
        };
        let (Some(hole_file), Some(pin_file)) = (file(hole), file(pin)) else {
            continue;
        };
        out.push(PairProposal {
            mate: m.id,
            mate_name: m.name.clone(),
            diameter: 2.0 * ra.max(*rb),
            hole: hole.clone(),
            pin: pin.clone(),
            hole_class: h.into(),
            shaft_class: s.into(),
            hole_file,
            pin_file,
        });
    }
    out
}

/// Write a proposal's size tolerances into the two part files: the face's
/// feature gets a Size dimension with the fit (a feature is made by hand when
/// none was recognised). Returns the files written.
pub fn apply_pair(p: &PairProposal) -> Result<Vec<PathBuf>, String> {
    let mut written = Vec::new();
    for (path, face, class, hole) in [
        (&p.hole_file, &p.hole.entity, &p.hole_class, true),
        (&p.pin_file, &p.pin.entity, &p.shaft_class, false),
    ] {
        let mut doc = of_model::file::load(path)?;
        let feature = match doc
            .pmi
            .features
            .iter()
            .find(|f| f.pattern.is_none() && f.faces.contains(face))
        {
            Some(f) => f.id,
            None => {
                let id = doc.pmi.take_id();
                let kind = if hole {
                    PmiFeatureKind::Hole {
                        form: Default::default(),
                        through: true,
                        thread: None,
                    }
                } else {
                    PmiFeatureKind::Cylinder
                };
                let name = doc.pmi.next_name(&kind);
                doc.pmi.features.push(PmiFeature {
                    id,
                    name,
                    kind,
                    faces: vec![face.clone()],
                    members: vec![],
                    pattern: None,
                    manual: true,
                });
                id
            }
        };
        let tolerance = Tolerance::Fit {
            hole: hole.then(|| class.clone()),
            shaft: (!hole).then(|| class.clone()),
            display: FitDisplay::Classes,
        };
        // Replace an existing size dimension on the feature.
        match doc
            .pmi
            .annotations
            .iter_mut()
            .find(|a| matches!(&a.kind, AnnotationKind3d::Size { feature: f, .. } if *f == feature))
        {
            Some(a) => {
                if let AnnotationKind3d::Size { tolerance: t, .. } = &mut a.kind {
                    *t = tolerance;
                }
            }
            None => {
                let id = doc.pmi.take_id();
                doc.pmi.annotations.push(Annotation3d {
                    id,
                    view: Some(1),
                    at: None,
                    hidden: false,
                    flipped: false,
                    kind: AnnotationKind3d::Size {
                        feature,
                        tolerance,
                        size: String::new(),
                    },
                });
            }
        }
        doc.pmi.validate()?;
        of_model::file::save(&doc, path)?;
        written.push(path.clone());
    }
    Ok(written)
}

/// A location dimension between two component faces, for convenience.
pub fn location(from: CompRef, to: CompRef, tolerance: Tolerance) -> AnnotationKind3d {
    let t = |c: CompRef| Target::Component {
        component: c.component,
        reference: c.entity,
    };
    AnnotationKind3d::Location {
        from: t(from),
        to: t(to),
        tolerance,
        measured: Measured::Normal,
    }
}

/// Text for a diameter, in document units.
pub fn diameter_text(units: Units, d: f64) -> String {
    format!("⌀{}", format_length(units, d))
}
