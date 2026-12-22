import { useEffect, useMemo, useState } from 'react'
import { call } from '../core'
import type {
  MassProperties,
  Material,
  MaterialLibrary,
  MaterialProperties,
  Measurement,
  Ref,
  Units,
  Vec3,
} from '../protocol'
import { activeEngine } from '../viewport/active'
import { useStore } from '../store'
import { formatAngle, formatLength } from '../units'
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

const MM: Record<Units['length'], number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }
const KG: Record<Units['mass'], number> = { g: 1e-3, kg: 1, lb: 0.45359237 }

function formatArea(mm2: number, u: Units): string {
  return `${(mm2 / MM[u.length] ** 2).toFixed(u.decimals)} ${u.length}²`
}

function formatVolume(mm3: number, u: Units): string {
  return `${(mm3 / MM[u.length] ** 3).toFixed(u.decimals)} ${u.length}³`
}

function formatMass(kg: number, u: Units): string {
  return `${(kg / KG[u.mass]).toFixed(u.decimals)} ${u.mass}`
}

function formatPoint(p: Vec3, u: Units): string {
  return p.map((x) => formatLength(x, u, false)).join(', ') + ` ${u.length}`
}

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

/** Coordinate systems in the part, for output frames. */
function useFrames(): { value: number; label: string }[] {
  const features = useStore((s) => s.snapshot!.features)
  return useMemo(
    () =>
      features
        .filter((f) => f.type === 'coord_sys' && !f.suppressed && !f.error)
        .map((f) => ({ value: f.id, label: f.name })),
    [features],
  )
}

type ArcMode = 'minimum' | 'center' | 'maximum'
type ProjectionMode = 'none' | 'screen' | 'plane'

/** Measurements this session, newest first, kept across panel openings. */
const history: { refs: Ref[]; text: string }[] = []

const SENSOR_QUANTITIES: Record<string, 'distance' | 'angle' | 'length' | 'area' | 'radius'> = {
  Distance: 'distance',
  Angle: 'angle',
  Length: 'length',
  Area: 'area',
  Radius: 'radius',
}

export function MeasurePanel() {
  const units = useStore((s) => s.snapshot!.units)
  const run = useStore((s) => s.run)
  const toast = useStore((s) => s.toast)
  const frames = useFrames()
  const [refs, setRefs] = useState<Ref[]>(() => useStore.getState().selection.map((s) => s.ref))
  const [arc, setArc] = useState<ArcMode>('minimum')
  const [projection, setProjection] = useState<ProjectionMode>('none')
  const [plane, setPlane] = useState<Ref[]>([])
  const [frame, setFrame] = useState<number | 0>(0)
  const [result, setResult] = useState<Measurement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, setHistoryVersion] = useState(0)
  const options = {
    arc,
    frame: frame ? { type: 'feature', id: frame } : null,
    projection:
      projection === 'screen'
        ? { type: 'screen', normal: activeEngine()?.viewDirection() ?? [0, 0, 1] }
        : projection === 'plane' && plane[0]
          ? { type: 'plane', plane: plane[0] }
          : null,
  }
  const json = JSON.stringify({ refs, options })
  useEffect(() => {
    const req = JSON.parse(json) as { refs: Ref[]; options: object }
    if (!req.refs.length) return
    let live = true
    call<Measurement>('measure', req)
      .then((m) => {
        if (!live) return
        setResult(m)
        setError(null)
      })
      .catch((e: Error) => {
        if (!live) return
        setResult(null)
        setError(e.message)
      })
    return () => {
      live = false
    }
  }, [json])
  const format = (q: Measurement['values'][number]) => {
    switch (q.quantity) {
      case 'angle':
        return formatAngle(q.value, units)
      case 'area':
        return formatArea(q.value, units)
      default:
        return formatLength(q.value, units)
    }
  }
  const sensorValue = result?.values.find((v) => SENSOR_QUANTITIES[v.label])
  const addSensor = async () => {
    if (!sensorValue || !refs[0]) return
    const r = await run('sensor.add', {
      type: 'measurement',
      quantity: SENSOR_QUANTITIES[sensorValue.label],
      a: refs[0],
      ...(refs[1] ? { b: refs[1] } : {}),
      name: `${sensorValue.label} sensor`,
    })
    if (r) toast(`Added a sensor for the ${sensorValue.label.toLowerCase()}`, 'info')
  }
  const remember = () => {
    if (!result) return
    const first = result.values[0]
    history.unshift({ refs, text: first ? `${first.label} ${format(first)}` : 'Measurement' })
    history.splice(10)
    setHistoryVersion((v) => v + 1)
  }
  return (
    <PanelShell title="Measure" onCancel={useClose()} error={refs.length ? error : null}>
      <Section title="Selections">
        <RefBox
          label="Faces, edges, vertices or planes"
          refs={refs}
          onChange={setRefs}
          kinds={['vertex', 'edge', 'face', 'datum', 'std_plane']}
          origin
          active
          onActivate={() => {}}
        />
        {refs.length > 0 && (
          <button className="link" onClick={() => (remember(), setRefs([]))}>
            Clear selections
          </button>
        )}
      </Section>
      <Section title="Options" open={false}>
        <Choice
          label="Arcs and circles"
          value={arc}
          options={[
            { value: 'minimum', label: 'Minimum distance' },
            { value: 'center', label: 'Centre distance' },
            { value: 'maximum', label: 'Maximum distance' },
          ]}
          onChange={setArc}
        />
        <Choice
          label="Projected on"
          value={projection}
          options={[
            { value: 'none', label: 'None' },
            { value: 'screen', label: 'Screen' },
            { value: 'plane', label: 'Selected plane' },
          ]}
          onChange={setProjection}
        />
        {projection === 'plane' && (
          <RefBox
            label="Plane"
            refs={plane}
            onChange={setPlane}
            kinds={['face', 'datum', 'std_plane']}
            single
            active={false}
            onActivate={() => {}}
          />
        )}
        <Choice
          label="Relative to"
          value={frame}
          options={[{ value: 0, label: 'Model origin' }, ...frames]}
          onChange={setFrame}
        />
      </Section>
      {result && refs.length > 0 && (
        <Section title="Results">
          <table className="results">
            <tbody>
              {result.values.map((v) => (
                <tr key={v.label}>
                  <th>{v.label}</th>
                  <td>{format(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="button-row">
            <button className="link" onClick={remember}>
              Keep in history
            </button>
            {sensorValue && (
              <button className="link" onClick={() => void addSensor()}>
                Create sensor
              </button>
            )}
            <button
              className="link"
              onClick={() =>
                void navigator.clipboard.writeText(
                  result.values.map((v) => `${v.label}\t${format(v)}`).join('\n'),
                )
              }
            >
              Copy
            </button>
          </div>
        </Section>
      )}
      {history.length > 0 && (
        <Section title="History" open={false}>
          {history.map((h, i) => (
            <button key={i} className="region-row" onClick={() => setRefs(h.refs)}>
              <span>{i + 1}</span>
              <span>{h.text}</span>
              <span />
            </button>
          ))}
        </Section>
      )}
    </PanelShell>
  )
}

function tensorRows(t: [Vec3, Vec3, Vec3], fmt: (v: number) => string) {
  const axes = ['x', 'y', 'z']
  return t.map((row, i) => (
    <tr key={i}>
      {row.map((v, j) => (
        <td key={j} title={`L${axes[i]}${axes[j]}`}>
          {fmt(v)}
        </td>
      ))}
    </tr>
  ))
}

export function MassPanel() {
  const units = useStore((s) => s.snapshot!.units)
  const snapshot = useStore((s) => s.snapshot)
  const run = useStore((s) => s.run)
  const openPanel = useStore((s) => s.openPanel)
  const frames = useFrames()
  const [frame, setFrame] = useState(0)
  const [hidden, setHidden] = useState(true)
  const [mp, setMp] = useState<MassProperties | null>(null)
  const [error, setError] = useState<string | null>(null)
  const override = snapshot?.mass_override ?? null
  const [editing, setEditing] = useState(false)
  const [mass, setMass] = useState(override?.mass ?? 0)
  const [center, setCenter] = useState<Vec3 | null>(override?.center ?? null)
  useEffect(() => {
    let live = true
    call<MassProperties>('mass_properties', {
      frame: frame ? { type: 'feature', id: frame } : null,
      include_hidden: hidden,
    })
      .then((m) => {
        if (!live) return
        setMp(m)
        setError(null)
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [snapshot, frame, hidden])
  const k = KG[units.mass] * MM[units.length] ** 2
  const inertia = (kgmm2: number) => `${(kgmm2 / k).toFixed(units.decimals)}`
  const unit = `${units.mass}·${units.length}²`
  const copy = () => {
    if (!mp) return
    const lines = [
      `Mass\t${formatMass(mp.mass, units)}`,
      `Volume\t${formatVolume(mp.volume, units)}`,
      `Surface area\t${formatArea(mp.area, units)}`,
      `Center of mass\t${formatPoint(mp.center, units)}`,
      `Moments of inertia at the centre of mass (${unit})`,
      ...mp.inertia.map((r) => r.map(inertia).join('\t')),
      `Moments of inertia at the output frame (${unit})`,
      ...mp.inertia_at_origin.map((r) => r.map(inertia).join('\t')),
    ]
    void navigator.clipboard.writeText(lines.join('\n'))
  }
  const saveOverride = async (value: object | null) => {
    if (await run('doc.mass_override', { value })) setEditing(false)
  }
  return (
    <PanelShell title="Mass Properties" onCancel={useClose()} error={error}>
      <Section title="Options">
        <Choice
          label="Output coordinate system"
          value={frame}
          options={[{ value: 0, label: 'Model origin' }, ...frames]}
          onChange={setFrame}
        />
        <Check label="Include hidden bodies" value={hidden} onChange={setHidden} />
      </Section>
      {mp && (
        <>
          <Section title="Material">
            <p className="hint">
              {mp.material ?? 'No material set'} · {mp.density.toFixed(0)} kg/m³{' '}
              <button className="link" onClick={() => openPanel({ type: 'material' })}>
                Change…
              </button>
            </p>
            {mp.overridden && <p className="hint">Some values are overridden (typed in).</p>}
          </Section>
          <Section title="Properties">
            <table className="results">
              <tbody>
                <tr>
                  <th>Mass</th>
                  <td>{formatMass(mp.mass, units)}</td>
                </tr>
                <tr>
                  <th>Volume</th>
                  <td>{formatVolume(mp.volume, units)}</td>
                </tr>
                <tr>
                  <th>Surface area</th>
                  <td>{formatArea(mp.area, units)}</td>
                </tr>
                <tr>
                  <th>Center of mass</th>
                  <td>{formatPoint(mp.center, units)}</td>
                </tr>
              </tbody>
            </table>
            <button className="link" onClick={copy}>
              Copy to clipboard
            </button>
          </Section>
          <Section title={`Moments of Inertia (${unit})`} open={false}>
            <p className="hint">At the centre of mass, aligned with the output coordinate system</p>
            <table className="results tensor">
              <tbody>{tensorRows(mp.inertia, inertia)}</tbody>
            </table>
            <p className="hint">At the output coordinate system</p>
            <table className="results tensor">
              <tbody>{tensorRows(mp.inertia_at_origin, inertia)}</tbody>
            </table>
            <p className="hint">
              Products of inertia Pxy {inertia(mp.products[0])}, Pyz {inertia(mp.products[1])}, Pzx{' '}
              {inertia(mp.products[2])}
            </p>
          </Section>
          <Section title="Principal Moments of Inertia" open={false}>
            <table className="results">
              <tbody>
                {mp.principal_moments.map((m, i) => (
                  <tr key={i}>
                    <th>
                      I{i + 1} along ({mp.principal_axes[i]!.map((a) => a.toFixed(3)).join(', ')})
                    </th>
                    <td>
                      {inertia(m)} {unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          {mp.bodies.length > 1 && (
            <Section title="Bodies" open={false}>
              <table className="results">
                <tbody>
                  {mp.bodies.map((b) => (
                    <tr key={b.body}>
                      <th>{b.material ?? 'No material'}</th>
                      <td>{formatMass(b.mass, units)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section title="Override Mass Properties" open={!!override}>
            {!editing ? (
              <div className="button-row">
                <button className="link" onClick={() => setEditing(true)}>
                  {override ? 'Edit override…' : 'Override…'}
                </button>
                {override && (
                  <button className="link" onClick={() => void saveOverride(null)}>
                    Use computed values
                  </button>
                )}
              </div>
            ) : (
              <>
                <NumberField
                  label={`Mass (${units.mass})`}
                  value={mass / KG[units.mass]}
                  onChange={(v) => setMass(v * KG[units.mass])}
                  min={0}
                />
                <Check
                  label="Override centre of mass"
                  value={!!center}
                  onChange={(on) => setCenter(on ? (mp.center as Vec3) : null)}
                />
                {center &&
                  (['X', 'Y', 'Z'] as const).map((axis, i) => (
                    <LengthField
                      key={axis}
                      label={`Centre ${axis}`}
                      value={center[i]!}
                      onChange={(v) => {
                        const c = [...center] as Vec3
                        c[i] = v
                        setCenter(c)
                      }}
                    />
                  ))}
                <div className="button-row">
                  <button
                    className="primary"
                    disabled={mass <= 0}
                    onClick={() => void saveOverride({ mass, ...(center ? { center } : {}) })}
                  >
                    Apply override
                  </button>
                  <button className="link" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </Section>
        </>
      )}
    </PanelShell>
  )
}

/** Custom library paths, remembered per viewer. */
function savedLibraries(): string[] {
  try {
    return JSON.parse(localStorage.getItem('openforge.materialLibraries') ?? '[]') as string[]
  } catch {
    return []
  }
}

function saveLibraries(paths: string[]): void {
  try {
    localStorage.setItem('openforge.materialLibraries', JSON.stringify(paths))
  } catch {
    // Storage may be unavailable; the list just isn't remembered.
  }
}

const PROPERTY_ROWS: [keyof MaterialProperties, string, string][] = [
  ['elastic_modulus', 'Elastic modulus', 'MPa'],
  ['poisson_ratio', "Poisson's ratio", ''],
  ['shear_modulus', 'Shear modulus', 'MPa'],
  ['thermal_expansion', 'Thermal expansion', '/K'],
  ['thermal_conductivity', 'Thermal conductivity', 'W/(m·K)'],
  ['specific_heat', 'Specific heat', 'J/(kg·K)'],
  ['tensile_strength', 'Tensile strength', 'MPa'],
  ['yield_strength', 'Yield strength', 'MPa'],
  ['compressive_strength', 'Compressive strength', 'MPa'],
]

export function MaterialPanel() {
  const current = useStore((s) => s.snapshot!.material)
  const bodies = useStore((s) => s.scene?.bodies)
  const bodyMaterials = useStore((s) => s.snapshot!.body_materials)
  const run = useStore((s) => s.run)
  const toast = useStore((s) => s.toast)
  const close = useClose()
  const [paths, setPaths] = useState<string[]>(savedLibraries)
  const [libraries, setLibraries] = useState<MaterialLibrary[]>([])
  const [target, setTarget] = useState('')
  const [picked, setPicked] = useState<Material | null>(current)
  const [filter, setFilter] = useState('')
  const [custom, setCustom] = useState<Material | null>(null)
  useEffect(() => {
    void call<{ libraries: MaterialLibrary[] }>('materials.list', { libraries: paths }).then((r) =>
      setLibraries(r.libraries),
    )
  }, [paths])
  const solids = (bodies ?? []).filter((b) => (b.kind ?? 'solid') === 'solid')
  const chosen = custom ?? picked
  const apply = async () => {
    const material = chosen
    const ok = target
      ? await run('doc.set_body_material', { body: target, material })
      : await run('doc.set_material', material ? { material } : { name: null })
    if (ok) close()
  }
  const addLibrary = async () => {
    const path = await window.openforge.openDialog('material_library')
    if (!path || paths.includes(path)) return
    const next = [...paths, path]
    setPaths(next)
    saveLibraries(next)
  }
  const saveToLibrary = async () => {
    if (!chosen) return
    const path = await window.openforge.saveDialog('material_library', 'My Materials.ofmat')
    if (!path) return
    const existing = libraries.find((l) => l.path === path)?.materials ?? []
    try {
      await call('materials.save_library', {
        path,
        name: path
          .split(/[\\/]/)
          .pop()!
          .replace(/\.ofmat$/i, ''),
        materials: [...existing.filter((m) => m.name !== chosen.name), chosen],
      })
      if (!paths.includes(path)) {
        const next = [...paths, path]
        setPaths(next)
        saveLibraries(next)
      }
      toast(`Saved ${chosen.name} to the library`, 'info')
    } catch (e) {
      toast((e as Error).message)
    }
  }
  const match = (m: Material) => m.name.toLowerCase().includes(filter.toLowerCase())
  return (
    <PanelShell title="Material" onOk={() => void apply()} onCancel={close}>
      <Section title="Apply to">
        <Choice
          label="Apply to"
          value={target}
          options={[
            { value: '', label: 'The whole part' },
            ...solids.map((b) => ({
              value: b.id,
              label: `${b.name}${bodyMaterials?.[b.id] ? ` (${bodyMaterials[b.id]!.name})` : ''}`,
            })),
          ]}
          onChange={(v) => {
            setTarget(v)
            setPicked(v ? (bodyMaterials?.[v] ?? null) : current)
            setCustom(null)
          }}
        />
      </Section>
      <Section title="Library">
        <label className="field">
          <span>Search</span>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <div className="material-list">
          <button
            className={`material-row${!chosen ? ' selected' : ''}`}
            onClick={() => (setPicked(null), setCustom(null))}
          >
            {target ? "The part's material" : 'None (water density)'}
          </button>
          {libraries.map((lib) => (
            <div key={lib.path ?? lib.name}>
              <div className="material-group">
                {lib.name}
                {lib.error && <span className="error-text"> — {lib.error}</span>}
              </div>
              {lib.materials.filter(match).map((m) => (
                <button
                  key={m.name}
                  className={`material-row${chosen?.name === m.name ? ' selected' : ''}`}
                  onClick={() => (setPicked(m), setCustom(null))}
                >
                  <span>{m.name}</span>
                  <span className="muted">{m.category}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="button-row">
          <button className="link" onClick={() => void addLibrary()}>
            Open library…
          </button>
          <button
            className="link"
            onClick={() =>
              setCustom({
                ...(chosen ?? { name: 'Custom', density: 1000 }),
                name: `${chosen?.name ?? 'Custom'} (copy)`,
              })
            }
          >
            Copy as custom…
          </button>
        </div>
      </Section>
      {custom && (
        <Section title="Custom material">
          <label className="field">
            <span>Name</span>
            <input
              value={custom.name}
              onChange={(e) => setCustom({ ...custom, name: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          <NumberField
            label="Density"
            unit="kg/m³"
            value={custom.density}
            onChange={(density) => setCustom({ ...custom, density })}
            min={0}
          />
          {PROPERTY_ROWS.map(([key, label, unit]) => (
            <NumberField
              key={key}
              label={label}
              unit={unit || undefined}
              value={custom.properties?.[key] ?? 0}
              onChange={(v) =>
                setCustom({
                  ...custom,
                  properties: { ...custom.properties, [key]: v || undefined },
                })
              }
            />
          ))}
          <button className="link" onClick={() => void saveToLibrary()}>
            Save to a library…
          </button>
        </Section>
      )}
      {chosen && !custom && (
        <Section title="Properties">
          <table className="results">
            <tbody>
              <tr>
                <th>Density</th>
                <td>{chosen.density} kg/m³</td>
              </tr>
              {PROPERTY_ROWS.filter(([k]) => chosen.properties?.[k] !== undefined).map(
                ([key, label, unit]) => (
                  <tr key={key}>
                    <th>{label}</th>
                    <td>
                      {chosen.properties![key]} {unit}
                    </td>
                  </tr>
                ),
              )}
              {chosen.appearance && (
                <tr>
                  <th>Appearance</th>
                  <td>{chosen.appearance}</td>
                </tr>
              )}
              {chosen.hatch && (
                <tr>
                  <th>Section hatch</th>
                  <td>{chosen.hatch}</td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>
      )}
    </PanelShell>
  )
}

const PRESETS: { label: string; units: Omit<Units, 'decimals'> }[] = [
  { label: 'MMGS (millimetre, gram)', units: { length: 'mm', angle: 'deg', mass: 'g' } },
  { label: 'CGS (centimetre, gram)', units: { length: 'cm', angle: 'deg', mass: 'g' } },
  { label: 'MKS (metre, kilogram)', units: { length: 'm', angle: 'deg', mass: 'kg' } },
  { label: 'IPS (inch, pound)', units: { length: 'in', angle: 'deg', mass: 'lb' } },
]

export function UnitsPanel() {
  const current = useStore((s) => s.snapshot!.units)
  const run = useStore((s) => s.run)
  const close = useClose()
  const [u, setU] = useState<Units>(current)
  const preset = PRESETS.findIndex(
    (p) => p.units.length === u.length && p.units.mass === u.mass && p.units.angle === u.angle,
  )
  const apply = async () => {
    if (await run('doc.set_units', { units: u })) close()
  }
  return (
    <PanelShell title="Units" onOk={() => void apply()} onCancel={close}>
      <Section title="Unit System">
        <Choice
          label="System"
          value={preset}
          options={[
            ...PRESETS.map((p, i) => ({ value: i, label: p.label })),
            ...(preset < 0 ? [{ value: -1, label: 'Custom' }] : []),
          ]}
          onChange={(i) => i >= 0 && setU({ ...u, ...PRESETS[i]!.units })}
        />
        <Choice
          label="Length"
          value={u.length}
          options={(['mm', 'cm', 'm', 'in', 'ft'] as const).map((v) => ({ value: v, label: v }))}
          onChange={(length) => setU({ ...u, length })}
        />
        <Choice
          label="Angle"
          value={u.angle}
          options={[
            { value: 'deg', label: 'degrees' },
            { value: 'rad', label: 'radians' },
          ]}
          onChange={(angle) => setU({ ...u, angle })}
        />
        <Choice
          label="Mass"
          value={u.mass}
          options={(['g', 'kg', 'lb'] as const).map((v) => ({ value: v, label: v }))}
          onChange={(mass) => setU({ ...u, mass })}
        />
        <IntField
          label="Decimal places"
          value={u.decimals}
          onChange={(decimals) => setU({ ...u, decimals: Math.min(8, decimals) })}
          min={0}
        />
      </Section>
    </PanelShell>
  )
}

type ExportKind = 'step' | 'iges' | 'stl' | 'dxf' | 'glb' | 'gltf' | 'obj' | '3mf'

/** Formats that show appearances, with the deviation they start at. */
const VISUAL: Partial<Record<ExportKind, number>> = {
  glb: 0.05,
  gltf: 0.05,
  obj: 0.05,
  '3mf': 0.01,
}

export function ExportPanel() {
  const path = useStore((s) => s.snapshot!.path)
  const toast = useStore((s) => s.toast)
  const close = useClose()
  const [kind, setKind] = useState<ExportKind>('step')
  const sheets = useStore((s) => s.snapshot!.sheet_metal ?? [])
  const [bodies, setBodies] = useState<string[] | null>(null)
  const [perBody, setPerBody] = useState(false)
  const [notes, setNotes] = useState(true)
  const [r12, setR12] = useState(false)
  const [ascii, setAscii] = useState(false)
  const [deviation, setDeviation] = useState(0.01)
  const [angle, setAngle] = useState(10)
  const mbd = useStore(
    (s) =>
      (s.snapshot?.pmi?.annotations.length ?? 0) > 0 ||
      (s.snapshot?.display?.views3d?.length ?? 0) > 0,
  )
  const [pmi, setPmi] = useState(true)
  const go = async () => {
    const base =
      path
        ?.split(/[\\/]/)
        .pop()
        ?.replace(/\.ofp$/i, '') ?? 'Part1'
    const file =
      kind === 'dxf'
        ? await window.openforge.saveDialog('dxf', `${base}-flat.dxf`)
        : await window.openforge.saveDialog('export', `${base}.${kind}`)
    if (!file) return
    const params =
      kind === 'dxf'
        ? {
            path: file,
            bodies,
            per_body: perBody,
            bend_notes: notes,
            dxf_version: r12 ? 'r12' : 'r2018',
          }
        : {
            path: file,
            pmi,
            format:
              kind === 'stl'
                ? { format: 'stl', ascii, deviation, angle: (angle * Math.PI) / 180 }
                : kind in VISUAL
                  ? { format: kind, deviation, angle: (angle * Math.PI) / 180 }
                  : { format: kind },
          }
    try {
      const r = await call<{
        pmi?: { written: number; views: number; skipped: { kind: string; reason: string }[] }
        skipped?: { kind: string; name: string; reason: string }[]
      }>('export', params)
      const name = file.split(/[\\/]/).pop()
      const p = r.pmi
      toast(
        p
          ? `Exported ${name} with ${p.written} annotation(s) and ${p.views} 3D view(s)` +
              (p.skipped.length
                ? `. Not carried by STEP: ${p.skipped.map((x) => x.kind.replace('_', ' ')).join(', ')}`
                : '')
          : `Exported ${name}` +
              (r.skipped?.length
                ? `. Left out: ${r.skipped.map((x) => `${x.kind} ${x.name}, ${x.reason}`).join('; ')}`
                : ''),
        'info',
      )
      close()
    } catch (e) {
      toast((e as Error).message)
    }
  }
  return (
    <PanelShell title="Export" onOk={() => void go()} onCancel={close}>
      <Section title="Format">
        <Choice
          label="Format"
          value={kind}
          options={[
            { value: 'step', label: 'STEP (.step)' },
            { value: 'iges', label: 'IGES (.iges)' },
            { value: 'stl', label: 'STL (.stl) for 3D printing' },
            { value: '3mf', label: '3MF (.3mf) for colour 3D printing' },
            { value: 'glb', label: 'glTF binary (.glb)' },
            { value: 'gltf', label: 'glTF (.gltf)' },
            { value: 'obj', label: 'OBJ with materials (.obj)' },
            ...(sheets.length ? [{ value: 'dxf' as const, label: 'Flat pattern DXF (.dxf)' }] : []),
          ]}
          onChange={(next) => {
            setKind(next)
            setDeviation(VISUAL[next] ?? 0.01)
          }}
        />
        {kind === 'dxf' && (
          <>
            {sheets.length > 1 &&
              sheets.map((sm) => (
                <Check
                  key={sm.feature}
                  label={sm.name ?? 'Sheet metal body'}
                  value={!bodies || (!!sm.body && bodies.includes(sm.body))}
                  onChange={(on) => {
                    const all = sheets.flatMap((x) => (x.body ? [x.body] : []))
                    const cur = bodies ?? all
                    const next = on ? [...cur, sm.body!] : cur.filter((b) => b !== sm.body)
                    setBodies(next.length === all.length ? null : next)
                  }}
                />
              ))}
            {sheets.length > 1 && (
              <Check label="One file per body" value={perBody} onChange={setPerBody} />
            )}
            <Check label="Bend notes" value={notes} onChange={setNotes} />
            <Check label="DXF R12 (for older software)" value={r12} onChange={setR12} />
            <p className="hint">
              True size in mm: outline on CUT, bend lines on BEND_UP and BEND_DOWN, forms on FORM.
            </p>
          </>
        )}
        {kind === 'step' && mbd && (
          <>
            <Check label="Include PMI and 3D views (AP242)" value={pmi} onChange={setPmi} />
            <p className="hint">
              Dimensions, fits, geometric tolerances and datums go in as semantic PMI on the faces
              they control, with their 3D views as saved views.
            </p>
          </>
        )}
        {(kind === 'stl' || kind in VISUAL) && (
          <>
            <LengthField label="Deviation" value={deviation} onChange={setDeviation} />
            <NumberField
              label="Angle tolerance"
              unit="°"
              value={angle}
              onChange={setAngle}
              min={0.5}
            />
            {kind === 'stl' && (
              <Check label="ASCII instead of binary" value={ascii} onChange={setAscii} />
            )}
          </>
        )}
        {(kind === 'glb' || kind === 'gltf') && (
          <p className="hint">Appearances, textures, decals and cameras, in metres.</p>
        )}
        {kind === 'obj' && (
          <p className="hint">
            Appearances, textures and decals, in mm. Writes a .mtl file and the images beside it.
          </p>
        )}
        {kind === '3mf' && (
          <p className="hint">One colour per face, in mm. Textures and decals are left out.</p>
        )}
        <p className="hint">
          Exports the model at the rollback bar. Press ✓ to choose where to save.
        </p>
      </Section>
    </PanelShell>
  )
}
