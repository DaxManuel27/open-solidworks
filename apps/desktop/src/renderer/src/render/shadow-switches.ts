/**
 * Lights that cast no shadows and floors that catch none, which the path
 * tracer can't do by itself: its shader is changed before it is compiled. The
 * switches travel in values it stores but doesn't use here.
 */
import type * as THREE from 'three'

/** Let a light through everything. */
export function castNoShadow(light: THREE.Light): void {
  // Meant for area lights; the tracer's WebGL shader never reads it.
  Object.assign(light, { visibleToCameraRays: true })
}

/** Keep shadows of lights off a material. The surroundings still darken it near other things. */
export function catchNoShadow(material: THREE.MeshPhysicalMaterial): void {
  // Read only with iridescence, which nothing here has.
  material.iridescenceThicknessRange = [-1, 400]
}

/** The tracer's fragment shader, minding both. */
export function withShadowSwitches(shader: string): string {
  const change = (from: RegExp, to: string) => {
    if (shader.match(new RegExp(from, 'g'))?.length !== 1)
      throw new Error('The path tracer is not the version this was written for')
    shader = shader.replace(from, to)
  }
  // Nothing is nearer than a light at a distance of -1, so nothing is in its way.
  change(
    /(result = randomAreaLightSample\([^;]*;\s*\}\s*)return result;/,
    '$1if ( texelFetch1D( lights, l * 6u + 2u ).a > 0.5 ) result.dist = - 1.0;\nreturn result;',
  )
  change(
    /vec3 directLightContribution\(/,
    'bool catchesShadows = true;\nvec3 directLightContribution(',
  )
  change(
    /attenuateHit\( state, lightRay, lightRec\.dist,/,
    'attenuateHit( state, lightRay, catchesShadows ? lightRec.dist : - 1.0,',
  )
  change(
    /gl_FragColor\.rgb \+= directLightContribution\(/,
    'catchesShadows = material.iridescenceThicknessMinimum >= 0.0;\ngl_FragColor.rgb += directLightContribution(',
  )
  return shader
}
