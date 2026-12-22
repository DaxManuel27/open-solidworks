// Types for the core's JSON-RPC payloads. Mirrors crates/openforge/src/views.rs
// and the serde shapes in crates/of-model. Lengths are mm, angles radians.

import type {
  CameraPose,
  HiddenTypesPatch,
  LightKind,
  ModelBreak,
  ModelDisplayStyle,
  ModelTangentEdges,
  Scene as SceneSettings,
  SectionView,
  Viewports,
  WalkKey,
} from '../../shared/tools.gen'

export type Vec3 = [number, number, number]
export interface CoreInfo {
  protocol_version: number
  scene_version: number
  part_file_version: number
  assembly_file_version?: number
  drawing_file_version?: number
  capabilities: string[]
}

export interface PreviewResult {
  revision: number
  scene: Scene | null
  error: string | null
}
export type Vec2 = [number, number]
export type Kind = 'face' | 'edge' | 'vertex'

export type Ref =
  | { type: 'body'; id: string }
  | { type: 'body_topology'; body: string; kind: Kind; name: string }
  | { type: 'origin' }
  | { type: 'front_plane' }
  | { type: 'top_plane' }
  | { type: 'right_plane' }
  | { type: 'face'; name: string }
  | { type: 'edge'; name: string }
  | { type: 'vertex'; name: string }
  | { type: 'feature'; id: number }
  | { type: 'sketch_entity'; sketch: number; entity: number }
  | { type: 'sketch_contour'; sketch: number; entities: number[] }
  | {
      type: 'ordered_sketch_contour'
      sketch: number
      entities: number[]
      reverse?: boolean
      start?: number | null
      /** Seam inside the start entity, as a fraction along it. */
      seam?: number | null
    }
  | { type: 'curve_segment'; curve: number; segment: string }

export interface PlaneData {
  origin: Vec3
  x_dir: Vec3
  normal: Vec3
}

export interface MeshPayload {
  positions: string
  normals: string
  indices: string
  face_ranges: string
  edge_points: string
  edge_ranges: string
  /** One uint32 per edge: 0 sharp or free, 1 tangent (G1), 2 smooth seam. */
  edge_flags: string
  vertices: string
  /** Float32 surface texture coordinates in mm, two per position. */
  uvs: string
  face_count: number
  edge_count: number
  /** Assembly scenes only: the part file's own look. */
  look?: PartLook
}

/** `face_appearance` value of a face showing the default appearance. */
export const DEFAULT_APPEARANCE = 0xffffffff

/** An image over faces, once, centred on the mapping's origin. */
export interface Decal {
  id: number
  name: string
  image: import('../../shared/tools.gen').TextureRef
  mask: import('../../shared/tools.gen').DecalMask
  faces: Ref[]
  /** `size` is the image's width and height, mm. */
  mapping: import('../../shared/tools.gen').TextureMapping
  opacity: number
  hidden: boolean
}

/** A decal and the mesh faces it is on now; drawn in order, later on top. */
export type DecalLook = Decal & { face_indices: number[] }

/** What a part shows: after the fixed priority, so clients only look up. */
export interface PartLook {
  appearance_table: import('../../shared/tools.gen').Appearance[]
  /** Base64 uint32 per face of `scene.body`: a table index or `DEFAULT_APPEARANCE`. */
  face_appearance: string
  /** Table index per graphics mesh body ID; others show their own colours or the default. */
  mesh_appearance: Record<string, number>
  decals: DecalLook[]
}

/** Component overrides: whole components, over their parts' looks. */
export interface AssemblyLook {
  appearance_table: import('../../shared/tools.gen').Appearance[]
  /** Table index by part instance key joined with `/`; others show their part's look. */
  component_appearance: Record<string, number>
}

/** A stored texture without its data, which `appearance.texture.get` returns. */
export interface TextureInfo {
  id: string
  name: string
  mime: string
}

/** Authored appearance data in a part snapshot. */
export interface AppearancesView {
  assignments: {
    target: import('../../shared/tools.gen').AppearanceTarget
    appearance: import('../../shared/tools.gen').Appearance
  }[]
  decals: Decal[]
  textures: TextureInfo[]
}

/** `appearance.library`. */
export interface AppearanceLibrary {
  categories: { name: string; appearances: import('../../shared/tools.gen').Appearance[] }[]
  /** Built-in texture names. */
  textures: string[]
  default: import('../../shared/tools.gen').Appearance
}

/** `appearance.texture.get`: an image file, `data` base64. */
export interface TextureFile {
  name: string
  mime: 'image/png' | 'image/jpeg'
  data: string
}

export type DatumGeometry =
  | { type: 'plane'; plane: PlaneData }
  | { type: 'axis'; origin: Vec3; dir: Vec3 }
  | { type: 'point'; point: Vec3 }
  | { type: 'coord_sys'; origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }

export interface BodyView {
  id: string
  /** Solid, surface (zero thickness) or graphics mesh. */
  kind?: 'solid' | 'surface' | 'mesh'
  name: string
  hidden: boolean
  faces: number[]
  edges: number[]
  vertices: number[]
  /** Mesh bodies: their triangle count. */
  triangles?: number
}

/** A graphics mesh body: base64 positions, triangle indices and groups. */
export interface MeshBodyView {
  id: string
  name: string
  hidden: boolean
  positions: string
  indices: string
  groups: string
  /** 0xRRGGBB per vertex, when the file had colours. */
  colors: string | null
  triangle_count: number
}

/** A Surface Flatten's triangles in the model, with each one's stretch. */
export interface FlatteningView {
  id: number
  positions: string
  indices: string
  strain: string
}

/** Mould folders. */
export interface MoldView {
  parting_lines: { feature: number; body: string; edges: number; openings: number }[]
  shut_off: string[]
  parting_surfaces: string[]
  cores: string[]
  cavities: string[]
}

/** A bend line of a flattened sheet metal body: two model points. */
export interface BendLineView {
  polyline: number[]
  up: boolean
}

/** A sheet metal body in the part, for the tree. */
export interface SheetMetalView {
  feature: number
  body: string | null
  name: string | null
  parameters: import('../../shared/tools.gen').SheetMetalParams
  bends: number
  flattened: boolean
}

export interface Scene {
  bend_lines?: BendLineView[]
  weld_beads?: { feature: number; polyline: number[]; size: number }[]
  cosmetic_threads: {
    id: number
    name: string
    body: string | null
    hidden: boolean
    polylines: number[][]
    error: string | null
    parameters: Record<string, unknown>
  }[]
  sketches3d: {
    id: number
    name: string
    polylines: number[][]
    sketch: import('./viewport/spatial-state').SpatialSketch
    report: import('./viewport/spatial-state').SpatialReport
  }[]
  curves: {
    id: number
    name: string
    polylines: number[][]
    segments: { reference: Extract<Ref, { type: 'curve_segment' }>; polylines: number[][] }[]
  }[]
  bodies: BodyView[]
  meshes?: MeshBodyView[]
  flattenings?: FlatteningView[]
  body: MeshPayload | null
  look?: PartLook
  bbox: { min: Vec3; max: Vec3 } | null
  datums: { id: number; name: string; geometry: DatumGeometry }[]
  sketches: { id: number; name: string; plane: PlaneData; polylines: number[][] }[]
}

export type EndCondition =
  | { type: 'blind'; depth: number }
  | { type: 'through_all' }
  | { type: 'up_to_next' }
  | { type: 'up_to_vertex'; target: Ref }
  | { type: 'up_to_surface'; target: Ref }
  | { type: 'offset_from_surface'; target: Ref; offset: number; reverse_offset?: boolean }
  | { type: 'mid_plane'; depth: number }

export interface Thin {
  kind: 'one_direction' | 'mid_plane' | 'two_direction'
  thickness: number
  thickness2?: number
  reverse?: boolean
}

/** Feature parameters, tagged by `type` (see of-model features.rs). */
export type FeatureParams = { type: string } & Record<string, unknown>

export interface FeatureView {
  id: number
  name: string
  type: string
  suppressed: boolean
  error: string | null
  rolled_back: boolean
  sketch_status: string | null
  params: FeatureParams
  /** Features this one uses. */
  depends_on?: number[]
}

export interface Units {
  length: 'mm' | 'cm' | 'm' | 'in' | 'ft'
  angle: 'deg' | 'rad'
  mass: 'g' | 'kg' | 'lb'
  decimals: number
}

export interface Snapshot {
  generation: string
  configurations: { active: number; next_id: number; items: Configuration[] }
  variables: Record<string, string>
  equations: Record<string, string>
  equation_values: Record<string, EquationValue>
  parameters: Parameter[]
  revision: number
  features: FeatureView[]
  rollback: number | null
  units: Units
  material: Material | null
  effective_material: Material | null
  path: string | null
  dirty: boolean
  can_undo: boolean
  can_redo: boolean
  editing: number | null
  sheet_metal?: SheetMetalView[]
  mold?: MoldView
  scene?: Scene
  sensors?: SensorView[]
  pmi?: PmiState
  display?: DisplaySettings
  mass_override?: MassOverride | null
  body_materials?: Record<string, Material>
  appearances?: AppearancesView
  /** On results without a scene: the current scene's look now. */
  look?: PartLook
}

/** Physical and strength properties: MPa, 1/K, W/(m·K), J/(kg·K). */
export interface MaterialProperties {
  elastic_modulus?: number
  poisson_ratio?: number
  shear_modulus?: number
  thermal_expansion?: number
  thermal_conductivity?: number
  specific_heat?: number
  tensile_strength?: number
  yield_strength?: number
  compressive_strength?: number
}

export interface Material {
  name: string
  /** kg/m³ */
  density: number
  properties?: MaterialProperties
  appearance?: string
  hatch?: string
  category?: string
}

export interface MaterialLibrary {
  name: string
  path: string | null
  materials: Material[]
  error?: string
}

export interface MassOverride {
  mass?: number
  center?: Vec3
  inertia?: [Vec3, Vec3, Vec3]
}

export type SensorLimit =
  | { type: 'greater_than'; value: number }
  | { type: 'less_than'; value: number }
  | { type: 'within'; min: number; max: number }
  | { type: 'outside'; min: number; max: number }

export type SensorKind =
  | {
      type: 'mass_property'
      quantity: 'mass' | 'volume' | 'surface_area' | 'center_x' | 'center_y' | 'center_z'
      bodies?: string[]
    }
  | {
      type: 'measurement'
      quantity: 'distance' | 'angle' | 'length' | 'area' | 'radius'
      a: Ref
      b?: Ref
    }
  | { type: 'dimension'; key: string }

export interface SensorView {
  id: number
  name: string
  sensor: SensorKind & { limit?: SensorLimit; enabled: boolean }
  value: number | null
  alert: boolean
  error: string | null
}

export interface Quantity {
  value: number
  length: number
  angle: number
}
export interface Parameter {
  key: string
  feature: number
  path: string
  value: Quantity
  integer: boolean
}
export interface EquationValue {
  value: Quantity | null
  error: string | null
}
export interface Configuration {
  id: number
  name: string
  parameters: Record<string, number>
  equations: Record<string, string | null>
  variables: Record<string, string>
  suppressed: Record<string, boolean>
  material:
    { mode: 'inherit' | 'clear' } | { mode: 'set'; value: { name: string; density: number } }
}

export type Definition = 'under' | 'fully' | 'over'

export interface SketchPoint {
  id: number
  x: number
  y: number
  status: Definition
  construction: boolean
  external: boolean
  standalone: boolean
}

export interface SketchCurve {
  id: number
  type: 'line' | 'circle' | 'arc' | 'spline'
  points: number[]
  status: Definition
  construction: boolean
  external: boolean
  samples: Vec2[]
  center: Vec2 | null
  radius: number | null
}

export interface SketchConstraint {
  id: number
  type: string
  refs: number[]
  value?: number
  driving: boolean
  status: 'ok' | 'redundant' | 'conflicting'
  measured: number | null
  [key: string]: unknown
}

export interface SketchView {
  contours: {
    reference: Extract<Ref, { type: 'sketch_contour' }>
    closed: boolean
    ordered_entities: number[]
  }[]
  revision: number
  id: number
  plane: PlaneData
  points: SketchPoint[]
  curves: SketchCurve[]
  constraints: SketchConstraint[]
  dof: number
  status: string
  solved: boolean
  profile_error: string | null
  created?: number[]
}

export interface Measurement {
  values: { label: string; quantity: 'length' | 'angle' | 'area' | 'coordinate'; value: number }[]
  points: [Vec3, Vec3] | null
}

export interface MassProperties {
  material: string | null
  density: number
  mass: number
  volume: number
  area: number
  center: Vec3
  /** About the centre of mass, row-major, kg·mm². */
  inertia: [Vec3, Vec3, Vec3]
  /** About the output frame's origin. */
  inertia_at_origin: [Vec3, Vec3, Vec3]
  /** ∫xy, ∫yz, ∫zx dm about the centre of mass. */
  products: Vec3
  principal_moments: Vec3
  principal_axes: [Vec3, Vec3, Vec3]
  bodies: { body: string; material: string | null; density: number; mass: number; volume: number }[]
  overridden: boolean
}

export function decodeF32(b64: string): Float32Array {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return new Float32Array(bytes.buffer)
}

export function decodeU32(b64: string): Uint32Array {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return new Uint32Array(bytes.buffer)
}

export function refKey(r: Ref): string {
  return JSON.stringify(r)
}

// ---- Assemblies (crates/openforge/src/asm.rs, crates/of-assembly) ----

/** Geometry in an assembly: a component path (empty: the assembly) and a part reference. */
export interface CompRef {
  component: string[]
  entity: Ref
}

/** Translation (mm) and unit quaternion [x, y, z, w]. */
export interface Transform {
  translation: Vec3
  rotation: [number, number, number, number]
}

export interface AsmInstance {
  key: string[]
  name: string
  /** Key into `AsmScene.parts`; null for subassembly nodes and missing files. */
  part: string | null
  /** Column-major 4x4, assembly frame (exploded when an explode is shown). */
  transform: number[]
  hidden: boolean
  derived: number | null
  kind: 'part' | 'assembly' | 'missing'
}

export interface AsmScene {
  kind: 'assembly'
  parts: Record<string, MeshPayload | null>
  instances: AsmInstance[]
  explode_lines: [Vec3, Vec3][]
  exploded: boolean
  datums: Scene['datums']
  bbox: { min: Vec3; max: Vec3 } | null
}

export interface AsmComponent {
  key: string[]
  name: string
  file: string
  kind: 'part' | 'assembly' | 'missing' | 'suppressed'
  error?: string | null
  fixed: boolean
  dof?: number | null
  under_defined?: boolean
  hidden?: boolean
  derived?: number | null
  configuration?: number | null
  configurations?: { id: number; name: string }[]
  active_configuration?: number | null
  suppressed?: boolean
  flexible?: boolean
  exclude_from_bom?: boolean
  children?: AsmComponent[]
}

export type MateKind = { type: string } & Record<string, unknown>

export interface MateView {
  id: number
  name: string
  type: string
  definition: MateKind
  suppressed: boolean
  error: string | null
  conflicting: boolean
  redundant: boolean
  components: string[]
}

export interface ExplodeStepView {
  id: number
  name: string
  components: string[][]
  type: 'translate' | 'rotate' | 'radial'
  [key: string]: unknown
}

/** Empty maps and lists are left out of the JSON. */
export interface AsmConfiguration {
  id: number
  name: string
  suppressed?: Record<string, boolean>
  part_configurations?: Record<string, number>
  mates_suppressed?: Record<string, boolean>
  explode?: ExplodeStepView[]
}

export interface AsmPattern {
  id: number
  name: string
  type: string
  seeds: string[]
  skip?: number[]
  suppressed: boolean
  [key: string]: unknown
}

export interface AsmMirror {
  id: number
  name: string
  plane: CompRef
  components: { component: string; opposite_hand?: string | null }[]
  position: 'bounding_box' | 'center_of_mass' | 'origin'
  suppressed: boolean
}

export interface AsmSnapshot {
  kind: 'assembly'
  generation: string
  revision: number
  path: string | null
  dirty: boolean
  can_undo: boolean
  can_redo: boolean
  units: Units
  components: AsmComponent[]
  mates: MateView[]
  patterns: AsmPattern[]
  mirrors: AsmMirror[]
  reference: { id: number; name: string; type: string }[]
  configurations: { active: number; items: AsmConfiguration[] }
  explode: { steps: ExplodeStepView[]; shown: number | null }
  ignored_interferences: [string, string][]
  stackups?: import('../../shared/tools.gen').StackupStudy[]
  /** Annotations between component faces; null when there are none. */
  pmi?: PmiState | null
  display?: DisplaySettings
  look: AssemblyLook
  diagnostics: { solved: boolean; free: number; component_errors: Record<string, string> }
  scene?: AsmScene
  /** Set by some methods. */
  key?: string
  id?: number
  path_written?: string
}

/** World geometry of a picked assembly reference, from `asm.pick`. */
export type AsmGeometry =
  | { type: 'point'; point: Vec3 }
  | { type: 'line'; origin: Vec3; dir: Vec3; ends: [Vec3, Vec3] | null }
  | { type: 'plane'; origin: Vec3; normal: Vec3; center: Vec3 }
  | { type: 'cylinder'; origin: Vec3; dir: Vec3; radius: number }
  | { type: 'cone'; origin: Vec3; dir: Vec3 }
  | { type: 'sphere'; center: Vec3; radius: number }
  | { type: 'circle'; center: Vec3; normal: Vec3; radius: number }
  | { type: 'curve'; points: number; closed: boolean }

export interface HardwareEntry {
  kind: string
  standard: string
  name: string
  sizes: string[]
  lengths: number[]
}

export interface BomRow {
  item: string
  level: number
  quantity: number
  part_number: string
  description: string
  configuration: string
  file: string
  assembly: boolean
  material: string
  mass: number | null
  properties: Record<string, string>
}

export function compRefKey(r: CompRef): string {
  return JSON.stringify(r)
}

// ---- PMI ----

export type PmiTarget = { type: 'feature'; id: number } | { type: 'topology'; reference: Ref }

export type ToleranceSpec =
  | { type: 'none' }
  | { type: 'basic' }
  | { type: 'bilateral'; plus: number; minus: number }
  | { type: 'limit'; plus: number; minus: number }
  | { type: 'symmetric'; value: number }
  | { type: 'min' }
  | { type: 'max' }
  | {
      type: 'fit'
      hole?: string
      shaft?: string
      display?: 'classes' | 'classes_with_tolerance' | 'tolerance_only'
    }
  | { type: 'general' }

export type Characteristic =
  | 'straightness'
  | 'flatness'
  | 'circularity'
  | 'cylindricity'
  | 'line_profile'
  | 'surface_profile'
  | 'angularity'
  | 'perpendicularity'
  | 'parallelism'
  | 'position'
  | 'concentricity'
  | 'symmetry'
  | 'circular_runout'
  | 'total_runout'

export type GtolModifier =
  'mmc' | 'lmc' | 'projected' | 'free_state' | 'tangent_plane' | 'rfs' | 'unequal'

export interface GtolRowSpec {
  characteristic: Characteristic
  tolerance: string
  diameter?: boolean
  modifiers?: GtolModifier[]
  datums?: { label: string; modifier?: GtolModifier }[]
}

export type AnnotationSpec =
  | { type: 'size'; feature: number; tolerance?: ToleranceSpec; size?: string }
  | {
      type: 'location'
      from: PmiTarget
      to: PmiTarget
      tolerance?: ToleranceSpec
      measured?: 'normal' | 'horizontal' | 'vertical'
    }
  | { type: 'angle'; from: PmiTarget; to: PmiTarget; tolerance?: ToleranceSpec }
  | { type: 'datum'; label: string; target: PmiTarget }
  | {
      type: 'datum_target'
      label: string
      size?: string
      kind?: 'point' | 'line' | 'area'
      target: PmiTarget
      point: Vec3
    }
  | { type: 'gtol'; target: PmiTarget; rows: GtolRowSpec[]; above?: string }
  | { type: 'note'; text: string; leader?: PmiTarget }
  | {
      type: 'surface_finish'
      target: PmiTarget
      process?: 'any' | 'removal' | 'no_removal'
      roughness?: string
      method?: string
      lay?: string
      all_around?: boolean
    }
  | {
      type: 'weld'
      target: PmiTarget
      arrow?: { symbol: string; size?: string; length?: string }
      tail?: string
      all_around?: boolean
      field?: boolean
    }

export type PmiFeatureKind =
  | {
      type: 'hole'
      form?: 'simple' | 'counterbore' | 'countersink' | 'counterdrill'
      through?: boolean
      thread?: string
    }
  | { type: 'slot'; through?: boolean }
  | { type: 'pocket'; through?: boolean }
  | {
      type:
        | 'boss'
        | 'width'
        | 'notch'
        | 'plane'
        | 'cylinder'
        | 'cone'
        | 'sphere'
        | 'chamfer'
        | 'fillet'
        | 'surface'
    }

export interface PmiFeatureView {
  id: number
  name: string
  feature: PmiFeatureKind & {
    faces: Ref[]
    members?: number[]
    pattern?: { type: 'linear' | 'polar' }
    manual: boolean
  }
  faces: number[]
  dangling: boolean
  sizes: Record<string, number>
  anchor: Vec3 | null
}

export interface FrameRow {
  symbol: string
  tolerance: string
  datums: string[]
}

export interface AnnotationLayout {
  id: number
  kind: string
  text: string[]
  rows?: FrameRow[]
  boxed: boolean
  nominal: number | null
  anchor: Vec3
  at: Vec3
  normal: Vec3
  up: Vec3
  ends?: [Vec3, Vec3]
  view: number | null
  hidden: boolean
  dangling: boolean
  error?: string
  annotation: {
    id: number
    view?: number
    at?: Vec3
    hidden: boolean
    flipped: boolean
  } & AnnotationSpec
}

export interface AnnotationViewData {
  id: number
  name: string
  normal: Vec3
  up: Vec3
  plane?: Ref
}

export interface PmiSettings {
  standard: 'asme' | 'iso'
  general:
    | { type: 'iso2768'; class: 'fine' | 'medium' | 'coarse' | 'very_coarse' }
    | { type: 'block'; linear: [number, number][]; angular: number }
  recognition: Record<string, boolean | number>
  text_height?: number
}

export interface PmiState {
  settings: PmiSettings
  features: PmiFeatureView[]
  annotations: AnnotationLayout[]
  views: AnnotationViewData[]
  text_height: number
  /** How well each feature is toleranced. */
  status?: FeatureStatus[]
}

export interface FeatureStatus {
  id: number
  status: 'fully' | 'under' | 'over' | 'none'
  missing: string[]
  redundant: string[]
}

/** A pin and hole pair with matching fit classes, from `asm.pair_tolerances`. */
export interface PairProposal {
  mate: number
  mate_name: string
  diameter: number
  hole: CompRef
  pin: CompRef
  hole_class: string
  shaft_class: string
  hole_file: string
  pin_file: string
}

export interface StackupContributor {
  component: string
  label: string
  tolerance: number
  mean: number
  sensitivity: number
  worst_case: number
  share_worst: number
  share_rss: number
}

export interface StackupResult {
  nominal: number
  mean: number
  worst_min: number
  worst_max: number
  rss_min: number
  rss_max: number
  contributors: StackupContributor[]
  warnings: string[]
}

/**
 * Display settings stored in the document, with defaults filled in. In
 * snapshots of parts and assemblies, and from `display.get`.
 */
export interface DisplaySettings {
  /** null: the app's own background, lit by the default environment. */
  scene: DisplayScene | null
  /** The lights in use: the defaults until one is changed. */
  lights: DisplayLight[]
  lights_edited: boolean
  cameras: DisplayCamera[]
  named_views: NamedViewData[]
  views3d: View3dData[]
  snapshots: SnapshotData[]
  walks: { name: string; keys: WalkKey[] }[]
  section: SectionView | null
  hidden_types: Record<keyof HiddenTypesPatch, boolean>
  tangent_edges: ModelTangentEdges
  /** The view's own display style; null leaves it to the viewport. */
  style: ModelDisplayStyle | null
  /** Bodies drawn in their own style, by body ID (parts). */
  body_styles: Record<string, ModelDisplayStyle>
  /** Components drawn in their own style; the longest matching key wins. */
  component_styles?: { component: string[]; style: ModelDisplayStyle }[]
  /** Redefined front view. */
  front: CameraPose | null
  render: RenderSettings
  realistic: boolean
  cartoon: boolean
  perspective: boolean
  viewports: Required<Viewports>
  model_break: Required<ModelBreak> | null
}

export type DisplayScene = Required<SceneSettings>

export type DisplayLight = LightKind & {
  id: number
  name: string
  color: Vec3
  intensity: number
  shadows: boolean
  /** On in the viewport. */
  display: boolean
  /** On in renders. */
  render: boolean
  /** Sun lights: radians above the horizon. */
  elevation?: number
  /** Directional lights, and sun lights unless the sun is down (null). */
  direction?: Vec3 | null
}

export interface DisplayCamera {
  id: number
  name: string
  pose: CameraPose
  /** Radians about the line of sight. */
  roll: number
  locked: boolean
}

export interface NamedViewData {
  name: string
  pose: CameraPose
  section?: SectionView
}

/** A resolved plane of a section view, from `display.section.planes`. */
export interface SectionCutPlane {
  /** `plane`: `index` in the section's planes. `zone`: min x, max x, min y, max y, min z, max z. */
  source: 'plane' | 'zone'
  index: number
  origin: Vec3
  x_dir: Vec3
  /** Toward the hidden side. */
  normal: Vec3
  /** `ax + by + cz + d >= 0` for what stays, as three.js clips. */
  clip: [number, number, number, number]
}

/** Area properties of a cut, mm to the fourth about the centroid along `u` and `v`. */
export interface SectionCutProperties {
  area: number
  centroid: Vec3
  normal: Vec3
  u: Vec3
  v: Vec3
  ixx: number
  iyy: number
  ixy: number
  polar: number
  principal: [number, number]
  angle: number
}

export interface SectionCutFace extends SectionCutProperties {
  body: string
  /** Instance keys from the top, in assemblies. */
  component?: string[]
  /** Index in `planes`. */
  plane: number
  perimeter: number
}

/** From `display.section.geometry`. */
export interface SectionCut {
  planes: (SectionCutPlane & { properties: SectionCutProperties | null })[]
  faces: SectionCutFace[]
  /** One mesh face per entry of `faces`; its edges are the outlines. */
  mesh: MeshPayload | null
  uncapped: { body: string; component?: string[]; reason: string }[]
}

export interface SnapshotData {
  id: number
  name: string
  pose: CameraPose
  style: ModelDisplayStyle
  /** Body IDs (parts). */
  hidden?: string[]
  /** Instance keys from the top (assemblies), each with everything in it. */
  hidden_components?: string[][]
  section?: SectionView
  /** PNG, base64. */
  thumbnail?: string
}

export interface RenderSettings {
  width: number
  height: number
  samples: number
  /** Seconds, 0 for no limit. */
  time_limit: number
  denoise: boolean
  bounces: number
  dpi: number
  /** Camera ID; absent for the current view. */
  camera?: number
  format: string
}

/** From `display.scene.library`. */
export interface SceneLibrary {
  scenes: DisplayScene[]
  environments: string[]
  default_lights: DisplayLight[]
}

/** From `display.sun`. Angles in radians, azimuth clockwise from north. */
export interface SunPosition {
  elevation: number
  azimuth: number
  /** Toward the sun in model axes; null below the horizon. */
  direction: Vec3 | null
}

/** From `display.sun.path`; times are local, `YYYY-MM-DDTHH:MM`. */
export interface SunPathResult {
  samples: (SunPosition & { time: string })[]
  sunrise: string | null
  sunset: string | null
  daylight_minutes: number
}

/** A saved 3D view (model-based definition). */
export interface View3dData {
  id: number
  name: string
  pose: import('../../shared/tools.gen').CameraPose
  style?: ModelDisplayStyle
  configuration?: number
  /** Body IDs (parts). */
  hidden?: string[]
  /** Instance keys from the top (assemblies), each with everything in it. */
  hidden_components?: string[][]
  annotations?: number[]
  annotation_view?: number
  /** The section shown (see viewport/view-section.ts; drawn once P7.8 lands). */
  section?: import('../../shared/tools.gen').SectionView | null
  publish: boolean
  thumbnail?: string
}

/** A 3D PDF page laid out for the template editor, from `publish.preview`. */
export interface PagePreview {
  width: number
  height: number
  items: import('./drawing/types').Item[]
  /** Where the 3D model goes, sheet mm `x0, y0, x1, y1`. */
  model: [number, number, number, number] | null
  /** Each image region's picture, fitted, in region order. */
  images: [number, number, number, number][]
  /** The view buttons' names, opening view first. */
  views: string[]
}
