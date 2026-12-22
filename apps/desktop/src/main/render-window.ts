/**
 * Render windows: each path traces one document in a process and GPU context
 * of its own, so a long render never holds up modelling. The document's
 * window sends the job; the render window fetches it, and can only save or
 * copy the picture. It has no core.
 */
import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  BrowserWindow,
  ClipboardItem,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  type WebContents,
} from 'electron'
import type { ImageFormat, RenderedImage } from '../shared/render'
import { type Picture, bitmap, encodeBmp, encodePng, encodeTiff, jpegWithDpi } from './image-encode'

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

async function encode(format: ImageFormat, picture: Picture): Promise<Buffer> {
  switch (format) {
    case 'png':
      return encodePng(picture)
    case 'tiff':
      return encodeTiff(picture)
    case 'bmp':
      return encodeBmp(picture)
    case 'jpeg': {
      const { width, height, dpi } = picture
      const image = nativeImage.createFromBitmap(bitmap(picture), { width, height })
      return jpegWithDpi(image.toJPEG(95), dpi)
    }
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
    windows.set(id, { win, job })
    win.on('closed', () => windows.delete(id))
    options.load(win, 'render.html')
  })

  ipcMain.handle('render:job', (e) => renderOf(e.sender).job)

  ipcMain.handle('render:save', async (e, image: RenderedImage) => {
    const { win } = renderOf(e.sender)
    const first = FORMATS[image.format] ? image.format : 'png'
    const others = (Object.keys(FORMATS) as ImageFormat[]).filter((f) => f !== first)
    const r = await dialog.showSaveDialog(win, {
      defaultPath: `${image.name}.${FORMATS[first].extensions[0]}`,
      filters: [first, ...others].map((f) => FORMATS[f]),
    })
    if (r.canceled || !r.filePath) return null
    const extension = extname(r.filePath).slice(1).toLowerCase()
    const format = [first, ...others].find((f) => FORMATS[f].extensions.includes(extension))
    const path = format ? r.filePath : `${r.filePath}.${FORMATS[first].extensions[0]}`
    await writeFile(path, await encode(format ?? first, image))
    return path
  })

  ipcMain.handle('render:copy', async (e, image: RenderedImage) => {
    renderOf(e.sender)
    const png = new Blob([Uint8Array.from(await encodePng(image))], { type: 'image/png' })
    await clipboard.write([new ClipboardItem({ 'image/png': png })])
  })

  ipcMain.handle('recording:save', async (e, video: Uint8Array, name: string) => {
    mustBeDocument(e.sender)
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender)!, {
      defaultPath: `${name}.webm`,
      filters: [{ name: 'WebM video', extensions: ['webm'] }],
    })
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, video)
    return r.filePath
  })
}
