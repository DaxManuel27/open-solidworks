/** The document's cameras: look through them, lock them and set them exactly. */
import { useState } from 'react'
import type { CameraPose } from '../../../shared/tools.gen'
import type { DisplayCamera, Vec3 } from '../protocol'
import { useStore } from '../store'
import { AngleField, Check, LengthField, PanelShell, Section } from '../panels/fields'
import {
  lookThrough,
  leaveCamera,
  setCameraLocked,
  useCameraView,
  viewAsCamera,
} from '../viewport/camera-view'
import { withLens } from '../viewport/pose-math'
import { DEFAULT_FOV } from '../viewport/view-camera'
import { RowButton, SavedRow, edit, useDisplayList } from './common'

function PointFields({
  label,
  value,
  onChange,
}: {
  label: string
  value: Vec3
  onChange: (v: Vec3) => void
}) {
  return ['X', 'Y', 'Z'].map((axis, i) => (
    <LengthField
      key={axis}
      label={`${label} ${axis}`}
      value={value[i]!}
      min={-1e9}
      onChange={(x) => {
        if (x !== value[i]) onChange(value.map((v, k) => (k === i ? x : v)) as Vec3)
      }}
    />
  ))
}

function CameraFields({ camera }: { camera: DisplayCamera }) {
  const pose = withLens(camera.pose, DEFAULT_FOV)
  const set = (change: Partial<CameraPose>) =>
    void edit('display.camera.update', { id: camera.id, pose: { ...pose, ...change } })
  return (
    <Section title={camera.name}>
      <Check
        label="Lock position"
        value={camera.locked}
        onChange={(locked) => setCameraLocked(camera.id, locked)}
      />
      <fieldset className="camera-fields" disabled={camera.locked}>
        <PointFields
          label="Position"
          value={pose.position}
          onChange={(position) => set({ position })}
        />
        <PointFields label="Target" value={pose.target} onChange={(target) => set({ target })} />
        <AngleField
          label="Field of view"
          value={pose.fov!}
          onChange={(fov) => {
            if (fov !== pose.fov) set({ fov })
          }}
        />
        <AngleField
          label="Roll"
          value={camera.roll}
          onChange={(roll) => {
            if (roll !== camera.roll) void edit('display.camera.update', { id: camera.id, roll })
          }}
        />
      </fieldset>
    </Section>
  )
}

/** The list alone, for any panel or tab to show. */
export function CameraList() {
  const cameras = useDisplayList('cameras')
  const through = useCameraView((s) => s.id)
  const [selected, setSelected] = useState<number | null>(null)
  const camera = cameras.find((c) => c.id === (selected ?? through))
  return (
    <>
      <Section title="Cameras">
        <ul className="saved-list" aria-label="Cameras">
          {cameras.map((c) => (
            <SavedRow
              key={c.id}
              name={c.name}
              title="Show its settings"
              active={c.id === camera?.id}
              onUse={() => setSelected(c.id)}
              onRename={(name) => void edit('display.camera.update', { id: c.id, name })}
            >
              <RowButton
                label={
                  through === c.id ? `Stop looking through ${c.name}` : `Look through ${c.name}`
                }
                pressed={through === c.id}
                onClick={() => {
                  setSelected(c.id)
                  if (through === c.id) leaveCamera()
                  else lookThrough(c.id)
                }}
              >
                👁
              </RowButton>
              <RowButton
                label={c.locked ? `Unlock ${c.name}` : `Lock ${c.name}`}
                pressed={c.locked}
                onClick={() => setCameraLocked(c.id, !c.locked)}
              >
                {c.locked ? '🔒' : '🔓'}
              </RowButton>
              <RowButton
                label={`Delete ${c.name}`}
                onClick={() => void edit('display.camera.delete', { ids: [c.id] })}
              >
                ×
              </RowButton>
            </SavedRow>
          ))}
        </ul>
        {!cameras.length && <p className="hint">No cameras yet.</p>}
        <button
          onClick={async () => {
            const pose = viewAsCamera()
            if (!pose) return
            const known = new Set(cameras.map((c) => c.id))
            await edit('display.camera.add', { pose })
            const s = useStore.getState()
            const now = (s.assembly ?? s.snapshot)?.display?.cameras ?? []
            const added = now.find((c) => !known.has(c.id))
            if (added) setSelected(added.id)
          }}
        >
          Add Camera from View
        </button>
      </Section>
      {camera && <CameraFields key={camera.id} camera={camera} />}
    </>
  )
}

export function CamerasPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Cameras" onCancel={() => void close()}>
      <CameraList />
    </PanelShell>
  )
}
