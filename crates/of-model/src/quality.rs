//! Surface quality analyses: curvature, wall thickness, continuity along
//! edges, curvature combs, symmetry and draft as a continuous field. Like
//! every analysis they are queries and never change the model.
//!
//! Field analyses return their own tessellation, which may be finer than the
//! display's, with one value per vertex; the viewport draws it in place of the
//! body while the analysis is open.

use of_geom::{DVec3, Kind, Plane, Shape};
use of_mesh::TriMesh;
use of_mesh::bvh::Bvh;
use serde::{Deserialize, Serialize};

use crate::progress;

/// Triangles to colour: positions, normals, indices and each face's
/// triangle range, as the display mesh has them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FieldMesh {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    pub face_ranges: Vec<u32>,
}

impl FieldMesh {
    pub fn vertex_count(&self) -> usize {
        self.positions.len() / 3
    }

    fn position(&self, i: usize) -> DVec3 {
        DVec3::new(
            self.positions[3 * i] as f64,
            self.positions[3 * i + 1] as f64,
            self.positions[3 * i + 2] as f64,
        )
    }

    fn normal(&self, i: usize) -> DVec3 {
        DVec3::new(
            self.normals[3 * i] as f64,
            self.normals[3 * i + 1] as f64,
            self.normals[3 * i + 2] as f64,
        )
    }

    /// The same triangles as a [`TriMesh`] with faces as groups.
    fn trimesh(&self) -> TriMesh {
        let positions = (0..self.vertex_count()).map(|i| self.position(i)).collect();
        let triangles: Vec<[u32; 3]> = self
            .indices
            .chunks_exact(3)
            .map(|t| [t[0], t[1], t[2]])
            .collect();
        let mut groups = vec![0u32; triangles.len()];
        for f in 0..self.face_ranges.len().saturating_sub(1) {
            let (a, b) = (
                self.face_ranges[f] as usize,
                self.face_ranges[f + 1] as usize,
            );
            for g in &mut groups[a..b] {
                *g = f as u32;
            }
        }
        TriMesh {
            positions,
            triangles,
            colors: None,
            groups,
        }
    }
}

/// One value per vertex of a mesh.
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub mesh: FieldMesh,
    pub values: Vec<f32>,
    /// Smallest and largest finite value.
    pub min: f64,
    pub max: f64,
}

impl Field {
    fn new(mesh: FieldMesh, values: Vec<f32>) -> Field {
        let (min, max) = values
            .iter()
            .filter(|v| v.is_finite())
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
                (lo.min(*v as f64), hi.max(*v as f64))
            });
        Field {
            mesh,
            values,
            min: if min.is_finite() { min } else { 0.0 },
            max: if max.is_finite() { max } else { 0.0 },
        }
    }
}

/// Tessellation tolerances for an analysis: `precision` 0 is the display's,
/// 1 is about ten times finer.
pub fn tolerances(shape: &Shape, precision: f64) -> (f64, f64) {
    let size = shape.bbox().map(|b| b.diagonal()).unwrap_or(100.0);
    let p = precision.clamp(0.0, 1.0);
    let linear = (size * 0.0008 * (1.0 - 0.9 * p)).clamp(0.0005, 0.5);
    let angular = 0.35 - 0.27 * p;
    (linear, angular)
}

/// The analysis tessellation of `shape`.
pub fn field_mesh(shape: &Shape, precision: f64) -> Result<FieldMesh, String> {
    let (linear, angular) = tolerances(shape, precision);
    let m = shape.mesh(linear, angular).map_err(|e| e.0)?;
    Ok(FieldMesh {
        positions: m.positions,
        normals: m.normals,
        indices: m.indices,
        face_ranges: m.face_tri_start,
    })
}

/// Split triangles until no edge is longer than `max_edge`, so planar faces
/// have points inside them to measure at. Midpoints are shared between the
/// triangles of a face; normals are interpolated.
pub fn refine(mesh: &mut FieldMesh, max_edge: f64) {
    if max_edge.is_nan() || max_edge <= 0.0 {
        return;
    }
    let limit2 = (max_edge * max_edge) as f32;
    let faces = mesh.face_ranges.len().saturating_sub(1);
    let mut indices = Vec::with_capacity(mesh.indices.len());
    let mut ranges = Vec::with_capacity(mesh.face_ranges.len());
    ranges.push(0u32);
    for f in 0..faces {
        let (a, b) = (
            mesh.face_ranges[f] as usize,
            mesh.face_ranges[f + 1] as usize,
        );
        let mut work: Vec<[u32; 3]> = mesh.indices[3 * a..3 * b]
            .chunks_exact(3)
            .map(|t| [t[0], t[1], t[2]])
            .collect();
        let mut mids: std::collections::HashMap<(u32, u32), u32> = Default::default();
        // Bound the work: a face never grows past this many triangles.
        let cap = 200_000usize;
        loop {
            let mut next = Vec::with_capacity(work.len() * 4);
            let mut split = false;
            for t in &work {
                let len2 = |i: u32, j: u32| {
                    let (i, j) = (3 * i as usize, 3 * j as usize);
                    let d = [
                        mesh.positions[i] - mesh.positions[j],
                        mesh.positions[i + 1] - mesh.positions[j + 1],
                        mesh.positions[i + 2] - mesh.positions[j + 2],
                    ];
                    d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
                };
                let long = len2(t[0], t[1]).max(len2(t[1], t[2])).max(len2(t[2], t[0]));
                if long <= limit2 || work.len() * 4 > cap {
                    next.push(*t);
                    continue;
                }
                split = true;
                let mut mid = |i: u32, j: u32| -> u32 {
                    *mids.entry((i.min(j), i.max(j))).or_insert_with(|| {
                        let (ii, jj) = (3 * i as usize, 3 * j as usize);
                        for k in 0..3 {
                            let v = 0.5 * (mesh.positions[ii + k] + mesh.positions[jj + k]);
                            mesh.positions.push(v);
                        }
                        let n = [
                            mesh.normals[ii] + mesh.normals[jj],
                            mesh.normals[ii + 1] + mesh.normals[jj + 1],
                            mesh.normals[ii + 2] + mesh.normals[jj + 2],
                        ];
                        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-12);
                        mesh.normals.extend(n.map(|c| c / l));
                        (mesh.positions.len() / 3 - 1) as u32
                    })
                };
                let (ab, bc, ca) = (mid(t[0], t[1]), mid(t[1], t[2]), mid(t[2], t[0]));
                next.extend([[t[0], ab, ca], [ab, t[1], bc], [ca, bc, t[2]], [ab, bc, ca]]);
            }
            work = next;
            if !split {
                break;
            }
        }
        indices.extend(work.iter().flatten());
        ranges.push((indices.len() / 3) as u32);
    }
    mesh.indices = indices;
    mesh.face_ranges = ranges;
}

/// Edge length for a measuring resolution: `precision` 0 is coarse (1/20
/// of the model), 1 fine (1/200).
pub fn sample_spacing(shape: &Shape, precision: f64) -> f64 {
    let size = shape.bbox().map(|b| b.diagonal()).unwrap_or(100.0);
    let p = precision.clamp(0.0, 1.0);
    size / (20.0 + 180.0 * p)
}

/// Which curvature to show.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CurvatureKind {
    /// Product of the principal curvatures, 1/mm²: zero on developable faces.
    Gaussian,
    /// Mean of the principal curvatures, 1/mm.
    Mean,
    Minimum,
    Maximum,
}

/// Fill NaNs (curvature at poles and apexes) from their neighbours.
fn fill_gaps(values: &mut [f32], indices: &[u32]) {
    for _ in 0..4 {
        let mut sums = vec![(0.0f32, 0u32); values.len()];
        let mut any = false;
        for t in indices.chunks_exact(3) {
            for (i, j) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let (i, j) = (i as usize, j as usize);
                if values[i].is_nan() && values[j].is_finite() {
                    sums[i].0 += values[j];
                    sums[i].1 += 1;
                }
                if values[j].is_nan() && values[i].is_finite() {
                    sums[j].0 += values[i];
                    sums[j].1 += 1;
                }
            }
        }
        for (v, (s, n)) in values.iter_mut().zip(sums) {
            if v.is_nan() {
                if n > 0 {
                    *v = s / n as f32;
                } else {
                    any = true;
                }
            }
        }
        if !any {
            return;
        }
    }
    for v in values.iter_mut() {
        if v.is_nan() {
            *v = 0.0;
        }
    }
}

/// Exact curvature at every vertex of the analysis tessellation.
pub fn curvature(shape: &Shape, kind: CurvatureKind, precision: f64) -> Result<Field, String> {
    let (linear, angular) = tolerances(shape, precision);
    let mesh = field_mesh(shape, precision)?;
    let k = shape.vertex_curvatures(linear, angular).map_err(|e| e.0)?;
    if k.len() != mesh.vertex_count() {
        return Err("the curvature samples don't match the tessellation".into());
    }
    let mut values: Vec<f32> = k
        .iter()
        .map(|[a, b]| {
            (match kind {
                CurvatureKind::Gaussian => a * b,
                CurvatureKind::Mean => 0.5 * (a + b),
                CurvatureKind::Minimum => *a,
                CurvatureKind::Maximum => *b,
            }) as f32
        })
        .collect();
    fill_gaps(&mut values, &mesh.indices);
    Ok(Field::new(mesh, values))
}

/// How thickness is measured.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum ThicknessMethod {
    /// Straight through the wall along the inward normal.
    #[default]
    Ray,
    /// The diameter of the largest ball inside the wall that touches the
    /// point; more honest at corners and ribs.
    Sphere,
}

/// Whether thin or thick regions are reported.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum ThicknessMode {
    #[default]
    Thin,
    Thick,
}

/// A connected region thinner (or thicker) than the target.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Region {
    /// Faces the region touches, as indices of the analysed shape.
    pub faces: Vec<u32>,
    /// mm².
    pub area: f64,
    /// Approximate volume: area times mean thickness, mm³.
    pub volume: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Thickness {
    pub field: Field,
    pub regions: Vec<Region>,
    /// How far a reading can be off: twice the tessellation's chord
    /// deviation. Readings this close to the target count as on target.
    pub accuracy: f64,
}

/// Run `f` over `0..n` on every core. Workers take small chunks from a
/// shared queue and stop as soon as the request is cancelled; this thread
/// reports progress meanwhile.
fn parallel<T: Send + Default + Clone>(
    n: usize,
    message: &str,
    f: impl Fn(usize) -> T + Sync,
) -> Result<Vec<T>, String> {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    const CHUNK: usize = 64;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 32);
    progress::check()?;
    let cancel = progress::cancel_flag();
    let stop = AtomicBool::new(false);
    let done = AtomicUsize::new(0);
    let mut out = vec![T::default(); n];
    let queue = Mutex::new(out.chunks_mut(CHUNK).enumerate());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    let Some((c, chunk)) = queue.lock().map_or(None, |mut q| q.next()) else {
                        return;
                    };
                    for (i, slot) in chunk.iter_mut().enumerate() {
                        // Each item can be slow; stop between them.
                        if stop.load(Ordering::Relaxed) {
                            return;
                        }
                        *slot = f(c * CHUNK + i);
                    }
                    done.fetch_add(chunk.len(), Ordering::Relaxed);
                }
            });
        }
        // Report and watch for cancellation until the workers finish.
        while done.load(Ordering::Relaxed) < n {
            if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
                stop.store(true, Ordering::Relaxed);
                return;
            }
            progress::report(
                done.load(Ordering::Relaxed) as f64 / n.max(1) as f64,
                message,
            );
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
    });
    progress::check()?;
    Ok(out)
}

/// Wall thickness at every vertex, with the regions under (or over) the
/// target.
pub fn thickness(
    shape: &Shape,
    method: ThicknessMethod,
    target: f64,
    mode: ThicknessMode,
    precision: f64,
    corners_zero: bool,
) -> Result<Thickness, String> {
    if target.is_nan() || target <= 0.0 {
        return Err("the target thickness must be positive".into());
    }
    if shape.count(Kind::Solid) == 0 {
        return Err("thickness analysis needs a solid".into());
    }
    progress::report(0.0, "Tessellating");
    let mut mesh = field_mesh(shape, precision)?;
    progress::check()?;
    refine(&mut mesh, sample_spacing(shape, precision));
    progress::check()?;
    let tri = mesh.trimesh();
    let bvh = Bvh::new(&tri);
    progress::check()?;
    let size = shape.bbox().map(|b| b.diagonal()).unwrap_or(100.0);
    let eps = (size * 1e-6).max(1e-6);
    let ray = |p: DVec3, inward: DVec3| -> f64 {
        bvh.ray(p + inward * eps, inward, eps)
            .map_or(f64::NAN, |h| h.distance + eps)
    };
    // Faces sharing an edge with each face. Unless corners count as zero,
    // the ball ignores them: at a convex edge the neighbouring face would
    // shrink it to nothing, and the ray still bounds it at knife edges.
    let face_edges = shape.face_edges();
    let edge_faces = shape.edge_faces();
    let neighbours: Vec<Vec<u32>> = face_edges
        .iter()
        .enumerate()
        .map(|(f, edges)| {
            let mut n: Vec<u32> = edges
                .iter()
                .flat_map(|e| edge_faces[*e as usize].iter().copied())
                .filter(|g| *g != f as u32)
                .collect();
            n.sort_unstable();
            n.dedup();
            n
        })
        .collect();
    let mut vertex_face = vec![0u32; mesh.vertex_count()];
    for f in 0..mesh.face_ranges.len().saturating_sub(1) {
        let (a, b) = (
            mesh.face_ranges[f] as usize,
            mesh.face_ranges[f + 1] as usize,
        );
        for i in &mesh.indices[3 * a..3 * b] {
            vertex_face[*i as usize] = f as u32;
        }
    }
    let values: Vec<f32> = parallel(mesh.vertex_count(), "Measuring thickness", |i| {
        let p = mesh.position(i);
        let inward = -mesh.normal(i).normalize_or_zero();
        if inward == DVec3::ZERO {
            return f32::NAN;
        }
        let through = ray(p, inward);
        let t = match method {
            ThicknessMethod::Ray => through,
            ThicknessMethod::Sphere => {
                // Shrinking ball: start with the ball the ray allows and
                // shrink it until no other wall pokes into it.
                let mut r = if through.is_finite() {
                    through * 0.5
                } else {
                    size
                };
                let own = vertex_face[i];
                let skip: &[u32] = if corners_zero {
                    &[]
                } else {
                    neighbours.get(own as usize).map_or(&[], |n| n.as_slice())
                };
                for _ in 0..24 {
                    let c = p + inward * r;
                    let Some(q) = bvh
                        .closest_where(c, |t| skip.binary_search(&tri.group(t as usize)).is_err())
                    else {
                        break;
                    };
                    if q.distance >= r - eps * 10.0 || (q.point - p).length() < eps * 10.0 {
                        break;
                    }
                    let d = q.point - p;
                    let denom = 2.0 * inward.dot(d);
                    if denom <= 1e-12 {
                        break;
                    }
                    let next = d.length_squared() / denom;
                    if next.is_nan() || next >= r {
                        break;
                    }
                    r = next;
                }
                if corners_zero || !through.is_finite() {
                    2.0 * r
                } else {
                    (2.0 * r).min(through)
                }
            }
        };
        t as f32
    })?;
    let mut values = values;
    fill_gaps(&mut values, &mesh.indices);
    let accuracy = 2.0 * tolerances(shape, precision).0;
    let regions = regions(&tri, &values, target, mode, accuracy);
    Ok(Thickness {
        field: Field::new(mesh, values),
        regions,
        accuracy,
    })
}

/// Group triangles whose corners are all on the reported side of the
/// target into connected regions.
fn regions(
    tri: &TriMesh,
    values: &[f32],
    target: f64,
    mode: ThicknessMode,
    accuracy: f64,
) -> Vec<Region> {
    // Readings within the measuring accuracy of the target are
    // tessellation noise, not thin or thick walls.
    let tol = accuracy.max(target * 1e-3);
    let flagged = |v: f32| match mode {
        ThicknessMode::Thin => (v as f64) < target - tol,
        ThicknessMode::Thick => (v as f64) > target + tol,
    };
    let n = tri.triangles.len();
    let inside: Vec<bool> = tri
        .triangles
        .iter()
        .map(|t| t.iter().all(|i| flagged(values[*i as usize])))
        .collect();
    // Faces have their own vertices, so join triangles across faces where
    // they share a position. Welding may drop slivers, so only its vertex
    // map is used; triangles keep their order.
    let map = tri.clone().weld(1e-6);
    let mut joined = tri.clone();
    joined.triangles = tri
        .triangles
        .iter()
        .map(|t| t.map(|i| map[i as usize]))
        .collect();
    let neighbours = joined.triangle_neighbours();
    let mut seen = vec![false; n];
    let mut out = Vec::new();
    for start in 0..n {
        if seen[start] || !inside[start] {
            continue;
        }
        let mut stack = vec![start];
        seen[start] = true;
        let mut area = 0.0;
        let mut weighted = 0.0;
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        let mut faces = std::collections::BTreeSet::new();
        while let Some(t) = stack.pop() {
            let a = tri.triangle_area(t);
            let mean = tri.triangles[t]
                .iter()
                .map(|i| values[*i as usize] as f64)
                .sum::<f64>()
                / 3.0;
            area += a;
            weighted += a * mean;
            for i in tri.triangles[t] {
                let v = values[i as usize] as f64;
                lo = lo.min(v);
                hi = hi.max(v);
            }
            faces.insert(tri.group(t));
            for &u in &neighbours[t] {
                let u = u as usize;
                if !seen[u] && inside[u] {
                    seen[u] = true;
                    stack.push(u);
                }
            }
        }
        if area > 0.0 {
            out.push(Region {
                faces: faces.into_iter().collect(),
                area,
                volume: weighted,
                min: lo,
                max: hi,
            });
        }
    }
    out.sort_by(|a, b| b.area.total_cmp(&a.area));
    out
}

/// Continuity along one edge.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EdgeDeviation {
    pub edge: u32,
    /// Radians.
    pub max: f64,
    pub min: f64,
    pub mean: f64,
    /// Where the largest angle is.
    pub worst: [f64; 3],
    /// `[x, y, z, angle]` per sample.
    pub samples: Vec<[f64; 4]>,
}

/// The angle between faces along each edge.
pub fn edge_deviation(
    shape: &Shape,
    edges: &[u32],
    samples: u32,
) -> Result<Vec<EdgeDeviation>, String> {
    let mut out = Vec::new();
    for (i, &e) in edges.iter().enumerate() {
        progress::step(i, edges.len(), 8, "Measuring edges")?;
        let pts = shape.edge_continuity(e, samples).map_err(|err| err.0)?;
        let finite: Vec<&(DVec3, f64)> = pts.iter().filter(|(_, a)| a.is_finite()).collect();
        if finite.is_empty() {
            return Err(format!("edge {e} has no defined normals to compare"));
        }
        let worst = finite.iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
        out.push(EdgeDeviation {
            edge: e,
            max: worst.1,
            min: finite.iter().map(|p| p.1).fold(f64::INFINITY, f64::min),
            mean: finite.iter().map(|p| p.1).sum::<f64>() / finite.len() as f64,
            worst: worst.0.to_array(),
            samples: pts.iter().map(|(p, a)| [p.x, p.y, p.z, *a]).collect(),
        });
    }
    Ok(out)
}

/// Edges shared by exactly two faces, the ones deviation analysis applies to.
pub fn shared_edges(shape: &Shape) -> Vec<u32> {
    let faces_of = shape.edge_faces();
    faces_of
        .iter()
        .enumerate()
        .filter(|(_, f)| f.len() == 2)
        .map(|(e, _)| e as u32)
        .collect()
}

/// A curvature comb: samples on the curve and the tips of the teeth.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Comb {
    pub points: Vec<[f64; 3]>,
    pub tips: Vec<[f64; 3]>,
    /// Largest curvature, 1/mm.
    pub max: f64,
}

/// Teeth point away from the centre of curvature, `scale` mm per 1/mm.
fn comb(points: &[DVec3], curvature: &[f64], normals: &[DVec3], scale: f64) -> Comb {
    Comb {
        points: points.iter().map(|p| p.to_array()).collect(),
        tips: points
            .iter()
            .zip(curvature)
            .zip(normals)
            .map(|((p, k), n)| (*p - *n * (*k * scale)).to_array())
            .collect(),
        max: curvature.iter().copied().fold(0.0, f64::max),
    }
}

/// Curvature combs on edges. `density` is teeth per edge.
pub fn edge_combs(
    shape: &Shape,
    edges: &[u32],
    density: u32,
    scale: f64,
) -> Result<Vec<Comb>, String> {
    edges
        .iter()
        .map(|&e| {
            let s = shape
                .curve_curvature(e, density.max(2))
                .map_err(|err| err.0)?;
            let points: Vec<DVec3> = s.iter().map(|x| x.0).collect();
            let k: Vec<f64> = s.iter().map(|x| x.1).collect();
            let n: Vec<DVec3> = s.iter().map(|x| x.2).collect();
            Ok(comb(&points, &k, &n, scale))
        })
        .collect()
}

/// Curvature combs on a polyline sampled densely from a 2D curve, by the
/// circle through each point and its neighbours.
pub fn polyline_comb(points: &[DVec3], scale: f64, teeth: usize) -> Comb {
    if points.len() < 3 {
        return comb(
            points,
            &vec![0.0; points.len()],
            &vec![DVec3::ZERO; points.len()],
            scale,
        );
    }
    let mut ks = Vec::with_capacity(points.len());
    let mut ns = Vec::with_capacity(points.len());
    for i in 0..points.len() {
        let (a, b, c) = (
            points[i.saturating_sub(1).min(points.len() - 3)],
            points[i.clamp(1, points.len() - 2)],
            points[(i + 1).clamp(2, points.len() - 1)],
        );
        let (ab, bc, ca) = (b - a, c - b, a - c);
        let cross = ab.cross(bc);
        let denom = ab.length() * bc.length() * ca.length();
        if denom < 1e-18 || cross.length() < 1e-15 {
            ks.push(0.0);
            ns.push(DVec3::ZERO);
            continue;
        }
        let k = 2.0 * cross.length() / denom;
        // Toward the centre: the in-plane perpendicular of the tangent,
        // turning with the curve.
        let t = (c - a).normalize_or_zero();
        let n = cross.normalize().cross(t).normalize_or_zero();
        ks.push(k);
        ns.push(n);
    }
    let step = (points.len() / teeth.max(2)).max(1);
    let keep: Vec<usize> = (0..points.len())
        .step_by(step)
        .chain(std::iter::once(points.len() - 1))
        .collect();
    let pick = |v: &[DVec3]| keep.iter().map(|i| v[*i]).collect::<Vec<_>>();
    comb(
        &pick(points),
        &keep.iter().map(|i| ks[*i]).collect::<Vec<_>>(),
        &pick(&ns),
        scale,
    )
}

/// How a face compares with its mirror image.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SymmetryClass {
    /// Its mirror image lies on the model.
    Symmetric,
    /// Part of its mirror image lies on the model.
    NonSymmetric,
    /// Nothing of the model is at its mirror image.
    Unique,
}

/// Classify every face of `shape` by its mirror image in `plane`.
pub fn symmetry(
    shape: &Shape,
    plane: &Plane,
    tolerance: f64,
) -> Result<Vec<SymmetryClass>, String> {
    let mesh = field_mesh(shape, 0.3)?;
    let tri = mesh.trimesh();
    let bvh = Bvh::new(&tri);
    let n = plane.normal.normalize();
    let mirror = |p: DVec3| p - n * (2.0 * (p - plane.origin).dot(n));
    let faces = mesh.face_ranges.len().saturating_sub(1);
    let mut out = Vec::with_capacity(faces);
    for f in 0..faces {
        progress::step(f, faces, 64, "Comparing faces with their mirror images")?;
        let (a, b) = (
            mesh.face_ranges[f] as usize,
            mesh.face_ranges[f + 1] as usize,
        );
        // Points inside the face's triangles: vertices lie on edges, which
        // other faces share.
        let samples: Vec<DVec3> = (a..b)
            .flat_map(|t| {
                let [p, q, r] = tri.corners(t);
                [
                    (p + q + r) / 3.0,
                    p * (2.0 / 3.0) + q / 6.0 + r / 6.0,
                    q * (2.0 / 3.0) + p / 6.0 + r / 6.0,
                    r * (2.0 / 3.0) + p / 6.0 + q / 6.0,
                ]
            })
            .collect();
        if samples.is_empty() {
            out.push(SymmetryClass::Unique);
            continue;
        }
        let near = samples
            .iter()
            .filter(|p| {
                bvh.closest(mirror(**p))
                    .is_some_and(|c| c.distance <= tolerance)
            })
            .count() as f64
            / samples.len() as f64;
        out.push(if near >= 0.99 {
            SymmetryClass::Symmetric
        } else if near >= 0.2 {
            SymmetryClass::NonSymmetric
        } else {
            SymmetryClass::Unique
        });
    }
    Ok(out)
}

/// Draft angle at every vertex against `pull`, radians: positive where the
/// face turns toward the pull direction.
pub fn draft_field(shape: &Shape, pull: DVec3, precision: f64) -> Result<Field, String> {
    let mesh = field_mesh(shape, precision)?;
    let pull = pull.normalize();
    let values = (0..mesh.vertex_count())
        .map(|i| {
            mesh.normal(i)
                .normalize_or_zero()
                .dot(pull)
                .clamp(-1.0, 1.0)
                .asin() as f32
        })
        .collect();
    Ok(Field::new(mesh, values))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gaps_fill_from_neighbours() {
        let mut v = vec![1.0, f32::NAN, 3.0];
        fill_gaps(&mut v, &[0, 1, 2]);
        assert_eq!(v[1], 2.0);
    }

    #[test]
    fn polyline_comb_of_a_circle_is_constant() {
        let r = 25.0;
        let pts: Vec<DVec3> = (0..=200)
            .map(|i| {
                let a = i as f64 / 200.0 * std::f64::consts::PI;
                DVec3::new(r * a.cos(), r * a.sin(), 0.0)
            })
            .collect();
        let c = polyline_comb(&pts, 10.0, 20);
        assert!((c.max - 1.0 / r).abs() < 1e-3, "{}", c.max);
        // Teeth point outward, away from the centre.
        let p = DVec3::from_array(c.points[5]);
        let tip = DVec3::from_array(c.tips[5]);
        assert!(tip.length() > p.length());
    }
}
