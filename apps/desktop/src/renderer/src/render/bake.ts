/**
 * Lays textures and decals on triangles for the path tracer, which can only
 * look images up by UV. The viewport works each pixel's place out in its
 * shader; here the same formulas give the UVs of corners, and triangles are
 * split until straight lines between them are close enough. Also cuts
 * triangles by section planes. Imports only types.
 */
import type { MappingValues } from '../viewport/texture-mapping'

type V2 = [number, number]
type V3 = [number, number, number]

/** `texture-mapping.ts` numbers the kinds. */
const [SURFACE, PROJECTION, BOX, CYLINDRICAL] = [0, 1, 2, 3]
const BOX_TIE = 1e-4
const DECAL_FACING = 1e-4
/** A split triangle spans at most this much around a cylinder's axis, radians. */
const ARC = 0.07
/** Splitting stops at this many halvings, or at this share of a tile. */
const DEPTH = 6
const FINEST = 0.02

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a)
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : a
}

/** `v` in the mapping's frame. */
function inFrame(m: MappingValues, v: V3): V3 {
  const f = m.frame
  return [
    v[0] * f[0]! + v[1] * f[1]! + v[2] * f[2]!,
    v[0] * f[3]! + v[1] * f[4]! + v[2] * f[5]!,
    v[0] * f[6]! + v[1] * f[7]! + v[2] * f[8]!,
  ]
}
const toFrame = (m: MappingValues, p: V3): V3 => inFrame(m, sub(p, m.origin as V3))

/** The side of a mapping box a normal faces: an axis, and whether it is the negative one. */
function boxSide(k: V3): [axis: 0 | 1 | 2, negative: boolean] {
  const [x, y, z] = [Math.abs(k[0]), Math.abs(k[1]), Math.abs(k[2])]
  if (z >= x - BOX_TIE && z >= y - BOX_TIE) return [2, k[2] < 0]
  if (x >= y - BOX_TIE) return [0, k[0] < 0]
  return [1, k[1] < 0]
}

const azimuth = (q: V3) => (q[0] === 0 && q[1] === 0 ? 0 : Math.atan2(-q[0], q[1]))

/** The same angle, within half a turn of `near`. */
const unwrap = (angle: number, near: number) =>
  angle + Math.round((near - angle) / (2 * Math.PI)) * 2 * Math.PI

/**
 * Tiles at a point, as `mapUv` in the shader gives them. Corners of one
 * triangle share its `middle`, a point and normal: they are on one side of
 * the box and of the seam.
 */
export function mapPoint(
  m: MappingValues,
  p: V3,
  n: V3,
  surface: V2,
  middle: { p: V3; n: V3 } = { p, n },
): V2 {
  let mm: V2
  if (m.kind === SURFACE) mm = surface
  else {
    const q = toFrame(m, p)
    if (m.kind === PROJECTION) mm = [q[0], q[1]]
    else if (m.kind === BOX) {
      const [axis, negative] = boxSide(inFrame(m, middle.n))
      if (axis === 2) mm = [negative ? -q[0] : q[0], q[1]]
      else if (axis === 0) mm = [negative ? -q[1] : q[1], q[2]]
      else mm = [negative ? q[0] : -q[0], q[2]]
    } else {
      const angle = unwrap(azimuth(q), azimuth(toFrame(m, middle.p)))
      if (m.kind === CYLINDRICAL) mm = [angle * Math.hypot(q[0], q[1]), q[2]]
      else {
        const r = Math.hypot(...q)
        mm = r < 1e-12 ? [0, 0] : [angle * r, Math.asin(Math.min(1, Math.max(-1, q[2] / r))) * r]
      }
    }
  }
  const [c, s] = m.turn as V2
  const tiles: V2 = [
    (m.flip[0]! * (c * mm[0] + s * mm[1])) / m.size[0]!,
    (m.flip[1]! * (c * mm[1] - s * mm[0])) / m.size[1]!,
  ]
  return [tiles[0] - m.flip[0]! * m.offset[0]!, tiles[1] - m.flip[1]! * m.offset[1]!]
}

interface Corner {
  p: V3
  n: V3
  /** On the surface, mm. */
  s: V2
  /** In the image, tiles. */
  t: V2
  c: V3
}

const between = (a: Corner, b: Corner, f: number): Corner => {
  const mix = <T extends number[]>(x: T, y: T) => x.map((v, i) => v + (y[i]! - v) * f) as T
  return {
    p: mix(a.p, b.p),
    n: mix(a.n, b.n),
    s: mix(a.s, b.s),
    t: mix(a.t, b.t),
    c: mix(a.c, b.c),
  }
}

/** The part of a convex polygon where `keep` isn't negative. */
function clip(polygon: Corner[], keep: (c: Corner) => number): Corner[] {
  const depth = polygon.map(keep)
  if (depth.every((d) => d >= 0)) return polygon
  const out: Corner[] = []
  polygon.forEach((a, i) => {
    const j = (i + 1) % polygon.length
    const [da, db] = [depth[i]!, depth[j]!]
    if (da >= 0) out.push(a)
    if (da >= 0 !== db >= 0) out.push(between(a, polygon[j]!, da / (da - db)))
  })
  return out.length < 3 ? [] : out
}

type Triangle = [Corner, Corner, Corner]

const middleOf = (t: Corner[]) => ({
  p: [0, 1, 2].map((k) => (t[0]!.p[k]! + t[1]!.p[k]! + t[2]!.p[k]!) / 3) as V3,
  n: unit([0, 1, 2].map((k) => t[0]!.n[k]! + t[1]!.n[k]! + t[2]!.n[k]!) as V3),
})

/** How many times to halve a triangle so that UVs run straight across the pieces. */
function splits(m: MappingValues, t: Triangle): number {
  if (m.kind === SURFACE || m.kind === PROJECTION) return 0
  const longest = Math.max(...t.map((a, i) => Math.hypot(...sub(a.p, t[(i + 1) % 3]!.p))))
  const finest = FINEST * Math.min(m.size[0]!, m.size[1]!)
  const limit = Math.min(DEPTH, Math.max(0, Math.ceil(Math.log2(longest / finest))))
  if (m.kind === BOX) {
    const side = (c: Corner) => boxSide(inFrame(m, c.n)).join()
    return side(t[0]) === side(t[1]) && side(t[0]) === side(t[2]) ? 0 : limit
  }
  const q = t.map((c) => toFrame(m, c.p))
  let span = 0
  let around = 0
  for (let i = 0; i < 3; i++) {
    const [a, b] = [q[i]!, q[(i + 1) % 3]!]
    const turn = unwrap(azimuth(b), azimuth(a)) - azimuth(a)
    around += turn
    span = Math.max(span, Math.abs(turn))
    if (m.kind !== CYLINDRICAL)
      span = Math.max(span, Math.acos(Math.min(1, Math.max(-1, dot(unit(a), unit(b))))))
  }
  // Turning all the way: the axis runs through it.
  if (Math.abs(around) > 1) span = 2 * Math.PI
  return span > ARC ? Math.min(limit, Math.ceil(Math.log2(span / ARC))) : 0
}

function split(t: Triangle, times: number, out: Triangle[]): void {
  if (!times) {
    out.push(t)
    return
  }
  const [a, b, c] = t
  const [ab, bc, ca] = [between(a, b, 0.5), between(b, c, 0.5), between(c, a, 0.5)]
  for (const piece of [
    [a, ab, ca],
    [ab, b, bc],
    [ca, bc, c],
    [ab, bc, ca],
  ] as Triangle[])
    split(piece, times - 1, out)
}

/** The direction u runs over a triangle, and the side v is on; zeros where there is none. */
function tangent(t: Corner[]): [number, number, number, number] {
  const [a, b, c] = t as Triangle
  const [e1, e2] = [sub(b.p, a.p), sub(c.p, a.p)]
  const [u1, v1, u2, v2] = [b.t[0] - a.t[0], b.t[1] - a.t[1], c.t[0] - a.t[0], c.t[1] - a.t[1]]
  const det = u1 * v2 - u2 * v1
  const along = (x: number, y: number) =>
    unit([0, 1, 2].map((k) => (e1[k]! * x + e2[k]! * y) * Math.sign(det)) as V3)
  const u = along(v2, -v1)
  const v = along(-u2, u1)
  if (!det || !dot(u, u)) return [0, 0, 0, 0]
  return [...u, dot(cross(a.n, u), v) < 0 ? -1 : 1]
}

export interface Source {
  positions: ArrayLike<number>
  normals: ArrayLike<number> | null
  uvs: ArrayLike<number> | null
  colors: ArrayLike<number> | null
}

export interface Laying {
  mapping?: MappingValues | null
  /** Once, within its image, and only on faces turned to a projection; `t` is then in the image. */
  decal?: boolean
  /** Planes `[a, b, c, d]` in the shape's axes; `ax + by + cz + d >= 0` stays. */
  cuts?: ArrayLike<number>[]
  /** Moved out along the normals, mm. */
  lift?: number
}

/** Triangles with corners of their own. */
export interface Soup {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  /** For normal maps: `w` is the side of the bitangent. */
  tangents: Float32Array
  colors: Float32Array | null
}

export function lay(source: Source, indices: ArrayLike<number>, how: Laying): Soup {
  const { mapping, decal, cuts = [], lift = 0 } = how
  const at = (from: ArrayLike<number>, i: number): V3 => [
    from[3 * i]!,
    from[3 * i + 1]!,
    from[3 * i + 2]!,
  ]
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const tangents: number[] = []
  const colors: number[] = []
  const emit = (polygon: Corner[]) => {
    const t = mapping ? tangent(polygon) : [0, 0, 0, 0]
    for (let i = 2; i < polygon.length; i++)
      for (const c of [polygon[0]!, polygon[i - 1]!, polygon[i]!]) {
        const n = unit(c.n)
        positions.push(c.p[0] + n[0] * lift, c.p[1] + n[1] * lift, c.p[2] + n[2] * lift)
        normals.push(...n)
        uvs.push(...c.t)
        tangents.push(...t)
        if (source.colors) colors.push(...c.c)
      }
  }
  const facing = mapping && ([mapping.frame[6]!, mapping.frame[7]!, mapping.frame[8]!] as V3)
  const inImage = (piece: Corner[]): Corner[] => {
    let polygon = piece
    if (mapping!.kind === PROJECTION)
      polygon = clip(polygon, (c) => dot(c.n, facing!) - DECAL_FACING)
    for (const k of [0, 1] as const) {
      polygon = clip(polygon, (c) => c.t[k])
      polygon = clip(polygon, (c) => 1 - c.t[k])
    }
    return polygon
  }
  const pieces: Triangle[] = []
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const corners = [0, 1, 2].map((k): Corner => {
      const v = indices[i + k]!
      return {
        p: at(source.positions, v),
        n: source.normals ? at(source.normals, v) : [0, 0, 0],
        s: source.uvs ? [source.uvs[2 * v]!, source.uvs[2 * v + 1]!] : [0, 0],
        t: [0, 0],
        c: source.colors ? at(source.colors, v) : [1, 1, 1],
      }
    })
    if (!source.normals) {
      const [a, b, c] = corners as Triangle
      const n = unit(cross(sub(b.p, a.p), sub(c.p, a.p)))
      for (const corner of corners) corner.n = n
    }
    let polygon = corners
    for (const cut of cuts)
      polygon = clip(polygon, ({ p }) => cut[0]! * p[0] + cut[1]! * p[1] + cut[2]! * p[2] + cut[3]!)
    if (!mapping) {
      if (polygon.length) emit(polygon)
      continue
    }
    pieces.length = 0
    for (let k = 2; k < polygon.length; k++) {
      const triangle: Triangle = [polygon[0]!, polygon[k - 1]!, polygon[k]!]
      split(triangle, splits(mapping, triangle), pieces)
    }
    for (const piece of pieces) {
      const middle = middleOf(piece)
      let laid = piece.map((c): Corner => {
        const t = mapPoint(mapping, c.p, c.n, c.s, middle)
        return { ...c, t: decal ? [t[0] + 0.5, t[1] + 0.5] : t }
      })
      if (decal) laid = inImage(laid)
      if (laid.length) emit(laid)
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    tangents: new Float32Array(tangents),
    colors: source.colors ? new Float32Array(colors) : null,
  }
}
