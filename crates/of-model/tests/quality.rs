//! Phase 7 surface quality analyses against exact references.

use of_model::geom::{BoolOp, DVec2, DVec3, Kind, Plane, Shape};
use of_model::geom::{Curve2, Profile, ProfileFace};
use of_model::quality::{self, CurvatureKind, SymmetryClass, ThicknessMethod, ThicknessMode};

fn sphere(r: f64) -> Shape {
    let half = Profile {
        plane: Plane::front(),
        faces: vec![ProfileFace {
            outer: vec![
                Curve2::Arc {
                    center: DVec2::ZERO,
                    start: DVec2::new(0.0, -r),
                    end: DVec2::new(0.0, r),
                },
                Curve2::Line {
                    a: DVec2::new(0.0, r),
                    b: DVec2::new(0.0, -r),
                },
            ],
            holes: vec![],
        }],
    };
    half.to_shape()
        .unwrap()
        .revolve(DVec3::ZERO, DVec3::Y, std::f64::consts::TAU)
        .unwrap()
        .shape
}

fn face_where(shape: &Shape, test: impl Fn(&of_model::geom::FaceInfo) -> bool) -> u32 {
    (0..shape.count(Kind::Face))
        .find(|f| test(&shape.face_info(*f).unwrap()))
        .expect("face")
}

fn cylinder(center: DVec2, radius: f64, z0: f64, height: f64) -> Shape {
    Profile {
        plane: Plane::new(DVec3::new(0.0, 0.0, z0), DVec3::X, DVec3::Z),
        faces: vec![ProfileFace {
            outer: vec![Curve2::Circle { center, radius }],
            holes: vec![],
        }],
    }
    .to_shape()
    .unwrap()
    .prism(DVec3::new(0.0, 0.0, height))
    .unwrap()
    .shape
}

#[test]
fn sphere_curvature_is_exact_at_every_vertex() {
    let s = sphere(20.0);
    for (kind, expected) in [
        (CurvatureKind::Mean, 0.05),
        (CurvatureKind::Minimum, 0.05),
        (CurvatureKind::Maximum, 0.05),
        (CurvatureKind::Gaussian, 0.0025),
    ] {
        let f = quality::curvature(&s, kind, 0.5).unwrap();
        assert_eq!(f.values.len(), f.mesh.vertex_count());
        assert!(f.values.len() > 100);
        for v in &f.values {
            assert!((*v as f64 - expected).abs() < 1e-6, "{kind:?}: {v}");
        }
    }
    // Flat faces have none; a hollow (the inside of a shell) is concave.
    let b = Shape::make_box(10.0, 10.0, 10.0).unwrap();
    let f = quality::curvature(&b, CurvatureKind::Mean, 0.0).unwrap();
    assert!(f.values.iter().all(|v| v.abs() < 1e-9));
    let hollow = Shape::make_box(60.0, 60.0, 60.0)
        .unwrap()
        .boolean(
            BoolOp::Cut,
            &sphere(20.0)
                .transform(&of_model::geom::DAffine3::from_translation(DVec3::splat(
                    30.0,
                )))
                .unwrap()
                .shape,
        )
        .unwrap()
        .shape;
    let f = quality::curvature(&hollow, CurvatureKind::Mean, 0.3).unwrap();
    assert!((f.min + 0.05).abs() < 1e-6, "{}", f.min);
}

#[test]
fn shelled_wall_thickness_matches_the_shell() {
    let b = Shape::make_box(60.0, 40.0, 30.0).unwrap();
    let top = face_where(&b, |i| i.normal.z > 0.99);
    let shelled = b.shell(&[top], 2.0).unwrap().shape;
    for method in [ThicknessMethod::Ray, ThicknessMethod::Sphere] {
        let t = quality::thickness(&shelled, method, 3.0, ThicknessMode::Thin, 0.5, false).unwrap();
        let near = t
            .field
            .values
            .iter()
            .filter(|v| (**v as f64 - 2.0).abs() < 0.01)
            .count() as f64
            / t.field.values.len() as f64;
        assert!(near > 0.5, "{method:?}: only {near} of vertices read 2 mm");
        assert!(t.field.min > 1.99, "{method:?}: {}", t.field.min);
        // Every wall is under 3 mm, inside and out, except strips along the
        // outer corners, where the wall runs on into its neighbour.
        let outside = 60.0 * 40.0 + 2.0 * (60.0 + 40.0) * 30.0;
        let inside = 56.0 * 36.0 + 2.0 * (56.0 + 36.0) * 28.0;
        let area: f64 = t.regions.iter().map(|r| r.area).sum();
        assert!(area > 0.85 * (outside + inside), "{method:?}: {area}");
        assert!(t.regions.iter().all(|r| r.max < 3.0));
        // The inside faces join into one region, the largest.
        assert!(t.regions[0].faces.len() >= 5, "{:?}", t.regions[0]);
    }
    // Counting corners as zero, the sphere collapses at the outer edges.
    let corners = quality::thickness(
        &shelled,
        ThicknessMethod::Sphere,
        3.0,
        ThicknessMode::Thin,
        0.5,
        true,
    )
    .unwrap();
    assert!(corners.field.min < 0.1, "{}", corners.field.min);
    let thick = quality::thickness(
        &shelled,
        ThicknessMethod::Ray,
        1.0,
        ThicknessMode::Thick,
        0.0,
        false,
    )
    .unwrap();
    assert!(!thick.regions.is_empty());
    assert!(
        quality::thickness(
            &shelled,
            ThicknessMethod::Ray,
            0.0,
            ThicknessMode::Thin,
            0.0,
            false
        )
        .is_err()
    );
}

#[test]
fn tangent_edges_deviate_nothing_and_sharp_edges_ninety_degrees() {
    let b = Shape::make_box(40.0, 30.0, 20.0).unwrap();
    let edge = (0..b.count(Kind::Edge))
        .find(|e| {
            let i = b.edge_info(*e).unwrap();
            i.mid.z > 19.9 && i.mid.y > 29.9
        })
        .unwrap();
    let rounded = b.fillet(&[edge], 5.0).unwrap().shape;
    let fillet = face_where(&rounded, |i| {
        i.kind == of_model::geom::SurfaceKind::Cylinder
    });
    let faces = rounded.edge_faces();
    let tangent: Vec<u32> = (0..rounded.count(Kind::Edge))
        .filter(|e| faces[*e as usize].contains(&fillet) && faces[*e as usize].len() == 2)
        .filter(|e| rounded.edge_info(*e).unwrap().kind == of_model::geom::CurveKind::Line)
        .collect();
    assert_eq!(tangent.len(), 2);
    for d in quality::edge_deviation(&rounded, &tangent, 12).unwrap() {
        assert!(d.max.to_degrees() < 0.01, "{}", d.max.to_degrees());
    }
    let sharp: Vec<u32> = quality::shared_edges(&rounded)
        .into_iter()
        .filter(|e| !faces[*e as usize].contains(&fillet))
        .take(3)
        .collect();
    for d in quality::edge_deviation(&rounded, &sharp, 6).unwrap() {
        assert!(
            (d.mean.to_degrees() - 90.0).abs() < 1e-6,
            "{}",
            d.mean.to_degrees()
        );
    }
}

#[test]
fn combs_on_a_circle_read_its_curvature() {
    let c = cylinder(DVec2::ZERO, 8.0, 0.0, 10.0);
    let circle = (0..c.count(Kind::Edge))
        .find(|e| c.edge_info(*e).unwrap().kind == of_model::geom::CurveKind::Circle)
        .unwrap();
    let combs = quality::edge_combs(&c, &[circle], 24, 40.0).unwrap();
    assert!((combs[0].max - 1.0 / 8.0).abs() < 1e-9);
    // Teeth stick out of the circle by k × scale = 5 mm.
    for (p, tip) in combs[0].points.iter().zip(&combs[0].tips) {
        let (p, tip) = (DVec3::from_array(*p), DVec3::from_array(*tip));
        assert!(((tip - p).length() - 5.0).abs() < 1e-6);
        assert!(tip.truncate().length() > p.truncate().length());
    }
}

#[test]
fn an_off_centre_hole_breaks_symmetry() {
    let b = Shape::make_box(40.0, 20.0, 10.0).unwrap();
    let holed = b
        .boolean(
            BoolOp::Cut,
            &cylinder(DVec2::new(10.0, 10.0), 3.0, -1.0, 12.0),
        )
        .unwrap()
        .shape;
    let mid = Plane::new(DVec3::new(20.0, 0.0, 0.0), DVec3::Y, DVec3::X);
    let classes = quality::symmetry(&holed, &mid, 0.01).unwrap();
    let hole = face_where(&holed, |i| i.kind == of_model::geom::SurfaceKind::Cylinder);
    assert_eq!(classes[hole as usize], SymmetryClass::Unique);
    let left = face_where(&holed, |i| i.normal.x < -0.99);
    let right = face_where(&holed, |i| i.normal.x > 0.99);
    assert_eq!(classes[left as usize], SymmetryClass::Symmetric);
    assert_eq!(classes[right as usize], SymmetryClass::Symmetric);
    // About a plane the block isn't symmetric across, the end faces are unique.
    let off = Plane::new(DVec3::new(25.0, 0.0, 0.0), DVec3::Y, DVec3::X);
    let classes = quality::symmetry(&holed, &off, 0.01).unwrap();
    assert_eq!(classes[left as usize], SymmetryClass::Unique);
}

#[test]
fn draft_field_reads_face_angles() {
    let b = Shape::make_box(10.0, 10.0, 10.0).unwrap();
    let f = quality::draft_field(&b, DVec3::Z, 0.0).unwrap();
    let deg: Vec<f64> = f.values.iter().map(|v| (*v as f64).to_degrees()).collect();
    assert!(deg.iter().any(|d| (d - 90.0).abs() < 1e-4));
    assert!(deg.iter().any(|d| (d + 90.0).abs() < 1e-4));
    assert!(deg.iter().any(|d| d.abs() < 1e-4));
}
