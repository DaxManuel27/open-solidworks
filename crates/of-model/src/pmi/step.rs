//! PMI in STEP AP242: semantic dimensions, geometric tolerances and datums
//! tied to faces, with their presentation. Annotation types STEP has no
//! semantic form for (notes, surface finish, weld symbols, datum targets)
//! are listed as skipped, never dropped silently.

use std::collections::BTreeMap;

use of_geom::{DVec3, Kind, StepPmi, StepView};

use super::evaluate::{AnnotationState, PmiState, evaluate};
use super::general;
use super::{
    Annotation3d, AnnotationKind3d, Characteristic, DatumRef, GtolRow, Modifier, Pmi, PmiFeature,
    PmiFeatureKind, Target, TargetKind, Tolerance,
};
use crate::{Ref, State, Units};

const DIMENSION: u32 = 0;
const TOLERANCE: u32 = 1;
const DATUM: u32 = 2;
const NOTE: u32 = 3;
const LINEAR: u32 = 0;
const ANGULAR: u32 = 1;
const DIAMETER: u32 = 2;
const RADIUS: u32 = 3;
const SIZE: u32 = 4;

/// Characteristics in the bridge's order.
const CHARACTERISTICS: [Characteristic; 14] = [
    Characteristic::Straightness,
    Characteristic::Flatness,
    Characteristic::Circularity,
    Characteristic::Cylindricity,
    Characteristic::LineProfile,
    Characteristic::SurfaceProfile,
    Characteristic::Angularity,
    Characteristic::Perpendicularity,
    Characteristic::Parallelism,
    Characteristic::Position,
    Characteristic::Concentricity,
    Characteristic::Symmetry,
    Characteristic::CircularRunout,
    Characteristic::TotalRunout,
];

/// Semantic names of size dimensions say which size: `openforge size depth`.
const SIZE_PREFIX: &str = "openforge size ";
/// Marks a dimension whose band is the general tolerance's, so it reads
/// back as general rather than as explicit numbers.
const GENERAL: &str = " general";

/// The size a size dimension shows when it doesn't name one.
fn default_size(kind: &PmiFeatureKind) -> &'static str {
    match kind {
        PmiFeatureKind::Fillet => "radius",
        PmiFeatureKind::Width | PmiFeatureKind::Notch | PmiFeatureKind::Chamfer => "width",
        PmiFeatureKind::Pocket { .. } => "depth",
        PmiFeatureKind::Slot { .. } => "width",
        PmiFeatureKind::Cone => "angle",
        _ => "diameter",
    }
}

/// An annotation left out, and why.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Skipped {
    /// The annotation's ID on export; its position in the file on import.
    pub id: u32,
    pub kind: String,
    pub reason: String,
}

#[derive(Debug, Default)]
pub struct Exported {
    pub items: Vec<StepPmi>,
    /// Annotation IDs written.
    pub written: Vec<u32>,
    pub skipped: Vec<Skipped>,
    /// Item indices each written annotation became.
    pub items_of: BTreeMap<u32, Vec<u32>>,
}

fn v3(a: [f64; 3]) -> Vec<f64> {
    a.to_vec()
}

/// Leader or dimension lines as segments, the way the viewport draws them.
fn lines(a: &AnnotationState) -> Vec<f64> {
    let at = DVec3::from_array(a.at);
    let mut out = Vec::new();
    let mut seg = |p: DVec3, q: DVec3| out.extend([p.x, p.y, p.z, q.x, q.y, q.z]);
    match a.ends {
        Some([p, q]) => {
            let (p, q) = (DVec3::from_array(p), DVec3::from_array(q));
            let dir = (q - p).normalize_or_zero();
            let mid = (p + q) * 0.5;
            let off = (at - mid) - dir * (at - mid).dot(dir);
            seg(p, p + off);
            seg(q, q + off);
            seg(p + off, q + off);
        }
        None => seg(DVec3::from_array(a.anchor), at),
    }
    out
}

/// Faces a target lies on, as indices into [`State::everything`].
fn target_faces(t: &Target, laid: &PmiState, state: &State) -> Result<Vec<u32>, String> {
    let faces = match t {
        Target::Feature { id } => laid
            .features
            .iter()
            .find(|f| f.id == *id)
            .map(|f| f.faces.clone())
            .ok_or("its feature is missing")?,
        Target::Topology { reference } => match crate::resolve(state, reference) {
            Ok(crate::Resolved::Face { index, .. }) => vec![index],
            Ok(_) => {
                return Err(
                    "STEP PMI is written on faces; this targets an edge, point or plane".into(),
                );
            }
            Err(e) => return Err(e),
        },
        Target::Component { .. } => return Err("component targets belong in assemblies".into()),
    };
    if faces.is_empty() {
        return Err("its faces are missing".into());
    }
    Ok(faces)
}

/// `(toleranced, upper, lower, fit, fit_hole)` for a tolerance on `nominal`.
fn deviations(t: &Tolerance, nominal: f64, pmi: &Pmi) -> (bool, f64, f64, String, bool) {
    match t {
        Tolerance::Fit { hole, shaft, .. } => match (hole, shaft) {
            (Some(h), _) => (false, 0.0, 0.0, h.clone(), true),
            (None, Some(s)) => (false, 0.0, 0.0, s.clone(), false),
            _ => (false, 0.0, 0.0, String::new(), false),
        },
        Tolerance::None | Tolerance::Basic | Tolerance::Min | Tolerance::Max => {
            (false, 0.0, 0.0, String::new(), false)
        }
        other => match general::band(other, nominal, &pmi.settings.general) {
            Some((mean, half)) => (true, mean + half, mean - half, String::new(), false),
            None => (false, 0.0, 0.0, String::new(), false),
        },
    }
}

fn base(kind: u32, a: &AnnotationState) -> StepPmi {
    let n = DVec3::from_array(a.normal);
    StepPmi {
        kind,
        text: a
            .text
            .iter()
            .chain(a.rows.iter().map(|r| &r.tolerance))
            .cloned()
            .collect::<Vec<_>>()
            .join(" "),
        point: v3(a.anchor),
        text_at: v3(a.at),
        normal: if n == DVec3::ZERO {
            vec![]
        } else {
            v3(a.normal)
        },
        up: if n == DVec3::ZERO { vec![] } else { v3(a.up) },
        lines: lines(a),
        semantic: true,
        ..Default::default()
    }
}

/// The part's PMI as STEP items, with faces as indices into
/// [`State::everything`].
pub fn to_step(pmi: &Pmi, state: &State, units: Units) -> Exported {
    let laid = evaluate(pmi, state, units);
    let mut out = Exported::default();
    for a in &pmi.annotations {
        let Some(shown) = laid.annotations.iter().find(|x| x.id == a.id) else {
            continue;
        };
        let mut skip = |reason: &str| {
            out.skipped.push(Skipped {
                id: a.id,
                kind: a.kind.type_name().into(),
                reason: reason.into(),
            })
        };
        if shown.dangling {
            skip("its geometry is missing");
            continue;
        }
        let r: Result<Vec<StepPmi>, String> = (|| {
            Ok(match &a.kind {
                AnnotationKind3d::Size {
                    feature,
                    tolerance,
                    size,
                } => {
                    let f = pmi.feature(*feature).ok_or("its feature is missing")?;
                    let fs = laid
                        .features
                        .iter()
                        .find(|x| x.id == *feature)
                        .ok_or("its feature is missing")?;
                    let key = if size.is_empty() {
                        default_size(&f.kind)
                    } else {
                        size.as_str()
                    };
                    let subtype = match key {
                        k if k.contains("diameter") => DIAMETER,
                        "radius" => RADIUS,
                        k if k.contains("angle") => {
                            return Err(format!("STEP has no {k} size dimension"));
                        }
                        _ => SIZE,
                    };
                    let value = shown.nominal.ok_or("its size is unknown")?;
                    let (toleranced, upper, lower, fit, fit_hole) =
                        deviations(tolerance, value, pmi);
                    vec![StepPmi {
                        subtype,
                        value,
                        toleranced,
                        upper,
                        lower,
                        fit,
                        fit_hole,
                        faces_a: fs.faces.clone(),
                        name: format!(
                            "{SIZE_PREFIX}{key}{}",
                            if *tolerance == Tolerance::General {
                                GENERAL
                            } else {
                                ""
                            }
                        ),
                        ..base(DIMENSION, shown)
                    }]
                }
                AnnotationKind3d::Location {
                    from,
                    to,
                    tolerance,
                    ..
                } => {
                    let value = shown.nominal.ok_or("its distance is unknown")?;
                    let (toleranced, upper, lower, _, _) = deviations(tolerance, value, pmi);
                    vec![StepPmi {
                        subtype: LINEAR,
                        value,
                        toleranced,
                        upper,
                        lower,
                        faces_a: target_faces(from, &laid, state)?,
                        faces_b: target_faces(to, &laid, state)?,
                        name: if *tolerance == Tolerance::General {
                            format!("openforge{GENERAL}")
                        } else {
                            String::new()
                        },
                        ..base(DIMENSION, shown)
                    }]
                }
                AnnotationKind3d::Angle {
                    from,
                    to,
                    tolerance,
                } => {
                    // Degrees in the file, as drawings show them.
                    let value = shown.nominal.ok_or("its angle is unknown")?.to_degrees();
                    let (toleranced, upper, lower) = match tolerance {
                        Tolerance::Symmetric { value: v } => {
                            (true, v.to_degrees(), -v.to_degrees())
                        }
                        Tolerance::Bilateral { plus, minus } | Tolerance::Limit { plus, minus } => {
                            (true, plus.to_degrees(), -minus.abs().to_degrees())
                        }
                        _ => (false, 0.0, 0.0),
                    };
                    vec![StepPmi {
                        subtype: ANGULAR,
                        value,
                        toleranced,
                        upper,
                        lower,
                        faces_a: target_faces(from, &laid, state)?,
                        faces_b: target_faces(to, &laid, state)?,
                        ..base(DIMENSION, shown)
                    }]
                }
                AnnotationKind3d::Datum { label, target } => vec![StepPmi {
                    datums: vec![label.clone()],
                    faces_a: target_faces(target, &laid, state)?,
                    ..base(DATUM, shown)
                }],
                AnnotationKind3d::Gtol { target, rows, .. } => {
                    let faces = target_faces(target, &laid, state)?;
                    rows.iter()
                        .map(|r| {
                            let subtype = CHARACTERISTICS
                                .iter()
                                .position(|c| *c == r.characteristic)
                                .ok_or("unknown characteristic")?
                                as u32;
                            let value = r
                                .tolerance
                                .trim()
                                .trim_start_matches(['⌀', 'Ø', 'S'])
                                .trim()
                                .parse::<f64>()
                                .map_err(|_| format!("tolerance {} isn't a number", r.tolerance))?;
                            let modifier = if r.modifiers.contains(&Modifier::Mmc) {
                                1
                            } else if r.modifiers.contains(&Modifier::Lmc) {
                                2
                            } else {
                                0
                            };
                            Ok(StepPmi {
                                subtype,
                                value,
                                diameter_zone: r.diameter,
                                modifier,
                                faces_a: faces.clone(),
                                datums: r.datums.iter().map(|d| d.label.clone()).collect(),
                                ..base(TOLERANCE, shown)
                            })
                        })
                        .collect::<Result<_, String>>()?
                }
                AnnotationKind3d::Note { .. } => {
                    return Err("notes have no semantic form in STEP".into());
                }
                AnnotationKind3d::SurfaceFinish { .. } => {
                    return Err(
                        "surface finish has no semantic form in STEP AP242 as written here".into(),
                    );
                }
                AnnotationKind3d::Weld { .. } => {
                    return Err(
                        "weld symbols have no semantic form in STEP AP242 as written here".into(),
                    );
                }
                AnnotationKind3d::DatumTarget { .. } => {
                    return Err("datum targets aren't written to STEP yet".into());
                }
            })
        })();
        match r {
            Ok(items) => {
                let start = out.items.len() as u32;
                out.items_of
                    .insert(a.id, (start..start + items.len() as u32).collect());
                out.items.extend(items);
                out.written.push(a.id);
            }
            Err(e) => skip(&e),
        }
    }
    // STEP writes a datum feature only with a tolerance that refers to it.
    let referenced: Vec<&str> = out
        .items
        .iter()
        .filter(|i| i.kind == TOLERANCE)
        .flat_map(|i| i.datums.iter().map(String::as_str))
        .collect();
    let unreferenced: Vec<u32> = pmi
        .annotations
        .iter()
        .filter(|a| {
            matches!(&a.kind, AnnotationKind3d::Datum { label, .. } if !referenced.contains(&label.as_str()))
                && out.written.contains(&a.id)
        })
        .map(|a| a.id)
        .collect();
    for id in unreferenced {
        let range = out.items_of.remove(&id).unwrap_or_default();
        // Mark rather than remove, so other items' indices hold.
        for i in range {
            out.items[i as usize].kind = u32::MAX;
        }
        out.written.retain(|w| *w != id);
        out.skipped.push(Skipped {
            id,
            kind: "datum".into(),
            reason: "STEP only carries datums that a geometric tolerance refers to".into(),
        });
    }
    out
}

#[derive(Debug, Default)]
pub struct Imported {
    /// Annotations added.
    pub added: Vec<u32>,
    /// The annotation each file item became, by item index.
    pub annotation_of: BTreeMap<u32, u32>,
    /// Features made for size dimensions.
    pub features: Vec<u32>,
    pub skipped: Vec<Skipped>,
}

/// The standard annotation view whose normal is `n`, if any.
fn view_of(n: &[f64]) -> Option<u32> {
    let n = DVec3::from_slice(n.get(..3)?).normalize_or_zero();
    [(1, DVec3::Z), (2, DVec3::Y), (3, DVec3::X)]
        .into_iter()
        .find(|(_, v)| n.dot(*v).abs() > 0.999)
        .map(|(id, _)| id)
}

fn tolerance_of(it: &StepPmi, angle: bool) -> Tolerance {
    if it.name.starts_with("openforge") && it.name.ends_with(GENERAL) {
        return Tolerance::General;
    }
    if !it.fit.is_empty() {
        return Tolerance::Fit {
            hole: it.fit_hole.then(|| it.fit.clone()),
            shaft: (!it.fit_hole).then(|| it.fit.clone()),
            display: Default::default(),
        };
    }
    if !it.toleranced {
        return Tolerance::None;
    }
    let k = if angle { 1f64.to_radians() } else { 1.0 };
    let (plus, minus) = (it.upper * k, -it.lower * k);
    if (plus - minus).abs() < 1e-12 {
        Tolerance::Symmetric { value: plus }
    } else {
        Tolerance::Bilateral { plus, minus }
    }
}

/// Add a STEP file's PMI to the part's, on the imported body's faces.
pub fn from_step(items: &[StepPmi], state: &State, pmi: &mut Pmi) -> Imported {
    let mut out = Imported::default();
    // Recognise the imported body first, so PMI lands on real features with
    // their hole forms, depths and patterns rather than bare faces.
    if let Ok(found) = super::recognize::recognize(state, &pmi.settings.recognition) {
        super::recognize::merge(pmi, state, &found);
    }
    let laid = evaluate(pmi, state, Units::default());
    let mut made: BTreeMap<Vec<u32>, u32> = BTreeMap::new();
    // Patterns before their members, so a pattern's faces find the pattern.
    for f in laid.features.iter().filter(|f| !f.dangling) {
        let mut key = f.faces.clone();
        key.sort_unstable();
        let is_pattern = pmi.feature(f.id).is_some_and(|x| x.pattern.is_some());
        if is_pattern || !made.contains_key(&key) {
            made.insert(key, f.id);
        }
    }
    let refs: Vec<Option<Ref>> = state
        .everything()
        .map(|b| {
            (0..b.shape.count(Kind::Face))
                .map(|i| state.ref_for(Kind::Face, i))
                .collect()
        })
        .unwrap_or_default();
    let face = |i: u32| refs.get(i as usize).cloned().flatten();
    let topo = |faces: &[u32]| -> Option<Target> {
        faces
            .first()
            .and_then(|i| face(*i))
            .map(|reference| Target::Topology { reference })
    };
    for (n, it) in items.iter().enumerate() {
        let what = match it.kind {
            DIMENSION => "dimension",
            TOLERANCE => "geometric tolerance",
            DATUM => "datum",
            _ => "annotation",
        };
        let skip = |out: &mut Imported, reason: &str| {
            out.skipped.push(Skipped {
                id: n as u32,
                kind: what.into(),
                reason: reason.into(),
            })
        };
        if it.semantic && it.missing_faces {
            skip(&mut out, "some of its faces aren't on the imported body");
            continue;
        }
        // A size some files state as a linear dimension on one feature's
        // faces (two half cylinders, say), named by what it measures.
        let subtype = if it.kind == DIMENSION
            && it.subtype == LINEAR
            && it.faces_b.is_empty()
            && !it.faces_a.is_empty()
        {
            let name = it.name.to_ascii_lowercase();
            if name.contains("diameter") {
                DIAMETER
            } else if name.contains("radius") {
                RADIUS
            } else {
                SIZE
            }
        } else {
            it.subtype
        };
        let kind = match (it.kind, subtype) {
            (NOTE, _) => {
                let text = if it.text.trim().is_empty() {
                    "Imported annotation".to_string()
                } else {
                    it.text.trim().to_string()
                };
                AnnotationKind3d::Note {
                    text: format!("{text} (display only)"),
                    leader: None,
                }
            }
            (DIMENSION, LINEAR) | (DIMENSION, ANGULAR) => {
                let (Some(from), Some(to)) = (topo(&it.faces_a), topo(&it.faces_b)) else {
                    skip(&mut out, "it needs faces at both ends");
                    continue;
                };
                if it.subtype == ANGULAR {
                    AnnotationKind3d::Angle {
                        from,
                        to,
                        tolerance: tolerance_of(it, true),
                    }
                } else {
                    AnnotationKind3d::Location {
                        from,
                        to,
                        tolerance: tolerance_of(it, false),
                        measured: Default::default(),
                    }
                }
            }
            (DIMENSION, _) => {
                if it.faces_a.is_empty() {
                    skip(&mut out, "it isn't tied to any face");
                    continue;
                }
                let kind = match subtype {
                    DIAMETER if it.fit_hole || hollow(state, it.faces_a[0]) => {
                        PmiFeatureKind::Hole {
                            form: Default::default(),
                            through: true,
                            thread: None,
                        }
                    }
                    DIAMETER => PmiFeatureKind::Cylinder,
                    RADIUS => PmiFeatureKind::Fillet,
                    _ => PmiFeatureKind::Width,
                };
                let Some(feature) = feature_for(pmi, &mut made, &mut out, &face, &it.faces_a, kind)
                else {
                    skip(&mut out, "its faces have no names");
                    continue;
                };
                // Which size, when the file says; else the feature's own.
                let size = it
                    .name
                    .trim_end_matches(GENERAL)
                    .strip_prefix(SIZE_PREFIX)
                    .filter(|k| *k != default_size(&pmi.feature(feature).unwrap().kind))
                    .unwrap_or_default()
                    .to_string();
                AnnotationKind3d::Size {
                    feature,
                    tolerance: tolerance_of(it, false),
                    size,
                }
            }
            (TOLERANCE, c) => {
                let Some(characteristic) = CHARACTERISTICS.get(c as usize).copied() else {
                    skip(&mut out, "unknown characteristic");
                    continue;
                };
                let Some(target) = multi(pmi, &mut made, &mut out, &face, &it.faces_a) else {
                    skip(&mut out, "it isn't tied to any face");
                    continue;
                };
                // A frame on a pattern reads "3X" above it, as the scheme writes it.
                let above = match &target {
                    Target::Feature { id } => pmi
                        .feature(*id)
                        .filter(|f| f.pattern.is_some() && f.members.len() > 1)
                        .map(|f| format!("{}X", f.members.len()))
                        .unwrap_or_default(),
                    _ => String::new(),
                };
                let modifiers = match it.modifier {
                    1 => vec![Modifier::Mmc],
                    2 => vec![Modifier::Lmc],
                    _ => vec![],
                };
                AnnotationKind3d::Gtol {
                    target,
                    rows: vec![GtolRow {
                        characteristic,
                        tolerance: super::scheme::format_tol(it.value),
                        diameter: it.diameter_zone,
                        modifiers,
                        datums: it
                            .datums
                            .iter()
                            .map(|d| DatumRef {
                                label: d.clone(),
                                modifier: None,
                            })
                            .collect(),
                    }],
                    above,
                }
            }
            (DATUM, _) if it.target > 0 => {
                let (Some(letter), Some(reference)) =
                    (it.datums.first(), it.faces_a.first().and_then(|f| face(*f)))
                else {
                    skip(&mut out, "the datum target isn't on any face");
                    continue;
                };
                let point = if it.point.len() == 3 {
                    [it.point[0], it.point[1], it.point[2]]
                } else {
                    state
                        .face_shape(it.faces_a[0])
                        .ok()
                        .and_then(|f| f.bbox())
                        .map(|b| ((b.min + b.max) * 0.5).to_array())
                        .unwrap_or_default()
                };
                AnnotationKind3d::DatumTarget {
                    label: if it.target_number > 0 {
                        format!("{letter}{}", it.target_number)
                    } else {
                        letter.clone()
                    },
                    size: if it.target == 3 && it.target_size > 0.0 {
                        format!("⌀{}", trim_number(it.target_size))
                    } else {
                        String::new()
                    },
                    kind: match it.target {
                        1 => TargetKind::Point,
                        2 => TargetKind::Line,
                        _ => TargetKind::Area,
                    },
                    target: Target::Topology { reference },
                    point,
                }
            }
            (DATUM, _) => {
                let (Some(label), Some(target)) = (
                    it.datums.first(),
                    multi(pmi, &mut made, &mut out, &face, &it.faces_a),
                ) else {
                    skip(&mut out, "it isn't tied to any face");
                    continue;
                };
                AnnotationKind3d::Datum {
                    label: label.clone(),
                    target,
                }
            }
            _ => {
                skip(&mut out, "unknown kind");
                continue;
            }
        };
        let id = pmi.take_id();
        let at = (it.text_at.len() == 3).then(|| [it.text_at[0], it.text_at[1], it.text_at[2]]);
        pmi.annotations.push(Annotation3d {
            id,
            view: view_of(&it.normal),
            at,
            hidden: false,
            flipped: false,
            kind,
        });
        out.added.push(id);
        out.annotation_of.insert(n as u32, id);
    }
    out
}

/// A size without trailing zeros: `5`, `2.5`.
fn trim_number(v: f64) -> String {
    let s = format!("{v:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// The feature made (or to make) for a set of faces.
fn feature_for(
    pmi: &mut Pmi,
    made: &mut BTreeMap<Vec<u32>, u32>,
    out: &mut Imported,
    face: &dyn Fn(u32) -> Option<Ref>,
    faces: &[u32],
    kind: PmiFeatureKind,
) -> Option<u32> {
    let mut key = faces.to_vec();
    key.sort_unstable();
    if let Some(id) = made.get(&key) {
        return Some(*id);
    }
    let refs: Vec<Ref> = key.iter().map(|i| face(*i)).collect::<Option<_>>()?;
    let id = pmi.take_id();
    let name = pmi.next_name(&kind);
    pmi.features.push(PmiFeature {
        id,
        name,
        kind,
        faces: refs,
        members: vec![],
        pattern: None,
        manual: true,
    });
    made.insert(key, id);
    out.features.push(id);
    Some(id)
}

/// A tolerance or datum target: the feature with exactly these faces (a
/// recognised hole, say, so it anchors on its axis as it did before export),
/// else the face itself, or a new feature for several.
fn multi(
    pmi: &mut Pmi,
    made: &mut BTreeMap<Vec<u32>, u32>,
    out: &mut Imported,
    face: &dyn Fn(u32) -> Option<Ref>,
    faces: &[u32],
) -> Option<Target> {
    let mut key = faces.to_vec();
    key.sort_unstable();
    if let Some(id) = made.get(&key) {
        return Some(Target::Feature { id: *id });
    }
    match faces {
        [] => None,
        [one] => face(*one).map(|reference| Target::Topology { reference }),
        _ => feature_for(pmi, made, out, face, faces, PmiFeatureKind::Surface)
            .map(|id| Target::Feature { id }),
    }
}

/// Whether a cylindrical face of the body is a hole (its normal points at
/// its axis).
fn hollow(state: &State, face: u32) -> bool {
    let Some(b) = state.everything() else {
        return false;
    };
    let Ok(f) = b.shape.face_info(face) else {
        return false;
    };
    let d = f.point - f.axis_origin;
    let radial = d - f.axis_dir * d.dot(f.axis_dir);
    radial.dot(f.normal) < 0.0
}

/// 3D views as STEP saved views, showing the annotations written.
pub fn views_to_step(
    views: &[crate::display::View3d],
    pmi: &Pmi,
    exported: &Exported,
) -> Vec<StepView> {
    let placed: Vec<(u32, Option<u32>)> = pmi.annotations.iter().map(|a| (a.id, a.view)).collect();
    views
        .iter()
        .filter(|v| v.publish)
        .map(|v| {
            let p = DVec3::from_array(v.pose.position);
            let t = DVec3::from_array(v.pose.target);
            let distance = (t - p).length();
            let height = v.pose.height.unwrap_or(distance.max(1.0));
            let shown = v.shown(&placed);
            StepView {
                name: v.name.clone(),
                position: v.pose.position.to_vec(),
                direction: (t - p).normalize_or(DVec3::NEG_Z).to_array().to_vec(),
                up: v.pose.up.to_vec(),
                width: height * 16.0 / 9.0,
                height,
                distance,
                items: shown
                    .iter()
                    .filter_map(|id| exported.items_of.get(id))
                    .flatten()
                    .copied()
                    .collect(),
            }
        })
        .collect()
}

/// STEP saved views as 3D views, showing the annotations imported.
pub fn views_from_step(
    views: &[StepView],
    imported: &Imported,
    display: &mut crate::display::Display,
) -> Vec<u32> {
    let mut added = Vec::new();
    for v in views {
        let (Some(p), Some(d), Some(up)) = (
            v.position.get(..3).map(DVec3::from_slice),
            v.direction.get(..3).map(DVec3::from_slice),
            v.up.get(..3).map(DVec3::from_slice),
        ) else {
            continue;
        };
        let d = d.normalize_or_zero();
        if d == DVec3::ZERO || up.length() < 1e-9 {
            continue;
        }
        let distance = if v.distance > 1e-6 { v.distance } else { 100.0 };
        let mut annotations: Vec<u32> = v
            .items
            .iter()
            .filter_map(|i| imported.annotation_of.get(i))
            .copied()
            .collect();
        annotations.dedup();
        let id = display.take_id();
        let n = display.views3d.len() + 1;
        display.views3d.push(crate::display::View3d {
            id,
            name: if v.name.trim().is_empty() {
                format!("3D View {n}")
            } else {
                v.name.clone()
            },
            pose: crate::display::Pose {
                position: p.to_array(),
                target: (p + d * distance).to_array(),
                up: up.to_array(),
                fov: None,
                height: (v.height > 0.0).then_some(v.height),
            },
            style: Default::default(),
            configuration: None,
            hidden: vec![],
            hidden_components: vec![],
            section: None,
            annotations,
            annotation_view: None,
            publish: true,
            thumbnail: None,
        });
        added.push(id);
    }
    added
}
