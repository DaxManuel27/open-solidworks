/** The appearances in use, each with the places it is on. */
import { useEffect, useMemo, useState } from 'react'
import type { Appearance } from '../../../shared/tools.gen'
import { useStore } from '../store'
import { Thumbnail } from './Sphere'
import { startDrag } from './drag'
import { editAppearance } from './editing'
import { type Place, type Use, clear, placeLabel, showPlaces, useListing } from './places'
import { partLook } from './preview'

/** An imported model may have a colour on thousands of faces. */
const MOST = 100

interface Group {
  key: string
  look: Appearance
  uses: Use[]
}

const NO_LOOKS: Appearance[] = []

export function AppearanceRows() {
  const listing = useListing()
  const state = useStore()
  const table = useStore((s) => (s.assembly ? NO_LOOKS : partLook(s)?.appearance_table)) ?? NO_LOOKS
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [selected, setSelected] = useState<string | null>(null)
  const { groups, linked } = useMemo(() => {
    const byLook = new Map<string, Group>()
    for (const use of listing?.uses ?? []) {
      const key = JSON.stringify(use.appearance)
      const group = byLook.get(key)
      if (group) group.uses.push(use)
      else byLook.set(key, { key, look: use.appearance, uses: [use] })
    }
    // What shows without being put anywhere comes from a material.
    const linked = listing ? table.filter((a) => !byLook.has(JSON.stringify(a))) : []
    return { groups: [...byLook.values()], linked }
  }, [listing, table])

  // Rows are gone when the tab is; so are their marks.
  useEffect(() => () => void useStore.getState().setHighlights([]), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || selected === null) return
      const group = groups.find((g) => g.key === selected)
      const places = (group?.uses ?? groups.flatMap((g) => g.uses))
        .map((u) => u.place)
        .filter((p) => group || JSON.stringify(p) === selected)
      if (!places.length) return
      clear(places)
      setSelected(null)
      void useStore.getState().setHighlights([])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [groups, selected])

  const select = (key: string, places: Place[]) => {
    setSelected(key)
    void showPlaces(places)
  }
  const remove = (e: React.MouseEvent, places: Place[]) => {
    e.stopPropagation()
    clear(places)
    void useStore.getState().setHighlights([])
  }

  if (listing && !groups.length && !linked.length)
    return <p className="hint display-empty">Drag one from the library below onto the model</p>
  return (
    <>
      {groups.map(({ key, look, uses }) => {
        const places = uses.map((u) => u.place)
        const expanded = open[key] ?? uses.length <= 3
        return (
          <div key={key}>
            <div
              className={`tree-item look-row${selected === key ? ' selected' : ''}`}
              data-appearance={look.name}
              draggable
              title="Double-click to edit, or drag onto the model"
              onDragStart={(e) => startDrag(e, look.name, { appearance: look })}
              onClick={() => select(key, places)}
              onDoubleClick={() => editAppearance(places, look)}
            >
              <button
                className="display-toggle"
                aria-label={expanded ? 'Collapse' : 'Expand'}
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen((o) => ({ ...o, [key]: !expanded }))
                }}
              >
                {expanded ? '▾' : '▸'}
              </button>
              <Thumbnail look={look} size={24} />
              <span className="name">{look.name}</span>
              <RowButton label="Edit" sign="✎" run={() => editAppearance(places, look)} />
              <RowButton label="Remove" sign="✕" onClick={(e) => remove(e, places)} />
            </div>
            {expanded &&
              uses.slice(0, MOST).map((u) => {
                const id = JSON.stringify(u.place)
                return (
                  <div
                    key={id}
                    className={`tree-item look-place${selected === id ? ' selected' : ''}${u.missing ? ' suppressed' : ''}`}
                    title={u.missing ? 'Not in the model now' : 'Double-click to edit only here'}
                    onClick={() => select(id, [u.place])}
                    onDoubleClick={() => editAppearance([u.place], look)}
                  >
                    <span className="name">{placeLabel(state, u.place)}</span>
                    <RowButton label="Remove" sign="✕" onClick={(e) => remove(e, [u.place])} />
                  </div>
                )
              })}
            {expanded && uses.length > MOST && (
              <p className="hint look-place">and {uses.length - MOST} more</p>
            )}
          </div>
        )
      })}
      {linked.map((look) => (
        <div
          key={JSON.stringify(look)}
          className="tree-item look-row"
          draggable
          onDragStart={(e) => startDrag(e, look.name, { appearance: look })}
        >
          <span className="display-toggle" />
          <Thumbnail look={look} size={24} />
          <span className="name">{look.name}</span>
          <span className="display-note">From material</span>
        </div>
      ))}
    </>
  )
}

export function RowButton(props: {
  label: string
  sign: string
  disabled?: boolean
  run?: () => void
  onClick?: (e: React.MouseEvent) => void
}) {
  return (
    <button
      className="row-button"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        props.run?.()
        props.onClick?.(e)
      }}
    >
      {props.sign}
    </button>
  )
}
