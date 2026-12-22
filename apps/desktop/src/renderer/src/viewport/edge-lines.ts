/**
 * Which lines a display style draws, without any graphics: how each model
 * edge is drawn where it is in sight and where it is behind the model, and
 * where the silhouettes of curved faces run. The viewport's passes
 * (`line-passes.ts`) follow the same rules on the GPU; exact hidden-line
 * views in drawings can be compared with these.
 */
import type { ModelDisplayStyle, ModelTangentEdges } from '../../../shared/tools.gen'

/** `edge_flags` of a mesh: how the faces on either side of an edge meet. */
export const SHARP = 0
export const TANGENT = 1
/** Where a closed face meets itself smoothly: never drawn. */
export const SEAM = 2

export type LinePattern = 'solid' | 'dashed' | 'phantom'

export interface StyleRules {
  /** `shaded` faces, faces that only `hide` what is behind them, or none at all. */
  faces: 'shaded' | 'hide' | 'none'
  edges: boolean
  /** Dashed lines behind the body's own faces. */
  hiddenLines: boolean
  silhouettes: boolean
}

export const STYLE_RULES: Record<ModelDisplayStyle, StyleRules> = {
  shaded_with_edges: { faces: 'shaded', edges: true, hiddenLines: false, silhouettes: false },
  shaded: { faces: 'shaded', edges: false, hiddenLines: false, silhouettes: false },
  hidden_lines_removed: { faces: 'hide', edges: true, hiddenLines: false, silhouettes: true },
  hidden_lines_visible: { faces: 'hide', edges: true, hiddenLines: true, silhouettes: true },
  wireframe: { faces: 'none', edges: true, hiddenLines: false, silhouettes: true },
}

/** Drawn with lines alone, without shaded faces. */
export const isLineStyle = (style: ModelDisplayStyle) => STYLE_RULES[style].faces !== 'shaded'

/** A face on the line of sight: its body's style and how deep it is. */
export interface FaceHit {
  style: ModelDisplayStyle
  depth: number
}

/**
 * What can be seen along a line of sight that meets `hits`, nearest first,
 * by the order the passes draw in: wireframe faces cover nothing, shaded
 * ones everything, and the rest all but dashed lines.
 */
export function lineOfSight(hits: FaceHit[], tolerance: number) {
  const covers = (h: FaceHit) => STYLE_RULES[h.style].faces !== 'none'
  const depthOf = (h: FaceHit | undefined) => (h ? h.depth + tolerance : Infinity)
  const face = Math.max(0, hits.findIndex(covers))
  const nearest = depthOf(hits[0])
  const cover = depthOf(hits.find(covers))
  const shaded = depthOf(hits.find((h) => STYLE_RULES[h.style].faces === 'shaded'))
  return {
    /** Which hit is the face to pick: the first that covers, or else the first. */
    face: hits.length ? face : null,
    /**
     * Whether an edge or vertex this deep, of a body in `style`, is in plain
     * `sight` or seen `through` faces; null when it is covered.
     */
    see(style: ModelDisplayStyle, depth: number): 'sight' | 'through' | null {
      const rules = STYLE_RULES[style]
      if (depth > (rules.hiddenLines ? shaded : cover)) return null
      return depth > (rules.faces === 'none' ? nearest : cover) ? 'through' : 'sight'
    },
  }
}

export interface EdgeDrawing {
  /** Where nothing is in front. */
  visible: LinePattern | null
  /** Behind the body's faces. */
  hidden: LinePattern | null
}

/** How an edge with this flag is drawn. */
export function edgeDrawing(
  flag: number,
  style: ModelDisplayStyle,
  tangentEdges: ModelTangentEdges,
): EdgeDrawing {
  const rules = STYLE_RULES[style]
  if (!rules.edges || flag === SEAM || (flag === TANGENT && tangentEdges === 'removed'))
    return { visible: null, hidden: null }
  return {
    visible: flag === TANGENT && tangentEdges === 'phantom' ? 'phantom' : 'solid',
    hidden: rules.hiddenLines ? 'dashed' : null,
  }
}

/** Seams, and tangent edges set to be removed, are drawn in no style. */
export const everDrawn = (flag: number, tangentEdges: ModelTangentEdges) =>
  edgeDrawing(flag, 'shaded_with_edges', tangentEdges).visible !== null

/** A body with the faces, edges and vertices of the model it owns. */
export interface OwnedTopology {
  id: string
  hidden: boolean
  faces: number[]
  edges: number[]
  vertices: number[]
}

/** The style of every face, edge and vertex; null where its body is hidden. */
export interface TopologyStyles {
  face: (ModelDisplayStyle | null)[]
  edge: (ModelDisplayStyle | null)[]
  vertex: (ModelDisplayStyle | null)[]
}

/**
 * Give each entity its body's own style, or the view's. One shared by
 * several bodies shows while any of them does, in the first one's style.
 */
export function bodyStyles(
  counts: { faces: number; edges: number; vertices: number },
  bodies: OwnedTopology[],
  view: ModelDisplayStyle,
  own: Record<string, ModelDisplayStyle>,
): TopologyStyles {
  const table = (count: number, key: 'faces' | 'edges' | 'vertices') => {
    const styles = new Array<ModelDisplayStyle | null>(count).fill(view)
    for (const b of bodies) if (b.hidden) for (const i of b[key]) styles[i] = null
    for (let k = bodies.length - 1; k >= 0; k--) {
      const b = bodies[k]!
      if (!b.hidden) for (const i of b[key]) styles[i] = own[b.id] ?? view
    }
    return styles
  }
  return {
    face: table(counts.faces, 'faces'),
    edge: table(counts.edges, 'edges'),
    vertex: table(counts.vertices, 'vertices'),
  }
}

/** A component's style: that of the longest key above it that has one, or the view's. */
export function componentStyle(
  key: string[],
  own: { component: string[]; style: ModelDisplayStyle }[],
  view: ModelDisplayStyle,
): ModelDisplayStyle {
  let best = -1
  let style = view
  for (const o of own)
    if (o.component.length > best && o.component.every((part, i) => key[i] === part)) {
      best = o.component.length
      style = o.style
    }
  return style
}

/**
 * Runs of adjacent faces that share a slot, to draw each in one call.
 * `slot` is any number: a material index here, or null to leave a face out.
 */
export function faceRuns(
  faceRanges: ArrayLike<number>,
  slot: (face: number) => number | null,
): { start: number; count: number; slot: number }[] {
  const runs: { start: number; count: number; slot: number }[] = []
  for (let f = 0; f + 1 < faceRanges.length; f++) {
    const s = slot(f)
    const start = faceRanges[f]! * 3
    const count = faceRanges[f + 1]! * 3 - start
    if (s === null || count <= 0) continue
    const last = runs.at(-1)
    if (last && last.slot === s && last.start + last.count === start) last.count += count
    else runs.push({ start, count, slot: s })
  }
  return runs
}

// ---- Silhouettes ----

export interface NormalMesh {
  positions: ArrayLike<number>
  normals: ArrayLike<number>
  indices: ArrayLike<number>
  faceRanges: ArrayLike<number>
}

/**
 * A face turns away from the viewer once this much of its normal does. Being
 * just over zero puts the line on the visible side, so that a fillet that
 * ends exactly edge-on still has an outline.
 */
export const TURN = 1e-4

/** Triangles, by index, of the faces that aren't flat: the only ones with silhouettes. */
export function curvedTriangles(mesh: NormalMesh, include: (face: number) => boolean): number[] {
  const { normals, indices, faceRanges } = mesh
  const same = (a: number, b: number) =>
    normals[3 * a]! * normals[3 * b]! +
      normals[3 * a + 1]! * normals[3 * b + 1]! +
      normals[3 * a + 2]! * normals[3 * b + 2]! >
    1 - 1e-7
  const out: number[] = []
  for (let f = 0; f + 1 < faceRanges.length; f++) {
    if (!include(f)) continue
    for (let t = faceRanges[f]!; t < faceRanges[f + 1]!; t++) {
      const [a, b, c] = [indices[3 * t]!, indices[3 * t + 1]!, indices[3 * t + 2]!]
      if (!same(a, b) || !same(b, c) || !same(c, a)) out.push(t)
    }
  }
  return out
}

export type Viewer =
  /** From infinitely far: the direction from the model toward the eye. */
  { back: [number, number, number] } | { eye: [number, number, number] }

/**
 * The silhouettes of a mesh's curved faces, seen or not, as pairs of points
 * (x0 y0 z0 x1 y1 z1 …). They run through the triangles, along the line where
 * the smooth normal is square to the line of sight.
 */
export function silhouettes(
  mesh: NormalMesh,
  viewer: Viewer,
  include: (face: number) => boolean = () => true,
): number[] {
  const { positions, normals, indices } = mesh
  const facing = (v: number): number => {
    const [x, y, z] = [positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!]
    const d =
      'back' in viewer ? viewer.back : [viewer.eye[0] - x, viewer.eye[1] - y, viewer.eye[2] - z]
    const dot = normals[3 * v]! * d[0]! + normals[3 * v + 1]! * d[1]! + normals[3 * v + 2]! * d[2]!
    return dot / Math.hypot(d[0]!, d[1]!, d[2]!) - TURN
  }
  const out: number[] = []
  for (const t of curvedTriangles(mesh, include)) {
    const corners = [indices[3 * t]!, indices[3 * t + 1]!, indices[3 * t + 2]!]
    const g = corners.map(facing)
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3
      if (g[i]! > 0 === g[j]! > 0) continue
      const s = g[i]! / (g[i]! - g[j]!)
      for (let k = 0; k < 3; k++) {
        const a = positions[3 * corners[i]! + k]!
        out.push(a + s * (positions[3 * corners[j]! + k]! - a))
      }
    }
  }
  return out
}
