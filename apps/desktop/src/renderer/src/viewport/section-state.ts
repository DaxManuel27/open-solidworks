/**
 * The section view and model break on screen, and where they come from: a
 * panel being filled in, a 3D view, or the document. The core is asked where
 * a plane starts; its offset, turns and side are worked out here, so that a
 * drag redraws without waiting for anything.
 */
import { create } from 'zustand'
import type { ModelBreak, SectionPlane, SectionView } from '../../../shared/tools.gen'
import { call } from '../core'
import type { SectionCut, SectionCutPlane } from '../protocol'
import { useStore } from '../store'
import { type Frame, placePlane, readBreak, zonePlanes } from './cut-math'
import { type CutInput, UNCUT } from './cutting'
import { documentDisplay } from './display-state'
import { useSpatial } from './spatial-state'
import { registerViewSection } from './view-section'

interface SectionState {
  /** The section in the open panel; undefined while there is none. */
  draft: SectionView | undefined
  /** What a 3D view shows instead of the document's section. */
  view: { section: SectionView | null } | undefined
  /** The model break in the open panel. */
  breakDraft: ModelBreak | undefined
  /** A handle is being dragged. */
  dragging: boolean
  /** Where each plane of the section starts, before its offset and turns. */
  bases: (Frame | null)[]
  /** Why a plane or the cut faces are missing. */
  error: string | null
  cut: CutInput
  /** The kernel's cut faces of the section shown, by geometry. */
  faces: SectionCut | null
  hover: number | null
  picked: number | null
}

export const useSection = create<SectionState>(() => ({
  draft: undefined,
  view: undefined,
  breakDraft: undefined,
  dragging: false,
  bases: [],
  error: null,
  cut: UNCUT,
  faces: null,
  hover: null,
  picked: null,
}))

const documentSection = () => documentDisplay(useStore.getState())?.section ?? null

/** The section the viewport shows, whoever asked for it. */
export function shownSection(): SectionView | null {
  const { draft, view } = useSection.getState()
  return draft ?? (view ? view.section : documentSection())
}

export function shownBreak(): ModelBreak | null {
  return (
    useSection.getState().breakDraft ?? documentDisplay(useStore.getState())?.model_break ?? null
  )
}

const sketching = () => !!useStore.getState().sketch || !!useSpatial.getState().sketch

/** Whether a plane says where it is; one in the panel may not yet. */
export const isPlaced = (p: SectionPlane) => !!p.reference || (!!p.origin && !!p.normal)

export const cutsAnything = (s: SectionView | null) =>
  !!s && ((s.planes ?? []).some(isPlaced) || !!s.zonal)

/** Uncut the model: put away a 3D view's section, and delete the document's. */
export async function removeSection(): Promise<void> {
  useSection.setState({ view: undefined })
  if (documentSection()) await useStore.getState().editDisplay('display.section.clear', {})
}

// ---- Where planes start ----

/** Answers of the core, by the plane asked about, and the model they are for. */
const starts = new Map<string, { frame: Frame | null; error: string | null; model: unknown }>()
const asked = new Map<string, unknown>()

const startOf = ({ component, normal, origin, reference }: SectionPlane): SectionPlane =>
  reference ? { reference, ...(component?.length ? { component } : {}) } : { origin, normal }

/** Changes when what is cut may have moved. */
const currentModel = (): unknown => {
  const s = useStore.getState()
  return s.assembly ? s.asmScene : s.scene
}

function ask(key: string, start: SectionPlane, model: unknown): void {
  if (asked.get(key) === model) return
  asked.set(key, model)
  const answer = (frame: Frame | null, error: string | null) => {
    if (asked.get(key) !== model) return
    asked.delete(key)
    starts.set(key, { frame, error, model })
    update()
  }
  call<{ planes: SectionCutPlane[] }>('display.section.planes', {
    section: { planes: [start] },
  }).then(
    ({ planes }) => answer(planes[0] ?? null, null),
    (e: Error) => answer(null, e.message.replace(/^section plane 1: /, '')),
  )
}

// ---- Cut faces ----

let facesFor: { key: string; model: unknown } | null = null
let facesError: string | null = null
let facesTimer = 0

/** Ask the kernel for the cut once the section has settled. */
function wantFaces(section: SectionView | null): void {
  const model = currentModel()
  const s = useStore.getState()
  const ready = section?.by_geometry && !useSection.getState().dragging && !s.asmPreview
  const key = ready ? JSON.stringify(section) : ''
  if (facesFor?.key === key && facesFor.model === model) return
  window.clearTimeout(facesTimer)
  facesFor = { key, model }
  facesError = null
  useSection.setState({ faces: null, hover: null, picked: null })
  if (!ready) return
  const mine = facesFor
  const answer = (faces: SectionCut | null, error: string | null) => {
    if (facesFor !== mine) return
    facesError = error
    useSection.setState({ faces })
    update()
  }
  facesTimer = window.setTimeout(() => {
    call<SectionCut>('display.section.geometry', { section }).then(
      (faces) => answer(faces, null),
      (e: Error) => answer(null, e.message),
    )
  }, 150)
}

// ---- Putting it together ----

let cutKey = ''

/** Work out what is cut now. Cheap: it runs with every step of a drag. */
function update(): void {
  const section = shownSection()
  const planes = section?.planes ?? []
  const model = currentModel()
  const errors: string[] = []
  const bases = planes.map((p, i) => {
    if (!isPlaced(p)) return null
    const start = startOf(p)
    const key = JSON.stringify(start)
    const known = starts.get(key)
    if (known?.model !== model) ask(key, start, model)
    if (known?.error) errors.push(`Plane ${i + 1}: ${known.error}`)
    // The last answer does until the next one, so an edit doesn't flash.
    return known?.frame ?? null
  })
  const placed = planes.flatMap((p, i) => (bases[i] ? [placePlane(bases[i], p)] : []))
  const complete = !errors.length && planes.every(isPlaced) && cutsAnything(section)
  wantFaces(complete ? section : null)
  if (facesError) errors.push(facesError)
  const { faces, bases: before } = useSection.getState()
  // Sketches are drawn at full length: the band could hide what they are drawn on.
  const modelBreak = sketching() ? null : shownBreak()
  const cuts = [...placed, ...(section?.zonal ? zonePlanes(section.zonal) : [])].map(
    ({ origin, normal }) => ({ origin, normal }),
  )
  const cut: CutInput = {
    planes: cuts,
    caps: section?.caps !== false || !!section?.by_geometry,
    capColor: section?.cap_color ?? null,
    exclude: section?.exclude ?? [],
    excludeComponents: section?.exclude_components ?? [],
    faces: cuts.length ? faces : null,
    modelBreak: modelBreak && modelBreak.end > modelBreak.start ? readBreak(modelBreak) : null,
  }
  const error = errors.join('\n') || null
  const key = JSON.stringify({ ...cut, faces: null })
  const changed = key !== cutKey || cut.faces !== useSection.getState().cut.faces
  cutKey = key
  useSection.setState({
    error,
    ...(changed ? { cut } : {}),
    ...(JSON.stringify(bases) === JSON.stringify(before) ? {} : { bases }),
  })
}

let following = false

/** Follow the document; every viewport asks, the first one counts. */
export function followSections(): void {
  if (following) return
  following = true
  useStore.subscribe((s, was) => {
    const generation = s.snapshot?.generation
    if (generation !== was.snapshot?.generation) {
      starts.clear()
      asked.clear()
      useSection.setState({ draft: undefined, view: undefined, breakDraft: undefined })
    }
    const [now, before] = [documentDisplay(s), documentDisplay(was)]
    // An edit of the document's section shows, whatever a 3D view had there.
    const edited =
      now !== before && JSON.stringify(now?.section) !== JSON.stringify(before?.section)
    if (edited || (s.activeView3d === null && was.activeView3d !== null))
      useSection.setState({ view: undefined })
    if (
      now !== before ||
      s.scene !== was.scene ||
      s.asmScene !== was.asmScene ||
      s.asmPreview !== was.asmPreview ||
      !s.sketch !== !was.sketch
    )
      update()
  })
  useSpatial.subscribe((s, was) => {
    if (!s.sketch !== !was.sketch) update()
  })
  useSection.subscribe((s, was) => {
    if (
      s.draft !== was.draft ||
      s.view !== was.view ||
      s.breakDraft !== was.breakDraft ||
      s.dragging !== was.dragging
    )
      update()
  })
  registerViewSection({
    current: () => {
      const section = shownSection()
      return cutsAnything(section) ? section : null
    },
    apply: (section) => useSection.setState({ view: { section } }),
    leave: () => useSection.setState({ view: undefined }),
  })
  update()
}
