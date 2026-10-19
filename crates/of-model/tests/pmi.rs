//! PMI: feature recognition and annotation evaluation on a machined plate.

use of_model::pmi::evaluate::evaluate;
use of_model::pmi::recognize::{self, Found};
use of_model::pmi::{
    Annotation3d, AnnotationKind3d, Characteristic, DatumRef, GtolRow, HoleForm, PatternKind,
    PmiFeatureKind, Recognition, Target, Tolerance,
};
use of_model::{
    geom::{DVec2, DVec3},
    sketch::{Sketch, tools},
    *,
};

fn sketch(doc: &mut Document, build: impl FnOnce(&mut Sketch)) -> FeatureId {
    let mut sk = Sketch::new();
    build(&mut sk);
    doc.add(FeatureKind::Sketch(SketchFeature {
        plane: Ref::FrontPlane,
        sketch: sk,
    }))
}

fn extrude(doc: &mut Document, sketch: FeatureId, end: EndCondition, cut: bool, reverse: bool) {
    doc.add(FeatureKind::Extrude(Extrude {
        sketch,
        cut,
        start_offset: 0.0,
        end1: end,
        reverse,
        end2: None,
        thin: None,
        flip_side_to_cut: false,
        merge: true,
    }));
}

fn ok(m: &Model) {
    for s in m.statuses() {
        assert!(s.error.is_none(), "feature {} failed: {:?}", s.id, s.error);
    }
}

/// A 120 × 80 × 15 plate with three Ø6 holes in a row, four Ø5 holes on a
/// grid, a counterbored hole, a blind Ø8 hole, a slot, a pocket and a boss.
pub fn plate() -> Model {
    let mut doc = Document::new();
    let base = sketch(&mut doc, |s| {
        tools::corner_rectangle(s, DVec2::ZERO, DVec2::new(120.0, 80.0));
    });
    extrude(
        &mut doc,
        base,
        EndCondition::Blind { depth: 15.0 },
        false,
        false,
    );
    let through = sketch(&mut doc, |s| {
        for x in [20.0, 40.0, 60.0] {
            s.add_circle_at(DVec2::new(x, 60.0), 3.0);
        }
        for (x, y) in [(90.0, 50.0), (110.0, 50.0), (90.0, 70.0), (110.0, 70.0)] {
            s.add_circle_at(DVec2::new(x, y), 2.5);
        }
        s.add_circle_at(DVec2::new(20.0, 20.0), 3.3);
    });
    extrude(&mut doc, through, EndCondition::ThroughAll, true, false);
    let cbore = sketch(&mut doc, |s| {
        s.add_circle_at(DVec2::new(20.0, 20.0), 5.5);
    });
    extrude(
        &mut doc,
        cbore,
        EndCondition::Blind { depth: 6.0 },
        true,
        false,
    );
    let blind = sketch(&mut doc, |s| {
        s.add_circle_at(DVec2::new(40.0, 20.0), 4.0);
    });
    extrude(
        &mut doc,
        blind,
        EndCondition::Blind { depth: 10.0 },
        true,
        false,
    );
    let slot = sketch(&mut doc, |s| {
        tools::straight_slot(s, DVec2::new(60.0, 15.0), DVec2::new(80.0, 15.0), 8.0).unwrap();
    });
    extrude(&mut doc, slot, EndCondition::ThroughAll, true, false);
    let pocket = sketch(&mut doc, |s| {
        tools::corner_rectangle(s, DVec2::new(60.0, 30.0), DVec2::new(80.0, 45.0));
    });
    extrude(
        &mut doc,
        pocket,
        EndCondition::Blind { depth: 5.0 },
        true,
        false,
    );
    let boss = sketch(&mut doc, |s| {
        s.add_circle_at(DVec2::new(100.0, 20.0), 10.0);
    });
    extrude(
        &mut doc,
        boss,
        EndCondition::Blind { depth: 10.0 },
        false,
        true,
    );
    let m = Model::new(doc);
    ok(&m);
    m
}

fn count(found: &[Found], pred: impl Fn(&Found) -> bool) -> usize {
    found
        .iter()
        .filter(|f| f.pattern.is_none() && pred(f))
        .count()
}

#[test]
fn every_feature_of_the_plate_is_recognised() {
    let m = plate();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let holes = |form: HoleForm, through: bool| {
        count(
            &found,
            |f| matches!(&f.kind, PmiFeatureKind::Hole { form: g, through: t, .. } if *g == form && *t == through),
        )
    };
    assert_eq!(holes(HoleForm::Simple, true), 7, "{found:#?}");
    assert_eq!(holes(HoleForm::Counterbore, true), 1);
    assert_eq!(holes(HoleForm::Simple, false), 1);
    assert_eq!(
        count(&found, |f| matches!(
            f.kind,
            PmiFeatureKind::Slot { through: true }
        )),
        1
    );
    assert_eq!(
        count(&found, |f| matches!(
            f.kind,
            PmiFeatureKind::Pocket { through: false }
        )),
        1
    );
    assert_eq!(count(&found, |f| f.kind == PmiFeatureKind::Boss), 1);
    // The plate's length and breadth are widths (its thickness is broken by
    // the boss and pocket floor, so it stays two planes).
    assert!(count(&found, |f| f.kind == PmiFeatureKind::Width) >= 2);
    let patterns: Vec<&Found> = found.iter().filter(|f| f.pattern.is_some()).collect();
    assert_eq!(patterns.len(), 2, "{patterns:#?}");
    assert!(
        patterns
            .iter()
            .all(|p| p.pattern == Some(PatternKind::Linear))
    );
    let mut sizes: Vec<usize> = patterns.iter().map(|p| p.members.len()).collect();
    sizes.sort();
    assert_eq!(sizes, vec![3, 4]);
}

#[test]
fn ids_survive_rebuilds_and_annotations_evaluate() {
    let mut m = plate();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut p = std::mem::take(&mut m.doc.pmi);
    let new = recognize::merge(&mut p, m.state(), &found);
    m.doc.pmi = p;
    assert_eq!(new.len(), found.len());
    let cbore = m
        .doc
        .pmi
        .features
        .iter()
        .find(|f| {
            matches!(
                f.kind,
                PmiFeatureKind::Hole {
                    form: HoleForm::Counterbore,
                    ..
                }
            )
        })
        .unwrap()
        .clone();
    let row = m
        .doc
        .pmi
        .features
        .iter()
        .find(|f| f.pattern.is_some() && f.members.len() == 3)
        .unwrap()
        .clone();
    let top = m
        .doc
        .pmi
        .features
        .iter()
        .find(|f| f.kind == PmiFeatureKind::Plane)
        .unwrap()
        .clone();
    let id = |p: &mut pmi::Pmi| p.take_id();
    let a1 = id(&mut m.doc.pmi);
    let a2 = id(&mut m.doc.pmi);
    let a3 = id(&mut m.doc.pmi);
    m.doc.pmi.annotations = vec![
        Annotation3d {
            id: a1,
            view: Some(1),
            at: None,
            hidden: false,
            flipped: false,
            kind: AnnotationKind3d::Size {
                feature: cbore.id,
                tolerance: Tolerance::None,
                size: String::new(),
            },
        },
        Annotation3d {
            id: a2,
            view: Some(1),
            at: None,
            hidden: false,
            flipped: false,
            kind: AnnotationKind3d::Size {
                feature: row.id,
                tolerance: Tolerance::Symmetric { value: 0.05 },
                size: String::new(),
            },
        },
        Annotation3d {
            id: a3,
            view: Some(1),
            at: None,
            hidden: false,
            flipped: false,
            kind: AnnotationKind3d::Gtol {
                target: Target::Feature { id: row.id },
                rows: vec![GtolRow {
                    characteristic: Characteristic::Position,
                    tolerance: "0.1".into(),
                    diameter: true,
                    modifiers: vec![],
                    datums: vec![DatumRef {
                        label: "A".into(),
                        modifier: None,
                    }],
                }],
                above: String::new(),
            },
        },
    ];
    let _ = top;
    m.doc.pmi.validate().unwrap();
    let s = evaluate(&m.doc.pmi, m.state(), m.doc.units);
    let text = |id: u32| s.annotations.iter().find(|a| a.id == id).unwrap().clone();
    let c = text(a1);
    assert!(!c.dangling, "{c:?}");
    assert_eq!(
        c.text,
        vec!["⌀6.60 THRU".to_string(), "⌴ ⌀11.00 ↧6.00".to_string()]
    );
    assert_eq!(text(a2).text, vec!["3X ⌀6.00 ±0.05 THRU".to_string()]);
    let g = text(a3);
    assert_eq!(g.rows[0].tolerance, "⌀0.1");
    assert_eq!(g.rows[0].datums, vec!["A".to_string()]);

    // Recognising again after an unrelated rebuild keeps every ID.
    let ids: Vec<u32> = m.doc.pmi.features.iter().map(|f| f.id).collect();
    m.rebuild_all();
    let again = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut p = std::mem::take(&mut m.doc.pmi);
    assert!(recognize::merge(&mut p, m.state(), &again).is_empty());
    m.doc.pmi = p;
    let mut after: Vec<u32> = m.doc.pmi.features.iter().map(|f| f.id).collect();
    let mut before = ids;
    after.sort();
    before.sort();
    assert_eq!(after, before);

    // Suppressing the counterbore cut leaves its callout dangling.
    let cut = m
        .doc
        .features
        .iter()
        .find(|f| f.name == "Cut-Extrude2")
        .unwrap()
        .id;
    m.doc.feature_mut(cut).unwrap().suppressed = true;
    m.rebuild();
    let s = evaluate(&m.doc.pmi, m.state(), m.doc.units);
    let c = s.annotations.iter().find(|a| a.id == a1).unwrap();
    assert!(c.dangling, "{c:?}");
}

#[test]
fn an_auto_scheme_leaves_every_feature_fully_toleranced() {
    use of_model::pmi::scheme::{self, PartType, SchemeOptions, Status, ToleranceType};
    for tolerance_type in [ToleranceType::Geometric, ToleranceType::PlusMinus] {
        let mut m = plate();
        let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
        let mut p = std::mem::take(&mut m.doc.pmi);
        recognize::merge(&mut p, m.state(), &found);
        // Before any scheme nothing is toleranced.
        assert!(
            scheme::status(&p, m.state())
                .iter()
                .all(|s| s.status == Status::None)
        );
        let added = scheme::auto_scheme(
            &p,
            m.state(),
            &SchemeOptions {
                part_type: PartType::Prismatic,
                tolerance_type,
                ..Default::default()
            },
        )
        .unwrap();
        p.annotations.extend(added);
        p.validate().unwrap();
        let datums = p
            .annotations
            .iter()
            .filter(|a| matches!(a.kind, AnnotationKind3d::Datum { .. }))
            .count();
        assert_eq!(datums, 3);
        let status = scheme::status(&p, m.state());
        let bad: Vec<_> = status
            .iter()
            .filter(|s| s.status != Status::Fully)
            .map(|s| (p.feature(s.id).unwrap().name.clone(), s.clone()))
            .collect();
        assert!(bad.is_empty(), "{tolerance_type:?}: {bad:#?}");
        // Every annotation evaluates.
        let e = evaluate(&p, m.state(), m.doc.units);
        let dangling: Vec<_> = e.annotations.iter().filter(|a| a.dangling).collect();
        assert!(dangling.is_empty(), "{dangling:#?}");
        // Labels in one view don't overlap.
        let h = e.text_height;
        let boxes: Vec<_> = e
            .annotations
            .iter()
            .map(|a| {
                let up = DVec3::from_array(a.up);
                let n = DVec3::from_array(a.normal);
                let right = if n == DVec3::ZERO {
                    DVec3::X
                } else {
                    up.cross(n).normalize()
                };
                let at = DVec3::from_array(a.at);
                let (w, ht) = of_model::pmi::evaluate::label_size(a, h);
                (a, at.dot(right), at.dot(up), w, ht)
            })
            .collect();
        for (i, (a, x, y, w, ht)) in boxes.iter().enumerate() {
            for (b, bx, by, bw, bh) in &boxes[i + 1..] {
                if a.view != b.view {
                    continue;
                }
                let apart = x + w <= *bx || bx + bw <= *x || y + ht <= *by || by + bh <= *y;
                assert!(apart, "{:?} {:?} overlap {:?}", a.text, b.text, a.view);
            }
        }
        // Removing a hole's position leaves it under constrained.
        if tolerance_type == ToleranceType::Geometric {
            let pattern = p
                .features
                .iter()
                .find(|f| f.pattern.is_some() && f.members.len() == 3)
                .unwrap()
                .id;
            p.annotations.retain(|a| {
                !matches!(&a.kind, AnnotationKind3d::Gtol { target: Target::Feature { id }, .. } if *id == pattern)
            });
            let s = scheme::status(&p, m.state());
            let hole = s
                .iter()
                .find(|x| x.id == p.feature(pattern).unwrap().members[0])
                .unwrap();
            assert_eq!(hole.status, Status::Under, "{hole:?}");
        }
    }
}

/// A stepped shaft: Ø30 × 40 then Ø20 × 30 along X, turned about the X axis.
fn shaft() -> Model {
    let mut doc = Document::new();
    let mut sk = Sketch::new();
    let pts = [
        (0.0, 0.0),
        (70.0, 0.0),
        (70.0, 10.0),
        (40.0, 10.0),
        (40.0, 15.0),
        (0.0, 15.0),
    ];
    let ids: Vec<_> = pts
        .iter()
        .map(|(x, y)| sk.add_point(DVec2::new(*x, *y)))
        .collect();
    let lines: Vec<_> = (0..ids.len())
        .map(|i| sk.add_line(ids[i], ids[(i + 1) % ids.len()]).unwrap())
        .collect();
    let s = doc.add(FeatureKind::Sketch(SketchFeature {
        plane: Ref::FrontPlane,
        sketch: sk,
    }));
    doc.add(FeatureKind::Revolve(Revolve {
        sketch: s,
        axis: Ref::SketchEntity {
            sketch: s,
            entity: lines[0],
        },
        angle: RevolveAngle::Blind {
            angle: std::f64::consts::TAU,
        },
        end2: None,
        cut: false,
        reverse: false,
        thin: None,
        merge: true,
    }));
    let m = Model::new(doc);
    ok(&m);
    m
}

#[test]
fn a_turned_scheme_datums_the_axis() {
    use of_model::pmi::scheme::{self, PartType, SchemeOptions, Status};
    let mut m = shaft();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut p = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut p, m.state(), &found);
    let added = scheme::auto_scheme(
        &p,
        m.state(),
        &SchemeOptions {
            part_type: PartType::Turned,
            ..Default::default()
        },
    )
    .unwrap();
    p.annotations.extend(added);
    // Datum A is the Ø30 cylinder.
    let a = p
        .annotations
        .iter()
        .find_map(|x| match &x.kind {
            AnnotationKind3d::Datum {
                label,
                target: Target::Feature { id },
            } if label == "A" => Some(*id),
            _ => None,
        })
        .expect("datum A on a feature");
    let s = evaluate(&p, m.state(), m.doc.units);
    let d = s.features.iter().find(|f| f.id == a).unwrap();
    assert!((d.sizes["diameter"] - 30.0).abs() < 1e-6, "{:?}", d.sizes);
    let bad: Vec<_> = scheme::status(&p, m.state())
        .into_iter()
        .filter(|x| x.status != Status::Fully)
        .map(|x| (p.feature(x.id).unwrap().name.clone(), x))
        .collect();
    assert!(bad.is_empty(), "{bad:#?}");
}
