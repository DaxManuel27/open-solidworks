/** The document's lights as three.js lights, for the viewport and for renders. */
import * as THREE from 'three'
import type { DisplayLight } from '../protocol'
import { vec } from './orientation'

/**
 * three.js intensity of a light with intensity 1. Lamps don't get weaker with
 * distance, so a light is as bright on a watch part as on a ship.
 */
export const LIGHT_UNIT = 1.6

const SHADOW_MAP = 2048
/** How far below a low sun its shadow is followed, in model sizes. */
const LONG_SHADOW = 12

/**
 * A light placed around the model's box, or null for a sun that is down. Its
 * shadow reaches from the model to `floor`, a height. Add `light.target` to
 * the scene too, where it has one.
 */
export function sceneLight(
  light: DisplayLight,
  bounds: THREE.Box3,
  floor = bounds.min.y,
): THREE.Light | null {
  const color = new THREE.Color().setRGB(...light.color, THREE.SRGBColorSpace)
  const intensity = light.intensity * LIGHT_UNIT
  if (light.type === 'ambient') return new THREE.AmbientLight(color, intensity)

  const sphere = bounds.getBoundingSphere(new THREE.Sphere())
  const { center } = sphere
  // Components are dragged a little outside the box.
  const radius = Math.max(sphere.radius, 1e-3) * 1.25
  const shadow = (l: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight, wide: number) => {
    l.castShadow = light.shadows
    l.shadow.mapSize.setScalar(l instanceof THREE.PointLight ? SHADOW_MAP / 2 : SHADOW_MAP)
    // Faces are drawn from both sides, so they would shade themselves without this.
    l.shadow.normalBias = (2.5 * wide) / l.shadow.mapSize.x
    l.shadow.bias = -0.0004
    l.shadow.radius = 2.5
  }

  if (light.type === 'directional' || light.type === 'sun') {
    if (!light.direction) return null
    const toward = vec(light.direction).normalize()
    const l = new THREE.DirectionalLight(color, intensity)
    l.position.copy(center).addScaledVector(toward, radius * 2)
    l.target.position.copy(center)
    shadow(l, 2 * radius)
    const { camera } = l.shadow
    camera.left = camera.bottom = -radius
    camera.right = camera.top = radius
    camera.near = radius * 0.5
    const down = Math.max(bounds.max.y - floor, 0) / Math.max(toward.y, 1e-3)
    camera.far = radius * 3.5 + Math.min(down, radius * LONG_SHADOW)
    return l
  }

  const position = vec(light.position)
  const distance = position.distanceTo(center)
  const near = Math.max(distance - radius, radius * 0.02)
  const far = distance + radius * LONG_SHADOW
  if (light.type === 'point') {
    const l = new THREE.PointLight(color, intensity, 0, 0)
    l.position.copy(position)
    shadow(l, 2 * distance)
    l.shadow.camera.near = near
    l.shadow.camera.far = far
    return l
  }
  // three.js has no cone of exactly 90 degrees to either side.
  const angle = Math.min(light.angle, 1.5)
  const l = new THREE.SpotLight(color, intensity, 0, angle, light.penumbra ?? 0, 0)
  l.position.copy(position)
  l.target.position.copy(vec(light.target))
  shadow(l, 2 * distance * Math.min(Math.tan(angle), 3))
  l.shadow.camera.near = near
  l.shadow.camera.far = far
  return l
}
