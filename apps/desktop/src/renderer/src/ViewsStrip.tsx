/**
 * The 3D Views tab along the bottom of the viewport: thumbnails of the
 * document's 3D views. Clicking one flies the camera to it and shows only
 * its annotations; Capture saves the current view. The strip overlays the
 * viewport so opening it never resizes the canvas.
 */
import { useState } from 'react'
import type { View3dData } from './protocol'
import { useStore } from './store'
import { activeEngine } from './viewport/active'
import { DEFAULT_STYLE, showStyle, useViewStyle } from './viewport/display-state'
import { applySection, currentSection } from './viewport/view-section'

const EMPTY: View3dData[] = []

export function ViewsStrip() {
  const views = useStore(
    (s) =>
      ((s.assembly ? s.assembly.display : s.snapshot?.display)?.views3d as
        View3dData[] | undefined) ?? EMPTY,
  )
  const active = useStore((s) => s.activeView3d)
  const busy = useStore((s) => s.busy || !!s.panel)
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState<number | null>(null)
  const run = useStore((s) => s.run)

  const capture = async () => {
    const e = activeEngine()
    if (!e) return
    const r = await run('display.view3d.add', {
      pose: e.pose(),
      thumbnail: e.thumbnail(),
      style: useViewStyle.getState().style,
      section: currentSection(),
    })
    const added = r?.display?.views3d?.at(-1)
    if (added) useStore.setState({ activeView3d: added.id })
  }
  const show = (v: View3dData) => {
    if (active === v.id) {
      // The document's own section shows again.
      useStore.setState({ activeView3d: null })
      return
    }
    activeEngine()?.goToPose(v.pose)
    showStyle(v.style ?? DEFAULT_STYLE)
    applySection(v.section)
    useStore.setState({ activeView3d: v.id })
  }
  const recapture = (v: View3dData) => {
    const e = activeEngine()
    if (!e) return
    void run('display.view3d.update', {
      id: v.id,
      pose: e.pose(),
      thumbnail: e.thumbnail(),
      style: useViewStyle.getState().style,
      section: currentSection(),
    })
  }

  if (!open)
    return (
      <button className="views-strip-tab" onClick={() => setOpen(true)} title="Show 3D views">
        3D Views{views.length ? ` (${views.length})` : ''} ▴
      </button>
    )
  return (
    <div className="views-strip" onKeyDown={(e) => e.stopPropagation()}>
      <button className="views-strip-close" onClick={() => setOpen(false)} title="Hide 3D views">
        ▾
      </button>
      {views.map((v) => (
        <div
          key={v.id}
          className={`view-card ${active === v.id ? 'active' : ''}`}
          onClick={() => show(v)}
          title={active === v.id ? 'Click to show every annotation again' : `Show ${v.name}`}
        >
          {v.thumbnail ? (
            <img src={`data:image/png;base64,${v.thumbnail}`} alt="" />
          ) : (
            <div className="view-card-empty" />
          )}
          {renaming === v.id ? (
            <input
              autoFocus
              defaultValue={v.name}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                setRenaming(null)
                const name = e.target.value.trim()
                if (name && name !== v.name) void run('display.view3d.update', { id: v.id, name })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') setRenaming(null)
              }}
            />
          ) : (
            <span
              className="view-card-name"
              onDoubleClick={(e) => (e.stopPropagation(), setRenaming(v.id))}
            >
              {v.name}
            </span>
          )}
          <span className="view-card-actions">
            <button
              disabled={busy}
              title="Update to the current view"
              onClick={(e) => (e.stopPropagation(), recapture(v))}
            >
              ↻
            </button>
            <button
              disabled={busy}
              title="Delete"
              onClick={(e) => {
                e.stopPropagation()
                if (active === v.id) useStore.setState({ activeView3d: null })
                void run('display.view3d.delete', { ids: [v.id] })
              }}
            >
              ×
            </button>
          </span>
        </div>
      ))}
      <button className="view-card capture" disabled={busy} onClick={() => void capture()}>
        <span>＋</span>
        Capture 3D View
      </button>
    </div>
  )
}
