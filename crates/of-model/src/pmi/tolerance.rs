//! Dimension tolerances, shared by 3D annotations and drawings.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FitDisplay {
    /// `⌀20 H7/g6`.
    #[default]
    Classes,
    /// `⌀20 H7/g6` with the limit deviations.
    ClassesWithTolerance,
    /// Only the limit deviations.
    ToleranceOnly,
}

/// Tolerance of a dimension; values in mm (or degrees for angles).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum Tolerance {
    #[default]
    None,
    /// Theoretically exact: the value in a box.
    Basic,
    /// `+plus` over `-minus` beside the value.
    Bilateral { plus: f64, minus: f64 },
    /// Upper and lower limits instead of the value.
    Limit { plus: f64, minus: f64 },
    /// `±value`.
    Symmetric { value: f64 },
    /// `MIN` after the value.
    Min,
    /// `MAX` after the value.
    Max,
    /// ISO 286 classes; a hole class, a shaft class or both.
    Fit {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hole: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shaft: Option<String>,
        #[serde(default)]
        display: FitDisplay,
    },
    /// Covered by the general tolerance table.
    General,
}
