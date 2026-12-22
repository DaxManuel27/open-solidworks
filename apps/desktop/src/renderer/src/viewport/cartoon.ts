/**
 * Cartoon display: the light on a surface in a few flat steps. Materials
 * follow the scene they are drawn in, so nothing has to visit them.
 */
import * as THREE from 'three'

/** `scene.userData` key that turns it on. */
export const CARTOON = 'cartoon'

const MATT = /* glsl */ `#include <metalnessmap_fragment>
#ifdef CARTOON
metalnessFactor = 0.0;
roughnessFactor = 0.4;
#endif`

const BANDS = /* glsl */ `
#if defined(CARTOON) && !defined(USE_TRANSMISSION)
{
  // How brightly this spot is lit, whatever its colour.
  float lit = luminance(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse)
    / max(luminance(diffuseColor.rgb), 1e-4);
  float soft = clamp(fwidth(lit), 1e-4, 0.05);
  float tone = mix(0.34, 0.62, smoothstep(0.42 - soft, 0.42 + soft, lit));
  tone = mix(tone, 0.95, smoothstep(0.72 - soft, 0.72 + soft, lit));
  float shine = luminance(reflectedLight.directSpecular);
  float edge = clamp(fwidth(shine), 1e-4, 0.05);
  outgoingLight = diffuseColor.rgb * tone + totalEmissiveRadiance
    + 0.3 * smoothstep(0.12 - edge, 0.12 + edge, shine);
}
#endif
#include <opaque_fragment>`

/** Put the steps into a standard or physical material's shader. */
export function cartoonShader(p: THREE.WebGLProgramParametersWithUniforms): void {
  p.fragmentShader = p.fragmentShader
    .replace('#include <metalnessmap_fragment>', MATT)
    .replace('#include <opaque_fragment>', BANDS)
}

/** Match a material to the scene that is about to draw it. */
export function followCartoon(material: THREE.MeshStandardMaterial, scene: THREE.Scene): void {
  const on = !!scene.userData[CARTOON]
  const defines = material.defines!
  if ('CARTOON' in defines === on) return
  if (on) defines.CARTOON = ''
  else delete defines.CARTOON
  material.needsUpdate = true
}

/** Let a plain material take part. */
export function withCartoon<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.onBeforeCompile = (p) => {
    if ('CARTOON' in material.defines!) cartoonShader(p)
  }
  material.customProgramCacheKey = () => 'plain'
  material.onBeforeRender = (_renderer, scene) => followCartoon(material, scene)
  return material
}
