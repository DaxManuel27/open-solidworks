/** Maths on document poses: cameras, the redefined front view and walk-throughs. No state. */
import * as THREE from 'three'
import type { CameraPose } from '../../../shared/tools.gen'
import type { Vec3 } from '../protocol'
import { STANDARD_VIEWS, type StandardView, lookRotation, rotationOf, vec } from './orientation'

const tuple = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z]
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** The camera rotation of a pose. */
export function poseRotation(p: CameraPose): THREE.Quaternion {
  return lookRotation(vec(p.position).sub(vec(p.target)), vec(p.up))
}

/** Whether two poses show the same picture, but for rounding. */
export function samePose(a: CameraPose, b: CameraPose): boolean {
  // Without perspective it doesn't matter how far back the eye is.
  const flat = !a.fov && !b.fov && !!a.height && !!b.height
  const near = 1e-5 * (flat ? a.height! : vec(a.position).distanceTo(vec(a.target)))
  return (
    (flat || vec(a.position).distanceTo(vec(b.position)) < near) &&
    vec(a.target).distanceTo(vec(b.target)) < near &&
    Math.abs(poseRotation(a).dot(poseRotation(b))) > 1 - 1e-9 &&
    Math.abs((a.fov ?? 0) - (b.fov ?? 0)) < 1e-6 &&
    Math.abs((a.height ?? 0) - (b.height ?? 0)) < near
  )
}

// ---- Cameras ----

/** A pose turned about its line of sight; positive turns the camera clockwise, seen from behind. */
export function rolled(p: CameraPose, roll: number): CameraPose {
  if (!roll) return p
  const ahead = vec(p.target).sub(vec(p.position)).normalize()
  return { ...p, up: tuple(vec(p.up).applyAxisAngle(ahead, roll)) }
}

/**
 * A pose as a camera with a field of view. An orthographic view becomes the
 * perspective one that shows things at the depth of `at` just as large.
 */
export function withLens(p: CameraPose, fov: number, at?: Vec3): CameraPose {
  if (p.fov) return p
  const back = vec(p.position).sub(vec(p.target))
  const height = p.height ?? back.length()
  back.normalize()
  const target = vec(p.target)
  if (at) target.addScaledVector(back, vec(at).sub(target).dot(back))
  const position = target.clone().addScaledVector(back, height / 2 / Math.tan(fov / 2))
  return { position: tuple(position), target: tuple(target), up: p.up, fov }
}

// ---- Standard views ----

/** How a redefined front view turns every standard view. */
export function standardFrame(front: CameraPose | null | undefined): THREE.Quaternion {
  return front ? poseRotation(front) : new THREE.Quaternion()
}

/** The front view that makes the view seen from `p` the standard view `name`. */
export function frontFor(p: CameraPose, name: StandardView): CameraPose {
  const frame = poseRotation(p).multiply(rotationOf(STANDARD_VIEWS[name]).invert())
  const target = vec(p.target)
  const distance = vec(p.position).distanceTo(target)
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(frame)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(frame)
  return { ...p, position: tuple(back.multiplyScalar(distance).add(target)), up: tuple(up) }
}

// ---- Walking ----

/** Someone standing in the model: where their eye is and which way they look. */
export interface Walker {
  eye: THREE.Vector3
  /** Radians, anticlockwise from above; 0 looks at the back of the model. */
  yaw: number
  /** Radians above the horizon. */
  pitch: number
}

/** What the keys ask for, each -1, 0 or 1. */
export interface WalkInput {
  forward: number
  right: number
  up: number
  /** Positive turns right. */
  turn: number
  fast: boolean
}

const MAX_PITCH = (85 * Math.PI) / 180
const TURN_SPEED = 1.2
const FAST = 3

/** Someone standing where a pose's camera is. `frame` is the standard views' (which way is up). */
export function walkerAt(p: CameraPose, frame: THREE.Quaternion): Walker {
  const inverse = frame.clone().invert()
  const q = poseRotation(p)
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(q).applyQuaternion(inverse)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q).applyQuaternion(inverse)
  // Looking straight up or down, the heading is where the top of the picture points.
  const heading = Math.abs(ahead.y) < 0.999 ? ahead : up.multiplyScalar(-Math.sign(ahead.y))
  return {
    eye: vec(p.position),
    yaw: Math.atan2(-heading.x, -heading.z),
    pitch: clampPitch(Math.asin(Math.min(1, Math.max(-1, ahead.y)))),
  }
}

const clampPitch = (a: number) => Math.min(MAX_PITCH, Math.max(-MAX_PITCH, a))

/** Turn the head, radians. */
export function look(w: Walker, right: number, up: number): Walker {
  return { ...w, yaw: w.yaw - right, pitch: clampPitch(w.pitch + up) }
}

/** Walk for `dt` seconds at `speed` mm/s: level with the floor, whatever the pitch. */
export function walk(
  w: Walker,
  input: WalkInput,
  speed: number,
  dt: number,
  frame: THREE.Quaternion,
): Walker {
  const turned = look(w, input.turn * TURN_SPEED * dt, 0)
  const step = new THREE.Vector3(input.right, input.up, -input.forward)
  if (step.lengthSq() > 1) step.normalize()
  step
    .multiplyScalar(speed * dt * (input.fast ? FAST : 1))
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), turned.yaw)
    .applyQuaternion(frame)
  return { ...turned, eye: w.eye.clone().add(step) }
}

/** What a walker sees, centred on the point `reach` ahead. */
export function walkerPose(
  w: Walker,
  frame: THREE.Quaternion,
  fov: number,
  reach: number,
): CameraPose {
  const q = frame
    .clone()
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(w.pitch, w.yaw, 0, 'YXZ')))
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
  return {
    position: tuple(w.eye),
    target: tuple(w.eye.clone().addScaledVector(ahead, reach)),
    up: tuple(new THREE.Vector3(0, 1, 0).applyQuaternion(q)),
    fov,
  }
}

// ---- Recorded walks ----

export interface PoseKey {
  time: number
  pose: CameraPose
}

/** The view part of the way from one pose to another. */
export function between(a: CameraPose, b: CameraPose, t: number): CameraPose {
  const q = poseRotation(a).slerp(poseRotation(b), t)
  const eye = vec(a.position).lerp(vec(b.position), t)
  const reach = lerp(
    vec(a.position).distanceTo(vec(a.target)),
    vec(b.position).distanceTo(vec(b.target)),
    t,
  )
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
  const lens =
    a.fov && b.fov
      ? { fov: lerp(a.fov, b.fov, t) }
      : a.height && b.height && !a.fov && !b.fov
        ? { height: lerp(a.height, b.height, t) }
        : { fov: a.fov, height: a.height }
  return {
    position: tuple(eye),
    target: tuple(eye.clone().addScaledVector(ahead, reach)),
    up: tuple(new THREE.Vector3(0, 1, 0).applyQuaternion(q)),
    ...lens,
  }
}

/** Seconds from a walk's first view to its last. */
export function walkLength(keys: PoseKey[]): number {
  return keys.length ? keys.at(-1)!.time - keys[0]!.time : 0
}

/** The view `t` seconds into a walk, held at its ends. */
export function poseAt(keys: PoseKey[], t: number): CameraPose {
  const time = keys[0]!.time + t
  const next = keys.findIndex((k) => k.time > time)
  if (next === 0) return keys[0]!.pose
  if (next < 0) return keys.at(-1)!.pose
  const [a, b] = [keys[next - 1]!, keys[next]!]
  return between(a.pose, b.pose, (time - a.time) / (b.time - a.time))
}

/**
 * Leave out the keys that playing back would pass through anyway: within
 * `distance` mm of the eye and `angle` radians of the direction.
 */
export function thinKeys(keys: PoseKey[], distance: number, angle: number): PoseKey[] {
  if (keys.length < 3) return keys
  const [first, last] = [keys[0]!, keys.at(-1)!]
  let worst = 0
  let at = 0
  for (let i = 1; i < keys.length - 1; i++) {
    const k = keys[i]!
    const guess = between(first.pose, last.pose, (k.time - first.time) / (last.time - first.time))
    const off = Math.max(
      vec(guess.position).distanceTo(vec(k.pose.position)) / distance,
      poseRotation(guess).angleTo(poseRotation(k.pose)) / angle,
    )
    if (off > worst) [worst, at] = [off, i]
  }
  if (worst <= 1) return [first, last]
  return [
    ...thinKeys(keys.slice(0, at + 1), distance, angle).slice(0, -1),
    ...thinKeys(keys.slice(at), distance, angle),
  ]
}
