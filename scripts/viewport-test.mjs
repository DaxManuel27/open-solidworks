// The viewport's display rules, which need no window: which lines a style
// draws, silhouettes, and the axes of round faces.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const viewport = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../apps/desktop/src/renderer/src/viewport',
)
/** These modules import only types, so each compiles on its own. */
const load = (name) => {
  const { outputText } = ts.transpileModule(readFileSync(join(viewport, `${name}.ts`), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  })
  return import(`data:text/javascript,${encodeURIComponent(outputText)}`)
}
const lines = await load('edge-lines')
const { faceAxis, temporaryAxes } = await load('temporary-axes')
const { SHARP, TANGENT, SEAM } = lines
const near = (a, b, tolerance, what) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b} ± ${tolerance}`)

// ---- Styles and edge flags ----

const drawn = (flag, style, tangent) => {
  const { visible, hidden } = lines.edgeDrawing(flag, style, tangent)
  return `${visible}/${hidden}`
}
for (const [style, sharp] of [
  ['shaded_with_edges', 'solid/null'],
  ['shaded', 'null/null'],
  ['hidden_lines_removed', 'solid/null'],
  ['hidden_lines_visible', 'solid/dashed'],
  ['wireframe', 'solid/null'],
]) {
  const hidden = sharp.split('/')[1]
  for (const tangent of ['visible', 'phantom', 'removed']) {
    assert.equal(drawn(SHARP, style, tangent), sharp, `${style}: sharp edges, ${tangent}`)
    assert.equal(drawn(SEAM, style, tangent), 'null/null', `${style}: no seams`)
  }
  assert.equal(drawn(TANGENT, style, 'visible'), sharp, `${style}: tangent edges`)
  assert.equal(
    drawn(TANGENT, style, 'phantom'),
    style === 'shaded' ? sharp : `phantom/${hidden}`,
    `${style}: phantom tangent edges`,
  )
  assert.equal(drawn(TANGENT, style, 'removed'), 'null/null', `${style}: no tangent edges`)
}

const bodies = [
  { id: 'a', hidden: false, faces: [0, 1], edges: [0, 1], vertices: [0] },
  { id: 'b', hidden: false, faces: [2], edges: [1, 2], vertices: [1] },
  { id: 'c', hidden: true, faces: [3], edges: [2, 3], vertices: [2] },
]
assert.deepEqual(
  lines.bodyStyles({ faces: 5, edges: 4, vertices: 3 }, bodies, 'shaded', { b: 'wireframe' }),
  {
    face: ['shaded', 'shaded', 'wireframe', null, 'shaded'],
    // Shared edges show while any body with them does, as the first one does.
    edge: ['shaded', 'shaded', 'wireframe', null],
    vertex: ['shaded', 'wireframe', null],
  },
)

const own = [
  { component: ['1'], style: 'wireframe' },
  { component: ['1', '2'], style: 'shaded' },
  { component: ['1', '2', '3'], style: 'hidden_lines_removed' },
]
const styleOf = (...key) => lines.componentStyle(key, own, 'shaded_with_edges')
assert.equal(styleOf('2'), 'shaded_with_edges')
assert.equal(styleOf('1'), 'wireframe')
assert.equal(styleOf('1', '9'), 'wireframe')
assert.equal(styleOf('1', '2', '9'), 'shaded', 'the longest matching key wins')
assert.equal(styleOf('1', '2', '3'), 'hidden_lines_removed')

assert.deepEqual(
  lines.faceRuns([0, 2, 4, 4, 6, 8], (f) => [0, 0, 1, 0, null][f]),
  [{ start: 0, count: 18, slot: 0 }],
  'an empty face does not split a run',
)
assert.deepEqual(
  lines.faceRuns([0, 1, 2, 3], (f) => (f === 1 ? null : 7)),
  [
    { start: 0, count: 3, slot: 7 },
    { start: 6, count: 3, slot: 7 },
  ],
)

// ---- Silhouettes ----

/** A patch from `at(u, v)`, u and v in 0–1, one face of a mesh. */
const grid = (at, nu, nv) => {
  const mesh = { positions: [], normals: [], indices: [], faceRanges: [0, 2 * nu * nv] }
  for (let i = 0; i <= nu; i++)
    for (let j = 0; j <= nv; j++) {
      const { p, n } = at(i / nu, j / nv)
      mesh.positions.push(...p)
      mesh.normals.push(...n)
    }
  const v = (i, j) => i * (nv + 1) + j
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++)
      mesh.indices.push(
        v(i, j),
        v(i + 1, j),
        v(i + 1, j + 1),
        v(i, j),
        v(i + 1, j + 1),
        v(i, j + 1),
      )
  return mesh
}
const R = 10
const cylinder = (from, turn, height = 30, n = 24) =>
  grid(
    (u, v) => {
      const a = from + turn * u
      return { p: [R * Math.cos(a), R * Math.sin(a), height * v], n: [Math.cos(a), Math.sin(a), 0] }
    },
    n,
    1,
  )
const length = (s) => {
  let sum = 0
  for (let i = 0; i < s.length; i += 6)
    sum += Math.hypot(s[i] - s[i + 3], s[i + 1] - s[i + 4], s[i + 2] - s[i + 5])
  return sum
}
const points = (s) => Array.from({ length: s.length / 3 }, (_, i) => s.slice(3 * i, 3 * i + 3))

const round = cylinder(0.05, 2 * Math.PI)
let s = lines.silhouettes(round, { back: [0, -1, 0] })
near(length(s), 60, 1e-6, 'two lines up a cylinder')
for (const [x, y] of points(s)) {
  near(Math.abs(x), R, 0.1, 'at its sides')
  near(y, 0, 0.1, 'where it turns away')
}
assert.equal(lines.silhouettes(round, { back: [0, 0, 1] }).length, 0, 'none from the end')
assert.equal(
  lines.silhouettes(round, { back: [0, -1, 0] }, () => false).length,
  0,
  'only of the faces asked for',
)
// From nearby, the lines touch where the sight lines do: at R² / distance.
s = lines.silhouettes(cylinder(0, 2 * Math.PI, 30, 96), { eye: [0, -25, 15] })
near(length(s), 60, 1e-6, 'two lines from nearby')
for (const [, y] of points(s)) near(y, -(R * R) / 25, 0.05, 'nearer than the sides')

// A sphere's outline is a great circle, square to the view.
const back = [1, 2, 3].map((x) => x / Math.hypot(1, 2, 3))
s = lines.silhouettes(
  grid(
    (u, v) => {
      const [a, b] = [2 * Math.PI * u, Math.PI * v]
      const n = [Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), Math.cos(b)]
      return { p: n.map((x) => R * x), n }
    },
    64,
    32,
  ),
  { back },
)
near(length(s), 2 * Math.PI * R, 0.1, 'a great circle')
for (const p of points(s))
  near(
    p.reduce((sum, x, i) => sum + x * back[i], 0),
    0,
    0.05,
    'square to the view',
  )

// A fillet that ends exactly edge-on is outlined there, seen from in front
// and not from behind, though no normal turns past square.
const fillet = cylinder(0, Math.PI / 2, 30, 6)
s = lines.silhouettes(fillet, { back: [0, 1, 0] })
near(length(s), 30, 1e-6, 'the edge-on end of a fillet')
for (const [x] of points(s)) near(x, R, 0.01, 'at its end')
assert.equal(lines.silhouettes(fillet, { back: [0, -1, 0] }).length, 0, 'not from behind')

// Flat faces have none.
const flat = grid((u, v) => ({ p: [u, v, 0], n: [0, 0, 1] }), 4, 4)
assert.equal(lines.curvedTriangles(flat, () => true).length, 0)
assert.equal(lines.curvedTriangles(round, () => true).length, 48)

// ---- Temporary axes ----

/** Turn and move a mesh, so its axis is along none of the model's. */
const placed = (mesh) => {
  const [c, k] = [Math.cos(0.7), Math.sin(0.7)]
  const turn = ([x, y, z]) => {
    const [y1, z1] = [c * y - k * z, k * y + c * z]
    return [c * x + k * z1, y1, -k * x + c * z1]
  }
  const each = (list, move) => points(list).flatMap((p) => turn(p).map((x, i) => x + move[i]))
  return {
    mesh: {
      ...mesh,
      positions: each(mesh.positions, [5, -7, 11]),
      normals: each(mesh.normals, [0, 0, 0]),
    },
    at: (p) => turn(p).map((x, i) => x + [5, -7, 11][i]),
  }
}
const isAxis = (axis, a, b, what) => {
  assert.ok(axis, what)
  const gap = (p, q) => Math.hypot(...p.map((x, i) => x - q[i]))
  const [p, q] = axis
  assert.ok(
    Math.min(gap(p, a) + gap(q, b), gap(p, b) + gap(q, a)) < 1e-3,
    `${what}: ${p} – ${q} is not ${a} – ${b}`,
  )
}
for (const [mesh, what] of [
  [round, 'cylinder'],
  [cylinder(0.3, Math.PI, 30, 12), 'half cylinder'],
  [
    grid(
      (u, v) => {
        const a = 2 * Math.PI * u
        const r = R * (1 - v / 2)
        const l = Math.hypot(30, R / 2)
        return {
          p: [r * Math.cos(a), r * Math.sin(a), 30 * v],
          n: [(30 * Math.cos(a)) / l, (30 * Math.sin(a)) / l, R / 2 / l],
        }
      },
      24,
      2,
    ),
    'cone',
  ],
]) {
  const { mesh: moved, at } = placed(mesh)
  isAxis(faceAxis(moved, 0), at([0, 0, 0]), at([0, 0, 30]), what)
}
assert.equal(faceAxis(fillet, 0), null, 'not of a fillet')
assert.equal(faceAxis(flat, 0), null, 'not of a plane')
const ellipse = grid(
  (u, v) => {
    const a = 2 * Math.PI * u
    const n = [Math.cos(a) / 10, Math.sin(a) / 6]
    const l = Math.hypot(...n)
    return { p: [10 * Math.cos(a), 6 * Math.sin(a), 20 * v], n: [n[0] / l, n[1] / l, 0] }
  },
  32,
  1,
)
assert.equal(faceAxis(ellipse, 0), null, 'not of an oval')

/** Two faces as one mesh. */
const join2 = (a, b) => {
  const base = a.positions.length / 3
  return {
    positions: [...a.positions, ...b.positions],
    normals: [...a.normals, ...b.normals],
    indices: [...a.indices, ...b.indices.map((i) => i + base)],
    faceRanges: [0, a.faceRanges[1], a.faceRanges[1] + b.faceRanges[1]],
  }
}
const above = cylinder(0, 2 * Math.PI, 10)
above.positions = above.positions.map((x, i) => (i % 3 === 2 ? x + 40 : x))
const axes = temporaryAxes(join2(round, above))
assert.equal(axes.length, 1, 'faces on one line share an axis')
isAxis(axes[0], [0, 0, 0], [0, 0, 50], 'over both faces')

console.log('Viewport display rules passed')
