/**
 * What parts look like: the materials of an appearance table, and decals.
 * Both follow a new look from the core in place, over the mesh that is drawn.
 */
import * as THREE from 'three'
import type { Appearance } from '../../../shared/tools.gen'
import type { AssemblyLook, DecalLook, PartLook } from '../protocol'
import { DEFAULT_APPEARANCE, decodeU32 } from '../protocol'
import { AppearanceMaterial, DEFAULT_LOOK, DecalMaterial } from './appearance-material'
import { withCartoon } from './cartoon'
import { faceRuns } from './edge-lines'
import { freeShared, sharedGeometry } from './overlay-materials'
import { showShadows } from './surface-effects'
import type { TextureStore } from './textures'

/** One material per entry of an appearance table, kept while entries change. */
export class LookMaterials {
  /** For faces without an appearance. */
  readonly base: AppearanceMaterial
  table: AppearanceMaterial[] = []
  private dimmed = false

  constructor(
    private readonly textures: TextureStore,
    look: Appearance = DEFAULT_LOOK,
  ) {
    this.base = new AppearanceMaterial(textures, look)
  }

  set(table: Appearance[]): void {
    for (const m of this.table.splice(table.length)) m.free()
    table.forEach((look, i) => {
      const known = this.table[i]
      if (known) known.set(look)
      else {
        const m = new AppearanceMaterial(this.textures, look)
        m.dim(this.dimmed)
        this.table.push(m)
      }
    })
  }

  dim(on: boolean): void {
    this.dimmed = on
    for (const m of [this.base, ...this.table]) m.dim(on)
  }

  free(): void {
    this.set([])
    this.base.free()
  }
}

/** Table entry per face, or `DEFAULT_APPEARANCE`; it may run on past the mesh's faces. */
export const faceTable = (look: PartLook | undefined): Uint32Array =>
  look ? decodeU32(look.face_appearance) : new Uint32Array()

/** The entry most of `faces` have, for cuts through what they belong to. */
export function mainLook(
  look: PartLook | undefined,
  table: Uint32Array,
  faces: Iterable<number>,
): Appearance | null {
  const votes = new Map<number, number>()
  for (const f of faces) {
    const entry = table[f] ?? DEFAULT_APPEARANCE
    votes.set(entry, (votes.get(entry) ?? 0) + 1)
  }
  const [most] = [...votes].sort((a, b) => b[1] - a[1])
  return look?.appearance_table[most?.[0] ?? DEFAULT_APPEARANCE] ?? null
}

/** The material slot of a face when `[base, ...table]` are its mesh's materials. */
export const tableSlot = (faces: Uint32Array, face: number): number =>
  (faces[face] ?? DEFAULT_APPEARANCE) === DEFAULT_APPEARANCE ? 0 : faces[face]! + 1

interface DecalMesh {
  geometry: THREE.BufferGeometry
  /** As it is, and faint. */
  materials: [DecalMaterial, DecalMaterial]
  faces: Set<number>
  hidden: boolean
}

/** How a decal shows on a face. */
export type DecalState = 'full' | 'faint' | null

/**
 * A part's decals: overlays that share the buffers of its mesh. Later ones
 * are on top. Their materials last while the mesh is replaced.
 */
export class DecalSet {
  private decals: DecalMesh[] = []
  private mesh: THREE.BufferGeometry | null = null
  private faceRanges: Uint32Array = new Uint32Array()

  constructor(private readonly textures: TextureStore) {}

  /** Follow new decals on `mesh`; true when `objects` must be placed again. */
  set(decals: DecalLook[], mesh: THREE.BufferGeometry, faceRanges: Uint32Array): boolean {
    const before = this.decals.length
    const moved = mesh !== this.mesh
    this.mesh = mesh
    this.faceRanges = faceRanges
    for (const d of this.decals.splice(decals.length)) this.drop(d)
    decals.forEach((look, i) => {
      let d = this.decals[i]
      if (!d) {
        const materials: DecalMesh['materials'] = [
          new DecalMaterial(this.textures, false),
          new DecalMaterial(this.textures, true),
        ]
        d = { geometry: sharedGeometry(mesh), materials, faces: new Set(), hidden: false }
        this.decals.push(d)
      } else if (moved) {
        freeShared(d.geometry)
        d.geometry = sharedGeometry(mesh)
      }
      for (const m of d.materials) m.set(look)
      d.faces = new Set(look.face_indices)
      d.hidden = look.hidden
    })
    this.show(() => 'full')
    return moved || this.decals.length !== before
  }

  /** Choose how decals show face by face. */
  show(state: (face: number) => DecalState): void {
    for (const d of this.decals) {
      d.geometry.clearGroups()
      const slot = (f: number) => {
        const s = d.hidden || !d.faces.has(f) ? null : state(f)
        return s && (s === 'full' ? 0 : 1)
      }
      for (const r of faceRuns(this.faceRanges, slot)) d.geometry.addGroup(r.start, r.count, r.slot)
    }
  }

  /** Meshes to put in a group placed like the part; `faint` shows all of it faint. */
  objects(faint = false): THREE.Object3D[] {
    return this.decals.map((d, i) => {
      const mesh = showShadows(
        new THREE.Mesh(d.geometry, faint ? [d.materials[1]] : [...d.materials]),
      )
      // After the model's see-through faces, in the document's order.
      mesh.renderOrder = 0.1 + i * 1e-4
      mesh.raycast = () => {}
      mesh.userData.decal = i
      return mesh
    })
  }

  private drop(d: DecalMesh): void {
    freeShared(d.geometry)
    for (const m of d.materials) m.free()
  }

  free(): void {
    for (const d of this.decals.splice(0)) this.drop(d)
    this.mesh = null
  }
}

/** One part's look in an assembly, shared by its instances. */
class ComponentPart {
  readonly materials: LookMaterials
  /** Null for the default. */
  main: Appearance | null = null
  readonly decals: DecalSet

  constructor(
    textures: TextureStore,
    private readonly mesh: THREE.BufferGeometry,
    private readonly faceRanges: Uint32Array,
  ) {
    this.materials = new LookMaterials(textures)
    this.decals = new DecalSet(textures)
  }

  set(look: PartLook | undefined): void {
    this.materials.set(look?.appearance_table ?? [])
    this.decals.set(look?.decals ?? [], this.mesh, this.faceRanges)
    const faces = faceTable(look)
    this.main = mainLook(look, faces, Array(this.faceRanges.length - 1).keys())
    this.mesh.clearGroups()
    for (const r of faceRuns(this.faceRanges, (f) => tableSlot(faces, f)))
      this.mesh.addGroup(r.start, r.count, r.slot)
  }

  free(): void {
    this.materials.free()
    this.decals.free()
  }
}

/** A selected component's colour. */
const TINT = 0x93b4f5

/** The looks of an assembly's components: their parts' own, or an override for all of one. */
export class ComponentLooks {
  private readonly parts = new Map<string, ComponentPart>()
  /** Overrides, and for the base components derived from a pattern or mirror. */
  private readonly overrides: LookMaterials
  private table: Record<string, number> = {}
  private readonly tinted = tint(false)
  private readonly glass = tint(true)
  private readonly unshaded = new THREE.MeshBasicMaterial({
    visible: false,
    side: THREE.DoubleSide,
  })

  constructor(private readonly textures: TextureStore) {
    this.overrides = new LookMaterials(textures, {
      name: 'Derived',
      color: [0xc9 / 255, 0xd1 / 255, 0xd9 / 255],
    })
  }

  /** Take in a part's own look, as its mesh arrives. */
  setPart(
    key: string,
    mesh: THREE.BufferGeometry,
    faceRanges: Uint32Array,
    look: PartLook | undefined,
  ): void {
    let part = this.parts.get(key)
    if (!part) this.parts.set(key, (part = new ComponentPart(this.textures, mesh, faceRanges)))
    part.set(look)
  }

  dropPart(key: string): void {
    this.parts.get(key)?.free()
    this.parts.delete(key)
  }

  setOverrides(look: AssemblyLook | undefined): void {
    this.overrides.set(look?.appearance_table ?? [])
    this.table = look?.component_appearance ?? {}
  }

  /** The materials of the component `id`, made of `part`. */
  material(
    id: string,
    part: string,
    how: { selected: boolean; unshaded: boolean; derived: boolean },
  ): THREE.Material | THREE.Material[] {
    // Without shading only a selection tints the faces, and lines show through it.
    if (how.unshaded) return how.selected ? this.glass : this.unshaded
    if (how.selected) return this.tinted
    const override = this.overrides.table[this.table[id] ?? -1]
    if (override) return override
    const { base, table } = this.parts.get(part)!.materials
    return [how.derived ? this.overrides.base : base, ...table]
  }

  /** What a cut through the component looks like. */
  look(id: string, part: string, derived: boolean): Appearance {
    const override = this.overrides.table[this.table[id] ?? -1]
    if (override) return override.appearance
    const { main, materials } = this.parts.get(part)!
    return main ?? (derived ? this.overrides.base : materials.base).appearance
  }

  /** The part's decals, which stay on over an override. */
  decals(part: string, faint: boolean): THREE.Object3D[] {
    return this.parts.get(part)?.decals.objects(faint) ?? []
  }
}

function tint(glass: boolean): THREE.Material {
  const material = new THREE.MeshStandardMaterial({
    color: TINT,
    metalness: 0.05,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    side: THREE.DoubleSide,
    transparent: glass,
    opacity: glass ? 0.35 : 1,
    depthWrite: !glass,
  })
  return withCartoon(material)
}
