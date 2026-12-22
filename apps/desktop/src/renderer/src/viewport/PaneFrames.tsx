/** What the page draws over each viewport: its view cube, and a frame when there are several. */
import { type RefObject, useEffect, useRef, useSyncExternalStore } from 'react'
import { useStore } from '../store'
import { documentDisplay } from './display-state'
import type { Engine } from './engine'
import type { Panes } from './panes'
import { ViewCube } from './ViewCube'
import './panes.css'

const percent = (share: number) => `${share * 100}%`

export function PaneFrames({ panes }: { panes: Panes }) {
  const frames = useSyncExternalStore(panes.watchFrames, panes.frames)
  if (frames.length === 1) return <ViewCube key={frames[0]!.id} view={frames[0]!.view} />
  return frames.map((f, i) => (
    <div
      key={f.id}
      className={`pane ${f.active ? 'active' : ''} ${f.top > 0 ? 'lower' : ''}`}
      role="group"
      aria-label={`Viewport ${i + 1}`}
      aria-current={f.active || undefined}
      style={{
        left: percent(f.left),
        top: percent(f.top),
        width: percent(f.width),
        height: percent(f.height),
      }}
      // Only the cube takes events here; the canvas activates panes by itself.
      onPointerDownCapture={() => panes.activate(f.id)}
      onFocusCapture={() => panes.activate(f.id)}
    >
      <ViewCube view={f.view} />
    </div>
  ))
}

/** Arrange the viewports as the document says, when it opens and when that changes. */
export function usePaneLayout(
  engine: RefObject<Engine | null>,
  generation: string | number | undefined,
): void {
  const layout = useStore((s) => documentDisplay(s)?.viewports.layout ?? 'single')
  const linked = useStore((s) => documentDisplay(s)?.viewports.linked ?? true)
  // Nothing yet: whatever is open when the viewport appears counts as just opened.
  const shown = useRef<string | number | null | undefined>(null)
  useEffect(() => {
    engine.current?.panes.arrange(layout, linked, shown.current !== generation)
    shown.current = generation
  }, [engine, layout, linked, generation])
}
