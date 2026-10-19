//! How a document is shown: the scene and lights, cameras, saved views,
//! 3D views for MBD, snapshots, section views, hidden entity types, display
//! styles and render settings. Like appearances, none of it rebuilds the
//! model.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::BodyId;

fn one() -> f64 {
    1.0
}
fn yes() -> bool {
    true
}

/// A camera pose: where it is, what it looks at and which way is up.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "CameraPose")]
pub struct Pose {
    pub position: [f64; 3],
    pub target: [f64; 3],
    pub up: [f64; 3],
    /// Vertical field of view, radians, for perspective.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fov: Option<f64>,
    /// Visible height at the target, mm, for orthographic views.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
}

impl Pose {
    pub fn validate(&self) -> Result<(), String> {
        let d = [
            self.target[0] - self.position[0],
            self.target[1] - self.position[1],
            self.target[2] - self.position[2],
        ];
        if d.iter().map(|v| v * v).sum::<f64>() < 1e-18 {
            return Err("the camera position and target are the same point".into());
        }
        if self.up.iter().map(|v| v * v).sum::<f64>() < 1e-18 {
            return Err("the up direction is zero".into());
        }
        if let Some(f) = self.fov
            && !(0.01..3.0).contains(&f)
        {
            return Err("field of view must be between 0.01 and 3 radians".into());
        }
        if self.height.is_some_and(|h| h <= 0.0) {
            return Err("view height must be positive".into());
        }
        Ok(())
    }
}

/// Model display styles.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[schemars(rename = "ModelDisplayStyle")]
pub enum DisplayStyle {
    #[default]
    ShadedWithEdges,
    Shaded,
    HiddenLinesRemoved,
    HiddenLinesVisible,
    Wireframe,
}

/// How smooth edges between tangent faces are drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TangentEdges {
    #[default]
    Visible,
    Phantom,
    Removed,
}

/// Entity types that can be hidden all at once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct HiddenTypes {
    #[serde(default)]
    pub planes: bool,
    #[serde(default)]
    pub axes: bool,
    #[serde(default = "yes")]
    pub temporary_axes: bool,
    #[serde(default)]
    pub origins: bool,
    #[serde(default)]
    pub coordinate_systems: bool,
    #[serde(default)]
    pub points: bool,
    #[serde(default)]
    pub curves: bool,
    #[serde(default)]
    pub sketches: bool,
    #[serde(default)]
    pub sketch_relations: bool,
    #[serde(default)]
    pub annotations: bool,
    #[serde(default = "yes")]
    pub dimension_names: bool,
    #[serde(default = "yes")]
    pub lights: bool,
    #[serde(default = "yes")]
    pub cameras: bool,
    #[serde(default)]
    pub decals: bool,
    /// Hide every type at once, keeping the choices above.
    #[serde(default)]
    pub all: bool,
}

impl Default for HiddenTypes {
    fn default() -> Self {
        HiddenTypes {
            planes: false,
            axes: false,
            temporary_axes: true,
            origins: false,
            coordinate_systems: false,
            points: false,
            curves: false,
            sketches: false,
            sketch_relations: false,
            annotations: false,
            dimension_names: true,
            lights: true,
            cameras: true,
            decals: false,
            all: false,
        }
    }
}

/// What fills the view behind the model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "SceneBackground")]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum Background {
    /// The app's theme background.
    None,
    Color {
        color: [f64; 3],
    },
    Gradient {
        top: [f64; 3],
        bottom: [f64; 3],
    },
    Image {
        image: crate::appearance::TextureRef,
    },
    /// The environment image itself.
    Environment,
}

/// A scene: background, environment lighting and floor.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Scene {
    pub name: String,
    pub background: Background,
    /// Built-in environment by name (`studio`, `warehouse`, `outdoor`, ...).
    pub environment: String,
    /// Radians about the up axis.
    #[serde(default)]
    pub environment_rotation: f64,
    #[serde(default = "one")]
    pub environment_intensity: f64,
    #[serde(default = "yes")]
    pub floor: bool,
    /// Gap below the model, mm.
    #[serde(default)]
    pub floor_offset: f64,
    #[serde(default = "yes")]
    pub floor_shadows: bool,
    /// Floor reflectivity 0–1.
    #[serde(default)]
    pub floor_reflectivity: f64,
}

impl Default for Scene {
    fn default() -> Self {
        Scene {
            name: "Studio".into(),
            background: Background::Gradient {
                top: [0.93, 0.94, 0.96],
                bottom: [0.74, 0.77, 0.82],
            },
            environment: "studio".into(),
            environment_rotation: 0.0,
            environment_intensity: 1.0,
            floor: true,
            floor_offset: 0.0,
            floor_shadows: true,
            floor_reflectivity: 0.0,
        }
    }
}

/// The built-in environments the app ships.
pub const ENVIRONMENTS: &[&str] = &[
    "studio",
    "soft_box",
    "warehouse",
    "outdoor",
    "sunset",
    "night",
];

/// Built-in scenes.
pub fn scenes() -> Vec<Scene> {
    let grad = |top: [f64; 3], bottom: [f64; 3]| Background::Gradient { top, bottom };
    let s = |name: &str, environment: &str, background: Background, floor: bool| Scene {
        name: name.into(),
        environment: environment.into(),
        background,
        floor,
        ..Default::default()
    };
    vec![
        Scene::default(),
        s(
            "Soft Box",
            "soft_box",
            grad([0.98, 0.98, 0.98], [0.86, 0.86, 0.86]),
            true,
        ),
        s(
            "Plain White",
            "studio",
            Background::Color {
                color: [1.0, 1.0, 1.0],
            },
            true,
        ),
        s("Warehouse", "warehouse", Background::Environment, true),
        s("Outdoor", "outdoor", Background::Environment, true),
        s(
            "Sunset",
            "sunset",
            grad([0.98, 0.74, 0.5], [0.42, 0.33, 0.45]),
            true,
        ),
        s(
            "Dark Studio",
            "night",
            grad([0.16, 0.17, 0.2], [0.04, 0.04, 0.05]),
            true,
        ),
        Scene {
            floor_reflectivity: 0.35,
            ..s(
                "Reflective Floor",
                "studio",
                grad([0.96, 0.96, 0.97], [0.8, 0.8, 0.82]),
                true,
            )
        },
    ]
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum LightKind {
    Ambient,
    /// Parallel rays from a direction (toward the light).
    Directional {
        direction: [f64; 3],
    },
    Point {
        position: [f64; 3],
    },
    Spot {
        position: [f64; 3],
        target: [f64; 3],
        /// Cone half-angle, radians.
        angle: f64,
        /// Edge softness 0–1.
        #[serde(default)]
        penumbra: f64,
    },
    /// The sun at a place and time; north is the model's -Z.
    Sun {
        latitude: f64,
        longitude: f64,
        /// Local date and time, `YYYY-MM-DDTHH:MM`.
        time: String,
        /// Hours from UTC.
        #[serde(default)]
        utc_offset: f64,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Light {
    pub id: u32,
    pub name: String,
    #[serde(flatten)]
    pub kind: LightKind,
    #[serde(default = "white")]
    pub color: [f64; 3],
    #[serde(default = "one")]
    pub intensity: f64,
    #[serde(default)]
    pub shadows: bool,
    /// On in the viewport.
    #[serde(default = "yes")]
    pub display: bool,
    /// On in renders.
    #[serde(default = "yes")]
    pub render: bool,
}

fn white() -> [f64; 3] {
    [1.0, 1.0, 1.0]
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Camera {
    pub id: u32,
    pub name: String,
    pub pose: Pose,
    /// Roll about the line of sight, radians.
    #[serde(default)]
    pub roll: f64,
    /// Locked cameras can't be moved by navigating through them.
    #[serde(default)]
    pub locked: bool,
}

/// A named orientation, as in the orientation dialog.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NamedView {
    pub name: String,
    pub pose: Pose,
}

/// One section plane, by reference or explicit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SectionPlane {
    /// A plane or planar face to section on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<crate::Ref>,
    /// Explicit plane when there's no reference: origin and normal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal: Option<[f64; 3]>,
    /// Offset along the normal, mm.
    #[serde(default)]
    pub offset: f64,
    /// Rotations about the plane's X and Y, radians.
    #[serde(default)]
    pub rotation: [f64; 2],
    /// Keep the other side.
    #[serde(default)]
    pub flip: bool,
}

/// A live cutaway.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct SectionView {
    #[schemars(length(max = 3))]
    #[serde(default)]
    pub planes: Vec<SectionPlane>,
    /// A box region to keep instead of planes: min and max corners.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zonal: Option<[[f64; 3]; 2]>,
    /// Draw caps over cut faces.
    #[serde(default = "yes")]
    pub caps: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cap_color: Option<[f64; 3]>,
    /// Make real cut faces that can be picked and measured.
    #[serde(default)]
    pub by_geometry: bool,
    /// Bodies left uncut.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exclude: Vec<BodyId>,
}

impl SectionView {
    pub fn validate(&self) -> Result<(), String> {
        if self.planes.len() > 3 {
            return Err("a section view has at most three planes".into());
        }
        if self.planes.is_empty() && self.zonal.is_none() {
            return Err("a section view needs a plane or a zone".into());
        }
        for p in &self.planes {
            if p.reference.is_none() && (p.origin.is_none() || p.normal.is_none()) {
                return Err("each section plane needs a reference or an origin and normal".into());
            }
        }
        if let Some([lo, hi]) = self.zonal
            && (0..3).any(|i| hi[i] <= lo[i])
        {
            return Err("the zone's max corner must be above its min corner".into());
        }
        Ok(())
    }
}

/// A saved display state with its orientation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Snapshot {
    pub id: u32,
    pub name: String,
    pub pose: Pose,
    #[serde(default)]
    pub style: DisplayStyle,
    /// Bodies hidden in it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<BodyId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<SectionView>,
    /// PNG thumbnail, base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
}

/// A 3D view for model-based definition: orientation, display, section,
/// configuration and the annotations shown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct View3d {
    pub id: u32,
    pub name: String,
    pub pose: Pose,
    #[serde(default)]
    pub style: DisplayStyle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<BodyId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<SectionView>,
    /// Annotation IDs shown; the annotation view's when `annotation_view` is
    /// set and this is empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub annotations: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub annotation_view: Option<u32>,
    /// Offered when publishing a 3D PDF.
    #[serde(default = "yes")]
    pub publish: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
}

impl View3d {
    /// Annotation IDs the view shows, given each annotation's view: those
    /// listed, else its annotation view's, else all.
    pub fn shown(&self, placed: &[(u32, Option<u32>)]) -> Vec<u32> {
        if !self.annotations.is_empty() {
            return self.annotations.clone();
        }
        placed
            .iter()
            .filter(|(_, view)| self.annotation_view.is_none() || *view == self.annotation_view)
            .map(|(id, _)| *id)
            .collect()
    }
}

/// Output of a final render.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RenderSettings {
    #[serde(default = "width")]
    pub width: u32,
    #[serde(default = "height")]
    pub height: u32,
    /// Path-tracing samples per pixel.
    #[serde(default = "samples")]
    pub samples: u32,
    /// Stop after this many seconds even if samples remain; 0 for no limit.
    #[serde(default)]
    pub time_limit: f64,
    #[serde(default = "yes")]
    pub denoise: bool,
    /// Light bounces.
    #[serde(default = "bounces")]
    pub bounces: u32,
    #[serde(default = "dpi")]
    pub dpi: u32,
    /// Render through this camera instead of the current view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<u32>,
    /// `png`, `jpeg`, `tiff` or `bmp`.
    #[serde(default = "png")]
    pub format: String,
}

fn width() -> u32 {
    1920
}
fn height() -> u32 {
    1080
}
fn samples() -> u32 {
    256
}
fn bounces() -> u32 {
    6
}
fn dpi() -> u32 {
    300
}
fn png() -> String {
    "png".into()
}

impl Default for RenderSettings {
    fn default() -> Self {
        RenderSettings {
            width: width(),
            height: height(),
            samples: samples(),
            time_limit: 0.0,
            denoise: true,
            bounces: bounces(),
            dpi: dpi(),
            camera: None,
            format: png(),
        }
    }
}

impl RenderSettings {
    pub fn validate(&self) -> Result<(), String> {
        if !(16..=16384).contains(&self.width) || !(16..=16384).contains(&self.height) {
            return Err("render size must be between 16 and 16384 pixels".into());
        }
        if self.samples == 0 {
            return Err("samples must be at least 1".into());
        }
        if !matches!(self.format.as_str(), "png" | "jpeg" | "tiff" | "bmp") {
            return Err("format must be png, jpeg, tiff or bmp".into());
        }
        if !(1..=64).contains(&self.bounces) {
            return Err("bounces must be between 1 and 64".into());
        }
        Ok(())
    }
}

/// A recorded walk-through: camera poses at times.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct WalkPath {
    pub name: String,
    /// `(seconds, pose)`, in time order.
    pub keys: Vec<(f64, Pose)>,
}

/// Every display setting of a document.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Display {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<Scene>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lights: Vec<Light>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cameras: Vec<Camera>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub named_views: Vec<NamedView>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub views3d: Vec<View3d>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub snapshots: Vec<Snapshot>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub walks: Vec<WalkPath>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<SectionView>,
    #[serde(default)]
    pub hidden_types: HiddenTypes,
    #[serde(default)]
    pub tangent_edges: TangentEdges,
    /// Per-body display styles that differ from the view's.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub body_styles: BTreeMap<BodyId, DisplayStyle>,
    /// Redefined front: the orientation standard views are relative to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub front: Option<Pose>,
    #[serde(default)]
    pub render: RenderSettings,
    /// Realistic display: shadows and ambient occlusion.
    #[serde(default)]
    pub realistic: bool,
    #[serde(default)]
    pub perspective: bool,
    #[serde(default = "first")]
    pub next_id: u32,
}

fn first() -> u32 {
    1
}

impl Display {
    pub fn is_empty(&self) -> bool {
        self == &Display::default()
    }

    pub fn take_id(&mut self) -> u32 {
        let used = self
            .lights
            .iter()
            .map(|l| l.id)
            .chain(self.cameras.iter().map(|c| c.id))
            .chain(self.views3d.iter().map(|v| v.id))
            .chain(self.snapshots.iter().map(|s| s.id))
            .max()
            .unwrap_or(0);
        let id = self.next_id.max(used + 1);
        self.next_id = id + 1;
        id
    }

    pub fn validate(&self) -> Result<(), String> {
        if let Some(s) = &self.scene {
            if !ENVIRONMENTS.contains(&s.environment.as_str()) {
                return Err(format!("unknown environment {}", s.environment));
            }
            if s.environment_intensity < 0.0 {
                return Err("environment intensity can't be negative".into());
            }
        }
        for l in &self.lights {
            if l.intensity < 0.0 {
                return Err(format!("light {}: intensity can't be negative", l.name));
            }
            if let LightKind::Sun { time, .. } = &l.kind {
                crate::sun::parse_time(time).map_err(|e| format!("light {}: {e}", l.name))?;
            }
        }
        for c in &self.cameras {
            c.pose
                .validate()
                .map_err(|e| format!("camera {}: {e}", c.name))?;
        }
        for v in &self.views3d {
            v.pose
                .validate()
                .map_err(|e| format!("3D view {}: {e}", v.name))?;
            if let Some(s) = &v.section {
                s.validate()
                    .map_err(|e| format!("3D view {}: {e}", v.name))?;
            }
        }
        if let Some(s) = &self.section {
            s.validate()?;
        }
        self.render.validate()
    }
}

/// The three lights every new document starts with in renders: a key, a
/// fill and an ambient term, so models never render dark.
pub fn default_lights() -> Vec<Light> {
    vec![
        Light {
            id: 1,
            name: "Ambient".into(),
            kind: LightKind::Ambient,
            color: white(),
            intensity: 0.25,
            shadows: false,
            display: true,
            render: true,
        },
        Light {
            id: 2,
            name: "Key".into(),
            kind: LightKind::Directional {
                direction: [0.5, 1.0, 0.7],
            },
            color: white(),
            intensity: 1.0,
            shadows: true,
            display: true,
            render: true,
        },
        Light {
            id: 3,
            name: "Fill".into(),
            kind: LightKind::Directional {
                direction: [-0.7, 0.4, -0.3],
            },
            color: [0.9, 0.93, 1.0],
            intensity: 0.4,
            shadows: false,
            display: true,
            render: true,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_empty_and_valid() {
        let d = Display::default();
        assert!(d.is_empty());
        d.validate().unwrap();
        for s in scenes() {
            assert!(ENVIRONMENTS.contains(&s.environment.as_str()));
        }
    }

    #[test]
    fn rejects_bad_settings() {
        let mut d = Display {
            section: Some(SectionView::default()),
            ..Default::default()
        };
        assert!(d.validate().unwrap_err().contains("plane or a zone"));
        d.section = None;
        d.render.format = "gif".into();
        assert!(d.validate().is_err());
        d.render.format = "png".into();
        d.cameras.push(Camera {
            id: 1,
            name: "C".into(),
            pose: Pose {
                position: [1.0; 3],
                target: [1.0; 3],
                up: [0.0, 1.0, 0.0],
                fov: None,
                height: None,
            },
            roll: 0.0,
            locked: false,
        });
        assert!(d.validate().unwrap_err().contains("same point"));
    }

    #[test]
    fn ids_count_up_past_used_ones() {
        let mut d = Display {
            lights: default_lights(),
            ..Default::default()
        };
        assert_eq!(d.take_id(), 4);
        assert_eq!(d.take_id(), 5);
    }
}

#[cfg(test)]
mod view_tests {
    use super::*;

    #[test]
    fn a_view_shows_its_annotation_view() {
        let mut v: View3d = serde_json::from_value(serde_json::json!({
            "id": 1, "name": "A", "annotation_view": 2,
            "pose": { "position": [0, 0, 10], "target": [0, 0, 0], "up": [0, 1, 0] }
        }))
        .unwrap();
        let all = [(5, Some(1)), (6, Some(2)), (7, None)];
        assert_eq!(v.shown(&all), vec![6]);
        v.annotation_view = None;
        assert_eq!(v.shown(&all), vec![5, 6, 7]);
        v.annotations = vec![7];
        assert_eq!(v.shown(&all), vec![7]);
    }
}
