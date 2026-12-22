//! 3D PDF: a toleranced plate published with the default template.

mod common;

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use common::plate_doc;
use of_drawing::graphics::Prim;
use of_drawing::pdf::Attachment;
use of_drawing::publish::{self, Publication, RegionContent};
use of_drawing::standard::Standard;
use of_model::display::{Pose, View3d};
use of_model::pmi::recognize;
use of_model::pmi::scheme::{self, SchemeOptions};
use of_model::{Model, progress};

fn toleranced_plate() -> Model {
    let mut m = Model::new(plate_doc(
        120.0,
        80.0,
        15.0,
        &[
            (20.0, 60.0, 3.0),
            (40.0, 60.0, 3.0),
            (60.0, 60.0, 3.0),
            (95.0, 25.0, 4.0),
        ],
    ));
    m.rebuild();
    let found = recognize::recognize(m.state(), &Default::default()).unwrap();
    let mut pmi = std::mem::take(&mut m.doc.pmi);
    recognize::merge(&mut pmi, m.state(), &found);
    let added = scheme::auto_scheme(&pmi, m.state(), &SchemeOptions::default()).unwrap();
    pmi.annotations.extend(added);
    m.doc.pmi = pmi;
    m
}

fn view(
    id: u32,
    name: &str,
    position: [f64; 3],
    up: [f64; 3],
    annotation_view: Option<u32>,
) -> View3d {
    View3d {
        id,
        name: name.into(),
        pose: Pose {
            position,
            target: [60.0, 40.0, 7.5],
            up,
            fov: None,
            height: Some(110.0),
        },
        style: Default::default(),
        configuration: None,
        hidden: vec![],
        hidden_components: vec![],
        section: None,
        annotations: vec![],
        annotation_view,
        publish: true,
        thumbnail: None,
    }
}

fn texts(g: &of_drawing::graphics::Graphics) -> Vec<String> {
    g.items
        .iter()
        .filter_map(|i| match &i.prim {
            Prim::Text { text, .. } => Some(text.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn the_default_template_shows_three_views_the_bom_and_notes() {
    let mut m = toleranced_plate();
    m.doc.display.views3d = vec![
        view(1, "Isometric", [200.0, 160.0, 150.0], [0.0, 1.0, 0.0], None),
        view(2, "Front", [60.0, 40.0, 300.0], [0.0, 1.0, 0.0], Some(1)),
        view(3, "Top", [60.0, 300.0, 7.5], [0.0, 0.0, -1.0], Some(2)),
    ];
    let mut hidden = view(4, "Not published", [0.0, 0.0, 300.0], [0.0, 1.0, 0.0], None);
    hidden.publish = false;
    m.doc.display.views3d.push(hidden);
    let model = publish::part_model(&m.doc, m.state(), None).unwrap();
    let names: Vec<&str> = model.views.iter().map(|v| v.name.as_str()).collect();
    assert_eq!(names, ["Isometric", "Front", "Top"]);
    let shown = m.doc.pmi.annotations.iter().filter(|a| !a.hidden).count();
    assert_eq!(model.annotations, shown);
    assert!(shown > 5, "{shown}");
    // Every annotation has a markup node; the front view shows only the
    // front annotation view's (and unassigned) ones.
    let front = &model.views[1];
    let visible = front.nodes.iter().filter(|(_, v)| *v).count();
    assert_eq!(front.nodes.len(), shown);
    assert!(visible > 0 && visible < shown, "{visible} of {shown}");
    assert!(model.views[0].nodes.iter().all(|(_, v)| *v));
    // Bodies first, lit; markup unlit and two-sided, under the PMI group.
    let body = &model.scene.meshes[0];
    assert!(!body.unlit && body.triangles.len() > 100);
    assert!(
        model
            .scene
            .meshes
            .iter()
            .filter(|x| x.unlit)
            .all(|x| x.parent == "PMI" && x.two_sided)
    );

    let template = publish::builtin(publish::BUILTIN[0]).unwrap();
    let publication = Publication {
        title: "Plate".into(),
        model,
        bom: vec![of_assembly::bom::BomRow {
            item: "1".into(),
            level: 0,
            quantity: 1,
            part_number: "PL-100".into(),
            description: "Base plate".into(),
            configuration: "Default".into(),
            file: "plate.ofp".into(),
            assembly: false,
            material: "6061 Alloy".into(),
            mass: Some(0.35),
            properties: Default::default(),
            components: vec![],
        }],
        notes: vec![
            "BREAK ALL SHARP EDGES".into(),
            "ANODISE CLEAR TO MIL-A-8625 TYPE II".into(),
        ],
        fields: of_drawing::formats::Fields {
            file_name: "plate".into(),
            material: "6061 Alloy".into(),
            ..Default::default()
        },
        attachments: vec![Attachment {
            name: "plate.step".into(),
            data: b"ISO-10303-21;".to_vec(),
            mime: "model/step".into(),
            description: "STEP".into(),
        }],
        ..Default::default()
    };
    let page = publish::compose(&template, &publication, &Standard::iso()).unwrap();
    let t = texts(&page.graphics);
    for expected in [
        "ITEM NO.",
        "PL-100",
        "Base plate",
        "NOTES",
        "BREAK ALL SHARP EDGES",
        "Plate",
    ] {
        assert!(
            t.iter().any(|s| s == expected),
            "{expected} missing from {t:?}"
        );
    }
    // One button per view, linked to it.
    assert_eq!(
        page.view_links.iter().map(|l| l.1).collect::<Vec<_>>(),
        [0, 1, 2]
    );
    for name in ["Isometric", "Front", "Top"] {
        assert!(t.iter().any(|s| s == name), "{name} button");
    }
    let annot = page.model.as_ref().unwrap();
    assert_eq!(annot.views.len(), 3);
    // The drawn poster covers the region with shaded faces.
    let fills = annot
        .poster
        .items
        .iter()
        .filter(|i| matches!(i.prim, Prim::Fill { .. }))
        .count();
    assert!(fills > 100, "{fills}");

    let bytes = publish::write(&template, &publication, &Standard::iso()).unwrap();
    std::fs::create_dir_all(env!("CARGO_TARGET_TMPDIR")).ok();
    std::fs::write(
        std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("plate-3d.pdf"),
        &bytes,
    )
    .unwrap();
    let text = String::from_utf8_lossy(&bytes);
    let count = |s: &str| text.matches(s).count();
    assert!(text.starts_with("%PDF-"));
    assert_eq!(
        count("/Subtype /3D\n") + count("/Subtype /3D "),
        1,
        "one 3D annotation"
    );
    assert_eq!(count("/Subtype /U3D"), 1);
    // Three named views plus the default view.
    assert_eq!(count("/Type /3DView"), 4);
    assert_eq!(count("/S /GoTo3DView"), 3);
    assert_eq!(count("/EmbeddedFiles"), 1);
    assert!(text.contains("/AFRelationship /Supplement"));
}

#[test]
fn without_3d_views_front_top_and_isometric_are_made() {
    let m = toleranced_plate();
    let model = publish::part_model(&m.doc, m.state(), None).unwrap();
    let names: Vec<&str> = model.views.iter().map(|v| v.name.as_str()).collect();
    assert_eq!(names, ["Isometric", "Front", "Top"]);
    // Chosen views must exist.
    assert!(publish::part_model(&m.doc, m.state(), Some(&[9])).is_err());
    // Opening view: the template's, else the first.
    let mut t = publish::builtin(publish::BUILTIN[1]).unwrap();
    for r in &mut t.regions {
        if let RegionContent::Model { view, .. } = &mut r.content {
            *view = Some("Top".into());
        }
    }
    let p = Publication {
        model,
        ..Default::default()
    };
    let page = publish::compose(&t, &p, &Standard::iso()).unwrap();
    assert_eq!(page.model.unwrap().views[0].name, "Top");
}

#[test]
fn an_outline_previews_the_page_without_tessellating() {
    let m = toleranced_plate();
    // Without 3D views the standard ones are named, as when publishing.
    let outline = publish::outline_model(&m.doc.display.views3d, None).unwrap();
    let names: Vec<&str> = outline.views.iter().map(|v| v.name.as_str()).collect();
    assert_eq!(names, ["Isometric", "Front", "Top"]);
    assert!(outline.scene.meshes.is_empty());
    let views = vec![
        view(1, "Datums", [60.0, 40.0, 300.0], [0.0, 1.0, 0.0], Some(1)),
        view(2, "Holes", [60.0, 300.0, 7.5], [0.0, 0.0, -1.0], Some(2)),
    ];
    let outline = publish::outline_model(&views, Some(&[2])).unwrap();
    assert_eq!(outline.views.len(), 1);
    assert_eq!(outline.views[0].name, "Holes");
    assert!(publish::outline_model(&views, Some(&[7])).is_err());
    // The page lays out the view buttons, notes and title as it will print.
    let t = publish::builtin(publish::BUILTIN[1]).unwrap();
    let p = Publication {
        title: "Plate".into(),
        model: publish::outline_model(&views, None).unwrap(),
        notes: vec!["DEBURR".into()],
        ..Default::default()
    };
    let page = publish::compose(&t, &p, &Standard::iso()).unwrap();
    let text = texts(&page.graphics);
    for want in ["Datums", "Holes", "DEBURR", "Plate", "NOTES"] {
        assert!(text.iter().any(|t| t == want), "{want} in {text:?}");
    }
    assert_eq!(page.view_links.len(), 2);
}

#[test]
fn templates_round_trip_and_publishing_can_be_cancelled() {
    for name in publish::BUILTIN {
        let t = publish::builtin(name).unwrap();
        let text = publish::write_template(&t).unwrap();
        assert_eq!(publish::read_template(&text).unwrap(), t);
    }
    let m = toleranced_plate();
    let cancel = Arc::new(AtomicBool::new(true));
    let r = progress::with(progress::Context::new(cancel, |_, _| {}), || {
        publish::part_model(&m.doc, m.state(), None)
    });
    assert_eq!(r.unwrap_err(), progress::CANCELLED);
}

#[test]
fn a_view_of_an_assembly_hides_the_components_it_lists() {
    let dir = common::Scratch::new("hidden");
    let part = common::save(
        &common::block_doc(120.0, 80.0, 10.0),
        &dir.path("plate.ofp"),
    );
    // Two plates in a subassembly and a third beside it, all the same part.
    let at = |z: f64| {
        Some(of_assembly::Pose::from_translation(
            of_model::geom::DVec3::Z * z,
        ))
    };
    let mut sub = of_assembly::Assembly::default();
    sub.insert(&part, None, None).unwrap();
    sub.insert(&part, at(20.0), None).unwrap();
    let sub_file = dir.path("sub.ofa");
    sub.save(&sub_file).unwrap();
    let mut a = of_assembly::Assembly::default();
    a.insert(&sub_file, None, None).unwrap();
    a.insert(&part, at(40.0), None).unwrap();
    let shown = |a: &mut of_assembly::Assembly, hidden: &[&[&str]]| {
        let mut v = view(1, "V", [200.0, 160.0, 150.0], [0.0, 1.0, 0.0], None);
        v.hidden_components = hidden
            .iter()
            .map(|k| k.iter().map(|s| s.to_string()).collect())
            .collect();
        a.doc.display.views3d = vec![v];
        let m = publish::assembly_model(a, None).unwrap();
        let off = m.views[0].nodes.iter().filter(|(_, on)| !on).count();
        m.scene.meshes.len() - off
    };
    assert_eq!(shown(&mut a, &[]), 3);
    assert_eq!(shown(&mut a, &[&["2"]]), 2);
    assert_eq!(shown(&mut a, &[&["1", "2"]]), 2);
    // A subassembly takes everything in it along.
    assert_eq!(shown(&mut a, &[&["1"]]), 1);
}
