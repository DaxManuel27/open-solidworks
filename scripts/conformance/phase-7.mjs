// Phase 7 conformance: catalog areas 16 (tolerancing and MBD), 17 (evaluate) and
// 18 (display), and the rows of 19 this phase delivers. Each check is named after
// its catalog row. What only the desktop can prove is listed in DESKTOP with the
// smoke scenario that covers it.
import { Buffer } from 'node:buffer'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  HINGE,
  circle,
  cylinder,
  extrude,
  hinge,
  planeAt,
  rect,
  showcase,
  turnedShaft,
} from '../phase-7-corpus.mjs'

const PI = Math.PI

/**
 * Pixels and pointer work, which the core can't prove: `scenario` in
 * scripts/visuals-smoke.mjs covers it. A row without one fails the run.
 */
export const DESKTOP = [
  {
    spec: '18 Shaded, shaded with edges, wireframe, hidden lines visible/removed',
    name: 'each style, tangent edges and silhouettes as drawn',
    scenario: 'displayStyles',
  },
  {
    spec: '18 Standard views (front, back, top, bottom, left, right, isometric, dimetric, trimetric, normal to)',
    name: 'every standard view, and normal to with its flip',
    scenario: 'navigation',
  },
  {
    spec: '18 View selector cube and orientation dialog',
    name: 'all 26 picks of the view cube',
    scenario: 'navigation',
  },
  {
    spec: '18 Zoom to fit, zoom to area, zoom to selection, pan, rotate, roll',
    name: 'zoom, rotate about an entity, roll, previous view and arrow keys',
    scenario: 'navigation',
  },
  {
    spec: '18 Appearances (colors, textures, illumination, mapping)',
    name: 'appearances on faces, features, bodies and the part, as drawn',
    scenario: 'appearances',
  },
  {
    spec: '18 Appearances (colors, textures, illumination, mapping)',
    name: 'every texture mapping',
    scenario: 'textureMapping',
  },
  {
    spec: '18 Appearances (colors, textures, illumination, mapping)',
    name: 'dragging from the library, and the editor with its preview',
    scenario: 'displayTab',
  },
  {
    spec: '18 Decals',
    name: 'decals in the viewport, over the appearance beneath',
    scenario: 'appearances',
  },
  // The core checks below prove what is stored; these draw it.
  {
    spec: '18 Perspective and cameras',
    name: 'looking through a camera',
    scenario: 'viewTools',
  },
  {
    spec: '18 Section view (models)',
    name: 'the cut model with its caps',
    scenario: 'sectionView',
  },
  {
    spec: '18 Model break view',
    name: 'the model with its middle taken out',
    scenario: 'modelBreak',
  },
  {
    spec: '18 Viewports (two and four views)',
    name: 'two and four views side by side',
    scenario: 'viewports',
  },
  {
    spec: '18 Scenes and HDRI backgrounds',
    name: 'backgrounds, floor and environment lighting',
    scenario: 'scenes',
  },
  {
    spec: '18 Lights (ambient, directional, point, spot, sunlight)',
    name: 'each light on the model',
    scenario: 'scenes',
  },
  {
    spec: '18 RealView, shadows, ambient occlusion',
    name: 'realistic display',
    scenario: 'scenes',
  },
  { spec: '18 Cartoon rendering', name: 'cartoon display', scenario: 'scenes' },
  { spec: '18 Walk-through', name: 'walking and replaying a path', scenario: 'viewTools' },
  { spec: '18 Solar access studies', name: 'the shadows of a day', scenario: 'solarAccess' },
  {
    spec: '18 Image capture and screen recording',
    name: 'saved images and the clipboard',
    scenario: 'renderWindow',
  },
  {
    spec: '18 Image capture and screen recording',
    name: 'recordings',
    scenario: 'recordVideo',
  },
  {
    spec: '19 Images: JPEG, PNG, TIFF, PSD, AI',
    name: 'PNG, JPEG, TIFF and BMP files of the graphics area',
    scenario: 'renderWindow',
  },
]

/** A STEP file's solid with one face given edges and vertices of its own. */
function looseFace(step) {
  const entities = new Map([...step.matchAll(/^#(\d+) = ([^;]*);/gm)].map((m) => [m[1], m[2]]))
  const [shell, faces] = step.match(/= CLOSED_SHELL\('',\(([^)]*)\)/)
  const face = faces.split(',').at(-1).slice(1)
  const renamed = (id) => `#${Number(id) + 100000}`
  const copies = new Map()
  const copy = (id) => {
    if (copies.has(id)) return
    const body = entities.get(id)
    copies.set(id, `${renamed(id)} = ${body.replace(/#(\d+)/g, (_, i) => renamed(i))};`)
    for (const [, i] of body.matchAll(/#(\d+)/g)) copy(i)
  }
  copy(face)
  return step
    .replace(shell, shell.replace(new RegExp(`#${face}\\b`), renamed(face)))
    .replace(/ENDSEC;\s*END-ISO/, (end) => `${[...copies.values()].join('\n')}\n${end}`)
}

export function phase7Checks(kit) {
  const { check, call, fails, skip, expect, near, tmp, topology, face, edge, facing } = kit
  const front = { type: 'front_plane' }
  const right = { type: 'right_plane' }
  /** A 40 × 20 × 10 block on the front plane; returns the extrude's ID. */
  const block = async () => {
    await call('doc.new')
    return extrude(call, [rect([0, 0], [40, 20])], 10)
  }
  /** An 80 × 60 × 10 plate with two Ø10 holes, features recognised. */
  const plate = async () => {
    await call('doc.new')
    await extrude(call, [rect([0, 0], [80, 60]), circle([20, 30], 5), circle([60, 30], 5)], 10)
    return (await call('pmi.recognize')).pmi
  }
  const pose = { position: [150, 120, 200], target: [20, 10, 5], up: [0, 1, 0], fov: 0.5 }
  const display = async () => (await call('display.get')).display
  const floats = (text) => {
    const b = Buffer.from(text, 'base64')
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
  }
  const analysis = (a) => call('doc.analysis', { analysis: a })
  /** Save, start a new document and open the file again. */
  const reopen = async (name) => {
    const path = join(tmp, name)
    await call('doc.save', { path })
    await call('doc.new')
    return call('doc.open', { path })
  }
  /** Add an annotation; returns it as `pmi.state` evaluates it. */
  const annotate = async (annotation) => {
    const { created, pmi } = await call('pmi.add_annotation', { annotation, view: 1 })
    return pmi.annotations.find((a) => a.id === created)
  }
  const onFace = (reference) => ({ type: 'topology', reference })

  // ---- 16 Tolerancing and MBD ----

  check(
    '16 DimXpert for parts',
    'holes, a pattern and widths are recognised and keep their IDs through a rebuild',
    async () => {
      const { features } = await plate()
      const of = (type) => features.filter((f) => f.feature.type === type)
      const holes = of('hole').filter((f) => !f.feature.pattern)
      expect(holes.length === 2, `${holes.length} holes`)
      expect(of('hole').length === 3, 'the two holes form a pattern')
      for (const h of holes) near(h.sizes.diameter, 10, 1e-9, 'diameter')
      expect(of('width').length === 3, 'length, width and thickness')
      const again = (await call('pmi.recognize')).pmi.features
      const ids = (list) => list.map((f) => `${f.id} ${f.name}`).join()
      expect(ids(again) === ids(features), 'IDs kept')
    },
  )

  check(
    '16 Auto dimension scheme',
    'a turned shaft gets a full scheme on its axis and end face',
    async () => {
      const s = await turnedShaft(call)
      const kinds = s.features.map((f) => f.feature.type).sort()
      expect(kinds.join() === 'chamfer,cylinder,cylinder,cylinder,width,width', `features ${kinds}`)
      const datums = s.annotations.filter((a) => a.kind === 'datum').map((a) => a.text[0])
      expect(datums.join() === 'A,B', `datums ${datums}`)
      const sizes = s.annotations.filter((a) => a.kind === 'size').map((a) => a.nominal)
      for (const d of [30, 20, 16, 40, 26, 8 ** 0.5])
        expect(
          sizes.some((x) => Math.abs(x - d) < 1e-6),
          `${d} in ${sizes}`,
        )
      expect(
        s.annotations.every((a) => !a.dangling),
        'none dangling',
      )
    },
  )

  check(
    '16 DimXpert size, location, angle, basic dimensions',
    'each kind reads the model and shows its tolerance; a basic one is boxed',
    async () => {
      const { features } = await plate()
      const hole = features.find((f) => f.feature.type === 'hole' && !f.feature.pattern)
      const size = await annotate({
        type: 'size',
        feature: hole.id,
        tolerance: { type: 'bilateral', plus: 0.1, minus: 0 },
      })
      near(size.nominal, 10, 1e-9, 'size')
      expect(/0\.1/.test(size.text.join()), `size text ${size.text}`)
      const left = onFace(await face(facing([-1, 0, 0])))
      const right = onFace(await face(facing([1, 0, 0])))
      const bottom = onFace(await face(facing([0, -1, 0])))
      const across = await annotate({
        type: 'location',
        from: left,
        to: right,
        tolerance: { type: 'basic' },
      })
      near(across.nominal, 80, 1e-9, 'location')
      expect(across.boxed === true, 'a basic dimension is boxed')
      const angle = await annotate({
        type: 'angle',
        from: left,
        to: bottom,
        tolerance: { type: 'symmetric', value: PI / 180 },
      })
      near(angle.nominal, PI / 2, 1e-9, 'angle')
    },
  )

  check(
    '16 Datums and geometric tolerances',
    'a position frame refers to its datums and flags itself when its face goes',
    async () => {
      const { features } = await plate()
      const bottom = onFace(await face(facing([0, 0, -1])))
      const a = await annotate({ type: 'datum', label: 'A', target: bottom })
      expect(a.text.join() === 'A', `datum ${a.text}`)
      const spot = await annotate({
        type: 'datum_target',
        label: 'A1',
        target: bottom,
        point: [10, 10, 0],
      })
      expect(!spot.dangling, 'datum target')
      const hole = features.find((f) => f.feature.type === 'hole' && !f.feature.pattern)
      const frame = await annotate({
        type: 'gtol',
        target: { type: 'feature', id: hole.id },
        rows: [
          {
            characteristic: 'position',
            tolerance: '0.2',
            diameter: true,
            datums: [{ label: 'A' }],
          },
        ],
      })
      expect(frame.rows[0].datums.join() === 'A', JSON.stringify(frame.rows))
      // Without its holes the plate has nothing left for the frame.
      const extruded = (await call('doc.info')).features.at(-1)
      await call('doc.rollback', { index: 0 })
      const gone = (await call('pmi.state')).annotations.find((x) => x.id === frame.id)
      expect(gone?.dangling === true, `${extruded.name} rolled back: the frame dangles`)
      await call('doc.rollback', { index: null })
      const back = (await call('pmi.state')).annotations.find((x) => x.id === frame.id)
      expect(back.dangling === false, 'and comes back')
    },
  )

  check(
    '16 Show tolerance status',
    'none, then under, then fully toleranced; a second size is over',
    async () => {
      const { features } = await plate()
      const hole = features.find((f) => f.feature.type === 'hole' && !f.feature.pattern)
      const status = async () =>
        (await call('pmi.status')).features.find((f) => f.id === hole.id).status
      expect((await status()) === 'none', 'nothing yet')
      const size = { type: 'size', feature: hole.id, tolerance: { type: 'symmetric', value: 0.1 } }
      await annotate(size)
      expect((await status()) === 'under', 'a size alone')
      await call('pmi.auto_scheme', { replace: true })
      const all = (await call('pmi.status')).features
      expect(
        all.every((f) => f.status === 'fully'),
        JSON.stringify(all.filter((f) => f.status !== 'fully')),
      )
      await annotate(size)
      await annotate(size)
      expect((await status()) === 'over', 'sized twice')
    },
  )

  check(
    '16 DimXpert in assemblies and auto pair tolerance',
    'the hinge pin and bore get H7 and g6 in their own files; the play is dimensioned',
    async () => {
      const { study } = await hinge(call, tmp)
      const { proposals } = await call('asm.pair_tolerances', { fit: 'clearance' })
      expect(proposals.length === 1, `${proposals.length} pairs`)
      const [pair] = proposals
      near(pair.diameter, 10, 1e-9, 'pin diameter')
      expect(pair.hole_class === 'H7' && pair.shaft_class === 'g6', JSON.stringify(pair))
      const target = ({ component, entity }) => ({
        type: 'component',
        component,
        reference: entity,
      })
      const { created } = await call('asm.pmi.add_annotation', {
        annotation: {
          type: 'location',
          from: target(study.from),
          to: target(study.to),
          tolerance: { type: 'symmetric', value: 0.25 },
        },
      })
      const own = (await call('asm.info')).pmi.annotations.find((a) => a.id === created)
      near(own.nominal, 1, 1e-6, 'the play')
      await call('asm.apply_pair_tolerances', { fit: 'clearance' })
      for (const [path, grade] of [
        [pair.pin_file, 'g6'],
        [pair.hole_file, 'H7'],
      ]) {
        await call('doc.open', { path })
        const texts = (await call('pmi.state')).annotations.map((a) => a.text.join())
        expect(
          texts.some((t) => t.includes(grade)),
          `${grade} in ${path}: ${texts.join(' | ')}`,
        )
      }
    },
  )

  check(
    '16 TolAnalyst',
    "the hinge's play stacks up as worked out by hand, worst case and RSS",
    async () => {
      const { study } = await hinge(call, tmp)
      const r = await call('asm.stackup.run', { study })
      const parts = Object.values(HINGE)
      const play = HINGE.gap.size - HINGE.knuckle.size - HINGE.washer.size
      const worst = parts.reduce((t, p) => t + p.tolerance, 0)
      const rss = Math.hypot(...parts.map((p) => p.tolerance))
      near(r.nominal, play, 1e-6, 'nominal')
      near(r.worst_max, play + worst, 1e-5, 'worst max')
      near(r.worst_min, play - worst, 1e-5, 'worst min')
      near(r.rss_max, play + rss, 1e-5, 'RSS max')
      near(r.rss_min, play - rss, 1e-5, 'RSS min')
      expect(r.contributors.length === 3, `${r.contributors.length} contributors`)
      for (const c of r.contributors) {
        near(Math.abs(c.sensitivity), 1, 1e-5, `sensitivity of ${c.label}`)
        near(c.share_rss, (c.tolerance / rss) ** 2, 1e-5, `share of ${c.label}`)
      }
    },
  )

  // ---- 17 Evaluate ----

  check(
    '17 Measure',
    'components of a distance, arc modes and projection onto a plane',
    async () => {
      await call('doc.new')
      await extrude(call, [rect([0, 0], [80, 60]), circle([20, 30], 5), circle([60, 30], 5)], 10)
      const holes = (await topology()).faces.filter(cylinder(5)).map((f) => f.ref)
      const value = async (label, options) => {
        const { values } = await call('measure', { refs: holes, options })
        const v = values.find((x) => new RegExp(label, 'i').test(x.label))
        expect(v, `${label} in ${values.map((x) => x.label)}`)
        return v.value
      }
      near(await value('distance', { arc: 'center' }), 40, 1e-6, 'centre distance')
      near(await value('distance', { arc: 'minimum' }), 30, 1e-6, 'minimum distance')
      near(await value('distance', { arc: 'maximum' }), 50, 1e-6, 'maximum distance')
      near(Math.abs(await value('^dX', { arc: 'center' })), 40, 1e-6, 'dX')
      // Along X, the holes are one above the other.
      const projection = { type: 'plane', plane: right }
      const flat = await call('measure', { refs: holes, options: { arc: 'center', projection } })
      expect(
        flat.values.some((v) => Math.abs(v.value) < 1e-6 && /project/i.test(v.label)),
        `projected: ${JSON.stringify(flat.values)}`,
      )
    },
  )

  check(
    '17 Mass properties',
    'centre and inertia of a brass block, at the centre of mass and at the origin',
    async () => {
      await block()
      await call('doc.set_material', { name: 'Brass' })
      const m = await call('mass_properties')
      const mass = 0.0085 * 8000 * 1e-3 // kg
      near(m.mass, mass, 1e-9, 'mass')
      near(m.area, 2800, 1e-9, 'area')
      for (const [i, c] of [20, 10, 5].entries()) near(m.center[i], c, 1e-9, 'centre')
      const ixx = (mass * (20 ** 2 + 10 ** 2)) / 12
      near(m.inertia[0][0], ixx, 1e-6, 'Ixx')
      near(m.inertia_at_origin[0][0], ixx + mass * (10 ** 2 + 5 ** 2), 1e-6, 'Ixx at origin')
      near(m.inertia_at_origin[0][1], -mass * 20 * 10, 1e-6, 'Ixy at origin')
      near(m.principal_moments[0], ixx, 1e-6, 'smallest principal moment')
    },
  )

  check(
    '17 Override mass properties',
    'an assigned mass and centre are reported, saved and cleared',
    async () => {
      await block()
      await call('doc.mass_override', { value: { mass: 0.5, center: [1, 2, 3] } })
      await reopen('c17-override.ofp')
      const m = await call('mass_properties')
      expect(m.overridden === true, 'marked as overridden')
      near(m.mass, 0.5, 1e-12, 'mass')
      expect(m.center.join() === '1,2,3', `centre ${m.center}`)
      await call('doc.mass_override', { value: null })
      expect((await call('mass_properties')).overridden === false, 'cleared')
    },
  )

  check('17 Section properties', 'a 20 × 10 cut has its textbook moments', async () => {
    await block()
    const { id } = await call('feature.add', {
      feature: { type: 'plane', mode: 'offset', reference: right, distance: 15 },
    })
    const s = await call('section_properties', {
      target: { type: 'plane', plane: { type: 'feature', id } },
    })
    near(s.area, 200, 1e-9, 'area')
    near(s.principal[0], (20 * 10 ** 3) / 12, 1e-9, 'smaller moment')
    near(s.principal[1], (10 * 20 ** 3) / 12, 1e-9, 'larger moment')
    near(s.polar, (200 * (20 ** 2 + 10 ** 2)) / 12, 1e-9, 'polar moment')
    near(s.centroid[0], 15, 1e-9, 'on the plane')
  })

  check(
    '17 Materials library and custom materials',
    'built-in properties, a custom library, and a material on one body',
    async () => {
      const { libraries } = await call('materials.list')
      const brass = libraries[0].materials.find((m) => m.name === 'Brass')
      for (const k of ['elastic_modulus', 'poisson_ratio', 'yield_strength', 'thermal_expansion'])
        expect(brass.properties[k] > 0, k)
      expect(brass.appearance && brass.hatch, 'appearance and hatch')
      const path = join(tmp, 'c17-library.ofmat')
      const mine = { ...brass, name: 'My Brass', density: 8400, category: 'Shop' }
      await call('materials.save_library', { path, name: 'Shop', materials: [mine] })
      const read = (await call('materials.list', { libraries: [path] })).libraries.at(-1)
      expect(read.name === 'Shop' && read.materials[0].name === 'My Brass', JSON.stringify(read))
      await block()
      await extrude(call, [rect([100, 0], [110, 10])], 10, { merge: false })
      const { bodies } = await call('doc.info')
      expect(bodies.length === 2, `${bodies.length} bodies`)
      await call('doc.set_material', { name: 'Aluminum 6061' })
      await call('doc.set_body_material', { body: bodies[1].id, material: read.materials[0] })
      near((await call('mass_properties')).mass, 0.0216 + 0.0084, 1e-9, 'two materials')
    },
  )

  check('17 Sensors', 'an alert goes up and down as the model changes', async () => {
    const id = await block()
    await call('sensor.add', {
      sensor: { type: 'mass_property', quantity: 'volume' },
      limit: { type: 'greater_than', value: 9000 },
      name: 'Too big',
    })
    const sensor = async () => (await call('doc.info')).sensors[0]
    let s = await sensor()
    expect(s.name === 'Too big' && s.alert === false, JSON.stringify(s))
    const { feature } = await call('doc.feature', { id })
    const extrusion = feature.kind ?? feature
    const deeper = { ...extrusion, end1: { type: 'blind', depth: 12 } }
    await call('feature.update', { id, feature: deeper })
    s = await sensor()
    near(s.value, 9600, 1e-9, 'new volume')
    expect(s.alert === true, 'alert')
    await call('doc.undo')
    expect((await sensor()).alert === false, 'undone')
  })

  check('17 Performance evaluation', 'every feature has its rebuild time and share', async () => {
    await block()
    const s = await call('doc.statistics', { rebuild: true })
    expect(s.rebuild.length === 2, `${s.rebuild.length} features timed`)
    const total = s.rebuild.reduce((t, f) => t + f.seconds, 0)
    near(total, s.rebuild_total, 1e-6, 'times add up')
    near(
      s.rebuild.reduce((t, f) => t + f.share, 0),
      1,
      1e-6,
      'shares add up',
    )
  })

  check(
    '17 Check entity / check geometry',
    'a solid is sound; without a face it has open edges',
    async () => {
      await block()
      expect((await call('doc.check', {})).ok === true, 'the block is sound')
      const short = await call('doc.check', { short_edge: 15 })
      expect(short.short_edges.length === 4, `${short.short_edges.length} edges under 15 mm`)
      const top = await face(facing([0, 0, 1]))
      await call('feature.add', { feature: { type: 'delete_face', faces: [top], mode: 'delete' } })
      const open = await call('doc.check', {})
      expect(open.open_edges.length === 4, `${open.open_edges.length} open edges`)
      expect(open.solids === 0, `${open.solids} solids`)
    },
  )

  check(
    '17 Geometry analysis',
    'a 0.5 mm step is a sliver with small edges; a sharp wedge is a knife edge',
    async () => {
      await block()
      await extrude(call, [rect([0, 0], [0.5, 20])], 11)
      const g = await call('doc.geometry_analysis', { small_edge: 0.6, sliver_width: 0.6 })
      expect(g.small_edges.length > 0, 'small edges')
      expect(g.sliver_faces.length > 0, 'sliver faces')
      expect(g.knife_edges.length === 0, 'no knife edges on a block')
      await call('doc.new')
      const wedge = [
        [0, 0],
        [40, 0],
        [40, 2],
      ]
      const { id } = await call('sketch.new', { plane: front })
      for (const [i, a] of wedge.entries()) {
        const op = { op: 'add_line', a: { at: a }, b: { at: wedge[(i + 1) % 3] } }
        await call('sketch.edit', { id, op })
      }
      await call('sketch.close')
      const { features } = await call('feature.add', {
        feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 10 } },
      })
      expect(!features.at(-1).error, features.at(-1).error)
      const w = await call('doc.geometry_analysis', { knife_angle: PI / 36 })
      expect(w.knife_edges.length === 1, `${w.knife_edges.length} knife edges`)
    },
  )

  check(
    '17 Import diagnostics',
    'an open import is found and stays open; one whose faces share no edges heals to a solid',
    async () => {
      const path = join(tmp, 'c17-import.step')
      const heal = async () => {
        const snap = await call('feature.add', { feature: { type: 'heal', tolerance: 0.01 } })
        expect(!snap.features.at(-1).error, snap.features.at(-1).error)
        return call('doc.check', {})
      }
      await block()
      await call('export', { path })
      const top = await face(facing([0, 0, 1]))
      await call('feature.add', { feature: { type: 'delete_face', faces: [top], mode: 'delete' } })
      const open = join(tmp, 'c17-open.step')
      await call('export', { path: open })
      await call('doc.new')
      await call('import', { path: open })
      const found = await call('doc.check', {})
      expect(found.open_edges.length === 4, `${found.open_edges.length} open edges`)
      expect(found.solids === 0, 'no solid')
      const left = await heal()
      expect(left.open_edges.length === 4, `${left.open_edges.length} open edges after healing`)
      expect(left.solids === 0, 'a missing face is not made up')

      const loose = join(tmp, 'c17-loose.step')
      writeFileSync(loose, looseFace(readFileSync(path, 'latin1')), 'latin1')
      await call('doc.new')
      await call('import', { path: loose })
      expect((await call('doc.check', {})).solids === 0, 'a loose face makes no solid')
      const whole = await heal()
      expect(whole.solids === 1 && whole.open_edges.length === 0, 'sewn into a solid')
      near((await call('mass_properties')).volume, 8000, 1e-6, 'healed volume')
    },
  )

  check('17 Import diagnostics', 'healing a sound import leaves it a solid', async () => {
    const path = join(tmp, 'c17-sound.step')
    await block()
    await call('export', { path })
    await call('doc.new')
    await call('import', { path })
    const before = await call('doc.check', {})
    expect(before.ok && before.solids === 1, 'a sound import')
    const snap = await call('feature.add', { feature: { type: 'heal', tolerance: 0.01 } })
    expect(!snap.features.at(-1).error, snap.features.at(-1).error)
    const after = await call('doc.check', {})
    expect(after.ok && after.solids === 1, `${after.solids} solids after healing`)
    near((await call('mass_properties')).volume, 8000, 1e-6, 'volume')
  })

  check(
    '17 Deviation analysis',
    'a fillet runs in smoothly, the other edges turn 90°',
    async () => {
      await block()
      const along = await edge((e) => Math.abs(e.start[2] - 10) < 1e-9 && e.length > 39)
      await call('feature.add', { feature: { type: 'fillet', edges: [along], radius: 3 } })
      const r = await analysis({ type: 'edge_deviation' })
      const smooth = r.edges.filter((e) => e.max < 1e-4)
      expect(smooth.length === 2, `${smooth.length} smooth edges`)
      near(r.max, PI / 2, 1e-6, 'largest')
    },
  )

  check(
    '17 Zebra stripes, curvature display, curvature combs',
    'a Ø20 cylinder curves by 1/10 on its side, in the field and in the combs',
    async () => {
      await call('doc.new')
      await extrude(call, [circle([0, 0], 10)], 10)
      const { field } = await analysis({ type: 'curvature', kind: 'maximum' })
      near(field.max, 0.1, 1e-6, 'curvature')
      expect(
        floats(field.values).length * 3 === floats(field.positions).length,
        'a value per vertex',
      )
      const zebra = await analysis({ type: 'zebra', precision: 0.8 })
      expect(floats(zebra.mesh.normals).length > 0, 'normals for the stripes')
      const rim = await edge((e) => e.curve === 'circle')
      const { combs } = await analysis({ type: 'curvature_combs', edges: [rim] })
      near(combs[0].max, 0.1, 1e-6, 'comb')
    },
  )

  check(
    '17 Draft and undercut analysis',
    'walls need draft, the ends have it; a groove is an undercut',
    async () => {
      await block()
      const d = await analysis({ type: 'draft', pull: front, angle: PI / 60 })
      expect(d.counts.requires_draft === 4, JSON.stringify(d.counts))
      expect(d.counts.positive === 1 && d.counts.negative === 1, JSON.stringify(d.counts))
      const clean = await analysis({ type: 'undercut', pull: front })
      expect(
        clean.faces.every((f) => f.class === 'none'),
        'a block has none',
      )
      // A flange wider than the block above it leaves its underside behind.
      await extrude(call, [rect([-10, -10], [50, 30])], 5, { start_offset: 20 })
      await extrude(call, [rect([10, 5], [30, 15])], 10, { start_offset: 10 })
      const held = await analysis({ type: 'undercut', pull: front })
      expect(
        held.faces.some((f) => f.class !== 'none'),
        'between the flanges',
      )
    },
  )

  check('17 Thickness analysis', 'both faces of a 10 mm plate are thin, by ray', async () => {
    await block()
    const r = await analysis({ type: 'thickness', target: 12, method: 'ray', mode: 'thin' })
    near(r.field.min, 10, 1e-4, 'thinnest')
    expect(r.regions.length === 2, `${r.regions.length} thin regions`)
    for (const x of r.regions) near(x.area, 800, 1e-6, 'thin area')
    const none = await analysis({ type: 'thickness', target: 9, method: 'ray', mode: 'thin' })
    expect(none.regions.length === 0, 'nothing under 9 mm')
  })

  check(
    '17 Symmetry check',
    'a centred block is symmetric about the middle; an off-centre hole is not',
    async () => {
      const classes = async () =>
        (await analysis({ type: 'symmetry', plane: right })).faces.map((f) => f.class)
      await call('doc.new')
      await extrude(call, [rect([-20, -10], [20, 10])], 10)
      expect(
        (await classes()).every((c) => c === 'symmetric'),
        'all symmetric',
      )
      await call('doc.new')
      await extrude(call, [rect([-20, -10], [20, 10]), circle([8, 0], 3)], 10)
      const hole = (await topology()).faces.findIndex(cylinder(3))
      expect((await classes())[hole] !== 'symmetric', 'the hole has no twin')
    },
  )

  check(
    '17 Compare documents, features, geometry, BOMs',
    'two parts: one changed feature, one property and the extra volume (BOMs are not compared)',
    async () => {
      const id = await block()
      const path = join(tmp, 'c17-older.ofp')
      await call('doc.save', { path })
      const { feature } = await call('doc.feature', { id })
      const extrusion = feature.kind ?? feature
      const deeper = { ...extrusion, end1: { type: 'blind', depth: 12 } }
      await call('feature.update', { id, feature: deeper })
      await call('doc.properties.set', { properties: { PartNo: { value: 'A-1' } } })
      const r = await call('doc.compare', { path })
      expect(r.features.length === 1 && r.features[0].change === 'modified', 'one feature')
      expect(r.properties.length === 1, 'one property')
      near(r.only_a, 1600, 1e-6, 'new material')
      near(r.only_b, 0, 1e-6, 'nothing lost')
    },
  )

  check(
    '17 Statistics (feature, assembly, drawing)',
    'parts only: features by type and geometry counts',
    async () => {
      await block()
      const s = await call('doc.statistics', {})
      expect(s.features.Sketch === 1 && s.features['Boss-Extrude'] === 1, JSON.stringify(s))
      expect(s.faces === 6 && s.edges === 12 && s.vertices === 8, 'a block')
      expect(s.solids === 1 && s.surfaces === 0 && s.meshes === 0, 'one solid')
    },
  )

  // ---- 18 Model display ----

  check(
    '18 Shaded, shaded with edges, wireframe, hidden lines visible/removed',
    'every style and tangent edge option is kept, for the view, a body and a component',
    async () => {
      await block()
      const body = (await call('doc.info')).bodies[0].id
      for (const style of [
        'shaded_with_edges',
        'shaded',
        'hidden_lines_removed',
        'hidden_lines_visible',
        'wireframe',
      ]) {
        const snap = await call('display.options.set', { style })
        expect(snap.display.style === style && !snap.scene, `${style} without a new scene`)
      }
      await call('display.options.set', { tangent_edges: 'phantom' })
      await call('display.body_style.set', { bodies: [body], style: 'wireframe' })
      const d = (await reopen('c18-styles.ofp')).display
      expect(d.style === 'wireframe' && d.tangent_edges === 'phantom', 'saved')
      expect(d.body_styles[body] === 'wireframe', 'body style saved')
      const { keys } = await hinge(call, tmp)
      const asm = await call('display.component_style.set', {
        component: [keys.pin],
        style: 'hidden_lines_visible',
      })
      const [own] = asm.display.component_styles
      expect(own.component[0] === keys.pin && own.style === 'hidden_lines_visible', 'component')
    },
  )

  check(
    '18 View selector cube and orientation dialog',
    'named views, and a front view of your own choosing, are saved',
    async () => {
      await block()
      await call('display.named_view.add', { name: 'Hero', pose })
      expect(await fails('display.named_view.add', { name: 'Hero', pose }), 'names are unique')
      const side = { position: [300, 0, 0], target: [0, 0, 0], up: [0, 1, 0], height: 100 }
      await call('display.front.set', { pose: side })
      const d = (await reopen('c18-views.ofp')).display
      expect(d.named_views[0].name === 'Hero', 'named view')
      expect(d.named_views[0].pose.position.join() === pose.position.join(), 'its pose')
      expect(d.front.position.join() === '300,0,0', 'front redefined')
    },
  )

  check('18 Perspective and cameras', 'a locked camera only moves once unlocked', async () => {
    await block()
    expect((await call('display.options.set', { perspective: true })).display.perspective, 'on')
    const { created: id } = await call('display.camera.add', { pose, roll: 0.1, locked: true })
    const moved = { ...pose, position: [10, 20, 300] }
    expect(await fails('display.camera.update', { id, pose: moved }), 'locked')
    await call('display.camera.update', { id, pose: moved, locked: false })
    const [camera] = (await display()).cameras
    expect(camera.pose.position.join() === '10,20,300' && camera.pose.fov === 0.5, 'moved')
  })

  check(
    '18 Section view (models)',
    'two planes, an offset and a zone cut exact faces, in a part and an assembly',
    async () => {
      await block()
      const planes = [
        { reference: right, offset: 15 },
        { reference: { type: 'top_plane' }, offset: 12 },
      ]
      const cut = await call('display.section.geometry', { section: { planes } })
      expect(cut.planes.length === 2 && cut.faces.length === 2, `${cut.faces.length} cut faces`)
      const areas = cut.faces.map((f) => f.area).sort((a, b) => a - b)
      near(areas[0], 12 * 10, 1e-9, 'left of the second plane')
      near(areas[1], 15 * 10, 1e-9, 'under the second plane')
      const zonal = [
        [5, 5, -1],
        [15, 15, 6],
      ]
      const zone = await call('display.section.geometry', { section: { zonal } })
      near(
        zone.faces.reduce((t, f) => t + f.area, 0),
        2 * (10 * 6) + 2 * (10 * 6) + 10 * 10,
        1e-9,
        'five sides inside the block',
      )
      const set = await call('display.section.set', { section: { planes, by_geometry: true } })
      expect(!set.scene && set.display.section.planes.length === 2, 'stored without a rebuild')
      expect((await call('display.section.clear')).display.section === null, 'cleared')
      const { keys } = await hinge(call, tmp)
      const middle = { planes: [{ normal: [1, 0, 0], origin: [0, 0, 0] }] }
      const pin = (await call('display.section.geometry', { section: middle })).faces.filter(
        (f) => f.component[0] === keys.pin,
      )
      near(
        pin.reduce((t, f) => t + f.area, 0),
        10 * 54 + 16 * 4,
        1e-6,
        'the pin along its axis',
      )
    },
  )

  check('18 Model break view', 'a break is saved and leaves the model alone', async () => {
    await block()
    const model_break = { normal: [1, 0, 0], start: 10, end: 30, gap: 3, line: 'zigzag' }
    const snap = await call('display.model_break.set', { model_break })
    expect(!snap.scene, 'no new scene')
    near((await call('mass_properties')).volume, 8000, 1e-9, 'volume')
    const d = (await reopen('c18-break.ofp')).display.model_break
    expect(d.start === 10 && d.end === 30 && d.line === 'zigzag', JSON.stringify(d))
    const backwards = { ...model_break, start: 30, end: 10 }
    expect(await fails('display.model_break.set', { model_break: backwards }), 'refused backwards')
  })

  check('18 Viewports (two and four views)', 'layout and linking are saved', async () => {
    await block()
    for (const layout of ['two_horizontal', 'two_vertical', 'four']) {
      const viewports = { layout, linked: layout !== 'four' }
      const snap = await call('display.options.set', { viewports })
      expect(snap.display.viewports.layout === layout, layout)
    }
    const { viewports } = (await reopen('c18-viewports.ofp')).display
    expect(viewports.layout === 'four' && viewports.linked === false, JSON.stringify(viewports))
  })

  check(
    '18 Hide / show types (planes, axes, sketches, origins)',
    'types hide one by one or all at once',
    async () => {
      await block()
      await call('display.options.set', { hidden_types: { planes: true, origins: true } })
      let h = (await display()).hidden_types
      expect(h.planes && h.origins && !h.sketches && !h.all, JSON.stringify(h))
      await call('display.options.set', { hidden_types: { all: true } })
      h = (await display()).hidden_types
      expect(h.all && h.planes && !h.sketches, 'all, remembering each')
    },
  )

  check(
    '18 Appearances (colors, textures, illumination, mapping)',
    'face over feature over part, saved with the file and drawn without a rebuild',
    async () => {
      const { top, side, boss } = await showcase(call)
      const { faces } = await topology()
      const looks = async () => {
        const s = await call('doc.info')
        const { appearance_table: table, face_appearance } = s.look ?? s.scene.look
        const b = Buffer.from(face_appearance, 'base64')
        return faces.map((_, i) => table[b.readUInt32LE(4 * i)]?.name)
      }
      const at = (ref) => faces.findIndex((f) => f.ref.name === ref.name)
      let names = await looks()
      expect(names[at(top)] === 'Oak', `top ${names[at(top)]}`)
      expect(names[at(side)] === 'Red paint', `boss ${names[at(side)]}`)
      const wall = faces.findIndex(planeAt([-1, 0, 0], 0))
      expect(names[wall] === 'Brushed Aluminum', `wall ${names[wall]}`)
      const snap = await call('appearance.clear', { targets: [{ type: 'feature', id: boss }] })
      expect(!snap.scene, 'no new scene')
      names = await looks()
      expect(names[at(side)] === 'Brushed Aluminum', 'what is beneath shows')
      await call('doc.undo')
      await reopen('c18-looks.ofp')
      names = await looks()
      expect(names[at(side)] === 'Red paint' && names[at(top)] === 'Oak', 'saved')
    },
  )

  check('18 Decals', 'a masked badge keeps its image, order and face', async () => {
    const { side, badge } = await showcase(call)
    const image = { type: 'builtin', name: 'grid' }
    const mapping = { kind: 'projection', size: [10, 10], origin: [10, 10, 5] }
    const top = await face(planeAt([0, 0, 1], 5))
    const { created } = await call('appearance.decal.add', { image, faces: [top], mapping })
    await call('appearance.decal.reorder', { ids: [created, badge] })
    await call('appearance.decal.update', { id: created, opacity: 0.5 })
    await reopen('c18-decals.ofp')
    const { decals, textures } = await call('appearance.list')
    expect(decals.map((d) => d.id).join() === `${created},${badge}`, 'order')
    expect(decals[0].opacity === 0.5, 'opacity')
    expect(decals[1].mask.type === 'color' && decals[1].faces[0].name === side.name, 'badge')
    expect(textures.length === 1, 'the image is stored once')
  })

  check('18 Scenes and HDRI backgrounds', 'library scenes, and one of your own', async () => {
    const { scenes, environments } = await call('display.scene.library')
    expect(scenes.length > 1 && environments.length > 1, 'a library')
    await block()
    const background = { type: 'gradient', top: [0.1, 0.2, 0.3], bottom: [1, 1, 1] }
    const scene = {
      name: 'Mine',
      background,
      environment: environments[1],
      environment_rotation: 0.5,
      floor_reflectivity: 0.3,
    }
    await call('display.scene.set', { scene })
    const saved = (await reopen('c18-scene.ofp')).display.scene
    expect(saved.environment === environments[1] && saved.name === 'Mine', JSON.stringify(saved))
    expect(saved.background.top.join() === '0.1,0.2,0.3', 'gradient')
    const nowhere = { ...scene, environment: 'nowhere' }
    expect(await fails('display.scene.set', { scene: nowhere }), 'unknown environment')
  })

  check(
    '18 Lights (ambient, directional, point, spot, sunlight)',
    'one of each, with colour, shadows and where they shine',
    async () => {
      await block()
      const kinds = [
        { type: 'ambient' },
        { type: 'directional', direction: [0, 1, 0] },
        { type: 'point', position: [0, 100, 0] },
        { type: 'spot', position: [0, 100, 0], target: [0, 0, 0], angle: 0.5 },
        { type: 'sun', latitude: 52.4, longitude: 4.9, time: '2026-06-21T12:00', utc_offset: 2 },
      ]
      const look = { color: [1, 0.5, 0.25], shadows: true, render: false }
      const before = (await display()).lights.map((l) => l.id)
      for (const kind of kinds) await call('display.light.add', { kind, ...look })
      const lights = (await display()).lights.filter((l) => !before.includes(l.id))
      expect(lights.map((l) => l.type).join() === kinds.map((k) => k.type).join(), 'five kinds')
      expect(
        lights.every((l) => l.color[1] === 0.5 && l.render === false),
        'colour and use',
      )
      expect(lights[4].elevation > 0.9 && lights[4].direction[1] > 0.8, 'the summer sun is high')
      await call('display.light.delete', { ids: before })
      expect((await display()).lights.length === 5, 'the defaults can go')
    },
  )

  check(
    '18 RealView, shadows, ambient occlusion',
    'realistic display and floor shadows are stored; the physical properties are complete',
    async () => {
      await block()
      await call('display.options.set', { realistic: true })
      expect((await display()).realistic, 'on')
      const { categories } = await call('appearance.library')
      const glass = categories.flatMap((c) => c.appearances).find((a) => a.transmission > 0)
      expect(glass && glass.ior > 1, 'a transmissive appearance')
      for (const k of ['metalness', 'roughness', 'clearcoat', 'emissive', 'normal_scale'])
        expect(k in glass, k)
    },
  )

  check('18 Cartoon rendering', 'cartoon and realistic display exclude each other', async () => {
    await block()
    await call('display.options.set', { realistic: true })
    const d = (await call('display.options.set', { cartoon: true })).display
    expect(d.cartoon && !d.realistic, JSON.stringify([d.cartoon, d.realistic]))
    expect(await fails('display.options.set', { cartoon: true, realistic: true }), 'never both')
  })

  check('18 Snapshots', 'view, style, hidden bodies and section come back', async () => {
    await block()
    const body = (await call('doc.info')).bodies[0].id
    const section = { planes: [{ reference: right, offset: 5 }] }
    const { created: id } = await call('display.snapshot.add', {
      pose,
      style: 'wireframe',
      hidden: [body],
      section,
    })
    await call('display.snapshot.update', { id, name: 'Cut open' })
    const [s] = (await reopen('c18-snapshots.ofp')).display.snapshots
    expect(s.name === 'Cut open' && s.style === 'wireframe', JSON.stringify(s))
    expect(s.hidden[0] === body && s.section.planes[0].offset === 5, 'hidden and section')
  })

  check('18 Walk-through', 'a recorded path is saved; its times must increase', async () => {
    await block()
    const at = (time, x) => ({ time, pose: { ...pose, position: [x, 5, 100] } })
    await call('display.walk.add', { name: 'Tour', keys: [at(0, 0), at(1.5, 20), at(3, 60)] })
    const [walk] = (await reopen('c18-walks.ofp')).display.walks
    expect(walk.name === 'Tour' && walk.keys.length === 3, JSON.stringify(walk))
    near(walk.keys[1].pose.position[0], 20, 1e-12, 'second key')
    expect(await fails('display.walk.add', { keys: [at(2, 0), at(1, 1)] }), 'backwards in time')
  })

  check(
    '18 Solar access studies',
    'the sun over Amsterdam at midsummer, equinox and in the polar night',
    async () => {
      const place = { latitude: 52.4, longitude: 4.9 }
      const summer = await call('display.sun.path', { ...place, date: '2026-06-21', utc_offset: 2 })
      const top = Math.max(...summer.samples.map((s) => s.elevation))
      // 90° − latitude + the tilt of the axis.
      near(top, ((90 - 52.4 + 23.44) * PI) / 180, 0.01, 'noon elevation')
      expect(
        summer.daylight_minutes > 980 && summer.daylight_minutes < 1010,
        `${summer.daylight_minutes} minutes of day`,
      )
      const equinox = await call('display.sun.path', { ...place, date: '2026-03-20' })
      expect(Math.abs(equinox.daylight_minutes - 720) < 10, `${equinox.daylight_minutes} minutes`)
      const night = await call('display.sun.path', {
        latitude: 80,
        longitude: 0,
        date: '2026-12-21',
      })
      expect(night.sunrise === null && night.daylight_minutes === 0, 'polar night')
      expect(
        night.samples.every((s) => s.direction === null),
        'and no direction',
      )
    },
  )

  check(
    '18 Image capture and screen recording',
    'size, samples, DPI and format of a render are saved',
    async () => {
      await showcase(call)
      const { id: camera } = (await display()).cameras[0]
      const want = { width: 640, height: 480, samples: 16, dpi: 150, format: 'tiff', camera }
      await call('display.render.set', want)
      const { render } = (await reopen('c18-render.ofp')).display
      for (const [k, v] of Object.entries(want)) expect(render[k] === v, `${k}: ${render[k]}`)
      expect(await fails('display.render.set', { format: 'psd' }), 'unknown format')
    },
  )

  check(
    '18 SOLIDWORKS Visualize export',
    'the showcase goes to a renderer as GLB with materials, image, decal and camera',
    async () => {
      await showcase(call)
      const path = join(tmp, 'c18-showcase.glb')
      const r = await call('export', { path })
      expect(r.skipped.length === 0, JSON.stringify(r.skipped))
      const { materials, decals, cameras, images } = r.written
      expect(materials >= 3 && decals === 1 && cameras === 1 && images >= 2, JSON.stringify(r))
      const file = readFileSync(path)
      const gltf = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)))
      const names = gltf.materials.map((m) => m.name)
      for (const n of ['Oak', 'Red paint', 'Brushed Aluminum'])
        expect(names.includes(n), `${n} in ${names}`)
    },
  )

  // ---- 19 Import and export: the rows with PMI and appearances ----

  /** Export the showcase, import it again and return the colours. */
  const colours = async (name) => {
    await showcase(call)
    const path = join(tmp, name)
    await call('export', { path })
    await call('doc.new')
    const { color_import: found } = await call('import', { path })
    expect(found.bodies === 1 && found.unmatched === 0, JSON.stringify(found))
    const { assignments } = await call('appearance.list')
    const has = (color) =>
      assignments.some((a) => a.appearance.color.every((v, i) => Math.abs(v - color[i]) < 1e-3))
    expect(has([0.8, 0.05, 0.05]), 'the red boss')
    expect(has([0.89, 0.9, 0.91]), 'the brushed plate')
  }

  check('19 STEP (AP203, AP214, AP242)', 'colours survive export and import', () =>
    colours('c19-colours.step'),
  )
  check('19 STEP (AP203, AP214, AP242)', "the shaft's turned scheme survives AP242", async () => {
    const before = await turnedShaft(call)
    const path = join(tmp, 'c19-shaft.step')
    const { pmi } = await call('export', { path })
    // Nothing refers to datum B, and STEP has no place for such a datum.
    expect(
      pmi.skipped.map((s) => s.kind).join() === 'datum',
      `left out ${JSON.stringify(pmi.skipped)}`,
    )
    await call('doc.new')
    const { pmi_import } = await call('import', { path })
    expect(pmi_import.added === pmi.written && !pmi_import.skipped.length, 'all of it back')
    const after = await call('pmi.state')
    const texts = (s) =>
      s.annotations
        .filter((a) => a.kind !== 'datum')
        .map((a) => `${a.kind} ${a.text} ${JSON.stringify(a.rows)}`)
        .sort()
        .join('\n')
    expect(texts(after) === texts(before), `before\n${texts(before)}\nafter\n${texts(after)}`)
    expect(
      after.annotations.every((a) => !a.dangling),
      'none dangling',
    )
  })
  for (const file of [
    'nist_ctc_01_asme1_ap242-e1.stp',
    'nist_ctc_02_asme1_ap242-e2.stp',
    'nist_ctc_03_asme1_ap242-e2.stp',
  ])
    check('19 STEP (AP203, AP214, AP242)', `PMI of NIST's ${file.slice(5, 11)}`, async () => {
      const folder = process.env.OPENFORGE_NIST_DIR
      if (!folder) skip('needs scripts/nist/fetch.sh and OPENFORGE_NIST_DIR')
      await call('doc.new')
      const { pmi_import } = await call('import', { path: resolve(folder, file) })
      expect(pmi_import.added > 10, `${pmi_import.added} annotations`)
      expect(!pmi_import.skipped.length, `left out ${JSON.stringify(pmi_import.skipped)}`)
      const { annotations } = await call('pmi.state')
      expect(
        annotations.every((a) => !a.dangling),
        'none dangling',
      )
    })
  check('19 IGES', 'colours survive export and import', () => colours('c19-colours.igs'))
  check('19 PDF and 3D PDF', 'an assembly publishes as one 3D PDF with its BOM', async () => {
    await hinge(call, tmp)
    const path = join(tmp, 'c19-hinge.pdf')
    const r = await call('publish.pdf', { path })
    expect(r.triangles > 100 && r.skipped.length === 0, JSON.stringify(r))
    expect(existsSync(path) && statSync(path).size === r.bytes, `${r.bytes} bytes`)
    expect(readFileSync(path, 'latin1').includes('/Subtype /U3D'), 'a 3D model inside')
  })
}
