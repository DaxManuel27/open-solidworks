/** Choosing the display style of one body or component. */
import { useEffect } from 'react'
import type { ModelDisplayStyle } from '../../shared/tools.gen'
import { STYLE_NAMES } from './viewport/display-state'

/** A row for a context menu; null follows the view. */
export function DisplayStyleChoice({
  value,
  onChange,
}: {
  value: ModelDisplayStyle | null
  onChange: (style: ModelDisplayStyle | null) => void
}) {
  return (
    <label className="menu-choice">
      Display Style
      <select
        aria-label="Display style"
        value={value ?? ''}
        onChange={(e) => onChange((e.target.value || null) as ModelDisplayStyle | null)}
      >
        <option value="">Same as view</option>
        {Object.entries(STYLE_NAMES).map(([style, name]) => (
          <option key={style} value={style}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The choice alone, as a context menu at a point of the window. */
export function DisplayStyleMenu({
  at,
  onClose,
  value,
  onChange,
}: {
  at: { x: number; y: number }
  onClose: () => void
  value: ModelDisplayStyle | null
  onChange: (style: ModelDisplayStyle | null) => void
}) {
  useEffect(() => {
    window.addEventListener('pointerdown', onClose)
    return () => window.removeEventListener('pointerdown', onClose)
  }, [onClose])
  return (
    <div
      className="context-menu"
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <DisplayStyleChoice
        value={value}
        onChange={(style) => {
          onClose()
          onChange(style)
        }}
      />
    </div>
  )
}
