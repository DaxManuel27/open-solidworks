//! Colours through STEP and IGES files.

use std::path::PathBuf;

use of_model::appearance::{Appearance, AppearanceTarget, resolve_faces};
use of_model::geom::{DVec3, FaceColor, Kind, Shape};
use of_model::*;

const BLUE: [f64; 3] = [0.1, 0.25, 0.8];
const RED: [f64; 3] = [0.8, 0.2, 0.1];

fn temp(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("of-colors-{}-{name}", std::process::id()))
}

/// Two separate solids of six faces each.
fn two_boxes() -> Model {
    Model::new(file::from_str(include_str!("fixtures/v1-multisolid.ofp")).unwrap())
}

fn paint(color: [f64; 3], opacity: f64) -> Appearance {
    Appearance {
        color,
        opacity,
        ..Default::default()
    }
}

fn body(m: &Model, i: usize) -> AppearanceTarget {
    AppearanceTarget::Body {
        body: m.state().bodies[i].id.clone(),
    }
}

fn import(path: &std::path::Path) -> (Model, FeatureId) {
    use base64::Engine;
    let iges = path.extension().is_some_and(|e| e == "igs");
    let mut doc = Document::new();
    let id = doc.add(FeatureKind::Import(Import {
        format: if iges {
            ImportFormat::Iges
        } else {
            ImportFormat::Step
        },
        source: "part".into(),
        data: base64::engine::general_purpose::STANDARD.encode(std::fs::read(path).unwrap()),
        mesh: None,
    }));
    let mut m = Model::new(doc);
    m.rebuild();
    assert!(m.statuses().iter().all(|s| s.error.is_none()));
    (m, id)
}

/// Import a file with its colours.
fn import_colored(path: &std::path::Path) -> (Model, colors::Report) {
    let (mut m, id) = import(path);
    let iges = path.extension().is_some_and(|e| e == "igs");
    let (source, c) = Shape::read_colored(path.to_str().unwrap(), iges).unwrap();
    let (found, report) = colors::assignments(m.state(), id, &source, &c).unwrap();
    m.doc.appearances.assignments = found;
    (m, report)
}

/// Middle of each face, rounded, with its colour, in a stable order.
fn by_place(m: &Model) -> Vec<([i64; 3], FaceColor)> {
    let all = &m.state().everything().unwrap().shape;
    let colors = colors::face_colors(&m.doc, m.state());
    let mut out: Vec<_> = (0..all.count(Kind::Face))
        .map(|i| {
            let b = all.sub_shape(Kind::Face, i).unwrap().bbox().unwrap();
            let c: DVec3 = b.center() * 100.0;
            (
                [c.x.round() as i64, c.y.round() as i64, c.z.round() as i64],
                colors[i as usize],
            )
        })
        .collect();
    out.sort_by_key(|(c, _)| *c);
    out
}

/// One body blue with a translucent red face, the other showing its
/// material's appearance.
fn painted_boxes() -> Model {
    let mut m = two_boxes();
    let copper = materials::by_name("Copper").expect("a library material");
    m.doc
        .body_materials
        .insert(m.state().bodies[1].id.clone(), copper);
    let first = m.state().bodies[0].geometry.shape.clone();
    let all = &m.state().everything().unwrap().shape;
    let face = first.indices_in(all, Kind::Face).unwrap()[2];
    let face = m.state().ref_for(Kind::Face, face).unwrap();
    let blue = body(&m, 0);
    m.doc.appearances.assign(blue, paint(BLUE, 1.0));
    m.doc
        .appearances
        .assign(AppearanceTarget::Face { face }, paint(RED, 0.5));
    m
}

fn export(m: &Model, path: &std::path::Path) {
    let shape = &m.state().everything().unwrap().shape;
    let c = colors::face_colors(&m.doc, m.state());
    let p = path.to_str().unwrap();
    if path.extension().is_some_and(|e| e == "igs") {
        shape.write_iges_colored("Boxes", &c, p).unwrap();
    } else {
        shape.write_step_colored("Boxes", &c, p).unwrap();
    }
}

#[test]
fn step_carries_body_face_and_material_colours_both_ways() {
    let m = painted_boxes();
    let path = temp("boxes.step");
    export(&m, &path);
    // The file holds sRGB, as other CAD programs write and expect.
    let text = std::fs::read_to_string(&path).unwrap();
    let rgb: Vec<Vec<f64>> = text
        .split("COLOUR_RGB('',")
        .skip(1)
        .map(|t| {
            t[..t.find(')').unwrap()]
                .split(',')
                .map(|v| v.trim().parse().unwrap())
                .collect()
        })
        .collect();
    for want in [BLUE, RED] {
        assert!(
            rgb.iter()
                .any(|c| c.iter().zip(want).all(|(a, b)| (a - b).abs() < 1e-5)),
            "{want:?} isn't in {rgb:?}"
        );
    }
    let (back, report) = import_colored(&path);
    // Two body colours and one face, not twelve faces.
    assert_eq!(
        (report.bodies, report.faces, report.unmatched),
        (2, 1, 0),
        "{:?}",
        back.doc.appearances
    );
    assert_eq!(by_place(&back), by_place(&m));
    assert!(by_place(&m).iter().all(|(_, c)| c.is_some()));
    assert!(
        resolve_faces(back.state(), &back.doc.appearances)
            .missing
            .is_empty()
    );
    std::fs::remove_file(&path).ok();
}

#[test]
fn iges_carries_colours_both_ways() {
    let m = painted_boxes();
    let path = temp("boxes.igs");
    export(&m, &path);
    let (back, report) = import_colored(&path);
    assert_eq!((report.bodies, report.unmatched), (2, 0), "{report:?}");
    // IGES has no opacity, and keeps six digits.
    for ((at, want), (_, got)) in by_place(&m).iter().zip(by_place(&back)) {
        let (want, got) = (want.unwrap(), got.unwrap());
        for k in 0..3 {
            assert!((want[k] - got[k]).abs() < 1e-3, "{at:?}: {want:?} {got:?}");
        }
        assert_eq!(got[3], 1.0);
    }
    std::fs::remove_file(&path).ok();
}

#[test]
fn faces_without_a_colour_stay_without_one() {
    let mut m = two_boxes();
    let face = m.state().ref_for(Kind::Face, 3).unwrap();
    m.doc
        .appearances
        .assign(AppearanceTarget::Face { face }, paint(RED, 1.0));
    for name in ["one.step", "one.igs"] {
        let path = temp(name);
        export(&m, &path);
        let (back, report) = import_colored(&path);
        assert_eq!((report.bodies, report.faces), (0, 1), "{name}");
        let colored = |m: &Model| -> Vec<[i64; 3]> {
            let mut v = by_place(m);
            v.retain(|(_, c)| c.is_some());
            v.into_iter().map(|(at, _)| at).collect()
        };
        assert_eq!(colored(&back), colored(&m), "{name}");
        std::fs::remove_file(&path).ok();
    }
}

#[test]
fn colours_follow_faces_in_a_file_in_other_units() {
    let m = painted_boxes();
    let path = temp("units.step");
    export(&m, &path);
    let text = std::fs::read_to_string(&path).unwrap();
    let scaled = text.replace("SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT(.CENTI.,.METRE.)");
    assert_ne!(text, scaled);
    std::fs::write(&path, scaled).unwrap();
    let (back, report) = import_colored(&path);
    assert_eq!((report.bodies, report.faces, report.unmatched), (2, 1, 0));
    let colors = |m: &Model| by_place(m).into_iter().map(|(_, c)| c);
    assert!(colors(&back).eq(colors(&m)));
    std::fs::remove_file(&path).ok();
}

#[test]
fn matching_finds_faces_by_geometry_when_the_order_differs() {
    let m = painted_boxes();
    let shape = &m.state().everything().unwrap().shape;
    let n = shape.count(Kind::Face);
    let wrong: Vec<(u32, u32)> = (0..n).map(|i| (i, n - 1 - i)).collect();
    let found = shape.match_faces(shape, &wrong).unwrap();
    assert!(found.iter().enumerate().all(|(i, f)| *f == Some(i as u32)));
    // Nothing is made up for a shape that isn't there.
    let elsewhere = Shape::make_box(1.0, 1.0, 1.0)
        .unwrap()
        .transform(&of_model::geom::DAffine3::from_translation(DVec3::splat(
            5e3,
        )))
        .unwrap()
        .shape;
    let found = elsewhere
        .match_faces(shape, &[(0, 0), (1, u32::MAX)])
        .unwrap();
    assert_eq!(found, [None, None]);
}

#[test]
fn matching_tells_faces_with_the_same_box_and_area_apart() {
    use of_model::geom::{Curve2, DVec2, Plane, Profile, ProfileFace};
    // The halves of a block cut along its diagonal.
    let wedge = |corner: DVec2| {
        let p = [DVec2::ZERO, DVec2::splat(10.0), corner];
        let outer = (0..3)
            .map(|i| Curve2::Line {
                a: p[i],
                b: p[(i + 1) % 3],
            })
            .collect();
        let profile = Profile {
            plane: Plane::new(DVec3::ZERO, DVec3::X, DVec3::Z),
            faces: vec![ProfileFace {
                outer,
                holes: vec![],
            }],
        };
        let face = profile.to_shape().unwrap();
        face.prism(DVec3::Z * 5.0).unwrap().shape
    };
    let (a, b) = (wedge(DVec2::new(0.0, 10.0)), wedge(DVec2::new(10.0, 0.0)));
    let one = Shape::compound([&a, &b]);
    let other = Shape::compound([&b, &a]);
    let ends = |s: &Shape| -> Vec<u32> {
        (0..s.count(Kind::Face))
            .filter(|f| {
                let b = s.sub_shape(Kind::Face, *f).unwrap().bbox().unwrap();
                b.max.z - b.min.z < 1.0
            })
            .collect()
    };
    let asked: Vec<(u32, u32)> = ends(&one).into_iter().map(|f| (f, u32::MAX)).collect();
    assert_eq!(asked.len(), 4);
    let found = one.match_faces(&other, &asked).unwrap();
    for ((f, _), g) in asked.iter().zip(found) {
        let centre = |s: &Shape, i: u32| s.face_info(i).unwrap().centroid;
        let (p, q) = (centre(&one, *f), centre(&other, g.unwrap()));
        assert!(p.distance(q) < 1e-6, "{p} is not {q}");
    }
}

#[test]
fn a_scratch_file_goes_with_its_path() {
    let path = {
        let s = file::scratch("step");
        std::fs::write(&*s, "x").unwrap();
        assert!(s.exists());
        s.to_path_buf()
    };
    assert!(!path.exists());
}

#[test]
fn an_imported_part_builds_the_same_with_and_without_colours() {
    let path = temp("same.step");
    export(&painted_boxes(), &path);
    let (plain, _) = import(&path);
    let (colored, _) = import_colored(&path);
    let names = |m: &Model| m.state().everything().unwrap().names.faces.clone();
    let mut again = Model::new(colored.doc.clone());
    again.rebuild();
    assert_eq!(names(&plain), names(&again));
    assert_eq!(by_place(&again), by_place(&colored));
    std::fs::remove_file(&path).ok();
}

#[test]
fn one_material_over_several_bodies_is_one_colour_each() {
    let mut m = two_boxes();
    m.doc.material = materials::by_name("Copper");
    for name in ["whole.step", "whole.igs"] {
        let path = temp(name);
        export(&m, &path);
        let (back, report) = import_colored(&path);
        assert_eq!((report.bodies, report.faces), (2, 0), "{name}");
        std::fs::remove_file(&path).ok();
        assert_eq!(back.state().bodies.len(), 2);
    }
}

#[test]
fn surface_bodies_keep_their_colours() {
    let m = two_boxes();
    let all = &m.state().everything().unwrap().shape;
    let sheet = Shape::compound(&[
        all.sub_shape(Kind::Face, 0).unwrap(),
        all.sub_shape(Kind::Face, 6).unwrap(),
    ]);
    let c = [BLUE, RED].map(|c| Some([c[0], c[1], c[2], 1.0]));
    for name in ["sheet.step", "sheet.igs"] {
        let path = temp(name);
        let p = path.to_str().unwrap();
        if name.ends_with("igs") {
            sheet.write_iges_colored("Sheet", &c, p).unwrap();
        } else {
            sheet.write_step_colored("Sheet", &c, p).unwrap();
        }
        let (back, report) = import_colored(&path);
        assert_eq!(back.state().surfaces.len(), 2, "{name}");
        assert_eq!(
            (report.bodies, report.faces, report.unmatched),
            (2, 0, 0),
            "{name}"
        );
        std::fs::remove_file(&path).ok();
    }
}
