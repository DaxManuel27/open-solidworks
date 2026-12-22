/** Rows of the sections that only show what the document has. */
import type { DisplayLight } from '../protocol'
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'

const LIGHTS: Record<DisplayLight['type'], string> = {
  ambient: 'Ambient',
  directional: 'Directional',
  point: 'Point',
  spot: 'Spot',
  sun: 'Sun',
}

function Row(props: { name: string; note?: string; off?: boolean }) {
  return (
    <div className={`tree-item nested${props.off ? ' suppressed' : ''}`}>
      <span className="name">{props.name}</span>
      {props.note && <span className="display-note">{props.note}</span>}
    </div>
  )
}

export function SceneRows() {
  const scene = useStore((s) => documentDisplay(s)?.scene)
  return <Row name={scene ? scene.name : 'Default'} note={scene?.floor ? 'Floor' : undefined} />
}

export function LightRows() {
  const lights = useStore((s) => documentDisplay(s)?.lights)
  return lights?.map((l) => (
    <Row key={l.id} name={l.name} note={l.display ? LIGHTS[l.type] : 'Off'} off={!l.display} />
  ))
}

export function CameraRows() {
  const cameras = useStore((s) => documentDisplay(s)?.cameras)
  if (!cameras?.length) return <p className="hint display-empty">No cameras</p>
  return cameras.map((c) => <Row key={c.id} name={c.name} note={c.locked ? 'Locked' : undefined} />)
}
