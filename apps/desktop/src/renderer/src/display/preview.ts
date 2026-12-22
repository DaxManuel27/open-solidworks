/**
 * Looks being tried out: what the viewport shows instead of the document's
 * own while a panel is open. The core hears of an edit only on OK.
 */
import { create } from 'zustand'
import type { Appearance } from '../../../shared/tools.gen'
import { call } from '../core'
import type { AssemblyLook, PartLook, Ref } from '../protocol'
import { decodeU32 } from '../protocol'
import { useStore } from '../store'
import { type Place, faceNames, fetchListing } from './places'

interface Preview {
  part: PartLook | null
  assembly: AssemblyLook | null
}
const NONE: Preview = { part: null, assembly: null }

export const useLookPreview = create<Preview>(() => NONE)

export const showLook = (look: Partial<Preview>): void =>
  useLookPreview.setState({ ...NONE, ...look })

type State = ReturnType<typeof useStore.getState>

export const partLook = (s: State): PartLook | undefined => s.snapshot?.look ?? s.scene?.look

/** The part's look as the viewport should show it. */
export function useShownLook(): PartLook | undefined {
  const own = useStore(partLook)
  return useLookPreview((p) => p.part) ?? own
}

export function useShownAssemblyLook(): AssemblyLook | undefined {
  const own = useStore((s) => s.assembly?.look)
  return useLookPreview((p) => p.assembly) ?? own
}

function encodeU32(values: Uint32Array): string {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

const text = (a: Appearance) => JSON.stringify(a)

/**
 * A way to show `places`, which all have `original`, in an edited appearance.
 * Equal appearances share one entry of a look's table, so the edited one gets
 * an entry of its own and only what these places decide moves to it.
 */
export async function appearancePreview(
  places: Place[],
  original: Appearance,
): Promise<(edited: Appearance) => void> {
  const s = useStore.getState()
  const chosen = new Set(places.map((p) => JSON.stringify(p)))
  const { uses } = await fetchListing()
  const equal = uses
    .filter((u) => text(u.appearance) === text(original))
    .map(({ place }) => ({ place, chosen: chosen.has(JSON.stringify(place)) }))

  if (s.assembly) {
    const { look } = s.assembly
    const slot = look.appearance_table.length
    // The innermost override of a component in this assembly wins.
    const overrides = uses.flatMap((u) =>
      u.place.type === 'component' ? [u.place.component.join('/')] : [],
    )
    const component_appearance = Object.fromEntries(
      Object.entries(look.component_appearance).map(([key, index]) => {
        const winner = overrides
          .filter((o) => key === o || key.startsWith(`${o}/`))
          .sort((a, b) => b.length - a.length)[0]
        const mine = equal.some(
          (e) => e.chosen && e.place.type === 'component' && e.place.component.join('/') === winner,
        )
        return [key, mine ? slot : index]
      }),
    )
    return (edited) =>
      showLook({
        assembly: {
          appearance_table: [...look.appearance_table, edited],
          component_appearance,
        },
      })
  }

  const look = partLook(s)
  if (!look) return () => {}
  const slot = look.appearance_table.length
  const shared = look.appearance_table.findIndex((a) => text(a) === text(original))
  const names = await faceNames()
  const bodies = s.scene?.bodies ?? []
  const faces = new Map<number, boolean>()
  for (const { place, chosen } of equal) {
    if (place.type !== 'face') continue
    const index = await faceIndex(place.face, names, bodies)
    if (index !== null) faces.set(index, chosen)
  }
  const part = equal.find((e) => e.place.type === 'part')?.chosen
  const ofBody = (id: string | undefined) =>
    equal.find((e) => e.place.type === 'body' && e.place.body === id)?.chosen ?? part
  const bodyOf = new Map(bodies.flatMap((b) => b.faces.map((f) => [f, b.id] as const)))
  const table = decodeU32(look.face_appearance).slice()
  table.forEach((index, f) => {
    if (index !== shared) return
    const maker = Number(/^(\d+)\./.exec(names[f] ?? '')?.[1])
    const mine =
      faces.get(f) ??
      equal.find((e) => e.place.type === 'feature' && e.place.id === maker)?.chosen ??
      ofBody(bodyOf.get(f))
    if (mine) table[f] = slot
  })
  const face_appearance = encodeU32(table)
  const mesh_appearance = Object.fromEntries(
    Object.entries(look.mesh_appearance).map(([id, index]) => [
      id,
      index === shared && ofBody(id) ? slot : index,
    ]),
  )
  return (edited) =>
    showLook({
      part: {
        ...look,
        appearance_table: [...look.appearance_table, edited],
        face_appearance,
        mesh_appearance,
      },
    })
}

async function faceIndex(
  ref: Ref,
  names: (string | null)[],
  bodies: { id: string; faces: number[] }[],
): Promise<number | null> {
  if (ref.type === 'body_topology') {
    const found = bodies.find((b) => b.id === ref.body)?.faces.find((f) => names[f] === ref.name)
    if (found !== undefined) return found
  }
  return locateFace(ref)
}

/** The mesh face a reference names now. */
export async function locateFace(ref: Ref): Promise<number | null> {
  try {
    return (await call<{ index: number } | null>('select.locate', { ref }))?.index ?? null
  } catch {
    return null
  }
}
