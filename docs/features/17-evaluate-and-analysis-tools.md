# 17. Evaluate and analysis tools

Detailed specs for [catalog section 17](../solidworks-feature-catalog.md#17-evaluate-and-analysis-tools). See the [README](README.md) for sources and conventions.

## Measure

Measures between any selected entities. API: `IMeasure`.

| Selection | Results |
| --- | --- |
| One edge | Length; for arcs, radius, diameter, arc length, center |
| One face | Area, perimeter; for cylinders, radius and axis |
| Two entities | Distance (center-to-center, minimum or maximum, set per arc), normal distance, dX/dY/dZ, angle |
| Point | XYZ coordinates |

Options: arc/circle measurement mode (center, minimum, maximum distance), units and precision, show XYZ, projected on (none, screen, selected plane), relative to a coordinate system, point-to-point mode, measurement history, create sensor from measurement.

**OpenForge today:** length, angle, area and coordinate values between selected references, arc and circle modes (centre, minimum, maximum), dX/dY/dZ, projection onto the screen or a plane, a chosen coordinate system, history and create sensor.

## Mass properties

API: `IMassProperty`.

| Result | Notes |
| --- | --- |
| Density, mass, volume, surface area | From material per body |
| Center of mass | Relative to the output coordinate system |
| Principal axes of inertia and principal moments | At the center of mass |
| Moments of inertia | At the center of mass, aligned with the output coordinate system; and at the output coordinate system (`swMassPropertyMoment_e`) |
| Products of inertia | |

Options: output coordinate system, include hidden bodies/components, show weld bead mass, report coordinate values relative to, accuracy level, assign or override mass properties, recalculate, copy to clipboard, print.

**OpenForge today:** mass, volume, area, center of mass, inertia and principal moments and axes, with each body's own material; an output coordinate system, products of inertia, accuracy, hidden bodies and override.
**Missing:** weld bead mass, print.

## Override mass properties

Overrides mass, center of mass and moments of inertia with typed values (for purchased parts modelled as simple shapes). Overrides propagate to assemblies.

**OpenForge today:** mass, centre of mass and inertia can be typed in; assemblies use them.

## Section properties

For a planar face or a sketch region: area, centroid, area moments of inertia, polar moment, principal axes and moments, relative to the centroid or a coordinate system.

**OpenForge today:** planar faces, sketch regions and section-view cuts, optionally in a coordinate system.

## Materials library and custom materials

Materials carry physical properties used by mass properties and simulation:

| Property group | Properties |
| --- | --- |
| Physical | Density, elastic modulus, Poisson's ratio, shear modulus, thermal expansion, thermal conductivity, specific heat |
| Strength | Tensile strength, yield strength, compressive strength |
| Appearance | Linked appearance, crosshatch pattern, custom colour |
| Sustainability | Environmental data for SustainabilityXpress |
| Sheet metal | Thickness and bend data (2020 and later) |

Libraries are `.sldmat` XML files; users create custom libraries and categories, and copy materials. Material per body is supported.

**OpenForge today:** 18 built-in materials with mechanical and thermal properties, linked appearance and crosshatch; custom `.ofmat` libraries with categories; material per body and per configuration.
**Missing:** `.sldmat` libraries, sustainability and sheet-metal data in materials.

## Sensors

Monitored values with alerts. Types: mass properties, measurement, dimension, interference detection (assembly), proximity (motion), simulation data. Each has a limit (greater than, less than, within, outside) and notification on change.

**OpenForge today:** mass properties, measurement, dimension and interference sensors with limits, evaluated after each rebuild, in a tree folder.
**Missing:** proximity and simulation-data sensors (deferred).

## Performance evaluation

Lists each feature's rebuild time and percentage of total, sorted, with suppress and roll-back options; for assemblies lists component open times, mate solve times, and graphics triangle counts.

**OpenForge today:** rebuild time and share per feature of a part.
**Missing:** assembly component load and mate solve times and triangle counts.

## Check entity/check geometry

Checks bodies for invalid faces and edges, short edges below a length, minimum radius of curvature, maximum edge or vertex gap, and open surfaces. Options: strict entity check, check solids and surfaces, check selected entities.

**OpenForge today:** delivered in Phase 7.

## Geometry analysis

Finds problem areas: small edges below a length, small faces below an area, sliver faces below a width, knife edges and vertices below an angle, discontinuous faces and edges.

**OpenForge today:** delivered in Phase 7.

## Import diagnostics

For imported bodies: finds faulty faces and gaps between faces; attempts to heal all, heal faces, or fill gaps; reports remaining problems.

**OpenForge today:** a Heal feature that replays after the import.

## Deviation analysis

Measures the angle between faces along shared edges at sample points, reporting maximum, minimum and average deviation for continuity checks.

**OpenForge today:** delivered in Phase 7.

## Zebra stripes, curvature display and curvature combs

- **Zebra stripes:** number and width of stripes, precision, direction (horizontal, vertical, spherical); reveals tangency and curvature discontinuities.
- **Curvature:** colours faces by curvature value, with a scale.
- **Curvature combs:** on curves and sketch entities, with density and scale.

**OpenForge today:** delivered in Phase 7; curvature is exact from the surfaces.

## Draft and undercut analysis

See [mold design](12-mold-design.md).

**OpenForge today:** delivered (Phase 6), with a legend and a gradual-transition draft field (Phase 7).

## Thickness analysis

Colours a part by wall thickness. Options: target thickness, show thin regions (below target) or thick regions (above), resolution, full colour or under-target only, report with per-region volumes. Uses ray or sphere methods.

**OpenForge today:** ray and sphere methods, thin or thick regions, with a report of area and approximate volume.

## Symmetry check

Checks a part for symmetry about a plane and colours symmetric, non-symmetric and unique faces.

**OpenForge today:** delivered in Phase 7.

## Compare documents, features, geometry and BOMs

Utilities compare two versions of a part or assembly: document properties, features (added, deleted, modified), geometry (volume and face comparison), and BOMs.

**OpenForge today:** two parts: properties, features, geometry volumes and PMI.
**Missing:** BOM compare, assembly compare.

## Statistics

Feature statistics (rebuild time, feature count), assembly statistics (component counts by type and state, mate count, top-level vs total), drawing statistics.

**OpenForge today:** part statistics.
**Missing:** assembly and drawing statistics.
