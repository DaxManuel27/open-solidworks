// Texture mapping, appearances and decals.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import ts from 'typescript'
import { near, nearVec, unit, dot, viewportKit } from './kit.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** The shader's mapping formulas, run on the GPU, against the core's test vectors. */
export async function textureMapping({ js }) {
  console.log('Visuals smoke: texture mapping in the shader')
  const source = readFileSync(
    join(root, 'apps/desktop/src/renderer/src/viewport/texture-mapping.ts'),
    'utf8',
  )
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  })
  const { MAPPING_GLSL, mappingValues } = await import(
    `data:text/javascript,${encodeURIComponent(outputText)}`
  )
  const { cases } = JSON.parse(
    readFileSync(join(root, 'crates/of-model/tests/fixtures/texture-mapping.json'), 'utf8'),
  )
  const vertex = `#version 300 es
    precision highp float;
    in vec3 position; in vec3 normal; in vec2 surface; in vec3 dp; in vec2 ds;
    out vec2 at; out vec2 stepped; out float faces;
    ${MAPPING_GLSL}
    uniform Mapping mapping;
    void main() {
      at = mapUv(mapping, position, normal, surface);
      stepped = mapStep(mapping, position, normal, dp, ds);
      faces = decalFaces(mapping, normal) ? 1.0 : 0.0;
      gl_Position = vec4(0.0);
    }`
  const run = (mapping, points) =>
    js(`(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      const program = gl.createProgram()
      for (const [type, text] of [[gl.VERTEX_SHADER, ${JSON.stringify(vertex)}],
        [gl.FRAGMENT_SHADER, '#version 300 es\\nvoid main() {}']]) {
        const shader = gl.createShader(type)
        gl.shaderSource(shader, text)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
        gl.attachShader(program, shader)
      }
      gl.transformFeedbackVaryings(program, ['at', 'stepped', 'faces'], gl.INTERLEAVED_ATTRIBS)
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
      gl.useProgram(program)
      const m = ${JSON.stringify(mappingValues(mapping))}
      const at = (name) => gl.getUniformLocation(program, 'mapping.' + name)
      gl.uniform1i(at('kind'), m.kind)
      gl.uniform3fv(at('origin'), m.origin)
      gl.uniformMatrix3fv(at('frame'), false, m.frame)
      for (const name of ['size', 'turn', 'offset', 'flip']) gl.uniform2fv(at(name), m[name])
      const points = ${JSON.stringify(points)}
      for (const [name, size] of [['position', 3], ['normal', 3], ['surface', 2], ['dp', 3], ['ds', 2]]) {
        const where = gl.getAttribLocation(program, name)
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points.flatMap((p) => p[name])), gl.STATIC_DRAW)
        gl.enableVertexAttribArray(where)
        gl.vertexAttribPointer(where, size, gl.FLOAT, false, 0, 0)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null)
      const out = new Float32Array(points.length * 5)
      const buffer = gl.createBuffer()
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer)
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, out.byteLength, gl.STATIC_READ)
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer)
      gl.enable(gl.RASTERIZER_DISCARD)
      gl.beginTransformFeedback(gl.POINTS)
      gl.drawArrays(gl.POINTS, 0, points.length)
      gl.endTransformFeedback()
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out)
      const error = gl.getError()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      if (error) throw new Error('GL error ' + error)
      return points.map((_, i) => [...out.slice(5 * i, 5 * i + 5)])
    })()`)

  const checked = { points: 0, steps: 0 }
  for (const { name, mapping, points } of cases) {
    // Every point with a small step along each axis, then from either end of a longer one.
    const reach = 0.2
    const steps = points.flatMap((p) =>
      [0, 1, 2].map((axis) => ({
        position: p.position,
        normal: p.normal,
        surface: p.surface_uv,
        dp: [0, 1, 2].map((i) => (i === axis ? reach : 0)),
        ds: [reach * (axis + 1), -reach],
      })),
    )
    const moved = (sign) => (s) => ({
      ...s,
      position: s.position.map((x, c) => x + sign * s.dp[c]),
      surface: s.surface.map((x, c) => x + sign * s.ds[c]),
    })
    const got = await run(mapping, [...steps, ...steps.map(moved(-1)), ...steps.map(moved(1))])
    const tile = Math.min(...mapping.size)
    const z = unit(mapping.axis)
    points.forEach((p, i) => {
      const what = `${name}, point ${i}`
      const [u, v, , , faces] = got[3 * i]
      nearVec([u, v], p.uv, 1e-4, what)
      if (p.decal_uv) {
        nearVec([u + 0.5, v + 0.5], p.decal_uv, 1e-4, `${what}: decal`)
        assert.equal(!!faces, p.decal_faces, `${what}: facing`)
      }
      checked.points++
      // Beside the axis of a wrapped mapping directions change too fast to compare.
      const d = p.position.map((x, k) => x - mapping.origin[k])
      if (Math.hypot(...d.map((x, k) => x - z[k] * dot(d, z))) < 1) return
      for (let k = 3 * i; k < 3 * i + 3; k++) {
        const [a, b] = [got[steps.length + k], got[2 * steps.length + k]]
        const slope = [0, 1].map((c) => (b[c] - a[c]) / 2)
        // The two ends may be on either side of the seam; the step never jumps.
        if (Math.hypot(...slope) > 1 / tile) {
          assert.ok(Math.hypot(...got[k].slice(2, 4)) < 1 / tile, `${what}: a step at the seam`)
          continue
        }
        nearVec(got[k].slice(2, 4), slope, 0.02 / tile, `${what}: step ${k % 3}`)
        checked.steps++
      }
    })
  }
  assert.ok(checked.points > 50 && checked.steps > 100, JSON.stringify(checked))
}

/** An RGBA PNG of `size` pixels a side, from `at(x, y)`, y down. */
export function png(size, at) {
  const crc = (bytes) => {
    let c = ~0
    for (const b of bytes) {
      c ^= b
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6], 8)
  const rows = Array.from({ length: size }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: size }, (_, x) => at(x, y)).flat()]),
  )
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Colours at model points, as `[r, g, b, a]`, and what reads them. */
export function eyes(kit) {
  const { nav } = kit
  const colors = (points) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      return ${JSON.stringify(points)}.map((p) => {
        const s = e.toScreen(v.target.clone().set(...p)), b = new Uint8Array(4)
        gl.readPixels(Math.floor(s.x * r), Math.floor((e.viewSize.height - s.y) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
        return [...b]
      })
    })()`)
  const color = async (p) => (await colors([p]))[0]
  return { color, colors }
}
const channel = { red: 0, green: 1, blue: 2 }
export const isColor = (name, c, what) => {
  const k = channel[name]
  const others = [0, 1, 2].filter((i) => i !== k).map((i) => c[i])
  assert.ok(c[k] > 60 && c[k] > 1.6 * Math.max(...others), `${what} is ${name}: ${c}`)
}
export const isGrey = (c, what) =>
  assert.ok(Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3)) < 30, `${what} is grey: ${c}`)

/** Off the model, so that nothing is highlighted under the cursor. */
export const leave = async ({ canvas, input, frame }) => {
  input('mouseMove', canvas.x + 4, canvas.y + canvas.h / 2)
  await frame()
}

const paint = (color, more = {}) => ({ name: 'Paint', color, roughness: 0.8, ...more })
const RED = paint([0.8, 0.02, 0.02])
const GREEN = paint([0.02, 0.6, 0.05])
const BLUE = paint([0.03, 0.08, 0.8])

export async function appearances(context) {
  const { js, call, click, wait } = context
  console.log('Visuals smoke: appearances, textures, decals')
  const kit = await viewportKit(context)
  const { menu, nav, noErrors, pose, shot, store, view } = kit
  const { color, colors } = eyes(kit)
  const edit = async (method, params) => {
    await store(
      `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
    )
    await kit.frame()
  }
  const loaded = () => wait(() => nav('e.textures.loading === 0'), 'the textures')

  // A block, and a cylinder beside it as a second body.
  await store(`s.run('doc.new').then(() => true)`)
  const extruded = async (op) => {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 }, merge: false },
    })
  }
  await extruded({ op: 'rectangle', a: [0, 0], b: [60, 40] })
  await extruded({ op: 'add_circle', center: { at: [100, 20] }, radius: 15 })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  const topology = await call('doc.topology')
  const faceAt = (x, y, z) =>
    topology.faces.find((f) => f.centroid.every((c, i) => Math.abs(c - [x, y, z][i]) < 0.1)).ref
  const top = faceAt(30, 20, 20)
  const right = faceAt(60, 20, 10)
  const round = topology.faces.find((f) => Math.abs(f.radius - 15) < 0.01).ref
  const block = await store('s.scene.bodies.find((b) => b.faces.length === 6).id')
  const mesh = await nav('e.body.mesh.geometry.uuid')
  const scene = `window.__smokeScene = s.scene`
  await store(`(${scene}, true)`)

  const at = { top: [20, 25, 20], right: [60, 20, 10], front: [30, 0, 10], cylinder: [100, 20, 20] }
  await leave(kit)
  await view('iso')
  isGrey(await color(at.top), 'a plain face')
  await shot('look-default')

  // The surroundings light the model again after the GPU was reset.
  const lit = await color(at.top)
  await js(`new Promise((done, fail) => {
    const { renderer, canvas } = window.__openforgeNavigation.getState().tools.engine
    const lose = renderer.getContext().getExtension('WEBGL_lose_context')
    canvas.addEventListener('webglcontextlost', () => setTimeout(() => lose.restoreContext(), 50), { once: true })
    canvas.addEventListener('webglcontextrestored', () => done(true), { once: true })
    setTimeout(() => fail(new Error('the context did not come back')), 10000)
    lose.loseContext()
  })`)
  await kit.frame()
  nearVec(await color(at.top), lit, 3, 'the same light after a lost context')

  // The priority: part, body, feature, face.
  await edit('appearance.assign', { targets: [{ type: 'part' }], appearance: GREEN })
  isColor('green', await color(at.cylinder), 'the part')
  isColor('green', await color(at.top), 'the part')
  await edit('appearance.assign', { targets: [{ type: 'body', body: block }], appearance: BLUE })
  isColor('blue', await color(at.top), 'the body')
  isColor('green', await color(at.cylinder), 'the other body')
  await edit('appearance.assign', { targets: [{ type: 'face', face: top }], appearance: RED })
  isColor('red', await color(at.top), 'the face')
  isColor('blue', await color(at.right), 'the face beside it')
  await shot('look-priority')
  await store(`s.undo().then(() => true)`)
  await kit.frame()
  isColor('blue', await color(at.top), 'the face after undo')
  await store(`s.redo().then(() => true)`)
  await kit.frame()
  isColor('red', await color(at.top), 'the face after redo')

  // An edit is in the first picture after the store has it, over the same mesh and shader.
  await wait(() => nav('e.frame === 0'), 'the view rests')
  const first = await js(`(async () => {
    const e = window.__openforgeNavigation.getState().tools.engine
    const s = window.__openforgeStore.getState()
    const material = e.body.mesh.material[8], version = material.version, drawn = []
    const draw = e.draw
    e.draw = function () { drawn.push(e.look.appearance_table.map((a) => a.color[1])); draw.call(e) }
    const edited = new Promise((done) => {
      const stop = window.__openforgeStore.subscribe((now, was) => {
        if (now.snapshot !== was.snapshot) { stop(); drawn.length = 0; requestAnimationFrame(() => requestAnimationFrame(done)) }
      })
    })
    await s.editDisplay('appearance.assign', ${JSON.stringify({
      targets: [{ type: 'face', face: top }],
      appearance: paint([0.5, 0.5, 0.02]),
    })})
    await edited
    e.draw = draw
    return { drawn, same: material === e.body.mesh.material[8] && material.version === version }
  })()`)
  assert.ok(first.drawn.length > 0, 'the edit is drawn')
  assert.ok(first.drawn[0].includes(0.5), `the first frame has it: ${JSON.stringify(first)}`)
  assert.ok(first.same, 'the material is kept')

  // A checker by projection: which square each point is in follows from the mapping.
  const checker = (mapping) => ({
    ...paint([1, 1, 1]),
    texture: { type: 'builtin', name: 'checker' },
    mapping: { kind: 'projection', size: [20, 20], ...mapping },
  })
  const onTop = async (mapping) => {
    await edit('appearance.assign', {
      targets: [{ type: 'face', face: top }],
      appearance: checker(mapping),
    })
    await loaded()
    await kit.frame()
  }
  await view('front')
  await onTop({})
  // The four squares of the tile from (20, 0) to (40, 20).
  const squares = [
    [25, 5, 20],
    [35, 5, 20],
    [25, 15, 20],
    [35, 15, 20],
  ]
  const light = async (points) => (await colors(points)).map((c) => c[1])
  const plain = await light(squares)
  assert.ok(Math.abs(plain[0] - plain[1]) > 60, `a checker: ${plain}`)
  near(plain[0], plain[3], 12, 'squares across')
  near(plain[1], plain[2], 12, 'the other squares across')
  const version = await nav('e.looks.table.map((m) => m.version)')
  await onTop({ offset: [0.5, 0] })
  const shifted = await light(squares)
  near(shifted[0], plain[1], 12, 'half a tile along swaps the squares')
  near(shifted[1], plain[0], 12, 'and the ones beside them')
  await onTop({ size: [40, 40] })
  const large = await light(squares)
  near(large[0], large[2], 12, 'a tile twice the size')
  assert.ok(Math.abs(large[0] - plain[0]) < 12 || Math.abs(large[0] - plain[1]) < 12)
  assert.deepEqual(
    await nav('e.looks.table.map((m) => m.version)'),
    version,
    'dragging a mapping never compiles a shader',
  )
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'nor uploads a mesh')
  assert.ok(await store('s.scene === window.__smokeScene'), 'nor sends a scene')

  // Every kind of mapping on the cylinder and block, with finishes, to look at.
  await edit('appearance.clear', { all: true })
  await view('iso')
  for (const [face, kind, axis] of [
    [round, 'cylindrical', [0, 0, 1]],
    [top, 'surface', [0, 0, 1]],
    [right, 'box', [0, 0, 1]],
  ])
    await edit('appearance.assign', {
      targets: [{ type: 'face', face }],
      appearance: checker({
        kind,
        axis,
        origin: kind === 'cylindrical' ? [100, 20, 0] : [0, 0, 0],
      }),
    })
  await loaded()
  await shot('look-mappings')
  const side = Array.from({ length: 24 }, (_, i) => {
    const a = -0.7 + (i * 1.4) / 23
    return [100 + 15 * Math.cos(a), 20 + 15 * Math.sin(a), 15]
  })
  const wrapped = await light(side)
  assert.ok(
    Math.max(...wrapped) - Math.min(...wrapped) > 60,
    `squares round the cylinder: ${wrapped}`,
  )

  // Library finishes: metal, wood, glass, relief.
  await edit('appearance.clear', { all: true })
  await edit('appearance.assign', { targets: [{ type: 'part' }], library: 'Brushed Aluminum' })
  await edit('appearance.assign', { targets: [{ type: 'face', face: top }], library: 'Oak' })
  await loaded()
  await kit.frame()
  const oak = await color(at.top)
  assert.ok(oak[0] > oak[2] + 25, `oak is brown: ${oak}`)
  await shot('look-library')
  await edit('appearance.assign', { targets: [{ type: 'part' }], library: 'Knurled Steel' })
  await edit('appearance.assign', {
    targets: [{ type: 'face', face: top }],
    appearance: {
      ...paint([0.7, 0.3, 0.2]),
      roughness: 0.4,
      bump_map: { type: 'builtin', name: 'diamond_plate' },
      mapping: { kind: 'projection', size: [30, 30] },
    },
  })
  await loaded()
  await shot('look-relief')
  const relief = await light(Array.from({ length: 40 }, (_, i) => [5 + i * 1.25, 25, 20]))
  assert.ok(Math.max(...relief) - Math.min(...relief) > 15, `a height map shows: ${relief}`)
  await edit('appearance.assign', {
    targets: [{ type: 'body', body: block }],
    library: 'Green Glass',
  })
  await edit('appearance.clear', { targets: [{ type: 'face', face: top }] })
  await shot('look-glass')
  await edit('appearance.assign', {
    targets: [{ type: 'body', body: block }],
    appearance: paint([0.8, 0.02, 0.02], { opacity: 0.3 }),
  })
  const [clear] = await colors([at.top])
  assert.ok(clear[3] < 250, `see-through: ${clear}`)
  await shot('look-opacity')

  // Styles still win, and the look is there again afterwards.
  await edit('appearance.clear', { all: true })
  await edit('appearance.assign', { targets: [{ type: 'part' }], appearance: RED })
  await menu('Display Style', 'Hidden Lines Removed')
  await pose()
  assert.ok((await color(at.top))[3] < 20, 'line styles have no appearance')
  await menu('Display Style', 'Shaded with Edges')
  await pose()
  isColor('red', await color(at.top), 'shaded again')

  // A decal: an image with a clear left half, blue at the bottom right, green above it.
  const image = png(16, (x, y) =>
    x < 8 ? [255, 0, 0, 0] : y < 8 ? [0, 200, 0, 255] : [0, 0, 255, 255],
  )
  const { texture } = await call('appearance.texture.add', {
    data: image.toString('base64'),
    name: 'halves.png',
  })
  const stored = { type: 'stored', id: texture.id }
  await edit('appearance.decal.add', {
    image: stored,
    faces: [top],
    mask: { type: 'image_alpha' },
    mapping: {
      kind: 'projection',
      origin: [30, 20, 20],
      axis: [0, 0, 1],
      up: [0, 1, 0],
      size: [40, 20],
    },
  })
  await loaded()
  await kit.frame()
  const decal = { clear: [20, 25, 20], green: [40, 25, 20], blue: [40, 15, 20], out: [55, 35, 20] }
  isColor('red', await color(decal.clear), 'where the image is clear')
  isColor('green', await color(decal.green), "the image's upper half")
  isColor('blue', await color(decal.blue), "the image's lower half")
  isColor('red', await color(decal.out), 'outside the image')
  await shot('decal')
  const { id } = await store('s.snapshot.look.decals[0]')
  const update = (params) => edit('appearance.decal.update', { id, ...params })
  await update({ mask: { type: 'none' } })
  isColor('red', await color(decal.clear), 'the whole image, red under its clear half')
  await update({ mask: { type: 'color', color: [0, 0, 1], tolerance: 0.1 } })
  isColor('red', await color(decal.blue), 'blue is masked')
  isColor('green', await color(decal.green), 'green is not')
  // Half a tile up: green now covers what blue did.
  await update({
    mask: { type: 'image_alpha' },
    mapping: {
      kind: 'projection',
      origin: [30, 10, 20],
      axis: [0, 0, 1],
      up: [0, 1, 0],
      size: [40, 20],
    },
  })
  isColor('green', await color(decal.blue), 'the decal moved')
  await update({ opacity: 0.4 })
  const blend = await color(decal.blue)
  assert.ok(blend[0] > 60 && blend[1] > 40, `a see-through decal: ${blend}`)
  await update({ opacity: 1 })

  // It is hidden with its type, by itself, and in line styles, and never picked.
  const toggle = async () => {
    await click('Hide/Show Types')
    await click('Decals')
    await js(
      `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    )
  }
  await toggle()
  await wait(() => store('s.snapshot.display.hidden_types.decals === true'), 'stored')
  await kit.frame()
  isColor('red', await color(decal.blue), 'decals are hidden')
  await toggle()
  await wait(() => store('!s.snapshot.display.hidden_types.decals'), 'stored')
  await kit.frame()
  isColor('green', await color(decal.blue), 'and shown again')
  await update({ hidden: true })
  isColor('red', await color(decal.blue), 'a hidden decal')
  await update({ hidden: false })

  // Selecting a face shows through its decal, and an analysis takes its place.
  const { index } = await call('select.locate', { ref: top })
  await store(`s.pick({ kind: 'face', index: ${index} }, false).then(() => true)`)
  await kit.frame()
  isColor('blue', await color(decal.out), 'a selected face')
  const under = await color(decal.blue)
  assert.ok(under[2] > under[0], `the selection shows through the decal: ${under}`)
  await shot('decal-selected')
  await store(`(s.clearSelection(), true)`)
  await store(`(s.setAnalysis({ faces: { ${index}: 0x2040ff }, legend: [] }), true)`)
  await kit.frame()
  isColor('blue', await color(decal.blue), 'an analysis')
  isColor('blue', await color(decal.out), 'an analysis')
  isColor('red', await color(at.right), 'faces the analysis leaves out')
  await store(`(s.setAnalysis(null), true)`)
  await kit.frame()
  isColor('green', await color(decal.blue), 'the decal after the analysis')

  // On a cylinder the image bends round, and doesn't show on the far side.
  await edit('appearance.decal.add', {
    image: stored,
    faces: [round],
    mask: { type: 'image_alpha' },
    mapping: {
      kind: 'cylindrical',
      origin: [100, 20, 10],
      axis: [0, 0, 1],
      up: [1, 0, 0],
      size: [24, 12],
    },
  })
  await kit.frame()
  await view('right')
  await shot('decal-cylinder')
  const around = (a, z) => [100 + 15 * Math.cos(a), 20 + 15 * Math.sin(a), z]
  // Right of the image, seen from outside with +Z up, is +Y.
  isColor('green', await color(around(0.4, 13)), 'the upper half')
  isColor('blue', await color(around(0.4, 7)), 'the lower half')
  isColor('red', await color(around(-0.4, 13)), 'the clear half')
  isColor('red', await color(around(0.4, 18)), 'above the image')

  // Decals survive a rebuild: a new mesh arrives with its look.
  await call('feature.add', {
    feature: { type: 'plane', mode: 'offset', reference: { type: 'front_plane' }, distance: 60 },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await kit.frame()
  isColor('green', await color(around(0.4, 13)), 'the decal after a rebuild')
  assert.equal(await store('s.snapshot.look === undefined'), true, 'it came with the scene')

  // Mesh bodies take appearances too.
  await call('feature.add', { feature: { type: 'convert_to_mesh', body: block } })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => nav('e.meshBodies.length === 1'), 'a mesh body')
  await view('iso')
  isColor('red', await color(at.top), "a mesh body in the part's appearance")
  await edit('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: checker({ kind: 'surface' }),
  })
  await loaded()
  await kit.frame()
  const facets = await light(squares)
  assert.ok(Math.max(...facets) - Math.min(...facets) > 60, `a mesh body is textured: ${facets}`)
  await shot('look-mesh-body')
  await noErrors('appearances')
}

export async function componentLooks(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: appearances of components')
  const kit = await viewportKit(context)
  const { menu, nav, noErrors, pose, shot, store, view } = kit
  const { color } = eyes(kit)
  const edit = async (method, params) => {
    await store(
      `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
    )
    await kit.frame()
  }

  await store(`s.newDoc().then(() => true)`)
  const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 } },
  })
  const { ref: top } = (await call('doc.topology')).faces.find((f) => f.centroid[2] > 19.9)
  await call('appearance.assign', { targets: [{ type: 'part' }], appearance: GREEN })
  await call('appearance.assign', { targets: [{ type: 'face', face: top }], appearance: RED })
  const { texture } = await call('appearance.texture.add', {
    data: png(8, () => [0, 0, 255, 255]).toString('base64'),
    name: 'blue.png',
  })
  await call('appearance.decal.add', {
    image: { type: 'stored', id: texture.id },
    faces: [top],
    mapping: { kind: 'projection', origin: [45, 30, 20], size: [20, 10] },
  })
  const path = join(temp, 'visuals-looks.ofp')
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const x of [0, 100])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await store(`(s.selectComponents([]), true)`)
  await view('iso')
  await wait(() => nav('e.textures.loading === 0'), 'the decal')
  // A highlight borrows the part's buffers, and gives them back.
  const [x, y] = await kit.onScreen([15, 10, 20])
  kit.input('mouseMove', x, y)
  await wait(() => nav('n.tools.assembly.overlay.children.length === 1'), 'a highlight')
  await kit.frame()
  await leave(kit)
  await wait(() => nav('n.tools.assembly.overlay.children.length === 0'), 'no highlight')
  await kit.frame()
  const spots = { top: [15, 10, 20], side: [60, 20, 10], decal: [45, 30, 20] }
  const second = Object.fromEntries(
    Object.entries(spots).map(([k, [x, y, z]]) => [k, [x + 100, y, z]]),
  )
  for (const s of [spots, second]) {
    isColor('red', await color(s.top), "the part's own face")
    isColor('green', await color(s.side), "the part's own appearance")
    isColor('blue', await color(s.decal), "the part's own decal")
  }
  const key = await store('s.asmScene.instances[1].key')
  await store(`(window.__smokeScene = s.asmScene, true)`)
  await edit('appearance.assign', { components: [key], appearance: paint([0.6, 0.6, 0.02]) })
  const own = await color(second.top)
  assert.ok(own[0] > 60 && own[1] > 60 && own[2] < own[0] / 2, `an override covers it all: ${own}`)
  isColor('red', await color(spots.top), 'the other keeps its own')
  isColor('blue', await color(second.decal), 'decals stay on')
  assert.ok(await store('s.asmScene === window.__smokeScene'), 'no scene was sent')
  await shot('look-components')

  // Selection, styles and hidden types.
  await store(`(s.selectComponents([${JSON.stringify(key)}]), true)`)
  await kit.frame()
  const tint = await color(second.top)
  assert.ok(tint[2] > tint[0] + 40, `a selected component: ${tint}`)
  await store(`(s.selectComponents([]), true)`)
  await menu('Display Style', 'Hidden Lines Removed')
  await pose()
  assert.ok((await color(second.decal))[3] < 20, 'no decals or appearances in line styles')
  await menu('Display Style', 'Shaded with Edges')
  await pose()
  isColor('blue', await color(second.decal), 'shaded again')
  await click('Hide/Show Types')
  await click('Decals')
  await js(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
  )
  await wait(() => store('s.assembly.display.hidden_types.decals === true'), 'stored')
  await kit.frame()
  isColor('red', await color(spots.decal), 'decals are hidden')
  for (let i = 0; i < 4; i++) await store(`s.undo().then(() => true)`)
  await kit.frame()
  isColor('red', await color(second.top), 'the override is undone')
  assert.equal(await store('s.asmScene.instances.length'), 2, 'the components stay drawn')
  await noErrors('component appearances')
  await store(`s.newDoc().then(() => true)`)
  await pose()
}
