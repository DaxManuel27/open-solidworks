//! Publishing to 3D PDF. A template (`.oft3d`) is a page layout of regions:
//! the 3D model, buttons for its 3D views, the BOM, notes, properties,
//! images and text with property links. The model is the part or assembly
//! tessellated with its appearances, plus its PMI as 3D markup, written as
//! U3D with one named PDF view per 3D view. Pages are drawn with the
//! drawing layout engine, so tables and text match drawings.

use of_assembly::Assembly;
use of_assembly::bom::BomRow;
use of_model::display::{Pose, View3d};
use of_model::geom::{DVec3, Kind, Shape};
use of_model::pmi::evaluate::AnnotationState;
use of_model::{Document, State};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::formats::{self, Fields};
use crate::graphics::{Graphics, HAlign, LineStyle, Owner, P2, Pen, Prim, layers};
use crate::image::{self, Image};
use crate::pdf::{self, Annot3d, Attachment, Page, View3dPdf};
use crate::standard::Standard;
use crate::tables::{self, Cells, Column, Corner, Numbering};
use crate::{SheetSize, markup, text, u3d};

pub const TEMPLATE_FILE: &str = "openforge-3d-pdf-template";
pub const TEMPLATE_VERSION: u32 = 1;

fn yes() -> bool {
    true
}
fn text_height() -> f64 {
    3.5
}
fn notes_title() -> String {
    "NOTES".into()
}

/// A 3D PDF page layout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Template3d {
    pub name: String,
    pub size: SheetSize,
    #[serde(default)]
    pub portrait: bool,
    #[serde(default)]
    pub regions: Vec<Region>,
}

/// A rectangle of the page and what it shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Region {
    /// Sheet mm from the bottom-left corner: `x0, y0, x1, y1`.
    pub rect: [f64; 4],
    #[serde(flatten)]
    pub content: RegionContent,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum RegionContent {
    /// The 3D model, opening in the named 3D view (else the first). One per
    /// template.
    Model {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<String>,
        #[serde(default = "yes")]
        border: bool,
    },
    /// A button for each 3D view that shows it in the model area.
    Views,
    /// The bill of materials; item, part number, description and quantity
    /// when no columns are given.
    Bom {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        columns: Vec<Column>,
    },
    /// The notes, numbered.
    Notes {
        #[serde(default = "notes_title")]
        title: String,
    },
    /// Custom properties as name and value rows; every one when `names` is
    /// empty.
    Properties {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        names: Vec<String>,
    },
    /// A PNG or JPEG image, base64, fitted into the region.
    Image { data: String },
    /// Text with fields: `$PRP:"Name"`, `$TITLE`, `$FILENAME`, `$DATE`,
    /// `$MATERIAL`, `$MASS`. Lines split at `\n`; shrinks to fit.
    Text {
        text: String,
        /// Capital height, mm.
        #[serde(default = "text_height")]
        height: f64,
        #[serde(default)]
        align: HAlign,
        #[serde(default)]
        border: bool,
    },
    /// An empty frame, for title block cells.
    Frame,
}

impl Template3d {
    /// Paper width and height, mm.
    pub fn paper(&self) -> (f64, f64) {
        let (w, h) = self.size.landscape();
        let (long, short) = (w.max(h), w.min(h));
        match (self.size, self.portrait) {
            (SheetSize::Custom { .. }, _) => (w, h),
            (_, false) => (long, short),
            (_, true) => (short, long),
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        let (w, h) = self.paper();
        let mut models = 0;
        for (i, r) in self.regions.iter().enumerate() {
            let [x0, y0, x1, y1] = r.rect;
            if !(x1 > x0 && y1 > y0) {
                return Err(format!("region {} has no area", i + 1));
            }
            if x0 < -1e-6 || y0 < -1e-6 || x1 > w + 1e-6 || y1 > h + 1e-6 {
                return Err(format!("region {} runs off the page", i + 1));
            }
            match &r.content {
                RegionContent::Model { .. } => models += 1,
                RegionContent::Image { data } => {
                    image::decode_base64(data).map_err(|e| format!("region {}: {e}", i + 1))?;
                }
                RegionContent::Text { height, .. } if *height <= 0.0 => {
                    return Err(format!("region {}: text height must be positive", i + 1));
                }
                _ => {}
            }
        }
        match models {
            0 => Err("a 3D PDF template needs a model region".into()),
            1 => Ok(()),
            _ => Err("a 3D PDF template has one model region".into()),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct TemplateFile {
    format: String,
    version: u32,
    template: Template3d,
}

/// Read a `.oft3d` file.
pub fn read_template(text: &str) -> Result<Template3d, String> {
    let f: TemplateFile =
        serde_json::from_str(text).map_err(|e| format!("not a valid 3D PDF template: {e}"))?;
    if f.format != TEMPLATE_FILE {
        return Err("not an OpenForge 3D PDF template".into());
    }
    if f.version > TEMPLATE_VERSION {
        return Err(format!(
            "the template is version {}; this version of OpenForge reads up to {TEMPLATE_VERSION}",
            f.version
        ));
    }
    f.template.validate()?;
    Ok(f.template)
}

/// A template as `.oft3d` file text.
pub fn write_template(t: &Template3d) -> Result<String, String> {
    t.validate()?;
    serde_json::to_string_pretty(&TemplateFile {
        format: TEMPLATE_FILE.into(),
        version: TEMPLATE_VERSION,
        template: t.clone(),
    })
    .map_err(|e| e.to_string())
}

/// Names of the built-in templates.
pub const BUILTIN: [&str; 2] = ["Model and BOM", "Model, views and notes"];

/// A built-in template by name.
pub fn builtin(name: &str) -> Option<Template3d> {
    let model = |rect| Region {
        rect,
        content: RegionContent::Model {
            view: None,
            border: true,
        },
    };
    let text = |rect, text: &str, height: f64, align| Region {
        rect,
        content: RegionContent::Text {
            text: text.into(),
            height,
            align,
            border: true,
        },
    };
    match name {
        // A4 landscape: the model with a view list on the left, the BOM and
        // notes on the right, a title strip along the bottom.
        "Model and BOM" => Some(Template3d {
            name: name.into(),
            size: SheetSize::A4,
            portrait: false,
            regions: vec![
                model([10.0, 30.0, 197.0, 200.0]),
                Region {
                    rect: [12.0, 32.0, 52.0, 72.0],
                    content: RegionContent::Views,
                },
                Region {
                    rect: [202.0, 105.0, 287.0, 200.0],
                    content: RegionContent::Bom { columns: vec![] },
                },
                Region {
                    rect: [202.0, 30.0, 287.0, 100.0],
                    content: RegionContent::Notes {
                        title: notes_title(),
                    },
                },
                text([10.0, 10.0, 150.0, 25.0], "$TITLE", 5.0, HAlign::Left),
                text(
                    [150.0, 10.0, 220.0, 25.0],
                    "$PRP:\"PartNo\"\n$MATERIAL",
                    2.5,
                    HAlign::Left,
                ),
                text(
                    [220.0, 10.0, 287.0, 25.0],
                    "$DATE\n$FILENAME",
                    2.5,
                    HAlign::Left,
                ),
            ],
        }),
        // A3 landscape: a large model, a row of view buttons, the BOM,
        // properties and notes.
        "Model, views and notes" => Some(Template3d {
            name: name.into(),
            size: SheetSize::A3,
            portrait: false,
            regions: vec![
                model([10.0, 45.0, 290.0, 287.0]),
                Region {
                    rect: [10.0, 30.0, 290.0, 42.0],
                    content: RegionContent::Views,
                },
                Region {
                    rect: [295.0, 170.0, 410.0, 287.0],
                    content: RegionContent::Bom { columns: vec![] },
                },
                Region {
                    rect: [295.0, 100.0, 410.0, 165.0],
                    content: RegionContent::Properties { names: vec![] },
                },
                Region {
                    rect: [295.0, 30.0, 410.0, 95.0],
                    content: RegionContent::Notes {
                        title: notes_title(),
                    },
                },
                text([10.0, 10.0, 230.0, 25.0], "$TITLE", 6.0, HAlign::Left),
                text(
                    [230.0, 10.0, 330.0, 25.0],
                    "$PRP:\"PartNo\"\n$MATERIAL  $MASS",
                    3.0,
                    HAlign::Left,
                ),
                text(
                    [330.0, 10.0, 410.0, 25.0],
                    "$DATE\n$FILENAME",
                    3.0,
                    HAlign::Left,
                ),
            ],
        }),
        _ => None,
    }
}

/// Display tessellation: chord deviation relative to the model's size.
const ANGULAR: f64 = 0.35;
/// Ink colour of PMI markup, as in the viewport.
const INK: [f32; 3] = [0.114, 0.247, 0.561];
const DEFAULT_COLOR: [f64; 3] = [0.72, 0.74, 0.78];

/// The 3D content of a publication.
#[derive(Debug, Clone, Default)]
pub struct Model3d {
    pub scene: u3d::Scene,
    pub views: Vec<View3dPdf>,
    /// Bounds of the bodies.
    pub bbox: Option<(DVec3, DVec3)>,
    pub annotations: usize,
    /// What the PDF couldn't carry, for the report.
    pub skipped: Vec<String>,
}

/// Everything a page shows besides the template.
#[derive(Debug, Clone, Default)]
pub struct Publication {
    pub title: String,
    pub model: Model3d,
    pub bom: Vec<BomRow>,
    pub notes: Vec<String>,
    /// Custom properties, evaluated.
    pub properties: std::collections::BTreeMap<String, String>,
    pub fields: Fields,
    /// A picture of the opening view; a drawn one is made when absent.
    pub poster: Option<Image>,
    pub attachments: Vec<Attachment>,
}

fn f3(v: DVec3) -> [f32; 3] {
    [v.x as f32, v.y as f32, v.z as f32]
}

/// Tessellated faces of a shape grouped by colour: `(colour, positions,
/// normals, triangles)`. `color` gives each face's colour.
type Batches = Vec<([f64; 3], Vec<[f32; 3]>, Vec<[f32; 3]>, Vec<[u32; 3]>)>;

fn tessellate(
    shape: &Shape,
    deflection: f64,
    color: impl Fn(usize) -> [f64; 3],
) -> Result<Batches, String> {
    let m = shape.mesh(deflection, ANGULAR).map_err(|e| e.0)?;
    let mut out: Batches = Vec::new();
    let faces = m.face_tri_start.len().saturating_sub(1);
    for f in 0..faces {
        let c = color(f);
        let k = match out.iter().position(|b| b.0 == c) {
            Some(k) => k,
            None => {
                out.push((c, Vec::new(), Vec::new(), Vec::new()));
                out.len() - 1
            }
        };
        let b = &mut out[k];
        let mut map = std::collections::HashMap::new();
        for t in m.face_tri_start[f] as usize..m.face_tri_start[f + 1] as usize {
            let mut tri = [0u32; 3];
            for (j, slot) in tri.iter_mut().enumerate() {
                let i = m.indices[t * 3 + j] as usize;
                *slot = *map.entry(i).or_insert_with(|| {
                    b.1.push([
                        m.positions[i * 3],
                        m.positions[i * 3 + 1],
                        m.positions[i * 3 + 2],
                    ]);
                    b.2.push([m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]]);
                    (b.1.len() - 1) as u32
                });
            }
            b.3.push(tri);
        }
    }
    out.retain(|b| !b.3.is_empty());
    Ok(out)
}

fn deflection(shape: &Shape) -> f64 {
    let size = shape.bbox().map(|b| b.diagonal()).unwrap_or(100.0);
    (size * 0.0008).clamp(0.002, 0.5)
}

/// Colour of each face of `state.everything()`: its assignment, else the
/// material's appearance, else the default.
fn face_colors(doc: &Document, state: &State) -> Vec<[f64; 3]> {
    let res = of_model::appearance::resolve_faces(state, &doc.appearances);
    let material = state
        .material
        .as_deref()
        .and_then(of_model::materials::by_name)
        .and_then(|m| m.appearance)
        .and_then(|a| of_model::appearance::by_name(&a))
        .map(|a| a.color)
        .unwrap_or(DEFAULT_COLOR);
    res.faces
        .iter()
        .map(|a| match a {
            Some(i) => doc.appearances.assignments[*i as usize].appearance.color,
            None => material,
        })
        .collect()
}

/// Bodies of a part as meshes: `(body id, node names)` and the meshes,
/// with positions mapped through `place`.
fn part_meshes(
    doc: &Document,
    state: &State,
    prefix: &str,
    parent: &str,
    place: of_model::geom::DAffine3,
    override_color: Option<[f64; 3]>,
    scene: &mut u3d::Scene,
) -> Result<Vec<(String, Vec<String>)>, String> {
    let colors = face_colors(doc, state);
    let all = state.everything();
    let mut out = Vec::new();
    let count = state.bodies.len() + state.surfaces.len();
    for (n, body) in state.bodies.iter().chain(&state.surfaces).enumerate() {
        if of_model::progress::cancelled() {
            return Err(of_model::progress::CANCELLED.into());
        }
        if count > 1 {
            of_model::progress::report(0.1 + 0.5 * n as f64 / count as f64, "Tessellating bodies");
        }
        let shape = &body.geometry.shape;
        let indices = all
            .and_then(|a| shape.indices_in(&a.shape, Kind::Face).ok())
            .unwrap_or_default();
        let batches = tessellate(shape, deflection(shape), |f| {
            override_color
                .or_else(|| {
                    indices
                        .get(f)
                        .and_then(|i| colors.get(*i as usize))
                        .copied()
                })
                .unwrap_or(DEFAULT_COLOR)
        })?;
        let label = doc
            .body_display
            .get(&body.id)
            .and_then(|d| d.name.clone())
            .unwrap_or_else(|| format!("Body{}", n + 1));
        let mut names = Vec::new();
        for (k, (c, pos, nor, tris)) in batches.into_iter().enumerate() {
            let name = if k == 0 {
                format!("{prefix}{label}")
            } else {
                format!("{prefix}{label} ({})", k + 1)
            };
            let name = unique(scene, name);
            scene.meshes.push(u3d::Mesh {
                name: name.clone(),
                parent: parent.into(),
                positions: pos
                    .iter()
                    .map(|p| f3(place.transform_point3(DVec3::from_array(p.map(f64::from)))))
                    .collect(),
                normals: nor
                    .iter()
                    .map(|v| {
                        f3(place
                            .transform_vector3(DVec3::from_array(v.map(f64::from)))
                            .normalize_or_zero())
                    })
                    .collect(),
                triangles: tris,
                color: c.map(|v| v as f32),
                opacity: 1.0,
                unlit: false,
                two_sided: false,
            });
            names.push(name);
        }
        out.push((body.id.0.clone(), names));
    }
    for (i, m) in state.meshes.iter().enumerate() {
        let mesh = &m.mesh;
        if mesh.triangles.is_empty() {
            continue;
        }
        let mut normals = vec![DVec3::ZERO; mesh.positions.len()];
        for t in &mesh.triangles {
            let [a, b, c] = t.map(|i| mesh.positions[i as usize]);
            let n = (b - a).cross(c - a);
            for i in t {
                normals[*i as usize] += n;
            }
        }
        let name = unique(scene, format!("{prefix}Mesh{}", i + 1));
        scene.meshes.push(u3d::Mesh {
            name: name.clone(),
            parent: parent.into(),
            positions: mesh
                .positions
                .iter()
                .map(|p| f3(place.transform_point3(*p)))
                .collect(),
            normals: normals
                .iter()
                .map(|n| f3(place.transform_vector3(*n).normalize_or_zero()))
                .collect(),
            triangles: mesh.triangles.clone(),
            color: override_color.unwrap_or(DEFAULT_COLOR).map(|v| v as f32),
            opacity: 1.0,
            unlit: false,
            two_sided: true,
        });
        out.push((format!("mesh{i}"), vec![name]));
    }
    Ok(out)
}

fn unique(scene: &u3d::Scene, name: String) -> String {
    let taken = |n: &str| {
        scene.meshes.iter().any(|m| m.name == n) || scene.groups.iter().any(|g| g.name == n)
    };
    if !taken(&name) {
        return name;
    }
    (2..)
        .map(|i| format!("{name} {i}"))
        .find(|n| !taken(n))
        .expect("a free name")
}

fn bounds(scene: &u3d::Scene) -> Option<(DVec3, DVec3)> {
    let mut lo = DVec3::splat(f64::INFINITY);
    let mut hi = DVec3::splat(f64::NEG_INFINITY);
    for m in scene.meshes.iter().filter(|m| !m.unlit) {
        for p in &m.positions {
            let p = DVec3::from_array(p.map(f64::from));
            lo = lo.min(p);
            hi = hi.max(p);
        }
    }
    (lo.x <= hi.x).then_some((lo, hi))
}

/// The camera of a pose as a PDF view's visible height.
fn pose_height(p: &Pose, bbox: Option<(DVec3, DVec3)>) -> f64 {
    let d = (DVec3::from_array(p.target) - DVec3::from_array(p.position)).length();
    p.height
        .or_else(|| p.fov.map(|f| 2.0 * d * (f / 2.0).tan()))
        .filter(|h| *h > 1e-9)
        .unwrap_or_else(|| bbox.map(|(a, b)| (b - a).length() * 1.2).unwrap_or(100.0))
}

/// Front, top and isometric views fitted to the model, for documents with
/// no 3D views to publish. Each shows its annotation view's annotations.
fn standard_views(bbox: Option<(DVec3, DVec3)>) -> Vec<(String, Pose, Option<u32>)> {
    let (lo, hi) = bbox.unwrap_or((DVec3::splat(-50.0), DVec3::splat(50.0)));
    let c = (lo + hi) / 2.0;
    let r = ((hi - lo).length() / 2.0).max(1.0);
    let pose = |dir: DVec3, up: DVec3| Pose {
        position: (c + dir.normalize() * r * 4.0).to_array(),
        target: c.to_array(),
        up: up.to_array(),
        fov: None,
        height: Some(r * 2.4),
    };
    vec![
        ("Isometric".into(), pose(DVec3::ONE, DVec3::Y), None),
        ("Front".into(), pose(DVec3::Z, DVec3::Y), Some(1)),
        ("Top".into(), pose(DVec3::Y, DVec3::NEG_Z), Some(2)),
    ]
}

/// Add PMI markup and the PDF views. `views` are the document's 3D views to
/// publish (all marked for publishing when `None`).
fn finish(
    mut scene: u3d::Scene,
    bodies: &[(String, Vec<String>)],
    annotations: &[(AnnotationState, bool)],
    text_height: f64,
    views: &[View3d],
    mut skipped: Vec<String>,
) -> Model3d {
    let bbox = bounds(&scene);
    // (name, pose, shown annotations, hidden body ids)
    let placed: Vec<(u32, Option<u32>)> = annotations
        .iter()
        .filter(|(a, _)| !a.hidden && !a.dangling)
        .map(|(a, _)| (a.id, a.view))
        .collect();
    let mut cams: Vec<(String, Pose, Vec<u32>, Vec<String>)> = views
        .iter()
        .map(|v| {
            if v.section.is_some() {
                skipped.push(format!(
                    "3D view {}: its section isn't shown in 3D PDF",
                    v.name
                ));
            }
            (
                v.name.clone(),
                v.pose.clone(),
                v.shown(&placed),
                v.hidden.iter().map(|b| b.0.clone()).collect(),
            )
        })
        .collect();
    if cams.is_empty() {
        cams = standard_views(bbox)
            .into_iter()
            .map(|(name, pose, view)| {
                let shown = placed
                    .iter()
                    .filter(|(_, v)| view.is_none() || v.is_none() || *v == view)
                    .map(|(id, _)| *id)
                    .collect();
                (name, pose, shown, Vec::new())
            })
            .collect();
    }
    // Markup, in the plane of the first view showing it when unassigned.
    let mut nodes: Vec<(u32, String)> = Vec::new();
    if !placed.is_empty() {
        scene.groups.push(u3d::Group {
            name: "PMI".into(),
            parent: String::new(),
        });
    }
    for (a, flipped) in annotations {
        if a.hidden || a.dangling {
            continue;
        }
        let facing = cams
            .iter()
            .find(|c| c.2.contains(&a.id))
            .or(cams.first())
            .map(|c| {
                let p = &c.1;
                (
                    (DVec3::from_array(p.position) - DVec3::from_array(p.target))
                        .normalize_or_zero(),
                    DVec3::from_array(p.up),
                )
            })
            .unwrap_or((DVec3::Z, DVec3::Y));
        let m = markup::annotation(a, *flipped, text_height, facing);
        if m.triangles.is_empty() {
            continue;
        }
        let name = unique(&scene, format!("PMI {}", a.id));
        scene.meshes.push(u3d::Mesh {
            name: name.clone(),
            parent: "PMI".into(),
            normals: vec![m.normal; m.positions.len()],
            positions: m.positions,
            triangles: m.triangles,
            color: INK,
            opacity: 1.0,
            unlit: true,
            two_sided: true,
        });
        nodes.push((a.id, name));
    }
    let pdf_views = cams
        .into_iter()
        .map(|(name, pose, shown, hidden)| {
            let mut vis: Vec<(String, bool)> = nodes
                .iter()
                .map(|(id, n)| (n.clone(), shown.contains(id)))
                .collect();
            for (id, names) in bodies {
                if hidden.contains(id) {
                    vis.extend(names.iter().map(|n| (n.clone(), false)));
                }
            }
            View3dPdf {
                height: pose_height(&pose, bbox),
                name,
                position: pose.position,
                target: pose.target,
                up: pose.up,
                nodes: vis,
            }
        })
        .collect();
    Model3d {
        annotations: nodes.len(),
        scene,
        views: pdf_views,
        bbox,
        skipped,
    }
}

/// A part's 3D content: its bodies with appearances, its PMI and its 3D
/// views marked for publishing (or `views` by ID).
pub fn part_model(doc: &Document, state: &State, views: Option<&[u32]>) -> Result<Model3d, String> {
    let mut scene = u3d::Scene::default();
    let bodies = part_meshes(
        doc,
        state,
        "",
        "",
        of_model::geom::DAffine3::IDENTITY,
        None,
        &mut scene,
    )?;
    if scene.meshes.is_empty() {
        return Err("there's nothing to publish: the part has no bodies".into());
    }
    let pmi = of_model::pmi::evaluate::evaluate(&doc.pmi, state, doc.units);
    let annotations: Vec<(AnnotationState, bool)> = pmi
        .annotations
        .into_iter()
        .map(|a| {
            let flipped = doc.pmi.annotation(a.id).is_some_and(|x| x.flipped);
            (a, flipped)
        })
        .collect();
    let skipped = annotations
        .iter()
        .filter(|(a, _)| a.dangling && !a.hidden)
        .map(|(a, _)| format!("annotation {}: dangling, left out", a.id))
        .collect();
    let chosen = chosen_views(&doc.display.views3d, views)?;
    Ok(finish(
        scene,
        &bodies,
        &annotations,
        pmi.text_height,
        &chosen,
        skipped,
    ))
}

/// The views a publication would have, without tessellating anything: for
/// previewing a template's page while it is edited.
pub fn outline_model(all: &[View3d], ids: Option<&[u32]>) -> Result<Model3d, String> {
    let chosen = chosen_views(all, ids)?;
    let cams: Vec<(String, Pose)> = if chosen.is_empty() {
        standard_views(None)
            .into_iter()
            .map(|(name, pose, _)| (name, pose))
            .collect()
    } else {
        chosen.into_iter().map(|v| (v.name, v.pose)).collect()
    };
    Ok(Model3d {
        views: cams
            .into_iter()
            .map(|(name, pose)| View3dPdf {
                height: pose_height(&pose, None),
                name,
                position: pose.position,
                target: pose.target,
                up: pose.up,
                nodes: Vec::new(),
            })
            .collect(),
        ..Default::default()
    })
}

fn chosen_views(all: &[View3d], ids: Option<&[u32]>) -> Result<Vec<View3d>, String> {
    match ids {
        None => Ok(all.iter().filter(|v| v.publish).cloned().collect()),
        Some(ids) => ids
            .iter()
            .map(|id| {
                all.iter()
                    .find(|v| v.id == *id)
                    .cloned()
                    .ok_or_else(|| format!("no 3D view {id}"))
            })
            .collect(),
    }
}

/// An assembly's 3D content: each visible component in place under a group
/// node, with component appearance overrides, the assembly's PMI and its
/// 3D views.
pub fn assembly_model(asm: &mut Assembly, views: Option<&[u32]>) -> Result<Model3d, String> {
    let mut scene = u3d::Scene::default();
    let mut bodies = Vec::new();
    let instances = asm.instances();
    let overrides = asm.doc.overrides.clone();
    for (n, inst) in instances.iter().enumerate() {
        if inst.hidden {
            continue;
        }
        if let Some(p) = inst.part() {
            of_model::progress::report(
                n as f64 / instances.len().max(1) as f64 * 0.6,
                "Tessellating components",
            );
            if of_model::progress::cancelled() {
                return Err(of_model::progress::CANCELLED.into());
            }
            let group = unique(&scene, inst.name.clone());
            scene.groups.push(u3d::Group {
                name: group.clone(),
                parent: String::new(),
            });
            let color = overrides
                .iter()
                .filter(|o| inst.key.starts_with(&o.component))
                .max_by_key(|o| o.component.len())
                .and_then(|o| o.appearance.as_ref())
                .map(|a| a.color);
            let b = part_meshes(
                p.doc(),
                p.state(),
                &format!("{group}/"),
                &group,
                crate::model::affine(&inst.pose),
                color,
                &mut scene,
            )?;
            bodies.extend(b);
        }
    }
    if scene.meshes.is_empty() {
        return Err("there's nothing to publish: the assembly shows no parts".into());
    }
    let text_height = asm.doc.pmi.settings.text_height.unwrap_or(3.0);
    let pmi = asm.doc.pmi.clone();
    let annotations: Vec<(AnnotationState, bool)> = of_assembly::pmi::evaluate(asm)
        .into_iter()
        .map(|a| {
            let flipped = pmi.annotation(a.id).is_some_and(|x| x.flipped);
            (a, flipped)
        })
        .collect();
    let chosen = chosen_views(&asm.doc.display.views3d, views)?;
    Ok(finish(
        scene,
        &bodies,
        &annotations,
        text_height,
        &chosen,
        Vec::new(),
    ))
}

/// Model point to poster mm for a view fitted to a `w` × `h` region.
struct Projector {
    c: DVec3,
    x: DVec3,
    y: DVec3,
    z: DVec3,
    k: f64,
    w: f64,
    h: f64,
}

impl Projector {
    fn new(v: &View3dPdf, w: f64, h: f64) -> Projector {
        let pos = DVec3::from_array(v.position);
        let c = DVec3::from_array(v.target);
        let z = (pos - c).normalize_or_zero();
        let x = DVec3::from_array(v.up).cross(z).normalize_or_zero();
        let y = z.cross(x);
        Projector {
            c,
            x,
            y,
            z,
            k: h / v.height.max(1e-9),
            w,
            h,
        }
    }

    fn at(&self, p: DVec3) -> (P2, f64) {
        let d = p - self.c;
        (
            [
                self.w / 2.0 + d.dot(self.x) * self.k,
                self.h / 2.0 + d.dot(self.y) * self.k,
            ],
            d.dot(self.z),
        )
    }
}

/// Triangles in a drawn poster before it says to enable 3D instead.
const POSTER_TRIANGLES: usize = 120_000;

type Projected = (P2, f64);
type PosterTri = (f64, [P2; 3], [u8; 3], bool);

/// Split a projected triangle into four until its edges are under `max`
/// (at most `levels` times), handing each piece to `out`.
fn split(
    tris: &mut Vec<PosterTri>,
    t: [Projected; 3],
    max: f64,
    levels: u32,
    out: &mut impl FnMut(&mut Vec<PosterTri>, [Projected; 3]),
) {
    let len = |a: &Projected, b: &Projected| {
        ((a.0[0] - b.0[0]).powi(2) + (a.0[1] - b.0[1]).powi(2)).sqrt()
    };
    let [a, b, c] = t;
    if levels == 0 || (len(&a, &b) <= max && len(&b, &c) <= max && len(&c, &a) <= max) {
        out(tris, t);
        return;
    }
    let mid = |p: &Projected, q: &Projected| -> Projected {
        (
            [(p.0[0] + q.0[0]) / 2.0, (p.0[1] + q.0[1]) / 2.0],
            (p.1 + q.1) / 2.0,
        )
    };
    let (ab, bc, ca) = (mid(&a, &b), mid(&b, &c), mid(&c, &a));
    for piece in [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]] {
        split(tris, piece, max, levels - 1, out);
    }
}

/// A drawn picture of `view` for readers that don't show 3D: flat-shaded
/// triangles back to front, `w` × `h` mm.
pub fn poster(scene: &u3d::Scene, view: &View3dPdf, w: f64, h: f64) -> Graphics {
    let mut g = Graphics::new(w, h);
    let owner = Owner::Format;
    let total: usize = scene.meshes.iter().map(|m| m.triangles.len()).sum();
    if total > POSTER_TRIANGLES {
        let msg = "Enable 3D content to view the model";
        for p in text::layout(msg, [w / 2.0, h / 2.0], 3.0, 0.0, HAlign::Center) {
            g.push(
                p,
                Pen::new(LineStyle::Continuous, 0.25),
                layers::NOTES,
                &owner,
            );
        }
        return g;
    }
    let proj = Projector::new(view, w, h);
    let hidden: Vec<&str> = view
        .nodes
        .iter()
        .filter(|(_, v)| !v)
        .map(|(n, _)| n.as_str())
        .collect();
    // A headlight a little above the camera.
    let light = (proj.z + proj.y * 0.35).normalize();
    let max_edge = w.max(h) / 25.0;
    // Big models have small triangles; keep the poster's size bounded.
    let levels = if total > 20_000 { 1 } else { 3 };
    let mut tris: Vec<PosterTri> = Vec::with_capacity(total);
    for m in &scene.meshes {
        if hidden.contains(&m.name.as_str()) {
            continue;
        }
        let pts: Vec<(P2, f64)> = m
            .positions
            .iter()
            .map(|p| proj.at(DVec3::from_array(p.map(f64::from))))
            .collect();
        for t in &m.triangles {
            let [a, b, c] = t.map(|i| pts[i as usize]);
            let area =
                (b.0[0] - a.0[0]) * (c.0[1] - a.0[1]) - (b.0[1] - a.0[1]) * (c.0[0] - a.0[0]);
            if !m.two_sided && area <= 0.0 {
                continue;
            }
            let shade = if m.unlit {
                1.0
            } else {
                let [pa, pb, pc] =
                    t.map(|i| DVec3::from_array(m.positions[i as usize].map(f64::from)));
                let n = (pb - pa).cross(pc - pa).normalize_or_zero();
                0.3 + 0.7 * n.dot(light).abs().min(1.0)
            };
            let color = m
                .color
                .map(|v| ((f64::from(v) * shade).clamp(0.0, 1.0) * 255.0) as u8);
            // Long triangles sort badly back to front: split them first.
            // Markup draws over the faces it lies on.
            let lift = if m.unlit { 1e6 } else { 0.0 };
            split(
                &mut tris,
                [a, b, c],
                max_edge,
                levels,
                &mut |tris, [a, b, c]| {
                    let depth = (a.1 + b.1 + c.1) / 3.0 + lift;
                    tris.push((depth, [a.0, b.0, c.0], color, m.unlit));
                },
            );
        }
    }
    tris.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, p, color, unlit) in tris {
        // Stroked in the fill colour, so antialiasing leaves no seams;
        // thinly for markup, which must stay crisp.
        let mut pen = Pen::new(LineStyle::Continuous, if unlit { 0.04 } else { 0.35 });
        pen.color = color;
        g.push(
            Prim::Fill {
                loops: vec![p.to_vec()],
            },
            pen,
            layers::VISIBLE,
            &owner,
        );
    }
    g
}

fn thin(std: &Standard) -> Pen {
    Pen::new(LineStyle::Continuous, std.thin_line())
}

/// Draw table cells into a region, shrinking the text until the table fits
/// and leaving out rows that still don't.
fn fit_table(g: &mut Graphics, cells: &Cells, rect: [f64; 4], std: &Standard) {
    let [x0, y0, x1, y1] = rect;
    let (w, h) = (x1 - x0, y1 - y0);
    let owner = Owner::Format;
    let mut th = 2.5_f64;
    let mut rows = cells.rows.len();
    loop {
        let mut probe = Graphics::new(w, h);
        let [a, b] = tables::draw(
            &mut probe,
            cells,
            0..rows,
            [0.0, 0.0],
            Corner::TopLeft,
            th,
            std,
            &owner,
        );
        let (tw, tht) = (b[0] - a[0], b[1] - a[1]);
        if tw <= w + 1e-9 && tht <= h + 1e-9 {
            break;
        }
        if th > 1.2 {
            th = (th * (w / tw).min(h / tht).min(0.95)).max(1.2);
        } else if rows > 0 {
            rows -= 1;
        } else {
            break;
        }
    }
    tables::draw(
        g,
        cells,
        0..rows,
        [x0, y1],
        Corner::TopLeft,
        th,
        std,
        &owner,
    );
}

/// Split text into lines no wider than `w` at capital height `h`.
fn wrap(s: &str, h: f64, w: f64) -> Vec<String> {
    let mut out = Vec::new();
    for para in s.split('\n') {
        let mut line = String::new();
        for word in para.split_whitespace() {
            let next = if line.is_empty() {
                word.to_string()
            } else {
                format!("{line} {word}")
            };
            if !line.is_empty() && text::line_width(&next, h) > w {
                out.push(std::mem::replace(&mut line, word.to_string()));
            } else {
                line = next;
            }
        }
        out.push(line);
    }
    out
}

/// Lay the template out with the publication's content as one page.
pub fn compose(t: &Template3d, p: &Publication, std: &Standard) -> Result<Page, String> {
    t.validate()?;
    let (pw, ph) = t.paper();
    let mut page = Page {
        graphics: Graphics::new(pw, ph),
        ..Default::default()
    };
    let owner = Owner::Format;
    let pen = thin(std);
    let mut fields = p.fields.clone();
    fields.size = t.size.name();
    let fill_text = |s: &str| formats::fill(&s.replace("$TITLE", &p.title), &fields);
    let model = &p.model;
    let opening = t.regions.iter().find_map(|r| match &r.content {
        RegionContent::Model { view, .. } => Some(view.clone()),
        _ => None,
    });
    let first = opening
        .flatten()
        .and_then(|name| model.views.iter().position(|v| v.name == name))
        .unwrap_or(0);
    // The opening view first: readers open at the default view.
    let mut views = model.views.clone();
    if first < views.len() {
        let v = views.remove(first);
        views.insert(0, v);
    }
    for r in &t.regions {
        let [x0, y0, x1, y1] = r.rect;
        let (w, h) = (x1 - x0, y1 - y0);
        let g = &mut page.graphics;
        match &r.content {
            RegionContent::Model { border, .. } => {
                if *border {
                    g.rect([x0, y0], [x1, y1], pen, layers::FORMAT, &owner);
                }
                let poster = match (&p.poster, views.first()) {
                    (Some(_), _) | (None, None) => Graphics::new(w, h),
                    (None, Some(v)) => poster(&model.scene, v, w, h),
                };
                page.model = Some(Annot3d {
                    rect: r.rect,
                    u3d: u3d::write(&model.scene),
                    views: views.clone(),
                    poster,
                    poster_image: p.poster.clone(),
                    name: if p.title.is_empty() {
                        "3D model".into()
                    } else {
                        p.title.clone()
                    },
                });
            }
            RegionContent::Views => {
                let n = views.len().max(1);
                let wide = w > h * 2.0;
                let gap = 1.5;
                let (bw, bh) = if wide {
                    (
                        ((w - gap * (n as f64 - 1.0)) / n as f64).min(45.0),
                        h.min(10.0),
                    )
                } else {
                    (w, ((h - gap * (n as f64 - 1.0)) / n as f64).min(8.0))
                };
                for (i, v) in views.iter().enumerate() {
                    let (bx, by) = if wide {
                        (x0 + i as f64 * (bw + gap), y1 - bh)
                    } else {
                        (x0, y1 - (i as f64 + 1.0) * bh - i as f64 * gap)
                    };
                    let rect = [bx, by, bx + bw, by + bh];
                    let mut fill_pen = pen;
                    fill_pen.color = [232, 238, 248];
                    g.push(
                        Prim::Fill {
                            loops: vec![vec![
                                [bx, by],
                                [bx + bw, by],
                                [bx + bw, by + bh],
                                [bx, by + bh],
                            ]],
                        },
                        fill_pen,
                        layers::FORMAT,
                        &owner,
                    );
                    g.rect([bx, by], [bx + bw, by + bh], pen, layers::FORMAT, &owner);
                    let mut th = (bh * 0.4).min(3.0);
                    let tw = text::line_width(&v.name, th);
                    if tw > bw * 0.9 {
                        th *= bw * 0.9 / tw;
                    }
                    for prim in text::layout(
                        &v.name,
                        [bx + bw / 2.0, by + bh / 2.0 - th / 2.0],
                        th,
                        0.0,
                        HAlign::Center,
                    ) {
                        g.push(prim, pen, layers::NOTES, &owner);
                    }
                    page.view_links.push((rect, i));
                }
            }
            RegionContent::Bom { columns } => {
                let columns = if columns.is_empty() {
                    vec![
                        Column::Item,
                        Column::PartNumber,
                        Column::Description,
                        Column::Quantity,
                    ]
                } else {
                    columns.clone()
                };
                let (cells, _) = tables::bom_cells(&p.bom, Numbering::Detailed, &columns, 1, 1);
                fit_table(g, &cells, r.rect, std);
            }
            RegionContent::Properties { names } => {
                let rows: Vec<Vec<String>> = if names.is_empty() {
                    p.properties
                        .iter()
                        .map(|(k, v)| vec![k.clone(), v.clone()])
                        .collect()
                } else {
                    names
                        .iter()
                        .map(|k| vec![k.clone(), p.properties.get(k).cloned().unwrap_or_default()])
                        .collect()
                };
                if rows.is_empty() {
                    continue;
                }
                let cells = Cells {
                    header: vec!["PROPERTY".into(), "VALUE".into()],
                    rows,
                    align: vec![HAlign::Left, HAlign::Left],
                    title: None,
                };
                fit_table(g, &cells, r.rect, std);
            }
            RegionContent::Notes { title } => {
                let th = 2.5;
                let pad = 2.0;
                let mut y = y1 - pad - th;
                if !title.is_empty() {
                    for prim in text::layout(title, [x0 + pad, y], th * 1.2, 0.0, HAlign::Left) {
                        g.push(prim, pen, layers::NOTES, &owner);
                    }
                    y -= th * 2.4;
                }
                'notes: for (i, n) in p.notes.iter().enumerate() {
                    let num = format!("{}. ", i + 1);
                    let indent = text::line_width(&num, th);
                    for (j, line) in wrap(n, th, w - 2.0 * pad - indent).iter().enumerate() {
                        if y < y0 + pad {
                            break 'notes;
                        }
                        if j == 0 {
                            for prim in text::layout(&num, [x0 + pad, y], th, 0.0, HAlign::Left) {
                                g.push(prim, pen, layers::NOTES, &owner);
                            }
                        }
                        for prim in
                            text::layout(line, [x0 + pad + indent, y], th, 0.0, HAlign::Left)
                        {
                            g.push(prim, pen, layers::NOTES, &owner);
                        }
                        y -= th * text::LINE_PITCH;
                    }
                }
                g.rect([x0, y0], [x1, y1], pen, layers::FORMAT, &owner);
            }
            RegionContent::Image { data } => {
                let img = image::decode_base64(data)?;
                let k = (w / img.aspect()).min(h);
                let (iw, ih) = (k * img.aspect(), k);
                let (ix, iy) = (x0 + (w - iw) / 2.0, y0 + (h - ih) / 2.0);
                page.images.push(([ix, iy, ix + iw, iy + ih], img));
            }
            RegionContent::Text {
                text: s,
                height,
                align,
                border,
            } => {
                if *border {
                    g.rect([x0, y0], [x1, y1], pen, layers::FORMAT, &owner);
                }
                let value = fill_text(s);
                let lines: Vec<&str> = value.split('\n').collect();
                let pad = 1.5;
                let mut th = *height;
                let widest = lines
                    .iter()
                    .map(|l| text::line_width(l, th))
                    .fold(0.0, f64::max);
                if widest > w - 2.0 * pad && widest > 0.0 {
                    th *= (w - 2.0 * pad) / widest;
                }
                let block = th + (lines.len() as f64 - 1.0) * th * text::LINE_PITCH;
                if block > h - 2.0 * pad && block > 0.0 {
                    th *= (h - 2.0 * pad) / block;
                }
                let x = match align {
                    HAlign::Left => x0 + pad,
                    HAlign::Center => (x0 + x1) / 2.0,
                    HAlign::Right => x1 - pad,
                };
                let mut y = y1 - pad - th;
                for l in lines {
                    if !l.trim().is_empty() {
                        for prim in text::layout(l, [x, y], th, 0.0, *align) {
                            g.push(prim, pen, layers::NOTES, &owner);
                        }
                    }
                    y -= th * text::LINE_PITCH;
                }
            }
            RegionContent::Frame => g.rect([x0, y0], [x1, y1], pen, layers::FORMAT, &owner),
        }
    }
    Ok(page)
}

/// Publish as a 3D PDF.
pub fn write(t: &Template3d, p: &Publication, std: &Standard) -> Result<Vec<u8>, String> {
    let page = compose(t, p, std)?;
    pdf::write_pages(
        &[page],
        &p.attachments,
        std,
        &pdf::PdfOptions {
            monochrome: false,
            title: (!p.title.is_empty()).then(|| p.title.clone()),
        },
    )
}
