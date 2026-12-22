/** Snapshots: saved display states with their orientation. */
import { selectRow, unselectRow, useDeleteKey, useTab } from '../display/tab-state'
import type { SnapshotData } from '../protocol'
import { useStore } from '../store'
import { PanelShell, Section } from '../panels/fields'
import {
  captureSnapshot,
  leaveSnapshot,
  showSnapshot,
  useShownSnapshot,
} from '../viewport/snapshot-view'
import { RowButton, SavedRow, edit, useDisplayList } from './common'

const rowOf = (s: SnapshotData) => `snapshot ${s.id}`

export function takeSnapshot(): void {
  const now = captureSnapshot()
  if (now) void edit('display.snapshot.add', now)
}

/** The snapshots: rows of the Display tab. */
export function SnapshotRows() {
  const snapshots = useDisplayList('snapshots')
  const shown = useShownSnapshot((s) => s.shown?.id)
  const row = useTab((s) => s.row)
  const remove = (s: SnapshotData) => {
    if (row === rowOf(s)) unselectRow()
    void edit('display.snapshot.delete', { ids: [s.id] })
  }
  useDeleteKey((selected) => {
    const s = snapshots.find((s) => rowOf(s) === selected)
    if (s) remove(s)
  })
  if (!snapshots.length) return <p className="hint display-empty">No snapshots</p>
  return (
    <ul className="saved-list" aria-label="Snapshots">
      {snapshots.map((s) => (
        <SavedRow
          key={s.id}
          name={s.name}
          title={shown === s.id ? "Back to the document's display settings" : 'Show it'}
          active={shown === s.id}
          image={
            s.thumbnail ? (
              <img src={`data:image/png;base64,${s.thumbnail}`} alt="" />
            ) : (
              <span className="saved-no-image" />
            )
          }
          onUse={() => {
            unselectRow()
            if (shown === s.id) return leaveSnapshot()
            selectRow(rowOf(s))
            showSnapshot(s)
          }}
          onRename={(name) => void edit('display.snapshot.update', { id: s.id, name })}
        >
          <RowButton
            label={`Update ${s.name} to the current view`}
            onClick={() => {
              const now = captureSnapshot()
              if (now) void edit('display.snapshot.update', { id: s.id, ...now })
            }}
          >
            ↻
          </RowButton>
          <RowButton label={`Delete ${s.name}`} onClick={() => remove(s)}>
            ×
          </RowButton>
        </SavedRow>
      ))}
    </ul>
  )
}

export function SnapshotsPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Snapshots" onCancel={() => void close()}>
      <Section title="Snapshots">
        <p className="hint">
          A snapshot keeps the orientation, the display style, the section and what is hidden.
        </p>
        <button onClick={takeSnapshot}>Take Snapshot</button>
        <SnapshotRows />
      </Section>
    </PanelShell>
  )
}
