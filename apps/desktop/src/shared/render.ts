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
