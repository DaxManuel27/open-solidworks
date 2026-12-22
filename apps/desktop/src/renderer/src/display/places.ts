/** What appearances are put on: faces, features, bodies and the part, or components. */
import { useEffect, useState } from 'react'
import type { Appearance, AppearanceTarget } from '../../../shared/tools.gen'
import { call } from '../core'
import { componentIndex, componentName } from '../panels/asm-common'
import type { AsmSnapshot, DecalLook, Ref, Snapshot, TextureInfo } from '../protocol'
import { useStore } from '../store'
import { findFaces } from './face-index'

type PartPlace = Exclude<AppearanceTarget, { type: 'face' }> | { type: 'face'; face: Ref }
export type Place = PartPlace | { type: 'component'; component: string[] }

/** An appearance and one place it was put on. */
export interface Use {
  place: Place
  appearance: Appearance
  /** The place is gone from the model for now. */
  missing: boolean
}

export interface Listing {
  uses: Use[]
  decals: DecalLook[]
  textures: TextureInfo[]
}

type State = ReturnType<typeof useStore.getState>

/** `appearance.list` for either kind of document. */
export async function fetchListing(): Promise<Listing> {
  const r = await call<{
    assignments?: { target: PartPlace; appearance: Appearance; missing: boolean }[]
    overrides?: { component: string[]; appearance: Appearance; missing: boolean }[]
    decals?: DecalLook[]
    textures: TextureInfo[]
  }>('appearance.list')
  const uses: Use[] = [
    ...(r.assignments ?? []).map(({ target, ...rest }) => ({ place: target, ...rest })),
    ...(r.overrides ?? []).map(({ component, ...rest }) => ({
      place: { type: 'component' as const, component },
      ...rest,
    })),
  ]
  return { uses, decals: r.decals ?? [], textures: r.textures }
}

/** The document's appearances, read again after every edit; null at first. */
export function useListing(): Listing | null {
  const version = useStore((s) => `${s.snapshot?.generation} ${s.snapshot?.revision}`)
  const [listing, setListing] = useState<Listing | null>(null)
  useEffect(() => {
    let live = true
    fetchListing().then(
      (l) => live && setListing(l),
      (e: Error) => live && useStore.getState().toast(e.message),
    )
    return () => {
      live = false
    }
  }, [version])
  return listing
}

/** Places as the parameters of `appearance.assign` and `.clear`. */
export function scopeOf(places: Place[]): { targets: Place[] } | { components: string[][] } {
  const components = places.flatMap((p) => (p.type === 'component' ? [p.component] : []))
  return components.length ? { components } : { targets: places }
}

export type Chosen = { library: string } | { appearance: Appearance }

export function assign(places: Place[], chosen: Chosen): Promise<Snapshot | AsmSnapshot | null> {
  return useStore.getState().editDisplay('appearance.assign', { ...scopeOf(places), ...chosen })
}

export function clear(places: Place[]): void {
  void useStore.getState().editDisplay('appearance.clear', scopeOf(places))
}

/** The name of a face, which starts with the feature that made it. */
export const faceName = (r: Ref): string | null =>
  r.type === 'face' || r.type === 'body_topology' ? r.name : null

const makerOf = (r: Ref): number | null => {
  const m = /^(\d+)\./.exec(faceName(r) ?? '')
  return m && Number(m[1])
}

export function placeLabel(
  s: Pick<State, 'snapshot' | 'scene' | 'assembly'>,
  place: Place,
): string {
  const feature = (id: number) => s.snapshot?.features.find((f) => f.id === id)?.name ?? `#${id}`
  switch (place.type) {
    case 'part':
      return 'Whole part'
    case 'body':
      return `Body: ${s.scene?.bodies.find((b) => b.id === place.body)?.name ?? place.body}`
    case 'feature':
      return `Feature: ${feature(place.id)}`
    case 'face': {
      const maker = makerOf(place.face)
      return maker === null ? 'Face' : `Face of ${feature(maker)}`
    }
    case 'component':
      return componentName(s.assembly, place.component)
  }
}

/** The places a picked face stands for, from the face itself to the whole part. */
export async function placesOfFace(index: number): Promise<Place[]> {
  const { ref } = await call<{ ref: Ref }>('select.ref', { kind: 'face', index })
  const { scene, snapshot } = useStore.getState()
  const maker = makerOf(ref)
  const body = scene?.bodies.find((b) => b.faces.includes(index))
  return [
    { type: 'face', face: ref },
    ...(snapshot?.features.some((f) => f.id === maker)
      ? [{ type: 'feature' as const, id: maker! }]
      : []),
    ...(body ? [{ type: 'body' as const, body: body.id }] : []),
    { type: 'part' },
  ]
}

/** A component and the subassemblies it is in, innermost first. */
export function placesOfComponent(key: string[]): Place[] {
  const known = componentIndex(useStore.getState().assembly)
  return key
    .map((_, i) => key.slice(0, key.length - i))
    .filter((k) => known.has(k.join('/')))
    .map((component) => ({ type: 'component', component }))
}

const unique = (places: Place[]): Place[] => [
  ...new Map(places.map((p) => [JSON.stringify(p), p])).values(),
]

export type Level = 'face' | 'feature' | 'body' | 'part'

/** Whether something is selected that an appearance can go on by itself. */
export const hasSelection = (s: State): boolean =>
  s.assembly
    ? s.asmComponents.length > 0 || s.asmSelection.some((x) => x.pick)
    : s.selection.some((x) => x.pick.kind === 'face')

/** The places at `level` that the selection stands for. */
export async function selectedPlaces(level: Level): Promise<Place[]> {
  const s = useStore.getState()
  if (s.assembly) {
    const keys = s.asmComponents.length
      ? s.asmComponents
      : s.asmSelection.flatMap((x) => (x.pick ? [x.pick.component] : []))
    return unique(keys.map((component) => ({ type: 'component', component })))
  }
  if (level === 'part') return [{ type: 'part' }]
  const faces = s.selection.flatMap(({ pick }) => (pick.kind === 'face' ? [pick.index] : []))
  if (!faces.length && level === 'feature' && s.treeSelection !== null)
    return [{ type: 'feature', id: s.treeSelection }]
  const all = await Promise.all(faces.map(placesOfFace))
  return unique(all.flatMap((places) => places.filter((p) => p.type === level)))
}

/** Mark places in the viewport. */
export async function showPlaces(places: Place[]): Promise<void> {
  const s = useStore.getState()
  if (s.assembly) {
    s.selectComponents(places.flatMap((p) => (p.type === 'component' ? [p.component] : [])))
    return
  }
  const faces = places.flatMap((p) => (p.type === 'face' ? [p.face] : []))
  // Not the faces themselves: it asks the core for each in turn.
  const current = await s.setHighlights([])
  const wide = places.filter((p) => p.type !== 'face')
  const asked = wide.some((p) => p.type === 'feature') ? faceNames() : undefined
  const [names, found] = await Promise.all([asked ?? [], locateFaces(faces, asked)])
  const indices = wide.flatMap((p) => {
    if (p.type === 'body') return s.scene?.bodies.find((b) => b.id === p.body)?.faces ?? []
    if (p.type === 'feature')
      return names.flatMap((name, i) => (name?.startsWith(`${p.id}.`) ? [i] : []))
    return s.scene?.bodies.flatMap((b) => b.faces) ?? []
  })
  // Something else may have been selected meanwhile.
  if (!current()) return
  const marked = [...new Set([...found.filter((i) => i !== null), ...indices])]
  useStore.setState({ highlights: marked.map((index) => ({ kind: 'face' as const, index })) })
}

/** The name of every face, by index. */
export async function faceNames(): Promise<(string | null)[]> {
  const { faces } = await call<{ faces: { ref: Ref }[] }>('doc.topology')
  return faces.map((f) => faceName(f.ref))
}

/** The mesh face each reference names now; `names` when they are known already. */
export const locateFaces = (
  refs: Ref[],
  names?: Promise<(string | null)[]>,
): Promise<(number | null)[]> =>
  findFaces(refs, {
    bodies: useStore.getState().scene?.bodies ?? [],
    names: () => names ?? faceNames(),
    locate: async (ref) => {
      try {
        return (await call<{ index: number } | null>('select.locate', { ref }))?.index ?? null
      } catch {
        return null
      }
    },
  })
