/**
 * Images brought into the document while a panel is open. The core stores one
 * as soon as it is chosen, which is a step of its own to undo; Cancel takes
 * back the ones the panel brought in.
 */
import { useEffect } from 'react'
import type { TextureRef } from '../../../shared/tools.gen'
import type { TextureInfo } from '../protocol'
import { useStore } from '../store'

const revision = () => useStore.getState().snapshot?.revision ?? -1

/** The document's revision before and after each import. */
let imports: { before: number; after: number }[] = []

/** Bring in a PNG or JPEG file; null when cancelled or refused. */
export async function importTexture(stored: TextureInfo[]): Promise<TextureRef | null> {
  const path = await window.openforge.openDialog('image')
  if (!path) return null
  const before = revision()
  const r = await useStore.getState().editDisplay('appearance.texture.add', { path })
  const added = (r as { texture?: { id: string } } | null)?.texture
  if (!r || !added) return null
  // An image that is there already changes nothing.
  if (!stored.some((t) => t.id === added.id)) imports.push({ before, after: r.revision })
  return { type: 'stored', id: added.id }
}

/** For a panel with images: what its Cancel calls to take its imports back. */
export function useImports(): () => Promise<void> {
  useEffect(() => {
    imports = []
  }, [])
  return undoImports
}

async function undoImports(): Promise<void> {
  const mine = imports
  imports = []
  // Only while nothing else was done since: undo takes back the last step.
  let last = revision()
  for (const { before, after } of mine.reverse()) {
    if (after !== last) return
    if (!(await useStore.getState().run('doc.undo'))) return
    last = before
  }
}
