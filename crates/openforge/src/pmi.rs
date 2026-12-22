//! `pmi.*` methods: recognise manufacturing features, add, change and
//! delete 3D annotations and annotation views, and read PMI laid out for
//! display. Annotations never rebuild the model.

use std::collections::HashMap;

use of_model::pmi::evaluate::evaluate;
use of_model::pmi::recognize;
use of_model::pmi::{
    Annotation3d, AnnotationKind3d, AnnotationView, PmiFeature, PmiFeatureKind, PmiSettings,
    Recognition,
};
use of_model::{FaceLookup, Ref};
use of_protocol::{ErrorCode, RpcError};
use schemars::JsonSchema;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::session::Session;

type R = Result<Value, RpcError>;

fn args<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|e| RpcError::params(e.to_string()))
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct RecognizeParams {
    /// Which features to look for; the document's settings when omitted.
    #[serde(default)]
    pub recognition: Option<Recognition>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddAnnotation {
    pub annotation: AnnotationKind3d,
    /// Annotation view: 1 front, 2 top, 3 right, 4 isometric, or a custom
    /// view's ID; omitted for an unassigned annotation that faces the viewer.
    #[serde(default)]
    pub view: Option<u32>,
    /// Text position, model mm; placed automatically when omitted.
    #[serde(default)]
    pub at: Option<[f64; 3]>,
}

#[derive(Deserialize, JsonSchema)]
pub struct UpdateAnnotation {
    pub id: u32,
    /// Replaces the annotation's content.
    #[serde(default)]
    pub annotation: Option<AnnotationKind3d>,
    /// Moves it to another annotation view (`0` for unassigned).
    #[serde(default)]
    pub view: Option<u32>,
    #[serde(default)]
    pub at: Option<[f64; 3]>,
    #[serde(default)]
    pub hidden: Option<bool>,
    #[serde(default)]
    pub flipped: Option<bool>,
}

#[derive(Deserialize, JsonSchema)]
pub struct DeletePmi {
    /// Annotation, feature or custom view IDs.
    #[schemars(length(min = 1))]
    pub ids: Vec<u32>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddPmiFeature {
    #[serde(default)]
    pub name: Option<String>,
    pub feature: PmiFeatureKind,
    /// The feature's faces.
    #[schemars(length(min = 1))]
    pub faces: Vec<Ref>,
}

#[derive(Deserialize, JsonSchema)]
pub struct SetPmiSettings {
    pub settings: PmiSettings,
}

#[derive(Deserialize, JsonSchema, Default)]
pub struct AutoScheme {
    #[serde(default, flatten)]
    pub options: of_model::pmi::scheme::SchemeOptions,
    /// Remove annotations an earlier scheme made on the same features.
    #[serde(default)]
    pub replace: bool,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddView {
    pub name: String,
    /// Normal toward the viewer.
    pub normal: [f64; 3],
    /// Up on screen.
    pub up: [f64; 3],
    /// The plane or face it follows.
    #[serde(default)]
    pub plane: Option<Ref>,
}

#[derive(Deserialize, JsonSchema)]
pub struct UpdateView {
    /// A custom annotation view's ID; the standard ones can't change.
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    /// New normal toward the viewer and up on screen, given together.
    #[serde(default)]
    pub normal: Option<[f64; 3]>,
    #[serde(default)]
    pub up: Option<[f64; 3]>,
    /// The plane or face it follows; `null` stops following one.
    #[serde(default, deserialize_with = "some")]
    pub plane: Option<Option<Ref>>,
}

/// Present (even as null) versus absent.
fn some<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// A view's unit normal and an up at right angles to it.
fn view_frame(normal: [f64; 3], up: [f64; 3]) -> Result<([f64; 3], [f64; 3]), RpcError> {
    let n = of_model::geom::DVec3::from_array(normal);
    let u = of_model::geom::DVec3::from_array(up);
    if n.length() < 1e-9
        || u.length() < 1e-9
        || n.cross(u).length() < 1e-6 * n.length() * u.length()
    {
        return Err(RpcError::params("the normal and up directions must differ"));
    }
    let n = n.normalize();
    Ok((n.to_array(), (u - n * u.dot(n)).normalize().to_array()))
}

impl Session {
    /// PMI laid out for display, with each feature's sizes.
    pub(crate) fn pmi_state(&mut self) -> Value {
        self.model_mut().rebuild();
        let model = self.model();
        let pmi = &model.doc.pmi;
        let s = evaluate(pmi, model.state(), model.doc.units);
        let status = of_model::pmi::scheme::status(pmi, model.state());
        let states: HashMap<u32, _> = s.features.iter().map(|x| (x.id, x)).collect();
        json!({
            "status": status,
            "settings": pmi.settings,
            "features": pmi.features.iter().map(|f| {
                let st = states.get(&f.id);
                json!({
                    "id": f.id, "name": f.name, "feature": f,
                    "faces": st.map(|x| x.faces.clone()).unwrap_or_default(),
                    "dangling": st.is_none_or(|x| x.dangling),
                    "sizes": st.map(|x| x.sizes.clone()).unwrap_or_default(),
                    "anchor": st.map(|x| x.anchor),
                })
            }).collect::<Vec<_>>(),
            "annotations": s.annotations.iter().map(|a| {
                let mut v = json!(a);
                v["annotation"] = json!(pmi.annotation(a.id));
                v
            }).collect::<Vec<_>>(),
            "views": s.views,
            "text_height": s.text_height,
        })
    }

    fn pmi_changed(&mut self, pmi: of_model::pmi::Pmi) -> R {
        pmi.validate().map_err(RpcError::params)?;
        self.checkpoint();
        self.model_mut().doc.pmi = pmi;
        Ok(self.with_pmi())
    }

    /// The snapshot, with PMI even when the part has none.
    fn with_pmi(&mut self) -> Value {
        let mut v = self.snapshot();
        if v.get("pmi").is_none() {
            v["pmi"] = self.pmi_state();
        }
        v
    }

    /// Check an annotation evaluates against the model before keeping it.
    fn check_annotation(&mut self, pmi: &of_model::pmi::Pmi, id: u32) -> Result<(), RpcError> {
        self.model_mut().rebuild();
        let model = self.model();
        let s = evaluate(pmi, model.state(), model.doc.units);
        match s.annotations.iter().find(|a| a.id == id) {
            Some(a) if a.dangling => Err(RpcError::coded(
                ErrorCode::UnknownRef,
                a.error
                    .clone()
                    .unwrap_or_else(|| "the annotation doesn't resolve".into()),
            )),
            _ => Ok(()),
        }
    }

    pub(crate) fn pmi_request(&mut self, method: &str, params: Value) -> R {
        match method {
            "pmi.state" => Ok(self.pmi_state()),
            "pmi.recognize" => {
                let p: RecognizeParams = args(params)?;
                self.model_mut().rebuild();
                let mut pmi = self.model().doc.pmi.clone();
                if let Some(r) = p.recognition {
                    pmi.settings.recognition = r;
                }
                let found = recognize::recognize(self.model().state(), &pmi.settings.recognition)
                    .map_err(RpcError::failed)?;
                let new = recognize::merge(&mut pmi, self.model().state(), &found);
                if pmi == self.model().doc.pmi {
                    let mut v = self.with_pmi();
                    v["new"] = json!(new);
                    return Ok(v);
                }
                let mut v = self.pmi_changed(pmi)?;
                v["new"] = json!(new);
                Ok(v)
            }
            "pmi.add_annotation" => {
                let p: AddAnnotation = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                let id = pmi.take_id();
                pmi.annotations.push(Annotation3d {
                    id,
                    view: p.view.filter(|v| *v != 0),
                    at: p.at,
                    hidden: false,
                    flipped: false,
                    kind: p.annotation,
                });
                pmi.validate().map_err(RpcError::params)?;
                self.check_annotation(&pmi, id)?;
                let mut v = self.pmi_changed(pmi)?;
                v["created"] = json!(id);
                Ok(v)
            }
            "pmi.update_annotation" => {
                let p: UpdateAnnotation = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                let a = pmi
                    .annotation_mut(p.id)
                    .ok_or_else(|| RpcError::params(format!("no annotation {}", p.id)))?;
                if let Some(k) = p.annotation {
                    a.kind = k;
                }
                if let Some(v) = p.view {
                    a.view = (v != 0).then_some(v);
                }
                if p.at.is_some() {
                    a.at = p.at;
                }
                if let Some(h) = p.hidden {
                    a.hidden = h;
                }
                if let Some(f) = p.flipped {
                    a.flipped = f;
                }
                pmi.validate().map_err(RpcError::params)?;
                self.check_annotation(&pmi, p.id)?;
                self.pmi_changed(pmi)
            }
            "pmi.delete" => {
                let p: DeletePmi = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                for id in &p.ids {
                    let known = pmi.annotation(*id).is_some()
                        || pmi.feature(*id).is_some()
                        || pmi.views.iter().any(|v| v.id == *id);
                    if !known {
                        return Err(RpcError::params(format!("no PMI item {id}")));
                    }
                }
                pmi.annotations.retain(|a| !p.ids.contains(&a.id));
                // Annotations on a deleted feature or in a deleted view go too.
                pmi.annotations
                    .retain(|a| a.kind.features().iter().all(|f| !p.ids.contains(f)));
                for a in &mut pmi.annotations {
                    if a.view.is_some_and(|v| p.ids.contains(&v)) {
                        a.view = None;
                    }
                }
                pmi.features.retain(|f| !p.ids.contains(&f.id));
                for f in &mut pmi.features {
                    f.members.retain(|m| !p.ids.contains(m));
                }
                pmi.views.retain(|v| !p.ids.contains(&v.id));
                self.pmi_changed(pmi)
            }
            "pmi.add_feature" => {
                let p: AddPmiFeature = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                let id = pmi.take_id();
                let name = p.name.unwrap_or_else(|| pmi.next_name(&p.feature));
                pmi.features.push(PmiFeature {
                    id,
                    name,
                    kind: p.feature,
                    faces: p.faces,
                    members: vec![],
                    pattern: None,
                    manual: true,
                });
                self.model_mut().rebuild();
                let mut lookup = FaceLookup::new(self.model().state());
                if recognize::resolve_faces(&mut lookup, pmi.feature(id).unwrap()).is_none() {
                    return Err(RpcError::coded(
                        ErrorCode::UnknownRef,
                        "a face of the feature doesn't exist",
                    ));
                }
                let mut v = self.pmi_changed(pmi)?;
                v["created"] = json!(id);
                Ok(v)
            }
            "pmi.auto_scheme" => {
                let p: AutoScheme = args(params)?;
                self.model_mut().rebuild();
                let mut pmi = self.model().doc.pmi.clone();
                // Recognise first when nothing has been.
                if pmi.features.is_empty() {
                    let found =
                        recognize::recognize(self.model().state(), &pmi.settings.recognition)
                            .map_err(RpcError::failed)?;
                    recognize::merge(&mut pmi, self.model().state(), &found);
                }
                if p.replace {
                    // Annotations on the scheme's features and the datums go.
                    let scope: std::collections::BTreeSet<u32> = if p.options.features.is_empty() {
                        pmi.features.iter().map(|f| f.id).collect()
                    } else {
                        p.options.features.iter().copied().collect()
                    };
                    // So do form tolerances on the datums' faces.
                    let datum_targets: Vec<of_model::pmi::Target> = pmi
                        .annotations
                        .iter()
                        .filter_map(|a| match &a.kind {
                            AnnotationKind3d::Datum { target, .. } => Some(target.clone()),
                            _ => None,
                        })
                        .collect();
                    pmi.annotations.retain(|a| {
                        !matches!(a.kind, AnnotationKind3d::Datum { .. })
                            && !a.kind.features().iter().any(|f| scope.contains(f))
                            && !a.kind.targets().iter().any(|t| datum_targets.contains(t))
                    });
                }
                let added =
                    of_model::pmi::scheme::auto_scheme(&pmi, self.model().state(), &p.options)
                        .map_err(RpcError::failed)?;
                let count = added.len();
                for a in &added {
                    pmi.next_id = pmi.next_id.max(a.id + 1);
                }
                pmi.annotations.extend(added);
                let mut v = self.pmi_changed(pmi)?;
                v["added"] = json!(count);
                Ok(v)
            }
            "pmi.status" => {
                self.model_mut().rebuild();
                let model = self.model();
                let features = of_model::pmi::scheme::status(&model.doc.pmi, model.state());
                Ok(json!({ "features": features }))
            }
            "pmi.settings" => {
                let p: SetPmiSettings = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                pmi.settings = p.settings;
                self.pmi_changed(pmi)
            }
            "pmi.add_view" => {
                let p: AddView = args(params)?;
                let (normal, up) = view_frame(p.normal, p.up)?;
                let mut pmi = self.model().doc.pmi.clone();
                let id = pmi.take_id();
                pmi.views.push(AnnotationView {
                    id,
                    name: p.name,
                    normal,
                    up,
                    plane: p.plane,
                });
                let mut v = self.pmi_changed(pmi)?;
                v["created"] = json!(id);
                Ok(v)
            }
            "pmi.update_view" => {
                let p: UpdateView = args(params)?;
                let mut pmi = self.model().doc.pmi.clone();
                if p.id <= of_model::pmi::STANDARD_VIEWS {
                    return Err(RpcError::params(
                        "the standard annotation views can't change",
                    ));
                }
                let v = pmi
                    .views
                    .iter_mut()
                    .find(|v| v.id == p.id)
                    .ok_or_else(|| RpcError::params(format!("no annotation view {}", p.id)))?;
                if let Some(name) = p.name {
                    if name.trim().is_empty() {
                        return Err(RpcError::params("a view needs a name"));
                    }
                    v.name = name.trim().to_string();
                }
                match (p.normal, p.up) {
                    (Some(n), Some(u)) => (v.normal, v.up) = view_frame(n, u)?,
                    (None, None) => {}
                    _ => return Err(RpcError::params("give the normal and up together")),
                }
                if let Some(plane) = p.plane {
                    v.plane = plane;
                }
                self.pmi_changed(pmi)
            }
            _ => Err(RpcError::new(
                RpcError::METHOD_NOT_FOUND,
                format!("unknown method {method}"),
            )),
        }
    }
}
