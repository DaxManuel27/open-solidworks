/**
 * Everything around the model that makes it look the way it does: the
 * environment, lights, background and floor of the document's scene, and the
 * realistic and cartoon displays. The engine draws through it.
 *
 * Without a scene, lights of its own or a realistic display a document is lit
 * by the app: a studio around the model and a light that stays with the viewer.
 */
import * as THREE from 'three'
import type { DisplaySettings } from '../protocol'
import { AdaptiveQuality, STILL_MS } from './adaptive-quality'
import { Background, Floor, floorHeight } from './backdrop'
import { CARTOON } from './cartoon'
import { studioEnvironment } from './environment'
import { type EnvironmentName, horizonBrightness } from './environment-pixels'
import { environmentTexture } from './environments'
import { sceneLight } from './scene-lights'
import {
  type InParts,
  SELF_SHADOWS,
  SURFACE_LAYER,
  SurfaceEffects,
  undivided,
} from './surface-effects'
import type { TextureStore } from './textures'

type StageSettings = Pick<
  DisplaySettings,
  'scene' | 'lights' | 'lights_edited' | 'realistic' | 'cartoon'
>

/** Lights beyond this many cast no shadow: each takes a texture in every material. */
const MAX_SHADOWS = 4

export class Stage {
  /** Where the surfaces are, for occlusion and outlines. */
  readonly surfaces: SurfaceEffects
  readonly quality = new AdaptiveQuality()
  private readonly background: Background
  private readonly floor = new Floor()
  private readonly lights = new THREE.Group()
  private environment: { name: string | null; target: THREE.WebGLRenderTarget } | null = null
  private settings: StageSettings | undefined
  private key = ''
  /** An analysis's colours are shown: they need plain, even light. */
  private analysed = false
  /** How bright a solar study's sky is, or null without one. */
  private sky: number | null = null
  private readonly placedFor = new THREE.Box3()
  private still = 0

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    /** The app's own light. */
    private readonly headlight: THREE.Object3D,
    /** The model box, live. */
    readonly bounds: THREE.Box3,
    textures: TextureStore,
    /** Ask for another frame, though nothing in it has moved. */
    private readonly redraw: () => void,
  ) {
    this.surfaces = new SurfaceEffects(renderer, scene)
    this.background = new Background(textures)
    // On for good: whether there are shadows depends only on the lights that cast them.
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    scene.add(this.background.object, this.floor.object, this.lights)
    this.apply()
  }

  /** Follow the document. */
  set(display: DisplaySettings | undefined): void {
    this.settings = display
    this.apply()
  }

  /** Light the model plainly while an analysis colours it. */
  setPlain(plain: boolean): void {
    this.analysed = plain
    this.apply()
  }

  /**
   * Leave the light to a solar study's sun, which the study puts in the scene
   * itself, under a sky of this brightness; null ends it.
   */
  setSolar(sky: number | null): void {
    this.sky = sky
    this.apply()
  }

  /** None of the document's own lighting shows. */
  private get plain(): boolean {
    return this.analysed || this.sky !== null
  }

  /** Ink that shows on the background, or null for the theme's. */
  get ink(): string | null {
    const scene = this.settings?.scene
    if (!scene) return null
    const b = scene.background
    const light = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    let brightness: number
    if (b.type === 'color') brightness = light(b.color)
    else if (b.type === 'gradient') brightness = (light(b.top) + light(b.bottom)) / 2
    else if (b.type === 'environment')
      brightness =
        (horizonBrightness(scene.environment as EnvironmentName) * scene.environment_intensity) **
        (1 / 2.2)
    else return null
    return brightness > 0.45 ? '#1f262e' : '#e6eaef'
  }

  private get realistic(): boolean {
    return !!this.settings?.realistic && !this.plain
  }
  private get cartoon(): boolean {
    return !!this.settings?.cartoon && !this.plain
  }

  private apply(): void {
    const { scene, lights, lights_edited, realistic, cartoon } = this.settings ?? {}
    const key = JSON.stringify([
      scene,
      lights,
      lights_edited,
      realistic,
      cartoon,
      this.plain,
      this.sky,
    ])
    if (key === this.key) return
    this.key = key
    this.quality.forget()
    this.light()
    this.background.set(scene ?? null)
    this.renderer.toneMapping = this.realistic ? THREE.NeutralToneMapping : THREE.NoToneMapping
    this.scene.userData[CARTOON] = this.cartoon
    this.place()
    this.redraw()
  }

  /** The light from all around. */
  private light(): void {
    const scene = this.plain ? null : (this.settings?.scene ?? null)
    const name = scene?.environment ?? null
    if (!this.environment || this.environment.name !== name) {
      this.environment?.target.dispose()
      let target: THREE.WebGLRenderTarget
      if (name === null) target = studioEnvironment(this.renderer)
      else {
        const generator = new THREE.PMREMGenerator(this.renderer)
        target = generator.fromEquirectangular(environmentTexture(name))
        generator.dispose()
      }
      this.environment = { name, target }
      this.scene.environment = target.texture
    }
    this.scene.environmentIntensity = this.sky ?? scene?.environment_intensity ?? 1
    this.scene.environmentRotation.y = scene?.environment_rotation ?? 0
  }

  /** Put the lights and the floor where the model is. */
  private place(): void {
    this.placedFor.copy(this.bounds)
    const { scene, lights = [], lights_edited } = this.settings ?? {}
    // A solar study draws its own ground.
    this.floor.set((this.sky === null && scene) || null, this.bounds)
    for (const l of this.lights.children) if (l instanceof THREE.Light) l.dispose()
    this.lights.clear()
    const own = !this.plain && (!!scene || !!lights_edited || this.realistic)
    this.headlight.visible = !own && this.sky === null
    if (own) {
      const floor = scene?.floor ? floorHeight(scene, this.bounds) : this.bounds.min.y
      const wanted = this.floor.shadows || this.realistic
      let casting = 0
      for (const light of lights) {
        const l = light.display ? sceneLight(light, this.bounds, floor) : null
        if (!l) continue
        l.castShadow &&= wanted && casting++ < MAX_SHADOWS
        // For pictures of the surfaces alone.
        l.layers.enable(SURFACE_LAYER)
        this.lights.add(l)
        if (l instanceof THREE.DirectionalLight || l instanceof THREE.SpotLight)
          this.lights.add(l.target)
      }
    }
    this.invalidate()
  }

  /** Something other than the view has changed: shadows fall anew. */
  invalidate(): void {
    this.renderer.shadowMap.needsUpdate = true
  }

  /** What the graphics card drew went with a lost context. */
  restore(): void {
    this.environment?.target.dispose()
    this.environment = null
    this.light()
    this.invalidate()
  }

  private get costly(): boolean {
    return this.realistic || this.floor.shadows || this.floor.reflects
  }

  /** A frame is about to be drawn for the window; `moved` if the view has changed since the last. */
  frame(now: number, moved: boolean): void {
    this.surfaces.tidy()
    if (!this.costly) {
      this.quality.settle()
      return
    }
    this.quality.frame(now, moved)
    if (!moved || this.quality.full) return
    clearTimeout(this.still)
    this.still = window.setTimeout(this.redraw, STILL_MS + 20)
  }

  /**
   * Draw a view into the renderer's viewport. `pixel` is the size of one at the
   * view's target, and `inParts` divides the picture as a model break does.
   */
  render(
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
    pixel: number,
    inParts: InParts = undivided,
  ): void {
    if (!this.placedFor.equals(this.bounds)) this.place()
    const { full } = this.quality
    this.scene.userData[SELF_SHADOWS] = this.sky !== null || (this.realistic && full)
    this.floor.effects(full)
    this.background.look(camera)
    const { renderer } = this
    const { autoClear } = renderer
    inParts(camera, ({ first, lift }) => {
      this.floor.lift(lift)
      if (full && this.floor.reflects) this.floor.reflect(renderer, this.scene, camera)
      this.background.covered = !first
      renderer.autoClear = first
      renderer.render(this.scene, camera)
      renderer.autoClear = autoClear
    })
    this.floor.lift(0)
    // Once over all parts, as one can stand in front of another.
    if (this.realistic && full) this.surfaces.drawOcclusion(camera, this.bounds, pixel, inParts)
    if (this.cartoon) this.surfaces.drawOutlines(camera, this.bounds, pixel, inParts)
  }

  dispose(): void {
    clearTimeout(this.still)
    this.environment?.target.dispose()
    for (const l of this.lights.children) if (l instanceof THREE.Light) l.dispose()
    this.background.dispose()
    this.floor.dispose()
    this.surfaces.dispose()
  }
}
