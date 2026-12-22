/** What render windows and the main process pass each other. */

export type ImageFormat = 'png' | 'jpeg' | 'tiff' | 'bmp'

/** A finished picture: 8-bit sRGB with straight alpha, top row first. */
export interface RenderedImage {
  /** File name to suggest, without extension. */
  name: string
  format: ImageFormat
  width: number
  height: number
  dpi: number
  pixels: Uint8Array
}

/** Longest side of a picture, pixels; as in the core. */
const MAX_SIDE = 16384
/** The tracer keeps 48 bytes a pixel on the graphics card: 1.6 GB at this size. */
export const MAX_PIXELS = 2 ** 25
/** Bytes of the longest recording. It is kept in memory until it is saved. */
export const MAX_RECORDING = 2 ** 30

/** Why a picture of this size can't be made, or null if it can. */
export function sizeProblem(width: number, height: number): string | null {
  const whole = [width, height].every((n) => Number.isInteger(n) && n > 0)
  if (!whole) return 'The size of the picture must be whole pixels'
  if (Math.max(width, height) > MAX_SIDE)
    return `A picture can be at most ${MAX_SIDE} pixels wide or high`
  if (width * height <= MAX_PIXELS) return null
  const mega = (width * height) / 1e6
  return (
    `${width} × ${height} is ${mega.toFixed(0)} megapixels, more than a graphics card can render. ` +
    `Use at most ${Math.floor(MAX_PIXELS / 1e6)}, such as 7680 × 4320.`
  )
}
