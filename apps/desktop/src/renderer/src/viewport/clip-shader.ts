/**
 * Clipping planes that single geometries can ignore. three.js clips by
 * material, but bodies and components a section leaves whole share their
 * materials with those it cuts. The clipping shader chunks learn an extra
 * attribute here: a set of bits, one for each plane that doesn't apply.
 * Geometry without it is cut by every plane, as before.
 *
 * Bit 0 is the one plane that applies to everything drawn (a model break's,
 * or one that hides nothing); the section's planes follow. three.js leaves
 * that plane out while it draws shadows, so the bits move down there.
 */
import * as THREE from 'three'

export const SKIP = 'clipSkip'
/** For what a section leaves whole, though a model break still divides it. */
export const SKIP_SECTION = 0x3fe
/** For what lies in a break's own plane. */
export const SKIP_BREAK = 1

function patch(name: keyof typeof THREE.ShaderChunk, from: string, to: string): void {
  const source = THREE.ShaderChunk[name]
  if (source.includes(to)) return
  if (!source.includes(from)) throw new Error(`three.js changed its ${name} shader`)
  THREE.ShaderChunk[name] = source.replace(from, to)
}

const POSITION = 'varying vec3 vClipPosition;'
// Where smoothing samples outside a face seen edge on, its position would be
// far off, and specks of what is cut away would stay.
const CENTROID = `centroid ${POSITION}`
patch(
  'clipping_planes_pars_vertex',
  POSITION,
  `${CENTROID}\n\tattribute float ${SKIP};\n\tflat varying int vClipSkip;`,
)
patch('clipping_planes_pars_fragment', POSITION, `${CENTROID}\n\tflat varying int vClipSkip;`)
patch(
  'clipping_planes_vertex',
  'vClipPosition = - mvPosition.xyz;',
  `vClipPosition = - mvPosition.xyz;\n\tvClipSkip = int( ${SKIP} + 0.5 );`,
)
patch(
  'clipping_planes_fragment',
  'if ( dot( vClipPosition, plane.xyz ) > plane.w ) discard;',
  'if ( ( ( vClipSkip >> UNROLLED_LOOP_INDEX ) & 1 ) == 0 && dot( vClipPosition, plane.xyz ) > plane.w ) discard;',
)

type Shader = { vertexShader: string; fragmentShader: string }
function patchShader(name: string, part: keyof Shader, from: string, to: string): void {
  const shader = (THREE.ShaderLib as unknown as Record<string, Shader>)[name]!
  if (shader[part].includes(to)) return
  if (!shader[part].includes(from)) throw new Error(`three.js changed its ${name} shader`)
  shader[part] = shader[part].replace(from, to)
}

// What casts shadows is drawn with these two.
for (const name of ['depth', 'distance'])
  patchShader(
    name,
    'vertexShader',
    '#include <clipping_planes_vertex>',
    '#include <clipping_planes_vertex>\n\t#if NUM_CLIPPING_PLANES > 0\n\t\tvClipSkip >>= 1;\n\t#endif',
  )
// The floor, which shows only shadows, is divided by a model break as the model is.
for (const [part, before] of [
  ['vertexShader', '#include <logdepthbuf_pars_vertex>'],
  ['vertexShader', '#include <logdepthbuf_vertex>'],
  ['fragmentShader', '#include <logdepthbuf_pars_fragment>'],
  ['fragmentShader', '#include <logdepthbuf_fragment>'],
] as const)
  patchShader(
    'shadow',
    part,
    before,
    `${before}\n${before.replace('logdepthbuf', 'clipping_planes')}`,
  )

/** Let a whole geometry ignore planes: one value for however many vertices or instances. */
export function skipPlanes(geometry: THREE.BufferGeometry, planes: number): void {
  geometry.setAttribute(
    SKIP,
    new THREE.InstancedBufferAttribute(new Float32Array([planes]), 1, false, 1 << 24),
  )
}

const copies = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

/**
 * A stand-in for a geometry that a section leaves whole, sharing its buffers.
 * Ask again when the original's groups change.
 */
export function wholeCopy(original: THREE.BufferGeometry): THREE.BufferGeometry {
  let copy = copies.get(original)
  if (!copy) {
    if (original instanceof THREE.InstancedBufferGeometry) {
      const lines = new THREE.InstancedBufferGeometry()
      lines.instanceCount = original.instanceCount
      copy = lines
    } else copy = new THREE.BufferGeometry()
    const made = copy
    for (const [name, attribute] of Object.entries(original.attributes))
      made.setAttribute(name, attribute)
    made.setIndex(original.getIndex())
    skipPlanes(made, SKIP_SECTION)
    copies.set(original, made)
    original.addEventListener('dispose', function gone() {
      original.removeEventListener('dispose', gone)
      copies.delete(original)
      // The buffers may outlast the original: a decal's are the part's.
      for (const name of Object.keys(made.attributes)) made.deleteAttribute(name)
      made.setIndex(null)
      made.dispose()
    })
  }
  if (!original.boundingSphere) original.computeBoundingSphere()
  copy.boundingSphere = original.boundingSphere
  copy.groups = original.groups
  return copy
}
