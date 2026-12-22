/**
 * How 3D views meet the viewport's section view. A 3D view stores the
 * section it was captured with (`View3dData.section`); showing the view
 * cuts the model the same way until another view is shown, the 3D view is
 * put away, or the document's own section is edited. `section-state.ts`
 * registers itself here once a viewport exists.
 */
import type { SectionView } from '../../../shared/tools.gen'

export interface ViewSectionHost {
  /** The section the viewport shows now, or null when it isn't cut. */
  current(): SectionView | null
  /** Cut the viewport as a view was; null shows the model whole. */
  apply(section: SectionView | null): void
  /** Go back to the document's own section. */
  leave(): void
}

let host: ViewSectionHost | null = null

/** Called once by the viewport's section view. */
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

/** Put away the section of a view, for the document's own. */
export function leaveSection(): void {
  host?.leave()
}
