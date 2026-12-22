//! Tolerance stack-ups against hand calculations.

mod common;

use common::*;
use of_assembly::stackup::{StackupStudy, analyse};
use of_assembly::*;
use of_model::pmi::{
    Annotation3d, AnnotationKind3d, Measured, PmiFeature, PmiFeatureKind, Target, Tolerance,
};
use of_model::{Document, Ref};

fn annotate(doc: &mut Document, kind: AnnotationKind3d) {
    let id = doc.pmi.take_id();
    doc.pmi.annotations.push(Annotation3d {
        id,
        view: Some(1),
        at: None,
        hidden: false,
        flipped: false,
        kind,
    });
}

/// A 40 × 40 × 10 block whose height is toleranced ±0.1 from its bottom.
fn toleranced_block() -> Document {
    let mut doc = block_doc(40.0, 40.0, 10.0);
    let bottom = plane_face(&doc, -DVec3::Z, 0.0);
    let top = plane_face(&doc, DVec3::Z, 10.0);
    annotate(
        &mut doc,
        AnnotationKind3d::Location {
            from: Target::Topology { reference: bottom },
            to: Target::Topology { reference: top },
            tolerance: Tolerance::Symmetric { value: 0.1 },
            measured: Measured::Normal,
        },
    );
    doc
}

#[test]
fn three_stacked_blocks_add_up_by_worst_case_and_rss() {
    let dir = Scratch::new("stack");
    let doc = toleranced_block();
    let path = save(&doc, &dir.path("block.ofp"));
    let mut a = Assembly::default();
    let ids: Vec<String> = (0..3)
        .map(|i| {
            a.insert(
                &path,
                Some(Pose::new(
                    DVec3::new(0.0, 0.0, 12.0 * i as f64),
                    DQuat::IDENTITY,
                )),
                None,
            )
            .unwrap()
        })
        .collect();
    let top = plane_face(&doc, DVec3::Z, 10.0);
    let bottom = plane_face(&doc, -DVec3::Z, 0.0);
    for w in ids.windows(2) {
        a.add_mate(
            None,
            MateKind::Coincident {
                a: r(&w[0], top.clone()),
                b: r(&w[1], bottom.clone()),
                alignment: Alignment::Closest,
            },
        )
        .unwrap();
    }
    assert!(a.diagnostics.solved, "{:?}", a.diagnostics);
    let study = StackupStudy {
        id: 1,
        name: "Height".into(),
        from: r(&ids[0], bottom.clone()),
        to: r(&ids[2], top.clone()),
        direction: None,
    };
    let s = analyse(&mut a, &study).unwrap();
    assert_close(s.nominal, 30.0, 1e-9);
    assert_eq!(s.contributors.len(), 3, "{:#?}", s.contributors);
    // The mate solver converges to 1e-8 of the model's size, so
    // sensitivities agree to about 1e-6.
    for c in &s.contributors {
        assert_close(c.sensitivity, 1.0, 1e-5);
        assert_close(c.share_worst, 1.0 / 3.0, 1e-5);
    }
    assert_close(s.worst_max - s.nominal, 0.3, 1e-6);
    assert_close(s.worst_min - s.nominal, -0.3, 1e-6);
    assert_close(s.rss_max - s.nominal, 0.1 * 3f64.sqrt(), 1e-6);
    // The analysis leaves the assembly where it was.
    let pose: Pose = a.doc.component(&ids[2]).unwrap().transform.into();
    assert_close(pose.translation.z, 20.0, 1e-9);
    assert!(a.perturbations.is_empty());
}

#[test]
fn a_pin_floats_in_its_hole_by_the_clearance() {
    let dir = Scratch::new("float");
    // A Ø10.2 hole (+0.1/0) and a Ø10 pin (0/−0.1).
    let mut plate = plate_doc(60.0, 40.0, 10.0, &[(30.0, 20.0, 5.1)]);
    let hole = cylinder_face(&plate, 5.1);
    let hole_id = plate.pmi.take_id();
    plate.pmi.features.push(PmiFeature {
        id: hole_id,
        name: "Hole1".into(),
        kind: PmiFeatureKind::Hole {
            form: Default::default(),
            through: true,
            thread: None,
        },
        faces: vec![hole.clone()],
        members: vec![],
        pattern: None,
        manual: true,
    });
    annotate(
        &mut plate,
        AnnotationKind3d::Size {
            feature: hole_id,
            tolerance: Tolerance::Bilateral {
                plus: 0.1,
                minus: 0.0,
            },
            size: String::new(),
        },
    );
    let mut pin = shaft_doc(5.0, 30.0);
    let pin_face = cylinder_face(&pin, 5.0);
    let pin_id = pin.pmi.take_id();
    pin.pmi.features.push(PmiFeature {
        id: pin_id,
        name: "Pin".into(),
        kind: PmiFeatureKind::Cylinder,
        faces: vec![pin_face.clone()],
        members: vec![],
        pattern: None,
        manual: true,
    });
    annotate(
        &mut pin,
        AnnotationKind3d::Size {
            feature: pin_id,
            tolerance: Tolerance::Bilateral {
                plus: 0.0,
                minus: 0.1,
            },
            size: String::new(),
        },
    );
    let pp = save(&plate, &dir.path("plate.ofp"));
    let sp = save(&pin, &dir.path("pin.ofp"));
    let mut a = Assembly::default();
    let p = a.insert(&pp, None, None).unwrap();
    let s = a
        .insert(
            &sp,
            Some(Pose::new(DVec3::new(30.0, 20.0, 10.0), DQuat::IDENTITY)),
            None,
        )
        .unwrap();
    a.add_mate(
        None,
        MateKind::Concentric {
            a: r(&p, hole.clone()),
            b: r(&s, pin_face.clone()),
            alignment: Alignment::Closest,
            lock_rotation: false,
        },
    )
    .unwrap();
    // From the plate's left side to the pin's axis, along X.
    let study = StackupStudy {
        id: 1,
        name: "Pin position".into(),
        from: r(&p, plane_face(&plate, -DVec3::X, 0.0)),
        to: r(&s, pin_face),
        direction: Some([1.0, 0.0, 0.0]),
    };
    let result = analyse(&mut a, &study).unwrap();
    assert_close(result.nominal, 30.0, 1e-6);
    let float = result
        .contributors
        .iter()
        .find(|c| c.label.contains("clearance"))
        .expect("a float contributor");
    // Hole up to Ø10.3, pin down to Ø9.9: (10.3 − 9.9) / 2 = 0.2.
    assert_close(float.tolerance, 0.2, 1e-9);
    assert_close(float.sensitivity.abs(), 1.0, 1e-3);
    let _ = Ref::Origin;
}

#[test]
fn pair_tolerances_fit_the_pin_to_its_hole() {
    use of_assembly::pmi::{FitKind, apply_pair, pair_tolerances};
    let dir = Scratch::new("pair");
    let plate = plate_doc(60.0, 40.0, 10.0, &[(30.0, 20.0, 5.0)]);
    let pin = shaft_doc(5.0, 30.0);
    let pp = save(&plate, &dir.path("plate.ofp"));
    let sp = save(&pin, &dir.path("pin.ofp"));
    let mut a = Assembly::default();
    let p = a.insert(&pp, None, None).unwrap();
    let s = a
        .insert(
            &sp,
            Some(Pose::new(DVec3::new(30.0, 20.0, 10.0), DQuat::IDENTITY)),
            None,
        )
        .unwrap();
    a.add_mate(
        None,
        MateKind::Concentric {
            a: r(&s, cylinder_face(&pin, 5.0)),
            b: r(&p, cylinder_face(&plate, 5.0)),
            alignment: Alignment::Closest,
            lock_rotation: false,
        },
    )
    .unwrap();
    let proposals = pair_tolerances(&mut a, FitKind::Clearance);
    assert_eq!(proposals.len(), 1);
    let pr = &proposals[0];
    assert_close(pr.diameter, 10.0, 1e-9);
    assert_eq!(
        (pr.hole_class.as_str(), pr.shaft_class.as_str()),
        ("H7", "g6")
    );
    assert_eq!(
        pr.hole.component,
        vec![p.clone()],
        "the plate holds the hole"
    );
    apply_pair(pr).unwrap();
    for (path, text) in [(&pp, "⌀10.00 H7 THRU"), (&sp, "⌀10.00 g6")] {
        let doc = of_model::file::load(path).unwrap();
        let m = of_model::Model::new(doc);
        let e = of_model::pmi::evaluate::evaluate(&m.doc.pmi, m.state(), m.doc.units);
        assert_eq!(e.annotations[0].text, vec![text.to_string()], "{path:?}");
    }
    // Applying again replaces rather than adds.
    apply_pair(pr).unwrap();
    assert_eq!(of_model::file::load(&pp).unwrap().pmi.annotations.len(), 1);
}
