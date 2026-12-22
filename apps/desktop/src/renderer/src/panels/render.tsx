/** Render, Record Video and Solar Access panels. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { collectJob } from '../render/collect'
import {
  type RecordingSettings,
  startRecording,
  stopRecording,
  useRecording,
} from '../render/recorder'
import { call } from '../core'
import type { DisplaySettings, RenderSettings, SunPathResult } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { documentDisplay } from '../viewport/display-state'
import { SolarView } from '../viewport/solar'
import { closeAsmPanel } from './asm-common'
import { Check, Choice, IntField, NumberField, PanelShell, Section } from './fields'
import '../render/render.css'

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => (useStore.getState().assembly ? closeAsmPanel() : void close())
}

const SIZES: [number, number][] = [
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [1080, 1080],
  [2480, 3508],
  [3508, 2480],
]

const FORMATS = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'tiff', label: 'TIFF' },
  { value: 'bmp', label: 'BMP' },
]

/** Whether the document has these render settings. */
function isStored(settings: Record<string, unknown>): boolean {
  const render = documentDisplay(useStore.getState())?.render as Record<string, unknown> | undefined
  return !!render && Object.keys(settings).every((k) => (render[k] ?? null) === settings[k])
}

export function RenderPanel() {
  const display = useStore(documentDisplay)
  return display ? <RenderForm display={display} /> : null
}

function RenderForm({ display }: { display: DisplaySettings }) {
  const close = useClose()
  const editDisplay = useStore((s) => s.editDisplay)
  const [settings, setSettings] = useState<RenderSettings>(display.render)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<RenderSettings>) => setSettings({ ...settings, ...change })
  const { width, height, dpi } = settings
  const preset = SIZES.findIndex(([w, h]) => w === width && h === height)
  const inches = (n: number) => `${((n / dpi) * 25.4).toFixed(0)} mm`

  const render = async () => {
    setBusy(true)
    setError(null)
    try {
      const wanted = { ...settings, camera: settings.camera ?? null }
      if (!isStored(wanted)) {
        await editDisplay('display.render.set', wanted)
        // Refused; the store has said why.
        if (!isStored(wanted)) return setBusy(false)
      }
      await window.openforge.openRender(await collectJob(settings))
      close()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <PanelShell
      title="Render"
      onOk={() => void render()}
      onCancel={close}
      okDisabled={busy}
      error={error}
    >
      <Section title="Picture">
        <Choice
          label="View"
          value={settings.camera ?? 0}
          options={[
            { value: 0, label: 'Current view' },
            ...display.cameras.map((c) => ({ value: c.id, label: c.name })),
          ]}
          onChange={(id) => set({ camera: id || undefined })}
        />
        <Choice
          label="Size"
          value={preset}
          options={[
            ...SIZES.map(([w, h], i) => ({ value: i, label: `${w} × ${h}` })),
            ...(preset < 0 ? [{ value: -1, label: 'Custom' }] : []),
          ]}
          onChange={(i) => SIZES[i] && set({ width: SIZES[i][0], height: SIZES[i][1] })}
        />
        <IntField label="Width, px" value={width} min={16} onChange={(v) => set({ width: v })} />
        <IntField label="Height, px" value={height} min={16} onChange={(v) => set({ height: v })} />
        <IntField label="Resolution, dpi" value={dpi} min={1} onChange={(v) => set({ dpi: v })} />
        <div className="hint">
          Prints {inches(width)} × {inches(height)}
        </div>
        <Choice
          label="Format"
          value={settings.format}
          options={FORMATS}
          onChange={(format) => set({ format })}
        />
      </Section>
      <Section title="Quality">
        <IntField
          label="Samples"
          value={settings.samples}
          min={1}
          onChange={(v) => set({ samples: v })}
        />
        <NumberField
          label="Time limit (0: none)"
          value={settings.time_limit}
          min={0}
          unit="s"
          onChange={(v) => set({ time_limit: v })}
        />
        <IntField
          label="Light bounces"
          value={settings.bounces}
          min={1}
          onChange={(v) => set({ bounces: v })}
        />
        <Check
          label="Reduce noise"
          value={settings.denoise}
          onChange={(denoise) => set({ denoise })}
        />
        <button className="primary" disabled={busy} onClick={() => void render()}>
          Render
        </button>
      </Section>
    </PanelShell>
  )
}

const VIDEO_SIZES: [number, number][] = [
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
]

export function RecordPanel() {
  const close = useClose()
  const last = useRecording((s) => s.settings)
  const [settings, setSettings] = useState<RecordingSettings>(last)
  const start = () => {
    startRecording(settings)
    close()
  }
  const { size, fps } = settings
  return (
    <PanelShell title="Record Video" onOk={start} onCancel={close}>
      <Section title="Video">
        <Choice
          label="Size"
          value={size ? size.join() : ''}
          options={[
            { value: '', label: 'Graphics area' },
            ...VIDEO_SIZES.map(([w, h]) => ({ value: `${w},${h}`, label: `${w} × ${h}` })),
          ]}
          onChange={(v) =>
            setSettings({
              ...settings,
              size: VIDEO_SIZES.find((s) => s.join() === v) ?? null,
            })
          }
        />
        <Choice
          label="Frame rate"
          value={fps}
          options={[24, 30, 60].map((value) => ({ value, label: `${value} fps` }))}
          onChange={(v) => setSettings({ ...settings, fps: v })}
        />
        <div className="hint">
          Records the model as you work. Stop from the bar at the bottom to save a WebM file.
        </div>
        <button className="primary" onClick={start}>
          Start Recording
        </button>
      </Section>
    </PanelShell>
  )
}

/** Shown over the app while recording. */
export function RecordingBadge() {
  const seconds = useRecording((s) => (s.seconds === null ? null : Math.floor(s.seconds)))
  if (seconds === null) return null
  return (
    <div className="recording-badge" role="status">
      <span className="recording-dot" />
      Recording {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      <button onClick={stopRecording}>Stop Recording</button>
    </div>
  )
}

type Moment = SunPathResult['samples'][number]
/** Minutes between samples; the sun moves smoothly between them. */
const STEP = 10
/** At most this many days of a longer range are played. */
const DAYS = 24

const degrees = (rad: number) => (rad * 180) / Math.PI

/** Days from `first` to `last`, evenly thinned out. */
function daysBetween(first: string, last: string): string[] {
  const [a, b] = [Date.parse(`${first}T00:00Z`), Date.parse(`${last}T00:00Z`)]
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) throw new Error('Choose a date range')
  const days = Math.round((b - a) / 864e5)
  const n = Math.min(days, DAYS - 1)
  return Array.from({ length: n + 1 }, (_, i) =>
    new Date(a + Math.round(n ? (days * i) / n : 0) * 864e5).toISOString().slice(0, 10),
  )
}

/** The sun between two samples of the same day; null while it is down. */
function sunAt(moments: Moment[], at: number): { moment: Moment; direction: Moment['direction'] } {
  const i = Math.min(moments.length - 1, Math.floor(at))
  const [a, b] = [moments[i]!, moments[i + 1]]
  const f = at - i
  if (!b || b.time.slice(0, 10) !== a.time.slice(0, 10) || !f)
    return { moment: a, direction: a.direction }
  const elevation = a.elevation + (b.elevation - a.elevation) * f
  const turn = b.azimuth - a.azimuth
  const azimuth = a.azimuth + (turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) * f
  const [date, clock] = a.time.split('T') as [string, string]
  const minutes = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) + Math.floor(f * STEP)
  const two = (n: number) => String(n).padStart(2, '0')
  const time = `${date}T${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`
  const flat = Math.cos(elevation)
  // North is -Z and east +X.
  const direction: Moment['direction'] =
    elevation > 0
      ? [flat * Math.sin(azimuth), Math.sin(elevation), -flat * Math.cos(azimuth)]
      : null
  return { moment: { time, elevation, azimuth, direction }, direction }
}

export function SolarPanel() {
  const close = useClose()
  const editDisplay = useStore((s) => s.editDisplay)
  const lights = useStore((s) => documentDisplay(s)?.lights)
  const known = useMemo(() => lights?.find((l) => l.type === 'sun'), [lights])
  const today = new Date()
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const [place, setPlace] = useState({
    latitude: known?.latitude ?? 40,
    longitude: known?.longitude ?? 0,
    utc_offset: known?.utc_offset ?? 0,
  })
  const [range, setRange] = useState(() => {
    const day = known?.time.slice(0, 10) ?? iso
    return { first: day, last: day, from: '06:00', to: '20:00' }
  })
  const [path, setPath] = useState<{ days: SunPathResult[]; moments: Moment[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(60)
  const view = useRef<SolarView | null>(null)

  useEffect(() => {
    const engine = activeEngine()
    if (!engine) return
    const v = new SolarView(engine)
    view.current = v
    return () => {
      view.current = null
      v.end()
    }
  }, [])

  const asked = JSON.stringify([place, range])
  useEffect(() => {
    let current = true
    const load = async () => {
      try {
        if (range.to <= range.from) throw new Error('The end time must be after the start time')
        const days = await Promise.all(
          daysBetween(range.first, range.last).map((date) =>
            call<SunPathResult>('display.sun.path', {
              ...place,
              date,
              from: range.from,
              to: range.to,
              step: STEP,
            }),
          ),
        )
        if (!current) return
        const moments = days.flatMap((d) => d.samples)
        setPath({ days, moments })
        setAt((t) => Math.min(t, moments.length - 1))
        setError(null)
      } catch (e) {
        if (current) setError((e as Error).message)
      }
    }
    const timer = setTimeout(() => void load(), 150)
    return () => {
      current = false
      clearTimeout(timer)
    }
    // `asked` stands for both.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])

  const end = path ? path.moments.length - 1 : 0
  useEffect(() => {
    if (!playing || end <= 0) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const moved = (((now - last) / 1000) * speed) / STEP
      last = now
      setAt((t) => (t + moved > end ? 0 : t + moved))
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, end])

  const sun = path?.moments.length ? sunAt(path.moments, at) : null
  const scene = useStore((s) => s.scene)
  const asmScene = useStore((s) => s.asmScene)
  const direction = sun?.direction ?? null
  useEffect(() => {
    view.current?.shine(direction)
    // `at` moves the sun; a new model needs shading too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, path, scene, asmScene])

  const day = path?.days.find(
    (d) => d.samples[0]?.time.slice(0, 10) === sun?.moment.time.slice(0, 10),
  )
  const time = (t: string | null | undefined) => t?.slice(11) ?? '—'
  const field = (label: string, type: 'date' | 'time', key: keyof typeof range) => (
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        value={range[key]}
        onChange={(e) => e.target.value && setRange({ ...range, [key]: e.target.value })}
      />
    </label>
  )
  const keep = () =>
    sun &&
    void editDisplay('display.light.add', {
      kind: { type: 'sun', ...place, time: sun.moment.time },
      name: 'Sun',
      shadows: true,
    })
  return (
    <PanelShell title="Solar Access" onCancel={close} error={error}>
      <Section title="Place">
        <NumberField
          label="Latitude (north +)"
          value={place.latitude}
          unit="°"
          onChange={(latitude) => setPlace({ ...place, latitude })}
        />
        <NumberField
          label="Longitude (east +)"
          value={place.longitude}
          unit="°"
          onChange={(longitude) => setPlace({ ...place, longitude })}
        />
        <NumberField
          label="Hours from UTC"
          value={place.utc_offset}
          onChange={(utc_offset) => setPlace({ ...place, utc_offset })}
        />
        <div className="hint">Up is +Y, north −Z and east +X in the model.</div>
      </Section>
      <Section title="Dates and times">
        {field('First day', 'date', 'first')}
        {field('Last day', 'date', 'last')}
        {field('From', 'time', 'from')}
        {field('To', 'time', 'to')}
      </Section>
      <Section title="Sun">
        {sun && (
          <>
            <div className="solar-time">
              <strong>{sun.moment.time.replace('T', ' ')}</strong>
              <span>
                {sun.direction
                  ? `${degrees(sun.moment.elevation).toFixed(0)}° high`
                  : 'Sun is down'}
              </span>
            </div>
            <input
              type="range"
              aria-label="Time"
              min={0}
              max={end}
              step={0.1}
              value={at}
              onChange={(e) => {
                setPlaying(false)
                setAt(Number(e.target.value))
              }}
            />
            <div className="row">
              <button className="primary" onClick={() => setPlaying(!playing)}>
                {playing ? 'Pause' : 'Play'}
              </button>
              <button onClick={keep} title="Add this sun to the document's lights">
                Keep as Light
              </button>
            </div>
            <Choice
              label="Speed"
              value={speed}
              options={[
                { value: 30, label: 'Half an hour a second' },
                { value: 60, label: 'An hour a second' },
                { value: 180, label: 'Three hours a second' },
              ]}
              onChange={setSpeed}
            />
            <div className="hint">
              Sunrise {time(day?.sunrise)}, sunset {time(day?.sunset)}, daylight{' '}
              {day
                ? `${Math.floor(day.daylight_minutes / 60)} h ${day.daylight_minutes % 60} min`
                : '—'}
            </div>
          </>
        )}
      </Section>
    </PanelShell>
  )
}
