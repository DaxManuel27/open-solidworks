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
fn is_false(b: &bool) -> bool {
    !b
}
fn zero(v: &[f64; 3]) -> bool {
    v.iter().map(|x| x * x).sum::<f64>() < 1e-18
}
fn unit(what: &str, v: f64) -> Result<(), String> {
    if (0.0..=1.0).contains(&v) {
        Ok(())
    } else {
        Err(format!("{what} must be between 0 and 1"))
    }
}
fn color(what: &str, c: &[f64; 3]) -> Result<(), String> {
    c.iter().try_for_each(|v| unit(what, *v))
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
        // Without this nothing says which way is right.
        let unit = |v: [f64; 3]| of_geom::DVec3::from_array(v).normalize_or_zero();
        if unit(d).cross(unit(self.up)).length() < 1e-6 {
            return Err("the up direction runs along the line of sight".into());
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
#[schemars(rename = "ModelTangentEdges")]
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

impl Scene {
    pub fn validate(&self) -> Result<(), String> {
        if !ENVIRONMENTS.contains(&self.environment.as_str()) {
            return Err(format!("unknown environment {}", self.environment));
        }
        if self.environment_intensity < 0.0 {
            return Err("environment intensity can't be negative".into());
        }
        unit("floor reflectivity", self.floor_reflectivity)?;
        match &self.background {
            Background::Color { color: c } => color("background colours", c),
            Background::Gradient { top, bottom } => {
                color("background colours", top)?;
                color("background colours", bottom)
            }
            Background::Image {
                image: crate::appearance::TextureRef::Builtin { name },
            } if !crate::textures::BUILTIN.contains(&name.as_str()) => {
                Err(format!("unknown texture {name}"))
            }
            _ => Ok(()),
        }
    }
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

impl Light {
    pub fn validate(&self) -> Result<(), String> {
        if self.intensity < 0.0 {
            return Err("intensity can't be negative".into());
        }
        color("colour", &self.color)?;
        match &self.kind {
            LightKind::Ambient | LightKind::Point { .. } => Ok(()),
            LightKind::Directional { direction } => {
                if zero(direction) {
                    return Err("the direction is zero".into());
                }
                Ok(())
            }
            LightKind::Spot {
                position,
                target,
                angle,
                penumbra,
            } => {
                if zero(&[0, 1, 2].map(|i| target[i] - position[i])) {
                    return Err("the position and target are the same point".into());
                }
                if !(*angle > 0.0 && *angle <= std::f64::consts::FRAC_PI_2) {
                    return Err("the cone half-angle must be between 0 and π/2".into());
                }
                unit("penumbra", *penumbra)
            }
            LightKind::Sun {
                latitude,
                longitude,
                time,
                utc_offset,
            } => {
                crate::sun::check_place(*latitude, *longitude, *utc_offset)?;
                crate::sun::parse_time(time).map(|_| ())
            }
        }
    }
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
    /// The section view saved with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<SectionView>,
}

/// How the graphics area is divided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ViewportLayout {
    #[default]
    Single,
    /// Two viewports side by side.
    TwoHorizontal,
    /// Two viewports, one above the other.
    TwoVertical,
    Four,
}

/// The document's viewports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Viewports {
    #[serde(default)]
    pub layout: ViewportLayout,
    /// Orthographic viewports of the four-view layout pan and zoom together.
    #[serde(default = "yes")]
    pub linked: bool,
}

impl Default for Viewports {
    fn default() -> Self {
        Viewports {
            layout: ViewportLayout::Single,
            linked: true,
        }
    }
}

impl Viewports {
    fn is_default(&self) -> bool {
        self == &Viewports::default()
    }
}

/// Shape of the lines at a model break.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ModelBreakLine {
    Straight,
    #[default]
    Zigzag,
    Curved,
    Jagged,
}

/// A model break view: hides the band of a long model between two parallel
/// planes and closes the rest up to a gap.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ModelBreak {
    /// Direction the model is shortened along: the planes' normal.
    pub normal: [f64; 3],
    /// Where the hidden band starts, mm along `normal` from the origin.
    pub start: f64,
    /// Where the hidden band ends, mm along `normal` from the origin.
    pub end: f64,
    /// Gap drawn between the two sides, mm.
    #[serde(default)]
    pub gap: f64,
    #[serde(default)]
    pub line: ModelBreakLine,
}

impl ModelBreak {
    pub fn validate(&self) -> Result<(), String> {
        if zero(&self.normal) {
            return Err("the break direction is zero".into());
        }
        if self.end <= self.start {
            return Err("the break's end must be past its start".into());
        }
        if self.gap < 0.0 {
            return Err("the break gap can't be negative".into());
        }
        if self.gap >= self.end - self.start {
            return Err("the break gap must be smaller than the hidden band".into());
        }
        Ok(())
    }
}

/// One section plane, by reference or explicit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SectionPlane {
    /// A plane or planar face to section on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<crate::Ref>,
    /// In an assembly, the component `reference` is in: instance keys from
    /// the top. Empty for the assembly's own planes, and in parts.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub component: Vec<String>,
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
    /// A box region to keep: min and max corners. With planes, what is
    /// behind them and inside the box stays.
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
    /// Bodies left uncut (parts).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exclude: Vec<BodyId>,
    /// Components left uncut (assemblies): instance keys from the top. A
    /// subassembly stands for everything in it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exclude_components: Vec<Vec<String>>,
}

/// Whether a reference can be a section plane at all: planes, faces, sketches
/// and datum features can.
fn can_be_plane(r: &crate::Ref) -> bool {
    use crate::Ref;
    match r {
        Ref::BodyTopology { kind, .. } => *kind == of_geom::Kind::Face,
        Ref::FrontPlane
        | Ref::TopPlane
        | Ref::RightPlane
        | Ref::Face { .. }
        | Ref::Feature { .. }
        | Ref::OrderedSketchContour(_)
        | Ref::SketchContour { .. } => true,
        Ref::Body { .. }
        | Ref::Origin
        | Ref::Edge { .. }
        | Ref::Vertex { .. }
        | Ref::SketchEntity { .. }
        | Ref::CurveSegment { .. } => false,
    }
}

fn component_keys(keys: &[Vec<String>]) -> Result<(), String> {
    if keys.iter().any(Vec::is_empty) {
        return Err("a component key is empty".into());
    }
    Ok(())
}

impl SectionView {
    pub fn validate(&self) -> Result<(), String> {
        if self.planes.len() > 3 {
            return Err("a section view has at most three planes".into());
        }
        if self.planes.is_empty() && self.zonal.is_none() {
            return Err("a section view needs a plane or a zone".into());
        }
        if let Some(c) = &self.cap_color {
            color("cap colours", c)?;
        }
        component_keys(&self.exclude_components)?;
        for p in &self.planes {
            if p.reference.is_none() && (p.origin.is_none() || p.normal.is_none()) {
                return Err("each section plane needs a reference or an origin and normal".into());
            }
            if p.reference.is_none() && p.normal.is_some_and(|n| zero(&n)) {
                return Err("a section plane's normal is zero".into());
            }
            if p.reference.as_ref().is_some_and(|r| !can_be_plane(r)) {
                return Err("a section plane's reference must be a plane or a flat face".into());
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
    /// Bodies of a part hidden in it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<BodyId>,
    /// Components of an assembly hidden in it, with everything in them:
    /// instance keys from the top.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden_components: Vec<Vec<String>>,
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
    /// Bodies of a part hidden in it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<BodyId>,
    /// Components of an assembly hidden in it, with everything in them:
    /// instance keys from the top.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden_components: Vec<Vec<String>>,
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
        if !(1..=65_536).contains(&self.samples) {
            return Err("samples must be between 1 and 65536".into());
        }
        if !matches!(self.format.as_str(), "png" | "jpeg" | "tiff" | "bmp") {
            return Err("format must be png, jpeg, tiff or bmp".into());
        }
        if self.time_limit < 0.0 {
            return Err("the time limit can't be negative".into());
        }
        if !(1..=2400).contains(&self.dpi) {
            return Err("resolution must be between 1 and 2400 DPI".into());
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

impl WalkPath {
    pub fn validate(&self) -> Result<(), String> {
        if self.keys.len() < 2 {
            return Err("a walk needs at least two positions".into());
        }
        if self.keys[0].0 < 0.0 || self.keys.windows(2).any(|k| k[1].0 <= k[0].0) {
            return Err("times must start at 0 or later and increase".into());
        }
        self.keys.iter().try_for_each(|(_, p)| p.validate())
    }
}

/// Every display setting of a document.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Display {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<Scene>,
    /// Empty with `lights_edited` unset means the [`default_lights`]; see
    /// [`Display::effective_lights`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lights: Vec<Light>,
    /// The lights were changed, so an empty list really has none.
    #[serde(default, skip_serializing_if = "is_false")]
    pub lights_edited: bool,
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
    /// The view's own display style; `None` leaves it to the client.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<DisplayStyle>,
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
    /// Cartoon display: banded shading with outlines.
    #[serde(default, skip_serializing_if = "is_false")]
    pub cartoon: bool,
    #[serde(default)]
    pub perspective: bool,
    #[serde(default, skip_serializing_if = "Viewports::is_default")]
    pub viewports: Viewports,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_break: Option<ModelBreak>,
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

    /// The lights in use: the document's own, or the defaults until one is
    /// changed.
    pub fn effective_lights(&self) -> Vec<Light> {
        if self.lights.is_empty() && !self.lights_edited {
            default_lights()
        } else {
            self.lights.clone()
        }
    }

    /// The lights to change, starting from the defaults the first time.
    pub fn lights_mut(&mut self) -> &mut Vec<Light> {
        self.lights = self.effective_lights();
        self.lights_edited = true;
        &mut self.lights
    }

    /// Every section view stored: the live one and those saved with views.
    pub fn sections(&self) -> impl Iterator<Item = &SectionView> {
        let named = self.named_views.iter().map(|v| &v.section);
        let views = self.views3d.iter().map(|v| &v.section);
        let snapshots = self.snapshots.iter().map(|s| &s.section);
        std::iter::once(&self.section)
            .chain(named)
            .chain(views)
            .chain(snapshots)
            .flatten()
    }

    /// The components hidden in 3D views and snapshots.
    pub fn hidden_components(&self) -> impl Iterator<Item = &Vec<String>> {
        let views = self.views3d.iter().flat_map(|v| &v.hidden_components);
        views.chain(self.snapshots.iter().flat_map(|s| &s.hidden_components))
    }

    /// Whether anything stored lists a part's bodies.
    pub fn lists_bodies(&self) -> bool {
        self.sections().any(|s| !s.exclude.is_empty())
            || self.views3d.iter().any(|v| !v.hidden.is_empty())
            || self.snapshots.iter().any(|s| !s.hidden.is_empty())
    }

    /// Whether anything stored lists an assembly's components.
    pub fn lists_components(&self) -> bool {
        self.sections().any(|s| !s.exclude_components.is_empty())
            || self.hidden_components().next().is_some()
    }

    /// The stored texture the scene's background uses, which pruning must keep.
    pub fn stored_image(&self) -> Option<&str> {
        match &self.scene.as_ref()?.background {
            Background::Image {
                image: crate::appearance::TextureRef::Stored { id },
            } => Some(id),
            _ => None,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if let Some(s) = &self.scene {
            s.validate()?;
        }
        for l in &self.lights {
            l.validate().map_err(|e| format!("light {}: {e}", l.name))?;
        }
        let shown = |pose: &Pose, section: &Option<SectionView>| -> Result<(), String> {
            pose.validate()?;
            section.as_ref().map_or(Ok(()), SectionView::validate)
        };
        for c in &self.cameras {
            shown(&c.pose, &None).map_err(|e| format!("camera {}: {e}", c.name))?;
        }
        for v in &self.views3d {
            shown(&v.pose, &v.section)
                .and_then(|()| component_keys(&v.hidden_components))
                .map_err(|e| format!("3D view {}: {e}", v.name))?;
        }
        for (i, v) in self.named_views.iter().enumerate() {
            if self.named_views[..i].iter().any(|o| o.name == v.name) {
                return Err(format!("there are two views named {}", v.name));
            }
            shown(&v.pose, &v.section).map_err(|e| format!("view {}: {e}", v.name))?;
        }
        for s in &self.snapshots {
            shown(&s.pose, &s.section)
                .and_then(|()| component_keys(&s.hidden_components))
                .map_err(|e| format!("snapshot {}: {e}", s.name))?;
        }
        for (i, w) in self.walks.iter().enumerate() {
            if self.walks[..i].iter().any(|o| o.name == w.name) {
                return Err(format!("there are two walks named {}", w.name));
            }
            w.validate().map_err(|e| format!("walk {}: {e}", w.name))?;
        }
        if let Some(s) = &self.section {
            s.validate()?;
        }
        if let Some(b) = &self.model_break {
            b.validate()?;
        }
        if let Some(f) = &self.front {
            f.validate().map_err(|e| format!("front view: {e}"))?;
        }
        if self.realistic && self.cartoon {
            return Err("realistic and cartoon display can't both be on".into());
        }
        if let Some(id) = self.render.camera
            && !self.cameras.iter().any(|c| c.id == id)
        {
            return Err(format!("the render camera {id} does not exist"));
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
    fn rejects_sections_and_poses_that_can_not_be_drawn() {
        use serde_json::{Value, json};
        let check = |v: Value| serde_json::from_value::<SectionView>(v).unwrap().validate();
        let on = |reference: Value| json!({ "planes": [{ "reference": reference }] });
        let front = json!({ "type": "front_plane" });
        for good in [
            on(front.clone()),
            on(json!({ "type": "face", "name": "2.end" })),
            on(json!({ "type": "feature", "id": 3 })),
            on(json!({ "type": "body_topology", "body": "b", "kind": "face", "name": "2.end" })),
            json!({ "zonal": [[0, 0, 0], [1, 1, 1]], "cap_color": [0, 1, 0.5] }),
        ] {
            check(good).unwrap();
        }
        let planes = json!([{ "reference": front }]);
        check(json!({ "planes": planes, "zonal": [[0, 0, 0], [1, 1, 1]] })).unwrap();
        for (bad, want) in [
            (on(json!({ "type": "origin" })), "flat face"),
            (on(json!({ "type": "edge", "name": "E(a|b)" })), "flat face"),
            (
                on(json!({ "type": "body_topology", "body": "b", "kind": "edge", "name": "e" })),
                "flat face",
            ),
            (
                json!({ "planes": planes, "cap_color": [5, -1, 0] }),
                "cap colours",
            ),
            (
                json!({ "planes": planes, "exclude_components": [[]] }),
                "empty",
            ),
        ] {
            let e = check(bad.clone()).unwrap_err();
            assert!(e.contains(want), "{bad}: {e}");
        }
        let mut pose = Pose {
            position: [0.0, 0.0, 200.0],
            target: [0.0; 3],
            up: [0.0, 0.0, -3.0],
            fov: None,
            height: None,
        };
        assert!(pose.validate().unwrap_err().contains("line of sight"));
        pose.up = [0.0, 0.01, 1.0];
        pose.validate().unwrap();
        let render = RenderSettings {
            samples: 4_000_000_000,
            ..Default::default()
        };
        assert!(render.validate().is_err());
    }

    #[test]
    fn lights_start_from_the_defaults_and_can_all_go() {
        let mut d = Display::default();
        assert_eq!(d.effective_lights(), default_lights());
        d.lights_mut().clear();
        assert!(d.effective_lights().is_empty());
        let back: Display = serde_json::from_value(serde_json::to_value(&d).unwrap()).unwrap();
        assert!(back.effective_lights().is_empty());
        assert!(!d.is_empty());
    }

    #[test]
    fn rejects_bad_breaks_walks_and_lights() {
        let pose = |x: f64| Pose {
            position: [x, 0.0, 10.0],
            target: [x, 0.0, 0.0],
            up: [0.0, 1.0, 0.0],
            fov: None,
            height: None,
        };
        let good = ModelBreak {
            normal: [1.0, 0.0, 0.0],
            start: 10.0,
            end: 50.0,
            gap: 5.0,
            line: ModelBreakLine::default(),
        };
        good.validate().unwrap();
        for bad in [
            ModelBreak {
                normal: [0.0; 3],
                ..good.clone()
            },
            ModelBreak {
                end: 10.0,
                ..good.clone()
            },
            ModelBreak { gap: 40.0, ..good },
        ] {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
        let walk = |times: &[f64]| WalkPath {
            name: "W".into(),
            keys: times.iter().map(|t| (*t, pose(*t))).collect(),
        };
        walk(&[0.0, 1.0]).validate().unwrap();
        assert!(walk(&[0.0]).validate().is_err());
        assert!(walk(&[1.0, 1.0]).validate().is_err());
        let mut spot = default_lights().remove(1);
        spot.kind = LightKind::Spot {
            position: [0.0, 50.0, 0.0],
            target: [0.0; 3],
            angle: 0.5,
            penumbra: 0.2,
        };
        spot.validate().unwrap();
        spot.color = [2.0, 0.0, 0.0];
        assert!(spot.validate().is_err());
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
