/**
 * PMI panels: one annotation panel for every kind of 3D annotation (size,
 * location and angle dimensions, datums, datum targets, feature control
 * frames, notes, surface finish and weld symbols), PMI settings, and
 * annotation views. Picking a face on a recognised feature targets the
 * feature, so annotations follow it through rebuilds.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { call } from '../core'
import type {
  AnnotationSpec,
  Characteristic,
  GtolModifier,
  GtolRowSpec,
  PmiFeatureView,
  PmiSettings,
  PmiState,
  PmiTarget,
  Ref,
  ToleranceSpec,
  Vec3,
} from '../protocol'
import { type Pick, useStore } from '../store'
import { formatLength } from '../units'
import {
  AngleField,
  Check,
  Choice,
  LengthField,
  NumberField,
  PanelShell,
  RefBox,
  Section,
} from './fields'

export type AnnotationType = AnnotationSpec['type']

export const ANNOTATION_TITLES: Record<AnnotationType, string> = {
  size: 'Size Dimension',
  location: 'Location Dimension',
  angle: 'Angle Dimension',
  datum: 'Datum',
  datum_target: 'Datum Target',
  gtol: 'Geometric Tolerance',
  note: 'Note',
  surface_finish: 'Surface Finish',
  weld: 'Weld Symbol',
}

export const CHARACTERISTICS: [Characteristic, string, string][] = [
  ['position', '⌖', 'Position'],
  ['flatness', '⏥', 'Flatness'],
  ['straightness', '⏤', 'Straightness'],
  ['circularity', '○', 'Circularity'],
  ['cylindricity', '⌭', 'Cylindricity'],
  ['line_profile', '⌒', 'Profile of a line'],
  ['surface_profile', '⌓', 'Profile of a surface'],
  ['perpendicularity', '⟂', 'Perpendicularity'],
  ['parallelism', '∥', 'Parallelism'],
  ['angularity', '∠', 'Angularity'],
  ['concentricity', '◎', 'Concentricity'],
  ['symmetry', '⌯', 'Symmetry'],
  ['circular_runout', '↗', 'Circular runout'],
  ['total_runout', '⌰', 'Total runout'],
]

const MODIFIERS: [GtolModifier, string][] = [
  ['mmc', 'Ⓜ MMC'],
  ['lmc', 'Ⓛ LMC'],
  ['projected', 'Ⓟ Projected'],
  ['free_state', 'Ⓕ Free state'],
  ['tangent_plane', 'Ⓣ Tangent plane'],
  ['unequal', 'Ⓤ Unequal'],
]

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

const EMPTY: PmiState = {
  settings: { standard: 'asme', general: { type: 'iso2768', class: 'medium' }, recognition: {} },
  features: [],
  annotations: [],
  views: [],
  text_height: 3,
}

export function usePmi(): PmiState {
  return useStore((s) => s.snapshot?.pmi) ?? EMPTY
}

/** The feature whose faces include a picked face, if any. */
function featureOfFace(pmi: PmiState, face: number): PmiFeatureView | undefined {
  // Single features first: a hole before the pattern it belongs to.
  return (
    pmi.features.find((f) => !f.feature.pattern && f.faces.includes(face)) ??
    pmi.features.find((f) => f.faces.includes(face))
  )
}

export function targetLabel(pmi: PmiState, t: PmiTarget | null): string {
  if (!t) return 'Pick a face, edge or feature'
  if (t.type === 'feature')
    return pmi.features.find((f) => f.id === t.id)?.name ?? `Feature ${t.id}`
  const r = t.reference
  return 'name' in r ? `${r.type} ${(r as { name: string }).name}` : r.type.replace('_', ' ')
}

/** Pick a target: a recognised feature when the face belongs to one. */
function TargetPick(props: {
  label: string
  value: PmiTarget | null
  onChange: (t: PmiTarget) => void
  active: boolean
  onActivate: () => void
  /** Offer the feature list too. */
  features?: boolean
}) {
  const pmi = usePmi()
  const setPickTarget = useStore((s) => s.setPickTarget)
  const onChange = useRef(props.onChange)
  useEffect(() => {
    onChange.current = props.onChange
  })
  useEffect(() => {
    if (!props.active) return
    setPickTarget({
      kinds: ['face', 'edge', 'vertex', 'datum', 'std_plane'],
      onPick: (pick: Pick, ref: Ref) => {
        const f = pick.kind === 'face' ? featureOfFace(pmi, pick.index) : undefined
        onChange.current(f ? { type: 'feature', id: f.id } : { type: 'topology', reference: ref })
      },
    })
    return () => setPickTarget(null)
  }, [props.active, pmi, setPickTarget])
  return (
    <div
      className={`refbox${props.active ? ' active' : ''}`}
      onClick={props.onActivate}
      role="button"
      tabIndex={0}
    >
      <div className="refbox-label">{props.label}</div>
      <div className="refbox-item">{targetLabel(pmi, props.value)}</div>
      {props.features && pmi.features.length > 0 && (
        <select
          value={props.value?.type === 'feature' ? props.value.id : ''}
          onChange={(e) =>
            e.target.value && props.onChange({ type: 'feature', id: Number(e.target.value) })
          }
          onClick={(e) => e.stopPropagation()}
        >
          <option value="">Or choose a feature…</option>
          {pmi.features.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

const TOLERANCE_TYPES: { value: ToleranceSpec['type']; label: string }[] = [
  { value: 'general', label: 'General (title block)' },
  { value: 'symmetric', label: 'Symmetric ±' },
  { value: 'bilateral', label: 'Bilateral + / −' },
  { value: 'limit', label: 'Limits' },
  { value: 'fit', label: 'Fit (ISO 286)' },
  { value: 'basic', label: 'Basic (boxed)' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
  { value: 'none', label: 'None' },
]

export function ToleranceEditor(props: {
  value: ToleranceSpec
  onChange: (t: ToleranceSpec) => void
  angle?: boolean
  /** Offer fits (sizes of holes and shafts). */
  fits?: boolean
}) {
  const t = props.value
  const Field = props.angle ? AngleField : LengthField
  return (
    <>
      <Choice
        label="Tolerance"
        value={t.type}
        options={TOLERANCE_TYPES.filter((o) => props.fits || o.value !== 'fit')}
        onChange={(type) =>
          props.onChange(
            type === 'symmetric'
              ? { type, value: props.angle ? 0.0087 : 0.1 }
              : type === 'bilateral' || type === 'limit'
                ? { type, plus: props.angle ? 0.0087 : 0.1, minus: props.angle ? 0.0087 : 0.1 }
                : type === 'fit'
                  ? { type, hole: 'H7' }
                  : ({ type } as ToleranceSpec),
          )
        }
      />
      {t.type === 'symmetric' && (
        <Field label="±" value={t.value} onChange={(value) => props.onChange({ ...t, value })} />
      )}
      {(t.type === 'bilateral' || t.type === 'limit') && (
        <>
          <Field label="Plus" value={t.plus} onChange={(plus) => props.onChange({ ...t, plus })} />
          <Field
            label="Minus"
            value={t.minus}
            onChange={(minus) => props.onChange({ ...t, minus })}
          />
        </>
      )}
      {t.type === 'fit' && (
        <>
          <label className="field">
            <span>Hole class</span>
            <input
              value={t.hole ?? ''}
              placeholder="H7"
              onChange={(e) => props.onChange({ ...t, hole: e.target.value || undefined })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <label className="field">
            <span>Shaft class</span>
            <input
              value={t.shaft ?? ''}
              placeholder="g6"
              onChange={(e) => props.onChange({ ...t, shaft: e.target.value || undefined })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <Choice
            label="Show"
            value={t.display ?? 'classes'}
            options={[
              { value: 'classes', label: 'Classes' },
              { value: 'classes_with_tolerance', label: 'Classes and limits' },
              { value: 'tolerance_only', label: 'Limits only' },
            ]}
            onChange={(display) => props.onChange({ ...t, display })}
          />
        </>
      )}
    </>
  )
}

function FrameRowEditor(props: {
  row: GtolRowSpec
  onChange: (r: GtolRowSpec) => void
  datums: string[]
}) {
  const r = props.row
  const datums = r.datums ?? []
  const setDatum = (i: number, label: string) => {
    const next = [...datums]
    if (label) next[i] = { ...next[i], label }
    else next.splice(i)
    props.onChange({ ...r, datums: next.filter((d) => d?.label) })
  }
  return (
    <>
      <Choice
        label="Characteristic"
        value={r.characteristic}
        options={CHARACTERISTICS.map(([value, symbol, label]) => ({
          value,
          label: `${symbol} ${label}`,
        }))}
        onChange={(characteristic) => props.onChange({ ...r, characteristic })}
      />
      <label className="field">
        <span>Tolerance</span>
        <input
          value={r.tolerance}
          onChange={(e) => props.onChange({ ...r, tolerance: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      <Check
        label="Diameter zone ⌀"
        value={!!r.diameter}
        onChange={(diameter) => props.onChange({ ...r, diameter })}
      />
      <Choice
        label="Material condition"
        value={r.modifiers?.find((m) => m === 'mmc' || m === 'lmc') ?? ''}
        options={[
          { value: '', label: 'None (RFS)' },
          ...MODIFIERS.slice(0, 2).map(([value, label]) => ({ value, label })),
        ]}
        onChange={(m) =>
          props.onChange({
            ...r,
            modifiers: [
              ...(r.modifiers ?? []).filter((x) => x !== 'mmc' && x !== 'lmc'),
              ...(m ? [m as GtolModifier] : []),
            ],
          })
        }
      />
      {MODIFIERS.slice(2).map(([m, label]) => (
        <Check
          key={m}
          label={label}
          value={!!r.modifiers?.includes(m)}
          onChange={(on) =>
            props.onChange({
              ...r,
              modifiers: on
                ? [...(r.modifiers ?? []), m]
                : (r.modifiers ?? []).filter((x) => x !== m),
            })
          }
        />
      ))}
      {['Primary', 'Secondary', 'Tertiary'].map((name, i) =>
        i <= datums.length ? (
          <Choice
            key={name}
            label={`${name} datum`}
            value={datums[i]?.label ?? ''}
            options={[
              { value: '', label: 'None' },
              ...props.datums.map((d) => ({ value: d, label: d })),
            ]}
            onChange={(label) => setDatum(i, label)}
          />
        ) : null,
      )}
    </>
  )
}

/** The next free datum letter, skipping I, O and Q (ASME Y14.5). */
function nextDatum(used: string[]): string {
  for (const c of 'ABCDEFGHJKLMNPRSTUVWXYZ') if (!used.includes(c)) return c
  return 'AA'
}

function defaults(
  type: AnnotationType,
  features: PmiFeatureView[],
  used: string[],
): AnnotationSpec {
  const f = features.find((x) => Object.keys(x.sizes).length > 0)
  switch (type) {
    case 'size':
      return { type, feature: f?.id ?? 0, tolerance: { type: 'general' } }
    case 'location':
      return {
        type,
        from: null as unknown as PmiTarget,
        to: null as unknown as PmiTarget,
        tolerance: { type: 'general' },
      }
    case 'angle':
      return {
        type,
        from: null as unknown as PmiTarget,
        to: null as unknown as PmiTarget,
        tolerance: { type: 'general' },
      }
    case 'datum':
      return { type, label: nextDatum(used), target: null as unknown as PmiTarget }
    case 'datum_target':
      return {
        type,
        label: `${nextDatum(used)}1`,
        kind: 'point',
        target: null as unknown as PmiTarget,
        point: [0, 0, 0],
      }
    case 'gtol':
      return {
        type,
        target: null as unknown as PmiTarget,
        rows: [{ characteristic: 'position', tolerance: '0.1', diameter: true, datums: [] }],
      }
    case 'note':
      return { type, text: '' }
    case 'surface_finish':
      return { type, target: null as unknown as PmiTarget, process: 'removal', roughness: 'Ra 1.6' }
    case 'weld':
      return { type, target: null as unknown as PmiTarget, arrow: { symbol: 'fillet', size: '5' } }
  }
}

function complete(a: AnnotationSpec): boolean {
  switch (a.type) {
    case 'size':
      return a.feature > 0
    case 'location':
    case 'angle':
      return !!a.from && !!a.to
    case 'note':
      return a.text.trim().length > 0
    default:
      return !!a.target
  }
}

export function AnnotationPanel(props: { variant: AnnotationType; editing?: number }) {
  const close = useClose()
  const run = useStore((s) => s.run)
  const pmi = usePmi()
  const units = useStore((s) => s.snapshot!.units)
  const existing =
    props.editing !== undefined ? pmi.annotations.find((a) => a.id === props.editing) : undefined
  const usedDatums = useMemo(
    () =>
      pmi.annotations
        .map((a) => a.annotation)
        .filter((a): a is typeof a & { type: 'datum' } => a.type === 'datum')
        .map((a) => a.label),
    [pmi],
  )
  const [spec, setSpec] = useState<AnnotationSpec>(() => {
    if (existing) {
      const rest: Record<string, unknown> = { ...existing.annotation }
      for (const k of ['id', 'view', 'at', 'hidden', 'flipped']) delete rest[k]
      return rest as unknown as AnnotationSpec
    }
    return defaults(props.variant, pmi.features, usedDatums)
  })
  const [view, setView] = useState<number>(
    existing ? (existing.view ?? 0) : props.variant === 'note' ? 0 : 1,
  )
  const [active, setActive] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const ok = async () => {
    const r = existing
      ? await run('pmi.update_annotation', { id: existing.id, annotation: spec, view })
      : await run('pmi.add_annotation', { annotation: spec, view: view || null })
    if (r) close()
    else setError('The annotation could not be placed; check its targets.')
  }
  const feature = spec.type === 'size' ? pmi.features.find((f) => f.id === spec.feature) : undefined
  const views = [
    { value: 0, label: 'Unassigned (faces you)' },
    ...pmi.views.map((v) => ({ value: v.id, label: v.name })),
  ]
  return (
    <PanelShell
      title={ANNOTATION_TITLES[spec.type]}
      onOk={() => void ok()}
      onCancel={close}
      okDisabled={!complete(spec)}
      error={error}
    >
      {spec.type === 'size' && (
        <Section title="Feature">
          <Choice
            label="Feature"
            value={spec.feature}
            options={[
              { value: 0, label: 'Choose a feature…' },
              ...pmi.features
                .filter((f) => Object.keys(f.sizes).length > 0)
                .map((f) => ({ value: f.id, label: f.name })),
            ]}
            onChange={(id) => setSpec({ ...spec, feature: id, size: undefined })}
          />
          {feature && Object.keys(feature.sizes).length > 1 && (
            <Choice
              label="Size"
              value={spec.size ?? ''}
              options={[
                { value: '', label: 'Main (callout)' },
                ...Object.entries(feature.sizes).map(([k, v]) => ({
                  value: k,
                  label: `${k.replace(/_/g, ' ')} ${k.includes('angle') ? '' : formatLength(v, units)}`,
                })),
              ]}
              onChange={(size) => setSpec({ ...spec, size: size || undefined })}
            />
          )}
          <ToleranceEditor
            value={spec.tolerance ?? { type: 'general' }}
            onChange={(tolerance) => setSpec({ ...spec, tolerance })}
            fits
          />
        </Section>
      )}
      {(spec.type === 'location' || spec.type === 'angle') && (
        <Section title="Between">
          <TargetPick
            label="From"
            value={spec.from}
            onChange={(from) => (setSpec({ ...spec, from }), setActive(1))}
            active={active === 0}
            onActivate={() => setActive(0)}
            features
          />
          <TargetPick
            label="To"
            value={spec.to}
            onChange={(to) => setSpec({ ...spec, to })}
            active={active === 1}
            onActivate={() => setActive(1)}
            features
          />
          {spec.type === 'location' && (
            <Choice
              label="Measured"
              value={spec.measured ?? 'normal'}
              options={[
                { value: 'normal', label: 'Shortest (normal)' },
                { value: 'horizontal', label: 'Horizontal in the view' },
                { value: 'vertical', label: 'Vertical in the view' },
              ]}
              onChange={(measured) => setSpec({ ...spec, measured })}
            />
          )}
          <ToleranceEditor
            value={spec.tolerance ?? { type: 'general' }}
            onChange={(tolerance) => setSpec({ ...spec, tolerance })}
            angle={spec.type === 'angle'}
          />
        </Section>
      )}
      {(spec.type === 'datum' ||
        spec.type === 'datum_target' ||
        spec.type === 'gtol' ||
        spec.type === 'surface_finish' ||
        spec.type === 'weld') && (
        <Section title="On">
          <TargetPick
            label="Face, edge or feature"
            value={spec.target}
            onChange={(target) => setSpec({ ...spec, target } as AnnotationSpec)}
            active
            onActivate={() => {}}
            features
          />
        </Section>
      )}
      {spec.type === 'datum' && (
        <Section title="Datum">
          <label className="field">
            <span>Label</span>
            <input
              value={spec.label}
              maxLength={3}
              onChange={(e) => setSpec({ ...spec, label: e.target.value.toUpperCase() })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </Section>
      )}
      {spec.type === 'datum_target' && (
        <Section title="Target">
          <label className="field">
            <span>Label</span>
            <input
              value={spec.label}
              onChange={(e) => setSpec({ ...spec, label: e.target.value.toUpperCase() })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <Choice
            label="Kind"
            value={spec.kind ?? 'point'}
            options={[
              { value: 'point', label: 'Point' },
              { value: 'line', label: 'Line' },
              { value: 'area', label: 'Area' },
            ]}
            onChange={(kind) => setSpec({ ...spec, kind })}
          />
          {spec.kind === 'area' && (
            <label className="field">
              <span>Size</span>
              <input
                value={spec.size ?? ''}
                placeholder="⌀10"
                onChange={(e) => setSpec({ ...spec, size: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          )}
          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
            <LengthField
              key={axis}
              label={`Point ${axis}`}
              value={spec.point[i]!}
              onChange={(v) => {
                const point = [...spec.point] as Vec3
                point[i] = v
                setSpec({ ...spec, point })
              }}
            />
          ))}
        </Section>
      )}
      {spec.type === 'gtol' && (
        <>
          {spec.rows.map((row, i) => (
            <Section key={i} title={i === 0 ? 'Frame' : `Frame row ${i + 1}`}>
              <FrameRowEditor
                row={row}
                datums={usedDatums}
                onChange={(r) => {
                  const rows = [...spec.rows]
                  rows[i] = r
                  setSpec({ ...spec, rows })
                }}
              />
              {i > 0 && (
                <button
                  className="link"
                  onClick={() => setSpec({ ...spec, rows: spec.rows.filter((_, k) => k !== i) })}
                >
                  Remove this row
                </button>
              )}
            </Section>
          ))}
          <div className="button-row">
            <button
              className="link"
              onClick={() =>
                setSpec({
                  ...spec,
                  rows: [
                    ...spec.rows,
                    { ...spec.rows[0]!, datums: spec.rows[0]!.datums?.slice(0, 1) },
                  ],
                })
              }
            >
              Add a composite row
            </button>
          </div>
          <label className="field">
            <span>Text above</span>
            <input
              value={spec.above ?? ''}
              placeholder="4X"
              onChange={(e) => setSpec({ ...spec, above: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </>
      )}
      {spec.type === 'note' && (
        <Section title="Note">
          <textarea
            className="note-text"
            rows={4}
            value={spec.text}
            onChange={(e) => setSpec({ ...spec, text: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <TargetPick
            label="Leader to (optional)"
            value={spec.leader ?? null}
            onChange={(leader) => setSpec({ ...spec, leader })}
            active
            onActivate={() => {}}
          />
        </Section>
      )}
      {spec.type === 'surface_finish' && (
        <Section title="Surface texture">
          <Choice
            label="Process"
            value={spec.process ?? 'any'}
            options={[
              { value: 'any', label: 'Any process' },
              { value: 'removal', label: 'Material removal required' },
              { value: 'no_removal', label: 'Material removal prohibited' },
            ]}
            onChange={(process) => setSpec({ ...spec, process })}
          />
          {(['roughness', 'method', 'lay'] as const).map((k) => (
            <label key={k} className="field">
              <span>{k[0]!.toUpperCase() + k.slice(1)}</span>
              <input
                value={spec[k] ?? ''}
                onChange={(e) => setSpec({ ...spec, [k]: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          ))}
          <Check
            label="All around"
            value={!!spec.all_around}
            onChange={(all_around) => setSpec({ ...spec, all_around })}
          />
        </Section>
      )}
      {spec.type === 'weld' && (
        <Section title="Weld">
          <Choice
            label="Symbol"
            value={spec.arrow?.symbol ?? 'fillet'}
            options={['fillet', 'square', 'v', 'bevel', 'u', 'j', 'plug', 'spot', 'seam'].map(
              (v) => ({ value: v, label: v }),
            )}
            onChange={(symbol) => setSpec({ ...spec, arrow: { ...spec.arrow, symbol } })}
          />
          <label className="field">
            <span>Size</span>
            <input
              value={spec.arrow?.size ?? ''}
              onChange={(e) =>
                setSpec({
                  ...spec,
                  arrow: {
                    symbol: spec.arrow?.symbol ?? 'fillet',
                    ...spec.arrow,
                    size: e.target.value,
                  },
                })
              }
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <label className="field">
            <span>Tail</span>
            <input
              value={spec.tail ?? ''}
              onChange={(e) => setSpec({ ...spec, tail: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <Check
            label="All around"
            value={!!spec.all_around}
            onChange={(all_around) => setSpec({ ...spec, all_around })}
          />
          <Check
            label="Field weld"
            value={!!spec.field}
            onChange={(field) => setSpec({ ...spec, field })}
          />
        </Section>
      )}
      <Section title="Placement">
        <Choice label="Annotation view" value={view} options={views} onChange={setView} />
        <p className="hint">Drag the text in the graphics area to move it.</p>
      </Section>
    </PanelShell>
  )
}

export function PmiSettingsPanel() {
  const close = useClose()
  const run = useStore((s) => s.run)
  const pmi = usePmi()
  const [settings, setSettings] = useState<PmiSettings>(pmi.settings)
  const r = settings.recognition
  const flag = (key: string, label: string) => (
    <Check
      key={key}
      label={label}
      value={r[key] !== false}
      onChange={(on) => setSettings({ ...settings, recognition: { ...r, [key]: on } })}
    />
  )
  return (
    <PanelShell
      title="PMI Settings"
      onOk={() => void run('pmi.settings', { settings }).then((ok) => ok && close())}
      onCancel={close}
    >
      <Section title="Standard">
        <Choice
          label="Tolerancing standard"
          value={settings.standard}
          options={[
            { value: 'asme', label: 'ASME Y14.5' },
            { value: 'iso', label: 'ISO 1101' },
          ]}
          onChange={(standard) => setSettings({ ...settings, standard })}
        />
        <Choice
          label="General tolerance"
          value={settings.general.type === 'iso2768' ? settings.general.class : 'block'}
          options={[
            { value: 'fine', label: 'ISO 2768-f (fine)' },
            { value: 'medium', label: 'ISO 2768-m (medium)' },
            { value: 'coarse', label: 'ISO 2768-c (coarse)' },
            { value: 'very_coarse', label: 'ISO 2768-v (very coarse)' },
            { value: 'block', label: 'Block tolerances by decimals' },
          ]}
          onChange={(c) =>
            setSettings({
              ...settings,
              general:
                c === 'block'
                  ? {
                      type: 'block',
                      linear: [
                        [1, 0.1],
                        [2, 0.05],
                        [3, 0.01],
                      ],
                      angular: 0.5,
                    }
                  : { type: 'iso2768', class: c },
            })
          }
        />
        <NumberField
          label="Text height (mm, 0 for automatic)"
          value={settings.text_height ?? 0}
          onChange={(v) => setSettings({ ...settings, text_height: v > 0 ? v : undefined })}
          min={0}
        />
      </Section>
      <Section title="Recognise">
        {flag('holes', 'Holes')}
        {flag('slots', 'Slots')}
        {flag('pockets', 'Pockets')}
        {flag('bosses', 'Bosses')}
        {flag('widths', 'Widths')}
        {flag('notches', 'Notches')}
        {flag('planes', 'Planes')}
        {flag('cylinders', 'Cylinders')}
        {flag('cones', 'Cones')}
        {flag('chamfers', 'Chamfers')}
        {flag('fillets', 'Fillets')}
        {flag('patterns', 'Patterns')}
        <LengthField
          label="Largest chamfer"
          value={Number(r['chamfer_max'] ?? 5)}
          onChange={(v) => setSettings({ ...settings, recognition: { ...r, chamfer_max: v } })}
        />
        <LengthField
          label="Largest fillet"
          value={Number(r['fillet_max'] ?? 10)}
          onChange={(v) => setSettings({ ...settings, recognition: { ...r, fillet_max: v } })}
        />
      </Section>
    </PanelShell>
  )
}

export function AnnotationViewPanel() {
  const close = useClose()
  const run = useStore((s) => s.run)
  const [name, setName] = useState('Custom View')
  const [plane, setPlane] = useState<Ref[]>([])
  const ok = async () => {
    const p = plane[0]
    if (!p) return
    const r = await call<{ origin: Vec3; x_dir: Vec3; normal: Vec3 } | null>('select.plane', {
      ref: p,
    })
    if (!r) return
    const [nx, ny, nz] = r.normal
    const [xx, xy, xz] = r.x_dir
    const up: Vec3 = [ny * xz - nz * xy, nz * xx - nx * xz, nx * xy - ny * xx]
    if (await run('pmi.add_view', { name, normal: r.normal, up, plane: p })) close()
  }
  return (
    <PanelShell
      title="Annotation View"
      onOk={() => void ok()}
      onCancel={close}
      okDisabled={!plane.length}
    >
      <Section title="View">
        <label className="field">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <RefBox
          label="Plane or planar face"
          refs={plane}
          onChange={setPlane}
          kinds={['face', 'datum', 'std_plane']}
          single
          active
          onActivate={() => {}}
        />
      </Section>
    </PanelShell>
  )
}
