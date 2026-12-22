//! Appearances: colour, texture and physically based optical properties
//! assigned to faces, features, bodies or the whole part, and decals.
//!
//! The optical model is glTF 2.0 metallic-roughness with the transmission,
//! IOR, clearcoat and emissive-strength extensions, so the viewport, the path
//! tracer and glTF export all read one definition. Appearances are display
//! data: changing them never rebuilds the model.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::display::Display;
use crate::{BodyId, FaceLookup, FeatureId, Ref, State};

fn one() -> f64 {
    1.0
}
fn half() -> f64 {
    0.5
}
fn ior() -> f64 {
    1.5
}
fn grey() -> [f64; 3] {
    [0.72, 0.74, 0.78]
}
fn tile() -> [f64; 2] {
    [100.0, 100.0]
}

/// A texture image: one stored in the document by content hash, or one the
/// app generates (brushed, knurled, checker, ...), which costs no file size.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum TextureRef {
    /// A texture in [`Appearances::textures`].
    Stored { id: String },
    /// A procedural texture by name.
    Builtin { name: String },
}

impl TextureRef {
    /// The ID of an image stored in the document.
    pub fn stored(&self) -> Option<&str> {
        match self {
            TextureRef::Stored { id } => Some(id),
            TextureRef::Builtin { .. } => None,
        }
    }
}

/// How a texture is laid onto faces.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MappingKind {
    /// Along each face's own parameters, scaled by arc length.
    #[default]
    Surface,
    /// Projected along the frame's normal.
    Projection,
    Spherical,
    Cylindrical,
    /// Projected along whichever frame axis is closest to each face normal.
    Box,
}

/// A texture's placement. Lengths are model mm.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "TextureMapping")]
pub struct Mapping {
    #[serde(default)]
    pub kind: MappingKind,
    /// Frame origin.
    #[serde(default)]
    pub origin: [f64; 3],
    /// Projection direction, or the cylinder or sphere axis.
    #[serde(default = "z_axis")]
    pub axis: [f64; 3],
    /// Texture up direction (V) in the frame. World Y, or else X, when it runs
    /// along the axis.
    #[serde(default = "y_axis")]
    pub up: [f64; 3],
    /// Size of one texture tile, mm (width, height).
    #[serde(default = "tile")]
    pub size: [f64; 2],
    /// Counter-clockwise turn about the origin, radians, seen against the axis
    /// or from outside the cylinder or sphere.
    #[serde(default)]
    pub rotation: f64,
    /// Flips the image left to right, in place.
    #[serde(default)]
    pub mirror_u: bool,
    /// Flips the image upside down, in place.
    #[serde(default)]
    pub mirror_v: bool,
    /// Moves the texture along its own turned right and up directions, in
    /// tiles. Mirroring doesn't change which way it moves.
    #[serde(default)]
    pub offset: [f64; 2],
}

fn z_axis() -> [f64; 3] {
    [0.0, 0.0, 1.0]
}
fn y_axis() -> [f64; 3] {
    [0.0, 1.0, 0.0]
}

impl Default for Mapping {
    fn default() -> Self {
        Mapping {
            kind: MappingKind::Surface,
            origin: [0.0; 3],
            axis: z_axis(),
            up: y_axis(),
            size: tile(),
            rotation: 0.0,
            mirror_u: false,
            mirror_v: false,
            offset: [0.0; 2],
        }
    }
}

impl Mapping {
    pub fn validate(&self) -> Result<(), String> {
        if self.size.iter().any(|s| *s <= 0.0 || !s.is_finite()) {
            return Err("texture size must be positive".into());
        }
        if self.axis.iter().all(|v| v.abs() < 1e-12) {
            return Err("the mapping axis is zero".into());
        }
        Ok(())
    }
}

/// One appearance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Appearance {
    pub name: String,
    /// Base colour, sRGB 0–1. Multiplies the texture when there is one.
    #[serde(default = "grey")]
    pub color: [f64; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub texture: Option<TextureRef>,
    /// 0 dielectric, 1 metal.
    #[serde(default)]
    pub metalness: f64,
    /// 0 mirror, 1 matte.
    #[serde(default = "half")]
    pub roughness: f64,
    /// 1 opaque, 0 invisible (alpha blending).
    #[serde(default = "one")]
    pub opacity: f64,
    /// Light passing through, as in glass (0–1).
    #[serde(default)]
    pub transmission: f64,
    #[serde(default = "ior")]
    pub ior: f64,
    /// A clear lacquer over the base (0–1), as on car paint.
    #[serde(default)]
    pub clearcoat: f64,
    #[serde(default)]
    pub clearcoat_roughness: f64,
    /// Light the surface gives off, sRGB 0–1.
    #[serde(default)]
    pub emissive: [f64; 3],
    #[serde(default = "one")]
    pub emissive_strength: f64,
    /// Tangent-space normal map for surface finish.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_map: Option<TextureRef>,
    #[serde(default = "one")]
    pub normal_scale: f64,
    /// Height map for surface finish, used when there is no normal map.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bump_map: Option<TextureRef>,
    #[serde(default = "one")]
    pub bump_scale: f64,
    #[serde(default)]
    pub mapping: Mapping,
}

impl Default for Appearance {
    fn default() -> Self {
        Appearance {
            name: "Default".into(),
            color: grey(),
            texture: None,
            metalness: 0.0,
            roughness: 0.5,
            opacity: 1.0,
            transmission: 0.0,
            ior: 1.5,
            clearcoat: 0.0,
            clearcoat_roughness: 0.0,
            emissive: [0.0; 3],
            emissive_strength: 1.0,
            normal_map: None,
            normal_scale: 1.0,
            bump_map: None,
            bump_scale: 1.0,
            mapping: Mapping::default(),
        }
    }
}

impl Appearance {
    /// Check ranges; returns the first problem.
    pub fn validate(&self) -> Result<(), String> {
        let unit = |name: &str, v: f64| {
            if (0.0..=1.0).contains(&v) {
                Ok(())
            } else {
                Err(format!("{name} must be between 0 and 1"))
            }
        };
        for (i, c) in self.color.iter().enumerate() {
            unit(["red", "green", "blue"][i], *c)?;
        }
        unit("metalness", self.metalness)?;
        unit("roughness", self.roughness)?;
        unit("opacity", self.opacity)?;
        unit("transmission", self.transmission)?;
        unit("clearcoat", self.clearcoat)?;
        unit("clearcoat roughness", self.clearcoat_roughness)?;
        if !(1.0..=3.0).contains(&self.ior) {
            return Err("index of refraction must be between 1 and 3".into());
        }
        if self.emissive.iter().any(|c| !(0.0..=1.0).contains(c)) {
            return Err("emission colour must be between 0 and 1".into());
        }
        if self.emissive_strength < 0.0 {
            return Err("emission strength can't be negative".into());
        }
        self.mapping.validate()
    }

    /// The images it uses: colour, normal and bump.
    pub fn images(&self) -> impl Iterator<Item = &TextureRef> {
        [&self.texture, &self.normal_map, &self.bump_map]
            .into_iter()
            .flatten()
    }

    /// IDs of the document's stored images it uses.
    pub fn stored(&self) -> impl Iterator<Item = &str> {
        self.images().filter_map(TextureRef::stored)
    }

    /// Plain colours draw without UVs or textures.
    pub fn textured(&self) -> bool {
        self.texture.is_some() || self.normal_map.is_some() || self.bump_map.is_some()
    }
}

/// What an appearance is applied to.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum AppearanceTarget {
    Face {
        face: Ref,
    },
    /// Every face a feature created.
    Feature {
        id: FeatureId,
    },
    Body {
        body: BodyId,
    },
    /// The whole part.
    Part,
}

impl AppearanceTarget {
    /// Lower wins: face, feature, body, part.
    fn priority(&self) -> u8 {
        match self {
            AppearanceTarget::Face { .. } => 0,
            AppearanceTarget::Feature { .. } => 1,
            AppearanceTarget::Body { .. } => 2,
            AppearanceTarget::Part => 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Assignment {
    pub target: AppearanceTarget,
    pub appearance: Appearance,
}

/// What a decal shows of its image.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum DecalMask {
    /// The whole image.
    #[default]
    None,
    /// The image's own alpha channel.
    ImageAlpha,
    /// Pixels near a colour are clear.
    Color {
        color: [f64; 3],
        /// Colour distance treated as a match (0–1).
        tolerance: f64,
    },
}

/// An image applied over faces, once, centred on the mapping's origin. The
/// mapping is a projection, cylindrical or spherical; a projected image shows
/// only on the sides facing it. See [`crate::texture_map`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Decal {
    pub id: u32,
    pub name: String,
    pub image: TextureRef,
    #[serde(default)]
    pub mask: DecalMask,
    #[schemars(length(min = 1))]
    pub faces: Vec<Ref>,
    /// Placement: `projection`, `cylindrical` or `spherical`, with `size` the
    /// decal's width and height in mm.
    pub mapping: Mapping,
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default)]
    pub hidden: bool,
}

impl Decal {
    pub fn validate(&self) -> Result<(), String> {
        if self.faces.is_empty() {
            return Err("choose at least one face".into());
        }
        if !(0.0..=1.0).contains(&self.opacity) {
            return Err("opacity must be between 0 and 1".into());
        }
        if let DecalMask::Color { color, tolerance } = &self.mask
            && color
                .iter()
                .chain([tolerance])
                .any(|v| !(0.0..=1.0).contains(v))
        {
            return Err("mask colour and tolerance must be between 0 and 1".into());
        }
        // Neither has one place for a single image.
        if matches!(self.mapping.kind, MappingKind::Surface | MappingKind::Box) {
            return Err("place a decal with a projection, cylindrical or spherical mapping".into());
        }
        self.mapping.validate()
    }
}

/// An image stored in the document. The data is shared, so cloning a
/// document (undo, rebuild) never copies it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Texture {
    pub name: String,
    /// `image/png` or `image/jpeg`.
    pub mime: String,
    /// Base64 file data.
    #[schemars(with = "String")]
    pub data: Arc<str>,
}

/// All appearance data of a document.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Appearances {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assignments: Vec<Assignment>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub decals: Vec<Decal>,
    /// Images by content hash.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub textures: BTreeMap<String, Texture>,
}

impl Appearances {
    pub fn is_empty(&self) -> bool {
        self.assignments.is_empty() && self.decals.is_empty() && self.textures.is_empty()
    }

    /// Replace the assignment on `target`, or add one.
    pub fn assign(&mut self, target: AppearanceTarget, appearance: Appearance) {
        match self.assignments.iter_mut().find(|a| a.target == target) {
            Some(a) => a.appearance = appearance,
            None => self.assignments.push(Assignment { target, appearance }),
        }
    }

    /// Remove the assignment on `target`; returns whether there was one.
    pub fn clear(&mut self, target: &AppearanceTarget) -> bool {
        let before = self.assignments.len();
        self.assignments.retain(|a| &a.target != target);
        before != self.assignments.len()
    }

    /// [`store`] an image in this document.
    pub fn store(&mut self, name: &str, mime: &str, bytes: &[u8]) -> String {
        store(&mut self.textures, name, mime, bytes)
    }

    /// IDs of the stored images these and `display`'s scene use.
    pub fn used_textures(&self, display: &Display) -> BTreeSet<String> {
        let looks = self.assignments.iter().flat_map(|a| a.appearance.stored());
        let decals = self.decals.iter().filter_map(|d| d.image.stored());
        looks
            .chain(decals)
            .chain(display.stored_image())
            .map(str::to_string)
            .collect()
    }

    /// Drop stored images neither these nor `display`'s scene use, as saving
    /// does.
    pub fn prune(&mut self, display: &Display) {
        let used = self.used_textures(display);
        self.textures.retain(|id, _| used.contains(id));
    }

    /// Drop stored images that were in use (`was`, from
    /// [`Appearances::used_textures`] before an edit) and aren't now. Images
    /// added but not used yet stay, until the document is saved.
    pub fn release(&mut self, was: &BTreeSet<String>, display: &Display) {
        let used = self.used_textures(display);
        self.textures
            .retain(|id, _| used.contains(id) || !was.contains(id));
    }

    pub fn validate(&self) -> Result<(), String> {
        for a in &self.assignments {
            a.appearance
                .validate()
                .map_err(|e| format!("{}: {e}", a.appearance.name))?;
            if let Some(id) = a
                .appearance
                .stored()
                .find(|id| !self.textures.contains_key(*id))
            {
                return Err(format!("{}: texture {id} is missing", a.appearance.name));
            }
        }
        let mut ids = BTreeSet::new();
        for d in &self.decals {
            d.validate().map_err(|e| format!("decal {}: {e}", d.name))?;
            if !ids.insert(d.id) {
                return Err(format!("decal id {} is used twice", d.id));
            }
            if let Some(id) = d.image.stored()
                && !self.textures.contains_key(id)
            {
                return Err(format!("decal {}: image {id} is missing", d.name));
            }
        }
        Ok(())
    }
}

/// Store image bytes; returns their content ID. Storing the same bytes twice
/// keeps one copy.
pub fn store(
    textures: &mut BTreeMap<String, Texture>,
    name: &str,
    mime: &str,
    bytes: &[u8],
) -> String {
    use base64::Engine;
    let id = format!("t{:016x}", content_hash(bytes));
    textures.entry(id.clone()).or_insert_with(|| Texture {
        name: name.into(),
        mime: mime.into(),
        data: base64::engine::general_purpose::STANDARD
            .encode(bytes)
            .into(),
    });
    id
}

/// FNV-1a, for content IDs that stay the same across runs and platforms.
pub fn content_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// The assignment each face of [`State::everything`] and each graphics mesh
/// body shows, as an index into `assignments`; `None` for the material's or
/// the default appearance. Assignments whose target no longer exists are
/// reported, not applied. [`crate::look::look`] adds the rest.
pub struct Resolution {
    pub faces: Vec<Option<u32>>,
    pub meshes: Vec<Option<u32>>,
    pub missing: Vec<u32>,
}

/// The assignment shown on each of a list of items: the lowest priority
/// number wins, and the later assignment on a tie.
struct Winners(Vec<Option<(u8, u32)>>);

impl Winners {
    fn apply(&mut self, item: usize, assignment: u32, priority: u8) {
        if self.0[item].is_none_or(|(p, _)| priority <= p) {
            self.0[item] = Some((priority, assignment));
        }
    }

    fn done(self) -> Vec<Option<u32>> {
        self.0.into_iter().map(|w| w.map(|(_, a)| a)).collect()
    }
}

pub fn resolve_faces(state: &State, appearances: &Appearances) -> Resolution {
    let all = state.everything();
    let names = all.map_or(&[][..], |a| &a.names.faces);
    let mut faces = Winners(vec![None; names.len()]);
    let mut meshes = Winners(vec![None; state.meshes.len()]);
    let mut missing = Vec::new();
    let mut lookup = FaceLookup::new(state);
    for (a, assignment) in appearances.assignments.iter().enumerate() {
        let a = a as u32;
        let p = assignment.target.priority();
        let mut found = false;
        match &assignment.target {
            AppearanceTarget::Part => {
                (0..names.len()).for_each(|i| faces.apply(i, a, p));
                (0..state.meshes.len()).for_each(|i| meshes.apply(i, a, p));
                found = true;
            }
            AppearanceTarget::Face { face } => {
                if let Some(index) = lookup.index(face) {
                    faces.apply(index as usize, a, p);
                    found = true;
                }
            }
            AppearanceTarget::Feature { id } => {
                let prefix = format!("{id}.");
                for (i, names) in names.iter().enumerate() {
                    if names.first().is_some_and(|name| name.starts_with(&prefix)) {
                        faces.apply(i, a, p);
                        found = true;
                    }
                }
            }
            AppearanceTarget::Body { body } => {
                if let Some(i) = state.meshes.iter().position(|m| &m.id == body) {
                    meshes.apply(i, a, p);
                    found = true;
                }
                let indices = state
                    .bodies
                    .iter()
                    .chain(&state.surfaces)
                    .find(|b| &b.id == body)
                    .zip(all)
                    .and_then(|(b, all)| {
                        let shape = &b.geometry.shape;
                        shape.indices_in(&all.shape, of_geom::Kind::Face).ok()
                    });
                if let Some(indices) = indices {
                    found = true;
                    for i in indices {
                        faces.apply(i as usize, a, p);
                    }
                }
            }
        }
        if !found {
            missing.push(a);
        }
    }
    Resolution {
        faces: faces.done(),
        meshes: meshes.done(),
        missing,
    }
}

/// The built-in appearance library: name, category and appearance.
pub fn library() -> Vec<(&'static str, Appearance)> {
    fn a(name: &str, color: [f64; 3], metalness: f64, roughness: f64) -> Appearance {
        Appearance {
            name: name.into(),
            color,
            metalness,
            roughness,
            ..Default::default()
        }
    }
    fn tex(mut x: Appearance, name: &str, size: f64) -> Appearance {
        x.normal_map = Some(TextureRef::Builtin { name: name.into() });
        x.mapping.size = [size, size];
        x
    }
    fn colored(mut x: Appearance, name: &str, size: f64) -> Appearance {
        x.texture = Some(TextureRef::Builtin { name: name.into() });
        x.mapping.size = [size, size];
        x
    }
    fn glass(name: &str, color: [f64; 3], roughness: f64) -> Appearance {
        Appearance {
            name: name.into(),
            color,
            roughness,
            transmission: 1.0,
            ior: 1.5,
            ..Default::default()
        }
    }
    fn paint(name: &str, color: [f64; 3]) -> Appearance {
        Appearance {
            name: name.into(),
            color,
            roughness: 0.35,
            clearcoat: 1.0,
            clearcoat_roughness: 0.05,
            ..Default::default()
        }
    }
    let mut out = vec![
        ("Metal", a("Polished Steel", [0.77, 0.78, 0.78], 1.0, 0.08)),
        ("Metal", a("Satin Steel", [0.72, 0.73, 0.74], 1.0, 0.3)),
        (
            "Metal",
            tex(
                a("Brushed Steel", [0.74, 0.75, 0.76], 1.0, 0.35),
                "brushed",
                40.0,
            ),
        ),
        ("Metal", a("Cast Iron", [0.42, 0.42, 0.42], 1.0, 0.7)),
        (
            "Metal",
            a("Polished Aluminum", [0.91, 0.92, 0.92], 1.0, 0.06),
        ),
        ("Metal", a("Satin Aluminum", [0.88, 0.89, 0.9], 1.0, 0.32)),
        (
            "Metal",
            tex(
                a("Brushed Aluminum", [0.89, 0.9, 0.91], 1.0, 0.35),
                "brushed",
                40.0,
            ),
        ),
        (
            "Metal",
            tex(
                a("Bead-Blasted Aluminum", [0.86, 0.87, 0.88], 1.0, 0.55),
                "noise",
                10.0,
            ),
        ),
        (
            "Metal",
            a("Black Anodized Aluminum", [0.06, 0.06, 0.07], 1.0, 0.4),
        ),
        (
            "Metal",
            a("Red Anodized Aluminum", [0.55, 0.05, 0.06], 1.0, 0.35),
        ),
        (
            "Metal",
            a("Blue Anodized Aluminum", [0.06, 0.18, 0.55], 1.0, 0.35),
        ),
        ("Metal", a("Polished Brass", [0.91, 0.78, 0.42], 1.0, 0.08)),
        ("Metal", a("Polished Copper", [0.96, 0.64, 0.54], 1.0, 0.08)),
        ("Metal", a("Polished Bronze", [0.8, 0.5, 0.25], 1.0, 0.12)),
        ("Metal", a("Chrome", [0.95, 0.95, 0.95], 1.0, 0.02)),
        ("Metal", a("Gold", [1.0, 0.77, 0.34], 1.0, 0.08)),
        ("Metal", a("Titanium", [0.62, 0.6, 0.57], 1.0, 0.3)),
        ("Metal", a("Galvanized Steel", [0.7, 0.72, 0.73], 1.0, 0.45)),
        (
            "Metal",
            tex(
                a("Knurled Steel", [0.74, 0.75, 0.76], 1.0, 0.3),
                "knurl",
                4.0,
            ),
        ),
        (
            "Metal",
            tex(
                a("Hammered Copper", [0.95, 0.62, 0.5], 1.0, 0.2),
                "hammered",
                40.0,
            ),
        ),
        (
            "Metal",
            tex(
                a("Diamond Plate", [0.8, 0.81, 0.82], 1.0, 0.3),
                "diamond_plate",
                30.0,
            ),
        ),
        (
            "Plastic",
            a("Glossy White Plastic", [0.95, 0.95, 0.94], 0.0, 0.15),
        ),
        (
            "Plastic",
            a("Matte White Plastic", [0.93, 0.93, 0.92], 0.0, 0.6),
        ),
        (
            "Plastic",
            a("Glossy Black Plastic", [0.03, 0.03, 0.03], 0.0, 0.12),
        ),
        (
            "Plastic",
            a("Matte Black Plastic", [0.04, 0.04, 0.04], 0.0, 0.65),
        ),
        ("Plastic", a("Grey ABS", [0.5, 0.5, 0.5], 0.0, 0.5)),
        ("Plastic", a("Red Plastic", [0.75, 0.08, 0.07], 0.0, 0.3)),
        ("Plastic", a("Orange Plastic", [0.95, 0.42, 0.05], 0.0, 0.3)),
        ("Plastic", a("Yellow Plastic", [0.96, 0.8, 0.1], 0.0, 0.3)),
        ("Plastic", a("Green Plastic", [0.1, 0.55, 0.2], 0.0, 0.3)),
        ("Plastic", a("Blue Plastic", [0.08, 0.25, 0.7], 0.0, 0.3)),
        (
            "Plastic",
            tex(
                a("Textured Black Plastic", [0.05, 0.05, 0.05], 0.0, 0.7),
                "noise",
                6.0,
            ),
        ),
        ("Plastic", a("Natural Nylon", [0.92, 0.9, 0.84], 0.0, 0.55)),
        ("Plastic", a("Acetal", [0.94, 0.94, 0.92], 0.0, 0.35)),
        ("Plastic", {
            let mut p = a("Translucent Plastic", [0.9, 0.92, 0.95], 0.0, 0.3);
            p.transmission = 0.6;
            p
        }),
        ("Plastic", a("3D Printed PLA", [0.9, 0.9, 0.88], 0.0, 0.45)),
        ("Rubber", a("Black Rubber", [0.04, 0.04, 0.04], 0.0, 0.85)),
        ("Rubber", a("Grey Rubber", [0.3, 0.3, 0.3], 0.0, 0.85)),
        ("Rubber", a("Silicone", [0.85, 0.3, 0.25], 0.0, 0.6)),
        (
            "Rubber",
            tex(a("Tire Rubber", [0.05, 0.05, 0.05], 0.0, 0.9), "noise", 3.0),
        ),
        ("Glass", glass("Clear Glass", [1.0, 1.0, 1.0], 0.0)),
        ("Glass", glass("Frosted Glass", [1.0, 1.0, 1.0], 0.45)),
        ("Glass", glass("Green Glass", [0.65, 0.9, 0.7], 0.0)),
        ("Glass", glass("Blue Glass", [0.6, 0.75, 0.95], 0.0)),
        ("Glass", glass("Clear Acrylic", [1.0, 1.0, 1.0], 0.02)),
        ("Glass", glass("Polycarbonate", [0.97, 0.98, 1.0], 0.04)),
        ("Paint", paint("Red Gloss Paint", [0.7, 0.04, 0.04])),
        ("Paint", paint("Blue Gloss Paint", [0.05, 0.15, 0.6])),
        ("Paint", paint("Black Gloss Paint", [0.02, 0.02, 0.02])),
        ("Paint", paint("White Gloss Paint", [0.92, 0.92, 0.92])),
        ("Paint", paint("Yellow Gloss Paint", [0.95, 0.75, 0.05])),
        ("Paint", {
            let mut p = paint("Metallic Silver Paint", [0.6, 0.62, 0.65]);
            p.metalness = 0.6;
            p
        }),
        (
            "Paint",
            a("Powder Coat Black", [0.05, 0.05, 0.05], 0.0, 0.55),
        ),
        (
            "Paint",
            a("Powder Coat Grey", [0.35, 0.36, 0.37], 0.0, 0.55),
        ),
        (
            "Wood",
            colored(a("Oak", [1.0, 1.0, 1.0], 0.0, 0.6), "wood_oak", 200.0),
        ),
        (
            "Wood",
            colored(
                a("Walnut", [1.0, 1.0, 1.0], 0.0, 0.55),
                "wood_walnut",
                200.0,
            ),
        ),
        (
            "Wood",
            colored(a("Pine", [1.0, 1.0, 1.0], 0.0, 0.65), "wood_pine", 200.0),
        ),
        (
            "Wood",
            colored(a("Plywood", [1.0, 1.0, 1.0], 0.0, 0.7), "wood_ply", 300.0),
        ),
        (
            "Stone",
            colored(a("Granite", [1.0, 1.0, 1.0], 0.0, 0.4), "granite", 300.0),
        ),
        (
            "Stone",
            colored(a("Marble", [1.0, 1.0, 1.0], 0.0, 0.2), "marble", 400.0),
        ),
        (
            "Stone",
            colored(a("Concrete", [1.0, 1.0, 1.0], 0.0, 0.85), "concrete", 250.0),
        ),
        (
            "Other",
            colored(
                a("Carbon Fiber", [1.0, 1.0, 1.0], 0.0, 0.25),
                "carbon_fiber",
                20.0,
            ),
        ),
        (
            "Other",
            colored(a("Checker", [1.0, 1.0, 1.0], 0.0, 0.5), "checker", 20.0),
        ),
        (
            "Other",
            colored(a("Grid", [1.0, 1.0, 1.0], 0.0, 0.6), "grid", 100.0),
        ),
        ("Other", a("Ceramic", [0.95, 0.95, 0.93], 0.0, 0.1)),
        ("Other", {
            let mut e = a("Emissive White", [1.0, 1.0, 1.0], 0.0, 0.5);
            e.emissive = [1.0, 1.0, 1.0];
            e.emissive_strength = 4.0;
            e
        }),
    ];
    for (_, x) in &mut out {
        // Clear coats and carbon fibre look best with a slight coat too.
        if x.name == "Carbon Fiber" {
            x.clearcoat = 1.0;
        }
    }
    out
}

/// A library appearance by name, ignoring case.
pub fn by_name(name: &str) -> Option<Appearance> {
    library()
        .into_iter()
        .map(|(_, a)| a)
        .find(|a| a.name.eq_ignore_ascii_case(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_is_valid_and_names_are_unique() {
        let lib = library();
        assert!(lib.len() >= 60, "{} appearances", lib.len());
        let mut names = std::collections::BTreeSet::new();
        for (_, a) in &lib {
            a.validate().unwrap();
            assert!(names.insert(a.name.clone()), "{} twice", a.name);
            for t in [&a.texture, &a.normal_map, &a.bump_map]
                .into_iter()
                .flatten()
            {
                if let TextureRef::Builtin { name } = t {
                    assert!(crate::textures::BUILTIN.contains(&name.as_str()), "{name}");
                }
            }
        }
        assert!(by_name("brushed aluminum").is_some());
    }

    #[test]
    fn stored_textures_are_shared_and_pruned() {
        let mut a = Appearances::default();
        let id = a.store("logo.png", "image/png", b"png bytes");
        assert_eq!(a.store("again.png", "image/png", b"png bytes"), id);
        assert_eq!(a.textures.len(), 1);
        let copy = a.clone();
        assert!(Arc::ptr_eq(&copy.textures[&id].data, &a.textures[&id].data));
        let look = Appearance {
            texture: Some(TextureRef::Stored { id: id.clone() }),
            ..Default::default()
        };
        a.assign(AppearanceTarget::Part, look);
        a.validate().unwrap();
        let plain = Display::default();
        a.prune(&plain);
        assert_eq!(a.textures.len(), 1);
        let before = a.used_textures(&plain);
        a.clear(&AppearanceTarget::Part);
        // The scene's background still uses it.
        let mut scene = crate::display::scenes().remove(0);
        scene.background = crate::display::Background::Image {
            image: TextureRef::Stored { id },
        };
        let display = Display {
            scene: Some(scene),
            ..Default::default()
        };
        a.prune(&display);
        a.release(&before, &display);
        assert_eq!(a.textures.len(), 1);
        let mut released = a.clone();
        released.release(&before, &plain);
        assert!(released.textures.is_empty());
        a.prune(&plain);
        assert!(a.textures.is_empty());
    }

    #[test]
    fn rejects_out_of_range_values() {
        let mut a = Appearance {
            roughness: 1.5,
            ..Default::default()
        };
        assert!(a.validate().unwrap_err().contains("roughness"));
        a.roughness = 0.5;
        a.ior = 0.5;
        assert!(a.validate().unwrap_err().contains("refraction"));
    }
}
