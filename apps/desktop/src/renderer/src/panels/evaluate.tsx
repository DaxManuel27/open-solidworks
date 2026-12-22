/**
 * Evaluate panels: section properties, sensors, performance evaluation,
 * check entity and import diagnostics, geometry analysis and comparing
 * parts. None of them change the model except healing and sensors.
 */
import { useEffect, useMemo, useState } from 'react'
import { call } from '../core'
import type { Ref, SensorKind, SensorLimit, SensorView, Units } from '../protocol'
import { useStore } from '../store'
import { formatAngle, formatArea, formatLength } from '../units'
import type { SectionView } from '../../../shared/tools.gen'
import { cutsAnything, shownSection } from '../viewport/section-state'
import { AngleField, Choice, LengthField, NumberField, PanelShell, RefBox, Section } from './fields'
import { cutPlaneNames, sectionViewProperties } from './section'

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

/** Highlight a list of references from a result row. */
function useHighlight(): (refs: (Ref | null | undefined)[]) => void {
  const set = useStore((s) => s.setHighlights)
  return (refs) => void set(refs.filter((r): r is Ref => !!r))
}

const MM4: Record<Units['length'], number> = {
  mm: 1,
  cm: 1e4,
  m: 1e12,
  in: 25.4 ** 4,
  ft: 304.8 ** 4,
}

// ---- Section properties ----

type SectionMode = 'faces' | 'sketch' | 'plane' | 'view'

interface SectionResult {
  area: number
  centroid: [number, number, number]
  ixx: number
  iyy: number
  ixy: number
  polar: number
  principal: [number, number]
  angle: number
}

export function SectionPropertiesPanel() {
  const close = useClose()
  const units = useStore((s) => s.snapshot!.units)
  const features = useStore((s) => s.snapshot!.features)
  const sketches = useMemo(() => features.filter((f) => f.type === 'sketch'), [features])
  const frames = useMemo(() => features.filter((f) => f.type === 'coord_sys'), [features])
  const [mode, setMode] = useState<SectionMode>('faces')
  const [faces, setFaces] = useState<Ref[]>([])
  const [plane, setPlane] = useState<Ref[]>([{ type: 'front_plane' }])
  const [sketch, setSketch] = useState(sketches[0]?.id ?? 0)
  const [cutPlane, setCutPlane] = useState(0)
  const viewSection = useMemo(() => shownSection(), [])
  const [frame, setFrame] = useState(0)
  const [result, setResult] = useState<SectionResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const target =
    mode === 'faces'
      ? faces.length
        ? { type: 'faces', faces }
        : null
      : mode === 'sketch'
        ? sketch
          ? { type: 'sketch', sketch }
          : null
        : mode === 'view'
          ? { type: 'view', plane: cutPlane }
          : plane[0]
            ? { type: 'plane', plane: plane[0] }
            : null
  const key = JSON.stringify({ target, frame, section: mode === 'view' && viewSection })
  useEffect(() => {
    const { target, frame, section } = JSON.parse(key) as {
      target: { type: string; plane?: number } | null
      frame: number
      section: SectionView
    }
    if (!target) return
    let live = true
    const relative = frame ? { type: 'feature', id: frame } : null
    ;(target.type === 'view'
      ? sectionViewProperties(section, target.plane!, relative)
      : call<SectionResult>('section_properties', { target, frame: relative })
    )
      .then((r) => live && (setResult(r), setError(null)))
      .catch((e: Error) => live && (setResult(null), setError(e.message)))
    return () => {
      live = false
    }
  }, [key])
  const m4 = (v: number) => `${(v / MM4[units.length]).toFixed(units.decimals)} ${units.length}⁴`
  return (
    <PanelShell title="Section Properties" onCancel={close} onOk={close} error={error}>
      <Section title="Section">
        <Choice
          label="Of"
          value={mode}
          options={[
            { value: 'faces', label: 'Planar faces' },
            { value: 'sketch', label: 'Sketch regions' },
            { value: 'plane', label: 'Cut through the solids' },
            ...(cutsAnything(viewSection)
              ? [{ value: 'view' as const, label: 'Section view' }]
              : []),
          ]}
          onChange={setMode}
        />
        {mode === 'faces' && (
          <RefBox
            label="Faces"
            refs={faces}
            onChange={setFaces}
            kinds={['face']}
            active
            onActivate={() => {}}
          />
        )}
        {mode === 'sketch' && (
          <Choice
            label="Sketch"
            value={sketch}
            options={sketches.map((s) => ({ value: s.id, label: s.name }))}
            onChange={setSketch}
          />
        )}
        {mode === 'plane' && (
          <RefBox
            label="Plane"
            refs={plane}
            onChange={setPlane}
            kinds={['face', 'datum', 'std_plane']}
            single
            active
            onActivate={() => {}}
          />
        )}
        {mode === 'view' && (
          <Choice
            label="Cut faces on"
            value={cutPlane}
            options={cutPlaneNames(viewSection!).map((label, value) => ({ value, label }))}
            onChange={setCutPlane}
          />
        )}
        <Choice
          label="Relative to"
          value={frame}
          options={[
            { value: 0, label: 'Model origin' },
            ...frames.map((f) => ({ value: f.id, label: f.name })),
          ]}
          onChange={setFrame}
        />
      </Section>
      {result && (
        <Section title="Results">
          <table className="results">
            <tbody>
              <tr>
                <th>Area</th>
                <td>{formatArea(result.area, units)}</td>
              </tr>
              <tr>
                <th>Centroid</th>
                <td>{result.centroid.map((v) => formatLength(v, units, false)).join(', ')}</td>
              </tr>
              <tr>
                <th>Ixx (about the in-plane x axis)</th>
                <td>{m4(result.ixx)}</td>
              </tr>
              <tr>
                <th>Iyy</th>
                <td>{m4(result.iyy)}</td>
              </tr>
              <tr>
                <th>Ixy (product)</th>
                <td>{m4(result.ixy)}</td>
              </tr>
              <tr>
                <th>Polar moment J</th>
                <td>{m4(result.polar)}</td>
              </tr>
              <tr>
                <th>Principal moments</th>
                <td>
                  {m4(result.principal[0])}, {m4(result.principal[1])}
                </td>
              </tr>
              <tr>
                <th>Principal axis angle</th>
                <td>{formatAngle(result.angle, units)}</td>
              </tr>
            </tbody>
          </table>
        </Section>
      )}
    </PanelShell>
  )
}

// ---- Sensors ----

const LIMITS = [
  { value: 'none', label: 'No alert' },
  { value: 'greater_than', label: 'Greater than' },
  { value: 'less_than', label: 'Less than' },
  { value: 'within', label: 'Within' },
  { value: 'outside', label: 'Outside' },
] as const
type LimitType = (typeof LIMITS)[number]['value']

function limitOf(type: LimitType, a: number, b: number): SensorLimit | null {
  switch (type) {
    case 'greater_than':
    case 'less_than':
      return { type, value: a }
    case 'within':
    case 'outside':
      return { type, min: Math.min(a, b), max: Math.max(a, b) }
    default:
      return null
  }
}

export function sensorValue(s: SensorView, u: Units): string {
  if (s.value === null) return s.error ?? '—'
  const k = s.sensor
  if (k.type === 'mass_property') {
    if (k.quantity === 'mass') return `${s.value.toFixed(4)} kg`
    if (k.quantity === 'volume') return `${s.value.toFixed(1)} mm³`
    if (k.quantity === 'surface_area') return formatArea(s.value, u)
    return formatLength(s.value, u)
  }
  if (k.type === 'measurement' && k.quantity === 'angle') return formatAngle(s.value, u)
  if (k.type === 'measurement' && k.quantity === 'area') return formatArea(s.value, u)
  return formatLength(s.value, u)
}

export function SensorsPanel() {
  const close = useClose()
  const run = useStore((s) => s.run)
  const units = useStore((s) => s.snapshot!.units)
  const sensors = useStore((s) => s.snapshot!.sensors)
  const parameters = useStore((s) => s.snapshot!.parameters)
  const [kind, setKind] = useState<'mass_property' | 'dimension'>('mass_property')
  const [quantity, setQuantity] = useState<'mass' | 'volume' | 'surface_area'>('mass')
  const [key, setKey] = useState(parameters[0]?.key ?? '')
  const [limit, setLimit] = useState<LimitType>('none')
  const [a, setA] = useState(0)
  const [b, setB] = useState(0)
  const [name, setName] = useState('')
  const add = async () => {
    const sensor: SensorKind =
      kind === 'mass_property' ? { type: 'mass_property', quantity } : { type: 'dimension', key }
    await run('sensor.add', {
      sensor,
      name: name || null,
      limit: limitOf(limit, a, b),
    })
    setName('')
  }
  return (
    <PanelShell title="Sensors" onCancel={close} onOk={close}>
      <Section title={`Sensors (${sensors?.length ?? 0})`}>
        {(sensors ?? []).length === 0 && (
          <p className="hint">Add a sensor below, or use Create sensor in Measure.</p>
        )}
        {(sensors ?? []).map((s) => (
          <div key={s.id} className={`sensor-row${s.alert ? ' alert' : ''}`}>
            <span title={s.error ?? undefined}>
              {s.alert ? '⚠ ' : ''}
              {s.name}
            </span>
            <span>{s.sensor.enabled ? sensorValue(s, units) : 'off'}</span>
            <button
              className="link"
              onClick={() => void run('sensor.update', { id: s.id, enabled: !s.sensor.enabled })}
            >
              {s.sensor.enabled ? 'Disable' : 'Enable'}
            </button>
            <button className="link" onClick={() => void run('sensor.delete', { id: s.id })}>
              Delete
            </button>
          </div>
        ))}
      </Section>
      <Section title="Add a sensor">
        <label className="field">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <Choice
          label="Watch"
          value={kind}
          options={[
            { value: 'mass_property', label: 'Mass property' },
            { value: 'dimension', label: 'Dimension' },
          ]}
          onChange={setKind}
        />
        {kind === 'mass_property' ? (
          <Choice
            label="Property"
            value={quantity}
            options={[
              { value: 'mass', label: 'Mass (kg)' },
              { value: 'volume', label: 'Volume (mm³)' },
              { value: 'surface_area', label: 'Surface area (mm²)' },
            ]}
            onChange={setQuantity}
          />
        ) : (
          <Choice
            label="Dimension"
            value={key}
            options={parameters.map((p) => ({ value: p.key, label: p.key }))}
            onChange={setKey}
          />
        )}
        <Choice label="Alert when" value={limit} options={[...LIMITS]} onChange={setLimit} />
        {limit !== 'none' && (
          <NumberField
            label={limit.includes('than') ? 'Value' : 'From'}
            value={a}
            onChange={setA}
          />
        )}
        {(limit === 'within' || limit === 'outside') && (
          <NumberField label="To" value={b} onChange={setB} />
        )}
        <button className="primary" onClick={() => void add()}>
          Add sensor
        </button>
      </Section>
    </PanelShell>
  )
}

// ---- Performance evaluation ----

interface Stats {
  features: Record<string, number>
  solids: number
  surfaces: number
  meshes: number
  faces: number
  edges: number
  vertices: number
  triangles: number
  rebuild_total: number
  rebuild: { id: number; name: string; seconds: number; share: number }[]
}

export function PerformancePanel() {
  const close = useClose()
  const run = useStore((s) => s.run)
  const snapshot = useStore((s) => s.snapshot)
  const [stats, setStats] = useState<Stats | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = (rebuild: boolean) => {
    setRebuilding(rebuild)
    call<Stats>('doc.statistics', { rebuild })
      .then((s) => (setStats(s), setError(null)))
      .catch((e: Error) => setError(e.message))
      .finally(() => setRebuilding(false))
  }
  useEffect(() => {
    let live = true
    call<Stats>('doc.statistics', { rebuild: false })
      .then((s) => live && (setStats(s), setError(null)))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [snapshot])
  const ms = (s: number) => (s < 1 ? `${(s * 1000).toFixed(1)} ms` : `${s.toFixed(2)} s`)
  return (
    <PanelShell title="Performance Evaluation" onCancel={close} onOk={close} error={error}>
      <Section title="Rebuild">
        <button className="primary" disabled={rebuilding} onClick={() => load(true)}>
          {rebuilding ? 'Rebuilding…' : 'Rebuild all and time each feature'}
        </button>
        {stats && <p className="hint">Total {ms(stats.rebuild_total)}</p>}
        {stats && (
          <div className="region-list">
            {stats.rebuild.map((f) => {
              const feature = snapshot?.features.find((x) => x.id === f.id)
              return (
                <div key={f.id} className="perf-row">
                  <span>{f.name}</span>
                  <span>{ms(f.seconds)}</span>
                  <span className="perf-bar">
                    <span style={{ width: `${Math.round(f.share * 100)}%` }} />
                  </span>
                  <button
                    className="link"
                    title={feature?.suppressed ? 'Unsuppress' : 'Suppress'}
                    onClick={() =>
                      void run('feature.suppress', { id: f.id, suppressed: !feature?.suppressed })
                    }
                  >
                    {feature?.suppressed ? 'Unsuppress' : 'Suppress'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </Section>
      {stats && (
        <Section title="Statistics">
          <table className="results">
            <tbody>
              <tr>
                <th>Solid / surface / mesh bodies</th>
                <td>
                  {stats.solids} / {stats.surfaces} / {stats.meshes}
                </td>
              </tr>
              <tr>
                <th>Faces / edges / vertices</th>
                <td>
                  {stats.faces} / {stats.edges} / {stats.vertices}
                </td>
              </tr>
              {stats.triangles > 0 && (
                <tr>
                  <th>Mesh triangles</th>
                  <td>{stats.triangles}</td>
                </tr>
              )}
              {Object.entries(stats.features).map(([k, v]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </PanelShell>
  )
}

// ---- Check entity and import diagnostics ----

interface Entry {
  face?: number
  edge?: number
  ref: Ref | null
  gap?: number
}

interface CheckResult {
  ok: boolean
  invalid_faces: Entry[]
  invalid_edges: Entry[]
  short_edges: Entry[]
  edge_gaps: Entry[]
  open_edges: Entry[]
  max_edge_gap: number
  max_vertex_gap: number
  min_radius: { radius: number; face: number } | null
  solids: number
}

function ProblemRow(props: { label: string; items: Entry[]; onPick: (r: Entry[]) => void }) {
  return (
    <button
      className="region-row"
      disabled={!props.items.length}
      onClick={() => props.onPick(props.items)}
    >
      <span>{props.items.length ? '⚠' : '✓'}</span>
      <span>{props.label}</span>
      <span>{props.items.length}</span>
    </button>
  )
}

export function CheckPanel() {
  const close = useClose()
  const units = useStore((s) => s.snapshot!.units)
  const run = useStore((s) => s.run)
  const highlight = useHighlight()
  const [shortEdge, setShortEdge] = useState(0.01)
  const [gap, setGap] = useState(0.001)
  const [tolerance, setTolerance] = useState(0.01)
  const [result, setResult] = useState<CheckResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const check = () => {
    setBusy(true)
    call<CheckResult>('doc.check', { short_edge: shortEdge, gap })
      .then((r) => (setResult(r), setError(null)))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  const heal = async (faces: boolean, gaps: boolean) => {
    const r = await run('feature.add', { feature: { type: 'heal', faces, gaps, tolerance } })
    if (r) check()
  }
  const pick = (items: Entry[]) => highlight(items.map((i) => i.ref))
  return (
    <PanelShell title="Check Entity" onCancel={close} onOk={close} error={error}>
      <Section title="Check">
        <LengthField label="Short edges under" value={shortEdge} onChange={setShortEdge} />
        <LengthField label="Gaps over" value={gap} onChange={setGap} />
        <button className="primary" disabled={busy} onClick={check}>
          {busy ? 'Checking…' : 'Check'}
        </button>
      </Section>
      {result && (
        <Section title={result.ok ? 'No invalid geometry' : 'Problems'}>
          <ProblemRow label="Invalid faces" items={result.invalid_faces} onPick={pick} />
          <ProblemRow label="Invalid edges" items={result.invalid_edges} onPick={pick} />
          <ProblemRow label="Short edges" items={result.short_edges} onPick={pick} />
          <ProblemRow label="Edge gaps" items={result.edge_gaps} onPick={pick} />
          <ProblemRow label="Open edges" items={result.open_edges} onPick={pick} />
          <p className="hint">
            Largest edge gap {formatLength(result.max_edge_gap, units)}, vertex gap{' '}
            {formatLength(result.max_vertex_gap, units)}
            {result.min_radius && (
              <>; tightest radius {formatLength(result.min_radius.radius, units)}</>
            )}
          </p>
        </Section>
      )}
      <Section title="Import diagnostics" open={false}>
        <p className="hint">
          Repairs add a Heal feature after the import, so they replay on rebuild.
        </p>
        <LengthField label="Repair tolerance" value={tolerance} onChange={setTolerance} />
        <div className="button-row">
          <button className="link" onClick={() => void heal(true, true)}>
            Heal all
          </button>
          <button className="link" onClick={() => void heal(true, false)}>
            Heal faces
          </button>
          <button className="link" onClick={() => void heal(false, true)}>
            Fill gaps
          </button>
        </div>
      </Section>
    </PanelShell>
  )
}

// ---- Geometry analysis ----

interface GeometryResult {
  small_edges: { ref: Ref | null }[]
  small_faces: { ref: Ref | null }[]
  sliver_faces: { ref: Ref | null }[]
  knife_edges: { ref: Ref | null }[]
  knife_vertices: { ref: Ref | null }[]
  discontinuous_faces: { ref: Ref | null }[]
  discontinuous_edges: { ref: Ref | null }[]
}

export function GeometryAnalysisPanel() {
  const close = useClose()
  const highlight = useHighlight()
  const [smallEdge, setSmallEdge] = useState(0.1)
  const [smallFace, setSmallFace] = useState(0.01)
  const [sliver, setSliver] = useState(0.1)
  const [knife, setKnife] = useState((10 * Math.PI) / 180)
  const [result, setResult] = useState<GeometryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const analyse = () => {
    setBusy(true)
    call<GeometryResult>('doc.geometry_analysis', {
      small_edge: smallEdge,
      small_face: smallFace,
      sliver_width: sliver,
      knife_angle: knife,
    })
      .then((r) => (setResult(r), setError(null)))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  const rows: [keyof GeometryResult, string][] = [
    ['small_edges', 'Short edges'],
    ['small_faces', 'Small faces'],
    ['sliver_faces', 'Sliver faces'],
    ['knife_edges', 'Knife edges'],
    ['knife_vertices', 'Knife vertices'],
    ['discontinuous_faces', 'Discontinuous faces'],
    ['discontinuous_edges', 'Discontinuous edges'],
  ]
  return (
    <PanelShell title="Geometry Analysis" onCancel={close} onOk={close} error={error}>
      <Section title="Find">
        <LengthField label="Edges shorter than" value={smallEdge} onChange={setSmallEdge} />
        <NumberField
          label="Faces smaller than (mm²)"
          value={smallFace}
          onChange={setSmallFace}
          min={0}
        />
        <LengthField label="Slivers narrower than" value={sliver} onChange={setSliver} />
        <AngleField label="Knife angle under" value={knife} onChange={setKnife} />
        <button className="primary" disabled={busy} onClick={analyse}>
          {busy ? 'Analysing…' : 'Analyse'}
        </button>
      </Section>
      {result && (
        <Section title="Results">
          {rows.map(([k, label]) => (
            <ProblemRow
              key={k}
              label={label}
              items={result[k]}
              onPick={(items) => highlight(items.map((i) => i.ref))}
            />
          ))}
        </Section>
      )}
    </PanelShell>
  )
}

// ---- Compare documents ----

interface Comparison {
  properties: { key: string; a: string | null; b: string | null }[]
  features: { id: number; name: string; change: string }[]
  volume: [number, number]
  area: [number, number]
  faces: [number, number]
  only_a: number
  only_b: number
  /** Annotation changes from the other part to this one. */
  pmi?: {
    change: 'added' | 'removed' | 'changed'
    kind: string
    label: string
    a: number | null
    b: number | null
    fields?: { field: string; from: string; to: string }[]
  }[]
}

export function CompareDocumentsPanel() {
  const close = useClose()
  const units = useStore((s) => s.snapshot!.units)
  const [path, setPath] = useState<string | null>(null)
  const [result, setResult] = useState<Comparison | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pick = async () => {
    const p = await window.openforge.openDialog('component')
    if (!p) return
    setPath(p)
    try {
      setResult(await call<Comparison>('doc.compare', { path: p }))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const vol = (v: number) => `${(v / 1000).toFixed(units.decimals)} cm³`
  return (
    <PanelShell title="Compare Parts" onCancel={close} onOk={close} error={error}>
      <Section title="Compare with">
        <p className="hint">{path ?? 'Choose another version of this part.'}</p>
        <button className="primary" onClick={() => void pick()}>
          Choose part…
        </button>
      </Section>
      {result && (
        <>
          <Section title="Geometry">
            <table className="results">
              <tbody>
                <tr>
                  <th>Volume (this / other)</th>
                  <td>
                    {vol(result.volume[0])} / {vol(result.volume[1])}
                  </td>
                </tr>
                <tr>
                  <th>Area</th>
                  <td>
                    {formatArea(result.area[0], units)} / {formatArea(result.area[1], units)}
                  </td>
                </tr>
                <tr>
                  <th>Faces</th>
                  <td>
                    {result.faces[0]} / {result.faces[1]}
                  </td>
                </tr>
                <tr>
                  <th>Only in this part</th>
                  <td>{vol(result.only_a)}</td>
                </tr>
                <tr>
                  <th>Only in the other</th>
                  <td>{vol(result.only_b)}</td>
                </tr>
              </tbody>
            </table>
          </Section>
          <Section title={`Features (${result.features.length} changed)`}>
            {result.features.map((f) => (
              <div key={`${f.id}-${f.change}`} className={`change-row ${f.change}`}>
                <span>{f.change}</span>
                <span>{f.name}</span>
              </div>
            ))}
          </Section>
          {result.pmi && (
            <Section title={`PMI (${result.pmi.length} changed)`}>
              {result.pmi.length === 0 && <div className="hint">The annotations are the same.</div>}
              {result.pmi.map((c, i) => (
                <div
                  key={i}
                  className={`change-row ${c.change}`}
                  title={c.b !== null ? 'Select it in this part' : undefined}
                  onClick={() => c.b !== null && useStore.getState().selectPmi(c.b)}
                >
                  <span>{c.change}</span>
                  <span>
                    {c.label || c.kind.replace('_', ' ')}
                    {c.fields
                      ?.filter((f) => f.field !== 'text')
                      .map((f) => (
                        <div key={f.field} className="hint">
                          {f.field}: {f.from || '—'} → {f.to || '—'}
                        </div>
                      ))}
                  </span>
                </div>
              ))}
            </Section>
          )}
          {result.properties.length > 0 && (
            <Section title="Properties">
              <table className="results">
                <tbody>
                  {result.properties.map((p) => (
                    <tr key={p.key}>
                      <th>{p.key}</th>
                      <td>
                        {p.a ?? '—'} → {p.b ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
        </>
      )}
    </PanelShell>
  )
}
