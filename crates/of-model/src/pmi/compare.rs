//! PMI compare: which annotations two versions of a part added, removed or
//! changed. Annotations match by type and by the faces they control, so
//! features recognised again (with new IDs) still match.

use std::collections::BTreeMap;

use serde::Serialize;

use super::evaluate::{AnnotationState, PmiState, evaluate};
use super::{Annotation3d, AnnotationKind3d, Pmi, Target};
use crate::{State, Units};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    Added,
    Removed,
    Changed,
}

/// One value that differs.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FieldChange {
    pub field: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PmiChange {
    pub change: ChangeKind,
    /// Annotation type: size, location, gtol, ...
    pub kind: String,
    /// What it reads, in the newer version when it has one.
    pub label: String,
    /// IDs in the older (`a`) and newer (`b`) versions.
    pub a: Option<u32>,
    pub b: Option<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<FieldChange>,
}

/// The faces a target controls, as names, so it compares across versions.
fn target_key(t: &Target, pmi: &Pmi) -> String {
    match t {
        Target::Feature { id } => match pmi.feature(*id) {
            Some(f) => {
                let mut faces: Vec<String> = f
                    .faces
                    .iter()
                    .chain(
                        f.members
                            .iter()
                            .filter_map(|m| pmi.feature(*m))
                            .flat_map(|m| m.faces.iter()),
                    )
                    .map(|r| serde_json::to_string(r).unwrap_or_default())
                    .collect();
                faces.sort();
                faces.dedup();
                format!("{}[{}]", f.kind.base_name(), faces.join(","))
            }
            None => format!("missing feature {id}"),
        },
        Target::Topology { reference } => serde_json::to_string(reference).unwrap_or_default(),
        Target::Component {
            component,
            reference,
        } => format!(
            "{}:{}",
            component.join("/"),
            serde_json::to_string(reference).unwrap_or_default()
        ),
    }
}

/// What an annotation is about, without its values.
fn identity(a: &Annotation3d, pmi: &Pmi) -> String {
    let feature = |id: &u32| target_key(&Target::Feature { id: *id }, pmi);
    let t = |t: &Target| target_key(t, pmi);
    match &a.kind {
        AnnotationKind3d::Size {
            feature: f, size, ..
        } => format!("size {} {size}", feature(f)),
        AnnotationKind3d::Location { from, to, .. } => {
            let (x, y) = (t(from), t(to));
            // Either direction is the same distance.
            if x <= y {
                format!("location {x} {y}")
            } else {
                format!("location {y} {x}")
            }
        }
        AnnotationKind3d::Angle { from, to, .. } => {
            let (x, y) = (t(from), t(to));
            if x <= y {
                format!("angle {x} {y}")
            } else {
                format!("angle {y} {x}")
            }
        }
        AnnotationKind3d::Datum { label, .. } => format!("datum {label}"),
        AnnotationKind3d::DatumTarget { label, .. } => format!("datum_target {label}"),
        AnnotationKind3d::Gtol { target, rows, .. } => format!(
            "gtol {} {}",
            t(target),
            rows.iter()
                .map(|r| format!("{:?}", r.characteristic))
                .collect::<Vec<_>>()
                .join("/")
        ),
        AnnotationKind3d::Note { leader, .. } => {
            format!("note {}", leader.as_ref().map(t).unwrap_or_default())
        }
        AnnotationKind3d::SurfaceFinish { target, .. } => format!("surface_finish {}", t(target)),
        AnnotationKind3d::Weld { target, .. } => format!("weld {}", t(target)),
    }
}

fn shown_text(s: &AnnotationState) -> String {
    s.text
        .iter()
        .cloned()
        .chain(s.rows.iter().map(|r| {
            let mut cells = vec![r.symbol.to_string(), r.tolerance.clone()];
            cells.extend(r.datums.iter().cloned());
            cells.join("|")
        }))
        .collect::<Vec<_>>()
        .join(" ")
}

fn fields(
    a: &Annotation3d,
    sa: &AnnotationState,
    b: &Annotation3d,
    sb: &AnnotationState,
) -> Vec<FieldChange> {
    let mut out = Vec::new();
    let mut diff = |field: &str, from: String, to: String| {
        if from != to {
            out.push(FieldChange {
                field: field.into(),
                from,
                to,
            });
        }
    };
    diff("text", shown_text(sa), shown_text(sb));
    let n = |v: Option<f64>| v.map(|x| format!("{x:.4}")).unwrap_or_default();
    diff("nominal", n(sa.nominal), n(sb.nominal));
    let tol = |a: &Annotation3d| {
        a.kind
            .tolerance()
            .map(|t| format!("{t:?}"))
            .unwrap_or_default()
    };
    diff("tolerance", tol(a), tol(b));
    // Targets of a datum, which identity leaves out.
    if let (AnnotationKind3d::Datum { target: ta, .. }, AnnotationKind3d::Datum { target: tb, .. }) =
        (&a.kind, &b.kind)
        && format!("{ta:?}") != format!("{tb:?}")
    {
        diff("target", format!("{ta:?}"), format!("{tb:?}"));
    }
    let view = |v: Option<u32>| {
        v.map(|x| x.to_string())
            .unwrap_or_else(|| "unassigned".into())
    };
    diff("view", view(a.view), view(b.view));
    diff("hidden", a.hidden.to_string(), b.hidden.to_string());
    if sa.dangling != sb.dangling {
        diff("dangling", sa.dangling.to_string(), sb.dangling.to_string());
    }
    out
}

/// Compare `a` (older) with `b` (newer).
pub fn compare(a: &Pmi, sa: &State, b: &Pmi, sb: &State, units: Units) -> Vec<PmiChange> {
    let la: PmiState = evaluate(a, sa, units);
    let lb: PmiState = evaluate(b, sb, units);
    let laid = |l: &PmiState, id: u32| l.annotations.iter().find(|x| x.id == id).cloned();
    // Older annotations by identity, in order, each matched at most once.
    let mut pool: BTreeMap<String, Vec<&Annotation3d>> = BTreeMap::new();
    for x in &a.annotations {
        pool.entry(identity(x, a)).or_default().push(x);
    }
    let mut out = Vec::new();
    for y in &b.annotations {
        let sy = laid(&lb, y.id);
        let label = sy.as_ref().map(shown_text).unwrap_or_default();
        let key = identity(y, b);
        let matched = pool
            .get_mut(&key)
            .and_then(|v| (!v.is_empty()).then(|| v.remove(0)));
        match (matched, sy) {
            (Some(x), Some(sy)) => {
                let Some(sx) = laid(&la, x.id) else { continue };
                let f = fields(x, &sx, y, &sy);
                if !f.is_empty() {
                    out.push(PmiChange {
                        change: ChangeKind::Changed,
                        kind: y.kind.type_name().into(),
                        label,
                        a: Some(x.id),
                        b: Some(y.id),
                        fields: f,
                    });
                }
            }
            _ => out.push(PmiChange {
                change: ChangeKind::Added,
                kind: y.kind.type_name().into(),
                label,
                a: None,
                b: Some(y.id),
                fields: vec![],
            }),
        }
    }
    for x in pool.into_values().flatten() {
        out.push(PmiChange {
            change: ChangeKind::Removed,
            kind: x.kind.type_name().into(),
            label: laid(&la, x.id).as_ref().map(shown_text).unwrap_or_default(),
            a: Some(x.id),
            b: None,
            fields: vec![],
        });
    }
    out
}
