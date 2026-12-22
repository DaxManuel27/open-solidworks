/** Controls that show a display setting in the view while it is dragged, and store it once let go. */
import { type InputHTMLAttributes, useEffect, useRef, useState } from 'react'
import type { DisplaySettings, Vec3 } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { documentDisplay, useViewStyle } from '../viewport/display-state'

/** Show changed settings without storing them. */
export function previewDisplay(change: Partial<DisplaySettings>): void {
  const display = documentDisplay(useStore.getState())
  if (display) activeEngine()?.setDisplay(useViewStyle.getState().style, { ...display, ...change })
}

/** Back to what is stored, as after a refused edit. */
const showStored = () => previewDisplay({})

/** Store an edit; the view shows the document again, whether it was taken or not. */
export async function storeDisplay(method: string, params: unknown): Promise<void> {
  await useStore.getState().editDisplay(method, params)
  showStored()
}

interface Live<T> {
  value: T
  /** While dragging. */
  onPreview: (value: T) => void
  /** Once let go. */
  onCommit: (value: T) => void
}

/** An input that tells dragging from letting go: the DOM's `input` and `change` events. */
function LiveInput({
  value,
  onPreview,
  onCommit,
  ...input
}: Live<string> & Omit<InputHTMLAttributes<HTMLInputElement>, 'value'>) {
  const element = useRef<HTMLInputElement>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const commit = useRef(onCommit)
  useEffect(() => {
    commit.current = onCommit
  })
  useEffect(() => {
    const el = element.current!
    const change = () => {
      setDragged(null)
      commit.current(el.value)
    }
    el.addEventListener('change', change)
    return () => el.removeEventListener('change', change)
  }, [])
  return (
    <input
      ref={element}
      {...input}
      value={dragged ?? value}
      onChange={(e) => {
        setDragged(e.target.value)
        onPreview(e.target.value)
      }}
    />
  )
}

export function Slider({
  label,
  min,
  max,
  step,
  show,
  value,
  onPreview,
  onCommit,
}: Live<number> & {
  label: string
  min: number
  max: number
  step: number
  show: (value: number) => string
}) {
  const [dragged, setDragged] = useState<number | null>(null)
  return (
    <label className="field live-slider">
      <span>{label}</span>
      <LiveInput
        type="range"
        min={min}
        // A value set elsewhere may be beyond what the slider is for.
        max={Math.max(max, value)}
        step={step}
        value={String(value)}
        onPreview={(text) => {
          setDragged(Number(text))
          onPreview(Number(text))
        }}
        onCommit={(text) => {
          setDragged(null)
          if (Number(text) !== value) onCommit(Number(text))
        }}
      />
      <output>{show(dragged ?? value)}</output>
    </label>
  )
}

const toHex = (c: Vec3) =>
  '#' +
  c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
const fromHex = (text: string): Vec3 =>
  [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255) as Vec3

export function ColorField({ label, value, onPreview, onCommit }: Live<Vec3> & { label: string }) {
  const hex = toHex(value)
  return (
    <label className="field">
      <span>{label}</span>
      <LiveInput
        type="color"
        value={hex}
        onPreview={(text) => onPreview(fromHex(text))}
        onCommit={(text) => text !== hex && onCommit(fromHex(text))}
      />
    </label>
  )
}
