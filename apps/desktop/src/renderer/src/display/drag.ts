/** Dragging appearances from the Display tab onto the model. */
import type { Chosen } from './places'

const TYPE = 'application/x-openforge-appearance'

export function startDrag(e: React.DragEvent, name: string, chosen: Chosen): void {
  e.dataTransfer.setData(TYPE, JSON.stringify({ name, chosen }))
  e.dataTransfer.effectAllowed = 'copy'
}

/** Whether an appearance is dragged; what it is can only be read when it is dropped. */
export const isAppearance = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes(TYPE)

export function dropped(e: DragEvent): { name: string; chosen: Chosen } | null {
  const data = e.dataTransfer?.getData(TYPE)
  return data ? (JSON.parse(data) as { name: string; chosen: Chosen }) : null
}
