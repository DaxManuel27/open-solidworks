//! Tolerance stack-up: how the tolerances on parts add up in a measurement
//! across the assembly.
//!
//! Every tolerance that can move the measurement is a contributor. Its
//! sensitivity comes from the mate solver: the toleranced face is moved a
//! little (wherever mates and the measurement locate it), the assembly is
//! solved again and the measurement read. Clearance between a pin and its
//! hole is a contributor too. Worst case adds the contributions; RSS takes
//! their root sum square.

use of_mate::{DQuat, DVec3, Pose};
use of_model::Ref;
use of_model::pmi::general;
use of_model::pmi::{AnnotationKind3d, Pmi, Target};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::geometry::Geo;
use crate::{Assembly, CompRef, MateKind};

/// A measurement to analyse: from one face, edge or point to another.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct StackupStudy {
    #[serde(default)]
    pub id: u32,
    #[serde(default)]
    pub name: String,
    pub from: CompRef,
    pub to: CompRef,
    /// Direction measured along; the `from` face's normal when omitted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<[f64; 3]>,
}

/// How a perturbed reference moves.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shift {
    /// Along a plane's normal, mm.
    Normal(f64),
    /// By a world vector, mm.
    World(DVec3),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Perturbation {
    pub reference: CompRef,
    pub shift: Shift,
}

/// Move geometry located for `r` by any perturbation of it.
pub(crate) fn perturbed(list: &[Perturbation], r: &CompRef, geo: Geo, pose: &Pose) -> Geo {
    let mut geo = geo;
    for p in list.iter().filter(|p| &p.reference == r) {
        let v = match (p.shift, &geo) {
            (Shift::Normal(d), Geo::Plane { normal, .. }) => *normal * d,
            (Shift::Normal(_), _) => continue,
            (Shift::World(v), _) => pose.inverse().vector(v),
        };
        geo = geo.transformed(&Pose::new(v, DQuat::IDENTITY));
    }
    geo
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Contributor {
    /// The component's name.
    pub component: String,
    /// What the tolerance is: the annotation's text, or the fit.
    pub label: String,
    /// Half the tolerance band, mm.
    pub tolerance: f64,
    /// Middle of the band from nominal, mm.
    pub mean: f64,
    /// Change in the measurement per mm the feature moves.
    pub sensitivity: f64,
    /// `|sensitivity| × tolerance`.
    pub worst_case: f64,
    /// Share of the worst case and of the RSS variance, 0–1.
    pub share_worst: f64,
    pub share_rss: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StackupResult {
    pub nominal: f64,
    /// Nominal moved by the bands' mean shifts.
    pub mean: f64,
    pub worst_min: f64,
    pub worst_max: f64,
    pub rss_min: f64,
    pub rss_max: f64,
    pub contributors: Vec<Contributor>,
    /// Things left out, such as untoleranced faces in the chain.
    pub warnings: Vec<String>,
}

fn point_of(g: &Geo) -> DVec3 {
    match g {
        Geo::Point(p) => *p,
        Geo::Line { origin, .. } => *origin,
        Geo::Plane { origin, .. } => *origin,
        Geo::Cylinder { origin, .. } => *origin,
        Geo::Cone { origin, .. } => *origin,
        Geo::Sphere { center, .. } | Geo::Circle { center, .. } => *center,
        Geo::Curve { points, .. } => points.first().copied().unwrap_or(DVec3::ZERO),
    }
}

fn normal_of(g: &Geo) -> Option<DVec3> {
    match g {
        Geo::Plane { normal, .. } => Some(*normal),
        _ => None,
    }
}

/// The measurement direction for a study.
fn direction(asm: &mut Assembly, study: &StackupStudy) -> Result<DVec3, String> {
    if let Some(d) = study.direction {
        let d = DVec3::from_array(d);
        if d.length() < 1e-12 {
            return Err("the measurement direction is zero".into());
        }
        return Ok(d.normalize());
    }
    let from = asm.world_geometry(&study.from)?;
    let to = asm.world_geometry(&study.to)?;
    Ok(normal_of(&from)
        .map(|n| {
            // Point from `from` toward `to`.
            if (point_of(&to) - point_of(&from)).dot(n) < 0.0 {
                -n
            } else {
                n
            }
        })
        .unwrap_or_else(|| (point_of(&to) - point_of(&from)).normalize_or_zero()))
}

fn measure(asm: &mut Assembly, study: &StackupStudy, d: DVec3) -> Result<f64, String> {
    let from = asm.world_geometry(&study.from)?;
    let to = asm.world_geometry(&study.to)?;
    Ok((point_of(&to) - point_of(&from)).dot(d))
}

/// A part's faces for an annotation target.
fn faces_of(pmi: &Pmi, t: &Target) -> Vec<Ref> {
    match t {
        Target::Feature { id } => pmi
            .feature(*id)
            .map(|f| f.faces.clone())
            .unwrap_or_default(),
        Target::Topology { reference } => vec![reference.clone()],
        Target::Component { .. } => vec![],
    }
}

/// The finite-difference step, mm.
const STEP: f64 = 5e-2;

/// Run a study. The assembly is solved again with each contributor moved,
/// then restored.
pub fn analyse(asm: &mut Assembly, study: &StackupStudy) -> Result<StackupResult, String> {
    let saved = asm.doc.clone();
    asm.perturbations.clear();
    asm.solve(&[], false);
    let d = direction(asm, study)?;
    let nominal = measure(asm, study, d)?;
    let base = asm.doc.clone();
    let mut warnings = Vec::new();
    // (component name, label, perturbations, half band, mean shift)
    let mut candidates: Vec<(String, String, Vec<Perturbation>, f64, f64)> = Vec::new();
    for c in saved.components.iter().filter(|c| !saved.is_suppressed(c)) {
        let crate::Loaded::Part(part) = asm.load(c) else {
            continue;
        };
        let pmi = &part.doc().pmi;
        let general = &pmi.settings.general;
        let key = vec![c.id.to_string()];
        let comp = |entity: Ref| CompRef {
            component: key.clone(),
            entity,
        };
        let eval = of_model::pmi::evaluate::evaluate(pmi, part.state(), part.doc().units);
        for a in &pmi.annotations {
            let text = eval
                .annotations
                .iter()
                .find(|x| x.id == a.id)
                .map(|x| {
                    if x.rows.is_empty() {
                        x.text.join(" ")
                    } else {
                        x.rows
                            .iter()
                            .map(|r| format!("{} {} {}", r.symbol, r.tolerance, r.datums.join(" ")))
                            .collect::<Vec<_>>()
                            .join(" / ")
                    }
                })
                .unwrap_or_default();
            let nominal_of = || {
                eval.annotations
                    .iter()
                    .find(|x| x.id == a.id)
                    .and_then(|x| x.nominal)
                    .unwrap_or(0.0)
            };
            match &a.kind {
                AnnotationKind3d::Location {
                    from,
                    to,
                    tolerance,
                    ..
                } => {
                    let Some((mean, half)) = general::band(tolerance, nominal_of(), general) else {
                        continue;
                    };
                    // The `to` faces move away from `from` as the size grows.
                    let mut moves = Vec::new();
                    let from_faces = faces_of(pmi, from);
                    let origin = from_faces
                        .first()
                        .and_then(|r| asm.world_geometry(&comp(r.clone())).ok())
                        .map(|g| point_of(&g));
                    for r in faces_of(pmi, to) {
                        let Ok(g) = asm.world_geometry(&comp(r.clone())) else {
                            continue;
                        };
                        let Some(n) = normal_of(&g) else { continue };
                        let away = origin.is_none_or(|o| (point_of(&g) - o).dot(n) >= 0.0);
                        moves.push(Perturbation {
                            reference: comp(r),
                            shift: Shift::Normal(if away { 1.0 } else { -1.0 }),
                        });
                    }
                    if !moves.is_empty() {
                        candidates.push((c.name.clone(), text, moves, half, mean));
                    }
                }
                AnnotationKind3d::Gtol { target, rows, .. } => {
                    // Profiles and positions move their faces within the zone.
                    let Some(row) = rows.iter().find(|r| {
                        matches!(
                            r.characteristic,
                            of_model::pmi::Characteristic::SurfaceProfile
                                | of_model::pmi::Characteristic::Position
                        ) && !r.datums.is_empty()
                    }) else {
                        continue;
                    };
                    let Ok(zone) = row.tolerance.trim().parse::<f64>() else {
                        continue;
                    };
                    let moves: Vec<Perturbation> = faces_of(pmi, target)
                        .into_iter()
                        .map(|r| Perturbation {
                            reference: comp(r),
                            shift: Shift::Normal(1.0),
                        })
                        .collect();
                    if !moves.is_empty() {
                        candidates.push((c.name.clone(), text, moves, zone / 2.0, 0.0));
                    }
                }
                _ => {}
            }
        }
    }
    // Clearance between pins and holes lets parts float.
    for m in &saved.mates {
        let MateKind::Concentric { a, b, .. } = &m.kind else {
            continue;
        };
        let (Ok(ga), Ok(gb)) = (asm.world_geometry(a), asm.world_geometry(b)) else {
            continue;
        };
        let (
            Geo::Cylinder {
                radius: ra, dir, ..
            },
            Geo::Cylinder { radius: rb, .. },
        ) = (&ga, &gb)
        else {
            continue;
        };
        let perp = d - *dir * d.dot(*dir);
        if perp.length() < 1e-9 {
            continue;
        }
        // The bigger nominal is the hole.
        let (hole, pin, rh, rp) = if ra >= rb {
            (a, b, *ra, *rb)
        } else {
            (b, a, *rb, *ra)
        };
        let mut size_band = |r: &CompRef, radius: f64| -> Option<(f64, f64)> {
            let key = r.component.first()?;
            let c = saved.component(key)?.clone();
            let crate::Loaded::Part(part) = asm.load(&c) else {
                return None;
            };
            let pmi = &part.doc().pmi;
            pmi.annotations.iter().find_map(|x| match &x.kind {
                AnnotationKind3d::Size {
                    feature, tolerance, ..
                } => {
                    let f = pmi.feature(*feature)?;
                    // A pattern's size applies to its members' faces.
                    let faces: Vec<&Ref> = f
                        .faces
                        .iter()
                        .chain(
                            f.members
                                .iter()
                                .filter_map(|m| pmi.feature(*m))
                                .flat_map(|m| &m.faces),
                        )
                        .collect();
                    faces
                        .contains(&&r.entity)
                        .then(|| general::band(tolerance, 2.0 * radius, &pmi.settings.general))?
                }
                _ => None,
            })
        };
        let (hm, hh) = size_band(hole, rh).unwrap_or((0.0, 0.0));
        let (pm, ph) = size_band(pin, rp).unwrap_or((0.0, 0.0));
        let clearance = ((2.0 * rh + hm + hh) - (2.0 * rp + pm - ph)) / 2.0;
        if clearance <= 0.0 {
            continue;
        }
        let name = pin
            .component
            .first()
            .and_then(|k| saved.component(k))
            .map(|c| c.name.clone())
            .unwrap_or_default();
        // Move the hole's axis so the solver carries the pin across the
        // clearance; move the pin's when the study measures the hole.
        let measured =
            |r: &CompRef| r.component == study.from.component || r.component == study.to.component;
        let (moved, sign) = if measured(hole) && !measured(pin) {
            (pin.clone(), 1.0)
        } else {
            (hole.clone(), 1.0)
        };
        candidates.push((
            name,
            format!("{} clearance in its hole", m.name),
            vec![Perturbation {
                reference: moved,
                shift: Shift::World(perp.normalize() * sign),
            }],
            clearance,
            0.0,
        ));
    }
    let mut contributors = Vec::new();
    for (component, label, moves, half, mean) in candidates {
        // A central difference: the solver's own tolerance cancels.
        let mut at = |step: f64| -> Result<f64, String> {
            asm.doc = base.clone();
            asm.perturbations = moves
                .iter()
                .cloned()
                .map(|p| Perturbation {
                    shift: match p.shift {
                        Shift::Normal(s) => Shift::Normal(s * step),
                        Shift::World(v) => Shift::World(v * step),
                    },
                    ..p
                })
                .collect();
            asm.solve(&[], false);
            let m = measure(asm, study, d);
            asm.perturbations.clear();
            m
        };
        let (Ok(up), Ok(down)) = (at(STEP), at(-STEP)) else {
            continue;
        };
        let sensitivity = (up - down) / (2.0 * STEP);
        if sensitivity.abs() < 1e-6 {
            continue;
        }
        contributors.push(Contributor {
            component,
            label,
            tolerance: half,
            mean,
            sensitivity,
            worst_case: sensitivity.abs() * half,
            share_worst: 0.0,
            share_rss: 0.0,
        });
    }
    asm.doc = saved;
    asm.solve(&[], false);
    let worst: f64 = contributors.iter().map(|c| c.worst_case).sum();
    let variance: f64 = contributors.iter().map(|c| c.worst_case.powi(2)).sum();
    for c in &mut contributors {
        c.share_worst = if worst > 0.0 {
            c.worst_case / worst
        } else {
            0.0
        };
        c.share_rss = if variance > 0.0 {
            c.worst_case.powi(2) / variance
        } else {
            0.0
        };
    }
    contributors.sort_by(|a, b| b.worst_case.total_cmp(&a.worst_case));
    if contributors.is_empty() {
        warnings.push(
            "no toleranced feature moves this measurement; add location or size tolerances".into(),
        );
    }
    let mean = nominal
        + contributors
            .iter()
            .map(|c| c.sensitivity * c.mean)
            .sum::<f64>();
    let rss = variance.sqrt();
    Ok(StackupResult {
        nominal,
        mean,
        worst_min: mean - worst,
        worst_max: mean + worst,
        rss_min: mean - rss,
        rss_max: mean + rss,
        contributors,
        warnings,
    })
}
