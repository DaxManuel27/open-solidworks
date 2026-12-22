/**
 * How the view shows the model: its display style, and the types of entity
 * it hides. Both are stored in the document.
 */
import { create } from 'zustand'
import type { HiddenTypesPatch, ModelDisplayStyle } from '../../../shared/tools.gen'
import type { DisplaySettings } from '../protocol'
import { useStore } from '../store'

type State = ReturnType<typeof useStore.getState>

export const DEFAULT_STYLE: ModelDisplayStyle = 'shaded_with_edges'

export const STYLE_NAMES: Record<ModelDisplayStyle, string> = {
  shaded_with_edges: 'Shaded with Edges',
  shaded: 'Shaded',
  hidden_lines_removed: 'Hidden Lines Removed',
  hidden_lines_visible: 'Hidden Lines Visible',
  wireframe: 'Wireframe',
}

/**
 * The style the view shows now. It follows the document's, but a 3D view may
 * leave it unlike the stored one, as it may the camera.
 */
export const useViewStyle = create<{ style: ModelDisplayStyle }>(() => ({ style: DEFAULT_STYLE }))

export function documentDisplay(s: State): DisplaySettings | undefined {
  return (s.assembly ?? s.snapshot)?.display
}

/** Changes when another document opens. */
export function documentGeneration(s: State): string | undefined {
  return (s.assembly ?? s.snapshot)?.generation
}

export const showStyle = (style: ModelDisplayStyle) => useViewStyle.setState({ style })

/** Change the view's display style, stored with the document. */
export function chooseStyle(style: ModelDisplayStyle): void {
  showStyle(style)
  const s = useStore.getState()
  if (documentDisplay(s)) void s.editDisplay('display.options.set', { style })
}

export type EntityType = Exclude<keyof HiddenTypesPatch, 'all'>

/** Whether entities of a type are shown; nothing is while no document is open. */
export function typeShown(display: DisplaySettings | undefined, type: EntityType): boolean {
  const hidden = display?.hidden_types
  return !!hidden && !hidden.all && !hidden[type]
}
