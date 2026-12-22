/** Where faces, edges and vertices of a tessellated body are: for framing, turning about and facing them. */
import * as THREE from 'three'
import type { Kind, PlaneData, Vec3 } from '../protocol'

/** A body's tessellation with its topology, as the viewport keeps it. */
export interface Topology {
  geometry: THREE.BufferGeometry
  faceRanges: Uint32Array
  faceCount: number
  edgePoints: Float32Array
  edgeRanges: Uint32Array
  vertices: Float32Array
}

/** What the view turns about: a point, or a line when it has an axis. */
export interface Pivot {
  point: THREE.Vector3
  axis?: THREE.Vector3
}

/** The points a face, edge or vertex is drawn with. */
export function entityPoints(t: Topology, kind: Kind, index: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  if (kind === 'face' && index < t.faceCount) {
    const position = t.geometry.getAttribute('position')
    const corners = t.geometry.getIndex()!
    for (let i = 3 * t.faceRanges[index]!; i < 3 * t.faceRanges[index + 1]!; i++)
      out.push(new THREE.Vector3().fromBufferAttribute(position, corners.getX(i)))
  } else if (kind === 'edge' && index + 1 < t.edgeRanges.length) {
    for (let i = t.edgeRanges[index]!; i < t.edgeRanges[index + 1]!; i++)
      out.push(new THREE.Vector3().fromArray(t.edgePoints, 3 * i))
  } else if (kind === 'vertex' && 3 * index + 2 < t.vertices.length) {
    out.push(new THREE.Vector3().fromArray(t.vertices, 3 * index))
  }
  return out
}

/** A face's area-weighted centre and its normal there. */
export function faceFrame(
  t: Topology,
  face: number,
): { center: THREE.Vector3; normal: THREE.Vector3 } | null {
  const points = entityPoints(t, 'face', face)
  const center = new THREE.Vector3()
  const normal = new THREE.Vector3()
  let area = 0
  for (let i = 0; i + 2 < points.length; i += 3) {
    const [a, b, c] = [points[i]!, points[i + 1]!, points[i + 2]!]
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a))
    const w = n.length() / 2
    center.addScaledVector(a.clone().add(b).add(c).divideScalar(3), w)
    normal.add(n)
    area += w
  }
  if (area <= 0) return null
  return { center: center.divideScalar(area), normal: normal.normalize() }
}

/** The centre of the circle all of `points` lie on, if there is one. */
function circleCentre(points: THREE.Vector3[]): THREE.Vector3 | null {
  if (points.length < 4) return null
  const a = points[0]!
  const b = points[Math.floor(points.length / 3)]!.clone().sub(a)
  const c = points[Math.floor((2 * points.length) / 3)]!.clone().sub(a)
  const n = new THREE.Vector3().crossVectors(b, c)
  if (n.lengthSq() < 1e-18) return null
  const centre = new THREE.Vector3()
    .crossVectors(n, b)
    .multiplyScalar(c.lengthSq())
    .add(new THREE.Vector3().crossVectors(c, n).multiplyScalar(b.lengthSq()))
    .divideScalar(2 * n.lengthSq())
    .add(a)
  const radius = centre.distanceTo(a)
  return points.every((p) => Math.abs(p.distanceTo(centre) - radius) < 1e-3 * radius)
    ? centre
    : null
}

/**
 * What picking an entity turns the view about: a vertex, the line of a
 * straight edge, the centre of a circular edge, or the centre of a face
 * (which for a full cylinder is on its axis).
 */
export function entityPivot(t: Topology, kind: Kind, index: number): Pivot | null {
  if (kind === 'face') {
    const frame = faceFrame(t, index)
    return frame && { point: frame.center }
  }
  const points = entityPoints(t, kind, index)
  const [first, last] = [points[0], points.at(-1)]
  if (!first || !last) return null
  if (kind === 'vertex') return { point: first }
  const chord = last.clone().sub(first)
  const length = chord.length()
  const line = new THREE.Line3(first, last)
  const bend = (p: THREE.Vector3) =>
    p.distanceTo(line.closestPointToPoint(p, true, new THREE.Vector3()))
  if (length > 0 && points.every((p) => bend(p) < 1e-4 * length))
    return { point: first.clone().lerp(last, 0.5), axis: chord.divideScalar(length) }
  const centre = circleCentre(points)
  if (centre) return { point: centre }
  return { point: new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3()) }
}

/** A plane facing `normal`, turned so that the model's up (or front) is up on screen. */
export function facingPlane(origin: Vec3, normal: Vec3): PlaneData {
  const n = new THREE.Vector3(...normal).normalize()
  const up =
    Math.abs(n.y) > 0.999 ? new THREE.Vector3(0, 0, -Math.sign(n.y)) : new THREE.Vector3(0, 1, 0)
  const x = new THREE.Vector3().crossVectors(up, n).normalize()
  return { origin, normal, x_dir: [x.x, x.y, x.z] }
}
