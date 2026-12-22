/**
 * Spheres that show appearances: the library's thumbnails and the editor's
 * preview. All are drawn by one renderer of their own, so they cost the
 * viewport nothing, and copied to where they are shown.
 */
import * as THREE from 'three'
import type { Appearance } from '../../../shared/tools.gen'
import { AppearanceMaterial, DEFAULT_LOOK } from '../viewport/appearance-material'
import { studioEnvironment } from '../viewport/environment'
import { TextureStore } from '../viewport/textures'

const RADIUS = 40
/** Width of a texture's tile on the sphere, whatever its size on the model. */
const TILE = 90
const THUMBNAIL = 112

class Studio {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 10, 1000)
  private readonly backdrop: THREE.Mesh
  private readonly ball: THREE.Mesh
  private readonly loaded = new Set<() => void>()
  private environment: THREE.WebGLRenderTarget | null = null
  readonly textures = new TextureStore(4, () => this.loaded.forEach((f) => f()))
  private readonly thumbnails = new Map<string, Promise<string>>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor() {
    this.renderer.setPixelRatio(1)
    const geometry = new THREE.SphereGeometry(RADIUS, 64, 48)
    // Surface coordinates in mm, as the core gives faces.
    const uv = geometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (uv.getX(i) - 0.25) * 2 * Math.PI * RADIUS, (uv.getY(i) - 0.5) * Math.PI * RADIUS)
    this.ball = new THREE.Mesh(geometry)
    // Something to see through glass.
    const checks = new THREE.DataTexture(
      new Uint8Array([0xd8, 0xd8, 0xd8, 255, 0x90, 0x98, 0xa0, 255]),
      2,
      1,
    )
    checks.wrapS = checks.wrapT = THREE.RepeatWrapping
    checks.repeat.set(5, 1)
    checks.colorSpace = THREE.SRGBColorSpace
    checks.needsUpdate = true
    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshBasicMaterial({ map: checks }),
    )
    this.backdrop.position.z = -60
    this.camera.position.set(0, 0, 215)
    const key = new THREE.DirectionalLight(0xffffff, 1.1)
    key.position.set(-0.6, 0.9, 1)
    this.scene.add(this.ball, this.backdrop, key)
    this.light()
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.light()
      this.loaded.forEach((f) => f())
    })
  }

  private light(): void {
    this.environment?.dispose()
    this.environment = studioEnvironment(this.renderer)
    this.scene.environment = this.environment.texture
  }

  /** Draw a sphere of `material` over all of a canvas. */
  draw(material: AppearanceMaterial, look: Appearance, to: HTMLCanvasElement): void {
    const { width, height } = to
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    material.set(onSphere(look))
    this.ball.material = material
    this.backdrop.visible = (look.transmission ?? 0) > 0 || (look.opacity ?? 1) < 1
    this.renderer.render(this.scene, this.camera)
    const context = to.getContext('2d')!
    context.clearRect(0, 0, width, height)
    context.drawImage(this.renderer.domElement, 0, 0)
  }

  /** Call `f` whenever an image arrives. */
  onLoad(f: () => void): () => void {
    this.loaded.add(f)
    return () => this.loaded.delete(f)
  }

  /** A data URL, drawn once per appearance; one at a time, as its images may be slow to come. */
  thumbnail(look: Appearance): Promise<string> {
    const key = JSON.stringify({ ...look, name: '' })
    let image = this.thumbnails.get(key)
    if (!image) {
      image = this.queue.then(() => this.drawThumbnail(look))
      this.queue = image.catch(() => {})
      this.thumbnails.set(key, image)
    }
    return image
  }

  private async drawThumbnail(look: Appearance): Promise<string> {
    const material = new AppearanceMaterial(this.textures, onSphere(look))
    while (this.textures.loading > 0) await new Promise((done) => setTimeout(done, 15))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = THUMBNAIL
    this.draw(material, look, canvas)
    material.free()
    return canvas.toDataURL('image/png')
  }
}

/** Laid along the surface at a size that shows, wherever it is on the model. */
function onSphere(look: Appearance): Appearance {
  const { size = [1, 1], ...mapping } = look.mapping ?? {}
  return {
    ...look,
    mapping: { ...mapping, kind: 'surface', size: [TILE, (TILE * size[1]) / size[0]] },
  }
}

let shared: Studio | null = null
export const studio = (): Studio => (shared ??= new Studio())

/** A material for a sphere that follows edits; `free` it. */
export const sphereMaterial = (): AppearanceMaterial =>
  new AppearanceMaterial(studio().textures, DEFAULT_LOOK)
