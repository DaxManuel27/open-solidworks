//! Drafting symbols shared by 3D annotations and drawings: geometric
//! tolerance frames (ISO 1101 / ASME Y14.5), weld symbols (ISO 2553 /
//! AWS A2.4), surface texture (ISO 1302) and datum targets.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Geometric characteristics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Characteristic {
    Straightness,
    Flatness,
    Circularity,
    Cylindricity,
    LineProfile,
    SurfaceProfile,
    Angularity,
    Perpendicularity,
    Parallelism,
    Position,
    Concentricity,
    Symmetry,
    CircularRunout,
    TotalRunout,
}

impl Characteristic {
    pub fn symbol(&self) -> char {
        use Characteristic::*;
        match self {
            Straightness => '⏤',
            Flatness => '⏥',
            Circularity => '○',
            Cylindricity => '⌭',
            LineProfile => '⌒',
            SurfaceProfile => '⌓',
            Angularity => '∠',
            Perpendicularity => '⟂',
            Parallelism => '∥',
            Position => '⌖',
            Concentricity => '◎',
            Symmetry => '⌯',
            CircularRunout => '↗',
            TotalRunout => '⌰',
        }
    }
}

/// Material condition and other modifiers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Modifier {
    /// Maximum material condition Ⓜ.
    Mmc,
    /// Least material condition Ⓛ.
    Lmc,
    /// Projected tolerance zone Ⓟ.
    Projected,
    /// Free state Ⓕ.
    FreeState,
    /// Tangent plane Ⓣ.
    TangentPlane,
    /// Regardless of feature size Ⓢ.
    Rfs,
    /// Unequally disposed profile Ⓤ.
    Unequal,
}

impl Modifier {
    pub fn symbol(&self) -> char {
        match self {
            Modifier::Mmc => 'Ⓜ',
            Modifier::Lmc => 'Ⓛ',
            Modifier::Projected => 'Ⓟ',
            Modifier::FreeState => 'Ⓕ',
            Modifier::TangentPlane => 'Ⓣ',
            Modifier::Rfs => 'Ⓢ',
            Modifier::Unequal => 'Ⓤ',
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DatumRef {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modifier: Option<Modifier>,
}

/// One row of a feature control frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct GtolRow {
    pub characteristic: Characteristic,
    /// Tolerance value text, e.g. `0.05`.
    pub tolerance: String,
    /// Cylindrical zone: `⌀` before the value.
    #[serde(default)]
    pub diameter: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modifiers: Vec<Modifier>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub datums: Vec<DatumRef>,
}

/// Weld symbols on one side of the reference line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WeldSymbol {
    Fillet,
    Square,
    V,
    Bevel,
    U,
    J,
    FlareV,
    FlareBevel,
    Plug,
    Spot,
    Seam,
    Backing,
    Surfacing,
    Edge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Contour {
    #[default]
    None,
    Flat,
    Convex,
    Concave,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct WeldSide {
    pub symbol: WeldSymbol,
    /// Size (or throat) before the symbol, e.g. `a5` or `6`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub size: String,
    /// Length and pitch after it, e.g. `50-100`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub length: String,
    #[serde(default)]
    pub contour: Contour,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FinishProcess {
    /// Any process allowed (basic symbol).
    #[default]
    Any,
    /// Material removal required (bar across).
    Removal,
    /// Material removal prohibited (circle).
    NoRemoval,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    #[default]
    Point,
    Line,
    /// A hatched circular area of the given size.
    Area,
}
