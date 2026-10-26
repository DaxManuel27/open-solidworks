//! Triangulating even-odd fills (glyph outlines, filled symbols) for
//! outputs that only take triangles, such as 3D PDF markup. Loops nested
//! inside an odd number of others are holes; each hole is bridged into the
//! loop around it and the result ear-clipped.

use crate::graphics::P2;

fn area(l: &[P2]) -> f64 {
    l.iter()
        .zip(l.iter().cycle().skip(1))
        .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
        .sum::<f64>()
        / 2.0
}

fn inside(p: P2, l: &[P2]) -> bool {
    let mut c = false;
    for (a, b) in l.iter().zip(l.iter().cycle().skip(1)) {
        if (a[1] > p[1]) != (b[1] > p[1]) {
            let x = a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
            if p[0] < x {
                c = !c;
            }
        }
    }
    c
}

/// Whether segments `ab` and `cd` cross at a point inside both.
fn crosses(a: P2, b: P2, c: P2, d: P2) -> bool {
    let o = |p: P2, q: P2, r: P2| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    let (d1, d2) = (o(a, b, c), o(a, b, d));
    let (d3, d4) = (o(c, d, a), o(c, d, b));
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

/// Splice `hole` into `outer` through the shortest bridge that crosses no
/// edge of `outer` or of the holes still to come.
fn bridge(outer: &mut Vec<P2>, hole: &[P2], others: &[Vec<P2>]) {
    // The hole's rightmost vertex.
    let (hi, &m) = hole
        .iter()
        .enumerate()
        .max_by(|a, b| a.1[0].total_cmp(&b.1[0]))
        .expect("holes have vertices");
    let edges = |l: &[P2]| -> Vec<(P2, P2)> {
        l.iter()
            .zip(l.iter().cycle().skip(1))
            .map(|(a, b)| (*a, *b))
            .collect()
    };
    let mut all: Vec<(P2, P2)> = edges(outer);
    all.extend(edges(hole));
    for o in others {
        all.extend(edges(o));
    }
    let d2 = |p: P2| (p[0] - m[0]).powi(2) + (p[1] - m[1]).powi(2);
    let mut order: Vec<usize> = (0..outer.len()).collect();
    order.sort_by(|a, b| d2(outer[*a]).total_cmp(&d2(outer[*b])));
    let vi = order
        .iter()
        .copied()
        .find(|&i| {
            let v = outer[i];
            !all.iter().any(|(a, b)| crosses(m, v, *a, *b))
        })
        .unwrap_or(order[0]);
    let v = outer[vi];
    let mut spliced = Vec::with_capacity(outer.len() + hole.len() + 2);
    spliced.extend_from_slice(&outer[..=vi]);
    spliced.extend(hole[hi..].iter().chain(&hole[..hi]));
    spliced.push(m);
    spliced.push(v);
    spliced.extend_from_slice(&outer[vi + 1..]);
    *outer = spliced;
}

/// Triangles covering the even-odd fill of `loops`.
pub fn triangulate(loops: &[Vec<P2>]) -> Vec<[P2; 3]> {
    let loops: Vec<Vec<P2>> = loops
        .iter()
        .map(|l| {
            let mut l = l.clone();
            if l.len() > 1 && l.first() == l.last() {
                l.pop();
            }
            l
        })
        .filter(|l| l.len() >= 3 && area(l).abs() > 1e-12)
        .collect();
    // Depth: how many loops contain each one.
    let depth: Vec<usize> = loops
        .iter()
        .enumerate()
        .map(|(i, l)| {
            loops
                .iter()
                .enumerate()
                .filter(|(j, o)| *j != i && inside(l[0], o))
                .count()
        })
        .collect();
    let mut out = Vec::new();
    for (i, l) in loops.iter().enumerate() {
        if depth[i] % 2 == 1 {
            continue;
        }
        let mut outer = l.clone();
        if area(&outer) < 0.0 {
            outer.reverse();
        }
        // Holes directly inside this loop.
        let mut holes: Vec<Vec<P2>> = loops
            .iter()
            .enumerate()
            .filter(|(j, h)| depth[*j] == depth[i] + 1 && inside(h[0], l))
            .map(|(_, h)| {
                let mut h = h.clone();
                if area(&h) > 0.0 {
                    h.reverse();
                }
                h
            })
            .collect();
        holes.sort_by(|a, b| {
            let mx = |h: &Vec<P2>| h.iter().map(|p| p[0]).fold(f64::MIN, f64::max);
            mx(b).total_cmp(&mx(a))
        });
        for k in 0..holes.len() {
            bridge(&mut outer, &holes[k], &holes[k + 1..]);
        }
        out.extend(crate::dxf::triangulate(&outer));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn total(t: &[[P2; 3]]) -> f64 {
        t.iter().map(|t| area(t).abs()).sum()
    }

    #[test]
    fn a_square_with_a_hole_keeps_its_area() {
        let outer = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let hole = vec![[3.0, 3.0], [3.0, 7.0], [7.0, 7.0], [7.0, 3.0]];
        let t = triangulate(&[outer, hole]);
        assert!((total(&t) - 84.0).abs() < 1e-9, "{}", total(&t));
        // An island inside the hole is filled again.
        let island = vec![[4.0, 4.0], [6.0, 4.0], [6.0, 6.0], [4.0, 6.0]];
        let outer = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let hole = vec![[3.0, 3.0], [3.0, 7.0], [7.0, 7.0], [7.0, 3.0]];
        let t = triangulate(&[outer, hole, island]);
        assert!((total(&t) - 88.0).abs() < 1e-9, "{}", total(&t));
    }

    #[test]
    fn glyphs_fill_to_their_outline_area() {
        for text in ["O", "A", "8", "B", "⌀"] {
            let loops = crate::text::outlines(text, [0.0, 0.0], 10.0, 0.0);
            if loops.is_empty() {
                continue;
            }
            // Even-odd area: signed areas of oriented loops add up.
            let expected: f64 = loops.iter().map(|l| area(l)).sum::<f64>().abs();
            let got = total(&triangulate(&loops));
            assert!(
                (got - expected).abs() < expected * 1e-6,
                "{text}: {got} vs {expected}"
            );
        }
    }
}
