/** The document's lights. */
import { useEffect, useState } from 'react'
import type { LightKind } from '../../../shared/tools.gen'
import type { DisplayLight, Vec3 } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { documentDisplay } from '../viewport/display-state'
import { ColorField, Slider, previewDisplay, storeDisplay } from './display-controls'
import { AngleField, Check, Choice, LengthField, NumberField, PanelShell, Section } from './fields'
import './scene.css'

const DEGREES = 180 / Math.PI

const KINDS: { value: LightKind['type']; label: string }[] = [
  { value: 'ambient', label: 'Ambient' },
  { value: 'directional', label: 'Directional' },
  { value: 'point', label: 'Point' },
  { value: 'spot', label: 'Spot' },
  { value: 'sun', label: 'Sun' },
]

const pad = (n: number) => String(n).padStart(2, '0')

/** A new light of a kind, from over the viewer's shoulder. */
function newKind(type: LightKind['type']): LightKind {
  const engine = activeEngine()
  const { position, target } = engine?.pose() ?? { position: [1, 1, 1], target: [0, 0, 0] }
  const away = position.map((v, i) => v - target[i]!) as Vec3
  const length = Math.hypot(...away) || 1
  const direction = away.map((v, i) => v / length + (i === 1 ? 0.5 : 0)) as Vec3
  const reach = (engine?.size ?? 100) * 1.2
  const round = (v: number) => Math.round(v * 100) / 100
  const at = target.map((v, i) => round(v + direction[i]! * reach)) as Vec3
  switch (type) {
    case 'ambient':
      return { type }
    case 'directional':
      return { type, direction: direction.map(round) as Vec3 }
    case 'point':
      return { type, position: at }
    case 'spot':
      return { type, position: at, target: target.map(round) as Vec3, angle: 0.5, penumbra: 0.3 }
    case 'sun': {
      // Here, as far as the clock tells, at three in the afternoon.
      const now = new Date()
      const utc_offset = -now.getTimezoneOffset() / 60
      const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      return { type, latitude: 40, longitude: utc_offset * 15, time: `${date}T15:00`, utc_offset }
    }
  }
}

/** A light's type and place, without the rest. */
function kindOf(l: DisplayLight): LightKind {
  switch (l.type) {
    case 'ambient':
      return { type: l.type }
    case 'directional':
      return { type: l.type, direction: l.direction }
    case 'point':
      return { type: l.type, position: l.position }
    case 'spot': {
      const { type, position, target, angle, penumbra } = l
      return { type, position, target, angle, penumbra }
    }
    case 'sun': {
      const { type, latitude, longitude, time, utc_offset } = l
      return { type, latitude, longitude, time, utc_offset }
    }
  }
}

function PointFields(props: { label: string; value: Vec3; onChange: (v: Vec3) => void }) {
  return (['X', 'Y', 'Z'] as const).map((axis, i) => (
    <LengthField
      key={axis}
      label={`${props.label} ${axis}`}
      value={props.value[i]!}
      min={-1e9}
      onChange={(v) => props.onChange(props.value.map((x, k) => (k === i ? v : x)) as Vec3)}
    />
  ))
}

function KindFields({
  light,
  change,
  preview,
}: {
  light: DisplayLight
  change: (kind: LightKind) => void
  preview: (kind: LightKind) => void
}) {
  const kind = kindOf(light)
  switch (kind.type) {
    case 'ambient':
      return null
    case 'directional': {
      // As an angle round the up axis and a height, which are easier to aim than a vector.
      const [x, y, z] = kind.direction
      const around = Math.atan2(x, z) * DEGREES
      const up = Math.atan2(y, Math.hypot(x, z)) * DEGREES
      const toward = (a: number, e: number): LightKind => ({
        type: 'directional',
        direction: [
          Math.sin(a / DEGREES) * Math.cos(e / DEGREES),
          Math.sin(e / DEGREES),
          Math.cos(a / DEGREES) * Math.cos(e / DEGREES),
        ],
      })
      return (
        <>
          <Slider
            label="Direction"
            min={-180}
            max={180}
            step={1}
            value={Math.round(around)}
            show={(v) => `${v}°`}
            onPreview={(v) => preview(toward(v, up))}
            onCommit={(v) => change(toward(v, up))}
          />
          <Slider
            label="Height"
            // Straight up or down, the direction would be forgotten.
            min={-89}
            max={89}
            step={1}
            value={Math.round(up)}
            show={(v) => `${v}°`}
            onPreview={(v) => preview(toward(around, v))}
            onCommit={(v) => change(toward(around, v))}
          />
        </>
      )
    }
    case 'point':
      return (
        <PointFields
          label="Position"
          value={kind.position}
          onChange={(position) => change({ ...kind, position })}
        />
      )
    case 'spot':
      return (
        <>
          <PointFields
            label="Position"
            value={kind.position}
            onChange={(position) => change({ ...kind, position })}
          />
          <PointFields
            label="Target"
            value={kind.target}
            onChange={(target) => change({ ...kind, target })}
          />
          <AngleField
            label="Cone half-angle"
            value={kind.angle}
            onChange={(angle) => change({ ...kind, angle })}
          />
          <Slider
            label="Soft edge"
            min={0}
            max={1}
            step={0.05}
            value={kind.penumbra ?? 0}
            show={(v) => `${Math.round(v * 100)} %`}
            onPreview={(penumbra) => preview({ ...kind, penumbra })}
            onCommit={(penumbra) => change({ ...kind, penumbra })}
          />
        </>
      )
    case 'sun':
      return (
        <>
          <NumberField
            label="Latitude °"
            value={kind.latitude}
            onChange={(latitude) => change({ ...kind, latitude })}
          />
          <NumberField
            label="Longitude °"
            value={kind.longitude}
            onChange={(longitude) => change({ ...kind, longitude })}
          />
          <label className="field">
            <span>Local time</span>
            <input
              type="datetime-local"
              value={kind.time}
              onChange={(e) =>
                // Empty while a part of it is being typed.
                e.target.value && change({ ...kind, time: e.target.value.slice(0, 16) })
              }
            />
          </label>
          <NumberField
            label="Hours from UTC"
            value={kind.utc_offset ?? 0}
            onChange={(utc_offset) => change({ ...kind, utc_offset })}
          />
          <p className="hint" data-sun>
            {light.direction && light.elevation !== undefined
              ? `The sun is ${(light.elevation * DEGREES).toFixed(1)}° above the horizon. North is −Z.`
              : 'The sun is down: this light is off.'}
          </p>
        </>
      )
  }
}

/** All of the lights and their settings, for a panel or a tab. */
export function LightSettings() {
  const display = useStore(documentDisplay)
  const [chosen, setChosen] = useState<number | null>(null)
  // A drag that was never let go.
  useEffect(() => () => previewDisplay({}), [])
  if (!display) return null
  const { lights } = display
  const light = lights.find((l) => l.id === chosen) ?? lights[0]

  const update = (id: number, part: object) =>
    void storeDisplay('display.light.update', { id, ...part })
  const preview = (part: object) =>
    previewDisplay({
      // Shown as if they had been changed already.
      lights_edited: true,
      lights: lights.map((l) => (l === light ? { ...l, ...part } : l)),
    })
  const add = async (type: LightKind['type']) => {
    const before = new Set(lights.map((l) => l.id))
    await storeDisplay('display.light.add', { kind: newKind(type), shadows: type !== 'ambient' })
    const added = documentDisplay(useStore.getState())?.lights.find((l) => !before.has(l.id))
    if (added) setChosen(added.id)
  }
  return (
    <>
      <Section title="Lights">
        {!display.scene && !display.lights_edited && !display.realistic && (
          <p className="hint">
            The app lights the model until you choose a scene, turn on the realistic display or
            change a light.
          </p>
        )}
        <div className="light-list" role="listbox" aria-label="Lights">
          {lights.map((l) => (
            <div key={l.id} className={l === light ? 'light-row chosen' : 'light-row'}>
              <input
                type="checkbox"
                aria-label={`${l.name} on`}
                checked={l.display}
                onChange={(e) => update(l.id, { display: e.target.checked })}
              />
              <button role="option" aria-selected={l === light} onClick={() => setChosen(l.id)}>
                {l.name}
              </button>
              <button
                title={`Delete ${l.name}`}
                aria-label={`Delete ${l.name}`}
                onClick={() => void storeDisplay('display.light.delete', { ids: [l.id] })}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <label className="field">
          <span>Add a light</span>
          <select
            aria-label="Add a light"
            value=""
            onChange={(e) => void add(e.target.value as LightKind['type'])}
          >
            <option value="" disabled>
              Type…
            </option>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
      </Section>
      {light && (
        // Keyed, so that half-typed values stay with their light.
        <Section key={light.id} title={light.name}>
          <label className="field">
            <span>Name</span>
            <input
              key={light.name}
              defaultValue={light.name}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                e.stopPropagation()
              }}
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (name && name !== light.name) update(light.id, { name })
              }}
            />
          </label>
          <Choice
            label="Type"
            value={light.type}
            options={KINDS}
            onChange={(type) => update(light.id, { kind: newKind(type) })}
          />
          <ColorField
            label="Colour"
            value={light.color}
            onPreview={(color) => preview({ color })}
            onCommit={(color) => update(light.id, { color })}
          />
          <Slider
            label="Brightness"
            min={0}
            max={3}
            step={0.05}
            value={light.intensity}
            show={(v) => `${Math.round(v * 100)} %`}
            onPreview={(intensity) => preview({ intensity })}
            onCommit={(intensity) => update(light.id, { intensity })}
          />
          {light.type !== 'ambient' && (
            <Check
              label="Shadows"
              value={light.shadows}
              onChange={(shadows) => update(light.id, { shadows })}
            />
          )}
          <Check
            label="On in the view"
            value={light.display}
            onChange={(on) => update(light.id, { display: on })}
          />
          <Check
            label="On in renders"
            value={light.render}
            onChange={(render) => update(light.id, { render })}
          />
          <KindFields
            light={light}
            change={(kind) => update(light.id, { kind })}
            preview={(kind) => preview(kind)}
          />
        </Section>
      )}
    </>
  )
}

export function LightsPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Lights" onOk={() => void close()} onCancel={() => void close()}>
      <LightSettings />
    </PanelShell>
  )
}
