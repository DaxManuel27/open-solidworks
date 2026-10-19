/**
 * The PMI tree: recognised and hand-made manufacturing features by kind,
 * and annotations by annotation view. Dangling items show red. Selecting an
 * item highlights its faces; double-clicking an annotation edits it.
 */
import { useEffect, useMemo, useState } from 'react'
import { type AnnotationType, usePmi } from './panels/pmi'
import type { AnnotationLayout, PmiFeatureView, Ref, Units } from './protocol'
import { useStore } from './store'
import { formatLength } from './units'

const GROUPS: [string, (f: PmiFeatureView) => boolean][] = [
  ['Patterns', (f) => !!f.feature.pattern],
  ['Holes', (f) => f.feature.type === 'hole'],
  ['Slots', (f) => f.feature.type === 'slot'],
  ['Pockets', (f) => f.feature.type === 'pocket'],
  ['Bosses and cylinders', (f) => f.feature.type === 'boss' || f.feature.type === 'cylinder'],
  ['Widths and notches', (f) => f.feature.type === 'width' || f.feature.type === 'notch'],
  ['Chamfers and fillets', (f) => f.feature.type === 'chamfer' || f.feature.type === 'fillet'],
  ['Planes', (f) => f.feature.type === 'plane'],
  ['Other', () => true],
]

function summary(f: PmiFeatureView, u: Units): string {
  const s = f.sizes
  if (f.feature.pattern) return `${f.feature.members?.length ?? 0} instances`
  if (s['diameter'] !== undefined) return `⌀${formatLength(s['diameter'], u, false)}`
  if (s['width'] !== undefined) return formatLength(s['width'], u)
  if (s['radius'] !== undefined) return `R${formatLength(s['radius'], u, false)}`
  return ''
}

function annotationText(a: AnnotationLayout): string {
  if (a.rows?.length)
    return a.rows.map((r) => [r.symbol, r.tolerance, ...r.datums].join(' | ')).join(' / ')
  return a.text.join(' ') || a.kind
}

export function PmiTree() {
  const pmi = usePmi()
  const units = useStore((s) => s.snapshot!.units)
  const selected = useStore((s) => s.pmiSelection)
  const select = useStore((s) => s.selectPmi)
  const run = useStore((s) => s.run)
  const openPanel = useStore((s) => s.openPanel)
  const setHighlights = useStore((s) => s.setHighlights)
  const busy = useStore((s) => s.busy || !!s.panel)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const groups = useMemo(() => {
    const placed = new Set<number>()
    return GROUPS.map(([name, test]) => {
      const items = pmi.features.filter((f) => !placed.has(f.id) && test(f))
      for (const f of items) placed.add(f.id)
      return [name, items] as const
    }).filter(([, items]) => items.length > 0)
  }, [pmi])
  const byView = useMemo(() => {
    const out = new Map<string, AnnotationLayout[]>()
    for (const a of pmi.annotations) {
      const v =
        a.view === null ? 'Unassigned' : (pmi.views.find((x) => x.id === a.view)?.name ?? 'View')
      out.set(v, [...(out.get(v) ?? []), a])
    }
    return [...out]
  }, [pmi])
  // Highlight the selected feature's faces, or an annotation's targets.
  useEffect(() => {
    if (selected === null) return
    const f = pmi.features.find((x) => x.id === selected)
    const a = pmi.annotations.find((x) => x.id === selected)
    const targetFaces = (t: unknown): Ref[] => {
      const target = t as { type?: string; id?: number; reference?: Ref } | undefined
      if (target?.type === 'feature')
        return pmi.features.find((x) => x.id === target.id)?.feature.faces ?? []
      return target?.reference ? [target.reference] : []
    }
    const refs = f
      ? f.feature.faces
      : a
        ? (() => {
            const s = a.annotation as unknown as Record<string, unknown>
            if (s['type'] === 'size') return targetFaces({ type: 'feature', id: s['feature'] })
            return [...targetFaces(s['target']), ...targetFaces(s['from']), ...targetFaces(s['to'])]
          })()
        : []
    void setHighlights(refs)
  }, [selected, pmi, setHighlights])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null && !busy) {
        void run('pmi.delete', { ids: [selected] }).then(() => select(null))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, busy, run, select])
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !(o[k] ?? true) }))
  const isOpen = (k: string, initial = true) => open[k] ?? initial
  return (
    <div className="tree pmi-tree">
      <div className="tree-actions">
        <button disabled={busy} onClick={() => void run('pmi.recognize')}>
          Recognise features
        </button>
        <button disabled={busy} onClick={() => openPanel({ type: 'pmi_settings' })}>
          Settings
        </button>
      </div>
      {pmi.features.length === 0 && pmi.annotations.length === 0 && (
        <p className="hint">
          Recognise features to dimension and tolerance them, or add annotations from the
          Annotations tab.
        </p>
      )}
      {byView.length > 0 && (
        <div className="tree-item meta">Annotations ({pmi.annotations.length})</div>
      )}
      {byView.map(([view, list]) => (
        <div key={view}>
          <div className="tree-item folder" onClick={() => toggle(`v:${view}`)}>
            {isOpen(`v:${view}`) ? '▾' : '▸'} {view} ({list.length})
          </div>
          {isOpen(`v:${view}`) &&
            list.map((a) => (
              <div
                key={a.id}
                className={`tree-item nested${a.id === selected ? ' selected' : ''}${a.dangling ? ' alert' : ''}`}
                title={a.error ?? undefined}
                onClick={() => select(a.id)}
                onDoubleClick={() =>
                  openPanel({
                    type: 'annotation',
                    variant: a.annotation.type as AnnotationType,
                    pmi: a.id,
                  })
                }
              >
                <button
                  className="eye"
                  title={a.hidden ? 'Show' : 'Hide'}
                  onClick={(e) => {
                    e.stopPropagation()
                    void run('pmi.update_annotation', { id: a.id, hidden: !a.hidden })
                  }}
                >
                  {a.hidden ? '◌' : '◉'}
                </button>
                <span className="name">{annotationText(a)}</span>
              </div>
            ))}
        </div>
      ))}
      {groups.length > 0 && <div className="tree-item meta">Features ({pmi.features.length})</div>}
      {groups.map(([name, items]) => (
        <div key={name}>
          <div className="tree-item folder" onClick={() => toggle(name)}>
            {isOpen(name, name !== 'Planes' && name !== 'Other') ? '▾' : '▸'} {name} ({items.length}
            )
          </div>
          {isOpen(name, name !== 'Planes' && name !== 'Other') &&
            items.map((f) => (
              <div
                key={f.id}
                className={`tree-item nested${f.id === selected ? ' selected' : ''}${f.dangling ? ' alert' : ''}`}
                title={f.dangling ? 'Its faces no longer exist' : undefined}
                onClick={() => select(f.id)}
                onDoubleClick={() => openPanel({ type: 'annotation', variant: 'size' })}
              >
                <span className="name">
                  {f.name}
                  {f.feature.manual ? ' (manual)' : ''}
                </span>
                <span className="muted"> {summary(f, units)}</span>
              </div>
            ))}
        </div>
      ))}
    </div>
  )
}
