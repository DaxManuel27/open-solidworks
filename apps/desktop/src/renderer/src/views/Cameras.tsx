/** The document's cameras: look through them, lock them and set them exactly. */
import type { CameraPose } from '../../../shared/tools.gen'
import type { DisplayCamera, Vec3 } from '../protocol'
import { useStore } from '../store'
import { selectRow, unselectRow, useDeleteKey, useTab } from '../display/tab-state'
import { AngleField, Check, LengthField, PanelShell, Section } from '../panels/fields'
import {
  lookThrough,
  leaveCamera,
  setCameraLocked,
  useCameraView,
  viewAsCamera,
} from '../viewport/camera-view'
import { documentDisplay } from '../viewport/display-state'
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

const rowOf = (c: DisplayCamera) => `camera ${c.id}`

/** Add a camera where the view is, and select it. */
export async function addCamera(): Promise<void> {
  const pose = viewAsCamera()
  if (!pose) return
  const list = () => documentDisplay(useStore.getState())?.cameras ?? []
  const known = new Set(list().map((c) => c.id))
  await edit('display.camera.add', { pose })
  const added = list().find((c) => !known.has(c.id))
  if (added) selectRow(rowOf(added))
}

/** The cameras and the selected one's settings: rows of the Display tab. */
export function CameraRows() {
  const cameras = useDisplayList('cameras')
  const through = useCameraView((s) => s.id)
  const row = useTab((s) => s.row)
  const camera = cameras.find((c) => rowOf(c) === row)
  const remove = (c: DisplayCamera) => {
    if (row === rowOf(c)) unselectRow()
    void edit('display.camera.delete', { ids: [c.id] })
  }
  useDeleteKey(() => {
    if (camera) remove(camera)
  })
  if (!cameras.length) return <p className="hint display-empty">No cameras</p>
  return (
    <>
      <ul className="saved-list" aria-label="Cameras">
        {cameras.map((c) => (
          <SavedRow
            key={c.id}
            name={c.name}
            title="Show its settings"
            active={c === camera}
            onUse={() => {
              // What another row marked in the view isn't selected any more.
              unselectRow()
              selectRow(rowOf(c))
            }}
            onRename={(name) => void edit('display.camera.update', { id: c.id, name })}
          >
            <RowButton
              label={through === c.id ? `Stop looking through ${c.name}` : `Look through ${c.name}`}
              pressed={through === c.id}
              onClick={() => {
                unselectRow()
                selectRow(rowOf(c))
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
            <RowButton label={`Delete ${c.name}`} onClick={() => remove(c)}>
              ×
            </RowButton>
          </SavedRow>
        ))}
      </ul>
      {camera && <CameraFields key={camera.id} camera={camera} />}
    </>
  )
}

export function CamerasPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Cameras" onCancel={() => void close()}>
      <Section title="Cameras">
        <button onClick={() => void addCamera()}>Add Camera from View</button>
      </Section>
      <CameraRows />
    </PanelShell>
  )
}
