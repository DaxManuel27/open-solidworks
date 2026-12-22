//! Sensors: values watched after every rebuild, with limits that raise an
//! alert, and mass property overrides for parts modelled as simple shapes.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{BodyId, Ref};

/// A mass property a sensor watches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MassQuantity {
    /// kg.
    Mass,
    /// mm³.
    Volume,
    /// mm².
    SurfaceArea,
    /// Centre of mass coordinates, mm.
    CenterX,
    CenterY,
    CenterZ,
}

/// A measured quantity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MeasureQuantity {
    /// Minimum distance between the two entities, mm.
    Distance,
    /// Angle between them, radians.
    Angle,
    /// Length of an edge, mm.
    Length,
    /// Area of a face, mm².
    Area,
    /// Radius of a circular edge or cylindrical face, mm.
    Radius,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum SensorKind {
    MassProperty {
        quantity: MassQuantity,
        /// Bodies included; all solids when empty.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        bodies: Vec<BodyId>,
    },
    Measurement {
        quantity: MeasureQuantity,
        a: Ref,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        b: Option<Ref>,
    },
    /// A model dimension by parameter key, such as `f2.end1.depth`.
    Dimension { key: String },
    /// Interference volume between assembly components (assemblies only).
    Interference {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        components: Vec<u32>,
    },
}

/// When a sensor alerts.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum SensorLimit {
    GreaterThan { value: f64 },
    LessThan { value: f64 },
    Within { min: f64, max: f64 },
    Outside { min: f64, max: f64 },
}

impl SensorLimit {
    /// Whether `v` breaks the limit (raises the alert).
    pub fn alerts(&self, v: f64) -> bool {
        match *self {
            SensorLimit::GreaterThan { value } => v > value,
            SensorLimit::LessThan { value } => v < value,
            SensorLimit::Within { min, max } => (min..=max).contains(&v),
            SensorLimit::Outside { min, max } => !(min..=max).contains(&v),
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        match *self {
            SensorLimit::Within { min, max } | SensorLimit::Outside { min, max } if max < min => {
                Err("the limit's max is below its min".into())
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Sensor {
    pub id: u32,
    pub name: String,
    #[serde(flatten)]
    pub kind: SensorKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<SensorLimit>,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

/// A sensor's reading after a rebuild.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reading {
    pub id: u32,
    pub value: Option<f64>,
    pub alert: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Typed-in mass properties that replace the computed ones in this part and
/// every assembly using it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct MassOverride {
    /// kg.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass: Option<f64>,
    /// Centre of mass, mm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center: Option<[f64; 3]>,
    /// Inertia tensor about the centre of mass, kg·mm².
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inertia: Option<[[f64; 3]; 3]>,
}

impl MassOverride {
    pub fn validate(&self) -> Result<(), String> {
        if self.mass.is_some_and(|m| m <= 0.0 || !m.is_finite()) {
            return Err("override mass must be positive".into());
        }
        if let Some(i) = self.inertia {
            for (r, row) in i.iter().enumerate() {
                for (c, v) in row.iter().enumerate() {
                    if (v - i[c][r]).abs() > 1e-9 * v.abs().max(1.0) {
                        return Err("the inertia tensor must be symmetric".into());
                    }
                }
                if row[r] < 0.0 {
                    return Err("moments of inertia can't be negative".into());
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_alert() {
        assert!(SensorLimit::GreaterThan { value: 0.5 }.alerts(0.6));
        assert!(!SensorLimit::LessThan { value: 0.5 }.alerts(0.6));
        assert!(SensorLimit::Within { min: 1.0, max: 2.0 }.alerts(1.5));
        assert!(SensorLimit::Outside { min: 1.0, max: 2.0 }.alerts(3.0));
        assert!(
            SensorLimit::Within { min: 2.0, max: 1.0 }
                .validate()
                .is_err()
        );
    }

    #[test]
    fn override_checks() {
        let mut o = MassOverride {
            mass: Some(1.0),
            ..Default::default()
        };
        o.validate().unwrap();
        o.inertia = Some([[1.0, 2.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]);
        assert!(o.validate().unwrap_err().contains("symmetric"));
    }
}
