/** Finding the mesh faces that references name, without asking the core for each. */
import type { Ref } from '../protocol'

/** More references than this are looked up in the names of all faces at once. */
const FEW = 4

type Names = (string | null)[]

export interface FaceSource {
  /** The faces of each body, by index. */
  bodies: { id: string; faces: number[] }[]
  /** The name of every face, by index: one call to the core. */
  names: () => Promise<Names>
  /** Ask the core for one face: it also finds a piece of a face that was split. */
  locate: (ref: Ref) => Promise<number | null>
}

/** The face each reference names now, or null. */
export async function findFaces(
  refs: Ref[],
  { bodies, names, locate }: FaceSource,
): Promise<(number | null)[]> {
  if (refs.length <= FEW) return Promise.all(refs.map(locate))
  const all = await names()
  const byName = new Map<string, number>()
  all.forEach((name, i) => {
    if (name !== null && !byName.has(name)) byName.set(name, i)
  })
  // Bodies may share a name, so theirs are looked up within the body.
  const wanted = new Set(refs.flatMap((r) => (r.type === 'body_topology' ? [r.body] : [])))
  const inBody = new Map(
    bodies
      .filter((b) => wanted.has(b.id))
      .map((b) => [b.id, new Map(b.faces.map((f) => [all[f], f] as const))] as const),
  )
  return Promise.all(
    refs.map((r) => {
      const found =
        r.type === 'face'
          ? byName.get(r.name)
          : r.type === 'body_topology' && r.kind === 'face'
            ? inBody.get(r.body)?.get(r.name)
            : undefined
      return found ?? locate(r)
    }),
  )
}
