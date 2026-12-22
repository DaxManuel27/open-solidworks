// Phase 7 corpus: reference documents built over JSON-RPC, shared by the
// conformance checks and the performance script. Every builder takes `call`,
// which sends one request to `openforge serve`, and leaves its document open.
import { join } from 'node:path'

const front = { type: 'front_plane' }
export const rect = (a, b) => ({ op: 'rectangle', a, b })
export const circle = (at, radius) => ({ op: 'add_circle', center: { at }, radius })
const dot = (a, b) => a.reduce((t, v, i) => t + v * b[i], 0)

async function sketch(call, ops) {
  const { id } = await call('sketch.new', { plane: front })
  const created = []
  for (const op of ops) created.push((await call('sketch.edit', { id, op })).created)
  await call('sketch.close')
  return { id, created }
}
async function add(call, feature) {
  const snap = await call('feature.add', { feature })
  const { error } = snap.features.find((f) => f.id === snap.id)
  if (error) throw new Error(`${feature.type}: ${error}`)
  return snap.id
}
/** Extrude `ops` from the front plane, `start` mm above it; returns the feature. */
export async function extrude(call, ops, depth, more = {}) {
  const { id } = await sketch(call, ops)
  return add(call, { type: 'extrude', sketch: id, end1: { type: 'blind', depth }, ...more })
}
export async function faceRef(call, pred) {
  const f = (await call('doc.topology')).faces.find(pred)
  if (!f) throw new Error('face not found')
  return f.ref
}
export const planeAt = (n, at) => (f) =>
  f.surface === 'plane' &&
  f.normal.every((v, i) => Math.abs(v - n[i]) < 1e-9) &&
  Math.abs(dot(f.centroid, n) - at) < 1e-6
export const cylinder = (r) => (f) => f.surface === 'cylinder' && Math.abs(f.radius - r) < 1e-9

/**
 * A turned shaft along X: Ø30 × 40 and Ø20 × 30 journals with a Ø16 × 4 relief
 * between them and a 2 mm end chamfer, under a turned scheme on every feature.
 */
export async function turnedShaft(call) {
  await call('doc.new')
  const outline = [
    [0, 0],
    [70, 0],
    [70, 8],
    [68, 10],
    [44, 10],
    [44, 8],
    [40, 8],
    [40, 15],
    [0, 15],
  ]
  const { id } = await call('sketch.new', { plane: front })
  let axis
  // Consecutive lines share their points, so the outline is closed.
  let last, first
  for (let i = 0; i < outline.length; i++) {
    const b = i + 1 < outline.length ? { at: outline[i + 1] } : { id: first }
    const a = last === undefined ? { at: outline[0] } : { id: last }
    const { created } = await call('sketch.edit', { id, op: { op: 'add_line', a, b } })
    if (i === 0) [axis, first, last] = created
    else last = created.at(-1)
  }
  await call('sketch.close')
  await add(call, {
    type: 'revolve',
    sketch: id,
    axis: { type: 'sketch_entity', sketch: id, entity: axis },
    angle: { type: 'blind', angle: 2 * Math.PI },
  })
  await call('pmi.recognize')
  await call('pmi.auto_scheme', { part_type: 'turned' })
  return call('pmi.state')
}

/** The hinge's sizes (mm) and tolerances (±mm) along its pin, for hand calculations. */
export const HINGE = {
  gap: { size: 30, tolerance: 0.1 },
  knuckle: { size: 28, tolerance: 0.1 },
  washer: { size: 1, tolerance: 0.05 },
}

/**
 * A 4-part hinge: a clevis, the leaf between its ears, a washer and the pin
 * through them, all along Z. The parts carry the tolerances in `HINGE`. Returns
 * the component keys and the stack-up study of the play left between the washer
 * and the clevis.
 */
export async function hinge(call, folder) {
  const bore = circle([0, 0], 5)
  const width = async (from, to, value) =>
    call('pmi.add_annotation', {
      annotation: {
        type: 'location',
        from: { type: 'topology', reference: await faceRef(call, from) },
        to: { type: 'topology', reference: await faceRef(call, to) },
        tolerance: { type: 'symmetric', value },
      },
      view: 1,
    })
  const saved = async (name) => {
    const path = join(folder, `hinge-${name}.ofp`)
    await call('doc.save', { path })
    return path
  }
  const up = [0, 0, 1]
  const down = [0, 0, -1]

  await call('doc.new')
  await extrude(call, [rect([-20, -30], [20, -20])], 50)
  const ear = [rect([-20, -20], [20, 15]), bore]
  await extrude(call, ear, 10)
  await extrude(call, ear, 10, { start_offset: 40 })
  await width(planeAt(up, 10), planeAt(down, -40), HINGE.gap.tolerance)
  const clevis = await saved('clevis')

  await call('doc.new')
  await extrude(call, [rect([-12, -12], [12, 60]), bore], HINGE.knuckle.size)
  await width(planeAt(down, 0), planeAt(up, HINGE.knuckle.size), HINGE.knuckle.tolerance)
  const leaf = await saved('leaf')

  await call('doc.new')
  await extrude(call, [circle([0, 0], 9), bore], HINGE.washer.size)
  await width(planeAt(down, 0), planeAt(up, HINGE.washer.size), HINGE.washer.tolerance)
  const washer = await saved('washer')

  await call('doc.new')
  await extrude(call, [circle([0, 0], 5)], 54)
  await extrude(call, [circle([0, 0], 8)], 4, { reverse: true })
  const pin = await saved('pin')

  await call('asm.new')
  const insert = async (path, z) =>
    (
      await call('asm.insert', {
        path,
        transform: { translation: [0, 0, z], rotation: [0, 0, 0, 1] },
      })
    ).key
  const keys = {
    clevis: await insert(clevis, 0),
    leaf: await insert(leaf, 11),
    washer: await insert(washer, 39),
    pin: await insert(pin, 0),
  }
  const face = async (key, pred) => {
    const f = (await call('asm.topology', { component: [key] })).faces.find(pred)
    if (!f) throw new Error(`no such face on component ${key}`)
    return f.ref
  }
  const mate = (type, a, b) => call('asm.mate.add', { mate: { type, a, b } })
  for (const key of [keys.leaf, keys.washer, keys.pin])
    await mate('concentric', await face(keys.clevis, cylinder(5)), await face(key, cylinder(5)))
  // The faces, by where they are when it is their turn to be mated.
  await mate(
    'coincident',
    await face(keys.clevis, planeAt(up, 10)),
    await face(keys.leaf, (f) => f.normal?.[2] < -0.99),
  )
  await mate(
    'coincident',
    await face(keys.leaf, (f) => f.normal?.[2] > 0.99),
    await face(keys.washer, (f) => f.normal?.[2] < -0.99),
  )
  await mate(
    'coincident',
    await face(keys.clevis, planeAt(down, 0)),
    await face(keys.pin, (f) => f.normal?.[2] > 0.99 && f.centroid[2] < 1),
  )
  const study = {
    name: 'Side play',
    from: await face(keys.washer, (f) => f.normal?.[2] > 0.99),
    to: await face(keys.clevis, planeAt(down, -40)),
  }
  return { keys, study }
}

/**
 * The appearance showcase: a brushed plate with a red boss, an oak top face, a
 * masked badge around the boss, a generated scene, a sun light and a camera.
 */
export async function showcase(call) {
  await call('doc.new')
  const plate = await extrude(call, [rect([0, 0], [60, 40])], 5)
  const boss = await extrude(call, [circle([30, 20], 12)], 30)
  const assign = (target, look) => call('appearance.assign', { targets: [target], ...look })
  await assign({ type: 'part' }, { library: 'Brushed Aluminum' })
  await assign(
    { type: 'feature', id: boss },
    { appearance: { name: 'Red paint', color: [0.8, 0.05, 0.05], clearcoat: 1 } },
  )
  const top = await faceRef(call, (f) => planeAt([0, 0, 1], 5)(f))
  const texture = { type: 'builtin', name: 'wood_oak' }
  await assign(
    { type: 'face', face: top },
    { appearance: { name: 'Oak', texture, mapping: { kind: 'box', size: [50, 50] } } },
  )
  const { data } = await call('appearance.texture.get', {
    texture: { type: 'builtin', name: 'checker' },
  })
  const added = await call('appearance.texture.add', { data, name: 'Badge' })
  const side = await faceRef(call, cylinder(12))
  const { created: badge } = await call('appearance.decal.add', {
    name: 'Badge',
    image: { type: 'stored', id: added.texture.id },
    mask: { type: 'color', color: [0, 0, 0], tolerance: 0.3 },
    faces: [side],
  })
  const { scenes } = await call('display.scene.library')
  const scene = scenes[0].name
  await call('display.scene.set', { library: scene })
  const noon = { latitude: 52.4, longitude: 4.9, time: '2026-06-21T12:00', utc_offset: 2 }
  const { created: sun } = await call('display.light.add', { kind: { type: 'sun', ...noon } })
  const pose = { position: [150, 120, 200], target: [30, 20, 10], up: [0, 1, 0], fov: 0.5 }
  const { created: camera } = await call('display.camera.add', { name: 'Hero', pose })
  return { plate, boss, top, side, badge, scene, sun, camera }
}

/**
 * A 480 × 400 × 10 plate with 336 pockets and 336 through holes: one 60 mm
 * strip is cut, copied seven times and joined. Returns its face count.
 */
export async function bigPlate(call) {
  await call('doc.new')
  await extrude(call, [rect([0, 0], [60, 400])], 10)
  for (const x of [4, 24, 44]) {
    const rows = Array.from({ length: 14 }, (_, j) => 5 + j * 28)
    const pockets = rows.map((y) => rect([x, y], [x + 12, y + 9]))
    await extrude(call, pockets, 4, { cut: true, start_offset: 6 })
    const holes = rows.map((y) => circle([x + 6, y + 17], 2 + x / 40))
    await extrude(call, holes, 20, { cut: true, start_offset: -5 })
  }
  const bodies = async () => (await call('doc.info')).bodies
  const [strip] = await bodies()
  const translation = [60, 0, 0]
  await add(call, { type: 'move_body', bodies: [strip.id], translation, copy: true, copies: 7 })
  const strips = (await bodies()).map((b) => b.id)
  await add(call, { type: 'combine', bodies: strips, operation: 'fuse' })
  return (await bodies())[0].faces.length
}

/** An 80 × 60 × 50 angle bracket, 8 mm thick, with two holes and a filleted corner. */
export async function bracket(call) {
  await call('doc.new')
  const bores = [circle([20, 40], 4), circle([60, 40], 4)]
  await extrude(call, [rect([0, 0], [80, 60]), ...bores], 8)
  await extrude(call, [rect([0, 0], [80, 8])], 50)
  const { edges } = await call('doc.topology')
  const inside = edges.find((e) =>
    [e.start, e.end].every((p) => Math.abs(p[1] - 8) < 1e-9 && Math.abs(p[2] - 8) < 1e-9),
  )
  return add(call, { type: 'fillet', edges: [inside.ref], radius: 6 })
}

/** Eight separate rings of a Ø40 section, 140 mm across, along Y. */
export async function rings(call) {
  await call('doc.new')
  const { id, created } = await sketch(call, [
    circle([50, 0], 20),
    { op: 'add_line', a: { at: [0, -30] }, b: { at: [0, 30] } },
  ])
  await add(call, {
    type: 'revolve',
    sketch: id,
    axis: { type: 'sketch_entity', sketch: id, entity: created[1][0] },
    angle: { type: 'blind', angle: 2 * Math.PI },
  })
  const [ring] = (await call('doc.info')).bodies
  const translation = [0, 50, 0]
  await add(call, { type: 'move_body', bodies: [ring.id], translation, copy: true, copies: 7 })
}
