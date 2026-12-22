//! Materials for mass properties.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Material {
    pub name: String,
    /// kg/m³.
    #[schemars(extend("exclusiveMinimum" = 0))]
    pub density: f64,
    #[serde(default, skip_serializing_if = "Properties::is_empty")]
    pub properties: Properties,
    /// Library appearance shown on faces with no appearance of their own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<String>,
    /// Crosshatch pattern in drawing sections (`general`, `steel`, `bronze`,
    /// `aluminium`, `plastic`, `insulation`, `solid`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hatch: Option<String>,
    /// Library category, such as `Steel` or `Plastics`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
}

/// Physical and strength properties. Moduli and strengths in MPa, thermal
/// expansion per kelvin, conductivity W/(m·K), specific heat J/(kg·K).
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Properties {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elastic_modulus: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poisson_ratio: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shear_modulus: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thermal_expansion: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thermal_conductivity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub specific_heat: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tensile_strength: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub yield_strength: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compressive_strength: Option<f64>,
}

impl Properties {
    pub fn is_empty(&self) -> bool {
        self == &Properties::default()
    }

    pub fn validate(&self) -> Result<(), String> {
        let positive = [
            ("elastic modulus", self.elastic_modulus),
            ("shear modulus", self.shear_modulus),
            ("thermal conductivity", self.thermal_conductivity),
            ("specific heat", self.specific_heat),
            ("tensile strength", self.tensile_strength),
            ("yield strength", self.yield_strength),
            ("compressive strength", self.compressive_strength),
        ];
        for (name, v) in positive {
            if v.is_some_and(|v| v <= 0.0 || !v.is_finite()) {
                return Err(format!("{name} must be positive"));
            }
        }
        if self
            .poisson_ratio
            .is_some_and(|v| !(-1.0..0.5).contains(&v))
        {
            return Err("Poisson's ratio must be between -1 and 0.5".into());
        }
        Ok(())
    }
}

impl Material {
    pub fn validate(&self) -> Result<(), String> {
        if !(self.density > 0.0 && self.density.is_finite()) {
            return Err(format!("{}: density must be positive", self.name));
        }
        self.properties
            .validate()
            .map_err(|e| format!("{}: {e}", self.name))
    }
}

/// Built-in materials: (name, density in kg/m³).
pub const LIBRARY: &[(&str, f64)] = &[
    ("Plain Carbon Steel", 7800.0),
    ("Stainless Steel 304", 8000.0),
    ("Aluminum 6061", 2700.0),
    ("Aluminum 7075", 2810.0),
    ("Brass", 8500.0),
    ("Copper", 8960.0),
    ("Titanium Ti-6Al-4V", 4430.0),
    ("Cast Iron", 7200.0),
    ("ABS", 1040.0),
    ("PLA", 1240.0),
    ("PETG", 1270.0),
    ("Nylon 6/6", 1140.0),
    ("Acetal (POM)", 1410.0),
    ("Polycarbonate", 1200.0),
    ("Acrylic (PMMA)", 1180.0),
    ("HDPE", 950.0),
    ("Oak", 750.0),
    ("Pine", 500.0),
];

/// Typical published values for the built-in materials, in [`LIBRARY`]
/// order: E, ν, G, α, k, cp, tensile, yield, compressive, then the category,
/// linked appearance and hatch. Sources: ASM handbook data for AISI 1020,
/// 304, 6061-T6, 7075-T6, C36000, C11000, Ti-6Al-4V and class 30 grey iron;
/// manufacturer data sheets for the plastics; the USDA Wood Handbook
/// (FPL-GTR-282) for red oak and eastern white pine along the grain.
type Row = ([Option<f64>; 9], &'static str, &'static str, &'static str);
const PROPERTIES: [Row; 18] = [
    (
        [
            Some(200e3),
            Some(0.29),
            Some(80e3),
            Some(11.7e-6),
            Some(51.9),
            Some(486.0),
            Some(420.0),
            Some(350.0),
            None,
        ],
        "Steel",
        "Satin Steel",
        "steel",
    ),
    (
        [
            Some(193e3),
            Some(0.29),
            Some(77e3),
            Some(17.3e-6),
            Some(16.2),
            Some(500.0),
            Some(505.0),
            Some(215.0),
            None,
        ],
        "Steel",
        "Satin Steel",
        "steel",
    ),
    (
        [
            Some(68.9e3),
            Some(0.33),
            Some(26e3),
            Some(23.6e-6),
            Some(167.0),
            Some(896.0),
            Some(310.0),
            Some(276.0),
            None,
        ],
        "Aluminum Alloys",
        "Satin Aluminum",
        "aluminium",
    ),
    (
        [
            Some(71.7e3),
            Some(0.33),
            Some(26.9e3),
            Some(23.6e-6),
            Some(130.0),
            Some(960.0),
            Some(572.0),
            Some(503.0),
            None,
        ],
        "Aluminum Alloys",
        "Satin Aluminum",
        "aluminium",
    ),
    (
        [
            Some(97e3),
            Some(0.31),
            Some(37e3),
            Some(20.5e-6),
            Some(115.0),
            Some(380.0),
            Some(385.0),
            Some(310.0),
            None,
        ],
        "Copper Alloys",
        "Polished Brass",
        "bronze",
    ),
    (
        [
            Some(115e3),
            Some(0.31),
            Some(44e3),
            Some(17e-6),
            Some(388.0),
            Some(385.0),
            Some(220.0),
            Some(69.0),
            None,
        ],
        "Copper Alloys",
        "Polished Copper",
        "bronze",
    ),
    (
        [
            Some(113.8e3),
            Some(0.342),
            Some(44e3),
            Some(8.6e-6),
            Some(6.7),
            Some(526.0),
            Some(950.0),
            Some(880.0),
            None,
        ],
        "Titanium Alloys",
        "Titanium",
        "general",
    ),
    (
        [
            Some(100e3),
            Some(0.26),
            Some(40e3),
            Some(10.8e-6),
            Some(46.0),
            Some(490.0),
            Some(214.0),
            None,
            Some(752.0),
        ],
        "Iron",
        "Cast Iron",
        "general",
    ),
    (
        [
            Some(2.0e3),
            Some(0.39),
            None,
            Some(90e-6),
            Some(0.17),
            Some(1400.0),
            Some(40.0),
            Some(40.0),
            None,
        ],
        "Plastics",
        "Grey ABS",
        "plastic",
    ),
    (
        [
            Some(3.5e3),
            Some(0.36),
            None,
            Some(68e-6),
            Some(0.13),
            Some(1800.0),
            Some(50.0),
            None,
            None,
        ],
        "Plastics",
        "3D Printed PLA",
        "plastic",
    ),
    (
        [
            Some(2.0e3),
            Some(0.38),
            None,
            Some(68e-6),
            Some(0.19),
            Some(1200.0),
            Some(50.0),
            Some(48.0),
            None,
        ],
        "Plastics",
        "Translucent Plastic",
        "plastic",
    ),
    (
        [
            Some(2.8e3),
            Some(0.39),
            None,
            Some(80e-6),
            Some(0.25),
            Some(1700.0),
            Some(82.0),
            Some(70.0),
            None,
        ],
        "Plastics",
        "Natural Nylon",
        "plastic",
    ),
    (
        [
            Some(2.8e3),
            Some(0.35),
            None,
            Some(110e-6),
            Some(0.31),
            Some(1460.0),
            Some(69.0),
            Some(65.0),
            None,
        ],
        "Plastics",
        "Acetal",
        "plastic",
    ),
    (
        [
            Some(2.38e3),
            Some(0.37),
            None,
            Some(68e-6),
            Some(0.2),
            Some(1250.0),
            Some(65.0),
            Some(62.0),
            None,
        ],
        "Plastics",
        "Polycarbonate",
        "insulation",
    ),
    (
        [
            Some(3.0e3),
            Some(0.37),
            None,
            Some(70e-6),
            Some(0.19),
            Some(1470.0),
            Some(70.0),
            None,
            None,
        ],
        "Plastics",
        "Clear Acrylic",
        "insulation",
    ),
    (
        [
            Some(1.07e3),
            Some(0.46),
            None,
            Some(120e-6),
            Some(0.48),
            Some(1900.0),
            Some(26.0),
            Some(26.0),
            None,
        ],
        "Plastics",
        "Matte White Plastic",
        "plastic",
    ),
    (
        [
            Some(12.5e3),
            None,
            None,
            Some(5e-6),
            Some(0.17),
            Some(2000.0),
            None,
            None,
            Some(46.0),
        ],
        "Woods",
        "Oak",
        "general",
    ),
    (
        [
            Some(8.5e3),
            None,
            None,
            Some(5e-6),
            Some(0.12),
            Some(2300.0),
            None,
            None,
            Some(33.0),
        ],
        "Woods",
        "Pine",
        "general",
    ),
];

fn library_material(i: usize) -> Material {
    let (name, density) = LIBRARY[i];
    let (p, category, appearance, hatch) = PROPERTIES[i];
    Material {
        name: name.into(),
        density,
        properties: Properties {
            elastic_modulus: p[0],
            poisson_ratio: p[1],
            shear_modulus: p[2],
            thermal_expansion: p[3],
            thermal_conductivity: p[4],
            specific_heat: p[5],
            tensile_strength: p[6],
            yield_strength: p[7],
            compressive_strength: p[8],
        },
        appearance: Some(appearance.into()),
        hatch: Some(hatch.into()),
        category: Some(category.into()),
    }
}

/// Every built-in material with its properties.
pub fn library() -> Vec<Material> {
    (0..LIBRARY.len()).map(library_material).collect()
}

pub fn by_name(name: &str) -> Option<Material> {
    LIBRARY
        .iter()
        .position(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(library_material)
}

/// A custom material library file (`.ofmat`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct LibraryFile {
    pub format: String,
    pub version: u32,
    pub name: String,
    pub materials: Vec<Material>,
}

pub const LIBRARY_FORMAT: &str = "openforge-materials";

impl LibraryFile {
    pub fn new(name: &str, materials: Vec<Material>) -> LibraryFile {
        LibraryFile {
            format: LIBRARY_FORMAT.into(),
            version: 1,
            name: name.into(),
            materials,
        }
    }

    pub fn parse(text: &str) -> Result<LibraryFile, String> {
        let f: LibraryFile =
            serde_json::from_str(text).map_err(|e| format!("not a material library: {e}"))?;
        if f.format != LIBRARY_FORMAT {
            return Err("not an OpenForge material library".into());
        }
        if f.version > 1 {
            return Err(format!(
                "this library was saved by a newer OpenForge (version {})",
                f.version
            ));
        }
        let mut names = std::collections::BTreeSet::new();
        for m in &f.materials {
            m.validate()?;
            if !names.insert(m.name.to_ascii_lowercase()) {
                return Err(format!("{} appears twice in the library", m.name));
            }
        }
        Ok(f)
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).expect("libraries always serialize")
    }
}

/// Density used when no material is set (water), in kg/m³.
pub const DEFAULT_DENSITY: f64 = 1000.0;

/// Sheet metal defaults of a library material: K-factor and inside bend
/// radius as a multiple of thickness. Typical press brake values for air
/// bending; None for materials that are not formed as sheet.
pub fn sheet_metal_defaults(name: &str) -> Option<(f64, f64)> {
    let n = name.to_ascii_lowercase();
    Some(match n.as_str() {
        "plain carbon steel" => (0.44, 1.0),
        "stainless steel 304" => (0.45, 1.5),
        "aluminum 6061" => (0.43, 1.5),
        "aluminum 7075" => (0.45, 3.0),
        "brass" => (0.42, 1.0),
        "copper" => (0.42, 1.0),
        "titanium ti-6al-4v" => (0.45, 2.5),
        _ => return None,
    })
}

/// Typical linear mould shrinkage of a library plastic, as a fraction (the
/// middle of the usual range on published data sheets). Mould cavities are
/// scaled by `1 + shrinkage`.
pub fn shrinkage(name: &str) -> Option<f64> {
    let n = name.to_ascii_lowercase();
    Some(match n.as_str() {
        "abs" => 0.005,
        "pla" => 0.004,
        "petg" => 0.004,
        "nylon 6/6" => 0.015,
        "acetal (pom)" => 0.02,
        "polycarbonate" => 0.006,
        "acrylic (pmma)" => 0.005,
        "hdpe" => 0.025,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_materials_are_valid_and_linked() {
        let lib = library();
        assert_eq!(lib.len(), LIBRARY.len());
        for m in &lib {
            m.validate().unwrap();
            let look = m.appearance.as_deref().unwrap();
            assert!(crate::appearance::by_name(look).is_some(), "{look}");
        }
        let steel = by_name("plain carbon steel").unwrap();
        assert_eq!(steel.properties.elastic_modulus, Some(200e3));
        assert_eq!(steel.hatch.as_deref(), Some("steel"));
    }

    #[test]
    fn library_files_round_trip_and_reject_duplicates() {
        let mut m = by_name("ABS").unwrap();
        m.name = "My ABS".into();
        let f = LibraryFile::new("Shop", vec![m.clone()]);
        assert_eq!(LibraryFile::parse(&f.to_json()).unwrap(), f);
        let twice = LibraryFile::new("Shop", vec![m.clone(), m]);
        assert!(
            LibraryFile::parse(&twice.to_json())
                .unwrap_err()
                .contains("twice")
        );
        assert!(LibraryFile::parse("{}").is_err());
    }
}
