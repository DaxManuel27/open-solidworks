//! Texture coordinates baked onto triangles, for files that hold them per
//! vertex. The formulas are [`crate::texture_map`]'s; this cuts triangles
//! where the viewport's per-pixel evaluation has a jump or a bend that one
//! straight triangle can't show: the seam of a cylindrical or spherical
//! mapping, the change of side of a box mapping, a mapping that curves across
//! a large flat triangle, and the edges of a decal.

use of_geom::DVec3;

use crate::appearance::{Mapping, MappingKind};
use crate::texture_map::{DECAL_FACING, frame, local, uv_beside};

/// A corner of a triangle, in the part's frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Corner {
    pub position: DVec3,
    /// Outward; unit length.
    pub normal: DVec3,
    /// The mesh's surface UV, mm.
    pub surface: [f64; 2],
}

/// A triangle with its texture coordinates in tiles, `v` up the image.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Baked {
    pub corners: [Corner; 3],
    pub uv: [[f64; 2]; 3],
}

/// How far a baked texture may be from the exact one along a triangle's
/// edge: this fraction of a tile, but no finer than [`SLACK_MM`].
const SLACK: f64 = 0.01;
const SLACK_MM: f64 = 0.05;
/// How often one triangle may be halved.
const HALVINGS: u32 = 14;

type Triangle = [Corner; 3];

/// The point `t` of the way from `a` to `b`. Both triangles on an edge get
/// the same point, whichever way round they hold it.
fn between(a: &Corner, b: &Corner, t: f64) -> Corner {
    if b.position.to_array() < a.position.to_array() {
        return between(b, a, 1.0 - t);
    }
    let mix = |x: f64, y: f64| x + (y - x) * t;
    Corner {
        position: a.position.lerp(b.position, t),
        normal: a.normal.lerp(b.normal, t).normalize_or(a.normal),
        surface: [
            mix(a.surface[0], b.surface[0]),
            mix(a.surface[1], b.surface[1]),
        ],
    }
}

fn centre(t: &Triangle) -> DVec3 {
    (t[0].position + t[1].position + t[2].position) / 3.0
}

/// The parts of a convex polygon where `f` is negative and positive. Values
/// within `eps` of zero count as on the cut.
fn cut<T: Copy>(
    polygon: &[T],
    f: impl Fn(&T) -> f64,
    eps: f64,
    between: impl Fn(&T, &T, f64) -> T,
) -> [Vec<T>; 2] {
    let values: Vec<f64> = polygon
        .iter()
        .map(|p| Some(f(p)).filter(|v| v.abs() > eps).unwrap_or(0.0))
        .collect();
    let mut out = [Vec::new(), Vec::new()];
    if values.iter().all(|v| *v <= 0.0) || values.iter().all(|v| *v >= 0.0) {
        let side = usize::from(values.iter().any(|v| *v > 0.0));
        out[side] = polygon.to_vec();
        return out;
    }
    for i in 0..polygon.len() {
        let j = (i + 1) % polygon.len();
        let (a, b) = (values[i], values[j]);
        if a <= 0.0 {
            out[0].push(polygon[i]);
        }
        if a >= 0.0 {
            out[1].push(polygon[i]);
        }
        if a * b < 0.0 {
            let p = between(&polygon[i], &polygon[j], a / (a - b));
            out[0].push(p);
            out[1].push(p);
        }
    }
    out
}

fn fan<T: Copy>(polygon: &[T]) -> impl Iterator<Item = [T; 3]> + '_ {
    (1..polygon.len().saturating_sub(1)).map(|i| [polygon[0], polygon[i], polygon[i + 1]])
}

/// Every triangle cut along `f` = 0.
fn cut_all(triangles: &mut Vec<Triangle>, f: impl Fn(&Corner) -> f64, eps: f64) {
    *triangles = triangles
        .iter()
        .flat_map(|t| {
            let [a, b] = cut(t, &f, eps, between);
            fan(&a).chain(fan(&b)).collect::<Vec<_>>()
        })
        .collect();
}

/// Halve a triangle until the mapping is straight enough along its edges.
/// Whether an edge is halved depends on that edge alone, so neighbouring
/// triangles still meet.
fn refine(m: &Mapping, t: Triangle, left: u32, out: &mut Vec<Triangle>) {
    let slack = m.size.map(|s| SLACK.max(SLACK_MM / s));
    let bends = |a: &Corner, b: &Corner| {
        let mid = between(a, b, 0.5);
        let at = |c: &Corner| uv_beside(m, c.position, c.normal, c.surface, mid.position);
        let (p, q, r) = (at(a), at(b), at(&mid));
        (0..2).any(|i| ((p[i] + q[i]) * 0.5 - r[i]).abs() > slack[i])
    };
    let longest = (0..3)
        .filter(|i| bends(&t[*i], &t[(i + 1) % 3]))
        .max_by(|a, b| {
            let l = |i: usize| t[i].position.distance(t[(i + 1) % 3].position);
            l(*a).total_cmp(&l(*b))
        });
    let Some(i) = longest.filter(|_| left > 0) else {
        out.push(t);
        return;
    };
    let (a, b, c) = (t[i], t[(i + 1) % 3], t[(i + 2) % 3]);
    let mid = between(&a, &b, 0.5);
    refine(m, [a, mid, c], left - 1, out);
    refine(m, [mid, b, c], left - 1, out);
}

/// A triangle in pieces that each show the mapping without a jump.
fn pieces(m: &Mapping, t: Triangle) -> Vec<Triangle> {
    let mut out = vec![t];
    let reach = t.iter().fold(1.0f64, |r, c| {
        r.max(local(m, c.position).abs().max_element())
    });
    match m.kind {
        MappingKind::Surface | MappingKind::Projection => {}
        MappingKind::Box => {
            let [x, y, z] = frame(m);
            let k = |c: &Corner| [c.normal.dot(x), c.normal.dot(y), c.normal.dot(z)];
            for (i, j) in [(0, 2), (1, 2), (0, 1)] {
                // Interpolated normals aren't unit length, but their
                // direction changes sides where these are zero.
                cut_all(&mut out, |c| k(c)[i] - k(c)[j], 1e-9);
                cut_all(&mut out, |c| k(c)[i] + k(c)[j], 1e-9);
            }
        }
        MappingKind::Cylindrical | MappingKind::Spherical => {
            // Through the seam, and across it so the axis is a corner.
            cut_all(&mut out, |c| local(m, c.position).x, 1e-9 * reach);
            cut_all(&mut out, |c| local(m, c.position).y, 1e-9 * reach);
            let mut fine = Vec::new();
            for t in out {
                refine(m, t, HALVINGS, &mut fine);
            }
            out = fine;
        }
    }
    out
}

fn bake(m: &Mapping, t: Triangle) -> Baked {
    let c = centre(&t);
    // A box mapping shows one side across the whole piece.
    let side = (t[0].normal + t[1].normal + t[2].normal).normalize_or(t[0].normal);
    Baked {
        corners: t,
        uv: t.map(|k| {
            let n = if m.kind == MappingKind::Box {
                side
            } else {
                k.normal
            };
            uv_beside(m, k.position, n, k.surface, c)
        }),
    }
}

/// A triangle with an appearance's texture on it.
pub fn texture(m: &Mapping, triangle: [Corner; 3], out: &mut Vec<Baked>) {
    out.extend(pieces(m, triangle).into_iter().map(|t| bake(m, t)));
}

/// The part of a triangle a decal shows on, with coordinates 0 to 1 over its
/// image.
pub fn decal(m: &Mapping, triangle: [Corner; 3], out: &mut Vec<Baked>) {
    type Point = (Corner, [f64; 2]);
    let mix = |a: &Point, b: &Point, t: f64| -> Point {
        let uv = [0, 1].map(|i| a.1[i] + (b.1[i] - a.1[i]) * t);
        (between(&a.0, &b.0, t), uv)
    };
    let z = frame(m)[2];
    for t in pieces(m, triangle) {
        let b = bake(m, t);
        let mut polygon: Vec<Point> = (0..3)
            .map(|i| (b.corners[i], b.uv[i].map(|v| v + 0.5)))
            .collect();
        if m.kind == MappingKind::Projection {
            let facing = |p: &Point| p.0.normal.dot(z) - DECAL_FACING;
            polygon = cut(&polygon, facing, 1e-12, mix)[1].clone();
        }
        for i in 0..2 {
            polygon = cut(&polygon, |p| p.1[i], 1e-9, mix)[1].clone();
            polygon = cut(&polygon, |p| 1.0 - p.1[i], 1e-9, mix)[1].clone();
        }
        out.extend(fan(&polygon).map(|t| Baked {
            corners: t.map(|p| p.0),
            uv: t.map(|p| p.1.map(|v| v.clamp(0.0, 1.0))),
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::texture_map::uv;

    fn corner(p: DVec3, n: DVec3) -> Corner {
        Corner {
            position: p,
            normal: n,
            surface: [0.0; 2],
        }
    }

    fn map(kind: MappingKind, size: f64) -> Mapping {
        Mapping {
            kind,
            size: [size, size],
            ..Default::default()
        }
    }

    fn area(t: &[Corner; 3]) -> DVec3 {
        let [a, b, c] = t.map(|c| c.position);
        (b - a).cross(c - a) * 0.5
    }

    /// A tube about Z without caps, radius 10 and 20 tall, whose facets don't
    /// line up with the seam.
    fn tube(facets: usize) -> Vec<Triangle> {
        let at = |i: usize, z: f64| {
            let a = (i % facets) as f64 / facets as f64 * std::f64::consts::TAU + 0.1;
            let n = DVec3::new(a.cos(), a.sin(), 0.0);
            corner(n * 10.0 + DVec3::Z * z, n)
        };
        (0..facets)
            .flat_map(|i| {
                let (a, b, c, d) = (at(i, 0.0), at(i + 1, 0.0), at(i + 1, 20.0), at(i, 20.0));
                [[a, b, c], [a, c, d]]
            })
            .collect()
    }

    fn textured(m: &Mapping, triangles: &[Triangle]) -> Vec<Baked> {
        let mut out = Vec::new();
        triangles.iter().for_each(|t| texture(m, *t, &mut out));
        // The same surface, the same way round.
        let total: f64 = triangles.iter().map(|t| area(t).length()).sum();
        let baked: f64 = out.iter().map(|b| area(&b.corners).length()).sum();
        assert!((total - baked).abs() < 1e-6 * total, "{total} {baked}");
        out
    }

    /// Baked coordinates agree with the formulas inside every piece, not
    /// just up to whole turns.
    fn check(m: &Mapping, baked: &[Baked], tolerance: f64) {
        for b in baked.iter().filter(|b| area(&b.corners).length() > 1e-6) {
            let c = b.corners;
            for w in [[0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]] {
                let p = (0..3).map(|i| c[i].position * w[i]).sum::<DVec3>();
                let n = (0..3).map(|i| c[i].normal * w[i]).sum::<DVec3>();
                let want = uv(m, p, n.normalize(), [0.0; 2]);
                for k in 0..2 {
                    let got: f64 = (0..3).map(|i| b.uv[i][k] * w[i]).sum();
                    assert!(
                        (got - want[k]).abs() < tolerance,
                        "{p}: {got} is not {}",
                        want[k]
                    );
                }
            }
        }
    }

    #[test]
    fn wrapped_textures_are_cut_at_the_seam() {
        for (kind, size) in [
            (MappingKind::Cylindrical, 15.0),
            (MappingKind::Spherical, 15.0),
        ] {
            let mut m = map(kind, size);
            m.origin = [0.0, 0.0, 10.0];
            check(&m, &textured(&m, &tube(32)), 0.03);
            // A seam that falls on a line of vertices.
            let a = 0.1f64;
            m.up = [-a.cos(), -a.sin(), 0.0];
            check(&m, &textured(&m, &tube(32)), 0.03);
        }
    }

    #[test]
    fn large_flat_faces_follow_a_curved_mapping() {
        // A square cap that the axis runs through.
        let at = |x: f64, y: f64| corner(DVec3::new(x, y, 5.0), DVec3::Z);
        let (a, b, c, d) = (
            at(-20.0, -17.0),
            at(20.0, -17.0),
            at(20.0, 23.0),
            at(-20.0, 23.0),
        );
        let cap = [[a, b, c], [a, c, d]];
        for kind in [MappingKind::Cylindrical, MappingKind::Spherical] {
            let m = map(kind, 20.0);
            let baked = textured(&m, &cap);
            assert!(baked.len() < 4000, "{}", baked.len());
            check(&m, &baked, 0.08);
        }
    }

    #[test]
    fn pieces_of_neighbours_meet_without_gaps() {
        use std::collections::HashMap;
        for kind in [MappingKind::Cylindrical, MappingKind::Spherical] {
            let mut edges: HashMap<[[i64; 3]; 2], i32> = HashMap::new();
            for b in textured(&map(kind, 15.0), &tube(12)) {
                let p = b
                    .corners
                    .map(|c| c.position.to_array().map(|v| (v * 1e7).round() as i64));
                for i in 0..3 {
                    let (a, b) = (p[i], p[(i + 1) % 3]);
                    *edges.entry([a.min(b), a.max(b)]).or_default() += if a < b { 1 } else { -1 };
                }
            }
            // Open edges are only on the two rims.
            for (e, n) in edges {
                let rim = e[0][2] == e[1][2] && [0, 200_000_000].contains(&e[0][2]);
                assert!(n == 0 || rim, "{kind:?} {e:?}");
            }
        }
    }

    #[test]
    fn box_textures_change_side_where_the_normal_does() {
        let mut m = map(MappingKind::Box, 10.0);
        m.axis = [1.0, 0.0, 0.0];
        m.up = [0.0, 1.0, 0.0];
        let tube = tube(32);
        let baked = textured(&m, &tube);
        // Four changes of side, each cutting two triangles.
        assert!(baked.len() > tube.len());
        check(&m, &baked, 1e-6);
    }

    #[test]
    fn decals_end_at_their_edges() {
        let at = |x: f64, y: f64, n: DVec3| corner(DVec3::new(x, y, 0.0), n);
        let mut m = map(MappingKind::Projection, 10.0);
        m.size = [10.0, 4.0];
        let square = |n: DVec3| {
            let (a, b) = (at(-50.0, -50.0, n), at(50.0, -50.0, n));
            let (c, d) = (at(50.0, 50.0, n), at(-50.0, 50.0, n));
            [[a, b, c], [a, c, d]]
        };
        let mut out = Vec::new();
        square(DVec3::Z)
            .into_iter()
            .for_each(|t| decal(&m, t, &mut out));
        let total: DVec3 = out.iter().map(|b| area(&b.corners)).sum();
        assert!((total - DVec3::Z * 40.0).length() < 1e-9, "{total}");
        for b in &out {
            for (c, uv) in b.corners.iter().zip(b.uv) {
                assert!((c.position.x / 10.0 + 0.5 - uv[0]).abs() < 1e-9);
                assert!((c.position.y / 4.0 + 0.5 - uv[1]).abs() < 1e-9);
            }
        }
        // Nothing on the far side.
        out.clear();
        square(DVec3::NEG_Z)
            .into_iter()
            .for_each(|t| decal(&m, t, &mut out));
        assert!(out.is_empty());
    }

    #[test]
    fn a_wrapped_decal_keeps_its_size_across_the_start() {
        // 12 mm around and 8 mm up a radius of 10, where facets are 1 % short.
        let mut m = map(MappingKind::Cylindrical, 12.0);
        m.size = [12.0, 8.0];
        m.origin = [0.0, 0.0, 10.0];
        let mut out = Vec::new();
        for t in tube(48) {
            decal(&m, t, &mut out);
        }
        let total: f64 = out.iter().map(|b| area(&b.corners).length()).sum();
        assert!((total - 96.0).abs() < 1.0, "{total}");
        // It sits on the up side, with u to the right seen from outside.
        for b in &out {
            for (c, uv) in b.corners.iter().zip(b.uv) {
                assert!(c.position.y > 7.0);
                let arc = 10.0 * (-c.position.x / 10.0).asin();
                assert!((arc / 12.0 + 0.5 - uv[0]).abs() < 0.01);
            }
        }
    }
}
