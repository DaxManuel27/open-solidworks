//! General tolerances (ISO 2768-1 and block tolerances) and the bands any
//! tolerance allows, for auto schemes and stack-ups.

use super::model::{GeneralTolerance, Iso2768Class};
use super::tolerance::Tolerance;

/// Upper bounds (mm) of the ISO 2768-1 linear size ranges, from 0.5 mm.
const LINEAR_RANGES: [f64; 8] = [3.0, 6.0, 30.0, 120.0, 400.0, 1000.0, 2000.0, 4000.0];

/// ± limits per class (f, m, c, v); NaN where the standard gives none.
const LINEAR: [[f64; 8]; 4] = [
    [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, f64::NAN],
    [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2.0],
    [0.2, 0.3, 0.5, 0.8, 1.2, 2.0, 3.0, 4.0],
    [f64::NAN, 0.5, 1.0, 1.5, 2.5, 4.0, 6.0, 8.0],
];

/// Upper bounds (mm) of the angular ranges by the shorter leg.
const ANGULAR_RANGES: [f64; 5] = [10.0, 50.0, 120.0, 400.0, f64::INFINITY];

/// ± degrees per class (f and m share a row).
const ANGULAR: [[f64; 5]; 3] = [
    [1.0, 0.5, 1.0 / 3.0, 1.0 / 6.0, 1.0 / 12.0],
    [1.5, 1.0, 0.5, 0.25, 1.0 / 6.0],
    [3.0, 2.0, 1.0, 0.5, 1.0 / 3.0],
];

fn class_row(c: Iso2768Class) -> usize {
    match c {
        Iso2768Class::Fine => 0,
        Iso2768Class::Medium => 1,
        Iso2768Class::Coarse => 2,
        Iso2768Class::VeryCoarse => 3,
    }
}

/// The ± general tolerance on a linear size, mm.
pub fn linear(general: &GeneralTolerance, size: f64) -> f64 {
    match general {
        GeneralTolerance::Iso2768 { class } => {
            let row = &LINEAR[class_row(*class)];
            let i = LINEAR_RANGES
                .iter()
                .position(|hi| size.abs() <= *hi)
                .unwrap_or(LINEAR_RANGES.len() - 1);
            // Sizes the class doesn't cover take the nearest value it has.
            let v = row[i];
            if v.is_nan() {
                row.iter().copied().find(|x| !x.is_nan()).unwrap_or(0.1)
            } else {
                v
            }
        }
        GeneralTolerance::Block { linear, .. } => {
            linear.iter().map(|(_, t)| *t).next().unwrap_or(0.1)
        }
    }
}

/// The ± general tolerance on an angle, radians, by its shorter leg (mm).
pub fn angular(general: &GeneralTolerance, leg: f64) -> f64 {
    let deg = match general {
        GeneralTolerance::Iso2768 { class } => {
            let row = match class {
                Iso2768Class::Fine | Iso2768Class::Medium => &ANGULAR[0],
                Iso2768Class::Coarse => &ANGULAR[1],
                Iso2768Class::VeryCoarse => &ANGULAR[2],
            };
            let i = ANGULAR_RANGES
                .iter()
                .position(|hi| leg <= *hi)
                .unwrap_or(ANGULAR_RANGES.len() - 1);
            row[i]
        }
        GeneralTolerance::Block { angular, .. } => *angular,
    };
    deg.to_radians()
}

/// The band a tolerance allows on `nominal`: (mean shift, half width).
/// `None` when it sets no band (basic, MIN, MAX, none).
pub fn band(t: &Tolerance, nominal: f64, general: &GeneralTolerance) -> Option<(f64, f64)> {
    match t {
        Tolerance::Symmetric { value } => Some((0.0, value.abs())),
        Tolerance::Bilateral { plus, minus } | Tolerance::Limit { plus, minus } => {
            let (p, m) = (*plus, -minus.abs());
            Some(((p + m) / 2.0, (p - m) / 2.0))
        }
        Tolerance::Fit { hole, shaft, .. } => {
            let class = hole.as_ref().or(shaft.as_ref())?;
            let (hi, lo) = super::fits::deviations(class, nominal).ok()?;
            Some(((hi + lo) / 2.0, (hi - lo) / 2.0))
        }
        Tolerance::General => Some((0.0, linear(general, nominal))),
        Tolerance::None | Tolerance::Basic | Tolerance::Min | Tolerance::Max => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_2768_tables() {
        let m = GeneralTolerance::Iso2768 {
            class: Iso2768Class::Medium,
        };
        assert_eq!(linear(&m, 25.0), 0.2);
        assert_eq!(linear(&m, 150.0), 0.5);
        let f = GeneralTolerance::Iso2768 {
            class: Iso2768Class::Fine,
        };
        assert_eq!(linear(&f, 2.0), 0.05);
        let v = GeneralTolerance::Iso2768 {
            class: Iso2768Class::VeryCoarse,
        };
        // Class v has no value below 3 mm; the nearest one applies.
        assert_eq!(linear(&v, 2.0), 0.5);
        assert!((angular(&m, 30.0).to_degrees() - 0.5).abs() < 1e-12);
    }

    #[test]
    fn bands() {
        let g = GeneralTolerance::default();
        assert_eq!(
            band(&Tolerance::Symmetric { value: 0.1 }, 10.0, &g),
            Some((0.0, 0.1))
        );
        let (mean, half) = band(
            &Tolerance::Bilateral {
                plus: 0.2,
                minus: 0.1,
            },
            10.0,
            &g,
        )
        .unwrap();
        assert!((mean - 0.05).abs() < 1e-12 && (half - 0.15).abs() < 1e-12);
        // H7 at 10 mm: 0 to +0.015.
        let (mean, half) = band(
            &Tolerance::Fit {
                hole: Some("H7".into()),
                shaft: None,
                display: Default::default(),
            },
            10.0,
            &g,
        )
        .unwrap();
        assert!(
            (mean - 0.0075).abs() < 1e-9 && (half - 0.0075).abs() < 1e-9,
            "{mean} {half}"
        );
        assert!(band(&Tolerance::Basic, 10.0, &g).is_none());
    }
}
