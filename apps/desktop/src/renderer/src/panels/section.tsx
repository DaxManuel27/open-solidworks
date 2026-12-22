/**
 * Section view and model break view. Both show what is being filled in at
 * once, through `section-state`; OK stores it in the document.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  ModelBreak,
  ModelBreakLine,
  SectionPlane,
  SectionView,
} from '../../../shared/tools.gen'
import { call } from '../core'
import type { CompRef, Ref, SectionCut, SectionCutProperties, Vec3 } from '../protocol'
import { useStore } from '../store'
import { formatArea, formatLength } from '../units'
import { activeEngine } from '../viewport/active'
import { documentDisplay } from '../viewport/display-state'
import {
  cutsAnything,
  isPlaced,
  removeSection,
  shownBreak,
  shownSection,
  useSection,
} from '../viewport/section-state'
import { AsmRefBox, type Picked, closeAsmPanel, componentName } from './asm-common'
import { AngleField, Check, Choice, LengthField, PanelShell, RefBox, Section } from './fields'

type State = ReturnType<typeof useStore.getState>
type Box = [Vec3, Vec3]

const ANY = -Number.MAX_VALUE
const PLANE_KINDS: ('face' | 'datum' | 'std_plane')[] = ['face', 'datum', 'std_plane']
const FACE: 'face'[] = ['face']
const COMPONENT: 'component'[] = ['component']
const AXES = ['X', 'Y', 'Z'] as const

/** What a cut face belongs to. */
export function bodyName(s: State, face: { body: string; component?: string[] }): string {
  if (face.component?.length) return componentName(s.assembly, face.component)
  return s.scene?.bodies.find((b) => b.id === face.body)?.name ?? face.body
}

/** The planes `display.section.geometry` answers with, in order. */
export function cutPlaneNames(section: SectionView): string[] {
  return [
    ...(section.planes ?? []).map((_, i) => `Plane ${i + 1}`),
    ...(section.zonal ? AXES.flatMap((a) => [`Zone, low ${a}`, `Zone, high ${a}`]) : []),
  ]
}

/** Area properties of what one plane of a section view cuts. */
export async function sectionViewProperties(
  section: SectionView,
  plane: number,
  frame: object | null,
): Promise<SectionCutProperties> {
  const { planes } = await call<SectionCut>('display.section.geometry', { section, frame })
  const properties = planes[plane]?.properties
  if (!properties) throw new Error('This plane cuts no solid')
  return properties
}

function closePanel(): void {
  const s = useStore.getState()
  if (s.assembly) closeAsmPanel()
  else void s.closePanel()
}

const modelBox = (): Box => {
  const s = useStore.getState()
  const box = (s.asmScene ?? s.scene)?.bbox
  return box
    ? [[...box.min], [...box.max]]
    : [
        [-50, -50, -50],
        [50, 50, 50],
      ]
}

/** A cut through the middle of the model, which shows something at once. */
function newPlane(i: number): SectionPlane {
  const type = (['front_plane', 'right_plane', 'top_plane'] as const)[i]!
  const axis = { front_plane: 2, right_plane: 0, top_plane: 1 }[type]
  const [lo, hi] = modelBox()
  return { reference: { type }, offset: Math.round(5 * (lo[axis]! + hi[axis]!)) / 10 }
}

const hexOf = (c: Vec3) =>
  `#${c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
const colorOf = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3

// ---- Section view ----

export function ModelSectionPanel() {
  const draft = useSection((s) => s.draft)
  // Cleaning up here covers every way a panel can go.
  useEffect(() => {
    const shown = shownSection()
    useSection.setState({
      draft: cutsAnything(shown) ? shown! : { planes: [newPlane(0)], caps: true },
    })
    return () => useSection.setState({ draft: undefined, dragging: false })
  }, [])
  return draft ? <SectionForm draft={draft} /> : null
}

const edit = (change: Partial<SectionView>) => {
  const { draft } = useSection.getState()
  if (draft) useSection.setState({ draft: { ...draft, ...change } })
}

const editPlane = (i: number, change: Partial<SectionPlane> | null) => {
  const planes = useSection.getState().draft?.planes ?? []
  edit({
    planes: change
      ? planes.map((p, k) => (k === i ? { ...p, ...change } : p))
      : planes.filter((_, k) => k !== i),
  })
}

function SectionForm({ draft }: { draft: SectionView }) {
  const error = useSection((s) => s.error)
  const assembly = useStore((s) => !!s.assembly)
  const [active, setActive] = useState<string | null>(null)
  const planes = draft.planes ?? []
  const waiting = planes.some((p) => !isPlaced(p))
  const ok = async () => {
    // Refused, it stays to be corrected.
    if (!(await useStore.getState().editDisplay('display.section.set', { section: draft }))) return
    useSection.setState({ view: undefined })
    closePanel()
  }
  const remove = async () => {
    await removeSection()
    closePanel()
  }
  const { zonal } = draft
  return (
    <PanelShell
      title="Section View"
      onOk={() => void ok()}
      onCancel={closePanel}
      okDisabled={waiting || !!error || !cutsAnything(draft)}
      error={error}
    >
      {planes.map((p, i) => (
        <PlaneSection
          key={i}
          index={i}
          plane={p}
          active={active === `plane${i}`}
          onActivate={() => setActive(active === `plane${i}` ? null : `plane${i}`)}
          onRemove={() => {
            setActive(null)
            editPlane(i, null)
          }}
        />
      ))}
      <Section title="Region">
        {planes.length < 3 && (
          <button onClick={() => edit({ planes: [...planes, newPlane(planes.length)] })}>
            Add plane {planes.length + 1}
          </button>
        )}
        <Check
          label="Keep a box only"
          value={!!zonal}
          onChange={(on) => edit({ zonal: on ? modelBox() : null })}
        />
        {zonal &&
          AXES.map((axis, i) =>
            ([0, 1] as const).map((side) => (
              <LengthField
                key={`${axis}${side}`}
                label={`${axis} ${side ? 'to' : 'from'}`}
                value={zonal[side][i]!}
                min={ANY}
                onChange={(v) => {
                  const next: Box = [[...zonal[0]], [...zonal[1]]]
                  next[side][i] = v
                  if (next[0][i]! < next[1][i]!) edit({ zonal: next })
                  else useStore.getState().toast('The box needs some size along each axis')
                }}
              />
            )),
          )}
      </Section>
      <Section title="Cut">
        <Choice
          label="Method"
          value={draft.by_geometry ? 'geometry' : 'graphics'}
          options={[
            { value: 'graphics', label: 'By graphics' },
            { value: 'geometry', label: 'By geometry' },
          ]}
          onChange={(m) => edit({ by_geometry: m === 'geometry' })}
        />
        {!draft.by_geometry && (
          <Check label="Caps" value={draft.caps !== false} onChange={(caps) => edit({ caps })} />
        )}
        {(draft.by_geometry || draft.caps !== false) && (
          <>
            <Check
              label="One colour for all cuts"
              value={!!draft.cap_color}
              onChange={(on) => edit({ cap_color: on ? [0.85, 0.35, 0.25] : null })}
            />
            {draft.cap_color && (
              <label className="field">
                <span>Colour</span>
                <input
                  type="color"
                  aria-label="Cap colour"
                  value={hexOf(draft.cap_color)}
                  onChange={(e) => edit({ cap_color: colorOf(e.target.value) })}
                />
              </label>
            )}
          </>
        )}
      </Section>
      {draft.by_geometry && <CutFaces />}
      <Section title="Leave whole" open={!!(draft.exclude ?? draft.exclude_components)?.length}>
        {assembly ? (
          <WholeComponents
            keys={draft.exclude_components ?? []}
            active={active === 'whole'}
            onActivate={() => setActive(active === 'whole' ? null : 'whole')}
          />
        ) : (
          <WholeBodies ids={draft.exclude ?? []} />
        )}
      </Section>
      <SaveView section={draft} disabled={waiting || !!error} />
      <div className="section-body">
        <button onClick={() => void remove()}>Remove Section</button>
      </div>
    </PanelShell>
  )
}

function PlaneSection(props: {
  index: number
  plane: SectionPlane
  active: boolean
  onActivate: () => void
  onRemove: () => void
}) {
  const { index, plane, active, onActivate, onRemove } = props
  const assembly = useStore((s) => !!s.assembly)
  const rotation = plane.rotation ?? [0, 0]
  // A plane or face takes the place of an explicit origin and normal.
  const start = useCallback(
    (reference: Ref | null, component: string[] = []) =>
      editPlane(index, {
        reference,
        component: component.length ? component : undefined,
        origin: null,
        normal: null,
        // The offset of one plane means nothing for another.
        offset: 0,
      }),
    [index],
  )
  const { component } = plane
  const reference = plane.reference as Ref | null | undefined
  const refs = useMemo(() => (reference ? [reference] : []), [reference])
  const picked = useMemo<Picked[]>(
    () =>
      reference
        ? [{ ref: { component: component ?? [], entity: reference } as CompRef, geometry: null }]
        : [],
    [reference, component],
  )
  const onPart = useCallback((r: Ref[]) => start(r[0] ?? null), [start])
  const onAssembly = useCallback(
    (r: Picked[]) => start(r[0]?.ref.entity ?? null, r[0]?.ref.component),
    [start],
  )
  return (
    <Section title={`Plane ${index + 1}`}>
      {assembly ? (
        <AsmRefBox
          label="Plane or flat face"
          refs={picked}
          onChange={onAssembly}
          kinds={FACE}
          single
          active={active}
          onActivate={onActivate}
        />
      ) : (
        <RefBox
          label="Plane or flat face"
          refs={refs}
          onChange={onPart}
          kinds={PLANE_KINDS}
          single
          active={active}
          onActivate={onActivate}
        />
      )}
      {plane.origin && plane.normal && <small>At a point, facing {plane.normal.join(', ')}</small>}
      <LengthField
        label="Offset"
        value={plane.offset ?? 0}
        min={ANY}
        onChange={(offset) => editPlane(index, { offset })}
      />
      <AngleField
        label="Turn about X"
        value={rotation[0]}
        onChange={(a) => editPlane(index, { rotation: [a, rotation[1]] })}
      />
      <AngleField
        label="Turn about Y"
        value={rotation[1]}
        onChange={(b) => editPlane(index, { rotation: [rotation[0], b] })}
      />
      <Check
        label="Keep the other side"
        value={!!plane.flip}
        onChange={(flip) => editPlane(index, { flip })}
      />
      <button className="link" onClick={onRemove}>
        Remove plane {index + 1}
      </button>
    </Section>
  )
}

function WholeBodies({ ids }: { ids: string[] }) {
  const bodies = useStore((s) => s.scene?.bodies)
  const meshes = useStore((s) => s.scene?.meshes)
  const all = [...(bodies ?? []), ...(meshes ?? [])].filter(
    (b, i, list) => list.findIndex((x) => x.id === b.id) === i,
  )
  return all.map((b) => (
    <Check
      key={b.id}
      label={b.name}
      value={ids.includes(b.id)}
      onChange={(on) => edit({ exclude: on ? [...ids, b.id] : ids.filter((id) => id !== b.id) })}
    />
  ))
}

function WholeComponents(props: { keys: string[][]; active: boolean; onActivate: () => void }) {
  const { keys } = props
  const refs = useMemo<Picked[]>(
    () =>
      keys.map((component) => ({
        ref: { component, entity: { type: 'origin' } } as CompRef,
        geometry: null,
      })),
    [keys],
  )
  const onChange = useCallback(
    (r: Picked[]) => edit({ exclude_components: r.map((p) => p.ref.component) }),
    [],
  )
  return (
    <AsmRefBox
      label="Components"
      refs={refs}
      onChange={onChange}
      kinds={COMPONENT}
      active={props.active}
      onActivate={props.onActivate}
    />
  )
}

/** What the kernel measured. */
function CutFaces() {
  const cut = useSection((s) => s.faces)
  const picked = useSection((s) => s.picked)
  const error = useSection((s) => s.error)
  const s = useStore()
  const units = s.snapshot!.units
  if (!cut) return <Section title="Cut faces">{error ? 'None' : 'Working…'}</Section>
  return (
    <Section title="Cut faces">
      {cut.faces.map((f, i) => (
        <button
          key={i}
          className={`cut-row ${picked === i ? 'picked' : ''}`}
          onClick={() => useSection.setState({ picked: picked === i ? null : i })}
        >
          {bodyName(s, f)} · {formatArea(f.area, units)} · {formatLength(f.perimeter, units)} around
        </button>
      ))}
      {!cut.faces.length && <small>Nothing solid is cut</small>}
      {cut.uncapped.map((u, i) => (
        <small key={i}>
          {bodyName(s, u)} has no cut face: {u.reason}
        </small>
      ))}
    </Section>
  )
}

/** Keep the camera and the section under a name. */
function SaveView({ section, disabled }: { section: SectionView; disabled: boolean }) {
  const names = useStore((s) => documentDisplay(s)?.named_views)
  const [name, setName] = useState('')
  const exists = names?.some((v) => v.name === name.trim())
  const save = async () => {
    const pose = activeEngine()?.pose()
    if (!pose) return
    const s = useStore.getState()
    await s.editDisplay(exists ? 'display.named_view.update' : 'display.named_view.add', {
      name: name.trim(),
      pose,
      section,
    })
    if (documentDisplay(useStore.getState())?.named_views.some((v) => v.name === name.trim())) {
      s.toast(`Saved the view ${name.trim()}`, 'info')
      setName('')
    }
  }
  return (
    <Section title="Save as named view" open={false}>
      <label className="field">
        <span>Name</span>
        <input
          aria-label="View name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      <button disabled={disabled || !name.trim()} onClick={() => void save()}>
        {exists ? 'Replace View' : 'Save View'}
      </button>
    </Section>
  )
}

// ---- Model break ----

/** Across the middle third of the model, along its longest side. */
function newBreak(axis?: number): ModelBreak {
  const [lo, hi] = modelBox()
  const size = lo.map((v, i) => hi[i]! - v)
  const along = axis ?? size.indexOf(Math.max(...size))
  const normal: Vec3 = [0, 0, 0]
  normal[along] = 1
  const at = (t: number) => Math.round(10 * (lo[along]! + size[along]! * t)) / 10
  return {
    normal,
    start: at(1 / 3),
    end: Math.max(at(2 / 3), at(1 / 3) + 0.1),
    gap: Math.round(size[along]! * 0.4) / 10,
    line: 'zigzag',
  }
}

export function ModelBreakPanel() {
  const draft = useSection((s) => s.breakDraft)
  useEffect(() => {
    useSection.setState({ breakDraft: shownBreak() ?? newBreak() })
    return () => useSection.setState({ breakDraft: undefined, dragging: false })
  }, [])
  if (!draft) return null
  const change = (c: Partial<ModelBreak>) => {
    const next = { ...draft, ...c }
    if (next.end > next.start) useSection.setState({ breakDraft: next })
    else useStore.getState().toast('The hidden part must end after it starts')
  }
  const store = async (model_break: ModelBreak | null) => {
    if (await useStore.getState().editDisplay('display.model_break.set', { model_break }))
      closePanel()
  }
  const axis = AXES.findIndex(
    (_, i) => Math.abs(draft.normal[i]! - Math.hypot(...draft.normal)) < 1e-9,
  )
  return (
    <PanelShell title="Model Break View" onOk={() => void store(draft)} onCancel={closePanel}>
      <Section title="Hidden part">
        <Choice
          label="Shorten along"
          value={axis}
          options={[
            ...AXES.map((label, value) => ({ value, label })),
            ...(axis < 0 ? [{ value: -1, label: draft.normal.join(', ') }] : []),
          ]}
          onChange={(a) => a >= 0 && useSection.setState({ breakDraft: { ...newBreak(a) } })}
        />
        <LengthField
          label="From"
          value={draft.start}
          min={ANY}
          onChange={(start) => change({ start })}
        />
        <LengthField label="To" value={draft.end} min={ANY} onChange={(end) => change({ end })} />
      </Section>
      <Section title="Break lines">
        <LengthField label="Gap" value={draft.gap ?? 0} onChange={(gap) => change({ gap })} />
        <Choice<ModelBreakLine>
          label="Shape"
          value={draft.line ?? 'zigzag'}
          options={[
            { value: 'straight', label: 'Straight' },
            { value: 'zigzag', label: 'Zigzag' },
            { value: 'curved', label: 'Curved' },
            { value: 'jagged', label: 'Jagged' },
          ]}
          onChange={(line) => change({ line })}
        />
      </Section>
      <div className="section-body">
        <button onClick={() => void store(null)}>Remove Break</button>
      </div>
    </PanelShell>
  )
}
