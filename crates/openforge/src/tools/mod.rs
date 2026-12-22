//! The tool catalog shared by MCP clients and the built-in assistant. Input
//! schemas are generated from the Rust argument types in [`params`]; examples
//! are validated against them and replayed on the core by the tests.

pub mod asm_params;
pub mod drawing_params;
pub mod envelope;
pub mod generate;
pub mod params;

use std::sync::OnceLock;

use of_protocol::{ErrorCode, RpcError};
use schemars::generate::SchemaSettings;
use schemars::{JsonSchema, SchemaGenerator};
use serde_json::{Map, Value, json};

use asm_params::*;
use drawing_params::*;
use params::*;

/// One catalog entry.
pub struct Tool {
    pub name: &'static str,
    pub method: &'static str,
    pub description: &'static str,
    pub read_only: bool,
    /// Available to the built-in assistant inside a draft. File operations
    /// and undo stay with the user.
    pub draft: bool,
    schema: fn(&mut SchemaGenerator) -> schemars::Schema,
    examples: fn() -> Vec<Value>,
}

/// A catalog entry with its generated, strict input schema.
pub struct Entry {
    pub tool: &'static Tool,
    pub schema: Value,
    validator: jsonschema::Validator,
}

fn schema<T: JsonSchema>(g: &mut SchemaGenerator) -> schemars::Schema {
    g.subschema_for::<T>()
}

/// Body ID of the example part's plate (see `generate::tests`).
pub const EXAMPLE_BODY: &str = "b2:17a163b7910805aa";

macro_rules! tool {
    ($name:literal, $method:literal, $params:ty, read_only: $ro:literal, draft: $draft:literal,
     $description:literal, [$($example:tt),* $(,)?]) => {
        Tool {
            name: $name,
            method: $method,
            description: $description,
            read_only: $ro,
            draft: $draft,
            schema: schema::<$params>,
            examples: || vec![$(json!($example)),*],
        }
    };
}

pub const TOOLS: &[Tool] = &[
    tool!("core_info", "core.info", Empty, read_only: true, draft: true,
        "Protocol, scene and part-file versions and the capabilities this core implements. Check it before relying on a feature type.",
        [{}]),
    tool!("part_info", "doc.info", Empty, read_only: true, draft: true,
        "The feature tree with each feature's error, units, material, bodies, variables, equations, registered parameters (stable keys such as f2.end1.depth) and configurations. Read it before editing.",
        [{}]),
    tool!("get_feature", "doc.feature", FeatureRef, read_only: true, draft: true,
        "The complete authored definition of one feature, including sketch geometry and relations. Read it before update_feature, which replaces the whole definition.",
        [{"id": 2}]),
    tool!("topology", "doc.topology", Empty, read_only: true, draft: true,
        "Faces and edges of the visible model with stable refs, surface or curve type, size, centroid, normal and endpoints (mm). Use the refs in fillet, chamfer, shell, draft, sketch-on-face and up-to-surface features.",
        [{}]),
    tool!("get_sketch", "sketch.get", FeatureRef, read_only: true, draft: true,
        "Points, curves, relations and definition status (under, fully or over defined) of one sketch. Use it to find entity IDs before adding relations.",
        [{"id": 3}]),
    tool!("solve_spatial_sketch", "sketch3d.solve", SolveSpatialSketch, read_only: true, draft: true,
        "Solve or drag a supplied spatial sketch without changing the document. Returns sketch and solver DOF/conflict report. Commit the returned sketch with add_feature/update_feature type sketch3d. Failed solves preserve the supplied geometry.",
        [{"sketch": {"entities": [], "constraints": [], "next_id": 1}}]),
    tool!("measure", "measure", crate::evaluate::MeasureParams, read_only: true, draft: true,
        "Lengths, areas, radii, distances and angles of face, edge or vertex refs in the visible model. Options: distances to arc centres or far sides, projection onto a plane, and dX/dY/dZ and coordinates in a coordinate system. Results are mm and radians.",
        [{"refs": [{"type": "face", "name": "2.end"}]},
         {"refs": [{"type": "face", "name": "2.start"}, {"type": "face", "name": "2.end"}]},
         {"refs": [{"type": "face", "name": "2.start"}, {"type": "face", "name": "2.end"}], "options": {"projection": {"type": "plane", "plane": {"type": "top_plane"}}}}]),
    tool!("mass_properties", "mass_properties", crate::evaluate::MassParams, read_only: true, draft: true,
        "Volume (mm³), surface area (mm²), mass (kg), centre of mass and inertia (kg·mm²) of the active configuration, each body with its own material and any override applied. Optionally in a coordinate system (`frame`), for chosen bodies, or without hidden bodies. Returns per-body masses, products and principal moments too.",
        [{}, {"include_hidden": false}]),
    tool!("section_properties", "section_properties", crate::evaluate::SectionParams, read_only: true, draft: true,
        "Area, centroid and second moments (mm⁴) of planar faces, a sketch's closed regions, or the cut a plane makes through the solids. Never changes the part.",
        [{"target": {"type": "faces", "faces": [{"type": "face", "name": "2.end"}]}},
         {"target": {"type": "sketch", "sketch": 4}},
         {"target": {"type": "plane", "plane": {"type": "right_plane"}}}]),
    tool!("add_sensor", "sensor.add", crate::evaluate::AddSensor, read_only: false, draft: true,
        "Watch a mass property, a measurement or a dimension after every rebuild, with an optional limit that raises an alert. Readings appear in part_info `sensors`.",
        [{"sensor": {"type": "mass_property", "quantity": "mass"}, "limit": {"type": "greater_than", "value": 0.5}},
         {"sensor": {"type": "dimension", "key": "f2.end1.depth"}, "name": "Plate thickness"}]),
    tool!("update_sensor", "sensor.update", crate::evaluate::UpdateSensor, read_only: false, draft: true,
        "Rename, enable or disable a sensor, or change its limit (null removes it).",
        [{"id": 1, "limit": {"type": "within", "min": 0, "max": 1}}, {"id": 1, "enabled": false}]),
    tool!("delete_sensor", "sensor.delete", crate::evaluate::SensorRef, read_only: false, draft: true,
        "Delete a sensor.",
        [{"id": 1}]),
    tool!("mass_override", "doc.mass_override", crate::evaluate::SetMassOverride, read_only: false, draft: true,
        "Type in mass (kg), centre of mass (mm) or inertia about it (kg·mm²) in place of the computed values, for parts modelled as simple shapes; assemblies use them. null goes back to computed values.",
        [{"value": {"mass": 0.25}}, {"value": null}]),
    tool!("set_body_material", "doc.set_body_material", crate::evaluate::SetBodyMaterial, read_only: false, draft: true,
        "Give one body its own material, over the part's; null clears it. Mass properties use it.",
        [{"body": EXAMPLE_BODY, "material": {"name": "Brass", "density": 8500}}]),
    tool!("check_geometry", "doc.check", crate::evaluate::CheckParams, read_only: true, draft: true,
        "Check bodies for invalid faces and edges, short edges, gaps (edge and vertex tolerances) and open edges, and find the tightest radius of curvature. Use it on imported parts before modelling on them.",
        [{}, {"short_edge": 0.05, "gap": 0.0001}]),
    tool!("geometry_analysis", "doc.geometry_analysis", crate::evaluate::GeometryParams, read_only: true, draft: true,
        "Find problem areas: small edges and faces, sliver faces, knife edges and vertices, and faces or edges with internal discontinuities. Lengths mm, areas mm², angle radians.",
        [{}, {"small_edge": 0.5, "knife_angle": 0.2}]),
    tool!("statistics", "doc.statistics", crate::evaluate::StatisticsParams, read_only: true, draft: true,
        "Feature counts, body and topology counts, and each feature's rebuild time with its share of the total (performance evaluation). With rebuild: true every feature is rebuilt first so the times are fresh.",
        [{}, {"rebuild": true}]),
    tool!("pmi_recognize", "pmi.recognize", crate::pmi::RecognizeParams, read_only: false, draft: true,
        "Recognise manufacturing features from the geometry (holes with counterbores and countersinks, slots, pockets, bosses, widths, notches, planes, chamfers, fillets and patterns) and keep them in the part's PMI. Features keep their IDs when recognised again; `new` lists ones just found.",
        [{}, {"recognition": {"fillets": false, "chamfers": false}}]),
    tool!("pmi_state", "pmi.state", Empty, read_only: true, draft: true,
        "The part's PMI: features with their faces and measured sizes, annotations with display text, nominal values and placement, annotation views, and which annotations dangle.",
        [{}]),
    tool!("add_pmi_annotation", "pmi.add_annotation", crate::pmi::AddAnnotation, read_only: false, draft: true,
        "Add a 3D annotation: a size, location or angle dimension with a tolerance, a datum, datum target, feature control frame, note, surface finish or weld symbol. Targets are PMI features (from pmi_state) or faces and edges. View 1 front, 2 top, 3 right, 4 isometric, or omit to face the viewer.",
        [{"annotation": {"type": "datum", "label": "A", "target": {"type": "topology", "reference": {"type": "face", "name": "2.start"}}}, "view": 1},
         {"annotation": {"type": "location", "from": {"type": "topology", "reference": {"type": "face", "name": "2.start"}}, "to": {"type": "topology", "reference": {"type": "face", "name": "2.end"}}, "tolerance": {"type": "symmetric", "value": 0.1}}, "view": 3},
         {"annotation": {"type": "note", "text": "BREAK ALL SHARP EDGES"}}]),
    tool!("update_pmi_annotation", "pmi.update_annotation", crate::pmi::UpdateAnnotation, read_only: false, draft: true,
        "Change an annotation's content, view (0 unassigned), position, visibility or flip.",
        [{"id": 5, "hidden": true}, {"id": 5, "at": [10, 10, 20]}]),
    tool!("delete_pmi", "pmi.delete", crate::pmi::DeletePmi, read_only: false, draft: true,
        "Delete annotations, PMI features (with the annotations on them) or custom annotation views by ID.",
        [{"ids": [5]}]),
    tool!("add_pmi_feature", "pmi.add_feature", crate::pmi::AddPmiFeature, read_only: false, draft: true,
        "Define a manufacturing feature by hand from faces, for geometry recognition doesn't find. Recognition keeps it.",
        [{"feature": {"type": "plane"}, "faces": [{"type": "face", "name": "2.end"}], "name": "Top"}]),
    tool!("add_3d_view", "display.view3d.add", crate::display::AddView3d, read_only: false, draft: true,
        "Capture a 3D view for model-based definition: camera, display style, configuration, hidden bodies, section and the annotations shown (an annotation view's, or listed IDs). 3D views go into 3D PDFs and STEP AP242 as saved views. Works in parts and assemblies; never rebuilds.",
        [{"pose": {"position": [150, -150, 150], "target": [0, 0, 0], "up": [0, 0, 1], "height": 120}, "name": "Holes", "annotation_view": 1}, {"pose": {"position": [150, -150, 150], "target": [0, 0, 0], "up": [0, 0, 1], "height": 120}, "style": "shaded"}]),
    tool!("update_3d_view", "display.view3d.update", crate::display::UpdateView3d, read_only: false, draft: true,
        "Change a 3D view: rename it, recapture its camera, or change what it shows. Omitted fields stay; null clears the section, configuration or annotation view.",
        [{"id": 1, "name": "Datums"}, {"id": 1, "annotation_view": null, "annotations": [5]}]),
    tool!("delete_3d_views", "display.view3d.delete", crate::display::DisplayIds, read_only: false, draft: true,
        "Delete 3D views by ID.",
        [{"ids": [1]}]),
    tool!("reorder_3d_views", "display.view3d.reorder", crate::display::ReorderViews3d, read_only: false, draft: true,
        "Put 3D views in a new order, listing every view's ID once. The order is the 3D Views tab's and a 3D PDF's.",
        [{"ids": [1]}]),
    tool!("assign_appearance", "appearance.assign", crate::appearance::AssignAppearance, read_only: false, draft: true,
        "Give faces, features, bodies or the whole part a colour and finish, by library name or as a complete appearance (sRGB colour 0-1, metalness, roughness, opacity, texture and mapping). A face shows its own, else its feature's, body's, part's, then the material's. In an assembly, give components instead: an override beats the part's own look. Never rebuilds.",
        [{"targets": [{"type": "part"}], "library": "Brushed Aluminum"},
         {"targets": [{"type": "feature", "id": 2}, {"type": "face", "face": {"type": "face", "name": "2.end"}}], "appearance": {"name": "Red", "color": [0.8, 0.1, 0.1], "roughness": 0.4}},
         {"targets": [{"type": "body", "body": EXAMPLE_BODY}], "appearance": {"name": "Oak", "color": [1, 1, 1], "texture": {"type": "builtin", "name": "wood_oak"}, "mapping": {"kind": "box", "size": [200, 200]}}}]),
    tool!("clear_appearance", "appearance.clear", crate::appearance::ClearAppearance, read_only: false, draft: true,
        "Remove the appearance assigned to faces, features, bodies, the part or an assembly's components (all: every one), so what is beneath shows.",
        [{"targets": [{"type": "part"}]}, {"all": true}]),
    tool!("list_appearances", "appearance.list", Empty, read_only: true, draft: true,
        "The part's appearance assignments (missing: true when the target is gone), decals and stored textures; in an assembly, its component overrides.",
        [{}]),
    tool!("appearance_library", "appearance.library", Empty, read_only: true, draft: true,
        "The built-in appearances by category, and the built-in texture names.",
        [{}]),
    tool!("add_texture", "appearance.texture.add", crate::appearance::AddTexture, read_only: false, draft: false,
        "Store a PNG or JPEG image in the document for appearances and decals. Returns texture.id; use it as {type: stored, id}.",
        [{"path": "logo.png", "name": "Logo"}]),
    tool!("get_texture", "appearance.texture.get", crate::appearance::GetTexture, read_only: true, draft: true,
        "An image file (mime, and base64 data with detail: full): a stored texture, or a built-in one's color, normal or bump map.",
        [{"texture": {"type": "builtin", "name": "knurl"}, "map": "normal"}]),
    tool!("add_decal", "appearance.decal.add", crate::appearance::AddDecal, read_only: false, draft: true,
        "Put an image on faces, over their appearance, once. Without a mapping it is centred on the first face, sized to fit and wrapped around cylinders; a mapping's kind is projection (shown only on the side facing it), cylindrical or spherical. The mask hides the image's transparent pixels or a colour. Returns created, the decal's ID.",
        [{"image": {"type": "builtin", "name": "checker"}, "faces": [{"type": "face", "name": "2.end"}], "name": "Target"},
         {"image": {"type": "builtin", "name": "checker"}, "faces": [{"type": "face", "name": "2.end"}], "mask": {"type": "color", "color": [0.92, 0.92, 0.92], "tolerance": 0.1}, "mapping": {"kind": "projection", "origin": [15, 15, 5], "size": [20, 20]}}]),
    tool!("update_decal", "appearance.decal.update", crate::appearance::UpdateDecal, read_only: false, draft: true,
        "Change a decal's image, mask, faces, placement, opacity or visibility. Omitted fields stay; mapping is replaced whole.",
        [{"id": 1, "opacity": 0.5, "hidden": false}]),
    tool!("delete_decals", "appearance.decal.delete", crate::appearance::DecalIds, read_only: false, draft: true,
        "Delete decals by ID.",
        [{"ids": [1]}]),
    tool!("reorder_decals", "appearance.decal.reorder", crate::appearance::DecalIds, read_only: false, draft: true,
        "Put decals in a new order, listing every decal's ID once. Later ones are drawn on top.",
        [{"ids": [1]}]),
    tool!("get_display", "display.get", crate::display::query::GetDisplay, read_only: true, draft: true,
        "Every display setting of the open part or assembly: scene, lights in use, cameras, named views, 3D views, snapshots, walks, section view, hidden types, tangent edges, body or component styles, render settings, viewports and model break. Read it before changing one.",
        [{}]),
    tool!("scene_library", "display.scene.library", Empty, read_only: true, draft: true,
        "The built-in scenes, the environment names a scene can light the model with, and the default lights.",
        [{}]),
    tool!("set_scene", "display.scene.set", crate::display::edits::SetScene, read_only: false, draft: true,
        "Set the scene: background, environment lighting and floor. Give a built-in scene's name, a whole scene, or `scene: null` for the app's own background. An image background uses a stored or built-in texture. Never rebuilds.",
        [{"library": "Outdoor"}, {"scene": {"name": "Mine", "background": {"type": "color", "color": [0.9, 0.9, 0.95]}, "environment": "soft_box", "floor_reflectivity": 0.3}}, {"scene": null}]),
    tool!("add_light", "display.light.add", crate::display::edits::AddLight, read_only: false, draft: true,
        "Add an ambient, directional, point, spot or sun light. `display` and `render` switch it on in the viewport and in renders. A sun light takes a place (degrees), local time and UTC offset; model up is +Y and north is -Z. Returns its ID as `created`. The first change keeps the three default lights as the document's own.",
        [{"kind": {"type": "point", "position": [50, 100, 50]}, "intensity": 2, "shadows": true}, {"kind": {"type": "sun", "latitude": 40, "longitude": -105, "time": "2026-06-21T15:00", "utc_offset": -6}, "name": "Sun"}]),
    tool!("update_light", "display.light.update", crate::display::edits::UpdateLight, read_only: false, draft: true,
        "Change a light: name, type and placement, colour, intensity, shadows, or where it is on. Omitted fields stay. IDs are in get_display `lights`.",
        [{"id": 2, "intensity": 0.5, "color": [1, 0.9, 0.8]}]),
    tool!("delete_lights", "display.light.delete", crate::display::DisplayIds, read_only: false, draft: true,
        "Delete lights by ID. The default lights can be deleted too.",
        [{"ids": [3]}]),
    tool!("add_camera", "display.camera.add", crate::display::edits::AddCamera, read_only: false, draft: true,
        "Add a camera with a position, target, up direction, field of view (radians) and roll, to view or render through. Returns its ID as `created`.",
        [{"name": "Hero", "pose": {"position": [0, 0, 200], "target": [0, 0, 0], "up": [0, 1, 0], "fov": 0.8}}]),
    tool!("update_camera", "display.camera.update", crate::display::edits::UpdateCamera, read_only: false, draft: true,
        "Move, roll, rename, lock or unlock a camera. A locked camera only moves in a call that sets `locked: false`.",
        [{"id": 1, "roll": 0.1, "locked": true}]),
    tool!("delete_cameras", "display.camera.delete", crate::display::DisplayIds, read_only: false, draft: true,
        "Delete cameras by ID. Renders through a deleted camera go back to the current view.",
        [{"ids": [1]}]),
    tool!("add_named_view", "display.named_view.add", crate::display::edits::AddNamedView, read_only: false, draft: true,
        "Save an orientation, with an optional section view, under a name not in use, for the orientation dialog.",
        [{"name": "Underside", "pose": {"position": [150, -150, 150], "target": [0, 0, 0], "up": [0, 0, 1], "height": 120}}]),
    tool!("update_named_view", "display.named_view.update", crate::display::edits::UpdateNamedView, read_only: false, draft: true,
        "Rename a named view, or replace its orientation or section (null removes the section).",
        [{"name": "Saved", "new_name": "Underside"}]),
    tool!("delete_named_views", "display.named_view.delete", crate::display::edits::DisplayNames, read_only: false, draft: true,
        "Delete named views.",
        [{"names": ["Saved"]}]),
    tool!("add_snapshot", "display.snapshot.add", crate::display::edits::AddSnapshot, read_only: false, draft: true,
        "Save a display state: orientation, display style, hidden bodies and section view. Returns its ID as `created`. For model-based definition use add_3d_view.",
        [{"pose": {"position": [150, -150, 150], "target": [0, 0, 0], "up": [0, 0, 1], "height": 120}, "style": "shaded"}]),
    tool!("update_snapshot", "display.snapshot.update", crate::display::edits::UpdateSnapshot, read_only: false, draft: true,
        "Rename a snapshot or replace what it shows. Omitted fields stay; null removes the section.",
        [{"id": 1, "name": "Before"}]),
    tool!("delete_snapshots", "display.snapshot.delete", crate::display::DisplayIds, read_only: false, draft: true,
        "Delete snapshots by ID.",
        [{"ids": [1]}]),
    tool!("add_walk", "display.walk.add", crate::display::edits::AddWalk, read_only: false, draft: true,
        "Save a walk-through path: camera poses at increasing times in seconds, played back in the viewport.",
        [{"name": "Around", "keys": [{"time": 0, "pose": {"position": [0, 0, 200], "target": [0, 0, 0], "up": [0, 1, 0], "fov": 0.8}}, {"time": 4, "pose": {"position": [200, 0, 0], "target": [0, 0, 0], "up": [0, 1, 0], "fov": 0.8}}]}]),
    tool!("update_walk", "display.walk.update", crate::display::edits::UpdateWalk, read_only: false, draft: true,
        "Rename a walk or replace its poses.",
        [{"name": "Walk 1", "new_name": "Around"}]),
    tool!("delete_walks", "display.walk.delete", crate::display::edits::DisplayNames, read_only: false, draft: true,
        "Delete walks by name.",
        [{"names": ["Walk 1"]}]),
    tool!("set_section_view", "display.section.set", crate::display::edits::SetSection, read_only: false, draft: true,
        "Cut the displayed model open with up to three planes (a plane or planar face reference, or an origin and normal, each with offset, rotations and flip) or a box zone. A plane hides what its normal points at (a face's normal points out of the material); `flip` hides the other side. What is behind every plane stays. Display only: the model keeps its geometry. `exclude` leaves a part's bodies uncut; in an assembly use `exclude_components`, and `component` with a reference inside a component. References, bodies and components must exist.",
        [{"section": {"planes": [{"reference": {"type": "front_plane"}, "offset": 2}]}}, {"section": {"zonal": [[0, 0, 0], [30, 20, 5]], "cap_color": [0.8, 0.2, 0.2]}}]),
    tool!("section_planes", "display.section.planes", crate::display::section::SectionPlanes, read_only: true, draft: true,
        "The world planes a section view cuts with, after references, offsets, rotations and flips: origin, x_dir, normal (toward the hidden side) and `clip`, the plane equation [a, b, c, d] that is positive for what stays. A zone gives its six sides. Uses the document's section view unless `section` is given.",
        [{"section": {"planes": [{"reference": {"type": "front_plane"}, "offset": 2, "rotation": [0.1, 0]}]}}]),
    tool!("section_geometry", "display.section.geometry", crate::display::section::SectionGeometry, read_only: true, draft: true,
        "Cut the solids with a section view and measure the cut: each cut face with its body (and component), plane, area, perimeter, centroid, second moments, principal moments and axes, and the same totals per plane under `planes`. Hidden and excluded bodies are left out; `uncapped` lists surface and mesh bodies it crosses. Uses the document's section view unless `section` is given. The model keeps its geometry.",
        [{"section": {"planes": [{"reference": {"type": "front_plane"}, "offset": 2}]}}]),
    tool!("clear_section_view", "display.section.clear", Empty, read_only: false, draft: true,
        "Stop showing the section view.",
        [{}]),
    tool!("set_display_options", "display.options.set", crate::display::edits::SetOptions, read_only: false, draft: true,
        "Change display options: which entity types are hidden (or `all`), tangent edges (visible, phantom, removed), the display style (shaded, with edges, hidden lines removed or visible, wireframe), realistic or cartoon display, perspective, and the viewport layout. Omitted options stay.",
        [{"hidden_types": {"planes": true, "sketches": true}, "tangent_edges": "phantom", "style": "hidden_lines_removed"}, {"realistic": true, "perspective": true, "viewports": {"layout": "four", "linked": true}}]),
    tool!("set_model_break", "display.model_break.set", crate::display::edits::SetModelBreak, read_only: false, draft: true,
        "Show a long model with the band between two parallel planes hidden and the rest closed up to a gap. `start` and `end` are mm along `normal` from the origin. null removes it. Display only.",
        [{"model_break": {"normal": [1, 0, 0], "start": 15, "end": 45, "gap": 4, "line": "zigzag"}}, {"model_break": null}]),
    tool!("set_front_view", "display.front.set", crate::display::edits::SetFront, read_only: false, draft: true,
        "Redefine the front view; the other standard views follow it. null goes back to the model's own axes.",
        [{"pose": {"position": [200, 0, 0], "target": [0, 0, 0], "up": [0, 1, 0]}}, {"pose": null}]),
    tool!("set_body_style", "display.body_style.set", crate::display::edits::SetBodyStyle, read_only: false, draft: true,
        "Give bodies of a part their own display style, over the view's; null follows the view again.",
        [{"bodies": [EXAMPLE_BODY], "style": "wireframe"}]),
    tool!("set_component_style", "display.component_style.set", crate::display::SetComponentStyle, read_only: false, draft: false,
        "Give a component of an assembly its own display style, over the view's; null follows the view again. A subassembly's style applies to its components without one.",
        [{"component": ["2"], "style": "wireframe"}]),
    tool!("set_render", "display.render.set", crate::display::edits::SetRender, read_only: false, draft: true,
        "Change the render settings the desktop renders with: size, samples, time limit, denoise, bounces, DPI, camera and format (png, jpeg, tiff, bmp). Omitted settings stay. The core stores them; only the desktop produces images.",
        [{"width": 1280, "height": 720, "samples": 128, "format": "jpeg"}]),
    tool!("sun_position", "display.sun", crate::display::query::SunAt, read_only: true, draft: true,
        "Where the sun is at a place and local time: elevation and azimuth (clockwise from north) in radians, and the direction toward it in model axes (+Y up, -Z north, +X east), null below the horizon.",
        [{"latitude": 40, "longitude": -105, "time": "2026-06-21T13:00", "utc_offset": -6}]),
    tool!("sun_path", "display.sun.path", crate::display::query::SunPath, read_only: true, draft: true,
        "The sun through one day at a place, for solar access studies: samples every `step` minutes, sunrise, sunset and minutes of daylight.",
        [{"latitude": 40, "longitude": -105, "date": "2026-06-21", "utc_offset": -6, "from": "05:00", "to": "21:00", "step": 60}]),
    tool!("publish_3d_pdf", "publish.pdf", crate::publish::PublishPdf, read_only: false, draft: false,
        "Publish the open part or assembly as a 3D PDF: the model with its appearances, its PMI as 3D markup and one named view per 3D view (those marked for publishing, or front, top and isometric when there are none), laid out by a template with view buttons, the BOM, notes, properties and title fields. Optionally attaches the model as STEP AP242. Readers without 3D show a picture of the opening view. `skipped` lists what the PDF can't carry.",
        [{"path": "part.pdf", "notes": ["BREAK ALL SHARP EDGES"]}, {"path": "part.pdf", "template": "Model, views and notes", "attach_step": true}]),
    tool!("pdf_templates", "publish.templates", Empty, read_only: true, draft: true,
        "The built-in 3D PDF templates with their regions (model, view buttons, BOM, notes, properties, images, text with $PRP:\"Name\", $TITLE, $FILENAME, $DATE, $MATERIAL and $MASS fields).",
        [{}]),
    tool!("read_pdf_template", "publish.template.read", crate::publish::TemplatePath, read_only: true, draft: false,
        "Read a 3D PDF template (.oft3d).",
        [{"path": "template.oft3d"}]),
    tool!("save_pdf_template", "publish.template.save", crate::publish::SaveTemplate, read_only: false, draft: false,
        "Write a 3D PDF template (.oft3d). Region rectangles are sheet mm from the bottom-left corner; a template has exactly one model region.",
        [{"path": "template.oft3d", "template": {"name": "Plain", "size": {"type": "a4"}, "regions": [{"rect": [10, 10, 287, 200], "type": "model"}]}}]),
    tool!("auto_tolerance", "pmi.auto_scheme", crate::pmi::AutoScheme, read_only: false, draft: true,
        "Tolerance the whole part in one go: pick datums (the largest square planes, or a turned part's axis and end face), then size, locate and form every recognised feature, with geometric tolerances or plus/minus dimensions from the general tolerance. Recognises features first if none are. `replace` removes what an earlier run added.",
        [{}, {"tolerance_type": "plus_minus", "replace": true}]),
    tool!("tolerance_status", "pmi.status", Empty, read_only: true, draft: true,
        "Whether each PMI feature is fully, under or over constrained by its tolerances: size, location to datums and, for datums, form. Lists what is missing and what is redundant.",
        [{}]),
    tool!("pmi_settings", "pmi.settings", crate::pmi::SetPmiSettings, read_only: false, draft: true,
        "Set the tolerancing standard (ASME or ISO), general tolerance (ISO 2768 class or block tolerances), recognition options and annotation text height.",
        [{"settings": {"standard": "iso", "general": {"type": "iso2768", "class": "fine"}}}]),
    tool!("add_annotation_view", "pmi.add_view", crate::pmi::AddView, read_only: false, draft: true,
        "Add a custom annotation view: a plane annotations lie in, by its normal toward the viewer and its up direction.",
        [{"name": "Section A", "normal": [0, 0, 1], "up": [0, 1, 0]}]),
    tool!("update_annotation_view", "pmi.update_view", crate::pmi::UpdateView, read_only: false, draft: true,
        "Rename a custom annotation view, turn it (normal and up together) or change the plane it follows (null to stop following one). A view on a plane or planar face turns with it when the model changes. Delete views with delete_pmi.",
        [{"id": 5, "name": "Section B"}, {"id": 5, "normal": [1, 0, 0], "up": [0, 0, 1], "plane": null}]),
    tool!("compare_parts", "doc.compare", crate::evaluate::CompareParams, read_only: true, draft: true,
        "Compare the open part with another .ofp: changed custom properties, material and units; added, deleted and modified features; volume, area and face counts with the volume only in each; and `pmi`: annotations added, removed or changed from the other part to this one, with the values that changed (matched by the faces they control).",
        [{"path": "other.ofp"}]),
    tool!("new_sketch", "sketch.new", NewSketch, read_only: false, draft: true,
        "Create an empty sketch on a standard plane, a reference plane or a planar face, and start editing it. Returns the sketch ID as `id`. Add geometry with edit_sketch, then close_sketch.",
        [{"plane": {"type": "front_plane"}},
         {"plane": {"type": "face", "name": "2.end"}}]),
    tool!("edit_sketch", "sketch.edit", EditSketch, read_only: false, draft: true,
        "Apply one edit to a sketch: add geometry, relations or dimensions, change a value, or delete. Returns the solved sketch, its definition status and the new entity IDs in `created`. Coordinates are sketch-plane mm.",
        [{"id": 3, "op": {"op": "rectangle", "a": [5, 5], "b": [20, 15]}},
         {"id": 3, "op": {"op": "add_circle", "center": {"at": [45, 20]}, "radius": 4}},
         {"id": 3, "op": {"op": "add_line", "a": {"id": 3}, "b": {"at": [10, 30]}}},
         {"id": 3, "op": {"op": "add_point", "at": [50, 30]}},
         {"id": 3, "op": {"op": "slot", "a": [10, 30], "b": [25, 30], "width": 4}},
         {"id": 3, "op": {"op": "polygon", "center": [45, 30], "vertex": [48, 30], "sides": 6}},
         {"id": 3, "op": {"op": "constraint", "constraint": {"type": "horizontal_points", "a": 1, "b": 3}}},
         {"id": 3, "op": {"op": "dimension", "constraint": {"type": "horizontal_distance", "a": 0, "b": 1, "value": 0}, "value": 30}},
         {"id": 3, "op": {"op": "set_value", "id": 4, "value": 12}},
         {"id": 3, "op": {"op": "delete", "ids": [3]}}]),
    tool!("close_sketch", "sketch.close", Empty, read_only: false, draft: true,
        "Finish editing the open sketch. Close it before adding the feature that uses it. This does not commit the assistant's draft.",
        [{}]),
    tool!("add_feature", "feature.add", AddFeature, read_only: false, draft: true,
        "Add a feature after the last one and rebuild. Returns its ID as `id`. Check `features[].error` in the result: a geometry failure is stored on the feature, not raised. A cut sketched on a face needs `reverse: true` to go into the material.",
        [{"feature": {"type": "extrude", "sketch": 4, "end1": {"type": "blind", "depth": 10}}},
         {"feature": {"type": "extrude", "sketch": 3, "cut": true, "end1": {"type": "through_all"}}},
         {"feature": {"type": "revolve", "sketch": 4, "axis": {"type": "sketch_entity", "sketch": 4, "entity": 8}, "angle": {"type": "blind", "angle": std::f64::consts::TAU}}},
         {"feature": {"type": "fillet", "edges": [{"type": "edge", "name": "E(2.end|2.s5)"}], "radius": 1}},
         {"feature": {"type": "chamfer", "edges": [{"type": "edge", "name": "E(2.end|2.s5)"}], "mode": {"type": "equal", "distance": 1}}},
         {"feature": {"type": "shell", "faces": [{"type": "face", "name": "2.end"}], "thickness": 1}},
         {"feature": {"type": "hole", "sketch": 3, "kind": "counterbore", "standard": "iso", "size": "M3", "end": {"type": "through_all"}, "reverse": true}},
         {"feature": {"type": "plane", "mode": "offset", "reference": {"type": "front_plane"}, "distance": 20}},
         {"feature": {"type": "linear_pattern", "features": [2], "direction1": {"reference": {"type": "right_plane"}, "spacing": 70, "count": 2}}},
         {"feature": {"type": "mirror", "features": [2], "plane": {"type": "right_plane"}}},
         {"feature": {"type": "move_body", "bodies": [EXAMPLE_BODY], "translation": [0, 0, 10], "copy": true}},
         {"feature": {"type": "helix", "plane": {"type": "top_plane"}, "radius": 5, "pitch": 2, "turns": 3}, "name": "Spring path"}]),
    tool!("update_feature", "feature.update", UpdateFeature, read_only: false, draft: true,
        "Replace one feature's complete definition (same shape as add_feature) and rebuild from it. Read get_feature first and keep fields you are not changing. For one dimension, set_parameter is simpler.",
        [{"id": 2, "feature": {"type": "extrude", "sketch": 1, "end1": {"type": "blind", "depth": 8}}}]),
    tool!("delete_features", "feature.delete", DeleteFeatures, read_only: false, draft: true,
        "Delete features and every feature that depends on them. Returns the deleted IDs as `deleted`. Do not delete existing work to fix an error unless the user asked.",
        [{"ids": [3]}]),
    tool!("set_parameter", "parameter.set", SetParameter, read_only: false, draft: true,
        "Set one base parameter by its stable key from part_info `parameters`, in mm or radians. Removes that parameter's base equation; configuration overrides still apply. To change one configuration only, use update_configuration.",
        [{"key": "f2.end1.depth", "value": 8}]),
    tool!("set_equations", "equations.set", SetEquations, read_only: false, draft: true,
        "Replace shared base variables and equations, or the selected configuration's overrides. Optional parameters atomically set numeric values; omitted configuration edits the base, and removing variant entries resets them to base. Formulas use + - * /, min, max, abs, sqrt, sin, cos, tan, pi and units mm, cm, m, in, ft, deg, rad; lengths need units. Check part_info `equation_values` and feature errors afterwards.",
        [{"variables": {"thickness": "8mm"}, "equations": {"f2.end1.depth": "thickness"}}]),
    tool!("locate_reference", "ref.locate", LocateRef, read_only: true, draft: true,
        "Where a reference is now: `point` for a vertex or reference point, `plane` (origin and normal) for a plane or planar face. Values are mm.",
        [{"reference": {"type": "front_plane"}}]),
    tool!("evaluate_formula", "equations.evaluate", EvaluateFormula, read_only: true, draft: true,
        "Evaluate a formula with the part's variables and parameters (active configuration) without changing anything. Returns `value` with its value and unit powers.",
        [{"expression": "f2.end1.depth * 2"}]),
    tool!("create_configuration", "configuration.create", CreateConfiguration, read_only: false, draft: true,
        "Create a configuration and make it active. It inherits base values unless copy_from names a configuration to duplicate. Read its ID from part_info `configurations.items`.",
        [{"name": "Thin"}, {"name": "Long copy", "copy_from": 2}]),
    tool!("update_configuration", "configuration.update", UpdateConfiguration, read_only: false, draft: true,
        "Replace one configuration's overrides, keeping its ID: parameter values (mm, radians), equations, variables, suppressed features and material. Features themselves are shared by every configuration.",
        [{"configuration": {"id": 1, "name": "Default", "parameters": {"f2.end1.depth": 8}}},
         {"configuration": {"id": 2, "name": "Long", "suppressed": {"3": true}, "material": {"mode": "set", "value": {"name": "PLA", "density": 1240}}}}]),
    tool!("activate_configuration", "configuration.activate", ConfigurationRef, read_only: false, draft: true,
        "Make a configuration active, end any feature edit and rebuild the part with its overrides.",
        [{"id": 2}]),
    tool!("delete_configuration", "configuration.delete", ConfigurationRef, read_only: false, draft: true,
        "Delete a configuration. At least one must remain.",
        [{"id": 2}]),
    tool!("body_display", "body.display", BodyDisplay, read_only: false, draft: true,
        "Rename, hide or show a body by its stable ID from part_info `bodies`. Hidden bodies still count for mass and export.",
        [{"id": EXAMPLE_BODY, "name": "Plate"}, {"id": EXAMPLE_BODY, "hidden": true}]),
    tool!("set_material", "doc.set_material", SetMaterial, read_only: false, draft: true,
        "Set the base material by library name, a custom name with density in kg/m³, or a complete material with properties. Omit all to clear it.",
        [{"name": "Aluminum 6061"}, {"name": "Resin", "density": 1150},
         {"material": {"name": "Shop PA12", "density": 1010, "properties": {"elastic_modulus": 1700, "tensile_strength": 48}}}]),
    tool!("list_materials", "materials.list", crate::evaluate::ListMaterials, read_only: true, draft: true,
        "The built-in materials with density, mechanical and thermal properties, linked appearance and hatch, plus custom libraries (.ofmat) from the given paths.",
        [{}]),
    tool!("save_material_library", "materials.save_library", crate::evaluate::SaveLibrary, read_only: false, draft: false,
        "Write a custom material library (.ofmat) that list_materials can read.",
        [{"path": "shop.ofmat", "name": "Shop", "materials": [{"name": "Shop PA12", "density": 1010}]}]),
    tool!("new_part", "doc.new", Empty, read_only: false, draft: false,
        "Replace the open part with an empty one. Lengths are mm and angles radians.",
        [{}]),
    tool!("open_part", "doc.open", FilePath, read_only: false, draft: false,
        "Open an .ofp part file, replacing the open part.",
        [{"path": "part.ofp"}]),
    tool!("save_part", "doc.save", SavePath, read_only: false, draft: false,
        "Save the part as an .ofp file.",
        [{"path": "part.ofp"}]),
    tool!("export", "export", Export, read_only: false, draft: false,
        "Export a configuration (default: active) to STEP, IGES, STL, glTF (.gltf, .glb), OBJ or 3MF, by extension. Fails while active features have errors. Hidden bodies are included. STEP carries PMI and 3D views (`pmi.skipped` lists the rest). STEP and IGES carry face colours; glTF (metres) appearances, textures, decals and cameras; OBJ the same without cameras, with files beside it (`files`); 3MF a colour per face. `skipped` lists what was left out and why. A part's .dxf is its sheet metal flat patterns (layers CUT, BEND_UP, BEND_DOWN, FORM, BEND_NOTES). A drawing exports every sheet to .pdf or .dxf.",
        [{"path": "part.step"}, {"path": "part.stl", "configuration": 2}, {"path": "part.glb"}]),
    tool!("cut_list", "doc.cut_list", Empty, read_only: true, draft: true,
        "The weldment cut list: items of identical bodies (members by profile, length and end angles; sheet metal by blank; other bodies by shape) with quantity, folder and properties (DESCRIPTION, LENGTH, ANGLE1/2 in degrees, MASS kg, BLANK LENGTH/WIDTH, bounding sizes), the settings, and the weld folder (beads, total length mm, total mass kg).",
        [{}]),
    tool!("set_cut_list", "doc.cut_list.set", SetCutList, read_only: false, draft: true,
        "Replace the cut list settings: manual groups (lists of body IDs), excluded bodies, property overrides keyed by an item's first body, sub-weldment folders, separate (no automatic grouping) and sort (default or profile).",
        [{"settings": {}}]),
    tool!("weldment_profiles", "weldment.profiles", WeldmentProfiles, read_only: true, draft: false,
        "Structural member profiles: families (ISO IPE, HEA, UPN, angles, SHS/RHS, CHS; ANSI W, C, L, HSS, pipe) with their sizes; with family and size, that section's outline (mm, centered on its bounding box), area, centroid and second moments.",
        [{}, {"family": "rhs", "size": "SHS 40x40x3"}]),
    tool!("sheet_metal_gauges", "sheet_metal.gauges", SheetMetalGauges, read_only: true, draft: false,
        "Gauge tables for sheet metal parameters' `gauge`: the built-in table names, and with `table` its gauges (name, thickness mm, allowed inside radii mm, K-factor).",
        [{}, {"table": "steel"}]),
    tool!("sheet_metal_info", "doc.sheet_metal", SheetMetalInfo, read_only: true, draft: true,
        "Sheet metal bodies: parameters, bends (radians, mm) and cut list properties (flat bounding box, cutting lengths, cut-outs, bend count, gauge). With outline, each flat pattern's loops, bend lines and form marks in flat mm.",
        [{}, {"outline": true}]),
    tool!("set_part_properties", "doc.properties.set", SetProperties, read_only: false, draft: true,
        "Set part custom properties used by BOMs and drawing title blocks ($PRP:\"PartNo\"); values may link to {mass}, {material}, {volume}, {param:KEY} or, for sheet metal, {flat_length}, {flat_width}, {thickness}, {bends}, {cutouts}, {outer_cut}, {inner_cut} and {gauge}. Null removes one.",
        [{"properties": {"PartNo": {"value": "BRK-1"}, "Weight": {"value": "{mass}"}}}]),
    tool!("set_dimension_display", "doc.dimension_display.set", DimensionDisplay, read_only: false, draft: true,
        "Choose whether a part dimension (parameter key from part_info) is imported into drawings by insert_model_items, and the name shown under it.",
        [{"key": "f2.end1.depth", "show": false}, {"key": "f2.end1.depth", "name": "THICKNESS"}]),
    tool!("import", "import", ImportFile, read_only: false, draft: false,
        "Import a STEP or IGES file, an STL, OBJ, OFF, PLY, 3MF or AMF mesh, or an XYZ/TXT/ASC point cloud as a new body feature. Open shells become surface bodies; meshes become graphics bodies unless `mesh.mode` asks for a surface or solid. A STEP file's semantic PMI becomes annotations on the imported faces (features are recognised first) and its saved views become 3D views; `pmi_import` reports what came in and what didn't. STEP and IGES colours become appearances of the bodies, and of the faces that differ from their body; `color_import` counts them.",
        [{"path": "part.step"}, {"path": "scan.stl", "mesh": {"mode": "solid"}}]),
    tool!("analysis", "doc.analysis", crate::surfacing::AnalysisParams, read_only: true, draft: true,
        "Analyse the part without changing it: draft or undercut against a pull direction, mesh deviation, projected area, body comparison, curvature, wall thickness (thin or thick regions with areas), the angle between faces along edges, curvature combs, symmetry about a plane, or a draft angle field. Per-face results carry refs; field results are per-vertex values on a tessellation with min and max.",
        [{"analysis": {"type": "draft", "pull": {"type": "front_plane"}, "angle": 0.0175}},
         {"analysis": {"type": "undercut", "pull": {"type": "front_plane"}}},
         {"analysis": {"type": "thickness", "target": 2.0, "method": "ray"}},
         {"analysis": {"type": "curvature", "kind": "gaussian"}},
         {"analysis": {"type": "edge_deviation"}},
         {"analysis": {"type": "symmetry", "plane": {"type": "right_plane"}}}]),
    tool!("save_bodies", "bodies.save", crate::surfacing::SaveBodies, read_only: false, draft: false,
        "Save bodies of the saved part as new part files in a folder, linked to it and named after the bodies, optionally with an assembly placing them.",
        [{"folder": "bodies", "bodies": [EXAMPLE_BODY], "assembly": "plate"}]),
    tool!("mirror_part", "part.mirror", crate::surfacing::MirrorPart, read_only: false, draft: false,
        "Write a new, opposite-hand part linked to the saved part, mirrored in a plane (the right plane by default).",
        [{"path": "left.ofp"}]),
    tool!("undo", "doc.undo", Empty, read_only: false, draft: false,
        "Undo the last change.",
        [{}]),
    tool!("new_assembly", "asm.new", Empty, read_only: false, draft: false,
        "Replace the open document with an empty assembly. Insert parts with insert_component; the first one is fixed at the origin.",
        [{}]),
    tool!("assembly_info", "asm.info", Empty, read_only: true, draft: false,
        "The open assembly: components (keys, files, fixed, remaining DOF, errors, children), mates (IDs, types, errors), patterns, mirrors, configurations, explode steps and solve diagnostics.",
        [{}]),
    tool!("component_topology", "asm.topology", ComponentPath, read_only: true, draft: false,
        "Faces and edges of one component in assembly coordinates, each with the component `ref` that add_mate and measure take.",
        [{"component": ["2"]}]),
    tool!("insert_component", "asm.insert", InsertComponent, read_only: false, draft: false,
        "Insert an .ofp part or .ofa subassembly. Returns its key as `key`. Transform rotation is a unit quaternion [x, y, z, w].",
        [{"path": "part.ofp", "transform": {"translation": [0, 0, 40], "rotation": [0, 0, 0, 1]}}]),
    tool!("hardware_catalog", "asm.hardware_catalog", Empty, read_only: true, draft: false,
        "Standard hardware kinds with their sizes and preferred lengths (mm).",
        [{}]),
    tool!("insert_hardware", "asm.insert_hardware", InsertHardware, read_only: false, draft: false,
        "Generate (or reuse) a standard screw, bolt, nut, washer or pin from hardware_catalog and insert it. Its axis is Z, its bearing face on Z = 0, the head toward +Z.",
        [{"hardware": {"kind": "hex_nut", "size": "M6"}},
         {"hardware": {"kind": "socket_head_cap_screw", "size": "M5", "length": 16}, "transform": {"translation": [30, 20, 5], "rotation": [0, 0, 0, 1]}}]),
    tool!("update_component", "asm.component.update", UpdateComponent, read_only: false, draft: false,
        "Rename, fix or float, hide, suppress, exclude from BOM, make a subassembly flexible, pick a part configuration or set the transform of a top-level component.",
        [{"key": "2", "name": "Lid"}, {"key": "2", "fixed": true}]),
    tool!("delete_components", "asm.component.delete", ComponentKeys, read_only: false, draft: false,
        "Delete components and every mate that uses them. Returns `deleted_mates`.",
        [{"keys": ["2"]}]),
    tool!("add_mate", "asm.mate.add", AddMate, read_only: false, draft: false,
        "Add a mate between component references from component_topology and solve. Fails without changing anything if the mate can't be satisfied, naming the mates it conflicts with. Lengths mm, angles radians.",
        [{"mate": {"type": "coincident", "a": {"component": ["1"], "entity": {"type": "face", "name": "2.end"}}, "b": {"component": ["2"], "entity": {"type": "face", "name": "2.start"}}}},
         {"mate": {"type": "distance", "a": {"component": [], "entity": {"type": "right_plane"}}, "b": {"component": ["2"], "entity": {"type": "right_plane"}}, "distance": 10}, "name": "Offset"}]),
    tool!("update_mate", "asm.mate.update", UpdateMate, read_only: false, draft: false,
        "Change a mate's definition, name or suppression by ID.",
        [{"id": 3, "name": "Seat"}, {"id": 3, "suppressed": true}]),
    tool!("delete_mates", "asm.mate.delete", ItemIds, read_only: false, draft: false,
        "Delete mates by ID.",
        [{"ids": [3]}]),
    tool!("move_component", "asm.move", MoveComponent, read_only: false, draft: false,
        "Move or rotate a floating component within its mates: by a delta, to a point, along or about a reference. With `collision` it stops before parts overlap.",
        [{"component": ["2"], "motion": {"mode": "delta", "translation": [10, 0, 0]}},
         {"component": ["2"], "motion": {"mode": "rotate", "angles": [0, 0, 0.5]}, "collision": {}}]),
    tool!("add_component_pattern", "asm.pattern.add", AddPattern, read_only: false, draft: false,
        "Pattern components: linear, circular, following a part's pattern feature, at sketch points or along a curve. Instances get keys like `2@p5.1`.",
        [{"pattern": {"type": "linear", "direction1": {"reference": {"component": [], "entity": {"type": "right_plane"}}, "spacing": 70, "count": 3}}, "seeds": ["2"]}]),
    tool!("mirror_components", "asm.mirror.add", AddMirror, read_only: false, draft: false,
        "Mirror components about a plane: reoriented copies, or opposite-hand part files written next to the assembly.",
        [{"plane": {"component": [], "entity": {"type": "right_plane"}}, "components": [{"component": "2"}]}]),
    tool!("add_explode_step", "asm.explode.add", AddExplodeStep, read_only: false, draft: false,
        "Add an explode step to the active configuration and show the exploded view. Explode steps move only the display, never mates.",
        [{"components": [["2"]], "motion": {"type": "translate", "direction": [0, 0, 1], "distance": 30}}]),
    tool!("add_assembly_pmi", "asm.pmi.add_annotation", crate::pmi::AddAnnotation, read_only: false, draft: false,
        "Add a 3D annotation to the assembly between component faces: a location dimension, datum, feature control frame, note, surface finish or weld symbol. Targets are {\"type\": \"component\", \"component\": [key], \"reference\": face}.",
        [{"annotation": {"type": "location", "from": {"type": "component", "component": ["1"], "reference": {"type": "face", "name": "2.start"}}, "to": {"type": "component", "component": ["2"], "reference": {"type": "face", "name": "2.end"}}, "tolerance": {"type": "symmetric", "value": 0.2}}, "view": 1}]),
    tool!("update_assembly_pmi", "asm.pmi.update_annotation", crate::pmi::UpdateAnnotation, read_only: false, draft: false,
        "Change an assembly annotation's content, view, position, visibility or flip.",
        [{"id": 5, "hidden": true}]),
    tool!("delete_assembly_pmi", "asm.pmi.delete", crate::pmi::DeletePmi, read_only: false, draft: false,
        "Delete assembly annotations by ID.",
        [{"ids": [5]}]),
    tool!("pair_tolerances", "asm.pair_tolerances", crate::asm::PairParams, read_only: true, draft: false,
        "Find pins and holes joined by concentric mates and propose matching ISO 286 fits: clearance H7/g6, transition H7/k6 or interference H7/p6.",
        [{}, {"fit": "interference"}]),
    tool!("apply_pair_tolerances", "asm.apply_pair_tolerances", crate::asm::PairParams, read_only: false, draft: false,
        "Write the proposed fits into the part files: each hole and pin gets a size dimension with its fit class (replacing an existing one). `mates` limits it to some concentric mates.",
        [{"fit": "clearance"}, {"fit": "transition", "mates": [3]}]),
    tool!("run_stackup", "asm.stackup.run", crate::asm::StackupParams, read_only: true, draft: false,
        "Tolerance stack-up: how the parts' tolerances (location and size dimensions, profiles and positions) and pin-in-hole clearances add up in a measurement between two component faces. Gives nominal, worst-case and RSS ranges and each contributor's sensitivity and share.",
        [{"id": 1}, {"study": {"from": {"component": ["1"], "entity": {"type": "face", "name": "2.start"}}, "to": {"component": ["2"], "entity": {"type": "face", "name": "2.end"}}}}]),
    tool!("save_stackup", "asm.stackup.save", crate::asm::SaveStackup, read_only: false, draft: false,
        "Save a stack-up study in the assembly (id 0 adds one), to run again as the design changes.",
        [{"study": {"id": 0, "name": "Gap", "from": {"component": ["1"], "entity": {"type": "face", "name": "2.start"}}, "to": {"component": ["2"], "entity": {"type": "face", "name": "2.end"}}, "direction": [0, 0, 1]}}]),
    tool!("delete_stackup", "asm.stackup.delete", crate::asm::StackupId, read_only: false, draft: false,
        "Delete a saved stack-up study.",
        [{"id": 1}]),
    tool!("interference", "asm.interference", Interference, read_only: true, draft: false,
        "Find components whose solids overlap, with each overlap's volume (mm³).",
        [{}, {"treat_coincidence": true}]),
    tool!("clearance", "asm.clearance", Clearance, read_only: true, draft: false,
        "List gaps between components smaller than `minimum` mm, smallest first.",
        [{"minimum": 50}]),
    tool!("defeature_assembly", "asm.defeature", Defeature, read_only: true, draft: false,
        "Write a simplified part of the assembly for sharing: each visible component replaced by the box or cylinder around it, where it sits.",
        [{"path": "envelope.ofp", "mode": "bounding_box"}]),
    tool!("bill_of_materials", "asm.bom", Bom, read_only: true, draft: false,
        "The bill of materials: top-level, parts-only or indented rows with quantities and part properties. `csv` also writes it to a file.",
        [{"type": "parts_only"}]),
    tool!("import_step_assembly", "asm.import_step", ImportStep, read_only: false, draft: false,
        "Read a STEP file with several parts into a new assembly: one .ofp per distinct part in `folder`, each instance placed and fixed where the file had it. Colours become appearances of the parts, and a colour over a whole instance a component appearance.",
        [{"path": "assembly.step"}]),
    tool!("new_drawing", "drawing.new", NewDrawing, read_only: false, draft: false,
        "Replace the open document with a drawing of one sheet (ISO: A3, first angle; ANSI: B, third angle); with `model`, start it with a standard 3 view and isometric of that file. Add views of saved parts or assemblies with add_drawing_view; export writes every sheet to PDF or DXF.",
        [{}, {"standard": "ansi"}, {"model": "part.ofp"}]),
    tool!("standard_views", "drawing.views.standard", StandardViews, read_only: false, draft: false,
        "Add a standard 3 view of a saved part or assembly to a sheet (front, top and side per the sheet's projection) and by default an isometric, laid out and scaled to fit. Returns the view IDs in `views`.",
        [{"sheet": 4, "model": "part.ofp"}, {"sheet": 4, "model": "part.ofp", "isometric": false, "scale": {"num": 1, "den": 2}}]),
    tool!("model_bodies", "drawing.model.bodies", ModelFaces, read_only: true, draft: false,
        "The bodies of a part file (ID, name, and for weldment members their profile and length), for views of chosen bodies (`model.bodies`).",
        [{"model": "part.ofp"}]),
    tool!("model_planar_faces", "drawing.model.faces", ModelFaces, read_only: true, draft: false,
        "Planar faces of a saved part or assembly (component path, stable face ref, outward normal, area; largest first), for relative-to-model view orientations.",
        [{"model": "part.ofp"}]),
    tool!("update_drawing", "drawing.update", Empty, read_only: false, draft: false,
        "Mark every view as up to date with its model. Views always draw the saved model; render_sheet reports `stale` views whose model changed since the last update or save.",
        [{}]),
    tool!("drawing_info", "drawing.info", Empty, read_only: true, draft: false,
        "The open drawing: standard, drawing properties, and each sheet's ID, size, scale, projection and format with its views (IDs, kinds, parents, model files, positions) and annotations.",
        [{}]),
    tool!("render_sheet", "drawing.render", RenderSheet, read_only: true, draft: false,
        "Draw a sheet. Returns each view's sheet box, scale, paper axes and error; without `summary` also the display list: lines, arcs, polylines, fills and text in sheet mm, each naming its view and the model edge it shows.",
        [{"sheet": 1, "summary": true}]),
    tool!("add_sheet", "drawing.sheet.add", AddSheet, read_only: false, draft: false,
        "Add a sheet after the last one; omitted fields copy the last sheet. Returns its ID as `id`.",
        [{}, {"size": {"type": "a2"}, "scale": {"num": 1, "den": 2}}]),
    tool!("update_sheet", "drawing.sheet.update", UpdateSheet, read_only: false, draft: false,
        "Rename, resize, rescale or reorder a sheet, change its projection or format, or pick the view whose model fills the title block.",
        [{"id": 1, "scale": {"num": 1, "den": 2}}, {"id": 1, "name": "Plate", "properties_view": 2}]),
    tool!("delete_sheets", "drawing.sheet.delete", ItemIds, read_only: false, draft: false,
        "Delete sheets with everything on them. A drawing keeps at least one sheet.",
        [{"ids": [4]}]),
    tool!("add_drawing_view", "drawing.view.add", AddView, read_only: false, draft: false,
        "Add a view to a sheet: a model view of an .ofp or .ofa file in a named or custom orientation (model Y is up; front looks along -Z), or a view projected or folded from another view. `origin` is where the model origin lands on the sheet, mm. Returns its ID as `id`.",
        [{"sheet": 1, "view": {"type": "model", "model": {"path": "part.ofp"}, "orientation": {"type": "isometric"}}, "origin": [300, 200]},
         {"sheet": 1, "view": {"type": "projected", "parent": 2, "placement": "above"}, "origin": [150, 250]}]),
    tool!("update_drawing_view", "drawing.view.update", UpdateView, read_only: false, draft: false,
        "Move, rescale, rename or restyle a view, hide model edges or components in it, break it (gaps closed up, dimensions keep true lengths), crop it, add broken-out sections, set section hatching, or replace what it shows.",
        [{"id": 2, "origin": [120, 160]}, {"id": 3, "display": "hidden_visible"},
         {"id": 2, "breaks": [{"vertical": true, "from": 20, "to": 40}], "break_style": "zig_zag"},
         {"id": 2, "crop": {"type": "circle", "center": [30, 20], "radius": 15}},
         {"id": 2, "broken_out": [{"profile": {"type": "circle", "center": [30, 20], "radius": 8}, "depth": 3}]}]),
    tool!("delete_drawing_views", "drawing.view.delete", ItemIds, read_only: false, draft: false,
        "Delete views and every view projected or folded from them. Returns all deleted IDs as `deleted`.",
        [{"ids": [3]}]),
    tool!("add_annotation", "drawing.annotation.add", AddAnnotation, read_only: false, draft: false,
        "Add an annotation to a sheet: note, dimension (linear, angular, radius, diameter, arc length, chamfer, ordinate, baseline, chain, angular running or an imported model dimension), balloon, hole callout, center mark, centerline, surface finish, datum feature or target, geometric tolerance, weld symbol, area hatch, revision cloud or symbol, or a table (BOM, hole, revision, general, ISO 2768 general tolerance). With `view` its positions are relative to that view and it moves with it. Text may hold ⌀ ⌴ ⌵ ↧ ± ° and fields such as $PRP:\"PartNo\". Returns its ID as `id`.",
        [{"sheet": 1, "annotation": {"type": "note", "at": [40, 60], "text": "BREAK ALL EDGES 0.5"}},
         {"sheet": 1, "view": 3, "annotation": {"type": "dimension", "dim": "model", "view": 3, "key": "f2.end1.depth", "at": [0, 15], "tolerance": {"type": "symmetric", "value": 0.1}}},
         {"sheet": 1, "annotation": {"type": "gtol", "at": [250, 220], "rows": [{"characteristic": "flatness", "tolerance": "0.05"}]}},
         {"sheet": 1, "annotation": {"type": "table", "table": "general_tolerance", "class": "m", "at": [20, 120]}}]),
    tool!("update_annotation", "drawing.annotation.update", UpdateAnnotation, read_only: false, draft: false,
        "Replace an annotation's content, attach it to a view (it then moves with the view) or to the sheet (null) keeping where it is drawn, or change its layer.",
        [{"id": 5, "annotation": {"type": "note", "at": [100, 250], "text": "SEE DETAIL A"}}, {"id": 5, "view": 2}]),
    tool!("move_annotations", "drawing.annotation.move", MoveAnnotations, read_only: false, draft: false,
        "Move annotations by an offset in sheet mm; points on model geometry stay attached.",
        [{"ids": [5, 8], "by": [10, -5]}]),
    tool!("insert_model_items", "drawing.model_items", ModelItemsParams, read_only: false, draft: false,
        "Import model items into part views: dimensions marked for drawing (each once, in the view showing it truest; driving), Hole Wizard callouts, cosmetic thread callouts and optionally centerlines and center marks. Returns the new annotation IDs in `added`.",
        [{"sheet": 1}, {"sheet": 1, "views": [2], "items": {"dimensions": true, "hole_callouts": false, "threads": false, "axes": true}}]),
    tool!("drive_dimension", "drawing.dimension.drive", DriveDimension, read_only: false, draft: false,
        "Change an imported model dimension on the drawing (mm or degrees): the part is edited, rebuilt and saved, and every view of it updates. Fails, changing nothing, when the part would not rebuild. Undo it in the part.",
        [{"id": 8, "value": 7.5}]),
    tool!("auto_balloons", "drawing.balloons.auto", AutoBalloons, read_only: false, draft: false,
        "Balloon the components of an assembly view with their BOM item numbers, laid out around the view (square, circular, top, bottom, left or right). Returns the new IDs in `added`.",
        [{"sheet": 4, "view": 6}, {"sheet": 4, "view": 6, "layout": "circular", "ignore_multiple": false}]),
    tool!("table_csv", "drawing.table.csv", TableCsv, read_only: true, draft: false,
        "The cells of a table annotation (BOM, hole, revision, general, tolerance) as CSV, returned as `csv` or written to `path`.",
        [{"id": 7}]),
    tool!("set_drafting_standard", "drawing.standard.set", SetStandard, read_only: false, draft: false,
        "Set the drawing's drafting standard (ISO or ANSI base with overrides: text and arrow sizes, line weights, precision, zeros, decimal comma, dual units, extension lines), or load it from an .ofstd file; `save` writes it to an .ofstd file for other drawings.",
        [{"standard": {"base": "ansi"}}, {"standard": {"base": "iso", "overrides": {"text_height": 5, "precision": 2}}}]),
    tool!("export_drawing", "drawing.export", ExportDrawing, read_only: false, draft: false,
        "Write chosen sheets (default: all) to a vector PDF (embedded font, true paper size, layers; optional black and white) or a DXF (R12 or 2018; one file for all sheets side by side, or one per sheet) at true scale with layers. Returns the files in `paths`.",
        [{"path": "drawing.pdf", "sheets": [1], "monochrome": true}, {"path": "drawing.dxf", "per_sheet": true, "dxf_version": "r12"}]),
    tool!("delete_annotations", "drawing.annotation.delete", ItemIds, read_only: false, draft: false,
        "Delete notes and other annotations by ID.",
        [{"ids": [5]}]),
    tool!("set_drawing_properties", "drawing.properties.set", DrawingProperties, read_only: false, draft: false,
        "Set drawing properties shown by $PRPSHEET title block fields (DrawnBy, CheckedBy, Revision, Company, Tolerance, Date); null removes one.",
        [{"properties": {"DrawnBy": "AK", "Revision": "B"}}]),
];

/// Inline `{"$ref", "properties"}` pairs (serde's internally tagged newtype
/// variants), close every object and drop annotations models do not need.
fn normalize(value: &mut Value, defs: &Map<String, Value>) {
    match value {
        Value::Object(o) => {
            if o.contains_key("properties")
                && let Some(Value::String(r)) = o.get("$ref").cloned()
            {
                o.remove("$ref");
                let def = &defs[r.trim_start_matches("#/$defs/")];
                for (key, extra) in def.as_object().unwrap() {
                    match (key.as_str(), o.get_mut(key)) {
                        ("properties", Some(Value::Object(props))) => {
                            props.extend(extra.as_object().unwrap().clone());
                        }
                        ("required", Some(Value::Array(req))) => {
                            req.extend(extra.as_array().unwrap().iter().cloned());
                        }
                        (_, None) => {
                            o.insert(key.clone(), extra.clone());
                        }
                        _ => {}
                    }
                }
            }
            // A tagged variant wrapping another tagged union (`type: plane`
            // with `mode: offset`): every inner branch gets the outer fields.
            let required = o_required(o);
            if let (Some(Value::Object(outer)), Some(Value::Array(branches))) =
                (o.get("properties").cloned(), o.get_mut("oneOf"))
            {
                for branch in branches.iter_mut() {
                    if let Value::Object(b) = branch {
                        let props = b.entry("properties").or_insert_with(|| json!({}));
                        props.as_object_mut().unwrap().extend(outer.clone());
                        let req = b.entry("required").or_insert_with(|| json!([]));
                        let req = req.as_array_mut().unwrap();
                        for r in required.iter().rev() {
                            req.insert(0, r.clone());
                        }
                    }
                }
                for k in ["properties", "required", "additionalProperties", "type"] {
                    o.remove(k);
                }
            }
            o.remove("format");
            o.remove("$schema");
            o.remove("title");
            // Unsigned IDs: non-negativity is implied and costs tokens everywhere.
            if o.get("type") == Some(&json!("integer")) && o.get("minimum") == Some(&json!(0)) {
                o.remove("minimum");
            }
            // A tag's `const` already fixes its type.
            if o.contains_key("const") {
                o.remove("type");
            }
            let open = [
                "oneOf",
                "anyOf",
                "allOf",
                "$ref",
                "additionalProperties",
                "patternProperties",
            ];
            if o.get("type") == Some(&json!("object")) && !open.iter().any(|k| o.contains_key(*k)) {
                o.entry("properties").or_insert_with(|| json!({}));
            }
            if o.contains_key("properties") && !o.contains_key("additionalProperties") {
                o.insert("additionalProperties".into(), false.into());
            }
            for (k, v) in o.iter_mut() {
                match (k.as_str(), v) {
                    // Maps from names to schemas: the names are parameters
                    // (`title`, `format`, `properties`), not keywords.
                    ("properties" | "patternProperties" | "$defs", Value::Object(m)) => {
                        m.values_mut().for_each(|s| normalize(s, defs));
                    }
                    (_, v) => normalize(v, defs),
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|v| normalize(v, defs)),
        _ => {}
    }
}

fn o_required(o: &Map<String, Value>) -> Vec<Value> {
    o.get("required")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// Drop `$defs` no longer referenced after inlining.
fn prune(schema: &mut Value) {
    let Some(Value::Object(defs)) = schema.get("$defs").cloned() else {
        return;
    };
    let mut used = std::collections::BTreeSet::new();
    let mut stack: Vec<String> = Vec::new();
    let scan = |v: &Value, stack: &mut Vec<String>| {
        let text = v.to_string();
        for part in text.split("\"#/$defs/").skip(1) {
            stack.push(part.split('"').next().unwrap().to_owned());
        }
    };
    let mut root = schema.clone();
    root.as_object_mut().unwrap().remove("$defs");
    scan(&root, &mut stack);
    while let Some(name) = stack.pop() {
        if used.insert(name.clone()) {
            scan(&defs[&name], &mut stack);
        }
    }
    let kept: Map<String, Value> = defs.into_iter().filter(|(k, _)| used.contains(k)).collect();
    let o = schema.as_object_mut().unwrap();
    if kept.is_empty() {
        o.remove("$defs");
    } else {
        o.insert("$defs".into(), Value::Object(kept));
    }
}

fn input_schema(tool: &Tool) -> Value {
    let mut generator = SchemaGenerator::new(SchemaSettings::draft2020_12());
    let mut schema = (tool.schema)(&mut generator).to_value();
    // A tool's arguments are a top-level object: resolve the root reference.
    let mut defs: Map<String, Value> = generator.take_definitions(true).into_iter().collect();
    if let Some(Value::String(r)) = schema.get("$ref").cloned() {
        schema = defs[r.trim_start_matches("#/$defs/")].clone();
    }
    // Inline inside definitions first, so later merges copy finished objects.
    let snapshot = defs.clone();
    for def in defs.values_mut() {
        normalize(def, &snapshot);
    }
    normalize(&mut schema, &defs);
    let o = schema.as_object_mut().unwrap();
    // Every tool accepts `detail`; the envelope strips it before the core call.
    o.entry("properties")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .unwrap()
        .insert(
            "detail".into(),
            json!({
                "description": "`full` returns the untrimmed result; the default `summary` omits bulky snapshot fields.",
                "enum": ["summary", "full"],
                "default": "summary",
            }),
        );
    o.insert("examples".into(), Value::Array((tool.examples)()));
    if !defs.is_empty() {
        o.insert("$defs".into(), Value::Object(defs));
    }
    prune(&mut schema);
    schema
}

/// The catalog with generated schemas, built once.
pub fn catalog() -> &'static [Entry] {
    static CATALOG: OnceLock<Vec<Entry>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        TOOLS
            .iter()
            .map(|tool| {
                let schema = input_schema(tool);
                let validator = jsonschema::draft202012::new(&schema)
                    .unwrap_or_else(|e| panic!("{} schema: {e}", tool.name));
                Entry {
                    tool,
                    schema,
                    validator,
                }
            })
            .collect()
    })
}

pub fn by_name(name: &str) -> Option<&'static Entry> {
    catalog().iter().find(|e| e.tool.name == name)
}

pub fn by_method(method: &str) -> Option<&'static Entry> {
    catalog().iter().find(|e| e.tool.method == method)
}

impl Entry {
    /// Check arguments against the schema. Errors name the JSON path, so a
    /// misspelled field fails instead of being ignored.
    pub fn validate(&self, args: &Value) -> Result<(), RpcError> {
        if self.validator.is_valid(args) {
            return Ok(());
        }
        let defs = self.schema.get("$defs").cloned().unwrap_or(json!({}));
        let mut errors = Vec::new();
        explain(&self.schema, &defs, args, "", &mut errors);
        errors.truncate(3);
        let Some(first) = errors.first() else {
            return Ok(());
        };
        let text: Vec<String> = errors
            .iter()
            .map(|p| format!("{}: {}", p.path, p.message))
            .collect();
        let mut e = RpcError::coded(
            ErrorCode::InvalidArgs,
            format!("invalid {} arguments: {}", self.tool.name, text.join("; ")),
        );
        if let Some(data) = &mut e.data {
            data.path = Some(first.path.clone());
            data.allowed = first.allowed.clone();
        }
        Err(e)
    }

    #[cfg(test)]
    pub fn examples(&self) -> Vec<Value> {
        (self.tool.examples)()
    }
}

/// The tag field and branch of a tagged union that an instance selects.
fn branch<'a>(
    branches: &'a [Value],
    instance: &Value,
) -> Option<(String, Result<&'a Value, Vec<String>>)> {
    let tag = branches.iter().find_map(|b| {
        b["properties"]
            .as_object()?
            .iter()
            .find(|(_, p)| p.get("const").is_some())
            .map(|(k, _)| k.clone())
    })?;
    // A branch may itself be a union whose branches share the outer tag.
    fn consts<'v>(b: &'v Value, tag: &str) -> Vec<&'v Value> {
        match b.get("oneOf").and_then(Value::as_array) {
            Some(inner) => inner.iter().flat_map(|i| consts(i, tag)).collect(),
            None => b["properties"][tag].get("const").into_iter().collect(),
        }
    }
    let found = branches
        .iter()
        .find(|b| consts(b, &tag).contains(&&instance[&tag]));
    let mut names: Vec<String> = branches
        .iter()
        .flat_map(|b| consts(b, &tag))
        .filter_map(|c| c.as_str().map(str::to_owned))
        .collect();
    names.dedup();
    Some((tag, found.ok_or(names)))
}

/// Validation messages with the JSON path of each problem. Tagged unions are
/// explained through the branch the instance's tag selects, so a typo inside
/// a feature names the field instead of "no oneOf branch matched".
/// One argument problem: where it is, what is wrong, and what is allowed there.
pub struct Problem {
    pub path: String,
    pub message: String,
    pub allowed: Option<Vec<String>>,
}

fn explain(node: &Value, defs: &Value, instance: &Value, path: &str, out: &mut Vec<Problem>) {
    let resolve = |n: &Value| match n.get("$ref").and_then(Value::as_str) {
        Some(r) => defs[r.trim_start_matches("#/$defs/")].clone(),
        None => n.clone(),
    };
    let node = resolve(node);
    let at = if path.is_empty() { "/" } else { path };
    if let Some(Value::Array(branches)) = node.get("oneOf")
        && instance.is_object()
        && let Some((tag, chosen)) = branch(branches, instance)
    {
        match chosen {
            Ok(b) => explain(b, defs, instance, path, out),
            Err(consts) => out.push(Problem {
                path: format!("{path}/{tag}"),
                message: format!(
                    "{} is not one of: {}",
                    instance
                        .get(&tag)
                        .map_or("missing".into(), Value::to_string),
                    consts.join(", ")
                ),
                allowed: Some(consts),
            }),
        }
        return;
    }
    // Check this level, then descend into fields so nested unions are explained.
    let mut local = node.clone();
    if let Value::Object(o) = &mut local {
        o.insert("$defs".into(), defs.clone());
        for key in ["properties", "items"] {
            if let Some(v) = o.get_mut(key) {
                *v = if key == "items" { json!({}) } else { strip(v) };
            }
        }
    }
    if let Ok(v) = jsonschema::draft202012::new(&local) {
        for e in v.iter_errors(instance) {
            let allowed = match e.kind() {
                jsonschema::error::ValidationErrorKind::Enum { options } => {
                    options.as_array().map(|o| {
                        o.iter()
                            .map(|v| v.as_str().map_or(v.to_string(), str::to_owned))
                            .collect()
                    })
                }
                _ => None,
            };
            let inner = e.instance_path().to_string();
            out.push(Problem {
                path: if inner.is_empty() {
                    at.to_owned()
                } else {
                    format!("{path}{inner}")
                },
                message: e.to_string(),
                allowed,
            });
        }
    }
    match instance {
        Value::Object(fields) => {
            for (key, value) in fields {
                if let Some(child) = node.get("properties").and_then(|p| p.get(key)) {
                    explain(child, defs, value, &format!("{path}/{key}"), out);
                }
            }
        }
        Value::Array(items) => {
            if let Some(child) = node.get("items") {
                for (i, value) in items.iter().enumerate() {
                    explain(child, defs, value, &format!("{path}/{i}"), out);
                }
            }
        }
        _ => {}
    }
}

/// Field schemas reduced to "anything", so a level is checked on its own.
fn strip(properties: &Value) -> Value {
    match properties.as_object() {
        Some(p) => Value::Object(p.keys().map(|k| (k.clone(), json!({}))).collect()),
        None => json!({}),
    }
}

/// The result envelope's schema, shared by every tool.
pub fn output_schema() -> &'static Value {
    static SCHEMA: OnceLock<Value> = OnceLock::new();
    SCHEMA.get_or_init(|| {
        let mut generator = SchemaGenerator::new(SchemaSettings::draft2020_12());
        let mut schema = generator.subschema_for::<envelope::Envelope>().to_value();
        let mut defs: Map<String, Value> = generator.take_definitions(true).into_iter().collect();
        if let Some(Value::String(r)) = schema.get("$ref").cloned() {
            schema = defs[r.trim_start_matches("#/$defs/")].clone();
        }
        let snapshot = defs.clone();
        for def in defs.values_mut() {
            normalize(def, &snapshot);
        }
        normalize(&mut schema, &defs);
        schema
            .as_object_mut()
            .unwrap()
            .insert("$defs".into(), Value::Object(defs));
        prune(&mut schema);
        schema
    })
}

/// Tool list for MCP `tools/list`.
pub fn mcp_tools() -> Value {
    json!({ "tools": catalog().iter().map(|e| json!({
        "name": e.tool.name,
        "description": e.tool.description,
        "inputSchema": e.schema,
        "outputSchema": output_schema(),
    })).collect::<Vec<_>>() })
}

/// The draft tools for the built-in assistant (`assistant.tools`).
pub fn assistant_catalog() -> Value {
    json!({ "tools": catalog().iter().filter(|e| e.tool.draft).map(|e| json!({
        "name": e.tool.name,
        "method": e.tool.method,
        "description": e.tool.description,
        "parameters": e.schema,
        "read_only": e.tool.read_only,
    })).collect::<Vec<_>>() })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::session::Session;

    /// The part every example runs on, each in a fresh copy:
    /// 1 Sketch1 (60 × 40 rectangle), 2 Boss-Extrude1 (5 mm, body
    /// [`EXAMPLE_BODY`]), 3 Sketch3 (circle 2 with center 1 at (30, 20),
    /// standalone point 3, diameter dimension 4), 4 Sketch4 (10 × 10 rectangle
    /// at x = 70, left line 8), and configurations 1 Default and 2 Long.
    pub(crate) fn example_part() -> Session {
        let mut s = Session::new();
        let mut ok = |method: &str, params: Value| {
            s.handle(method, params)
                .unwrap_or_else(|e| panic!("{method}: {}", e.message))
        };
        let edit = |id: u32, op: Value| json!({ "id": id, "op": op });
        ok("sketch.new", json!({ "plane": { "type": "front_plane" } }));
        let rect = json!({ "op": "rectangle", "a": [0, 0], "b": [60, 40] });
        ok("sketch.edit", edit(1, rect));
        for op in [
            json!({ "op": "constraint", "constraint": { "type": "coincident", "a": 1, "b": 0 } }),
            json!({ "op": "dimension", "constraint": { "type": "length", "line": 5, "value": 0 } }),
            json!({ "op": "dimension", "constraint": { "type": "length", "line": 6, "value": 0 } }),
        ] {
            ok("sketch.edit", edit(1, op));
        }
        ok("sketch.close", json!({}));
        let boss =
            json!({ "type": "extrude", "sketch": 1, "end1": { "type": "blind", "depth": 5 } });
        ok("feature.add", json!({ "feature": boss }));
        ok("sketch.new", json!({ "plane": { "type": "front_plane" } }));
        for op in [
            json!({ "op": "add_circle", "center": { "at": [30, 20] }, "radius": 5 }),
            json!({ "op": "add_point", "at": [10, 10] }),
            json!({ "op": "dimension", "constraint": { "type": "diameter", "curve": 2, "value": 0 } }),
        ] {
            ok("sketch.edit", edit(3, op));
        }
        ok("sketch.close", json!({}));
        ok("sketch.new", json!({ "plane": { "type": "front_plane" } }));
        ok(
            "sketch.edit",
            edit(4, json!({ "op": "rectangle", "a": [70, 0], "b": [80, 10] })),
        );
        ok("sketch.close", json!({}));
        ok("configuration.create", json!({ "name": "Long" }));
        let long = json!({ "id": 2, "name": "Long", "parameters": { "f2.end1.depth": 10 } });
        ok("configuration.update", json!({ "configuration": long }));
        ok("configuration.activate", json!({ "id": 1 }));
        s
    }

    /// The assembly assembly examples run on: the example part saved as
    /// `part.ofp`, inserted fixed (key 1) and again 20 mm above (key 2), with
    /// mate 3 seating the second's bottom face on the first's top face.
    pub(crate) fn example_assembly(dir: &std::path::Path) -> Session {
        let mut s = example_part();
        let part = dir.join("part.ofp");
        s.handle("doc.save", json!({ "path": part })).unwrap();
        s.handle("export", json!({ "path": dir.join("assembly.step") }))
            .unwrap();
        let mut ok = |method: &str, params: Value| {
            s.handle(method, params)
                .unwrap_or_else(|e| panic!("{method}: {}", e.message))
        };
        ok("asm.new", json!({}));
        ok("asm.insert", json!({ "path": part }));
        let up = json!({ "translation": [0, 0, 20], "rotation": [0, 0, 0, 1] });
        ok("asm.insert", json!({ "path": part, "transform": up }));
        let face =
            |c: &str, n: &str| json!({ "component": [c], "entity": { "type": "face", "name": n } });
        let seat =
            json!({ "type": "coincident", "a": face("1", "2.end"), "b": face("2", "2.start") });
        ok("asm.mate.add", json!({ "mate": seat }));
        s
    }

    /// The drawing drawing examples run on, saved as `drawing.ofd` next to
    /// the example part (`part.ofp`) and assembly (`assembly.ofa`): sheet 1
    /// with front view 2 at (150, 180) and view 3 projected to its right,
    /// sheet 4 with isometric assembly view 6 and its BOM table 7, note 5 on
    /// sheet 1 with a leader to view 2, and the part's imported extrusion
    /// depth (dimension 8) in view 3.
    pub(crate) fn example_drawing(dir: &std::path::Path) -> Session {
        let mut s = example_assembly(dir);
        let part = dir.join("part.ofp");
        s.handle("doc.save", json!({ "path": dir.join("assembly.ofa") }))
            .unwrap();
        let mut ok = |method: &str, params: Value| {
            s.handle(method, params)
                .unwrap_or_else(|e| panic!("{method}: {}", e.message))
        };
        ok("drawing.new", json!({}));
        let front = json!({ "type": "model", "model": { "path": part }, "orientation": { "type": "front" } });
        ok(
            "drawing.view.add",
            json!({ "sheet": 1, "view": front, "origin": [150, 180] }),
        );
        let right = json!({ "type": "projected", "parent": 2, "placement": "right" });
        ok(
            "drawing.view.add",
            json!({ "sheet": 1, "view": right, "origin": [260, 180] }),
        );
        ok("drawing.sheet.add", json!({}));
        let leader = json!({ "type": "model", "target": { "view": 2, "entity": { "component": [], "entity": { "type": "front_plane" } } }, "at": [30, 20] });
        let note = json!({ "type": "note", "at": [100, 250], "text": "$PRP:\"PartNo\"", "leader": leader });
        ok(
            "drawing.annotation.add",
            json!({ "sheet": 1, "annotation": note }),
        );
        let asm = json!({ "type": "model", "model": { "path": dir.join("assembly.ofa") }, "orientation": { "type": "isometric" } });
        ok(
            "drawing.view.add",
            json!({ "sheet": 4, "view": asm, "origin": [200, 150] }),
        );
        let bom = json!({ "type": "table", "table": "bom", "view": 6, "at": [20, 280] });
        ok(
            "drawing.annotation.add",
            json!({ "sheet": 4, "annotation": bom }),
        );
        let depth = json!({ "type": "dimension", "dim": "model", "view": 3, "key": "f2.end1.depth", "at": [0, 15] });
        ok(
            "drawing.annotation.add",
            json!({ "sheet": 1, "view": 3, "annotation": depth }),
        );
        ok("doc.save", json!({ "path": dir.join("drawing.ofd") }));
        s
    }

    /// The fixture a catalog example runs on.
    pub(crate) fn example_for(method: &str, dir: &std::path::Path) -> Session {
        if method == "publish.template.read" {
            // The template examples read.
            let t = of_drawing::publish::builtin(of_drawing::publish::BUILTIN[0]).unwrap();
            let text = of_drawing::publish::write_template(&t).unwrap();
            std::fs::write(dir.join("template.oft3d"), text).unwrap();
            return example_part();
        }
        if method == "appearance.texture.add" {
            let png = of_model::png::encode(2, 1, 3, &[255, 0, 0, 0, 0, 255]);
            std::fs::write(dir.join("logo.png"), png).unwrap();
            return example_part();
        }
        if method == "appearance.clear" || method.starts_with("appearance.decal.") {
            let mut s = example_part();
            s.handle(
                "appearance.assign",
                json!({ "targets": [{ "type": "part" }], "library": "Chrome" }),
            )
            .unwrap();
            if method != "appearance.decal.add" {
                s.handle(
                    "appearance.decal.add",
                    json!({ "image": { "type": "builtin", "name": "checker" }, "faces": [{ "type": "face", "name": "2.end" }] }),
                )
                .unwrap();
            }
            return s;
        }
        if matches!(method, "asm.pmi.update_annotation" | "asm.pmi.delete") {
            let mut s = example_assembly(dir);
            s.handle(
                "asm.pmi.add_annotation",
                json!({ "annotation": { "type": "note", "text": "Example" } }),
            )
            .unwrap();
            s
        } else if matches!(method, "asm.stackup.run" | "asm.stackup.delete") {
            let mut s = example_assembly(dir);
            let face = |c: &str, n: &str| json!({ "component": [c], "entity": { "type": "face", "name": n } });
            s.handle(
                "asm.stackup.save",
                json!({ "study": { "from": face("1", "2.start"), "to": face("2", "2.end") } }),
            )
            .unwrap();
            s
        } else if method.starts_with("asm.") && method != "asm.new" {
            example_assembly(dir)
        } else if method.starts_with("drawing.") && method != "drawing.new" {
            example_drawing(dir)
        } else if method.starts_with("sensor.") && method != "sensor.add" {
            let mut s = example_part();
            s.handle(
                "sensor.add",
                json!({ "sensor": { "type": "mass_property", "quantity": "mass" } }),
            )
            .unwrap();
            s
        } else if matches!(
            method,
            "display.view3d.update" | "display.view3d.delete" | "display.view3d.reorder"
        ) {
            let mut s = example_part();
            s.handle("display.view3d.add", json!({ "pose": {"position": [150, -150, 150], "target": [0, 0, 0], "up": [0, 0, 1], "height": 120} })).unwrap();
            s
        } else if method == "display.component_style.set" {
            example_assembly(dir)
        } else if let Some(kind) = [
            "display.camera.",
            "display.named_view.",
            "display.snapshot.",
            "display.walk.",
        ]
        .into_iter()
        .find(|k| method.starts_with(k) && !method.ends_with(".add"))
        {
            let mut s = example_part();
            let pose = json!({ "position": [0, 0, 200], "target": [0, 0, 0], "up": [0, 1, 0] });
            let params = match kind {
                "display.named_view." => json!({ "name": "Saved", "pose": pose }),
                "display.walk." => {
                    json!({ "keys": [{ "time": 0, "pose": pose }, { "time": 1, "pose": pose }] })
                }
                _ => json!({ "pose": pose }),
            };
            s.handle(&format!("{kind}add"), params).unwrap();
            s
        } else if method == "pmi.update_view" {
            let mut s = example_part();
            s.handle(
                "pmi.add_view",
                json!({ "name": "Section A", "normal": [0, 0, 1], "up": [0, 1, 0] }),
            )
            .unwrap();
            s
        } else if method == "pmi.update_annotation" || method == "pmi.delete" {
            let mut s = example_part();
            s.handle(
                "pmi.add_annotation",
                json!({ "annotation": { "type": "note", "text": "Example" } }),
            )
            .unwrap();
            s
        } else if method == "doc.compare" {
            let mut s = example_part();
            s.handle("doc.save", json!({ "path": dir.join("other.ofp") }))
                .unwrap();
            s
        } else if method == "bodies.save" || method == "part.mirror" {
            // Derived parts link to the saved part.
            let mut s = example_part();
            s.handle("doc.save", json!({ "path": dir.join("source.ofp") }))
                .unwrap();
            s
        } else {
            example_part()
        }
    }

    #[test]
    fn example_drawing_matches_its_description() {
        let dir =
            std::env::temp_dir().join(format!("openforge-drawing-example-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut s = example_drawing(&dir);
        let info = s.handle("drawing.info", json!({})).unwrap();
        let sheets = info["drawing"]["sheets"].as_array().unwrap();
        assert_eq!(sheets.len(), 2);
        assert_eq!(sheets[1]["id"], 4);
        assert_eq!(sheets[0]["views"][1]["id"], 3);
        assert_eq!(sheets[0]["annotations"][0]["id"], 5);
        assert_eq!(sheets[0]["annotations"][1]["id"], 8);
        assert_eq!(sheets[1]["views"][0]["id"], 6);
        assert_eq!(sheets[1]["annotations"][0]["id"], 7);
        // Saved model paths are relative to the drawing.
        assert_eq!(sheets[0]["views"][0]["kind"]["model"]["path"], "part.ofp");
        let r = s
            .handle("drawing.render", json!({ "sheet": 1, "summary": true }))
            .unwrap();
        for v in r["views"].as_array().unwrap() {
            assert!(v.get("error").is_none(), "{v}");
        }
        assert!(r.get("dangling").is_none(), "{r}");
        let r = s.handle("drawing.render", json!({ "sheet": 4 })).unwrap();
        assert!(r["views"][0].get("error").is_none(), "{}", r["views"]);
        assert!(r.get("dangling").is_none(), "{}", r["dangling"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn example_assembly_matches_its_description() {
        let dir =
            std::env::temp_dir().join(format!("openforge-asm-example-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut s = example_assembly(&dir);
        let info = s.handle("asm.info", json!({})).unwrap();
        assert_eq!(info["mates"][0]["id"], 3);
        assert_eq!(info["components"][1]["key"], json!(["2"]));
        assert!(info["diagnostics"]["solved"].as_bool().unwrap());
        std::fs::remove_dir_all(&dir).ok();
    }

    fn errors(s: &mut Session) -> Vec<(u64, String)> {
        if s.drawing().is_some() {
            return Vec::new();
        }
        let info = s.handle("doc.info", json!({})).unwrap();
        info["features"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|f| !f["error"].is_null())
            .map(|f| (f["id"].as_u64().unwrap(), f["error"].to_string()))
            .collect()
    }

    #[test]
    fn example_part_matches_its_description() {
        let mut s = example_part();
        assert!(errors(&mut s).is_empty());
        let info = s.handle("doc.info", json!({})).unwrap();
        assert_eq!(info["bodies"][0]["id"], EXAMPLE_BODY, "{}", info["bodies"]);
        let sketch = s.handle("sketch.get", json!({ "id": 4 })).unwrap();
        let left = sketch["curves"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"] == 8)
            .unwrap();
        assert_eq!(left["samples"][0][0], 70.0);
    }

    #[test]
    fn every_example_validates_and_replays_on_the_core() {
        let dir = std::env::temp_dir().join(format!("openforge-examples-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut replayed = 0;
        for entry in catalog() {
            let examples = entry.examples();
            assert!(!examples.is_empty(), "{} has no example", entry.tool.name);
            for mut example in examples {
                entry
                    .validate(&example)
                    .unwrap_or_else(|e| panic!("{}: {example}: {}", entry.tool.name, e.message));
                // File examples name a file; replay them in a scratch directory.
                if let Some(path) = example.get_mut("path") {
                    *path = json!(dir.join(path.as_str().unwrap()));
                }
                if let Some(folder) = example.get_mut("folder") {
                    *folder = json!(dir.join("hardware"));
                }
                if let Some(model) = example.get_mut("model").filter(|m| m.is_string()) {
                    *model = json!(dir.join(model.as_str().unwrap()));
                }
                let method = entry.tool.method;
                if method == "drawing.new" {
                    // Drawings are made from the example part.
                    example_part()
                        .handle("doc.save", json!({ "path": dir.join("part.ofp") }))
                        .unwrap();
                }
                let mut s = example_for(method, &dir);
                let volume = |s: &mut Session| {
                    if s.drawing().is_some() {
                        return 0.0;
                    }
                    s.handle("mass_properties", json!({})).unwrap()["volume"]
                        .as_f64()
                        .unwrap()
                };
                let before = volume(&mut s);
                // Reading a file needs one written first.
                match entry.tool.method {
                    "import" => drop(s.handle("export", example.clone()).unwrap()),
                    "doc.open" => drop(s.handle("doc.save", example.clone()).unwrap()),
                    // The assembly fixture already wrote part.ofp and assembly.step.
                    _ => {}
                }
                let result = s.handle(entry.tool.method, example.clone());
                let result = result
                    .unwrap_or_else(|e| panic!("{}: {example}: {}", entry.tool.name, e.message));
                let errors = errors(&mut s);
                assert!(
                    errors.is_empty(),
                    "{}: {example}: {errors:?}",
                    entry.tool.name
                );
                assert!(result.is_object(), "{}", entry.tool.name);
                // Material-removing examples must remove material (a cut in the
                // wrong direction succeeds silently; see docs/mcp-baseline.md).
                let feature = &example["feature"];
                if feature["cut"] == true || feature["type"] == "hole" || feature["type"] == "shell"
                {
                    assert!(
                        volume(&mut s) < before - 1.0,
                        "{}: {example} removed nothing",
                        entry.tool.name
                    );
                }
                replayed += 1;
            }
        }
        std::fs::remove_dir_all(&dir).ok();
        assert!(replayed > 50, "{replayed}");
    }

    fn walk<'a>(value: &'a Value, path: String, out: &mut Vec<(String, &'a Value)>) {
        match value {
            Value::Object(o) => {
                out.push((path.clone(), value));
                for (k, v) in o {
                    match (k.as_str(), v) {
                        ("examples" | "default", _) => {}
                        // Names to schemas: walk the schemas, not the map.
                        ("properties" | "patternProperties" | "$defs", Value::Object(m)) => {
                            for (name, s) in m {
                                walk(s, format!("{path}/{k}/{name}"), out);
                            }
                        }
                        _ => walk(v, format!("{path}/{k}"), out),
                    }
                }
            }
            Value::Array(a) => {
                for (i, v) in a.iter().enumerate() {
                    walk(v, format!("{path}/{i}"), out);
                }
            }
            _ => {}
        }
    }

    #[test]
    fn schemas_are_strict_and_descriptions_short() {
        for entry in catalog() {
            let name = entry.tool.name;
            assert!(
                entry.tool.description.len() <= 600,
                "{name} description is too long"
            );
            assert_eq!(entry.schema["type"], "object", "{name}");
            let mut nodes = Vec::new();
            walk(&entry.schema, String::new(), &mut nodes);
            for (path, node) in nodes {
                let o = node.as_object().unwrap();
                let object =
                    o.get("type") == Some(&json!("object")) || o.contains_key("properties");
                if object && !o.contains_key("patternProperties") {
                    assert!(
                        o.contains_key("additionalProperties"),
                        "{name}{path} is an open object"
                    );
                }
                if o.contains_key("$ref") {
                    assert!(
                        !o.contains_key("properties"),
                        "{name}{path} mixes $ref and fields"
                    );
                }
            }
        }
    }

    #[test]
    fn core_failures_carry_stable_codes() {
        let cases = [
            (
                "doc.feature",
                json!({ "id": 999 }),
                ErrorCode::UnknownFeature,
            ),
            ("sketch.get", json!({ "id": 2 }), ErrorCode::NotASketch),
            (
                "sketch.edit",
                json!({ "id": 3, "op": { "op": "delete", "ids": [3] } }),
                ErrorCode::Failed,
            ),
            (
                "sketch.edit",
                json!({ "id": 3, "op": { "op": "constraint", "constraint": { "type": "horizontal", "line": 2 } } }),
                ErrorCode::UnknownEntity,
            ),
            (
                "parameter.set",
                json!({ "key": "f9.depth", "value": 1 }),
                ErrorCode::UnknownParameter,
            ),
            (
                "configuration.activate",
                json!({ "id": 9 }),
                ErrorCode::UnknownConfiguration,
            ),
            (
                "body.display",
                json!({ "id": "b9:0", "hidden": true }),
                ErrorCode::UnknownBody,
            ),
            (
                "sketch.new",
                json!({ "plane": { "type": "face", "name": "9.nope" } }),
                ErrorCode::UnknownRef,
            ),
            (
                "measure",
                json!({ "refs": [{ "type": "edge", "name": "E(9|9)" }] }),
                ErrorCode::UnknownRef,
            ),
            (
                "equations.set",
                json!({ "variables": { "pi": "2mm" }, "equations": {} }),
                ErrorCode::InvalidFormula,
            ),
        ];
        for (method, params, code) in cases {
            let mut s = example_part();
            match s.handle(method, params.clone()) {
                // Deleting an existing point succeeds; it marks the Ok case.
                Ok(_) => assert_eq!(code, ErrorCode::Failed, "{method} {params}"),
                Err(e) => assert_eq!(e.error_code(), code, "{method} {params}: {}", e.message),
            }
        }
    }

    #[test]
    fn misspelled_and_out_of_range_fields_are_rejected_with_their_path() {
        let add = by_name("add_feature").unwrap();
        let fillet = json!({ "feature": {
            "type": "fillet", "edges": [{ "type": "edge", "name": "E(2.end|2.s5)" }],
            "radius": 3, "radios": 9 } });
        let e = add.validate(&fillet).unwrap_err();
        assert_eq!(e.code, RpcError::INVALID_PARAMS);
        assert!(
            e.message.contains("/feature") && e.message.contains("radios"),
            "{}",
            e.message
        );
        let negative = json!({ "feature": {
            "type": "extrude", "sketch": 1, "end1": { "type": "blind", "depth": -2 } } });
        let e = add.validate(&negative).unwrap_err();
        assert!(e.message.contains("/feature"), "{}", e.message);
        let unknown = json!({ "feature": { "type": "sheet_metal", "thickness": 1 } });
        let e = add.validate(&unknown).unwrap_err();
        let data = e.data.clone().unwrap();
        assert_eq!(
            (data.code, data.path.as_deref()),
            (ErrorCode::InvalidArgs, Some("/feature/type"))
        );
        assert!(data.allowed.unwrap().iter().any(|t| t == "extrude"));
        assert!(
            e.message.contains("/feature/type") && e.message.contains("extrude"),
            "{}",
            e.message
        );
        for e in [fillet, negative] {
            println!("{}", add.validate(&e).unwrap_err().message);
        }
        println!("{}", add.validate(&unknown).unwrap_err().message);
        let plane = json!({ "feature": { "type": "plane", "mode": "offset",
            "reference": { "type": "front_plane" }, "distanse": 4 } });
        let e = add.validate(&plane).unwrap_err();
        assert!(
            e.message.contains("distanse") && !e.message.contains("not one of"),
            "{}",
            e.message
        );
        let sketch = json!({ "id": 3, "op": { "op": "drag", "point": 1, "to": [0, 0] } });
        assert!(by_name("edit_sketch").unwrap().validate(&sketch).is_err());
    }
}
