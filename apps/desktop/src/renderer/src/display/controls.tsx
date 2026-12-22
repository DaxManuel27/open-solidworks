/** Inputs of the appearance and decal panels: every change shows at once. */
import { useState } from 'react'
import type { TextureRef } from '../../../shared/tools.gen'
import type { TextureInfo, Vec3 } from '../protocol'
import { useStore } from '../store'
import { useLibrary } from './Library'

export function Slider(props: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
}) {
  const { label, value, onChange, min = 0, max = 1, step = 0.01 } = props
  return (
    <label className="field">
      <span>{label}</span>
      <span className="slider">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output>{Number(value.toFixed(2))}</output>
      </span>
    </label>
  )
}

const toHex = (c: Vec3) =>
  `#${c
    .map((v) =>
      Math.round(255 * Math.min(1, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
const fromHex = (h: string): Vec3 =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Vec3

export function ColorField(props: { label: string; value: Vec3; onChange: (c: Vec3) => void }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        type="color"
        aria-label={props.label}
        value={toHex(props.value)}
        onChange={(e) => props.onChange(fromHex(e.target.value))}
      />
    </label>
  )
}

const pretty = (name: string) => name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

const keyOf = (t: TextureRef | null | undefined) =>
  !t ? '' : t.type === 'stored' ? `s:${t.id}` : `b:${t.name}`

/** Bring in a PNG or JPEG file; null when cancelled or refused. */
async function importTexture(): Promise<TextureRef | null> {
  const path = await window.openforge.openDialog('image')
  if (!path) return null
  const r = await useStore.getState().editDisplay('appearance.texture.add', { path })
  const added = (r as { texture?: { id: string } } | null)?.texture
  return added ? { type: 'stored', id: added.id } : null
}

/** An image: built in, in the document, or from a file. */
export function TextureField(props: {
  label: string
  value: TextureRef | null | undefined
  stored: TextureInfo[]
  /** What no image is called; without it one is needed. */
  none?: string
  onChange: (t: TextureRef | null) => void
}) {
  const library = useLibrary()
  const [busy, setBusy] = useState(false)
  const { value, stored } = props
  const known =
    !value ||
    (value.type === 'stored'
      ? stored.some((t) => t.id === value.id)
      : library?.textures.includes(value.name))
  return (
    <div className="texture-field">
      <label className="field">
        <span>{props.label}</span>
        <select
          aria-label={props.label}
          value={keyOf(value)}
          onChange={(e) => {
            const key = e.target.value
            const rest = key.slice(2)
            props.onChange(
              !key
                ? null
                : key.startsWith('s:')
                  ? { type: 'stored', id: rest }
                  : { type: 'builtin', name: rest },
            )
          }}
        >
          <option value="" disabled={!props.none}>
            {props.none ?? 'Choose an image'}
          </option>
          {!known && (
            <option value={keyOf(value)}>
              {value?.type === 'builtin' ? pretty(value.name) : 'Image'}
            </option>
          )}
          {stored.length > 0 && (
            <optgroup label="In this document">
              {stored.map((t) => (
                <option key={t.id} value={`s:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Built in">
            {library?.textures.map((name) => (
              <option key={name} value={`b:${name}`}>
                {pretty(name)}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <button
        disabled={busy}
        aria-label={`Import ${props.label}`}
        title="Use a PNG or JPEG file"
        onClick={() => {
          setBusy(true)
          void importTexture()
            .then((t) => t && props.onChange(t))
            .finally(() => setBusy(false))
        }}
      >
        Import…
      </button>
    </div>
  )
}
