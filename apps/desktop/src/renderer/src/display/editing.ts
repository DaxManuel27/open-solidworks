/** Opening the appearance and decal panels. */
import { useEffect } from 'react'
import type { Appearance } from '../../../shared/tools.gen'
import { useStore } from '../store'
import type { Place } from './places'

/** What the appearance panel edits. */
export interface AppearanceEdit {
  places: Place[]
  look: Appearance
}

let current: AppearanceEdit | null = null
let opened = 0

/** The selection's colour would hide what is edited. */
function unselect(): void {
  const s = useStore.getState()
  if (s.assembly) s.selectComponents([])
  s.clearSelection()
}

export function editAppearance(places: Place[], look: Appearance): void {
  current = { places, look }
  unselect()
  // A new variant starts the panel afresh.
  useStore.getState().openPanel({ type: 'appearance', variant: String(++opened) })
}

/** While on, nothing lights up under the cursor or is selected: its colour would hide the look. */
export function useCalm(on: boolean): void {
  useEffect(() => {
    if (!on) return
    const s = useStore.getState()
    s.setPickTarget({ kinds: [], onPick: () => {} })
    s.setAsmTarget({ kinds: [], onPick: () => {} })
    void s.setHighlights([])
    return () => {
      s.setPickTarget(null)
      s.setAsmTarget(null)
    }
  }, [on])
}

export const appearanceEdit = (): AppearanceEdit | null => current

/** Edit a decal, or make a new one, on the selected faces to begin with. */
export function openDecal(id?: number): void {
  if (id !== undefined) unselect()
  useStore.getState().openPanel({ type: 'decal', variant: id === undefined ? 'new' : String(id) })
}
