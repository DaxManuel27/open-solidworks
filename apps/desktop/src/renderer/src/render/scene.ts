/**
 * Builds the path tracer's scene from a job. The model is scaled to a radius
 * of 1 about the origin, so the tracer's fixed ray offsets suit any size.
 */
import * as THREE from 'three'
import type { Appearance } from '../../../shared/tools.gen'
import type { DisplayLight } from '../protocol'
import { environmentTexture } from '../viewport/environments'
import { LIGHT_UNIT } from '../viewport/scene-lights'
import { type MappingValues, mappingValues } from '../viewport/texture-mapping'
import { type Laying, type Soup, lay } from './bake'
import { type DecalLayer, type RenderJob, type RenderShape, imageKey } from './job'
import { castNoShadow, catchNoShadow } from './shadow-switches'

/** How far each layer of decals stands off, of the model's radius: several ray offsets. */
const LIFT = 6e-4
/** Rise of a height map from black to white, in tiles, at a bump scale of 1, as in the viewport. */
const BUMP_RELIEF = 0.03
/** The floor fades out between these radii. */
const FLOOR = { solid: 2, end: 6 }
/** What a view without perspective shows of an environment, as a tangent; as in viewport/backdrop.ts. */
const FLAT_VIEW = Math.tan(Math.PI / 8)

const srgb = (c: number[]) => new THREE.Color().setRGB(c[0]!, c[1]!, c[2]!, THREE.SRGBColorSpace)

export type Backdrop =
  | { type: 'gradient'; top: THREE.Color; bottom: THREE.Color }
  | { type: 'image'; image: THREE.Texture }
  | {
      type: 'environment'
      environment: THREE.Texture
      brightness: number
      /** From the view's axes to the environment's. */
      turn: THREE.Matrix3
      /** Half the view, as tangents. */
      spread: THREE.Vector2
    }

export interface RenderScene {
  scene: THREE.Scene
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera
  /** Behind everything, unless the tracer sees it itself. */
  backdrop: Backdrop | null
  triangles: number
  /** The largest image, pixels. */
  textureSize: number
  dispose(): void
}

/** Turns images into what the tracer can use: masks as alpha, heights as normals. */
class Images {
  private readonly loaded = new Map<string, THREE.Texture>()
  private readonly made = new Map<string, THREE.WebGLRenderTarget>()
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  private readonly flat = new THREE.Camera()
  largest = 1

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  async load(images: RenderJob['images']): Promise<void> {
    // All of them, so that none comes in after one has failed and the rest are disposed of.
    const loads = await Promise.allSettled(
      Object.entries(images).map(async ([key, { mime, bytes }]) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: mime }), {
          imageOrientation: 'flipY',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        })
        const texture = new THREE.Texture(bitmap)
        texture.flipY = false
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping
        texture.needsUpdate = true
        this.largest = Math.max(this.largest, bitmap.width, bitmap.height)
        this.loaded.set(key, texture)
      }),
    )
    if (loads.some((l) => l.status === 'rejected'))
      throw new Error('An image of the model could not be read')
  }

  /** A picture as it is, for the backdrop. */
  picture(key: string): THREE.Texture | null {
    return this.loaded.get(key) ?? null
  }

  /** `code` works out `pixel` from `image` (sRGB values as stored) and `at`. */
  make(key: string, name: string, code: string, uniforms: Record<string, THREE.IUniform> = {}) {
    const source = this.loaded.get(key)
    if (!source) return null
    const known = this.made.get(`${key} ${name}`)
    if (known) return known.texture
    const { width, height } = source.image as ImageBitmap
    const target = new THREE.WebGLRenderTarget(width, height, {
      // Linear values in 8 bits would show bands in dark images.
      type: THREE.HalfFloatType,
      depthBuffer: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
    })
    const material = new THREE.ShaderMaterial({
      depthTest: false,
      blending: THREE.NoBlending,
      uniforms: { image: { value: source }, ...uniforms },
      vertexShader: `varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D image;
        varying vec2 at;
        ${Object.entries(uniforms)
          .map(([n, u]) => `uniform ${u.value instanceof THREE.Vector4 ? 'vec4' : 'float'} ${n};`)
          .join('\n')}
        vec3 toLinear(vec3 c) {
          return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
        }
        void main() {
          vec4 pixel = texture2D(image, at);
          ${code}
          gl_FragColor = pixel;
        }`,
    })
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.quad, this.flat)
    this.renderer.setRenderTarget(null)
    material.dispose()
    this.made.set(`${key} ${name}`, target)
    return target.texture
  }

  color(key: string) {
    return this.make(key, 'color', 'pixel = vec4(toLinear(pixel.rgb), 1.0);')
  }

  normal(key: string) {
    return this.make(key, 'normal', 'pixel.a = 1.0;')
  }

  /** A height map as a normal map that leans as the viewport's shader makes it. */
  bump(key: string, strength: number) {
    return this.make(
      key,
      `bump ${strength}`,
      `vec2 texel = 1.0 / vec2(textureSize(image, 0));
       vec2 rise = vec2(
         texture2D(image, at + vec2(texel.x, 0.0)).x - texture2D(image, at - vec2(texel.x, 0.0)).x,
         texture2D(image, at + vec2(0.0, texel.y)).x - texture2D(image, at - vec2(0.0, texel.y)).x
       ) * 0.5 / texel;
       pixel = vec4(normalize(vec3(-rise * strength, 1.0)) * 0.5 + 0.5, 1.0);`,
      { strength: { value: strength } },
    )
  }

  decal(key: string, mask: DecalLayer['decal']['mask']) {
    const color = mask.type === 'color'
    const alpha =
      mask.type === 'image_alpha'
        ? 'pixel.a'
        : // Clear up to the tolerance, then a short ramp.
          color
          ? 'clamp((distance(pixel.rgb, mask.rgb) / sqrt(3.0) - mask.a) * 64.0, 0.0, 1.0)'
          : '1.0'
    return this.make(
      key,
      `decal ${JSON.stringify(mask)}`,
      `pixel = vec4(toLinear(pixel.rgb), ${alpha});`,
      color ? { mask: { value: new THREE.Vector4(...mask.color, mask.tolerance) } } : {},
    )
  }

  dispose(): void {
    for (const t of this.loaded.values()) {
      t.dispose()
      ;(t.image as ImageBitmap).close()
    }
    for (const t of this.made.values()) t.dispose()
    this.quad.geometry.dispose()
  }
}

function appearanceMaterial(look: Appearance, images: Images): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    side: THREE.DoubleSide,
    color: srgb(look.color ?? [0.72, 0.74, 0.78]),
    metalness: look.metalness ?? 0,
    roughness: look.roughness ?? 0.5,
    ior: look.ior ?? 1.5,
    clearcoat: look.clearcoat ?? 0,
    clearcoatRoughness: look.clearcoat_roughness ?? 0,
    emissive: srgb(look.emissive ?? [0, 0, 0]),
    emissiveIntensity: look.emissive_strength ?? 1,
    opacity: look.opacity ?? 1,
    transparent: (look.opacity ?? 1) < 1,
    transmission: look.transmission ?? 0,
  })
  if (look.texture) m.map = images.color(imageKey(look.texture, 'color'))
  let scale = 1
  if (look.normal_map) {
    m.normalMap = images.normal(imageKey(look.normal_map, 'normal'))
    scale = look.normal_scale ?? 1
  } else if (look.bump_map)
    m.normalMap = images.bump(imageKey(look.bump_map, 'bump'), (look.bump_scale ?? 1) * BUMP_RELIEF)
  // Leaning less along the longer side of a stretched tile.
  const [w, h] = look.mapping?.size ?? [100, 100]
  const short = Math.min(w, h)
  m.normalScale.set((scale * short) / w, (scale * short) / h)
  return m
}

function geometryOf(soup: Soup): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  const count = soup.positions.length / 3
  g.setAttribute('position', new THREE.BufferAttribute(soup.positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(soup.normals, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(soup.uvs, 2))
  g.setAttribute('tangent', new THREE.BufferAttribute(soup.tangents, 4))
  g.setAttribute(
    'color',
    new THREE.BufferAttribute(soup.colors ?? new Float32Array(count * 3).fill(1), 3),
  )
  return g
}

/** Some of a shape's triangles as they are, with only the vertices they use. */
function plainGeometry(shape: RenderShape, indices: Uint32Array): THREE.BufferGeometry {
  if (!shape.normals) return geometryOf(lay(shape, indices, {}))
  const place = new Uint32Array(shape.positions.length / 3)
  const used: number[] = []
  const index = indices.map((v) => (place[v] ||= used.push(v)) - 1)
  const pick = (from: Float32Array | null, size: number, otherwise = 0) => {
    const out = new Float32Array(used.length * size).fill(otherwise)
    if (from) used.forEach((v, i) => out.set(from.subarray(v * size, (v + 1) * size), i * size))
    return out
  }
  const g = geometryOf({
    positions: pick(shape.positions, 3),
    normals: pick(shape.normals, 3),
    uvs: pick(shape.uvs, 2),
    tangents: pick(null, 4),
    colors: pick(shape.colors, 3, shape.colors ? 0 : 1),
  })
  g.setIndex(new THREE.BufferAttribute(index, 1))
  return g
}

/** A plane `[a, b, c, d]` of model axes in the axes of a shape placed by `matrix`. */
function planeIn(plane: number[], matrix: THREE.Matrix4): number[] {
  const e = matrix.elements
  return [0, 1, 2, 3].map(
    (c) =>
      plane[0]! * e[4 * c]! +
      plane[1]! * e[4 * c + 1]! +
      plane[2]! * e[4 * c + 2]! +
      plane[3]! * e[4 * c + 3]!,
  )
}

/** The mapping of a look in a shape; facets have no surface to follow. */
function mappingOf(look: Appearance, shape: RenderShape): MappingValues | null {
  if (!look.texture && !look.normal_map && !look.bump_map) return null
  const mapping = look.mapping ?? {}
  const surface = (mapping.kind ?? 'surface') === 'surface'
  return mappingValues(surface && !shape.uvs ? { ...mapping, kind: 'box' } : mapping)
}

function addModel(job: RenderJob, images: Images, group: THREE.Group, radius: number): void {
  const materials = new Map<string, THREE.Material>()
  const material = (key: object, make: () => THREE.Material) => {
    const name = JSON.stringify(key)
    let m = materials.get(name)
    if (!m) materials.set(name, (m = make()))
    return m
  }
  const geometries = new Map<string, THREE.BufferGeometry>()
  job.objects.forEach((o, n) => {
    const shape = job.shapes[o.shape]!
    const matrix = new THREE.Matrix4()
    if (o.matrix) matrix.fromArray(o.matrix)
    const cuts = o.uncut ? [] : job.cuts.map((c) => planeIn(c, matrix))
    const place = (name: string, make: () => THREE.BufferGeometry, m: THREE.Material) => {
      // Objects that show the same shape alike share what was made for the first.
      const key = cuts.length ? `${n} ${name}` : `shape ${o.shape} ${name}`
      let g = geometries.get(key)
      if (!g) geometries.set(key, (g = make()))
      if (!g.getAttribute('position').count) return
      const mesh = new THREE.Mesh(g, m)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(matrix)
      group.add(mesh)
    }
    shape.surfaces.forEach((layer, i) => {
      const look = o.override ?? layer.look
      const mapping = mappingOf(look, shape)
      const how: Laying = { mapping, cuts }
      place(
        `surface ${i} ${mapping ? JSON.stringify(mapping) : ''}`,
        () =>
          mapping || cuts.length
            ? geometryOf(lay(shape, layer.indices, how))
            : plainGeometry(shape, layer.indices),
        material({ look, colors: !!shape.colors }, () => {
          const m = appearanceMaterial(look, images)
          m.vertexColors = !!shape.colors
          return m
        }),
      )
    })
    shape.decals.forEach(({ decal, indices, level }, i) =>
      place(
        `decal ${i}`,
        () =>
          geometryOf(
            lay(shape, indices, {
              mapping: mappingValues(decal.mapping),
              decal: true,
              cuts,
              lift: level * LIFT * radius,
            }),
          ),
        material(
          decal,
          () =>
            new THREE.MeshPhysicalMaterial({
              side: THREE.DoubleSide,
              roughness: 0.5,
              opacity: decal.opacity,
              transparent: true,
              map: images.decal(imageKey(decal.image, 'color'), decal.mask),
            }),
        ),
      ),
    )
  })
}

/** Lamps don't fade with distance, so an intensity means the same at any size. */
function lamp(light: DisplayLight, toScene: (p: number[]) => THREE.Vector3): THREE.Light | null {
  const color = srgb(light.color)
  const intensity = light.intensity * LIGHT_UNIT
  if (light.type === 'point' || light.type === 'spot') {
    const l =
      light.type === 'point'
        ? new THREE.PointLight(color, intensity, 0, 0)
        : new THREE.SpotLight(color, intensity, 0, light.angle, light.penumbra ?? 0, 0)
    l.position.copy(toScene(light.position))
    if (light.type === 'spot') (l as THREE.SpotLight).target.position.copy(toScene(light.target))
    if (!light.shadows) castNoShadow(l)
    return l
  }
  // The sun may be down.
  if (light.type === 'ambient' || !light.direction) return null
  const l = new THREE.DirectionalLight(color, intensity)
  l.position.fromArray(light.direction).normalize()
  if (!light.shadows) castNoShadow(l)
  return l
}

/** The surroundings as light, with ambient lights added: a glow from everywhere. */
function surroundings(source: THREE.DataTexture, strength: number, lights: DisplayLight[]) {
  const glow = new THREE.Color(0, 0, 0)
  for (const l of lights)
    if (l.type === 'ambient')
      glow.add(srgb(l.color).multiplyScalar((l.intensity * LIGHT_UNIT) / Math.PI))
  const add = [glow.r, glow.g, glow.b, 0]
  const from = source.image.data as ArrayLike<number>
  const half = source.type === THREE.HalfFloatType
  const data = Float32Array.from(from, (v, i) => {
    const value = half ? THREE.DataUtils.fromHalfFloat(v) : v
    return i % 4 === 3 ? 1 : value * strength + add[i % 4]!
  })
  const { width, height } = source.image
  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.FloatType,
    THREE.EquirectangularReflectionMapping,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    THREE.LinearFilter,
    THREE.LinearFilter,
  )
  texture.flipY = source.flipY
  texture.needsUpdate = true
  return texture
}

/** A disc under the model that fades into what is behind it. */
function floor(color: THREE.Color, reflectivity: number, y: number, shadows: boolean): THREE.Mesh {
  const size = 256
  const fade = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const [x, z] = [(i % size) + 0.5, Math.floor(i / size) + 0.5]
    const r = Math.hypot(x / size - 0.5, z / size - 0.5) * 2 * FLOOR.end
    const a = 1 - THREE.MathUtils.smoothstep(r, FLOOR.solid, FLOOR.end * 0.98)
    fade.set([a * 255, a * 255, a * 255, 255], i * 4)
  }
  const alphaMap = new THREE.DataTexture(fade, size, size)
  alphaMap.minFilter = alphaMap.magFilter = THREE.LinearFilter
  alphaMap.needsUpdate = true
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(FLOOR.end, 64).rotateX(-Math.PI / 2),
    new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.9 * (1 - reflectivity),
      metalness: 0.6 * reflectivity,
      alphaMap,
      transparent: true,
      // From below, the model shows through.
      side: THREE.FrontSide,
    }),
  )
  if (!shadows) catchNoShadow(mesh.material)
  mesh.position.y = y
  return mesh
}

function cameraOf(
  { camera: pose, settings }: RenderJob,
  toScene: (p: number[]) => THREE.Vector3,
  radius: number,
) {
  const aspect = settings.width / settings.height
  const target = toScene(pose.target)
  const eye = toScene(pose.position)
  let camera: THREE.OrthographicCamera | THREE.PerspectiveCamera
  if (pose.fov)
    camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(pose.fov), aspect, 1e-3, 1e4)
  else {
    const half = (pose.height ?? 2 * radius) / 2 / radius
    camera = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0, 1e4)
    // Rays start at the camera: far enough out to be clear of the model.
    const back = eye.clone().sub(target).normalize()
    eye.copy(target).addScaledVector(back, target.length() + 20)
  }
  camera.position.copy(eye)
  camera.up.set(...pose.up)
  camera.lookAt(target)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

export async function buildScene(
  job: RenderJob,
  renderer: THREE.WebGLRenderer,
): Promise<RenderScene> {
  const box = new THREE.Box3()
  const point = new THREE.Vector3()
  const matrix = new THREE.Matrix4()
  for (const o of job.objects) {
    const shape = job.shapes[o.shape]!
    if (o.matrix) matrix.fromArray(o.matrix)
    else matrix.identity()
    for (const { indices } of shape.surfaces)
      for (const v of indices)
        box.expandByPoint(point.fromArray(shape.positions, 3 * v).applyMatrix4(matrix))
  }
  if (box.isEmpty()) throw new Error('There is nothing to render')
  const centre = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1
  const toScene = (p: number[]) => new THREE.Vector3().fromArray(p).sub(centre).divideScalar(radius)

  const images = new Images(renderer)
  const scene = new THREE.Scene()
  const dispose = () => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      ;(o.geometry as THREE.BufferGeometry).dispose()
      const m = o.material as THREE.MeshPhysicalMaterial
      m.alphaMap?.dispose()
      m.dispose()
    })
    scene.environment?.dispose()
    images.dispose()
  }
  try {
    await images.load(job.images)
    const model = new THREE.Group()
    model.scale.setScalar(1 / radius)
    model.position.copy(centre).divideScalar(-radius)
    addModel(job, images, model, radius)
    scene.add(model)

    for (const light of job.lights) {
      const l = lamp(light, toScene)
      if (!l) continue
      scene.add(l)
      if ('target' in l) scene.add(l.target as THREE.Object3D)
    }

    const { scene: chosen } = job
    const environment = environmentTexture(chosen?.environment ?? 'studio')
    const strength = chosen?.environment_intensity ?? 1
    scene.environment = surroundings(environment, strength, job.lights)
    scene.environmentRotation.y = chosen?.environment_rotation ?? 0

    const background = chosen?.background ?? { type: 'gradient', ...job.backdrop }
    const camera = cameraOf(job, toScene, radius)
    let backdrop: Backdrop | null = null
    const plain = (top: number[], bottom = top) => {
      backdrop = { type: 'gradient', top: srgb(top), bottom: srgb(bottom) }
    }
    // The tracer leaves what is behind clear, but for the surroundings themselves.
    if (background.type === 'environment' && camera instanceof THREE.OrthographicCamera) {
      // All rays of this camera go one way, and would see one spot of it.
      const turn = new THREE.Matrix4().makeRotationY(-scene.environmentRotation.y)
      backdrop = {
        type: 'environment',
        environment,
        brightness: strength,
        turn: new THREE.Matrix3().setFromMatrix4(turn.multiply(camera.matrixWorld)),
        spread: new THREE.Vector2(
          (FLAT_VIEW * job.settings.width) / job.settings.height,
          FLAT_VIEW,
        ),
      }
    } else if (background.type === 'environment') {
      scene.background = environment
      scene.backgroundIntensity = strength
      scene.backgroundRotation.y = scene.environmentRotation.y
    } else if (background.type === 'color') plain(background.color)
    else if (background.type === 'gradient') plain(background.top, background.bottom)
    else if (background.type === 'image') {
      const image = images.picture(imageKey(background.image, 'color'))
      if (image) backdrop = { type: 'image', image }
      else plain([1, 1, 1])
    }

    if (chosen?.floor && (chosen.floor_shadows || chosen.floor_reflectivity > 0)) {
      const under = background.type === 'color' ? background.color : null
      const color =
        background.type === 'gradient'
          ? background.bottom
          : (under ?? ([0.8, 0.8, 0.8] as number[]))
      const y = (box.min.y - centre.y - chosen.floor_offset) / radius - 2e-3
      scene.add(floor(srgb(color), chosen.floor_reflectivity, y, chosen.floor_shadows))
    }

    let triangles = 0
    scene.updateMatrixWorld(true)
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const g = o.geometry as THREE.BufferGeometry
      triangles += (g.getIndex() ?? g.getAttribute('position')).count / 3
    })
    return {
      scene,
      camera,
      backdrop,
      triangles,
      textureSize: images.largest,
      dispose,
    }
  } catch (e) {
    dispose()
    throw e
  }
}
