/**
 * 3D PDF templates: the page as it will print (laid out by the core with
 * the document's own BOM, properties and view names) and the template
 * editor, which places and sizes the regions on it. The editor covers the
 * window while it is open and keeps its own undo history; nothing reaches
 * the document.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Column, HAlign, Region, SheetSize, Template3d } from '../../../shared/tools.gen'
import { call } from '../core'
import { DASHES, drawPrim } from '../drawing/SheetCanvas'
import { paperSize, sheetSizeLabel } from '../drawing/types'
import { loadDraftingFont } from '../fonts'
import type { PagePreview } from '../protocol'

export type Rect = [number, number, number, number]
export type RegionType = Region['type']

/** What the page shows besides the template: the same fields `publish.pdf` takes. */
export interface PageContent {
  views?: number[]
  notes?: string[]
  title?: string
}

export const REGION_LABELS: Record<RegionType, string> = {
  model: '3D model',
  views: 'View buttons',
  bom: 'BOM',
  notes: 'Notes',
  properties: 'Properties',
  image: 'Image',
  text: 'Text',
  frame: 'Frame',
}

const REGION_COLORS: Record<RegionType, string> = {
  model: '#2563eb',
  views: '#7c3aed',
  bom: '#16a34a',
  notes: '#d97706',
  properties: '#0d9488',
  image: '#db2777',
  text: '#64748b',
  frame: '#64748b',
}

/** Default size of a region placed with a click, mm. */
const DEFAULT_SIZE: Record<RegionType, [number, number]> = {
  model: [140, 100],
  views: [60, 10],
  bom: [90, 40],
  notes: [90, 45],
  properties: [90, 40],
  image: [40, 25],
  text: [80, 12],
  frame: [60, 20],
}

const SIZES: SheetSize['type'][] = [
  'a4',
  'a3',
  'a2',
  'a1',
  'a0',
  'ansi_a',
  'ansi_b',
  'ansi_c',
  'ansi_d',
  'ansi_e',
  'custom',
]

export function paperOf(t: Template3d): [number, number] {
  return paperSize({ size: t.size, portrait: !!t.portrait })
}

/** The checks the core makes, so mistakes show while editing. */
export function templateProblem(t: Template3d): string | null {
  const [w, h] = paperOf(t)
  const regions = t.regions ?? []
  for (const [i, r] of regions.entries()) {
    const [x0, y0, x1, y1] = r.rect
    if (!(x1 > x0 && y1 > y0)) return `${REGION_LABELS[r.type]} (${i + 1}) has no area`
    if (x0 < -1e-6 || y0 < -1e-6 || x1 > w + 1e-6 || y1 > h + 1e-6)
      return `${REGION_LABELS[r.type]} (${i + 1}) runs off the page`
    if (r.type === 'text' && (r.height ?? 3.5) <= 0) return 'Text height must be positive'
  }
  const models = regions.filter((r) => r.type === 'model').length
  if (models === 0) return 'A 3D PDF template needs a 3D model region'
  if (models > 1) return 'A 3D PDF template has one 3D model region'
  return null
}

/** The PNG or JPEG type of base64 image data. */
export function imageUrl(data: string): string {
  if (data.startsWith('data:')) return data
  return `data:image/${data.startsWith('/9j/') ? 'jpeg' : 'png'};base64,${data}`
}

/** Lay out the page in the core, following edits; the last good layout stays on errors. */
export function usePagePreview(
  template: Template3d | null,
  content: PageContent,
): { preview: PagePreview | null; error: string | null } {
  const [preview, setPreview] = useState<PagePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A template can carry images of several MB as base64, so it is
  // serialised only when it changes, not on every render (a drag re-renders
  // per pointer move).
  const key = useMemo(() => JSON.stringify([template, content]), [template, content])
  const problem = useMemo(() => (template ? templateProblem(template) : null), [template])
  useEffect(() => {
    if (!template || problem) return
    let live = true
    const timer = setTimeout(() => {
      call<PagePreview>('publish.preview', { template_data: template, ...content })
        .then((p) => {
          if (!live) return
          setPreview(p)
          setError(null)
        })
        .catch((e: Error) => live && setError(e.message))
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // `key` covers the template and content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { preview, error: problem ?? error }
}

/**
 * The page at `zoom` pixels per mm: the core's layout drawn on a canvas,
 * the poster in the model area and the template's images, with `children`
 * drawn over it in page pixels (y down).
 */
export function PageCanvas(props: {
  template: Template3d
  preview: PagePreview | null
  zoom: number
  poster: string | null
  children?: ReactNode
  onPointerDown?: (e: React.PointerEvent<SVGSVGElement>) => void
  onPointerMove?: (e: React.PointerEvent<SVGSVGElement>) => void
  onPointerUp?: (e: React.PointerEvent<SVGSVGElement>) => void
  svgRef?: React.Ref<SVGSVGElement>
  className?: string
}) {
  const {
    template,
    preview,
    zoom,
    poster,
    children,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    svgRef,
    className,
  } = props
  const [pw, ph] = paperOf(template)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [fontReady, setFontReady] = useState(false)
  useEffect(() => {
    void loadDraftingFont().then(() => setFontReady(true))
  }, [])
  const w = pw * zoom
  const h = ph * zoom
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(w * dpr)
    el.height = Math.round(h * dpr)
    const ctx = el.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    // Transparent: the page's white and the poster show through.
    ctx.clearRect(0, 0, w, h)
    // A layout for another paper size would be drawn misplaced.
    if (!preview || Math.abs(preview.width - pw) > 1e-6 || Math.abs(preview.height - ph) > 1e-6)
      return
    const toPx = (p: [number, number]): [number, number] => [p[0] * zoom, (ph - p[1]) * zoom]
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const item of preview.items) {
      const c = item.pen.color
      const color = `rgb(${c[0]},${c[1]},${c[2]})`
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.lineWidth = Math.max(item.pen.weight * zoom, 0.5)
      const k = (item.pen.weight / 0.25) * zoom
      ctx.setLineDash((DASHES[item.pen.style] ?? []).map((d) => d * Math.max(k, 0.5)))
      drawPrim(ctx, item.prim, toPx, zoom)
    }
    ctx.setLineDash([])
  }, [preview, zoom, w, h, pw, ph, fontReady])
  const regions = template.regions ?? []
  const box = (r: Rect) => ({
    x: r[0] * zoom,
    y: (ph - r[3]) * zoom,
    width: Math.max(0, (r[2] - r[0]) * zoom),
    height: Math.max(0, (r[3] - r[1]) * zoom),
  })
  const place = (b: ReturnType<typeof box>) => ({
    left: b.x,
    top: b.y,
    width: b.width,
    height: b.height,
  })
  const images = regions.filter((r) => r.type === 'image')
  const model = regions.find((r) => r.type === 'model')
  return (
    <div
      className={`page-canvas ${className ?? ''}`}
      style={{ width: w, height: h }}
      data-laid-out={preview ? 'true' : 'false'}
    >
      {model && poster && (
        // Under the layout, so view buttons and text over the model stay readable.
        <img
          className="page-poster"
          src={`data:image/png;base64,${poster}`}
          alt=""
          style={place(box(model.rect))}
        />
      )}
      <canvas ref={canvas} style={{ width: w, height: h }} />
      <svg
        ref={svgRef}
        width={w}
        height={h}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        {images.map((r, i) => (
          <image
            key={i}
            href={imageUrl(r.data)}
            {...box(preview?.images[i] ?? r.rect)}
            preserveAspectRatio="xMidYMid meet"
          />
        ))}
        {children}
      </svg>
    </div>
  )
}

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
type Drag =
  | { mode: 'move' | Handle; index: number; start: [number, number]; rect: Rect }
  | { mode: 'create'; type: RegionType; start: [number, number]; now: [number, number] }

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const MIN = 4

function snap(v: number, step: number): number {
  return Math.round(v / step) * step
}

function clampRect(r: Rect, w: number, h: number): Rect {
  const dx = Math.max(0, -r[0]) - Math.max(0, r[2] - w)
  const dy = Math.max(0, -r[1]) - Math.max(0, r[3] - h)
  return [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]
}

function newRegion(type: RegionType, rect: Rect, data?: string): Region {
  switch (type) {
    case 'model':
      return { type, rect, border: true }
    case 'bom':
    case 'properties':
    case 'views':
    case 'frame':
      return { type, rect }
    case 'notes':
      return { type, rect, title: 'NOTES' } as Region
    case 'image':
      return { type, rect, data: data ?? '' }
    case 'text':
      return { type, rect, text: '$TITLE', height: 3.5, align: 'left', border: true }
  }
}

const FIELDS: { label: string; text: string }[] = [
  { label: 'Title', text: '$TITLE' },
  { label: 'File name', text: '$FILENAME' },
  { label: 'Date', text: '$DATE' },
  { label: 'Material', text: '$MATERIAL' },
  { label: 'Mass', text: '$MASS' },
  { label: 'Part number', text: '$PRP:"PartNo"' },
  { label: 'Description', text: '$PRP:"Description"' },
]

const BOM_COLUMNS: { type: Exclude<Column['type'], 'property'>; label: string }[] = [
  { type: 'item', label: 'Item' },
  { type: 'part_number', label: 'Part number' },
  { type: 'description', label: 'Description' },
  { type: 'quantity', label: 'Quantity' },
  { type: 'material', label: 'Material' },
  { type: 'mass', label: 'Mass' },
]
const DEFAULT_COLUMNS: Column[] = [
  { type: 'item' },
  { type: 'part_number' },
  { type: 'description' },
  { type: 'quantity' },
]

/** Scale region rectangles from one paper to another, keeping the layout. */
function rescale(t: Template3d, to: Template3d): Template3d {
  const [w0, h0] = paperOf(t)
  const [w1, h1] = paperOf(to)
  if (Math.abs(w0 - w1) < 1e-9 && Math.abs(h0 - h1) < 1e-9) return to
  const kx = w1 / w0
  const ky = h1 / h0
  return {
    ...to,
    regions: (to.regions ?? []).map((r) => ({
      ...r,
      rect: [r.rect[0] * kx, r.rect[1] * ky, r.rect[2] * kx, r.rect[3] * ky].map(
        (v) => Math.round(v * 10) / 10,
      ) as Rect,
    })),
  }
}

function MmInput(props: { label: string; value: number; onChange: (v: number) => void }) {
  const shown = String(Math.round(props.value * 10) / 10)
  // What the user is typing; the value shows again once it is committed.
  const [typing, setTyping] = useState<string | null>(null)
  const text = typing ?? shown
  const commit = () => {
    const v = Number(text)
    setTyping(null)
    if (text.trim() !== '' && Number.isFinite(v)) props.onChange(v)
  }
  return (
    <label className="tpl-mm">
      <span>{props.label}</span>
      <input
        value={text}
        onChange={(e) => setTyping(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  )
}

function RegionProperties(props: {
  region: Region
  views: string[]
  onChange: (r: Region) => void
  onDelete: () => void
}) {
  const r = props.region
  const set = (patch: Partial<Region>) => props.onChange({ ...r, ...patch } as Region)
  const [x0, y0, x1, y1] = r.rect
  const text = useRef<HTMLTextAreaElement>(null)
  const insert = (field: string) => {
    if (r.type !== 'text') return
    const el = text.current
    const at = el?.selectionStart ?? r.text.length
    const end = el?.selectionEnd ?? at
    set({ text: r.text.slice(0, at) + field + r.text.slice(end) })
  }
  const columns = r.type === 'bom' ? (r.columns?.length ? r.columns : DEFAULT_COLUMNS) : []
  const [property, setProperty] = useState('')
  return (
    <div className="tpl-props">
      <div className="tpl-props-head">
        <span className="tpl-swatch" style={{ background: REGION_COLORS[r.type] }} />
        {REGION_LABELS[r.type]}
        <button className="link danger" onClick={props.onDelete} title="Delete (Del)">
          Delete
        </button>
      </div>
      <div className="tpl-grid">
        <MmInput label="X" value={x0} onChange={(v) => set({ rect: [v, y0, v + x1 - x0, y1] })} />
        <MmInput label="Y" value={y0} onChange={(v) => set({ rect: [x0, v, x1, v + y1 - y0] })} />
        <MmInput
          label="Width"
          value={x1 - x0}
          onChange={(v) => v >= MIN && set({ rect: [x0, y0, x0 + v, y1] })}
        />
        <MmInput
          label="Height"
          value={y1 - y0}
          onChange={(v) => v >= MIN && set({ rect: [x0, y0, x1, y0 + v] })}
        />
      </div>
      {r.type === 'model' && (
        <>
          <label className="field">
            <span>Opens in</span>
            <select value={r.view ?? ''} onChange={(e) => set({ view: e.target.value || null })}>
              <option value="">The first view</option>
              {props.views.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
              {r.view && !props.views.includes(r.view) && <option value={r.view}>{r.view}</option>}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={r.border ?? true}
              onChange={(e) => set({ border: e.target.checked })}
            />
            <span>Border</span>
          </label>
        </>
      )}
      {r.type === 'views' && (
        <p className="hint">
          One button per published 3D view: a row when the region is wide, a column when it is tall.
        </p>
      )}
      {r.type === 'bom' && (
        <>
          <span className="tpl-label">Columns, in order</span>
          {BOM_COLUMNS.map((c) => {
            const on = columns.some((x) => x.type === c.type)
            return (
              <label key={c.type} className="check">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    set({
                      columns: on
                        ? columns.filter((x) => x.type !== c.type)
                        : [...columns, { type: c.type }],
                    })
                  }
                />
                <span>{c.label}</span>
              </label>
            )
          })}
          {columns
            .filter((c): c is Column & { type: 'property' } => c.type === 'property')
            .map((c) => (
              <label key={c.name} className="check">
                <input
                  type="checkbox"
                  checked
                  onChange={() =>
                    set({
                      columns: columns.filter((x) => !(x.type === 'property' && x.name === c.name)),
                    })
                  }
                />
                <span>Property “{c.name}”</span>
              </label>
            ))}
          <div className="row">
            <input
              placeholder="Property column"
              value={property}
              onChange={(e) => setProperty(e.target.value)}
            />
            <button
              disabled={!property.trim()}
              onClick={() => {
                set({ columns: [...columns, { type: 'property', name: property.trim() }] })
                setProperty('')
              }}
            >
              Add
            </button>
          </div>
        </>
      )}
      {r.type === 'notes' && (
        <label className="field">
          <span>Title</span>
          <input
            value={(r as { title?: string }).title ?? 'NOTES'}
            onChange={(e) => set({ title: e.target.value } as Partial<Region>)}
          />
        </label>
      )}
      {r.type === 'properties' && (
        <label className="field">
          <span>Properties</span>
          <input
            placeholder="All"
            value={(r.names ?? []).join(', ')}
            onChange={(e) =>
              set({
                names: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
      )}
      {r.type === 'image' && (
        <button
          onClick={() =>
            void pickImage().then((img) => {
              if (img) set({ data: img.data })
            })
          }
        >
          Replace image…
        </button>
      )}
      {r.type === 'text' && (
        <>
          <textarea
            ref={text}
            className="note-text"
            rows={3}
            value={r.text}
            onChange={(e) => set({ text: e.target.value })}
          />
          <label className="field">
            <span>Insert field</span>
            <select
              value=""
              onChange={(e) => {
                const v = e.target.value
                if (v === 'property') {
                  const name = prompt('Custom property name')
                  if (name?.trim()) insert(`$PRP:"${name.trim()}"`)
                } else if (v) insert(v)
              }}
            >
              <option value="">Choose…</option>
              {FIELDS.map((f) => (
                <option key={f.text} value={f.text}>
                  {f.label}
                </option>
              ))}
              <option value="property">Custom property…</option>
            </select>
          </label>
          <div className="tpl-grid">
            <MmInput
              label="Text height"
              value={r.height ?? 3.5}
              onChange={(v) => v > 0 && set({ height: v })}
            />
            <label className="tpl-mm">
              <span>Align</span>
              <select
                value={r.align ?? 'left'}
                onChange={(e) => set({ align: e.target.value as HAlign })}
              >
                <option value="left">Left</option>
                <option value="center">Centre</option>
                <option value="right">Right</option>
              </select>
            </label>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={r.border ?? false}
              onChange={(e) => set({ border: e.target.checked })}
            />
            <span>Border</span>
          </label>
          <p className="hint">Text shrinks to fit its region. Fields fill in when publishing.</p>
        </>
      )}
    </div>
  )
}

async function pickImage(): Promise<{ data: string; width: number; height: number } | null> {
  const path = await window.openforge.openDialog('image')
  if (!path) return null
  try {
    return await call<{ data: string; width: number; height: number }>('publish.image.read', {
      path,
    })
  } catch (e) {
    alert((e as Error).message)
    return null
  }
}

interface History {
  past: Template3d[]
  present: Template3d
  future: Template3d[]
}

/**
 * The template editor. `onUse` (from the publish panel) hands the edited
 * template back for publishing; the ribbon's editor only saves.
 */
export function TemplateEditor(props: {
  initial: Template3d
  path: string | null
  builtins: { name: string; template: Template3d }[]
  content: PageContent
  /** Names of the views the page will show, for the model's opening view. */
  viewNames: string[]
  poster: string | null
  onUse?: (t: Template3d, path: string | null) => void
  onClose: () => void
}) {
  const [history, setHistory] = useState<History>({
    past: [],
    present: props.initial,
    future: [],
  })
  const [draft, setDraft] = useState<Template3d | null>(null)
  const [path, setPath] = useState(props.path)
  const [saved, setSaved] = useState<Template3d | null>(props.path ? props.initial : null)
  const [selected, setSelected] = useState<number | null>(null)
  const [adding, setAdding] = useState<RegionType | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const drag = useRef<Drag | null>(null)
  const [creating, setCreating] = useState<Rect | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const t = draft ?? history.present
  const [pw, ph] = paperOf(t)
  const regions = useMemo(() => t.regions ?? [], [t])
  const { preview, error } = usePagePreview(history.present, props.content)
  const dirty = useMemo(
    () => saved === null || JSON.stringify(saved) !== JSON.stringify(history.present),
    [saved, history.present],
  )

  const commit = useCallback((next: Template3d) => {
    setDraft(null)
    setHistory((h) =>
      JSON.stringify(h.present) === JSON.stringify(next)
        ? h
        : { past: [...h.past.slice(-99), h.present], present: next, future: [] },
    )
  }, [])
  const undo = useCallback(() => {
    setDraft(null)
    setHistory((h) =>
      h.past.length
        ? { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future] }
        : h,
    )
  }, [])
  const redo = useCallback(() => {
    setDraft(null)
    setHistory((h) =>
      h.future.length
        ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) }
        : h,
    )
  }, [])
  const setRegion = (i: number, r: Region) =>
    commit({ ...t, regions: regions.map((x, j) => (j === i ? r : x)) })
  const remove = (i: number) => {
    commit({ ...t, regions: regions.filter((_, j) => j !== i) })
    setSelected(null)
  }

  // Fit the page to the editing area.
  useEffect(() => {
    const el = area.current
    if (!el) return
    const fit = () => {
      const pad = 40
      setZoom(Math.max(0.2, Math.min((el.clientWidth - pad) / pw, (el.clientHeight - pad) / ph)))
    }
    fit()
    const o = new ResizeObserver(fit)
    o.observe(el)
    return () => o.disconnect()
  }, [pw, ph])

  const close = useCallback(() => {
    if (dirty && !props.onUse && !confirm('Close the template editor without saving?')) return
    props.onClose()
  }, [dirty, props])

  // Keys go to the editor only, so the app's shortcuts (and the panel's
  // Enter and Escape) stay out of it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      const el = e.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if (e.key === 'Escape') {
        if (adding) setAdding(null)
        else if (selected !== null) setSelected(null)
        else close()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
        e.preventDefault()
        remove(selected)
      } else if (selected !== null && e.key.startsWith('Arrow')) {
        e.preventDefault()
        const step = e.shiftKey ? 5 : 1
        const [dx, dy] =
          e.key === 'ArrowLeft'
            ? [-step, 0]
            : e.key === 'ArrowRight'
              ? [step, 0]
              : e.key === 'ArrowUp'
                ? [0, step]
                : [0, -step]
        const r = regions[selected]!
        const rect = clampRect(
          [r.rect[0] + dx, r.rect[1] + dy, r.rect[2] + dx, r.rect[3] + dy],
          pw,
          ph,
        )
        setRegion(selected, { ...r, rect })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const toMm = (e: React.PointerEvent): [number, number] => {
    const b = svg.current!.getBoundingClientRect()
    return [(e.clientX - b.left) / zoom, ph - (e.clientY - b.top) / zoom]
  }
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const target = e.target as SVGElement
    const index = target.dataset['region']
    const handle = target.dataset['handle'] as Handle | undefined
    const at = toMm(e)
    svg.current!.setPointerCapture(e.pointerId)
    if (adding) {
      drag.current = { mode: 'create', type: adding, start: at, now: at }
      return
    }
    if (index === undefined) {
      setSelected(null)
      return
    }
    const i = Number(index)
    setSelected(i)
    drag.current = { mode: handle ?? 'move', index: i, start: at, rect: regions[i]!.rect }
  }
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const step = e.shiftKey ? 5 : e.altKey ? 0.1 : 1
    const at = toMm(e)
    if (d.mode === 'create') {
      d.now = at
      const a: [number, number] = [snap(d.start[0], step), snap(d.start[1], step)]
      const b: [number, number] = [snap(at[0], step), snap(at[1], step)]
      setCreating([
        Math.max(0, Math.min(a[0], b[0])),
        Math.max(0, Math.min(a[1], b[1])),
        Math.min(pw, Math.max(a[0], b[0])),
        Math.min(ph, Math.max(a[1], b[1])),
      ])
      return
    }
    const dx = snap(at[0] - d.start[0], step)
    const dy = snap(at[1] - d.start[1], step)
    let [x0, y0, x1, y1] = d.rect
    if (d.mode === 'move') {
      ;[x0, y0, x1, y1] = clampRect([x0 + dx, y0 + dy, x1 + dx, y1 + dy], pw, ph)
    } else {
      if (d.mode.includes('w')) x0 = Math.max(0, Math.min(x1 - MIN, snap(x0 + dx, step)))
      if (d.mode.includes('e')) x1 = Math.min(pw, Math.max(x0 + MIN, snap(x1 + dx, step)))
      if (d.mode.includes('s')) y0 = Math.max(0, Math.min(y1 - MIN, snap(y0 + dy, step)))
      if (d.mode.includes('n')) y1 = Math.min(ph, Math.max(y0 + MIN, snap(y1 + dy, step)))
    }
    const r = regions[d.index]!
    setDraft({
      ...history.present,
      regions: (history.present.regions ?? []).map((x, j) =>
        j === d.index ? { ...r, rect: [x0, y0, x1, y1] } : x,
      ),
    })
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'create') {
      let rect = creating
      if (!rect || rect[2] - rect[0] < MIN || rect[3] - rect[1] < MIN) {
        // A click: the default size, centred where it was.
        const [w, h] = DEFAULT_SIZE[d.type]
        rect = clampRect(
          [
            snap(d.start[0] - w / 2, 1),
            snap(d.start[1] - h / 2, 1),
            snap(d.start[0] - w / 2, 1) + w,
            snap(d.start[1] - h / 2, 1) + h,
          ],
          pw,
          ph,
        )
      }
      setCreating(null)
      setAdding(null)
      commit({ ...t, regions: [...regions, newRegion(d.type, rect)] })
      setSelected(regions.length)
      return
    }
    if (draft) commit(draft)
  }

  const addImage = async () => {
    const img = await pickImage()
    if (!img) return
    const h = Math.min(30, ph / 3)
    const w = Math.min(h * (img.width / Math.max(1, img.height)), pw / 2)
    const rect = clampRect([pw / 2 - w / 2, ph / 2 - h / 2, pw / 2 + w / 2, ph / 2 + h / 2], pw, ph)
    commit({ ...t, regions: [...regions, newRegion('image', rect, img.data)] })
    setSelected(regions.length)
  }

  const save = async (as: boolean) => {
    const problem = templateProblem(history.present)
    if (problem) {
      setMessage(problem)
      return
    }
    let file = path
    if (as || !file) {
      file = await window.openforge.saveDialog(
        'pdf_template',
        `${history.present.name || 'Template'}.oft3d`,
      )
      if (!file) return
    }
    try {
      await call('publish.template.save', { path: file, template: history.present })
      setPath(file)
      setSaved(history.present)
      setMessage(`Saved ${file.split(/[\\/]/).pop()}`)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }
  const open = async () => {
    const file = await window.openforge.openDialog('pdf_template')
    if (!file) return
    try {
      const r = await call<{ template: Template3d }>('publish.template.read', { path: file })
      commit(r.template)
      setPath(file)
      setSaved(r.template)
      setSelected(null)
      setMessage(null)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const sel = selected !== null ? regions[selected] : undefined
  const px = (r: Rect) => ({
    x: r[0] * zoom,
    y: (ph - r[3]) * zoom,
    width: (r[2] - r[0]) * zoom,
    height: (r[3] - r[1]) * zoom,
  })
  const handleAt = (r: Rect, h: Handle): [number, number] => {
    const b = px(r)
    const x = h.includes('w') ? b.x : h.includes('e') ? b.x + b.width : b.x + b.width / 2
    const y = h.includes('n') ? b.y : h.includes('s') ? b.y + b.height : b.y + b.height / 2
    return [x, y]
  }
  const hasModel = regions.some((r) => r.type === 'model')
  const problem = templateProblem(t) ?? error

  return createPortal(
    <div className="tpl-editor" role="dialog" aria-label="3D PDF template editor">
      <header className="tpl-bar">
        <strong>3D PDF Template</strong>
        <input
          className="tpl-name"
          value={history.present.name}
          onChange={(e) => commit({ ...history.present, name: e.target.value })}
          title="Template name"
        />
        <span className="muted">{path ? path.split(/[\\/]/).pop() : 'Not saved'}</span>
        <span className="tpl-spacer" />
        <select
          value=""
          onChange={(e) => {
            const b = props.builtins.find((x) => x.name === e.target.value)
            if (b) {
              commit({ ...b.template, name: history.present.name })
              setSelected(null)
            }
          }}
          title="Start again from a built-in layout"
        >
          <option value="">Start from…</option>
          {props.builtins.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
        <button onClick={() => void open()}>Open…</button>
        <button onClick={() => void save(false)} disabled={!dirty && !!path}>
          Save
        </button>
        <button onClick={() => void save(true)}>Save As…</button>
        <button onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)">
          ↶
        </button>
        <button onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Shift+Z)">
          ↷
        </button>
        {props.onUse && (
          <button
            className="primary"
            disabled={!!templateProblem(history.present)}
            onClick={() => props.onUse!(history.present, dirty ? null : path)}
          >
            Use for publishing
          </button>
        )}
        <button onClick={close} title="Close (Esc)">
          ✕
        </button>
      </header>
      <div className="tpl-body">
        <aside className="tpl-side">
          <div className="tpl-section">Add a region</div>
          {(['model', 'views', 'bom', 'notes', 'properties', 'text', 'frame'] as const).map(
            (type) => (
              <button
                key={type}
                className={`tpl-add ${adding === type ? 'active' : ''}`}
                disabled={type === 'model' && hasModel}
                title={
                  type === 'model' && hasModel
                    ? 'A template has one 3D model region'
                    : 'Drag on the page to place it, or click for the default size'
                }
                onClick={() => setAdding(adding === type ? null : type)}
              >
                <span className="tpl-swatch" style={{ background: REGION_COLORS[type] }} />
                {REGION_LABELS[type]}
              </button>
            ),
          )}
          <button className="tpl-add" onClick={() => void addImage()}>
            <span className="tpl-swatch" style={{ background: REGION_COLORS.image }} />
            Image…
          </button>
          {adding && <p className="hint">Drag on the page to place it. Esc cancels.</p>}
          <div className="tpl-section">Page</div>
          <label className="field">
            <span>Size</span>
            <select
              value={history.present.size.type}
              onChange={(e) => {
                const type = e.target.value as SheetSize['type']
                const [w, h] = paperOf(history.present)
                const size: SheetSize =
                  type === 'custom' ? { type, width: w, height: h } : ({ type } as SheetSize)
                commit(rescale(history.present, { ...history.present, size }))
              }}
            >
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s === 'custom' ? 'Custom' : sheetSizeLabel({ type: s } as SheetSize)}
                </option>
              ))}
            </select>
          </label>
          {history.present.size.type === 'custom' ? (
            <div className="tpl-grid">
              <MmInput
                label="Width"
                value={pw}
                onChange={(v) =>
                  v >= 50 &&
                  commit(
                    rescale(history.present, {
                      ...history.present,
                      size: { type: 'custom', width: v, height: ph },
                    }),
                  )
                }
              />
              <MmInput
                label="Height"
                value={ph}
                onChange={(v) =>
                  v >= 50 &&
                  commit(
                    rescale(history.present, {
                      ...history.present,
                      size: { type: 'custom', width: pw, height: v },
                    }),
                  )
                }
              />
            </div>
          ) : (
            <label className="field">
              <span>Orientation</span>
              <select
                value={history.present.portrait ? 'portrait' : 'landscape'}
                onChange={(e) =>
                  commit(
                    rescale(history.present, {
                      ...history.present,
                      portrait: e.target.value === 'portrait',
                    }),
                  )
                }
              >
                <option value="landscape">Landscape</option>
                <option value="portrait">Portrait</option>
              </select>
            </label>
          )}
          <p className="hint">
            {Math.round(pw)} × {Math.round(ph)} mm. Changing the paper scales the layout.
          </p>
          <div className="tpl-section">Regions</div>
          <div className="tpl-list">
            {regions.map((r, i) => (
              <div
                key={i}
                className={`tpl-list-item ${i === selected ? 'selected' : ''}`}
                onClick={() => setSelected(i)}
              >
                <span className="tpl-swatch" style={{ background: REGION_COLORS[r.type] }} />
                <span className="name">
                  {r.type === 'text' ? r.text.split('\n')[0] || 'Text' : REGION_LABELS[r.type]}
                </span>
                <button
                  className="link"
                  title="Delete"
                  onClick={(e) => (e.stopPropagation(), remove(i))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </aside>
        <main className={`tpl-area ${adding ? 'adding' : ''}`} ref={area}>
          <PageCanvas
            template={t}
            preview={preview}
            zoom={zoom}
            poster={props.poster}
            svgRef={svg}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          >
            {regions.map((r, i) => {
              const b = px(r.rect)
              const color = REGION_COLORS[r.type]
              return (
                <g key={i} className="tpl-region">
                  <rect
                    {...b}
                    data-region={i}
                    fill={color}
                    fillOpacity={i === selected ? 0.14 : 0.06}
                    stroke={color}
                    strokeWidth={i === selected ? 2 : 1}
                    strokeDasharray={i === selected ? undefined : '4 3'}
                  />
                  {b.height > 14 && b.width > 30 && (
                    // Bottom right, where the BOM, notes and text leave room.
                    <text
                      x={b.x + b.width - 4}
                      y={b.y + b.height - 4}
                      fill={color}
                      textAnchor="end"
                      className="tpl-region-label"
                    >
                      {REGION_LABELS[r.type]}
                    </text>
                  )}
                </g>
              )
            })}
            {sel &&
              HANDLES.map((h) => {
                const [x, y] = handleAt(sel.rect, h)
                return (
                  <rect
                    key={h}
                    data-region={selected!}
                    data-handle={h}
                    className={`tpl-handle tpl-handle-${h}`}
                    x={x - 4}
                    y={y - 4}
                    width={8}
                    height={8}
                  />
                )
              })}
            {creating && (
              <rect
                {...px(creating)}
                fill={REGION_COLORS[adding ?? 'frame']}
                fillOpacity={0.12}
                stroke={REGION_COLORS[adding ?? 'frame']}
                strokeDasharray="4 3"
              />
            )}
          </PageCanvas>
        </main>
        <aside className="tpl-side right">
          {sel ? (
            <RegionProperties
              region={sel}
              views={props.viewNames}
              onChange={(r) => setRegion(selected!, r)}
              onDelete={() => remove(selected!)}
            />
          ) : (
            <p className="hint">
              Select a region to change it, or drag one to move it. Drag its handles to resize; hold
              Shift to snap to 5 mm, Alt for 0.1 mm. Arrow keys nudge the selected region.
            </p>
          )}
        </aside>
      </div>
      <footer className={`tpl-status ${problem ? 'error' : ''}`}>
        {problem ?? message ?? 'The page shows this document’s BOM, properties and views.'}
      </footer>
    </div>,
    document.body,
  )
}
