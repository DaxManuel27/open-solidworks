/**
 * What cuts the model on screen: a section view's planes and a model break.
 * Fills, hiding faces, lines, decals, highlights and analysis colours are
 * clipped on the GPU, solids are capped, and picking sees what is drawn.
 * Moving a plane changes a few uniforms and nothing else.
 *
 * A model break draws the picture twice, each half with one clipping plane;
 * for the far half the camera steps back instead of the model coming nearer.
 */
import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import type { SectionCut, Vec3 } from '../protocol'
import { decodeF32, decodeU32 } from '../protocol'
import type { Appearance } from '../../../shared/tools.gen'
import { DEFAULT_LOOK } from './appearance-material'
import { Caps, type CapSource, capMaterial } from './caps'
import { SKIP_BREAK, SKIP_SECTION, skipPlanes } from './clip-shader'
import {
  type Break,
  type Crossing,
  breakProfile,
  breakShift,
  brokenAt,
  insideAt,
  within,
} from './cut-math'
import { faceRuns } from './edge-lines'
import type { Engine } from './engine'
import { boxCorners } from './orientation'
import { type PassGeometry, disposePasses, passGeometry, passObjects } from './style-passes'

export interface CutPlane {
  origin: Vec3
  /** Toward the hidden side. */
  normal: Vec3
}

export interface CutInput {
  planes: CutPlane[]
  caps: boolean
  /** Null for the look of the body that is cut. */
  capColor: Vec3 | null
  exclude: readonly string[]
  excludeComponents: readonly string[][]
  /** The cut faces made by the kernel; they take the place of the caps. */
  faces: SectionCut | null
  modelBreak: Break | null
}

export const UNCUT: CutInput = {
  planes: [],
  caps: true,
  capColor: null,
  exclude: [],
  excludeComponents: [],
  faces: null,
  modelBreak: null,
}

/** What picking has to know about the surfaces it asks for. */
export interface CastOptions {
  recursive?: boolean
  /** Left whole by the section. */
  whole?: (h: THREE.Intersection) => boolean
  /** The solid a face belongs to, so that its caps can be met too. */
  solid?: (h: THREE.Intersection) => string | null
}

export interface CastResult {
  /** Surfaces that are drawn, nearest first; points are where the model has them. */
  hits: THREE.Intersection[]
  /** How far away the nearest cap is, or infinity. */
  cap: number
}

const everything = () => true
/** Whose solids the kernel could not cut. */
const failedOwners = (faces: SectionCut | null) =>
  new Set(faces?.uncapped.map((u) => u.component?.join('/') ?? u.body))
const HOVER = 0xf59e0b
const SELECTED = 0x2563eb

/** The kernel's cut faces on screen. */
interface KernelFaces {
  data: SectionCut
  mesh: THREE.Mesh
  passes: PassGeometry
  group: THREE.Group
  materials: THREE.Material[]
  /** Material of each face at rest; null for one that isn't drawn. */
  slots: (number | null)[]
  ranges: Uint32Array
}

export class Cutting {
  private input: CutInput = UNCUT
  /** Kept sides are positive, as three.js clips. Shared by every clipped material. */
  private readonly section: THREE.Plane[] = []
  private readonly halves: [THREE.Plane, THREE.Plane] = [new THREE.Plane(), new THREE.Plane()]
  /** Stands in for the break's plane when there is none: it hides nothing. */
  private readonly nothing = new THREE.Plane(new THREE.Vector3(0, 0, 1), 1e12)
  private readonly models: (() => THREE.Object3D[])[] = []
  private readonly sources: (() => CapSource[])[] = []
  private solids: CapSource[] = []
  private readonly listeners: (() => void)[] = []
  private readonly caps: Caps
  private capsStale = true
  private kernel: KernelFaces | null = null
  private readonly faceGroup = new THREE.Group()
  private marked: { hover: number | null; picked: number | null } = { hover: null, picked: null }
  private readonly breakLines = [new THREE.Group(), new THREE.Group()] as const
  private readonly breakInk = new LineMaterial({ color: 0x475569, linewidth: 2, depthTest: false })
  private breakDrawn = ''

  constructor(private readonly engine: Engine) {
    this.caps = new Caps(engine.textures)
    this.models.push(() => [this.faceGroup])
    engine.scene.add(this.caps.group, this.faceGroup, ...this.breakLines)
  }

  dispose(): void {
    this.caps.dispose()
    this.dropFaces()
    this.dropBreakLines()
    this.breakInk.dispose()
  }

  // ---- What takes part ----

  /** Objects that sections cut. */
  addModel(list: () => THREE.Object3D[]): void {
    this.models.push(list)
  }

  /** Solids to cap; say `solidsChanged` when they do. */
  addSolids(list: () => CapSource[]): void {
    this.sources.push(list)
  }

  solidsChanged(): void {
    this.capsStale = true
  }

  /** Hear when other bodies or components are left whole. */
  onWhole(listener: () => void): void {
    this.listeners.push(listener)
  }

  // ---- What cuts ----

  get sectioned(): boolean {
    return this.section.length > 0
  }

  get modelBreak(): Break | null {
    return this.input.modelBreak
  }

  /** Bodies left whole, by ID. */
  get exclude(): readonly string[] {
    return this.sectioned ? this.input.exclude : []
  }

  wholeComponent(key: string[]): boolean {
    return this.sectioned && within(key, this.input.excludeComponents)
  }

  set(input: CutInput): void {
    const was = this.input
    const wasSectioned = this.sectioned
    this.input = input
    if (input.planes.length !== this.section.length) {
      this.section.length = 0
      for (let i = 0; i < input.planes.length; i++) this.section.push(new THREE.Plane())
      this.capsStale = true
    }
    // A little toward the hidden side, so that faces in the plane itself stay clean.
    const slack = 1e-3 + this.engine.size * 1e-5
    input.planes.forEach((p, i) => {
      const n = new THREE.Vector3(...p.normal)
      this.section[i]!.normal.copy(n).negate()
      this.section[i]!.constant = n.dot(new THREE.Vector3(...p.origin)) + slack
    })
    const b = input.modelBreak
    if (b) {
      const n = new THREE.Vector3(...b.normal)
      this.halves[0].normal.copy(n).negate()
      this.halves[0].constant = b.start
      this.halves[1].normal.copy(n)
      this.halves[1].constant = -b.end
    } else for (const g of this.breakLines) g.visible = false
    if (
      !b !== !was.modelBreak ||
      input.caps !== was.caps ||
      JSON.stringify(input.capColor) !== JSON.stringify(was.capColor)
    )
      this.capsStale = true
    const wholes = (i: CutInput) => JSON.stringify([i.exclude, i.excludeComponents])
    if (
      wholes(input) !== wholes(was) ||
      (wasSectioned !== this.sectioned && wholes(input) !== '[[],[]]')
    ) {
      this.capsStale = true
      for (const l of this.listeners) l()
    }
    if (input.faces !== was.faces || input.capColor !== was.capColor) this.showFaces()
    this.engine.requestRender()
  }

  /** Do something with the whole model on screen. */
  without<T>(work: () => T): T {
    const { input } = this
    this.set(UNCUT)
    try {
      return work()
    } finally {
      this.set(input)
    }
  }

  // ---- Drawing ----

  /** Draw a frame with what is hidden left out; `render` draws the scene as the engine would. */
  draw(render: () => void): void {
    const b = this.input.modelBreak
    if (!this.sectioned && !b) {
      this.caps.group.visible = false
      render()
      return
    }
    const { renderer, scene, camera } = this.engine
    this.prepare()
    renderer.localClippingEnabled = true
    try {
      if (!b) {
        renderer.clippingPlanes = [this.nothing]
        render()
        return
      }
      const { background } = scene
      const { autoClear } = renderer
      const position = camera.position.clone()
      try {
        this.showHalf(0)
        renderer.clippingPlanes = [this.halves[0]]
        render()
        renderer.autoClear = false
        scene.background = null
        this.showHalf(1)
        renderer.clippingPlanes = [this.halves[1]]
        camera.position.addScaledVector(new THREE.Vector3(...b.normal), breakShift(b))
        camera.updateMatrixWorld()
        render()
      } finally {
        renderer.autoClear = autoClear
        scene.background = background
        camera.position.copy(position)
        camera.updateMatrixWorld()
      }
    } finally {
      // Other pictures made with this renderer aren't cut.
      renderer.clippingPlanes = []
      renderer.localClippingEnabled = false
    }
  }

  private prepare(): void {
    // Every frame, as materials come and go with highlights, looks and styles.
    const clip = (material: THREE.Material) => {
      if (material.clippingPlanes === this.section) return
      material.clippingPlanes = this.section
      material.clipShadows = true
    }
    for (const list of this.models)
      for (const root of list())
        root.traverse((o) => {
          const { material } = o as Partial<THREE.Mesh>
          if (Array.isArray(material)) material.forEach(clip)
          else if (material) clip(material)
        })
    const { caps } = this.input
    this.caps.group.visible = caps
    if (this.capsStale) {
      this.capsStale = false
      this.solids = this.sources.flatMap((list) => list())
      if (caps)
        this.caps.build(
          { section: this.section, halves: this.input.modelBreak && this.halves },
          this.solids,
          this.capLook,
        )
      else this.caps.clear()
      // Faces of the kernel look like the solids they belong to.
      this.showFaces()
    }
    if (caps) {
      const { faces } = this.input
      // Solids the kernel could not cut keep their caps.
      const failed = failedOwners(faces)
      this.caps.place(this.engine.modelBounds, (s) => !faces || failed.has(s.owner))
    }
    if (this.input.modelBreak) this.drawBreakLines(this.input.modelBreak)
    this.breakLines.forEach((g) => (g.visible = false))
  }

  private showHalf(half: 0 | 1): void {
    this.caps.showHalf(half)
    this.breakLines.forEach((g, i) => (g.visible = i === half))
  }

  private get capLook(): Appearance | null {
    const { capColor } = this.input
    return capColor && { name: 'Cut', color: capColor, roughness: 0.6 }
  }

  /** Lines at the ends of the gap, square to the view as far as they can be. */
  private drawBreakLines(b: Break): void {
    const { camera, modelBounds: bounds, viewSize } = this.engine
    this.breakInk.resolution.set(viewSize.width, viewSize.height)
    const n = new THREE.Vector3(...b.normal)
    const eye = camera.getWorldDirection(new THREE.Vector3())
    const across = eye.clone().cross(n)
    const key = JSON.stringify([b, across.toArray(), bounds.min.toArray(), bounds.max.toArray()])
    if (key === this.breakDrawn) return
    this.dropBreakLines()
    this.breakDrawn = key
    // Seen along the break there is nothing to draw.
    if (across.length() < 0.05) return
    across.normalize()
    const centre = bounds.getCenter(new THREE.Vector3())
    const middle = across.dot(centre)
    const half = Math.max(...boxCorners(bounds).map((p) => Math.abs(across.dot(p) - middle)))
    const reach = Math.min(half * 0.2, b.gap > 0 ? b.gap * 0.45 : half * 0.08)
    const profile = breakProfile(b.line, half * 2.2, reach)
    ;[b.start, b.end].forEach((t, i) => {
      const at = centre.clone().addScaledVector(n, t - n.dot(centre))
      const points = profile.map(([s, off]) =>
        at.clone().addScaledVector(across, s).addScaledVector(n, off),
      )
      const g = new LineSegmentsGeometry().setPositions(
        points.slice(1).flatMap((p, k) => [...points[k]!.toArray(), ...p.toArray()]),
      )
      skipPlanes(g, SKIP_BREAK)
      const line = new LineSegments2(g, this.breakInk)
      line.renderOrder = 6
      line.frustumCulled = false
      line.raycast = () => {}
      this.breakLines[i]!.add(line)
    })
  }

  private dropBreakLines(): void {
    this.breakDrawn = ''
    for (const g of this.breakLines) {
      for (const o of g.children) (o as THREE.Mesh).geometry.dispose()
      g.clear()
    }
  }

  // ---- The kernel's cut faces ----

  private dropFaces(): void {
    const k = this.kernel
    this.kernel = null
    this.faceGroup.clear()
    if (!k) return
    k.mesh.geometry.dispose()
    disposePasses(k.passes)
    for (const m of k.materials) m.dispose()
  }

  private showFaces(): void {
    this.dropFaces()
    const data = this.input.faces
    if (!data?.mesh) return
    const payload = data.mesh
    const geometry = new THREE.BufferGeometry()
    const [positions, normals] = [decodeF32(payload.positions), decodeF32(payload.normals)]
    const indices = decodeU32(payload.indices)
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(decodeF32(payload.uvs), 2))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    // Trimmed by the kernel already; only a break still divides them.
    const ranges = decodeU32(payload.face_ranges)
    const edgeRanges = decodeU32(payload.edge_ranges)
    const flat = (color: number) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.6,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
    const looks = new Map<string, number>()
    const materials: THREE.Material[] = [flat(HOVER), flat(SELECTED)]
    // Caps close a whole component, so its other solids' faces would be there twice.
    const failed = failedOwners(data)
    const capped = new Set(this.solids.map((s) => s.owner).filter((o) => failed.has(o)))
    const slots = data.faces.map((f) => {
      const owner = f.component?.join('/') ?? f.body
      if (capped.has(owner)) return null
      const look = this.capLook ?? this.solids.find((s) => s.owner === owner)?.look ?? DEFAULT_LOOK
      const key = JSON.stringify(look)
      let slot = looks.get(key)
      if (slot === undefined) {
        slot = materials.length
        looks.set(key, slot)
        materials.push(capMaterial(this.engine.textures, look))
      }
      return slot
    })
    const mesh = new THREE.Mesh(geometry, materials)
    const styles = {
      face: slots.map(() => 'shaded_with_edges' as const),
      edge: Array.from({ length: edgeRanges.length - 1 }, () => 'shaded_with_edges' as const),
    }
    const passes = passGeometry(
      {
        geometry,
        positions,
        normals,
        indices,
        faceRanges: ranges,
        edgePoints: decodeF32(payload.edge_points),
        edgeRanges,
        edgeFlags: decodeU32(payload.edge_flags),
      },
      styles,
      'visible',
    )
    for (const g of [geometry, ...passes.lines.map((l) => l.geometry)]) skipPlanes(g, SKIP_SECTION)
    const group = new THREE.Group()
    group.add(mesh, ...passObjects(passes, this.engine.lineMaterials))
    this.faceGroup.add(group)
    this.kernel = { data, mesh, passes, group, materials, slots, ranges }
    this.markFaces(this.marked.hover, this.marked.picked)
  }

  /** Highlight cut faces, by position in the kernel's list. */
  markFaces(hover: number | null, picked: number | null): void {
    this.marked = { hover, picked }
    const k = this.kernel
    if (!k) return
    k.mesh.geometry.clearGroups()
    const slot = (f: number) =>
      k.slots[f] === null ? null : f === hover ? 0 : f === picked ? 1 : k.slots[f]!
    for (const r of faceRuns(k.ranges, slot)) k.mesh.geometry.addGroup(r.start, r.count, r.slot)
    this.engine.requestRender()
  }

  /** The kernel's cut face under the cursor, if nothing is in front of it. */
  cutFaceAt(clientX: number, clientY: number): number | null {
    const k = this.kernel
    if (!k) return null
    const caster = this.engine.raycastFrom(clientX, clientY)
    k.mesh.updateMatrixWorld()
    const hit = this.cast(caster, [k.mesh], { whole: everything }).hits[0]
    if (!hit) return null
    const front = this.engine.surfaceDistance(caster)
    if (front < hit.distance - this.engine.depthTolerance) return null
    const triangle = hit.faceIndex!
    const face = k.slots.findIndex((_, f) => triangle < k.ranges[f + 1]!)
    return face < 0 ? null : face
  }

  // ---- Where things are ----

  /** Where a point of the model is drawn. */
  shown(p: THREE.Vector3): THREE.Vector3 {
    const b = this.input.modelBreak
    if (!b) return p
    const n = new THREE.Vector3(...b.normal)
    const t = n.dot(p)
    return p.clone().addScaledVector(n, brokenAt(b, t) - t)
  }

  /** The box the model fills on screen. */
  shownBox(box: THREE.Box3, into: THREE.Box3): THREE.Box3 {
    if (!this.input.modelBreak) return into.copy(box)
    return into.setFromPoints(boxCorners(box).map((p) => this.shown(p)))
  }

  /** Whether a point of the model is cut away. */
  hides(p: THREE.Vector3, whole: boolean): boolean {
    if (!whole && this.section.some((s) => s.distanceToPoint(p) < 0)) return true
    return !!this.input.modelBreak && this.halves.every((h) => h.distanceToPoint(p) < 0)
  }

  /** What is drawn of the line from `p` to `q`, where it is drawn. */
  pieces(p: THREE.Vector3, q: THREE.Vector3, whole: boolean): [THREE.Vector3, THREE.Vector3][] {
    const trim = (planes: THREE.Plane[]): [THREE.Vector3, THREE.Vector3] | null => {
      let [t0, t1] = [0, 1]
      for (const s of planes) {
        const [a, b] = [s.distanceToPoint(p), s.distanceToPoint(q)]
        if (a < 0 && b < 0) return null
        if (a < 0) t0 = Math.max(t0, a / (a - b))
        else if (b < 0) t1 = Math.min(t1, a / (a - b))
      }
      if (t0 >= t1 && planes.length) return null
      return [p.clone().lerp(q, t0), p.clone().lerp(q, t1)]
    }
    const section = whole ? [] : this.section
    if (!this.input.modelBreak) {
      if (!section.length) return [[p, q]]
      const one = trim(section)
      return one ? [one] : []
    }
    return this.halves.flatMap((h) => {
      const one = trim([...section, h])
      return one ? [[this.shown(one[0]), this.shown(one[1])] as [THREE.Vector3, THREE.Vector3]] : []
    })
  }

  /** Move a ray from the screen to pass the model around `p` as it passes where `p` is drawn. */
  aim(ray: THREE.Ray, p: THREE.Vector3): THREE.Ray {
    ray.origin.add(p).sub(this.shown(p))
    return ray
  }

  /** The rays that follow a line of sight through the model: one for each half of a break. */
  casters(caster: THREE.Raycaster): { caster: THREE.Raycaster; half: THREE.Plane | null }[] {
    const b = this.input.modelBreak
    if (!b) return [{ caster, half: null }]
    const far = new THREE.Raycaster(
      caster.ray.origin.clone().addScaledVector(new THREE.Vector3(...b.normal), breakShift(b)),
      caster.ray.direction,
      caster.near,
      caster.far,
    )
    far.camera = caster.camera
    Object.assign(far.params, caster.params)
    return [
      { caster, half: this.halves[0] },
      { caster: far, half: this.halves[1] },
    ]
  }

  /** What a line of sight meets of the model as it is drawn. */
  cast(caster: THREE.Raycaster, objects: THREE.Object3D[], o: CastOptions = {}): CastResult {
    const { recursive = false, whole = () => false, solid } = o
    if (!this.sectioned && !this.input.modelBreak)
      return { hits: caster.intersectObjects(objects, recursive), cap: Infinity }
    const hits: THREE.Intersection[] = []
    let cap = Infinity
    for (const { caster: c, half } of this.casters(caster)) {
      const met = c.intersectObjects(objects, recursive)
      hits.push(
        ...met.filter(
          (h) =>
            (!half || half.distanceToPoint(h.point) >= 0) &&
            (whole(h) || this.section.every((s) => s.distanceToPoint(h.point) >= 0)),
        ),
      )
      if (solid && this.input.caps) cap = Math.min(cap, this.capAt(c.ray, half, met, solid, whole))
    }
    hits.sort((a, b) => a.distance - b.distance)
    return { hits: hits.filter((h) => h.distance <= cap), cap }
  }

  /** How far along a ray the first cap is. */
  private capAt(
    ray: THREE.Ray,
    half: THREE.Plane | null,
    met: THREE.Intersection[],
    solid: (h: THREE.Intersection) => string | null,
    whole: (h: THREE.Intersection) => boolean,
  ): number {
    const solids = new Map<string, { crossings: Crossing[]; whole: boolean }>()
    for (const h of met) {
      const owner = solid(h)
      if (owner === null || !h.face) continue
      let s = solids.get(owner)
      if (!s) solids.set(owner, (s = { crossings: [], whole: whole(h) }))
      const outward = h.face.normal.clone().transformDirection(h.object.matrixWorld)
      s.crossings.push({ distance: h.distance, leaving: outward.dot(ray.direction) > 0 })
    }
    let nearest = Infinity
    const at = (plane: THREE.Plane, trims: (whole: boolean) => THREE.Plane[], breaks: boolean) => {
      const slope = plane.normal.dot(ray.direction)
      if (Math.abs(slope) < 1e-9) return
      const t = -plane.distanceToPoint(ray.origin) / slope
      if (t < 0 || t >= nearest) return
      const p = ray.at(t, new THREE.Vector3())
      for (const s of solids.values()) {
        if (s.whole && !breaks) continue
        if (trims(s.whole).some((o) => o.distanceToPoint(p) < 0)) continue
        if (insideAt(s.crossings, t)) {
          nearest = t
          return
        }
      }
    }
    this.section.forEach((s) =>
      at(s, () => [...this.section.filter((o) => o !== s), ...(half ? [half] : [])], false),
    )
    if (half) at(half, (w) => (w ? [] : this.section), true)
    return nearest
  }
}
