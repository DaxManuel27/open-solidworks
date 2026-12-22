/**
 * Navigation state the toolbars show and set: the active navigation tool,
 * and what the current view's camera can do. The camera itself lives in
 * `ViewCamera`; this only mirrors what the UI has to redraw for.
 */
import { create } from 'zustand'
import type { NavTools } from './nav-tools'
import type { Panes } from './panes'
import type { ViewCamera } from './view-camera'

/** A tool that takes over dragging in the viewport until it is done or cancelled. */
export type NavTool = 'zoom_area' | 'rotate_about' | 'roll'

interface NavigationState {
  tool: NavTool | null
  /** The viewport's tools, while one is open. */
  tools: NavTools | null
  /** The active viewport's camera. */
  view: ViewCamera | null
  panes: Panes | null
  canGoBack: boolean
  perspective: boolean
}

export const useNavigation = create<NavigationState>(() => ({
  tool: null,
  tools: null,
  view: null,
  panes: null,
  canGoBack: false,
  perspective: false,
}))

/** Have the commands act on the active one of `panes`. Returns the way to let go of them. */
export function attachNavigation(panes: Panes, tools: NavTools): () => void {
  const sync = () => {
    const { view } = panes
    const { canGoBack, perspective } = view
    const s = useNavigation.getState()
    if (s.view !== view || s.canGoBack !== canGoBack || s.perspective !== perspective)
      useNavigation.setState({ view, canGoBack, perspective })
  }
  useNavigation.setState({ panes, tools, tool: null })
  sync()
  const stop = panes.subscribe(sync)
  return () => {
    stop()
    useNavigation.setState({
      view: null,
      panes: null,
      tools: null,
      tool: null,
      canGoBack: false,
      perspective: false,
    })
  }
}

/** Start a tool, or put it away if it is the active one. */
export function toggleNavTool(tool: NavTool): void {
  const { tool: active, tools } = useNavigation.getState()
  tools?.start(active === tool ? null : tool)
}
