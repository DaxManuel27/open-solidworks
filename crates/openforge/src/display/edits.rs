//! Parameters and edits behind the `display.*` methods other than 3D views:
//! scene, lights, cameras, named views, snapshots, walks, section, options
//! and render settings.

use of_model::BodyId;
use of_model::display::{
    Camera, Display, DisplayStyle, Light, LightKind, ModelBreak, NamedView, Pose, Scene,
    SectionView, Snapshot, TangentEdges, Viewports, WalkPath, scenes,
};
use of_protocol::RpcError;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{DisplayIds, args, some};

/// Copy the fields that were given.
macro_rules! patch {
    ($to:expr, $from:expr, $($field:ident),+ $(,)?) => {
        $(if let Some(x) = $from.$field { $to.$field = x; })+
    };
}

/// A field that must be given, though it can be null.
pub(super) fn nullable<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(d)
}

/// Give exactly one of `library` and `scene`.
#[derive(Deserialize, JsonSchema)]
pub struct SetScene {
    /// A built-in scene's name, from `display.scene.library`.
    #[serde(default)]
    pub library: Option<String>,
    /// The whole scene, or null to go back to the app's own background.
    #[serde(default, deserialize_with = "some")]
    pub scene: Option<Option<Scene>>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddLight {
    /// Defaults to the light's type and a number.
    #[serde(default)]
    pub name: Option<String>,
    pub kind: LightKind,
    /// Red, green and blue, 0–1; white when omitted.
    #[serde(default)]
    pub color: Option<[f64; 3]>,
    /// 1 when omitted.
    #[serde(default)]
    pub intensity: Option<f64>,
    #[serde(default)]
    pub shadows: Option<bool>,
    /// On in the viewport; on when omitted.
    #[serde(default)]
    pub display: Option<bool>,
    /// On in renders; on when omitted.
    #[serde(default)]
    pub render: Option<bool>,
}

/// Fields to change on a light; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateLight {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    /// Replaces the type with its position, direction or place.
    #[serde(default)]
    pub kind: Option<LightKind>,
    #[serde(default)]
    pub color: Option<[f64; 3]>,
    #[serde(default)]
    pub intensity: Option<f64>,
    #[serde(default)]
    pub shadows: Option<bool>,
    #[serde(default)]
    pub display: Option<bool>,
    #[serde(default)]
    pub render: Option<bool>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddCamera {
    /// Defaults to "Camera N".
    #[serde(default)]
    pub name: Option<String>,
    pub pose: Pose,
    /// Roll about the line of sight, radians.
    #[serde(default)]
    pub roll: f64,
    /// Locked cameras can't be moved.
    #[serde(default)]
    pub locked: bool,
}

/// Fields to change on a camera; omitted ones stay. A locked camera only
/// moves in a call that also unlocks it.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateCamera {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub pose: Option<Pose>,
    #[serde(default)]
    pub roll: Option<f64>,
    #[serde(default)]
    pub locked: Option<bool>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddNamedView {
    /// Must not be taken by another named view.
    pub name: String,
    pub pose: Pose,
    #[serde(default)]
    pub section: Option<SectionView>,
}

/// Fields to change on a named view; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateNamedView {
    /// The view to change.
    pub name: String,
    #[serde(default)]
    pub new_name: Option<String>,
    #[serde(default)]
    pub pose: Option<Pose>,
    /// null removes the section.
    #[serde(default, deserialize_with = "some")]
    pub section: Option<Option<SectionView>>,
}

#[derive(Deserialize, JsonSchema)]
pub struct DisplayNames {
    pub names: Vec<String>,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddSnapshot {
    /// Defaults to "Snapshot N".
    #[serde(default)]
    pub name: Option<String>,
    pub pose: Pose,
    #[serde(default)]
    pub style: DisplayStyle,
    /// Bodies hidden in it, in a part.
    #[serde(default)]
    pub hidden: Vec<BodyId>,
    /// Components hidden in it, in an assembly: instance keys from the top.
    #[serde(default)]
    pub hidden_components: Vec<Vec<String>>,
    #[serde(default)]
    pub section: Option<SectionView>,
    /// PNG thumbnail, base64.
    #[serde(default)]
    pub thumbnail: Option<String>,
}

/// Fields to change on a snapshot; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateSnapshot {
    pub id: u32,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub pose: Option<Pose>,
    #[serde(default)]
    pub style: Option<DisplayStyle>,
    #[serde(default)]
    pub hidden: Option<Vec<BodyId>>,
    #[serde(default)]
    pub hidden_components: Option<Vec<Vec<String>>>,
    /// null removes the section.
    #[serde(default, deserialize_with = "some")]
    pub section: Option<Option<SectionView>>,
    #[serde(default)]
    pub thumbnail: Option<String>,
}

/// A camera pose at a time in a walk-through.
#[derive(Serialize, Deserialize, JsonSchema)]
pub struct WalkKey {
    /// Seconds from the start.
    pub time: f64,
    pub pose: Pose,
}

#[derive(Deserialize, JsonSchema)]
pub struct AddWalk {
    /// Must not be taken by another walk; defaults to "Walk N".
    #[serde(default)]
    pub name: Option<String>,
    /// At least two, in increasing time order.
    pub keys: Vec<WalkKey>,
}

/// Fields to change on a walk; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct UpdateWalk {
    /// The walk to change.
    pub name: String,
    #[serde(default)]
    pub new_name: Option<String>,
    #[serde(default)]
    pub keys: Option<Vec<WalkKey>>,
}

#[derive(Deserialize, JsonSchema)]
pub struct SetSection {
    pub section: SectionView,
}

/// Types to hide (true) or show (false); omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct HiddenTypesPatch {
    #[serde(default)]
    pub planes: Option<bool>,
    #[serde(default)]
    pub axes: Option<bool>,
    #[serde(default)]
    pub temporary_axes: Option<bool>,
    #[serde(default)]
    pub origins: Option<bool>,
    #[serde(default)]
    pub coordinate_systems: Option<bool>,
    #[serde(default)]
    pub points: Option<bool>,
    #[serde(default)]
    pub curves: Option<bool>,
    #[serde(default)]
    pub sketches: Option<bool>,
    #[serde(default)]
    pub sketch_relations: Option<bool>,
    #[serde(default)]
    pub annotations: Option<bool>,
    #[serde(default)]
    pub dimension_names: Option<bool>,
    #[serde(default)]
    pub lights: Option<bool>,
    #[serde(default)]
    pub cameras: Option<bool>,
    #[serde(default)]
    pub decals: Option<bool>,
    /// Hide every type at once, keeping the other choices.
    #[serde(default)]
    pub all: Option<bool>,
}

/// Document-wide display options; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct SetOptions {
    #[serde(default)]
    pub hidden_types: Option<HiddenTypesPatch>,
    #[serde(default)]
    pub tangent_edges: Option<TangentEdges>,
    /// How the model is drawn; bodies and components with a style of their own
    /// keep it. null leaves it to the client again.
    #[serde(default, deserialize_with = "some")]
    pub style: Option<Option<DisplayStyle>>,
    /// Shadows and ambient occlusion. Turning it on turns cartoon off.
    #[serde(default)]
    pub realistic: Option<bool>,
    /// Banded shading with outlines. Turning it on turns realistic off.
    #[serde(default)]
    pub cartoon: Option<bool>,
    /// Perspective instead of orthographic projection.
    #[serde(default)]
    pub perspective: Option<bool>,
    #[serde(default)]
    pub viewports: Option<Viewports>,
}

#[derive(Deserialize, JsonSchema)]
#[schemars(extend("required" = ["model_break"]))]
pub struct SetModelBreak {
    /// The break, or null to remove it.
    #[serde(deserialize_with = "nullable")]
    pub model_break: Option<ModelBreak>,
}

#[derive(Deserialize, JsonSchema)]
#[schemars(extend("required" = ["pose"]))]
pub struct SetFront {
    /// The orientation that becomes the front view, or null for the model's
    /// own axes.
    #[serde(deserialize_with = "nullable")]
    pub pose: Option<Pose>,
}

#[derive(Deserialize, JsonSchema)]
#[schemars(extend("required" = ["bodies", "style"]))]
pub struct SetBodyStyle {
    #[schemars(length(min = 1))]
    pub bodies: Vec<BodyId>,
    /// null follows the view's style again.
    #[serde(deserialize_with = "nullable")]
    pub style: Option<DisplayStyle>,
}

/// Render settings to change; omitted ones stay.
#[derive(Deserialize, JsonSchema)]
pub struct SetRender {
    /// Pixels.
    #[serde(default)]
    pub width: Option<u32>,
    /// Pixels.
    #[serde(default)]
    pub height: Option<u32>,
    /// Path-tracing samples per pixel.
    #[serde(default)]
    pub samples: Option<u32>,
    /// Seconds, 0 for no limit.
    #[serde(default)]
    pub time_limit: Option<f64>,
    #[serde(default)]
    pub denoise: Option<bool>,
    /// Light bounces, 1 to 64.
    #[serde(default)]
    pub bounces: Option<u32>,
    #[serde(default)]
    pub dpi: Option<u32>,
    /// Camera ID to render through; null for the current view.
    #[serde(default, deserialize_with = "some")]
    pub camera: Option<Option<u32>>,
    /// `png`, `jpeg`, `tiff` or `bmp`.
    #[serde(default)]
    pub format: Option<String>,
}

fn given(name: Option<String>) -> Option<String> {
    name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// `prefix` and a number no item has: one past their count, or the next free.
pub(super) fn unused_name<'a>(
    prefix: &str,
    names: impl Iterator<Item = &'a String> + Clone,
) -> String {
    (names.clone().count() + 1..)
        .map(|n| format!("{prefix} {n}"))
        .find(|n| names.clone().all(|x| x != n))
        .unwrap()
}

fn missing(what: &str, id: impl std::fmt::Display) -> RpcError {
    RpcError::params(format!("no {what} {id}"))
}

/// Remove the listed items; every one must exist.
fn remove<T, K: PartialEq + std::fmt::Display>(
    list: &mut Vec<T>,
    keys: &[K],
    key: impl Fn(&T) -> &K,
    what: &str,
) -> Result<(), RpcError> {
    if let Some(k) = keys.iter().find(|k| !list.iter().any(|x| key(x) == *k)) {
        return Err(missing(what, k));
    }
    list.retain(|x| !keys.contains(key(x)));
    Ok(())
}

fn light_name(kind: &LightKind) -> &'static str {
    match kind {
        LightKind::Ambient => "Ambient",
        LightKind::Directional { .. } => "Directional",
        LightKind::Point { .. } => "Point",
        LightKind::Spot { .. } => "Spot",
        LightKind::Sun { .. } => "Sun",
    }
}

fn keys(keys: Vec<WalkKey>) -> Vec<(f64, Pose)> {
    keys.into_iter().map(|k| (k.time, k.pose)).collect()
}

/// Run one edit on `d` and return the ID it created, or `None` when `method`
/// isn't one of these.
pub fn edit(d: &mut Display, method: &str, params: Value) -> Result<Option<Option<u32>>, RpcError> {
    let mut created = None;
    match method {
        "display.scene.set" => {
            let p: SetScene = args(params)?;
            d.scene = match (p.library, p.scene) {
                (Some(name), None) => Some(
                    scenes()
                        .into_iter()
                        .find(|s| s.name == name)
                        .ok_or_else(|| missing("scene", name))?,
                ),
                (None, Some(scene)) => scene,
                _ => return Err(RpcError::params("give either library or scene")),
            };
        }
        "display.light.add" => {
            let p: AddLight = args(params)?;
            // The defaults become the document's first, so IDs don't clash.
            d.lights_mut();
            let id = d.take_id();
            let name = unused_name(light_name(&p.kind), d.lights.iter().map(|l| &l.name));
            d.lights.push(Light {
                id,
                name: given(p.name).unwrap_or(name),
                kind: p.kind,
                color: p.color.unwrap_or([1.0; 3]),
                intensity: p.intensity.unwrap_or(1.0),
                shadows: p.shadows.unwrap_or(false),
                display: p.display.unwrap_or(true),
                render: p.render.unwrap_or(true),
            });
            created = Some(id);
        }
        "display.light.update" => {
            let mut p: UpdateLight = args(params)?;
            p.name = given(p.name);
            let (before, edited) = (d.lights.clone(), d.lights_edited);
            let was = d.effective_lights();
            let l = d
                .lights_mut()
                .iter_mut()
                .find(|l| l.id == p.id)
                .ok_or_else(|| missing("light", p.id))?;
            patch!(l, p, name, kind, color, intensity, shadows, display, render);
            // Setting what a light already has keeps the defaults as they were.
            if d.lights == was {
                (d.lights, d.lights_edited) = (before, edited);
            }
        }
        "display.light.delete" => {
            let p: DisplayIds = args(params)?;
            if !p.ids.is_empty() {
                remove(d.lights_mut(), &p.ids, |l| &l.id, "light")?;
            }
        }
        "display.camera.add" => {
            let p: AddCamera = args(params)?;
            let id = d.take_id();
            let name = unused_name("Camera", d.cameras.iter().map(|c| &c.name));
            d.cameras.push(Camera {
                id,
                name: given(p.name).unwrap_or(name),
                pose: p.pose,
                roll: p.roll,
                locked: p.locked,
            });
            created = Some(id);
        }
        "display.camera.update" => {
            let mut p: UpdateCamera = args(params)?;
            p.name = given(p.name);
            let c = d
                .cameras
                .iter_mut()
                .find(|c| c.id == p.id)
                .ok_or_else(|| missing("camera", p.id))?;
            if c.locked && p.locked != Some(false) && (p.pose.is_some() || p.roll.is_some()) {
                return Err(RpcError::params(format!(
                    "{} is locked; unlock it to move it",
                    c.name
                )));
            }
            patch!(c, p, name, pose, roll, locked);
        }
        "display.camera.delete" => {
            let p: DisplayIds = args(params)?;
            remove(&mut d.cameras, &p.ids, |c| &c.id, "camera")?;
            if d.render.camera.is_some_and(|c| p.ids.contains(&c)) {
                d.render.camera = None;
            }
        }
        "display.named_view.add" => {
            let p: AddNamedView = args(params)?;
            d.named_views.push(NamedView {
                name: given(Some(p.name)).ok_or_else(|| RpcError::params("name the view"))?,
                pose: p.pose,
                section: p.section,
            });
        }
        "display.named_view.update" => {
            let p: UpdateNamedView = args(params)?;
            let v = d
                .named_views
                .iter_mut()
                .find(|v| v.name == p.name)
                .ok_or_else(|| missing("view named", p.name))?;
            patch!(v, p, pose, section);
            if let Some(name) = given(p.new_name) {
                v.name = name;
            }
        }
        "display.named_view.delete" => {
            let p: DisplayNames = args(params)?;
            remove(&mut d.named_views, &p.names, |v| &v.name, "view named")?;
        }
        "display.snapshot.add" => {
            let p: AddSnapshot = args(params)?;
            let id = d.take_id();
            let name = unused_name("Snapshot", d.snapshots.iter().map(|s| &s.name));
            d.snapshots.push(Snapshot {
                id,
                name: given(p.name).unwrap_or(name),
                pose: p.pose,
                style: p.style,
                hidden: p.hidden,
                hidden_components: p.hidden_components,
                section: p.section,
                thumbnail: p.thumbnail,
            });
            created = Some(id);
        }
        "display.snapshot.update" => {
            let mut p: UpdateSnapshot = args(params)?;
            p.name = given(p.name);
            let s = d
                .snapshots
                .iter_mut()
                .find(|s| s.id == p.id)
                .ok_or_else(|| missing("snapshot", p.id))?;
            patch!(s, p, name, pose, style, hidden, hidden_components, section);
            if p.thumbnail.is_some() {
                s.thumbnail = p.thumbnail;
            }
        }
        "display.snapshot.delete" => {
            let p: DisplayIds = args(params)?;
            remove(&mut d.snapshots, &p.ids, |s| &s.id, "snapshot")?;
        }
        "display.walk.add" => {
            let p: AddWalk = args(params)?;
            let name = given(p.name)
                .unwrap_or_else(|| unused_name("Walk", d.walks.iter().map(|w| &w.name)));
            d.walks.push(WalkPath {
                name,
                keys: keys(p.keys),
            });
        }
        "display.walk.update" => {
            let p: UpdateWalk = args(params)?;
            let w = d
                .walks
                .iter_mut()
                .find(|w| w.name == p.name)
                .ok_or_else(|| missing("walk named", p.name))?;
            if let Some(name) = given(p.new_name) {
                w.name = name;
            }
            if let Some(k) = p.keys {
                w.keys = keys(k);
            }
        }
        "display.walk.delete" => {
            let p: DisplayNames = args(params)?;
            remove(&mut d.walks, &p.names, |w| &w.name, "walk named")?;
        }
        "display.section.set" => {
            let p: SetSection = args(params)?;
            d.section = Some(p.section);
        }
        "display.section.clear" => d.section = None,
        "display.options.set" => {
            let p: SetOptions = args(params)?;
            if let Some(h) = p.hidden_types {
                patch!(
                    d.hidden_types,
                    h,
                    planes,
                    axes,
                    temporary_axes,
                    origins,
                    coordinate_systems,
                    points,
                    curves,
                    sketches,
                    sketch_relations,
                    annotations,
                    dimension_names,
                    lights,
                    cameras,
                    decals,
                    all,
                );
            }
            if p.realistic == Some(true) {
                d.cartoon = false;
            } else if p.cartoon == Some(true) {
                d.realistic = false;
            }
            patch!(
                d,
                p,
                tangent_edges,
                style,
                realistic,
                cartoon,
                perspective,
                viewports
            );
        }
        "display.model_break.set" => {
            let p: SetModelBreak = args(params)?;
            d.model_break = p.model_break;
        }
        "display.front.set" => {
            let p: SetFront = args(params)?;
            d.front = p.pose;
        }
        "display.body_style.set" => {
            let p: SetBodyStyle = args(params)?;
            for body in p.bodies {
                match p.style {
                    Some(s) => d.body_styles.insert(body, s),
                    None => d.body_styles.remove(&body),
                };
            }
        }
        "display.render.set" => {
            let p: SetRender = args(params)?;
            patch!(
                d.render, p, width, height, samples, time_limit, denoise, bounces, dpi, camera,
                format,
            );
        }
        _ => return Ok(None),
    }
    Ok(Some(created))
}
