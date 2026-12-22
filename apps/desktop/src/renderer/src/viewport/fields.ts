/**
 * Analysis fields in the viewport: per-vertex values coloured through a
 * ramp, zebra stripes drawn by a shader, and lines (combs, worst points).
 * Recolouring after a legend change touches only the colour buffer, so it
 * stays instant on large meshes.
 */
import * as THREE from 'three'
import { decodeF32, decodeU32 } from '../protocol'

/** How values map to colour. */
export type Ramp = 'spectrum' | 'diverging' | 'thin'

/** A mesh from the core, as base64 typed arrays. */
export interface FieldMeshData {
  positions: string
  normals: string
  indices: string
  face_ranges: string
}

export interface FieldData extends FieldMeshData {
  values: string
  min: number
  max: number
}

/** A field on screen: decoded arrays and how to colour them. */
export interface FieldOverlay {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  /** As the drawn body's. */
  faceRanges?: Uint32Array
  values: Float32Array
  min: number
  max: number
  /** Range the ramp spans; values outside clamp to its ends. */
  lo: number
  hi: number
  ramp: Ramp
  /** Values beyond `hi` draw grey (thin-region display). */
  greyAbove?: boolean
}

export interface ZebraOverlay {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  faceRanges?: Uint32Array
  stripes: number
  /** Share of each period that is black, 0–1. */
  width: number
  /** 0 soft to 1 crisp. */
  sharpness: number
  direction: 'horizontal' | 'vertical' | 'spherical'
}

/** Lines drawn over the model: comb teeth, envelopes, markers. */
export interface LineOverlay {
  /** Pairs of points, flattened: x0 y0 z0 x1 y1 z1 … */
  segments: number[]
  color: number
}

export function decodeField(f: FieldData, ramp: Ramp): FieldOverlay {
  return {
    positions: decodeF32(f.positions),
    normals: decodeF32(f.normals),
    indices: decodeU32(f.indices),
    faceRanges: decodeU32(f.face_ranges),
    values: decodeF32(f.values),
    min: f.min,
    max: f.max,
    lo: f.min,
    hi: f.max,
    ramp,
  }
}

const SPECTRUM: [number, number, number][] = [
  [0.19, 0.27, 0.86],
  [0.05, 0.65, 0.9],
  [0.13, 0.75, 0.35],
  [0.95, 0.85, 0.12],
  [0.9, 0.18, 0.12],
]
const DIVERGING: [number, number, number][] = [
  [0.15, 0.3, 0.85],
  [0.6, 0.75, 0.95],
  [0.94, 0.94, 0.94],
  [0.97, 0.7, 0.55],
  [0.85, 0.15, 0.12],
]
const THIN: [number, number, number][] = [
  [0.85, 0.1, 0.1],
  [0.97, 0.5, 0.1],
  [0.98, 0.85, 0.2],
  [0.6, 0.85, 0.3],
]
const GREY: [number, number, number] = [0.72, 0.74, 0.78]

function sample(stops: [number, number, number][], t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  const a = stops[i]!
  const b = stops[i + 1]!
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

/** RGB 0–1 for a value. Diverging ramps centre on zero. */
export function rampColor(
  v: number,
  lo: number,
  hi: number,
  ramp: Ramp,
  greyAbove = false,
): [number, number, number] {
  if (!Number.isFinite(v)) return GREY
  if (greyAbove && v > hi) return GREY
  if (ramp === 'diverging') {
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1
    return sample(DIVERGING, 0.5 + v / (2 * m))
  }
  const t = hi > lo ? (v - lo) / (hi - lo) : 0.5
  return sample(ramp === 'thin' ? THIN : SPECTRUM, t)
}

/** CSS gradient of a ramp, for legends. */
export function rampCss(ramp: Ramp): string {
  const stops = ramp === 'diverging' ? DIVERGING : ramp === 'thin' ? THIN : SPECTRUM
  const css = stops.map(
    (c, i) =>
      `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)}) ${(100 * i) / (stops.length - 1)}%`,
  )
  return `linear-gradient(to right, ${css.join(', ')})`
}

/** The colour buffer for a field. */
export function fieldColors(f: FieldOverlay): Float32Array {
  const out = new Float32Array(f.values.length * 3)
  for (let i = 0; i < f.values.length; i++) {
    const c = rampColor(f.values[i]!, f.lo, f.hi, f.ramp, f.greyAbove)
    out[3 * i] = c[0]
    out[3 * i + 1] = c[1]
    out[3 * i + 2] = c[2]
  }
  return out
}

function geometry(
  positions: Float32Array,
  normals: Float32Array,
  indices: Uint32Array,
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  g.setIndex(new THREE.BufferAttribute(indices, 1))
  return g
}

/** A lit mesh coloured by the field. */
export function fieldMesh(f: FieldOverlay): THREE.Mesh {
  const g = geometry(f.positions, f.normals, f.indices)
  g.setAttribute('color', new THREE.BufferAttribute(fieldColors(f), 3))
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0,
    roughness: 0.75,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  return new THREE.Mesh(g, m)
}

/** Update a field mesh's colours in place. */
export function recolor(mesh: THREE.Mesh, f: FieldOverlay): void {
  const attr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute
  ;(attr.array as Float32Array).set(fieldColors(f))
  attr.needsUpdate = true
}

const ZEBRA_VERTEX = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
#include <clipping_planes_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  #include <clipping_planes_vertex>
  vNormal = normalize(normalMatrix * normal);
  vView = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}
`

// Stripes are reflections of a striped environment fixed to the camera,
// so turning the model makes them flow across the faces: kinks show
// tangency breaks, jumps show gaps.
const ZEBRA_FRAGMENT = /* glsl */ `
uniform float stripes;
uniform float width;
uniform float sharpness;
uniform int direction;
varying vec3 vNormal;
varying vec3 vView;
#include <clipping_planes_pars_fragment>
void main() {
  vec4 diffuseColor = vec4(1.0);
  #include <clipping_planes_fragment>
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 v = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vView);
  vec3 r = reflect(-v, n);
  float phase;
  if (direction == 0) phase = r.y;
  else if (direction == 1) phase = r.x;
  else phase = acos(clamp(r.z, -1.0, 1.0)) / 3.14159265;
  float t = fract(phase * stripes * 0.5);
  float edge = mix(0.08, 0.004, sharpness);
  // Black for the first 'width' of each period, white for the rest.
  float white = smoothstep(width - edge, width + edge, t) * (1.0 - smoothstep(1.0 - edge, 1.0, t));
  float light = 0.55 + 0.45 * max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0);
  vec3 color = mix(vec3(0.06), vec3(0.98), white) * light;
  gl_FragColor = vec4(color, 1.0);
}
`

export function zebraMesh(z: ZebraOverlay): THREE.Mesh {
  const g = geometry(z.positions, z.normals, z.indices)
  const m = new THREE.ShaderMaterial({
    vertexShader: ZEBRA_VERTEX,
    fragmentShader: ZEBRA_FRAGMENT,
    clipping: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    uniforms: {
      stripes: { value: z.stripes },
      width: { value: z.width },
      sharpness: { value: z.sharpness },
      direction: { value: z.direction === 'horizontal' ? 0 : z.direction === 'vertical' ? 1 : 2 },
    },
  })
  return new THREE.Mesh(g, m)
}

/** Change stripe settings without rebuilding the mesh. */
export function updateZebra(mesh: THREE.Mesh, z: ZebraOverlay): void {
  const u = (mesh.material as THREE.ShaderMaterial).uniforms
  u['stripes']!.value = z.stripes
  u['width']!.value = z.width
  u['sharpness']!.value = z.sharpness
  u['direction']!.value = z.direction === 'horizontal' ? 0 : z.direction === 'vertical' ? 1 : 2
}

export function lineMesh(lines: LineOverlay[]): THREE.Group {
  const group = new THREE.Group()
  for (const l of lines) {
    const g = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(l.segments, 3),
    )
    // Depth tested, so lines behind the model stay hidden; the body's
    // polygon offset keeps lines on its faces in front.
    const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: l.color }))
    line.renderOrder = 6
    group.add(line)
  }
  return group
}
