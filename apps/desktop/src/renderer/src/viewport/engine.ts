import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import type {
  BodyView,
  DatumGeometry,
  DisplaySettings,
  Kind,
  MeshBodyView,
  PartLook,
  PlaneData,
  Ref,
  Scene,
  Vec3,
} from '../protocol'
import { decodeF32, decodeU32 } from '../protocol'
import { AppearanceMaterial } from './appearance-material'
import { studioEnvironment } from './environment'
import { DecalSet, LookMaterials, faceTable, tableSlot } from './looks'
import { TextureStore } from './textures'
import type { AnalysisOverlay, FacetSelection, Pick, PickKind, ViewName } from '../store'
import { type FieldOverlay, fieldMesh, lineMesh, recolor, updateZebra, zebraMesh } from './fields'
import { AnnotationLayer } from './annotations'
import type { PmiState } from '../protocol'
import { loadDraftingFont } from '../fonts'
import { type Topology, entityPoints, faceFrame } from './entity-geometry'
import { STANDARD_VIEWS, boxCorners } from './orientation'
import { type Nearness, segmentNearness } from './segment'
import {
  type TopologyStyles,
  bodyStyles,
  everDrawn,
  faceRuns,
  isLineStyle,
  lineOfSight,
} from './edge-lines'
import { LineMaterials } from './line-passes'
import {
  type PassGeometry,
  disposePasses,
  facetGeometry,
  passGeometry,
  passObjects,
} from './style-passes'
import { DEFAULT_STYLE, type EntityType, typeShown } from './display-state'
import { temporaryAxes } from './temporary-axes'
import { cameraGlyphs, lightGlyphs } from './type-glyphs'
import { Panes } from './panes'
import type { ViewCamera } from './view-camera'
import type { CameraPose, ModelDisplayStyle } from '../../../shared/tools.gen'

export const COLORS = {
  hover: 0xf59e0b,
  selected: 0x2563eb,
  aux: 0x0ea5e9,
  preview: 0xfbbf24,
  plane: 0x5b8def,
  sketch: 0x1d4ed8,
  datum: 0x64748b,
  mesh: 0xa9b7a4,
  handle: 0xdc2626,
}

/** The body's materials: ways of showing a face, then appearances, then an analysis's colours. */
const SLOT = {
  base: 0,
  hover: 1,
  selected: 2,
  aux: 3,
  /** Not drawn, but still there to pick. */
  unshaded: 4,
  /** Added to a highlight for faces without shading: lines show through it. */
  glass: 4,
  /** The first of the appearance table; `base` is the default appearance. */
  look: 8,
}

/** Lines and hiding faces of a body, in its display styles. */
interface Passes {
  geometry: PassGeometry
  group: THREE.Group
}

/** A graphics mesh body in the viewport. */
interface MeshBody {
  id: string
  mesh: THREE.Mesh
  /** Its own colours, and an analysis's. */
  plain: THREE.MeshStandardMaterial
  /** The appearance it was given. */
  look: AppearanceMaterial | null
  passes: Passes | null
  positions: Float32Array
  indices: Uint32Array
}

/** A body uploaded to the GPU, with lookups for picking. */
interface BodyMesh {
  hidden: Record<Kind, Set<number>>
  mesh: THREE.Mesh
  passes: Passes | null
  styles: TopologyStyles
  faceRanges: Uint32Array
  edgePoints: Float32Array
  edgeRanges: Uint32Array
  edgeFlags: Uint32Array
  vertices: Float32Array
  faceCount: number
  materials: THREE.Material[]
  decals: DecalSet | null
}

function hiddenTopology(scene: Scene): Record<Kind, Set<number>> {
  const result = { face: new Set<number>(), edge: new Set<number>(), vertex: new Set<number>() }
  for (const [kind, key] of [
    ['face', 'faces'],
    ['edge', 'edges'],
    ['vertex', 'vertices'],
  ] as const) {
    for (const body of scene.bodies)
      if (body.hidden) for (const index of body[key]) result[kind].add(index)
    for (const body of scene.bodies)
      if (!body.hidden) for (const index of body[key]) result[kind].delete(index)
  }
  return result
}

/** Pixels an entity in sight wins by over one seen through the model. */
export const BEHIND = 2

/** A body as the line passes and measurements take it. */
function passMesh(b: BodyMesh) {
  const g = b.mesh.geometry
  return {
    geometry: g,
    positions: g.getAttribute('position').array,
    normals: g.getAttribute('normal').array,
    indices: g.getIndex()!.array,
    faceRanges: b.faceRanges,
    edgePoints: b.edgePoints,
    edgeRanges: b.edgeRanges,
    edgeFlags: b.edgeFlags,
  }
}

export interface HighlightSet {
  hover: Pick | null
  selected: Pick[]
  aux: Pick[]
}

const STD_PLANES: { ref: Ref; name: string; plane: PlaneData }[] = [
  {
    ref: { type: 'front_plane' },
    name: 'Front Plane',
    plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], normal: [0, 0, 1] },
  },
  {
    ref: { type: 'top_plane' },
    name: 'Top Plane',
    plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], normal: [0, 1, 0] },
  },
  {
    ref: { type: 'right_plane' },
    name: 'Right Plane',
    plane: { origin: [0, 0, 0], x_dir: [0, 0, -1], normal: [1, 0, 0] },
  },
]

const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2])

/** Matrix taking plane-local (x, y, along normal) to world. */
export function planeMatrix(p: PlaneData): THREE.Matrix4 {
  const x = v3(p.x_dir).normalize()
  const n = v3(p.normal).normalize()
  const y = new THREE.Vector3().crossVectors(n, x)
  return new THREE.Matrix4().makeBasis(x, y, n).setPosition(v3(p.origin))
}

export class Engine {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private readonly bounds = new THREE.Box3(
    new THREE.Vector3(-50, -50, -50),
    new THREE.Vector3(50, 50, 50),
  )
  /** The viewports the canvas is divided into, one of them active. */
  readonly panes = new Panes(this.bounds, () => this.requestRender())
  /** Lights that stay with the viewer. */
  private readonly headlight = new THREE.Group()
  /** Surfaces drawn by others (assembly components) that navigation can land on. */
  private readonly surfaces: (() => THREE.Object3D[])[] = []
  private body: BodyMesh | null = null
  private bodyGroup = new THREE.Group()
  private previewGroup = new THREE.Group()
  private datumGroup = new THREE.Group()
  private planeGroup = new THREE.Group()
  private sketchGroup = new THREE.Group()
  private meshGroup = new THREE.Group()
  private meshBodies: MeshBody[] = []
  private facetGroup = new THREE.Group()
  private handleGroup = new THREE.Group()
  private surfaceEdges = new Set<number>()
  private bodies: BodyView[] = []
  /** How the model is shown: the view's style and the document's display settings. */
  private style: ModelDisplayStyle = DEFAULT_STYLE
  private display: DisplaySettings | undefined
  /** Shared by everything drawn in lines. */
  readonly lineMaterials = new LineMaterials()
  /** Images of appearances and decals. */
  readonly textures: TextureStore
  /** How the part looks, and the materials that show it. */
  private look: PartLook | undefined
  private readonly looks: LookMaterials
  private faceLooks: Uint32Array = new Uint32Array()
  private decalGroup = new THREE.Group()
  private environment: THREE.WebGLRenderTarget | null = null
  private readonly darkTheme = window.matchMedia('(prefers-color-scheme: dark)')
  private originGroup = new THREE.Group()
  private temporaryGroup = new THREE.Group()
  /** Cameras and lights. */
  private glyphGroup = new THREE.Group()
  private analysis: AnalysisOverlay | null = null
  /** Field or zebra mesh drawn in place of the body while an analysis is open. */
  private fieldGroup = new THREE.Group()
  private fieldShown: { data: Float32Array; mesh: THREE.Mesh } | null = null
  private analysisLines = new THREE.Group()
  /** 3D annotations (PMI). */
  private annotations = new AnnotationLayer()
  private pmi: { state: PmiState | null; selected: number | null; hidden: boolean } = {
    state: null,
    selected: null,
    hidden: false,
  }
  /** Extra face materials by colour, for analysis overlays. */
  private analysisMaterials = new Map<number, number>()
  readonly overlayGroup = new THREE.Group()
  private highlightGroup = new THREE.Group()
  private stdPlaneMeshes: { mesh: THREE.Mesh; ref: Ref }[] = []
  private datumMeshes: { object: THREE.Object3D; id: number; ref?: Ref; curve?: boolean }[] = []
  private raycaster = new THREE.Raycaster()
  private frame = 0
  private highlights: HighlightSet = { hover: null, selected: [], aux: [] }
  private showStdPlanes = false
  private previewShown = false
  /** Called after the camera moves, for HTML overlays. */
  onCamera: () => void = () => {}

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    container.appendChild(this.renderer.domElement)
    this.textures = new TextureStore(
      Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
      () => this.requestRender(),
    )
    this.looks = new LookMaterials(this.textures)
    // Most light comes from the surroundings; the headlight shapes what faces the viewer.
    this.lightStudio()
    // Drawn on the GPU, so it goes with a lost context, unlike what is uploaded.
    this.canvas.addEventListener('webglcontextrestored', this.lightStudio)
    const key = new THREE.DirectionalLight(0xffffff, 1.1)
    key.position.set(0.4, 0.7, 1)
    const fill = new THREE.DirectionalLight(0xffffff, 0.3)
    fill.position.set(-0.6, -0.3, 0.5)
    this.headlight.add(key, fill)
    this.scene.add(this.headlight)
    for (const g of [
      this.bodyGroup,
      this.decalGroup,
      this.previewGroup,
      this.datumGroup,
      this.planeGroup,
      this.sketchGroup,
      this.meshGroup,
      this.facetGroup,
      this.highlightGroup,
      this.handleGroup,
      this.overlayGroup,
      this.fieldGroup,
      this.analysisLines,
      this.annotations.group,
      this.originGroup,
      this.temporaryGroup,
      this.glyphGroup,
    ]) {
      this.scene.add(g)
    }
    this.themeChanged()
    this.darkTheme.addEventListener('change', this.themeChanged)
    this.buildStdPlanes()
    this.resize()
    new ResizeObserver(() => this.resize()).observe(container)
  }

  private readonly lightStudio = () => {
    this.environment?.dispose()
    this.environment = studioEnvironment(this.renderer)
    this.scene.environment = this.environment.texture
    this.requestRender()
  }

  private readonly themeChanged = () => {
    const ink = getComputedStyle(this.container).getPropertyValue('--fg').trim()
    this.lineMaterials.setLineColor(ink || '#1f262e')
    this.requestRender()
  }

  dispose(): void {
    this.darkTheme.removeEventListener('change', this.themeChanged)
    this.lineMaterials.dispose()
    this.annotations.dispose()
    this.looks.free()
    this.textures.dispose()
    this.environment?.dispose()
    cancelAnimationFrame(this.frame)
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement
  }

  /** Set the model box used for fitting and on-screen sizes. */
  setBounds(min: Vec3 | null, max: Vec3 | null): void {
    if (min && max) this.bounds.set(v3(min), v3(max))
    else this.bounds.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50))
    this.buildStdPlanes()
    this.showTypes()
  }

  /** The active viewport's camera: every view change goes through it. It is another one's after a switch. */
  get viewCamera(): ViewCamera {
    return this.panes.view
  }

  /** The three.js camera of the current view. */
  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.viewCamera.camera
  }

  /** The active viewport's size in pixels. */
  get viewSize(): { width: number; height: number } {
    const { width, height } = this.panes.rect
    return { width, height }
  }

  /** Where the active viewport is on the page. */
  get viewRect(): { left: number; top: number; width: number; height: number } {
    const canvas = this.canvas.getBoundingClientRect()
    const { x, y, width, height } = this.panes.rect
    return { left: canvas.left + x, top: canvas.top + y, width, height }
  }

  /** Make the viewport under the cursor the active one; false when it already is. */
  enterPane(clientX: number, clientY: number): boolean {
    const r = this.canvas.getBoundingClientRect()
    return this.panes.activateAt(clientX - r.left, clientY - r.top)
  }

  /** Pick with `f` in the viewport under the cursor, active or not. */
  inPaneAt<T>(clientX: number, clientY: number, f: () => T): T {
    const r = this.canvas.getBoundingClientRect()
    return this.panes.under(clientX - r.left, clientY - r.top, f)
  }

  /** A raycaster aimed through a screen point. */
  raycastFrom(clientX: number, clientY: number): THREE.Raycaster {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    return this.raycaster
  }

  /** Model size, for scaling things drawn on screen. */
  get size(): number {
    return this.bounds.getSize(new THREE.Vector3()).length() || 100
  }

  /** World units per screen pixel. */
  get pixel(): number {
    return this.viewCamera.pixel
  }

  private resize(): void {
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.panes.setSize(w, h)
    this.lineMaterials.setSize(w, h, this.renderer.getPixelRatio())
    this.highlightGroup.traverse((o) => {
      const m = (o as THREE.Mesh).material
      if (m instanceof LineMaterial) m.resolution.set(w, h)
    })
    this.requestRender()
  }

  requestRender(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  private render(): void {
    if (this.panes.tick(performance.now())) this.requestRender()
    this.draw()
    this.onCamera()
  }

  private draw(): void {
    this.panes.draw(this.renderer, (view, { width, height }) => {
      // The model box may have changed since the camera last moved.
      view.place()
      this.headlight.quaternion.copy(view.quaternion)
      this.headlight.position.set(0, 0, 1000).applyQuaternion(view.quaternion)
      this.lineMaterials.setSize(width, height, this.renderer.getPixelRatio())
      this.renderer.render(this.scene, view.camera)
    })
  }

  // ---- Scene content ----

  setScene(scene: Scene | null): void {
    this.clearBody()
    this.bodies = scene?.bodies ?? []
    this.readLook(scene?.look)
    this.disposeThreadLines(this.datumGroup)
    this.datumGroup.clear()
    this.datumMeshes = []
    this.sketchGroup.clear()
    if (!scene) {
      this.showTypes()
      this.requestRender()
      return
    }
    if (scene.bbox) {
      this.bounds.set(v3(scene.bbox.min), v3(scene.bbox.max))
    } else {
      this.bounds.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50))
    }
    this.surfaceEdges = new Set(
      scene.bodies.filter((b) => b.kind === 'surface' && !b.hidden).flatMap((b) => b.edges),
    )
    if (scene.body) {
      this.body = this.uploadBody(scene.body, this.bodyGroup, false, scene)
      this.dressBody(this.body)
      this.showFaces()
    }
    this.setMeshes(scene.meshes ?? [])
    for (const d of scene.datums) this.addDatum(d.id, d.geometry)
    for (const curve of [
      ...scene.curves.map((c) => ({ ...c, type: 'curves' as const })),
      ...scene.sketches3d.map((s) => ({ ...s, type: 'sketches' as const, segments: [] })),
    ]) {
      const addCurves = (polylines: number[][], ref?: Ref) => {
        const group = new THREE.Group()
        group.userData.type = curve.type
        for (const polyline of polylines) {
          const geometry = new THREE.BufferGeometry().setAttribute(
            'position',
            new THREE.Float32BufferAttribute(polyline, 3),
          )
          group.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: COLORS.sketch })))
        }
        this.datumGroup.add(group)
        this.datumMeshes.push({ object: group, id: curve.id, ref, curve: true })
      }
      const segments = curve.segments ?? []
      for (const segment of segments) addCurves(segment.polylines, segment.reference)
      // Preserve display and whole-curve picking for pieces without unique provenance.
      if (
        segments.reduce((n, segment) => n + segment.polylines.length, 0) !== curve.polylines.length
      )
        addCurves(curve.polylines)
    }
    for (const annotation of scene.cosmetic_threads ?? []) {
      if (annotation.hidden) continue
      this.addThreadLines(annotation.polylines, this.datumGroup)
    }
    for (const bead of scene.weld_beads ?? []) {
      const geometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(bead.polyline, 3),
      )
      const line = new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({ color: 0xd97706, linewidth: 3, depthTest: false }),
      )
      line.renderOrder = 4
      line.userData.cosmeticThread = true
      line.userData.weldBead = bead.feature
      this.datumGroup.add(line)
    }
    for (const bend of scene.bend_lines ?? []) {
      const geometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(bend.polyline, 3),
      )
      const material = new THREE.LineDashedMaterial({
        color: bend.up ? 0x15803d : 0x1d4ed8,
        dashSize: 3,
        gapSize: 1.5,
        depthTest: false,
      })
      const line = new THREE.Line(geometry, material)
      line.computeLineDistances()
      line.renderOrder = 4
      // Disposed with the cosmetic thread lines.
      line.userData.cosmeticThread = true
      line.userData.bendLine = bend.up ? 'up' : 'down'
      this.datumGroup.add(line)
    }
    for (const s of scene.sketches) {
      const m = new THREE.LineBasicMaterial({ color: COLORS.sketch })
      for (const pl of s.polylines) {
        const g = new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.Float32BufferAttribute(pl, 3),
        )
        this.sketchGroup.add(new THREE.Line(g, m))
      }
    }
    this.buildStdPlanes()
    this.showTypes()
    this.applyHighlights()
  }

  // ---- Appearances and decals ----

  /** Show the drawn part with other appearances and decals. Only materials change. */
  setLook(look: PartLook | undefined): void {
    if (look === this.look) return
    this.readLook(look)
    if (this.body) this.dressBody(this.body)
    for (const m of this.meshBodies) this.dressMeshBody(m)
    this.applyHighlights()
  }

  private readLook(look: PartLook | undefined): void {
    this.look = look
    this.looks.set(look?.appearance_table ?? [])
    this.faceLooks = faceTable(look)
  }

  private dressBody(b: BodyMesh): void {
    // Analysis colours come after the table, and are added again as they are needed.
    this.analysisMaterials.clear()
    b.materials.splice(SLOT.look, Infinity, ...this.looks.table)
    b.decals ??= new DecalSet(this.textures, b.mesh.geometry, b.faceRanges)
    if (b.decals.set(this.look?.decals ?? [])) {
      this.decalGroup.clear()
      this.decalGroup.add(...b.decals.objects())
    }
  }

  private dressMeshBody(m: MeshBody): void {
    const look = this.look?.appearance_table[this.look.mesh_appearance[m.id] ?? -1]
    if (!look) {
      m.look?.free()
      m.look = null
    } else if (m.look) m.look.set(look)
    else m.look = new AppearanceMaterial(this.textures, look, true)
    this.shadeMeshBody(m)
  }

  // ---- Display styles and hidden types ----

  /**
   * Show the model in `style`, with the document's body styles, tangent
   * edges and hidden types. Only lines and materials change: the mesh stays.
   */
  setDisplay(style: ModelDisplayStyle, display: DisplaySettings | undefined): void {
    const [was, before] = [this.style, this.display]
    this.style = style
    this.display = display
    const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
    if (
      was !== style ||
      before?.tangent_edges !== display?.tangent_edges ||
      changed(before?.body_styles, display?.body_styles)
    ) {
      if (this.body) this.styleBody(this.body)
      for (const m of this.meshBodies) this.styleMeshBody(m)
      this.applyHighlights()
    }
    if (
      changed(before?.hidden_types, display?.hidden_types) ||
      changed(before?.cameras, display?.cameras) ||
      changed(before?.lights, display?.lights)
    )
      this.showTypes()
    this.requestRender()
  }

  private stylesOf(
    bodies: BodyView[],
    b: { faceRanges: Uint32Array; edgeRanges: Uint32Array; vertices: Float32Array },
    preview = false,
  ): TopologyStyles {
    return bodyStyles(
      {
        faces: b.faceRanges.length - 1,
        edges: b.edgeRanges.length - 1,
        vertices: b.vertices.length / 3,
      },
      bodies,
      preview ? DEFAULT_STYLE : this.style,
      preview ? {} : (this.display?.body_styles ?? {}),
    )
  }

  private replacePasses(owner: { passes: Passes | null }, g: PassGeometry, into: THREE.Group) {
    if (owner.passes) {
      owner.passes.group.removeFromParent()
      disposePasses(owner.passes.geometry)
    }
    const group = new THREE.Group()
    group.add(...passObjects(g, this.lineMaterials))
    into.add(group)
    owner.passes = { geometry: g, group }
  }

  private styleBody(b: BodyMesh): void {
    b.styles = this.stylesOf(this.bodies, b)
    this.replacePasses(
      b,
      passGeometry(passMesh(b), b.styles, this.display?.tangent_edges ?? 'visible', (e) =>
        this.surfaceEdges.has(e) ? 'surface' : undefined,
      ),
      this.bodyGroup,
    )
    this.showFaces()
  }

  private styleMeshBody(m: MeshBody): void {
    const style = this.display?.body_styles?.[m.id] ?? this.style
    this.replacePasses(m, facetGeometry(m.mesh.geometry, style), this.meshGroup)
    this.shadeMeshBody(m)
  }

  /** A mesh body's facets show in shaded styles, and while an analysis colours them. */
  private shadeMeshBody(m: MeshBody): void {
    const style = this.display?.body_styles?.[m.id] ?? this.style
    const colored = this.analysis?.mesh?.body === m.id
    const material = colored ? m.plain : (m.look ?? m.plain)
    material.visible = colored || !isLineStyle(style)
    m.mesh.material = material
  }

  /** An analysis's field stands in for the body's faces, and a preview is seen through them. */
  private showFaces(): void {
    if (!this.body) return
    this.body.mesh.visible = !this.fieldShown
    this.decalGroup.visible = !this.fieldShown && typeShown(this.display, 'decals')
    this.body.passes?.group.traverse((o) => {
      if (o.userData.hiding) o.visible = !this.fieldShown && !this.previewShown
    })
  }

  /** Show or hide everything whose type can be hidden. */
  private showTypes(): void {
    const shown = (type: EntityType) => typeShown(this.display, type)
    for (const o of this.datumGroup.children)
      if (o.userData.type) o.visible = shown(o.userData.type as EntityType)
    this.sketchGroup.visible = shown('sketches')
    this.showFaces()
    this.originGroup.visible = shown('origins')
    for (const group of [this.temporaryGroup, this.glyphGroup]) {
      group.traverse((o) => {
        if (!(o instanceof THREE.Line)) return
        o.geometry.dispose()
        ;(o.material as THREE.Material).dispose()
      })
      group.clear()
    }
    const b = this.body
    if (b && shown('temporary_axes'))
      this.temporaryGroup.add(
        axisLines(
          temporaryAxes(passMesh(b), (f) => !b.hidden.face.has(f)),
          this.size,
        ),
      )
    if (shown('cameras'))
      this.glyphGroup.add(...cameraGlyphs(this.display?.cameras ?? [], this.size))
    if (shown('lights'))
      this.glyphGroup.add(...lightGlyphs(this.display?.lights ?? [], this.bounds))
  }

  setPreview(scene: Scene | null): void {
    this.disposeThreadLines(this.previewGroup)
    disposeUploaded(this.previewGroup)
    this.previewGroup.clear()
    if (scene?.body) this.uploadBody(scene.body, this.previewGroup, true, scene)
    this.previewShown = !!scene?.body
    this.showFaces()
    for (const annotation of scene?.cosmetic_threads ?? []) {
      if (!annotation.hidden) this.addThreadLines(annotation.polylines, this.previewGroup)
    }
    // Dim the real body so the preview reads clearly.
    this.looks.dim(this.previewShown)
    this.applyHighlights()
    this.requestRender()
  }

  setStdPlanesVisible(v: boolean): void {
    this.showStdPlanes = v
    this.planeGroup.visible = v
    this.requestRender()
  }

  private disposeThreadLines(group: THREE.Group): void {
    group.traverse((object) => {
      if (object.userData.cosmeticThread && object instanceof THREE.Line) {
        object.geometry.dispose()
        const materials = Array.isArray(object.material) ? object.material : [object.material]
        for (const material of materials) material.dispose()
      }
    })
  }

  private addThreadLines(polylines: number[][], group: THREE.Group): void {
    for (const polyline of polylines) {
      const geometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(polyline, 3),
      )
      const material = new THREE.LineBasicMaterial({ color: 0xc78d36, depthTest: false })
      const line = new THREE.Line(geometry, material)
      line.renderOrder = 4
      line.userData.cosmeticThread = true
      group.add(line)
    }
  }

  private clearBody(): void {
    disposeUploaded(this.bodyGroup)
    this.bodyGroup.clear()
    this.decalGroup.clear()
    this.body?.decals?.free()
    this.body = null
  }

  private uploadBody(
    p: Scene['body'] & object,
    group: THREE.Group,
    preview: boolean,
    scene: Scene,
  ): BodyMesh {
    const hidden = hiddenTopology(scene)
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.BufferAttribute(decodeF32(p.positions), 3))
    geom.setAttribute('normal', new THREE.BufferAttribute(decodeF32(p.normals), 3))
    geom.setAttribute('uv', new THREE.BufferAttribute(decodeF32(p.uvs), 2))
    geom.setIndex(new THREE.BufferAttribute(decodeU32(p.indices), 1))
    const faceRanges = decodeU32(p.face_ranges)
    const mat = (c: number) =>
      new THREE.MeshStandardMaterial({
        color: c,
        metalness: 0.05,
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        side: THREE.DoubleSide,
      })
    const highlights = [COLORS.hover, COLORS.selected, COLORS.aux]
    const glass = (c: number) => {
      const m = mat(c)
      Object.assign(m, { transparent: true, opacity: 0.35, depthWrite: false })
      return m
    }
    const previewed = () => Object.assign(mat(COLORS.preview), { transparent: true, opacity: 0.75 })
    const materials = [
      preview ? previewed() : this.looks.base,
      ...highlights.map(mat),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
      ...highlights.map(glass),
    ]
    for (const r of faceRuns(faceRanges, (f) => (hidden.face.has(f) ? null : SLOT.base)))
      geom.addGroup(r.start, r.count, r.slot)
    const mesh = new THREE.Mesh(geom, materials)
    group.add(mesh)

    const edgePoints = decodeF32(p.edge_points)
    const edgeRanges = decodeU32(p.edge_ranges)
    const vertices = decodeF32(p.vertices)
    const body: BodyMesh = {
      hidden,
      mesh,
      passes: null,
      styles: this.stylesOf(scene.bodies, { faceRanges, edgeRanges, vertices }, preview),
      faceRanges,
      edgePoints,
      edgeRanges,
      edgeFlags: decodeU32(p.edge_flags),
      vertices,
      faceCount: p.face_count,
      materials,
      decals: null,
    }
    if (preview) {
      const lines = passGeometry(passMesh(body), body.styles, 'visible', () => 'preview')
      this.replacePasses(body, lines, group)
    } else this.styleBody(body)
    this.requestRender()
    return body
  }

  private addDatum(id: number, d: DatumGeometry): void {
    const before = this.datumGroup.children.length
    this.drawDatum(id, d)
    const types = { plane: 'planes', axis: 'axes', point: 'points' } as const
    const type: EntityType = d.type === 'coord_sys' ? 'coordinate_systems' : types[d.type]
    for (const o of this.datumGroup.children.slice(before)) o.userData.type = type
  }

  private drawDatum(id: number, d: DatumGeometry): void {
    const size = this.size * 0.35
    const color = COLORS.datum
    if (d.type === 'plane') {
      const { mesh, outline } = this.planeQuad(d.plane, size, COLORS.plane)
      this.datumGroup.add(mesh, outline)
      this.datumMeshes.push({ object: mesh, id })
    } else if (d.type === 'axis') {
      const o = v3(d.origin)
      const dir = v3(d.dir).normalize().multiplyScalar(size)
      const g = new THREE.BufferGeometry().setFromPoints([o.clone().sub(dir), o.clone().add(dir)])
      const line = new THREE.Line(
        g,
        new THREE.LineDashedMaterial({ color, dashSize: size / 20, gapSize: size / 40 }),
      )
      line.computeLineDistances()
      this.datumGroup.add(line)
      this.datumMeshes.push({ object: line, id })
    } else if (d.type === 'point') {
      const g = new THREE.BufferGeometry().setFromPoints([v3(d.point)])
      const pts = new THREE.Points(
        g,
        new THREE.PointsMaterial({ color, size: 7, sizeAttenuation: false }),
      )
      this.datumGroup.add(pts)
      this.datumMeshes.push({ object: pts, id })
    } else {
      const o = v3(d.origin)
      const axes = new THREE.Group()
      for (const [dir, c] of [
        [d.x, 0xdc2626],
        [d.y, 0x16a34a],
        [d.z, 0x2563eb],
      ] as [Vec3, number][]) {
        axes.add(new THREE.ArrowHelper(v3(dir).normalize(), o, size * 0.4, c))
      }
      this.datumGroup.add(axes)
      this.datumMeshes.push({ object: axes, id })
    }
  }

  private planeQuad(
    p: PlaneData,
    size: number,
    color: number,
  ): { mesh: THREE.Mesh; outline: THREE.LineLoop } {
    const g = new THREE.PlaneGeometry(size, size)
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(g, m)
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(planeMatrix(p))
    const h = size / 2
    const og = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-h, -h, 0),
      new THREE.Vector3(h, -h, 0),
      new THREE.Vector3(h, h, 0),
      new THREE.Vector3(-h, h, 0),
    ])
    const outline = new THREE.LineLoop(
      og,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6 }),
    )
    outline.matrixAutoUpdate = false
    outline.matrix.copy(mesh.matrix)
    return { mesh, outline }
  }

  private buildStdPlanes(): void {
    this.planeGroup.clear()
    this.stdPlaneMeshes = []
    const size = Math.max(60, this.size * 0.6)
    for (const sp of STD_PLANES) {
      const { mesh, outline } = this.planeQuad(sp.plane, size, COLORS.plane)
      this.planeGroup.add(mesh, outline)
      this.stdPlaneMeshes.push({ mesh, ref: sp.ref })
    }
    // Origin marker.
    this.originGroup.clear()
    this.originGroup.add(new THREE.AxesHelper(Math.max(8, this.size * 0.06)))
    this.planeGroup.visible = this.showStdPlanes
  }

  // ---- Highlights ----

  setHighlights(h: HighlightSet): void {
    this.highlights = h
    this.applyHighlights()
  }

  private applyHighlights(): void {
    for (const o of [...this.highlightGroup.children]) {
      ;(o as THREE.Mesh).geometry?.dispose()
      this.highlightGroup.remove(o)
    }
    // Datum/curve highlighting also works when the document has no solid body.
    const sel = [
      ...this.highlights.selected,
      ...this.highlights.aux,
      ...(this.highlights.hover ? [this.highlights.hover] : []),
    ]
    for (const { object, id, ref, curve } of this.datumMeshes) {
      const on = sel.some(
        (p) =>
          p.kind === 'datum' &&
          p.id === id &&
          (!p.ref || JSON.stringify(p.ref) === JSON.stringify(ref)),
      )
      if (curve)
        object.traverse((child) => {
          const material = (child as THREE.Line).material
          if (material instanceof THREE.LineBasicMaterial)
            material.color.set(on ? COLORS.hover : COLORS.sketch)
        })
      else setOpacity(object, on ? 0.35 : 0.12)
    }
    for (const { mesh, ref } of this.stdPlaneMeshes) {
      const on = sel.some((p) => p.kind === 'std_plane' && p.ref.type === ref.type)
      setOpacity(mesh, on ? 0.35 : 0.12)
    }
    const b = this.body
    if (!b) {
      this.requestRender()
      return
    }
    // Faces: material per face via geometry groups.
    const style = new Uint32Array(b.faceCount)
    const mark = (p: { kind: string; index?: number }, s: number) => {
      if (p.kind === 'face' && p.index !== undefined && p.index < b.faceCount) style[p.index] = s
    }
    if (this.analysis) {
      for (const [face, color] of Object.entries(this.analysis.faces)) {
        const f = Number(face)
        if (f < b.faceCount) style[f] = this.analysisMaterial(b, color)
      }
    }
    for (const a of this.highlights.aux) mark(a, 3)
    for (const s of this.highlights.selected) mark(s as { kind: string; index?: number }, 2)
    if (this.highlights.hover) mark(this.highlights.hover as { kind: string; index?: number }, 1)
    // Decals give way to highlights, and to an analysis's colours.
    const highlit = (f: number) => style[f]! >= SLOT.hover && style[f]! <= SLOT.aux
    const lines = (f: number) => {
      const own = b.styles.face[f]
      return !!own && isLineStyle(own)
    }
    b.decals?.show((f) => {
      if (b.hidden.face.has(f) || lines(f) || style[f]! > SLOT.aux) return null
      return highlit(f) || this.previewShown ? 'faint' : 'full'
    })
    // Faces without shading show only their highlight, as glass.
    for (let f = 0; f < b.faceCount; f++) {
      if (lines(f)) style[f]! += style[f]! <= SLOT.aux ? SLOT.glass : 0
      else if (style[f] === SLOT.base) {
        const slot = tableSlot(this.faceLooks, f)
        if (slot) style[f] = SLOT.look + slot - 1
      }
    }
    const g = b.mesh.geometry
    g.clearGroups()
    // Faces are contiguous in the index buffer, so runs of faces with the
    // same material draw in one call instead of one call per face.
    for (const r of faceRuns(b.faceRanges, (f) => (b.hidden.face.has(f) ? null : style[f]!)))
      g.addGroup(r.start, r.count, r.slot)
    // Edges and vertices: fat lines and dots.
    const edgeSets: [number, number[]][] = [
      [COLORS.aux, []],
      [COLORS.selected, []],
      [COLORS.hover, []],
    ]
    const vertexSets: [number, number[]][] = [
      [COLORS.selected, []],
      [COLORS.hover, []],
    ]
    const add = (p: Pick, edgeIdx: number, vertexIdx: number) => {
      if (p.kind === 'edge' && !b.hidden.edge.has(p.index)) edgeSets[edgeIdx]![1].push(p.index)
      if (p.kind === 'vertex' && vertexIdx >= 0 && !b.hidden.vertex.has(p.index))
        vertexSets[vertexIdx]![1].push(p.index)
    }
    for (const a of this.highlights.aux) add(a as Pick, 0, 0)
    for (const s of this.highlights.selected) add(s, 1, 0)
    if (this.highlights.hover) add(this.highlights.hover, 2, 1)
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    for (const [color, ids] of edgeSets) {
      if (!ids.length) continue
      const pos: number[] = []
      for (const e of ids) {
        for (let i = b.edgeRanges[e]!; i + 1 < b.edgeRanges[e + 1]!; i++) {
          for (let k = 0; k < 6; k++) pos.push(b.edgePoints[3 * i + k]!)
        }
      }
      const lg = new LineSegmentsGeometry().setPositions(pos)
      const lm = new LineMaterial({ color, linewidth: 3, depthTest: false })
      lm.resolution.set(w, h)
      const line = new LineSegments2(lg, lm)
      line.renderOrder = 10
      this.highlightGroup.add(line)
    }
    for (const [color, ids] of vertexSets) {
      if (!ids.length) continue
      const pts = ids.map(
        (i) => new THREE.Vector3(b.vertices[3 * i], b.vertices[3 * i + 1], b.vertices[3 * i + 2]),
      )
      const pg = new THREE.BufferGeometry().setFromPoints(pts)
      const pm = new THREE.Points(
        pg,
        new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false }),
      )
      pm.renderOrder = 11
      this.highlightGroup.add(pm)
    }
    this.requestRender()
  }

  // ---- Picking ----

  private ndc(clientX: number, clientY: number): THREE.Vector2 {
    const r = this.viewRect
    return new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1,
    )
  }

  /** Ray from the camera through a screen point. */
  ray(clientX: number, clientY: number): THREE.Ray {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    return this.raycaster.ray.clone()
  }

  /** Where the active viewport shows a point, from the canvas's corner; not finite behind the eye. */
  toScreen(p: THREE.Vector3): { x: number; y: number } {
    if (this.viewCamera.perspective) {
      const ahead = this.camera.getWorldDirection(new THREE.Vector3())
      if (p.clone().sub(this.camera.position).dot(ahead) <= 0) return { x: Infinity, y: Infinity }
    }
    const v = p.clone().project(this.camera)
    const { x, y, width: w, height: h } = this.panes.rect
    return { x: x + ((v.x + 1) / 2) * w, y: y + ((1 - v.y) / 2) * h }
  }

  /** How near a line passes to a point of the canvas. */
  nearSegment(x: number, y: number, p: THREE.Vector3, q: THREE.Vector3): Nearness | null {
    const pane = this.panes.rect
    return segmentNearness(this.camera, pane.width, pane.height, x - pane.x, y - pane.y, p, q)
  }

  /** Objects under the cursor; thin ones count within `slack` pixels of it. */
  private hitsNear(
    objects: THREE.Object3D[],
    clientX: number,
    clientY: number,
    slack: number,
  ): THREE.Intersection[] {
    const caster = this.raycastFrom(clientX, clientY)
    // The raycaster takes one distance for every depth: ask for the most, then check each hit.
    const threshold =
      slack *
      Math.max(this.pixel, ...boxCorners(this.bounds).map((p) => this.viewCamera.pixelAt(p)))
    caster.params.Line = { threshold }
    caster.params.Points = { threshold }
    return caster
      .intersectObjects(objects, true)
      .filter(
        (h) =>
          h.object instanceof THREE.Mesh ||
          caster.ray.distanceToPoint(h.point) <= slack * this.viewCamera.pixelAt(h.point),
      )
  }

  /** The body's faces under the cursor, and what can be seen past them. */
  private sightAt(clientX: number, clientY: number) {
    const hits = this.body ? this.raycastFrom(clientX, clientY).intersectObject(this.body.mesh) : []
    const faces = hits.map((h) => ({ index: this.faceOfTriangle(h.faceIndex!), point: h.point }))
    const sight = lineOfSight(
      faces.map((f) => ({
        // An analysis's field is shaded whatever the style.
        style: this.fieldShown ? 'shaded' : (this.body!.styles.face[f.index] ?? this.style),
        depth: this.depthOf(f.point),
      })),
      this.depthTolerance,
    )
    return { face: sight.face === null ? null : faces[sight.face]!, see: sight.see }
  }

  /** How far in front of the camera a point is, mm. */
  depthOf(p: THREE.Vector3): number {
    return p
      .clone()
      .sub(this.camera.position)
      .dot(this.camera.getWorldDirection(new THREE.Vector3()))
  }

  /** How much deeper than a face something on it may seem. */
  get depthTolerance(): number {
    return this.size * 2e-3 + this.pixel * 2
  }

  /** The face to pick under the cursor (drawn ones first): its index and the point. */
  hitFace(clientX: number, clientY: number): { index: number; point: THREE.Vector3 } | null {
    return this.sightAt(clientX, clientY).face
  }

  /** Let navigation land on surfaces the engine doesn't draw itself. */
  addSurfaces(list: () => THREE.Object3D[]): void {
    this.surfaces.push(list)
  }

  private allSurfaces(): THREE.Object3D[] {
    return [
      ...(this.body ? [this.body.mesh] : []),
      ...this.meshBodies.map((m) => m.mesh),
      ...this.surfaces.flatMap((list) => list()),
    ]
  }

  /** The nearest surface of any kind under a screen point. */
  surfaceAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const caster = this.raycastFrom(clientX, clientY)
    return caster.intersectObjects(this.allSurfaces(), false)[0]?.point ?? null
  }

  /** How far from `target` toward the viewer the last surface is, with a little to spare. */
  clearance(target: THREE.Vector3, back: THREE.Vector3): number {
    const hits = new THREE.Raycaster(target, back).intersectObjects(this.allSurfaces(), false)
    const last = hits.at(-1)
    return last ? last.distance + this.size * 0.05 : 0
  }

  /** The part body's topology, for measuring picked entities. */
  topology(): Topology | null {
    return this.body && { ...this.body, geometry: this.body.mesh.geometry }
  }

  /** Points spanning a pick, to frame it. */
  pickPoints(p: Pick): THREE.Vector3[] {
    if ('index' in p) {
      const t = this.topology()
      return t ? entityPoints(t, p.kind, p.index) : []
    }
    const box = new THREE.Box3()
    const objects =
      p.kind === 'datum'
        ? this.datumMeshes
            .filter(
              (d) => d.id === p.id && (!p.ref || JSON.stringify(p.ref) === JSON.stringify(d.ref)),
            )
            .map((d) => d.object)
        : this.stdPlaneMeshes.filter((m) => m.ref.type === p.ref.type).map((m) => m.mesh)
    for (const o of objects) box.expandByObject(o)
    return box.isEmpty() ? [] : boxCorners(box)
  }

  private faceOfTriangle(tri: number): number {
    const r = this.body!.faceRanges
    let lo = 0
    let hi = r.length - 2
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (r[mid]! <= tri) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /**
   * Pick what's under the cursor, preferring vertices, then edges, then
   * faces. Edges that are never drawn, as seams, count only with `undrawn`.
   */
  pick(clientX: number, clientY: number, kinds: PickKind[], undrawn = false): Pick | null {
    const rect = this.canvas.getBoundingClientRect()
    const mx = clientX - rect.left
    const my = clientY - rect.top
    const { face, see } = this.sightAt(clientX, clientY)
    const b = this.body
    if (b && kinds.includes('vertex')) {
      let best = -1
      let bestD = 8
      for (let i = 0; i < b.vertices.length / 3; i++) {
        if (b.hidden.vertex.has(i)) continue
        const p = new THREE.Vector3(b.vertices[3 * i], b.vertices[3 * i + 1], b.vertices[3 * i + 2])
        const seen = see(b.styles.vertex[i] ?? this.style, this.depthOf(p))
        if (!seen) continue
        const s = this.toScreen(p)
        const d = Math.hypot(s.x - mx, s.y - my) + (seen === 'through' ? BEHIND : 0)
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      if (best >= 0) return { kind: 'vertex', index: best }
    }
    if (b && kinds.includes('edge')) {
      let best = -1
      let bestD = 6
      const tangentEdges = this.display?.tangent_edges ?? 'visible'
      for (let e = 0; e + 1 < b.edgeRanges.length; e++) {
        if (b.hidden.edge.has(e)) continue
        if (!undrawn && !everDrawn(b.edgeFlags[e] ?? 0, tangentEdges)) continue
        for (let i = b.edgeRanges[e]!; i + 1 < b.edgeRanges[e + 1]!; i++) {
          const p = new THREE.Vector3(
            b.edgePoints[3 * i],
            b.edgePoints[3 * i + 1],
            b.edgePoints[3 * i + 2],
          )
          const q = new THREE.Vector3(
            b.edgePoints[3 * i + 3],
            b.edgePoints[3 * i + 4],
            b.edgePoints[3 * i + 5],
          )
          const near = this.nearSegment(mx, my, p, q)
          if (!near) continue
          const seen = see(b.styles.edge[e] ?? this.style, near.depth)
          if (!seen) continue
          const d = near.distance + (seen === 'through' ? BEHIND : 0)
          if (d < bestD) {
            bestD = d
            best = e
          }
        }
      }
      if (best >= 0) return { kind: 'edge', index: best }
    }
    if (face && kinds.includes('face')) return { kind: 'face', index: face.index }
    const datums = this.datumMeshes.filter((d) => d.object.visible)
    if (kinds.includes('datum') && datums.length) {
      const objects = datums.map((d) => d.object)
      const hit = this.hitsNear(objects, clientX, clientY, 5)[0]
      if (hit) {
        const d = this.datumMeshes.find(
          (x) => x.object === hit.object || x.object.children.includes(hit.object),
        )
        if (d) return { kind: 'datum', id: d.id, ...(d.ref ? { ref: d.ref } : {}) }
      }
    }
    if (kinds.includes('std_plane') && this.planeGroup.visible) {
      for (const { mesh } of this.stdPlaneMeshes) mesh.updateMatrixWorld()
      const hits = this.raycastFrom(clientX, clientY).intersectObjects(
        this.stdPlaneMeshes.map((s) => s.mesh),
      )
      const hit = hits[0]
      if (hit) {
        const sp = this.stdPlaneMeshes.find((s) => s.mesh === hit.object)
        if (sp) return { kind: 'std_plane', ref: sp.ref }
      }
    }
    return null
  }

  // ---- Phase 6: meshes, analysis, painting and handles ----

  private analysisMaterial(b: BodyMesh, color: number): number {
    const known = this.analysisMaterials.get(color)
    if (known !== undefined && b.materials[known]) return known
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.05,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: THREE.DoubleSide,
    })
    b.materials.push(m)
    b.mesh.material = b.materials
    const index = b.materials.length - 1
    this.analysisMaterials.set(color, index)
    return index
  }

  /** Draw a field or zebra mesh in place of the body, reusing it when only
   * colours or stripe settings changed. */
  private showField(a: AnalysisOverlay | null): void {
    const field: FieldOverlay | undefined = a?.field
    const zebra = a?.zebra
    const data = field?.positions ?? zebra?.positions ?? null
    if (this.fieldShown && this.fieldShown.data !== data) {
      this.fieldShown.mesh.geometry.dispose()
      ;(this.fieldShown.mesh.material as THREE.Material).dispose()
      this.fieldGroup.clear()
      this.fieldShown = null
    }
    if (field) {
      if (this.fieldShown) recolor(this.fieldShown.mesh, field)
      else {
        const mesh = fieldMesh(field)
        this.fieldGroup.add(mesh)
        this.fieldShown = { data: field.positions, mesh }
      }
    } else if (zebra) {
      if (this.fieldShown) updateZebra(this.fieldShown.mesh, zebra)
      else {
        const mesh = zebraMesh(zebra)
        this.fieldGroup.add(mesh)
        this.fieldShown = { data: zebra.positions, mesh }
      }
    }
    this.showFaces()
    this.analysisLines.traverse((o) => {
      ;(o as THREE.Line).geometry?.dispose()
      const m = (o as THREE.Line).material as THREE.Material | undefined
      m?.dispose()
    })
    this.analysisLines.clear()
    if (a?.lines?.length) this.analysisLines.add(lineMesh(a.lines))
  }

  /** Colour faces (and a mesh body's vertices) by an analysis, or clear it. */
  setAnalysis(a: AnalysisOverlay | null): void {
    this.analysis = a
    this.showField(a)
    for (const m of this.meshBodies) {
      const geom = m.mesh.geometry
      const colors = a?.mesh?.body === m.id ? a.mesh.colors : null
      if (colors) {
        const c = new Float32Array(colors.length * 3)
        colors.forEach((v, i) => {
          c[3 * i] = ((v >> 16) & 255) / 255
          c[3 * i + 1] = ((v >> 8) & 255) / 255
          c[3 * i + 2] = (v & 255) / 255
        })
        geom.setAttribute('color', new THREE.BufferAttribute(c, 3))
        m.plain.vertexColors = true
      } else if (!m.mesh.userData.fileColors) {
        geom.deleteAttribute('color')
        m.plain.vertexColors = false
      }
      m.plain.needsUpdate = true
      this.shadeMeshBody(m)
    }
    this.applyHighlights()
  }

  private setMeshes(meshes: MeshBodyView[]): void {
    for (const m of this.meshBodies) {
      m.mesh.geometry.dispose()
      m.plain.dispose()
      m.look?.free()
      if (m.passes) disposePasses(m.passes.geometry)
    }
    this.meshGroup.clear()
    this.meshBodies = []
    for (const view of meshes) {
      if (view.hidden) continue
      const positions = decodeF32(view.positions)
      const indices = decodeU32(view.indices)
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
      geom.setIndex(new THREE.BufferAttribute(indices, 1))
      geom.computeVertexNormals()
      const material = new THREE.MeshStandardMaterial({
        color: COLORS.mesh,
        metalness: 0.02,
        roughness: 0.7,
        side: THREE.DoubleSide,
        flatShading: true,
      })
      const mesh = new THREE.Mesh(geom, material)
      if (view.colors) {
        const raw = decodeU32(view.colors)
        const c = new Float32Array(raw.length * 3)
        raw.forEach((v, i) => {
          c[3 * i] = ((v >> 16) & 255) / 255
          c[3 * i + 1] = ((v >> 8) & 255) / 255
          c[3 * i + 2] = (v & 255) / 255
        })
        geom.setAttribute('color', new THREE.BufferAttribute(c, 3))
        material.vertexColors = true
        mesh.userData.fileColors = true
      }
      mesh.userData.meshBody = view.id
      this.meshGroup.add(mesh)
      const body: MeshBody = {
        id: view.id,
        mesh,
        plain: material,
        look: null,
        passes: null,
        positions,
        indices,
      }
      this.meshBodies.push(body)
      this.styleMeshBody(body)
      this.dressMeshBody(body)
    }
    if (this.analysis) this.setAnalysis(this.analysis)
  }

  /** The mesh body triangle under the cursor. */
  pickFacet(
    clientX: number,
    clientY: number,
  ): { body: string; triangle: number; point: THREE.Vector3 } | null {
    if (!this.meshBodies.length) return null
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    const hit = this.raycaster.intersectObjects(this.meshBodies.map((m) => m.mesh))[0]
    if (!hit || hit.faceIndex == null) return null
    return {
      body: hit.object.userData.meshBody as string,
      triangle: hit.faceIndex,
      point: hit.point,
    }
  }

  /** Triangles of a mesh body with their centre within `radius` of `point`. */
  trianglesNear(body: string, point: THREE.Vector3, radius: number): number[] {
    const m = this.meshBodies.find((x) => x.id === body)
    if (!m) return []
    const out: number[] = []
    const p = m.positions
    const r2 = radius * radius
    for (let t = 0; t < m.indices.length / 3; t++) {
      let cx = 0
      let cy = 0
      let cz = 0
      for (let k = 0; k < 3; k++) {
        const v = m.indices[3 * t + k]!
        cx += p[3 * v]!
        cy += p[3 * v + 1]!
        cz += p[3 * v + 2]!
      }
      const dx = cx / 3 - point.x
      const dy = cy / 3 - point.y
      const dz = cz / 3 - point.z
      if (dx * dx + dy * dy + dz * dz <= r2) out.push(t)
    }
    return out
  }

  /** Highlight painted triangles of a mesh body. */
  setFacets(sel: FacetSelection | null): void {
    this.facetGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    this.facetGroup.clear()
    const m = sel && this.meshBodies.find((x) => x.id === sel.body)
    if (m && sel.triangles.length) {
      const idx = new Uint32Array(sel.triangles.length * 3)
      sel.triangles.forEach((t, i) => {
        idx[3 * i] = m.indices[3 * t]!
        idx[3 * i + 1] = m.indices[3 * t + 1]!
        idx[3 * i + 2] = m.indices[3 * t + 2]!
      })
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.BufferAttribute(m.positions, 3))
      geom.setIndex(new THREE.BufferAttribute(idx, 1))
      const mat = new THREE.MeshBasicMaterial({
        color: COLORS.selected,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
      this.facetGroup.add(new THREE.Mesh(geom, mat))
    }
    this.requestRender()
  }

  /** A face's area-weighted centre and its normal there. */
  faceFrame(face: number): { center: THREE.Vector3; normal: THREE.Vector3 } | null {
    const t = this.topology()
    return t && faceFrame(t, face)
  }

  /** Show (or hide) a drag arrow along `dir` from `origin`. */
  setHandle(h: { origin: THREE.Vector3; dir: THREE.Vector3 } | null): void {
    this.handleGroup.clear()
    if (h) {
      const arrow = new THREE.ArrowHelper(
        h.dir.clone().normalize(),
        h.origin,
        this.size * 0.12,
        COLORS.handle,
        this.size * 0.035,
        this.size * 0.02,
      )
      arrow.renderOrder = 10
      arrow.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined
        if (m) m.depthTest = false
      })
      this.handleGroup.add(arrow)
    }
    this.requestRender()
  }

  /** Whether the cursor is on the drag arrow. */
  onHandle(clientX: number, clientY: number): boolean {
    if (!this.handleGroup.children.length) return false
    return this.hitsNear(this.handleGroup.children, clientX, clientY, 6).length > 0
  }

  /** How far along the line (origin, dir) the cursor is, in model units. */
  along(origin: THREE.Vector3, dir: THREE.Vector3, clientX: number, clientY: number): number {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    const ray = this.raycaster.ray
    const d = dir.clone().normalize()
    // Closest points between the ray and the line.
    const w0 = ray.origin.clone().sub(origin)
    const a = ray.direction.dot(ray.direction)
    const b = ray.direction.dot(d)
    const c = d.dot(d)
    const dd = ray.direction.dot(w0)
    const e = d.dot(w0)
    const den = a * c - b * b
    if (Math.abs(den) < 1e-12) return 0
    return (a * e - b * dd) / den
  }

  // ---- Annotations ----

  /** Show the part's PMI; `selected` is drawn highlighted. */
  setPmi(state: PmiState | null, selected: number | null, hidden: boolean): void {
    this.pmi = { state, selected, hidden }
    this.annotations.set(state, selected, hidden)
    this.requestRender()
    // Text drawn before the drafting font loads is redrawn once it has.
    void loadDraftingFont().then(() => {
      if (this.pmi.state === state) {
        this.annotations.set(state, selected, hidden)
        this.requestRender()
      }
    })
  }

  /** Where a drag of annotation `id` under the cursor puts its text: on
   * its annotation plane, or on the screen plane through it. */
  annotationDragPoint(id: number, clientX: number, clientY: number): Vec3 | null {
    const plane = this.annotations.plane(id)
    if (!plane) return null
    const normal = plane.normal
      ? new THREE.Vector3(...plane.normal)
      : this.camera.getWorldDirection(new THREE.Vector3())
    const p = new THREE.Plane().setFromNormalAndCoplanarPoint(
      normal.normalize(),
      new THREE.Vector3(...plane.point),
    )
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    const hit = this.raycaster.ray.intersectPlane(p, new THREE.Vector3())
    return hit ? [hit.x, hit.y, hit.z] : null
  }

  /** Show annotation `id` at `at` while it is dragged; `null` ends it. */
  moveAnnotation(id: number, at: Vec3 | null): void {
    this.annotations.move(id, at)
    this.requestRender()
  }

  /** The annotation under the cursor, if any. */
  pickAnnotation(clientX: number, clientY: number): number | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera)
    return this.annotations.pick(this.raycaster)
  }

  // ---- Camera ----

  /** Unit direction from the camera into the scene. */
  viewDirection(): Vec3 {
    const d = this.camera.getWorldDirection(new THREE.Vector3())
    return [d.x, d.y, d.z]
  }

  rotate(dx: number, dy: number, pivot?: THREE.Vector3): void {
    this.viewCamera.rotate(dx, dy, pivot)
  }

  pan(dx: number, dy: number): void {
    this.viewCamera.pan(dx, dy)
  }

  /** Zoom about the cursor. `factor` < 1 zooms in. */
  zoom(factor: number, clientX: number, clientY: number): void {
    // Perspective zoom moves the eye, so it heads for the surface under the cursor.
    const surface = this.viewCamera.perspective ? this.surfaceAt(clientX, clientY) : null
    this.viewCamera.zoom(factor, surface ?? this.onTargetPlane(clientX, clientY))
  }

  /** The point under the cursor at the depth the view is centred on. */
  private onTargetPlane(clientX: number, clientY: number): THREE.Vector3 {
    const { target } = this.viewCamera
    const normal = this.camera.getWorldDirection(new THREE.Vector3())
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, target)
    return this.ray(clientX, clientY).intersectPlane(plane, new THREE.Vector3()) ?? target.clone()
  }

  /** The surface at the centre of a screen rectangle, or the view's depth there. */
  centreOf(r: { left: number; top: number; width: number; height: number }): THREE.Vector3 {
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    return this.surfaceAt(x, y) ?? this.onTargetPlane(x, y)
  }

  setPerspective(on: boolean): void {
    this.viewCamera.setPerspective(on, this.centreOf(this.viewRect))
  }

  /** The camera as a document pose. */
  pose(): CameraPose {
    return this.viewCamera.pose()
  }

  /** Animate to a saved pose. */
  goToPose(p: CameraPose): void {
    this.viewCamera.goToPose(p)
  }

  /** The source rectangle a thumbnail of `aspect` shows: the model as seen,
   * plus a margin, so it fills the thumbnail however much empty space the
   * view has; the middle of the view when there is no model. */
  private thumbnailCrop(sw: number, sh: number, aspect: number): [number, number, number, number] {
    const corners = this.bounds.isEmpty()
      ? []
      : boxCorners(this.bounds).map((p) => this.toScreen(p))
    if (!corners.length || corners.some((p) => !Number.isFinite(p.x))) {
      const w = Math.min(sw, sh * aspect)
      const h = w / aspect
      return [(sw - w) / 2, (sh - h) / 2, (sw + w) / 2, (sh + h) / 2]
    }
    const { width, height } = this.viewSize
    const box = new THREE.Box2()
    for (const p of corners)
      box.expandByPoint(new THREE.Vector2((p.x * sw) / width, (p.y * sh) / height))
    const c = box.getCenter(new THREE.Vector2())
    const size = box.getSize(new THREE.Vector2()).multiplyScalar(1.15)
    const h = Math.max(size.y, size.x / aspect, 8)
    const w = h * aspect
    return [c.x - w / 2, c.y - h / 2, c.x + w / 2, c.y + h / 2]
  }

  /** A small PNG of the current view, base64 without the data URL prefix,
   * for 3D view and snapshot thumbnails. */
  thumbnail(width = 192, height = 120): string {
    return this.panes.alone(() => this.drawThumbnail(width, height))
  }

  private drawThumbnail(width: number, height: number): string {
    this.draw()
    const src = this.renderer.domElement
    const out = document.createElement('canvas')
    out.width = width
    out.height = height
    const g = out.getContext('2d')!
    const [x0, y0, x1, y1] = this.thumbnailCrop(src.width, src.height, width / height)
    g.fillStyle =
      getComputedStyle(this.container).getPropertyValue('--viewport-bottom') || '#c9d0d9'
    g.fillRect(0, 0, width, height)
    g.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, width, height)
    return out.toDataURL('image/png').slice('data:image/png;base64,'.length)
  }

  /** A PNG of the model seen from `p`, base64, for a 3D PDF's poster. The
   * camera is put back afterwards, so the view the user sees never moves. */
  posterAt(p: CameraPose, width: number, height: number): string {
    const image = this.viewCamera.withPose(p, () => this.thumbnail(width, height))
    this.requestRender()
    return image
  }

  view(name: ViewName, plane?: PlaneData): void {
    if (name === 'normal' || name === 'normal_to') {
      if (!plane) return
      const n = v3(plane.normal)
      const up = new THREE.Vector3().crossVectors(n, v3(plane.x_dir))
      this.viewCamera.normalTo(n, up, name === 'normal_to')
    } else if (name === 'fit') this.panes.fit()
    else this.viewCamera.orient(STANDARD_VIEWS[name])
  }
}

/** Chain lines along axes, a little longer than the faces they belong to. */
export function axisLines(axes: [Vec3, Vec3][], size: number): THREE.LineSegments {
  const points = axes.flatMap(([a, b]) => {
    const [p, q] = [v3(a), v3(b)]
    const beyond = q
      .clone()
      .sub(p)
      .setLength(size * 0.05)
    return [p.sub(beyond), q.add(beyond)]
  })
  const lines = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineDashedMaterial({
      color: 0x0f766e,
      dashSize: size / 30,
      gapSize: size / 90,
      depthTest: false,
    }),
  )
  lines.computeLineDistances()
  lines.renderOrder = 5
  return lines
}

/** Free what `uploadBody` made; passes share materials, bodies have their own. */
function disposeUploaded(group: THREE.Group): void {
  group.traverse((o) => {
    const { geometry, material } = o as Partial<THREE.Mesh>
    geometry?.dispose()
    if (Array.isArray(material)) for (const m of material) m.dispose()
  })
}

function setOpacity(o: THREE.Object3D, opacity: number): void {
  o.traverse((x) => {
    const m = (x as THREE.Mesh).material as THREE.Material | undefined
    if (m && 'opacity' in m && m.transparent) m.opacity = opacity
  })
}
