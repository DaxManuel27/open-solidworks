//! PMI as 3D markup for 3D PDF. Each annotation is laid out in its
//! annotation view's plane as the viewport lays it out, with text and frame
//! symbols from the drawing renderer, then turned into triangles: lines
//! become thin ribbons and text filled glyphs. Readers draw the result as
//! ordinary unlit meshes, so it looks the same in every one of them.

use of_model::geom::{DVec2, DVec3};
use of_model::pmi::evaluate::AnnotationState;

use crate::graphics::{HAlign, P2, Prim, arc_points};
use crate::{fill, text};

/// One annotation as triangles in model space.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Markup {
    pub id: u32,
    pub positions: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
    /// The plane the label lies in, toward its reader.
    pub normal: [f32; 3],
}

impl Markup {
    fn tri(&mut self, a: DVec3, b: DVec3, c: DVec3) {
        let n = self.positions.len() as u32;
        for p in [a, b, c] {
            self.positions.push([p.x as f32, p.y as f32, p.z as f32]);
        }
        self.triangles.push([n, n + 1, n + 2]);
    }

    fn quad(&mut self, a: DVec3, b: DVec3, c: DVec3, d: DVec3) {
        self.tri(a, b, c);
        self.tri(a, c, d);
    }

    /// A segment as a ribbon `w` wide, lying across `n`.
    fn ribbon(&mut self, p: DVec3, q: DVec3, n: DVec3, w: f64) {
        let d = q - p;
        if d.length() < 1e-12 {
            return;
        }
        let mut side = d.cross(n);
        if side.length() < 1e-9 * d.length() {
            side = d.any_orthonormal_vector();
        }
        let s = side.normalize() * (w / 2.0);
        self.quad(p - s, q - s, q + s, p + s);
    }

    /// A filled arrowhead at `tip` pointing along `dir`.
    fn arrow(&mut self, tip: DVec3, dir: DVec3, n: DVec3, size: f64) {
        let d = dir.normalize_or_zero();
        if d == DVec3::ZERO {
            return;
        }
        let mut side = d.cross(n);
        if side.length() < 1e-9 {
            side = d.any_orthonormal_vector();
        }
        let side = side.normalize() * (size * 0.3);
        let back = tip - d * size;
        self.tri(tip, back + side, back - side);
    }
}

/// The plane and in-plane axes of a label: `(normal, right, up)`.
fn frame(a: &AnnotationState, flipped: bool, facing: (DVec3, DVec3)) -> (DVec3, DVec3, DVec3) {
    let n = DVec3::from_array(a.normal);
    let (n, up) = if n.length() < 1e-9 {
        facing
    } else {
        (n, DVec3::from_array(a.up))
    };
    let n = n.normalize();
    let up = (up - n * up.dot(n)).normalize_or_zero();
    let up = if up == DVec3::ZERO {
        n.any_orthonormal_vector()
    } else {
        up
    };
    let mut right = up.cross(n).normalize();
    if flipped {
        right = -right;
    }
    (n, right, up)
}

/// A label's 2D drawing with its origin at the bottom-left corner, `y` up,
/// in the viewport's proportions: lines `1.35 h` high, text and frame cells
/// as the viewport draws them.
fn label(a: &AnnotationState, h: f64) -> (Vec<Prim>, f64, f64) {
    let line = h * 1.35;
    let em = line * 0.72;
    let cap = text::cap_for(em);
    let pad = line * 0.25;
    let width = |t: &str| text::line_width(t, cap);
    let cells: Vec<Vec<&str>> = a
        .rows
        .iter()
        .map(|r| {
            std::iter::once(r.symbol.as_str())
                .chain(std::iter::once(r.tolerance.as_str()))
                .chain(r.datums.iter().map(String::as_str))
                .collect()
        })
        .collect();
    let cell = |t: &str| (width(t) + 2.0 * pad).max(line);
    let frame_w = cells
        .iter()
        .map(|c| c.iter().map(|t| cell(t)).sum::<f64>())
        .fold(0.0, f64::max);
    let text_w = a
        .text
        .iter()
        .map(|t| width(t) + 2.0 * pad)
        .fold(0.0, f64::max);
    let w = frame_w.max(text_w).max(line);
    let lines = (a.text.len() + a.rows.len()).max(1);
    let ht = lines as f64 * line;
    let mut out = Vec::new();
    let rect = |out: &mut Vec<Prim>, x0: f64, y0: f64, x1: f64, y1: f64| {
        out.push(Prim::Polyline {
            points: vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
            closed: true,
        });
    };
    // Rows from the top.
    let mut top = ht;
    for t in &a.text {
        let base = top - line / 2.0 - cap / 2.0;
        out.extend(text::layout(t, [pad, base], cap, 0.0, HAlign::Left));
        if a.boxed {
            rect(
                &mut out,
                0.0,
                top - line + h * 0.05,
                width(t) + 2.0 * pad,
                top - h * 0.05,
            );
        }
        top -= line;
    }
    for c in &cells {
        let mut x = 0.0;
        let base = top - line / 2.0 - cap / 2.0;
        for t in c {
            let cw = cell(t);
            rect(&mut out, x, top - line, x + cw, top);
            out.extend(text::layout(
                t,
                [x + cw / 2.0, base],
                cap,
                0.0,
                HAlign::Center,
            ));
            x += cw;
        }
        top -= line;
    }
    (out, w, ht)
}

/// An annotation as 3D markup, mirrored when `flipped`. `facing` is the
/// plane `(normal, up)` used for annotations that face the viewer in the app
/// (no annotation view).
pub fn annotation(a: &AnnotationState, flipped: bool, h: f64, facing: (DVec3, DVec3)) -> Markup {
    let (n, right, up) = frame(a, flipped, facing);
    let at = DVec3::from_array(a.at);
    let to3 = |p: P2| at + right * p[0] + up * p[1];
    let stroke = h * 0.07;
    let mut m = Markup {
        id: a.id,
        normal: [n.x as f32, n.y as f32, n.z as f32],
        ..Default::default()
    };
    let (prims, _, height) = label(a, h);
    for p in &prims {
        match p {
            Prim::Line { a, b } => m.ribbon(to3(*a), to3(*b), n, stroke),
            Prim::Polyline { points, closed } => {
                let n_pts = points.len();
                let segs = if *closed {
                    n_pts
                } else {
                    n_pts.saturating_sub(1)
                };
                for i in 0..segs {
                    m.ribbon(to3(points[i]), to3(points[(i + 1) % n_pts]), n, stroke);
                }
            }
            Prim::Arc {
                center,
                radius,
                start,
                end,
            } => {
                let pts = arc_points(*center, *radius, *start, *end, 0.3);
                for w in pts.windows(2) {
                    m.ribbon(to3(w[0]), to3(w[1]), n, stroke);
                }
            }
            Prim::Fill { loops } => {
                for t in fill::triangulate(loops) {
                    m.tri(to3(t[0]), to3(t[1]), to3(t[2]));
                }
            }
            Prim::Text {
                at: tat,
                height: em,
                angle,
                text: s,
                ..
            } => {
                let loops = text::outlines(s, *tat, *em, *angle);
                for t in fill::triangulate(&loops) {
                    m.tri(to3(t[0]), to3(t[1]), to3(t[2]));
                }
            }
        }
    }
    // Leader or dimension lines, as the viewport draws them.
    let size = h * 0.9;
    let anchor = DVec3::from_array(a.anchor);
    match a.ends {
        Some([p, q]) => {
            let (p, q) = (DVec3::from_array(p), DVec3::from_array(q));
            let dir = q - p;
            if dir.length() > 1e-9 {
                let dir = dir.normalize();
                let mid = (p + q) * 0.5;
                let mut off = at - mid;
                off -= dir * off.dot(dir);
                let (p2, q2) = (p + off, q + off);
                let ext = off.normalize_or_zero() * (size * 0.4);
                m.ribbon(p, p2 + ext, n, stroke);
                m.ribbon(q, q2 + ext, n, stroke);
                m.ribbon(p2, q2, n, stroke);
                m.arrow(p2, -dir, n, size);
                m.arrow(q2, dir, n, size);
            }
        }
        None => {
            let corner = at + up * (height / 2.0);
            if corner.distance(anchor) > size * 0.5 {
                m.ribbon(corner, anchor, n, stroke);
                m.arrow(anchor, anchor - corner, n, size);
            }
        }
    }
    m
}

/// Width and height of an annotation's label in its plane, mm.
pub fn label_size(a: &AnnotationState, h: f64) -> DVec2 {
    let (_, w, ht) = label(a, h);
    DVec2::new(w, ht)
}

#[cfg(test)]
mod tests {
    use super::*;
    use of_model::pmi::evaluate::FrameRow;

    fn state() -> AnnotationState {
        AnnotationState {
            id: 7,
            kind: "gtol",
            text: vec![],
            rows: vec![FrameRow {
                symbol: "⌖".into(),
                tolerance: "⌀0.1".into(),
                datums: vec!["A".into(), "B".into()],
            }],
            boxed: false,
            nominal: None,
            anchor: [0.0, 0.0, 0.0],
            at: [10.0, 10.0, 5.0],
            normal: [0.0, 0.0, 1.0],
            up: [0.0, 1.0, 0.0],
            ends: None,
            view: Some(1),
            hidden: false,
            dangling: false,
            error: None,
        }
    }

    #[test]
    fn a_frame_lies_in_its_view_plane_with_a_leader_to_its_anchor() {
        let a = state();
        let m = annotation(&a, false, 3.5, (DVec3::Z, DVec3::Y));
        assert!(m.triangles.len() > 50, "{}", m.triangles.len());
        assert_eq!(m.normal, [0.0, 0.0, 1.0]);
        // The label stays in the plane z = 5; only the leader leaves it.
        let size = label_size(&a, 3.5);
        let in_plane = m
            .positions
            .iter()
            .filter(|p| (p[2] - 5.0).abs() < 1e-4)
            .count();
        assert!(in_plane as f64 > m.positions.len() as f64 * 0.9);
        let max_x = m
            .positions
            .iter()
            .filter(|p| (p[2] - 5.0).abs() < 1e-4)
            .map(|p| p[0])
            .fold(f32::MIN, f32::max);
        assert!(
            (f64::from(max_x) - (10.0 + size.x)).abs() < 0.2,
            "{max_x} {size}"
        );
        // The leader reaches the anchor.
        assert!(
            m.positions
                .iter()
                .any(|p| p.iter().map(|v| v * v).sum::<f32>() < 1e-6)
        );
        // Flipped labels run the other way.
        let m = annotation(&a, true, 3.5, (DVec3::Z, DVec3::Y));
        let min_x = m.positions.iter().map(|p| p[0]).fold(f32::MAX, f32::min);
        assert!(min_x < 10.0 - size.x as f32 + 0.2);
    }

    #[test]
    fn unassigned_annotations_use_the_facing_plane() {
        let mut a = state();
        a.normal = [0.0; 3];
        a.rows.clear();
        a.text = vec!["NOTE".into()];
        let m = annotation(&a, false, 3.5, (DVec3::X, DVec3::Z));
        assert_eq!(m.normal, [1.0, 0.0, 0.0]);
        assert!(
            m.positions
                .iter()
                .all(|p| (p[0] - 10.0).abs() < 1e-4 || p[0].abs() < 10.0)
        );
    }
}
