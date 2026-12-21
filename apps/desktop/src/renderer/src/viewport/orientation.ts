/** Named orientations, the 26 picks of the view cube, and fitting: camera maths with no state. */
import * as THREE from 'three'
import type { Vec3 } from '../protocol'

/** Where the viewer stands (`back`, from the model toward the eye) and which way is up. */
export interface Orientation {
  back: Vec3
  up: Vec3
}

/** The standard views. The dimetric and trimetric directions match the core's drawing views. */
export const STANDARD_VIEWS = {
  front: { back: [0, 0, 1], up: [0, 1, 0] },
  back: { back: [0, 0, -1], up: [0, 1, 0] },
  left: { back: [-1, 0, 0], up: [0, 1, 0] },
  right: { back: [1, 0, 0], up: [0, 1, 0] },
  top: { back: [0, 1, 0], up: [0, 0, -1] },
  bottom: { back: [0, -1, 0], up: [0, 0, 1] },
  iso: { back: [1, 1, 1], up: [0, 1, 0] },
  dimetric: { back: [1, 0.534, 1], up: [0, 1, 0] },
  trimetric: { back: [1, 0.65, 0.75], up: [0, 1, 0] },
} satisfies Record<string, Orientation>

export type StandardView = keyof typeof STANDARD_VIEWS

export const vec = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2])

/** Camera rotation that looks along `-back` with `up` as near to vertical as it can be. */
export function lookRotation(back: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const z = back.clone().normalize()
  const x = new THREE.Vector3().crossVectors(up, z)
  // `up` is along the view: any horizontal will do.
  if (x.lengthSq() < 1e-12) x.crossVectors(new THREE.Vector3(0, 0, -1), z)
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0)
  x.normalize()
  const y = new THREE.Vector3().crossVectors(z, x)
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
}

export function rotationOf(o: Orientation): THREE.Quaternion {
  return lookRotation(vec(o.back), vec(o.up))
}

export interface FitOptions {
  aspect: number
  /** Vertical field of view, radians; null for an orthographic view. */
  fov: number | null
  margin?: number
  /** Smallest half extent, so a point or an edge-on face doesn't zoom in without end. */
  floor?: number
}

/** The view centre and half height that show all of `points` from rotation `q`. */
export function fitPoints(
  points: THREE.Vector3[],
  q: THREE.Quaternion,
  { aspect, fov, margin = 1.25, floor = 1 }: FitOptions,
): { target: THREE.Vector3; halfHeight: number } | null {
  if (!points.length) return null
  // In the camera's axes the fit is a plain box.
  const inverse = q.clone().invert()
  const local = points.map((p) => p.clone().applyQuaternion(inverse))
  const box = new THREE.Box3().setFromPoints(local)
  const c = box.getCenter(new THREE.Vector3())
  let halfHeight: number
  if (fov === null) {
    const s = box.getSize(new THREE.Vector3())
    halfHeight = Math.max(s.y / 2, s.x / 2 / aspect, floor, floor / aspect) * margin
  } else {
    // Nearer points need the eye further back.
    const t = Math.tan(fov / 2)
    let distance = (Math.max(floor, floor / aspect) * margin) / t
    for (const p of local) {
      const x = (Math.abs(p.x - c.x) * margin) / (t * aspect)
      const y = (Math.abs(p.y - c.y) * margin) / t
      distance = Math.max(distance, Math.max(x, y) + p.z - c.z)
    }
    halfHeight = distance * t
  }
  return { target: c.applyQuaternion(q), halfHeight }
}

export function boxCorners(box: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) out.push(new THREE.Vector3(x, y, z))
  return out
}

/** A face, edge or corner of the view cube. */
export interface CubeRegion {
  id: string
  label: string
  kind: 'face' | 'edge' | 'corner'
  orientation: Orientation
  /** Outline on a cube of half size 1 with bevelled edges and corners. */
  outline: Vec3[]
}

/** Half width of a cube face inside its bevels. */
const FACE = 0.66

function cubeRegions(): CubeRegion[] {
  const regions: CubeRegion[] = []
  const signs = [1, 0, -1]
  for (const y of signs)
    for (const z of signs)
      for (const x of signs) {
        const d: Vec3 = [x, y, z]
        const set = [0, 1, 2].filter((i) => d[i] !== 0)
        const free = [0, 1, 2].filter((i) => d[i] === 0)
        if (!set.length) continue
        const names = [
          z > 0 ? 'Front' : z < 0 ? 'Back' : '',
          y > 0 ? 'Top' : y < 0 ? 'Bottom' : '',
          x > 0 ? 'Right' : x < 0 ? 'Left' : '',
        ].filter(Boolean)
        const at = (values: [number, number][]): Vec3 => {
          const p: Vec3 = [0, 0, 0]
          for (const [i, v] of values) p[i] = v
          return p
        }
        let outline: Vec3[]
        if (set.length === 1) {
          const [i, [j, k]] = [set[0]!, free as [number, number]]
          outline = (
            [
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ] as const
          ).map(([a, b]) =>
            at([
              [i, d[i]!],
              [j, a * FACE],
              [k, b * FACE],
            ]),
          )
        } else if (set.length === 2) {
          const [i, j, k] = [set[0]!, set[1]!, free[0]!]
          const onI = (s: number) =>
            at([
              [i, d[i]!],
              [j, d[j]! * FACE],
              [k, s * FACE],
            ])
          const onJ = (s: number) =>
            at([
              [i, d[i]! * FACE],
              [j, d[j]!],
              [k, s * FACE],
            ])
          outline = [onI(-1), onI(1), onJ(1), onJ(-1)]
        } else {
          outline = [0, 1, 2].map((i) => d.map((v, j) => (i === j ? v : v * FACE)) as Vec3)
        }
        regions.push({
          id: names.join('-').toLowerCase(),
          label: names.join(' '),
          kind: set.length === 1 ? 'face' : set.length === 2 ? 'edge' : 'corner',
          orientation:
            set.length === 1
              ? STANDARD_VIEWS[names[0]!.toLowerCase() as StandardView]
              : { back: d, up: [0, 1, 0] },
          outline,
        })
      }
  return regions
}

/** The view cube's 6 faces, 12 edges and 8 corners. */
export const CUBE_REGIONS: readonly CubeRegion[] = cubeRegions()
