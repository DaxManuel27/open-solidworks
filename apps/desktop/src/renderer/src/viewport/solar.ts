/**
 * The viewport under the sun alone, for solar access studies: one light with
 * shadows and a dim sky. Nothing in the document changes; `end` puts the
 * viewport's own lights back.
 */
import * as THREE from 'three'
import type { Vec3 } from '../protocol'
import type { Engine } from './engine'

const SKY = 0.35
const NIGHT = 0.12
const SHADOW_MAP = 2048

export class SolarView {
  private readonly sun = new THREE.DirectionalLight(0xfff4e0, 3)
  private readonly ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.35 }),
  )
  private readonly put = new THREE.Group()

  constructor(private readonly engine: Engine) {
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
    this.sun.shadow.bias = -1e-4
    this.ground.receiveShadow = true
    this.ground.raycast = () => {}
    this.put.add(this.sun, this.sun.target, this.ground)
    engine.scene.add(this.put)
    this.shine(null)
  }

  /** Shine from `direction` (toward the sun), or not at all while it is down. */
  shine(direction: Vec3 | null): void {
    const { stage } = this.engine
    const { center: centre, radius } = stage.bounds.getBoundingSphere(new THREE.Sphere())
    this.ground.position.set(centre.x, stage.bounds.min.y - radius * 1e-3, centre.z)
    this.ground.scale.setScalar(radius * 12)
    this.sun.visible = this.ground.visible = !!direction
    stage.setSolar(direction ? SKY : NIGHT)
    if (direction) {
      const toward = new THREE.Vector3(...direction).normalize()
      this.sun.position.copy(centre).addScaledVector(toward, radius * 3)
      this.sun.target.position.copy(centre)
      // Redder and weaker near the horizon.
      const high = Math.min(1, Math.max(0, toward.y / 0.35))
      this.sun.color.setRGB(1, 0.72 + 0.24 * high, 0.45 + 0.43 * high)
      this.sun.intensity = 1.2 + 1.8 * high
      const c = this.sun.shadow.camera
      c.left = c.bottom = -radius * 1.02
      c.right = c.top = radius * 1.02
      c.near = radius
      c.far = radius * 14
      c.updateProjectionMatrix()
      this.sun.shadow.normalBias = (radius * 3) / SHADOW_MAP
    }
    this.engine.requestRender()
  }

  end(): void {
    this.engine.scene.remove(this.put)
    this.engine.stage.setSolar(null)
    this.sun.dispose()
    this.ground.geometry.dispose()
    ;(this.ground.material as THREE.Material).dispose()
    this.engine.requestRender()
  }
}
