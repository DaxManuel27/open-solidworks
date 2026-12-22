/**
 * What a body draws besides its shaded faces, for a display style: faces that
 * only hide, edges in and out of sight, and silhouettes. Geometry is built
 * once per style and can be shared, as the instances of a part do.
 */
import * as THREE from 'three'
import type { ModelDisplayStyle, ModelTangentEdges } from '../../../shared/tools.gen'
import {
  type LinePattern,
  type NormalMesh,
  STYLE_RULES,
  type TopologyStyles,
  curvedTriangles,
  edgeDrawing,
  faceRuns,
  isLineStyle,
} from './edge-lines'
import {
  type Ink,
  type LineLook,
  type LineMaterials,
  ORDER,
  lineGeometry,
  lineObject,
} from './line-passes'

/** A tessellated body with its edges. */
export interface PassMesh extends NormalMesh {
  /** The shaded geometry: hiding faces share its buffers. */
  geometry: THREE.BufferGeometry
  edgePoints: Float32Array
  edgeRanges: Uint32Array
  edgeFlags: Uint32Array
}

/** Everything drawn for a mesh in given styles, ready to place any number of times. */
export interface PassGeometry {
  hiding: THREE.BufferGeometry | null
  lines: { geometry: THREE.InstancedBufferGeometry; look: LineLook }[]
}

const HIDING = new THREE.MeshBasicMaterial({
  colorWrite: false,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
})

function around(geometry: THREE.BufferGeometry): THREE.Sphere {
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  return geometry.boundingSphere!
}

/** `ink` overrides the colour an edge has by default. */
export function passGeometry(
  mesh: PassMesh,
  styles: Pick<TopologyStyles, 'face' | 'edge'>,
  tangentEdges: ModelTangentEdges,
  ink: (edge: number) => Ink | undefined = () => undefined,
): PassGeometry {
  const sphere = around(mesh.geometry)
  const lines: PassGeometry['lines'] = []

  // Edges, gathered by look.
  const buckets = new Map<string, { look: LineLook; data: number[] }>()
  const bucket = (pattern: LinePattern, color: Ink, hidden: boolean) => {
    const key = `${pattern} ${color} ${hidden}`
    let b = buckets.get(key)
    if (!b) {
      b = { look: { kind: 'segment', pattern, ink: color, hidden }, data: [] }
      buckets.set(key, b)
    }
    return b.data
  }
  const { edgePoints, edgeRanges, edgeFlags } = mesh
  for (let e = 0; e + 1 < edgeRanges.length; e++) {
    const style = styles.edge[e]
    if (!style) continue
    const { visible, hidden } = edgeDrawing(edgeFlags[e] ?? 0, style, tangentEdges)
    const color = ink(e) ?? (isLineStyle(style) ? 'line' : 'edge')
    const targets = [
      ...(visible ? [bucket(visible, color, false)] : []),
      ...(hidden ? [bucket(hidden, color, true)] : []),
    ]
    if (!targets.length) continue
    for (let i = edgeRanges[e]!; i + 1 < edgeRanges[e + 1]!; i++)
      for (const data of targets) for (let k = 0; k < 6; k++) data.push(edgePoints[3 * i + k]!)
  }
  for (const { look, data } of buckets.values())
    if (data.length)
      lines.push({ geometry: lineGeometry('segment', new Float32Array(data), sphere), look })

  // Silhouettes of the curved faces.
  const inStyle = (test: (style: ModelDisplayStyle) => boolean) => (f: number) => {
    const style = styles.face[f]
    return !!style && test(style)
  }
  const trianglesOf = (test: (style: ModelDisplayStyle) => boolean) =>
    curvedTriangles(mesh, inStyle(test))
  const outlined = trianglesOf((s) => STYLE_RULES[s].silhouettes)
  const dashed = trianglesOf((s) => STYLE_RULES[s].silhouettes && STYLE_RULES[s].hiddenLines)
  const triangles = (list: number[]) => {
    const data = new Float32Array(18 * list.length)
    let at = 0
    for (const t of list)
      for (let c = 0; c < 3; c++) {
        const v = 3 * mesh.indices[3 * t + c]!
        for (const source of [mesh.positions, mesh.normals])
          for (let k = 0; k < 3; k++) data[at++] = source[v + k]!
      }
    return lineGeometry('silhouette', data, sphere)
  }
  if (outlined.length) {
    const geometry = triangles(outlined)
    lines.push({
      geometry,
      look: { kind: 'silhouette', pattern: 'solid', ink: 'line', hidden: false },
    })
    if (dashed.length)
      lines.push({
        geometry: dashed.length === outlined.length ? geometry : triangles(dashed),
        look: { kind: 'silhouette', pattern: 'dashed', ink: 'line', hidden: true },
      })
  }

  const hides = inStyle((s) => STYLE_RULES[s].faces === 'hide')
  return {
    hiding: hidingFaces(
      mesh.geometry,
      faceRuns(mesh.faceRanges, (f) => (hides(f) ? 0 : null)),
    ),
    lines,
  }
}

function hidingFaces(
  geometry: THREE.BufferGeometry,
  runs: { start: number; count: number }[],
): THREE.BufferGeometry | null {
  if (!runs.length) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', geometry.getAttribute('position'))
  g.setIndex(geometry.getIndex())
  g.boundingSphere = around(geometry)
  for (const r of runs) g.addGroup(r.start, r.count, 0)
  return g
}

/** Creases of a mesh body sharper than this (30°) always show. */
const CREASE = Math.cos(Math.PI / 6)

/** The passes of a mesh body, which has facets instead of faces and edges. */
export function facetGeometry(
  geometry: THREE.BufferGeometry,
  style: ModelDisplayStyle,
): PassGeometry {
  const rules = STYLE_RULES[style]
  if (!isLineStyle(style)) return { hiding: null, lines: [] }
  const position = geometry.getAttribute('position')
  const index = geometry.getIndex()!
  // Imported meshes may repeat a corner for each of its triangles.
  const corner = new Map<string, number>()
  const welded = new Uint32Array(position.count)
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i)} ${position.getY(i)} ${position.getZ(i)}`
    const known = corner.get(key)
    if (known === undefined) corner.set(key, i)
    welded[i] = known ?? i
  }
  const edges = new Map<number, { a: number; b: number; normals: THREE.Vector3[] }>()
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const
  for (let t = 0; t + 2 < index.count; t += 3) {
    const v = [welded[index.getX(t)]!, welded[index.getX(t + 1)]!, welded[index.getX(t + 2)]!]
    p.forEach((q, i) => q.fromBufferAttribute(position, v[i]!))
    const normal = new THREE.Vector3()
      .crossVectors(p[1].clone().sub(p[0]), p[2].clone().sub(p[0]))
      .normalize()
    for (let i = 0; i < 3; i++) {
      const [a, b] = [v[i]!, v[(i + 1) % 3]!]
      const key = Math.min(a, b) * position.count + Math.max(a, b)
      const edge = edges.get(key)
      if (edge) edge.normals.push(normal)
      else edges.set(key, { a, b, normals: [normal] })
    }
  }
  const data: number[] = []
  const none = new THREE.Vector3()
  for (const { a, b, normals } of edges.values()) {
    const [na, nb] = normals
    const smooth = normals.length === 2 && na!.dot(nb!) > CREASE
    // Flat across: neither a crease nor ever an outline.
    if (smooth && na!.dot(nb!) > 1 - 1e-6) continue
    for (const i of [a, b]) data.push(position.getX(i), position.getY(i), position.getZ(i))
    data.push(...na!.toArray(), ...(smooth ? nb! : none).toArray())
  }
  const lines: PassGeometry['lines'] = []
  if (data.length) {
    const g = lineGeometry('facet', new Float32Array(data), around(geometry))
    lines.push({
      geometry: g,
      look: { kind: 'facet', pattern: 'solid', ink: 'line', hidden: false },
    })
    if (rules.hiddenLines)
      lines.push({
        geometry: g,
        look: { kind: 'facet', pattern: 'dashed', ink: 'line', hidden: true },
      })
  }
  return {
    hiding:
      rules.faces === 'hide' ? hidingFaces(geometry, [{ start: 0, count: index.count }]) : null,
    lines,
  }
}

export function disposePasses(p: PassGeometry): void {
  if (p.hiding) {
    // Its buffers belong to the shaded mesh.
    p.hiding.deleteAttribute('position')
    p.hiding.setIndex(null)
    p.hiding.dispose()
  }
  for (const g of new Set(p.lines.map((l) => l.geometry))) g.dispose()
}

/** Objects that draw the passes; put them in a group placed like the mesh. */
export function passObjects(p: PassGeometry, materials: LineMaterials): THREE.Object3D[] {
  const objects: THREE.Object3D[] = p.lines.map((l) => lineObject(l.geometry, materials, l.look))
  if (p.hiding) {
    // An array, or three.js would draw every face rather than the groups.
    const hiding = new THREE.Mesh(p.hiding, [HIDING])
    hiding.renderOrder = ORDER.hidingFaces
    hiding.raycast = () => {}
    hiding.userData.hiding = true
    objects.unshift(hiding)
  }
  return objects
}

/** Put objects, if any, in a group: three.js logs an error for a spread of none. */
export function addAll(group: THREE.Object3D, objects: THREE.Object3D[]): void {
  for (const o of objects) group.add(o)
}
