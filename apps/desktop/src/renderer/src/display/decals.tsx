/** The part's decals, bottom to top. */
import { useEffect, useState } from 'react'
import type { Decal } from '../protocol'
import { useStore } from '../store'
import { RowButton } from './appearances'
import { openDecal } from './editing'

const NO_DECALS: Decal[] = []

export const addDecal = (): void => openDecal()

export function DecalRows() {
  const decals = useStore((s) => s.snapshot?.appearances?.decals) ?? NO_DECALS
  const edit = useStore((s) => s.editDisplay)
  const [selected, setSelected] = useState<number | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || selected === null) return
      void edit('appearance.decal.delete', { ids: [selected] })
      setSelected(null)
      void useStore.getState().setHighlights([])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, edit])
  const swap = (i: number, k: number) => {
    const ids = decals.map((d) => d.id)
    ;[ids[i], ids[k]] = [ids[k]!, ids[i]!]
    void edit('appearance.decal.reorder', { ids })
  }
  if (!decals.length) return <p className="hint display-empty">No decals</p>
  return decals.map((d, i) => (
    <div
      key={d.id}
      className={`tree-item nested${selected === d.id ? ' selected' : ''}${d.hidden ? ' suppressed' : ''}`}
      data-decal={d.id}
      title="Double-click to edit"
      onClick={() => {
        setSelected(d.id)
        void useStore.getState().setHighlights(d.faces)
      }}
      onDoubleClick={() => openDecal(d.id)}
    >
      <button
        className="eye"
        title={d.hidden ? 'Show' : 'Hide'}
        aria-label={d.hidden ? 'Show' : 'Hide'}
        onClick={(e) => {
          e.stopPropagation()
          void edit('appearance.decal.update', { id: d.id, hidden: !d.hidden })
        }}
      >
        {d.hidden ? '◌' : '◉'}
      </button>
      <span className="name">{d.name}</span>
      <RowButton
        label="Move Down"
        sign="↓"
        disabled={i === decals.length - 1}
        run={() => swap(i, i + 1)}
      />
      <RowButton label="Move Up" sign="↑" disabled={i === 0} run={() => swap(i, i - 1)} />
      <RowButton label="Edit" sign="✎" run={() => openDecal(d.id)} />
      <RowButton
        label="Remove"
        sign="✕"
        run={() => void edit('appearance.decal.delete', { ids: [d.id] })}
      />
    </div>
  ))
}
