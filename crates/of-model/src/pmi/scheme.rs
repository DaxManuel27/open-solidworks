//! Auto dimension schemes and tolerance status.
//!
//! A scheme datums the part, then sizes and locates every recognised
//! feature (with geometric tolerances, or plus/minus dimensions) using the
//! general tolerance. Its output is ordinary annotations the user can edit.
//! Status counts what each feature's tolerances control against its datums:
//! fully, under or over constrained, or not toleranced.

use std::collections::{BTreeMap, BTreeSet};

use of_geom::{DVec3, FaceInfo, Kind, SurfaceKind};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::general;
use super::model::{
    Annotation3d, AnnotationKind3d, Measured, Pmi, PmiFeature, PmiFeatureKind, Target,
};
use super::symbols::{Characteristic, DatumRef, GtolRow};
use super::tolerance::Tolerance;
use crate::resolve::{Resolved, resolve};
use crate::{Ref, State};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PartType {
    /// Milled: datums on three square planes.
    #[default]
    Prismatic,
    /// Turned: the main axis is the primary datum.
    Turned,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToleranceType {
    /// Positions, profiles and runouts to datums.
    #[default]
    Geometric,
    /// Plus/minus sizes and locations.
    PlusMinus,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct SchemeOptions {
    #[serde(default)]
    pub part_type: PartType,
    #[serde(default)]
    pub tolerance_type: ToleranceType,
    /// Datum features; chosen automatically when omitted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary: Option<Target>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary: Option<Target>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tertiary: Option<Target>,
    /// Only these features; every recognised one when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub features: Vec<u32>,
}

/// A face as a datum candidate.
struct Face {
    reference: Ref,
    info: FaceInfo,
}

fn face(state: &State, r: &Ref) -> Option<Face> {
    match resolve(state, r).ok()? {
        Resolved::Face { info, .. } => Some(Face {
            reference: r.clone(),
            info,
        }),
        _ => None,
    }
}

fn planar_faces(state: &State) -> Vec<Face> {
    let Some(all) = state.everything() else {
        return Vec::new();
    };
    (0..all.shape.count(Kind::Face))
        .filter_map(|f| {
            let info = all.shape.face_info(f).ok()?;
            if info.kind != SurfaceKind::Plane {
                return None;
            }
            Some(Face {
                reference: state.ref_for(Kind::Face, f)?,
                info,
            })
        })
        .collect()
}

/// Features' faces by reference, for finding which feature a datum face
/// belongs to.
fn feature_of(pmi: &Pmi, r: &Ref) -> Option<u32> {
    pmi.features
        .iter()
        .filter(|f| f.pattern.is_none())
        .find(|f| f.faces.contains(r))
        .map(|f| f.id)
}

/// The annotation view best suited to look along `dir`.
fn view_for(dir: DVec3) -> Option<u32> {
    let d = dir.abs();
    Some(if d.z >= d.x && d.z >= d.y {
        1
    } else if d.y >= d.x {
        2
    } else {
        3
    })
}

fn row(c: Characteristic, tol: f64, diameter: bool, datums: &[String]) -> GtolRow {
    GtolRow {
        characteristic: c,
        tolerance: format_tol(tol),
        diameter,
        modifiers: vec![],
        datums: datums
            .iter()
            .map(|d| DatumRef {
                label: d.clone(),
                modifier: None,
            })
            .collect(),
    }
}

pub(crate) fn format_tol(t: f64) -> String {
    let s = format!("{t:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

struct Builder<'a> {
    pmi: &'a Pmi,
    next: u32,
    out: Vec<Annotation3d>,
}

impl Builder<'_> {
    fn add(&mut self, view: Option<u32>, kind: AnnotationKind3d) {
        let id = self.next;
        self.next += 1;
        self.out.push(Annotation3d {
            id,
            view,
            at: None,
            hidden: false,
            flipped: false,
            kind,
        });
    }

    /// An existing datum's label on this target, if any.
    fn existing_datum(&self, t: &Target) -> Option<String> {
        self.pmi.annotations.iter().find_map(|a| match &a.kind {
            AnnotationKind3d::Datum { label, target } if target == t => Some(label.clone()),
            _ => None,
        })
    }
}

/// The annotations of an auto dimension scheme. New annotation IDs start at
/// `pmi.next_id`; existing datums on the chosen faces are reused.
pub fn auto_scheme(
    pmi: &Pmi,
    state: &State,
    opts: &SchemeOptions,
) -> Result<Vec<Annotation3d>, String> {
    if pmi.features.is_empty() {
        return Err("recognise the part's features first".into());
    }
    let size = state
        .everything()
        .and_then(|b| b.shape.bbox())
        .map_or(100.0, |b| b.diagonal());
    let g = &pmi.settings.general;
    let mut b = Builder {
        pmi,
        next: {
            let mut probe = pmi.clone();
            probe.take_id()
        },
        out: Vec::new(),
    };
    let in_scope = |f: &PmiFeature| opts.features.is_empty() || opts.features.contains(&f.id);
    // Members of a pattern are dimensioned through the pattern.
    let members: BTreeSet<u32> = pmi
        .features
        .iter()
        .filter(|f| f.pattern.is_some())
        .flat_map(|f| f.members.iter().copied())
        .collect();
    let mut datums: Vec<(String, Target)> = Vec::new();
    let mut letters = 'A'..='Z';
    let mut next_letter = |used: &[(String, Target)]| -> String {
        letters
            .by_ref()
            .find(|c| {
                !matches!(c, 'I' | 'O' | 'Q') && !used.iter().any(|(l, _)| l == &c.to_string())
            })
            .map(String::from)
            .unwrap_or_else(|| "AA".into())
    };
    let mut add_datum =
        |b: &mut Builder, datums: &mut Vec<(String, Target)>, t: Target, dir: DVec3| {
            let label = match b.existing_datum(&t) {
                Some(l) => l,
                None => {
                    let l = next_letter(datums);
                    b.add(
                        view_for(dir),
                        AnnotationKind3d::Datum {
                            label: l.clone(),
                            target: t.clone(),
                        },
                    );
                    l
                }
            };
            datums.push((label, t));
        };
    let datum_faces: std::collections::HashSet<Ref>;
    match opts.part_type {
        PartType::Prismatic => {
            let planes = planar_faces(state);
            let pick =
                |given: &Option<Target>, ok: &dyn Fn(&Face) -> bool| -> Option<(Target, DVec3)> {
                    if let Some(t) = given {
                        let dir = match t {
                            Target::Topology { reference } => {
                                face(state, reference).map(|f| f.info.normal)
                            }
                            _ => None,
                        };
                        return Some((t.clone(), dir.unwrap_or(DVec3::Z)));
                    }
                    planes
                        .iter()
                        .filter(|f| ok(f))
                        .max_by(|a, b| a.info.area.total_cmp(&b.info.area))
                        .map(|f| {
                            (
                                Target::Topology {
                                    reference: f.reference.clone(),
                                },
                                f.info.normal,
                            )
                        })
                };
            let (a, na) =
                pick(&opts.primary, &|_| true).ok_or("the part has no planar face to datum")?;
            let (bt, nb) = pick(&opts.secondary, &|f| f.info.normal.dot(na).abs() < 1e-6)
                .ok_or("no face square to the primary datum")?;
            let (c, _) = pick(&opts.tertiary, &|f| {
                f.info.normal.dot(na).abs() < 1e-6 && f.info.normal.dot(nb).abs() < 1e-6
            })
            .ok_or("no face square to both datums")?;
            for (t, n) in [(a, na), (bt, nb), (c, na.cross(nb))] {
                add_datum(&mut b, &mut datums, t, n);
            }
            datum_faces = datums
                .iter()
                .filter_map(|(_, t)| match t {
                    Target::Topology { reference } => Some(reference.clone()),
                    _ => None,
                })
                .collect();
            let labels: Vec<String> = datums.iter().map(|(l, _)| l.clone()).collect();
            // Form and orientation of the datums themselves.
            if opts.tolerance_type == ToleranceType::Geometric {
                let t = general::linear(g, size);
                let checks = [
                    (Characteristic::Flatness, vec![]),
                    (Characteristic::Perpendicularity, labels[..1].to_vec()),
                    (Characteristic::Perpendicularity, labels[..2].to_vec()),
                ];
                for ((_, target), (c, refs)) in datums.clone().iter().zip(checks) {
                    b.add(
                        Some(1),
                        AnnotationKind3d::Gtol {
                            target: target.clone(),
                            rows: vec![row(c, t / 2.0, false, &refs)],
                            above: String::new(),
                        },
                    );
                }
            }
            let face_dir = |r: &Ref| face(state, r).map(|f| f.info.normal);
            for f in pmi
                .features
                .iter()
                .filter(|f| in_scope(f) && !members.contains(&f.id))
            {
                let target = Target::Feature { id: f.id };
                let first = f.faces.first().and_then(|r| face(state, r));
                let dir = first
                    .as_ref()
                    .map(|x| {
                        if x.info.kind == SurfaceKind::Plane {
                            x.info.normal
                        } else {
                            x.info.axis_dir
                        }
                    })
                    .unwrap_or(DVec3::Z);
                let view = view_for(dir);
                let count = if f.pattern.is_some() {
                    f.members.len()
                } else {
                    1
                };
                let above = if count > 1 {
                    format!("{count}X")
                } else {
                    String::new()
                };
                // The nominal size sets the general tolerance.
                let nominal = first.as_ref().map_or(size, |x| {
                    if x.info.radius > 0.0 {
                        2.0 * x.info.radius
                    } else {
                        size
                    }
                });
                let plus_minus = Tolerance::Symmetric {
                    value: general::linear(g, nominal),
                };
                let loc = general::linear(g, size);
                let is_datum = f.faces.iter().any(|r| datum_faces.contains(r));
                match &f.kind {
                    PmiFeatureKind::Hole { .. }
                    | PmiFeatureKind::Boss
                    | PmiFeatureKind::Cylinder
                    | PmiFeatureKind::Slot { .. } => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: plus_minus,
                                size: String::new(),
                            },
                        );
                        match opts.tolerance_type {
                            ToleranceType::Geometric => b.add(
                                view,
                                AnnotationKind3d::Gtol {
                                    target,
                                    rows: vec![row(
                                        Characteristic::Position,
                                        2.0 * std::f64::consts::SQRT_2 * loc,
                                        !matches!(f.kind, PmiFeatureKind::Slot { .. }),
                                        &labels,
                                    )],
                                    above,
                                },
                            ),
                            ToleranceType::PlusMinus => {
                                // From the two datums square to the axis.
                                for (_, d) in datums.iter().skip(1) {
                                    b.add(
                                        view,
                                        AnnotationKind3d::Location {
                                            from: d.clone(),
                                            to: target.clone(),
                                            tolerance: Tolerance::Symmetric { value: loc },
                                            measured: Measured::Normal,
                                        },
                                    );
                                }
                            }
                        }
                    }
                    PmiFeatureKind::Width | PmiFeatureKind::Notch => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: plus_minus,
                                size: String::new(),
                            },
                        );
                    }
                    PmiFeatureKind::Pocket { .. } => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: Tolerance::Symmetric { value: loc },
                                size: String::new(),
                            },
                        );
                        match opts.tolerance_type {
                            ToleranceType::Geometric => b.add(
                                view,
                                AnnotationKind3d::Gtol {
                                    target,
                                    rows: vec![row(
                                        Characteristic::SurfaceProfile,
                                        2.0 * loc,
                                        false,
                                        &labels,
                                    )],
                                    above: String::new(),
                                },
                            ),
                            ToleranceType::PlusMinus => {
                                for (_, d) in datums.iter().skip(1) {
                                    b.add(
                                        view,
                                        AnnotationKind3d::Location {
                                            from: d.clone(),
                                            to: target.clone(),
                                            tolerance: Tolerance::Symmetric { value: loc },
                                            measured: Measured::Normal,
                                        },
                                    );
                                }
                            }
                        }
                    }
                    PmiFeatureKind::Chamfer | PmiFeatureKind::Fillet => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: Tolerance::General,
                                size: String::new(),
                            },
                        );
                    }
                    PmiFeatureKind::Plane
                    | PmiFeatureKind::Surface
                    | PmiFeatureKind::Cone
                    | PmiFeatureKind::Sphere => {
                        if is_datum {
                            continue;
                        }
                        match opts.tolerance_type {
                            ToleranceType::Geometric => b.add(
                                view,
                                AnnotationKind3d::Gtol {
                                    target,
                                    rows: vec![row(
                                        Characteristic::SurfaceProfile,
                                        2.0 * loc,
                                        false,
                                        &labels,
                                    )],
                                    above: String::new(),
                                },
                            ),
                            ToleranceType::PlusMinus => {
                                // From the datum it is parallel to.
                                let parallel = datums.iter().find(|(_, d)| match d {
                                    Target::Topology { reference } => face_dir(reference)
                                        .is_some_and(|n| n.cross(dir).length() < 1e-6),
                                    _ => false,
                                });
                                if let Some((_, d)) = parallel {
                                    b.add(
                                        view,
                                        AnnotationKind3d::Location {
                                            from: d.clone(),
                                            to: target,
                                            tolerance: Tolerance::Symmetric { value: loc },
                                            measured: Measured::Normal,
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
        PartType::Turned => {
            // The longest outside cylinder's axis is datum A; the largest end
            // face square to it is B.
            let axis_feature = opts
                .primary
                .clone()
                .or_else(|| {
                    pmi.features
                        .iter()
                        .filter(|f| {
                            matches!(f.kind, PmiFeatureKind::Cylinder | PmiFeatureKind::Boss)
                        })
                        .max_by(|x, y| {
                            let area = |f: &PmiFeature| {
                                f.faces
                                    .iter()
                                    .filter_map(|r| face(state, r))
                                    .map(|x| x.info.area)
                                    .sum::<f64>()
                            };
                            area(x).total_cmp(&area(y))
                        })
                        .map(|f| Target::Feature { id: f.id })
                })
                .ok_or("a turned part needs an outside cylinder for its axis")?;
            let axis = match &axis_feature {
                Target::Feature { id } => pmi
                    .feature(*id)
                    .and_then(|f| f.faces.first())
                    .and_then(|r| face(state, r))
                    .map(|f| f.info.axis_dir),
                Target::Topology { reference } => face(state, reference).map(|f| f.info.axis_dir),
                _ => None,
            }
            .ok_or("the primary datum isn't round")?;
            add_datum(
                &mut b,
                &mut datums,
                axis_feature.clone(),
                axis.any_orthonormal_vector(),
            );
            let end = opts.secondary.clone().or_else(|| {
                planar_faces(state)
                    .into_iter()
                    .filter(|f| f.info.normal.cross(axis).length() < 1e-6)
                    .max_by(|a, b| a.info.area.total_cmp(&b.info.area))
                    .map(|f| Target::Topology {
                        reference: f.reference,
                    })
            });
            if let Some(end) = end.clone() {
                add_datum(&mut b, &mut datums, end, axis.any_orthonormal_vector());
            }
            datum_faces = datums
                .iter()
                .filter_map(|(_, t)| match t {
                    Target::Topology { reference } => Some(reference.clone()),
                    _ => None,
                })
                .collect();
            let labels: Vec<String> = datums.iter().map(|(l, _)| l.clone()).collect();
            let side = axis.any_orthonormal_vector();
            let view = view_for(side);
            let loc = general::linear(g, size);
            if opts.tolerance_type == ToleranceType::Geometric {
                // The datum axis's form, and the end face square to it.
                b.add(
                    view,
                    AnnotationKind3d::Gtol {
                        target: axis_feature.clone(),
                        rows: vec![row(Characteristic::Cylindricity, loc / 2.0, false, &[])],
                        above: String::new(),
                    },
                );
                if let Some(e) = &end {
                    b.add(
                        view,
                        AnnotationKind3d::Gtol {
                            target: e.clone(),
                            rows: vec![row(
                                Characteristic::Perpendicularity,
                                loc / 2.0,
                                false,
                                &labels[..1],
                            )],
                            above: String::new(),
                        },
                    );
                }
            }
            for f in pmi
                .features
                .iter()
                .filter(|f| in_scope(f) && !members.contains(&f.id))
            {
                let target = Target::Feature { id: f.id };
                let first = f.faces.first().and_then(|r| face(state, r));
                let nominal = first
                    .as_ref()
                    .map_or(size, |x| 2.0 * x.info.radius.max(1e-3));
                match &f.kind {
                    PmiFeatureKind::Cylinder
                    | PmiFeatureKind::Boss
                    | PmiFeatureKind::Hole { .. } => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: Tolerance::Symmetric {
                                    value: general::linear(g, nominal),
                                },
                                size: String::new(),
                            },
                        );
                        if opts.tolerance_type == ToleranceType::Geometric
                            && (Target::Feature { id: f.id }) != axis_feature
                        {
                            b.add(
                                view,
                                AnnotationKind3d::Gtol {
                                    target,
                                    rows: vec![row(
                                        Characteristic::CircularRunout,
                                        loc,
                                        false,
                                        &labels[..1],
                                    )],
                                    above: String::new(),
                                },
                            );
                        }
                    }
                    PmiFeatureKind::Plane
                    | PmiFeatureKind::Surface
                    | PmiFeatureKind::Cone
                    | PmiFeatureKind::Sphere => {
                        if f.faces.iter().any(|r| datum_faces.contains(r)) {
                            continue;
                        }
                        let plane = matches!(f.kind, PmiFeatureKind::Plane);
                        match (&end, opts.tolerance_type) {
                            // Only planes have a distance to the end face.
                            (Some(e), ToleranceType::PlusMinus) if plane => b.add(
                                view,
                                AnnotationKind3d::Location {
                                    from: e.clone(),
                                    to: target,
                                    tolerance: Tolerance::Symmetric { value: loc },
                                    measured: Measured::Normal,
                                },
                            ),
                            _ => b.add(
                                view,
                                AnnotationKind3d::Gtol {
                                    target,
                                    rows: vec![row(
                                        Characteristic::SurfaceProfile,
                                        2.0 * loc,
                                        false,
                                        &labels,
                                    )],
                                    above: String::new(),
                                },
                            ),
                        }
                    }
                    PmiFeatureKind::Chamfer | PmiFeatureKind::Fillet | PmiFeatureKind::Width => {
                        b.add(
                            view,
                            AnnotationKind3d::Size {
                                feature: f.id,
                                tolerance: Tolerance::General,
                                size: String::new(),
                            },
                        );
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(dimension_views(pmi, state, b.out))
}

/// Show each location dimension in a standard view whose plane contains
/// what it measures, not one that sees it edge on: of the views that do,
/// the one it was given, else the first.
fn dimension_views(pmi: &Pmi, state: &State, mut out: Vec<Annotation3d>) -> Vec<Annotation3d> {
    let mut all = pmi.clone();
    all.annotations.extend(out.iter().cloned());
    let laid = super::evaluate::evaluate(&all, state, Default::default());
    let views = all.all_views();
    let normal = |id: u32| {
        views
            .iter()
            .find(|v| v.id == id)
            .map(|v| DVec3::from_array(v.normal))
    };
    for a in &mut out {
        if !matches!(a.kind, AnnotationKind3d::Location { .. }) {
            continue;
        }
        let Some([p, q]) = laid
            .annotations
            .iter()
            .find(|x| x.id == a.id)
            .and_then(|x| x.ends)
        else {
            continue;
        };
        let d = (DVec3::from_array(q) - DVec3::from_array(p)).normalize_or_zero();
        if d == DVec3::ZERO {
            continue;
        }
        let fits = |id: u32| normal(id).is_some_and(|n| n.dot(d).abs() < 0.3);
        if a.view.is_some_and(fits) {
            continue;
        }
        if let Some(v) = [1, 2, 3].into_iter().find(|v| fits(*v)) {
            a.view = Some(v);
        }
    }
    out
}

/// How well a feature is toleranced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Fully,
    Under,
    Over,
    /// No tolerance at all.
    None,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeatureStatus {
    pub id: u32,
    pub status: Status,
    /// What would complete it.
    pub missing: Vec<String>,
    /// Controls that repeat each other.
    pub redundant: Vec<String>,
}

/// Status of every feature (pattern members take their pattern's).
pub fn status(pmi: &Pmi, state: &State) -> Vec<FeatureStatus> {
    // Annotations on each feature, counting those on a pattern for its
    // members and those on a face for the feature that owns it.
    let mut on: BTreeMap<u32, Vec<&Annotation3d>> = BTreeMap::new();
    let pattern_of: BTreeMap<u32, u32> = pmi
        .features
        .iter()
        .filter(|f| f.pattern.is_some())
        .flat_map(|f| f.members.iter().map(move |m| (*m, f.id)))
        .collect();
    let owners = |t: &Target| -> Vec<u32> {
        match t {
            Target::Feature { id } => vec![*id],
            Target::Topology { reference } => feature_of(pmi, reference).into_iter().collect(),
            Target::Component { .. } => vec![],
        }
    };
    for a in &pmi.annotations {
        let mut ids: Vec<u32> = a.kind.targets().into_iter().flat_map(owners).collect();
        if let AnnotationKind3d::Size { feature, .. } = &a.kind {
            ids.push(*feature);
        }
        // A location dimension locates its `to` feature from its `from`.
        if let AnnotationKind3d::Location { to, .. } = &a.kind {
            ids = owners(to);
        }
        for id in ids {
            on.entry(id).or_default().push(a);
            if let Some(f) = pmi.feature(id)
                && f.pattern.is_some()
            {
                for m in &f.members {
                    on.entry(*m).or_default().push(a);
                }
            }
        }
    }
    // Datum labels in precedence order: those used first in frames.
    let datum_of: BTreeMap<u32, String> = pmi
        .annotations
        .iter()
        .filter_map(|a| match &a.kind {
            AnnotationKind3d::Datum { label, target } => {
                owners(target).first().map(|id| (*id, label.clone()))
            }
            _ => None,
        })
        .collect();
    let mut labels: Vec<&String> = datum_of.values().collect();
    labels.sort();
    let primary = labels.first().cloned();
    // Datums no frame refers to are only origins for plus/minus
    // dimensions, and need no form or orientation of their own.
    let referenced: BTreeSet<String> = pmi
        .annotations
        .iter()
        .filter_map(|a| match &a.kind {
            AnnotationKind3d::Gtol { rows, .. } => Some(rows),
            _ => None,
        })
        .flatten()
        .flat_map(|r| r.datums.iter().map(|d| d.label.clone()))
        .collect();
    let dir_of = |a: &Annotation3d| -> Option<DVec3> {
        if let AnnotationKind3d::Location { from, to, .. } = &a.kind {
            let point = |t: &Target| -> Option<DVec3> {
                let r = match t {
                    Target::Topology { reference } => reference.clone(),
                    Target::Feature { id } => pmi.feature(*id)?.faces.first()?.clone(),
                    _ => return None,
                };
                match resolve(state, &r).ok()? {
                    Resolved::Face { info, .. } => Some(if info.kind == SurfaceKind::Plane {
                        info.normal
                    } else {
                        info.axis_dir
                    }),
                    _ => None,
                }
            };
            point(from).or(point(to))
        } else {
            None
        }
    };
    pmi.features
        .iter()
        .map(|f| {
            let list = on.get(&f.id).cloned().unwrap_or_default();
            let mut missing = Vec::new();
            let mut redundant = Vec::new();
            let datum = datum_of.get(&f.id);
            if list.is_empty() && datum.is_none() {
                return FeatureStatus {
                    id: f.id,
                    status: Status::None,
                    missing: vec!["a size or location".into()],
                    redundant,
                };
            }
            let sizes = list
                .iter()
                .filter(|a| {
                    matches!(&a.kind, AnnotationKind3d::Size { feature, tolerance, .. }
                        if (*feature == f.id || pattern_of.get(&f.id) == Some(feature))
                            && !matches!(tolerance, Tolerance::None | Tolerance::Basic))
                })
                .count();
            let frames: Vec<&GtolRow> = list
                .iter()
                .filter_map(|a| match &a.kind {
                    AnnotationKind3d::Gtol { rows, .. } => Some(rows),
                    _ => None,
                })
                .flatten()
                .collect();
            let locating = frames.iter().any(|r| {
                matches!(
                    r.characteristic,
                    Characteristic::Position
                        | Characteristic::SurfaceProfile
                        | Characteristic::LineProfile
                        | Characteristic::CircularRunout
                        | Characteristic::TotalRunout
                        | Characteristic::Concentricity
                        | Characteristic::Symmetry
                ) && !r.datums.is_empty()
            });
            let orienting = frames.iter().any(|r| {
                matches!(
                    r.characteristic,
                    Characteristic::Perpendicularity
                        | Characteristic::Parallelism
                        | Characteristic::Angularity
                )
            });
            let form = frames.iter().any(|r| {
                matches!(
                    r.characteristic,
                    Characteristic::Flatness
                        | Characteristic::Straightness
                        | Characteristic::Circularity
                        | Characteristic::Cylindricity
                )
            });
            let locations: Vec<DVec3> = list
                .iter()
                .filter(|a| matches!(a.kind, AnnotationKind3d::Location { .. }))
                .filter_map(|a| dir_of(a))
                .collect();
            // Distinct directions located by plus/minus dimensions.
            let mut dirs: Vec<DVec3> = Vec::new();
            for d in &locations {
                if dirs.iter().any(|e| e.cross(*d).length() < 1e-6) {
                    redundant.push("two location dimensions in one direction".into());
                } else {
                    dirs.push(*d);
                }
            }
            if sizes > 1 {
                redundant.push("more than one size dimension".into());
            }
            if locating && !locations.is_empty() {
                redundant.push("both a geometric tolerance and plus/minus locations".into());
            }
            let round = matches!(
                f.kind,
                PmiFeatureKind::Hole { .. }
                    | PmiFeatureKind::Boss
                    | PmiFeatureKind::Cylinder
                    | PmiFeatureKind::Slot { .. }
            );
            let needs_size = f.kind.has_size()
                && !matches!(f.kind, PmiFeatureKind::Cone | PmiFeatureKind::Sphere);
            if needs_size && sizes == 0 {
                missing.push("a size tolerance".into());
            }
            match datum.filter(|l| referenced.contains(*l)) {
                Some(label) => {
                    // A primary datum needs form; later ones orientation or
                    // location to the earlier.
                    if Some(label) == primary {
                        if !form && !orienting && !locating {
                            missing.push(format!("a form tolerance on datum {label}"));
                        }
                    } else if !orienting && !locating {
                        missing.push(format!("an orientation tolerance on datum {label}"));
                    }
                }
                None if datum.is_some() => {}
                None => {
                    let needs_location = !matches!(
                        f.kind,
                        PmiFeatureKind::Width
                            | PmiFeatureKind::Notch
                            | PmiFeatureKind::Chamfer
                            | PmiFeatureKind::Fillet
                    );
                    let wanted = if round { 2 } else { 1 };
                    if needs_location && !locating && dirs.len() < wanted {
                        missing.push(if round {
                            "a position, or locations in two directions".into()
                        } else {
                            "a profile, or a location from a datum".into()
                        });
                    }
                }
            }
            let status = if !redundant.is_empty() {
                Status::Over
            } else if missing.is_empty() {
                Status::Fully
            } else {
                Status::Under
            };
            FeatureStatus {
                id: f.id,
                status,
                missing,
                redundant,
            }
        })
        .collect()
}
