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
    turned(&[
        (0.0, 0.0),
        (70.0, 0.0),
        (70.0, 10.0),
        (40.0, 10.0),
        (40.0, 15.0),
        (0.0, 15.0),
    ])
}

/// A solid turned from an outline about its first line.
fn turned(pts: &[(f64, f64)]) -> Model {
    let mut doc = Document::new();
    let mut sk = Sketch::new();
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

/// A relief groove is a cylinder between two shoulders, not a boss; the
/// bevel at the end is a chamfer and the taper a cone.
#[test]
fn turned_grooves_chamfers_and_tapers_are_recognised_and_toleranced() {
    use of_model::pmi::scheme::{self, PartType, SchemeOptions, Status, ToleranceType};
    let mut m = turned(&[
        (0.0, 0.0),
        (90.0, 0.0),
        (90.0, 8.0),
        (88.0, 10.0),
        (44.0, 10.0),
        (44.0, 8.0),
        (40.0, 8.0),
        (40.0, 15.0),
        (20.0, 15.0),
        (0.0, 5.0),
    ]);
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let kinds = |k: PmiFeatureKind| count(&found, |f| f.kind == k);
    assert_eq!(kinds(PmiFeatureKind::Chamfer), 1, "{found:#?}");
    assert_eq!(kinds(PmiFeatureKind::Cone), 1);
    assert_eq!(kinds(PmiFeatureKind::Boss), 0);
    assert_eq!(kinds(PmiFeatureKind::Cylinder), 3);
    assert_eq!(kinds(PmiFeatureKind::Surface), 0);
    let mut p = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut p, m.state(), &found);
    let s = evaluate(&p, m.state(), m.doc.units);
    let size = |k: PmiFeatureKind, key: &str| {
        let id = p.features.iter().find(|f| f.kind == k).unwrap().id;
        s.features.iter().find(|f| f.id == id).unwrap().sizes[key]
    };
    // 2 mm at 45°, and a taper rising 10 mm over 20 mm.
    assert!((size(PmiFeatureKind::Chamfer, "width") - 8f64.sqrt()).abs() < 1e-9);
    assert!((size(PmiFeatureKind::Cone, "angle") - 2.0 * 0.5f64.atan()).abs() < 1e-9);
    for tolerance_type in [ToleranceType::Geometric, ToleranceType::PlusMinus] {
        let options = SchemeOptions {
            part_type: PartType::Turned,
            tolerance_type,
            ..Default::default()
        };
        let mut p = p.clone();
        let added = scheme::auto_scheme(&p, m.state(), &options).unwrap();
        p.annotations.extend(added);
        // Plus and minus alone can't hold the diameters to one axis.
        for f in scheme::status(&p, m.state()) {
            let name = &p.feature(f.id).unwrap().name;
            if tolerance_type == ToleranceType::Geometric {
                assert_eq!(f.status, Status::Fully, "{name}: {f:?}");
            } else {
                assert_ne!(f.status, Status::None, "{name}: {f:?}");
            }
        }
        let e = evaluate(&p, m.state(), m.doc.units);
        assert!(e.annotations.iter().all(|a| !a.dangling), "{e:#?}");
    }
    // Bevels wider than the limit are cones.
    let narrow = Recognition {
        chamfer_max: 1.0,
        ..Default::default()
    };
    let found = recognize::recognize(m.state(), &narrow).unwrap();
    assert_eq!(count(&found, |f| f.kind == PmiFeatureKind::Cone), 2);
}

#[test]
fn pmi_round_trips_through_step_ap242() {
    use base64::Engine;
    use of_model::pmi::scheme::{self, SchemeOptions};
    use of_model::pmi::step;
    // A toleranced plate, with a fit on one hole and a note STEP can't carry.
    let mut m = plate();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut p = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut p, m.state(), &found);
    let added = scheme::auto_scheme(&p, m.state(), &SchemeOptions::default()).unwrap();
    p.annotations.extend(added);
    let blind = p
        .features
        .iter()
        .find(|f| {
            f.pattern.is_none() && matches!(f.kind, PmiFeatureKind::Hole { through: false, .. })
        })
        .map(|f| f.id)
        .unwrap();
    for a in &mut p.annotations {
        if let AnnotationKind3d::Size {
            feature, tolerance, ..
        } = &mut a.kind
            && *feature == blind
        {
            *tolerance = Tolerance::Fit {
                hole: Some("H7".into()),
                shaft: None,
                display: Default::default(),
            };
        }
    }
    let note = p.take_id();
    p.annotations.push(Annotation3d {
        id: note,
        view: None,
        at: Some([0.0, 0.0, 40.0]),
        hidden: false,
        flipped: false,
        kind: AnnotationKind3d::Note {
            text: "BREAK SHARP EDGES".into(),
            leader: None,
        },
    });
    m.doc.pmi = p;
    let before = evaluate(&m.doc.pmi, m.state(), m.doc.units);
    let out = step::to_step(&m.doc.pmi, m.state(), m.doc.units);
    assert_eq!(out.skipped.len(), 1, "{:?}", out.skipped);
    assert_eq!(out.skipped[0].id, note);
    let dir = std::env::temp_dir().join(format!("of-pmi-step-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("plate.step");
    // A saved view of the front annotation view, looking down -Z.
    let front: Vec<u32> = m
        .doc
        .pmi
        .annotations
        .iter()
        .filter(|a| a.view == Some(1) && out.written.contains(&a.id))
        .map(|a| a.id)
        .collect();
    let view: of_model::display::View3d = serde_json::from_value(serde_json::json!({
        "id": 1, "name": "Front ⌀ holes", "annotation_view": 1,
        "pose": { "position": [60, 40, 200], "target": [60, 40, 0], "up": [0, 1, 0], "height": 90 }
    }))
    .unwrap();
    let views = step::views_to_step(std::slice::from_ref(&view), &m.doc.pmi, &out);
    let shape = &m.state().everything().unwrap().shape;
    of_model::geom::write_step_pmi(
        shape,
        "Plate",
        &out.items,
        &views,
        &[],
        path.to_str().unwrap(),
    )
    .unwrap();

    // Import it as a new part.
    let mut doc = Document::new();
    doc.add(FeatureKind::Import(Import {
        format: ImportFormat::Step,
        source: "plate.step".into(),
        data: base64::engine::general_purpose::STANDARD.encode(std::fs::read(&path).unwrap()),
        mesh: None,
    }));
    let mut imported = Model::new(doc);
    imported.rebuild();
    ok(&imported);
    let target = &imported.state().everything().unwrap().shape;
    let file = of_model::geom::read_step_pmi(path.to_str().unwrap(), target).unwrap();
    let mut p2 = std::mem::take(&mut imported.doc.pmi);
    let got = step::from_step(&file.items, imported.state(), &mut p2);
    // The saved view comes back as a 3D view with the same camera and the
    // front view's annotations.
    let mut display = of_model::display::Display::default();
    let added = step::views_from_step(&file.views, &got, &mut display);
    assert_eq!(added.len(), 1, "{:?}", file.views);
    let v = &display.views3d[0];
    assert_eq!(v.name, "Front ⌀ holes");
    let close = |a: [f64; 3], b: [f64; 3]| (0..3).all(|i| (a[i] - b[i]).abs() < 1e-6);
    assert!(close(v.pose.position, [60.0, 40.0, 200.0]), "{:?}", v.pose);
    assert!(close(v.pose.target, [60.0, 40.0, 0.0]), "{:?}", v.pose);
    assert!(close(v.pose.up, [0.0, 1.0, 0.0]), "{:?}", v.pose);
    assert!((v.pose.height.unwrap() - 90.0).abs() < 1e-6);
    // Annotations split into several items (multi-row frames) come back as
    // several; every front annotation is shown.
    assert!(
        v.annotations.len() >= front.len(),
        "{} < {}",
        v.annotations.len(),
        front.len()
    );
    assert!(got.skipped.is_empty(), "{:?}", got.skipped);
    let after = evaluate(&p2, imported.state(), imported.doc.units);
    let dangling: Vec<_> = after.annotations.iter().filter(|a| a.dangling).collect();
    assert!(dangling.is_empty(), "{dangling:#?}");
    // Same annotations by kind, nominal and text.
    let summary = |s: &of_model::pmi::evaluate::PmiState| {
        let mut v: Vec<String> = s
            .annotations
            .iter()
            .filter(|a| a.kind != "note")
            .map(|a| {
                format!(
                    "{} {} {}",
                    a.kind,
                    a.nominal.map(|n| format!("{n:.3}")).unwrap_or_default(),
                    a.text
                        .iter()
                        .cloned()
                        .chain(a.rows.iter().map(|r| format!(
                            "{}{}{}",
                            r.symbol,
                            r.tolerance,
                            r.datums.join("")
                        )))
                        .collect::<Vec<_>>()
                        .join(" ")
                )
            })
            .collect();
        v.sort();
        v
    };
    let (a, b) = (summary(&before), summary(&after));
    assert_eq!(a.len(), b.len(), "before {a:#?}\nafter {b:#?}");
    let missing: Vec<_> = a.iter().filter(|x| !b.contains(x)).collect();
    assert!(
        missing.is_empty(),
        "lost or changed: {missing:#?}\nafter {b:#?}"
    );
    // On the same faces: each annotation anchors where it did, and each
    // feature it controls covers the same faces (by where they are, as the
    // imported body names its faces afresh).
    let placed = |s: &of_model::pmi::evaluate::PmiState| {
        let mut v: Vec<String> = s
            .annotations
            .iter()
            .filter(|a| a.kind != "note")
            .map(|a| {
                let [x, y, z] = a.anchor;
                format!("{} {x:.2} {y:.2} {z:.2}", a.kind)
            })
            .collect();
        v.sort();
        v
    };
    assert_eq!(placed(&before), placed(&after));
    let features = |s: &of_model::pmi::evaluate::PmiState| {
        let mut v: Vec<String> = s
            .features
            .iter()
            .map(|f| {
                let [x, y, z] = f.anchor;
                format!("{} {} faces {x:.2} {y:.2} {z:.2}", f.form, f.faces.len())
            })
            .collect();
        v.sort();
        v
    };
    assert_eq!(features(&before), features(&after));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn compare_matches_annotations_across_versions() {
    use of_model::pmi::compare::{ChangeKind, compare};
    use of_model::pmi::scheme::{self, SchemeOptions};
    let mut m = plate();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut a = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut a, m.state(), &found);
    let added = scheme::auto_scheme(&a, m.state(), &SchemeOptions::default()).unwrap();
    a.annotations.extend(added);
    // The newer version: every ID moved, one size loosened, one frame gone
    // and a note added.
    let mut b = a.clone();
    for x in &mut b.annotations {
        x.id += 1000;
    }
    let loosened = b
        .annotations
        .iter()
        .position(|x| matches!(x.kind, AnnotationKind3d::Size { .. }))
        .unwrap();
    if let AnnotationKind3d::Size { tolerance, .. } = &mut b.annotations[loosened].kind {
        *tolerance = Tolerance::Symmetric { value: 0.3 };
    }
    let loosened = b.annotations[loosened].id;
    let gone = b
        .annotations
        .iter()
        .position(|x| matches!(x.kind, AnnotationKind3d::Gtol { .. }))
        .unwrap();
    let removed_id = b.annotations.remove(gone).id - 1000;
    b.next_id = 5000;
    let note = b.take_id();
    b.annotations.push(Annotation3d {
        id: note,
        view: None,
        at: None,
        hidden: false,
        flipped: false,
        kind: AnnotationKind3d::Note {
            text: "NEW NOTE".into(),
            leader: None,
        },
    });
    let changes = compare(&a, m.state(), &b, m.state(), m.doc.units);
    let of = |k: ChangeKind| changes.iter().filter(|c| c.change == k).collect::<Vec<_>>();
    let changed = of(ChangeKind::Changed);
    assert_eq!(changed.len(), 1, "{changes:#?}");
    assert_eq!(changed[0].b, Some(loosened));
    assert!(
        changed[0].fields.iter().any(|f| f.field == "tolerance"),
        "{changed:#?}"
    );
    assert!(
        changed[0]
            .fields
            .iter()
            .any(|f| f.field == "text" && f.to.contains("±0.30")),
        "{changed:#?}"
    );
    let removed = of(ChangeKind::Removed);
    assert_eq!(removed.len(), 1, "{changes:#?}");
    assert_eq!(removed[0].a, Some(removed_id));
    let added = of(ChangeKind::Added);
    assert_eq!(added.len(), 1, "{changes:#?}");
    assert_eq!(added[0].label, "NEW NOTE");
    // A version against itself has no changes.
    assert!(compare(&a, m.state(), &a, m.state(), m.doc.units).is_empty());
}

#[test]
fn annotation_views_and_3d_views_survive_save_and_reopen() {
    use of_model::display::{Pose, View3d};
    use of_model::pmi::AnnotationView;
    let mut m = plate();
    let found = recognize::recognize(m.state(), &Recognition::default()).unwrap();
    let mut p = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut p, m.state(), &found);
    let added = of_model::pmi::scheme::auto_scheme(&p, m.state(), &Default::default()).unwrap();
    p.annotations.extend(added);
    // A custom annotation view, an annotation moved into it, one hidden
    // and one flipped.
    let view = p.take_id();
    p.views.push(AnnotationView {
        id: view,
        name: "Section A".into(),
        normal: [1.0, 0.0, 0.0],
        up: [0.0, 0.0, 1.0],
        plane: None,
    });
    p.annotations[0].view = Some(view);
    p.annotations[1].hidden = true;
    p.annotations[2].flipped = true;
    p.annotations[2].at = Some([10.0, 20.0, 30.0]);
    p.validate().unwrap();
    m.doc.pmi = p;
    let pose = |position: [f64; 3]| Pose {
        position,
        target: [60.0, 40.0, 7.5],
        up: [0.0, 1.0, 0.0],
        fov: None,
        height: Some(100.0),
    };
    m.doc.display.views3d = vec![
        View3d {
            id: 1,
            name: "Section A view".into(),
            pose: pose([300.0, 40.0, 7.5]),
            style: Default::default(),
            configuration: None,
            hidden: vec![],
            hidden_components: vec![],
            section: None,
            annotations: vec![],
            annotation_view: Some(view),
            publish: true,
            thumbnail: Some("iVBORw0KGgo=".into()),
        },
        View3d {
            id: 2,
            name: "Chosen".into(),
            pose: pose([200.0, 200.0, 200.0]),
            style: of_model::display::DisplayStyle::Shaded,
            configuration: None,
            hidden: vec![],
            hidden_components: vec![],
            section: None,
            annotations: vec![m.doc.pmi.annotations[3].id],
            annotation_view: None,
            publish: false,
            thumbnail: None,
        },
    ];
    m.doc.display.next_id = 3;
    let dir = std::env::temp_dir().join(format!("of-pmi-views-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("plate.ofp");
    file::save(&m.doc, &path).unwrap();
    let back = file::load(&path).unwrap();
    assert_eq!(back.pmi, m.doc.pmi);
    assert_eq!(back.display, m.doc.display);
    // The reopened views still show the same annotations.
    let mut reopened = Model::new(back);
    reopened.rebuild();
    let s = evaluate(&reopened.doc.pmi, reopened.state(), reopened.doc.units);
    let placed: Vec<(u32, Option<u32>)> = s.annotations.iter().map(|a| (a.id, a.view)).collect();
    assert_eq!(
        reopened.doc.display.views3d[0].shown(&placed),
        vec![m.doc.pmi.annotations[0].id]
    );
    assert!(
        s.views
            .iter()
            .any(|v| v.id == view && v.name == "Section A")
    );
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_custom_annotation_view_follows_its_plane() {
    use of_model::pmi::AnnotationView;
    let mut m = plate();
    // A reference plane through a line along X, at 30° to the top plane.
    let line = {
        let mut sk = Sketch::new();
        let (l, _, _) = sk.add_line_at(DVec2::ZERO, DVec2::new(50.0, 0.0));
        let id = m.doc.add(FeatureKind::Sketch(SketchFeature {
            plane: Ref::FrontPlane,
            sketch: sk,
        }));
        Ref::SketchEntity {
            sketch: id,
            entity: l,
        }
    };
    let plane = m.doc.add(FeatureKind::Plane(PlaneDef::Angle {
        reference: Ref::TopPlane,
        axis: line,
        angle: 30f64.to_radians(),
    }));
    m.rebuild();
    ok(&m);
    let normal_of = |m: &Model| {
        resolve(m.state(), &Ref::Feature { id: plane })
            .and_then(|r| r.plane())
            .unwrap()
            .normal
            .normalize()
    };
    let n0 = normal_of(&m);
    let mut p = std::mem::take(&mut m.doc.pmi);
    let id = p.take_id();
    p.views.push(AnnotationView {
        id,
        name: "Inclined".into(),
        normal: n0.to_array(),
        up: [1.0, 0.0, 0.0],
        plane: Some(Ref::Feature { id: plane }),
    });
    let note = p.take_id();
    p.annotations.push(Annotation3d {
        id: note,
        view: Some(id),
        at: None,
        hidden: false,
        flipped: false,
        kind: AnnotationKind3d::Note {
            text: "SEE DETAIL".into(),
            leader: None,
        },
    });
    m.doc.pmi = p;
    // Tilt the plane to 60°: the view and its note turn with it, and up
    // stays along X, which lies in both planes.
    if let FeatureKind::Plane(PlaneDef::Angle { angle, .. }) =
        &mut m.doc.feature_mut(plane).unwrap().kind
    {
        *angle = 60f64.to_radians();
    }
    m.rebuild();
    ok(&m);
    let n1 = normal_of(&m);
    assert!(n0.angle_between(n1) > 0.5, "the plane turned");
    let s = evaluate(&m.doc.pmi, m.state(), m.doc.units);
    let v = s.views.iter().find(|v| v.id == id).unwrap();
    let vn = DVec3::from_array(v.normal);
    assert!(
        (vn - n1).length() < 1e-9 || (vn + n1).length() < 1e-9,
        "{vn} vs {n1}"
    );
    assert!((DVec3::from_array(v.up) - DVec3::X).length() < 1e-9);
    let note = s.annotations.iter().find(|a| a.view == Some(id)).unwrap();
    assert_eq!(note.normal, v.normal);
    // The stored view keeps what it was made with; only display follows.
    assert_eq!(m.doc.pmi.views[0].normal, n0.to_array());
    // A view whose plane is gone keeps its last direction.
    m.doc.pmi.views[0].plane = Some(Ref::Feature { id: 999 });
    let s = evaluate(&m.doc.pmi, m.state(), m.doc.units);
    assert_eq!(
        s.views.iter().find(|v| v.id == id).unwrap().normal,
        n0.to_array()
    );
}

/// The three combined test cases: every semantic annotation imports. The
/// FTC cases have known gaps (docs/phase-7-status.md); list them in
/// `OPENFORGE_NIST_CASES` to check them.
const CASES: [&str; 3] = [
    "nist_ctc_01_asme1_ap242-e1.stp",
    "nist_ctc_02_asme1_ap242-e2.stp",
    "nist_ctc_03_asme1_ap242-e2.stp",
];

/// The NIST MBE PMI test cases (public domain), fetched by
/// `scripts/nist/fetch.sh` into the folder `OPENFORGE_NIST_DIR` names. The
/// test is skipped without it.
#[test]
fn nist_test_cases_import_every_semantic_annotation() {
    use base64::Engine as _;
    use of_model::pmi::step;
    let Some(dir) = std::env::var_os("OPENFORGE_NIST_DIR") else {
        eprintln!("OPENFORGE_NIST_DIR not set; skipping the NIST cases");
        return;
    };
    let dir = std::path::PathBuf::from(dir);
    let mut failures = Vec::new();
    let names: Vec<String> = match std::env::var("OPENFORGE_NIST_CASES") {
        Ok(list) => list.split(',').map(String::from).collect(),
        Err(_) => CASES.iter().map(|s| s.to_string()).collect(),
    };
    for name in &names {
        let name = name.as_str();
        let path = dir.join(name);
        let mut doc = Document::new();
        doc.add(FeatureKind::Import(Import {
            format: ImportFormat::Step,
            source: name.into(),
            data: base64::engine::general_purpose::STANDARD.encode(std::fs::read(&path).unwrap()),
            mesh: None,
        }));
        let mut m = Model::new(doc);
        m.rebuild();
        ok(&m);
        let target = &m.state().everything().unwrap().shape;
        let file = of_model::geom::read_step_pmi(path.to_str().unwrap(), target).unwrap();
        let semantic: Vec<usize> = file
            .items
            .iter()
            .enumerate()
            .filter(|(_, it)| it.semantic)
            .map(|(i, _)| i)
            .collect();
        assert!(
            semantic.len() > 10,
            "{name}: {} semantic items",
            semantic.len()
        );
        let mut pmi = std::mem::take(&mut m.doc.pmi);
        let got = step::from_step(&file.items, m.state(), &mut pmi);
        // Every semantic item became an annotation or is reported.
        let lost: Vec<usize> = semantic
            .iter()
            .copied()
            .filter(|i| {
                !got.annotation_of.contains_key(&(*i as u32))
                    && !got.skipped.iter().any(|s| s.id == *i as u32)
            })
            .collect();
        assert!(lost.is_empty(), "{name}: items {lost:?} dropped silently");
        let imported = semantic
            .iter()
            .filter(|i| got.annotation_of.contains_key(&(**i as u32)))
            .count();
        let after = evaluate(&pmi, m.state(), m.doc.units);
        let dangling = after.annotations.iter().filter(|a| a.dangling).count();
        eprintln!(
            "{name}: {} items, {} semantic, {imported} imported, {} skipped, {dangling} dangling",
            file.items.len(),
            semantic.len(),
            got.skipped.len()
        );
        for s in &got.skipped {
            eprintln!("  skipped {} {}: {}", s.kind, s.id, s.reason);
        }
        if dangling > 0 || imported < semantic.len() {
            failures.push(format!(
                "{name}: {imported} of {} imported, {dangling} dangling",
                semantic.len()
            ));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}
