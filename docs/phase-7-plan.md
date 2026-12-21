# Phase 7 implementation plan

Status: in progress on `phase-7`, built on `phase-6` (a5092df). The owner took every
recommendation on 2026-10-18 and asked that each favour user experience and performance over
developer convenience. The [decisions](#decisions-needed) were revised to that rule. The branch
is rebased onto `main` once Phases 5 and 6 merge.

## Goal and starting point

Deliver the quality, MBD and visuals scope in [the roadmap](plan.md#scope-and-phases):
DimXpert-style tolerancing, GD&T on the model, 3D PDF and STEP 242 PMI; zebra, curvature, draft
and thickness analysis; appearances, decals, scenes and rendering. The phase covers three
catalog areas, plus the parts of a fourth that carry PMI and appearances:

- [16 Tolerancing and MBD](features/16-tolerancing-and-mbd.md);
- [17 Evaluate and analysis tools](features/17-evaluate-and-analysis-tools.md);
- [18 Model display and rendering](features/18-model-display-and-rendering.md);
- from [19 Import and export](features/19-import-and-export.md): STEP AP242 with PMI and
  colours, 3D PDF, glTF/GLB, and image export.

Every delivered capability works through the desktop and through the shared core used by
JSON-RPC, CLI and MCP. The one exception is pixels: see [rendering](#decisions-needed).

The Phase 6 baseline provides primitives worth keeping:

- **Drawing GD&T (Phase 4).** `of-drawing` already models feature control frames
  (`Characteristic`, `Modifier`, `DatumRef`, `GtolRow`), datum symbols and targets, surface
  finish and weld symbols, hole callouts from Hole Wizard data, ISO 286 fits (`fits.rs`) and
  model-item import. Its renderer draws them to ISO and ANSI.
- **PDF output (Phase 4).** `of-drawing/src/pdf.rs` writes vector pages with an embedded font
  subset and optional content groups. A 3D PDF adds a 3D annotation to the same writer.
- **XCAF (Phase 3).** `assembly.cpp` already reads and writes STEP through
  `STEPCAFControl_Reader/Writer` and an XCAF document. GD&T and colours go through the same
  document (`XCAFDoc_DimTolTool`, `XCAFDoc_ColorTool`, `XCAFDoc_ViewTool`).
- **Analysis display (Phase 6).** `doc.analysis` returns per-face classes (draft, undercut) and
  per-vertex values (mesh deviation), and the viewport colours faces and mesh vertices.
- **Spatial queries (Phase 6).** `of-mesh` has a BVH for ray casts and closest points, which
  thickness analysis and symmetry checks reuse.
- **HLR (Phase 4).** Exact hidden-line removal for drawing views, a reference for viewport
  display styles.
- **Evaluate (Phases 1–6).** Measure, mass properties with inertia, body compare, projected
  area; 18 built-in materials with density only.

Gaps that shape this phase:

- **No PMI on the model.** GD&T types live in `of-drawing` and place annotations in 2D sheet
  space. `of-model` can't store an annotation, and nothing recognises manufacturing features.
- **No appearance data.** Bodies are drawn in one material. The scene has no UVs, no per-face
  appearance and no textures. Imported colours are dropped (mesh colours excepted).
- **Flat lighting.** `MeshStandardMaterial` with direct lights only: no environment map, no
  shadows, no ambient occlusion.
- **Class colours only.** Phase 6's analysis mode colours faces by class. Curvature,
  thickness and zebra need a continuous field with a legend, and finer tessellation on demand.
- **No saved views.** Orientation, zoom, display and section state are not stored in the
  document, so 3D views, snapshots and cameras have nowhere to live.
- **Materials are density only.** No mechanical or thermal properties, appearance link,
  hatch or custom library.

## Delivery rules

The Phase 6 rules carry over unchanged:

- **Vertical slices.** Each milestone is a vertical slice: kernel, model, references,
  protocol, desktop creation and editing, persistence and regression tests.
- **Code layout.** Keep the crate dependency direction. Keep all C++ and `unsafe` in `*-sys`
  crates.
- **Units.** Model units stay millimetres and radians.
- **Failures.** A failed operation keeps the last valid state and reports an error the user
  can act on.
- **Unsupported variants.** Record unsupported variants explicitly. Do not mark Phase 7
  complete while a required item is blocked.
- **Analysis never changes the model.** Every analysis in this phase is a query.

Four rules specific to this phase:

- **The app stays responsive.**
  - Nothing new runs on the rebuild path unless the document uses it. PMI is matched again
    only in parts that have PMI. Sensors run only when defined. Analyses run only while their
    panel is open, and are cached per body until the next rebuild.
  - Appearance, decal, scene, light, camera, view and mapping edits never rebuild or
    re-tessellate. They update the viewport in the same frame.
  - Any request that can take longer than about 250 ms reports `$/progress` notifications and
    can be cancelled with `$/cancelRequest`. The desktop shows progress inline with a Cancel
    button. Requests include recognition, auto schemes, thickness, publishing and
    exports.
  - Renders run in their own window with their own GPU context, so modelling carries on
    while they refine.
- **PMI is semantic and attached.**
  - Every dimension, tolerance and datum references model faces, edges or recognised features
    by stable name. Nothing is stored as free text that only looks like GD&T.
  - After a rebuild, an annotation whose references are gone is flagged as dangling, never
    silently deleted or moved to another face.
  - Drawings, STEP AP242, 3D PDF and PMI compare all read the same PMI. No exporter keeps its
    own copy.
- **Appearances are display data.**
  - They never change geometry, mass or rebuild results. Changing one doesn't rebuild.
  - Assignment priority is fixed and documented: face, then feature, then body, then part,
    with an assembly component override above all of them.
  - A material can supply a default appearance. An explicit assignment always wins.
- **Generic names in the app.** Catalog names stay in the docs. The UI uses plain names for
  branded tools: "Auto Tolerance" (DimXpert), "Tolerance Stack-up" (TolAnalyst), "Realistic
  Display" (RealView), "PMI" tab (DimXpertManager).

## Scope

Required in this phase (roadmap items plus what they cannot work without):

| Area | Required |
| --- | --- |
| PMI model | Annotations on parts and assemblies, stored in the document and referencing stable names: size, location, angle and basic dimensions with tolerances (plus/minus, limits, fits); datum features and datum targets; feature control frames with every characteristic and modifier from Phase 4, composite and stacked frames; notes, surface finish and weld symbols in 3D; dangling detection after rebuild |
| Feature recognition | Holes (simple, counterbore, countersink, counterdrill, threaded), slots, pockets, bosses, planes, cylinders, cones, widths, notches, chamfers, fillets, surfaces; linear and polar patterns of them; recognition settings (which types, pattern recognition, chamfer and fillet limits); works on imported bodies |
| Auto tolerance | Auto dimension scheme (prismatic or turned, plus/minus or geometric, linear or polar patterns, primary/secondary/tertiary datums, scope and feature filters); ASME Y14.5 and ISO 1101 standards; block tolerances and ISO 2768 general tolerance classes; show tolerance status (fully, under, over, not toleranced) |
| Assemblies | PMI on assembly features; auto pair tolerance for mating features (pin and hole, slot and tab) from ISO 286 fits |
| Tolerance stack-up | Measurement between two features, assembly sequence and constraints; worst-case and RSS min and max; contributors with percentage and sensitivity; report export (CSV and PDF) |
| Views for MBD | Annotation views (front, top, right, isometric, unassigned, custom) that annotations belong to and face; insert, edit, hide, flip, move between views; 3D views capturing orientation, display state, configuration, zoom, section and visible annotations; update and delete; 3D Views tab |
| MBD output | STEP AP242 export with semantic PMI, presentation and saved views; STEP AP242 PMI import into PMI annotations; publish to 3D PDF with templates (template editor: 3D view areas, tables, images, text and properties), 3D views, BOM and notes, optional STEP attachment; 3D PMI compare (added, removed, changed); drawings import PMI as model items |
| Analysis display | A scalar-field colour mode with legends and an analysis tessellation tighter than display; zebra stripes (count, width, precision, horizontal, vertical, spherical); curvature (Gaussian, mean, minimum, maximum) with a scale; curvature combs on edges, curves and sketch entities (density, scale); deviation analysis along edges; thickness analysis (ray and sphere methods, thin and thick regions, report with per-region area and volume); draft analysis moved onto the new legend; symmetry check |
| Evaluate tools | Measure extras (arc centre, minimum and maximum modes, dX/dY/dZ, projection onto screen or a plane, coordinate system, history, create sensor); mass properties extras (output coordinate system, moments at it, products of inertia, accuracy, include hidden bodies); override mass properties; section properties; sensors (mass properties, measurement, dimension, interference) with limits and alerts; performance evaluation per feature; check entity; geometry analysis; import diagnostics with heal; statistics; compare documents, features and BOMs |
| Materials | Physical and strength properties (E, ν, G, α, k, cp, tensile, yield, compressive); linked appearance; crosshatch pattern for drawings; custom libraries in a documented JSON format with categories; copy and edit materials; material per body |
| Appearances | Colour, texture and PBR properties (metalness, roughness, transparency, transmission, IOR, clearcoat, emission); bump and normal maps; mappings (surface, projection, spherical, cylindrical, box; scale, rotation, mirror, offset); assignment at face, feature, body, part and component; a built-in library; imported STEP and IGES colours kept |
| Decals | Image decals on faces with image-alpha or colour masks, mapping, size, orientation and transparency |
| Scenes and lights | Background (none, colour, gradient, image, environment); HDRI environments for lighting and reflections; floor with shadows and reflections; ambient, directional, point, spot and sun lights (location, date, time) with colour, intensity, shadows, on in display and in render |
| Realistic display | Physically based display with environment lighting, shadows in shaded mode and ambient occlusion; cartoon display |
| Rendering | Progressive path-traced render of the viewport or a camera at a chosen resolution, samples and denoise; save as PNG, JPEG, TIFF and BMP at a resolution and DPI; copy to clipboard; screen recording of the graphics area |
| Display and views | Hidden lines removed and visible; tangent edges visible, phantom or removed; silhouette edges; per-body and per-component display styles; back, left, bottom, dimetric, trimetric and normal-to (flip on repeat); view selector cube; orientation dialog with named views and update standard views; zoom to area and to selection, rotate about an entity, roll, previous view; cameras (target, position, field of view, lock); section view (up to three planes or faces, offsets, rotations, zonal box, caps, by graphics or by geometry, save as a named view); model break view; one, two or four linked viewports; hide/show types; snapshots; walk-through; solar access study |
| Output | glTF/GLB export with appearances and textures; OBJ and 3MF export with colours; STEP export with colours; CLI and MCP access to every annotation, query, appearance, scene and view operation |

Deferred to later phases or extensions, and recorded in the status document (pending the
[decisions](#decisions-needed)):

- PMI import from Creo, NX and CATIA native files. No open reader exists; STEP AP242 covers
  the same PMI.
- 3D PDF security settings (passwords and permissions). The PDF writer has no encryption.
- Visualize export. glTF/GLB with appearances and cameras goes to any renderer instead.
- Proximity and simulation-data sensors. They need motion and simulation (Phase 8).
- Displacement maps. Bump and normal maps cover surface finish; true displacement needs
  re-tessellation in the renderer.
- Screen recording to AVI. Recordings are WebM (and MP4 where the platform encodes it).
- Image export to PSD and AI, and the rest of area 19's formats. They are not in any phase
  yet; see the [open question](#open-questions).

## Decisions needed

| Decision | Recommendation | Why |
| --- | --- | --- |
| Scope beyond the roadmap line | Deliver all of areas 16, 17 and 18, less the deferrals above. The minimum alternative is the roadmap's named items only: auto tolerance, GD&T, 3D PDF, STEP 242, the four analyses, appearances, decals, scenes and rendering | No later phase covers the rest of these areas. Evaluate tools are "quality", 3D views and section views are needed by MBD, and Phase 8's stress analysis needs the mechanical material properties |
| Where PMI lives | Move the GD&T types (`Characteristic`, `Modifier`, `DatumRef`, `GtolRow`, datum targets, surface finish) from `of-drawing` into a new `of_model::pmi` module; `of-drawing` re-exports them, so drawing files keep their JSON. PMI is stored in `Document.pmi`, outside the feature tree, like the DimXpert tree in SOLIDWORKS | `of-drawing` already depends on `of-model`, so this keeps one definition without a new crate. Keeping PMI out of the tree means editing tolerances never triggers a rebuild |
| Feature recognition | Recognise from geometry, not from the feature tree: face adjacency, surface types and convexity, in Rust over the kernel's topology. Hole Wizard and cosmetic thread data enrich a recognised hole (standard, thread, depth) when present. Recognised features are keyed by their faces' stable names. Features that appear after an edit are recognised automatically and marked new; nothing waits for the user to accept it | Recognition then works on imported STEP bodies, which is where MBD matters most. Keys survive rebuilds through the existing naming, and automatic recognition saves a manual step after every edit |
| Tolerance status and stack-up | Status counts the degrees of freedom each feature's tolerances remove relative to its datum reference frame, by the Y14.5 and ISO 5459 rules. Stack-up uses small-displacement torsors: each tolerance bounds its feature's torsor, `of-mate` propagates perturbations through the mates, and the measurement is linearised. Worst case is Σ\|sᵢ\|tᵢ and RSS is √Σ(sᵢtᵢ)² | Both are rule-based and testable against hand calculations. Linearised torsors are the published standard method, and reusing `of-mate` avoids a second assembly solver. Monte Carlo can follow on the same model |
| STEP AP242 PMI | Write and read semantic PMI through OCCT's XCAF (`XCAFDoc_DimTolTool`, `XCAFDoc_ViewTool`, `XCAFDoc_ColorTool`) with schema AP242. Presentation is written as tessellated polylines and text. P7.0 measures OCCT on the NIST MBE PMI test models (public domain) before committing | OCCT 7.9 supports semantic GD&T write and read, and the assembly STEP path already holds an XCAF document. The NIST models give an independent reference for every annotation type |
| 3D PDF | Write PRC (ISO 14739-1, from Adobe's public specification) in a Rust module of `of-drawing`: tessellated bodies with per-face colours, product structure, named views, and PMI as polyline and text markup linked to views. Pages come from a 3D PDF template rendered by the drawing layout engine, with a poster image for viewers without 3D. U3D (ECMA-363) is the fallback if P7.0 finds PRC views unreliable | No open-source PRC or U3D writer fits Apache/MIT and Rust. PRC carries views and markup that U3D lacks. Reusing the drawing layout gives tables, title blocks and property links for free. Only Acrobat-family readers show 3D content; the poster covers the rest |
| Appearance model | Use the glTF 2.0 metallic-roughness model as the internal format, with the `KHR_materials_transmission`, `ior`, `clearcoat`, `emissive_strength` and `KHR_texture_transform` extensions. The appearance panel offers familiar terms (diffuse, specular, reflectivity) mapped onto it. Surface mapping uses the UV nodes OCCT already stores in each face's triangulation, sent once with the mesh. Projection, spherical, cylindrical and box mappings are computed in the shader from position and the mapping frame, so dragging a mapping updates live at full frame rate. The core evaluates the same formulas for exports, and shared test vectors keep the two identical | One model drives the three.js viewport, the path tracer and glTF export without translation losses. Shader-side projection makes mapping edits instant and costs no extra transfer. Surface UVs come free with triangulation |
| Library content | Author a built-in library of about 60 appearances (plastics, metals, paints, glass, rubber, wood, stone), 8 scenes and 6 HDRI environments. Textures and HDRIs come only from CC0 sources (Poly Haven, ambientCG) at reduced resolution, under 40 MB in total. Textures used in a part are embedded in the part file, content-addressed and compressed | CC0 has no attribution or licence conflict. Embedding keeps parts self-contained, as imports and meshes already are |
| Rendering | Every shaded view gets image-based lighting from the scene's environment (one PMREM pass per scene change, no per-frame cost), so models look right without enabling anything. Realistic Display adds shadow maps and GTAO, and drops them while the view moves when the frame rate falls under 30 fps. Final renders use `three-gpu-pathtracer` (MIT), progressive with a denoiser, in a separate render window with its own GPU context. The core stores and serves every render setting (appearances, scenes, lights, cameras, render options) to CLI and MCP; only the desktop produces pixels | Environment lighting is the largest visual gain for almost no cost. Adaptive effects keep navigation smooth on weak GPUs. A separate render window means a long render never blocks modelling. GPU path tracing reuses the viewport scene exactly; a CPU renderer in the core would be orders of magnitude slower. P7.0 checks the path tracer against three 0.186 |
| Display styles and section views | Draw hidden-line styles and silhouettes on the GPU: edges depth-tested against the shaded fill, hidden edges in a second dashed pass. The core flags tangent edges (G1 between faces) in the scene. Section view clips with planes and caps with a stencil pass; "by geometry" asks the kernel for the section so cut faces can be picked and measured | GPU styles stay interactive on large assemblies, where exact HLR per frame would not. Exact HLR stays in drawings, and P7.8 compares the two on the corpus |
| File and protocol versions | Part file v8: PMI, recognised features, appearances, decals, texture store, scene, lights, cameras, named views, 3D views, display settings, sensors and material properties. Assembly file v2: component appearance and display overrides, assembly PMI, stack-up studies, views and scene. Drawing file stays v1 with additive fields. Migrations from v7 and v1 are the identity. Protocol stays at 5: new methods (`pmi.*`, `appearance.*`, `scene.*`, `view.*`, `publish.*`) and additive snapshot fields (UVs, face appearance ids, tangent edge flags, analysis fields). Bump only if P7.0 finds UVs and analysis fields need the binary path | Older cores refuse v8 cleanly; clients that only read v5 snapshots keep working and draw default grey |

## Milestones and dependencies

| Milestone | Deliverable | Depends on | Acceptance example |
| --- | --- | --- | --- |
| P7.0 | Contracts, schema and prototypes | Phase 6 complete (prototypes can start earlier) | Part v8 and assembly v2 fixtures; GD&T types moved with drawing files unchanged; OCCT round trip of datums A/B/C and a position frame on a plate through AP242; NIST test case PMI counts read by OCCT; a PRC box with two named views opens in Acrobat Reader (manual check recorded); `three-gpu-pathtracer` renders the bracket in the desktop; exact curvature on a 200k-vertex tessellation and thickness ray casts timed |
| P7.1 | Analysis display | P7.0 | Curvature of a 20 mm sphere is 0.05 /mm (±1e-6) at every vertex; zebra stripes break at a G0 and a G1 join and run smooth across G2 (stripe continuity measured in a test); thickness of a 2 mm shelled box reads 2.000 ±0.01 away from corners; deviation along a tangent fillet edge under 0.01°; symmetry check flags the faces of one off-centre hole |
| P7.2 | Evaluate tools and materials | P7.0 | Moments of a block about a coordinate system match the parallel-axis hand calculation; an overridden mass propagates to an assembly; section properties of an I-beam section match the handbook; a mass sensor alerts when a dimension edit pushes mass over 0.5 kg; per-feature times sum to the total within 5 %; geometry analysis finds a 0.05 mm sliver on an imported part; a custom material library round trips |
| P7.3 | PMI and feature recognition | P7.0 | On the machined plate (corpus): every hole, slot, pocket, boss, width and chamfer recognised, counts matching the hand list; datums A/B/C and a position frame on a 4-hole pattern; annotations survive editing the base sketch, and deleting a hole flags its callout as dangling; frame text matches the Phase 4 drawing renderer |
| P7.4 | Auto tolerance, status, assemblies and stack-up | P7.3 | Auto scheme on the plate (prismatic, geometric, A/B/C) leaves every feature fully constrained in tolerance status; the turned shaft scheme uses the axis as datum; auto pair tolerance on a pin and hole proposes H7/g6; a 4-part hinge stack-up matches hand worst-case and RSS within 1e-6 mm |
| P7.5 | Views and MBD output | P7.3 (P7.8 for section in 3D views) | Annotation views and 3D views of the plate survive save and reopen; AP242 export re-imports with the same datums, frames and dimensions on the same faces; NIST test cases import with every semantic annotation; a 3D PDF from the default template shows three 3D views, the BOM and notes; PMI compare of two plate versions reports one changed tolerance; a drawing imports the plate's PMI into its views |
| P7.6 | Appearances, decals and materials link | P7.0, P7.2 (material properties) | Brushed aluminium on the part, red paint on one feature, a wood texture with box mapping on one face, and a component override, resolved in the documented priority; a decal with an alpha mask on a cylindrical face; imported STEP colours kept; glTF export passes the Khronos glTF validator with no errors |
| P7.7 | Scenes, lights, realistic display and rendering | P7.6 | An HDRI scene with a shadowed floor and three lights; realistic display holds 30 fps on the bracket assembly at 1080p on the reference machine; a 1920×1080 PNG at 256 samples; cartoon display; a 10 s WebM recording |
| P7.8 | Display styles and view tools | P7.0 | Hidden-line display matches the drawing HLR edge set on three corpus parts; all 26 cube orientations; section view with three planes and caps; a section by geometry gives a pickable cut face whose area matches section properties; four linked viewports; named views, cameras and snapshots survive save and reopen |
| P7.9 | Corpus, conformance, performance and release gate | All above | The local checks pass on the exact release candidate |

Once P7.0 passes, P7.1, P7.2, P7.3, P7.6 and P7.8 are independent of each other, so MBD,
analysis and visuals can run alongside each other. No calendar commitment: estimate after P7.0
has measured the prototypes.

## P7.0 — Contracts and prototypes

**PMI types.** Move the GD&T types into `of_model::pmi` and re-export them from
`of_drawing::symbols`. Drawing fixtures must load and render byte-identically. Then add:

- `Annotation { id, kind, refs, view, placement, tolerance }`, where `refs` are stable names
  or recognised feature ids, `view` an annotation view id, and `placement` a 3D anchor, plane
  and text offset;
- `ToleranceSpec`: plus/minus, limits, fit (ISO 286 class pair), basic, or general (block or
  ISO 2768 class);
- `PmiFeature { id, kind, faces, pattern }` for recognised features;
- `PmiSettings`: standard, general tolerance, recognition options.

**Appearance types.** `Appearance` (PBR fields, texture ids, mapping), `AppearanceTarget`
(`Face(Ref)`, `Feature(id)`, `Body(BodyId)`, `Part`) and `Decal`. A content-addressed
`TextureStore` in the part file. Scene, light, camera, named view and 3D view records.

**Schema.** Part file v8 and assembly file v2 as in the [decision](#decisions-needed), with
fixtures and identity migrations. `openforge generate` output updated.

**Prototypes.** Each one gets a test, and its numbers go in `docs/phase-7-feasibility.md`:

- **AP242 write and read.** XCAF GD&T for a datum system, size and location dimensions, and
  every frame characteristic, read back by OCCT. Run the reader over the NIST MBE PMI test
  cases and compare annotation counts with NIST's published lists.
- **PRC.** A Rust writer for a tessellated box, two named views and one polyline markup,
  embedded as a 3D annotation by `pdf.rs`. Checked by a structural parser in tests, and
  opened by hand in Acrobat Reader on one platform.
- **Path tracer.** `three-gpu-pathtracer` against three 0.186 in the desktop, on the bracket,
  with physical materials and an HDRI. Records any version pin needed.
- **Curvature.** Exact principal curvatures at tessellation vertices with
  `BRepLProp_SLProps`, timed on a 200k-vertex part.
- **Thickness.** Ray and sphere methods on the `of-mesh` BVH over a tight tessellation,
  timed on the bracket and the pump housing.
- **Recognition.** Hole and pocket recognition on the plate and three imported corpus parts.

## P7.1 — Analysis display

**Scalar fields.** `doc.analysis` gains a field result: per-body vertex values, a range, a
colour ramp and legend entries. The viewport draws it with a shader ramp and a legend that
the user can rescale. An analysis may ask for a tighter tessellation than display
(`analysis_deflection`), cached per body until the next rebuild.

**Zebra stripes.** A viewport shader: stripe phase from the reflected view direction in
screen, horizontal, vertical or spherical space. Options: count, width, sharpness and
precision (the tessellation used). Pure display; the core only supplies the finer mesh.

**Curvature.** Gaussian, mean, minimum and maximum curvature per vertex, exact from the
surface. The legend uses radius or curvature, with a symmetric ramp for Gaussian.

**Curvature combs.** On edges, 3D curves and sketch entities: sampled curvature with density
and scale, returned as polylines. Sketch combs update live while dragging a spline point.

**Deviation analysis.** The angle between two faces along their shared edges at sample
points, with maximum, minimum and average, and the worst points marked.

**Thickness analysis.**

- Ray method: from each sample point, a ray along the inward normal to the opposite wall.
- Sphere method: the largest inscribed sphere touching the point, by shrinking ball on the
  BVH.
- Options: target thickness, thin or thick regions, resolution, full colour or under-target
  only.
- The report lists regions with area and approximate volume, and the minimum and maximum
  found.

**Draft analysis.** Phase 6's classes move onto the legend, with a gradual-transition field.

**Symmetry check.** Mirror each face about a plane and classify it as symmetric,
non-symmetric or unique, by closest-point distance on the BVH within a tolerance.

**Desktop.** An analysis toolbar on the Evaluate tab, one panel per analysis, legends in the
viewport, and analyses that update after rebuilds while their panel is open.

## P7.2 — Evaluate tools and materials

**Measure.** Arc and circle modes (centre, minimum, maximum), dX/dY/dZ, projection onto the
screen or a plane, a chosen coordinate system, a measurement history, and create sensor.

**Mass properties.**

- An output coordinate system, with moments about it and at the centre of mass.
- Products of inertia listed on their own, and an accuracy level.
- Include hidden bodies, and assembly components with or without hidden ones.
- **Override:** mass, centre of mass and inertia, stored in the part and used by assemblies.

**Section properties.** For planar faces, sketch regions and section-view cuts: area,
centroid, area moments, polar moment, principal axes and moments, about the centroid or a
coordinate system.

**Sensors.** Mass properties, measurement, dimension and interference (assemblies), with
greater than, less than, within and outside limits. Sensors evaluate after each rebuild; an
alert shows in the tree and is returned in the rebuild result for CLI and MCP.

**Performance evaluation and statistics.** Per-feature rebuild time and share, sorted, with
suppress and roll back from the list; assembly component load and mate solve times and
triangle counts; feature, assembly and drawing statistics.

**Check and repair.**

- **Check entity:** invalid faces and edges, short edges, minimum radius, edge and vertex
  gaps, open surfaces; strict mode; selected entities only.
- **Geometry analysis:** small edges, small faces, sliver faces, knife edges and vertices,
  discontinuous faces and edges, each under a user limit, listed and highlighted.
- **Import diagnostics:** faulty faces and gaps on imported bodies, with heal all, heal
  faces and fill gaps through `ShapeFix` and the Phase 6 filled surface. The healing is a
  feature after the Import feature, so it replays.

**Compare.** Documents (properties), features (added, deleted, modified), geometry (Phase 6
body compare) and BOMs between two files.

**Materials.**

- Properties: density, elastic and shear modulus, Poisson's ratio, thermal expansion,
  conductivity, specific heat, and tensile, yield and compressive strength. The 18 built-in
  materials get values from public handbook data, with sources recorded.
- Each material may link an appearance and a crosshatch pattern; drawings use the hatch in
  section views.
- Custom libraries are JSON files (`.ofmat`) with categories, loaded from user and project
  folders; materials can be copied and edited.
- Material per body overrides the part's material.

## P7.3 — PMI and feature recognition

**Recognition.** Walk the topology of each solid:

- **Holes:** a cylinder with a concave loop, optionally a counterbore step, countersink cone
  or counterdrill; blind (with cone or flat bottom) or through. Threads come from cosmetic
  threads and Hole Wizard data.
- **Slots, pockets, bosses, notches and widths:** from face pairs and their adjacency;
  planes, cylinders and cones as simple features.
- **Chamfers and fillets:** up to the configured size limits.
- **Patterns:** equal features on a line or a circle, linear or polar.

Recognised features are stored with their faces' stable names. On rebuild they are matched
again; a feature whose faces are gone is dangling, and a new one is recognised and marked new
in the PMI tree.

**Manual tools.** Size, location, angle and basic dimensions; datums and datum targets;
feature control frames, including composite and stacked frames; notes, surface finish and
weld symbols in 3D. Each annotation validates its references: a position frame on a plane,
or a datum on a feature that already carries one, fails with the reason.

**Display.** Annotations are drawn in their annotation view's plane, as text and lines from
the Phase 4 renderer, in a viewport overlay. They scale with zoom and turn to face the
viewer only in unassigned views. Selection highlights the referenced faces.

**Desktop.** A PMI ribbon tab and a PMI tree tab beside the feature tree: features,
annotations by view, datums, and dangling items in red.

## P7.4 — Auto tolerance, status, assemblies and stack-up

**Auto dimension scheme.**

- Inputs: part type (prismatic or turned), tolerance type (plus/minus or geometric), pattern
  dimensioning (linear or polar), datums, scope and feature filters.
- Prismatic: the datum faces form the reference frame; holes and patterns get position, and
  planes get profile or plus/minus location.
- Turned: the axis is the primary datum; diameters get size, and shoulders get location
  along the axis.
- The scheme follows the chosen standard's rules and the general tolerance. Its output is
  ordinary annotations, so the user can edit any of them.

**Tolerance status.** For each recognised feature, the degrees of freedom its size,
location and orientation tolerances remove, given its datum reference frame:

- fully constrained (green), under-constrained (yellow), over-constrained (red), or not
  toleranced;
- the panel names the missing or redundant control.

**Assemblies.** PMI on assembly features (cuts and holes made in the assembly).
**Auto pair tolerance** finds mating features through mates (concentric pin and hole,
coincident slot and tab), proposes a fit class from ISO 286 for the chosen fit type
(clearance, transition, interference), and writes matching annotations to both parts.

**Tolerance stack-up.**

- Study inputs: the measurement (distance or angle between two features), the assembly
  sequence, and how each part is held (its mates).
- Following the [decision](#decisions-needed), sensitivities come from small-displacement
  torsors solved through `of-mate`.
- Results: nominal, worst-case and RSS min and max, and each contributor's sensitivity and
  percentage.
- Studies are stored in the assembly, rerun on rebuild, and export to CSV and PDF.

## P7.5 — Views and MBD output

**Annotation views.** The default set (front, top, right, isometric, unassigned) and custom
views on any plane. Annotations can be moved between views and hidden or flipped per view.

**3D views.** Capture orientation, zoom, configuration, display state, section (P7.8) and
visible annotations; update and delete. A 3D Views tab along the bottom of the window shows
thumbnails.

**STEP AP242.**

- Export: semantic PMI tied to faces, presentation polylines and text, 3D views as saved
  views, and colours (P7.6).
- Import: semantic PMI becomes annotations on the imported body's named faces.
  Presentation-only PMI imports as display-only notes, marked as such.
- Unsupported annotation types are listed in the export or import report, never dropped
  silently.

**Publish to 3D PDF.**

- A template is a drawing-style page layout (`.oft3d`) with regions for 3D views, tables
  (BOM, notes, properties), images and text with property links.
- A template editor in the desktop places and sizes the regions. Two default templates ship.
- The PDF holds the PRC model, every selected 3D view with its annotations, a poster image
  and optional STEP AP242 attachment.

**PMI compare.** Matches annotations between two versions by references and type, and lists
added, removed and changed annotations with the changed values.

**Drawings.** `ModelItems` gains a PMI source: dimensions and frames are placed in views
whose direction matches their annotation view.

**Delivered (P7.5).**

- 3D PDF writes the model as U3D (ECMA-363), the fallback named in the decisions, rather than
  PRC: the U3D writer (`of-drawing/src/u3d.rs`) is checked against the reference decoder in
  tests, and every Acrobat-family reader shows it. The rest of the decision stands: named
  views, PMI as markup linked to views, pages from the drawing layout engine and a poster.
- A 3D view stores its section (`View3d.section`). Showing it in the viewport waits for the
  section view of P7.8, which registers with `apps/desktop/src/renderer/src/viewport/view-section.ts`
  (`registerViewSection`): the 3D Views tab then captures and applies sections with no other
  change. 3D PDF reports a view's section as not included.
- Acceptance tests: `of-model/tests/pmi.rs` (views survive save and reopen; AP242 round trip
  with the same datums, frames and dimensions on the same faces; NIST CTC 01–03 with
  `OPENFORGE_NIST_DIR`; PMI compare reports one changed tolerance),
  `of-drawing/tests/publish.rs` (the default template shows three 3D views, the BOM and
  notes), `of-drawing/tests/annotations.rs` (Model Items imports the plate's PMI),
  `openforge/tests/quality.rs` (publish, STEP and views over RPC), the area 16 conformance
  checks for these rows (`pnpm conformance "16 "`) and the desktop smoke area
  `OPENFORGE_SMOKE_ONLY=publish`.
- Manual check, not yet done: open a published 3D PDF in Adobe Acrobat Reader and confirm the
  model, the view buttons and each view's annotations. Record the reader version and platform
  in the status document.

## P7.6 — Appearances, decals and materials link

**Appearance resolution.** For each face: its face assignment, else its feature's, else its
body's, else the part's, else the material's appearance, else the default. An assembly
component override replaces the part's result. The scene sends an appearance table and a
per-face appearance index.

**Mapping.**

- **Surface:** the triangulation's own UV nodes, scaled by each face's arc length so textures
  keep their size across faces. They are sent once with the mesh.
- **Projection, spherical, cylindrical, box:** computed in the shader from vertex positions
  and a frame placed by the user, with scale, rotation, mirror and offset. Dragging the frame
  updates the texture live.
- Exports evaluate the same formulas in the core. Shared test vectors keep the shader and the
  core identical.

**Library and editor.** The built-in library in a browser panel with categories and
thumbnails; drag onto faces, features, bodies, parts or components. An editor for every
property, with a live preview sphere. Textures are imported from PNG and JPEG into the
texture store.

**Decals.** An image, a mask (image alpha, or a colour with tolerance), mapping, size,
rotation and transparency, on one or more faces. They are drawn as an overlay of the decal
faces with their own UVs, offset along the normal, in both display and render.

**Imported colours.** STEP and IGES face and body colours become appearance assignments on
import. STEP export writes face colours through `XCAFDoc_ColorTool`.

**Exports.** glTF/GLB with PBR materials, textures and cameras; OBJ (with MTL) and 3MF with
colours.

**Desktop.** A Display tab beside the feature tree listing appearances, decals, scenes,
lights and cameras, as SOLIDWORKS's DisplayManager does.

## P7.7 — Scenes, lights, realistic display and rendering

**Scenes.** Background (none, colour, gradient, image, environment), an HDRI environment
with rotation and brightness, and a floor (offset, reflections, shadows). Scenes are stored
in the document; the library provides defaults.

**Lights.** Ambient, directional, point, spot and sun (from location, date and time). Each
has colour, intensity, position and shadows, and switches for display and render.

**Realistic display.** Physical materials, an environment map from the scene, shadow maps
and GTAO, switchable as one mode. When the frame rate falls under budget during navigation,
it drops effects while moving and restores them when still.

**Cartoon display.** Banded shading with outline edges.

**Rendering.**

- A render panel: camera or current view, resolution, samples or time limit, denoise, and
  output format and DPI.
- The path tracer renders progressively in a preview window and saves PNG, JPEG, TIFF or
  BMP. Encoders for TIFF and BMP live in the main process.
- Copy to clipboard.

**Screen recording.** Records the graphics area to WebM through `MediaRecorder`, with frame
rate and size.

**Core access.** CLI and MCP can read and write every scene, light, camera and render
setting, and export glTF. They can't render images (see the
[decision](#decisions-needed)).

## P7.8 — Display styles and view tools

**Display styles.** Hidden lines removed and visible, drawn as in the
[decision](#decisions-needed). Tangent edges visible, phantom or removed, from core flags.
Silhouette edges in line styles. Per-body styles in parts and per-component in assemblies.

**Orientation.**

- Back, left, bottom, dimetric, trimetric and normal to, which flips on a second press.
- A view selector cube with 26 picks.
- An orientation dialog with named views, pin, and update standard views (redefining front).

**Navigation.** Zoom to area and to selection, rotate about a picked entity, roll, previous
view, and arrow-key rotation increments.

**Cameras.** Target, position, field of view, roll and lock; view through a camera.

**Section view.**

- Up to three section planes or faces, with offsets and rotations, or a zonal box.
- Caps with their own colour, or the body's appearance.
- **By graphics** clips on the GPU. **By geometry** asks the kernel for the section, so cut
  faces can be picked, measured and used for section properties.
- Can be saved as a named view or a 3D view.

**Model break view.** Hides a band of a long model between two parallel planes and draws
break lines with a gap.

**Viewports.** One, two horizontal, two vertical or four, with linked orientations in the
four-view layout.

**Hide/show types.** Planes, axes, temporary axes, origins, coordinate systems, curves,
sketches, relations, dimension names, annotations, lights, cameras and decals; Hide All
Types. Stored per document.

**Snapshots.** Saved display states with orientation, listed in the Display tab.

**Walk-through.** First-person navigation from a camera with keyboard and mouse, with
recorded paths played back.

**Solar access.** Animates the sun light over a date and time range at a location and
shades the model.

## P7.9 — Corpus, conformance, performance and release gate

**Corpus.**

- An MBD plate and a turned shaft with full schemes.
- A 4-part hinge for stack-up.
- Three NIST MBE PMI test cases.
- An appearance showcase with decals and a scene.
- The existing bracket, frame and pump housing for analysis.

**Conformance.** Areas 16, 17 and 18 in `scripts/catalog-conformance.mjs`, one check per
catalog row.

**Smoke.** Two desktop scenarios:

- `scripts/mbd-smoke.mjs`: recognise, auto scheme, status, 3D view; `scripts/publish-smoke.mjs`:
  publish 3D PDF and the template editor.
- `scripts/visuals-smoke.mjs`: appearance, decal, scene, realistic display, a small render,
  and section view.

The smoke must run without a GPU (on SwiftShader), so its render check is 64×64 at 4 samples.

**Performance.** `scripts/phase-7-performance.mjs` with `docs/phase-7-budgets.json` and
`pnpm perf:phase7:check`. Proposed budgets, confirmed in P7.0:

- curvature on 200k vertices under 1 s;
- thickness on the bracket at default resolution under 3 s;
- recognition on a 2,000-face part under 2 s, and auto scheme under 3 s;
- AP242 export with 200 annotations under 5 s;
- 3D PDF of a 500k-triangle assembly under 10 s.

Realistic display frame rate is recorded on the reference machine but not gated.

**Docs.** `docs/phase-7-status.md`; feature docs 16, 17, 18 and 19; catalog marks;
`handoff.md`.

**Release.** The [local checks](../AGENTS.md#checks), including `pnpm perf:phase7:check`, pass on
the release candidate and are recorded in the status doc with the platform they ran on. There is no
CI, so Windows and macOS are not checked automatically. Then rebase onto `main` and merge, with the
owner's go-ahead.

## Open questions

- **Area 19.** Most import and export formats (Parasolid, ACIS, VRML, IFC, JT, DXF/DWG
  import, the 2D-to-3D wizard, AEC export) are in no phase yet. Recommendation: give them
  their own phase or fold them into Phase 8; this plan only takes the formats that carry PMI
  and appearances.
- **Reference machine.** Realistic display and render budgets need a named reference GPU.
  Recommendation: the owner's development Mac, recorded in the budgets file.
