/**
 * One view's camera: what it looks at, how it projects, how it moves and
 * where it has been. The engine draws through it; it knows nothing of the
 * renderer or the document, so a window split into several viewports has
 * one of these for each.
 */
import * as THREE from 'three'
import type { CameraPose } from '../../../shared/tools.gen'
import {
  type Orientation,
  boxCorners,
  fitPoints,
  lookRotation,
  rotationOf,
  vec,
} from './orientation'

/** Where the camera is, apart from how it projects. */
export interface CameraState {
  quaternion: THREE.Quaternion
  /** The point it orbits, at the centre of the view. */
  target: THREE.Vector3
  /** Half the height visible at the target, mm. */
  halfHeight: number
}

export interface Projection {
  perspective: boolean
  fov: number
}

/** What has hold of a view: a document camera it looks through, or a walk. */
export interface ViewRig {
  /** The user is moving the view by hand. False refuses. */
  mayMove(): boolean
  /** The view is about to go somewhere else, and is let go of. */
  released(): void
}

/** A step of the history: where the camera was and how it projected. */
interface PastView extends CameraState {
  projection: Projection
}

export const DEFAULT_FOV = Math.PI / 6
const ANIMATION_MS = 260
const HISTORY = 50
/** Wheel steps closer together than this are one zoom in the history. */
const ZOOM_PAUSE_MS = 400
const RADIANS_PER_PIXEL = 0.008

const clone = (s: CameraState): CameraState => ({
  quaternion: s.quaternion.clone(),
  target: s.target.clone(),
  halfHeight: s.halfHeight,
})

const clampHeight = (h: number) => Math.min(1e6, Math.max(1e-3, h))

function same(a: CameraState, b: CameraState): boolean {
  const near = 1e-4 * Math.min(a.halfHeight, b.halfHeight)
  return (
    Math.abs(a.quaternion.dot(b.quaternion)) > 1 - 1e-9 &&
    a.target.distanceTo(b.target) < near &&
    Math.abs(a.halfHeight - b.halfHeight) < near
  )
}

export class ViewCamera {
  private readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5)
  private readonly lens = new THREE.PerspectiveCamera()
  private state: CameraState = {
    quaternion: rotationOf({ back: [1, 1, 1], up: [0, 1, 0] }),
    target: new THREE.Vector3(),
    halfHeight: 100,
  }
  /** Replaced, never changed: the history shares it. */
  private projection: Projection = { perspective: false, fov: DEFAULT_FOV }
  private width = 1
  private height = 1
  private animation: { from: CameraState; to: CameraState; t0: number } | null = null
  private history: PastView[] = []
  /** Nothing has moved the view since the document opened. */
  private fresh = false
  /** A drag has started but hasn't moved the view yet. */
  private gesture = false
  private lastZoom = -Infinity
  private listeners = new Set<() => void>()
  private rig: { rig: ViewRig; restore?: Projection } | null = null
  /** Turns every standard view: the document's redefined front. Replaced, never changed. */
  private standard = new THREE.Quaternion()

  /** `bounds` is the engine's live model box: it sets fits and clipping distances. */
  constructor(private readonly bounds: THREE.Box3) {
    this.place()
  }

  /** Hear about every change of the view. Returns the way to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    this.place()
    for (const l of this.listeners) l()
  }

  // ---- Rigs and the front view ----

  /** Give a rig hold of the view; letting go brings back the projection in `restore`. */
  hold(rig: ViewRig, restore?: Projection): void {
    this.release()
    this.rig = { rig, restore }
  }

  /** Make whatever has hold of the view let go. */
  release(): void {
    const held = this.rig
    if (!held) return
    this.rig = null
    held.rig.released()
    if (held.restore && held.restore !== this.projection) {
      this.takeOver()
      this.projection = held.restore
      this.changed()
    }
  }

  /** Whether a camera or a walk has hold of the view. */
  get held(): boolean {
    return this.rig !== null
  }

  private mayMove(): boolean {
    return this.rig?.rig.mayMove() ?? true
  }

  get standardFrame(): THREE.Quaternion {
    return this.standard
  }

  /** Redefine the front view, and with it every standard view. The view stays where it is. */
  setStandardFrame(frame: THREE.Quaternion): void {
    if (this.standard.equals(frame)) return
    this.standard = frame.clone()
    for (const l of this.listeners) l()
  }

  // ---- Reading ----

  /** The camera to draw and pick with. */
  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.projection.perspective ? this.lens : this.orthographic
  }

  get perspective(): boolean {
    return this.projection.perspective
  }

  get currentProjection(): Projection {
    return this.projection
  }

  get moving(): boolean {
    return this.animation !== null
  }

  get quaternion(): THREE.Quaternion {
    return this.state.quaternion
  }

  get target(): THREE.Vector3 {
    return this.state.target
  }

  get aspect(): number {
    return this.width / this.height
  }

  /** Where the view is, or will be once a running animation ends. */
  get settled(): CameraState {
    return this.animation?.to ?? this.state
  }

  get canGoBack(): boolean {
    return this.history.length > 0
  }

  /** World units per screen pixel at the target. */
  get pixel(): number {
    return (2 * this.state.halfHeight) / this.height
  }

  /** World units per screen pixel at the depth of `p`. */
  pixelAt(p: THREE.Vector3): number {
    return (2 * this.halfHeightAt(p)) / this.height
  }

  private get modelSize(): number {
    return this.bounds.getSize(new THREE.Vector3()).length() || 100
  }

  /** Eye to target in a perspective view. */
  private distance(halfHeight: number): number {
    return halfHeight / Math.tan(this.projection.fov / 2)
  }

  /** Half the height visible at the depth of `p`. */
  halfHeightAt(p: THREE.Vector3): number {
    if (!this.perspective) return this.state.halfHeight
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(this.state.quaternion)
    const depth = this.distance(this.state.halfHeight) - p.clone().sub(this.state.target).dot(back)
    return Math.max(depth, 0) * Math.tan(this.projection.fov / 2)
  }

  // ---- Placing the cameras ----

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.changed()
  }

  /** Step a running animation; true while there is more to come. */
  tick(now: number): boolean {
    const a = this.animation
    if (!a) return false
    const t = Math.min(1, Math.max(0, (now - a.t0) / ANIMATION_MS))
    const e = t * (2 - t)
    this.state.quaternion.slerpQuaternions(a.from.quaternion, a.to.quaternion, e)
    this.state.target.lerpVectors(a.from.target, a.to.target, e)
    this.state.halfHeight = a.from.halfHeight + (a.to.halfHeight - a.from.halfHeight) * e
    if (t >= 1) this.animation = null
    this.changed()
    return this.animation !== null
  }

  /** Bring the three.js camera up to date with the state and the model box. */
  place(): void {
    const { quaternion, target, halfHeight } = this.state
    const camera = this.camera
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion)
    const size = this.modelSize
    if (camera === this.orthographic) {
      const distance = size * 10 + 1000
      camera.position.copy(target).addScaledVector(back, distance)
      camera.top = halfHeight
      camera.bottom = -halfHeight
      camera.left = -halfHeight * this.aspect
      camera.right = halfHeight * this.aspect
      camera.far = Math.max(1e5, distance + size * 10)
      camera.near = -camera.far
    } else {
      const distance = this.distance(halfHeight)
      camera.position.copy(target).addScaledVector(back, distance)
      const lens = this.lens
      lens.fov = THREE.MathUtils.radToDeg(this.projection.fov)
      lens.aspect = this.aspect
      // Clip just outside the model, with room for planes and dragged components.
      const depth = camera.position
        .clone()
        .sub(this.bounds.getCenter(new THREE.Vector3()))
        .dot(back)
      const reach = Math.max(size * 2, 100)
      lens.near = Math.max(depth - reach, distance * 0.01)
      lens.far = Math.max(depth + reach, distance * 2)
    }
    camera.quaternion.copy(quaternion)
    camera.up.set(0, 1, 0).applyQuaternion(quaternion)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }

  // ---- History ----

  /** A drag is starting: its first movement is one step of the history. */
  beginGesture(): void {
    this.gesture = true
  }

  /** Forget the views of the last document; the first view of this one isn't a step either. */
  startOver(): void {
    this.release()
    this.history = []
    this.fresh = true
    for (const l of this.listeners) l()
  }

  private sameAsNow(past: PastView): boolean {
    return past.projection.perspective === this.perspective && same(past, this.settled)
  }

  private remember(): void {
    this.fresh = false
    const last = this.history.at(-1)
    if (last && this.sameAsNow(last)) return
    this.history.push({ ...clone(this.settled), projection: this.projection })
    if (this.history.length > HISTORY) this.history.shift()
  }

  /** Go back to the view before the last change, and its projection. False when there is none. */
  previous(): boolean {
    if (this.canGoBack) this.release()
    let to = this.history.pop()
    while (to && this.sameAsNow(to)) to = this.history.pop()
    if (!to) return false
    this.projection = to.projection
    this.animate(to)
    return true
  }

  // ---- Moving at once ----

  /** End a running animation where it was going, before moving by hand. */
  private takeOver(): void {
    if (this.animation) {
      this.state = clone(this.animation.to)
      this.animation = null
    }
    if (this.gesture) {
      this.gesture = false
      this.remember()
    }
  }

  /** Turn the view about its own axes by a drag of (dx, dy) pixels. */
  rotate(dx: number, dy: number, pivot?: THREE.Vector3): void {
    if (!this.mayMove()) return
    this.takeOver()
    this.turn(this.dragRotation(dx * RADIANS_PER_PIXEL, dy * RADIANS_PER_PIXEL), pivot)
  }

  /** The camera rotation that seems to turn the model by `right` and `down`, radians. */
  private dragRotation(
    right: number,
    down: number,
    q: THREE.Quaternion = this.state.quaternion,
  ): THREE.Quaternion {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    return new THREE.Quaternion()
      .setFromAxisAngle(up, -right)
      .multiply(new THREE.Quaternion().setFromAxisAngle(across, -down))
  }

  private turn(rotation: THREE.Quaternion, pivot?: THREE.Vector3): void {
    if (pivot) this.state.target.sub(pivot).applyQuaternion(rotation).add(pivot)
    this.state.quaternion.premultiply(rotation).normalize()
    this.changed()
  }

  /** Turn the model by `angle` about the line through `point` along `axis`. */
  rotateAboutAxis(point: THREE.Vector3, axis: THREE.Vector3, angle: number): void {
    if (!this.mayMove()) return
    this.takeOver()
    this.turn(new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), -angle), point)
  }

  /** How far a drag of (dx, dy) pixels turns the model about `axis`. */
  dragAngle(axis: THREE.Vector3, dx: number, dy: number): number {
    const a = axis.clone().normalize().applyQuaternion(this.state.quaternion.clone().invert())
    return (dx * a.y + dy * a.x) * RADIANS_PER_PIXEL
  }

  /** Turn the picture by `angle` (anticlockwise) about the centre of the view. */
  roll(angle: number): void {
    if (!this.mayMove()) return
    this.takeOver()
    this.turn(this.rollRotation(angle, this.state.quaternion))
  }

  private rollRotation(angle: number, q: THREE.Quaternion): THREE.Quaternion {
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
    return new THREE.Quaternion().setFromAxisAngle(back, -angle)
  }

  pan(dx: number, dy: number): void {
    if (!this.mayMove()) return
    this.takeOver()
    const { quaternion, target } = this.state
    target
      .addScaledVector(new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion), -dx * this.pixel)
      .addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion), dy * this.pixel)
    this.changed()
  }

  /** Scale the view about `anchor`, which stays put on screen. `factor` < 1 zooms in. */
  zoom(factor: number, anchor: THREE.Vector3): void {
    if (!this.mayMove()) return
    const now = performance.now()
    if (now - this.lastZoom > ZOOM_PAUSE_MS) this.remember()
    this.lastZoom = now
    this.takeOver()
    const halfHeight = clampHeight(this.state.halfHeight * factor)
    this.state.target
      .sub(anchor)
      .multiplyScalar(halfHeight / this.state.halfHeight)
      .add(anchor)
    this.state.halfHeight = halfHeight
    this.changed()
  }

  /** Take the centre and scale of a view this one is linked to, but not its direction. */
  align(target: THREE.Vector3, halfHeight: number): void {
    if (this.animation) {
      this.state.quaternion.copy(this.animation.to.quaternion)
      this.animation = null
    }
    this.state.target.copy(target)
    this.state.halfHeight = clampHeight(halfHeight)
    this.changed()
  }

  // ---- Moving smoothly ----

  private animate(to: CameraState): void {
    this.gesture = false
    this.animation = {
      from: clone(this.state),
      to: { ...clone(to), halfHeight: clampHeight(to.halfHeight) },
      t0: performance.now(),
    }
    for (const l of this.listeners) l()
  }

  /** Move to a new state, keeping what it leaves out, as one step of the history. */
  goTo(to: Partial<CameraState>): void {
    if (!this.mayMove()) return
    if (!this.fresh) this.remember()
    this.fresh = false
    this.animate({ ...this.settled, ...to })
  }

  /**
   * Show all of `points` (by default the model) from rotation `q` (by default
   * the current one). `clearance` says how far from a target the eye of a
   * perspective view must be to have nothing behind it.
   */
  fit(
    points = boxCorners(this.bounds),
    q = this.settled.quaternion,
    floor = 1,
    clearance?: (target: THREE.Vector3, back: THREE.Vector3) => number,
  ): void {
    const fov = this.perspective ? this.projection.fov : null
    const fitted = fitPoints(points, q, { aspect: this.aspect, fov, floor })
    if (!fitted) return
    if (fov !== null && clearance) {
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
      const distance = clearance(fitted.target, back)
      fitted.halfHeight = Math.max(fitted.halfHeight, distance * Math.tan(fov / 2))
    }
    this.goTo({ quaternion: q, ...fitted })
  }

  /** Look from a standard direction. */
  orient(o: Orientation): void {
    this.release()
    this.fit(undefined, this.standard.clone().multiply(rotationOf(o)))
  }

  /** Look square at a plane; from the far side if that is the view already and `flip` is set. */
  normalTo(normal: THREE.Vector3, up: THREE.Vector3, flip: boolean): void {
    this.release()
    const n = normal.clone().normalize()
    const square = Math.abs(lookRotation(n, up).dot(this.settled.quaternion)) > 1 - 1e-9
    if (flip && square) n.negate()
    this.fit(undefined, lookRotation(n, up))
  }

  /**
   * Turn the model by fixed angles, radians: `right` and `down` as a drag
   * would, then `roll`. `more` continues the last step, as a held key does,
   * without another entry in the history.
   */
  step(right: number, down: number, roll: number, pivot?: THREE.Vector3, more = false): void {
    if (!this.mayMove()) return
    const { quaternion, target } = this.settled
    const rotation = this.dragRotation(right, down, quaternion)
    if (roll) rotation.multiply(this.rollRotation(roll, quaternion))
    const about = pivot ?? target
    const to = {
      quaternion: rotation.clone().multiply(quaternion),
      target: target.clone().sub(about).applyQuaternion(rotation).add(about),
    }
    if (more) this.animate({ ...this.settled, ...to })
    else this.goTo(to)
  }

  // ---- Projection ----

  /**
   * Switch between perspective and orthographic. The picture keeps its size
   * at `at`, a point near the centre of the view: the surface seen there,
   * so the eye never lands inside the model.
   */
  setPerspective(on: boolean, at?: THREE.Vector3 | null): void {
    if (on === this.perspective) return
    this.release()
    // Letting go of a camera may have done it.
    if (on === this.perspective) return
    this.gesture = false
    this.takeOver()
    if (at) {
      const halfHeight = this.halfHeightAt(at)
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(this.state.quaternion)
      this.state.target.addScaledVector(back, at.clone().sub(this.state.target).dot(back))
      this.state.halfHeight = clampHeight(halfHeight)
    }
    this.projection = { ...this.projection, perspective: on }
    this.changed()
  }

  // ---- Document poses ----

  /** The view as a document pose: `fov` for perspective, `height` for orthographic. */
  pose(state: CameraState = this.state): CameraPose {
    const { quaternion, target, halfHeight } = state
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion)
    const distance = this.perspective ? this.distance(halfHeight) : Math.max(this.modelSize, 1) * 2
    const p = target.clone().addScaledVector(back, distance)
    return {
      position: [p.x, p.y, p.z],
      target: [target.x, target.y, target.z],
      up: [up.x, up.y, up.z],
      ...(this.perspective ? { fov: this.projection.fov } : { height: 2 * halfHeight }),
    }
  }

  /** Where a pose's camera is and how it projects; null if the pose is degenerate. */
  private read(p: CameraPose): PastView | null {
    const target = vec(p.target)
    const back = vec(p.position).sub(target)
    const distance = back.length()
    if (distance < 1e-9) return null
    return {
      projection: p.fov
        ? { perspective: true, fov: p.fov }
        : p.height
          ? { ...this.projection, perspective: false }
          : this.projection,
      quaternion: lookRotation(back, vec(p.up)),
      target,
      halfHeight: p.fov
        ? distance * Math.tan(p.fov / 2)
        : p.height
          ? p.height / 2
          : this.settled.halfHeight,
    }
  }

  /** Move to a saved pose. */
  goToPose(p: CameraPose): void {
    this.release()
    this.follow(p)
  }

  /** Be at a pose at once, as each frame of a walk is. */
  showPose(p: CameraPose): void {
    const to = this.read(p)
    if (!to) return
    this.takeOver()
    this.projection = to.projection
    this.state = clone(to)
    this.changed()
  }

  /** Move to a pose without letting go of the view, for its rig. */
  follow(p: CameraPose): void {
    const to = this.read(p)
    if (!to) return
    // The view left behind keeps its own projection in the history.
    if (!this.fresh) this.remember()
    this.fresh = false
    this.projection = to.projection
    this.animate(to)
  }

  /** Run `f` with the camera at `p`, then put everything back. */
  withPose<T>(p: CameraPose, f: () => T): T {
    const saved = { state: this.state, projection: this.projection, animation: this.animation }
    this.animation = null
    const at = this.read(p)
    if (at) {
      this.state = clone(at)
      this.projection = at.projection
    }
    this.place()
    try {
      return f()
    } finally {
      Object.assign(this, saved)
      this.place()
    }
  }
}
