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
//! z = normalize(axis)                    world Z when the axis is zero
//! y = normalize(w - z (w . z))           w is the first of normalize(up), world Y
//!                                        and world X for which |w - z (w . z)| > 1e-6
//! x = y cross z                          the mapping frame, right-handed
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
//!                atan2(0, 0) is 0, and spherical is (0, 0) at r = 0
//!
//! c, s = cos(rotation), sin(rotation)
//! t = ((c m.x + s m.y) / size.x, (-s m.x + c m.y) / size.y) - offset
//! t.x = -t.x if mirror_u;  t.y = -t.y if mirror_v
//! uv = t
//!
//! decal uv = t + (0.5, 0.5)
//! decal shows where 0 <= decal uv <= 1 in both directions, and for a
//! projection only where k.z > 1e-4
//! ```
//!
//! The frame is the same for every point, so work it out once in double
//! precision and hand it to the shader.
//!
//! In words: the texture turns counter-clockwise about the origin by
//! `rotation`, then moves by `offset` tiles along its own turned right and up
//! directions, then is mirrored about where its origin has come to.
//! So mirroring flips the image in place and never changes which way
//! `rotation` and `offset` go. Right and counter-clockwise are as seen
//! against the frame's z for a projection, and from outside the box, cylinder
//! or sphere: inside a hole they look reversed, and `mirror_u` makes the
//! image read the right way there.
//!
//! Cylindrical and spherical mappings start opposite their seam, on the
//! frame's `up` side, and keep their size in mm at any radius.
//!
//! A decal shows one tile, centred on the origin moved by `offset`. It uses
//! the projection, cylindrical or spherical mapping: `surface` has no origin
//! and `box` would show the image on every side. A projected decal shows only
//! on the sides that face it, never mirrored through on the far side of a
//! closed face nor smeared along the walls. A wrapped one shows wherever its
//! faces are, inside a hole too.

use std::f64::consts::{PI, TAU};

use of_geom::DVec3;

use crate::appearance::{Mapping, MappingKind};

/// How close two normal components must be for box mapping to treat them as
/// equal, so 45° faces land on the same side in single and double precision.
pub const BOX_TIE: f64 = 1e-4;

/// How far a surface must turn towards a projected decal to show it: the
/// least cosine between its normal and the mapping's axis.
pub const DECAL_FACING: f64 = 1e-4;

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

/// A point in the mapping frame, from its origin.
pub(crate) fn local(m: &Mapping, p: DVec3) -> DVec3 {
    let [x, y, z] = frame(m);
    let d = p - DVec3::from_array(m.origin);
    DVec3::new(d.dot(x), d.dot(y), d.dot(z))
}

/// How far around the axis from the frame's `up` a point in the frame is.
fn turn(q: DVec3) -> f64 {
    if q.x == 0.0 && q.y == 0.0 {
        0.0
    } else {
        (-q.x).atan2(q.y)
    }
}

/// The distance along the texture, mm, before size, rotation and offset.
/// With `beside`, points on the seam and the axis of a wrapped mapping are
/// taken from that point's side of it.
fn lay(m: &Mapping, p: DVec3, n: DVec3, surface: [f64; 2], beside: Option<DVec3>) -> [f64; 2] {
    let [x, y, z] = frame(m);
    let q = local(m, p);
    let around = |r: f64| {
        let mut a = turn(q);
        if let Some(b) = beside {
            let b = turn(local(m, b));
            if q.truncate().length() <= 1e-9 * r.max(1.0) {
                a = b;
            } else if (a - b).abs() > PI {
                a += TAU * (b - a).signum();
            }
        }
        a * r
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
    place(m, lay(m, p, n, surface, None))
}

/// [`uv`] for a corner of a triangle around `beside` that doesn't cross the
/// seam: corners on the seam or the axis get the triangle's side of it.
pub(crate) fn uv_beside(
    m: &Mapping,
    p: DVec3,
    n: DVec3,
    surface: [f64; 2],
    beside: DVec3,
) -> [f64; 2] {
    place(m, lay(m, p, n, surface, Some(beside)))
}

/// Tiles from mm: turn, scale, move and mirror.
fn place(m: &Mapping, [a, b]: [f64; 2]) -> [f64; 2] {
    let (s, c) = m.rotation.sin_cos();
    let mut t = [
        (c * a + s * b) / m.size[0] - m.offset[0],
        (c * b - s * a) / m.size[1] - m.offset[1],
    ];
    if m.mirror_u {
        t[0] = -t[0];
    }
    if m.mirror_v {
        t[1] = -t[1];
    }
    t
}

/// Coordinates in a decal's image, which it covers from 0 to 1; outside that
/// the decal shows nothing. The image is centred on the mapping's origin.
/// Decals never use [`MappingKind::Surface`], so there is no surface UV.
pub fn decal_uv(m: &Mapping, p: DVec3, n: DVec3) -> [f64; 2] {
    uv(m, p, n, [0.0; 2]).map(|t| t + 0.5)
}

/// Whether a decal can show on a surface with outward normal `n`: a
/// projected one only on the sides that face it.
pub fn decal_faces(m: &Mapping, n: DVec3) -> bool {
    m.kind != MappingKind::Projection || n.dot(frame(m)[2]) > DECAL_FACING
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::FRAC_PI_2;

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
        close(decal_uv(&m, DVec3::ZERO, DVec3::Z), [0.5, 0.5]);
    }

    /// By hand, for the point (5, 10) and 10 × 20 tiles: a quarter turn makes
    /// the image's right world +Y and its up world -X, so the point is 10 mm
    /// right and 5 mm down of the origin, or (1, -0.25) tiles. Moving the
    /// texture 0.25 right and 0.5 up leaves it at (0.75, -0.75), and
    /// mirroring only changes signs.
    #[test]
    fn offset_goes_the_same_way_however_the_texture_is_mirrored() {
        let p = DVec3::new(5.0, 10.0, 0.0);
        let mut m = map(MappingKind::Projection);
        m.rotation = FRAC_PI_2;
        m.offset = [0.25, 0.5];
        for (mirror_u, mirror_v, want) in [
            (false, false, [0.75, -0.75]),
            (true, false, [-0.75, -0.75]),
            (false, true, [0.75, 0.75]),
            (true, true, [-0.75, 0.75]),
        ] {
            (m.mirror_u, m.mirror_v) = (mirror_u, mirror_v);
            close(uv(&m, p, DVec3::Z, [0.0; 2]), want);
            // A decal's centre: 0.25 tiles of 10 mm along +Y and 0.5 of
            // 20 mm along -X, mirrored or not.
            let centre = DVec3::new(-10.0, 2.5, 0.0);
            close(decal_uv(&m, centre, DVec3::Z), [0.5, 0.5]);
        }
    }

    #[test]
    fn up_along_the_axis_falls_back_to_world_y_then_x() {
        let at = |axis: [f64; 3], up: [f64; 3]| {
            frame(&Mapping {
                axis,
                up,
                ..Default::default()
            })
        };
        // y is world Y, less its part along the axis.
        let [x, y, z] = at([2.0, 0.0, 0.0], [-3.0, 0.0, 0.0]);
        assert_eq!([x, y, z], [DVec3::NEG_Z, DVec3::Y, DVec3::X]);
        // Along world Y itself only X is left.
        let [x, y, z] = at([0.0, 5.0, 0.0], [0.0, 1.0, 0.0]);
        assert_eq!([x, y, z], [DVec3::Z, DVec3::X, DVec3::Y]);
        assert_eq!(at([0.0, 5.0, 0.0], [0.0; 3])[1], DVec3::X);
    }

    #[test]
    fn projected_decals_show_only_on_the_side_facing_them() {
        let m = map(MappingKind::Projection);
        let lean = |z: f64| DVec3::new(1.0, 0.0, z).normalize();
        assert!(decal_faces(&m, DVec3::Z) && decal_faces(&m, lean(0.01)));
        // Neither the far side nor a wall seen edge-on.
        for n in [DVec3::NEG_Z, DVec3::X, lean(-0.01), lean(1e-6)] {
            assert!(!decal_faces(&m, n), "{n}");
        }
        for kind in [MappingKind::Cylindrical, MappingKind::Spherical] {
            assert!(decal_faces(&map(kind), DVec3::NEG_X));
        }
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
