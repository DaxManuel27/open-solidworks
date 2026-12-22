/** The light around the model, for reflections and soft light from all sides. */
import * as THREE from 'three'
import { STUDIO_PANELS } from './environment-pixels'

/** A photo studio drawn in code, +Y up, blurred for every roughness. Dispose of the target. */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const studio = new THREE.Scene()
  // Walls from a dim floor through a soft horizon to a light ceiling.
  const walls = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          float up = normalize(vDirection).y;
          float light = up < 0.0 ? mix(0.36, 0.28, smoothstep(0.0, 0.5, -up))
                                 : mix(0.36, 0.5, smoothstep(0.0, 0.8, up));
          gl_FragColor = vec4(vec3(light), 1.0);
        }`,
    }),
  )
  studio.add(walls)
  for (const { at, size, light } of STUDIO_PANELS) {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(...size),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(light, light, light),
        side: THREE.DoubleSide,
      }),
    )
    panel.position.set(...at)
    panel.lookAt(0, 0, 0)
    studio.add(panel)
  }
  const generator = new THREE.PMREMGenerator(renderer)
  const target = generator.fromScene(studio, 0.02)
  generator.dispose()
  studio.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    o.geometry.dispose()
    ;(o.material as THREE.Material).dispose()
  })
  return target
}
