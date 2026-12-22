//! Section views resolved against the model: the world planes a
//! [`SectionView`] cuts with, and the faces the cut exposes.
//!
//! Every resolved plane's normal points at the side that is hidden. What
//! stays is the material behind every plane, so three planes can leave an
//! octant and a zone leaves its box.

use of_geom::{
    BBox, BoolOp, Curve2, DAffine3, DMat3, DVec2, DVec3, Kind, Plane, Profile, ProfileFace, Shape,
    SurfaceKind,
};

use crate::display::{SectionPlane, SectionView};
use crate::{BodyId, Ref, Resolved, State, resolve};

/// Planes closer than this, mm, are the same plane.
const SAME: f64 = 1e-6;

/// Why a section view can't be made.
#[derive(Debug, Clone, PartialEq)]
pub enum SectionError {
    /// A plane's reference is gone.
    Missing(String),
    /// A plane's reference is there but isn't flat.
    NotPlanar(String),
    /// An excluded body doesn't exist.
    UnknownBody(String),
}

/// Which part of the section view a cut plane comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// `SectionView::planes`, by position.
    Plane(usize),
    /// A side of the zone: min and max x, min and max y, min and max z.
    Zone(usize),
}

/// A plane of the cut in world coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CutPlane {
    pub source: Source,
    /// The normal points at the hidden side.
    pub plane: Plane,
}

impl CutPlane {
    /// `[a, b, c, d]` with `a·x + b·y + c·z + d ≥ 0` for what stays.
    pub fn clip(&self) -> [f64; 4] {
        let n = self.plane.normal;
        // Subtracted, so there is no negative zero.
        [0.0 - n.x, 0.0 - n.y, 0.0 - n.z, n.dot(self.plane.origin)]
    }
}

/// A plane from an origin and normal alone. X is horizontal (world Y ×
/// normal), as on the standard planes, and world X when the normal is ±Y.
pub fn plain(origin: DVec3, normal: DVec3) -> Plane {
    let n = normal.normalize_or(DVec3::Z);
    let x = DVec3::Y.cross(n);
    let x = if x.length() < 1e-9 { DVec3::X } else { x };
    Plane::new(origin, x, n)
}

/// Apply a section plane's rotations, offset and flip. It turns about the
/// base plane's X, then about the base plane's Y, through the base's origin,
/// and then moves along its turned normal. Flipping keeps it in place.
pub fn place(p: &SectionPlane, base: &Plane) -> Plane {
    let turn = DMat3::from_axis_angle(base.y_dir(), p.rotation[1])
        * DMat3::from_axis_angle(base.x_dir, p.rotation[0]);
    let normal = (turn * base.normal).normalize();
    let plane = Plane::new(base.origin + normal * p.offset, turn * base.x_dir, normal);
    if p.flip { plane.flipped() } else { plane }
}

/// The plane a reference in a part gives a section: a face's plane passes
/// through the middle of the face, which rotations turn about.
pub fn base_plane(state: &State, r: &Ref) -> Result<Plane, SectionError> {
    let found = resolve(state, r).map_err(SectionError::Missing)?;
    match &found {
        Resolved::Face { info, .. } if info.kind == SurfaceKind::Plane => {
            Ok(Plane::new(info.centroid, info.x_dir, info.normal))
        }
        Resolved::Face { .. } => Err(SectionError::NotPlanar("the face isn't flat".into())),
        _ => found
            .plane()
            .map_err(|_| SectionError::NotPlanar("the reference isn't a plane".into())),
    }
}

/// The world planes of a section view. `base` finds the plane of a section
/// plane's reference.
pub fn planes(
    section: &SectionView,
    mut base: impl FnMut(&SectionPlane, &Ref) -> Result<Plane, SectionError>,
) -> Result<Vec<CutPlane>, SectionError> {
    let mut out = Vec::new();
    for (i, p) in section.planes.iter().enumerate() {
        let from = match (&p.reference, p.origin, p.normal) {
            (Some(r), _, _) => base(p, r).map_err(|e| {
                let n = i + 1;
                match e {
                    SectionError::Missing(m) => SectionError::Missing(format!(
                        "section plane {n}: {m}; pick another plane or flat face, or give an origin and normal"
                    )),
                    SectionError::NotPlanar(m) => SectionError::NotPlanar(format!(
                        "section plane {n}: {m}; pick a plane or a flat face"
                    )),
                    other => other,
                }
            })?,
            (None, Some(o), Some(n)) => plain(DVec3::from(o), DVec3::from(n)),
            _ => {
                return Err(SectionError::Missing(format!(
                    "section plane {} needs a reference or an origin and normal",
                    i + 1
                )));
            }
        };
        out.push(CutPlane {
            source: Source::Plane(i),
            plane: place(p, &from),
        });
    }
    if let Some([lo, hi]) = section.zonal {
        let (lo, hi) = (DVec3::from(lo), DVec3::from(hi));
        let middle = (lo + hi) * 0.5;
        for axis in 0..3 {
            for (side, corner) in [(-1.0, lo), (1.0, hi)] {
                let mut origin = middle;
                origin[axis] = corner[axis];
                let mut normal = DVec3::ZERO;
                normal[axis] = side;
                out.push(CutPlane {
                    source: Source::Zone(axis * 2 + usize::from(side > 0.0)),
                    plane: plain(origin, normal),
                });
            }
        }
    }
    Ok(out)
}

/// The world planes of a part's section view, checking that everything it
/// names exists.
pub fn part_planes(state: &State, section: &SectionView) -> Result<Vec<CutPlane>, SectionError> {
    let known = |id: &BodyId| state.any_body(id).is_ok() || state.mesh(id).is_ok();
    if let Some(id) = section.exclude.iter().find(|id| !known(id)) {
        return Err(SectionError::UnknownBody(format!(
            "the section excludes body {}, which doesn't exist; leave it out of `exclude`",
            id.0
        )));
    }
    planes(section, |_, r| base_plane(state, r))
}

/// How far a box reaches from its centre along a direction.
fn reach(b: &BBox, n: DVec3) -> f64 {
    ((b.max - b.min) * 0.5).dot(n.abs())
}

/// The part of plane `i` that can cut something in `bounds`: a rectangle
/// around it, trimmed by the other planes. Convex, in the plane's own
/// coordinates; empty when the plane misses.
fn region(planes: &[CutPlane], i: usize, bounds: &BBox) -> Vec<DVec2> {
    let plane = planes[i].plane;
    if plane.distance(bounds.center()).abs() > reach(bounds, plane.normal) + SAME {
        return Vec::new();
    }
    let c = plane.to_local(bounds.center());
    let r = bounds.diagonal() * 0.6 + 1.0;
    let mut poly: Vec<DVec2> = [(-r, -r), (r, -r), (r, r), (-r, r)]
        .map(|(x, y)| c + DVec2::new(x, y))
        .to_vec();
    for (j, other) in planes.iter().enumerate() {
        let other = other.plane;
        if j == i {
            continue;
        }
        if other.normal.cross(plane.normal).length() < 1e-9 {
            let d = other.distance(plane.origin);
            let same = d.abs() <= SAME;
            // The first of two equal planes makes the cut. Back to back
            // planes leave nothing.
            let twin = same && other.normal.dot(plane.normal) > 0.0;
            if d > SAME || (same && !(twin && i < j)) {
                return Vec::new();
            }
            continue;
        }
        let mut next = Vec::with_capacity(poly.len() + 1);
        for k in 0..poly.len() {
            let (a, b) = (poly[k], poly[(k + 1) % poly.len()]);
            let (da, db) = (
                other.distance(plane.to_world(a)),
                other.distance(plane.to_world(b)),
            );
            if da <= 0.0 {
                next.push(a);
            }
            if (da < 0.0 && db > 0.0) || (da > 0.0 && db < 0.0) {
                next.push(a + (b - a) * (da / (da - db)));
            }
        }
        next.dedup_by(|a, b| a.distance(*b) < SAME);
        if next.len() > 1 && next[0].distance(next[next.len() - 1]) < SAME {
            next.pop();
        }
        poly = next;
        if poly.len() < 3 {
            return Vec::new();
        }
    }
    let area: f64 = (0..poly.len())
        .map(|k| poly[k].perp_dot(poly[(k + 1) % poly.len()]))
        .sum::<f64>()
        * 0.5;
    if area.abs() < 1e-9 {
        return Vec::new();
    }
    poly
}

/// Whether the cut can touch anything in a box.
pub fn crosses(planes: &[CutPlane], bounds: &BBox) -> bool {
    (0..planes.len()).any(|i| !region(planes, i, bounds).is_empty())
}

/// A face the cut exposes.
#[derive(Debug, Clone)]
pub struct CutFace {
    /// Position of the plane it lies in.
    pub plane: usize,
    /// The face alone, sharing nothing with the model.
    pub shape: Shape,
}

/// The faces a cut exposes in one solid, in plane order. Where a plane only
/// touches one of the solid's own faces nothing is cut, so there is no face.
pub fn cut(solid: &Shape, planes: &[CutPlane]) -> Result<Vec<CutFace>, String> {
    let geo = |e: of_geom::GeomError| e.0;
    let mut out = Vec::new();
    let Some(bounds) = solid.bbox() else {
        return Ok(out);
    };
    // The solid's own flat faces, read once and only when something is cut.
    let mut flat: Option<Vec<(u32, DVec3, DVec3)>> = None;
    for (i, p) in planes.iter().enumerate() {
        let poly = region(planes, i, &bounds);
        if poly.is_empty() {
            continue;
        }
        let tool = Profile {
            plane: p.plane,
            faces: vec![ProfileFace {
                outer: (0..poly.len())
                    .map(|k| Curve2::Line {
                        a: poly[k],
                        b: poly[(k + 1) % poly.len()],
                    })
                    .collect(),
                holes: Vec::new(),
            }],
        }
        .to_shape()
        .map_err(geo)?;
        let mut found = solid.boolean(BoolOp::Common, &tool).map_err(geo)?.shape;
        if found.count(Kind::Face) == 0 {
            continue;
        }
        let flat = flat.get_or_insert_with(|| {
            (0..solid.count(Kind::Face))
                .filter_map(|f| solid.face_info(f).ok().map(|info| (f, info)))
                .filter(|(_, info)| info.kind == SurfaceKind::Plane)
                .map(|(f, info)| (f, info.point, info.normal))
                .collect()
        });
        for (f, point, normal) in flat {
            if normal.cross(p.plane.normal).length() > 1e-9 || p.plane.distance(*point).abs() > SAME
            {
                continue;
            }
            let own = solid.sub_shape(Kind::Face, *f).map_err(geo)?;
            found = found.boolean(BoolOp::Cut, &own).map_err(geo)?.shape;
        }
        for f in 0..found.count(Kind::Face) {
            let face = found.sub_shape(Kind::Face, f).map_err(geo)?;
            if face.area() < 1e-9 {
                continue;
            }
            // A copy, so meshing it can't touch the model's edges.
            let shape = face.transform(&DAffine3::IDENTITY).map_err(geo)?.shape;
            out.push(CutFace { plane: i, shape });
        }
    }
    Ok(out)
}
