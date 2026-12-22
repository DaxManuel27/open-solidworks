/**
 * Looking through one of the document's cameras. Moving the view by hand
 * moves the camera, once the movement is over, unless it is locked; then the
 * view stays put. Going to another view leaves the camera where it is.
 */
import { create } from 'zustand'
import type { CameraPose } from '../../../shared/tools.gen'
import type { DisplayCamera } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from './active'
import { documentDisplay, documentGeneration } from './display-state'
import { rolled, samePose, withLens } from './pose-math'
import { DEFAULT_FOV, type ViewCamera } from './view-camera'

/** The camera the view looks through, if any. */
export const useCameraView = create<{ id: number | null }>(() => ({ id: null }))

/** The view must be still this long before the camera is moved in the document. */
const PAUSE_MS = 300

interface Session {
  id: number
  generation: string | undefined
  view: ViewCamera
  /** Where the view was before, to go back to. */
  before: CameraPose
  timer: number
  stop: () => void
}
let session: Session | null = null

/** A button is held, so a drag may not be over. */
let pressed = false
window.addEventListener('pointerdown', () => (pressed = true), true)
for (const end of ['pointerup', 'pointercancel'])
  window.addEventListener(end, () => (pressed = false), true)
// Not capturing: that would hear every element losing the focus, as a press makes one do.
window.addEventListener('blur', () => (pressed = false))

const cameras = () => documentDisplay(useStore.getState())?.cameras ?? []
const cameraOf = (id: number) => cameras().find((c) => c.id === id)
const generation = () => documentGeneration(useStore.getState())

/** What a camera sees: its pose with its roll. One that doesn't say how it projects has a lens. */
export const cameraPose = ({ pose, roll }: DisplayCamera) =>
  rolled(pose.height ? pose : withLens(pose, DEFAULT_FOV), roll)

/** The current view as a camera's pose, with a field of view. */
export function viewAsCamera(): CameraPose | null {
  const engine = activeEngine()
  if (!engine) return null
  const at = engine.centreOf(engine.viewRect)
  const view = engine.viewCamera
  return withLens(view.pose(view.settled), DEFAULT_FOV, at.toArray())
}

export function lookThrough(id: number): void {
  const view = activeEngine()?.viewCamera
  const camera = cameraOf(id)
  if (!view || !camera) return
  // One view at a time looks through a camera.
  if (session && session.view !== view) session.view.release()
  const before = session?.before ?? view.pose(view.settled)
  view.release()
  const projection = view.currentProjection
  view.goToPose(cameraPose(camera))
  const s: Session = {
    id,
    generation: generation(),
    view,
    before,
    timer: 0,
    stop: () => {},
  }
  const stops = [
    view.subscribe(() => moved(s)),
    useStore.subscribe((now, was) => {
      if (documentDisplay(now)?.cameras !== documentDisplay(was)?.cameras) edited(s)
    }),
  ]
  s.stop = () => {
    clearTimeout(s.timer)
    for (const stop of stops) stop()
  }
  session = s
  view.hold(
    {
      mayMove: () => !cameraOf(id)?.locked,
      released: () => {
        if (s.timer) store(s)
        s.stop()
        session = null
        useCameraView.setState({ id: null })
      },
    },
    projection,
  )
  useCameraView.setState({ id })
}

/** Stop looking through the camera and go back to the view from before. */
export function leaveCamera(): void {
  if (session) session.view.goToPose(session.before)
}

function moved(s: Session): void {
  const camera = cameraOf(s.id)
  if (camera?.locked) return
  clearTimeout(s.timer)
  s.timer = 0
  // Following the document isn't moving by hand: the next edit must not wait for it.
  if (camera && samePose(s.view.pose(s.view.settled), cameraPose(camera))) return
  s.timer = window.setTimeout(() => {
    if (pressed || s.view.moving) moved(s)
    else store(s)
  }, PAUSE_MS)
}

/** Put the camera where the view is, as one edit. */
function store(s: Session): void {
  clearTimeout(s.timer)
  s.timer = 0
  const camera = cameraOf(s.id)
  if (!camera || camera.locked || generation() !== s.generation) return
  const pose = s.view.pose(s.view.settled)
  if (samePose(pose, cameraPose(camera))) return
  void useStore.getState().editDisplay('display.camera.update', {
    id: s.id,
    // The camera keeps its roll, so the pose is what is left without it.
    pose: rolled(pose, -camera.roll),
  })
}

/** The document's cameras changed: follow this one, unless the view itself is moving it. */
function edited(s: Session): void {
  const camera = cameraOf(s.id)
  if (generation() !== s.generation || !camera) {
    s.view.release()
    return
  }
  const pose = cameraPose(camera)
  if (!s.timer && !samePose(s.view.pose(s.view.settled), pose)) s.view.follow(pose)
}

/** Lock or unlock a camera, keeping a movement that is not stored yet. */
export function setCameraLocked(id: number, locked: boolean): void {
  if (session?.id === id && session.timer) store(session)
  void useStore.getState().editDisplay('display.camera.update', { id, locked })
}
