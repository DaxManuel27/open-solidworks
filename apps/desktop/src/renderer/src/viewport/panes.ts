/**
 * The viewports the graphics area is divided into. They share one canvas and
 * one scene; each pane has its own `ViewCamera` and is drawn into its part of
 * the canvas. The active pane is the one that input, picking and view
 * commands act on.
 *
 * In the four-view layout the panes that look squarely along the front, top or
 * right of the model without perspective share their centre and scale, so
 * panning or zooming one moves the others along.
 */
import * as THREE from 'three'
import type { ViewportLayout } from '../../../shared/tools.gen'
import { STANDARD_VIEWS, type StandardView, boxCorners, fitPoints, rotationOf } from './orientation'
import { ViewCamera } from './view-camera'

/** A part of the canvas, in CSS pixels from its top left corner. */
export interface PaneRect {
  x: number
  y: number
  width: number
  height: number
}

/** Where a pane is, as shares of the graphics area. */
interface Place {
  left: number
  top: number
  width: number
  height: number
}

/** A place, and the standard view it starts with; the main pane keeps the view there was. */
type Slot = Place & { starts: StandardView | 'main' }

interface Pane {
  readonly id: number
  readonly view: ViewCamera
  place: Place
  rect: PaneRect
}

/** What the page needs to draw a pane's frame and cube. */
export interface PaneFrame extends Place {
  id: number
  view: ViewCamera
  active: boolean
}

const slot = (
  starts: Slot['starts'],
  left: number,
  top: number,
  width: number,
  height: number,
): Slot => ({ starts, left, top, width, height })

/** Views stand where they would on a third-angle drawing. */
const LAYOUTS: Record<ViewportLayout, Slot[]> = {
  single: [slot('main', 0, 0, 1, 1)],
  two_horizontal: [slot('main', 0, 0, 0.5, 1), slot('right', 0.5, 0, 0.5, 1)],
  two_vertical: [slot('main', 0, 0.5, 1, 0.5), slot('top', 0, 0, 1, 0.5)],
  four: [
    slot('top', 0, 0, 0.5, 0.5),
    slot('main', 0.5, 0, 0.5, 0.5),
    slot('front', 0, 0.5, 0.5, 0.5),
    slot('right', 0.5, 0.5, 0.5, 0.5),
  ],
}

export class Panes {
  private list: Pane[] = []
  private current: Pane
  private layout: ViewportLayout = 'single'
  private linked = true
  private width = 1
  private height = 1
  private nextId = 1
  /** Turns the standard views of every pane: the document's own front view. */
  private front = new THREE.Quaternion()
  /** While panes are being arranged, their changes move no others and go unheard. */
  private quiet = false
  private readonly listeners = new Set<() => void>()
  private readonly frameListeners = new Set<() => void>()
  private shown: PaneFrame[] = []

  /** `bounds` is the live model box; `redraw` is called when any pane's view changes. */
  constructor(
    private readonly bounds: THREE.Box3,
    private readonly redraw: () => void,
  ) {
    this.current = this.newPane(new ViewCamera(bounds))
    this.list = [this.current]
    this.showFrames()
  }

  private newPane(view: ViewCamera): Pane {
    const pane: Pane = {
      id: this.nextId++,
      view,
      place: LAYOUTS.single[0]!,
      rect: { x: 0, y: 0, width: 1, height: 1 },
    }
    view.setStandardFrame(this.front)
    view.subscribe(() => {
      // A pane that was closed may still have listeners elsewhere.
      if (!this.list.includes(pane)) return
      this.redraw()
      if (this.quiet || pane !== this.current) return
      this.moveLinked(pane)
      this.tell()
    })
    return pane
  }

  // ---- Reading ----

  get view(): ViewCamera {
    return this.current.view
  }

  get rect(): PaneRect {
    return this.current.rect
  }

  get several(): boolean {
    return this.list.length > 1
  }

  /** Whether a point of the canvas is in the active pane; one pane doesn't cut anything off. */
  shows(x: number, y: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    return !this.several || this.paneAt(x, y) === this.current
  }

  /** Hear about every change of the active view, and of which one it is. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private tell(): void {
    for (const l of this.listeners) l()
  }

  /** Frames for the page: the same array until a pane opens, closes, moves or is activated. */
  readonly frames = (): PaneFrame[] => this.shown

  readonly watchFrames = (listener: () => void): (() => void) => {
    this.frameListeners.add(listener)
    return () => this.frameListeners.delete(listener)
  }

  private showFrames(): void {
    this.shown = this.list.map(({ id, view, place }) => ({
      id,
      view,
      left: place.left,
      top: place.top,
      width: place.width,
      height: place.height,
      active: id === this.current.id,
    }))
    for (const l of this.frameListeners) l()
  }

  /** Redefine the front view of every pane. The views stay where they are. */
  setStandardFrame(front: THREE.Quaternion): void {
    this.front = front.clone()
    for (const p of this.list) p.view.setStandardFrame(front)
    this.moveLinked(this.isSquare(this.current) ? this.current : null)
  }

  /** The rotation of a standard view; the only place panes learn it from. */
  private standard(name: StandardView): THREE.Quaternion {
    return this.front.clone().multiply(rotationOf(STANDARD_VIEWS[name]))
  }

  /** Make cameras and walks let go of every pane, before the panes go away. */
  release(): void {
    for (const p of this.list) p.view.release()
  }

  // ---- The active pane ----

  /** Make a pane the active one; false when it already is. */
  activate(id: number): boolean {
    const pane = this.list.find((p) => p.id === id)
    if (!pane || pane === this.current) return false
    this.current = pane
    this.showFrames()
    this.redraw()
    this.tell()
    return true
  }

  private paneAt(x: number, y: number): Pane {
    return (
      this.list.find(
        ({ rect: r }) => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height,
      ) ?? this.current
    )
  }

  /** Activate the pane at a point of the canvas; false when it already is. */
  activateAt(x: number, y: number): boolean {
    return this.activate(this.paneAt(x, y).id)
  }

  /** Run `f` as if the pane at a point of the canvas were active, to look but not to move. */
  under<T>(x: number, y: number, f: () => T): T {
    const active = this.current
    this.current = this.paneAt(x, y)
    try {
      return f()
    } finally {
      this.current = active
    }
  }

  /** Run `f` with the active pane filling the canvas, for pictures of its view. */
  alone<T>(f: () => T): T {
    if (!this.several) return f()
    const { list, current } = this
    const { rect } = current
    this.quiet = true
    this.list = [current]
    current.rect = { x: 0, y: 0, width: this.width, height: this.height }
    current.view.setSize(this.width, this.height)
    try {
      return f()
    } finally {
      this.list = list
      current.rect = rect
      current.view.setSize(rect.width, rect.height)
      this.quiet = false
    }
  }

  // ---- Layout ----

  setSize(width: number, height: number): void {
    this.width = width
    this.height = height
    this.quietly(() => this.measure())
    this.moveLinked(this.current)
    this.tell()
  }

  private quietly(f: () => void): void {
    this.quiet = true
    try {
      f()
    } finally {
      this.quiet = false
    }
  }

  /** Give every pane its pixels. */
  private measure(): void {
    for (const p of this.list) {
      const { left, top, width, height } = p.place
      const x = Math.round(left * this.width)
      const y = Math.round(top * this.height)
      p.rect = {
        x,
        y,
        width: Math.max(1, Math.round((left + width) * this.width) - x),
        height: Math.max(1, Math.round((top + height) * this.height) - y),
      }
      p.view.setSize(p.rect.width, p.rect.height)
    }
  }

  /**
   * Divide the graphics area. The active view stays, in the layout's main
   * pane, and the others start with standard views. `opened` starts afresh for
   * a new document.
   */
  arrange(layout: ViewportLayout, linked: boolean, opened = false): void {
    const slots = LAYOUTS[layout]
    const relinked = linked && !this.linked
    const rebuilt = layout !== this.layout || (opened && slots.length > 1)
    if (opened && !rebuilt) this.view.startOver()
    if (!rebuilt && linked === this.linked) return
    const main = opened
      ? this.list[LAYOUTS[this.layout].findIndex((s) => s.starts === 'main')]!
      : this.current
    this.layout = layout
    this.linked = linked
    if (rebuilt)
      this.quietly(() => {
        this.current = main
        // A camera or walk in a pane that closes has nothing left to show.
        for (const p of this.list) if (p !== main) p.view.release()
        this.list = slots.map((s) => {
          const pane = s.starts === 'main' ? main : this.newPane(new ViewCamera(this.bounds))
          pane.place = s
          return pane
        })
        this.measure()
        if (opened) main.view.startOver()
        if (this.several) this.startViews(slots, main)
      })
    if (rebuilt) this.showFrames()
    else if (relinked) this.moveLinked(this.isSquare(this.current) ? this.current : null)
    this.redraw()
    this.tell()
  }

  private startViews(slots: Slot[], main: Pane): void {
    const faces = (name: StandardView) =>
      Math.abs(this.standard(name).dot(main.view.settled.quaternion)) > 1 - 1e-6
    // Three square views call for one that shows the shape.
    if (this.layout === 'four' && this.isSquare(main)) main.view.orient(STANDARD_VIEWS.iso)
    const others = this.list.flatMap((pane, i) => {
      const { starts } = slots[i]!
      if (starts === 'main') return []
      // Two panes never show the same view.
      return [
        {
          pane,
          q: this.standard(!main.view.perspective && faces(starts) ? 'front' : starts),
        },
      ]
    })
    const scale = this.fittingScale(others)
    const target = this.bounds.getCenter(new THREE.Vector3())
    for (const { pane, q } of others) {
      pane.view.startOver()
      pane.view.goTo({ quaternion: q, target, halfHeight: scale * pane.rect.height })
      pane.view.tick(Infinity)
    }
  }

  // ---- Linked panes ----

  /** Whether a pane looks squarely at the front, top or side, without perspective. */
  private isSquare({ view }: Pane): boolean {
    if (view.perspective) return false
    const back = new THREE.Vector3(0, 0, 1)
      .applyQuaternion(view.settled.quaternion)
      .applyQuaternion(this.standard('front').invert())
    return Math.max(...back.toArray().map(Math.abs)) > 1 - 1e-6
  }

  /** The panes that pan and zoom together. */
  private get together(): Pane[] {
    if (!this.linked || this.layout !== 'four') return []
    // A view that a camera or a walk has hold of goes its own way.
    return this.list.filter((p) => !p.view.held && this.isSquare(p))
  }

  /** Bring the panes linked to `from` (by default the first linked one) to its centre and scale. */
  private moveLinked(from: Pane | null): void {
    const panes = this.together
    const lead = from ?? panes[0]
    if (!lead || !panes.includes(lead)) return
    for (const p of panes)
      if (p !== lead) p.view.align(lead.view.target, (lead.view.pixel * p.rect.height) / 2)
  }

  /** The half height per pixel of pane height that shows the whole model in each of `panes`. */
  private fittingScale(panes: { pane: Pane; q: THREE.Quaternion }[]): number {
    const points = boxCorners(this.bounds)
    return Math.max(
      ...panes.map(({ pane: { view, rect }, q }) => {
        const fitted = fitPoints(points, q, { aspect: view.aspect, fov: null, floor: 1 })
        return (fitted?.halfHeight ?? 1) / rect.height
      }),
    )
  }

  /** Show the whole model in the active pane, and in those linked to it. */
  fit(): void {
    const panes = this.together
    if (!panes.includes(this.current)) return this.view.fit()
    const scale = this.fittingScale(
      panes.map((pane) => ({ pane, q: pane.view.settled.quaternion })),
    )
    this.view.goTo({
      target: this.bounds.getCenter(new THREE.Vector3()),
      halfHeight: scale * this.rect.height,
    })
  }

  // ---- Drawing ----

  /** Step running animations; true while there is more to come. */
  tick(now: number): boolean {
    let more = false
    for (const p of this.list) more = p.view.tick(now) || more
    return more
  }

  /**
   * Draw every pane with `one`, which renders a view to the canvas as it is set
   * up. Meanwhile each pane in turn stands in for the active one, so the
   * engine's camera and size are those of the pane that is drawn.
   */
  draw(renderer: THREE.WebGLRenderer, one: (view: ViewCamera, rect: PaneRect) => void): void {
    if (!this.several) return one(this.view, this.rect)
    const active = this.current
    renderer.setScissorTest(true)
    try {
      for (const pane of this.list) {
        const { view, rect } = (this.current = pane)
        const bottom = this.height - rect.y - rect.height
        renderer.setViewport(rect.x, bottom, rect.width, rect.height)
        renderer.setScissor(rect.x, bottom, rect.width, rect.height)
        one(view, rect)
      }
    } finally {
      this.current = active
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, this.width, this.height)
    }
  }
}
