/** Placing a mapping on a face, from the face's triangles. */
import * as THREE from 'three'
import type { MappingKind, TextureMapping } from '../../../shared/tools.gen'
import type { Vec3 } from '../protocol'
import { type Topology, faceFrame } from '../viewport/entity-geometry'

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z]

const upright = (n: THREE.Vector3) =>
  Math.abs(n.z) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)

/** Part of `v` square to `axis`, or null when there is none. */
function across(v: THREE.Vector3, axis: THREE.Vector3): THREE.Vector3 | null {
  const rest = v.clone().addScaledVector(axis, -v.dot(axis))
  return rest.length() > 1e-6 ? rest.normalize() : null
}

export interface Placed {
  mapping: TextureMapping
  /** The image is on the inside of a round face, such as a hole. */
  inside: boolean
}

/** Whether a mapping made earlier seems to be in a hole: round, and mirrored as placing does there. */
export const startsInside = (m: TextureMapping): boolean =>
  !!m.mirror_u && (m.kind === 'cylindrical' || m.kind === 'spherical')

/**
 * The mapping centred on a face and turned to it: around it when it is round,
 * unless `keep` holds the kind. Size, turn and offset stay. `eye` points from
 * the model to the viewer; the middle of a full cylinder's image goes there.
 * Inside a hole the image is seen from the other side, so going in or out of
 * one (`wasInside` tells where it was) mirrors it, over any mirroring of the
 * user's own.
 */
export function placeOnFace(
  t: Topology,
  face: number,
  mapping: TextureMapping,
  eye: THREE.Vector3,
  wasInside: boolean,
  keep?: MappingKind,
): Placed | null {
  const frame = faceFrame(t, face)
  if (!frame) return null
  const seen = (inside: boolean) => (inside === wasInside ? mapping.mirror_u : !mapping.mirror_u)
  const flat = (normal: THREE.Vector3, at: THREE.Vector3): Placed => ({
    mapping: {
      ...mapping,
      kind: keep ?? 'projection',
      origin: vec(at),
      axis: vec(normal),
      up: vec(upright(normal)),
      mirror_u: seen(false),
    },
    inside: false,
  })
  const position = t.geometry.getAttribute('position')
  const normals = t.geometry.getAttribute('normal')
  const corners = t.geometry.getIndex()!
  const points: { p: THREE.Vector3; n: THREE.Vector3 }[] = []
  for (let i = 3 * t.faceRanges[face]!; i < 3 * t.faceRanges[face + 1]!; i++) {
    const at = corners.getX(i)
    points.push({
      p: new THREE.Vector3().fromBufferAttribute(position, at),
      n: new THREE.Vector3().fromBufferAttribute(normals, at).normalize(),
    })
  }
  const first = points[0]!
  const square = points.reduce((a, b) =>
    Math.abs(b.n.dot(first.n)) < Math.abs(a.n.dot(first.n)) ? b : a,
  )
  if (points.every(({ n }) => n.dot(first.n) > 0.9999)) return flat(frame.normal, frame.center)
  // On a cylinder or sphere every point lies the radius along its normal from the middle.
  const bend = first.n.clone().sub(square.n)
  const radius = first.p.clone().sub(square.p).dot(bend) / bend.lengthSq()
  const middle = first.p.clone().addScaledVector(first.n, -radius)
  const size = Math.abs(radius)
  let axis = new THREE.Vector3().crossVectors(first.n, square.n).normalize()
  const round = points.every(({ n }) => Math.abs(n.dot(axis)) < 1e-3)
  const around = points.every(
    ({ p, n }) =>
      p.clone().addScaledVector(n, -radius).sub(middle).projectOnPlane(axis).length() <
      1e-3 * size + 1e-4,
  )
  const ball =
    !round &&
    points.every(
      ({ p, n }) => p.clone().addScaledVector(n, -radius).distanceTo(middle) < 1e-3 * size + 1e-4,
    )
  if (keep || !(ball || (round && around))) {
    const normal = frame.normal.lengthSq() > 0.5 ? frame.normal : eye
    return flat(normal.clone().normalize(), frame.center)
  }
  if (ball) {
    axis = across(new THREE.Vector3(0, 0, 1), eye)
      ? new THREE.Vector3(0, 0, 1)
      : new THREE.Vector3(0, 1, 0)
  } else if (Math.max(...axis.toArray()) < -Math.min(...axis.toArray())) axis.negate()
  const facing = frame.center.clone().sub(middle)
  const partial = across(facing, axis)
  // The middle of a full turn is on the axis.
  const out =
    partial && facing.clone().projectOnPlane(axis).length() > 0.05 * size
      ? partial
      : (across(eye, axis) ?? across(first.n, axis)!)
  const origin = ball
    ? middle
    : middle.clone().addScaledVector(axis, frame.center.clone().sub(middle).dot(axis))
  const inside = radius < 0
  return {
    mapping: {
      ...mapping,
      kind: ball ? 'spherical' : 'cylindrical',
      origin: vec(origin),
      axis: vec(axis),
      up: vec(out),
      mirror_u: seen(inside),
    },
    inside,
  }
}
