/**
 * A render job: everything the render window needs, gathered in the document's
 * window and sent as it is. Lengths are mm in model axes, colours sRGB 0–1.
 */
import type { Appearance, CameraPose } from '../../../shared/tools.gen'
import type { DecalLook, DisplayLight, DisplayScene, RenderSettings, Vec3 } from '../protocol'

/** Triangles of a shape with one appearance. */
export interface SurfaceLayer {
  look: Appearance
  indices: Uint32Array
}

export interface DecalLayer {
  decal: Pick<DecalLook, 'image' | 'mask' | 'mapping' | 'opacity'>
  indices: Uint32Array
  /** Decals beneath it, at least one per layer it lies over. */
  level: number
}

/** A part's mesh, which several objects may show. */
export interface RenderShape {
  positions: Float32Array
  /** Null for graphics meshes: each facet is flat. */
  normals: Float32Array | null
  /** Surface coordinates, mm. */
  uvs: Float32Array | null
  /** 0–1 per vertex, linear, for meshes with their own colours. */
  colors: Float32Array | null
  surfaces: SurfaceLayer[]
  decals: DecalLayer[]
}

export interface RenderObject {
  /** Index in `shapes`. */
  shape: number
  /** Column-major; absent where the shape is in model axes already. */
  matrix?: number[]
  /** Shown on all of the shape instead of its own appearances. */
  override?: Appearance
  /** Not cut by the section. */
  uncut?: boolean
}

export interface RenderImage {
  mime: string
  bytes: Uint8Array
}

export interface RenderJob {
  /** The document's name. */
  name: string
  settings: RenderSettings
  camera: CameraPose
  shapes: RenderShape[]
  objects: RenderObject[]
  /** Planes `ax + by + cz + d >= 0` that keep what is drawn. */
  cuts: [number, number, number, number][]
  scene: DisplayScene | null
  /** Those that are on in renders. */
  lights: DisplayLight[]
  /** What is behind the model when no scene is chosen. */
  backdrop: { top: Vec3; bottom: Vec3 }
  /** By `imageKey`. */
  images: Record<string, RenderImage>
  /** The viewport's, so both show the same colours. */
  toneMapping: number
  exposure: number
}

export type ImageUse = 'color' | 'normal' | 'bump'

/** One entry of a job's `images`. */
export const imageKey = (image: object, use: ImageUse): string => JSON.stringify([image, use])
