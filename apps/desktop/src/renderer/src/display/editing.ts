/** Opening the appearance and decal panels. */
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

export function editAppearance(places: Place[], look: Appearance): void {
  current = { places, look }
  // A new variant starts the panel afresh.
  useStore.getState().openPanel({ type: 'appearance', variant: String(++opened) })
}

export const appearanceEdit = (): AppearanceEdit | null => current

/** Edit a decal, or make a new one. */
export const openDecal = (id?: number): void =>
  useStore.getState().openPanel({ type: 'decal', variant: id === undefined ? 'new' : String(id) })
