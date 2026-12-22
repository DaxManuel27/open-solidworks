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
/** Layer of the caps over what a section cuts, which need the stencil buffer. */
export const CAP_LAYER = 2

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

/** One of the parts a picture is drawn in, one over the other. */
export interface Part {
  first: boolean
  /** How much higher than the first part's the camera is. */
  lift: number
  /** Has the caps show which way they face while something draws them; null without caps. */
  caps: ((draw: () => void) => void) | null
}

/**
 * Draws a picture in the parts a model break divides it into. For each it sets
 * the clipping up and moves the camera, then calls `draw`.
 */
export type InParts = (camera: ViewCamera, draw: (part: Part) => void) => void

/** A picture in one piece. */
export const undivided: InParts = (_, draw) => draw({ first: true, lift: 0, caps: null })

/** What the effects read, for viewports of one size. */
interface Buffers {
  target: THREE.WebGLRenderTarget
  occlusion: GTAOPass | null
  used: boolean
}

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

function freeBuffers({ target, occlusion }: Buffers): void {
  occlusion?.gtaoMaterial.dispose()
  occlusion?.dispose()
  target.depthTexture?.dispose()
  target.dispose()
}

export class SurfaceEffects {
  /** What surfaces are drawn with to see where they are. Give it the view's clipping planes. */
  readonly material = new THREE.MeshNormalMaterial({
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
  })
  /** By size: viewports side by side can differ by a pixel. */
  private readonly buffers = new Map<string, Buffers>()
  private readonly quad = new FullScreenQuad()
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
      depths: { value: null },
      normals: { value: null },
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

  /** A frame begins: free what no viewport has used since the last call. */
  tidy(): void {
    for (const [size, b] of this.buffers) {
      if (b.used) b.used = false
      else {
        freeBuffers(b)
        this.buffers.delete(size)
      }
    }
  }

  private buffersFor(width: number, height: number): Buffers {
    const size = `${width} ${height}`
    let b = this.buffers.get(size)
    if (!b) {
      const target = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        type: THREE.HalfFloatType,
        stencilBuffer: true,
        depthTexture: new THREE.DepthTexture(
          width,
          height,
          THREE.UnsignedInt248Type,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          THREE.DepthStencilFormat,
        ),
      })
      this.buffers.set(size, (b = { target, occlusion: null, used: true }))
    }
    b.used = true
    return b
  }

  /** Draw where the surfaces are and how they face, and with which camera that was. */
  private measure(
    view: ViewCamera,
    bounds: THREE.Box3,
    ratio: number,
    inParts: InParts,
  ): { camera: ViewCamera; buffers: Buffers } {
    const size = this.renderer.getViewport(new THREE.Vector4())
    const [w, h] = [size.z, size.w].map((x) => Math.max(1, Math.round(x * ratio))) as [
      number,
      number,
    ]
    const buffers = this.buffersFor(w, h)
    const camera = view instanceof THREE.PerspectiveCamera ? this.lens : this.orthographic
    camera.copy(view as never, false)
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
    const { autoClear } = renderer
    const shadows = renderer.shadowMap.needsUpdate
    renderer.shadowMap.needsUpdate = false
    scene.background = scene.environment = null
    renderer.setRenderTarget(buffers.target)
    inParts(camera, ({ first, caps }) => {
      renderer.autoClear = first
      if (caps) {
        scene.overrideMaterial = null
        camera.layers.set(CAP_LAYER)
        caps(() => renderer.render(scene, camera))
        renderer.autoClear = false
      }
      scene.overrideMaterial = this.material
      camera.layers.set(SURFACE_LAYER)
      renderer.render(scene, camera)
    })
    renderer.autoClear = autoClear
    renderer.setRenderTarget(null)
    Object.assign(scene, { overrideMaterial, background, environment })
    renderer.shadowMap.needsUpdate = shadows
    return { camera, buffers }
  }

  private lay(material: THREE.Material): void {
    const { autoClear } = this.renderer
    this.renderer.autoClear = false
    this.quad.material = material
    this.quad.render(this.renderer)
    this.renderer.autoClear = autoClear
  }

  /** Darken corners and gaps in the picture just drawn. `pixel` is its size in the model. */
  drawOcclusion(view: ViewCamera, bounds: THREE.Box3, pixel: number, inParts: InParts): void {
    const { camera, buffers } = this.measure(view, bounds, 1, inParts)
    const { target } = buffers
    if (!buffers.occlusion) {
      buffers.occlusion = new GTAOPass(this.scene, camera, target.width, target.height)
      buffers.occlusion.output = -1 // Only worked out: laid over the picture here.
      // It reads and resizes this target even when it is given the textures,
      // so it gets ours in place of the one it made.
      const own = buffers.occlusion as GTAOPass & { normalRenderTarget: THREE.WebGLRenderTarget }
      own.normalRenderTarget.dispose()
      own.normalRenderTarget = target
      own.setGBuffer(target.depthTexture!, target.texture)
    }
    const pass = buffers.occlusion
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
    pass.render(this.renderer, target, target, 0, false)
    this.renderer.setRenderTarget(null)
    this.occlude.uniforms.occlusion!.value = pass.gtaoMap
    this.lay(this.occlude)
  }

  /** Ink the ends and creases of the surfaces in the picture just drawn. */
  drawOutlines(view: ViewCamera, bounds: THREE.Box3, pixel: number, inParts: InParts): void {
    const ratio = this.renderer.getPixelRatio()
    const { camera, buffers } = this.measure(view, bounds, ratio, inParts)
    const { target } = buffers
    const u = this.outline.uniforms
    u.depths!.value = target.depthTexture
    u.normals!.value = target.texture
    u.texel!.value.set(1 / target.width, 1 / target.height)
    u.near!.value = camera.near
    u.far!.value = camera.far
    u.lens!.value = camera === this.lens
    // At one unit from the eye of a lens; the shader multiplies by the depth.
    u.pixel!.value =
      camera === this.lens
        ? (2 * Math.tan(THREE.MathUtils.degToRad(this.lens.fov) / 2)) / target.height
        : pixel / ratio
    this.lay(this.outline)
  }

  dispose(): void {
    for (const b of this.buffers.values()) freeBuffers(b)
    this.buffers.clear()
    this.quad.dispose()
    for (const m of [this.material, this.occlude, this.outline]) m.dispose()
  }
}
