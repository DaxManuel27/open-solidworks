/** Rows of the sections that only show what the document has. */
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'

function Row(props: { name: string; note?: string; off?: boolean }) {
  return (
    <div className={`tree-item nested${props.off ? ' suppressed' : ''}`}>
      <span className="name">{props.name}</span>
      {props.note && <span className="display-note">{props.note}</span>}
    </div>
  )
}

export function CameraRows() {
  const cameras = useStore((s) => documentDisplay(s)?.cameras)
  if (!cameras?.length) return <p className="hint display-empty">No cameras</p>
  return cameras.map((c) => <Row key={c.id} name={c.name} note={c.locked ? 'Locked' : undefined} />)
}
