/**
 * When to leave out the costly effects (shadows, ambient occlusion,
 * reflections): while the view moves at under 30 frames a second. They come
 * back once it is still. No imports, so tests can load it alone.
 */

/** A frame longer than this is too slow; a little over 1/30 s, for a jittery clock. */
export const SLOW_FRAME_MS = 35
/** This many frames are averaged, so one hiccup changes nothing. */
const FRAMES = 4
/** Between frames further apart than this the view stood still. */
const PAUSE_MS = 400
/** The view is still this long after it last moved. */
export const STILL_MS = 180
/** Whether moving was slow is worth trying again after this long. */
const FORGET_MS = 15_000

export class AdaptiveQuality {
  private times: number[] = []
  private lastMove = -Infinity
  /** When full effects last proved too slow. */
  private slowAt = -Infinity
  private dropped = false

  /** Whether to draw the effects now. */
  get full(): boolean {
    return !this.dropped
  }

  /** A frame starts at `now`; `moved` if the view has changed since the last one. */
  frame(now: number, moved: boolean): void {
    if (!moved) {
      if (now - this.lastMove >= STILL_MS) this.settle()
      return
    }
    if (now - this.lastMove > PAUSE_MS) {
      this.times = []
      // Moving again soon after it was slow: don't stutter through the same frames.
      this.dropped = now - this.slowAt < FORGET_MS
    }
    this.lastMove = now
    if (this.dropped) return
    this.times.push(now)
    if (this.times.length > FRAMES + 1) this.times.shift()
    if (this.times.length <= FRAMES) return
    if ((now - this.times[0]!) / FRAMES > SLOW_FRAME_MS) {
      this.dropped = true
      this.slowAt = now
    }
  }

  /** The view is still, or a picture of it is wanted: draw everything. */
  settle(): void {
    this.dropped = false
    this.times = []
  }

  /** What is drawn has changed, so it may be quicker now. */
  forget(): void {
    this.slowAt = -Infinity
  }
}
