//! Where a texture falls on a model: pure functions from a point on a face to
//! texture coordinates. Exports evaluate them here and the viewport evaluates
//! the same formulas in its shader; `tests/fixtures/texture-mapping.json`
//! holds test vectors both must reproduce.
//!
//! Texture coordinates count tiles. `u` runs right and `v` up the image, with
//! (0, 0) at the image's bottom-left corner; wrap by repeating. File formats
//! with `v` down the image (glTF) use `1 - v`.
//!
//! ```text
//! z = normalize(axis)
//! y = normalize(up - z (up . z))         the mapping frame, right-handed
//! x = y cross z
//! q = ((p - origin) . x, (p - origin) . y, (p - origin) . z)
//! k = (n . x, n . y, n . z)              the outward normal in the frame
//!
//! m (mm on the surface) =
//!   surface      the mesh's own surface UV
//!   projection   (q.x, q.y)
//!   box          by the largest of |k.z|, |k.x|, |k.y|, in that order on ties
//!                within 1e-4:  +z (q.x, q.y)   -z (-q.x, q.y)
//!                              +x (q.y, q.z)   -x (-q.y, q.z)
//!                              +y (-q.x, q.z)  -y (q.x, q.z)
//!   cylindrical  (atan2(-q.x, q.y) r, q.z)           r = length(q.xy)
//!   spherical    (atan2(-q.x, q.y) r, asin(q.z/r) r) r = length(q)
//!
//! c, s = cos(rotation), sin(rotation)
//! t = ((c m.x + s m.y) / size.x, (-s m.x + c m.y) / size.y)
//! t.x = -t.x if mirror_u;  t.y = -t.y if mirror_v
//! uv = t - offset
//! ```
//!
//! So the texture turns counter-clockwise by `rotation` and moves right and
//! up by `offset` tiles. Cylindrical and spherical mappings start opposite
//! their seam, on the frame's `up` side, and keep their size in mm at any
//! radius. A decal shows one tile centred on the origin: [`decal_uv`] adds
//! half a tile, and the decal covers 0 to 1 in both directions.

use of_geom::DVec3;

use crate::appearance::{Mapping, MappingKind};

/// How close two normal components must be for box mapping to treat them as
/// equal, so 45° faces land on the same side in single and double precision.
pub const BOX_TIE: f64 = 1e-4;

/// The mapping frame: right, up and normal directions.
pub fn frame(m: &Mapping) -> [DVec3; 3] {
    let z = DVec3::from_array(m.axis)
        .try_normalize()
        .unwrap_or(DVec3::Z);
    let up = DVec3::from_array(m.up);
    // An up direction along the axis says nothing: take world Y, else X.
    let y = [up, DVec3::Y, DVec3::X]
        .into_iter()
        .filter_map(DVec3::try_normalize)
        .map(|u| u - z * u.dot(z))
        .find(|u| u.length() > 1e-6)
        .map_or(DVec3::Y, DVec3::normalize);
    [y.cross(z), y, z]
}

/// The distance along the texture, mm, before size, rotation and offset.
fn lay(m: &Mapping, p: DVec3, n: DVec3, surface: [f64; 2]) -> [f64; 2] {
    let [x, y, z] = frame(m);
    let d = p - DVec3::from_array(m.origin);
    let q = DVec3::new(d.dot(x), d.dot(y), d.dot(z));
    let around = |r: f64| {
        if q.x == 0.0 && q.y == 0.0 {
            0.0
        } else {
            (-q.x).atan2(q.y) * r
        }
    };
    match m.kind {
        MappingKind::Surface => surface,
        MappingKind::Projection => [q.x, q.y],
        MappingKind::Box => {
            let k = DVec3::new(n.dot(x), n.dot(y), n.dot(z));
            let a = k.abs();
            if a.z >= a.x - BOX_TIE && a.z >= a.y - BOX_TIE {
                [if k.z < 0.0 { -q.x } else { q.x }, q.y]
            } else if a.x >= a.y - BOX_TIE {
                [if k.x < 0.0 { -q.y } else { q.y }, q.z]
            } else {
                [if k.y < 0.0 { q.x } else { -q.x }, q.z]
            }
        }
        MappingKind::Cylindrical => [around(q.truncate().length()), q.z],
        MappingKind::Spherical => {
            let r = q.length();
            if r < 1e-12 {
                return [0.0, 0.0];
            }
            [around(r), (q.z / r).clamp(-1.0, 1.0).asin() * r]
        }
    }
}

/// Texture coordinates in tiles at point `p` with outward normal `n`.
/// `surface` is the mesh's surface UV there, mm; only
/// [`MappingKind::Surface`] reads it.
pub fn uv(m: &Mapping, p: DVec3, n: DVec3, surface: [f64; 2]) -> [f64; 2] {
    let [a, b] = lay(m, p, n, surface);
    let (s, c) = m.rotation.sin_cos();
    let mut t = [(c * a + s * b) / m.size[0], (c * b - s * a) / m.size[1]];
    if m.mirror_u {
        t[0] = -t[0];
    }
    if m.mirror_v {
        t[1] = -t[1];
    }
    [t[0] - m.offset[0], t[1] - m.offset[1]]
}

/// Coordinates in a decal's image, which it covers from 0 to 1; outside that
/// the decal shows nothing. The image is centred on the mapping's origin.
pub fn decal_uv(m: &Mapping, p: DVec3, n: DVec3, surface: [f64; 2]) -> [f64; 2] {
    uv(m, p, n, surface).map(|t| t + 0.5)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::{FRAC_PI_2, PI};

    fn map(kind: MappingKind) -> Mapping {
        Mapping {
            kind,
            size: [10.0, 20.0],
            ..Default::default()
        }
    }

    fn close(a: [f64; 2], b: [f64; 2]) {
        assert!(
            (a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9,
            "{a:?} is not {b:?}"
        );
    }

    #[test]
    fn frames_are_right_handed_and_survive_bad_up_directions() {
        for (axis, up) in [
            ([0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
            ([1.0, 2.0, 3.0], [0.0, 0.0, 5.0]),
            ([0.0, 1.0, 0.0], [0.0, 1.0, 0.0]),
            ([0.0, 0.0, 0.0], [0.0, 0.0, 0.0]),
        ] {
            let [x, y, z] = frame(&Mapping {
                axis,
                up,
                ..Default::default()
            });
            assert!((x.cross(y) - z).length() < 1e-12, "{axis:?} {up:?}");
            assert!((x.length() - 1.0).abs() < 1e-12);
        }
    }

    #[test]
    fn projection_scales_offsets_rotates_and_mirrors() {
        let mut m = map(MappingKind::Projection);
        let p = DVec3::new(5.0, 10.0, 7.0);
        let at = |m: &Mapping| uv(m, p, DVec3::Z, [0.0; 2]);
        close(at(&m), [0.5, 0.5]);
        m.origin = [5.0, 0.0, 0.0];
        close(at(&m), [0.0, 0.5]);
        m.offset = [0.25, 0.5];
        close(at(&m), [-0.25, 0.0]);
        m = map(MappingKind::Projection);
        // A quarter turn puts the image's right along world +Y.
        m.rotation = FRAC_PI_2;
        close(at(&m), [1.0, -0.25]);
        m.mirror_u = true;
        close(at(&m), [-1.0, -0.25]);
        close(decal_uv(&m, DVec3::ZERO, DVec3::Z, [0.0; 2]), [0.5, 0.5]);
    }

    #[test]
    fn box_mapping_reads_upright_on_every_side() {
        let m = map(MappingKind::Box);
        let p = DVec3::new(1.0, 2.0, 4.0);
        for (n, want) in [
            (DVec3::Z, [0.1, 0.1]),
            (-DVec3::Z, [-0.1, 0.1]),
            (DVec3::X, [0.2, 0.2]),
            (-DVec3::X, [-0.2, 0.2]),
            (DVec3::Y, [-0.1, 0.2]),
            (-DVec3::Y, [0.1, 0.2]),
            // 45° ties go to Z, then X.
            (DVec3::new(1.0, 0.0, 1.0).normalize(), [0.1, 0.1]),
            (DVec3::new(1.0, 1.0, 0.0).normalize(), [0.2, 0.2]),
        ] {
            close(uv(&m, p, n, [0.0; 2]), want);
        }
    }

    #[test]
    fn wrapped_mappings_keep_their_size_around_the_axis() {
        let m = map(MappingKind::Cylindrical);
        let at = |p: DVec3| uv(&m, p, DVec3::Z, [0.0; 2]);
        close(at(DVec3::new(0.0, 8.0, 5.0)), [0.0, 0.25]);
        // Right of the start, seen from outside, is -X.
        close(
            at(DVec3::new(-8.0, 0.0, 5.0)),
            [8.0 * FRAC_PI_2 / 10.0, 0.25],
        );
        close(at(DVec3::ZERO), [0.0, 0.0]);
        let m = map(MappingKind::Spherical);
        let at = |p: DVec3| uv(&m, p, DVec3::Z, [0.0; 2]);
        close(
            at(DVec3::new(8.0, 0.0, 0.0)),
            [-8.0 * FRAC_PI_2 / 10.0, 0.0],
        );
        close(at(DVec3::new(0.0, 0.0, 8.0)), [0.0, 8.0 * PI / 40.0]);
        close(at(DVec3::ZERO), [0.0, 0.0]);
    }

    #[test]
    fn surface_mapping_reads_the_mesh() {
        let m = map(MappingKind::Surface);
        close(uv(&m, DVec3::ONE, DVec3::Z, [30.0, 10.0]), [3.0, 0.5]);
    }
}
