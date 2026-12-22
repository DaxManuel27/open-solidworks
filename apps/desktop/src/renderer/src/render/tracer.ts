/**
 * Path traces a job, a tile at a time, on a canvas the size of the picture.
 * `three-gpu-pathtracer` adds up the samples; the pass here gives them the
 * tone mapping of realistic display, what is behind the model, and less noise.
 */
import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { WebGLPathTracer } from 'three-gpu-pathtracer'
import { sizeProblem } from '../../../shared/render'
import type { RenderJob } from './job'
import { type Backdrop, type RenderScene, buildScene } from './scene'
import { withShadowSwitches } from './shadow-switches'

export type RenderState = 'preparing' | 'rendering' | 'done' | 'stopped' | 'failed'

export interface Progress {
  state: RenderState
  /** Finished, of the job's `samples`. */
  samples: number
  /** Seconds of tracing, without the start-up before the first tile. */
  seconds: number
  triangles: number
  error?: string
}

/** Tiles should keep the GPU busy about this long, ms, so other windows stay smooth. */
const TILE_MS = { least: 12, most: 80 }
const PAINT_MS = 250
/** The largest texture layer; bigger images are scaled down. */
const MAX_TEXTURE = 2048

/** What the tracer keeps to itself; the version is pinned for it. */
interface Inner {
  _pathTracer: {
    setSize(w: number, h: number): void
    alpha: boolean
    _primaryTarget: THREE.WebGLRenderTarget
    _blendTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
    material: THREE.ShaderMaterial & { textures: THREE.Texture }
  }
}

const DEVELOP = /* glsl */ `
uniform sampler2D map;
uniform vec3 top;
uniform vec3 bottom;
uniform sampler2D picture;
uniform vec2 pictureScale;
uniform vec2 spread;
uniform mat3 turn;
uniform float brightness;
/** 0: nothing, 1: gradient, 2: picture, 3: surroundings. */
uniform int behind;
/** Difference in brightness that counts as an edge; 0 leaves the noise. */
uniform float smoothing;
varying vec2 vUv;

vec3 encode(vec3 c) { return sRGBTransferOETF(vec4(c, 1.0)).rgb; }
vec3 decode(vec3 c) { return sRGBTransferEOTF(vec4(c, 1.0)).rgb; }

/** A pixel as it will be shown, with straight alpha. */
vec4 developed(ivec2 at) {
  vec4 c = texelFetch(map, clamp(at, ivec2(0), textureSize(map, 0) - 1), 0);
  #ifdef TONE_MAPPING
    c.rgb = toneMapping(c.rgb);
  #endif
  return vec4(encode(clamp(c.rgb, 0.0, 1.0)), clamp(c.a, 0.0, 1.0));
}

/** The surroundings as the viewport shows them without perspective, linear. */
vec3 surroundings() {
  vec3 d = normalize(turn * vec3((vUv * 2.0 - 1.0) * spread, -1.0));
  vec2 at = vec2(atan(d.z, d.x) / 6.283185307 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.141592654 + 0.5);
  vec3 c = textureLod(picture, at, 0.0).rgb * brightness;
  #ifdef TONE_MAPPING
    c = toneMapping(c);
  #endif
  return clamp(c, 0.0, 1.0);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 c = developed(at);
  if (smoothing > 0.0) {
    vec4 sum = vec4(0.0);
    float weights = 0.0;
    vec3 own = c.rgb * c.a;
    for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) {
      vec4 d = developed(at + ivec2(x, y));
      d.rgb *= d.a;
      vec3 off = d.rgb - own;
      float edge = (dot(off, off) + (d.a - c.a) * (d.a - c.a)) / (smoothing * smoothing);
      float w = exp(-0.5 * (float(x * x + y * y) / 5.0 + edge));
      sum += d * w;
      weights += w;
    }
    c = sum / weights;
    if (c.a > 0.0) c.rgb /= c.a;
  }
  if (behind > 0) {
    // Mixed as they look, not as light adds up.
    vec3 back = decode(mix(encode(bottom), encode(top), vUv.y));
    if (behind == 2) back = decode(texture2D(picture, (vUv - 0.5) * pictureScale + 0.5).rgb);
    if (behind == 3) back = surroundings();
    c = vec4(encode(mix(back, decode(c.rgb), c.a)), 1.0);
  }
  gl_FragColor = c;
}
`

const pause = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class Tracer {
  readonly canvas = document.createElement('canvas')
  private readonly renderer: THREE.WebGLRenderer
  private readonly tracer: WebGLPathTracer
  private readonly inner: Inner['_pathTracer']
  private readonly develop: FullScreenQuad
  private readonly material: THREE.ShaderMaterial
  private readonly none = new THREE.Texture()
  private built: RenderScene | null = null
  /** Each run has its own; an older one gives way. */
  private run = 0
  private ending: 'stopped' | null = null
  private smooth = true
  private gone = false
  progress: Progress = { state: 'preparing', samples: 0, seconds: 0, triangles: 0 }

  constructor(private readonly onProgress: (p: Progress) => void) {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(1)
    // As the viewport's realistic display: colours stay, bright lights roll off.
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.canvas.addEventListener('webglcontextlost', () => {
      this.gone = true
      this.run++
      this.report({ state: 'failed', error: 'The graphics card gave up. Try a smaller picture.' })
    })
    const t = new WebGLPathTracer(this.renderer)
    // Samples only: size, picture and pace are up to this class.
    t.synchronizeRenderSize = false
    t.renderToCanvas = false
    t.rasterizeScene = false
    t.renderDelay = 0
    t.minSamples = 0
    t.fadeDuration = 0
    this.tracer = t
    this.inner = (t as unknown as Inner)._pathTracer
    this.inner.material.textures.type = THREE.HalfFloatType
    this.inner.material.textures.dispose()
    this.inner.material.fragmentShader = withShadowSwitches(this.inner.material.fragmentShader)
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: {
        map: { value: null },
        top: { value: new THREE.Color() },
        bottom: { value: new THREE.Color() },
        picture: { value: this.none },
        pictureScale: { value: new THREE.Vector2(1, 1) },
        spread: { value: new THREE.Vector2(1, 1) },
        turn: { value: new THREE.Matrix3() },
        brightness: { value: 1 },
        behind: { value: 0 },
        smoothing: { value: 0 },
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: DEVELOP,
    })
    this.develop = new FullScreenQuad(this.material)
  }

  private report(p: Partial<Progress>): void {
    this.progress = { ...this.progress, ...p }
    this.onProgress(this.progress)
  }

  /** The graphics card has given up on it for good: the next job needs a new one. */
  get lost(): boolean {
    return this.gone
  }

  get denoise(): boolean {
    return this.smooth
  }

  /** Smooth the finished picture, or show it as it came out. */
  set denoise(on: boolean) {
    this.smooth = on
    if (this.progress.samples > 0) this.paint()
  }

  /** End now, keeping the samples so far. */
  stop(): void {
    this.ending = 'stopped'
  }

  async start(job: RenderJob): Promise<void> {
    const run = ++this.run
    this.ending = null
    this.smooth = job.settings.denoise
    this.report({ state: 'preparing', samples: 0, seconds: 0, triangles: 0, error: undefined })
    try {
      await this.trace(job, run)
    } catch (e) {
      if (run === this.run) this.report({ state: 'failed', error: (e as Error).message })
    }
  }

  private async trace(job: RenderJob, run: number): Promise<void> {
    const { width, height, samples, time_limit, bounces } = job.settings
    const problem = sizeProblem(width, height)
    if (problem) throw new Error(problem)
    const largest = this.renderer.capabilities.maxTextureSize
    if (width > largest || height > largest)
      throw new Error(`This graphics card renders at most ${largest} × ${largest} pixels`)
    this.renderer.setSize(width, height, false)
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
      throw new Error('The picture is too large for this graphics card')
    // Let the window say what it is doing: building takes a while on large models.
    await pause(30)
    const built = await buildScene(job, this.renderer)
    if (run !== this.run) return built.dispose()
    this.built?.dispose()
    this.built = built
    this.setBackdrop(built.backdrop, width / height)
    this.report({ triangles: built.triangles })
    await pause(30)
    const t = this.tracer
    t.bounces = bounces
    t.transmissiveBounces = Math.max(10, bounces)
    t.filterGlossyFactor = 0.5
    const side = Math.min(MAX_TEXTURE, 2 ** Math.ceil(Math.log2(built.textureSize)))
    t.textureSize.set(side, side)
    this.inner.setSize(width, height)
    // Clear behind the model, which takes adding up samples another way.
    this.inner.alpha = built.scene.background === null
    t.setScene(built.scene, built.camera)
    t.tiles.set(Math.ceil(width / 256), Math.ceil(height / 256))

    const started = () => this.progress.state === 'rendering'
    let from = 0
    let painted = 0
    let sampleFrom = 0
    let whole = 0
    for (;;) {
      if (run !== this.run) return
      const before = t.samples
      t.renderSample()
      if (t.samples === before) {
        // Still compiling its shaders.
        if (this.ending) return this.report({ state: 'stopped' })
        await pause(20)
        continue
      }
      const first = !started()
      if (first) this.report({ state: 'rendering' })
      await this.finished(gl)
      if (run !== this.run) return
      // The first tile can wait long for the driver to build the shaders; that isn't tracing.
      if (first) from = sampleFrom = performance.now()
      const now = performance.now()
      const seconds = (now - from) / 1000
      const done = Math.floor(t.samples + 1e-6)
      if (done > whole) {
        const tiles = t.tiles.x * t.tiles.y
        const each = (now - sampleFrom) / tiles / (done - whole)
        if (each < TILE_MS.least && tiles > 1)
          t.tiles.set(Math.ceil(t.tiles.x / 2), Math.ceil(t.tiles.y / 2))
        else if (each > TILE_MS.most && Math.max(width, height) / t.tiles.x > 32)
          t.tiles.set(t.tiles.x * 2, t.tiles.y * 2)
        whole = done
        sampleFrom = now
      }
      const over = time_limit > 0 && seconds >= time_limit && whole > 0
      if (whole >= samples || over || this.ending) {
        this.progress = { ...this.progress, state: this.ending ?? 'done', samples: whole, seconds }
        this.paint()
        return this.report({})
      }
      if (now - painted > PAINT_MS) {
        painted = now
        this.progress = { ...this.progress, samples: whole, seconds }
        this.paint()
        this.report({})
      }
    }
  }

  /** Once the GPU has caught up. */
  private async finished(gl: WebGL2RenderingContext): Promise<void> {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!sync) return
    gl.flush()
    while (!this.lost && gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) await pause(1)
    gl.deleteSync(sync)
    await pause()
  }

  private setBackdrop(backdrop: Backdrop | null, aspect: number): void {
    const u = this.material.uniforms
    u.behind!.value = backdrop ? { gradient: 1, image: 2, environment: 3 }[backdrop.type] : 0
    u.picture!.value = this.none
    if (!backdrop) return
    if (backdrop.type === 'gradient') {
      ;(u.top!.value as THREE.Color).copy(backdrop.top)
      ;(u.bottom!.value as THREE.Color).copy(backdrop.bottom)
      return
    }
    if (backdrop.type === 'environment') {
      u.picture!.value = backdrop.environment
      u.brightness!.value = backdrop.brightness
      ;(u.turn!.value as THREE.Matrix3).copy(backdrop.turn)
      ;(u.spread!.value as THREE.Vector2).copy(backdrop.spread)
      return
    }
    u.picture!.value = backdrop.image
    // Fill the frame, cutting off what is over.
    const { width, height } = backdrop.image.image as ImageBitmap
    const ratio = width / height / aspect
    ;(u.pictureScale!.value as THREE.Vector2).set(ratio > 1 ? 1 / ratio : 1, ratio > 1 ? 1 : ratio)
  }

  /** The samples so far, complete ones if there are any. */
  private get added(): THREE.Texture {
    const { alpha, _primaryTarget, _blendTargets } = this.inner
    if (!alpha) return _primaryTarget.texture
    // The two are written in turn, the second first.
    const whole = this.progress.samples
    return _blendTargets[whole < 1 || whole % 2 ? 1 : 0].texture
  }

  private paint(): void {
    if (this.lost || !this.built) return
    const { state, samples } = this.progress
    const u = this.material.uniforms
    u.map!.value = this.added
    const finished = state === 'done' || state === 'stopped'
    u.smoothing!.value =
      this.smooth && finished ? Math.min(0.12, Math.max(0.015, 0.4 / Math.sqrt(samples || 1))) : 0
    this.renderer.setRenderTarget(null)
    this.develop.render(this.renderer)
  }

  /** The picture as it is shown: RGBA with straight alpha, top row first. */
  pixels(): Uint8Array {
    this.paint()
    const gl = this.renderer.getContext()
    const { width, height } = this.canvas
    const from = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, from)
    if (gl.isContextLost()) throw new Error('The graphics card gave up. Render again.')
    const row = width * 4
    const out = new Uint8Array(from.length)
    for (let y = 0; y < height; y++)
      out.set(from.subarray((height - 1 - y) * row, (height - y) * row), y * row)
    return out
  }
}
