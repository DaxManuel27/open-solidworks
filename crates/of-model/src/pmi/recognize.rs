//! Recognising manufacturing features from geometry alone, so imported
//! bodies get them too: holes (with counterbores, countersinks and
//! counterdrills), slots, pockets, bosses, widths, notches, planes,
//! cylinders, cones, spheres, chamfers, fillets and patterns of them.
//!
//! Recognition reads surface types, how faces meet (convex or concave
//! edges) and their axes. Results are keyed by the faces' stable names, so
//! [`merge`] keeps IDs and names when the model is rebuilt.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use of_geom::{CurveKind, DVec3, FaceInfo, Kind, Shape, SurfaceKind};

use super::model::{HoleForm, PatternKind, Pmi, PmiFeature, PmiFeatureKind, Recognition};
use crate::{FaceLookup, Ref, State};

/// A feature found in the geometry, by face index.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub kind: PmiFeatureKind,
    pub faces: Vec<u32>,
    /// For a pattern: the indices (into the same list) of its members.
    pub members: Vec<usize>,
    pub pattern: Option<PatternKind>,
}

struct Topo<'a> {
    shape: &'a Shape,
    info: Vec<Option<FaceInfo>>,
    face_edges: Vec<Vec<u32>>,
    edge_faces: Vec<Vec<u32>>,
    convexity: Vec<i8>,
    size: f64,
}

impl Topo<'_> {
    fn neighbours(&self, f: u32) -> BTreeSet<u32> {
        self.face_edges[f as usize]
            .iter()
            .flat_map(|e| self.edge_faces[*e as usize].iter().copied())
            .filter(|g| *g != f)
            .collect()
    }

    /// The edges `a` and `b` share.
    fn shared(&self, a: u32, b: u32) -> Vec<u32> {
        self.face_edges[a as usize]
            .iter()
            .copied()
            .filter(|e| self.edge_faces[*e as usize].contains(&b))
            .collect()
    }

    /// How `a` and `b` meet: 1 convex, -1 concave, 0 tangent, or `None`
    /// when they don't touch.
    fn meet(&self, a: u32, b: u32) -> Option<i8> {
        let e = self.shared(a, b);
        if e.is_empty() {
            return None;
        }
        let sum: i32 = e.iter().map(|e| self.convexity[*e as usize] as i32).sum();
        Some(sum.signum() as i8)
    }

    fn info(&self, f: u32) -> Option<&FaceInfo> {
        self.info[f as usize].as_ref()
    }

    fn tol(&self) -> f64 {
        self.size * 1e-6
    }

    /// Whether a round face is hollow (a hole wall): its outward normal
    /// points toward the axis.
    fn hollow(&self, f: u32) -> bool {
        let i = self.info(f).unwrap();
        let r = radial(i, i.point);
        r.dot(i.normal) < 0.0
    }

    /// The range a face covers along its axis, from its edges' points.
    fn axial_range(&self, f: u32, axis: DVec3, origin: DVec3) -> (f64, f64) {
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for e in &self.face_edges[f as usize] {
            if let Ok(info) = self.shape.edge_info(*e) {
                for p in [info.start, info.end, info.mid] {
                    let t = (p - origin).dot(axis);
                    lo = lo.min(t);
                    hi = hi.max(t);
                }
            }
        }
        (lo, hi)
    }

    /// The angle a round face sweeps about its axis, radians.
    fn sweep(&self, f: u32) -> f64 {
        let i = self.info(f).unwrap();
        let (lo, hi) = self.axial_range(f, i.axis_dir, i.axis_origin);
        let len = hi - lo;
        if i.kind != SurfaceKind::Cylinder || len <= 0.0 || i.radius <= 0.0 {
            return 0.0;
        }
        i.area / (i.radius * len)
    }

    /// The length of a conical face along its slope.
    fn cone_width(&self, f: u32) -> Option<f64> {
        slant_width(self.shape, f, &self.face_edges[f as usize])
    }

    /// Whether every boundary edge of a face is a full circle or a seam.
    fn closed_round(&self, f: u32) -> bool {
        self.face_edges[f as usize].iter().all(|e| {
            self.shape.edge_info(*e).is_ok_and(|i| {
                (i.kind == CurveKind::Circle && i.closed)
                    || self.edge_faces[*e as usize].len() == 1
                    || self.edge_faces[*e as usize].iter().all(|g| *g == f)
            })
        })
    }
}

/// The length along its slope of a conical face cut square to its axis at
/// both ends: its area over the mean length of those two circles.
pub(super) fn slant_width(shape: &Shape, face: u32, edges: &[u32]) -> Option<f64> {
    let mut around: BTreeMap<i64, f64> = BTreeMap::new();
    let info = shape.face_info(face).ok()?;
    for e in edges {
        let e = shape.edge_info(*e).ok()?;
        if e.kind == CurveKind::Circle {
            let at = (e.start - info.axis_origin).dot(info.axis_dir);
            *around.entry((at * 1e6).round() as i64).or_default() += e.length;
        }
    }
    (around.len() == 2).then(|| 2.0 * info.area / around.values().sum::<f64>())
}

/// The part of `p - origin` square to the axis.
fn radial(i: &FaceInfo, p: DVec3) -> DVec3 {
    let d = p - i.axis_origin;
    d - i.axis_dir * d.dot(i.axis_dir)
}

fn parallel(a: DVec3, b: DVec3) -> bool {
    a.normalize().cross(b.normalize()).length() < 1e-6
}

/// Whether two round faces share an axis line.
fn coaxial(a: &FaceInfo, b: &FaceInfo, tol: f64) -> bool {
    if !parallel(a.axis_dir, b.axis_dir) {
        return false;
    }
    let d = b.axis_origin - a.axis_origin;
    (d - a.axis_dir * d.dot(a.axis_dir)).length() < tol.max(1e-7)
}

fn round(k: SurfaceKind) -> bool {
    matches!(k, SurfaceKind::Cylinder | SurfaceKind::Cone)
}

/// Every feature in the model, by face index of [`State::everything`].
pub fn recognize(state: &State, opts: &Recognition) -> Result<Vec<Found>, String> {
    let Some(all) = state.everything() else {
        return Ok(Vec::new());
    };
    let shape = &all.shape;
    let n = shape.count(Kind::Face);
    let topo = Topo {
        shape,
        info: (0..n).map(|f| shape.face_info(f).ok()).collect(),
        face_edges: shape.face_edges(),
        edge_faces: shape.edge_faces(),
        convexity: shape.edge_convexity().map_err(|e| e.0)?,
        size: shape.bbox().map_or(100.0, |b| b.diagonal()),
    };
    let tol = topo.tol() * 10.0;
    let mut used = vec![false; n as usize];
    // Fillet faces may also be part of a pocket's walls.
    let mut fillet = vec![false; n as usize];
    let mut out: Vec<Found> = Vec::new();
    let kind_of = |f: u32| topo.info(f).map_or(SurfaceKind::Other, |i| i.kind);

    // Fillets and chamfers first: they would otherwise read as partial
    // cylinders and narrow planes.
    for f in 0..n {
        let Some(i) = topo.info(f) else { continue };
        let neighbours = topo.neighbours(f);
        let tangent = neighbours
            .iter()
            .filter(|g| topo.meet(f, **g) == Some(0))
            .count();
        let blend = matches!(
            i.kind,
            SurfaceKind::Cylinder | SurfaceKind::Torus | SurfaceKind::Sphere
        ) && tangent >= 2
            && i.radius <= opts.fillet_max
            && (i.kind != SurfaceKind::Cylinder || topo.sweep(f) < std::f64::consts::PI * 0.99);
        if opts.fillets && blend {
            used[f as usize] = true;
            fillet[f as usize] = true;
            out.push(Found {
                kind: PmiFeatureKind::Fillet,
                faces: vec![f],
                members: vec![],
                pattern: None,
            });
            continue;
        }
        if opts.chamfers && i.kind == SurfaceKind::Plane && neighbours.len() >= 2 {
            // A bevel between two faces: tilted to both, both convex, narrow.
            let convex: Vec<u32> = neighbours
                .iter()
                .copied()
                .filter(|g| topo.meet(f, *g) == Some(1))
                .filter(|g| {
                    topo.info(*g).is_some_and(|o| {
                        let a = o.normal.angle_between(i.normal);
                        a > 0.05 && a < std::f64::consts::FRAC_PI_2 - 0.05
                    })
                })
                .collect();
            let longest = topo.face_edges[f as usize]
                .iter()
                .filter_map(|e| shape.edge_info(*e).ok())
                .map(|e| e.length)
                .fold(0.0, f64::max);
            let width = if longest > 0.0 {
                i.area / longest
            } else {
                f64::INFINITY
            };
            let pair = convex.iter().any(|a| {
                convex.iter().any(|b| {
                    a != b
                        && topo.info(*a).zip(topo.info(*b)).is_some_and(|(x, y)| {
                            x.normal.angle_between(y.normal) > std::f64::consts::FRAC_PI_4
                        })
                })
            });
            if pair && width <= opts.chamfer_max {
                used[f as usize] = true;
                out.push(Found {
                    kind: PmiFeatureKind::Chamfer,
                    faces: vec![f],
                    members: vec![],
                    pattern: None,
                });
            }
        }
        // On a turned part or a boss the bevel is a cone between a
        // cylinder and the end face it leads to.
        if opts.chamfers && i.kind == SurfaceKind::Cone && !topo.hollow(f) {
            let convex: Vec<&FaceInfo> = neighbours
                .iter()
                .filter(|g| topo.meet(f, **g) == Some(1))
                .filter_map(|g| topo.info(*g))
                .collect();
            let end = convex
                .iter()
                .any(|o| o.kind == SurfaceKind::Plane && parallel(o.normal, i.axis_dir));
            let side = convex
                .iter()
                .any(|o| o.kind == SurfaceKind::Cylinder && coaxial(o, i, tol));
            if end && side && topo.cone_width(f).is_some_and(|w| w <= opts.chamfer_max) {
                used[f as usize] = true;
                out.push(Found {
                    kind: PmiFeatureKind::Chamfer,
                    faces: vec![f],
                    members: vec![],
                    pattern: None,
                });
            }
        }
    }

    // Round groups: coaxial cylinders and cones of the same hand, joined
    // directly or through annular steps.
    let rounds: Vec<u32> = (0..n)
        .filter(|f| !used[*f as usize] && round(kind_of(*f)))
        .collect();
    let mut parent: BTreeMap<u32, u32> = rounds.iter().map(|f| (*f, *f)).collect();
    fn find(p: &mut BTreeMap<u32, u32>, f: u32) -> u32 {
        let q = p[&f];
        if q == f {
            return f;
        }
        let r = find(p, q);
        p.insert(f, r);
        r
    }
    for (k, a) in rounds.iter().enumerate() {
        for b in &rounds[k + 1..] {
            let (ia, ib) = (topo.info(*a).unwrap(), topo.info(*b).unwrap());
            if topo.hollow(*a) != topo.hollow(*b) || !coaxial(ia, ib, tol) {
                continue;
            }
            // Steps join a hole's counterbore or countersink to it; outside,
            // each diameter of a stepped shaft is a feature of its own.
            let same_round = ia.kind == ib.kind && (ia.radius - ib.radius).abs() < tol;
            if !topo.hollow(*a) && !same_round {
                continue;
            }
            let near = topo.meet(*a, *b).is_some()
                || topo
                    .neighbours(*a)
                    .intersection(&topo.neighbours(*b))
                    .any(|s| {
                        topo.info(*s).is_some_and(|si| {
                            si.kind == SurfaceKind::Plane && parallel(si.normal, ia.axis_dir)
                        })
                    });
            if near {
                let (ra, rb) = (find(&mut parent, *a), find(&mut parent, *b));
                parent.insert(ra, rb);
            }
        }
    }
    let mut groups: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    for f in &rounds {
        let r = find(&mut parent, *f);
        groups.entry(r).or_default().push(*f);
    }
    let full = |faces: &[u32]| -> bool {
        // The cylinders of each radius together go all the way round, or a
        // cone does.
        let mut by_radius: BTreeMap<i64, f64> = BTreeMap::new();
        for f in faces {
            let i = topo.info(*f).unwrap();
            if i.kind == SurfaceKind::Cone && !topo.hollow(*f) && topo.closed_round(*f) {
                return true;
            }
            if i.kind == SurfaceKind::Cylinder {
                *by_radius
                    .entry((i.radius * 1e4).round() as i64)
                    .or_default() += if topo.closed_round(*f) {
                    std::f64::consts::TAU
                } else {
                    topo.sweep(*f)
                };
            }
        }
        by_radius
            .values()
            .any(|a| *a > std::f64::consts::TAU * 0.98)
    };
    let mut half_cylinders: Vec<u32> = Vec::new();
    for faces in groups.values() {
        let first = topo.info(faces[0]).unwrap();
        let hollow = topo.hollow(faces[0]);
        if !full(faces) {
            // Half cylinders may be slot ends.
            for f in faces {
                if kind_of(*f) == SurfaceKind::Cylinder && topo.hollow(*f) {
                    half_cylinders.push(*f);
                }
            }
            continue;
        }
        let axis = first.axis_dir;
        // Steps between radii, and a bottom, join the feature.
        let mut members: BTreeSet<u32> = faces.iter().copied().collect();
        let mut bottom = false;
        for f in faces {
            for g in topo.neighbours(*f) {
                let Some(gi) = topo.info(g) else { continue };
                if gi.kind != SurfaceKind::Plane || !parallel(gi.normal, axis) {
                    continue;
                }
                // A step joins two of the group's faces; a floor is a disk
                // inside the smallest radius.
                let touching: Vec<u32> = topo
                    .neighbours(g)
                    .into_iter()
                    .filter(|h| faces.contains(h))
                    .collect();
                let inner = topo.neighbours(g).iter().all(|h| faces.contains(h));
                let radii: BTreeSet<i64> = touching
                    .iter()
                    .map(|h| (topo.info(*h).unwrap().radius * 1e4).round() as i64)
                    .collect();
                if hollow && radii.len() >= 2 {
                    // An annulus between two radii of the same hole.
                    members.insert(g);
                } else if hollow && inner && topo.meet(*f, g) == Some(-1) {
                    members.insert(g);
                    bottom = true;
                }
            }
        }
        let cones = faces
            .iter()
            .filter(|f| kind_of(**f) == SurfaceKind::Cone)
            .count();
        // A cone at the far end of a blind hole is its drill point.
        let drill_point = hollow
            && faces.iter().any(|f| {
                kind_of(*f) == SurfaceKind::Cone
                    && topo.neighbours(*f).iter().all(|g| members.contains(g))
            });
        let radii: BTreeSet<i64> = faces
            .iter()
            .filter(|f| kind_of(**f) == SurfaceKind::Cylinder)
            .map(|f| (topo.info(*f).unwrap().radius * 1e4).round() as i64)
            .collect();
        for m in &members {
            used[*m as usize] = true;
        }
        let faces: Vec<u32> = members.into_iter().collect();
        let kind = if hollow {
            if !opts.holes {
                continue;
            }
            let entry_cones = cones - usize::from(drill_point);
            let form = match (radii.len(), entry_cones) {
                (r, c) if r >= 2 && c >= 1 => HoleForm::Counterdrill,
                (r, _) if r >= 2 => HoleForm::Counterbore,
                (_, c) if c >= 1 => HoleForm::Countersink,
                _ => HoleForm::Simple,
            };
            PmiFeatureKind::Hole {
                form,
                through: !bottom && !drill_point,
                thread: thread_for(state, first),
            }
        } else if cones > 0 && radii.is_empty() {
            if !opts.cones {
                continue;
            }
            PmiFeatureKind::Cone
        } else {
            // A convex cylinder standing on a plane is a boss; one making
            // up the outside of a turned part is a cylinder, and so is the
            // bottom of a groove, with a shoulder at each end.
            let shoulders: Vec<f64> = faces
                .iter()
                .flat_map(|f| {
                    let topo = &topo;
                    topo.neighbours(*f)
                        .into_iter()
                        .filter(move |g| topo.meet(*f, *g) == Some(-1))
                })
                .filter_map(|g| topo.info(g))
                .filter(|gi| gi.kind == SurfaceKind::Plane && parallel(gi.normal, axis))
                .map(|gi| gi.normal.dot(axis))
                .collect();
            let boss = !shoulders.is_empty()
                && (shoulders.iter().all(|d| *d > 0.0) || shoulders.iter().all(|d| *d < 0.0));
            if boss && opts.bosses {
                PmiFeatureKind::Boss
            } else if opts.cylinders {
                PmiFeatureKind::Cylinder
            } else {
                continue;
            }
        };
        out.push(Found {
            kind,
            faces,
            members: vec![],
            pattern: None,
        });
    }

    // Slots: two hollow half cylinders of one radius with parallel axes,
    // joined by two parallel walls.
    let mut paired = BTreeSet::new();
    for (k, a) in half_cylinders.iter().enumerate() {
        for b in &half_cylinders[k + 1..] {
            if paired.contains(a) || paired.contains(b) {
                continue;
            }
            let (ia, ib) = (topo.info(*a).unwrap(), topo.info(*b).unwrap());
            if !parallel(ia.axis_dir, ib.axis_dir) || (ia.radius - ib.radius).abs() > tol {
                continue;
            }
            let walls: Vec<u32> = topo
                .neighbours(*a)
                .intersection(&topo.neighbours(*b))
                .copied()
                .filter(|w| {
                    topo.info(*w).is_some_and(|wi| {
                        wi.kind == SurfaceKind::Plane && wi.normal.dot(ia.axis_dir).abs() < 1e-6
                    })
                })
                .collect();
            if walls.len() != 2 || !opts.slots {
                continue;
            }
            let floor = topo
                .neighbours(walls[0])
                .intersection(&topo.neighbours(walls[1]))
                .copied()
                .find(|g| {
                    *g != *a
                        && *g != *b
                        && topo.info(*g).is_some_and(|gi| {
                            gi.kind == SurfaceKind::Plane && parallel(gi.normal, ia.axis_dir)
                        })
                        && topo.meet(walls[0], *g) == Some(-1)
                });
            let mut faces = vec![*a, *b, walls[0], walls[1]];
            faces.extend(floor);
            for f in &faces {
                used[*f as usize] = true;
            }
            paired.insert(*a);
            paired.insert(*b);
            faces.sort_unstable();
            out.push(Found {
                kind: PmiFeatureKind::Slot {
                    through: floor.is_none(),
                },
                faces,
                members: vec![],
                pattern: None,
            });
        }
    }

    // Pockets: walls joined by concave edges into a closed loop around an
    // axis, with a floor or through the part.
    let planar_free: Vec<u32> = (0..n)
        .filter(|f| !used[*f as usize] && kind_of(*f) != SurfaceKind::Other)
        .collect();
    if opts.pockets {
        let mut seen = BTreeSet::new();
        for start in &planar_free {
            if seen.contains(start) {
                continue;
            }
            // Grow a ring of walls joined by concave or tangent edges.
            let si = topo.info(*start).unwrap();
            if si.kind != SurfaceKind::Plane {
                continue;
            }
            let mut ring = vec![*start];
            let mut set: BTreeSet<u32> = [*start].into();
            let mut axis: Option<DVec3> = None;
            let mut stack = vec![*start];
            while let Some(f) = stack.pop() {
                for g in topo.neighbours(f) {
                    if set.contains(&g) || (used[g as usize] && !fillet[g as usize]) {
                        continue;
                    }
                    let Some(gi) = topo.info(g) else { continue };
                    let meet = topo.meet(f, g);
                    if meet != Some(-1) && meet != Some(0) {
                        continue;
                    }
                    // Walls all stand square to one direction.
                    let fi = topo.info(f).unwrap();
                    let dir = if gi.kind == SurfaceKind::Plane && fi.kind == SurfaceKind::Plane {
                        fi.normal.cross(gi.normal)
                    } else if round(gi.kind) {
                        gi.axis_dir
                    } else {
                        continue;
                    };
                    if dir.length() < 1e-6 {
                        continue;
                    }
                    match axis {
                        None => axis = Some(dir.normalize()),
                        Some(a) if parallel(a, dir) => {}
                        _ => continue,
                    }
                    set.insert(g);
                    ring.push(g);
                    stack.push(g);
                }
            }
            let Some(axis) = axis else { continue };
            if ring.len() < 3 {
                continue;
            }
            // Closed: each wall touches two others of the ring.
            let closed = ring.iter().all(|f| {
                topo.neighbours(*f)
                    .iter()
                    .filter(|g| set.contains(g))
                    .count()
                    >= 2
            });
            if !closed {
                continue;
            }
            // Walls face inward: hollow around the ring's centre.
            let centre = ring
                .iter()
                .map(|f| topo.info(*f).unwrap().centroid)
                .sum::<DVec3>()
                / ring.len() as f64;
            let inward = ring.iter().all(|f| {
                let i = topo.info(*f).unwrap();
                let to = centre - i.centroid;
                let to = to - axis * to.dot(axis);
                i.kind != SurfaceKind::Plane || i.normal.dot(to) > 0.0
            });
            if !inward {
                continue;
            }
            let floor = ring
                .iter()
                .flat_map(|f| topo.neighbours(*f))
                .filter(|g| !set.contains(g))
                .find(|g| {
                    topo.info(*g).is_some_and(|gi| {
                        gi.kind == SurfaceKind::Plane
                            && parallel(gi.normal, axis)
                            && ring.iter().all(|f| topo.meet(*f, *g) == Some(-1))
                    })
                });
            for f in &ring {
                seen.insert(*f);
                used[*f as usize] = true;
            }
            let mut faces = ring.clone();
            if let Some(fl) = floor {
                used[fl as usize] = true;
                faces.push(fl);
            }
            faces.sort_unstable();
            out.push(Found {
                kind: PmiFeatureKind::Pocket {
                    through: floor.is_none(),
                },
                faces,
                members: vec![],
                pattern: None,
            });
        }
    }

    // Widths and notches: two parallel planes facing away from each other
    // (a width) or toward each other (a notch).
    let planes: Vec<u32> = (0..n)
        .filter(|f| !used[*f as usize] && kind_of(*f) == SurfaceKind::Plane)
        .collect();
    let mut taken = BTreeSet::new();
    for a in &planes {
        if taken.contains(a) {
            continue;
        }
        let ia = topo.info(*a).unwrap();
        let mut best: Option<(u32, f64, bool)> = None;
        for b in &planes {
            if a == b || taken.contains(b) {
                continue;
            }
            let ib = topo.info(*b).unwrap();
            if ia.normal.dot(ib.normal) > -1.0 + 1e-9 {
                continue;
            }
            let gap = (ib.point - ia.point).dot(ia.normal);
            if gap.abs() < tol {
                continue;
            }
            // Facing away: b lies behind a (material between).
            let away = gap < 0.0;
            if best.is_none_or(|(_, d, _)| gap.abs() < d) {
                best = Some((*b, gap.abs(), away));
            }
        }
        let Some((b, _, away)) = best else { continue };
        // Notches need a floor joining both walls.
        let kind = if away {
            if !opts.widths {
                continue;
            }
            PmiFeatureKind::Width
        } else {
            let floor = topo
                .neighbours(*a)
                .intersection(&topo.neighbours(b))
                .any(|g| topo.meet(*a, *g) == Some(-1));
            if !floor || !opts.notches {
                continue;
            }
            PmiFeatureKind::Notch
        };
        taken.insert(*a);
        taken.insert(b);
        let mut faces = vec![*a, b];
        faces.sort_unstable();
        out.push(Found {
            kind,
            faces,
            members: vec![],
            pattern: None,
        });
    }
    for f in &taken {
        used[*f as usize] = true;
    }

    // Everything left is a plane, sphere or plain surface.
    for f in 0..n {
        if used[f as usize] {
            continue;
        }
        let kind = match kind_of(f) {
            SurfaceKind::Plane if opts.planes => PmiFeatureKind::Plane,
            SurfaceKind::Sphere => PmiFeatureKind::Sphere,
            SurfaceKind::Plane => continue,
            _ => PmiFeatureKind::Surface,
        };
        out.push(Found {
            kind,
            faces: vec![f],
            members: vec![],
            pattern: None,
        });
    }

    if opts.patterns {
        patterns(&topo, &mut out);
    }
    Ok(out)
}

/// A hole's thread from cosmetic threads or tapped Hole Wizard holes on
/// its axis.
fn thread_for(state: &State, hole: &FaceInfo) -> Option<String> {
    let on_axis =
        |p: DVec3, dir: DVec3| parallel(dir, hole.axis_dir) && radial(hole, p).length() < 1e-4;
    for threads in state.hole_threads.values() {
        for t in threads {
            if on_axis(t.start, t.axis) {
                return Some(format!("{}x{}", t.size, t.pitch));
            }
        }
    }
    None
}

/// The point features are placed by: hole and boss axes at their entry,
/// otherwise the centroid of the faces.
fn anchor(topo: &Topo, f: &Found) -> Option<(DVec3, DVec3)> {
    let first = topo.info(*f.faces.first()?)?;
    if round(first.kind) {
        let c = f
            .faces
            .iter()
            .filter_map(|g| topo.info(*g))
            .map(|i| i.centroid)
            .sum::<DVec3>()
            / f.faces.len() as f64;
        let d = c - first.axis_origin;
        return Some((
            first.axis_origin + first.axis_dir * d.dot(first.axis_dir),
            first.axis_dir,
        ));
    }
    Some((first.centroid, first.normal))
}

/// A signature for "the same feature": kind and sizes.
fn signature(topo: &Topo, f: &Found) -> Option<String> {
    let radii: Vec<i64> = f
        .faces
        .iter()
        .filter_map(|g| topo.info(*g))
        .filter(|i| round(i.kind))
        .map(|i| (i.radius * 1e3).round() as i64)
        .collect();
    let areas: i64 = f
        .faces
        .iter()
        .filter_map(|g| topo.info(*g))
        .map(|i| (i.area * 1e2).round() as i64)
        .sum();
    match f.kind {
        PmiFeatureKind::Hole { .. } | PmiFeatureKind::Boss | PmiFeatureKind::Slot { .. } => {
            Some(format!("{:?}|{radii:?}|{areas}", f.kind))
        }
        _ => None,
    }
}

/// Group equal holes, bosses and slots on a line or circle into patterns.
fn patterns(topo: &Topo, out: &mut Vec<Found>) {
    let mut by_sig: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, f) in out.iter().enumerate() {
        if let Some(s) = signature(topo, f) {
            by_sig.entry(s).or_default().push(i);
        }
    }
    let tol = topo.tol() * 100.0;
    let mut extra = Vec::new();
    for members in by_sig.values() {
        if members.len() < 2 {
            continue;
        }
        let Some(pts): Option<Vec<(DVec3, DVec3)>> =
            members.iter().map(|i| anchor(topo, &out[*i])).collect()
        else {
            continue;
        };
        let p0 = pts[0].0;
        // Linear: every point on the line through the first two.
        let dir = (pts[1].0 - p0).normalize_or_zero();
        let linear = dir != DVec3::ZERO
            && pts.iter().all(|(p, _)| {
                let d = *p - p0;
                (d - dir * d.dot(dir)).length() < tol
            });
        // A grid: points on rows and columns along two directions.
        let grid =
            !linear && pts.len() >= 4 && is_grid(&pts.iter().map(|p| p.0).collect::<Vec<_>>(), tol);
        let linear = linear || grid;
        // Polar: equidistant from a centre on the common axis.
        let polar = !linear && pts.len() >= 3 && {
            let (a, b, c) = (pts[0].0, pts[1].0, pts[2].0);
            match circle_centre(a, b, c) {
                Some(o) => {
                    let r = (a - o).length();
                    pts.iter().all(|(p, _)| ((*p - o).length() - r).abs() < tol)
                }
                None => false,
            }
        };
        if !(linear || polar) {
            continue;
        }
        let mut faces: Vec<u32> = members.iter().flat_map(|i| out[*i].faces.clone()).collect();
        faces.sort_unstable();
        extra.push(Found {
            kind: out[members[0]].kind.clone(),
            faces,
            members: members.clone(),
            pattern: Some(if linear {
                PatternKind::Linear
            } else {
                PatternKind::Polar
            }),
        });
    }
    out.extend(extra);
}

/// Whether points lie on a rectangular grid: the distinct coordinates
/// along two square directions multiply to the point count.
fn is_grid(pts: &[DVec3], tol: f64) -> bool {
    let p0 = pts[0];
    let Some(q) = pts[1..]
        .iter()
        .min_by(|a, b| (**a - p0).length().total_cmp(&(**b - p0).length()))
    else {
        return false;
    };
    let u = (*q - p0).normalize_or_zero();
    // The second direction: from p0 to the nearest point off the u line.
    let Some(v) = pts
        .iter()
        .map(|p| {
            let d = *p - p0;
            d - u * d.dot(u)
        })
        .filter(|d| d.length() > tol)
        .min_by(|a, b| a.length().total_cmp(&b.length()))
        .map(|d| d.normalize())
    else {
        return false;
    };
    let distinct = |axis: DVec3| {
        let mut values: Vec<f64> = pts.iter().map(|p| (*p - p0).dot(axis)).collect();
        values.sort_by(|a, b| a.total_cmp(b));
        values.dedup_by(|a, b| (*a - *b).abs() < tol);
        values.len()
    };
    let flat = pts.iter().all(|p| {
        let d = *p - p0;
        (d - u * d.dot(u) - v * d.dot(v)).length() < tol
    });
    flat && distinct(u) * distinct(v) == pts.len()
}

fn circle_centre(a: DVec3, b: DVec3, c: DVec3) -> Option<DVec3> {
    let (ab, ac) = (b - a, c - a);
    let n = ab.cross(ac);
    let d = 2.0 * n.length_squared();
    if d < 1e-18 {
        return None;
    }
    let o = (n.cross(ab) * ac.length_squared() + ac.cross(n) * ab.length_squared()) / d;
    Some(a + o)
}

/// Merge recognised features into the document's: features whose faces
/// match keep their IDs and names; new ones get new IDs. Hand-made features
/// are kept as they are. Returns the IDs of new features.
pub fn merge(pmi: &mut Pmi, state: &State, found: &[Found]) -> Vec<u32> {
    let names = |faces: &[u32]| -> Vec<Ref> {
        faces
            .iter()
            .filter_map(|f| state.ref_for(Kind::Face, *f))
            .collect()
    };
    let key = |refs: &[Ref]| -> BTreeSet<String> {
        refs.iter()
            .filter_map(|r| match r {
                Ref::Face { name } => Some(name.clone()),
                Ref::BodyTopology { name, .. } => Some(name.clone()),
                _ => None,
            })
            .collect()
    };
    let mut new_ids = Vec::new();
    let mut kept: Vec<PmiFeature> = pmi.features.iter().filter(|f| f.manual).cloned().collect();
    // IDs of found features, for pattern members.
    let mut ids: Vec<u32> = Vec::with_capacity(found.len());
    let referenced: BTreeSet<u32> = pmi
        .annotations
        .iter()
        .flat_map(|a| a.kind.features())
        .collect();
    let old: Vec<PmiFeature> = pmi.features.iter().filter(|f| !f.manual).cloned().collect();
    // The old features by faces, and the last number each base name has used.
    let mut by_faces: HashMap<BTreeSet<String>, Vec<&PmiFeature>> = HashMap::new();
    for o in &old {
        by_faces.entry(key(&o.faces)).or_default().push(o);
    }
    let mut numbers: HashMap<&'static str, u32> = HashMap::new();
    let mut matched = BTreeSet::new();
    for f in found {
        let faces = names(&f.faces);
        let same = by_faces.get(&key(&faces)).and_then(|same| {
            same.iter().find(|o| {
                !matched.contains(&o.id)
                    && std::mem::discriminant(&o.kind) == std::mem::discriminant(&f.kind)
                    && o.pattern == f.pattern
            })
        });
        let (id, name) = match same {
            Some(o) => {
                matched.insert(o.id);
                (o.id, o.name.clone())
            }
            None => {
                let id = pmi.take_id();
                let base = f.kind.base_name();
                let name = match &f.pattern {
                    Some(_) => format!("{base} Pattern{id}"),
                    None => {
                        // `pmi` still holds every feature from before.
                        let n = numbers
                            .entry(base)
                            .or_insert_with(|| pmi.last_number(&f.kind));
                        *n += 1;
                        format!("{base}{n}")
                    }
                };
                new_ids.push(id);
                (id, name)
            }
        };
        ids.push(id);
        kept.push(PmiFeature {
            id,
            name,
            kind: f.kind.clone(),
            faces,
            members: vec![],
            pattern: f.pattern.clone(),
            manual: false,
        });
    }
    // Pattern members by the IDs just assigned.
    let base = kept.len() - found.len();
    for (i, f) in found.iter().enumerate() {
        kept[base + i].members = f.members.iter().map(|m| ids[*m]).collect();
    }
    // Features annotations still use stay, so their annotations can show
    // as dangling rather than vanish.
    for o in &old {
        if !matched.contains(&o.id) && referenced.contains(&o.id) {
            kept.push(o.clone());
        }
    }
    pmi.features = kept;
    new_ids
}

/// Face indices of a feature's faces in the model as it is now; `None`
/// when any of them is gone.
pub fn resolve_faces(lookup: &mut FaceLookup, feature: &PmiFeature) -> Option<Vec<u32>> {
    feature.faces.iter().map(|r| lookup.index(r)).collect()
}
