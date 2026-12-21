//! `appearance.*` methods: assign colours, textures and decals to a part, or
//! override how an assembly's components look. They change display data only,
//! so nothing rebuilds and results carry a `look` instead of a new scene.

use std::collections::BTreeMap;
use std::path::PathBuf;

use of_assembly::document::ComponentOverride;
use of_assembly::{AssemblyDocument, Loaded};
use of_drawing::image;
use of_model::appearance::{
    self, Appearance, AppearanceTarget, Appearances, Decal, DecalMask, Mapping, MappingKind,
    Texture, TextureRef,
};
use of_model::display::Display;
use of_model::geom::{DVec3, FaceInfo, SurfaceKind};
use of_model::look;
use of_model::textures::{self, TextureMap};
use of_model::{Document, Ref, Resolved, State, resolve};
use of_protocol::{ErrorCode, RpcError, b64_u32};
use schemars::JsonSchema;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::asm::AsmSession;
use crate::session::Session;

type R = Result<Value, RpcError>;

/// Largest image taken into a document.
const MAX_IMAGE: usize = 8 << 20;

fn args<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|e| RpcError::params(e.to_string()))
}

fn unknown_method(method: &str) -> RpcError {
    RpcError::new(
        RpcError::METHOD_NOT_FOUND,
        format!("unknown method {method}"),
    )
}

#[derive(Deserialize, JsonSchema)]
pub struct AssignAppearance {
    /// In a part: faces, features, bodies or the whole part.
    #[serde(default)]
    pub targets: Vec<AppearanceTarget>,
    /// In an assembly: component keys from the top, such as ["3"] or
    /// ["4", "1"] inside subassembly 4.
    #[serde(default)]
    pub components: Vec<Vec<String>>,
    /// A library appearance by name.
    #[serde(default)]
    pub library: Option<String>,
    /// Or a complete appearance; omitted properties take their defaults.
    #[serde(default)]
    pub appearance: Option<Appearance>,
}

#[derive(Deserialize, JsonSchema)]
pub struct ClearAppearance {
    #[serde(default)]
    pub targets: Vec<AppearanceTarget>,
    /// In an assembly: component keys from the top.
    #[serde(default)]
    pub components: Vec<Vec<String>>,
    /// Remove every assignment (or component override).
    #[serde(default)]
    pub all: bool,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddTexture {
    /// A PNG or JPEG file, 8 MB at most.
    #[serde(default)]
    pub path: Option<PathBuf>,
    /// Or the file's contents, base64.
    #[serde(default)]
    pub data: Option<String>,
    /// Defaults to the file's name.
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
pub struct GetTexture {
    pub texture: TextureRef,
    /// Which image of a built-in texture. Stored textures have only one.
    #[serde(default)]
    pub map: TextureMap,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddDecal {
    pub image: TextureRef,
    #[schemars(length(min = 1))]
    pub faces: Vec<Ref>,
    /// Defaults to "Decal N".
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub mask: DecalMask,
    /// Placement: the image is centred on `origin` and `size` is its width
    /// and height, mm. When omitted it is centred on the first face, sized to
    /// fit and wrapped around cylinders.
    #[serde(default)]
    pub mapping: Option<Mapping>,
    /// Defaults to 1, opaque.
    #[serde(default)]
    pub opacity: Option<f64>,
}

/// Fields to change on a decal; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateDecal {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub image: Option<TextureRef>,
    #[serde(default)]
    pub mask: Option<DecalMask>,
    #[serde(default)]
    pub faces: Option<Vec<Ref>>,
    #[serde(default)]
    pub mapping: Option<Mapping>,
    #[serde(default)]
    pub opacity: Option<f64>,
    #[serde(default)]
    pub hidden: Option<bool>,
}

#[derive(Deserialize, JsonSchema)]
pub struct DecalIds {
    pub ids: Vec<u32>,
}

/// A part's look for clients. Indices are into its mesh's faces.
pub fn look(doc: &Document, state: &State) -> Value {
    let l = look::look(doc, state);
    let meshes: Map<String, Value> = l
        .meshes
        .iter()
        .filter(|(_, i)| *i != look::DEFAULT)
        .map(|(id, i)| (id.0.clone(), json!(i)))
        .collect();
    json!({
        "appearance_table": l.table,
        "face_appearance": b64_u32(&l.faces),
        "mesh_appearance": meshes,
        "decals": l.decals,
    })
}

/// Whether two versions of a part differ in display data alone, so undo can
/// switch between them without rebuilding.
pub fn only_display_differs(a: &mut Document, b: &mut Document) -> bool {
    let take = |d: &mut Document| {
        (
            std::mem::take(&mut d.display),
            std::mem::take(&mut d.appearances),
        )
    };
    let (da, db) = (take(a), take(b));
    let same = a == b;
    (a.display, a.appearances) = da;
    (b.display, b.appearances) = db;
    same
}

/// The same for assemblies, whose component overrides are display data too.
pub fn only_assembly_display_differs(a: &AssemblyDocument, b: &AssemblyDocument) -> bool {
    let plain = |d: &AssemblyDocument| {
        let mut d = d.clone();
        d.display = Default::default();
        d.overrides.clear();
        d.textures.clear();
        d
    };
    plain(a) == plain(b)
}

fn library() -> Value {
    let mut categories: Vec<(&str, Vec<Appearance>)> = Vec::new();
    for (category, a) in appearance::library() {
        match categories.iter_mut().find(|(c, _)| *c == category) {
            Some((_, list)) => list.push(a),
            None => categories.push((category, vec![a])),
        }
    }
    json!({
        "categories": categories
            .into_iter()
            .map(|(name, appearances)| json!({ "name": name, "appearances": appearances }))
            .collect::<Vec<_>>(),
        "textures": textures::BUILTIN,
        "default": Appearance::default(),
    })
}

fn check_builtin(t: &TextureRef) -> Result<(), RpcError> {
    match t {
        TextureRef::Builtin { name } if !textures::BUILTIN.contains(&name.as_str()) => {
            Err(RpcError::params(format!(
                "no built-in texture {name}; choose one of {}",
                textures::BUILTIN.join(", ")
            )))
        }
        _ => Ok(()),
    }
}

/// The appearance an assignment names or spells out.
fn chosen(library: Option<String>, given: Option<Appearance>) -> Result<Appearance, RpcError> {
    let a = match (library, given) {
        (Some(name), None) => appearance::by_name(&name)
            .ok_or_else(|| RpcError::params(format!("no library appearance {name}")))?,
        (None, Some(a)) => a,
        _ => return Err(RpcError::params("give either library or appearance")),
    };
    a.validate().map_err(RpcError::params)?;
    a.images().try_for_each(check_builtin)?;
    Ok(a)
}

/// Take a PNG or JPEG into `textures`; returns what the caller needs to use it.
fn add_texture(textures: &mut BTreeMap<String, Texture>, p: AddTexture) -> R {
    let too_big = || RpcError::params("the image is larger than 8 MB; use a smaller one");
    let (bytes, file) = match (&p.path, &p.data) {
        (Some(path), None) => {
            let open = |e| RpcError::failed(format!("could not open {}: {e}", path.display()));
            if std::fs::metadata(path).map_err(open)?.len() > MAX_IMAGE as u64 {
                return Err(too_big());
            }
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
            (std::fs::read(path).map_err(open)?, name)
        }
        (None, Some(data)) => {
            let bytes = image::base64_bytes(data).map_err(RpcError::params)?;
            (bytes, None)
        }
        _ => return Err(RpcError::params("give either path or data")),
    };
    if bytes.len() > MAX_IMAGE {
        return Err(too_big());
    }
    let img = image::decode(&bytes).map_err(RpcError::params)?;
    let mime = match img.pixels {
        image::Pixels::Jpeg { .. } => "image/jpeg",
        image::Pixels::Rgb { .. } => "image/png",
    };
    let name = p
        .name
        .filter(|n| !n.trim().is_empty())
        .or(file)
        .unwrap_or_else(|| "Texture".into());
    let id = appearance::store(textures, &name, mime, &bytes);
    Ok(json!({ "texture": { "id": id, "width": img.width, "height": img.height } }))
}

fn get_texture(p: GetTexture, find: impl Fn(&str) -> Option<Texture>) -> R {
    match &p.texture {
        TextureRef::Stored { id } => {
            let t = find(id).ok_or_else(|| {
                RpcError::coded(ErrorCode::UnknownRef, format!("no texture {id}"))
            })?;
            Ok(json!({ "name": t.name, "mime": t.mime, "data": t.data }))
        }
        TextureRef::Builtin { name } => {
            check_builtin(&p.texture)?;
            let file = textures::png(name, p.map).ok_or_else(|| RpcError::failed("not drawn"))?;
            Ok(json!({ "name": name, "mime": "image/png", "data": image::encode_base64(&file) }))
        }
    }
}

fn texture_names(textures: &BTreeMap<String, Texture>) -> Value {
    textures
        .iter()
        .map(|(id, t)| json!({ "id": id, "name": t.name, "mime": t.mime }))
        .collect()
}

fn face_index(state: &State, r: &Ref) -> Option<u32> {
    match resolve(state, r) {
        Ok(Resolved::Face { index, .. }) => Some(index),
        _ => None,
    }
}

/// Remove the assignment on `target`, also when it names the same face
/// another way.
fn clear_target(a: &mut Appearances, state: &State, target: &AppearanceTarget) -> bool {
    let index = match target {
        AppearanceTarget::Face { face } => face_index(state, face),
        _ => None,
    };
    let before = a.assignments.len();
    a.assignments.retain(|x| {
        let same_face = match &x.target {
            AppearanceTarget::Face { face } => index.is_some() && face_index(state, face) == index,
            _ => false,
        };
        &x.target != target && !same_face
    });
    a.assignments.len() != before
}

fn unknown_target(target: &AppearanceTarget) -> RpcError {
    let what = match target {
        AppearanceTarget::Face { .. } => "that face doesn't exist".into(),
        AppearanceTarget::Feature { id } => format!("feature {id} has no faces to colour"),
        AppearanceTarget::Body { body } => format!("no body {}", body.0),
        AppearanceTarget::Part => "the part is empty".into(),
    };
    RpcError::coded(ErrorCode::UnknownRef, what)
}

fn check_faces(state: &State, faces: &[Ref]) -> Result<(), RpcError> {
    match faces.iter().find(|f| face_index(state, f).is_none()) {
        Some(_) => Err(RpcError::coded(
            ErrorCode::UnknownRef,
            "a decal face doesn't exist",
        )),
        None => Ok(()),
    }
}

/// Width over height of a texture, 1 for built-in ones.
fn aspect(a: &Appearances, t: &TextureRef) -> f64 {
    t.stored()
        .and_then(|id| a.textures.get(id))
        .and_then(|t| image::decode_base64(&t.data).ok())
        .map_or(1.0, |i| i.aspect())
}

/// Centre a decal on a face, upright, at half the face's size.
fn place_on(face: &FaceInfo, aspect: f64) -> Mapping {
    let width = 0.5 * face.area.max(0.0).sqrt().max(1e-3) * aspect.sqrt();
    let mut m = Mapping {
        size: [width, width / aspect],
        ..Default::default()
    };
    let upright = |n: DVec3| {
        if n.normalize_or_zero().z.abs() > 0.9 {
            DVec3::Y
        } else {
            DVec3::Z
        }
    };
    if face.kind == SurfaceKind::Cylinder {
        let axis = face.axis_dir.normalize_or(DVec3::Z);
        // Read towards the positive side whichever way the kernel's axis runs.
        let axis = if axis.max_element() < -axis.min_element() {
            -axis
        } else {
            axis
        };
        let along = |p: DVec3| (p - face.axis_origin).dot(axis);
        let out = face.point - face.axis_origin - axis * along(face.point);
        m.kind = MappingKind::Cylindrical;
        m.origin = (face.axis_origin + axis * along(face.centroid)).to_array();
        m.axis = axis.to_array();
        m.up = out.to_array();
        // Inside a hole the image is seen from the other side.
        m.mirror_u = out.dot(face.normal) < 0.0;
    } else {
        m.kind = MappingKind::Projection;
        m.origin = face.centroid.to_array();
        m.axis = face.normal.to_array();
        m.up = upright(face.normal).to_array();
    }
    m
}

/// An edit's extra result fields.
type Extra = Value;

/// Run a method that changes a part's appearances.
fn edit_part(
    old: &Appearances,
    display: &Display,
    state: &State,
    method: &str,
    params: Value,
) -> Result<(Appearances, Extra), RpcError> {
    let mut a = old.clone();
    let mut extra = json!({});
    let no_decal = |id: u32| RpcError::params(format!("no decal {id}"));
    match method {
        "appearance.assign" => {
            let p: AssignAppearance = args(params)?;
            if !p.components.is_empty() {
                return Err(RpcError::params("a part has no components; use targets"));
            }
            if p.targets.is_empty() {
                return Err(RpcError::params("choose what to colour in targets"));
            }
            let look = chosen(p.library, p.appearance)?;
            for t in p.targets {
                clear_target(&mut a, state, &t);
                a.assign(t.clone(), look.clone());
                let last = a.assignments.len() as u32 - 1;
                if appearance::resolve_faces(state, &a).missing.contains(&last) {
                    return Err(unknown_target(&t));
                }
            }
        }
        "appearance.clear" => {
            let p: ClearAppearance = args(params)?;
            let mut any = false;
            if p.all {
                any = !a.assignments.is_empty();
                a.assignments.clear();
            }
            for t in &p.targets {
                any |= clear_target(&mut a, state, t);
            }
            if !any {
                return Err(RpcError::params("nothing there has an appearance"));
            }
        }
        "appearance.texture.add" => extra = add_texture(&mut a.textures, args(params)?)?,
        "appearance.decal.add" => {
            let p: AddDecal = args(params)?;
            check_builtin(&p.image)?;
            check_faces(state, &p.faces)?;
            let id = a.decals.iter().map(|d| d.id).max().unwrap_or(0) + 1;
            let mapping = match (p.mapping, p.faces.first()) {
                (Some(m), _) => m,
                (None, Some(face)) => match resolve(state, face) {
                    Ok(Resolved::Face { info, .. }) => place_on(&info, aspect(&a, &p.image)),
                    _ => Mapping::default(),
                },
                (None, None) => return Err(RpcError::params("choose at least one face")),
            };
            a.decals.push(Decal {
                id,
                name: p
                    .name
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or_else(|| format!("Decal {id}")),
                image: p.image,
                mask: p.mask,
                faces: p.faces,
                mapping,
                opacity: p.opacity.unwrap_or(1.0),
                hidden: false,
            });
            extra = json!({ "created": id });
        }
        "appearance.decal.update" => {
            let p: UpdateDecal = args(params)?;
            if let Some(i) = &p.image {
                check_builtin(i)?;
            }
            if let Some(f) = &p.faces {
                check_faces(state, f)?;
            }
            let d = a
                .decals
                .iter_mut()
                .find(|d| d.id == p.id)
                .ok_or_else(|| no_decal(p.id))?;
            if let Some(x) = p.name.filter(|n| !n.trim().is_empty()) {
                d.name = x;
            }
            if let Some(x) = p.image {
                d.image = x;
            }
            if let Some(x) = p.mask {
                d.mask = x;
            }
            if let Some(x) = p.faces {
                d.faces = x;
            }
            if let Some(x) = p.mapping {
                d.mapping = x;
            }
            if let Some(x) = p.opacity {
                d.opacity = x;
            }
            if let Some(x) = p.hidden {
                d.hidden = x;
            }
        }
        "appearance.decal.delete" => {
            let p: DecalIds = args(params)?;
            for id in &p.ids {
                if !a.decals.iter().any(|d| d.id == *id) {
                    return Err(no_decal(*id));
                }
            }
            a.decals.retain(|d| !p.ids.contains(&d.id));
        }
        "appearance.decal.reorder" => {
            let p: DecalIds = args(params)?;
            let mut want = p.ids.clone();
            let mut have: Vec<u32> = a.decals.iter().map(|d| d.id).collect();
            want.sort_unstable();
            have.sort_unstable();
            if want != have {
                return Err(RpcError::params("list every decal's ID once"));
            }
            a.decals
                .sort_by_key(|d| p.ids.iter().position(|i| *i == d.id));
        }
        _ => return Err(unknown_method(method)),
    }
    a.release(old, display);
    a.validate().map_err(RpcError::params)?;
    Ok((a, extra))
}

fn merge(mut v: Value, extra: Extra) -> Value {
    if let (Some(o), Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    v
}

impl Session {
    /// `appearance.*` for the open part, and the library for any document.
    pub(crate) fn appearance_request(&mut self, method: &str, params: Value) -> R {
        match method {
            "appearance.library" => return Ok(library()),
            "appearance.texture.get" => {
                let stored = &self.model().doc.appearances.textures;
                return get_texture(args(params)?, |id| stored.get(id).cloned());
            }
            _ => {}
        }
        self.model_mut().rebuild();
        let state = self.visible();
        let doc = &self.model().doc;
        if method == "appearance.list" {
            let a = &doc.appearances;
            let missing = appearance::resolve_faces(&state, a).missing;
            let assignments: Vec<Value> = a
                .assignments
                .iter()
                .enumerate()
                .map(|(i, x)| {
                    json!({
                        "target": x.target, "appearance": x.appearance,
                        "missing": missing.contains(&(i as u32)),
                    })
                })
                .collect();
            return Ok(json!({
                "assignments": assignments,
                "decals": look::look(doc, &state).decals,
                "textures": texture_names(&a.textures),
            }));
        }
        let (appearances, extra) =
            edit_part(&doc.appearances, &doc.display, &state, method, params)?;
        if appearances != doc.appearances {
            self.checkpoint();
            self.model_mut().doc.appearances = appearances;
        }
        Ok(merge(self.snapshot(), extra))
    }
}

impl AsmSession {
    /// Component overrides for the viewport: a table and each part
    /// instance's index into it, by its key joined with `/`.
    pub(crate) fn look(&mut self) -> Value {
        let shown =
            of_assembly::appearance::overrides(&self.asm.doc.clone(), &self.asm.instances());
        let mut table: Vec<Appearance> = Vec::new();
        let shown: BTreeMap<String, Appearance> =
            shown.into_iter().map(|(k, a)| (k.join("/"), a)).collect();
        let components: Map<String, Value> = shown
            .into_iter()
            .map(|(key, a)| {
                let i = table.iter().position(|t| *t == a).unwrap_or_else(|| {
                    table.push(a);
                    table.len() - 1
                });
                (key, json!(i))
            })
            .collect();
        json!({ "appearance_table": table, "component_appearance": components })
    }

    /// An image stored in this assembly or anything in it.
    fn stored_texture(&mut self, id: &str) -> Option<Texture> {
        if let Some(t) = self.asm.doc.textures.get(id) {
            return Some(t.clone());
        }
        self.asm.instances().iter().find_map(|i| {
            match &i.loaded {
                Loaded::Part(p) => p.doc().appearances.textures.get(id),
                Loaded::Assembly(a) => a.doc.textures.get(id),
                Loaded::Missing(_) => None,
            }
            .cloned()
        })
    }

    /// `appearance.*` for the open assembly: overrides on its components.
    pub(crate) fn appearance_request(&mut self, method: &str, params: Value) -> R {
        let mut doc = self.asm.doc.clone();
        let mut extra = json!({});
        match method {
            "appearance.texture.get" => {
                let p: GetTexture = args(params)?;
                let found = p.texture.stored().and_then(|id| self.stored_texture(id));
                return get_texture(p, |_| found.clone());
            }
            "appearance.list" => {
                let instances = self.asm.instances();
                let overrides: Vec<Value> = doc
                    .overrides
                    .iter()
                    .filter(|o| o.appearance.is_some())
                    .map(|o| {
                        json!({
                            "component": o.component, "appearance": o.appearance,
                            "missing": !instances.iter().any(|i| i.key == o.component),
                        })
                    })
                    .collect();
                return Ok(json!({
                    "overrides": overrides, "textures": texture_names(&doc.textures),
                }));
            }
            "appearance.assign" => {
                let p: AssignAppearance = args(params)?;
                if !p.targets.is_empty() {
                    return Err(RpcError::params(
                        "an assembly colours whole components; use components, or open the part",
                    ));
                }
                if p.components.is_empty() {
                    return Err(RpcError::params("choose what to colour in components"));
                }
                let a = chosen(p.library, p.appearance)?;
                // Images of an appearance copied from a component come along.
                for id in a.stored() {
                    if !doc.textures.contains_key(id)
                        && let Some(t) = self.stored_texture(id)
                    {
                        doc.textures.insert(id.into(), t);
                    }
                }
                let instances = self.asm.instances();
                for key in p.components {
                    if !instances.iter().any(|i| i.key == key) {
                        return Err(RpcError::coded(
                            ErrorCode::UnknownRef,
                            format!("no component {}", key.join("/")),
                        ));
                    }
                    match doc.overrides.iter_mut().find(|o| o.component == key) {
                        Some(o) => o.appearance = Some(a.clone()),
                        None => doc.overrides.push(ComponentOverride {
                            component: key,
                            appearance: Some(a.clone()),
                            style: None,
                        }),
                    }
                }
            }
            "appearance.clear" => {
                let p: ClearAppearance = args(params)?;
                if !p.targets.is_empty() {
                    return Err(RpcError::params("in an assembly, use components"));
                }
                let mut any = false;
                for o in &mut doc.overrides {
                    if p.all || p.components.contains(&o.component) {
                        any |= o.appearance.take().is_some();
                    }
                }
                if !any {
                    return Err(RpcError::params("nothing there has an override"));
                }
                doc.overrides
                    .retain(|o| o.appearance.is_some() || o.style.is_some());
            }
            "appearance.texture.add" => extra = add_texture(&mut doc.textures, args(params)?)?,
            m if m.starts_with("appearance.decal.") => {
                return Err(RpcError::coded(
                    ErrorCode::NotAllowed,
                    "decals belong to parts; open the part to edit them",
                ));
            }
            _ => return Err(unknown_method(method)),
        }
        of_assembly::appearance::release_textures(&mut doc, &self.asm.doc);
        doc.validate().map_err(RpcError::params)?;
        if doc != self.asm.doc {
            self.checkpoint();
            self.asm.doc = doc;
        }
        Ok(merge(self.snapshot(), extra))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(s: &mut Session, method: &str, params: Value) -> Value {
        s.handle(method, params)
            .unwrap_or_else(|e| panic!("{method}: {}", e.message))
    }

    /// A 60 × 40 × 5 plate (feature 2) with a 10 mm boss, 20 tall (4).
    fn part() -> Session {
        let mut s = Session::new();
        let plane = json!({ "type": "front_plane" });
        ok(&mut s, "sketch.new", json!({ "plane": plane }));
        let rect = json!({ "op": "rectangle", "a": [0, 0], "b": [60, 40] });
        ok(&mut s, "sketch.edit", json!({ "id": 1, "op": rect }));
        ok(&mut s, "sketch.close", json!({}));
        let plate =
            json!({ "type": "extrude", "sketch": 1, "end1": { "type": "blind", "depth": 5 } });
        ok(&mut s, "feature.add", json!({ "feature": plate }));
        ok(&mut s, "sketch.new", json!({ "plane": plane }));
        let circle = json!({ "op": "add_circle", "center": { "at": [30, 20] }, "radius": 5 });
        ok(&mut s, "sketch.edit", json!({ "id": 3, "op": circle }));
        ok(&mut s, "sketch.close", json!({}));
        let boss =
            json!({ "type": "extrude", "sketch": 3, "end1": { "type": "blind", "depth": 20 } });
        ok(&mut s, "feature.add", json!({ "feature": boss }));
        s
    }

    /// The appearance name on a face; `-` for the default.
    fn on(look: &Value, face: usize) -> String {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(look["face_appearance"].as_str().unwrap())
            .unwrap();
        let i = u32::from_le_bytes(bytes[face * 4..face * 4 + 4].try_into().unwrap());
        match i {
            look::DEFAULT => "-".into(),
            i => look["appearance_table"][i as usize]["name"]
                .as_str()
                .unwrap()
                .into(),
        }
    }

    fn face(s: &mut Session, name: &str) -> usize {
        let state = s.visible();
        let r = Ref::Face { name: name.into() };
        face_index(&state, &r).unwrap() as usize
    }

    #[test]
    fn priority_runs_face_feature_body_part_material_default() {
        let mut s = part();
        let (top, side, boss) = (
            face(&mut s, "2.end"),
            face(&mut s, "2.start"),
            face(&mut s, "4.end"),
        );
        let body = s.model().state().bodies[0].id.0.clone();
        let names = |v: &Value| [top, side, boss].map(|f| on(&v["look"], f));
        let v = s.snapshot();
        assert_eq!(names(&v), ["-", "-", "-"]);
        let v = ok(&mut s, "doc.set_material", json!({ "name": "Brass" }));
        assert_eq!(names(&v)[0], "Polished Brass");
        let v = ok(
            &mut s,
            "doc.set_body_material",
            json!({ "body": body, "material": { "name": "X", "density": 1, "appearance": "Gold" } }),
        );
        assert_eq!(names(&v), ["Gold", "Gold", "Gold"]);
        // Assigned from the strongest down, so order can't explain the result.
        let built = s.model().build_count();
        let mut assign = |target: Value, library: &str| {
            ok(
                &mut s,
                "appearance.assign",
                json!({ "targets": [target], "library": library }),
            )
        };
        assign(
            json!({ "type": "face", "face": { "type": "face", "name": "2.end" } }),
            "Oak",
        );
        assign(json!({ "type": "feature", "id": 4 }), "Red Gloss Paint");
        assign(json!({ "type": "body", "body": body }), "Chrome");
        let v = assign(json!({ "type": "part" }), "brushed aluminum");
        assert_eq!(names(&v), ["Oak", "Chrome", "Red Gloss Paint"]);
        assert!(v.get("scene").is_none(), "an appearance sends no geometry");
        let clear = |s: &mut Session, target: Value| {
            ok(s, "appearance.clear", json!({ "targets": [target] }))
        };
        let v = clear(&mut s, json!({ "type": "body", "body": body }));
        assert_eq!(names(&v), ["Oak", "Brushed Aluminum", "Red Gloss Paint"]);
        // Undo and redo switch looks without rebuilding or a new scene.
        let v = ok(&mut s, "doc.undo", json!({}));
        assert_eq!(names(&v), ["Oak", "Chrome", "Red Gloss Paint"]);
        assert!(v.get("scene").is_none());
        let v = ok(&mut s, "doc.redo", json!({}));
        assert_eq!(names(&v)[1], "Brushed Aluminum");
        assert_eq!(s.model().build_count(), built);
        // A scene carries the same look, and its mesh has UVs for it.
        let v = ok(&mut s, "doc.info", json!({}));
        assert!(v.get("look").is_none());
        assert_eq!(on(&v["scene"]["look"], top), "Oak");
        let mesh = &v["scene"]["body"];
        let length = |k: &str| mesh[k].as_str().unwrap().len() as f64;
        assert!((length("uvs") / length("positions") - 2.0 / 3.0).abs() < 0.01);
    }

    #[test]
    fn a_face_named_another_way_is_the_same_target() {
        let mut s = part();
        let body = s.model().state().bodies[0].id.0.clone();
        let plain = json!({ "type": "face", "face": { "type": "face", "name": "2.end" } });
        let owned = json!({ "type": "face", "face": { "type": "body_topology", "body": body, "kind": "face", "name": "2.end" } });
        for (target, name) in [(&plain, "Oak"), (&owned, "Gold"), (&plain, "Chrome")] {
            ok(
                &mut s,
                "appearance.assign",
                json!({ "targets": [target], "library": name }),
            );
        }
        let v = ok(&mut s, "appearance.list", json!({}));
        assert_eq!(v["assignments"].as_array().unwrap().len(), 1);
        assert_eq!(v["assignments"][0]["appearance"]["name"], "Chrome");
        ok(&mut s, "appearance.clear", json!({ "targets": [owned] }));
        assert!(s.model().doc.appearances.is_empty());
    }

    #[test]
    fn bad_requests_change_nothing() {
        let mut s = part();
        let before = s.model().doc.clone();
        let revision = s.revision();
        for (method, params) in [
            ("appearance.assign", json!({ "library": "Oak" })),
            (
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }], "library": "Mithril" }),
            ),
            (
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }, { "type": "feature", "id": 1 }], "library": "Oak" }),
            ),
            (
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }], "appearance": { "name": "A", "texture": { "type": "stored", "id": "tx" } } }),
            ),
            (
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }], "appearance": { "name": "A", "texture": { "type": "builtin", "name": "x" } } }),
            ),
            (
                "appearance.assign",
                json!({ "components": [["1"]], "library": "Oak" }),
            ),
            (
                "appearance.clear",
                json!({ "targets": [{ "type": "part" }] }),
            ),
            ("appearance.texture.add", json!({ "data": "R0lGODlh" })),
            ("appearance.decal.delete", json!({ "ids": [1] })),
            ("appearance.nope", json!({})),
        ] {
            assert!(s.handle(method, params.clone()).is_err(), "{params}");
        }
        assert_eq!(s.model().doc, before);
        assert_eq!(s.revision(), revision);
    }

    #[test]
    fn decals_place_themselves_and_keep_their_images() {
        let mut s = part();
        let file = of_model::png::encode(4, 2, 3, &[200; 24]);
        let data = image::encode_base64(&file);
        let v = ok(
            &mut s,
            "appearance.texture.add",
            json!({ "data": data, "name": "Logo" }),
        );
        let id = v["texture"]["id"].as_str().unwrap().to_string();
        assert_eq!(v["texture"]["width"], 4);
        let stored = json!({ "type": "stored", "id": id });
        // Another edit doesn't drop the image before it is used.
        ok(
            &mut s,
            "appearance.assign",
            json!({ "targets": [{ "type": "part" }], "library": "Oak" }),
        );
        let on_top = json!({ "image": stored, "faces": [{ "type": "face", "name": "2.end" }] });
        let v = ok(&mut s, "appearance.decal.add", on_top);
        assert_eq!(v["created"], 1);
        let d = &v["look"]["decals"][0];
        let top = face(&mut s, "2.end");
        assert_eq!(d["face_indices"], json!([top]));
        assert_eq!(d["mapping"]["kind"], "projection");
        let size = |i: usize| d["mapping"]["size"][i].as_f64().unwrap();
        assert!((size(0) / size(1) - 2.0).abs() < 1e-9);
        // The boss's side, wrapped around its axis, facing out.
        let state = s.visible();
        let side = state
            .everything()
            .unwrap()
            .names
            .faces
            .iter()
            .map(|n| n[0].clone())
            .find(|n| n.starts_with("4.s"))
            .unwrap();
        let wrapped = json!({ "image": { "type": "builtin", "name": "checker" }, "faces": [{ "type": "face", "name": side }] });
        let v = ok(&mut s, "appearance.decal.add", wrapped);
        let m = &v["look"]["decals"][1]["mapping"];
        assert_eq!(m["kind"], "cylindrical");
        assert_eq!(m["mirror_u"], false);
        // Mid-height of the exposed side: 5 to 20.
        assert!(
            (m["origin"][2].as_f64().unwrap() - 12.5).abs() < 1e-6,
            "{m}"
        );
        let v = ok(&mut s, "appearance.decal.reorder", json!({ "ids": [2, 1] }));
        assert_eq!(v["look"]["decals"][0]["id"], 2);
        ok(
            &mut s,
            "appearance.decal.update",
            json!({ "id": 1, "opacity": 0.25, "hidden": true }),
        );
        assert_eq!(s.model().doc.appearances.decals[1].opacity, 0.25);
        assert!(
            s.handle("appearance.decal.update", json!({ "id": 1, "opacity": 2 }))
                .is_err()
        );
        let r = ok(
            &mut s,
            "appearance.texture.get",
            json!({ "texture": stored }),
        );
        assert_eq!(
            (&r["mime"], &r["data"]),
            (&json!("image/png"), &json!(data))
        );
        // The last use gone, the image goes; undo brings both back.
        ok(&mut s, "appearance.decal.delete", json!({ "ids": [1] }));
        assert!(s.model().doc.appearances.textures.is_empty());
        ok(&mut s, "doc.undo", json!({}));
        assert_eq!(s.model().doc.appearances.textures.len(), 1);
    }

    #[test]
    fn builtin_textures_and_the_library_need_no_part() {
        let mut s = Session::new();
        let v = ok(&mut s, "appearance.library", json!({}));
        let categories = v["categories"].as_array().unwrap();
        let count: usize = categories
            .iter()
            .map(|c| c["appearances"].as_array().unwrap().len())
            .sum();
        assert!(count >= 60 && categories.len() >= 7, "{count}");
        let get = |s: &mut Session, map: &str| {
            let texture = json!({ "type": "builtin", "name": "knurl" });
            let v = ok(
                s,
                "appearance.texture.get",
                json!({ "texture": texture, "map": map }),
            );
            image::decode_base64(v["data"].as_str().unwrap()).unwrap()
        };
        let (color, normal) = (get(&mut s, "color"), get(&mut s, "normal"));
        assert_eq!(
            (color.width, color.height),
            (textures::SIZE, textures::SIZE)
        );
        assert_ne!(color.pixels, normal.pixels);
    }

    #[test]
    fn component_overrides_beat_the_part_and_nest() {
        let dir = std::env::temp_dir().join(format!("openforge-look-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut s = part();
        ok(
            &mut s,
            "appearance.assign",
            json!({ "targets": [{ "type": "part" }], "library": "Oak" }),
        );
        let file = dir.join("p.ofp");
        ok(&mut s, "doc.save", json!({ "path": file }));
        ok(&mut s, "asm.new", json!({}));
        ok(&mut s, "asm.insert", json!({ "path": file }));
        ok(&mut s, "asm.insert", json!({ "path": file }));
        let png = image::encode_base64(&of_model::png::encode(1, 1, 3, &[9, 9, 9]));
        let v = ok(&mut s, "appearance.texture.add", json!({ "data": png }));
        let texture = json!({ "type": "stored", "id": v["texture"]["id"] });
        let v = ok(
            &mut s,
            "appearance.assign",
            json!({ "components": [["2"]], "appearance": { "name": "Label", "texture": texture } }),
        );
        assert_eq!(v["look"]["component_appearance"], json!({ "2": 0 }));
        assert_eq!(v["look"]["appearance_table"][0]["name"], "Label");
        assert!(v.get("scene").is_none());
        let v = ok(&mut s, "doc.undo", json!({}));
        assert_eq!(v["look"]["component_appearance"], json!({}));
        assert!(v.get("scene").is_none());
        ok(&mut s, "doc.redo", json!({}));
        let v = ok(&mut s, "asm.info", json!({}));
        let part = v["scene"]["instances"][0]["part"].as_str().unwrap();
        assert_eq!(on(&v["scene"]["parts"][part]["look"], 0), "Oak");
        // Decals and part targets belong to parts.
        for (method, params) in [
            (
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }], "library": "Oak" }),
            ),
            (
                "appearance.assign",
                json!({ "components": [["9"]], "library": "Oak" }),
            ),
            ("appearance.decal.delete", json!({ "ids": [1] })),
        ] {
            assert!(s.handle(method, params).is_err(), "{method}");
        }
        let sub = dir.join("sub.ofa");
        ok(&mut s, "doc.save", json!({ "path": sub }));
        // Its override shows in an assembly above, until that one overrides.
        ok(&mut s, "asm.new", json!({}));
        let v = ok(&mut s, "asm.insert", json!({ "path": sub }));
        assert_eq!(v["look"]["component_appearance"], json!({ "1/2": 0 }));
        ok(
            &mut s,
            "appearance.texture.get",
            json!({ "texture": texture }),
        );
        let v = ok(
            &mut s,
            "appearance.assign",
            json!({ "components": [["1"]], "library": "Gold" }),
        );
        assert_eq!(
            v["look"]["component_appearance"],
            json!({ "1/1": 0, "1/2": 0 })
        );
        let v = ok(
            &mut s,
            "appearance.assign",
            json!({ "components": [["1", "1"]], "library": "Chrome" }),
        );
        let l = &v["look"];
        let shown = |k: &str| {
            let i = l["component_appearance"][k].as_u64().unwrap();
            l["appearance_table"][i as usize]["name"].clone()
        };
        assert_eq!(
            (shown("1/1"), shown("1/2")),
            (json!("Chrome"), json!("Gold"))
        );
        let v = ok(&mut s, "appearance.list", json!({}));
        assert_eq!(v["overrides"].as_array().unwrap().len(), 2);
        ok(&mut s, "appearance.clear", json!({ "all": true }));
        // Deleting a component takes its override along.
        ok(
            &mut s,
            "appearance.assign",
            json!({ "components": [["1"]], "library": "Gold" }),
        );
        ok(&mut s, "asm.component.delete", json!({ "keys": ["1"] }));
        assert!(s.assembly().unwrap().doc().overrides.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }
}
