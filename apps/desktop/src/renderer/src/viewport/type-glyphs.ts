/** Where the document's cameras and lights are, for when their types are shown. */
import * as THREE from 'three'
import type { DisplayCamera, DisplayLight } from '../protocol'
import { vec } from './orientation'

type Segment = [THREE.Vector3, THREE.Vector3]

function lines(segments: Segment[], color: THREE.ColorRepresentation, type: string) {
  const object = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(segments.flat()),
    new THREE.LineBasicMaterial({ color }),
  )
  object.userData.type = type
  return object
}

/** A pyramid from the eye of each camera, as wide as what it sees. */
export function cameraGlyphs(cameras: DisplayCamera[], size: number): THREE.Object3D[] {
  return cameras.map(({ pose, roll }) => {
    const eye = vec(pose.position)
    const ahead = vec(pose.target).sub(eye).normalize()
    const right = new THREE.Vector3().crossVectors(ahead, vec(pose.up)).normalize()
    right.applyAxisAngle(ahead, roll)
    const up = new THREE.Vector3().crossVectors(right, ahead)
    const depth = size * 0.15
    const half = depth * Math.tan((pose.fov ?? 0.6) / 2)
    const corner = (x: number, y: number) =>
      eye
        .clone()
        .addScaledVector(ahead, depth)
        .addScaledVector(right, x * half * 1.5)
        .addScaledVector(up, y * half)
    const c = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    const top = corner(0, 1.6)
    return lines(
      [
        ...c.map((p): Segment => [eye, p]),
        ...c.map((p, i): Segment => [p, c[(i + 1) % 4]!]),
        [c[3]!, top],
        [top, c[2]!],
      ],
      0x7c3aed,
      'cameras',
    )
  })
}

/** An arrow the way a directional light shines, or a star where a lamp is. */
export function lightGlyphs(lights: DisplayLight[], bounds: THREE.Box3): THREE.Object3D[] {
  const size = bounds.getSize(new THREE.Vector3()).length() || 100
  const centre = bounds.getCenter(new THREE.Vector3())
  return lights.flatMap((light) => {
    const segments: Segment[] = []
    if (light.type === 'point' || light.type === 'spot') {
      const at = vec(light.position)
      for (const d of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1, 1, 1],
        [-1, 1, 1],
        [1, -1, 1],
        [1, 1, -1],
      ]) {
        const ray = new THREE.Vector3(...d).normalize().multiplyScalar(size * 0.04)
        segments.push([at.clone().sub(ray), at.clone().add(ray)])
      }
      if (light.type === 'spot') segments.push([at, vec(light.target)])
    } else if (light.type !== 'ambient' && light.direction) {
      const toward = vec(light.direction).normalize()
      const from = centre.clone().addScaledVector(toward, size * 0.9)
      const tip = centre.clone().addScaledVector(toward, size * 0.65)
      const side = new THREE.Vector3(0, 1, 0).cross(toward)
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
      side.normalize().multiplyScalar(size * 0.02)
      const barb = tip.clone().addScaledVector(toward, size * 0.05)
      segments.push([from, tip], [tip, barb.clone().add(side)], [tip, barb.clone().sub(side)])
    }
    if (!segments.length) return []
    return [lines(segments, light.display ? 0xd97706 : 0x9ca3af, 'lights')]
  })
}
