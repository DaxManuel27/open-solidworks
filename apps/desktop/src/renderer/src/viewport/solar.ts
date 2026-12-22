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

const lit = (o: THREE.Object3D): o is THREE.Mesh =>
  o instanceof THREE.Mesh &&
  [o.material as THREE.Material | THREE.Material[]]
    .flat()
    .some((m) => m instanceof THREE.MeshStandardMaterial)

export class SolarView {
  private readonly sun = new THREE.DirectionalLight(0xfff4e0, 3)
  private readonly ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.35 }),
  )
  private readonly put = new THREE.Group()
  private readonly before: { intensity: number; shadows: boolean; type: THREE.ShadowMapType }
  private readonly hidden = new Set<THREE.Object3D>()
  private readonly shaded = new Map<THREE.Object3D, [cast: boolean, receive: boolean]>()

  constructor(private readonly engine: Engine) {
    const { scene, renderer } = engine
    this.before = {
      intensity: scene.environmentIntensity,
      shadows: renderer.shadowMap.enabled,
      type: renderer.shadowMap.type,
    }
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
    this.ground.receiveShadow = true
    this.ground.raycast = () => {}
    this.put.add(this.sun, this.sun.target, this.ground)
    scene.add(this.put)
  }

  /** Shine from `direction` (toward the sun), or not at all while it is down. */
  shine(direction: Vec3 | null): void {
    const { scene } = this.engine
    const box = new THREE.Box3()
    scene.traverse((o) => {
      if (o === this.sun || o === this.ground) return
      if (o instanceof THREE.Light && o.visible) {
        o.visible = false
        this.hidden.add(o)
      }
      if (!lit(o)) return
      if (!this.shaded.has(o)) this.shaded.set(o, [o.castShadow, o.receiveShadow])
      o.castShadow = o.userData.decal === undefined
      o.receiveShadow = true
      box.expandByObject(o)
    })
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 1, 1))
    const centre = box.getCenter(new THREE.Vector3())
    const radius = box.getSize(new THREE.Vector3()).length() / 2
    this.ground.position.set(centre.x, box.min.y - radius * 1e-3, centre.z)
    this.ground.scale.setScalar(radius * 12)
    this.sun.visible = this.ground.visible = !!direction
    scene.environmentIntensity = direction ? SKY : NIGHT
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
      this.sun.shadow.bias = -1e-4
    }
    this.engine.renderer.shadowMap.needsUpdate = true
    this.engine.requestRender()
  }

  end(): void {
    const { scene, renderer } = this.engine
    scene.remove(this.put)
    scene.environmentIntensity = this.before.intensity
    renderer.shadowMap.enabled = this.before.shadows
    renderer.shadowMap.type = this.before.type
    renderer.shadowMap.needsUpdate = true
    for (const o of this.hidden) o.visible = true
    for (const [o, [cast, receive]] of this.shaded) {
      o.castShadow = cast
      o.receiveShadow = receive
    }
    this.sun.dispose()
    this.ground.geometry.dispose()
    ;(this.ground.material as THREE.Material).dispose()
    this.engine.requestRender()
  }
}
