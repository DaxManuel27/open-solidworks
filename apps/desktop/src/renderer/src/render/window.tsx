/** The render window: the picture as it comes in, and what to do with it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ImageFormat, RenderedImage } from '../../../shared/render'
import type { RenderJob } from './job'
import { type Progress, Tracer } from './tracer'
import '../styles.css'
import './render.css'

const clock = (s: number) => {
  const whole = Math.round(s)
  const [h, m] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(whole % 60)}` : `${m}:${two(whole % 60)}`
}

function statusOf(p: Progress, job: RenderJob | null): string {
  const wanted = job?.settings.samples ?? 0
  const spent = `${p.samples} of ${wanted} samples in ${clock(p.seconds)}`
  switch (p.state) {
    case 'preparing':
      return p.triangles ? 'Preparing the GPU…' : 'Preparing the model…'
    case 'rendering': {
      const left = p.samples ? (p.seconds / p.samples) * (wanted - p.samples) : 0
      const limit = job?.settings.time_limit
      const rest = limit ? Math.min(left, limit - p.seconds) : left
      return p.samples ? `${spent}, about ${clock(Math.max(0, rest))} left` : 'First sample…'
    }
    case 'done':
      return `Done: ${spent}`
    case 'stopped':
      return `Stopped: ${spent}`
    case 'failed':
      return p.error ?? 'The render failed'
  }
}

function RenderWindow() {
  const stage = useRef<HTMLDivElement>(null)
  const tracer = useRef<Tracer | null>(null)
  const [job, setJob] = useState<RenderJob | null>(null)
  const [progress, setProgress] = useState<Progress>({
    state: 'preparing',
    samples: 0,
    seconds: 0,
    triangles: 0,
  })
  const [denoise, setDenoise] = useState(true)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const start = useCallback(async (next: RenderJob) => {
    try {
      if (tracer.current?.lost) {
        tracer.current.canvas.remove()
        tracer.current = null
      }
      if (!tracer.current) {
        tracer.current = new Tracer(setProgress)
        stage.current!.appendChild(tracer.current.canvas)
        // For the smoke test and debugging from DevTools.
        Object.assign(window, { __openforgeTracer: tracer.current })
      }
      await tracer.current.start(next)
    } catch (e) {
      setProgress((p) => ({ ...p, state: 'failed', error: (e as Error).message }))
    }
  }, [])

  useEffect(() => {
    const load = async () => {
      const next = (await window.openforgeRender.renderJob()) as RenderJob
      setJob(next)
      setNote('')
      setDenoise(next.settings.denoise)
      document.title = `${next.name} render — OpenForge`
      await start(next)
    }
    void load()
    return window.openforgeRender.onRenderJob(() => void load())
  }, [start])

  const running = progress.state === 'preparing' || progress.state === 'rendering'
  const ready = !running && progress.samples > 0 && !busy

  const deliver = async (send: (image: RenderedImage) => Promise<string>) => {
    if (!job || !tracer.current) return
    setBusy(true)
    try {
      const { width, height, dpi, format } = job.settings
      const pixels = tracer.current.pixels()
      const name = `${job.name} render`
      setNote(await send({ name, format: format as ImageFormat, width, height, dpi, pixels }))
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    deliver(async (image) => {
      const path = await window.openforgeRender.saveImage(image)
      return path ? `Saved ${path.split(/[\\/]/).pop()}` : ''
    })
  const copy = () =>
    deliver(async (image) => {
      await window.openforgeRender.copyImage(image)
      return 'Copied to the clipboard'
    })

  // The menu's Save goes to the window in front.
  useEffect(() =>
    window.openforgeRender.onMenu((command) => {
      if ((command === 'save' || command === 'save-as') && ready) void save()
    }),
  )

  const failed = progress.state === 'failed'
  return (
    <div className="render-window">
      <div className="render-bar">
        <span className={`render-status ${failed ? 'render-error' : ''}`} role="status">
          {note || statusOf(progress, job)}
        </span>
        <span className="spacer" />
        {job && (
          <span className="hint">
            {job.settings.width} × {job.settings.height}
          </span>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={denoise}
            onChange={(e) => {
              setDenoise(e.target.checked)
              if (tracer.current) tracer.current.denoise = e.target.checked
            }}
          />
          <span>Reduce noise</span>
        </label>
        {running ? (
          <button onClick={() => tracer.current?.stop()}>Stop</button>
        ) : (
          <button onClick={() => job && void start(job)} disabled={busy}>
            Render Again
          </button>
        )}
        <button disabled={!ready} onClick={() => void copy()}>
          Copy
        </button>
        <button disabled={!ready} onClick={() => void save()}>
          Save…
        </button>
      </div>
      <progress max={job?.settings.samples ?? 1} value={progress.samples} />
      <div className="render-stage">
        <div ref={stage} />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<RenderWindow />)
