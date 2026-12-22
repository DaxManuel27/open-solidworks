/** What the view tools show over the viewport: the Orientation dialog, and what has hold of the view. */
import { leaveCamera, setCameraLocked, useCameraView } from '../viewport/camera-view'
import { useDisplayList } from './common'
import { OrientationDialog } from './Orientation'
import { WalkBar } from './WalkThrough'

function CameraBadge() {
  const id = useCameraView((s) => s.id)
  const camera = useDisplayList('cameras').find((c) => c.id === id)
  if (!camera) return null
  return (
    <div className="view-badge" role="status" aria-label="Camera view">
      <span>
        {camera.name}
        {camera.locked ? ', locked' : ''}
      </span>
      <button onClick={() => setCameraLocked(camera.id, !camera.locked)}>
        {camera.locked ? 'Unlock' : 'Lock'}
      </button>
      <button onClick={leaveCamera}>Leave Camera</button>
    </div>
  )
}

export function ViewOverlays() {
  return (
    <>
      <CameraBadge />
      <WalkBar />
      <OrientationDialog />
    </>
  )
}
