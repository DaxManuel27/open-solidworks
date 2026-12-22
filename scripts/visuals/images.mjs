// Readers for the image files renders are saved as, for checking them.
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'

const INCH = 0.0254

/** Rows of RGB or RGBA as RGBA. */
const rgba = (data, samples) => {
  if (samples === 4) return Uint8Array.from(data)
  const out = new Uint8Array((data.length / 3) * 4).fill(255)
  for (let i = 0; i < data.length / 3; i++) out.set(data.subarray(3 * i, 3 * i + 3), 4 * i)
  return out
}

export function decodePng(file) {
  assert.equal(file.toString('latin1', 1, 4), 'PNG')
  const chunks = {}
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at)
    chunks[file.toString('latin1', at + 4, at + 8)] = file.subarray(at + 8, at + 8 + length)
    at += length + 12
  }
  const { IHDR, pHYs, IDAT } = chunks
  const [width, height] = [IHDR.readUInt32BE(0), IHDR.readUInt32BE(4)]
  const samples = { 2: 3, 6: 4 }[IHDR[9]]
  assert.equal(IHDR[8], 8)
  assert.equal(pHYs[8], 1, 'per metre')
  const stride = width * samples
  const rows = inflateSync(IDAT)
  assert.equal(rows.length, (stride + 1) * height)
  const data = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    assert.equal(rows[y * (stride + 1)], 2, 'the filter this reader knows')
    for (let x = 0; x < stride; x++)
      data[y * stride + x] = rows[y * (stride + 1) + 1 + x] + (y ? data[(y - 1) * stride + x] : 0)
  }
  return { width, height, dpi: pHYs.readUInt32BE(0) * INCH, pixels: rgba(data, samples) }
}

export function decodeBmp(file) {
  assert.equal(file.toString('latin1', 0, 2), 'BM')
  assert.equal(file.readUInt32LE(2), file.length)
  const from = file.readUInt32LE(10)
  const [width, height] = [file.readInt32LE(18), file.readInt32LE(22)]
  assert.equal(file.readUInt16LE(28), 24)
  const stride = Math.ceil((width * 3) / 4) * 4
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = from + (height - 1 - y) * stride + 3 * x
      pixels.set([file[at + 2], file[at + 1], file[at], 255], 4 * (y * width + x))
    }
  return { width, height, dpi: file.readInt32LE(38) * INCH, pixels }
}

export function decodeTiff(file) {
  assert.equal(file.toString('latin1', 0, 2), 'II')
  assert.equal(file.readUInt16LE(2), 42)
  const from = file.readUInt32LE(4)
  const tags = {}
  let last = 0
  for (let i = 0; i < file.readUInt16LE(from); i++) {
    const at = from + 2 + 12 * i
    const [tag, type] = [file.readUInt16LE(at), file.readUInt16LE(at + 2)]
    assert.ok(tag > last, 'tags in order')
    last = tag
    const short = type === 3 && file.readUInt32LE(at + 4) === 1
    tags[tag] = short ? file.readUInt16LE(at + 8) : file.readUInt32LE(at + 8)
  }
  const samples = tags[277]
  assert.deepEqual([tags[259], tags[262], tags[296]], [1, 2, 2], 'plain RGB, per inch')
  assert.equal(tags[338], samples === 4 ? 2 : undefined, 'straight alpha')
  const data = file.subarray(tags[273], tags[273] + tags[279])
  return {
    width: tags[256],
    height: tags[257],
    dpi: file.readUInt32LE(tags[282]) / file.readUInt32LE(tags[282] + 4),
    pixels: rgba(data, samples),
  }
}

/** The resolution in a JPEG's JFIF header. */
export function jpegDpi(file) {
  assert.equal(file.toString('latin1', 6, 10), 'JFIF')
  assert.equal(file[13], 1, 'per inch')
  return file.readUInt16BE(14)
}
