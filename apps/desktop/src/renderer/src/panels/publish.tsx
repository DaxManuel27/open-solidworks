/**
 * Publish to 3D PDF: choose a template (built-in, from a file, or edited in
 * the template editor), the 3D views and their order, notes and a title,
 * and whether to attach the model as STEP. The page previews as it will
 * print. Publishing shows its progress here and can be cancelled.
 */
import { useEffect, useMemo, useState } from 'react'
import type { CameraPose, Template3d } from '../../../shared/tools.gen'
import { call, CallFailed } from '../core'
import type { View3dData } from '../protocol'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { Check, PanelShell, Section } from './fields'
import {
  type PageContent,
  PageCanvas,
  TemplateEditor,
  paperOf,
  usePagePreview,
} from './pdf-template'

const EMPTY_VIEWS: View3dData[] = []

interface Builtin {
  name: string
  template: Template3d
}

interface PublishResult {
  path: string
  views: string[]
  annotations: number
  attachments: string[]
  skipped: string[]
}

function useClose() {
  const close = useStore((s) => s.closePanel)
  return () => void close()
}

function useViews(): View3dData[] {
  return useStore(
    (s) =>
      ((s.assembly ? s.assembly.display : s.snapshot?.display)?.views3d as
        View3dData[] | undefined) ?? EMPTY_VIEWS,
  )
}

function useBuiltins(): Builtin[] {
  const [builtins, setBuiltins] = useState<Builtin[]>([])
  useEffect(() => {
    void call<{ templates: Builtin[] }>('publish.templates').then((r) => setBuiltins(r.templates))
  }, [])
  return builtins
}

function fileStem(path: string | null | undefined, fallback: string): string {
  return (
    path
      ?.split(/[\\/]/)
      .pop()
      ?.replace(/\.[^.]+$/, '') ?? fallback
  )
}

/** The isometric camera the core uses when a document has no 3D views. */
function isometricPose(
  bbox: { min: number[]; max: number[] } | null | undefined,
): CameraPose | null {
  if (!bbox) return null
  const c = bbox.min.map((v, i) => (v + bbox.max[i]!) / 2) as [number, number, number]
  const r = Math.max(1, Math.hypot(...bbox.max.map((v, i) => v - bbox.min[i]!)) / 2)
  const d = (r * 4) / Math.sqrt(3)
  return {
    position: [c[0] + d, c[1] + d, c[2] + d],
    target: c,
    up: [0, 1, 0],
    height: r * 2.4,
  }
}

/** A picture of the opening view from the viewport, fitted to the model region. */
function poster(
  template: Template3d | undefined,
  views: View3dData[],
  bbox: { min: number[]; max: number[] } | null | undefined,
): string | null {
  const e = activeEngine()
  const model = template?.regions?.find((r) => r.type === 'model')
  if (!e || !model) return null
  const opening = model.type === 'model' && model.view ? model.view : null
  const view = views.find((v) => v.name === opening) ?? views[0]
  const pose = view?.pose ?? isometricPose(bbox)
  if (!pose) return null
  const [x0, y0, x1, y1] = model.rect
  const aspect = (x1 - x0) / Math.max(1, y1 - y0)
  const width = 1400
  return e.posterAt(pose, width, Math.max(16, Math.round(width / aspect)))
}

/** The page at the panel's width. */
function PagePreviewBox(props: {
  template: Template3d | undefined
  content: PageContent
  poster: string | null
}) {
  const { preview, error } = usePagePreview(props.template ?? null, props.content)
  if (!props.template) return null
  const [w] = paperOf(props.template)
  return (
    <div className="publish-preview">
      <PageCanvas
        template={props.template}
        preview={preview}
        zoom={260 / w}
        poster={props.poster}
      />
      {error && <div className="panel-error inline">{error}</div>}
    </div>
  )
}

export function Publish3dPdfPanel() {
  const close = useClose()
  const toast = useStore((s) => s.toast)
  const docPath = useStore((s) => s.snapshot?.path ?? null)
  const isAssembly = useStore((s) => !!s.assembly)
  const bbox = useStore((s) => s.scene?.bbox ?? null)
  const views = useViews()
  const builtins = useBuiltins()
  /** A built-in's name, or null for the custom template. */
  const [builtin, setBuiltin] = useState<string | null>('Model and BOM')
  const [custom, setCustom] = useState<{ template: Template3d; path: string | null } | null>(null)
  const [chosen, setChosen] = useState<number[] | null>(null)
  const [notes, setNotes] = useState('')
  const [title, setTitle] = useState('')
  const [attach, setAttach] = useState(true)
  const [editing, setEditing] = useState(false)
  const [progress, setProgress] = useState<{ fraction: number; message: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const template =
    builtin === null ? custom?.template : builtins.find((b) => b.name === builtin)?.template
  // Views marked for publishing until the user picks.
  const ids = useMemo(
    () =>
      chosen?.filter((id) => views.some((v) => v.id === id)) ??
      views.filter((v) => v.publish).map((v) => v.id),
    [chosen, views],
  )
  const ordered = useMemo(() => views.filter((v) => ids.includes(v.id)), [views, ids])
  const content = useMemo<PageContent>(
    () => ({
      views: views.length ? ordered.map((v) => v.id) : undefined,
      notes: notes
        .split('\n')
        .map((n) => n.trim())
        .filter(Boolean),
      title: title.trim() || undefined,
    }),
    [views.length, ordered, notes, title],
  )
  const [picture, setPicture] = useState<string | null>(null)
  const openingKey = JSON.stringify([
    template?.regions?.find((r) => r.type === 'model'),
    ordered[0]?.id,
  ])
  useEffect(() => {
    // After the panel has painted, so opening it never waits on a render.
    const frame = requestAnimationFrame(() => setPicture(poster(template, ordered, bbox)))
    return () => cancelAnimationFrame(frame)
    // Re-render the poster only when the opening view or model area changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openingKey])

  const toggle = (id: number) =>
    setChosen(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
  const publishing = progress !== null
  const noViews = views.length > 0 && ordered.length === 0

  const go = async () => {
    if (!template) return
    const name = fileStem(docPath, isAssembly ? 'Assembly1' : 'Part1')
    const file = await window.openforge.saveDialog('pdf3d', `${name}.pdf`)
    if (!file) return
    setError(null)
    setProgress({ fraction: 0, message: 'Starting' })
    const off = window.openforge.onProgress((p) => {
      if (p.method !== 'publish.pdf') return
      if (p.fraction !== null) setProgress({ fraction: p.fraction, message: p.message })
    })
    try {
      const r = await call<PublishResult>('publish.pdf', {
        path: file,
        ...(builtin !== null ? { template: builtin } : { template_data: template }),
        ...content,
        attach_step: attach,
        poster: poster(template, ordered, bbox) ?? undefined,
      })
      const skipped = r.skipped.length ? ` Not included: ${r.skipped.join('; ')}.` : ''
      toast(
        `Published ${file.split(/[\\/]/).pop()} with ${r.views.length} view(s) and ` +
          `${r.annotations} annotation(s).${skipped}`,
        'info',
      )
      close()
    } catch (e) {
      if (e instanceof CallFailed && e.cancelled) toast('Publishing cancelled', 'info')
      else setError((e as Error).message)
    } finally {
      off()
      setProgress(null)
    }
  }

  const options = [
    ...builtins.map((b) => ({ value: b.name, label: b.name })),
    ...(custom
      ? [
          {
            value: '',
            label: custom.path
              ? fileStem(custom.path, 'Custom')
              : `${custom.template.name} (edited)`,
          },
        ]
      : []),
  ]
  const browse = async () => {
    const path = await window.openforge.openDialog('pdf_template')
    if (!path) return
    try {
      const r = await call<{ template: Template3d }>('publish.template.read', { path })
      setCustom({ template: r.template, path })
      setBuiltin(null)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const viewNames = views.length ? ordered.map((v) => v.name) : ['Isometric', 'Front', 'Top']

  return (
    <PanelShell
      title="Publish to 3D PDF"
      onOk={() => void go()}
      onCancel={() => {
        if (publishing) window.openforge.cancelCore()
        close()
      }}
      okDisabled={!template || publishing || noViews}
      error={error}
    >
      <Section title="Template">
        <label className="field">
          <span>Template</span>
          <select
            value={builtin ?? ''}
            disabled={publishing}
            onChange={(e) => setBuiltin(e.target.value || null)}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <button disabled={publishing} onClick={() => void browse()}>
            Open…
          </button>
          <button disabled={publishing || !template} onClick={() => setEditing(true)}>
            Edit…
          </button>
        </div>
        <PagePreviewBox template={template} content={content} poster={picture} />
      </Section>
      <Section title="3D views">
        {views.length === 0 ? (
          <p className="hint">
            No 3D views yet: the PDF gets Isometric, Front and Top. Capture views in the 3D Views
            tab to choose what each shows.
          </p>
        ) : (
          <>
            {views.map((v) => (
              <label key={v.id} className="publish-view">
                <input
                  type="checkbox"
                  checked={ids.includes(v.id)}
                  disabled={publishing}
                  onChange={() => toggle(v.id)}
                />
                {v.thumbnail ? (
                  <img src={`data:image/png;base64,${v.thumbnail}`} alt="" />
                ) : (
                  <span className="publish-view-empty" />
                )}
                <span>{v.name}</span>
                {v.section && (
                  <span className="muted" title="3D PDF has no section views">
                    (no section)
                  </span>
                )}
              </label>
            ))}
            {noViews && <p className="panel-error inline">Choose at least one view.</p>}
            <p className="hint">Views appear in the 3D Views tab’s order.</p>
          </>
        )}
      </Section>
      <Section title="Page">
        <label className="field">
          <span>Title</span>
          <input
            value={title}
            placeholder={fileStem(docPath, isAssembly ? 'Assembly1' : 'Part1')}
            disabled={publishing}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="field-stack">
          <span>Notes, one per line</span>
          <textarea
            className="note-text"
            rows={4}
            value={notes}
            disabled={publishing}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <Check
          label="Attach the model as STEP AP242 with PMI"
          value={attach}
          onChange={setAttach}
        />
      </Section>
      {progress && (
        <div className="publish-progress" role="status">
          <span>{progress.message || 'Publishing…'}</span>
          <span className="core-progress-bar" aria-hidden>
            <span style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
          </span>
          <button className="link" onClick={() => window.openforge.cancelCore()}>
            Cancel
          </button>
        </div>
      )}
      {editing && template && (
        <TemplateEditor
          initial={builtin !== null ? { ...template, name: `${template.name} (custom)` } : template}
          path={builtin === null ? (custom?.path ?? null) : null}
          builtins={builtins}
          content={content}
          viewNames={viewNames}
          poster={picture}
          onUse={(t, path) => {
            setCustom({ template: t, path })
            setBuiltin(null)
            setEditing(false)
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </PanelShell>
  )
}

/** The template editor from the ribbon: edit, open and save templates. */
export function PdfTemplatePanel() {
  const close = useClose()
  const builtins = useBuiltins()
  const views = useViews()
  const bbox = useStore((s) => s.scene?.bbox ?? null)
  const published = useMemo(() => views.filter((v) => v.publish), [views])
  const initial = builtins[0]
  const picture = useMemo(
    () => (initial ? poster(initial.template, published, bbox) : null),
    // The first poster is enough while editing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initial],
  )
  const content = useMemo<PageContent>(
    () => ({ views: published.length ? published.map((v) => v.id) : undefined }),
    [published],
  )
  if (!initial) return <div className="panel" />
  return (
    <div className="panel">
      <TemplateEditor
        initial={{ ...initial.template, name: 'My template' }}
        path={null}
        builtins={builtins}
        content={content}
        viewNames={published.length ? published.map((v) => v.name) : ['Isometric', 'Front', 'Top']}
        poster={picture}
        onClose={close}
      />
    </div>
  )
}
