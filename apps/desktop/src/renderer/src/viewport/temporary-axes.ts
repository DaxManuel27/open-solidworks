/** The axes that round faces imply, measured from the tessellation. */
import type { NormalMesh } from './edge-lines'

type Vec3 = [number, number, number]

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const along = (p: Vec3, d: Vec3, t: number): Vec3 => [
  p[0] + d[0] * t,
  p[1] + d[1] * t,
  p[2] + d[2] * t,
]

/** Eigenvectors of a symmetric matrix as rows, smallest eigenvalue first (Jacobi). */
function eigen(m: number[][]): { value: number; vector: Vec3 }[] {
  const a = m.map((r) => [...r])
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  for (let sweep = 0; sweep < 12; sweep++)
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      if (Math.abs(a[p]![q]!) < 1e-15) continue
      const theta = Math.atan2(2 * a[p]![q]!, a[q]![q]! - a[p]![p]!) / 2
      const [c, s] = [Math.cos(theta), Math.sin(theta)]
      for (let k = 0; k < 3; k++) {
        const [x, y] = [a[k]![p]!, a[k]![q]!]
        a[k]![p] = c * x - s * y
        a[k]![q] = s * x + c * y
      }
      for (let k = 0; k < 3; k++) {
        const [x, y] = [a[p]![k]!, a[q]![k]!]
        a[p]![k] = c * x - s * y
        a[q]![k] = s * x + c * y
        const [vx, vy] = [v[p]![k]!, v[q]![k]!]
        v[p]![k] = c * vx - s * vy
        v[q]![k] = s * vx + c * vy
      }
    }
  return [0, 1, 2]
    .map((i) => ({ value: a[i]![i]!, vector: v[i] as Vec3 }))
    .sort((x, y) => x.value - y.value)
}

/** Fillets go round less than this, and have no axis worth showing. */
const LEAST_TURN = Math.PI * 0.95

/** The axis of a cylindrical or conical face, over the face's length; null for any other. */
export function faceAxis(mesh: NormalMesh, face: number): [Vec3, Vec3] | null {
  const used = new Set<number>()
  for (let i = 3 * mesh.faceRanges[face]!; i < 3 * mesh.faceRanges[face + 1]!; i++)
    used.add(mesh.indices[i]!)
  if (used.size < 4) return null
  const read = (from: ArrayLike<number>, i: number): Vec3 => [
    from[3 * i]!,
    from[3 * i + 1]!,
    from[3 * i + 2]!,
  ]
  const points = [...used].map((i) => read(mesh.positions, i))
  const normals = [...used].map((i) => read(mesh.normals, i))
  const mean = (list: Vec3[]): Vec3 => {
    const sum = list.reduce((s, x) => along(s, x, 1), [0, 0, 0] as Vec3)
    return [sum[0] / list.length, sum[1] / list.length, sum[2] / list.length]
  }

  // All normals make one angle with the axis, so they don't vary along it.
  const m = mean(normals)
  const spread = [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) => normals.reduce((s, n) => s + (n[i]! - m[i]!) * (n[j]! - m[j]!), 0)),
  )
  const [least, second] = eigen(spread)
  if (second!.value < 1e-6 * normals.length || least!.value > 1e-6 * normals.length) return null
  const axis = least!.vector

  // Seen along the axis, every normal points at (or away from) one centre.
  const u = second!.vector
  const w: Vec3 = [
    axis[1] * u[2] - axis[2] * u[1],
    axis[2] * u[0] - axis[0] * u[2],
    axis[0] * u[1] - axis[1] * u[0],
  ]
  const flat = points.map((p, i) => {
    const n = normals[i]!
    const [x, y] = [dot(n, u), dot(n, w)]
    const l = Math.hypot(x, y) || 1
    return { x: dot(p, u), y: dot(p, w), nx: x / l, ny: y / l }
  })
  let [a, b, c, d, e] = [0, 0, 0, 0, 0]
  for (const { x, y, nx, ny } of flat) {
    const offset = x * ny - y * nx
    a += ny * ny
    b -= nx * ny
    c += nx * nx
    d += ny * offset
    e -= nx * offset
  }
  const det = a * c - b * b
  if (Math.abs(det) < 1e-9) return null
  const centre = [(d * c - b * e) / det, (a * e - b * d) / det] as const
  const reach = Math.max(...flat.map((f) => Math.hypot(f.x - centre[0], f.y - centre[1])))
  const misses = flat.some(
    (f) => Math.abs((f.x - centre[0]) * f.ny - (f.y - centre[1]) * f.nx) > 1e-3 * reach,
  )
  if (misses || reach < 1e-9) return null

  // How far round it goes: a full turn less the widest gap.
  const angles = flat.map((f) => Math.atan2(f.ny, f.nx)).sort((x, y) => x - y)
  let gap = angles[0]! + 2 * Math.PI - angles.at(-1)!
  for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i]! - angles[i - 1]!)
  if (2 * Math.PI - gap < LEAST_TURN) return null

  // A cone's normals lean, by the same amount all round; a surface of
  // revolution with a curved profile was turned away above.
  const t = points.map((p) => dot(p, axis))
  const [from, to] = [Math.min(...t), Math.max(...t)]
  const base: Vec3 = along(along([0, 0, 0], u, centre[0]), w, centre[1])
  return [along(base, axis, from), along(base, axis, to)]
}

/** The axes of a mesh's round faces; faces on one line share one axis. */
export function temporaryAxes(
  mesh: NormalMesh,
  include: (face: number) => boolean = () => true,
): [Vec3, Vec3][] {
  const axes: [Vec3, Vec3][] = []
  for (let f = 0; f + 1 < mesh.faceRanges.length; f++) {
    const found = include(f) ? faceAxis(mesh, f) : null
    if (!found) continue
    const line = axes.find(([p, q]) => {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])
      if (!l) return false
      const d: Vec3 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l, (q[2] - p[2]) / l]
      return found.every((x) => {
        const v = along(x, p, -1)
        return Math.hypot(...along(v, d, -dot(v, d))) < 1e-3 * l
      })
    })
    if (!line) {
      axes.push(found)
      continue
    }
    const [p, q] = line
    const d = along(q, p, -1)
    const ends = [p, q, ...found].sort((x, y) => dot(x, d) - dot(y, d))
    line[0] = ends[0]!
    line[1] = ends[3]!
  }
  return axes
}
