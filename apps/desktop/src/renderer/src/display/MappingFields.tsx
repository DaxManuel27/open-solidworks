/** Where a texture or decal goes: numbers, a face to put it on, and a frame to drag. */
import { useEffect, useRef, useState } from 'react'
import type { MappingKind, TextureMapping } from '../../../shared/tools.gen'
import type { Ref, Vec3 } from '../protocol'
import { AngleField, Check, Choice, LengthField, NumberField } from '../panels/fields'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { MappingFrame } from './mapping-frame'
import { placeOnFace, startsInside } from './placement'
import * as THREE from 'three'

const KINDS: { value: MappingKind; label: string }[] = [
  { value: 'surface', label: 'Along the surface' },
  { value: 'projection', label: 'Projection' },
  { value: 'box', label: 'Box' },
  { value: 'cylindrical', label: 'Cylindrical' },
  { value: 'spherical', label: 'Spherical' },
]
const DECAL_KINDS = KINDS.filter((k) => k.value !== 'surface' && k.value !== 'box')

const AXES: { value: string; label: string; axis: Vec3; up: Vec3 }[] = [
  { value: 'x', label: 'X', axis: [1, 0, 0], up: [0, 0, 1] },
  { value: 'y', label: 'Y', axis: [0, 1, 0], up: [0, 0, 1] },
  { value: 'z', label: 'Z', axis: [0, 0, 1], up: [0, 1, 0] },
]

/** A texture's tile starts at its origin; this puts the middle of one there. */
const CENTRED: [number, number] = [-0.5, -0.5]

const NO_LIMIT = -Number.MAX_VALUE

export function MappingFields(props: {
  mapping: TextureMapping
  onChange: (m: TextureMapping) => void
  /** Told instead of `onChange` when it is put on a picked face. */
  onPlaced?: (m: TextureMapping, index: number, face: Ref) => void
  /** Kinds that show an image once. */
  decal?: boolean
  /** Whether "Place on Face" is waiting for a face; one box at a time takes picks. */
  placing: boolean
  onPlacing: (on: boolean) => void
}) {
  const { mapping, onChange, onPlaced, decal, placing, onPlacing } = props
  const {
    kind = 'surface',
    size = [100, 100],
    offset = [0, 0],
    origin = [0, 0, 0],
    axis = [0, 0, 1],
  } = mapping
  // Component overrides are laid out in each part's own space, so there is no one frame.
  const assembly = useStore((s) => !!s.assembly)
  const [keep, setKeep] = useState(true)
  const latest = useRef({ mapping, onChange, onPlaced, onPlacing, decal })
  const inside = useRef(startsInside(mapping))
  useEffect(() => {
    latest.current = { mapping, onChange, onPlaced, onPlacing, decal }
  })

  const frame = useRef<MappingFrame | null>(null)
  useEffect(() => {
    const engine = activeEngine()
    if (assembly || !engine) return
    frame.current = new MappingFrame(engine, !!decal, (m) => latest.current.onChange(m))
    return () => {
      frame.current?.dispose()
      frame.current = null
    }
  }, [assembly, decal])
  useEffect(() => frame.current?.set(mapping), [mapping, assembly])

  useEffect(() => {
    if (!placing) return
    useStore.getState().setPickTarget({
      kinds: ['face'],
      onPick: (pick, ref) => {
        const engine = activeEngine()
        const topology = engine?.topology()
        if (!engine || !topology || pick.kind !== 'face') return
        const { mapping, onChange, onPlaced, onPlacing, decal } = latest.current
        const eye = new THREE.Vector3(...engine.viewDirection()).negate()
        const keep = mapping.kind === 'box' ? 'box' : undefined
        const at = placeOnFace(topology, pick.index, mapping, eye, inside.current, keep)
        if (at) {
          inside.current = at.inside
          const placed = decal ? at.mapping : { ...at.mapping, offset: CENTRED }
          if (onPlaced) onPlaced(placed, pick.index, ref)
          else onChange(placed)
        }
        onPlacing(false)
      },
    })
    return () => useStore.getState().setPickTarget(null)
  }, [placing])

  const set = (m: TextureMapping) => onChange({ ...mapping, ...m })
  const setKind = (next: MappingKind) => {
    const box = useStore.getState().scene?.bbox
    // From nowhere in particular to the middle of the model.
    const fresh = kind === 'surface' && origin.every((v) => v === 0) && box && !assembly
    set({
      kind: next,
      ...(fresh
        ? { origin: box.min.map((v, i) => (v + box.max[i]!) / 2) as Vec3, offset: CENTRED }
        : {}),
    })
  }
  const resize = (i: 0 | 1, v: number) => {
    if (!(v > 0)) return
    const other = keep ? (size[1 - i]! * v) / size[i] : size[1 - i]!
    set({ size: i === 0 ? [v, other] : [other, v] })
  }
  const named = AXES.find((a) => a.axis.every((v, i) => Math.abs(v - axis[i]!) < 1e-9))
  const placed = kind !== 'surface'

  return (
    <>
      <Choice
        label="Mapping"
        value={kind}
        options={decal ? DECAL_KINDS : KINDS}
        onChange={setKind}
      />
      {!assembly && (
        <button className={placing ? 'active' : ''} onClick={() => onPlacing(!placing)}>
          {placing ? 'Click a face…' : 'Place on Face'}
        </button>
      )}
      <LengthField label="Width" value={size[0]} onChange={(v) => resize(0, v)} />
      <LengthField label="Height" value={size[1]} onChange={(v) => resize(1, v)} />
      <Check label="Keep proportions" value={keep} onChange={setKeep} />
      <AngleField
        label="Rotation"
        value={mapping.rotation ?? 0}
        onChange={(rotation) => set({ rotation })}
      />
      <Check
        label="Mirror across"
        value={!!mapping.mirror_u}
        onChange={(mirror_u) => set({ mirror_u })}
      />
      <Check
        label="Mirror upside down"
        value={!!mapping.mirror_v}
        onChange={(mirror_v) => set({ mirror_v })}
      />
      {!decal && (
        <>
          <NumberField
            label="Shift across (tiles)"
            value={offset[0]}
            min={NO_LIMIT}
            onChange={(v) => set({ offset: [v, offset[1]] })}
          />
          <NumberField
            label="Shift up (tiles)"
            value={offset[1]}
            min={NO_LIMIT}
            onChange={(v) => set({ offset: [offset[0], v] })}
          />
        </>
      )}
      {placed && (
        <>
          <Choice
            label={kind === 'projection' ? 'Direction' : 'Axis'}
            value={named?.value ?? 'other'}
            options={[...AXES, ...(named ? [] : [{ value: 'other', label: 'From the face' }])]}
            onChange={(v) => {
              const a = AXES.find((x) => x.value === v)
              if (a) set({ axis: a.axis, up: a.up })
            }}
          />
          {(['X', 'Y', 'Z'] as const).map((name, i) => (
            <LengthField
              key={name}
              label={`Centre ${name}`}
              value={origin[i]!}
              min={NO_LIMIT}
              onChange={(v) => set({ origin: origin.map((o, k) => (k === i ? v : o)) as Vec3 })}
            />
          ))}
          {!assembly && (
            <p className="hint">Drag the frame’s dots in the view to move, size and turn it</p>
          )}
        </>
      )}
    </>
  )
}
