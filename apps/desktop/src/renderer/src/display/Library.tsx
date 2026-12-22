/** The appearance library: thumbnails to drag onto the model, or click to put on the selection. */
import { useEffect, useMemo, useState } from 'react'
import { call } from '../core'
import type { AppearanceLibrary } from '../protocol'
import { useStore } from '../store'
import { Thumbnail } from './Sphere'
import { startDrag } from './drag'
import { type Level, assign, hasSelection, selectedPlaces } from './places'
import { useTab } from './tab-state'

const LEVELS: { value: Level; label: string }[] = [
  { value: 'face', label: 'Selected faces' },
  { value: 'feature', label: 'Features of the selection' },
  { value: 'body', label: 'Bodies of the selection' },
  { value: 'part', label: 'Whole part' },
]

let library: Promise<AppearanceLibrary> | null = null
/** It is built into the core, so once is enough. */
function fetchLibrary(): Promise<AppearanceLibrary> {
  library ??= call<AppearanceLibrary>('appearance.library')
  library.catch(() => (library = null))
  return library
}

export function useLibrary(): AppearanceLibrary | null {
  const [found, setFound] = useState<AppearanceLibrary | null>(null)
  useEffect(() => {
    let live = true
    fetchLibrary().then(
      (l) => live && setFound(l),
      (e: Error) => live && useStore.getState().toast(e.message),
    )
    return () => {
      live = false
    }
  }, [])
  return found
}

export function Library() {
  const all = useLibrary()
  const assembly = useStore((s) => !!s.assembly)
  const faces = useStore(hasSelection)
  const feature = useStore((s) => s.treeSelection !== null)
  const category = useTab((s) => s.category)
  const [search, setSearch] = useState('')
  const [level, setLevel] = useState<Level | null>(null)
  // A choice stands only while there is something selected for it.
  const usable = (l: Level) => l === 'part' || faces || (l === 'feature' && feature)
  const shown = level && usable(level) ? level : faces ? 'face' : feature ? 'feature' : 'part'

  const wanted = search.trim().toLowerCase()
  const items = useMemo(() => {
    const groups = all?.categories ?? []
    if (!wanted) return groups.find((c) => c.name === category)?.appearances ?? []
    return groups.flatMap((c) =>
      c.appearances.filter((a) => `${a.name} ${c.name}`.toLowerCase().includes(wanted)),
    )
  }, [all, category, wanted])

  const apply = async (name: string) => {
    const s = useStore.getState()
    try {
      const places = await selectedPlaces(shown)
      if (places.length) await assign(places, { library: name })
      else s.toast(`Drag ${name} onto a component, or select components first`, 'info')
    } catch (e) {
      s.toast((e as Error).message)
    }
  }

  return (
    <div className="look-library" role="region" aria-label="Appearance Library">
      <div className="look-library-head">
        <strong>Library</strong>
        <input
          type="search"
          placeholder="Search"
          aria-label="Search appearances"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="look-categories" role="tablist">
        {all?.categories.map((c) => (
          <button
            key={c.name}
            role="tab"
            aria-selected={!wanted && c.name === category}
            onClick={() => {
              setSearch('')
              useTab.setState({ category: c.name })
            }}
          >
            {c.name}
          </button>
        ))}
      </div>
      <div className="look-grid">
        {items.map((a) => (
          <button
            key={a.name}
            className="look-item"
            draggable
            title={`${a.name}: drag onto the model, or click to apply`}
            onDragStart={(e) => startDrag(e, a.name, { library: a.name })}
            onClick={() => void apply(a.name)}
          >
            <Thumbnail look={a} size={56} />
            <span>{a.name}</span>
          </button>
        ))}
        {all && !items.length && <p className="hint">Nothing called “{search.trim()}”</p>}
      </div>
      <div className="look-apply">
        {assembly ? (
          <span className="hint">Drag onto a component, or click to use on selected ones</span>
        ) : (
          <label className="field">
            <span>Click applies to</span>
            <select
              aria-label="Click applies to"
              value={shown}
              onChange={(e) => setLevel(e.target.value as Level)}
            >
              {LEVELS.map((l) => (
                <option key={l.value} value={l.value} disabled={!usable(l.value)}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  )
}
