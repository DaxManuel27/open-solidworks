/** The drafting font the core lays text out with, which has the GD&T
 * symbols (⌀ ⌴ ⌵ ↧ ⌖ …). Drawings and 3D annotations share it. */
import fontUrl from '../../../../../crates/of-drawing/assets/fonts/DejaVuSansCondensed.ttf?url'

export const FONT_FAMILY = 'DejaVu Sans Condensed'
let fontReady: Promise<void> | null = null

export function loadDraftingFont(): Promise<void> {
  fontReady ??= new FontFace(FONT_FAMILY, `url(${fontUrl})`)
    .load()
    .then((f) => {
      document.fonts.add(f)
    })
    .catch(() => {})
  return fontReady
}
