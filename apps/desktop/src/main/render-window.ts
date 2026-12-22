/// <reference types="electron-vite/node" />
/**
 * Render windows: each path traces one document in a process and GPU context
 * of its own, so a long render never holds up modelling. The document's
 * window sends the job; the render window fetches it, and can only save or
 * copy the picture. It has no core.
 */
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import {
  BrowserWindow,
  ClipboardItem,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  type WebContents,
} from 'electron'
import { type ImageFormat, MAX_RECORDING, type RenderedImage, sizeProblem } from '../shared/render'
import type { Encoding } from './encode-worker'
import startEncoder from './encode-worker?nodeWorker'
import { type Picture, check, jpegWithDpi } from './image-encode'

interface RenderWindow {
  win: BrowserWindow
  /** The latest job, for the page to fetch; it is not looked into here. */
  job: unknown
}

/** By the document window's ID. */
const windows = new Map<number, RenderWindow>()

const FORMATS: Record<ImageFormat, { name: string; extensions: string[] }> = {
  png: { name: 'PNG', extensions: ['png'] },
  jpeg: { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
  tiff: { name: 'TIFF', extensions: ['tif', 'tiff'] },
  bmp: { name: 'BMP', extensions: ['bmp'] },
}

/** Encode on another thread: every window's calls to its core go through this one. */
function encodeAs(encoding: Encoding, { width, height, pixels, dpi }: Picture): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const worker = startEncoder({})
    worker.once('message', (file: Uint8Array) =>
      resolve(Buffer.from(file.buffer, file.byteOffset, file.byteLength)),
    )
    worker.once('error', reject)
    worker.once('exit', () => reject(new Error('The picture could not be encoded')))
    worker.postMessage({ encoding, picture: { width, height, pixels, dpi } })
  })
}

async function encode(format: ImageFormat, picture: Picture): Promise<Buffer> {
  if (format !== 'jpeg') return encodeAs(format, picture)
  const { width, height, dpi } = picture
  const image = nativeImage.createFromBitmap(await encodeAs('bitmap', picture), { width, height })
  return jpegWithDpi(image.toJPEG(95), dpi)
}

/** Refuse a picture that a render can't have made, before anything is done with it. */
function mustBePicture(image: RenderedImage): void {
  const problem = sizeProblem(image.width, image.height)
  if (problem) throw new Error(problem)
  if (!(image.pixels instanceof Uint8Array)) throw new Error('The image is incomplete')
  check(image)
}

/**
 * Ask where to save. A name with none of the extensions gets the first. The
 * dialog has not asked about a file of that name, so this does; it is shown
 * again if the file is to stay.
 */
async function askPath(
  win: BrowserWindow,
  defaultPath: string,
  filters: { name: string; extensions: string[] }[],
): Promise<string | null> {
  for (;;) {
    const r = await dialog.showSaveDialog(win, { defaultPath, filters })
    if (r.canceled || !r.filePath) return null
    const extension = extname(r.filePath).slice(1).toLowerCase()
    if (filters.some((f) => f.extensions.includes(extension))) return r.filePath
    const path = `${r.filePath}.${filters[0]!.extensions[0]}`
    if (!existsSync(path)) return path
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: `${basename(path)} already exists. Replace it?`,
      detail: 'Replacing it overwrites what it holds now.',
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    })
    if (response === 0) return path
    defaultPath = path
  }
}

export function registerRenderWindows(options: {
  /** Whether a window has a document, and so may render and record. */
  isDocument: (sender: WebContents) => boolean
  /** Show a page of the app in a window. */
  load: (win: BrowserWindow, page: string) => void
  preload: string
}): void {
  const renderOf = (sender: WebContents): RenderWindow => {
    const found = [...windows.values()].find((r) => r.win.webContents === sender)
    if (!found) throw new Error('This window has no render.')
    return found
  }
  const mustBeDocument = (sender: WebContents) => {
    if (!options.isDocument(sender)) throw new Error('This window has no document.')
  }

  ipcMain.handle('render:open', (e, job: unknown) => {
    mustBeDocument(e.sender)
    const id = e.sender.id
    const known = windows.get(id)
    if (known) {
      known.job = job
      known.win.webContents.send('render:job')
      if (known.win.isMinimized()) known.win.restore()
      known.win.show()
      known.win.focus()
      return
    }
    const win = new BrowserWindow({
      width: 1100,
      height: 760,
      minWidth: 520,
      minHeight: 360,
      title: 'Render — OpenForge',
      backgroundColor: '#1b1e23',
      webPreferences: {
        preload: options.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // A render goes on while other windows cover this one.
        backgroundThrottling: false,
      },
    })
    // It shows the one page.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => {
      if (e.url !== win.webContents.getURL()) e.preventDefault()
    })
    windows.set(id, { win, job })
    win.on('closed', () => windows.delete(id))
    options.load(win, 'render.html')
  })

  ipcMain.handle('render:job', (e) => renderOf(e.sender).job)

  ipcMain.handle('render:save', async (e, image: RenderedImage) => {
    const { win } = renderOf(e.sender)
    mustBePicture(image)
    const first = FORMATS[image.format] ? image.format : 'png'
    const others = (Object.keys(FORMATS) as ImageFormat[]).filter((f) => f !== first)
    const formats = [first, ...others]
    const path = await askPath(
      win,
      `${image.name}.${FORMATS[first].extensions[0]}`,
      formats.map((f) => FORMATS[f]),
    )
    if (!path) return null
    const extension = extname(path).slice(1).toLowerCase()
    const format = formats.find((f) => FORMATS[f].extensions.includes(extension))!
    await writeFile(path, await encode(format, image))
    return path
  })

  ipcMain.handle('render:copy', async (e, image: RenderedImage) => {
    renderOf(e.sender)
    mustBePicture(image)
    const png = new Blob([Uint8Array.from(await encode('png', image))], { type: 'image/png' })
    await clipboard.write([new ClipboardItem({ 'image/png': png })])
  })

  ipcMain.handle('recording:save', async (e, video: Uint8Array, name: string) => {
    mustBeDocument(e.sender)
    if (!(video instanceof Uint8Array) || !video.length) throw new Error('The video is empty')
    if (video.length > MAX_RECORDING) throw new Error('The video is too large')
    const path = await askPath(BrowserWindow.fromWebContents(e.sender)!, `${name}.webm`, [
      { name: 'WebM video', extensions: ['webm'] },
    ])
    if (path) await writeFile(path, video)
    return path
  })
}
