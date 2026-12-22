//! Looking many face references up at once. [`crate::resolve`] measures each
//! face it finds; appearances and decals only need to know which it is.

use std::collections::HashMap;

use of_geom::Kind;

use crate::naming::FaceIndex;
use crate::{BodyId, Ref, State};

/// A body's faces: local index by primary name, and each one's index in
/// [`State::everything`].
type BodyFaces<'a> = (HashMap<&'a str, usize>, Vec<u32>);

/// Finds faces of one model state by reference. Tables are built on first
/// use, so each further lookup takes the same time however large the part.
pub struct FaceLookup<'a> {
    state: &'a State,
    names: Option<FaceIndex<'a>>,
    bodies: HashMap<BodyId, Option<BodyFaces<'a>>>,
}

impl<'a> FaceLookup<'a> {
    pub fn new(state: &'a State) -> Self {
        FaceLookup {
            state,
            names: None,
            bodies: HashMap::new(),
        }
    }

    /// The face's index in [`State::everything`], or `None` when `r` isn't a
    /// face or it no longer exists. Agrees with [`crate::resolve`].
    pub fn index(&mut self, r: &Ref) -> Option<u32> {
        let state = self.state;
        let all = state.everything()?;
        match r {
            Ref::Face { name } => self
                .names
                .get_or_insert_with(|| all.names.face_index())
                .get(name),
            Ref::BodyTopology {
                body,
                kind: Kind::Face,
                name,
            } => {
                if !self.bodies.contains_key(body) {
                    let faces = state.any_body(body).ok().and_then(|(b, _)| {
                        let own = &b.geometry;
                        let whole = own.shape.indices_in(&all.shape, Kind::Face).ok()?;
                        let mut names = HashMap::new();
                        for (i, n) in own.names.faces.iter().enumerate() {
                            if let Some(n) = n.first() {
                                names.entry(n.as_str()).or_insert(i);
                            }
                        }
                        Some((names, whole))
                    });
                    self.bodies.insert(body.clone(), faces);
                }
                let (names, whole) = self.bodies[body].as_ref()?;
                whole.get(*names.get(name.as_str())?).copied()
            }
            _ => None,
        }
    }
}
