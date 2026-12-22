/**
 * Tolerancing panels: Auto Tolerance and Tolerance Status for parts, and
 * Pair Tolerances and Tolerance Stack-up for assemblies.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PartType, StackupStudy, ToleranceType } from '../../../shared/tools.gen'
import { call } from '../core'
import type { FeatureStatus, PairProposal, PmiTarget, Ref, StackupResult, Vec3 } from '../protocol'
import { useStore } from '../store'
import { formatLength } from '../units'
import { AsmRefBox, closeAsmPanel, componentName, type Picked, pickedLabel } from './asm-common'
import { Check, Choice, PanelShell, RefBox, Section } from './fields'
import { usePmi } from './pmi'

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

/** Status colours: fully green, under yellow, over red, untoleranced grey. */
const STATUS: Record<FeatureStatus['status'], { color: number; label: string }> = {
  fully: { color: 0x16a34a, label: 'Fully constrained' },
  under: { color: 0xeab308, label: 'Under constrained' },
  over: { color: 0xdc2626, label: 'Over constrained' },
  none: { color: 0x9ca3af, label: 'Not toleranced' },
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`

/** Colour faces by tolerance status while the panel is open. */
function useStatusOverlay(on: boolean) {
  const pmi = usePmi()
  const status = pmi.status
  const features = pmi.features
  useEffect(() => {
    if (!on || !status) return
    const faces: Record<number, number> = {}
    const counts: Record<string, number> = {}
    for (const s of status) {
      const f = features.find((x) => x.id === s.id)
      if (!f) continue
      counts[s.status] = (counts[s.status] ?? 0) + 1
      for (const i of f.faces) faces[i] = STATUS[s.status].color
    }
    useStore.getState().setAnalysis({
      title: 'Tolerance Status',
      faces,
      legend: (Object.keys(STATUS) as FeatureStatus['status'][]).map((k) => ({
        label: STATUS[k].label,
        color: STATUS[k].color,
        count: counts[k] ?? 0,
      })),
    })
  }, [on, status, features])
  useEffect(() => () => useStore.getState().setAnalysis(null), [])
}

function StatusList(props: { items: FeatureStatus[] }) {
  const pmi = usePmi()
  const select = useStore((s) => s.selectPmi)
  const open = props.items.filter((s) => s.status !== 'fully')
  if (!props.items.length) return <div className="hint">No features recognised yet.</div>
  if (!open.length) return <div className="hint">Every feature is fully toleranced.</div>
  return (
    <div className="region-list">
      {open.map((s) => {
        const f = pmi.features.find((x) => x.id === s.id)
        return (
          <div key={s.id} className="region-row" onClick={() => select(s.id)}>
            <span className="swatch" style={{ background: hex(STATUS[s.status].color) }} />
            <span>
              <strong>{f?.name ?? `Feature ${s.id}`}</strong>
              {[...s.missing.map((m) => `needs ${m}`), ...s.redundant.map((r) => `repeats ${r}`)]
                .map((t) => ` · ${t}`)
                .join('')}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function Legend(props: { items: FeatureStatus[] }) {
  return (
    <div className="legend">
      {(Object.keys(STATUS) as FeatureStatus['status'][]).map((k) => (
        <div key={k} className="legend-row">
          <span className="swatch" style={{ background: hex(STATUS[k].color) }} />
          {STATUS[k].label}: {props.items.filter((s) => s.status === k).length}
        </div>
      ))}
    </div>
  )
}

const target = (r: Ref | undefined): PmiTarget | null =>
  r ? { type: 'topology', reference: r } : null

export function AutoTolerancePanel() {
  const close = useClose()
  const run = useStore((s) => s.run)
  const pmi = usePmi()
  const [partType, setPartType] = useState<PartType>('prismatic')
  const [toleranceType, setToleranceType] = useState<ToleranceType>('geometric')
  const [replace, setReplace] = useState(pmi.annotations.length > 0)
  const [datums, setDatums] = useState<[Ref[], Ref[], Ref[]]>([[], [], []])
  const [active, setActive] = useState(-1)
  useStatusOverlay(true)
  const labels = ['Primary datum', 'Secondary datum', 'Tertiary datum']
  const ok = async () => {
    const r = await run('pmi.auto_scheme', {
      part_type: partType,
      tolerance_type: toleranceType,
      replace,
      primary: target(datums[0][0]),
      secondary: target(datums[1][0]),
      tertiary: target(datums[2][0]),
    })
    if (r) close()
  }
  return (
    <PanelShell title="Auto Tolerance" onOk={() => void ok()} onCancel={close}>
      <Section title="Scheme">
        <Choice
          label="Part type"
          value={partType}
          options={[
            { value: 'prismatic', label: 'Prismatic (machined from block)' },
            { value: 'turned', label: 'Turned (lathe)' },
          ]}
          onChange={setPartType}
        />
        <Choice
          label="Tolerances"
          value={toleranceType}
          options={[
            { value: 'geometric', label: 'Geometric (positions and profiles)' },
            { value: 'plus_minus', label: 'Plus/minus dimensions' },
          ]}
          onChange={setToleranceType}
        />
        <Check label="Replace an earlier scheme" value={replace} onChange={setReplace} />
        <div className="hint">
          Sizes and zones come from the general tolerance in PMI Settings. Features are recognised
          first if there are none.
        </div>
      </Section>
      <Section title="Datums (optional)" open={false}>
        {labels.map((label, i) => (
          <RefBox
            key={label}
            label={label}
            refs={datums[i] ?? []}
            onChange={(refs) => {
              const next = [...datums] as [Ref[], Ref[], Ref[]]
              next[i] = refs
              setDatums(next)
            }}
            kinds={['face']}
            single
            active={active === i}
            onActivate={() => setActive(i)}
          />
        ))}
        <div className="hint">Leave empty to use the largest square faces, or the turned axis.</div>
      </Section>
      {pmi.status && (
        <Section title="Current status">
          <Legend items={pmi.status} />
        </Section>
      )}
    </PanelShell>
  )
}

export function ToleranceStatusPanel() {
  const close = useClose()
  const pmi = usePmi()
  useStatusOverlay(true)
  const items = useMemo(() => pmi.status ?? [], [pmi.status])
  return (
    <PanelShell title="Tolerance Status" onOk={close} onCancel={close}>
      <Section title="Features">
        <Legend items={items} />
      </Section>
      <Section title="To finish">
        <StatusList items={items} />
        {items.some((s) => s.status !== 'fully') && (
          <button onClick={() => void useStore.getState().openPanel({ type: 'auto_tolerance' })}>
            Auto Tolerance…
          </button>
        )}
      </Section>
    </PanelShell>
  )
}

const FITS = [
  { value: 'clearance', label: 'Clearance H7/g6 (slides or turns)' },
  { value: 'transition', label: 'Transition H7/k6 (located)' },
  { value: 'interference', label: 'Interference H7/p6 (pressed)' },
] as const
type Fit = (typeof FITS)[number]['value']

export function PairTolerancesPanel() {
  const assembly = useStore((s) => s.assembly)
  const units = useStore((s) => s.snapshot!.units)
  const [fit, setFit] = useState<Fit>('clearance')
  const [list, setList] = useState<PairProposal[] | null>(null)
  const [off, setOff] = useState<number[]>([])
  const revision = assembly?.revision ?? 0
  useEffect(() => {
    let live = true
    call<{ proposals: PairProposal[] }>('asm.pair_tolerances', { fit }).then(
      (r) => live && setList(r.proposals),
      (e: Error) => useStore.getState().toast(e.message),
    )
    return () => {
      live = false
    }
  }, [fit, revision])
  useEffect(() => () => closeAsmPanel(), [])
  const chosen = (list ?? []).filter((p) => !off.includes(p.mate))
  const apply = async () => {
    const r = await useStore
      .getState()
      .run('asm.apply_pair_tolerances', { fit, mates: chosen.map((p) => p.mate) })
    if (r) closeAsmPanel()
  }
  return (
    <PanelShell
      title="Pair Tolerances"
      onOk={() => void apply()}
      onCancel={closeAsmPanel}
      okDisabled={!chosen.length}
    >
      <Section title="Fit">
        <Choice label="Fit" value={fit} options={[...FITS]} onChange={setFit} />
      </Section>
      <Section title="Pins and holes">
        {list && list.length === 0 && (
          <div className="hint">No concentric mates join a pin to a hole of the same size.</div>
        )}
        {list?.map((p) => (
          <Check
            key={p.mate}
            label={`${p.mate_name}: ⌀${formatLength(p.diameter, units)} ${p.hole_class}/${p.shaft_class} · ${componentName(assembly, p.hole.component)} ↔ ${componentName(assembly, p.pin.component)}`}
            value={!off.includes(p.mate)}
            onChange={(on) => setOff(on ? off.filter((m) => m !== p.mate) : [...off, p.mate])}
          />
        ))}
        {!!chosen.length && (
          <div className="hint">OK writes a size tolerance with the fit into each part file.</div>
        )}
      </Section>
    </PanelShell>
  )
}

const DIRECTIONS = [
  { value: 'normal', label: 'Normal to the first face' },
  { value: 'x', label: 'X' },
  { value: 'y', label: 'Y' },
  { value: 'z', label: 'Z' },
] as const
type Direction = (typeof DIRECTIONS)[number]['value']
const AXES: Record<Exclude<Direction, 'normal'>, Vec3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
}

function Results(props: { result: StackupResult }) {
  const units = useStore((s) => s.snapshot!.units)
  const r = props.result
  const len = (v: number) => formatLength(v, units)
  return (
    <>
      <table className="results">
        <tbody>
          <tr>
            <th>Nominal</th>
            <td>{len(r.nominal)}</td>
          </tr>
          <tr>
            <th>Worst case</th>
            <td>
              {len(r.worst_min)} to {len(r.worst_max)} (±{len((r.worst_max - r.worst_min) / 2)})
            </td>
          </tr>
          <tr>
            <th>RSS</th>
            <td>
              {len(r.rss_min)} to {len(r.rss_max)} (±{len((r.rss_max - r.rss_min) / 2)})
            </td>
          </tr>
        </tbody>
      </table>
      {r.contributors.map((c, i) => (
        <div key={i} className="perf-row" title={`Sensitivity ${c.sensitivity.toFixed(3)}`}>
          <span>
            {c.component}: {c.label} ±{len(c.tolerance)}
          </span>
          <span>{Math.round(c.share_worst * 100)}%</span>
          <span className="perf-bar">
            <span style={{ width: `${Math.round(c.share_worst * 100)}%` }} />
          </span>
        </div>
      ))}
      {r.warnings.map((w) => (
        <div key={w} className="hint">
          {w}
        </div>
      ))}
    </>
  )
}

export function StackupPanel() {
  const assembly = useStore((s) => s.assembly)
  const studies = assembly?.stackups ?? []
  const [from, setFrom] = useState<Picked[]>([])
  const [to, setTo] = useState<Picked[]>([])
  const [direction, setDirection] = useState<Direction>('normal')
  const [active, setActive] = useState<'from' | 'to'>('from')
  const [result, setResult] = useState<StackupResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  useEffect(() => () => closeAsmPanel(), [])
  const study = (): StackupStudy | null =>
    from[0] && to[0]
      ? {
          from: from[0].ref,
          to: to[0].ref,
          direction: direction === 'normal' ? null : AXES[direction],
        }
      : null
  const analyse = async (params: object) => {
    setRunning(true)
    setError(null)
    try {
      setResult(await call<StackupResult>('asm.stackup.run', params))
    } catch (e) {
      setResult(null)
      setError((e as Error).message)
    } finally {
      setRunning(false)
    }
  }
  const s = study()
  return (
    <PanelShell
      title="Tolerance Stack-up"
      onOk={closeAsmPanel}
      onCancel={closeAsmPanel}
      error={error}
    >
      <Section title="Measurement">
        <AsmRefBox
          label="From"
          refs={from}
          onChange={setFrom}
          kinds={['face', 'edge', 'vertex']}
          single
          active={active === 'from'}
          onActivate={() => setActive('from')}
          onFilled={() => setActive('to')}
        />
        <AsmRefBox
          label="To"
          refs={to}
          onChange={setTo}
          kinds={['face', 'edge', 'vertex']}
          single
          active={active === 'to'}
          onActivate={() => setActive('to')}
        />
        <Choice label="Along" value={direction} options={[...DIRECTIONS]} onChange={setDirection} />
        <div className="button-row">
          <button
            className="primary"
            disabled={!s || running}
            onClick={() => s && void analyse({ study: s })}
          >
            {running ? 'Calculating…' : 'Calculate'}
          </button>
          <button
            disabled={!s}
            onClick={() =>
              s &&
              void useStore.getState().run('asm.stackup.save', {
                study: {
                  ...s,
                  id: 0,
                  name: `${pickedLabel(assembly, from[0]!)} → ${pickedLabel(assembly, to[0]!)}`,
                },
              })
            }
          >
            Save study
          </button>
        </div>
      </Section>
      {result && (
        <Section title="Results">
          <Results result={result} />
        </Section>
      )}
      {studies.length > 0 && (
        <Section title="Saved studies">
          {studies.map((st) => (
            <div key={st.id} className="chip">
              <span onClick={() => void analyse({ id: st.id })}>{st.name}</span>
              <button
                title="Delete"
                onClick={() => void useStore.getState().run('asm.stackup.delete', { id: st.id })}
              >
                ×
              </button>
            </div>
          ))}
          <div className="hint">Click a study to run it on the current design.</div>
        </Section>
      )}
    </PanelShell>
  )
}
