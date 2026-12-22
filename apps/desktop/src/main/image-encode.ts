/**
 * Renders as image files with their print resolution. Pixels come as 8-bit
 * sRGB with straight alpha, top row first. PNG and TIFF keep transparency;
 * JPEG and BMP are laid on white.
 */
import { promisify } from 'node:util'
import { deflate } from 'node:zlib'

export interface Picture {
  width: number
  height: number
  /** RGBA. */
  pixels: Uint8Array
  dpi: number
}

const compress = promisify(deflate)
const perMetre = (dpi: number) => Math.round(dpi / 0.0254)

export function check({ width, height, pixels, dpi }: Picture): void {
  const whole = [width, height].every((n) => Number.isInteger(n) && n > 0)
  if (!whole || pixels.length !== width * height * 4) throw new Error('The image is incomplete')
  if (!(dpi >= 1 && dpi <= 65535)) throw new Error('The resolution must be 1 to 65535 dpi')
}

const isOpaque = (pixels: Uint8Array): boolean => {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) return false
  return true
}

/** RGB without alpha: as it is, or over white. */
function rgb(pixels: Uint8Array, onWhite: boolean): Uint8Array {
  const out = new Uint8Array((pixels.length / 4) * 3)
  for (let i = 0, o = 0; i < pixels.length; i += 4) {
    const a = onWhite ? pixels[i + 3]! / 255 : 1
    for (let c = 0; c < 3; c++) out[o++] = Math.round(pixels[i + c]! * a + 255 * (1 - a))
  }
  return out
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  out.set(data, 8)
  let crc = 0xffffffff
  for (let i = 4; i < data.length + 8; i++) crc = CRC[(crc ^ out[i]!) & 255]! ^ (crc >>> 8)
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8)
  return out
}

export async function encodePng(picture: Picture): Promise<Buffer> {
  check(picture)
  const { width, height, dpi } = picture
  const opaque = isOpaque(picture.pixels)
  const data = opaque ? rgb(picture.pixels, false) : picture.pixels
  const stride = width * (opaque ? 3 : 4)
  // Each row as its difference to the one above, which packs renders well.
  const rows = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1)
    rows[at] = 2
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x
      rows[at + 1 + x] = data[i]! - (y ? data[i - stride]! : 0)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, opaque ? 2 : 6, 0, 0, 0], 8)
  const density = Buffer.alloc(9)
  density.writeUInt32BE(perMetre(dpi), 0)
  density.writeUInt32BE(perMetre(dpi), 4)
  density[8] = 1
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('sRGB', Uint8Array.of(0)),
    chunk('pHYs', density),
    chunk('IDAT', await compress(rows)),
    chunk('IEND', new Uint8Array()),
  ])
}

/** 24-bit, bottom row first. */
export function encodeBmp(picture: Picture): Buffer {
  check(picture)
  const { width, height, dpi } = picture
  const data = rgb(picture.pixels, true)
  const stride = Math.ceil((width * 3) / 4) * 4
  const out = Buffer.alloc(54 + stride * height)
  out.write('BM', 0, 'latin1')
  out.writeUInt32LE(out.length, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(stride * height, 34)
  out.writeInt32LE(perMetre(dpi), 38)
  out.writeInt32LE(perMetre(dpi), 42)
  for (let y = 0; y < height; y++) {
    let o = 54 + (height - 1 - y) * stride
    for (let i = y * width * 3; i < (y + 1) * width * 3; i += 3) {
      out[o++] = data[i + 2]!
      out[o++] = data[i + 1]!
      out[o++] = data[i]!
    }
  }
  return out
}

/** Baseline TIFF: one uncompressed strip, which every reader takes. */
export function encodeTiff(picture: Picture): Buffer {
  check(picture)
  const { width, height, dpi } = picture
  const opaque = isOpaque(picture.pixels)
  const data = opaque ? rgb(picture.pixels, false) : picture.pixels
  const samples = opaque ? 3 : 4
  const [SHORT, LONG, RATIONAL] = [3, 4, 5]
  const count = opaque ? 13 : 14
  const extra = 8 + 2 + count * 12 + 4
  const bits = extra
  const density = bits + samples * 2
  const pixels = density + 8 + (density % 2)
  const entries: [number, number, number, number][] = [
    [256, LONG, 1, width],
    [257, LONG, 1, height],
    [258, SHORT, samples, bits],
    // No compression, RGB.
    [259, SHORT, 1, 1],
    [262, SHORT, 1, 2],
    [273, LONG, 1, pixels],
    // Top left first.
    [274, SHORT, 1, 1],
    [277, SHORT, 1, samples],
    [278, LONG, 1, height],
    [279, LONG, 1, data.length],
    [282, RATIONAL, 1, density],
    [283, RATIONAL, 1, density],
    // Per inch.
    [296, SHORT, 1, 2],
    // The fourth sample is straight alpha.
    ...(opaque ? [] : [[338, SHORT, 1, 2] as [number, number, number, number]]),
  ]
  const out = Buffer.alloc(pixels + data.length)
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(8, 4)
  out.writeUInt16LE(entries.length, 8)
  entries.forEach(([tag, type, n, value], i) => {
    const at = 10 + i * 12
    out.writeUInt16LE(tag, at)
    out.writeUInt16LE(type, at + 2)
    out.writeUInt32LE(n, at + 4)
    if (type === SHORT && n === 1) out.writeUInt16LE(value, at + 8)
    else out.writeUInt32LE(value, at + 8)
  })
  for (let i = 0; i < samples; i++) out.writeUInt16LE(8, bits + i * 2)
  out.writeUInt32LE(Math.round(dpi * 100), density)
  out.writeUInt32LE(100, density + 4)
  out.set(data, pixels)
  return out
}

/** Pixels as Electron's bitmaps have them: BGRA, over white. */
export function bitmap(picture: Picture): Buffer {
  check(picture)
  const data = rgb(picture.pixels, true)
  const out = Buffer.alloc(picture.pixels.length, 255)
  for (let i = 0, o = 0; i < data.length; i += 3, o += 4) {
    out[o] = data[i + 2]!
    out[o + 1] = data[i + 1]!
    out[o + 2] = data[i]!
  }
  return out
}

/** A JPEG with its resolution set, in a JFIF header of its own. */
export function jpegWithDpi(jpeg: Buffer, dpi: number): Buffer {
  if (jpeg.readUInt16BE(0) !== 0xffd8) throw new Error('The image could not be made a JPEG')
  let rest = 2
  if (jpeg.readUInt16BE(rest) === 0xffe0) rest += 2 + jpeg.readUInt16BE(rest + 2)
  const head = Buffer.from([
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 1],
    ...[0, 0, 0, 0, 0, 0],
  ])
  const rounded = Math.round(dpi)
  head.writeUInt16BE(rounded, 14)
  head.writeUInt16BE(rounded, 16)
  return Buffer.concat([head, jpeg.subarray(rest)])
}
