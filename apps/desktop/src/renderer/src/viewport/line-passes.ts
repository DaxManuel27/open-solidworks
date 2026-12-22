/**
 * Model lines on the GPU: edges, the silhouettes of curved faces and the
 * outlines of mesh bodies, drawn as thin quads. Silhouettes are found in the
 * vertex shader, so turning the view uploads nothing. The rules are those of
 * `edge-lines.ts`.
 *
 * Everything drawn with one `LineMaterials` is clipped alike: clipping planes
 * go on the materials of the set (the shaders take part in three.js
 * clipping), and bodies a section leaves whole use a set of their own.
 */
import * as THREE from 'three'
import { type LinePattern, TURN } from './edge-lines'

/** What the instances of a line geometry are. */
export type LineKind =
  /** The two ends of a line. */
  | 'segment'
  /** A triangle with its normals: draws the silhouette through it, if any. */
  | 'silhouette'
  /** A mesh edge with the normals beside it: draws creases and outlines. */
  | 'facet'

/** Ink colours. `line` follows the theme, as line styles have no shading behind them. */
export type Ink = 'edge' | 'line' | 'surface' | 'preview'

const INKS: Record<Exclude<Ink, 'line'>, number> = {
  edge: 0x1f262e,
  /** Edges of surface bodies, so open boundaries stand out. */
  surface: 0x7c3aed,
  preview: 0x92400e,
}

/** Drawing order. Model surfaces are at 0. */
export const ORDER = {
  /** Unshaded faces first, so that nothing behind them is ever drawn. */
  hidingFaces: -3,
  /**
   * Hidden lines next: only the faces above are there yet, so they show
   * through their own kind of body and shaded bodies in front cover them.
   */
  hiddenLines: -2,
  lines: 1,
}

/** Widths in pixels. */
const WIDTH = { edge: 1.1, line: 1.4, hidden: 1.1 }
/** On, off, on, off … in pixels. */
const PATTERNS: Record<Exclude<LinePattern, 'solid'>, number[]> = {
  dashed: [6, 4],
  phantom: [13, 3, 3, 3, 3, 3],
}

const VERTEX = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
uniform vec2 viewport;
uniform float width;
flat varying vec3 vRun;
#ifdef SEGMENT
attribute vec3 a;
attribute vec3 b;
#endif
#ifdef FACET
attribute vec3 a;
attribute vec3 b;
attribute vec3 na;
attribute vec3 nb;
#endif
#ifdef SILHOUETTE
attribute vec3 p0;
attribute vec3 n0;
attribute vec3 p1;
attribute vec3 n1;
attribute vec3 p2;
attribute vec3 n2;
#endif

vec3 toEye(vec3 p) {
  return isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-p);
}
float facing(vec3 p, vec3 n) {
  return dot(normalize(mat3(modelViewMatrix) * n), toEye(p)) - TURN;
}
vec3 crossing(vec3 p, float gp, vec3 q, float gq) {
  return mix(p, q, gp / (gp - gq));
}
vec2 pixels(vec4 c) {
  return c.xy / c.w * viewport * 0.5;
}

void main() {
  // Off screen until there is a line to draw.
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vRun = vec3(0.0);
  vec3 from = vec3(0.0);
  vec3 to = vec3(0.0);
  float lift = 0.0;
  bool drawn = true;
#ifdef SILHOUETTE
  vec3 q0 = (modelViewMatrix * vec4(p0, 1.0)).xyz;
  vec3 q1 = (modelViewMatrix * vec4(p1, 1.0)).xyz;
  vec3 q2 = (modelViewMatrix * vec4(p2, 1.0)).xyz;
  float g0 = facing(q0, n0);
  float g1 = facing(q1, n1);
  float g2 = facing(q2, n2);
  bool s0 = g0 > 0.0;
  bool s1 = g1 > 0.0;
  bool s2 = g2 > 0.0;
  drawn = s0 != s1 || s1 != s2;
  if (s0 != s1 && s1 != s2) {
    from = crossing(q0, g0, q1, g1);
    to = crossing(q1, g1, q2, g2);
  } else if (s0 != s1) {
    from = crossing(q0, g0, q1, g1);
    to = crossing(q2, g2, q0, g0);
  } else if (drawn) {
    from = crossing(q1, g1, q2, g2);
    to = crossing(q2, g2, q0, g0);
  }
  // The smooth outline lies just inside the facets in front of it: raise it
  // by as much as facets this size can stray from the true surface.
  lift = 0.25 * max(max(distance(p0, p1) * distance(n0, n1), distance(p1, p2) * distance(n1, n2)),
    distance(p2, p0) * distance(n2, n0));
#else
  from = (modelViewMatrix * vec4(a, 1.0)).xyz;
  to = (modelViewMatrix * vec4(b, 1.0)).xyz;
#endif
#ifdef FACET
  // Creases and open edges come without a second normal and always show.
  if (dot(nb, nb) > 0.0) drawn = facing(from, na) > 0.0 != facing(from, nb) > 0.0;
#endif
  if (drawn) {
    // A pixel nearer, so that a face the line borders on never covers its width.
    float pixel = 2.0 / (projectionMatrix[1][1] * viewport.y);
    from += toEye(from) * (lift + pixel * (isOrthographic ? 1.0 : max(-from.z, 0.0)));
    to += toEye(to) * (lift + pixel * (isOrthographic ? 1.0 : max(-to.z, 0.0)));
    if (!isOrthographic) {
      // Cut off what is behind the eye.
      float near = projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0);
      if (from.z > -near && to.z > -near) drawn = false;
      else if (from.z > -near) from = mix(from, to, (from.z + near) / (from.z - to.z));
      else if (to.z > -near) to = mix(to, from, (to.z + near) / (to.z - from.z));
    }
  }
  if (drawn) {
    vec4 cf = projectionMatrix * vec4(from, 1.0);
    vec4 ct = projectionMatrix * vec4(to, 1.0);
    vec2 along = pixels(ct) - pixels(cf);
    float span = length(along);
    along = span > 1e-4 ? along / span : vec2(1.0, 0.0);
    vec4 mvPosition = vec4(position.x > 0.5 ? to : from, 1.0);
    #include <clipping_planes_vertex>
    gl_Position = position.x > 0.5 ? ct : cf;
    // Slightly long, to close the joints of a curve.
    vec2 offset = vec2(-along.y, along.x) * position.y * width * 0.5
      + along * (position.x - 0.5) * width * 0.6;
    gl_Position.xy += offset / (viewport * 0.5) * gl_Position.w;
    // Patterns run along the screen axis the line is nearer to, from where the
    // model's origin is: unbroken along a curve, and steady while panning.
    vec4 origin = projectionMatrix * modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 start = pixels(origin) + viewport * 0.5;
    vRun = abs(along.x) > abs(along.y) ? vec3(1.0, 0.0, start.x) : vec3(0.0, 1.0, start.y);
  }
}
`

const FRAGMENT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
uniform vec3 ink;
uniform float pixelRatio;
flat varying vec3 vRun;
void main() {
  vec4 diffuseColor = vec4(ink, 1.0);
  #include <clipping_planes_fragment>
#ifdef PATTERN
  float at = mod(dot(gl_FragCoord.xy / pixelRatio, vRun.xy) - vRun.z, PERIOD);
  if (!(PATTERN)) discard;
#endif
  gl_FragColor = diffuseColor;
  #include <colorspace_fragment>
}
`

/** GLSL that is true where the pattern, at \`at\` pixels along it, is on. */
function patternTest(lengths: number[]): string {
  const on: string[] = []
  let x = 0
  for (let i = 0; i < lengths.length; i += 2) {
    on.push(`(at >= ${x.toFixed(1)} && at < ${(x + lengths[i]!).toFixed(1)})`)
    x += lengths[i]! + lengths[i + 1]!
  }
  return on.join(' || ')
}

export interface LineLook {
  kind: LineKind
  pattern: LinePattern
  ink: Ink
  /** Draw only what is behind a face, rather than only what is in front. */
  hidden: boolean
}

/** The materials lines are drawn with, one per look, and what they share. */
export class LineMaterials {
  private readonly materials = new Map<string, THREE.ShaderMaterial>()
  private readonly viewport = { value: new THREE.Vector2(1, 1) }
  private readonly pixelRatio = { value: 1 }
  private readonly inks: Record<Ink, { value: THREE.Color }> = {
    edge: { value: new THREE.Color(INKS.edge) },
    surface: { value: new THREE.Color(INKS.surface) },
    preview: { value: new THREE.Color(INKS.preview) },
    line: { value: new THREE.Color(INKS.edge) },
  }

  /** The size of the picture in CSS pixels, and device pixels in each. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.viewport.value.set(width, height)
    this.pixelRatio.value = pixelRatio
  }

  /** The colour of lines that stand on the background. */
  setLineColor(color: THREE.ColorRepresentation): void {
    this.inks.line.value.set(color)
  }

  get(look: LineLook): THREE.ShaderMaterial {
    const key = JSON.stringify([look.kind, look.pattern, look.ink, look.hidden])
    let material = this.materials.get(key)
    if (!material) {
      const lengths = look.pattern === 'solid' ? null : PATTERNS[look.pattern]
      const onShading = look.ink === 'edge' || look.ink === 'preview'
      material = new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        defines: {
          [look.kind.toUpperCase()]: '',
          TURN: TURN.toFixed(8),
          ...(lengths && {
            PATTERN: patternTest(lengths),
            PERIOD: lengths.reduce((a, b) => a + b).toFixed(1),
          }),
        },
        uniforms: {
          viewport: this.viewport,
          pixelRatio: this.pixelRatio,
          ink: this.inks[look.ink],
          width: { value: look.hidden ? WIDTH.hidden : onShading ? WIDTH.edge : WIDTH.line },
        },
        clipping: true,
        side: THREE.DoubleSide,
        depthFunc: look.hidden ? THREE.GreaterDepth : THREE.LessEqualDepth,
        depthWrite: !look.hidden,
      })
      this.materials.set(key, material)
    }
    return material
  }

  dispose(): void {
    for (const m of this.materials.values()) m.dispose()
    this.materials.clear()
  }
}

/** Names of the vectors in one instance of each kind, in order. */
const LAYOUT: Record<LineKind, string[]> = {
  segment: ['a', 'b'],
  silhouette: ['p0', 'n0', 'p1', 'n1', 'p2', 'n2'],
  facet: ['a', 'b', 'na', 'nb'],
}

/** A geometry of lines from flat instance data; `around` bounds them all. */
export function lineGeometry(
  kind: LineKind,
  data: Float32Array,
  around: THREE.Sphere,
): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  // Along the line (0 or 1), then to either side of it.
  const quad = [0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]
  g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  const names = LAYOUT[kind]
  const stride = 3 * names.length
  const buffer = new THREE.InstancedInterleavedBuffer(data, stride)
  names.forEach((name, i) =>
    g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 3, 3 * i)),
  )
  g.instanceCount = data.length / stride
  g.boundingSphere = around.clone()
  return g
}

/** An object that draws a line geometry in one look. */
export function lineObject(
  geometry: THREE.InstancedBufferGeometry,
  materials: LineMaterials,
  look: LineLook,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, materials.get(look))
  mesh.renderOrder = look.hidden ? ORDER.hiddenLines : ORDER.lines
  mesh.userData.look = look
  // Nothing picks lines through the raycaster.
  mesh.raycast = () => {}
  return mesh
}
