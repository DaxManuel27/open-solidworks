//! `display.*` methods: how a part or assembly is shown, never what it is.
//! They change the document's display settings only, so nothing rebuilds.
//! Parts and assemblies share them through [`apply`].

use of_model::BodyId;
use of_model::display::{Display, DisplayStyle, Pose, SectionView, View3d};
use of_protocol::RpcError;
use schemars::JsonSchema;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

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
    #[serde(default)]
    pub hidden: Vec<BodyId>,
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
            let n = d.views3d.len() + 1;
            d.views3d.push(View3d {
                id,
                name: p
                    .name
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| format!("3D View {n}")),
                pose: p.pose,
                style: p.style,
                configuration: p.configuration,
                hidden: p.hidden,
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
        _ => {
            return Err(RpcError::new(
                RpcError::METHOD_NOT_FOUND,
                format!("unknown method {method}"),
            ));
        }
    }
    d.validate().map_err(RpcError::params)?;
    Ok((d, created))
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
