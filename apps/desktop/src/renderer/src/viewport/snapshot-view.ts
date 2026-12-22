/**
 * Showing a snapshot: its orientation, display style, section and which
 * bodies or components it hides. The view shows it over the document's own
 * settings, which stay as they are; nothing is rebuilt.
 */
import { useMemo } from 'react'
import { create } from 'zustand'
import type { AsmScene, DisplaySettings, Scene, SnapshotData } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from './active'
import { useCameraView } from './camera-view'
import {
  DEFAULT_STYLE,
  documentDisplay,
  documentGeneration,
  showStyle,
  useViewStyle,
} from './display-state'
import { applySection, currentSection, leaveSection } from './view-section'

interface Shown {
  id: number
  /** Bodies hidden in a part, components in an assembly, in place of the document's. */
  hidden: string[]
  hiddenComponents: string[][]
}

/** The snapshot on show, if any. */
export const useShownSnapshot = create<{ shown: Shown | null }>(() => ({ shown: null }))

const inside = (key: string[], component: string[]) => component.every((k, i) => key[i] === k)

/** The part as the view shows it. */
export function useShownScene(scene: Scene | null): Scene | null {
  const shown = useShownSnapshot((s) => s.shown)
  return useMemo(() => {
    if (!scene || !shown) return scene
    const show = <T extends { id: string; hidden: boolean }>(b: T): T => {
      const hidden = shown.hidden.includes(b.id)
      return b.hidden === hidden ? b : { ...b, hidden }
    }
    return { ...scene, bodies: scene.bodies.map(show), meshes: scene.meshes?.map(show) }
  }, [scene, shown])
}

/** The assembly as the view shows it. */
export function useShownAssembly(scene: AsmScene | null): AsmScene | null {
  const shown = useShownSnapshot((s) => s.shown)
  return useMemo(() => {
    if (!scene || !shown) return scene
    const instances = scene.instances.map((i) => ({
      ...i,
      hidden: shown.hiddenComponents.some((c) => inside(i.key, c)),
    }))
    return { ...scene, instances }
  }, [scene, shown])
}

/** The display settings the view shows: not the camera it looks through, which would be in the way. */
export function useShownDisplay(display: DisplaySettings | undefined): DisplaySettings | undefined {
  const id = useCameraView((s) => s.id)
  return useMemo(
    () =>
      display && id !== null
        ? { ...display, cameras: display.cameras.filter((c) => c.id !== id) }
        : display,
    [display, id],
  )
}

/** What the document itself hides. */
function documentHidden(s: ReturnType<typeof useStore.getState>) {
  const components: string[][] = []
  for (const { key, hidden } of s.assembly ? (s.asmScene?.instances ?? []) : [])
    if (hidden && !components.some((c) => inside(key, c))) components.push(key)
  return {
    hidden: s.assembly ? [] : (s.scene?.bodies ?? []).filter((b) => b.hidden).map((b) => b.id),
    hiddenComponents: components,
  }
}

/** The view's state as a snapshot stores it. */
export function captureSnapshot() {
  const engine = activeEngine()
  if (!engine) return null
  const s = useStore.getState()
  const { hidden, hiddenComponents } = useShownSnapshot.getState().shown ?? documentHidden(s)
  return {
    pose: engine.viewCamera.pose(engine.viewCamera.settled),
    thumbnail: engine.thumbnail(),
    style: useViewStyle.getState().style,
    section: currentSection(),
    ...(s.assembly ? { hidden_components: hiddenComponents } : { hidden }),
  }
}

export function showSnapshot(s: SnapshotData): void {
  useStore.setState({ activeView3d: null })
  useShownSnapshot.setState({
    shown: { id: s.id, hidden: s.hidden ?? [], hiddenComponents: s.hidden_components ?? [] },
  })
  activeEngine()?.goToPose(s.pose)
  showStyle(s.style)
  applySection(s.section)
}

/** Back to the document's own display settings, from the same place. */
export function leaveSnapshot(): void {
  if (!useShownSnapshot.getState().shown) return
  useShownSnapshot.setState({ shown: null })
  showStyle(documentDisplay(useStore.getState())?.style ?? DEFAULT_STYLE)
  leaveSection()
}

// Hiding or showing something in the document, showing a 3D view or opening
// another document takes the view back.
useStore.subscribe((now, was) => {
  const { shown } = useShownSnapshot.getState()
  if (!shown) return
  const gone = !documentDisplay(now)?.snapshots.some((s) => s.id === shown.id)
  const other = documentGeneration(now) !== documentGeneration(was) || !!now.drawing
  const rehidden =
    (now.scene !== was.scene || now.asmScene !== was.asmScene) &&
    JSON.stringify(documentHidden(now)) !== JSON.stringify(documentHidden(was))
  if (now.activeView3d !== null || other) useShownSnapshot.setState({ shown: null })
  else if (rehidden) {
    // The style stays, but not a section that nothing marks as the snapshot's.
    useShownSnapshot.setState({ shown: null })
    leaveSection()
  } else if (gone) leaveSnapshot()
})
