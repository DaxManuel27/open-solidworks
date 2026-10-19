/**
 * 3D annotations in the viewport: text and feature control frames drawn
 * into canvas textures, laid in their annotation view's plane (or facing the
 * viewer when unassigned), with leaders, extension lines and arrows.
 * Textures are cached by content, so moving or recolouring an annotation
 * doesn't redraw its text.
 */
import * as THREE from 'three'
import { FONT_FAMILY } from '../fonts'
import type { AnnotationLayout, PmiState, Vec3 } from '../protocol'

const INK = '#1d3f8f'
const DANGLING = '#c0262d'
const SELECTED = '#d97706'
/** Canvas pixels per text line. */
const LINE_PX = 48

interface Label {
  canvas: HTMLCanvasElement
  /** Width over height. */
  aspect: number
  lines: number
}

function drawLabel(a: AnnotationLayout, color: string): Label {
  const font = `${LINE_PX * 0.72}px "${FONT_FAMILY}", sans-serif`
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = font
  const pad = LINE_PX * 0.25
  const rows = a.rows ?? []
  // Frame cells: symbol, tolerance, datums.
  const cells = rows.map((r) => [r.symbol, r.tolerance, ...r.datums])
  const cellWidth = (t: string) => Math.max(LINE_PX, measure.measureText(t).width + 2 * pad)
  const frameWidth = Math.max(0, ...cells.map((c) => c.reduce((w, t) => w + cellWidth(t), 0)))
  const textWidth = Math.max(0, ...a.text.map((t) => measure.measureText(t).width + 2 * pad))
  const width = Math.ceil(Math.max(frameWidth, textWidth, LINE_PX))
  const lines = a.text.length + rows.length
  const height = Math.max(1, lines) * LINE_PX
  const canvas = document.createElement('canvas')
  canvas.width = width + 4
  canvas.height = height + 4
  const g = canvas.getContext('2d')!
  g.translate(2, 2)
  g.font = font
  g.fillStyle = color
  g.strokeStyle = color
  g.lineWidth = 2
  g.textBaseline = 'middle'
  let y = 0
  for (const t of a.text) {
    g.fillText(t, pad, y + LINE_PX / 2)
    if (a.boxed) g.strokeRect(0, y + 2, measure.measureText(t).width + 2 * pad, LINE_PX - 4)
    y += LINE_PX
  }
  for (const c of cells) {
    let x = 0
    for (const t of c) {
      const w = cellWidth(t)
      g.strokeRect(x, y + 1, w, LINE_PX - 2)
      g.textAlign = 'center'
      g.fillText(t, x + w / 2, y + LINE_PX / 2)
      g.textAlign = 'left'
      x += w
    }
    y += LINE_PX
  }
  return { canvas, aspect: canvas.width / canvas.height, lines: Math.max(1, lines) }
}

const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2])

function lineSegments(points: THREE.Vector3[], color: string): THREE.LineSegments {
  const g = new THREE.BufferGeometry().setFromPoints(points)
  const line = new THREE.LineSegments(
    g,
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
  )
  line.renderOrder = 20
  return line
}

/** A filled arrowhead (or datum triangle) at `tip` pointing along `dir`. */
function arrow(tip: THREE.Vector3, dir: THREE.Vector3, size: number, color: string): THREE.Mesh {
  const d = dir.clone().normalize()
  const side = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 0, 1))
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
  side.normalize().multiplyScalar(size * 0.3)
  const back = tip.clone().addScaledVector(d, -size)
  const g = new THREE.BufferGeometry().setFromPoints([
    tip,
    back.clone().add(side),
    back.clone().sub(side),
  ])
  const m = new THREE.Mesh(
    g,
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      depthTest: false,
      transparent: true,
    }),
  )
  m.renderOrder = 20
  return m
}

export class AnnotationLayer {
  readonly group = new THREE.Group()
  private labels = new Map<string, { texture: THREE.CanvasTexture; label: Label }>()
  private pickables: { object: THREE.Object3D; id: number }[] = []
  private state: PmiState | null = null
  private selected: number | null = null
  private hiddenAll = false
  /** Positions of annotations being dragged. */
  private moved = new Map<number, Vec3>()

  set(state: PmiState | null, selected: number | null, hiddenAll: boolean): void {
    this.state = state
    this.selected = selected
    this.hiddenAll = hiddenAll
    this.moved.clear()
    this.rebuild(hiddenAll)
  }

  /** Draw an annotation at a new text position while it is dragged. */
  move(id: number, at: Vec3 | null): void {
    if (at) this.moved.set(id, at)
    else this.moved.delete(id)
    this.rebuild(this.hiddenAll)
  }

  /** The plane an annotation's text lies in: its view's, or `null` when it
   * faces the viewer. */
  plane(id: number): { point: Vec3; normal: Vec3 | null } | null {
    const a = this.state?.annotations.find((x) => x.id === id)
    if (!a) return null
    const n = a.normal
    return { point: a.at, normal: n[0] || n[1] || n[2] ? n : null }
  }

  private used = new Set<string>()

  private label(
    a: AnnotationLayout,
    color: string,
  ): { texture: THREE.CanvasTexture; label: Label } {
    const key = JSON.stringify([a.text, a.rows, a.boxed, color])
    this.used.add(key)
    let entry = this.labels.get(key)
    if (!entry) {
      const label = drawLabel(a, color)
      const texture = new THREE.CanvasTexture(label.canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = 4
      entry = { texture, label }
      this.labels.set(key, entry)
    }
    return entry
  }

  private rebuild(hiddenAll: boolean): void {
    for (const o of [...this.group.children]) {
      o.traverse((x) => {
        ;(x as THREE.Mesh).geometry?.dispose()
        const m = (x as THREE.Mesh).material as THREE.Material | undefined
        if (m && !(m instanceof THREE.SpriteMaterial) && !(m as THREE.MeshBasicMaterial).map)
          m.dispose()
      })
      this.group.remove(o)
    }
    this.pickables = []
    this.used.clear()
    const s = this.state
    if (s && !hiddenAll) this.build(s)
    // Textures no annotation shows any more.
    for (const [key, entry] of this.labels) {
      if (!this.used.has(key)) {
        entry.texture.dispose()
        this.labels.delete(key)
      }
    }
  }

  private build(s: PmiState): void {
    const h = s.text_height
    for (const a of s.annotations) {
      if (a.hidden) continue
      const color = a.id === this.selected ? SELECTED : a.dangling ? DANGLING : INK
      const { texture, label } = this.label(a, color)
      const height = h * 1.35 * label.lines
      const width = height * label.aspect
      const at = v3(this.moved.get(a.id) ?? a.at)
      const anchor = v3(a.anchor)
      const normal = v3(a.normal)
      const node = new THREE.Group()
      let right: THREE.Vector3
      let up: THREE.Vector3
      let text: THREE.Object3D
      if (normal.lengthSq() < 1e-9) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }),
        )
        sprite.center.set(0, 0)
        sprite.scale.set(width, height, 1)
        sprite.position.copy(at)
        sprite.renderOrder = 21
        text = sprite
        right = new THREE.Vector3(1, 0, 0)
        up = new THREE.Vector3(0, 1, 0)
      } else {
        const n = normal.clone().normalize()
        up = v3(a.up).normalize()
        right = new THREE.Vector3().crossVectors(up, n).normalize()
        if (a.annotation.flipped) right.negate()
        const plane = new THREE.Mesh(
          new THREE.PlaneGeometry(width, height).translate(width / 2, height / 2, 0),
          new THREE.MeshBasicMaterial({
            map: texture,
            transparent: true,
            depthTest: false,
            side: THREE.DoubleSide,
          }),
        )
        plane.matrixAutoUpdate = false
        plane.matrix
          .makeBasis(right, up, new THREE.Vector3().crossVectors(right, up))
          .setPosition(at)
        plane.renderOrder = 21
        text = plane
      }
      node.add(text)
      this.pickables.push({ object: text, id: a.id })
      // Leader or dimension lines.
      const size = h * 0.9
      if (a.ends) {
        const [p, q] = [v3(a.ends[0]), v3(a.ends[1])]
        const dir = q.clone().sub(p)
        const len = dir.length()
        if (len > 1e-9) {
          dir.normalize()
          const mid = p.clone().add(q).multiplyScalar(0.5)
          const off = at.clone().sub(mid)
          off.addScaledVector(dir, -off.dot(dir))
          const p2 = p.clone().add(off)
          const q2 = q.clone().add(off)
          const ext = off
            .clone()
            .normalize()
            .multiplyScalar(size * 0.4)
          node.add(lineSegments([p, p2.clone().add(ext), q, q2.clone().add(ext), p2, q2], color))
          node.add(arrow(p2, dir.clone().negate(), size, color))
          node.add(arrow(q2, dir, size, color))
        }
      } else {
        const corner = at.clone().addScaledVector(up, height / 2)
        if (corner.distanceTo(anchor) > size * 0.5) {
          node.add(lineSegments([corner, anchor], color))
          const dir = anchor.clone().sub(corner)
          node.add(arrow(anchor, dir, size, color))
        }
      }
      void right
      this.group.add(node)
    }
  }

  /** The annotation under a ray, if any. */
  pick(ray: THREE.Raycaster): number | null {
    const hits = ray.intersectObjects(
      this.pickables.map((p) => p.object),
      false,
    )
    const hit = hits[0]
    return hit ? (this.pickables.find((p) => p.object === hit.object)?.id ?? null) : null
  }

  dispose(): void {
    for (const { texture } of this.labels.values()) texture.dispose()
    this.labels.clear()
  }
}
