//! Component colours over parts of several bodies and inside subassemblies,
//! through STEP and IGES files.

mod common;

use std::path::{Path, PathBuf};

use common::*;
use of_assembly::document::ComponentOverride;
use of_assembly::exchange::ColorImport;
use of_assembly::*;
use of_model::appearance::{Appearance, AppearanceTarget};
use of_model::colors;
use of_model::geom::{DAffine3, FaceColor, Kind, STEP_ROOT, Shape, StepAssemblyWriter};

type Rgba = [f64; 4];
const COPPER: Rgba = [0.7, 0.4, 0.2, 1.0];
const GREEN: Rgba = [0.2, 0.7, 0.3, 1.0];
const RED: Rgba = [0.8, 0.2, 0.1, 1.0];

/// A part of two solids of six faces each, in one colour or none.
fn two_boxes(file: &Path, color: Option<Rgba>) -> PathBuf {
    let mut doc = of_model::file::from_str(include_str!(
        "../../of-model/tests/fixtures/v1-multisolid.ofp"
    ))
    .unwrap();
    if let Some(c) = color {
        doc.appearances
            .assign(AppearanceTarget::Part, colors::appearance(c));
    }
    save(&doc, file)
}

fn at(x: f64) -> Pose {
    Pose::from_translation(DVec3::new(x, 0.0, 0.0))
}

fn paint(a: &mut Assembly, component: &[&str], c: Rgba) {
    a.doc.overrides.push(ComponentOverride {
        component: component.iter().map(|k| k.to_string()).collect(),
        appearance: Some(Appearance {
            name: "Over".into(),
            ..colors::appearance(c)
        }),
        style: None,
    });
}

/// The colours of each part instance's faces and how many show each.
fn shown(a: &mut Assembly) -> Vec<Vec<(FaceColor, usize)>> {
    let instances = a.instances();
    let over = of_assembly::appearance::overrides(&a.doc, &instances);
    instances
        .iter()
        .filter_map(|i| Some((i, i.part()?)))
        .map(|(i, p)| {
            let mut out: Vec<(FaceColor, usize)> = Vec::new();
            for c in colors::face_colors(p.doc(), p.state()) {
                let c = over.get(&i.key).map(colors::exchanged).or(c);
                match out.iter_mut().find(|(k, _)| *k == c) {
                    Some((_, n)) => *n += 1,
                    None => out.push((c, 1)),
                }
            }
            out.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
            out
        })
        .collect()
}

#[test]
fn a_component_colour_covers_every_body_of_its_part() {
    for own in [None, Some(COPPER)] {
        let dir = Scratch::new(&format!("bodycolours{}", own.is_some()));
        let part = two_boxes(&dir.path("boxes.ofp"), own);
        let mut a = Assembly::default();
        a.insert(&part, Some(at(0.0)), None).unwrap();
        let k = a.insert(&part, Some(at(500.0)), None).unwrap();
        paint(&mut a, &[&k], GREEN);
        let want = vec![vec![(own, 12)], vec![(Some(GREEN), 12)]];
        assert_eq!(shown(&mut a), want);
        let step = dir.path("a.step");
        exchange::export_step(&mut a, &step).unwrap();
        let (mut b, report) = exchange::import_step(&step, &dir.path("in")).unwrap();
        assert_eq!(shown(&mut b), want, "{own:?}");
        // Bodies in a colour of their own would show in most readers, so the
        // file has a second, green part; plain ones only a green instance.
        let (bodies, components) = if own.is_some() { (4, 0) } else { (0, 1) };
        let want = ColorImport {
            bodies,
            components,
            ..Default::default()
        };
        assert_eq!(report, want, "{own:?}");
    }
}

#[test]
fn a_component_colour_inside_a_subassembly_stays_on_that_instance() {
    for own in [None, Some(COPPER)] {
        let dir = Scratch::new(&format!("nestedcolours{}", own.is_some()));
        let part = two_boxes(&dir.path("boxes.ofp"), own);
        let mut sub = Assembly::default();
        let inner = sub.insert(&part, Some(at(0.0)), None).unwrap();
        sub.insert(&part, Some(at(500.0)), None).unwrap();
        let sub_file = dir.path("sub.ofa");
        of_assembly::file::save(&sub.doc, &sub_file).unwrap();
        let mut a = Assembly::default();
        a.insert(&sub_file, Some(at(0.0)), None).unwrap();
        let second = a.insert(&sub_file, Some(at(2000.0)), None).unwrap();
        paint(&mut a, &[&second, &inner], GREEN);
        let plain = vec![(own, 12)];
        let green = vec![(Some(GREEN), 12)];
        let want = vec![plain.clone(), plain.clone(), green, plain];
        assert_eq!(shown(&mut a), want);
        let step = dir.path("a.step");
        exchange::export_step(&mut a, &step).unwrap();
        let (mut b, _) = exchange::import_step(&step, &dir.path("in")).unwrap();
        assert_eq!(shown(&mut b), want, "{own:?}");

        // Without product structure, IGES has the same colours per face.
        let (shape, flat) = exchange::assembled_shape(&mut a).unwrap();
        let igs = dir.path("a.igs");
        let igs = igs.to_str().unwrap();
        shape.write_iges_colored("A", &flat, igs).unwrap();
        let (_, back) = Shape::read_colored(igs, true).unwrap();
        let n = |c: Rgba| back.iter().filter(|b| **b == Some(c)).count();
        assert_eq!(n(GREEN), 12);
        assert_eq!(n(COPPER), if own.is_some() { 36 } else { 0 });
    }
}

/// Files from other systems colour an instance over the bodies of its part.
#[test]
fn an_instance_colour_in_a_file_beats_its_parts_bodies() {
    let dir = Scratch::new("instancecolours");
    let part = two_boxes(&dir.path("boxes.ofp"), None);
    let model = of_model::Model::new(of_model::file::load(&part).unwrap());
    let shape = model.state().everything().unwrap().shape.clone();
    let faces = shape.count(Kind::Face) as usize;
    let plain = vec![Some(COPPER); faces];
    let mut accent = plain.clone();
    accent[3] = Some(RED);

    let mut w = StepAssemblyWriter::new("Top").unwrap();
    let plain = w.part("Plain", &shape, &plain).unwrap();
    let accent = w.part("Accent", &shape, &accent).unwrap();
    let sub = w.assembly("Sub").unwrap();
    let mut x = 0.0;
    let mut place = |parent, child, name: &str, color: FaceColor| {
        x += 500.0;
        let t = DAffine3::from_translation(DVec3::new(x, 0.0, 0.0));
        w.place(parent, child, name, &t, color).unwrap();
    };
    place(STEP_ROOT, plain, "own", None);
    place(STEP_ROOT, plain, "green", Some(GREEN));
    place(STEP_ROOT, accent, "accent", None);
    place(STEP_ROOT, accent, "green accent", Some(GREEN));
    place(sub, plain, "inner", None);
    place(sub, plain, "inner red", Some(RED));
    place(STEP_ROOT, sub, "sub", None);
    let step = dir.path("a.step");
    w.write(step.to_str().unwrap()).unwrap();

    let (mut b, report) = exchange::import_step(&step, &dir.path("in")).unwrap();
    let all = |c: Rgba| vec![(Some(c), 12)];
    let mixed = |c: Rgba| vec![(Some(c), 11), (Some(RED), 1)];
    let want = vec![
        all(COPPER),
        all(GREEN),
        mixed(COPPER),
        // A face that differs keeps its colour.
        mixed(GREEN),
        all(COPPER),
        all(RED),
    ];
    assert_eq!(shown(&mut b), want);
    // Plain, accent and green accent; two plain ones have an override.
    let want = ColorImport {
        bodies: 6,
        faces: 2,
        components: 2,
        ..Default::default()
    };
    assert_eq!(report, want);
}
