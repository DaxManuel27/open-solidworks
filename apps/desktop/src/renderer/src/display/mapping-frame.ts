/**
 * The frame of a texture or decal in the viewport: one tile's outline, with
 * handles that move it (its origin), size it (corner) and turn it (stalk).
 */
import * as THREE from 'three'
import type { TextureMapping } from '../../../shared/tools.gen'
import type { Vec3 } from '../protocol'
import type { Engine } from '../viewport/engine'
import { mappingFrame } from '../viewport/texture-mapping'

type Handle = 'move' | 'size' | 'turn'
/** How near a handle a press takes it, pixels. */
const REACH = 12
const COLOR = 0xf97316

interface Quad {
  /** The mapping's origin, on the surface: what the image turns and grows about. */
  center: THREE.Vector3
  /** The tile's sides from there, in tiles. */
  left: number
  bottom: number
  /** Along the image's right and up, and out of it. */
  right: THREE.Vector3
  up: THREE.Vector3
  out: THREE.Vector3
}

const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z]
const of = (v: readonly number[]) => new THREE.Vector3(v[0], v[1], v[2])

export class MappingFrame {
  private readonly group = new THREE.Group()
  private readonly outline = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    // See-through ones are drawn last, over decals.
    new THREE.LineBasicMaterial({ color: COLOR, depthTest: false, transparent: true }),
  )
  private readonly dots = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({
      color: COLOR,
      size: 11,
      sizeAttenuation: false,
      depthTest: false,
      transparent: true,
    }),
  )
  private mapping: TextureMapping | null = null
  private quad: Quad | null = null
  private drag: {
    handle: Handle
    pointer: number
    start: TextureMapping
    quad: Quad
    at: THREE.Vector3
    /** Where the handle was when it was taken. */
    held: THREE.Vector3
  } | null = null

  constructor(
    private readonly engine: Engine,
    /** A decal is centred on the origin; a texture's tile starts there. */
    private readonly decal: boolean,
    private readonly onChange: (m: TextureMapping) => void,
  ) {
    this.group.add(this.outline, this.dots)
    this.outline.renderOrder = this.dots.renderOrder = 20
    for (const o of [this.outline, this.dots]) o.frustumCulled = false
    engine.scene.add(this.group)
    // Ahead of the viewport's own listeners.
    engine.canvas.addEventListener('pointerdown', this.onDown, true)
    engine.canvas.addEventListener('pointermove', this.onMove, true)
    engine.canvas.addEventListener('pointerup', this.onUp, true)
    engine.canvas.addEventListener('pointercancel', this.onUp, true)
  }

  dispose(): void {
    const { canvas, scene } = this.engine
    canvas.removeEventListener('pointerdown', this.onDown, true)
    canvas.removeEventListener('pointermove', this.onMove, true)
    canvas.removeEventListener('pointerup', this.onUp, true)
    canvas.removeEventListener('pointercancel', this.onUp, true)
    canvas.style.cursor = ''
    scene.remove(this.group)
    for (const o of [this.outline, this.dots]) {
      o.geometry.dispose()
      o.material.dispose()
    }
    this.engine.requestRender()
  }

  /** Follow a mapping; one along the surface has no frame. */
  set(mapping: TextureMapping | null): void {
    this.mapping = mapping
    const quad = mapping && (mapping.kind ?? 'surface') !== 'surface' ? this.quadOf(mapping) : null
    this.quad = quad
    this.group.visible = !!quad
    if (quad) {
      const { move, size, turn } = this.handles(mapping!, quad)
      const [w, h] = mapping!.size ?? [100, 100]
      const corner = (x: number, y: number) =>
        quad.center
          .clone()
          .addScaledVector(quad.right, x * w)
          .addScaledVector(quad.up, y * h)
      const { left, bottom } = quad
      const [a, b, c, d] = [
        corner(left, bottom),
        corner(left + 1, bottom),
        corner(left + 1, bottom + 1),
        corner(left, bottom + 1),
      ]
      const top = corner(0, bottom + 1)
      this.outline.geometry.setFromPoints([a, b, b, c, c, d, d, a, top, turn])
      this.dots.geometry.setFromPoints([move, size, turn])
    }
    this.engine.requestRender()
  }

  /** Where the handles are on the page, for tests and hit testing. */
  onPage(): Record<Handle, [number, number]> | null {
    if (!this.quad || !this.mapping) return null
    const r = this.engine.canvas.getBoundingClientRect()
    const at = (p: THREE.Vector3): [number, number] => {
      const s = this.engine.toScreen(p)
      return [r.left + s.x, r.top + s.y]
    }
    const { move, size, turn } = this.handles(this.mapping, this.quad)
    return { move: at(move), size: at(size), turn: at(turn) }
  }

  private handles(m: TextureMapping, q: Quad): Record<Handle, THREE.Vector3> {
    const [w, h] = m.size ?? [100, 100]
    // The corner farthest from the origin, so that sizing about it is steady.
    const far = (start: number) => (Math.abs(start) > Math.abs(start + 1) ? start : start + 1)
    return {
      move: q.center,
      size: q.center
        .clone()
        .addScaledVector(q.right, far(q.left) * w)
        .addScaledVector(q.up, far(q.bottom) * h),
      turn: q.center.clone().addScaledVector(q.up, (q.bottom + 1) * h + 0.25 * Math.max(w, h)),
    }
  }

  private quadOf(m: TextureMapping): Quad {
    const [x, y, z] = mappingFrame(m.axis ?? [0, 0, 1], m.up ?? [0, 1, 0]).map(of) as [
      THREE.Vector3,
      THREE.Vector3,
      THREE.Vector3,
    ]
    const center = of(m.origin ?? [0, 0, 0])
    let [right, up, out] = [x, y, z]
    if (m.kind === 'cylindrical' || m.kind === 'spherical') {
      // The image's middle faces `up`, with the axis upwards on it.
      ;[right, up, out] = [x.clone().negate(), z, y]
      // Just off the outermost surface that way.
      center.addScaledVector(out, this.engine.clearance(center, out))
    }
    const { rotation = 0 } = m
    const [c, s] = [Math.cos(rotation), Math.sin(rotation)]
    const [u, v] = m.offset ?? [0, 0]
    const half = this.decal ? 0.5 : 0
    return {
      center,
      left: u - half,
      bottom: v - half,
      out,
      right: right.clone().multiplyScalar(c).addScaledVector(up, s),
      up: up.clone().multiplyScalar(c).addScaledVector(right, -s),
    }
  }

  /** The point of the quad under the cursor, which holds the handle at `held`. */
  private onQuad(q: Quad, e: PointerEvent, held: THREE.Vector3): THREE.Vector3 | null {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(q.out, q.center)
    return this.engine.ray(e.clientX, e.clientY, held).intersectPlane(plane, new THREE.Vector3())
  }

  private handleAt(e: PointerEvent): Handle | null {
    const page = this.onPage()
    if (!page) return null
    let best: Handle | null = null
    let distance = REACH
    for (const [handle, [x, y]] of Object.entries(page) as [Handle, [number, number]][]) {
      const d = Math.hypot(e.clientX - x, e.clientY - y)
      if (d < distance) [best, distance] = [handle, d]
    }
    return best
  }

  private readonly onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.quad || !this.mapping) return
    const handle = this.handleAt(e)
    if (!handle) return
    const held = this.handles(this.mapping, this.quad)[handle]
    const at = this.onQuad(this.quad, e, held)
    if (!at) return
    e.stopImmediatePropagation()
    this.engine.canvas.setPointerCapture(e.pointerId)
    this.drag = { handle, pointer: e.pointerId, start: this.mapping, quad: this.quad, at, held }
  }

  private readonly onMove = (e: PointerEvent) => {
    if (!this.drag) {
      if (!e.buttons) this.engine.canvas.style.cursor = this.handleAt(e) ? 'grab' : ''
      return
    }
    e.stopImmediatePropagation()
    const moved = this.moved(e)
    if (moved) this.onChange(moved)
  }

  private readonly onUp = (e: PointerEvent) => {
    if (!this.drag) return
    e.stopImmediatePropagation()
    this.engine.canvas.releasePointerCapture(this.drag.pointer)
    this.drag = null
  }

  private moved(e: PointerEvent): TextureMapping | null {
    const { handle, start, quad, at, held } = this.drag!
    if (handle === 'move' && (start.kind === 'cylindrical' || start.kind === 'spherical'))
      return this.moveAround(start, e)
    const now = this.onQuad(quad, e, held)
    if (!now) return null
    if (handle === 'move')
      return {
        ...start,
        origin: vec(
          of(start.origin ?? [0, 0, 0])
            .add(now)
            .sub(at),
        ),
      }
    const [from, to] = [at.clone().sub(quad.center), now.clone().sub(quad.center)]
    if (handle === 'size') {
      const scale = to.length() / from.length()
      if (!(scale > 1e-3)) return null
      const [w, h] = start.size ?? [100, 100]
      return { ...start, size: [w * scale, h * scale] }
    }
    const angle = (v: THREE.Vector3) => Math.atan2(v.dot(quad.up), v.dot(quad.right))
    return { ...start, rotation: (start.rotation ?? 0) + angle(to) - angle(from) }
  }

  /** Turn the image round its axis to the surface under the cursor. */
  private moveAround(start: TextureMapping, e: PointerEvent): TextureMapping | null {
    const hit = this.engine.surfaceAt(e.clientX, e.clientY)
    if (!hit) return null
    const origin = of(start.origin ?? [0, 0, 0])
    const axis = of(start.axis ?? [0, 0, 1]).normalize()
    const out = hit.clone().sub(origin)
    if (start.kind === 'spherical') {
      if (out.length() < 1e-6) return null
      out.normalize()
      const tilted = axis.addScaledVector(out, -axis.dot(out))
      if (tilted.length() < 0.05) return null
      return { ...start, up: vec(out), axis: vec(tilted.normalize()) }
    }
    const along = out.dot(axis)
    out.addScaledVector(axis, -along)
    if (out.length() < 1e-6) return null
    return { ...start, up: vec(out.normalize()), origin: vec(origin.addScaledVector(axis, along)) }
  }
}
