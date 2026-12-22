//! Colours of STEP and IGES files: what a part's faces show, for export, and
//! the appearance assignments an imported file's colours become. Assignments
//! sit beside the import feature, whose geometry never depends on them.

use of_geom::{FaceColor, Kind, Shape};
use serde::Serialize;

use crate::appearance::{Appearance, AppearanceTarget, Assignment};
use crate::look::{DEFAULT, look};
use crate::{Document, FeatureId, State};

/// An appearance as exchange files hold it: base colour and opacity.
pub fn exchanged(a: &Appearance) -> [f64; 4] {
    [a.color[0], a.color[1], a.color[2], a.opacity]
}

/// The colour each face of [`State::everything`] shows, after resolving
/// assignments and materials; `None` for the default appearance.
pub fn face_colors(doc: &Document, state: &State) -> Vec<FaceColor> {
    let look = look(doc, state);
    let table: Vec<[f64; 4]> = look.table.iter().map(exchanged).collect();
    look.faces
        .iter()
        .map(|i| (*i != DEFAULT).then(|| table[*i as usize]))
        .collect()
}

/// The appearance an imported colour becomes.
pub fn appearance(c: [f64; 4]) -> Appearance {
    let byte = |v: f64| (v * 255.0).round() as u8;
    Appearance {
        name: format!(
            "Imported #{:02X}{:02X}{:02X}",
            byte(c[0]),
            byte(c[1]),
            byte(c[2])
        ),
        color: [c[0], c[1], c[2]],
        opacity: c[3],
        ..Default::default()
    }
}

/// What [`assignments`] made of a file's colours.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct Report {
    /// Bodies given a colour.
    pub bodies: usize,
    /// Faces given a colour other than their body's.
    pub faces: usize,
    /// Imported faces not found in the file's coloured shape.
    pub unmatched: usize,
}

/// The position in the file of a face `feature` imported, from its name.
fn position(names: &[String], feature: FeatureId) -> Option<u32> {
    let own = format!("{feature}.");
    names
        .iter()
        .filter(|n| n.starts_with(&own))
        .find_map(|n| n.rsplit_once(".f")?.1.parse().ok())
}

/// The assignments that give the faces `feature` imported the colours of
/// `source`, the file's shape. A body whose faces all have a colour gets its
/// most common one, and only faces that differ get their own.
pub fn assignments(
    state: &State,
    feature: FeatureId,
    source: &Shape,
    colors: &[FaceColor],
) -> Result<(Vec<Assignment>, Report), String> {
    let mut out = Vec::new();
    let mut report = Report::default();
    let Some(all) = state.everything() else {
        return Ok((out, report));
    };
    if colors.iter().all(Option::is_none) {
        return Ok((out, report));
    }
    let own = format!("{feature}.");
    let faces: Vec<(u32, u32)> = all
        .names
        .faces
        .iter()
        .enumerate()
        .filter(|(_, names)| names.first().is_some_and(|n| n.starts_with(&own)))
        .map(|(i, names)| (i as u32, position(names, feature).unwrap_or(u32::MAX)))
        .collect();
    let found = all.shape.match_faces(source, &faces).map_err(|e| e.0)?;
    let mut shown: Vec<FaceColor> = vec![None; all.names.faces.len()];
    for ((face, _), from) in faces.iter().zip(found) {
        match from {
            Some(i) => shown[*face as usize] = colors.get(i as usize).copied().flatten(),
            None => report.unmatched += 1,
        }
    }
    for body in state.bodies.iter().chain(&state.surfaces) {
        let faces = body
            .geometry
            .shape
            .indices_in(&all.shape, Kind::Face)
            .map_err(|e| e.0)?;
        let mut counts: Vec<([f64; 4], usize)> = Vec::new();
        for c in faces.iter().filter_map(|f| shown[*f as usize]) {
            match counts.iter_mut().find(|(k, _)| *k == c) {
                Some((_, n)) => *n += 1,
                None => counts.push((c, 1)),
            }
        }
        // A body colour would also show on faces without one.
        let whole = faces.iter().all(|f| shown[*f as usize].is_some());
        let common = counts
            .iter()
            .rev()
            .max_by_key(|(_, n)| *n)
            .filter(|_| whole)
            .map(|(c, _)| *c);
        if let Some(c) = common {
            report.bodies += 1;
            out.push(Assignment {
                target: AppearanceTarget::Body {
                    body: body.id.clone(),
                },
                appearance: appearance(c),
            });
        }
        for f in faces {
            let Some(c) = shown[f as usize].filter(|c| Some(*c) != common) else {
                continue;
            };
            if let Some(face) = state.ref_for(Kind::Face, f) {
                report.faces += 1;
                out.push(Assignment {
                    target: AppearanceTarget::Face { face },
                    appearance: appearance(c),
                });
            }
        }
    }
    Ok((out, report))
}
