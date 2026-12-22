/**
 * When to leave out the costly effects (shadows, ambient occlusion,
 * reflections): while the view moves at under 30 frames a second. They come
 * back once it is still. No imports, so tests can load it alone.
 *
 * Frames are drawn on demand, so the time between two says how often the view
 * moves, not how long a frame takes. Each is measured until the browser is
 * ready for another, whether or not another is wanted.
 */

/** A frame longer than this is too slow; a little over 1/30 s, for a jittery clock. */
export const SLOW_FRAME_MS = 35
/** This many frames are averaged, without the longest, so one hiccup changes nothing. */
const FRAMES = 4
/** With no frame drawn for longer than this the view stood still. */
const PAUSE_MS = 400
/** The view is still this long after it last moved. */
export const STILL_MS = 180
/** Whether moving was slow is worth trying again after this long. */
const FORGET_MS = 15_000

/** Calls back when the browser is ready to draw again. */
export type NextFrame = (ready: (now: number) => void) => void

const browserFrame: NextFrame = (ready) =>
  void requestAnimationFrame(() => ready(performance.now()))

export class AdaptiveQuality {
  /** How long the last frames of this movement took, ms. */
  private costs: number[] = []
  /** The frame being drawn. */
  private drawing: { from: number } | null = null
  private lastMove = -Infinity
  /** When full effects last proved too slow. */
  private slowAt = -Infinity
  private dropped = false

  constructor(private readonly nextFrame: NextFrame = browserFrame) {}

  /** Whether to draw the effects now. */
  get full(): boolean {
    return !this.dropped
  }

  /** A frame starts at `now`; `moved` if the view has changed since the last one. */
  frame(now: number, moved: boolean): void {
    // The frame before took until now, if the browser hasn't been ready since.
    const busy = !!this.drawing
    this.drawn(now)
    if (!moved) {
      if (now - this.lastMove >= STILL_MS) this.settle()
      return
    }
    if (!busy && now - this.lastMove > PAUSE_MS) {
      this.costs = []
      // Moving again soon after it was slow: don't stutter through the same frames.
      this.dropped = now - this.slowAt < FORGET_MS
    }
    this.lastMove = now
    if (this.dropped) return
    if (this.costs.length === FRAMES) {
      const sum = this.costs.reduce((a, b) => a + b, 0)
      if ((sum - Math.max(...this.costs)) / (FRAMES - 1) > SLOW_FRAME_MS) {
        this.dropped = true
        this.slowAt = now
        return
      }
    }
    const drawing = { from: now }
    this.drawing = drawing
    this.nextFrame((ready) => {
      if (this.drawing === drawing) this.drawn(ready)
    })
  }

  /** The frame being drawn, if any, is done. */
  private drawn(now: number): void {
    if (!this.drawing) return
    this.costs.push(now - this.drawing.from)
    if (this.costs.length > FRAMES) this.costs.shift()
    this.drawing = null
  }

  /** The view is still, or a picture of it is wanted: draw everything. */
  settle(): void {
    this.dropped = false
    this.costs = []
    this.drawing = null
  }

  /** What is drawn has changed, so it may be quicker now. */
  forget(): void {
    this.slowAt = -Infinity
  }
}
