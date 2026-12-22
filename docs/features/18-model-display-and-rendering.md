# 18. Model display and rendering

Detailed specs for [catalog section 18](../solidworks-feature-catalog.md#18-model-display-and-rendering). See the [README](README.md) for sources and conventions.

## Display styles

Shaded with edges, shaded, hidden lines removed, hidden lines visible, wireframe. Per-component display styles in assemblies; draft quality options; tangent edge display (visible, as phantom, removed); silhouette edges.

**OpenForge today:** all five styles, x-ray, tangent edges visible, phantom or removed, silhouettes, per-body and per-component styles.
**Missing:** draft quality options.

## Standard views

Front, back, left, right, top, bottom, isometric, dimetric, trimetric and normal to (`swStandardViews_e`). Normal to: selecting a face and pressing it again flips to the other side. Saved named views can be created in the orientation dialog.

**OpenForge today:** all the listed views, normal to with flip, and named views.

## View selector cube and orientation dialog

A cube around the model showing all 26 views (faces, edges and corners) for one-click orientation, plus the orientation dialog with saved views, pin dialog and update standard views (redefine which way is front).

**OpenForge today:** a cube with the 26 picks (the far side needs a turn first), the orientation dialog with named views, pin and a redefinable front.

## View manipulation

Zoom to fit (F), zoom to area, zoom in/out, zoom to selection, pan, rotate (about the screen center or about a picked entity), roll, previous view, rotation increment for arrow keys. Mouse gestures map commands to drag directions.

**OpenForge today:** everything listed except mouse gestures; the arrow-key increment is fixed at 15°.
**Missing:** mouse gestures.

## Perspective and cameras

Perspective toggle with an object-size ratio; cameras with target, position, field of view, and lock; camera views for walkthroughs.

**OpenForge today:** perspective toggle, and cameras with target, position, field of view, roll and lock.
**Missing:** an object-size ratio; cameras drawn as objects in the view.

## Section view (models)

Live cutaway with up to three section planes (planes or faces), offsets and rotations; zonal section (box regions); section by graphics only or by geometry (for selecting cut faces); keep cap colour; show section cap; save as a named view or as a drawing annotation view.

**OpenForge today:** up to three planes or faces with offsets, rotations and flip, zonal box, caps, by graphics or by geometry with measured cut faces, saved with named, 3D and snapshot views.
**Missing:** caps on surface and mesh bodies, saving as a drawing annotation view.

## Model break view

Shortens long models in the graphics area for easier viewing, with break lines and gap.

**OpenForge today:** delivered in Phase 7 (straight cut under the chosen break line).

## Viewports

Single, two horizontal, two vertical, or four viewports with linked orientations (link views for the four-view layout).

**OpenForge today:** one, two or four viewports; the four-view layout can be linked. Pane cameras are not saved.

## Hide/show types

View menu toggles for planes, axes, temporary axes, origins, coordinate systems, curves, sketches, sketch relations, 3D sketch planes, dimension names, annotations, lights, cameras, decals, and more; Hide All Types.

**OpenForge today:** planes, axes, temporary axes, origins, coordinate systems, curves, points, sketches, sketch relations, dimension names, annotations, lights, cameras, decals and Hide All.
**Missing:** 3D sketch planes, cosmetic threads, weld beads and bend lines.

## Appearances

Appearances define colour, texture and optical properties; applied at face, feature, body, part or component level, with a priority order.

| Property | Options |
| --- | --- |
| Colour | Base colour, or image texture |
| Illumination | Diffuse, specular, specular spread, reflectivity, blurry reflections, transparency, translucency, luminous intensity |
| Surface finish | Bump or displacement maps, procedural finishes |
| Mapping | Surface, projection, spherical, cylindrical, box; scale, rotation, mirror |
| Advanced | Per-appearance render settings |

**OpenForge today:** colour or texture, metalness, roughness, opacity, transmission, IOR, clearcoat, emission, bump and normal maps, the five mappings, assignment at face, feature, body, part and component, and a built-in library with generated textures.
**Missing:** displacement maps, per-appearance render settings.

## Decals

Images applied to faces with mask (image alpha, colour mask), mapping (as with appearances), size and orientation, and transparency.

**OpenForge today:** image-alpha and colour masks, mapping, size, orientation and transparency, in parts.

## Scenes and HDRI backgrounds

Scenes combine a background, environment image for reflections, floor (reflections and shadows) and lighting. Background options: none, colour, gradient, image, environment.

**OpenForge today:** library scenes, background none, colour, gradient, image or environment, environments generated in code, floor with shadows and reflections.
**Missing:** loading HDRI files.

## Lights

Ambient, directional, point, spot and sunlight (location and date), each with colour, intensity, position, shadows, and whether it's on in SOLIDWORKS display and in rendering.

**OpenForge today:** ambient, directional, point, spot and sun, with colour, intensity, position, shadows and on-in-display and on-in-render; at most four cast shadows.

## RealView, shadows and ambient occlusion

RealView uses GPU shaders for realistic appearances; shadows in shaded mode; ambient occlusion darkens crevices. Graphics card certification governs availability.

**OpenForge today:** Realistic Display with environment lighting, shadow maps and ambient occlusion, dropped while the view moves if frames are slow. Frame rate on real graphics cards is not measured.

## Cartoon rendering

Draws the model with flat shading and black outlines.

**OpenForge today:** flat bands and black outlines.

## Snapshots

Saved graphics states with orientation and display, listed in the DisplayManager; useful for quick return to a view.

**OpenForge today:** orientation, style, section, hidden bodies or components and a thumbnail.

## Walk-through

First-person navigation through a model with a camera, keyboard and mouse controls, and recordable paths.

**OpenForge today:** keyboard and mouse walking with recorded paths that play back.

## Solar access studies

Models sun position for a location, date and time range, and animates shading on the model.

**OpenForge today:** the sun and its shadows for a place, date and time range, animated.

## Image capture and screen recording

Save as image (JPEG, PNG, TIFF, BMP) at a resolution and DPI; copy to clipboard; screen capture video (AVI) of the graphics area.

**OpenForge today:** a path-traced render window saving PNG, JPEG, TIFF or BMP with a resolution and DPI, copy to clipboard, and WebM recording of the graphics area.
**Missing:** AVI and MP4.

## SOLIDWORKS Visualize export

Sends the model with appearances, decals and cameras to SOLIDWORKS Visualize for GPU ray-traced rendering, with a live link for updates.

**OpenForge today:** not offered; glTF/GLB carries appearances and cameras to other renderers.
