/**
 * The Orientation dialog: the standard views, the document's named views and
 * redefining which way is front. It closes once a view is picked, unless it
 * is pinned.
 */
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useStore } from '../store'
import type { NamedViewData } from '../protocol'
import { activeEngine } from '../viewport/active'
import { documentDisplay } from '../viewport/display-state'
import type { StandardView } from '../viewport/orientation'
import { frontFor } from '../viewport/pose-math'
import { applySection, currentSection } from '../viewport/view-section'
import { RowButton, SavedRow, confirmText, edit, useDisplayList } from './common'

export const useOrientationDialog = create<{ open: boolean; pinned: boolean }>(() => ({
  open: false,
  pinned: false,
}))
export const toggleOrientationDialog = () =>
  useOrientationDialog.setState((s) => ({ open: !s.open }))
const close = () => useOrientationDialog.setState({ open: false })
/** The second click of a double-click, which renames a view, comes within this. */
const DOUBLE_CLICK_MS = 500
/** A view was picked. */
const picked = () => {
  if (!useOrientationDialog.getState().pinned) close()
}

const STANDARD: [StandardView, string][] = [
  ['front', 'Front'],
  ['back', 'Back'],
  ['left', 'Left'],
  ['right', 'Right'],
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['iso', 'Isometric'],
  ['dimetric', 'Dimetric'],
  ['trimetric', 'Trimetric'],
]

const currentPose = () => {
  const view = activeEngine()?.viewCamera
  return view?.pose(view.settled) ?? null
}

/** The first "View N" that is free. */
function freeName(views: NamedViewData[]): string {
  for (let n = 1; ; n++) if (!views.some((v) => v.name === `View ${n}`)) return `View ${n}`
}

/** The named views alone, for any panel or tab to show. */
export function NamedViewList({ onUse }: { onUse?: () => void }) {
  const views = useDisplayList('named_views')
  const [name, setName] = useState('')
  const save = () => {
    const pose = currentPose()
    if (!pose) return
    void edit('display.named_view.add', {
      name: name.trim() || freeName(views),
      pose,
      section: currentSection(),
    })
    setName('')
  }
  return (
    <>
      <ul className="saved-list" aria-label="Named views">
        {views.map((v) => (
          <SavedRow
            key={v.name}
            name={v.name}
            title="Go to this view"
            onUse={() => {
              activeEngine()?.goToPose(v.pose)
              applySection(v.section)
              onUse?.()
            }}
            onRename={(new_name) =>
              void edit('display.named_view.update', { name: v.name, new_name })
            }
          >
            <RowButton
              label={`Update ${v.name} to the current view`}
              onClick={() => {
                const pose = currentPose()
                if (pose)
                  void edit('display.named_view.update', {
                    name: v.name,
                    pose,
                    section: currentSection(),
                  })
              }}
            >
              ↻
            </RowButton>
            <RowButton
              label={`Delete ${v.name}`}
              onClick={() => void edit('display.named_view.delete', { names: [v.name] })}
            >
              ×
            </RowButton>
          </SavedRow>
        ))}
      </ul>
      <div className="saved-add">
        <input
          aria-label="New view name"
          placeholder={freeName(views)}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            else confirmText(e, () => setName(''))
          }}
        />
        <button onClick={save}>Save View</button>
      </div>
    </>
  )
}

export function OrientationDialog() {
  const { open, pinned } = useOrientationDialog()
  return open ? <Dialog pinned={pinned} /> : null
}

function Dialog({ pinned }: { pinned: boolean }) {
  const redefined = useStore((s) => !!documentDisplay(s)?.front)
  const [as, setAs] = useState<StandardView>('front')
  const root = useRef<HTMLDivElement>(null)
  // Closing at the first click would leave a double-click nothing to rename.
  const closing = useRef(0)
  const stay = () => window.clearTimeout(closing.current)
  useEffect(() => () => window.clearTimeout(closing.current), [])
  // Unpinned, it goes away like a menu.
  useEffect(() => {
    if (pinned) return
    const outside = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (!root.current?.contains(target) && !target.closest('.of-toolbar, .of-menu')) close()
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [pinned])
  return (
    <div
      ref={root}
      className="orientation-dialog"
      role="dialog"
      aria-label="Orientation"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') close()
      }}
    >
      <header>
        <b>Orientation</b>
        <RowButton
          label="Keep open"
          pressed={pinned}
          onClick={() => useOrientationDialog.setState({ pinned: !pinned })}
        >
          📌
        </RowButton>
        <RowButton label="Close" onClick={close}>
          ×
        </RowButton>
      </header>
      <div className="orientation-standard">
        {STANDARD.map(([id, label]) => (
          <button
            key={id}
            data-view={id}
            onClick={() => {
              useStore.getState().setView(id)
              picked()
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <h4>Named views</h4>
      <div onDoubleClick={stay}>
        <NamedViewList
          onUse={() => {
            stay()
            closing.current = window.setTimeout(picked, DOUBLE_CLICK_MS)
          }}
        />
      </div>
      <h4>Standard views</h4>
      <div className="saved-add">
        <label>
          Current view becomes{' '}
          <select
            aria-label="Current view becomes"
            value={as}
            onChange={(e) => setAs(e.target.value as StandardView)}
          >
            {STANDARD.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          title="Turn every standard view to match"
          onClick={() => {
            const pose = currentPose()
            if (pose) void edit('display.front.set', { pose: frontFor(pose, as) })
          }}
        >
          Update
        </button>
        <button
          disabled={!redefined}
          title="Go back to the original standard views"
          onClick={() => void edit('display.front.set', { pose: null })}
        >
          Reset
        </button>
      </div>
    </div>
  )
}
