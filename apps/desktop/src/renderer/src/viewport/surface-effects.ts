/**
 * Effects worked out from what the view shows of the model's surfaces:
 * ambient occlusion for the realistic display and outlines for the cartoon.
 * The view itself is drawn straight to the canvas, with its own smoothing;
 * these are laid over it.
 */
import * as THREE from 'three'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

/** Layer of the model's surfaces, besides the one everything is on. */
export const SURFACE_LAYER = 1

/** `scene.userData` key: surfaces show the shadows that fall on them. */
export const SELF_SHADOWS = 'selfShadows'

/** Let a mesh cast shadows, and show them when the scene asks for it. */
export function asSurface<T extends THREE.Mesh>(mesh: T): T {
  mesh.layers.enable(SURFACE_LAYER)
  mesh.castShadow = true
  return showShadows(mesh)
}

/** Let a mesh show the shadows that fall on the model, when the scene asks for it. */
export function showShadows<T extends THREE.Mesh>(mesh: T): T {
  mesh.onBeforeRender = (_renderer, scene) => {
    mesh.receiveShadow = !!scene.userData[SELF_SHADOWS]
  }
  return mesh
}

type ViewCamera = THREE.OrthographicCamera | THREE.PerspectiveCamera

const QUAD = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

/** Laid over sRGB values, so the factor is encoded as they are. */
const OCCLUDE = /* glsl */ `
uniform sampler2D occlusion;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(vec3(pow(clamp(texture2D(occlusion, vUv).r, 0.0, 1.0), 1.0 / 2.2)), 1.0);
}`

const OUTLINE = /* glsl */ `
uniform highp sampler2D depths;
uniform sampler2D normals;
uniform vec2 texel;
uniform vec3 ink;
uniform float near;
uniform float far;
uniform bool lens;
uniform float pixel;
varying vec2 vUv;
float depthAt(vec2 step) {
  return texture2D(depths, vUv + step * texel).r;
}
vec3 normalAt(vec2 step) {
  return texture2D(normals, vUv + step * texel).xyz * 2.0 - 1.0;
}
/** How far the surface breaks off across this spot, in pixels: 0 on any plane. */
float breaks(float here, vec2 step, float unit) {
  return abs(depthAt(step) + depthAt(-step) - 2.0 * here) / unit;
}
void main() {
  float here = depthAt(vec2(0.0));
  float z = lens ? near * far / (far - (far - near) * here) : 0.0;
  // What the depth buffer changes by over the length a pixel covers.
  float unit = lens ? near * far * pixel / (z * (far - near)) : pixel / (far - near);
  float ends = 0.0;
  float bend = 0.0;
  vec3 facing = normalAt(vec2(0.0));
  for (int i = 0; i < 4; i++) {
    vec2 step = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(0.0, 1.0)
      : i == 2 ? vec2(0.7, 0.7) : vec2(0.7, -0.7);
    ends = max(ends, breaks(here, step * WIDTH, unit));
    // Neighbours that face alike lie on one surface, however curved.
    if (here < 1.0 && depthAt(step) < 1.0) bend = max(bend, 1.0 - dot(facing, normalAt(step)));
  }
  float line = max(smoothstep(9.0, 14.0, ends), smoothstep(0.1, 0.25, bend));
  gl_FragColor = vec4(ink, line);
  #include <colorspace_fragment>
}`

export class SurfaceEffects {
  /** What surfaces are drawn with to see where they are. Give it the view's clipping planes. */
  readonly material = new THREE.MeshNormalMaterial({
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
  })
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  })
  private readonly quad = new FullScreenQuad()
  private occlusion: GTAOPass | null = null
  private readonly occlude = new THREE.ShaderMaterial({
    vertexShader: QUAD,
    fragmentShader: OCCLUDE,
    uniforms: { occlusion: { value: null } },
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  })
  private readonly outline = new THREE.ShaderMaterial({
    vertexShader: QUAD,
    fragmentShader: OUTLINE,
    defines: { WIDTH: '1.0' },
    uniforms: {
      depths: { value: this.target.depthTexture },
      normals: { value: this.target.texture },
      texel: { value: new THREE.Vector2() },
      ink: { value: new THREE.Color(0x14181d) },
      near: { value: 0 },
      far: { value: 1 },
      lens: { value: false },
      pixel: { value: 1 },
    },
    depthTest: false,
    depthWrite: false,
    transparent: true,
  })
  /** The view's camera, clipped close around the model. */
  private readonly orthographic = new THREE.OrthographicCamera()
  private readonly lens = new THREE.PerspectiveCamera()

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {}

  /** Draw where the surfaces are and how they face. Returns the camera it was done with. */
  private measure(view: ViewCamera, bounds: THREE.Box3, ratio: number): ViewCamera {
    const size = this.renderer.getViewport(new THREE.Vector4())
    const [w, h] = [size.z, size.w].map((x) => Math.max(1, Math.round(x * ratio))) as [
      number,
      number,
    ]
    this.target.setSize(w, h)
    const camera = view instanceof THREE.PerspectiveCamera ? this.lens : this.orthographic
    camera.copy(view as never, false)
    camera.layers.set(SURFACE_LAYER)
    const sphere = bounds.getBoundingSphere(new THREE.Sphere())
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(view.quaternion)
    // Room for components on the move.
    const reach = Math.max(sphere.radius * 2, 1e-3)
    let depth = sphere.center.clone().sub(view.position).dot(ahead)
    if (camera === this.orthographic) {
      // The occlusion takes the way to the eye for the view direction, which
      // for a view without perspective is right from far away.
      camera.position.addScaledVector(ahead, depth - reach * 50)
      depth = reach * 50
    }
    camera.far = depth + reach
    camera.near = camera === this.lens ? Math.max(depth - reach, view.near) : depth - reach
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const { scene, renderer } = this
    const { overrideMaterial, background, environment } = scene
    const shadows = renderer.shadowMap.needsUpdate
    renderer.shadowMap.needsUpdate = false
    scene.overrideMaterial = this.material
    scene.background = scene.environment = null
    renderer.setRenderTarget(this.target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    Object.assign(scene, { overrideMaterial, background, environment })
    renderer.shadowMap.needsUpdate = shadows
    return camera
  }

  private lay(material: THREE.Material): void {
    const { autoClear } = this.renderer
    this.renderer.autoClear = false
    this.quad.material = material
    this.quad.render(this.renderer)
    this.renderer.autoClear = autoClear
  }

  /** Darken corners and gaps in the picture just drawn. `pixel` is its size in the model. */
  drawOcclusion(view: ViewCamera, bounds: THREE.Box3, pixel: number): void {
    const camera = this.measure(view, bounds, 1)
    const { width, height, texture, depthTexture } = this.target
    if (!this.occlusion) {
      this.occlusion = new GTAOPass(this.scene, camera, width, height)
      this.occlusion.output = -1 // Only worked out: laid over the picture here.
      // It reads and resizes this target even when it is given the textures,
      // so it gets ours in place of the one it made.
      const own = this.occlusion as GTAOPass & { normalRenderTarget: THREE.WebGLRenderTarget }
      own.normalRenderTarget.dispose()
      own.normalRenderTarget = this.target
      own.setGBuffer(depthTexture!, texture)
    }
    const pass = this.occlusion
    if (pass.width !== width || pass.height !== height) pass.setSize(width, height)
    pass.camera = camera
    const lens = camera === this.lens ? 1 : 0
    if (pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA !== lens) {
      pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = lens
      pass.gtaoMaterial.needsUpdate = true
    }
    // As far as a tenth of the model, but no more of the screen than can be sampled well.
    const size = bounds.getSize(new THREE.Vector3()).length()
    const radius = Math.max(Math.min(size * 0.1, pixel * 90), pixel * 4)
    pass.updateGtaoMaterial({ radius, thickness: radius, distanceFallOff: 1, scale: 1.1 })
    pass.updatePdMaterial({ radius: 6, depthPhi: radius * 0.4, normalPhi: 3, lumaPhi: 10 })
    pass.render(this.renderer, this.target, this.target, 0, false)
    this.renderer.setRenderTarget(null)
    this.occlude.uniforms.occlusion!.value = pass.gtaoMap
    this.lay(this.occlude)
  }

  /** Ink the ends and creases of the surfaces in the picture just drawn. */
  drawOutlines(view: ViewCamera, bounds: THREE.Box3, pixel: number): void {
    const ratio = this.renderer.getPixelRatio()
    const camera = this.measure(view, bounds, ratio)
    const u = this.outline.uniforms
    u.texel!.value.set(1 / this.target.width, 1 / this.target.height)
    u.near!.value = camera.near
    u.far!.value = camera.far
    u.lens!.value = camera === this.lens
    // At one unit from the eye of a lens; the shader multiplies by the depth.
    u.pixel!.value =
      camera === this.lens
        ? (2 * Math.tan(THREE.MathUtils.degToRad(this.lens.fov) / 2)) / this.target.height
        : pixel / ratio
    this.lay(this.outline)
  }

  dispose(): void {
    this.occlusion?.gtaoMaterial.dispose()
    this.occlusion?.dispose()
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.quad.dispose()
    for (const m of [this.material, this.occlude, this.outline]) m.dispose()
  }
}
