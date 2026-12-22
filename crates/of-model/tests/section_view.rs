//! Section views resolved to planes and cut faces, against hand
//! calculations and the section properties tool.

use of_model::display::{SectionPlane, SectionView};
use of_model::evaluate::{Frame, SectionTarget, planar_properties, section_properties};
use of_model::geom::{DVec2, DVec3, Kind, Shape, SurfaceKind};
use of_model::section_view::{CutFace, CutPlane, SectionError, cut, part_planes};
use of_model::sketch::{Sketch, tools};
use of_model::*;

fn extrude(doc: &mut Document, sk: Sketch, depth: f64, cut: bool, merge: bool) -> FeatureId {
    let sketch = doc.add(FeatureKind::Sketch(SketchFeature {
        plane: Ref::FrontPlane,
        sketch: sk,
    }));
    doc.add(FeatureKind::Extrude(Extrude {
        sketch,
        cut,
        start_offset: 0.0,
        end1: EndCondition::Blind { depth },
        reverse: false,
        end2: None,
        thin: None,
        flip_side_to_cut: false,
        merge,
    }))
}

fn rectangle(a: [f64; 2], b: [f64; 2]) -> Sketch {
    let mut sk = Sketch::new();
    tools::corner_rectangle(&mut sk, DVec2::from(a), DVec2::from(b));
    sk
}

/// A 60 × 40 × 20 block from the origin with a Ø10 hole through it along Z
/// at (15, 10), and a separate 10 × 10 × 20 block at x 80.
fn model() -> Model {
    let mut doc = Document::new();
    extrude(
        &mut doc,
        rectangle([0.0, 0.0], [60.0, 40.0]),
        20.0,
        false,
        false,
    );
    let mut hole = Sketch::new();
    let c = hole.add_point(DVec2::new(15.0, 10.0));
    hole.add_circle(c, 5.0).unwrap();
    extrude(&mut doc, hole, 20.0, true, true);
    extrude(
        &mut doc,
        rectangle([80.0, 0.0], [90.0, 10.0]),
        20.0,
        false,
        false,
    );
    let mut m = Model::new(doc);
    m.rebuild();
    for s in m.statuses() {
        assert!(s.error.is_none(), "feature {} failed: {:?}", s.id, s.error);
    }
    assert_eq!(m.state().bodies.len(), 2);
    m
}

fn on(reference: Ref, offset: f64) -> SectionPlane {
    SectionPlane {
        reference: Some(reference),
        component: Vec::new(),
        origin: None,
        normal: None,
        offset,
        rotation: [0.0; 2],
        flip: false,
    }
}

fn at(origin: [f64; 3], normal: [f64; 3]) -> SectionPlane {
    SectionPlane {
        reference: None,
        origin: Some(origin),
        normal: Some(normal),
        ..on(Ref::FrontPlane, 0.0)
    }
}

fn view(planes: Vec<SectionPlane>) -> SectionView {
    SectionView {
        planes,
        caps: true,
        ..Default::default()
    }
}

fn faces(m: &Model, body: usize, v: &SectionView) -> (Vec<CutPlane>, Vec<CutFace>) {
    let planes = part_planes(m.state(), v).unwrap();
    let f = cut(&m.state().bodies[body].geometry.shape, &planes).unwrap();
    (planes, f)
}

/// Total cut area on each plane of the first body.
fn areas(m: &Model, v: &SectionView) -> Vec<f64> {
    let (planes, f) = faces(m, 0, v);
    (0..planes.len())
        .map(|i| {
            f.iter()
                .filter(|f| f.plane == i)
                .map(|f| f.shape.area())
                .sum()
        })
        .collect()
}

fn close(a: f64, b: f64) {
    assert!((a - b).abs() <= 1e-6 * b.abs().max(1.0), "{a} != {b}");
}

const HOLE: f64 = std::f64::consts::PI * 25.0;

#[test]
fn a_cut_matches_section_properties() {
    let mut m = model();
    let plane = m.doc.add(FeatureKind::Plane(PlaneDef::Offset {
        reference: Ref::FrontPlane,
        distance: 7.0,
        flip: false,
    }));
    m.rebuild();
    let v = view(vec![on(Ref::FrontPlane, 7.0)]);
    let planes = part_planes(m.state(), &v).unwrap();
    let mut shapes = Vec::new();
    for b in &m.state().bodies {
        let f = cut(&b.geometry.shape, &planes).unwrap();
        assert_eq!(f.len(), 1);
        shapes.extend(f.into_iter().map(|f| f.shape));
    }
    close(shapes[0].area(), 2400.0 - HOLE);
    close(shapes[1].area(), 100.0);
    let want = section_properties(
        m.state(),
        &SectionTarget::Plane {
            plane: Ref::Feature { id: plane },
        },
        None,
    )
    .unwrap();
    let all = Shape::compound(&shapes);
    let got = planar_properties(&all, &planes[0].plane, &Frame::WORLD).unwrap();
    close(got.area, want.area);
    assert!((got.centroid - want.centroid).length() < 1e-6);
    for (a, b) in [
        (got.ixx, want.ixx),
        (got.iyy, want.iyy),
        (got.ixy, want.ixy),
        (got.polar, want.polar),
    ] {
        close(a, b);
    }
}

#[test]
fn planes_trim_each_other() {
    let m = model();
    // Keeps x ≤ 30, y ≤ 20 and z ≤ 8: the corner with the hole.
    let v = view(vec![
        on(Ref::RightPlane, 30.0),
        on(Ref::TopPlane, 20.0),
        on(Ref::FrontPlane, 8.0),
    ]);
    let a = areas(&m, &v);
    close(a[0], 20.0 * 8.0);
    close(a[1], 30.0 * 8.0);
    close(a[2], 600.0 - HOLE);
    // Flipped, the first plane keeps the other half without moving.
    let mut f = v.clone();
    f.planes[0].flip = true;
    let a = areas(&m, &f);
    close(a[0], 20.0 * 8.0);
    close(a[1], 30.0 * 8.0);
    close(a[2], 600.0);
    // Two planes with the same normal: only the nearer one cuts.
    let near = view(vec![on(Ref::FrontPlane, 8.0), on(Ref::FrontPlane, 4.0)]);
    let a = areas(&m, &near);
    close(a[0], 0.0);
    close(a[1], 2400.0 - HOLE);
    // The same plane twice cuts once; back to back keeps nothing.
    let twice = view(vec![on(Ref::FrontPlane, 8.0), on(Ref::FrontPlane, 8.0)]);
    close(areas(&m, &twice).iter().sum(), 2400.0 - HOLE);
    let mut back = twice;
    back.planes[1].flip = true;
    assert_eq!(areas(&m, &back), [0.0, 0.0]);
}

#[test]
fn a_zone_keeps_its_box() {
    let m = model();
    let zone = SectionView {
        zonal: Some([[5.0, 10.0, 5.0], [30.0, 50.0, 15.0]]),
        ..Default::default()
    };
    let (planes, _) = faces(&m, 0, &zone);
    assert_eq!(planes.len(), 6);
    let a = areas(&m, &zone);
    close(a[0], 30.0 * 10.0); // min x
    close(a[1], 30.0 * 10.0); // max x
    close(a[2], (25.0 - 10.0) * 10.0); // min y, through the hole's axis
    close(a[3], 0.0); // max y is past the block
    close(a[4], 25.0 * 30.0 - HOLE / 2.0);
    close(a[5], 25.0 * 30.0 - HOLE / 2.0);
    // What stays satisfies every clip equation.
    let inside = |p: DVec3| {
        planes.iter().all(|c| {
            let [a, b, k, d] = c.clip();
            a * p.x + b * p.y + k * p.z + d >= 0.0
        })
    };
    assert!(inside(DVec3::new(20.0, 20.0, 10.0)));
    assert!(!inside(DVec3::new(20.0, 20.0, 16.0)));
    assert!(!inside(DVec3::new(4.0, 20.0, 10.0)));
    // A plane trims the zone further.
    let both = SectionView {
        planes: vec![on(Ref::FrontPlane, 10.0)],
        ..zone
    };
    let a = areas(&m, &both);
    close(a[0], 25.0 * 30.0 - HOLE / 2.0);
    close(a[2], 30.0 * 5.0);
}

#[test]
fn planes_turn_about_their_origin_then_move() {
    let m = model();
    let quarter = std::f64::consts::FRAC_PI_4;
    let mut p = at([30.0, 20.0, 10.0], [0.0, 0.0, 1.0]);
    // About X by 45°: +Z turns towards -Y.
    p.rotation = [quarter, 0.0];
    let plane = part_planes(m.state(), &view(vec![p.clone()])).unwrap()[0].plane;
    let s = quarter.sin();
    assert!((plane.normal - DVec3::new(0.0, -s, s)).length() < 1e-12);
    assert!((plane.x_dir - DVec3::X).length() < 1e-12);
    // About Y by 45°: +Z turns towards +X.
    p.rotation = [0.0, quarter];
    p.offset = 2.0;
    let plane = part_planes(m.state(), &view(vec![p.clone()])).unwrap()[0].plane;
    let n = DVec3::new(s, 0.0, s);
    assert!((plane.normal - n).length() < 1e-12);
    assert!((plane.origin - (DVec3::new(30.0, 20.0, 10.0) + n * 2.0)).length() < 1e-12);
    // The tilted cut is 40 wide and 20√2 long, clear of the hole.
    let (_, f) = faces(&m, 0, &view(vec![p.clone()]));
    close(f[0].shape.area(), 40.0 * 20.0 * 2f64.sqrt());
    p.flip = true;
    let flipped = part_planes(m.state(), &view(vec![p])).unwrap()[0].plane;
    assert_eq!(flipped.origin, plane.origin);
    assert_eq!(flipped.normal, -plane.normal);
}

#[test]
fn a_plane_on_a_face_cuts_only_through_material() {
    // A 40 × 40 × 10 base under a 20 × 40 × 30 riser.
    let mut doc = Document::new();
    extrude(
        &mut doc,
        rectangle([0.0, 0.0], [40.0, 40.0]),
        10.0,
        false,
        false,
    );
    extrude(
        &mut doc,
        rectangle([0.0, 0.0], [20.0, 40.0]),
        30.0,
        false,
        true,
    );
    let mut m = Model::new(doc);
    m.rebuild();
    let whole = m.state().everything().unwrap();
    let face = |z: f64| {
        let i = (0..whole.shape.count(Kind::Face))
            .find(|i| {
                let f = whole.shape.face_info(*i).unwrap();
                f.kind == SurfaceKind::Plane && f.normal.z > 0.9 && (f.point.z - z).abs() < 1e-6
            })
            .unwrap();
        m.state().ref_for(Kind::Face, i).unwrap()
    };
    // At the step only the riser is cut, though the plane lies on the step.
    let v = view(vec![on(face(10.0), 0.0)]);
    let (planes, _) = faces(&m, 0, &v);
    assert!((planes[0].plane.origin - DVec3::new(30.0, 20.0, 10.0)).length() < 1e-9);
    close(areas(&m, &v)[0], 800.0);
    // On the top face nothing is.
    assert_eq!(areas(&m, &view(vec![on(face(30.0), 0.0)])), [0.0]);
    close(areas(&m, &view(vec![on(face(30.0), -1.0)]))[0], 800.0);
}

#[test]
fn bad_references_are_refused() {
    let m = model();
    let planes = |v: SectionView| part_planes(m.state(), &v).unwrap_err();
    let gone = planes(view(vec![
        on(Ref::FrontPlane, 0.0),
        on(
            Ref::Face {
                name: "9.side".into(),
            },
            0.0,
        ),
    ]));
    match gone {
        SectionError::Missing(m) => {
            assert!(m.contains("section plane 2") && m.contains("9.side"), "{m}");
        }
        other => panic!("{other:?}"),
    }
    let whole = &m.state().everything().unwrap().shape;
    let round = (0..whole.count(Kind::Face))
        .find(|i| whole.face_info(*i).unwrap().kind == SurfaceKind::Cylinder)
        .unwrap();
    let curved = m.state().ref_for(Kind::Face, round).unwrap();
    for r in [curved, Ref::Origin] {
        match planes(view(vec![on(r, 0.0)])) {
            SectionError::NotPlanar(m) => assert!(m.contains("flat face"), "{m}"),
            other => panic!("{other:?}"),
        }
    }
    let body = planes(SectionView {
        exclude: vec![BodyId("b99:0".into())],
        ..view(vec![on(Ref::FrontPlane, 1.0)])
    });
    assert!(matches!(body, SectionError::UnknownBody(m) if m.contains("b99:0")));
}
