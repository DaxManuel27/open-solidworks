/**
 * Browsers record WebM as a live stream, without its length, so players
 * can't show or seek it. This writes the length into the file's header.
 */

const SEGMENT = 0x18538067
const INFO = 0x1549a966
const TIMESTAMP_SCALE = 0x2ad7b1
const DURATION = 0x4489

/** A number at `at`: IDs keep the bits that say how long they are, sizes don't. */
function number(bytes: Uint8Array, at: number, id: boolean): { value: number; length: number } {
  const first = bytes[at] ?? 0
  const length = Math.clz32(first) - 23
  if (length > 8) throw new Error('Not a WebM file')
  let value = id ? first : first & (0xff >> length)
  let open = !id && value === 0xff >> length
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i]!
    open &&= bytes[at + i] === 0xff
  }
  return { value: open ? Infinity : value, length }
}

interface Element {
  id: number
  /** Where it starts, its contents start, and it ends. */
  at: number
  body: number
  end: number
}

function* elements(bytes: Uint8Array, from: number, to: number): Generator<Element> {
  for (let at = from; at < to;) {
    const id = number(bytes, at, true)
    const size = number(bytes, at + id.length, false)
    const body = at + id.length + size.length
    const end = Math.min(to, body + size.value)
    yield { id: id.value, at, body, end }
    at = end
  }
}

const find = (bytes: Uint8Array, from: number, to: number, id: number): Element | undefined => {
  for (const e of elements(bytes, from, to)) if (e.id === id) return e
  return undefined
}

/** The video with its length, seconds; as it was if its header isn't as expected. */
export function withDuration(video: Uint8Array, seconds: number): Uint8Array {
  try {
    const segment = find(video, 0, video.length, SEGMENT)
    const info = segment && find(video, segment.body, segment.end, INFO)
    // Growing a segment of known size would need its index rewritten too.
    if (!info || segment.end !== video.length) return video
    if (find(video, info.body, info.end, DURATION)) return video
    const scale = find(video, info.body, info.end, TIMESTAMP_SCALE)
    let tick = 1e6
    if (scale) {
      tick = 0
      for (const b of video.subarray(scale.body, scale.end)) tick = tick * 256 + b
    }
    const old = video.subarray(info.body, info.end)
    const head = new DataView(new ArrayBuffer(4 + 8 + 11))
    head.setUint32(0, INFO)
    // The new size, in eight bytes.
    head.setUint32(4, 0x01000000)
    head.setUint32(8, old.length + 11)
    head.setUint16(12, DURATION)
    head.setUint8(14, 0x88)
    head.setFloat64(15, (seconds * 1e9) / tick)
    const out = new Uint8Array(video.length + head.byteLength)
    out.set(video.subarray(0, info.at))
    let at = info.at
    for (const piece of [new Uint8Array(head.buffer), old, video.subarray(info.end)]) {
      out.set(piece, at)
      at += piece.length
    }
    return out.subarray(0, at)
  } catch {
    return video
  }
}
