/**
 * The geometry of section views and model breaks, without any graphics: where
 * section planes end up, what a break does to positions, and which faces
 * close a solid. Type imports only, so `scripts/viewport-test.mjs` can load it.
 */
import type { ModelBreak, ModelBreakLine, SectionPlane } from '../../../shared/tools.gen'

export type V3 = [number, number, number]

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const along = (p: V3, d: V3, t: number): V3 => [
  p[0] + d[0] * t,
  p[1] + d[1] * t,
  p[2] + d[2] * t,
]
const unit = (a: V3): V3 => along([0, 0, 0], a, 1 / (Math.hypot(...a) || 1))

/** Turn `v` about the unit `axis`. */
export function turn(v: V3, axis: V3, angle: number): V3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const w = cross(axis, v)
  const k = dot(axis, v) * (1 - c)
  return [0, 1, 2].map((i) => v[i]! * c + w[i]! * s + axis[i]! * k) as V3
}

/** A plane with an X direction; the normal of a cut points at its hidden side. */
export interface Frame {
  origin: V3
  x_dir: V3
  normal: V3
}

/** Where a section plane ends up, and what a drag of it turns and moves along. */
export interface Placed extends Frame {
  /** The way its offset goes, whether flipped or not. */
  forward: V3
  /** The axes its two rotations turn it about now. */
  axes: [V3, V3]
}

/**
 * Apply a section plane's settings to the plane it starts at, as the core's
 * `section_view::place` does: turn about X, then about the starting Y, then
 * move along the turned normal. A drag needs no answer from the core.
 */
export function placePlane(base: Frame, p: SectionPlane): Placed {
  const x = unit(base.x_dir)
  const n = unit(base.normal)
  const y = cross(n, x)
  const [a, b] = p.rotation ?? [0, 0]
  const forward = turn(turn(n, x, a), y, b)
  const x_dir = turn(x, y, b)
  return {
    origin: along(base.origin, forward, p.offset ?? 0),
    x_dir,
    normal: p.flip ? along([0, 0, 0], forward, -1) : forward,
    forward,
    axes: [x_dir, y],
  }
}

/** The six sides of a zone, facing out: min x, max x, min y, max y, min z, max z. */
export function zonePlanes([lo, hi]: [V3, V3]): Frame[] {
  const middle = along(along([0, 0, 0], lo, 0.5), hi, 0.5)
  return [0, 1, 2].flatMap((axis) =>
    ([lo, hi] as const).map((corner, side) => {
      const origin: V3 = [...middle]
      origin[axis] = corner[axis]!
      const normal: V3 = [0, 0, 0]
      normal[axis] = side ? 1 : -1
      return { origin, normal, x_dir: axis === 0 ? [0, 0, 1] : [1, 0, 0] } satisfies Frame
    }),
  )
}

// ---- Model break ----

export interface Break {
  normal: V3
  start: number
  end: number
  gap: number
  line: ModelBreakLine
}

export const readBreak = (b: ModelBreak): Break => ({
  normal: unit(b.normal),
  start: b.start,
  end: b.end,
  gap: b.gap ?? 0,
  line: b.line ?? 'zigzag',
})

/** How far what is past the band moves back toward the rest. */
export const breakShift = (b: Break) => b.end - b.start - b.gap

/**
 * Where a point `t` along the break's normal is drawn. The band itself is
 * squeezed into the gap, so that boxes and labels keep their order.
 */
export function brokenAt(b: Break, t: number): number {
  if (t <= b.start) return t
  if (t >= b.end) return t - breakShift(b)
  return b.start + ((t - b.start) / (b.end - b.start)) * b.gap
}

/**
 * A break line `length` long, centred on zero: positions along it, and how
 * far it strays to either side, at most `reach`.
 */
export function breakProfile(
  line: ModelBreakLine,
  length: number,
  reach: number,
): [number, number][] {
  const half = length / 2
  if (line === 'straight' || reach <= 0)
    return [
      [-half, 0],
      [half, 0],
    ]
  if (line === 'zigzag') {
    // One lightning stroke across the middle.
    const w = Math.min(length * 0.06, reach)
    return [
      [-half, 0],
      [-w, 0],
      [-w * 0.4, reach],
      [w * 0.4, -reach],
      [w, 0],
      [half, 0],
    ]
  }
  if (line === 'curved')
    return Array.from({ length: 49 }, (_, i) => {
      const s = i / 48
      return [length * (s - 0.5), reach * Math.sin(2 * Math.PI * s)]
    })
  // Jagged: uneven teeth, the same every time.
  return Array.from({ length: 25 }, (_, i) => {
    const side = i % 2 ? 1 : -1
    return [length * (i / 24 - 0.5), side * reach * (0.45 + 0.55 * Math.abs(Math.sin(i * 12.9898)))]
  })
}

// ---- Solids ----

/** Topology indices of the bodies that a section leaves whole. */
export interface WholeTopology {
  face: Set<number>
  edge: Set<number>
  vertex: Set<number>
}

export function wholeTopology(
  bodies: { id: string; faces: number[]; edges: number[]; vertices: number[] }[],
  exclude: readonly string[],
): WholeTopology | null {
  const kept = bodies.filter((b) => exclude.includes(b.id))
  if (!kept.length) return null
  return {
    face: new Set(kept.flatMap((b) => b.faces)),
    edge: new Set(kept.flatMap((b) => b.edges)),
    vertex: new Set(kept.flatMap((b) => b.vertices)),
  }
}

/** Whether `key` is one of `components` or inside one. */
export const within = (key: string[], components: readonly string[][]) =>
  components.some((c) => c.length > 0 && c.every((k, i) => key[i] === k))

/**
 * Which faces of a mesh belong to closed shells, and so have an inside to
 * cap. An assembly's parts come as one mesh of solids and surface bodies.
 * Faces only share the points of their edges, by position.
 */
export function closedFaces(mesh: {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  faceRanges: ArrayLike<number>
}): boolean[] {
  const { positions, indices, faceRanges } = mesh
  const count = faceRanges.length - 1
  const shell = Array.from({ length: count }, (_, i) => i)
  const root = (i: number): number => {
    while (shell[i] !== i) i = shell[i] = shell[shell[i]!]!
    return i
  }
  const vertices = positions.length / 3
  const point = new Map<string, number>()
  const weld = (v: number) => {
    const key = `${positions[3 * v]} ${positions[3 * v + 1]} ${positions[3 * v + 2]}`
    let id = point.get(key)
    if (id === undefined) point.set(key, (id = point.size))
    return id
  }
  /** Boundary sides of faces without a partner yet, by their welded ends. */
  const open = new Map<string, { face: number; length: number }>()
  const outline = new Float64Array(count)
  for (let f = 0; f < count; f++) {
    // A face's own boundary: triangle sides used in one direction only.
    const sides = new Map<number, [number, number]>()
    for (let i = 3 * faceRanges[f]!; i < 3 * faceRanges[f + 1]!; i += 3)
      for (let k = 0; k < 3; k++) {
        const [a, b] = [indices[i + k]!, indices[i + ((k + 1) % 3)]!]
        if (!sides.delete(b * vertices + a)) sides.set(a * vertices + b, [a, b])
      }
    for (const [a, b] of sides.values()) {
      const [p, q] = [weld(a), weld(b)]
      if (p === q) continue
      const length = Math.hypot(
        ...[0, 1, 2].map((k) => positions[3 * a + k]! - positions[3 * b + k]!),
      )
      outline[f]! += length
      const partner = open.get(`${q} ${p}`)
      if (partner) {
        shell[root(partner.face)] = root(f)
        open.delete(`${q} ${p}`)
      } else open.set(`${p} ${q}`, { face: f, length })
    }
  }
  const loose = new Float64Array(count)
  const total = new Float64Array(count)
  for (const { face, length } of open.values()) loose[root(face)]! += length
  for (let f = 0; f < count; f++) total[root(f)]! += outline[f]!
  // Rounding may part a few points of a closed shell.
  return shell.map((_, f) => loose[root(f)]! <= 0.005 * total[root(f)]!)
}

/** A surface met along a line of sight. */
export interface Crossing {
  distance: number
  /** Out of the solid rather than into it. */
  leaving: boolean
}

/**
 * Whether a line of sight is inside a solid `at` some distance: past there it
 * must leave the solid once more than it enters. The stencil caps count the
 * same way.
 */
export function insideAt(crossings: Crossing[], at: number): boolean {
  const past = crossings
    .filter((c) => c.distance > at)
    .sort((a, b) => a.distance - b.distance || Number(a.leaving) - Number(b.leaving))
  let sum = 0
  past.forEach((c, i) => {
    // A ray along the side two triangles share meets both: count one.
    const twin = past
      .slice(0, i)
      .some((d) => d.leaving === c.leaving && c.distance - d.distance < 1e-7 * (1 + c.distance))
    if (!twin) sum += c.leaving ? 1 : -1
  })
  return sum > 0
}
