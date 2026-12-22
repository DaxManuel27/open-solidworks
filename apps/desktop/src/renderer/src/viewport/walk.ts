/**
 * Walk-through: first-person movement with the keyboard and mouse, recording
 * where it goes, and playing recorded walks back.
 */
import * as THREE from 'three'
import { create } from 'zustand'
import type { CameraPose } from '../../../shared/tools.gen'
import { useStore } from '../store'
import { activeEngine } from './active'
import { viewAsCamera } from './camera-view'
import { documentGeneration } from './display-state'
import {
  type PoseKey,
  type WalkInput,
  look,
  poseAt,
  samePose,
  thinKeys,
  walk,
  walkLength,
  walkerAt,
  walkerPose,
} from './pose-math'

interface WalkState {
  mode: 'walking' | 'playing' | null
  /** The walk being played. */
  name: string | null
  recording: boolean
  /** Seconds recorded or played. */
  time: number
  /** Seconds the walk being played takes. */
  length: number
  /** Walking speed, mm/s. */
  speed: number
}

const IDLE: WalkState = {
  mode: null,
  name: null,
  recording: false,
  time: 0,
  length: 0,
  speed: 0,
}
export const useWalk = create<WalkState>(() => IDLE)

const LOOK_PER_PIXEL = 0.004
/** A slow frame moves no further than this many seconds would. */
const LONGEST_FRAME = 0.1
/** Seconds between recorded views. */
const SAMPLE = 0.1
/** A first-person view is wider than a drawing-like one. */
const WALK_FOV = 1

const KEYS: Record<string, [keyof Omit<WalkInput, 'fast'>, number]> = {
  KeyW: ['forward', 1],
  ArrowUp: ['forward', 1],
  KeyS: ['forward', -1],
  ArrowDown: ['forward', -1],
  KeyD: ['right', 1],
  KeyA: ['right', -1],
  KeyE: ['up', 1],
  KeyQ: ['up', -1],
  ArrowRight: ['turn', 1],
  ArrowLeft: ['turn', -1],
}

/** What ends the walk or playback that is running. */
let end: (() => void) | null = null
let record: ((on: boolean) => void) | null = null

/**
 * Stop walking or playing. The view stays where it is; Previous View goes back.
 * It keeps the walk's lens until it goes to another view, which brings back
 * the projection from before, so the walk's rig stays on the view.
 */
export function stopWalk(): void {
  end?.()
}

/** Start recording the walk, or stop and store it. */
export function toggleRecording(): void {
  record?.(!useWalk.getState().recording)
}

/** Call `step` with the seconds since the last frame until it is stopped. */
function everyFrame(step: (dt: number) => void): () => void {
  let last = performance.now()
  let frame = requestAnimationFrame(function run(now) {
    frame = requestAnimationFrame(run)
    step(Math.min(LONGEST_FRAME, Math.max(0, now - last) / 1000))
    last = now
  })
  return () => cancelAnimationFrame(frame)
}

/** Walk from a camera's view, or from the current one. */
export function startWalk(from?: CameraPose): void {
  stopWalk()
  const engine = activeEngine()
  if (!engine) return
  const view = engine.viewCamera
  const generation = documentGeneration(useStore.getState())
  const start = from ?? viewAsCamera()!
  view.release()
  const frame = view.standardFrame
  const fov = from?.fov ?? (view.perspective ? start.fov : null) ?? WALK_FOV
  const reach = engine.size * 0.25
  let walker = walkerAt(start, frame)
  // From an ordinary view the lens widens: step in, so the model keeps its size.
  if (fov !== start.fov && start.fov) {
    const eye = new THREE.Vector3(...start.position)
    const target = new THREE.Vector3(...start.target)
    const closer = Math.tan(start.fov / 2) / Math.tan(fov / 2)
    walker = { ...walker, eye: target.clone().lerp(eye, closer) }
  }
  const held = new Set<string>()
  let fast = false
  let drag: { x: number; y: number } | null = null
  let clock = 0
  let shown: CameraPose | null = null
  let track: { keys: PoseKey[]; from: number } | null = null

  const show = () => {
    const pose = walkerPose(walker, frame, fov, reach)
    if (shown && samePose(shown, pose)) return
    shown = pose
    view.showPose(pose)
  }
  const input = (): WalkInput => {
    const i: WalkInput = { forward: 0, right: 0, up: 0, turn: 0, fast }
    for (const code of held) {
      const [axis, amount] = KEYS[code]!
      i[axis] = Math.max(-1, Math.min(1, i[axis] + amount))
    }
    return i
  }
  const sample = () => {
    if (!track || !shown) return
    const time = clock - track.from
    const last = track.keys.at(-1)
    if (!last || time > last.time) track.keys.push({ time, pose: shown })
  }
  const setRecording = (on: boolean) => {
    if (on === !!track) return
    if (on) {
      track = { keys: [], from: clock }
      sample()
    } else {
      sample()
      const keys = thinKeys(track!.keys, engine.size * 1e-3, 0.005)
      track = null
      // The document it was recorded in may be gone.
      if (documentGeneration(useStore.getState()) !== generation) return
      if (keys.length > 1) void useStore.getState().editDisplay('display.walk.add', { keys })
      else useStore.getState().toast('The recording was too short to keep', 'info')
    }
    useWalk.setState({ recording: on, time: 0 })
  }

  const onKey = (e: KeyboardEvent) => {
    const down = e.type === 'keydown'
    if (!down) held.delete(e.code)
    fast = e.shiftKey
    const target = e.target as HTMLElement
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code in KEYS) {
      if (down) held.add(e.code)
    } else if (e.key === 'Escape') {
      if (down) stopWalk()
    } else if (e.code === 'KeyR') {
      if (down && !e.repeat) toggleRecording()
    } else return
    // The same keys mean other things to the sketcher and the trees.
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const letGo = () => {
    held.clear()
    drag = null
  }
  const canvas = engine.canvas
  const onPointer = (e: PointerEvent) => {
    if (e.type === 'pointerup' || e.type === 'pointercancel') {
      drag = null
      return
    }
    if (e.type === 'pointerdown') {
      if (e.target !== canvas) return
      drag = { x: e.clientX, y: e.clientY }
      canvas.focus({ preventScroll: true })
    } else if (drag) {
      if (!e.buttons) drag = null
      else {
        walker = look(
          walker,
          (e.clientX - drag.x) * LOOK_PER_PIXEL,
          (drag.y - e.clientY) * LOOK_PER_PIXEL,
        )
        drag = { x: e.clientX, y: e.clientY }
      }
    }
    // Not a rotation, a pick or a highlight.
    if (e.target === canvas) e.stopImmediatePropagation()
  }
  const onWheel = (e: WheelEvent) => {
    if (e.target !== canvas) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const { speed } = useWalk.getState()
    const factor = Math.exp(-Math.sign(e.deltaY) * 0.2)
    useWalk.setState({
      speed: Math.min(engine.size * 5, Math.max(engine.size * 0.005, speed * factor)),
    })
  }
  const pointers = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  window.addEventListener('blur', letGo)
  for (const type of pointers) window.addEventListener(type, onPointer, true)
  window.addEventListener('wheel', onWheel, { capture: true, passive: false })
  const stopFrames = everyFrame((dt) => {
    clock += dt
    walker = walk(walker, input(), useWalk.getState().speed, dt, frame)
    show()
    if (!track) return
    if (clock - track.from >= (track.keys.at(-1)?.time ?? 0) + SAMPLE) {
      sample()
      useWalk.setState({ time: clock - track.from })
    }
  })

  end = () => {
    end = null
    stopFrames()
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('keyup', onKey, true)
    window.removeEventListener('blur', letGo)
    for (const type of pointers) window.removeEventListener(type, onPointer, true)
    window.removeEventListener('wheel', onWheel, { capture: true })
    setRecording(false)
    record = null
    useWalk.setState(IDLE)
  }
  record = setRecording
  useWalk.setState({ ...IDLE, mode: 'walking', speed: engine.size / 6 })
  // The whole walk is one step of the history.
  view.beginGesture()
  const mine = end
  view.hold(
    { mayMove: () => end !== mine, released: () => end === mine && stopWalk() },
    view.currentProjection,
  )
  show()
  canvas.focus({ preventScroll: true })
}

/** Play a walk back in the viewport. */
export function playWalk(name: string, keys: PoseKey[]): void {
  stopWalk()
  const view = activeEngine()?.viewCamera
  if (!view || keys.length < 2) return
  view.release()
  const length = walkLength(keys)
  let time = 0
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopImmediatePropagation()
    stopWalk()
  }
  window.addEventListener('keydown', onKey, true)
  const stopFrames = everyFrame((dt) => {
    time = Math.min(length, time + dt)
    view.showPose(poseAt(keys, time))
    useWalk.setState({ time })
    if (time >= length) stopWalk()
  })
  end = () => {
    end = null
    stopFrames()
    window.removeEventListener('keydown', onKey, true)
    useWalk.setState(IDLE)
  }
  useWalk.setState({ ...IDLE, mode: 'playing', name, length })
  const mine = end
  view.beginGesture()
  view.hold(
    {
      // Taking over by hand ends the playback, but not one in another viewport.
      mayMove: () => (end === mine && stopWalk(), true),
      released: () => end === mine && stopWalk(),
    },
    view.currentProjection,
  )
  view.showPose(poseAt(keys, 0))
}
