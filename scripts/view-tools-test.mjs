// The maths of cameras, the redefined front view, walk-throughs and placing
// images on faces, which needs no window.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/desktop')
const viewport = join(desktop, 'src/renderer/src/viewport')
const built = mkdtempSync(join(tmpdir(), 'openforge-view-tools-'))
process.on('exit', () => rmSync(built, { recursive: true, force: true }))
// The ES build: Node can't see the names a CommonJS one exports.
const three = pathToFileURL(
  createRequire(join(desktop, 'package.json')).resolve('three').replace(/cjs$/, 'module.js'),
).href
/** Compile a module and the ones it imports. */
const compile = (name) => {
  const { outputText } = ts.transpileModule(readFileSync(join(viewport, `${name}.ts`), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  })
  const linked = outputText.replace(/from '([^']+)'/g, (_, from) => {
    const url = from === 'three' ? three : compile(join(dirname(name), from))
    return `from ${JSON.stringify(url)}`
  })
  const file = join(built, `${basename(name)}.mjs`)
  writeFileSync(file, linked)
  return pathToFileURL(file).href
}
const THREE = await import(three)
const m = await import(compile('pose-math'))
const { STANDARD_VIEWS, rotationOf } = await import(compile('orientation'))

const near = (a, b, tolerance, what) => {
  const [x, y] = [[a].flat(), [b].flat()]
  assert.ok(
    x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= tolerance),
    `${what}: ${x} is not ${y} ± ${tolerance}`,
  )
}
const same = (a, b, what) => assert.ok(m.samePose(a, b), `${what}: ${JSON.stringify([a, b])}`)
const axis = (q, v) => new THREE.Vector3(...v).applyQuaternion(q).toArray()

// ---- Cameras ----

const pose = { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0], fov: 0.5 }
near(m.rolled(pose, Math.PI / 2).up, [1, 0, 0], 1e-12, 'a positive roll is clockwise from behind')
same(m.rolled(m.rolled(pose, 0.7), -0.7), pose, 'rolling back')
assert.ok(!m.samePose(pose, m.rolled(pose, 0.01)), 'a roll is another picture')
assert.ok(!m.samePose(pose, { ...pose, fov: 0.6 }), 'so is another lens')

const flat = { position: [0, 0, 500], target: [0, 0, 0], up: [0, 1, 0], height: 40 }
const lens = m.withLens(flat, 0.5, [3, 4, 10])
near(lens.target, [0, 0, 10], 1e-12, 'the target is at the depth asked for')
near(2 * (lens.position[2] - 10) * Math.tan(0.25), 40, 1e-9, 'and as tall as it was')
assert.equal(m.withLens(pose, 1), pose, 'a perspective pose stays')
// Without perspective, how far back the eye is makes no difference.
same(flat, { ...flat, position: [0, 0, 80] }, 'an orthographic view from nearer')
for (const [other, what] of [
  [{ height: 41 }, 'size'],
  [{ target: [1, 0, 0], position: [1, 0, 500] }, 'place'],
  [{ position: [5, 0, 500] }, 'direction'],
  [{ up: [1, 0, 0] }, 'roll'],
])
  assert.ok(!m.samePose(flat, { ...flat, ...other }), `an orthographic view of another ${what}`)
assert.ok(!m.samePose(pose, { ...pose, position: [0, 0, 90] }), 'nearer in perspective is not')

// ---- Placing an image on a face ----

const { placeOnFace, startsInside } = await import(compile('../display/placement'))
{
  // A quarter of a cylinder of radius 5 about Z, seen from outside or in, and a flat face.
  const strip = (normal) => {
    const at = [0, 1, 2, 3].flatMap((i) => [0, 10].map((z) => [(i * Math.PI) / 6, z]))
    const points = at.map(([a, z]) => [5 * Math.cos(a), 5 * Math.sin(a), z])
    const cells = [0, 1, 2].flatMap((i) => {
      const k = 2 * i
      return [k, k + 2, k + 3, k, k + 3, k + 1]
    })
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3))
    const normals = at.flatMap(([a]) => normal(a))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    geometry.setIndex(cells)
    return { geometry, faceRanges: new Uint32Array([0, 6]), faceCount: 1 }
  }
  const outside = strip((a) => [Math.cos(a), Math.sin(a), 0])
  const hole = strip((a) => [-Math.cos(a), -Math.sin(a), 0])
  const flat = strip(() => [0, 0, 1])
  const eye = new THREE.Vector3(1, 0, 0)
  const walk = (mapping, faces) => {
    let at = { mapping, inside: startsInside(mapping) }
    return faces.map((f) => {
      at = placeOnFace(f, 0, at.mapping, eye, at.inside)
      return [at.mapping.kind, !!at.mapping.mirror_u]
    })
  }
  const route = [flat, hole, hole, flat, outside]
  const kinds = ['projection', 'cylindrical', 'cylindrical', 'projection', 'cylindrical']
  const mirrored = [false, true, true, false, false]
  assert.deepEqual(
    walk({ size: [10, 10] }, route),
    kinds.map((k, i) => [k, mirrored[i]]),
    'mirrored in a hole only',
  )
  assert.deepEqual(
    walk({ size: [10, 10], mirror_u: true }, route),
    kinds.map((k, i) => [k, !mirrored[i]]),
    "the user's own mirror is kept",
  )
  // Opened again later, with only the mapping to go by.
  assert.deepEqual(walk({ kind: 'cylindrical', mirror_u: true }, [flat]), [['projection', false]])
}

// ---- The redefined front ----

assert.ok(m.standardFrame(null).equals(rotationOf(STANDARD_VIEWS.front)), 'the original front')
for (const [name, view] of Object.entries(STANDARD_VIEWS)) {
  // Seen from somewhere odd, rolled: that view is to become `name`.
  const odd = m.rolled(
    { position: [30, 50, -20], target: [1, 2, 3], up: [0, 1, 0], height: 9 },
    0.4,
  )
  const frame = m.standardFrame(m.frontFor(odd, name))
  near(
    Math.abs(frame.multiply(rotationOf(view)).dot(m.poseRotation(odd))),
    1,
    1e-12,
    `the view is ${name} now`,
  )
}
// With the old top as front, the new top is the old back.
const top = { position: [0, 100, 0], target: [0, 0, 0], up: [0, 0, -1], height: 50 }
const frame = m.standardFrame(m.frontFor(top, 'front'))
const newTop = frame.clone().multiply(rotationOf(STANDARD_VIEWS.top))
near(axis(newTop, [0, 0, 1]), [0, 0, -1], 1e-9, 'top follows front')
const newRight = frame.clone().multiply(rotationOf(STANDARD_VIEWS.right))
near(axis(newRight, [0, 0, 1]), [1, 0, 0], 1e-9, 'and right stays')

// ---- Walking ----

const still = { forward: 0, right: 0, up: 0, turn: 0, fast: false }
const upright = m.standardFrame(null)
const start = { position: [5, 10, 100], target: [5, 0, 90], up: [0, 1, 0], fov: 1 }
let w = m.walkerAt(start, upright)
near(w.pitch, -Math.PI / 4, 1e-12, 'looking down')
same(m.walkerPose(w, upright, 1, Math.hypot(10, 10)), start, 'the walk starts where the camera is')
w = m.walk(w, { ...still, forward: 1 }, 20, 0.5, upright)
near(w.eye.toArray(), [5, 10, 90], 1e-9, 'forward is level')
w = m.walk(w, { ...still, right: 1, fast: true }, 20, 0.5, upright)
near(w.eye.toArray(), [35, 10, 90], 1e-9, 'fast to the right')
w = m.walk(w, { ...still, up: 1 }, 20, 0.5, upright)
near(w.eye.toArray(), [35, 20, 90], 1e-9, 'up')
w = m.walk(w, { ...still, forward: 1, right: 1 }, 20, 0.5, upright)
near(Math.hypot(w.eye.x - 35, w.eye.z - 90), 10, 1e-9, 'no faster on a diagonal')
w = m.look({ ...w, eye: w.eye.clone().set(0, 0, 0) }, Math.PI / 2, 10)
assert.ok(w.pitch < Math.PI / 2, 'nobody looks over backwards')
w = m.walk(w, { ...still, forward: 1 }, 20, 0.5, upright)
near(w.eye.toArray(), [10, 0, 0], 1e-9, 'turned right, forward is +X')
// Up is the redefined front's.
w = m.walk({ ...w, eye: w.eye.clone().set(0, 0, 0) }, { ...still, up: 1 }, 20, 0.5, frame)
near(w.eye.toArray(), [0, 0, -10], 1e-9, 'up in the redefined views')
// Straight down, the heading is the top of the picture.
near(m.walkerAt(top, upright).yaw, 0, 1e-12, 'heading when looking straight down')

// ---- Recorded walks ----

const at = (time, x, up = [0, 1, 0]) => ({
  time,
  pose: { position: [x, 0, 100], target: [x, 0, 0], up, fov: 0.5 },
})
const keys = [at(1, 0), at(3, 20), at(4, 20, [1, 0, 0])]
assert.equal(m.walkLength(keys), 3)
near(m.poseAt(keys, 0).position, [0, 0, 100], 1e-12, 'the start')
near(m.poseAt(keys, 0.5).position, [5, 0, 100], 1e-9, 'a quarter of the way')
near(m.poseAt(keys, 2.5).up, [Math.SQRT1_2, Math.SQRT1_2, 0], 1e-9, 'half way round')
near(m.poseAt(keys, 9).up, [1, 0, 0], 1e-12, 'held at the end')

const straight = Array.from({ length: 21 }, (_, i) => at(i / 10, i))
assert.deepEqual(m.thinKeys(straight, 0.01, 0.01), [straight[0], straight[20]], 'a straight walk')
const pause = [...straight, ...Array.from({ length: 10 }, (_, i) => at(2.1 + i / 10, 20))]
const thin = m.thinKeys(pause, 0.01, 0.01)
assert.deepEqual(
  thin.map((k) => k.time),
  [0, 2, 3],
  'a pause is kept',
)
for (const k of pause)
  near(m.poseAt(thin, k.time).position, k.pose.position, 0.011, 'as it was recorded')

console.log('View tools: cameras, front view, walking and recorded walks pass')
