//! Surface texture coordinates: millimetres on the face, readable from
//! outside, so textures keep their size and are never mirrored.

use of_geom::{Curve2, DVec2, DVec3, Kind, Mesh, Plane, Profile, ProfileFace, Shape};

/// Signed area of face `f`'s triangles in texture space and their area in 3D.
fn areas(m: &Mesh, f: usize) -> (f64, f64) {
    let (mut flat, mut solid) = (0.0, 0.0);
    for t in m.face_tri_start[f] as usize..m.face_tri_start[f + 1] as usize {
        let i = [0, 1, 2].map(|k| m.indices[t * 3 + k] as usize);
        let p = i.map(|i| {
            let p = &m.positions[i * 3..i * 3 + 3];
            DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64)
        });
        let q = i.map(|i| DVec2::new(m.uvs[i * 2] as f64, m.uvs[i * 2 + 1] as f64));
        solid += (p[1] - p[0]).cross(p[2] - p[0]).length() / 2.0;
        flat += (q[1] - q[0]).perp_dot(q[2] - q[0]) / 2.0;
    }
    (flat, solid)
}

fn check(shape: &Shape, tolerance: f64) {
    let m = shape.mesh(0.01, 0.1).unwrap();
    assert_eq!(m.uvs.len() / 2, m.positions.len() / 3);
    for f in 0..shape.count(Kind::Face) as usize {
        let (flat, solid) = areas(&m, f);
        assert!(
            (flat - solid).abs() < tolerance * solid,
            "face {f}: {flat} mm² of texture on {solid} mm²"
        );
    }
}

#[test]
fn planes_and_cylinders_keep_their_size() {
    check(&Shape::make_box(40.0, 20.0, 10.0).unwrap(), 1e-4);
    let profile = Profile {
        plane: Plane::new(DVec3::ZERO, DVec3::X, DVec3::Z),
        faces: vec![ProfileFace {
            outer: vec![Curve2::Circle {
                center: DVec2::ZERO,
                radius: 10.0,
            }],
            holes: vec![vec![Curve2::Circle {
                center: DVec2::ZERO,
                radius: 4.0,
            }]],
        }],
    };
    let tube = profile.to_shape().unwrap().prism(DVec3::Z * 25.0).unwrap();
    check(&tube.shape, 1e-2);
}

#[test]
fn a_cone_is_scaled_at_the_middle_of_its_own_face() {
    let line = |a: [f64; 2], b: [f64; 2]| Curve2::Line {
        a: DVec2::from_array(a),
        b: DVec2::from_array(b),
    };
    let profile = Profile {
        plane: Plane::new(DVec3::ZERO, DVec3::X, DVec3::NEG_Y),
        faces: vec![ProfileFace {
            outer: vec![
                line([0.0, 0.0], [2.0, 0.0]),
                line([2.0, 0.0], [12.0, 30.0]),
                line([12.0, 30.0], [0.0, 30.0]),
                line([0.0, 30.0], [0.0, 0.0]),
            ],
            holes: vec![],
        }],
    };
    let cone = profile
        .to_shape()
        .unwrap()
        .revolve(DVec3::ZERO, DVec3::Z, std::f64::consts::TAU)
        .unwrap();
    check(&cone.shape, 1e-2);
}

#[test]
fn an_uneven_spline_is_scaled_by_its_average_speed() {
    // A flat 100 × 20 sheet whose parameter crawls at one end and races at
    // the other: the speed at its middle is far from the average.
    let xs = [0.0, 1.0, 2.0, 4.0, 40.0, 100.0];
    let row = |y: f64| xs.map(|x| DVec3::new(x, y, 0.0)).to_vec();
    let rows: Vec<Vec<DVec3>> = [0.0, 5.0, 15.0, 20.0].map(row).to_vec();
    check(&Shape::bspline_face(&rows).unwrap(), 0.03);
}
