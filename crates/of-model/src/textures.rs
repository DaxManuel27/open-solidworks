//! The built-in textures, drawn in code: colour, normal and height maps that
//! tile without seams. Every client gets these pixels from the core, so the
//! viewport, renders and exports show the same ones.

use std::collections::HashMap;
use std::f64::consts::PI;
use std::sync::{Arc, Mutex, OnceLock};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Pixels along each side of a built-in texture.
pub const SIZE: u32 = 512;

/// The built-in texture names, for [`crate::appearance::TextureRef::Builtin`].
pub const BUILTIN: &[&str] = &[
    "brushed",
    "noise",
    "knurl",
    "diamond_plate",
    "hammered",
    "perforated",
    "wood_oak",
    "wood_walnut",
    "wood_pine",
    "wood_ply",
    "granite",
    "marble",
    "concrete",
    "carbon_fiber",
    "checker",
    "grid",
];

/// Which of a built-in texture's images to draw.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextureMap {
    /// sRGB colour, for an appearance's `texture` and for decals.
    #[default]
    Color,
    /// Tangent-space normals, linear, +Y up the image (as in glTF), for
    /// `normal_map`.
    Normal,
    /// Height, linear grey, for `bump_map`.
    Bump,
}

/// A repeatable pseudo-random number in 0–1 for a lattice point.
fn hash(x: i64, y: i64, seed: u64) -> f64 {
    let mut h = (x as u64)
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .wrapping_add((y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F))
        .wrapping_add(seed.wrapping_mul(0x1656_67B1_9E37_79F9));
    h = (h ^ (h >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    (h >> 40) as f64 / (1u64 << 24) as f64
}

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

fn blend(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [0, 1, 2].map(|i| mix(a[i], b[i], t))
}

fn smooth(lo: f64, hi: f64, x: f64) -> f64 {
    let t = ((x - lo) / (hi - lo)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Up and down between 0 and 1, once per unit.
fn triangle(x: f64) -> f64 {
    1.0 - (2.0 * x.rem_euclid(1.0) - 1.0).abs()
}

/// Smooth noise in 0–1 with `nu` × `nv` cells per tile.
fn noise(u: f64, v: f64, nu: i64, nv: i64, seed: u64) -> f64 {
    let (x, y) = (u * nu as f64, v * nv as f64);
    let (i, j) = (x.floor(), y.floor());
    let ease = |t: f64| t * t * (3.0 - 2.0 * t);
    let (fx, fy) = (ease(x - i), ease(y - j));
    let (i, j) = (i as i64, j as i64);
    let at = |a: i64, b: i64| hash((i + a).rem_euclid(nu), (j + b).rem_euclid(nv), seed);
    mix(mix(at(0, 0), at(1, 0), fx), mix(at(0, 1), at(1, 1), fx), fy)
}

/// Four octaves of noise from `n` cells per tile, in 0–1.
fn clouds(u: f64, v: f64, n: i64, seed: u64) -> f64 {
    let mut sum = 0.0;
    let (mut amplitude, mut cells) = (8.0 / 15.0, n);
    for k in 0..4 {
        sum += amplitude * noise(u, v, cells, cells, seed + k);
        amplitude *= 0.5;
        cells *= 2;
    }
    sum
}

/// Scattered cells, `n` × `n` per tile: the distance to the nearest centre in
/// cell widths, and that cell's own random number.
fn cells(u: f64, v: f64, n: i64, seed: u64) -> (f64, f64) {
    let (x, y) = (u * n as f64, v * n as f64);
    let (i, j) = (x.floor() as i64, y.floor() as i64);
    let mut best = (f64::MAX, 0.0);
    for a in i - 1..=i + 1 {
        for b in j - 1..=j + 1 {
            let (ca, cb) = (a.rem_euclid(n), b.rem_euclid(n));
            let cx = a as f64 + hash(ca, cb, seed);
            let cy = b as f64 + hash(ca, cb, seed + 1);
            let d = (x - cx).hypot(y - cy);
            if d < best.0 {
                best = (d, hash(ca, cb, seed + 2));
            }
        }
    }
    best
}

/// Growth rings along `u`, wavering with the noise.
fn wood(u: f64, v: f64, light: [f64; 3], dark: [f64; 3], rings: f64, waver: f64) -> [f64; 3] {
    let drift = clouds(u, v, 2, 11) - 0.5;
    let ring = (v * rings + drift * waver).rem_euclid(1.0);
    // Slow pale growth, then a thin dark line.
    let line = ring.powi(3) * (1.0 - smooth(0.92, 1.0, ring));
    let fibre = noise(u, v, 8, 256, 21) - 0.5;
    let shade = (0.12 + 0.75 * line + 0.3 * fibre + 0.25 * drift).clamp(0.0, 1.0);
    blend(light, dark, shade)
}

/// Height (0–1) and colour of a built-in texture at a point of its tile.
fn point(name: &str, u: f64, v: f64) -> Option<(f64, [f64; 3])> {
    let flat = 0.5;
    let grey = |g: f64| [g; 3];
    Some(match name {
        "brushed" => {
            let h = 0.5 * noise(u, v, 3, 256, 1)
                + 0.3 * noise(u, v, 8, 200, 2)
                + 0.2 * noise(u, v, 2, 64, 3);
            (h, grey(0.72 + 0.26 * h))
        }
        "noise" => {
            let h = 0.5 * noise(u, v, 64, 64, 4) + 0.5 * noise(u, v, 128, 128, 5);
            (h, grey(0.75 + 0.22 * h))
        }
        "knurl" => {
            let h = triangle(2.0 * (u + v)).min(triangle(2.0 * (u - v)));
            (h, grey(0.45 + 0.5 * h))
        }
        "diamond_plate" => {
            let (x, y) = (u * 2.0, v * 2.0);
            let (i, j) = (x.floor(), y.floor());
            let (dx, dy) = (x - i - 0.5, y - j - 0.5);
            let turn = if (i + j).rem_euclid(2.0) < 1.0 {
                1.0
            } else {
                -1.0
            };
            let along = (dx + turn * dy) / 2f64.sqrt();
            let across = (dy - turn * dx) / 2f64.sqrt();
            let h = 1.0 - smooth(0.6, 1.0, (along / 0.52).hypot(across / 0.15));
            (h, grey(0.72 + 0.23 * h))
        }
        "hammered" => {
            let (d, _) = cells(u, v, 6, 31);
            let h = (d * d).min(1.0);
            (h, grey(0.75 + 0.2 * h))
        }
        "perforated" => {
            let (x, y) = (triangle(u * 4.0) - 1.0, triangle(v * 4.0) - 1.0);
            let solid = smooth(0.54, 0.6, x.hypot(y));
            (solid, grey(mix(0.02, 0.85, solid)))
        }
        "wood_oak" => (
            0.7 + 0.3 * noise(u, v, 8, 256, 21),
            wood(u, v, [0.80, 0.64, 0.43], [0.50, 0.34, 0.19], 9.0, 1.2),
        ),
        "wood_walnut" => (
            0.7 + 0.3 * noise(u, v, 8, 256, 21),
            wood(u, v, [0.47, 0.32, 0.22], [0.20, 0.12, 0.08], 7.0, 1.5),
        ),
        "wood_pine" => (
            0.7 + 0.3 * noise(u, v, 8, 256, 21),
            wood(u, v, [0.93, 0.79, 0.57], [0.74, 0.52, 0.29], 6.0, 0.9),
        ),
        "wood_ply" => (
            0.7 + 0.3 * noise(u, v, 8, 256, 21),
            wood(u, v, [0.87, 0.73, 0.53], [0.68, 0.51, 0.33], 4.0, 2.0),
        ),
        "granite" => {
            let (_, large) = cells(u, v, 40, 41);
            let (_, small) = cells(u, v, 96, 44);
            let grain = 0.55 * large + 0.45 * small;
            let mut c = blend([0.30, 0.29, 0.30], [0.86, 0.83, 0.80], grain);
            if small < 0.12 {
                c = [0.09, 0.09, 0.10];
            } else if large > 0.85 {
                c = [0.78, 0.60, 0.53];
            }
            (flat, c)
        }
        "marble" => {
            let bend = clouds(u, v, 3, 51) - 0.5;
            let vein = |turns: f64, waver: f64, width: f64| {
                let s = (PI * (turns * (u + v) + waver * bend)).sin().abs();
                1.0 - smooth(0.0, width, s)
            };
            let t = 0.75 * vein(2.0, 3.0, 0.16) + 0.3 * vein(5.0, 5.0, 0.3);
            let base = blend([0.95, 0.95, 0.94], [0.84, 0.85, 0.87], clouds(u, v, 4, 55));
            (flat, blend(base, [0.45, 0.47, 0.50], t.min(1.0)))
        }
        "concrete" => {
            let (d, r) = cells(u, v, 24, 61);
            let pore = if r > 0.75 {
                1.0 - smooth(0.08, 0.2, d)
            } else {
                0.0
            };
            let sand = noise(u, v, 128, 128, 64);
            let stain = clouds(u, v, 3, 65);
            let h = (0.6 + 0.3 * sand - 0.6 * pore).clamp(0.0, 1.0);
            let g = 0.52 + 0.16 * stain + 0.07 * sand - 0.22 * pore;
            (h, [g, g, g * 0.97])
        }
        "carbon_fiber" => {
            // Eight tows each way, over two and under two.
            let (x, y) = (u * 8.0, v * 8.0);
            let (i, j) = (x.floor(), y.floor());
            let level = (i + j).rem_euclid(4.0) < 2.0;
            let (across, fibre) = if level {
                (y - j, noise(u, v, 8, 256, 71))
            } else {
                (x - i, noise(u, v, 256, 8, 72))
            };
            let h = (PI * across).sin().sqrt();
            let g = (if level { 0.10 } else { 0.20 }) * (0.45 + 0.55 * h) + 0.08 * fibre;
            (h, [g, g, g * 1.04])
        }
        "checker" => {
            let dark = (u < 0.5) != (v < 0.5);
            (flat, grey(if dark { 0.16 } else { 0.92 }))
        }
        "grid" => {
            let line = |t: f64, n: f64, half: f64| {
                let d = (t * n - (t * n).round()).abs() / n;
                d < half
            };
            let g = if line(u, 1.0, 0.005) || line(v, 1.0, 0.005) {
                0.12
            } else if line(u, 10.0, 0.002) || line(v, 10.0, 0.002) {
                0.55
            } else {
                0.96
            };
            (flat, grey(g))
        }
        _ => return None,
    })
}

/// How deep a texture's relief is, as a fraction of its tile.
fn relief(name: &str) -> f64 {
    match name {
        "brushed" | "noise" => 0.0025,
        "knurl" => 0.12,
        "diamond_plate" => 0.03,
        "hammered" => 0.04,
        "perforated" => 0.02,
        "carbon_fiber" => 0.012,
        "concrete" => 0.004,
        _ => 0.0015,
    }
}

fn byte(v: f64) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// A drawn texture: [`SIZE`] × [`SIZE`] RGB pixels, top row first.
fn draw(name: &str, map: TextureMap) -> Option<Vec<u8>> {
    let n = SIZE as usize;
    let at = |x: usize, y: usize| {
        let (u, v) = (x as f64 + 0.5, (n - 1 - y) as f64 + 0.5);
        point(name, u / n as f64, v / n as f64)
    };
    let mut points = Vec::with_capacity(n * n);
    for y in 0..n {
        for x in 0..n {
            points.push(at(x, y)?);
        }
    }
    if map == TextureMap::Normal {
        let heights: Vec<f64> = points.iter().map(|p| p.0).collect();
        return Some(normals(n, n, &heights, relief(name)));
    }
    let mut out = Vec::with_capacity(n * n * 3);
    for (h, color) in points {
        out.extend(match map {
            TextureMap::Color => color.map(byte),
            _ => [byte(h); 3],
        });
    }
    Some(out)
}

/// The normal map of a height map (0–1, top row first), as RGB pixels.
/// `depth` is what a height of 1 is, as a fraction of the tile's side.
pub fn normals(width: usize, height: usize, heights: &[f64], depth: f64) -> Vec<u8> {
    let mut out = Vec::with_capacity(width * height * 3);
    let at = |x: usize, y: usize| heights[(y % height) * width + x % width];
    for y in 0..height {
        for x in 0..width {
            // Rise per tile to the right and up the image.
            let slope = |a: f64, b: f64, n: usize| (a - b) * 0.5 * n as f64 * depth;
            let du = slope(at(x + 1, y), at(x + width - 1, y), width);
            let dv = slope(at(x, y + height - 1), at(x, y + 1), height);
            let l = (du * du + dv * dv + 1.0).sqrt();
            out.extend([-du / l, -dv / l, 1.0 / l].map(|c| byte(c * 0.5 + 0.5)));
        }
    }
    out
}

/// A built-in texture as a PNG file, drawn once per run. `None` for an
/// unknown name.
pub fn png(name: &str, map: TextureMap) -> Option<Arc<[u8]>> {
    type Drawn = Mutex<HashMap<(String, TextureMap), Arc<[u8]>>>;
    static DRAWN: OnceLock<Drawn> = OnceLock::new();
    let key = (name.to_string(), map);
    let mut drawn = DRAWN
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(p) = drawn.get(&key) {
        return Some(p.clone());
    }
    let file: Arc<[u8]> = crate::png::encode(SIZE, SIZE, 3, &draw(name, map)?).into();
    drawn.insert(key, file.clone());
    Some(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_builtin_texture_draws_and_tiles() {
        for name in BUILTIN {
            for (map, label) in [
                (TextureMap::Color, "color"),
                (TextureMap::Normal, "normal"),
                (TextureMap::Bump, "bump"),
            ] {
                let file = png(name, map).unwrap();
                assert!(file.starts_with(&[0x89, b'P', b'N', b'G']));
                assert!(file.len() < 900_000, "{name} {label}: {}", file.len());
                assert!(Arc::ptr_eq(&file, &png(name, map).unwrap()));
                if let Some(dir) = std::env::var_os("OPENFORGE_TEXTURE_DIR") {
                    let path = std::path::Path::new(&dir).join(format!("{name}-{label}.png"));
                    std::fs::write(path, &file).unwrap();
                }
            }
            // The pattern repeats: points a whole tile apart agree.
            for (u, v) in [(0.0, 0.3), (0.41, 0.0), (0.73, 0.88)] {
                let (a, ca) = point(name, u, v).unwrap();
                for (du, dv) in [(1.0, 0.0), (0.0, 1.0)] {
                    if *name == "checker" {
                        continue;
                    }
                    let (b, cb) = point(name, u + du, v + dv).unwrap();
                    assert!((a - b).abs() < 1e-6, "{name} height at {u}, {v}");
                    for i in 0..3 {
                        assert!((ca[i] - cb[i]).abs() < 1e-6, "{name} colour at {u}, {v}");
                    }
                }
            }
        }
        assert!(png("nope", TextureMap::Color).is_none());
    }

    #[test]
    fn normals_point_out_and_lean_away_from_the_slope() {
        let n = SIZE as usize;
        let px = draw("knurl", TextureMap::Normal).unwrap();
        assert!(px.chunks(3).all(|p| p[2] > 128));
        // Flat textures have straight normals.
        let flat = draw("checker", TextureMap::Normal).unwrap();
        assert!(flat.chunks(3).all(|p| p == [128, 128, 255]));
        // In a perforated sheet the rim right of a hole rises to the right,
        // so its normal leans left. The first hole's centre is at 1/8.
        let px = draw("perforated", TextureMap::Normal).unwrap();
        let row = n - 1 - n / 8;
        let right = (n / 8..n / 4).map(|x| px[(row * n + x) * 3]).min().unwrap();
        let left = (0..n / 8).map(|x| px[(row * n + x) * 3]).max().unwrap();
        assert!(right < 110 && left > 146, "{left} {right}");
    }
}
