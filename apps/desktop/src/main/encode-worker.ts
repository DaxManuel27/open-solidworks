/** Turns one picture into a file's bytes on a thread of its own, then ends. */
import { parentPort } from 'node:worker_threads'
import { type Picture, bitmap, encodeBmp, encodePng, encodeTiff } from './image-encode'

/** `bitmap` is what Electron makes a JPEG from, which only the main thread can. */
export type Encoding = 'png' | 'tiff' | 'bmp' | 'bitmap'

const ENCODERS: Record<Encoding, (picture: Picture) => Buffer | Promise<Buffer>> = {
  png: encodePng,
  tiff: encodeTiff,
  bmp: encodeBmp,
  bitmap,
}

parentPort!.once('message', (job: { encoding: Encoding; picture: Picture }) => {
  void (async () => {
    const file = await ENCODERS[job.encoding](job.picture)
    // Small buffers share their memory with others, and are copied.
    const own = file.byteLength === file.buffer.byteLength
    parentPort!.postMessage(file, own ? [file.buffer as ArrayBuffer] : [])
  })()
})
