//! Phase 7 evaluate tools against hand calculations.

use of_model::evaluate::{
    self, ArcMode, CheckOptions, GeometryLimits, MassOptions, MeasureOptions, Projection,
    SectionTarget,
};
use of_model::sensors::{MassOverride, MassQuantity, Sensor, SensorKind, SensorLimit};
use of_model::{
    geom::{DVec2, DVec3, Kind},
    sketch::{Sketch, tools},
    *,
};

fn rectangle(doc: &mut Document, plane: Ref, a: DVec2, b: DVec2) -> FeatureId {
    let mut sk = Sketch::new();
    tools::corner_rectangle(&mut sk, a, b);
    doc.add(FeatureKind::Sketch(SketchFeature { plane, sketch: sk }))
}

fn extrude(doc: &mut Document, sketch: FeatureId, depth: f64, merge: bool) -> FeatureId {
    doc.add(FeatureKind::Extrude(Extrude {
        sketch,
        cut: false,
        start_offset: 0.0,
        end1: EndCondition::Blind { depth },
        reverse: false,
        end2: None,
        thin: None,
        flip_side_to_cut: false,
        merge,
    }))
}

fn ok(m: &Model) {
    for s in m.statuses() {
        assert!(s.error.is_none(), "feature {} failed: {:?}", s.id, s.error);
    }
}

fn close(a: f64, b: f64, tol: f64) {
    assert!((a - b).abs() <= tol * b.abs().max(1.0), "{a} != {b}");
}

/// A 10 × 20 × 30 mm steel block at the origin, with a coordinate system at
/// (100, 0, 0).
fn block() -> (Model, FeatureId) {
    let mut doc = Document::new();
    let s = rectangle(
        &mut doc,
        Ref::FrontPlane,
        DVec2::ZERO,
        DVec2::new(10.0, 20.0),
    );
    extrude(&mut doc, s, 30.0, false);
    let p = doc.add(FeatureKind::Point(PointDef::Coordinates {
        x: 100.0,
        y: 0.0,
        z: 0.0,
    }));
    let cs = doc.add(FeatureKind::CoordSys(CoordSysDef {
        origin: Ref::Feature { id: p },
        x_axis: None,
        z_axis: None,
    }));
    doc.material = materials::by_name("Plain Carbon Steel");
    let m = Model::new(doc);
    ok(&m);
    (m, cs)
}

#[test]
fn moments_about_a_coordinate_system_follow_the_parallel_axis_rule() {
    let (m, cs) = block();
    let r = evaluate::mass(&m.doc, m.state(), &MassOptions::default()).unwrap();
    let mass = 10.0 * 20.0 * 30.0 * 7800.0 * 1e-9;
    close(r.mass, mass, 1e-9);
    close(r.center.x, 5.0, 1e-9);
    // Box about its centre: m (b² + c²) / 12.
    close(
        r.inertia.col(0).x,
        mass * (20f64.powi(2) + 30f64.powi(2)) / 12.0,
        1e-9,
    );
    let at = evaluate::mass(
        &m.doc,
        m.state(),
        &MassOptions {
            frame: Some(Ref::Feature { id: cs }),
            ..Default::default()
        },
    )
    .unwrap();
    close(at.center.x, -95.0, 1e-9);
    // About the frame origin: Iyy gains m (dx² + dz²) with d = (-95, 10, 15).
    let iyy =
        mass * (10f64.powi(2) + 30f64.powi(2)) / 12.0 + mass * (95f64.powi(2) + 15f64.powi(2));
    close(at.inertia_at_origin.col(1).y, iyy, 1e-9);
    // Products about the centre of mass vanish for a box.
    assert!(at.products.length() < 1e-9 * mass);
}

#[test]
fn body_materials_and_overrides_change_the_mass() {
    let (mut m, _) = block();
    let body = m.state().bodies[0].id.clone();
    m.doc
        .body_materials
        .insert(body, materials::by_name("Aluminum 6061").unwrap());
    let r = evaluate::mass(&m.doc, m.state(), &MassOptions::default()).unwrap();
    close(r.mass, 6000.0 * 2700.0 * 1e-9, 1e-9);
    assert_eq!(r.material.as_deref(), Some("Aluminum 6061"));
    m.doc.mass_override = Some(MassOverride {
        mass: Some(1.0),
        center: Some([1.0, 2.0, 3.0]),
        inertia: None,
    });
    let o = evaluate::mass(&m.doc, m.state(), &MassOptions::default()).unwrap();
    assert!(o.overridden);
    close(o.mass, 1.0, 1e-12);
    close(o.center.z, 3.0, 1e-12);
    // Inertia scales with the overridden mass.
    close(o.inertia.col(0).x, r.inertia.col(0).x / r.mass, 1e-9);
    // The shared mass properties see the override too.
    let mp = measure::mass_properties(&m.doc, m.state()).unwrap();
    close(mp.mass, 1.0, 1e-12);
}

#[test]
fn section_properties_of_an_i_beam_match_the_handbook() {
    // An I section 100 tall, flanges 80 × 10, web 6 thick, extruded 50.
    let mut sk = Sketch::new();
    let pts = [
        (0.0, 0.0),
        (80.0, 0.0),
        (80.0, 10.0),
        (43.0, 10.0),
        (43.0, 90.0),
        (80.0, 90.0),
        (80.0, 100.0),
        (0.0, 100.0),
        (0.0, 90.0),
        (37.0, 90.0),
        (37.0, 10.0),
        (0.0, 10.0),
    ];
    let ids: Vec<_> = pts
        .iter()
        .map(|(x, y)| sk.add_point(DVec2::new(*x, *y)))
        .collect();
    for i in 0..ids.len() {
        sk.add_line(ids[i], ids[(i + 1) % ids.len()]).unwrap();
    }
    let mut doc = Document::new();
    let s = doc.add(FeatureKind::Sketch(SketchFeature {
        plane: Ref::FrontPlane,
        sketch: sk,
    }));
    extrude(&mut doc, s, 50.0, false);
    let m = Model::new(doc);
    ok(&m);
    let area = 2.0 * 80.0 * 10.0 + 6.0 * 80.0;
    // Strong axis: flanges 2 (80·10³/12 + 800·45²) plus web 6·80³/12.
    let ixx = 2.0 * (80.0 * 1000.0 / 12.0 + 800.0 * 45f64.powi(2)) + 6.0 * 80f64.powi(3) / 12.0;
    let iyy = 2.0 * 10.0 * 80f64.powi(3) / 12.0 + 80.0 * 6f64.powi(3) / 12.0;
    for target in [
        SectionTarget::Sketch { sketch: s },
        SectionTarget::Plane {
            plane: Ref::FrontPlane,
        },
    ] {
        let r = evaluate::section_properties(m.state(), &target, None).unwrap();
        close(r.area, area, 1e-6);
        close(r.centroid.x, 40.0, 1e-6);
        close(r.centroid.y, 50.0, 1e-6);
        close(r.ixx, ixx, 1e-6);
        close(r.iyy, iyy, 1e-6);
        assert!(r.ixy.abs() < 1e-6 * ixx);
        close(r.polar, ixx + iyy, 1e-6);
        close(r.principal[0], iyy, 1e-6);
    }
}

#[test]
fn a_mass_sensor_alerts_past_its_limit() {
    let (mut m, _) = block();
    m.doc.sensors.push(Sensor {
        id: 1,
        name: "Mass".into(),
        kind: SensorKind::MassProperty {
            quantity: MassQuantity::Mass,
            bodies: vec![],
        },
        limit: Some(SensorLimit::GreaterThan { value: 0.1 }),
        enabled: true,
    });
    m.doc.sensors.push(Sensor {
        id: 2,
        name: "Depth".into(),
        kind: SensorKind::Dimension {
            key: "f2.end1.depth".into(),
        },
        limit: None,
        enabled: true,
    });
    let r = evaluate::read_sensors(&m.doc, m.state());
    assert!(!r[0].alert, "{:?}", r[0]);
    close(r[1].value.unwrap(), 30.0, 1e-12);
    // 0.047 kg; 90 mm deep it is 0.140 kg, over the limit.
    if let FeatureKind::Extrude(e) = &mut m.doc.features[1].kind {
        e.end1 = EndCondition::Blind { depth: 90.0 };
    }
    m.rebuild();
    let r = evaluate::read_sensors(&m.doc, m.state());
    assert!(r[0].alert && r[0].value.unwrap() > 0.1, "{:?}", r[0]);
}

#[test]
fn measure_options_take_centres_projections_and_frames() {
    let (m, cs) = block();
    let state = m.state();
    let face = |p: DVec3| -> Ref {
        let all = state.everything().unwrap();
        let i = (0..all.shape.count(Kind::Face))
            .find(|f| (all.shape.face_info(*f).unwrap().centroid - p).length() < 1e-6)
            .unwrap();
        state.ref_for(Kind::Face, i).unwrap()
    };
    let refs = [
        face(DVec3::new(0.0, 10.0, 15.0)),
        face(DVec3::new(10.0, 10.0, 15.0)),
    ];
    let base = evaluate::measure(state, &refs, &MeasureOptions::default()).unwrap();
    assert_eq!(base.values[0].label, "Distance");
    close(base.values[0].value, 10.0, 1e-9);
    let projected = evaluate::measure(
        state,
        &refs,
        &MeasureOptions {
            projection: Some(Projection::Screen {
                normal: [1.0, 0.0, 0.0],
            }),
            ..Default::default()
        },
    )
    .unwrap();
    let p = projected
        .values
        .iter()
        .find(|v| v.label == "Projected distance")
        .unwrap();
    assert!(p.value < 1e-9, "{}", p.value);
    // A vertex's coordinates in the coordinate system at x = 100.
    let vertex = {
        let all = state.everything().unwrap();
        let i = (0..all.shape.count(Kind::Vertex))
            .find(|v| all.shape.vertex_point(*v).unwrap().length() < 1e-9)
            .unwrap();
        state.ref_for(Kind::Vertex, i).unwrap()
    };
    let local = evaluate::measure(
        state,
        &[vertex],
        &MeasureOptions {
            frame: Some(Ref::Feature { id: cs }),
            arc: ArcMode::Center,
            ..Default::default()
        },
    )
    .unwrap();
    close(local.values[0].value, -100.0, 1e-9);
}

#[test]
fn check_and_geometry_analysis_find_problems() {
    let (m, _) = block();
    let shape = &m.state().everything().unwrap().shape;
    let c = evaluate::check(shape, &CheckOptions::default()).unwrap();
    assert!(
        c.ok() && c.open_edges.is_empty() && c.short_edges.is_empty(),
        "{c:?}"
    );
    assert_eq!(c.solids, 1);
    assert!(c.min_radius.is_none(), "a box is flat everywhere");
    // A 0.05 mm sliver of a step: a small edge and a sliver face.
    let mut doc = Document::new();
    let s = rectangle(
        &mut doc,
        Ref::FrontPlane,
        DVec2::ZERO,
        DVec2::new(20.0, 10.0),
    );
    extrude(&mut doc, s, 5.0, false);
    let s2 = rectangle(
        &mut doc,
        Ref::FrontPlane,
        DVec2::ZERO,
        DVec2::new(20.0, 10.05),
    );
    extrude(&mut doc, s2, 3.0, true);
    let stepped = Model::new(doc);
    ok(&stepped);
    let g = evaluate::geometry_analysis(
        &stepped.state().everything().unwrap().shape,
        &GeometryLimits::default(),
    )
    .unwrap();
    assert!(!g.small_edges.is_empty(), "{g:?}");
    assert!(!g.sliver_faces.is_empty(), "{g:?}");
    assert!(g.knife_edges.is_empty() && g.discontinuous_faces.is_empty());
}

#[test]
fn healing_an_import_keeps_the_solid_and_its_names() {
    let (m, _) = block();
    let mut doc = m.doc.clone();
    let names = m.state().everything().unwrap().names.faces.clone();
    doc.add(FeatureKind::Heal(body_tools::Heal {
        bodies: vec![],
        faces: true,
        gaps: true,
        tolerance: 0.01,
    }));
    let healed = Model::new(doc);
    ok(&healed);
    let b = healed.state().body.as_ref().unwrap();
    close(b.shape.mass_props().unwrap().volume, 6000.0, 1e-9);
    let mut before: Vec<_> = names.iter().map(|n| n[0].clone()).collect();
    let mut after: Vec<_> = b.names.faces.iter().map(|n| n[0].clone()).collect();
    before.sort();
    after.sort();
    assert_eq!(before, after);
}

#[test]
fn healing_a_hollow_solid_keeps_its_cavity() {
    let (m, _) = block();
    let mut doc = m.doc.clone();
    doc.add(FeatureKind::Shell(of_model::ShellDef {
        faces: vec![],
        thickness: 1.0,
        outward: false,
    }));
    let hollow = Model::new(doc.clone());
    ok(&hollow);
    let volume = |m: &Model| {
        let b = m.state().body.as_ref().unwrap();
        (
            b.shape.mass_props().unwrap().volume,
            b.shape.count(of_model::geom::Kind::Solid),
        )
    };
    let (before, solids) = volume(&hollow);
    assert!(before < 5999.0 && solids == 1, "{before} {solids}");
    doc.add(FeatureKind::Heal(body_tools::Heal {
        bodies: vec![],
        faces: true,
        gaps: true,
        tolerance: 0.01,
    }));
    let healed = Model::new(doc);
    ok(&healed);
    let (after, solids) = volume(&healed);
    close(after, before, 1e-6);
    assert_eq!(solids, 1);
}

#[test]
fn statistics_time_every_feature_and_compare_spots_changes() {
    let (m, _) = block();
    let s = evaluate::statistics(&m);
    assert_eq!(s.rebuild.len(), m.doc.features.len());
    assert!(s.rebuild_total > 0.0);
    assert_eq!(s.faces, 6);
    let mut doc = m.doc.clone();
    if let FeatureKind::Extrude(e) = &mut doc.features[1].kind {
        e.end1 = EndCondition::Blind { depth: 40.0 };
    }
    doc.properties
        .insert("PartNo".into(), properties::Property::text("A-1"));
    let other = Model::new(doc);
    let c = evaluate::compare(&m, &other).unwrap();
    assert_eq!(c.features.len(), 1);
    assert_eq!(c.features[0].change, "modified");
    assert_eq!(c.properties.len(), 1);
    close(c.only_b, 2000.0, 1e-6);
    close(c.only_a, 0.0, 1e-6);
}
