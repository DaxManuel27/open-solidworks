//! What a built part looks like: every face's appearance after the fixed
//! priority (face, feature, body, part, material, default) and its decals on
//! the faces they are on. The viewport, exports and published files all read
//! this. Working it out never touches geometry.

use serde::Serialize;

use crate::appearance::{Appearance, Appearances, Decal, by_name, resolve_faces};
use crate::materials::{self, Material};
use crate::{BodyId, Document, FaceLookup, State};

/// Index of a face with neither an assignment nor a material's appearance:
/// it shows [`Appearance::default`].
pub const DEFAULT: u32 = u32::MAX;

/// A decal with the faces it is on now.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DecalLook {
    #[serde(flatten)]
    pub decal: Decal,
    /// Faces of [`State::everything`], by index.
    pub face_indices: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Look {
    /// The appearances in use, each once.
    pub table: Vec<Appearance>,
    /// Index into `table`, or [`DEFAULT`], per face of [`State::everything`].
    pub faces: Vec<u32>,
    /// The same per graphics mesh body.
    pub meshes: Vec<(BodyId, u32)>,
    /// In drawing order, later ones on top.
    pub decals: Vec<DecalLook>,
}

impl Look {
    fn intern(&mut self, a: &Appearance) -> u32 {
        match self.table.iter().position(|t| t == a) {
            Some(i) => i as u32,
            None => {
                self.table.push(a.clone());
                self.table.len() as u32 - 1
            }
        }
    }

    /// The appearance a face shows.
    pub fn face(&self, index: usize) -> Appearance {
        self.faces
            .get(index)
            .and_then(|i| self.table.get(*i as usize))
            .cloned()
            .unwrap_or_default()
    }

    /// The appearance a graphics mesh body was given, if any.
    pub fn mesh(&self, body: &BodyId) -> Option<&Appearance> {
        let (_, i) = self.meshes.iter().find(|(b, _)| b == body)?;
        self.table.get(*i as usize)
    }
}

/// The part's material in its active configuration.
fn part_material(doc: &Document) -> Option<&Material> {
    use crate::configurations::MaterialOverride;
    let configs = &doc.configurations;
    match configs
        .items
        .iter()
        .find(|c| c.id == configs.active)
        .map(|c| &c.material)
    {
        Some(MaterialOverride::Clear) => None,
        Some(MaterialOverride::Set(m)) => Some(m),
        _ => doc.material.as_ref(),
    }
}

/// A material's linked appearance. Files from before materials had one get
/// the library material's.
pub fn material_appearance(m: &Material) -> Option<Appearance> {
    match &m.appearance {
        Some(a) => by_name(a),
        None => materials::by_name(&m.name)
            .and_then(|m| m.appearance)
            .and_then(|a| by_name(&a)),
    }
}

/// Resolve what a part shows in a model state.
pub fn look(doc: &Document, state: &State) -> Look {
    let mut out = Look::default();
    let resolved = resolve_faces(state, &doc.appearances);
    let part = part_material(doc).and_then(material_appearance);
    let of_body = |body: &BodyId| match doc.body_materials.get(body) {
        Some(m) => material_appearance(m),
        None => part.clone(),
    };
    // Assignment index to table index, as each is first used.
    let mut slots: Vec<Option<u32>> = vec![None; doc.appearances.assignments.len()];
    let mut slot = |out: &mut Look, a: u32| {
        let a = a as usize;
        *slots[a].get_or_insert_with(|| out.intern(&doc.appearances.assignments[a].appearance))
    };
    out.faces = vec![DEFAULT; resolved.faces.len()];
    for (i, a) in resolved.faces.iter().enumerate() {
        if let Some(a) = a {
            out.faces[i] = slot(&mut out, *a);
        }
    }
    if resolved.faces.iter().any(Option::is_none)
        && let Some(all) = state.everything()
    {
        for body in state.bodies.iter().chain(&state.surfaces) {
            let Some(look) = of_body(&body.id) else {
                continue;
            };
            let faces = body
                .geometry
                .shape
                .indices_in(&all.shape, of_geom::Kind::Face)
                .unwrap_or_default();
            let mut index = None;
            for f in faces {
                if resolved.faces.get(f as usize) == Some(&None) {
                    out.faces[f as usize] = *index.get_or_insert_with(|| out.intern(&look));
                }
            }
        }
    }
    for (body, a) in state.meshes.iter().zip(&resolved.meshes) {
        let index = match a {
            Some(a) => slot(&mut out, *a),
            // A scan's own colours say more than what it is made of.
            None if body.mesh.colors.is_some() => DEFAULT,
            None => of_body(&body.id).map_or(DEFAULT, |look| out.intern(&look)),
        };
        out.meshes.push((body.id.clone(), index));
    }
    out.decals = decals(state, &doc.appearances);
    out
}

fn decals(state: &State, appearances: &Appearances) -> Vec<DecalLook> {
    let mut lookup = FaceLookup::new(state);
    appearances
        .decals
        .iter()
        .map(|d| {
            let mut faces: Vec<u32> = d.faces.iter().filter_map(|r| lookup.index(r)).collect();
            faces.sort_unstable();
            faces.dedup();
            DecalLook {
                decal: d.clone(),
                face_indices: faces,
            }
        })
        .collect()
}
