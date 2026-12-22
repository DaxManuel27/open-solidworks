/** Pieces the lists of saved views share. */
import { type ReactNode, useState } from 'react'
import type { DisplaySettings } from '../protocol'
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import './views.css'

/** One of the document's display lists; empty while nothing is open. */
export function useDisplayList<K extends 'cameras' | 'named_views' | 'snapshots' | 'walks'>(
  key: K,
): DisplaySettings[K] {
  return useStore((s) => documentDisplay(s)?.[key]) ?? (NONE as unknown as DisplaySettings[K])
}
const NONE: never[] = []

export const edit = (method: string, params: unknown) =>
  useStore.getState().editDisplay(method, params)

export const confirmText = (e: React.KeyboardEvent<HTMLInputElement>, cancel: () => void) => {
  e.stopPropagation()
  if (e.key === 'Enter') e.currentTarget.blur()
  if (e.key === 'Escape') cancel()
}

/** A saved view in a list: click to use it, double-click its name to rename it. */
export function SavedRow({
  name,
  title,
  active,
  image,
  onUse,
  onRename,
  children,
}: {
  name: string
  title: string
  active?: boolean
  image?: ReactNode
  onUse: () => void
  onRename: (name: string) => void
  /** Buttons at the end of the row. */
  children?: ReactNode
}) {
  const [renaming, setRenaming] = useState(false)
  return (
    <li className={`saved-row${active ? ' active' : ''}`} data-name={name}>
      {renaming ? (
        <input
          autoFocus
          aria-label="Name"
          defaultValue={name}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            setRenaming(false)
            const text = e.target.value.trim()
            if (text && text !== name) onRename(text)
          }}
          onKeyDown={(e) =>
            confirmText(e, () => {
              e.currentTarget.value = name
              e.currentTarget.blur()
            })
          }
        />
      ) : (
        <button
          className="saved-name"
          aria-pressed={active}
          title={`${title}. Double-click to rename.`}
          onClick={onUse}
          onDoubleClick={() => setRenaming(true)}
        >
          {image}
          <span>{name}</span>
        </button>
      )}
      <span className="saved-actions">{children}</span>
    </li>
  )
}

export function RowButton({
  label,
  onClick,
  pressed,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  pressed?: boolean
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
