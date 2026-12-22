/**
 * Records the graphics area to WebM. The view is copied to a canvas of the
 * video's size as it is drawn, so the video keeps its shape while the window
 * is resized, and the view cube and labels over the viewport stay out of it.
 */
import { create } from 'zustand'
import { MAX_RECORDING } from '../../../shared/render'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { withDuration } from './webm'

export interface RecordingSettings {
  fps: number
  /** Pixels; null for the graphics area's own size. */
  size: [number, number] | null
}

export const useRecording = create<{
  settings: RecordingSettings
  /** Seconds recorded, or null when not recording. */
  seconds: number | null
}>(() => ({ settings: { fps: 30, size: null }, seconds: null }))

const TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

let stop: (() => void) | null = null

/** Stop and ask where to save. */
export function stopRecording(): void {
  stop?.()
}

export function startRecording(settings: RecordingSettings): void {
  const engine = activeEngine()
  if (!engine || stop) return
  const source = engine.canvas
  // Encoders want even sizes.
  const even = (n: number) => Math.max(16, 2 * Math.round(n / 2))
  const [width, height] = (settings.size ?? [source.width, source.height]).map(even) as [
    number,
    number,
  ]
  const frame = document.createElement('canvas')
  frame.width = width
  frame.height = height
  const g = frame.getContext('2d', { alpha: false })!
  const style = getComputedStyle(document.documentElement)
  const back = g.createLinearGradient(0, 0, 0, height)
  back.addColorStop(0, style.getPropertyValue('--viewport-top').trim() || '#f4f6f9')
  back.addColorStop(1, style.getPropertyValue('--viewport-bottom').trim() || '#c9d0d9')
  const copy = () => {
    const scale = Math.min(width / source.width, height / source.height)
    const [w, h] = [source.width * scale, source.height * scale]
    g.fillStyle = back
    g.fillRect(0, 0, width, height)
    g.drawImage(source, (width - w) / 2, (height - h) / 2, w, h)
  }

  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
  const recorder = new MediaRecorder(frame.captureStream(settings.fps), {
    mimeType: type,
    // Edges need more than moving pictures do: about a seventh of a bit per pixel.
    videoBitsPerSecond: Math.max(2e6, Math.min(6e7, width * height * settings.fps * 0.14)),
  })
  const chunks: Blob[] = []
  let size = 0
  recorder.ondataavailable = (e) => {
    chunks.push(e.data)
    size += e.data.size
    // With room for what is still in the encoder.
    if (stop && size > MAX_RECORDING * 0.9) {
      useStore.getState().toast('The recording was stopped: it is as long as it can be', 'info')
      stopRecording()
    }
  }
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000

  // Copied right after drawing, while the picture is still there.
  engine.onDrawn = copy
  engine.requestRender()
  const tick = setInterval(() => {
    // A still picture is painted again, or the stream would leave it out.
    g.drawImage(frame, 0, 0, 1, 1, 0, 0, 1, 1)
    if (activeEngine() !== engine) stopRecording()
    else useRecording.setState({ seconds: seconds() })
  }, 1000 / settings.fps)

  const end = () => {
    if (!stop) return
    stop = null
    clearInterval(tick)
    engine.onDrawn = null
    const length = seconds()
    recorder.onstop = () => void save(new Blob(chunks), length)
    recorder.stop()
    for (const track of recorder.stream.getTracks()) track.stop()
    useRecording.setState({ seconds: null })
  }
  recorder.onerror = () => {
    useStore.getState().toast('The recording broke off')
    end()
  }
  stop = end
  recorder.start(1000)
  useRecording.setState({ settings, seconds: 0 })
}

async function save(video: Blob, seconds: number): Promise<void> {
  const s = useStore.getState()
  const file = (s.assembly ?? s.snapshot)?.path?.split(/[\\/]/).pop() ?? 'Untitled'
  for (;;)
    try {
      const bytes = withDuration(new Uint8Array(await video.arrayBuffer()), seconds)
      const path = await window.openforge.saveRecording(bytes, file.replace(/\.of[pad]$/i, ''))
      if (path) s.toast(`Saved ${path.split(/[\\/]/).pop()}`, 'info')
      return
    } catch (e) {
      const why = `The recording could not be saved: ${(e as Error).message}`
      // It is nowhere else.
      if (!window.confirm(`${why}\n\nSave it somewhere else? Otherwise it is lost.`))
        return s.toast(why)
    }
}
