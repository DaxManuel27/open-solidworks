//! The PMI stored in a document: settings, the manufacturing features
//! annotations apply to, the annotations themselves and the annotation views
//! they are shown in. Nominal values are never stored; they are measured from
//! the model whenever PMI is evaluated, so dimensions follow the geometry.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::symbols::{FinishProcess, GtolRow, TargetKind, WeldSide};
use super::tolerance::Tolerance;
use crate::Ref;

/// Everything PMI in a part or assembly.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Pmi {
    #[serde(default)]
    pub settings: PmiSettings,
    /// Manufacturing features, recognised or defined by hand.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub features: Vec<PmiFeature>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub annotations: Vec<Annotation3d>,
    /// Custom annotation views; the standard ones always exist.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub views: Vec<AnnotationView>,
    #[serde(default = "first_id")]
    pub next_id: u32,
}

fn first_id() -> u32 {
    1
}

impl Pmi {
    pub fn is_empty(&self) -> bool {
        self.features.is_empty() && self.annotations.is_empty() && self.views.is_empty()
    }

    /// A fresh ID for a feature, annotation or view.
    pub fn take_id(&mut self) -> u32 {
        let used = self
            .features
            .iter()
            .map(|f| f.id)
            .chain(self.annotations.iter().map(|a| a.id))
            .chain(self.views.iter().map(|v| v.id))
            .max()
            .unwrap_or(0);
        let id = self.next_id.max(used + 1).max(STANDARD_VIEWS + 1);
        self.next_id = id + 1;
        id
    }

    pub fn feature(&self, id: u32) -> Option<&PmiFeature> {
        self.features.iter().find(|f| f.id == id)
    }

    pub fn annotation(&self, id: u32) -> Option<&Annotation3d> {
        self.annotations.iter().find(|a| a.id == id)
    }

    pub fn annotation_mut(&mut self, id: u32) -> Option<&mut Annotation3d> {
        self.annotations.iter_mut().find(|a| a.id == id)
    }

    /// A default name for a new feature of `kind`, such as `Hole3`.
    pub fn next_name(&self, kind: &PmiFeatureKind) -> String {
        format!("{}{}", kind.base_name(), self.last_number(kind) + 1)
    }

    /// The highest number a default name for `kind` has used, or 0.
    pub(super) fn last_number(&self, kind: &PmiFeatureKind) -> u32 {
        self.features
            .iter()
            .filter_map(|f| f.name.strip_prefix(kind.base_name())?.parse().ok())
            .max()
            .unwrap_or(0)
    }

    /// Every annotation view: the standard ones, then the custom ones.
    pub fn all_views(&self) -> Vec<AnnotationView> {
        standard_views()
            .into_iter()
            .chain(self.views.iter().cloned())
            .collect()
    }

    pub fn view(&self, id: u32) -> Option<AnnotationView> {
        self.all_views().into_iter().find(|v| v.id == id)
    }

    /// Validate IDs and view references.
    pub fn validate(&self) -> Result<(), String> {
        let mut seen = std::collections::BTreeSet::new();
        for id in self
            .features
            .iter()
            .map(|f| f.id)
            .chain(self.annotations.iter().map(|a| a.id))
            .chain(self.views.iter().map(|v| v.id))
        {
            if id <= STANDARD_VIEWS {
                return Err(format!("PMI id {id} is reserved for a standard view"));
            }
            if !seen.insert(id) {
                return Err(format!("PMI id {id} is used twice"));
            }
        }
        for a in &self.annotations {
            if let Some(v) = a.view
                && self.view(v).is_none()
            {
                return Err(format!("annotation {} is in unknown view {v}", a.id));
            }
            for f in a.kind.features() {
                if self.feature(f).is_none() {
                    return Err(format!("annotation {} refers to unknown feature {f}", a.id));
                }
            }
        }
        Ok(())
    }
}

/// Which tolerancing standard schemes and status follow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToleranceStandard {
    /// ASME Y14.5-2018.
    #[default]
    Asme,
    /// ISO 1101 with ISO 5459 datums and ISO 2768 general tolerances.
    Iso,
}

/// ISO 2768-1 classes for linear and angular sizes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Iso2768Class {
    Fine,
    #[default]
    Medium,
    Coarse,
    VeryCoarse,
}

/// Tolerance that applies where an annotation gives none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum GeneralTolerance {
    /// By the number of decimals shown: `(decimals, ± value in mm)`.
    Block {
        linear: Vec<(u8, f64)>,
        /// ± degrees for angles.
        angular: f64,
    },
    /// ISO 2768-1 table for the class.
    Iso2768 { class: Iso2768Class },
}

impl Default for GeneralTolerance {
    fn default() -> Self {
        GeneralTolerance::Iso2768 {
            class: Iso2768Class::Medium,
        }
    }
}

/// Which features recognition looks for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Recognition {
    #[serde(default = "yes")]
    pub holes: bool,
    #[serde(default = "yes")]
    pub slots: bool,
    #[serde(default = "yes")]
    pub pockets: bool,
    #[serde(default = "yes")]
    pub bosses: bool,
    #[serde(default = "yes")]
    pub widths: bool,
    #[serde(default = "yes")]
    pub notches: bool,
    #[serde(default = "yes")]
    pub planes: bool,
    #[serde(default = "yes")]
    pub cylinders: bool,
    #[serde(default = "yes")]
    pub cones: bool,
    #[serde(default = "yes")]
    pub chamfers: bool,
    #[serde(default = "yes")]
    pub fillets: bool,
    /// Group equal features on a line or circle into patterns.
    #[serde(default = "yes")]
    pub patterns: bool,
    /// Largest chamfer recognised as a chamfer, mm.
    #[serde(default = "chamfer_max")]
    pub chamfer_max: f64,
    /// Largest fillet radius recognised as a fillet, mm.
    #[serde(default = "fillet_max")]
    pub fillet_max: f64,
}

fn yes() -> bool {
    true
}
fn chamfer_max() -> f64 {
    5.0
}
fn fillet_max() -> f64 {
    10.0
}

impl Default for Recognition {
    fn default() -> Self {
        Recognition {
            holes: true,
            slots: true,
            pockets: true,
            bosses: true,
            widths: true,
            notches: true,
            planes: true,
            cylinders: true,
            cones: true,
            chamfers: true,
            fillets: true,
            patterns: true,
            chamfer_max: chamfer_max(),
            fillet_max: fillet_max(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct PmiSettings {
    #[serde(default)]
    pub standard: ToleranceStandard,
    #[serde(default)]
    pub general: GeneralTolerance,
    #[serde(default)]
    pub recognition: Recognition,
    /// Annotation text height, mm in model space.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_height: Option<f64>,
}

/// How a hole ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum HoleForm {
    #[default]
    Simple,
    Counterbore,
    Countersink,
    Counterdrill,
}

/// A manufacturing feature's kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum PmiFeatureKind {
    Hole {
        #[serde(default)]
        form: HoleForm,
        #[serde(default)]
        through: bool,
        /// Thread designation, such as `M8x1.25`, from cosmetic threads or
        /// Hole Wizard data.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        thread: Option<String>,
    },
    Slot {
        #[serde(default)]
        through: bool,
    },
    Pocket {
        #[serde(default)]
        through: bool,
    },
    Boss,
    /// Two opposed parallel planes facing away from each other.
    Width,
    /// Two opposed parallel planes facing each other, open on a side.
    Notch,
    Plane,
    Cylinder,
    Cone,
    Sphere,
    Chamfer,
    Fillet,
    /// Faces with no recognised form.
    Surface,
}

impl PmiFeatureKind {
    pub fn base_name(&self) -> &'static str {
        match self {
            PmiFeatureKind::Hole { .. } => "Hole",
            PmiFeatureKind::Slot { .. } => "Slot",
            PmiFeatureKind::Pocket { .. } => "Pocket",
            PmiFeatureKind::Boss => "Boss",
            PmiFeatureKind::Width => "Width",
            PmiFeatureKind::Notch => "Notch",
            PmiFeatureKind::Plane => "Plane",
            PmiFeatureKind::Cylinder => "Cylinder",
            PmiFeatureKind::Cone => "Cone",
            PmiFeatureKind::Sphere => "Sphere",
            PmiFeatureKind::Chamfer => "Chamfer",
            PmiFeatureKind::Fillet => "Fillet",
            PmiFeatureKind::Surface => "Surface",
        }
    }

    /// Features of size: they have a size that a tolerance controls.
    pub fn has_size(&self) -> bool {
        matches!(
            self,
            PmiFeatureKind::Hole { .. }
                | PmiFeatureKind::Slot { .. }
                | PmiFeatureKind::Pocket { .. }
                | PmiFeatureKind::Boss
                | PmiFeatureKind::Width
                | PmiFeatureKind::Notch
                | PmiFeatureKind::Cylinder
                | PmiFeatureKind::Sphere
                | PmiFeatureKind::Cone
                | PmiFeatureKind::Chamfer
                | PmiFeatureKind::Fillet
        )
    }
}

/// Equal features on a line or circle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum PatternKind {
    Linear,
    Polar,
}

/// A manufacturing feature: faces of the model that are made, measured and
/// toleranced together.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct PmiFeature {
    pub id: u32,
    pub name: String,
    #[serde(flatten)]
    pub kind: PmiFeatureKind,
    /// Its faces, by stable name.
    pub faces: Vec<Ref>,
    /// Pattern members, for a pattern feature (its own faces are the
    /// members' faces).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<PatternKind>,
    /// Defined by hand rather than recognised; recognition keeps it.
    #[serde(default)]
    pub manual: bool,
}

/// What an annotation points at.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "PmiTarget")]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum Target {
    /// A manufacturing feature (or a pattern of them).
    Feature { id: u32 },
    /// A face, edge or vertex by stable name.
    Topology { reference: Ref },
    /// A face, edge or vertex of an assembly component, by instance keys
    /// from the top (`["2"]`, `["4", "1"]`).
    Component {
        component: Vec<String>,
        reference: Ref,
    },
}

impl Target {
    pub fn feature(&self) -> Option<u32> {
        match self {
            Target::Feature { id } => Some(*id),
            Target::Topology { .. } | Target::Component { .. } => None,
        }
    }
}

/// Which way a location dimension is measured.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Measured {
    /// The shortest distance (normal distance for parallel planes).
    #[default]
    Normal,
    /// Along the annotation view's horizontal.
    Horizontal,
    /// Along the annotation view's vertical.
    Vertical,
}

/// One kind of 3D annotation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum AnnotationKind3d {
    /// The size of a feature of size: a diameter, width or depth.
    Size {
        feature: u32,
        #[serde(default)]
        tolerance: Tolerance,
        /// Which size of a feature with several (`diameter`, `depth`,
        /// `width`, `length`, `counterbore_diameter`, ...); the main one when
        /// empty.
        #[serde(default, skip_serializing_if = "String::is_empty")]
        size: String,
    },
    /// Distance between two features or faces.
    Location {
        from: Target,
        to: Target,
        #[serde(default)]
        tolerance: Tolerance,
        #[serde(default)]
        measured: Measured,
    },
    /// Angle between two features or faces, radians nominal.
    Angle {
        from: Target,
        to: Target,
        #[serde(default)]
        tolerance: Tolerance,
    },
    /// A datum feature symbol.
    Datum { label: String, target: Target },
    /// A datum target on a face.
    DatumTarget {
        label: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        size: String,
        #[serde(default)]
        kind: TargetKind,
        target: Target,
        /// Where the target sits on the face, model mm.
        point: [f64; 3],
    },
    /// A feature control frame; two or more rows of the same characteristic
    /// make a composite frame, others a stacked frame.
    Gtol {
        target: Target,
        #[schemars(length(min = 1))]
        rows: Vec<GtolRow>,
        /// Text above the frame, such as `4X`.
        #[serde(default, skip_serializing_if = "String::is_empty")]
        above: String,
    },
    /// Text, optionally with a leader.
    Note {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        leader: Option<Target>,
    },
    SurfaceFinish {
        target: Target,
        #[serde(default)]
        process: FinishProcess,
        #[serde(default)]
        roughness: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        method: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        lay: String,
        #[serde(default)]
        all_around: bool,
    },
    Weld {
        target: Target,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arrow: Option<WeldSide>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        other: Option<WeldSide>,
        #[serde(default)]
        all_around: bool,
        #[serde(default)]
        field: bool,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        tail: String,
    },
}

impl AnnotationKind3d {
    /// Targets it points at, in order.
    pub fn targets(&self) -> Vec<&Target> {
        match self {
            AnnotationKind3d::Size { .. } => Vec::new(),
            AnnotationKind3d::Location { from, to, .. }
            | AnnotationKind3d::Angle { from, to, .. } => {
                vec![from, to]
            }
            AnnotationKind3d::Datum { target, .. }
            | AnnotationKind3d::DatumTarget { target, .. }
            | AnnotationKind3d::Gtol { target, .. }
            | AnnotationKind3d::SurfaceFinish { target, .. }
            | AnnotationKind3d::Weld { target, .. } => vec![target],
            AnnotationKind3d::Note { leader, .. } => leader.iter().collect(),
        }
    }

    /// Manufacturing features it refers to.
    pub fn features(&self) -> Vec<u32> {
        let mut out: Vec<u32> = self
            .targets()
            .into_iter()
            .filter_map(Target::feature)
            .collect();
        if let AnnotationKind3d::Size { feature, .. } = self {
            out.push(*feature);
        }
        out
    }

    pub fn tolerance(&self) -> Option<&Tolerance> {
        match self {
            AnnotationKind3d::Size { tolerance, .. }
            | AnnotationKind3d::Location { tolerance, .. }
            | AnnotationKind3d::Angle { tolerance, .. } => Some(tolerance),
            _ => None,
        }
    }

    pub fn type_name(&self) -> &'static str {
        match self {
            AnnotationKind3d::Size { .. } => "size",
            AnnotationKind3d::Location { .. } => "location",
            AnnotationKind3d::Angle { .. } => "angle",
            AnnotationKind3d::Datum { .. } => "datum",
            AnnotationKind3d::DatumTarget { .. } => "datum_target",
            AnnotationKind3d::Gtol { .. } => "gtol",
            AnnotationKind3d::Note { .. } => "note",
            AnnotationKind3d::SurfaceFinish { .. } => "surface_finish",
            AnnotationKind3d::Weld { .. } => "weld",
        }
    }
}

/// One annotation on the model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Annotation3d {
    pub id: u32,
    /// Annotation view it belongs to; `None` is the unassigned view, whose
    /// annotations turn to face the viewer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<u32>,
    /// Text position, model mm; placed automatically when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<[f64; 3]>,
    #[serde(default)]
    pub hidden: bool,
    /// Mirror the text so it reads from the view's back.
    #[serde(default)]
    pub flipped: bool,
    #[serde(flatten)]
    pub kind: AnnotationKind3d,
}

/// Number of standard annotation views; their IDs are `1..=STANDARD_VIEWS`.
pub const STANDARD_VIEWS: u32 = 4;

/// An orientation annotations are placed in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct AnnotationView {
    pub id: u32,
    pub name: String,
    /// Normal pointing at the viewer.
    pub normal: [f64; 3],
    /// Up direction on screen.
    pub up: [f64; 3],
    /// The plane or face it was made from, kept to follow model changes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plane: Option<Ref>,
}

/// Front, top, right and isometric, in the model's axes (Y up).
pub fn standard_views() -> Vec<AnnotationView> {
    let s = 1.0 / 3f64.sqrt();
    let iso_up = {
        // Up is the world Y projected into the isometric view plane.
        let n = [s, s, s];
        let y = [0.0, 1.0, 0.0];
        let d = n[1];
        let u = [y[0] - d * n[0], y[1] - d * n[1], y[2] - d * n[2]];
        let l = (u[0] * u[0] + u[1] * u[1] + u[2] * u[2]).sqrt();
        [u[0] / l, u[1] / l, u[2] / l]
    };
    vec![
        AnnotationView {
            id: 1,
            name: "Front".into(),
            normal: [0.0, 0.0, 1.0],
            up: [0.0, 1.0, 0.0],
            plane: None,
        },
        AnnotationView {
            id: 2,
            name: "Top".into(),
            normal: [0.0, 1.0, 0.0],
            up: [0.0, 0.0, -1.0],
            plane: None,
        },
        AnnotationView {
            id: 3,
            name: "Right".into(),
            normal: [1.0, 0.0, 0.0],
            up: [0.0, 1.0, 0.0],
            plane: None,
        },
        AnnotationView {
            id: 4,
            name: "Isometric".into(),
            normal: [s, s, s],
            up: iso_up,
            plane: None,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_skip_standard_views_and_names_count_up() {
        let mut p = Pmi::default();
        assert_eq!(p.take_id(), STANDARD_VIEWS + 1);
        let kind = PmiFeatureKind::Hole {
            form: HoleForm::Simple,
            through: true,
            thread: None,
        };
        p.features.push(PmiFeature {
            id: 5,
            name: p.next_name(&kind),
            kind: kind.clone(),
            faces: vec![],
            members: vec![],
            pattern: None,
            manual: false,
        });
        assert_eq!(p.features[0].name, "Hole1");
        assert_eq!(p.next_name(&kind), "Hole2");
        assert_eq!(p.take_id(), 6);
        p.validate().unwrap();
    }

    #[test]
    fn rejects_dangling_feature_ids() {
        let p = Pmi {
            annotations: vec![Annotation3d {
                id: 9,
                view: None,
                at: None,
                hidden: false,
                flipped: false,
                kind: AnnotationKind3d::Size {
                    feature: 7,
                    tolerance: Tolerance::None,
                    size: String::new(),
                },
            }],
            ..Default::default()
        };
        assert!(p.validate().unwrap_err().contains("unknown feature 7"));
    }

    #[test]
    fn round_trips_through_json() {
        let a = Annotation3d {
            id: 6,
            view: Some(1),
            at: Some([1.0, 2.0, 3.0]),
            hidden: false,
            flipped: false,
            kind: AnnotationKind3d::Datum {
                label: "A".into(),
                target: Target::Topology {
                    reference: Ref::Face {
                        name: "2.end".into(),
                    },
                },
            },
        };
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["type"], "datum");
        assert_eq!(serde_json::from_value::<Annotation3d>(v).unwrap(), a);
    }
}
