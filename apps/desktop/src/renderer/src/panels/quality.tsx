/**
 * Surface quality panels: curvature, zebra stripes, wall thickness, edge
 * continuity, curvature combs and symmetry. They colour or annotate the
 * model while open and never change it.
 */
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { CallFailed, call } from '../core'
import type { Ref } from '../protocol'
import { type AnalysisOverlay, type PickKind, useStore } from '../store'
import { formatAngle, formatArea, formatLength, formatVolume } from '../units'
import {
  type FieldData,
  type FieldMeshData,
  type FieldOverlay,
  type LineOverlay,
  type Ramp,
  type ZebraOverlay,
  decodeField,
  rampCss,
} from '../viewport/fields'
import { decodeF32, decodeU32 } from '../protocol'
import {
  Check,
  Choice,
  IntField,
  LengthField,
  NumberField,
  PanelShell,
  RefBox,
  Section,
} from './fields'

const PRECISION = [
  { value: 0, label: 'Coarse (fastest)' },
  { value: 0.3, label: 'Medium' },
  { value: 0.7, label: 'Fine' },
  { value: 1, label: 'Finest' },
]

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

/** Show an overlay while the panel is open; clear it when the panel closes. */
function useOverlay(): (a: AnalysisOverlay | null) => void {
  const set = useStore((s) => s.setAnalysis)
  useEffect(() => () => useStore.getState().setAnalysis(null), [])
  return set
}

/**
 * Run an analysis whenever `request` changes (or the model does), keeping
 * only the latest answer. `null` skips.
 */
function useAnalysis<T>(request: object | null): {
  result: T | null
  error: string | null
  running: boolean
} {
  const revision = useStore((s) => s.snapshot?.revision ?? 0)
  const key = request ? `${revision}:${JSON.stringify(request)}` : null
  const [answer, setAnswer] = useState<{
    key: string
    result: T | null
    error: string | null
  } | null>(null)
  useEffect(() => {
    if (!key || !request) return
    let live = true
    call<T>('doc.analysis', { analysis: request })
      .then((result) => live && setAnswer({ key, result, error: null }))
      .catch((e: unknown) => {
        if (!live) return
        const error = e instanceof CallFailed && e.cancelled ? 'Cancelled' : (e as Error).message
        setAnswer((a) => ({ key, result: a?.result ?? null, error }))
      })
    return () => {
      live = false
    }
    // `key` stands for `request` and the model revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return {
    result: answer?.result ?? null,
    error: answer?.key === key ? answer.error : null,
    running: !!key && answer?.key !== key,
  }
}

/** Four significant figures, for range boxes. */
const round4 = (v: number) => Number(v.toPrecision(4))

/** A colour bar with its range, which the user can narrow. */
function FieldLegend(props: {
  field: FieldOverlay
  format: (v: number) => string
  onRange: (lo: number, hi: number) => void
  note?: ReactNode
}) {
  const f = props.field
  const span = Math.max(Math.abs(f.lo), Math.abs(f.hi))
  return (
    <Section title="Legend">
      <div className="field-legend">
        <div className="field-legend-bar" style={{ background: rampCss(f.ramp) }} />
        <div className="field-legend-labels">
          <span>{props.format(f.ramp === 'diverging' ? -span : f.lo)}</span>
          {f.ramp === 'diverging' && <span>0</span>}
          <span>{props.format(f.ramp === 'diverging' ? span : f.hi)}</span>
        </div>
      </div>
      <NumberField
        label="Range from"
        value={round4(f.lo)}
        onChange={(v) => props.onRange(v, f.hi)}
      />
      <NumberField label="Range to" value={round4(f.hi)} onChange={(v) => props.onRange(f.lo, v)} />
      <button className="link" onClick={() => props.onRange(f.min, f.max)}>
        Reset to model range
      </button>
      <div className="field muted">
        Model range {props.format(f.min)} to {props.format(f.max)}
      </div>
      {props.note}
    </Section>
  )
}

/** Keep a decoded field and its display range across recolours. */
function useField(
  data: FieldData | undefined,
  ramp: Ramp,
  title: string,
  extra?: Partial<AnalysisOverlay>,
  greyAbove?: number,
  accuracy = 0,
): [FieldOverlay | null, (lo: number, hi: number) => void] {
  const setOverlay = useOverlay()
  const decoded = useMemo(() => (data ? decodeField(data, ramp) : null), [data, ramp])
  // A range belongs to the field it was set on; a new field starts full.
  const [range, setRange] = useState<{ of: FieldOverlay; lo: number; hi: number } | null>(null)
  const field = useMemo(() => {
    if (!decoded) return null
    const f: FieldOverlay = { ...decoded }
    if (range?.of === decoded) [f.lo, f.hi] = [range.lo, range.hi]
    if (greyAbove !== undefined) {
      // Thin regions: red at zero through to the target; readings within
      // the measuring accuracy of the target count as on target.
      f.greyAbove = true
      f.lo = 0
      f.hi = greyAbove - Math.max(accuracy, greyAbove * 1e-3)
    }
    return f
  }, [decoded, range, greyAbove, accuracy])
  const extraKey = JSON.stringify(extra ?? {})
  useEffect(() => {
    if (!field) return setOverlay(null)
    setOverlay({ title, faces: {}, legend: [], field, ...extra })
    // `extraKey` stands for `extra`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, title, extraKey, setOverlay])
  return [field, (lo, hi) => decoded && setRange({ of: decoded, lo, hi })]
}

// ---- Curvature ----

const CURVATURE_KINDS = [
  { value: 'mean', label: 'Mean' },
  { value: 'gaussian', label: 'Gaussian' },
  { value: 'minimum', label: 'Minimum' },
  { value: 'maximum', label: 'Maximum' },
] as const
type CurvatureKind = (typeof CURVATURE_KINDS)[number]['value']

export function CurvaturePanel() {
  const close = useClose()
  const units = useStore((s) => s.snapshot!.units)
  const [kind, setKind] = useState<CurvatureKind>('mean')
  const [precision, setPrecision] = useState(0.3)
  const [radius, setRadius] = useState(false)
  const { result, error, running } = useAnalysis<{ field: FieldData }>({
    type: 'curvature',
    kind,
    precision,
  })
  const ramp: Ramp =
    result && result.field.min < -1e-9 && result.field.max > 1e-9 ? 'diverging' : 'spectrum'
  const [field, onRange] = useField(result?.field, ramp, 'Curvature')
  const format = (k: number) => {
    if (kind === 'gaussian') return `${k.toPrecision(3)} /mm²`
    if (radius) return Math.abs(k) < 1e-9 ? 'flat' : `R ${formatLength(1 / Math.abs(k), units)}`
    return `${k.toPrecision(3)} /mm`
  }
  return (
    <PanelShell title="Curvature" onCancel={close} onOk={close} error={error}>
      <Section title="Display">
        <Choice label="Curvature" value={kind} options={[...CURVATURE_KINDS]} onChange={setKind} />
        {kind !== 'gaussian' && (
          <Check label="Show as radius" value={radius} onChange={setRadius} />
        )}
        <Choice label="Precision" value={precision} options={PRECISION} onChange={setPrecision} />
        {running && <div className="field muted">Calculating…</div>}
      </Section>
      {field && (
        <FieldLegend
          field={field}
          format={format}
          onRange={onRange}
          note={<div className="field muted">Convex is positive; flat faces have none.</div>}
        />
      )}
    </PanelShell>
  )
}

// ---- Zebra stripes ----

export function ZebraPanel() {
  const close = useClose()
  const setOverlay = useOverlay()
  const [precision, setPrecision] = useState(0.3)
  const [stripes, setStripes] = useState(16)
  const [width, setWidth] = useState(0.5)
  const [sharpness, setSharpness] = useState(0.7)
  const [direction, setDirection] = useState<ZebraOverlay['direction']>('horizontal')
  const { result, error, running } = useAnalysis<{ mesh: FieldMeshData }>({
    type: 'zebra',
    precision,
  })
  const mesh = useMemo(
    () =>
      result && {
        positions: decodeF32(result.mesh.positions),
        normals: decodeF32(result.mesh.normals),
        indices: decodeU32(result.mesh.indices),
        faceRanges: decodeU32(result.mesh.face_ranges),
      },
    [result],
  )
  useEffect(() => {
    if (!mesh) return
    setOverlay({
      title: 'Zebra stripes',
      faces: {},
      legend: [],
      zebra: { ...mesh, stripes, width, sharpness, direction },
    })
  }, [mesh, stripes, width, sharpness, direction, setOverlay])
  return (
    <PanelShell title="Zebra Stripes" onCancel={close} onOk={close} error={error}>
      <Section title="Stripes">
        <IntField
          label="Number of stripes"
          value={stripes}
          onChange={(n) => setStripes(Math.min(128, n))}
          min={2}
        />
        <NumberField
          label="Stripe width (0–1)"
          value={width}
          onChange={(v) => setWidth(Math.min(0.95, Math.max(0.05, v)))}
        />
        <NumberField
          label="Sharpness (0–1)"
          value={sharpness}
          onChange={(v) => setSharpness(Math.min(1, Math.max(0, v)))}
        />
        <Choice
          label="Direction"
          value={direction}
          options={[
            { value: 'horizontal', label: 'Horizontal' },
            { value: 'vertical', label: 'Vertical' },
            { value: 'spherical', label: 'Spherical' },
          ]}
          onChange={setDirection}
        />
        <Choice label="Precision" value={precision} options={PRECISION} onChange={setPrecision} />
        {running && <div className="field muted">Tessellating…</div>}
      </Section>
      <div className="field muted">
        Rotate the model: stripes that kink show a tangency break, stripes that jump show a gap.
      </div>
    </PanelShell>
  )
}

// ---- Thickness ----

interface ThicknessResult {
  field: FieldData
  regions: { faces: (Ref | null)[]; area: number; volume: number; min: number; max: number }[]
  /** mm; readings this close to the target count as on target. */
  accuracy: number
}

export function ThicknessPanel() {
  const close = useClose()
  const units = useStore((s) => s.snapshot!.units)
  const setHighlights = useStore((s) => s.setHighlights)
  const [target, setTarget] = useState(2)
  const [mode, setMode] = useState<'thin' | 'thick'>('thin')
  const [method, setMethod] = useState<'ray' | 'sphere'>('ray')
  const [precision, setPrecision] = useState(0.3)
  const [corners, setCorners] = useState(false)
  const [full, setFull] = useState(false)
  // Thickness can take a few seconds, so it runs on request.
  const [request, setRequest] = useState<object | null>(null)
  const { result, error, running } = useAnalysis<ThicknessResult>(request)
  const [field, onRange] = useField(
    result?.field,
    mode === 'thin' ? 'thin' : 'spectrum',
    'Thickness',
    undefined,
    full || mode === 'thick' ? undefined : (request as { target?: number } | null)?.target,
    result?.accuracy,
  )
  const length = (v: number) => formatLength(v, units)
  return (
    <PanelShell title="Thickness Analysis" onCancel={close} onOk={close} error={error}>
      <Section title="Analysis parameters">
        <LengthField label="Target thickness" value={target} onChange={setTarget} />
        <Choice
          label="Show"
          value={mode}
          options={[
            { value: 'thin', label: 'Thin regions (below target)' },
            { value: 'thick', label: 'Thick regions (above target)' },
          ]}
          onChange={setMode}
        />
        <Choice
          label="Method"
          value={method}
          options={[
            { value: 'ray', label: 'Ray (through the wall)' },
            { value: 'sphere', label: 'Sphere (largest inscribed ball)' },
          ]}
          onChange={setMethod}
        />
        {method === 'sphere' && (
          <Check label="Treat corners as zero thickness" value={corners} onChange={setCorners} />
        )}
        <Choice label="Resolution" value={precision} options={PRECISION} onChange={setPrecision} />
        {mode === 'thin' && <Check label="Full colour range" value={full} onChange={setFull} />}
        <button
          className="primary"
          disabled={running}
          onClick={() =>
            setRequest({
              type: 'thickness',
              target,
              mode,
              method,
              precision,
              corners_zero: corners,
            })
          }
        >
          {running ? 'Calculating…' : 'Calculate'}
        </button>
      </Section>
      {field && (
        <FieldLegend
          field={field}
          format={length}
          onRange={onRange}
          note={
            result && (
              <div className="field muted">
                Readings are accurate to ±{length(result.accuracy)}.
              </div>
            )
          }
        />
      )}
      {result && (
        <Section
          title={`${result.regions.length} ${mode} region${result.regions.length === 1 ? '' : 's'}`}
        >
          <div className="region-list">
            {result.regions.slice(0, 50).map((r, i) => (
              <button
                key={i}
                className="region-row"
                onClick={() => void setHighlights(r.faces.filter((f): f is Ref => !!f))}
              >
                <span>{i + 1}</span>
                <span>{formatArea(r.area, units)}</span>
                <span>
                  {length(r.min)} – {length(r.max)}
                </span>
              </button>
            ))}
          </div>
          <div className="field muted">
            Total{' '}
            {formatArea(
              result.regions.reduce((a, r) => a + r.area, 0),
              units,
            )}
            , about{' '}
            {formatVolume(
              result.regions.reduce((a, r) => a + r.volume, 0),
              units,
            )}
          </div>
        </Section>
      )}
    </PanelShell>
  )
}

// ---- Edge continuity ----

interface EdgeResult {
  max: number
  edges: {
    edge: number
    ref: Ref | null
    max: number
    min: number
    mean: number
    worst: [number, number, number]
    samples: [number, number, number, number][]
  }[]
}

const EDGE_KINDS: PickKind[] = ['edge']

/** Green under 0.05°, yellow to 1°, red beyond. */
function angleColor(rad: number): number {
  const deg = (rad * 180) / Math.PI
  if (deg < 0.05) return 0x16a34a
  if (deg < 1) return 0xeab308
  return 0xdc2626
}

export function EdgeContinuityPanel() {
  const close = useClose()
  const setOverlay = useOverlay()
  const units = useStore((s) => s.snapshot!.units)
  const [edges, setEdges] = useState<Ref[]>([])
  const [samples, setSamples] = useState(24)
  const [sharp, setSharp] = useState(false)
  const { result, error, running } = useAnalysis<EdgeResult>({
    type: 'edge_deviation',
    edges,
    samples,
  })
  const shown = useMemo(
    () =>
      result?.edges.filter((e) => edges.length > 0 || sharp || e.max < (5 * Math.PI) / 180) ?? [],
    [result, edges, sharp],
  )
  useEffect(() => {
    if (!result) return
    // A short tick at each sample, coloured by its angle.
    const byColor = new Map<number, number[]>()
    for (const e of shown) {
      for (let i = 0; i + 1 < e.samples.length; i++) {
        const a = e.samples[i]!
        const b = e.samples[i + 1]!
        const c = angleColor(Math.max(a[3], b[3]))
        const list = byColor.get(c) ?? []
        list.push(a[0], a[1], a[2], b[0], b[1], b[2])
        byColor.set(c, list)
      }
    }
    const lines: LineOverlay[] = [...byColor].map(([color, segments]) => ({ color, segments }))
    setOverlay({ title: 'Edge continuity', faces: {}, legend: [], lines })
  }, [result, shown, setOverlay])
  const worst = shown.reduce(
    (w, e) => (e.max > (w?.max ?? -1) ? e : w),
    null as EdgeResult['edges'][number] | null,
  )
  return (
    <PanelShell title="Edge Continuity" onCancel={close} onOk={close} error={error}>
      <Section title="Edges">
        <RefBox
          label="Edges (all smooth edges when empty)"
          refs={edges}
          onChange={setEdges}
          kinds={EDGE_KINDS}
          active
          onActivate={() => {}}
        />
        <IntField
          label="Samples per edge"
          value={samples}
          onChange={(n) => setSamples(Math.min(200, n))}
          min={2}
        />
        {edges.length === 0 && (
          <Check label="Include sharp edges (over 5°)" value={sharp} onChange={setSharp} />
        )}
        {running && <div className="field muted">Measuring…</div>}
      </Section>
      {result && (
        <Section title="Results">
          <div className="legend">
            <div className="legend-row">
              <span className="swatch" style={{ background: '#16a34a' }} />
              Under 0.05° (tangent)
            </div>
            <div className="legend-row">
              <span className="swatch" style={{ background: '#eab308' }} />
              0.05° to 1°
            </div>
            <div className="legend-row">
              <span className="swatch" style={{ background: '#dc2626' }} />
              Over 1°
            </div>
          </div>
          <div className="field">{shown.length} edges</div>
          {worst && (
            <div className="field">
              Largest {formatAngle(worst.max, units)} at (
              {worst.worst.map((v) => v.toFixed(2)).join(', ')})
            </div>
          )}
          {shown.length > 0 && (
            <div className="field">
              Average {formatAngle(shown.reduce((a, e) => a + e.mean, 0) / shown.length, units)}
            </div>
          )}
        </Section>
      )}
    </PanelShell>
  )
}

// ---- Curvature combs ----

interface CombResult {
  combs: { points: [number, number, number][]; tips: [number, number, number][]; max: number }[]
}

export function CombsPanel() {
  const close = useClose()
  const setOverlay = useOverlay()
  const units = useStore((s) => s.snapshot!.units)
  const features = useStore((s) => s.snapshot!.features)
  const sketches = useMemo(() => features.filter((f) => f.type === 'sketch'), [features])
  const [edges, setEdges] = useState<Ref[]>([])
  const [sketch, setSketch] = useState<number | ''>('')
  const [density, setDensity] = useState(40)
  const [scale, setScale] = useState(50)
  const request =
    edges.length || sketch !== ''
      ? { type: 'curvature_combs', edges, sketch: sketch === '' ? null : sketch, density, scale }
      : null
  const { result, error } = useAnalysis<CombResult>(request)
  useEffect(() => {
    if (!result) return
    const teeth: number[] = []
    const envelope: number[] = []
    for (const c of result.combs) {
      c.points.forEach((p, i) => {
        const t = c.tips[i]!
        teeth.push(...p, ...t)
        const n = c.tips[i + 1]
        if (n) envelope.push(...t, ...n)
      })
    }
    setOverlay({
      title: 'Curvature combs',
      faces: {},
      legend: [],
      lines: [
        { color: 0x7c3aed, segments: teeth },
        { color: 0xdb2777, segments: envelope },
      ],
    })
  }, [result, setOverlay])
  const max = result?.combs.reduce((m, c) => Math.max(m, c.max), 0) ?? 0
  return (
    <PanelShell title="Curvature Combs" onCancel={close} onOk={close} error={error}>
      <Section title="Curves">
        <RefBox
          label="Edges"
          refs={edges}
          onChange={setEdges}
          kinds={EDGE_KINDS}
          active
          onActivate={() => {}}
        />
        <Choice
          label="Sketch"
          value={sketch}
          options={[
            { value: '', label: 'None' },
            ...sketches.map((s) => ({ value: s.id, label: s.name })),
          ]}
          onChange={setSketch}
        />
      </Section>
      <Section title="Comb">
        <IntField
          label="Density (teeth)"
          value={density}
          onChange={(n) => setDensity(Math.min(400, n))}
          min={2}
        />
        <NumberField
          label="Scale (mm per 1/mm)"
          value={scale}
          onChange={(v) => setScale(Math.max(0.001, v))}
        />
      </Section>
      {result && max > 0 && (
        <div className="field">Tightest radius {formatLength(1 / max, units)}</div>
      )}
    </PanelShell>
  )
}

// ---- Symmetry ----

const SYMMETRY: Record<string, [string, number]> = {
  symmetric: ['Symmetric faces', 0x16a34a],
  non_symmetric: ['Non-symmetric faces', 0xeab308],
  unique: ['Unique faces', 0xdc2626],
}

const PLANE_KINDS: PickKind[] = ['face', 'datum', 'std_plane']

export function SymmetryPanel() {
  const close = useClose()
  const setOverlay = useOverlay()
  const overlay = useStore((s) => s.analysis)
  const [plane, setPlane] = useState<Ref[]>([{ type: 'right_plane' }])
  const [tolerance, setTolerance] = useState(0.01)
  const { result, error, running } = useAnalysis<{ faces: { face: number; class: string }[] }>(
    plane[0] ? { type: 'symmetry', plane: plane[0], tolerance } : null,
  )
  useEffect(() => {
    if (!result) return
    const counts = new Map<string, number>()
    const faces: Record<number, number> = {}
    for (const f of result.faces) {
      const c = SYMMETRY[f.class]
      if (!c) continue
      faces[f.face] = c[1]
      counts.set(f.class, (counts.get(f.class) ?? 0) + 1)
    }
    setOverlay({
      title: 'Symmetry check',
      faces,
      legend: Object.entries(SYMMETRY)
        .filter(([k]) => counts.has(k))
        .map(([k, [label, color]]) => ({ label, color, count: counts.get(k)! })),
    })
  }, [result, setOverlay])
  return (
    <PanelShell title="Symmetry Check" onCancel={close} onOk={close} error={error}>
      <Section title="Mirror plane">
        <RefBox
          label="Plane"
          refs={plane}
          onChange={setPlane}
          kinds={PLANE_KINDS}
          single
          active
          onActivate={() => {}}
        />
        <LengthField label="Tolerance" value={tolerance} onChange={setTolerance} />
        {running && <div className="field muted">Comparing…</div>}
      </Section>
      {overlay && (
        <div className="legend">
          {overlay.legend.map((l) => (
            <div key={l.label} className="legend-row">
              <span
                className="swatch"
                style={{ background: `#${l.color.toString(16).padStart(6, '0')}` }}
              />
              {l.label}: {l.count}
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  )
}

/** Gradual draft: the draft angle as a continuous field. */
export function useDraftField(
  pull: Ref | undefined,
  reverse: boolean,
  angle: number,
  enabled: boolean,
): FieldOverlay | null {
  const { result } = useAnalysis<{ field: FieldData }>(
    enabled && pull ? { type: 'draft_field', pull, reverse, precision: 0.3 } : null,
  )
  const decoded = useMemo(() => (result ? decodeField(result.field, 'diverging') : null), [result])
  // The colour range follows the draft angle without asking the core again.
  return useMemo(() => {
    if (!decoded) return null
    const a = Math.max(angle * 3, (2 * Math.PI) / 180)
    return { ...decoded, lo: -a, hi: a }
  }, [decoded, angle])
}
