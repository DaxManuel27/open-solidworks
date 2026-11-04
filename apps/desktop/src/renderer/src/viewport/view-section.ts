/**
 * How 3D views meet the viewport's section view. A 3D view stores the
 * section it was captured with (`View3dData.section`); showing the view
 * should cut the model the same way. The live section view arrives with
 * P7.8, which registers itself here; until then capturing stores no section
 * and showing a view leaves the viewport uncut.
 */
import type { SectionView } from '../../../shared/tools.gen'

export interface ViewSectionHost {
  /** The section the viewport shows now, or null when it isn't cut. */
  current(): SectionView | null
  /** Cut the viewport as a 3D view was, or clear the cut with null. */
  apply(section: SectionView | null): void
}

let host: ViewSectionHost | null = null

/** Called once by the viewport's section view (P7.8). */
export function registerViewSection(h: ViewSectionHost | null): void {
  host = h
}

/**
 * The section to store with a captured 3D view: null when the viewport
 * isn't cut, undefined while there is no section view to ask (so an update
 * keeps the section a view already has).
 */
export function currentSection(): SectionView | null | undefined {
  return host ? host.current() : undefined
}

/** Show a 3D view's section, or clear it when the view has none. */
export function applySection(section: SectionView | null | undefined): void {
  host?.apply(section ?? null)
}
