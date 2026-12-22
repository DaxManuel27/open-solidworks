/** The light around the model, for reflections and soft light from all sides. */
import * as THREE from 'three'

/** Bright panels: where they stand, facing the model, their width and height, and brightness. */
const PANELS: { at: [number, number, number]; size: [number, number]; light: number }[] = [
  // Overhead softbox.
  { at: [0, 8, 1], size: [7, 5], light: 1.9 },
  // Tall strips left and right, so round parts get a clean highlight.
  { at: [-8, 2.5, 4], size: [2.5, 8], light: 2.6 },
  { at: [8, 2, 3], size: [3.5, 7], light: 1.8 },
  // Two at the back for rims, one low in front.
  { at: [-5, 3, -8], size: [3, 6], light: 1.8 },
  { at: [6, 4, -7], size: [3, 5], light: 1.8 },
  { at: [1, -1, 9], size: [7, 2], light: 0.9 },
]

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
  for (const { at, size, light } of PANELS) {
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
