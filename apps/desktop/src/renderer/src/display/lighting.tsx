/** The scene and the lights in the Display tab, with the settings their panels have. */
import { useStore } from '../store'
import {
  AddLight,
  AppLightHint,
  LightFields,
  LightSwitch,
  deleteLight,
  lightRow,
} from '../panels/lights'
import { SceneSettings } from '../panels/scene'
import { documentDisplay } from '../viewport/display-state'
import { RowButton } from './appearances'
import { selectRow, unselectRow, useDeleteKey, useTab } from './tab-state'

export function SceneRows() {
  return <SceneSettings inTab />
}

/** A row for each light; the selected one opens its settings under it. */
export function LightRows() {
  const lights = useStore((s) => documentDisplay(s)?.lights)
  const selected = useTab((s) => s.row)
  useDeleteKey((row) => {
    const light = lights?.find((l) => lightRow(l.id) === row)
    if (light) deleteLight(light.id)
  })
  if (!lights) return null
  return (
    <>
      {lights.map((l) => {
        const row = lightRow(l.id)
        const open = row === selected
        return (
          <div key={l.id}>
            <div
              className={`tree-item nested${open ? ' selected' : ''}${l.display ? '' : ' suppressed'}`}
              data-light={l.id}
              onClick={() => {
                // Takes the marks of another section's row with it.
                unselectRow()
                if (!open) selectRow(row)
              }}
            >
              <LightSwitch light={l} />
              <span className="name">{l.name}</span>
              <RowButton label={`Delete ${l.name}`} sign="✕" run={() => deleteLight(l.id)} />
            </div>
            {open && (
              <div className="section-body">
                <LightFields light={l} />
              </div>
            )}
          </div>
        )
      })}
      <div className="section-body">
        <AppLightHint />
        <AddLight />
      </div>
    </>
  )
}
