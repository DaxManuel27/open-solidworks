/** Placeholder until the scenes' environments land (D7): one plain studio for every name. */
import * as THREE from 'three'

/** An environment as an equirectangular image, linear, bottom row first. */
export function environmentTexture(name: string): THREE.DataTexture {
  const [width, height] = [128, 64]
  const data = new Float32Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const up = Math.sin(((y + 0.5) / height - 0.5) * Math.PI)
    for (let x = 0; x < width; x++) {
      const around = Math.cos((x / width) * Math.PI * 4)
      const light = up > 0.75 ? 2 : up > -0.1 && up < 0.6 && around > 0.75 ? 1.8 : 0.4
      data.set([light, light, light, 1], 4 * (y * width + x))
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  texture.name = name
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}
