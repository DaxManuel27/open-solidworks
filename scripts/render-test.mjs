// What renders and recordings are made with, which needs no window: image files
// read back, textures and decals laid on triangles, and a WebM's length.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { decodeBmp, decodePng, decodeTiff, jpegDpi } from './visuals/images.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** These modules import only types and Node's own, so each compiles on its own. */
const load = (path) => {
  const source = readFileSync(join(root, 'apps/desktop/src', `${path}.ts`), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  })
  return import(`data:text/javascript,${encodeURIComponent(outputText)}`)
}
const images = await load('main/image-encode')
const { lay, mapPoint } = await load('renderer/src/render/bake')
const { mappingValues } = await load('renderer/src/viewport/texture-mapping')
const { withDuration } = await load('renderer/src/render/webm')
const { sizeProblem } = await load('shared/render')
const near = (a, b, tolerance, what) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b} ± ${tolerance}`)

// ---- Image files ----

// Odd sizes, so that rows need padding.
const picture = (alpha) => {
  const [width, height] = [7, 5]
  const pixels = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++)
    pixels.set([(i * 37) % 256, (i * 91) % 256, 255 - i, alpha ? (i * 53) % 256 : 255], i * 4)
  return { width, height, pixels, dpi: 300 }
}
const overWhite = ({ pixels }) =>
  pixels.map((v, i) => {
    const a = pixels[i - (i % 4) + 3] / 255
    return i % 4 === 3 ? 255 : Math.round(v * a + 255 * (1 - a))
  })
for (const alpha of [false, true]) {
  const from = picture(alpha)
  for (const [name, file, wanted] of [
    ['PNG', decodePng(await images.encodePng(from)), from.pixels],
    ['TIFF', decodeTiff(images.encodeTiff(from)), from.pixels],
    ['BMP', decodeBmp(images.encodeBmp(from)), overWhite(from)],
  ]) {
    const what = `${name}, ${alpha ? 'clear' : 'opaque'}`
    assert.deepEqual([file.width, file.height], [7, 5], what)
    assert.deepEqual([...file.pixels], [...wanted], `${what}: pixels`)
    near(file.dpi, 300, 0.02, `${what}: dpi`)
  }
}
const opaque = picture(false)
const swapped = images.bitmap(opaque)
assert.deepEqual([...swapped.subarray(0, 4)], [opaque.pixels[2], opaque.pixels[1], 0, 255])
// A JPEG keeps all but its first header, which gets the resolution.
const scan = [0xff, 0xdb, 0, 3, 9]
const jfif = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
for (const header of [jfif, []]) {
  const jpeg = images.jpegWithDpi(Buffer.from([0xff, 0xd8, ...header, ...scan]), 300)
  assert.equal(jpegDpi(jpeg), 300)
  assert.deepEqual([...jpeg.subarray(20)], scan)
}
assert.throws(() => images.jpegWithDpi(Buffer.alloc(4), 300))
await assert.rejects(images.encodePng({ ...opaque, width: 8 }), /incomplete/)
assert.throws(() => images.encodeBmp({ ...opaque, dpi: 0 }), /resolution/)

// ---- Sizes ----

for (const [w, h] of [
  [16, 16],
  [3840, 2160],
  [7680, 4320],
  [16384, 2048],
])
  assert.equal(sizeProblem(w, h), null, `${w} × ${h}`)
assert.match(sizeProblem(16384, 16384), /268 megapixels.*at most 33.*7680 × 4320/)
assert.match(sizeProblem(8192, 8192), /67 megapixels/)
assert.match(sizeProblem(16385, 16), /at most 16384 pixels/)
for (const n of [0, -5, 1.5, NaN, Infinity, '64', undefined])
  assert.match(sizeProblem(n, 64), /whole pixels/, String(n))

// ---- Textures and decals on triangles ----

const { cases } = JSON.parse(
  readFileSync(join(root, 'crates/of-model/tests/fixtures/texture-mapping.json'), 'utf8'),
)
for (const { name, mapping, points } of cases)
  points.forEach((p, i) => {
    const uv = mapPoint(mappingValues(mapping), p.position, p.normal, p.surface_uv)
    uv.forEach((v, k) => near(v, p.uv[k], 1e-6, `${name}, point ${i}`))
  })

/** A square of `size` in z = 0, facing +z, as two triangles. */
const square = (size) => ({
  positions: [0, 0, 0, size, 0, 0, size, size, 0, 0, size, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: null,
  colors: null,
})
const SQUARE = [0, 1, 2, 0, 2, 3]
const areaOf = ({ positions: p }) => {
  let area = 0
  for (let i = 0; i < p.length; i += 9) {
    const [a, b] = [3, 6].map((o) => [0, 1, 2].map((k) => p[i + o + k] - p[i + k]))
    area +=
      Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) /
      2
  }
  return area
}
const projection = (more) =>
  mappingValues({
    kind: 'projection',
    origin: [5, 5, 0],
    axis: [0, 0, 1],
    up: [0, 1, 0],
    size: [4, 2],
    ...more,
  })

// A decal covers only its image, off the face by the lift.
const decal = lay(square(10), SQUARE, { mapping: projection(), decal: true, lift: 0.1 })
near(areaOf(decal), 8, 1e-4, 'the decal is as large as its image')
for (let i = 0; i < decal.positions.length / 3; i++) {
  const [x, y, z] = decal.positions.slice(3 * i, 3 * i + 3)
  near(z, 0.1, 1e-6, 'the lift')
  near(decal.uvs[2 * i], (x - 3) / 4, 1e-5, 'across the image')
  near(decal.uvs[2 * i + 1], (y - 4) / 2, 1e-5, 'up the image')
  assert.deepEqual([...decal.tangents.slice(4 * i, 4 * i + 4)], [1, 0, 0, 1])
}
// Not on faces turned away.
const away = { mapping: projection({ axis: [0, 0, -1] }), decal: true }
assert.equal(lay(square(10), SQUARE, away).positions.length, 0)

// Sections keep the positive side, and what is laid stays where it was.
const cut = { mapping: projection(), cuts: [[1, 0, 0, -7]] }
const kept = lay(square(10), SQUARE, cut)
near(areaOf(kept), 30, 1e-4, 'the part right of the plane')
for (let i = 0; i < kept.positions.length / 3; i++) {
  assert.ok(kept.positions[3 * i] >= 7 - 1e-6)
  near(kept.uvs[2 * i], (kept.positions[3 * i] - 5) / 4, 1e-5, 'mapped as uncut')
}
near(areaOf(lay(square(10), SQUARE, { cuts: [[-1, 0, 0, 7]] })), 70, 1e-4, 'the other part')

// A cylinder of 12 flat sides: in between corners, the texture is where the shader has it.
const around = mappingValues({
  kind: 'cylindrical',
  origin: [0, 0, 0],
  axis: [0, 0, 1],
  up: [0, 1, 0],
  size: [10, 10],
})
const N = 12
const [positions, normals, sides] = [[], [], []]
for (let i = 0; i <= N; i++)
  for (const z of [0, 10]) {
    const [c, s] = [Math.cos((2 * Math.PI * i) / N), Math.sin((2 * Math.PI * i) / N)]
    positions.push(10 * c, 10 * s, z)
    normals.push(c, s, 0)
    if (i < N && !z) sides.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3)
  }
const pipe = lay({ positions, normals, uvs: null, colors: null }, sides, { mapping: around })
assert.ok(pipe.positions.length / 9 > sides.length / 3, 'split')
for (let t = 0; t < pipe.positions.length / 9; t++) {
  const mean = (a, n) =>
    Array.from(
      { length: n },
      (_, k) => (a[n * 3 * t + k] + a[n * (3 * t + 1) + k] + a[n * (3 * t + 2) + k]) / 3,
    )
  const [p, n, uv] = [mean(pipe.positions, 3), mean(pipe.normals, 3), mean(pipe.uvs, 2)]
  const wanted = mapPoint(around, p, n, [0, 0])
  // The seam may put it a whole turn off.
  const turn = (2 * Math.PI * Math.hypot(p[0], p[1])) / 10
  const off = uv[0] - wanted[0]
  near(off - Math.round(off / turn) * turn, 0, 0.01, `the middle of triangle ${t}, across`)
  near(uv[1], wanted[1], 1e-4, `the middle of triangle ${t}, up`)
}

// ---- The length of a recording ----

const element = (id, body) => [...id, 0x80 | body.length, ...body]
const SCALE = element([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40])
const head = element([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3])
// A live stream: its segment has no known size.
const segment = [0x18, 0x53, 0x80, 0x67, 0x01, ...Array(7).fill(0xff)]
const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x82, 5, 6]
const INFO = [0x15, 0x49, 0xa9, 0x66]
const video = Uint8Array.from([...head, ...segment, ...element(INFO, SCALE), ...cluster])
const timed = withDuration(video, 12.5)
assert.equal(timed.length, video.length + 11 + 7, 'one element more, and a longer size')
const at = Buffer.from(timed).indexOf(Buffer.from([0x44, 0x89, 0x88]))
assert.equal(Buffer.from(timed).readDoubleBE(at + 3), 12500)
assert.deepEqual([...timed.slice(-cluster.length)], cluster)
assert.deepEqual(withDuration(timed, 3), timed, 'a length that is there stays')
const junk = Uint8Array.of(0, 1, 2)
assert.equal(withDuration(junk, 3), junk)

console.log('Render tests passed')
