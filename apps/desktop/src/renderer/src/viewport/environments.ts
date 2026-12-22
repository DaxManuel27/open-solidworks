/** The built-in environments as textures, for the viewport and for renders. */
import * as THREE from 'three'
import { type EnvironmentName, ENVIRONMENT_NAMES, environmentPixels } from './environment-pixels'

const [WIDTH, HEIGHT] = [1024, 512]

const made = new Map<string, THREE.DataTexture>()

/**
 * An environment as an equirectangular image, linear floats, made once and
 * shared: don't dispose of it. The core's names; an unknown one gives the
 * studio. To turn it by a scene's `environment_rotation`, set
 * `scene.environmentRotation.y`.
 */
export function environmentTexture(name: string): THREE.DataTexture {
  const known = ENVIRONMENT_NAMES.includes(name as EnvironmentName) ? name : 'studio'
  let texture = made.get(known)
  if (!texture) {
    texture = new THREE.DataTexture(
      environmentPixels(known as EnvironmentName, WIDTH, HEIGHT),
      WIDTH,
      HEIGHT,
      THREE.RGBAFormat,
      THREE.FloatType,
      THREE.EquirectangularReflectionMapping,
      THREE.RepeatWrapping,
      THREE.ClampToEdgeWrapping,
      THREE.LinearFilter,
      THREE.LinearFilter,
      1,
      THREE.LinearSRGBColorSpace,
    )
    texture.name = known
    texture.needsUpdate = true
    made.set(known, texture)
  }
  return texture
}
