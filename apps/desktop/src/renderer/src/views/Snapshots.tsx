/** Snapshots: saved display states with their orientation. */
import { useStore } from '../store'
import { PanelShell, Section } from '../panels/fields'
import {
  captureSnapshot,
  leaveSnapshot,
  showSnapshot,
  useShownSnapshot,
} from '../viewport/snapshot-view'
import { RowButton, SavedRow, edit, useDisplayList } from './common'

/** The list alone, for any panel or tab to show. */
export function SnapshotList() {
  const snapshots = useDisplayList('snapshots')
  const shown = useShownSnapshot((s) => s.shown?.id)
  return (
    <Section title="Snapshots">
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
            onUse={() => (shown === s.id ? leaveSnapshot() : showSnapshot(s))}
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
            <RowButton
              label={`Delete ${s.name}`}
              onClick={() => void edit('display.snapshot.delete', { ids: [s.id] })}
            >
              ×
            </RowButton>
          </SavedRow>
        ))}
      </ul>
      {!snapshots.length && (
        <p className="hint">
          A snapshot keeps the orientation, the display style and what is hidden.
        </p>
      )}
      <button
        onClick={() => {
          const now = captureSnapshot()
          if (now) void edit('display.snapshot.add', now)
        }}
      >
        Take Snapshot
      </button>
    </Section>
  )
}

export function SnapshotsPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Snapshots" onCancel={() => void close()}>
      <SnapshotList />
    </PanelShell>
  )
}
