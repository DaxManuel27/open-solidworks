/** The part's decals, bottom to top. */
import type { Decal } from '../protocol'
import { useStore } from '../store'
import { RowButton } from './appearances'
import { openDecal } from './editing'
import { showPlaces } from './places'
import { selectRow, unselectRow, useDeleteKey, useTab } from './tab-state'

const NO_DECALS: Decal[] = []

const rowOf = (d: Decal) => `decal ${d.id}`

export const addDecal = (): void => openDecal()

export function DecalRows() {
  const decals = useStore((s) => s.snapshot?.appearances?.decals) ?? NO_DECALS
  const edit = useStore((s) => s.editDisplay)
  const selected = useTab((s) => s.row)
  const remove = (d: Decal) => {
    if (selected === rowOf(d)) unselectRow()
    void edit('appearance.decal.delete', { ids: [d.id] })
  }
  useDeleteKey((row) => {
    const decal = decals.find((d) => rowOf(d) === row)
    if (decal) remove(decal)
  })
  const swap = (i: number, k: number) => {
    const ids = decals.map((d) => d.id)
    ;[ids[i], ids[k]] = [ids[k]!, ids[i]!]
    void edit('appearance.decal.reorder', { ids })
  }
  if (!decals.length) return <p className="hint display-empty">No decals</p>
  return decals.map((d, i) => (
    <div
      key={d.id}
      className={`tree-item nested${selected === rowOf(d) ? ' selected' : ''}${d.hidden ? ' suppressed' : ''}`}
      data-decal={d.id}
      title="Double-click to edit"
      onClick={() => {
        void showPlaces(d.faces.map((face) => ({ type: 'face', face })))
        selectRow(rowOf(d))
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
      <RowButton label="Remove" sign="✕" run={() => remove(d)} />
    </div>
  ))
}
