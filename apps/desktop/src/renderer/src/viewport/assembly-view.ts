import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import type { ModelDisplayStyle, ModelTangentEdges } from '../../../shared/tools.gen'
import type {
  AsmInstance,
  AsmScene,
  AssemblyLook,
  DisplaySettings,
  Kind,
  MeshPayload,
} from '../protocol'
import { decodeF32, decodeU32 } from '../protocol'
import type { AsmMarks, AsmPick } from '../store'
import { type CapSource, capGeometry, disposeCapGeometry } from './caps'
import { SKIP_SECTION, skipPlanes, wholeCopy } from './clip-shader'
import { closedFaces } from './cut-math'
import { DEFAULT_STYLE, typeShown } from './display-state'
import { componentStyle, everDrawn, faceRuns, isLineStyle, lineOfSight } from './edge-lines'
import { BEHIND, COLORS, type Engine, axisLines } from './engine'
import type { Topology } from './entity-geometry'
import { ComponentLooks } from './looks'
import {
  type PassGeometry,
  type PassMesh,
  disposePasses,
  passGeometry,
  passObjects,
} from './style-passes'
import { temporaryAxes } from './temporary-axes'

/** A part's tessellation, uploaded once and shared by its instances. */
interface PartGeometry {
  mesh: THREE.BufferGeometry
  /** The same tessellation, for its lines and axes. */
  source: PassMesh
  /** What each display style in use draws besides the shaded faces. */
  passes: Map<ModelDisplayStyle, PassGeometry>
  axes?: ReturnType<typeof temporaryAxes>
  /** Which faces belong to solids, and those faces to cap; found when first cut. */
  closed?: boolean[]
  cap?: THREE.BufferGeometry
  faceRanges: Uint32Array
  edgePoints: Float32Array
  edgeRanges: Uint32Array
  vertices: Float32Array
  faceCount: number
}

interface Placed {
  key: string[]
  id: string
  part: PartGeometry
  /** The part's key in the scene. */
  partKey: string
  matrix: THREE.Matrix4
  mesh: THREE.Mesh
  /** Lines and hiding faces, in the component's style. */
  lines: THREE.Group
  /** Temporary axes, while shown. */
  axes: THREE.Object3D | null
  decals: THREE.Group
  style: ModelDisplayStyle
  derived: boolean
}

interface SurfaceHit {
  placed: Placed
  face: number
  point: THREE.Vector3
  local: THREE.Vector3
}

export interface AsmHighlights {
  hover: AsmPick | null
  selected: AsmPick[]
  components: string[][]
  marks: AsmMarks
}

export type TriadHandle = { type: 'move' | 'rotate'; axis: 0 | 1 | 2 }

/** Drawings that sections leave whole. */
const wholePasses = (g: PassGeometry): PassGeometry => ({
  hiding: g.hiding && wholeCopy(g.hiding),
  lines: g.lines.map((l) => ({
    ...l,
    geometry: wholeCopy(l.geometry) as THREE.InstancedBufferGeometry,
  })),
})

const AXIS_COLORS = [0xdc2626, 0x16a34a, 0x2563eb]
const keyOf = (k: string[]) => k.join('/')

function partGeometry(p: MeshPayload): PartGeometry {
  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute('position', new THREE.BufferAttribute(decodeF32(p.positions), 3))
  mesh.setAttribute('normal', new THREE.BufferAttribute(decodeF32(p.normals), 3))
  mesh.setAttribute('uv', new THREE.BufferAttribute(decodeF32(p.uvs), 2))
  mesh.setIndex(new THREE.BufferAttribute(decodeU32(p.indices), 1))
  mesh.computeBoundingSphere()
  const edgePoints = decodeF32(p.edge_points)
  const edgeRanges = decodeU32(p.edge_ranges)
  const faceRanges = decodeU32(p.face_ranges)
  return {
    mesh,
    source: {
      geometry: mesh,
      positions: mesh.getAttribute('position').array,
      normals: mesh.getAttribute('normal').array,
      indices: mesh.getIndex()!.array,
      faceRanges,
      edgePoints,
      edgeRanges,
      edgeFlags: decodeU32(p.edge_flags),
    },
    passes: new Map(),
    faceRanges,
    edgePoints,
    edgeRanges,
    vertices: decodeF32(p.vertices),
    faceCount: p.face_count,
  }
}

/** The face a triangle belongs to. */
function faceAt({ faceRanges: r }: PartGeometry, triangle: number): number {
  let lo = 0
  let hi = r.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (r[mid]! <= triangle) lo = mid
    else hi = mid - 1
  }
  return lo
}

function disposeStyles(p: PartGeometry): void {
  for (const g of p.passes.values()) disposePasses(g)
  p.passes.clear()
}

function disposePart(p: PartGeometry): void {
  disposeStyles(p)
  if (p.cap) disposeCapGeometry(p.cap)
  p.mesh.dispose()
}

/** Draws an assembly: shared part meshes placed per instance. */
export class AssemblyView {
  private group = new THREE.Group()
  private overlay = new THREE.Group()
  private lines = new THREE.Group()
  private triad = new THREE.Group()
  private parts = new Map<string, PartGeometry>()
  private placed: Placed[] = []
  private readonly looks: ComponentLooks
  private showDecals = true
  private highlights: AsmHighlights = {
    hover: null,
    selected: [],
    components: [],
    marks: { faces: [], meshes: [] },
  }
  private axes = new THREE.Group()
  private style: ModelDisplayStyle = DEFAULT_STYLE
  private tangentEdges: ModelTangentEdges = 'visible'
  private componentStyles: NonNullable<DisplaySettings['component_styles']> = []
  private showAxes = false
  private triadHandles: { object: THREE.Object3D; handle: TriadHandle }[] = []
  /** Triad origin and axes, while one is shown. */
  triadFrame: THREE.Matrix4 | null = null

  constructor(private readonly engine: Engine) {
    this.looks = new ComponentLooks(engine.textures)
    engine.scene.add(this.group, this.lines, this.overlay, this.triad, this.axes)
    engine.addSurfaces(() => this.placed.map((p) => p.mesh))
    engine.cutting.addModel(() => [this.group, this.overlay])
    engine.cutting.addSolids(() => this.listSolids())
    engine.cutting.onWhole(() => {
      for (const p of this.placed) this.drawLines(p)
      this.applyHighlights()
    })
  }

  get active(): boolean {
    return this.placed.length > 0 || this.group.visible
  }

  clear(): void {
    for (const key of this.parts.keys()) this.looks.dropPart(key)
    for (const p of this.parts.values()) disposePart(p)
    this.parts.clear()
    this.group.clear()
    this.placed = []
    this.engine.cutting.solidsChanged()
    this.disposeGroup(this.lines)
    this.disposeGroup(this.overlay)
    this.disposeGroup(this.axes)
    this.engine.requestRender()
  }

  private isWhole(p: Placed): boolean {
    return this.engine.cutting.wholeComponent(p.key)
  }

  private closedOf(part: PartGeometry): boolean[] {
    return (part.closed ??= closedFaces(part.source))
  }

  /** The components' solids, to cap where they are cut. */
  private listSolids(): CapSource[] {
    return this.placed.flatMap((p) => {
      if (p.style === 'wireframe') return []
      const closed = this.closedOf(p.part)
      if (!closed.includes(true)) return []
      p.part.cap ??= capGeometry(
        p.part.mesh,
        faceRuns(p.part.faceRanges, (f) => (closed[f] ? 0 : null)),
      )
      return {
        owner: p.id,
        geometry: p.part.cap,
        matrix: p.matrix,
        look: this.looks.look(p.id, p.partKey, p.derived),
        whole: this.isWhole(p),
      }
    })
  }

  private disposeGroup(g: THREE.Group): void {
    g.traverse((o) => {
      const { geometry, material } = o as Partial<THREE.Mesh>
      geometry?.dispose()
      for (const m of [material ?? []].flat()) m.dispose()
    })
    g.clear()
  }

  /** Show an assembly scene; `preview` replaces instance positions. */
  setScene(scene: AsmScene | null, preview: AsmInstance[] | null): void {
    if (!scene) {
      this.clear()
      return
    }
    // Upload new part meshes; drop ones no instance uses any more.
    for (const [key, payload] of Object.entries(scene.parts)) {
      if (!payload) continue
      const part = this.parts.get(key) ?? partGeometry(payload)
      this.parts.set(key, part)
      this.looks.setPart(key, part.mesh, part.faceRanges, payload.look)
    }
    for (const key of [...this.parts.keys()]) {
      if (!(key in scene.parts)) {
        this.looks.dropPart(key)
        disposePart(this.parts.get(key)!)
        this.parts.delete(key)
      }
    }
    this.group.clear()
    this.placed = []
    const positions = new Map((preview ?? []).map((i) => [keyOf(i.key), i.transform]))
    for (const inst of scene.instances) {
      if (inst.hidden || !inst.part) continue
      const part = this.parts.get(inst.part)
      if (!part) continue
      const matrix = new THREE.Matrix4().fromArray(positions.get(keyOf(inst.key)) ?? inst.transform)
      const mesh = new THREE.Mesh(part.mesh)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(matrix)
      const lines = new THREE.Group()
      lines.matrixAutoUpdate = false
      lines.matrix.copy(matrix)
      const decals = new THREE.Group()
      decals.matrixAutoUpdate = false
      decals.matrix.copy(matrix)
      mesh.userData.key = inst.key
      this.group.add(mesh, lines, decals)
      const placed: Placed = {
        key: inst.key,
        id: keyOf(inst.key),
        part,
        partKey: inst.part,
        matrix,
        mesh,
        lines,
        axes: null,
        decals,
        style: componentStyle(inst.key, this.componentStyles, this.style),
        derived: inst.derived !== null,
      }
      this.placed.push(placed)
      this.drawLines(placed)
    }
    this.evictStyles()
    this.placeAxes()
    this.disposeGroup(this.lines)
    for (const [a, b] of scene.explode_lines) {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...a),
        new THREE.Vector3(...b),
      ])
      const line = new THREE.Line(
        g,
        new THREE.LineDashedMaterial({ color: 0x64748b, dashSize: 3, gapSize: 2 }),
      )
      line.computeLineDistances()
      this.lines.add(line)
    }
    this.applyHighlights()
  }

  /** Show components in `style` or their own, with the document's tangent edges and types. */
  setDisplay(style: ModelDisplayStyle, display: DisplaySettings | undefined): void {
    const tangentEdges = display?.tangent_edges ?? 'visible'
    const redraw = tangentEdges !== this.tangentEdges
    this.style = style
    this.tangentEdges = tangentEdges
    this.componentStyles = display?.component_styles ?? []
    if (redraw) for (const p of this.parts.values()) disposeStyles(p)
    let changed = redraw
    for (const p of this.placed) {
      const own = componentStyle(p.key, this.componentStyles, style)
      if (own === p.style && !redraw) continue
      p.style = own
      this.drawLines(p)
      changed = true
    }
    if (changed) this.evictStyles()
    const showAxes = typeShown(display, 'temporary_axes')
    if (showAxes !== this.showAxes) {
      this.showAxes = showAxes
      this.placeAxes()
    }
    const showDecals = typeShown(display, 'decals')
    if (changed || showDecals !== this.showDecals) {
      this.showDecals = showDecals
      this.applyHighlights()
    }
    this.engine.requestRender()
  }

  /** Show other appearances on the components: only materials change. */
  setLook(look: AssemblyLook | undefined): void {
    this.looks.setOverrides(look)
    this.engine.cutting.solidsChanged()
    this.applyHighlights()
  }

  private drawLines(p: Placed): void {
    const { source, passes } = p.part
    let g = passes.get(p.style)
    if (!g) {
      const every = (length: number) => new Array<ModelDisplayStyle>(length).fill(p.style)
      const styles = {
        face: every(source.faceRanges.length - 1),
        edge: every(source.edgeRanges.length - 1),
      }
      g = passGeometry(source, styles, this.tangentEdges)
      passes.set(p.style, g)
    }
    p.lines.clear()
    p.lines.add(...passObjects(this.isWhole(p) ? wholePasses(g) : g, this.engine.lineMaterials))
    this.engine.cutting.solidsChanged()
  }

  /** Free the lines of styles no component is shown in any more. */
  private evictStyles(): void {
    const used = new Map<PartGeometry, Set<ModelDisplayStyle>>()
    for (const p of this.placed) used.set(p.part, (used.get(p.part) ?? new Set()).add(p.style))
    for (const part of this.parts.values())
      for (const [style, g] of part.passes)
        if (!used.get(part)?.has(style)) {
          disposePasses(g)
          part.passes.delete(style)
        }
  }

  private placeAxes(): void {
    this.disposeGroup(this.axes)
    for (const p of this.placed) p.axes = null
    if (!this.showAxes) return
    for (const p of this.placed) {
      p.part.axes ??= temporaryAxes(p.part.source)
      if (!p.part.axes.length) continue
      p.axes = axisLines(p.part.axes, this.engine.size)
      p.axes.matrixAutoUpdate = false
      p.axes.matrix.copy(p.matrix)
      this.axes.add(p.axes)
    }
  }

  /** Move instances without rebuilding (drag previews). */
  setPositions(instances: AsmInstance[]): void {
    const byKey = new Map(instances.map((i) => [keyOf(i.key), i.transform]))
    for (const p of this.placed) {
      const t = byKey.get(p.id)
      if (!t) continue
      p.matrix.fromArray(t)
      p.mesh.matrix.copy(p.matrix)
      p.lines.matrix.copy(p.matrix)
      p.decals.matrix.copy(p.matrix)
      p.mesh.matrixWorldNeedsUpdate = true
      p.lines.matrixWorldNeedsUpdate = true
      if (p.axes) {
        p.axes.matrix.copy(p.matrix)
        p.axes.matrixWorldNeedsUpdate = true
      }
      p.decals.matrixWorldNeedsUpdate = true
    }
    this.applyHighlights()
  }

  setHighlights(h: AsmHighlights): void {
    this.highlights = h
    this.applyHighlights()
  }

  private applyHighlights(): void {
    this.disposeGroup(this.overlay)
    const h = this.highlights
    const chosen = new Set(h.components.map(keyOf))
    for (const p of this.placed) {
      const inSelection = [...chosen].some((c) => p.id === c || p.id.startsWith(`${c}/`))
      const unshaded = isLineStyle(p.style)
      const whole = this.isWhole(p)
      p.mesh.geometry = whole ? wholeCopy(p.part.mesh) : p.part.mesh
      p.mesh.material = this.looks.material(p.id, p.partKey, {
        selected: inSelection,
        unshaded,
        derived: p.derived,
      })
      p.decals.clear()
      if (this.showDecals && !unshaded) p.decals.add(...this.looks.decals(p.partKey, inSelection))
      if (whole)
        for (const o of p.decals.children as THREE.Mesh[]) o.geometry = wholeCopy(o.geometry)
    }
    const faceOverlay = (pick: AsmPick, color: number, opacity = 1) => {
      const p = this.placed.find((x) => x.id === keyOf(pick.component))
      if (!p) return
      const add = (o: THREE.Mesh | THREE.Points) => {
        if (this.isWhole(p)) skipPlanes(o.geometry, SKIP_SECTION)
        this.overlay.add(o)
      }
      if (pick.kind === 'face') {
        const strength = isLineStyle(p.style) ? opacity * 0.35 : opacity
        if (pick.index >= p.part.faceCount) return
        const start = p.part.faceRanges[pick.index]! * 3
        const end = p.part.faceRanges[pick.index + 1]! * 3
        const index = (p.part.mesh.index!.array as Uint32Array).slice(start, end)
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', p.part.mesh.getAttribute('position'))
        g.setAttribute('normal', p.part.mesh.getAttribute('normal'))
        g.setIndex(new THREE.BufferAttribute(index, 1))
        const m = new THREE.Mesh(
          g,
          new THREE.MeshStandardMaterial({
            color,
            transparent: strength < 1,
            opacity: strength,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
            side: THREE.DoubleSide,
          }),
        )
        m.matrixAutoUpdate = false
        m.matrix.copy(p.matrix)
        m.renderOrder = 5
        add(m)
      } else if (pick.kind === 'edge') {
        const r = p.part.edgeRanges
        if (pick.index + 1 >= r.length) return
        const pos: number[] = []
        const v = new THREE.Vector3()
        for (let i = r[pick.index]!; i + 1 < r[pick.index + 1]!; i++) {
          for (const j of [i, i + 1]) {
            v.set(
              p.part.edgePoints[3 * j]!,
              p.part.edgePoints[3 * j + 1]!,
              p.part.edgePoints[3 * j + 2]!,
            )
            v.applyMatrix4(p.matrix)
            pos.push(v.x, v.y, v.z)
          }
        }
        const { width, height } = this.engine.viewSize
        const lm = new LineMaterial({ color, linewidth: 3, depthTest: false })
        lm.resolution.set(width, height)
        const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pos), lm)
        line.renderOrder = 10
        add(line)
      } else {
        const vs = p.part.vertices
        if (3 * pick.index + 2 >= vs.length) return
        const pt = new THREE.Vector3(
          vs[3 * pick.index],
          vs[3 * pick.index + 1],
          vs[3 * pick.index + 2],
        )
        pt.applyMatrix4(p.matrix)
        const pts = new THREE.Points(
          new THREE.BufferGeometry().setFromPoints([pt]),
          new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false }),
        )
        pts.renderOrder = 11
        add(pts)
      }
    }
    for (const mark of h.marks.faces) {
      for (const f of mark.faces)
        faceOverlay({ component: mark.component, kind: 'face', index: f }, 0xef4444)
    }
    for (const payload of h.marks.meshes) {
      const g = partGeometry(payload)
      const m = new THREE.Mesh(
        g.mesh,
        new THREE.MeshStandardMaterial({
          color: 0xef4444,
          transparent: true,
          opacity: 0.75,
          depthTest: false,
        }),
      )
      m.renderOrder = 12
      this.overlay.add(m)
    }
    for (const s of h.selected) faceOverlay(s, COLORS.selected)
    if (h.hover) faceOverlay(h.hover, COLORS.hover)
    this.engine.requestRender()
  }

  /**
   * What's under the cursor, preferring vertices, then edges, then faces.
   * Edges that are never drawn, as seams, count only with `undrawn`.
   */
  pick(clientX: number, clientY: number, kinds: Kind[], undrawn = false): AsmPick | null {
    const { hit, see } = this.sightAt(clientX, clientY)
    const rect = this.engine.canvas.getBoundingClientRect()
    const mx = clientX - rect.left
    const my = clientY - rect.top
    // Only the hit component and its neighbours on screen are scanned.
    const candidates = hit
      ? [hit.placed, ...this.placed.filter((p) => p !== hit.placed)]
      : this.placed
    if (kinds.includes('vertex')) {
      let best: AsmPick | null = null
      let bestD = 8
      for (const p of candidates) {
        const vs = p.part.vertices
        for (let i = 0; i < vs.length / 3; i++) {
          const v = new THREE.Vector3(vs[3 * i], vs[3 * i + 1], vs[3 * i + 2]).applyMatrix4(
            p.matrix,
          )
          if (this.engine.cutting.hides(v, this.isWhole(p))) continue
          const seen = see(p.style, this.engine.depthOf(v))
          if (!seen) continue
          const s = this.engine.toScreen(v)
          const d = Math.hypot(s.x - mx, s.y - my) + (seen === 'through' ? BEHIND : 0)
          if (d < bestD) {
            bestD = d
            best = { component: p.key, kind: 'vertex', index: i }
          }
        }
      }
      if (best) return best
    }
    if (kinds.includes('edge')) {
      let best: AsmPick | null = null
      let bestD = 6
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      for (const p of candidates) {
        const r = p.part.edgeRanges
        const pts = p.part.edgePoints
        const whole = this.isWhole(p)
        for (let e = 0; e + 1 < r.length; e++) {
          if (!undrawn && !everDrawn(p.part.source.edgeFlags[e] ?? 0, this.tangentEdges)) continue
          for (let i = r[e]!; i + 1 < r[e + 1]!; i++) {
            a.set(pts[3 * i]!, pts[3 * i + 1]!, pts[3 * i + 2]!).applyMatrix4(p.matrix)
            b.set(pts[3 * i + 3]!, pts[3 * i + 4]!, pts[3 * i + 5]!).applyMatrix4(p.matrix)
            const near = this.engine.nearSegment(mx, my, a, b, whole)
            if (!near) continue
            const seen = see(p.style, near.depth)
            if (!seen) continue
            const d = near.distance + (seen === 'through' ? BEHIND : 0)
            if (d < bestD) {
              bestD = d
              best = { component: p.key, kind: 'edge', index: e }
            }
          }
        }
      }
      if (best) return best
    }
    if (hit && kinds.includes('face'))
      return { component: hit.placed.key, kind: 'face', index: hit.face }
    return null
  }

  /** The component surface to pick under the cursor: the nearest, but drawn ones first. */
  hit(clientX: number, clientY: number): SurfaceHit | null {
    return this.sightAt(clientX, clientY).hit
  }

  /** The surface under the cursor, and what can be seen past those there. */
  private sightAt(clientX: number, clientY: number) {
    const ray = this.engine.raycastFrom(clientX, clientY)
    for (const p of this.placed) p.mesh.updateMatrixWorld()
    const owner = new Map<THREE.Object3D, Placed>(this.placed.map((p) => [p.mesh, p]))
    const { hits, cap } = this.engine.cutting.cast(ray, [...owner.keys()], {
      whole: (h) => this.isWhole(owner.get(h.object)!),
      solid: (h) => {
        const p = owner.get(h.object)!
        return p.style !== 'wireframe' && this.closedOf(p.part)[faceAt(p.part, h.faceIndex!)]
          ? p.id
          : null
      },
    })
    const sight = lineOfSight(
      hits.map((h) => ({
        style: owner.get(h.object)!.style,
        depth: this.engine.depthOf(h.point),
      })),
      this.engine.depthTolerance,
    )
    const h = sight.face === null ? null : hits[sight.face]!
    const covered = this.engine.capDepth(cap)
    return {
      hit: h && this.surfaceHit(owner.get(h.object)!, h),
      see: (style: ModelDisplayStyle, depth: number) =>
        depth > covered ? null : sight.see(style, depth),
    }
  }

  private surfaceHit(placed: Placed, h: THREE.Intersection): SurfaceHit {
    const local = h.point.clone().applyMatrix4(placed.matrix.clone().invert())
    return { placed, face: faceAt(placed.part, h.faceIndex!), point: h.point.clone(), local }
  }

  /** The parts placed under `key` (a component, or a subassembly's children). */
  placedUnder(key: string[]): { topology: Topology; matrix: THREE.Matrix4 }[] {
    const id = keyOf(key)
    return this.placed
      .filter((p) => p.id === id || p.id.startsWith(`${id}/`))
      .map((p) => ({ topology: { ...p.part, geometry: p.part.mesh }, matrix: p.matrix }))
  }

  /** World matrix of a component instance. */
  matrixOf(key: string[]): THREE.Matrix4 | null {
    return this.placed.find((p) => p.id === keyOf(key))?.matrix.clone() ?? null
  }

  /** Show the move/rotate triad at a frame (origin and axes), or hide it. */
  setTriad(frame: THREE.Matrix4 | null): void {
    this.disposeGroup(this.triad)
    this.triadHandles = []
    this.triadFrame = frame
    if (!frame) {
      this.engine.requestRender()
      return
    }
    const size = Math.max(10, this.engine.size * 0.12)
    const origin = new THREE.Vector3().setFromMatrixPosition(frame)
    const axes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    frame.extractBasis(axes[0]!, axes[1]!, axes[2]!)
    axes.forEach((axis, i) => {
      axis.normalize()
      const color = AXIS_COLORS[i]!
      const material = new THREE.MeshBasicMaterial({ color, depthTest: false })
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(size * 0.02, size * 0.02, size, 8),
        material,
      )
      const head = new THREE.Mesh(new THREE.ConeGeometry(size * 0.07, size * 0.2, 12), material)
      const arrow = new THREE.Group()
      shaft.position.y = size / 2
      head.position.y = size
      arrow.add(shaft, head)
      arrow.position.copy(origin)
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)
      arrow.renderOrder = 20
      this.triad.add(arrow)
      this.triadHandles.push({ object: arrow, handle: { type: 'move', axis: i as 0 | 1 | 2 } })
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(size * 0.7, size * 0.015, 6, 48),
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.8 }),
      )
      ring.position.copy(origin)
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis)
      ring.renderOrder = 20
      this.triad.add(ring)
      this.triadHandles.push({ object: ring, handle: { type: 'rotate', axis: i as 0 | 1 | 2 } })
    })
    this.engine.requestRender()
  }

  /** The triad handle under the cursor. */
  pickTriad(clientX: number, clientY: number): TriadHandle | null {
    if (!this.triadFrame) return null
    const ray = this.engine.raycastFrom(clientX, clientY)
    this.triad.updateMatrixWorld(true)
    const hits = ray.intersectObjects(
      this.triadHandles.map((h) => h.object),
      true,
    )
    const h = hits[0]
    if (!h) return null
    const owner = this.triadHandles.find(
      (t) => t.object === h.object || t.object.children.includes(h.object),
    )
    return owner?.handle ?? null
  }
}
