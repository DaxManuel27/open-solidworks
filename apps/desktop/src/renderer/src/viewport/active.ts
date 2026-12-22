/**
 * The part viewport's engine, for panels that need the view: the screen
 * direction for projected measurements, capturing 3D views and snapshots,
 * and renders.
 */
import type { Engine } from './engine'

let active: Engine | null = null

export function setActiveEngine(e: Engine | null): void {
  active = e
}

export function activeEngine(): Engine | null {
  return active
}
