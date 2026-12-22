//! `display.*` methods: how a part or assembly is shown, never what it is.
//! They change the document's display settings only, so nothing rebuilds.
//! Parts and assemblies share them through [`apply`]; [`edits`] has every
//! edit but the 3D views', [`query`] what clients read and [`section`] the
//! section view against the model.

pub mod edits;
pub mod query;
pub mod section;
#[cfg(test)]
mod section_tests;
#[cfg(test)]
#[path = "display/tests.rs"]
mod session_tests;

use of_assembly::{AssemblyDocument, ComponentOverride};
use of_model::BodyId;
use of_model::display::{Display, DisplayStyle, Pose, SectionView, View3d};
use of_protocol::{ErrorCode, RpcError};
use schemars::JsonSchema;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::asm::AsmSession;
use crate::session::Session;
pub use query::view;

type R = Result<Value, RpcError>;

fn args<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|e| RpcError::params(e.to_string()))
}

/// What a 3D view captures.
#[derive(Deserialize, JsonSchema)]
pub struct AddView3d {
    /// Defaults to "3D View N".
    #[serde(default)]
    pub name: Option<String>,
    /// The camera: from the viewport when the user captures a view.
    pub pose: Pose,
    #[serde(default)]
    pub style: DisplayStyle,
    /// Configuration shown; the active one when omitted.
    #[serde(default)]
    pub configuration: Option<u32>,
    /// Bodies hidden in it, in a part.
    #[serde(default)]
    pub hidden: Vec<BodyId>,
    /// Components hidden in it, in an assembly: instance keys from the top.
    #[serde(default)]
    pub hidden_components: Vec<Vec<String>>,
    #[serde(default)]
    pub section: Option<SectionView>,
    /// Annotation IDs shown. Leave empty and set `annotation_view` to show
    /// that annotation view's annotations as they change.
    #[serde(default)]
    pub annotations: Vec<u32>,
    #[serde(default)]
    pub annotation_view: Option<u32>,
    /// Offered when publishing a 3D PDF.
    #[serde(default)]
    pub publish: Option<bool>,
    /// PNG thumbnail, base64, for the 3D Views tab.
    #[serde(default)]
    pub thumbnail: Option<String>,
}

/// Fields to change on a 3D view; omitted ones stay. `null` clears an
/// optional one (section, configuration, annotation view).
#[derive(Deserialize, JsonSchema)]
pub struct UpdateView3d {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub pose: Option<Pose>,
    #[serde(default)]
    pub style: Option<DisplayStyle>,
    #[serde(default, deserialize_with = "some")]
    pub configuration: Option<Option<u32>>,
    #[serde(default)]
    pub hidden: Option<Vec<BodyId>>,
    #[serde(default)]
    pub hidden_components: Option<Vec<Vec<String>>>,
    #[serde(default, deserialize_with = "some")]
    pub section: Option<Option<SectionView>>,
    #[serde(default)]
    pub annotations: Option<Vec<u32>>,
    #[serde(default, deserialize_with = "some")]
    pub annotation_view: Option<Option<u32>>,
    #[serde(default)]
    pub publish: Option<bool>,
    #[serde(default)]
    pub thumbnail: Option<String>,
}

/// Present (even as null) versus absent.
fn some<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Deserialize, JsonSchema)]
pub struct DisplayIds {
    pub ids: Vec<u32>,
}

#[derive(Deserialize, JsonSchema)]
pub struct ReorderViews3d {
    /// Every 3D view's ID, in the new order.
    pub ids: Vec<u32>,
}

/// Run a `display.*` method on a copy of `display`. Returns the new display
/// and the ID it created, if any; the caller checkpoints and stores it.
pub fn apply(
    display: &Display,
    method: &str,
    params: Value,
) -> Result<(Display, Option<u32>), RpcError> {
    let mut d = display.clone();
    let mut created = None;
    match method {
        "display.view3d.add" => {
            let p: AddView3d = args(params)?;
            let id = d.take_id();
            let name = edits::unused_name("3D View", d.views3d.iter().map(|v| &v.name));
            d.views3d.push(View3d {
                id,
                name: p.name.filter(|s| !s.trim().is_empty()).unwrap_or(name),
                pose: p.pose,
                style: p.style,
                configuration: p.configuration,
                hidden: p.hidden,
                hidden_components: p.hidden_components,
                section: p.section,
                annotations: p.annotations,
                annotation_view: p.annotation_view,
                publish: p.publish.unwrap_or(true),
                thumbnail: p.thumbnail,
            });
            created = Some(id);
        }
        "display.view3d.update" => {
            let p: UpdateView3d = args(params)?;
            let v = d
                .views3d
                .iter_mut()
                .find(|v| v.id == p.id)
                .ok_or_else(|| RpcError::params(format!("no 3D view {}", p.id)))?;
            if let Some(x) = p.name.filter(|s| !s.trim().is_empty()) {
                v.name = x;
            }
            if let Some(x) = p.pose {
                v.pose = x;
            }
            if let Some(x) = p.style {
                v.style = x;
            }
            if let Some(x) = p.configuration {
                v.configuration = x;
            }
            if let Some(x) = p.hidden {
                v.hidden = x;
            }
            if let Some(x) = p.hidden_components {
                v.hidden_components = x;
            }
            if let Some(x) = p.section {
                v.section = x;
            }
            if let Some(x) = p.annotations {
                v.annotations = x;
            }
            if let Some(x) = p.annotation_view {
                v.annotation_view = x;
            }
            if let Some(x) = p.publish {
                v.publish = x;
            }
            if p.thumbnail.is_some() {
                v.thumbnail = p.thumbnail;
            }
        }
        "display.view3d.delete" => {
            let p: DisplayIds = args(params)?;
            let before = d.views3d.len();
            d.views3d.retain(|v| !p.ids.contains(&v.id));
            if d.views3d.len() == before {
                return Err(RpcError::params("no such 3D view"));
            }
        }
        "display.view3d.reorder" => {
            let p: ReorderViews3d = args(params)?;
            let mut sorted = p.ids.clone();
            sorted.sort_unstable();
            let mut have: Vec<u32> = d.views3d.iter().map(|v| v.id).collect();
            have.sort_unstable();
            if sorted != have {
                return Err(RpcError::params("list every 3D view's ID once"));
            }
            d.views3d
                .sort_by_key(|v| p.ids.iter().position(|i| *i == v.id));
        }
        _ => match edits::edit(&mut d, method, params)? {
            Some(id) => created = id,
            None => {
                return Err(RpcError::new(
                    RpcError::METHOD_NOT_FOUND,
                    format!("unknown method {method}"),
                ));
            }
        },
    }
    d.validate().map_err(RpcError::params)?;
    Ok((d, created))
}

/// How a component is drawn, over the view's style. A subassembly's style
/// applies to everything in it that has none of its own.
#[derive(Deserialize, JsonSchema)]
#[schemars(extend("required" = ["component", "style"]))]
pub struct SetComponentStyle {
    /// Instance keys from the top, as in the component tree's `key`.
    #[schemars(length(min = 1))]
    pub component: Vec<String>,
    /// null follows the view's style again.
    #[serde(deserialize_with = "edits::nullable")]
    pub style: Option<DisplayStyle>,
}

const COMPONENT_STYLE: &str = "display.component_style.set";
const BODY_STYLE: &str = "display.body_style.set";
const SCENE: &str = "display.scene.set";

/// A new scene's background image must be stored in the document. Other edits
/// pass, so a missing image never blocks them.
fn check_image(
    method: &str,
    display: &Display,
    stored: impl Fn(&str) -> bool,
) -> Result<(), RpcError> {
    match display.stored_image() {
        Some(id) if method == SCENE && !stored(id) => {
            Err(RpcError::params(format!("no texture {id}")))
        }
        _ => Ok(()),
    }
}

fn unknown_component(key: &[String]) -> RpcError {
    RpcError::coded(
        ErrorCode::UnknownRef,
        format!("no component {}", key.join("/")),
    )
}

fn with_created(mut snapshot: Value, created: Option<u32>) -> R {
    if let Some(id) = created {
        snapshot["created"] = json!(id);
    }
    Ok(snapshot)
}

/// An assembly's display settings, with its component styles.
pub fn assembly_view(doc: &AssemblyDocument) -> Value {
    let mut v = view(&doc.display);
    v["component_styles"] = doc
        .overrides
        .iter()
        .filter(|o| o.style.is_some())
        .map(|o| json!({ "component": o.component, "style": o.style }))
        .collect();
    v
}

impl Session {
    /// `display.*` for the open part.
    pub(crate) fn display_request(&mut self, method: &str, params: Value) -> R {
        if let Some(r) = query::answer(method, &params, || view(&self.model().doc.display)) {
            return r;
        }
        if method == COMPONENT_STYLE {
            return Err(RpcError::coded(
                ErrorCode::NotAllowed,
                format!("{method} needs an assembly; use {BODY_STYLE} in a part"),
            ));
        }
        if let Some(r) = self.section_request(method, &params) {
            return r;
        }
        let set = section::in_params(&params);
        let old = &self.model().doc.display;
        let (display, created) = apply(old, method, params)?;
        if display == *old {
            return with_created(self.snapshot(), created);
        }
        check_image(method, &display, |id| {
            self.model().doc.appearances.textures.contains_key(id)
        })?;
        if display.lists_components() && !old.lists_components() {
            return Err(RpcError::coded(
                ErrorCode::NotAllowed,
                "a part has no components; list bodies in hidden or exclude",
            ));
        }
        if method == BODY_STYLE {
            let added: Vec<BodyId> = display
                .body_styles
                .keys()
                .filter(|b| !old.body_styles.contains_key(*b))
                .cloned()
                .collect();
            let state = self.model_mut().state();
            let known = |id: &BodyId| {
                state.bodies.iter().any(|b| b.id == *id)
                    || state.surfaces.iter().any(|b| b.id == *id)
                    || state.meshes.iter().any(|b| b.id == *id)
            };
            if let Some(id) = added.iter().find(|id| !known(id)) {
                return Err(RpcError::coded(
                    ErrorCode::UnknownBody,
                    format!("no body {}", id.0),
                ));
            }
        }
        if let Some(s) = set {
            self.check_section(&s)?;
        }
        self.checkpoint();
        let doc = &mut self.model_mut().doc;
        let was = doc.appearances.used_textures(&doc.display);
        doc.display = display;
        doc.appearances.release(&was, &doc.display);
        with_created(self.snapshot(), created)
    }
}

impl AsmSession {
    /// `display.*` for the open assembly.
    pub(crate) fn display_request(&mut self, method: &str, params: Value) -> R {
        if let Some(r) = query::answer(method, &params, || assembly_view(&self.asm.doc)) {
            return r;
        }
        if method == COMPONENT_STYLE {
            return self.set_component_style(args(params)?);
        }
        if method == BODY_STYLE {
            return Err(RpcError::coded(
                ErrorCode::NotAllowed,
                format!("{method} needs a part; use {COMPONENT_STYLE} in an assembly"),
            ));
        }
        if let Some(r) = self.section_request(method, &params) {
            return r;
        }
        let set = section::in_params(&params);
        let (display, created) = apply(&self.asm.doc.display, method, params)?;
        let old = &self.asm.doc.display;
        if display != *old {
            check_image(method, &display, |id| {
                self.asm.doc.textures.contains_key(id)
            })?;
            if display.lists_bodies() && !old.lists_bodies() {
                return Err(RpcError::coded(
                    ErrorCode::NotAllowed,
                    "in an assembly, list components in hidden_components or exclude_components",
                ));
            }
            let added: Vec<&Vec<String>> = display
                .hidden_components()
                .filter(|k| !old.hidden_components().any(|o| o == *k))
                .collect();
            if !added.is_empty() {
                let instances = self.asm.instances();
                if let Some(k) = added
                    .iter()
                    .find(|k| !instances.iter().any(|i| i.key == ***k))
                {
                    return Err(unknown_component(k));
                }
            }
            if let Some(s) = set {
                self.check_section(&s)?;
            }
            self.checkpoint();
            let doc = &mut self.asm.doc;
            let was = of_assembly::appearance::used_textures(doc);
            doc.display = display;
            of_assembly::appearance::release_textures(doc, &was);
        }
        with_created(self.snapshot(), created)
    }

    fn set_component_style(&mut self, p: SetComponentStyle) -> R {
        let instances = self.asm.instances();
        if p.style.is_some() && !instances.iter().any(|i| i.key == p.component) {
            return Err(unknown_component(&p.component));
        }
        let mut overrides = self.asm.doc.overrides.clone();
        match overrides.iter_mut().find(|o| o.component == p.component) {
            Some(o) => o.style = p.style,
            None => overrides.push(ComponentOverride {
                component: p.component,
                appearance: None,
                style: p.style,
            }),
        }
        overrides.retain(|o| o.appearance.is_some() || o.style.is_some());
        if overrides != self.asm.doc.overrides {
            self.checkpoint();
            self.asm.doc.overrides = overrides;
        }
        Ok(self.snapshot())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pose() -> Value {
        json!({ "position": [100, -100, 100], "target": [0, 0, 0], "up": [0, 0, 1], "height": 80 })
    }

    #[test]
    fn views_add_update_reorder_and_delete() {
        let d = Display::default();
        let (d, a) = apply(&d, "display.view3d.add", json!({ "pose": pose() })).unwrap();
        let (d, b) = apply(
            &d,
            "display.view3d.add",
            json!({ "pose": pose(), "name": "Holes", "annotation_view": 1 }),
        )
        .unwrap();
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_eq!(d.views3d[0].name, "3D View 1");
        assert!(d.views3d[0].publish);
        let (d, _) = apply(
            &d,
            "display.view3d.update",
            json!({ "id": b, "annotation_view": null, "annotations": [7], "style": "shaded" }),
        )
        .unwrap();
        assert_eq!(d.views3d[1].annotation_view, None);
        assert_eq!(d.views3d[1].style, DisplayStyle::Shaded);
        // Omitted fields stay.
        assert_eq!(d.views3d[1].name, "Holes");
        assert!(apply(&d, "display.view3d.reorder", json!({ "ids": [b] })).is_err());
        let (d, _) = apply(&d, "display.view3d.reorder", json!({ "ids": [b, a] })).unwrap();
        assert_eq!(d.views3d[0].id, b);
        let (d, _) = apply(&d, "display.view3d.delete", json!({ "ids": [a] })).unwrap();
        assert_eq!(d.views3d.len(), 1);
        assert!(apply(&d, "display.view3d.delete", json!({ "ids": [a] })).is_err());
        // A bad camera is refused.
        let bad =
            json!({ "pose": { "position": [0, 0, 0], "target": [0, 0, 0], "up": [0, 0, 1] } });
        assert!(apply(&d, "display.view3d.add", bad).is_err());
    }
}
