/** Images from the core as textures, loaded once and shared by everything that shows them. */
import * as THREE from 'three'
import type { TextureRef } from '../../../shared/tools.gen'
import { call } from '../core'
import type { TextureFile } from '../protocol'

export type TextureKind = 'color' | 'normal' | 'bump'

/** Shown until the image is there: no tint and no relief. */
const PLACEHOLDER: Record<TextureKind, [number, number, number]> = {
  color: [255, 255, 255],
  normal: [128, 128, 255],
  bump: [0, 0, 0],
}

/** Textures nothing shows are kept for undo, up to this many and this many pixels in all. */
const IDLE = { count: 16, pixels: 2 ** 25 }

interface Entry {
  texture: THREE.Texture
  users: number
  pixels: number
  failed: boolean
}

async function decode(image: TextureRef, kind: TextureKind): Promise<ImageBitmap> {
  const file = await call<TextureFile>('appearance.texture.get', { texture: image, map: kind })
  const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
  return createImageBitmap(new Blob([bytes], { type: file.mime }), {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  })
}

export class TextureStore {
  private readonly entries = new Map<string, Entry>()
  /** Images still on their way. */
  loading = 0

  constructor(
    private readonly anisotropy: number,
    /** An image arrived. */
    private readonly onLoad: () => void,
  ) {}

  /**
   * The texture of an image. It starts as a plain placeholder and becomes the
   * image once that arrives. `once` is for decals, which don't repeat. Hand it
   * back with `release`.
   */
  use(image: TextureRef, kind: TextureKind, once = false): THREE.Texture {
    const name = image.type === 'stored' ? image.id : image.name
    const key = JSON.stringify([image.type, name, kind, once])
    let entry = this.entries.get(key)
    if (entry && !entry.failed) {
      // To the end: the first idle ones are dropped first.
      this.entries.delete(key)
      this.entries.set(key, entry)
      entry.users++
      return entry.texture
    }
    if (!entry) {
      const plain = new ImageData(new Uint8ClampedArray([...PLACEHOLDER[kind], 255]), 1, 1)
      const texture = new THREE.Texture(plain)
      texture.wrapS = texture.wrapT = once ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping
      texture.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace
      texture.anisotropy = this.anisotropy
      // Bitmaps are turned over as they are decoded.
      texture.flipY = false
      texture.userData.key = key
      texture.needsUpdate = true
      entry = { texture, users: 0, pixels: 1, failed: false }
      this.entries.set(key, entry)
    }
    entry.users++
    entry.failed = false
    void this.load(key, entry, image, kind)
    return entry.texture
  }

  private async load(
    key: string,
    entry: Entry,
    image: TextureRef,
    kind: TextureKind,
  ): Promise<void> {
    this.loading++
    try {
      const bitmap = await decode(image, kind)
      if (this.entries.get(key) !== entry) {
        bitmap.close()
        return
      }
      // The GPU's copy has the placeholder's size.
      entry.texture.dispose()
      entry.texture.image = bitmap
      entry.texture.needsUpdate = true
      entry.texture.userData.loaded = true
      entry.pixels = bitmap.width * bitmap.height
      this.onLoad()
    } catch (e) {
      // Left plain; asked for again the next time something wants it.
      entry.failed = true
      console.warn(`Texture ${key}: ${(e as Error).message}`)
    } finally {
      this.loading--
    }
  }

  release(texture: THREE.Texture): void {
    const entry = this.entries.get(texture.userData.key as string)
    if (entry?.texture !== texture) return
    entry.users--
    const idle = [...this.entries].filter(([, e]) => e.users <= 0)
    let pixels = idle.reduce((n, [, e]) => n + e.pixels, 0)
    let count = idle.length
    for (const [key, e] of idle) {
      if (count <= IDLE.count && pixels <= IDLE.pixels) break
      this.drop(key, e)
      count--
      pixels -= e.pixels
    }
  }

  private drop(key: string, entry: Entry): void {
    this.entries.delete(key)
    entry.texture.dispose()
    const image = entry.texture.image as unknown
    if (image instanceof ImageBitmap) image.close()
  }

  dispose(): void {
    for (const [key, entry] of this.entries) this.drop(key, entry)
  }
}
