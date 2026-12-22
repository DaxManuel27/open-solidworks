/** What a scene puts around the model: its background and its floor. */
import * as THREE from 'three'
import type { SceneBackground } from '../../../shared/tools.gen'
import type { DisplayScene } from '../protocol'
import { environmentTexture } from './environments'
import type { TextureStore } from './textures'
import { CAP_LAYER, SURFACE_LAYER } from './surface-effects'

type ViewCamera = THREE.OrthographicCamera | THREE.PerspectiveCamera

/** What a view without perspective shows of an environment, as a tangent. */
const FLAT_VIEW = Math.tan(Math.PI / 8)

const BACKGROUND_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`
const BACKGROUND_FRAGMENT = /* glsl */ `
#include <common>
varying vec2 vAt;
uniform vec3 top;
uniform vec3 bottom;
uniform sampler2D image;
uniform vec2 spread;
uniform mat3 toEnvironment;
uniform float brightness;
void main() {
#if KIND == 0
  // Mixed as they look, not as light adds up.
  gl_FragColor = vec4(mix(bottom, top, vAt.y * 0.5 + 0.5), 1.0);
#elif KIND == 1
  // The whole view covered, without stretching.
  gl_FragColor = sRGBTransferOETF(vec4(texture2D(image, vAt * spread * 0.5 + 0.5).rgb, 1.0));
#else
  vec3 d = normalize(toEnvironment * vec3(vAt * spread, -1.0));
  vec2 at = vec2(atan(d.z, d.x) * RECIPROCAL_PI2 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5);
  gl_FragColor = vec4(textureLod(image, at, 0.0).rgb * brightness, 1.0);
  #include <tonemapping_fragment>
  gl_FragColor = sRGBTransferOETF(gl_FragColor);
#endif
#ifdef LINEAR_OUTPUT
  gl_FragColor = sRGBTransferEOTF(gl_FragColor);
#endif
}`

/** Fills the view behind everything. */
export class Background {
  readonly object: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private background: SceneBackground = { type: 'none' }
  private image: THREE.Texture | null = null

  constructor(private readonly textures: TextureStore) {
    const geometry = new THREE.BufferGeometry()
    // One triangle over the whole view.
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    const material = new THREE.ShaderMaterial({
      vertexShader: BACKGROUND_VERTEX,
      fragmentShader: BACKGROUND_FRAGMENT,
      defines: { KIND: 0 },
      uniforms: {
        top: { value: new THREE.Vector3() },
        bottom: { value: new THREE.Vector3() },
        image: { value: null },
        spread: { value: new THREE.Vector2(1, 1) },
        toEnvironment: { value: new THREE.Matrix3() },
        brightness: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    })
    this.object = new THREE.Mesh(geometry, material)
    this.object.frustumCulled = false
    this.object.renderOrder = -1000
    this.object.raycast = () => {}
    // Glass draws what is behind it to a texture first, which wants linear values.
    this.object.onBeforeRender = (renderer) => {
      const linear = renderer.getRenderTarget() !== null
      material.colorWrite = linear || !this.covered
      if ('LINEAR_OUTPUT' in material.defines === linear) return
      if (linear) material.defines.LINEAR_OUTPUT = ''
      else delete material.defines.LINEAR_OUTPUT
      material.needsUpdate = true
    }
  }

  set(scene: DisplayScene | null): void {
    const { material } = this.object
    const u = material.uniforms
    const background = scene?.background ?? { type: 'none' }
    const before = this.image
    this.background = background
    this.object.visible = background.type !== 'none'
    this.image =
      background.type === 'image' ? this.textures.use(background.image, 'color', true) : null
    if (before) this.textures.release(before)
    if (background.type === 'color') {
      u.top!.value.set(...background.color)
      u.bottom!.value.set(...background.color)
    } else if (background.type === 'gradient') {
      u.top!.value.set(...background.top)
      u.bottom!.value.set(...background.bottom)
    }
    u.image!.value =
      background.type === 'environment' ? environmentTexture(scene!.environment) : this.image
    u.brightness!.value = scene?.environment_intensity ?? 1
    u.toEnvironment!.value.setFromMatrix4(
      new THREE.Matrix4().makeRotationY(-(scene?.environment_rotation ?? 0)),
    )
    this.turn = u.toEnvironment!.value.clone()
    const kind = background.type === 'image' ? 1 : background.type === 'environment' ? 2 : 0
    if (material.defines.KIND !== kind) {
      material.defines.KIND = kind
      material.needsUpdate = true
    }
  }

  private turn = new THREE.Matrix3()
  /** Something is drawn over it already: only what is seen through glass still takes it. */
  covered = false

  /** Fit it to a view, before drawing that. */
  look(camera: ViewCamera): void {
    if (!this.object.visible) return
    const u = this.object.material.uniforms
    const lens = camera instanceof THREE.PerspectiveCamera
    const aspect = lens
      ? camera.aspect
      : (camera.right - camera.left) / (camera.top - camera.bottom)
    if (this.background.type === 'image') {
      const { width, height } = (this.image?.image ?? { width: 1, height: 1 }) as ImageBitmap
      const wide = aspect / (width / height)
      u.spread!.value.set(Math.min(1, wide), Math.min(1, 1 / wide))
    } else {
      const tall = lens ? Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : FLAT_VIEW
      u.spread!.value.set(tall * aspect, tall)
      u.toEnvironment!.value.copy(this.turn).multiply(
        new THREE.Matrix3().setFromMatrix4(camera.matrixWorld),
      )
    }
  }

  dispose(): void {
    if (this.image) this.textures.release(this.image)
    this.object.geometry.dispose()
    this.object.material.dispose()
  }
}

const MIRROR_VERTEX = /* glsl */ `
varying vec4 vClip;
varying vec2 vFloor;
void main() {
  vFloor = position.xy * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vClip = gl_Position;
}`
const MIRROR_FRAGMENT = /* glsl */ `
uniform sampler2D image;
uniform float strength;
varying vec4 vClip;
varying vec2 vFloor;
void main() {
  vec2 at = vClip.xy / vClip.w * 0.5 + 0.5;
  // The picture was taken from under the floor, so its left is our right.
  vec4 seen = texture2D(image, vec2(1.0 - at.x, at.y));
  gl_FragColor = vec4(seen.rgb / max(seen.a, 1e-4), seen.a * strength * (1.0 - smoothstep(0.6, 1.0, length(vFloor))));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

/** How much of the light a shadow on the floor takes away. */
const SHADE = 0.42
/** Half the floor's width, in model sizes. */
const FLOOR = 15

/** Height of a scene's floor under a model. */
export const floorHeight = (scene: DisplayScene, bounds: THREE.Box3): number =>
  bounds.min.y - scene.floor_offset

/** A floor that shows only what falls on it: shadows and reflections. From below it is not there. */
export class Floor {
  readonly object = new THREE.Group()
  private readonly geometry = new THREE.PlaneGeometry(1, 1)
  private readonly shade = new THREE.Mesh(
    this.geometry,
    new THREE.ShadowMaterial({ opacity: SHADE, depthWrite: false }),
  )
  private readonly mirror = new THREE.Mesh(
    this.geometry,
    new THREE.ShaderMaterial({
      vertexShader: MIRROR_VERTEX,
      fragmentShader: MIRROR_FRAGMENT,
      uniforms: { image: { value: null }, strength: { value: 0 } },
      transparent: true,
      depthWrite: false,
    }),
  )
  private target: THREE.WebGLRenderTarget | null = null
  private scene: DisplayScene | null = null
  /** Where it stands, and where it is drawn at the moment. */
  private base = 0
  private height = 0

  constructor() {
    for (const [i, mesh] of [this.mirror, this.shade].entries()) {
      // Behind see-through faces and just under what stands on it.
      mesh.renderOrder = -1 + i * 0.1
      mesh.raycast = () => {}
      Object.assign(mesh.material, {
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      })
      this.object.add(mesh)
    }
    this.object.rotation.x = -Math.PI / 2
  }

  get shadows(): boolean {
    return this.shade.visible && this.object.visible
  }
  get reflects(): boolean {
    return this.mirror.visible && this.object.visible
  }

  set(scene: DisplayScene | null, bounds: THREE.Box3): void {
    this.scene = scene
    this.object.visible = !!scene?.floor
    if (!scene) return
    this.shade.visible = scene.floor_shadows
    this.mirror.visible = scene.floor_reflectivity > 0
    this.mirror.material.uniforms.strength!.value = scene.floor_reflectivity
    const sphere = bounds.getBoundingSphere(new THREE.Sphere())
    this.base = this.height = floorHeight(scene, bounds)
    this.object.position.set(sphere.center.x, this.height, sphere.center.z)
    this.object.scale.setScalar(Math.max(sphere.radius, 1e-3) * 2 * FLOOR)
    if (!this.reflects) {
      this.target?.dispose()
      this.target = null
    }
  }

  /** Draw it higher than it stands, for a part of the model drawn from as much higher. */
  lift(by: number): void {
    this.object.position.y = this.height = this.base + by
  }

  /** Show or leave out what falls on the floor in the next picture. */
  effects(on: boolean): void {
    this.shade.receiveShadow = on
    this.mirror.material.uniforms.strength!.value = on ? (this.scene?.floor_reflectivity ?? 0) : 0
  }

  /** Take the picture that the floor reflects in a view. */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Scene, view: ViewCamera): void {
    const size = renderer.getViewport(new THREE.Vector4())
    const ratio = renderer.getPixelRatio()
    const [w, h] = [Math.ceil(size.z * ratio), Math.ceil(size.w * ratio)]
    this.target ??= new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 4,
      stencilBuffer: true, // Caps are counted there.
    })
    // It is stretched over the view, so viewports that differ by a pixel can share it.
    const { width, height } = this.target
    if (w > width || h > height || w < width * 0.8 || h < height * 0.8) this.target.setSize(w, h)
    this.mirror.material.uniforms.image!.value = this.target.texture

    // The view from its mirror image under the floor. Turned left for right as
    // well, it is a proper rotation, so faces keep facing the way they do.
    const camera = view.clone()
    camera.layers.set(SURFACE_LAYER)
    camera.layers.enable(CAP_LAYER)
    camera.position.y = 2 * this.height - camera.position.y
    const m = view.matrixWorld.elements
    camera.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-m[0]!, m[1], -m[2]!),
        new THREE.Vector3(m[4], -m[5]!, m[6]),
        new THREE.Vector3(m[8], -m[9]!, m[10]),
      ),
    )
    camera.updateMatrixWorld()
    renderer.setRenderTarget(this.target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
  }

  dispose(): void {
    this.target?.dispose()
    this.geometry.dispose()
    this.shade.material.dispose()
    this.mirror.material.dispose()
  }
}
