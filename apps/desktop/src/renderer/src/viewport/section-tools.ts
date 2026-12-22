/**
 * The section view in one viewport: cuts its engine, picks the kernel's cut
 * faces, and, while a panel is open, draws the handles that move and turn
 * section planes, the sides of a zone and the ends of a model break.
 */
import * as THREE from 'three'
import type { ModelBreak, SectionPlane, SectionView } from '../../../shared/tools.gen'
import { type AsmPick, type Pick, useStore } from '../store'
import { formatAngle, formatLength } from '../units'
import { type V3, along, placePlane, zonePlanes } from './cut-math'
import type { Engine } from './engine'
import { followSections, useSection } from './section-state'

interface Handle {
  kind: 'move' | 'turn'
  /** What it does, for tests and the status bar. */
  name: string
  /** Where it is, and the direction it moves along or turns about. */
  at: V3
  axis: V3
  object: THREE.Object3D
  /** Follow a drag by so many mm or radians from where it began. */
  drag: (by: number) => void
}

const PLANE_COLORS = [0x2563eb, 0x16a34a, 0xd97706]
const ZONE = 0x7c3aed
const BREAK = 0x475569
const vec = (v: V3) => new THREE.Vector3(...v)

export class SectionTools {
  private readonly group = new THREE.Group()
  private handles: Handle[] = []
  private active: {
    handle: Handle
    x: number
    y: number
    start: number
    /** Turning seen edge on: pixels across the axis, and radians for each. */
    lever: { dir: THREE.Vector2; perPixel: number } | null
  } | null = null
  private readonly unsubscribe: () => void

  constructor(private readonly engine: Engine) {
    followSections()
    engine.scene.add(this.group)
    this.engine.cutting.set(useSection.getState().cut)
    this.unsubscribe = useSection.subscribe((s, was) => {
      if (s.cut !== was.cut) engine.cutting.set(s.cut)
      if (s.hover !== was.hover || s.picked !== was.picked)
        engine.cutting.markFaces(s.hover, s.picked)
      if (s.draft !== was.draft || s.breakDraft !== was.breakDraft || s.bases !== was.bases)
        this.showHandles()
    })
    this.showHandles()
  }

  dispose(): void {
    this.unsubscribe()
    this.clear()
    this.engine.scene.remove(this.group)
  }

  // ---- Pointer ----

  /** True when a handle takes the press. */
  onDown(e: PointerEvent): boolean {
    if (e.button !== 0 || !this.handles.length) return false
    const handle = this.handleAt(e.clientX, e.clientY)
    if (!handle) return false
    this.active = { handle, x: e.clientX, y: e.clientY, start: 0, lever: this.leverOf(handle) }
    this.active.start = this.measure(e)
    useSection.setState({ dragging: true })
    return true
  }

  onMove(e: PointerEvent): boolean {
    const a = this.active
    if (!a) {
      if (this.handles.length && !e.buttons)
        this.engine.canvas.style.cursor = this.engine.inPaneAt(e.clientX, e.clientY, () =>
          this.handleAt(e.clientX, e.clientY),
        )
          ? 'grab'
          : ''
      return false
    }
    let by = this.measure(e) - a.start
    if (a.handle.kind === 'turn' && !a.lever) by = Math.atan2(Math.sin(by), Math.cos(by))
    a.handle.drag(by)
    return true
  }

  onUp(): boolean {
    if (!this.active) return false
    this.endDrag()
    return true
  }

  /** The plane stays where it was dragged to; OK or Cancel in the panel decide. */
  endDrag(): void {
    if (!this.active) return
    this.active = null
    this.engine.canvas.style.cursor = ''
    useSection.setState({ dragging: false })
    useStore.getState().setStatus('')
  }

  /**
   * Whether the pointer is on a cut face of the kernel, given what else is
   * picked there: edges and vertices come first, and panels that pick model
   * geometry have no use for cut faces.
   */
  takes(p: Pick | AsmPick | null, x: number, y: number, click: boolean): boolean {
    const s = useStore.getState()
    const small = p?.kind === 'edge' || p?.kind === 'vertex'
    const free = !small && !s.pickTarget && !s.asmTarget && !s.sketch
    const face = free ? this.engine.cutting.cutFaceAt(x, y) : null
    const state = useSection.getState()
    const field = click ? 'picked' : 'hover'
    if (state[field] !== face) useSection.setState({ [field]: face })
    if (click && face !== null) {
      s.clearSelection()
      if (s.assembly) s.selectComponents([])
    }
    return face !== null
  }

  private handleAt(x: number, y: number): Handle | null {
    this.group.updateMatrixWorld(true)
    const hit = this.engine.hitsNear(this.group.children, x, y, 4)[0]
    if (!hit) return null
    return this.handles.find((h) => h.object.getObjectById(hit.object.id)) ?? null
  }

  /** How far along or about the active handle's axis the cursor is. */
  private measure(e: PointerEvent): number {
    const { handle, lever, x, y } = this.active!
    const [at, axis] = [vec(handle.at), vec(handle.axis)]
    // Dragging a break moves what is past it, so its own handles can't follow that.
    const about = useSection.getState().breakDraft ? null : at
    if (handle.kind === 'move') return this.engine.along(at, axis, e.clientX, e.clientY, about)
    if (lever)
      return lever.dir.dot(new THREE.Vector2(e.clientX - x, e.clientY - y)) * lever.perPixel
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, at)
    const p = this.engine.ray(e.clientX, e.clientY, at).intersectPlane(plane, new THREE.Vector3())
    if (!p) return this.active!.start
    const u = new THREE.Vector3(Math.abs(axis.x) > 0.9 ? 0 : 1, Math.abs(axis.x) > 0.9 ? 1 : 0, 0)
    u.addScaledVector(axis, -u.dot(axis)).normalize()
    p.sub(at)
    return Math.atan2(p.dot(axis.clone().cross(u)), p.dot(u))
  }

  /** How to turn with a ring that is seen nearly edge on. */
  private leverOf(h: Handle): { dir: THREE.Vector2; perPixel: number } | null {
    if (h.kind === 'move') return null
    const axis = vec(h.axis)
    const eye = this.engine.camera.getWorldDirection(new THREE.Vector3())
    if (Math.abs(eye.dot(axis)) > 0.25) return null
    // The near side of the ring moves this way for a positive turn.
    const reach = this.shownSize * RING
    const near = vec(h.at).addScaledVector(eye, -reach)
    const step = axis.clone().cross(eye.clone().negate()).normalize()
    const a = this.engine.toScreen(near)
    const b = this.engine.toScreen(near.clone().addScaledVector(step, reach * 0.01))
    const dir = new THREE.Vector2(b.x - a.x, b.y - a.y)
    const pixels = dir.length() || 1
    return { dir: dir.divideScalar(pixels), perPixel: 0.01 / pixels }
  }

  // ---- Handles ----

  /** The size of the model as drawn: a break makes it shorter. */
  private get shownSize(): number {
    const { cutting, modelBounds, size } = this.engine
    const { min, max } = cutting.shownBox(modelBounds, new THREE.Box3())
    return Math.min(size, min.distanceTo(max) || size)
  }

  private clear(): void {
    this.group.traverse((o) => {
      const { geometry, material } = o as Partial<THREE.Mesh>
      geometry?.dispose()
      for (const m of [material ?? []].flat()) m.dispose()
    })
    this.group.clear()
    this.handles = []
  }

  private showHandles(): void {
    const dragged = this.active?.handle.name
    this.clear()
    const { draft, breakDraft, bases } = useSection.getState()
    const { modelBounds } = this.engine
    const size = this.shownSize
    const centre = modelBounds.isEmpty()
      ? new THREE.Vector3()
      : modelBounds.getCenter(new THREE.Vector3())
    const units = useStore.getState().snapshot?.units
    const say = (text: string) => useStore.getState().setStatus(text)
    const length = (v: number) => (units ? formatLength(v, units) : '')
    const round = (v: number) => Math.round(v * 10) / 10

    draft?.planes?.forEach((p, i) => {
      const base = bases[i]
      if (!base) return
      const { origin, x_dir, normal, forward, axes } = placePlane(base, p)
      const n = vec(normal)
      const at = centre
        .clone()
        .addScaledVector(n, -n.dot(centre.clone().sub(vec(origin))))
        .toArray() as V3
      const color = PLANE_COLORS[i]!
      this.group.add(outline(at, x_dir, normal, size * 0.4, color))
      const [offset, [a, b]] = [p.offset ?? 0, p.rotation ?? [0, 0]]
      const edit = (change: Partial<SectionPlane>) => editPlane(i, change)
      this.add('move', `plane ${i + 1} offset`, at, forward, color, (by) => {
        const next = round(offset + by)
        edit({ offset: next })
        say(length(next))
      })
      const turned = (rotation: [number, number], about: 0 | 1) => {
        edit({ rotation })
        if (units) say(formatAngle(rotation[about], units))
      }
      const degree = Math.PI / 180
      const step = (v: number) => Math.round(v / degree) * degree
      this.add(
        'turn',
        `plane ${i + 1} about x`,
        at,
        axes[0],
        color,
        (by) => turned([step(a + by), b], 0),
        ring(at, axes[0], forward, size, color, 0.35),
      )
      this.add(
        'turn',
        `plane ${i + 1} about y`,
        at,
        axes[1],
        color,
        (by) => turned([a, step(b + by)], 1),
        ring(at, axes[1], forward, size, color, -0.35 - ARC),
      )
    })

    const { zonal } = draft ?? {}
    if (zonal) {
      const box = new THREE.Box3(vec(zonal[0]), vec(zonal[1]))
      const lines = new THREE.Box3Helper(box, ZONE)
      ;(lines.material as THREE.Material).depthTest = false
      lines.renderOrder = 9
      this.group.add(lines)
      zonePlanes(zonal).forEach(({ origin, normal }, i) => {
        const [axis, side] = [i >> 1, i & 1]
        this.add('move', `zone side ${i}`, origin, normal, ZONE, (by) => {
          const next: [V3, V3] = [[...zonal[0]], [...zonal[1]]]
          const to = round(zonal[side]![axis]! + (side ? by : -by))
          next[side]![axis] = side
            ? Math.max(to, zonal[0][axis]! + 0.1)
            : Math.min(to, zonal[1][axis]! - 0.1)
          useSection.setState({ draft: { ...useSection.getState().draft, zonal: next } })
          say(length(next[side]![axis]!))
        })
      })
    }

    if (breakDraft) {
      const n = vec(breakDraft.normal).normalize()
      const edit = (change: Partial<ModelBreak>) =>
        useSection.setState({ breakDraft: { ...useSection.getState().breakDraft!, ...change } })
      const { start, end } = breakDraft
      const on = (t: number) =>
        centre
          .clone()
          .addScaledVector(n, t - n.dot(centre))
          .toArray() as V3
      const [forward, back] = [n.toArray() as V3, n.clone().negate().toArray() as V3]
      // Each points away from the gap, into the half that it is drawn with.
      this.add('move', 'break start', on(start), back, BREAK, (by) => {
        const next = Math.min(round(start - by), end - 0.1)
        edit({ start: next })
        say(length(next))
      })
      this.add('move', 'break end', on(end), forward, BREAK, (by) => {
        const next = Math.max(round(end + by), start + 0.1)
        edit({ end: next })
        say(length(next))
      })
    }
    // Redrawing a handle must not restart its drag from where it is now.
    if (dragged) for (const h of this.handles) if (h.name === dragged) highlight(h.object)
    this.engine.requestRender()
  }

  private add(
    kind: Handle['kind'],
    name: string,
    at: V3,
    axis: V3,
    color: number,
    drag: Handle['drag'],
    object = arrow(at, axis, this.shownSize, color),
  ): void {
    object.userData.handle = name
    this.group.add(object)
    this.handles.push({ kind, name, at, axis, object, drag })
  }
}

/** Radius of the rings, as a share of the model's size, and how much of a turn they show. */
const RING = 0.16
const ARC = Math.PI / 3

const flat = (color: number) => new THREE.MeshBasicMaterial({ color, depthTest: false })

function editPlane(i: number, change: Partial<SectionPlane>): void {
  const draft: SectionView | undefined = useSection.getState().draft
  if (!draft?.planes?.[i]) return
  useSection.setState({
    draft: { ...draft, planes: draft.planes.map((p, k) => (k === i ? { ...p, ...change } : p)) },
  })
}

function arrow(at: V3, axis: V3, size: number, color: number): THREE.Object3D {
  const g = new THREE.Group()
  const length = size * 0.13
  const material = flat(color)
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(size * 0.004, size * 0.004, length, 10),
    material,
  )
  shaft.position.y = length / 2
  const head = new THREE.Mesh(new THREE.ConeGeometry(size * 0.014, size * 0.04, 16), material)
  head.position.y = length + size * 0.02
  // Easier to hit than it looks.
  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(size * 0.014, size * 0.014, length + size * 0.04, 8),
    flat(color),
  )
  grip.position.y = length / 2 + size * 0.02
  grip.visible = false
  g.add(shaft, head, grip)
  for (const o of g.children) o.renderOrder = 20
  g.position.set(...at)
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec(axis).normalize())
  return g
}

/** An arc about `axis`, starting `from` radians round from `forward`: clear of the arrow there. */
function ring(
  at: V3,
  axis: V3,
  forward: V3,
  size: number,
  color: number,
  from: number,
): THREE.Object3D {
  const g = new THREE.Group()
  const arc = (tube: number) =>
    new THREE.Mesh(new THREE.TorusGeometry(size * RING, size * tube, 8, 32, ARC), flat(color))
  const [shown, grip] = [arc(0.005), arc(0.014)]
  grip.visible = false
  shown.renderOrder = 20
  g.add(shown, grip)
  const z = vec(axis).normalize()
  const ahead = vec(forward).projectOnPlane(z).normalize()
  const side = z.clone().cross(ahead)
  const x = ahead.multiplyScalar(Math.cos(from)).addScaledVector(side, Math.sin(from))
  g.matrixAutoUpdate = false
  g.matrix.makeBasis(x, z.clone().cross(x), z).setPosition(...at)
  return g
}

function highlight(o: THREE.Object3D): void {
  o.traverse((m) => {
    if (m instanceof THREE.Mesh) (m.material as THREE.MeshBasicMaterial).color.set(0xf59e0b)
  })
}

/** The edge of a square in a plane. */
function outline(at: V3, x: V3, normal: V3, half: number, color: number): THREE.Object3D {
  const y = vec(normal).cross(vec(x)).toArray() as V3
  const corners = (
    [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ] as const
  ).map(([a, b]) => vec(along(along(at, x, a * half), y, b * half)))
  const line = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(corners),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }),
  )
  line.raycast = () => {}
  return line
}
