// The viewport's display rules, which need no window: which lines a style
// draws, silhouettes, the axes of round faces, effects while moving, and the
// built-in environments.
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
const { LINE_MATH, LINE_MATH_GLSL } = await load('line-math')
const { SHARP, TANGENT, SEAM } = lines
const near = (a, b, tolerance, what) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b} ± ${tolerance}`)

// ---- Faces of an appearance ----

const { findFaces } = await load('../display/face-index')
{
  const count = 3000
  let asked = 0
  let listed = 0
  const source = {
    bodies: [
      { id: 'a', faces: [0, 1, 2] },
      { id: 'b', faces: [3, 4] },
    ],
    names: async () => {
      listed++
      return Array.from({ length: count }, (_, i) => (i === 4 ? 'n1' : `n${i}`))
    },
    locate: async (ref) => {
      asked++
      return ref.name === 'split' ? 7 : null
    },
  }
  const refs = Array.from({ length: count }, (_, i) => ({ type: 'face', name: `n${i}` }))
  refs[4] = { type: 'body_topology', kind: 'face', body: 'b', name: 'n1' }
  const found = await findFaces(refs, source)
  assert.ok(
    found.every((f, i) => f === i),
    'every face, in order',
  )
  assert.deepEqual([listed, asked], [1, 0], 'one call finds them all')
  const rest = [...refs.slice(0, 9), { type: 'face', name: 'split' }, { type: 'face', name: 'no' }]
  assert.deepEqual((await findFaces(rest, source)).slice(9), [7, null], 'the core finds the rest')
  assert.equal(asked, 2)
  await findFaces(refs.slice(0, 2), source)
  assert.deepEqual([listed, asked], [2, 4], 'a few are not worth the whole list')
}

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

// ---- The shader's arithmetic ----

/** GLSL's built-in functions that LINE_MATH uses. */
const glsl = {
  dot: (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0),
  length: (a) => Math.hypot(...a),
  mix: (a, b, t) => a.map((x, i) => x + (b[i] - x) * t),
  max: Math.max,
  abs: Math.abs,
  TURN: lines.TURN,
}
/** The functions the shader is built from, run as JavaScript. */
const math = Object.fromEntries(
  Object.entries(LINE_MATH).map(([name, f]) => {
    assert.ok(LINE_MATH_GLSL.includes(f.body), `the shader has ${name} as tested`)
    const body = f.body.replace(/\b(float|vec3) (?=\w+ =)/g, 'const ')
    const run = new Function(...Object.keys(glsl), ...f.params.map((p) => p[1]), body)
    return [name, (...args) => run(...Object.values(glsl), ...args)]
  }),
)
assert.ok(
  readFileSync(join(viewport, 'line-passes.ts'), 'utf8').includes('${LINE_MATH_GLSL}'),
  'the shader uses them',
)

const minus = (a, b) => a.map((x, i) => x - b[i])
/** What the shader draws for each triangle of a mesh, seen along `back`. */
const shaded = (mesh, back) => {
  const at = (list, v) => [...list.slice(3 * v, 3 * v + 3)]
  const drawn = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const v = mesh.indices.slice(t, t + 3)
    const p = v.map((i) => at(mesh.positions, i))
    const n = v.map((i) => at(mesh.normals, i))
    const g = n.map((x) => math.facing(x, back))
    const ends = []
    const lifts = []
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3
      if (g[i] > 0 !== g[j] > 0) ends.push(math.crossing(p[i], g[i], p[j], g[j]))
      lifts.push(math.lift(minus(p[j], p[i]), minus(n[j], n[i]), back))
    }
    if (ends.length) drawn.push({ ends, lift: Math.max(...lifts) })
  }
  return drawn
}
for (const view of [[0, -1, 0], back]) {
  // The same lines as on the CPU, in either direction along each.
  const cpu = lines.silhouettes(round, { back: view })
  const gpu = shaded(round, view).flatMap((d) => d.ends.flat())
  assert.equal(gpu.length, cpu.length)
  gpu.forEach((x, i) => near(x, cpu[i], 1e-9, 'the outline'))
}

/** How deep a point inside a polygonal cylinder is under its facets, toward `back`. */
const buried = (p, back, from, n) => {
  let out = 0
  for (let i = 0; i < n; i++) {
    const [a, b] = [i, i + 1].map((k) => from + (2 * Math.PI * k) / n)
    const middle = [Math.cos((a + b) / 2), Math.sin((a + b) / 2)]
    const facing = middle[0] * back[0] + middle[1] * back[1]
    const gap = R * Math.cos(Math.PI / n) - p[0] * middle[0] - p[1] * middle[1]
    if (facing <= 1e-12) continue
    const t = gap / facing
    const q = Math.atan2(p[1] + t * back[1], p[0] + t * back[0])
    // The facet that the line of sight leaves by.
    const off = Math.abs(((q - (a + b) / 2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
    if (off <= Math.PI / n + 1e-9) out = Math.max(out, t)
  }
  return out
}
for (const n of [12, 24, 36])
  for (let k = 0; k < 40; k++) {
    // Every way the facets can lie to a view that is square on or oblique.
    const from = (2 * Math.PI * k) / (40 * n)
    for (const tilt of [0, 0.5, 1]) {
      const eye = [0, -Math.cos(tilt), Math.sin(tilt)]
      for (const { ends, lift } of shaded(cylinder(from, 2 * Math.PI, 30, n), eye)) {
        for (const p of ends)
          assert.ok(
            lift >= buried(p, eye, from, n) - 1e-6,
            `an outline clears its facets: ${lift} < ${buried(p, eye, from, n)}`,
          )
        near(lift, 0, 2 * R * Math.sin(Math.PI / n), 'by no more than one of them')
      }
    }
  }
// However long: the axial part of a side is no part of the bend.
const most = (mesh, eye) => Math.max(...shaded(mesh, eye).map((d) => d.lift))
for (const eye of [[0, -1, 0], back])
  near(
    most(cylinder(0.05, 2 * Math.PI, 6000), eye),
    most(cylinder(0.05, 2 * Math.PI, 10), eye),
    1e-6,
    'the lift does not grow with length',
  )
// A bore's normals close in, and it is never raised out of the solid.
const bore = cylinder(0.05, 2 * Math.PI, 300)
bore.normals = bore.normals.map((x) => -x)
assert.ok(shaded(bore, [0, -1, 0]).length > 0)
assert.equal(most(bore, [0, -1, 0]), 0, 'a bore stays where it is')

// ---- What can be seen past faces ----

const sight = (...hits) =>
  lines.lineOfSight(
    hits.map(([style, depth]) => ({ style, depth })),
    1,
  )
const removed = 'hidden_lines_removed'
const visible = 'hidden_lines_visible'
let see = sight()
assert.equal(see.face, null)
assert.equal(see.see('shaded', 1e9), 'sight', 'nothing covers')
see = sight(['shaded', 10], ['wireframe', 20])
assert.equal(see.face, 0)
for (const style of ['wireframe', visible, removed, 'shaded'])
  assert.equal(see.see(style, 20), null, `${style} behind a shaded face`)
assert.equal(see.see('shaded', 10.9), 'sight', 'on the face')
see = sight(['wireframe', 10], ['shaded', 20], ['wireframe', 30])
assert.equal(see.face, 1, 'the first face that is drawn')
assert.equal(see.see('shaded', 20), 'sight', 'inside a wireframe body')
assert.equal(see.see('wireframe', 15), 'through')
assert.equal(see.see('wireframe', 30), null, 'but not behind what is in it')
see = sight(['wireframe', 10], ['wireframe', 30])
assert.equal(see.face, 0, 'the nearest when none is drawn')
assert.equal(see.see('wireframe', 30), 'through')
see = sight([removed, 10], [visible, 20], ['shaded', 30])
assert.equal(see.face, 0)
assert.equal(see.see(visible, 20), 'through', 'dashes show through unshaded faces')
assert.equal(see.see('wireframe', 20), null, 'plain lines do not')
assert.equal(see.see(visible, 40), null, 'and nothing through shaded ones')
assert.ok(lines.everDrawn(SHARP, 'removed') && lines.everDrawn(TANGENT, 'phantom'))
assert.ok(!lines.everDrawn(SEAM, 'visible') && !lines.everDrawn(TANGENT, 'removed'))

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

// ---- Sections and breaks ----

const cut = await load('cut-math')
const nearAll = (a, b, what) => a.forEach((v, i) => near(v, b[i], 1e-9, `${what} [${i}]`))
const base = { origin: [1, 2, 3], x_dir: [1, 0, 0], normal: [0, 0, 1] }
const quarter = Math.PI / 2
{
  const p = cut.placePlane(base, { offset: 5, rotation: [quarter, 0] })
  nearAll(p.normal, [0, -1, 0], 'turned about x')
  nearAll(p.origin, [1, -3, 3], 'moved along the turned normal')
  // About x first, then about the starting y.
  nearAll(cut.placePlane(base, { rotation: [0, quarter] }).normal, [1, 0, 0], 'turned about y')
  nearAll(cut.placePlane(base, { rotation: [quarter, quarter] }).normal, [0, -1, 0], 'both')
  const f = cut.placePlane(base, { offset: 5, flip: true })
  nearAll(f.origin, [1, 2, 8], 'a flip leaves the plane in place')
  nearAll(f.normal, [0, 0, -1], 'and hides the other side')
}
const zone = cut.zonePlanes([
  [0, 1, 2],
  [10, 20, 30],
])
nearAll(zone[2].normal, [0, -1, 0], 'low y faces out')
near(zone[5].origin[2], 30, 0, 'high z')

const gap = cut.readBreak({ normal: [2, 0, 0], start: 10, end: 60, gap: 5 })
for (const [t, drawn] of [
  [0, 0],
  [10, 10],
  [35, 12.5],
  [60, 15],
  [100, 55],
])
  near(cut.brokenAt(gap, t), drawn, 1e-9, `${t} along a break`)
for (const line of ['straight', 'zigzag', 'curved', 'jagged']) {
  const points = cut.breakProfile(line, 100, 4)
  near(points[0][0], -50, 1e-9, `${line} starts at one end`)
  near(points.at(-1)[0], 50, 1e-9, `${line} ends at the other`)
  assert.ok(
    points.every(([, off]) => Math.abs(off) <= 4 + 1e-9),
    `${line} stays within reach`,
  )
}

// A tube from 0 to 10 with its bore from 4 to 6.
const tube = [
  { distance: 0, leaving: false },
  { distance: 4, leaving: true },
  { distance: 6, leaving: false },
  { distance: 10, leaving: true },
]
for (const [t, inside] of [
  [-1, false],
  [2, true],
  [5, false],
  [8, true],
  [11, false],
])
  assert.equal(cut.insideAt(tube, t), inside, `inside a tube at ${t}`)
assert.equal(
  cut.insideAt([...tube, { distance: 10, leaving: true }], 5),
  false,
  'a ray along a shared side counts once',
)

// A closed tetrahedron, each face with its own points, and a lone triangle.
const corners = [
  [0, 0, 0],
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
]
const triangles = [
  [0, 2, 1],
  [0, 1, 3],
  [0, 3, 2],
  [1, 2, 3],
]
const lone = [
  [50, 0, 0],
  [60, 0, 0],
  [50, 10, 0],
]
assert.deepEqual(
  cut.closedFaces({
    positions: [...triangles.flatMap((t) => t.flatMap((i) => corners[i])), ...lone.flat()],
    indices: Array.from({ length: 15 }, (_, i) => i),
    faceRanges: [0, 1, 2, 3, 4, 5],
  }),
  [true, true, true, true, false],
  'only the solid can be capped',
)
assert.ok(cut.within(['1', '4'], [['1']]), 'inside a subassembly')
assert.ok(!cut.within(['1'], [['1', '4']]), 'not the whole for a part of it')
// ---- Effects while the view moves ----

const { AdaptiveQuality, STILL_MS } = await load('adaptive-quality')
/** For frames wanted right after one another: the browser is never ready before the next. */
const busy = () => {}
/** Move for `n` frames of `ms` each from `at`; the time after the last. */
const move = (quality, at, n, ms) => {
  for (let i = 0; i < n; i++) quality.frame((at += ms), true)
  return at
}
{
  const quick = new AdaptiveQuality(busy)
  move(quick, 0, 60, 1000 / 60)
  assert.ok(quick.full, '60 frames a second keep the effects')
  const enough = new AdaptiveQuality(busy)
  move(enough, 0, 60, 1000 / 31)
  assert.ok(enough.full, 'just over 30 frames a second keep them')

  const hiccup = new AdaptiveQuality(busy)
  let t = move(hiccup, 0, 10, 16)
  t = move(hiccup, t, 1, 60)
  move(hiccup, t, 10, 16)
  assert.ok(hiccup.full, 'one slow frame changes nothing')

  const slow = new AdaptiveQuality(busy)
  t = move(slow, 0, 3, 50)
  assert.ok(slow.full, 'not dropped at once')
  t = move(slow, t, 3, 50)
  assert.ok(!slow.full, 'dropped at 20 frames a second')
  t = move(slow, t, 20, 16)
  assert.ok(!slow.full, 'and not switched on and off in one movement')
  slow.frame(t + STILL_MS - 1, false)
  assert.ok(!slow.full, 'a pause between two frames is not standing still')
  slow.frame(t + STILL_MS, false)
  assert.ok(slow.full, 'restored when still')
  slow.frame(t + 1000, true)
  assert.ok(!slow.full, 'dropped from the first frame when moved again soon')
  slow.settle()
  assert.ok(slow.full, 'a picture is taken with everything')
  slow.frame(t + 60_000, true)
  assert.ok(slow.full, 'tried again after a while')

  const changed = new AdaptiveQuality(busy)
  t = move(changed, 0, 10, 50)
  changed.settle()
  changed.forget()
  changed.frame(t + 1000, true)
  assert.ok(changed.full, 'and as soon as the scene is another')
}
/** Whether effects stay on while the view moves `n` times, `gap` ms apart, in frames of `cost` ms. */
const keeps = (n, gap, cost) => {
  let ready = null
  const quality = new AdaptiveQuality((then) => (ready = then))
  let now = 1000
  for (let i = 0; i < n; i++) {
    quality.frame(now, true)
    // The browser is ready for another frame once this one is drawn.
    if (cost < gap) ready?.(now + cost)
    ready = null
    if (!quality.full) return false
    now += Math.max(gap, cost)
  }
  return true
}
assert.ok(keeps(5, 100, 5), 'five wheel notches on a fast graphics card')
assert.ok(keeps(200, 45, 16.7), 'a slow drag on a fast graphics card')
assert.ok(!keeps(20, 100, 60), 'a slow drag on a slow one')
assert.ok(!keeps(20, 16, 60), 'a quick drag on a slow one')
assert.ok(!keeps(20, 16, 600), 'or on one that takes most of a second')

// ---- Environments ----

const { ENVIRONMENT_NAMES, environmentPixels, horizonBrightness } = await load('environment-pixels')
const core = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../crates/of-model/src/display.rs'),
  'utf8',
)
const inCore = /ENVIRONMENTS: &\[&str\] = &\[([^\]]*)\]/.exec(core)[1].match(/\w+/g)
assert.deepEqual([...ENVIRONMENT_NAMES].sort(), inCore.sort(), "the core's environments")
/** Average brightness of the upper half, weighted by the solid angle, and the brightest spot. */
const lightOf = (name, w = 256, h = 128) => {
  const pixels = environmentPixels(name, w, h)
  assert.equal(pixels.length, 4 * w * h)
  assert.ok(
    pixels.every((v) => Number.isFinite(v) && v >= 0),
    `${name}: every pixel is light`,
  )
  let [sum, weight, top, at] = [0, 0, 0, 0]
  for (let i = 0; i < w * h; i++) {
    const row = Math.floor(i / w)
    const v = 0.2126 * pixels[4 * i] + 0.7152 * pixels[4 * i + 1] + 0.0722 * pixels[4 * i + 2]
    if (v > top) [top, at] = [v, i]
    if (row < h / 2) continue
    const k = Math.cos(((row + 0.5) / h - 0.5) * Math.PI)
    sum += v * k
    weight += k
  }
  const a = ((at % w) + 0.5) / w - 0.5
  const e = (Math.floor(at / w) + 0.5) / h - 0.5
  const [y, flat] = [Math.sin(e * Math.PI), Math.cos(e * Math.PI)]
  const brightest = [flat * Math.cos(a * 2 * Math.PI), y, flat * Math.sin(a * 2 * Math.PI)]
  return { mean: sum / weight, top, brightest }
}
for (const name of ENVIRONMENT_NAMES) {
  const { mean, top } = lightOf(name)
  const [low, high] = name === 'night' ? [0.03, 0.4] : [0.3, 2]
  assert.ok(mean > low && mean < high, `${name}: a usable amount of light: ${mean}`)
  assert.ok(top > 1.2, `${name}: something bright to reflect: ${top}`)
}
{
  // The bottom row comes first and u runs from atan2(z, x) = -π.
  const { brightest } = lightOf('outdoor')
  const sun = [0.5, 1, 0.7].map((v) => v / Math.hypot(0.5, 1, 0.7))
  assert.ok(brightest.reduce((s, v, i) => s + v * sun[i], 0) > 0.998, `the sun: ${brightest}`)
}
assert.ok(horizonBrightness('night') < 0.1 && horizonBrightness('outdoor') > 0.3, 'horizons')

console.log('Viewport display rules passed')
