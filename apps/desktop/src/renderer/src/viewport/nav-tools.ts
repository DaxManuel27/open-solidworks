/**
 * Navigation that needs the pointer or the keyboard: zoom to an area,
 * rotate about a picked entity, roll, and turning by arrow keys. The
 * viewport offers events here first; while a tool is active, dragging with
 * the main button belongs to it, and the other buttons and the wheel still
 * pan and zoom.
 */
import * as THREE from 'three'
import type { AsmPick, Pick } from '../store'
import { useStore } from '../store'
import type { AssemblyView } from './assembly-view'
import { COLORS, type Engine } from './engine'
import { type Pivot, entityPivot, entityPoints } from './entity-geometry'
import { type NavTool, useNavigation } from './navigation'
import { boxCorners } from './orientation'
import type { Sketcher } from './sketcher'

/** Arrow keys turn the model by this much, or by a right angle with Shift. */
const STEP = THREE.MathUtils.degToRad(15)
/** Movement below this many pixels is a click. */
const CLICK = 3

interface Drag {
  tool: NavTool
  startX: number
  startY: number
  x: number
  y: number
  moved: boolean
  /** What rotate-about turns about when nothing is picked. */
  surface: THREE.Vector3 | null
}

export class NavTools {
  private drag: Drag | null = null
  private pivot: Pivot | null = null
  private readonly marker = new THREE.Group()
  private readonly frame = document.createElement('div')

  constructor(
    private readonly engine: Engine,
    private readonly assembly: AssemblyView,
    private readonly sketcher: Sketcher,
  ) {
    this.frame.className = 'zoom-area'
    this.frame.hidden = true
    engine.canvas.parentElement!.appendChild(this.frame)
    engine.scene.add(this.marker)
  }

  dispose(): void {
    this.setPivot(null)
    this.frame.remove()
    this.engine.scene.remove(this.marker)
  }

  // ---- Tools ----

  /** Make `tool` the active one; null puts the active one away. */
  start(tool: NavTool | null): void {
    this.endDrag()
    this.setPivot(tool === 'rotate_about' ? this.selectedPivot() : null)
    this.engine.canvas.style.cursor =
      tool === 'zoom_area' ? 'crosshair' : tool === 'roll' ? 'grab' : ''
    useNavigation.setState({ tool })
    // Escape should reach the tool, not the menu button that started it.
    if (tool) this.engine.canvas.focus({ preventScroll: true })
    useStore
      .getState()
      .setStatus(
        tool === 'zoom_area'
          ? 'Drag a box around the area to zoom to'
          : tool === 'roll'
            ? 'Drag around the centre of the view to roll it; Esc ends'
            : tool === 'rotate_about'
              ? 'Click a vertex, edge or face to turn about, then drag; Esc ends'
              : '',
      )
  }

  /** Another document opened: its views and entities are not this one's. */
  documentChanged(): void {
    if (useNavigation.getState().tool) this.start(null)
    this.engine.viewCamera.startOver()
  }

  /** The model moved or was rebuilt, so what was picked may be elsewhere. */
  modelChanged(): void {
    if (this.pivot) this.setPivot(null)
  }

  /** End a drag whose release never came. */
  endDrag(): void {
    this.drag = null
    this.frame.hidden = true
  }

  /** True when an active tool takes the press. */
  onDown(e: PointerEvent): boolean {
    const { tool } = useNavigation.getState()
    if (!tool || e.button !== 0) return false
    const { clientX: x, clientY: y } = e
    // Pressing on an entity and dragging turns about it at once.
    if (tool === 'rotate_about' && !this.pivot) this.setPivot(this.pivotAt(x, y))
    const surface = tool === 'rotate_about' ? this.engine.surfaceAt(x, y) : null
    this.drag = { tool, startX: x, startY: y, x, y, moved: false, surface }
    this.engine.viewCamera.beginGesture()
    return true
  }

  onMove(e: PointerEvent): boolean {
    const d = this.drag
    if (!d) return false
    if (!e.buttons) {
      this.endDrag()
      return false
    }
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) <= CLICK) return true
    d.moved = true
    const [x0, y0] = [d.x, d.y]
    d.x = e.clientX
    d.y = e.clientY
    if (d.tool === 'zoom_area') this.showFrame(d)
    else if (d.tool === 'roll') {
      const r = this.engine.canvas.getBoundingClientRect()
      const centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      this.engine.viewCamera.roll(angleAbout(centre, x0, y0, d.x, d.y))
    } else this.turn(d, x0, y0)
    return true
  }

  onUp(): boolean {
    const d = this.drag
    if (!d) return false
    this.endDrag()
    if (d.tool === 'zoom_area') {
      if (d.moved && this.zoomToArea(d)) this.start(null)
    } else if (d.tool === 'rotate_about' && !d.moved) {
      this.setPivot(this.pivotAt(d.startX, d.startY))
    }
    return true
  }

  /** True when the key was for navigation. */
  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && useNavigation.getState().tool) {
      this.start(null)
      return true
    }
    if (!e.key.startsWith('Arrow') || e.ctrlKey || e.metaKey) return false
    // Arrow keys in the trees, tabs and panels stay theirs.
    const target = e.target as HTMLElement
    if (target !== document.body && !target.closest('.viewport')) return false
    const angle = e.shiftKey ? Math.PI / 2 : STEP
    const across = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const down = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const view = this.engine.viewCamera
    if (e.altKey) {
      if (!across) return false
      view.step(0, 0, -across * angle, undefined, e.repeat)
    } else view.step(across * angle, down * angle, 0, this.pivot?.point, e.repeat)
    return true
  }

  // ---- Zooming ----

  private showFrame(d: Drag): void {
    const r = this.engine.canvas.getBoundingClientRect()
    const { left, top, width, height } = rectangle(d)
    Object.assign(this.frame.style, {
      left: `${left - r.left}px`,
      top: `${top - r.top}px`,
      width: `${width}px`,
      height: `${height}px`,
    })
    this.frame.hidden = false
  }

  /** Fill the view with a dragged rectangle; false if it is too thin to mean anything. */
  private zoomToArea(d: Drag): boolean {
    const area = rectangle(d)
    if (area.width <= CLICK || area.height <= CLICK) return false
    const { width, height } = this.engine.viewSize
    const view = this.engine.viewCamera
    const target = this.engine.centreOf(area)
    const share = Math.max(area.width / width, area.height / height)
    view.goTo({ target, halfHeight: view.halfHeightAt(target) * share })
    return true
  }

  /** Fill the view with the selected entities or components; says so if they have no place. */
  zoomToSelection(): void {
    const points = this.selectionPoints()
    if (points.length)
      this.engine.viewCamera.fit(points, undefined, this.engine.size * 0.02, (target, back) =>
        this.engine.clearance(target, back),
      )
    else useStore.getState().toast('The selection has no geometry to zoom to', 'info')
  }

  private selectionPoints(): THREE.Vector3[] {
    const s = useStore.getState()
    const note = (s.assembly?.pmi ?? s.snapshot?.pmi)?.annotations.find(
      (a) => a.id === s.pmiSelection,
    )
    if (s.sketch && s.sketchSelection.length) return this.sketcher.points(s.sketchSelection)
    if (note && !s.selection.length && !s.asmSelection.length && !s.asmComponents.length)
      return [note.at, note.anchor, ...(note.ends ?? [])].map((p) => new THREE.Vector3(...p))
    if (!s.assembly) return s.selection.flatMap((x) => this.engine.pickPoints(x.pick))
    const picked = s.asmSelection.flatMap(({ pick }) => {
      const part = pick && this.assembly.placedUnder(pick.component)[0]
      return part
        ? entityPoints(part.topology, pick.kind, pick.index).map((p) => p.applyMatrix4(part.matrix))
        : []
    })
    if (picked.length) return picked
    return s.asmComponents
      .flatMap((key) => this.assembly.placedUnder(key))
      .flatMap(({ topology, matrix }) => {
        if (!topology.geometry.boundingBox) topology.geometry.computeBoundingBox()
        return boxCorners(topology.geometry.boundingBox!).map((p) => p.applyMatrix4(matrix))
      })
  }

  // ---- Rotating about an entity ----

  private turn(d: Drag, x0: number, y0: number): void {
    const view = this.engine.viewCamera
    const [dx, dy] = [d.x - x0, d.y - y0]
    const p = this.pivot
    if (!p?.axis) {
      view.rotate(dx, dy, p?.point ?? d.surface ?? undefined)
      return
    }
    const toEye = new THREE.Vector3(0, 0, 1).applyQuaternion(view.quaternion).dot(p.axis)
    if (Math.abs(toEye) < 0.95) {
      view.rotateAboutAxis(p.point, p.axis, view.dragAngle(p.axis, dx, dy))
      return
    }
    // The line points at the viewer: go round it on screen.
    const r = this.engine.canvas.getBoundingClientRect()
    const s = this.engine.toScreen(p.point)
    const centre = { x: r.left + s.x, y: r.top + s.y }
    view.rotateAboutAxis(p.point, p.axis, Math.sign(toEye) * angleAbout(centre, x0, y0, d.x, d.y))
  }

  private selectedPivot(): Pivot | null {
    const s = useStore.getState()
    if (s.assembly) {
      const pick = s.asmSelection[0]?.pick
      return pick ? this.assemblyPivot(pick) : null
    }
    const pick = s.selection[0]?.pick
    return pick ? this.partPivot(pick) : null
  }

  private pivotAt(x: number, y: number): Pivot | null {
    if (useStore.getState().assembly) {
      const pick = this.assembly.pick(x, y, ['vertex', 'edge', 'face'])
      return pick && this.assemblyPivot(pick)
    }
    const pick = this.engine.pick(x, y, ['vertex', 'edge', 'face'])
    return pick && this.partPivot(pick)
  }

  private partPivot(pick: Pick): Pivot | null {
    const t = this.engine.topology()
    return t && 'index' in pick ? entityPivot(t, pick.kind, pick.index) : null
  }

  private assemblyPivot(pick: AsmPick): Pivot | null {
    const part = this.assembly.placedUnder(pick.component)[0]
    const p = part && entityPivot(part.topology, pick.kind, pick.index)
    return p
      ? {
          point: p.point.applyMatrix4(part.matrix),
          axis: p.axis?.transformDirection(part.matrix),
        }
      : null
  }

  private setPivot(pivot: Pivot | null): void {
    this.pivot = pivot
    this.marker.traverse((o) => {
      if (!(o instanceof THREE.Points || o instanceof THREE.Line)) return
      o.geometry.dispose()
      ;(o.material as THREE.Material).dispose()
    })
    this.marker.clear()
    if (pivot) {
      const point = new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([pivot.point]),
        new THREE.PointsMaterial({
          color: COLORS.handle,
          size: 9,
          sizeAttenuation: false,
          depthTest: false,
        }),
      )
      point.renderOrder = 12
      this.marker.add(point)
      if (pivot.axis) {
        const reach = pivot.axis.clone().multiplyScalar(this.engine.size)
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            pivot.point.clone().sub(reach),
            pivot.point.clone().add(reach),
          ]),
          new THREE.LineBasicMaterial({ color: COLORS.handle, depthTest: false }),
        )
        line.renderOrder = 12
        this.marker.add(line)
      }
    }
    this.engine.requestRender()
  }
}

function rectangle(d: Drag): { left: number; top: number; width: number; height: number } {
  return {
    left: Math.min(d.startX, d.x),
    top: Math.min(d.startY, d.y),
    width: Math.abs(d.x - d.startX),
    height: Math.abs(d.y - d.startY),
  }
}

/** Anticlockwise angle from one screen point to another, seen from `centre`. */
function angleAbout(
  centre: { x: number; y: number },
  x0: number,
  y0: number,
  x: number,
  y: number,
): number {
  const a = Math.atan2(y0 - centre.y, x0 - centre.x) - Math.atan2(y - centre.y, x - centre.x)
  return Math.atan2(Math.sin(a), Math.cos(a))
}
