/**
 * Materials for appearances and decals: three.js's physical material, with
 * textures laid on by `texture-mapping.ts` in the shader. Every edit of an
 * appearance only sets values here, so it shows in the next frame.
 */
import * as THREE from 'three'
import type { Appearance, TextureMapping, TextureRef } from '../../../shared/tools.gen'
import type { DecalLook } from '../protocol'
import { cartoonShader, followCartoon } from './cartoon'
import { MAPPING_GLSL, mappingValues } from './texture-mapping'
import type { TextureKind, TextureStore } from './textures'

/** `Appearance::default()` in the core: what a face without an appearance shows. */
export const DEFAULT_LOOK: Appearance = { name: 'Default' }

/** Rise of a height map from black to white, in tiles, at a bump scale of 1. */
const BUMP_RELIEF = 0.03

/** How solid a body or decal is while something else matters more. */
const FAINT = 0.35

const VERTEX_PARS = /* glsl */ `
varying vec3 vMapPosition;
varying vec3 vMapNormal;
varying vec2 vMapSurface;
`
const VERTEX_MAIN = /* glsl */ `
vMapPosition = position;
vMapNormal = normal;
vMapSurface = uv;
`

/** Where this pixel falls in the texture, and how far its neighbours are. */
const FRAGMENT_PARS = /* glsl */ `
varying vec3 vMapPosition;
varying vec3 vMapNormal;
varying vec2 vMapSurface;
uniform Mapping mapping;
uniform sampler2D colorImage;
vec3 outward() {
#ifdef FLAT_SHADED
  vec3 n = normalize(cross(dFdx(vMapPosition), dFdy(vMapPosition)));
  return gl_FrontFacing ? n : -n;
#else
  return normalize(vMapNormal);
#endif
}
`
const LAY_TEXTURE = /* glsl */ `
vec3 mapNormal = outward();
vec2 tile = mapUv(mapping, vMapPosition, mapNormal, vMapSurface);
vec2 tileX = mapStep(mapping, vMapPosition, mapNormal, dFdx(vMapPosition), dFdx(vMapSurface));
vec2 tileY = mapStep(mapping, vMapPosition, mapNormal, dFdy(vMapPosition), dFdy(vMapSurface));
`

const APPEARANCE_PARS = /* glsl */ `
uniform sampler2D normalImage;
uniform sampler2D bumpImage;
uniform float normalStrength;
uniform float bumpStrength;
`
const APPEARANCE_COLOR = /* glsl */ `
${LAY_TEXTURE}
#ifdef COLOR_IMAGE
diffuseColor.rgb *= textureGrad(colorImage, tile, tileX, tileY).rgb;
#endif
`
const APPEARANCE_NORMAL = /* glsl */ `
#if defined(NORMAL_IMAGE) || defined(BUMP_IMAGE)
{
#ifdef NORMAL_IMAGE
  vec3 lean = textureGrad(normalImage, tile, tileX, tileY).xyz * 2.0 - 1.0;
  lean.xy *= normalStrength;
#else
  vec2 texel = 1.0 / vec2(textureSize(bumpImage, 0));
  vec2 right = vec2(texel.x, 0.0);
  vec2 up = vec2(0.0, texel.y);
  vec2 rise = vec2(
    textureGrad(bumpImage, tile + right, tileX, tileY).x
      - textureGrad(bumpImage, tile - right, tileX, tileY).x,
    textureGrad(bumpImage, tile + up, tileX, tileY).x
      - textureGrad(bumpImage, tile - up, tileX, tileY).x) * 0.5 / texel;
  vec3 lean = vec3(-rise * bumpStrength, 1.0);
#endif
  // The directions the image's right and up run over the surface.
  vec3 ex = dFdx(-vViewPosition);
  vec3 ey = dFdy(-vViewPosition);
  vec3 a = cross(ey, normal);
  vec3 b = cross(normal, ex);
  vec3 t = a * tileX.x + b * tileY.x;
  vec3 s = a * tileX.y + b * tileY.y;
  float longest = max(dot(t, t), dot(s, s));
  if (longest > 0.0)
    normal = normalize((t * lean.x + s * lean.y) * faceDirection * inversesqrt(longest) + normal * lean.z);
}
#endif
`

const DECAL_PARS = /* glsl */ `
uniform vec4 maskColor;
`
const DECAL_COLOR = /* glsl */ `
${LAY_TEXTURE}
tile += 0.5;
vec4 image = textureGrad(colorImage, tile, tileX, tileY);
#ifdef MASK_ALPHA
diffuseColor.a *= image.a;
#endif
#ifdef MASK_COLOR
// Distances are between sRGB values, 1 from black to white.
float unlike = distance(sRGBTransferOETF(image).rgb, maskColor.rgb) / sqrt(3.0) - maskColor.a;
diffuseColor.a *= clamp(unlike / max(fwidth(unlike), 1.0 / 255.0), 0.0, 1.0);
#endif
if (any(lessThan(tile, vec2(0.0))) || any(greaterThan(tile, vec2(1.0)))
  || !decalFaces(mapping, mapNormal) || diffuseColor.a <= 0.0) discard;
diffuseColor.rgb *= image.rgb;
`

type Images = { colorImage: TextureKind; normalImage: TextureKind; bumpImage: TextureKind }
const IMAGES: Images = { colorImage: 'color', normalImage: 'normal', bumpImage: 'bump' }

/** A physical material that lays images on by a mapping. */
abstract class MappedMaterial extends THREE.MeshPhysicalMaterial {
  protected readonly values = {
    mapping: { value: mappingValues({}) },
    colorImage: { value: null as THREE.Texture | null },
    normalImage: { value: null as THREE.Texture | null },
    bumpImage: { value: null as THREE.Texture | null },
    normalStrength: { value: 1 },
    bumpStrength: { value: BUMP_RELIEF },
    maskColor: { value: new THREE.Vector4() },
  }
  private readonly refs: Partial<Record<keyof Images, string>> = {}

  constructor(
    private readonly textures: TextureStore,
    private readonly shader: { name: string; pars: string; color: string; normal: string },
  ) {
    super({ side: THREE.DoubleSide, polygonOffset: true })
  }

  override onBeforeCompile(p: THREE.WebGLProgramParametersWithUniforms): void {
    if ('CARTOON' in this.defines!) cartoonShader(p)
    if (!('MAPPED' in this.defines!)) return
    Object.assign(p.uniforms, this.values)
    const { pars, color, normal } = this.shader
    p.vertexShader = p.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`)
    p.fragmentShader = p.fragmentShader
      .replace('#include <common>', `#include <common>\n${MAPPING_GLSL}${FRAGMENT_PARS}${pars}`)
      .replace('#include <map_fragment>', color)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`)
  }

  override customProgramCacheKey(): string {
    return 'MAPPED' in this.defines! ? this.shader.name : 'plain'
  }

  override onBeforeRender(_renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    followCartoon(this, scene)
  }

  /** Turn parts of the shader on or off. */
  protected define(on: Record<string, boolean>): void {
    for (const [name, wanted] of Object.entries(on)) {
      if (name in this.defines! === wanted) continue
      if (wanted) this.defines![name] = ''
      else delete this.defines![name]
      this.needsUpdate = true
    }
  }

  protected lay(mapping: TextureMapping | undefined): void {
    this.values.mapping.value = mappingValues(mapping ?? {})
  }

  protected image(slot: keyof Images, image: TextureRef | null | undefined, once = false): void {
    const ref = image ? JSON.stringify(image) : undefined
    if (ref === this.refs[slot]) return
    const before = this.values[slot].value
    this.refs[slot] = ref
    this.values[slot].value = image ? this.textures.use(image, IMAGES[slot], once) : null
    if (before) this.textures.release(before)
  }

  /** Blend with what is behind when not fully solid. */
  protected solidity(opacity: number, blended = opacity < 1): void {
    this.opacity = opacity
    if (this.transparent === blended) return
    this.transparent = blended
    this.depthWrite = !blended
    this.needsUpdate = true
  }

  /** Hand the images back and free the shader. */
  free(): void {
    for (const slot of Object.keys(IMAGES) as (keyof Images)[]) this.image(slot, null)
    this.dispose()
  }
}

export class AppearanceMaterial extends MappedMaterial {
  private look: Appearance = DEFAULT_LOOK
  private dimmed = false

  /** `facets` is for mesh bodies, which have no surface to map textures along. */
  constructor(
    textures: TextureStore,
    look: Appearance,
    private readonly facets = false,
  ) {
    super(textures, {
      name: 'appearance',
      pars: APPEARANCE_PARS,
      color: APPEARANCE_COLOR,
      normal: APPEARANCE_NORMAL,
    })
    this.flatShading = facets
    this.polygonOffsetFactor = this.polygonOffsetUnits = 1
    this.set(look)
  }

  set(look: Appearance): void {
    this.look = look
    this.color.setRGB(...(look.color ?? [0.72, 0.74, 0.78]), THREE.SRGBColorSpace)
    this.metalness = look.metalness ?? 0
    this.roughness = look.roughness ?? 0.5
    this.ior = look.ior ?? 1.5
    this.clearcoat = look.clearcoat ?? 0
    this.clearcoatRoughness = look.clearcoat_roughness ?? 0
    this.emissive.setRGB(...(look.emissive ?? [0, 0, 0]), THREE.SRGBColorSpace)
    this.emissiveIntensity = look.emissive_strength ?? 1
    this.image('colorImage', look.texture)
    this.image('normalImage', look.normal_map)
    // A normal map says the same and more.
    const bump = look.normal_map ? null : look.bump_map
    this.image('bumpImage', bump)
    this.values.normalStrength.value = look.normal_scale ?? 1
    this.values.bumpStrength.value = (look.bump_scale ?? 1) * BUMP_RELIEF
    const { mapping } = look
    const surface = (mapping?.kind ?? 'surface') === 'surface'
    this.lay(this.facets && surface ? { ...mapping, kind: 'box' } : mapping)
    this.define({
      MAPPED: !!(look.texture || look.normal_map || bump),
      COLOR_IMAGE: !!look.texture,
      NORMAL_IMAGE: !!look.normal_map,
      BUMP_IMAGE: !!bump,
    })
    this.solid()
  }

  get appearance(): Appearance {
    return this.look
  }

  /** See through it, while a preview is shown. */
  dim(on: boolean): void {
    this.dimmed = on
    this.solid()
  }

  private solid(): void {
    this.solidity((this.look.opacity ?? 1) * (this.dimmed ? FAINT : 1))
    this.transmission = this.dimmed ? 0 : (this.look.transmission ?? 0)
  }
}

/** The image of a decal, over the faces it is on. */
export class DecalMaterial extends MappedMaterial {
  private strength = 1

  constructor(
    textures: TextureStore,
    private readonly faint: boolean,
  ) {
    super(textures, { name: 'decal', pars: DECAL_PARS, color: DECAL_COLOR, normal: '' })
    // In front of the faces, which are pushed back by 1, but behind their edges.
    this.polygonOffsetFactor = this.polygonOffsetUnits = 0.5
    this.forceSinglePass = true
    this.roughness = 0.5
  }

  set(decal: DecalLook): void {
    this.image('colorImage', decal.image, true)
    this.lay(decal.mapping)
    const { mask } = decal
    if (mask.type === 'color') this.values.maskColor.value.set(...mask.color, mask.tolerance)
    this.define({
      MAPPED: true,
      MASK_ALPHA: mask.type === 'image_alpha',
      MASK_COLOR: mask.type === 'color',
    })
    this.strength = decal.opacity * (this.faint ? FAINT : 1)
    this.solidity(this.strength, true)
  }

  /** Nothing shows until the image is there. */
  override onBeforeRender(): void {
    this.opacity = this.values.colorImage.value?.userData.loaded ? this.strength : 0
  }
}
