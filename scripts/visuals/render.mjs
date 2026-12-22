// Renders in their own window, video of the graphics area, and the sun's shadows.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, clipboard, dialog, nativeImage } from 'electron'
import { decodeBmp, decodePng, decodeTiff, jpegDpi } from './images.mjs'
import { near, viewportKit } from './kit.mjs'

export const paint = (color, more = {}) => ({ name: 'Paint', color, roughness: 0.8, ...more })

/** Software rendering takes its time. */
export const waitLong = async (fn, label, seconds = 120) => {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Timed out: ${label}`)
}

export const editor = (kit) => async (method, params) => {
  await kit.store(
    `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
  )
  // The store shows errors as toasts.
  assert.deepEqual(await kit.store(`s.toasts.filter((t) => t.kind === 'error')`), [], method)
  await kit.frame()
}

/** A block 60 × 40 × 20 with a corner at the origin, and its faces by centroid. */
export async function block({ call, wait }, { store }) {
  await store(`s.run('doc.new').then(() => true)`)
  const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 } },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 1'), 'a body')
  const { faces } = await call('doc.topology')
  return (...at) => faces.find((f) => f.centroid.every((c, i) => Math.abs(c - at[i]) < 0.1)).ref
}

/** The document's render window, once a new render in it has ended. */
export async function rendered(state = 'done') {
  const find = () =>
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('render.html'))
  await waitLong(() => find(), 'the render window')
  const win = find()
  const js = (code) => win.webContents.executeJavaScript(code, true)
  const progress = () => js('window.__openforgeTracer?.progress')
  await waitLong(
    async () => {
      const p = await progress()
      if (p?.state === 'failed') throw new Error(`The render failed: ${p.error}`)
      return p?.state === state
    },
    `the render is ${state}`,
    300,
  )
  const read = async () => {
    const { width, height, data } = await js(`(() => {
      const t = window.__openforgeTracer, bytes = t.pixels()
      let data = ''
      for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return { width: t.canvas.width, height: t.canvas.height, data: btoa(data) }
    })()`)
    return { width, height, pixels: new Uint8Array(Buffer.from(data, 'base64')) }
  }
  const press = async (label) => {
    const button = `[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`
    await waitLong(() => js(`${button}?.disabled === false`), label)
    await js(`${button}.click()`)
  }
  const says = (text) =>
    waitLong(
      () =>
        js(`document.querySelector('.render-status').innerText.includes(${JSON.stringify(text)})`),
      text,
    )
  const shot = async (name) => {
    const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
    if (!base) return
    writeFileSync(
      base.replace(/\.png$/, '') + `-visuals-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  return { win, js, progress, read, press, says, shot }
}

/** Answer the next save dialogs with these paths; null cancels. */
export function answerDialogs(paths) {
  const [save, message] = [dialog.showSaveDialog, dialog.showMessageBox]
  const seen = { offered: [], questions: [], replies: [] }
  dialog.showSaveDialog = async (_win, { defaultPath }) => {
    seen.offered.push(defaultPath)
    const filePath = paths.shift() ?? null
    return { canceled: !filePath, filePath: filePath ?? '' }
  }
  dialog.showMessageBox = async (_win, { message, buttons }) => {
    seen.questions.push(message)
    return { response: buttons.indexOf(seen.replies.shift() ?? 'Cancel') }
  }
  seen.restore = () => Object.assign(dialog, { showSaveDialog: save, showMessageBox: message })
  return seen
}

/** The mean colour of a square of 2r + 1 pixels. */
export const mean = ({ width, pixels }, x, y, r = 2) => {
  const sum = [0, 0, 0, 0]
  for (let j = y - r; j <= y + r; j++)
    for (let i = x - r; i <= x + r; i++)
      for (let c = 0; c < 4; c++) sum[c] += pixels[4 * (j * width + i) + c]
  return sum.map((v) => v / (2 * r + 1) ** 2)
}

export async function renderWindow(context) {
  const { js, call, click, wait, win, temp, saveAs } = context
  console.log('Visuals smoke: render window')
  const kit = await viewportKit(context)
  const { noErrors, shot, store, view } = kit
  const edit = editor(kit)
  const faceAt = await block(context, kit)
  const top = faceAt(30, 20, 20)

  // A red block with a decal of a checker, on a plain blue ground.
  await edit('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: paint([0.8, 0.02, 0.02]),
  })
  await edit('appearance.decal.add', {
    faces: [top],
    image: { type: 'builtin', name: 'checker' },
    mapping: { kind: 'projection', origin: [45, 20, 20], size: [20, 20] },
  })
  await edit('display.scene.set', {
    scene: {
      name: 'Blue',
      environment: 'studio',
      background: { type: 'color', color: [0.1, 0.2, 0.9] },
    },
  })
  // The front, 80 mm high in the picture, about the middle of the block.
  await edit('display.camera.add', {
    name: 'Front',
    pose: { position: [30, 20, 300], target: [30, 20, 10], up: [0, 1, 0], height: 80 },
  })
  const camera = await store('s.snapshot.display.cameras[0].id')
  const quick = { camera, width: 64, height: 64, samples: 4, bounces: 2, dpi: 300, denoise: true }
  await edit('display.render.set', { ...quick, time_limit: 0 })

  const open = async (format) => {
    await click('Evaluate')
    await click('Render')
    await wait(() => js(`!!document.querySelector('.panel .primary')`), 'the render panel')
    if (format) {
      await js(`(() => {
        const select = [...document.querySelectorAll('.panel select')].find((s) => [...s.options].some((o) => o.value === 'tiff'))
        select.value = ${JSON.stringify(format)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await shot('render-panel')
    }
    await js(`document.querySelector('.panel .primary').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), 'the job is sent')
  }
  await open('tiff')
  const r = await rendered()
  assert.equal(await store('s.snapshot.display.render.format'), 'tiff', 'the panel stores settings')
  assert.equal((await r.progress()).samples, 4)
  assert.notEqual(r.win.webContents.getOSProcessId(), win.webContents.getOSProcessId())
  assert.deepEqual(
    await r.js(
      '[typeof require, typeof process, typeof window.openforge, Object.keys(window.openforgeRender).sort().join()]',
    ),
    ['undefined', 'undefined', 'undefined', 'copyImage,onMenu,onRenderJob,renderJob,saveImage'],
    'sandboxed',
  )
  await r.says('Done: 4 of 4 samples')
  await r.shot('render-window')

  // 0.8 pixels a mm, the middle of the block in the middle.
  const picture = await r.read()
  assert.deepEqual([picture.width, picture.height], [64, 64])
  const at = (x, y, size) =>
    mean(picture, Math.round(32 + (x - 30) * 0.8), Math.round(32 - (y - 20) * 0.8), size)
  const red = at(12, 20)
  assert.ok(red[0] > 80 && red[0] > 2 * Math.max(red[1], red[2]), `the block is red: ${red}`)
  const ground = at(30, 55)
  ;[26, 51, 230, 255].forEach((v, i) => near(ground[i], v, 2, `the ground, ${i}`))
  const squares = [
    [40, 15],
    [50, 15],
    [40, 25],
    [50, 25],
  ].map(([x, y]) => at(x, y)[1])
  assert.ok(Math.abs(squares[0] - squares[1]) > 60, `the decal: ${squares}`)
  assert.ok(Math.abs(squares[0] - squares[2]) > 60, `the decal: ${squares}`)
  near(squares[0], squares[3], 40, 'the decal repeats')

  // Every kind of file holds the picture, by the name it is given.
  const files = [
    ['tiff', decodeTiff],
    ['png', decodePng],
    ['bmp', decodeBmp],
  ]
  for (const [extension, decode] of files) {
    const path = join(temp, `render.${extension}`)
    saveAs(path)
    await r.press('Save…')
    await r.says(`Saved render.${extension}`)
    const file = decode(readFileSync(path))
    assert.deepEqual([file.width, file.height], [64, 64], extension)
    assert.deepEqual(file.pixels, picture.pixels, `${extension}: pixels`)
    near(file.dpi, 300, 0.02, `${extension}: dpi`)
  }
  const path = join(temp, 'render.jpg')
  saveAs(path)
  await r.press('Save…')
  await r.says('Saved render.jpg')
  assert.equal(jpegDpi(readFileSync(path)), 300)
  const jpeg = nativeImage.createFromPath(path)
  assert.deepEqual(jpeg.getSize(), { width: 64, height: 64 })
  // BGRA.
  const [b, , rr] = jpeg.toBitmap().subarray(4 * (32 * 64 + 18))
  assert.ok(rr > 80 && rr > 2 * b, `the JPEG is red there: ${rr}, ${b}`)

  await clipboard.clear()
  await r.press('Copy')
  await r.says('Copied')
  assert.ok(await clipboard.has('image/png'), 'a picture on the clipboard')

  // A long render goes on beside the document, and stops when told to, keeping what it has.
  await edit('display.render.set', { ...quick, samples: 5000, width: 96, height: 64 })
  await open()
  await waitLong(async () => {
    const p = await r.progress()
    return p.state === 'rendering' && p.samples >= 1
  }, 'the first samples')
  await call('doc.info')
  await view('iso')
  assert.equal((await r.progress()).state, 'rendering', 'the document is free meanwhile')
  await r.press('Stop')
  await rendered('stopped')
  const stopped = await r.progress()
  assert.ok(stopped.samples >= 1 && stopped.samples < 5000, `${stopped.samples} samples`)
  assert.equal((await r.read()).width, 96)
  // And at its time limit.
  await edit('display.render.set', { ...quick, samples: 5000, time_limit: 1 })
  await open()
  await waitLong(async () => (await r.progress()).state === 'rendering', 'rendering')
  await rendered()
  const timed = await r.progress()
  assert.ok(timed.samples < 5000 && timed.seconds >= 1, JSON.stringify(timed))

  // An assembly: components where they are, one in its own colour, cut by the section, on nothing.
  const part = join(temp, 'render-part.ofp')
  await call('doc.save', { path: part })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const x of [0, 100])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(part)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await store(`(s.selectComponents([]), true)`)
  const key = await store('s.asmScene.instances[1].key')
  await edit('appearance.assign', { components: [key], appearance: paint([0.02, 0.6, 0.05]) })
  await edit('display.scene.set', {
    scene: { name: 'Clear', environment: 'studio', background: { type: 'none' }, floor: false },
  })
  await edit('display.section.set', {
    section: { planes: [{ origin: [130, 0, 0], normal: [1, 0, 0] }], caps: true },
  })
  await edit('display.camera.add', {
    name: 'Front',
    pose: { position: [80, 20, 300], target: [80, 20, 10], up: [0, 1, 0], height: 80 },
  })
  const wide = { ...quick, camera: await store('s.assembly.display.cameras[0].id'), width: 192 }
  await edit('display.render.set', wide)
  await open()
  await waitLong(
    async () => (await r.js('window.__openforgeTracer.canvas.width')) === 192,
    'the new job',
  )
  await rendered()
  const assembly = await r.read()
  await r.shot('render-assembly')
  // As before, 0.8 pixels a mm.
  const spot = (x, y) =>
    mean(assembly, Math.round(96 + (x - 80) * 0.8), Math.round(32 - (y - 20) * 0.8))
  const [first, second, away] = [spot(12, 20), spot(112, 20), spot(145, 12)]
  assert.ok(first[0] > 80 && first[0] > 2 * first[1], `the part's red: ${first}`)
  assert.ok(second[1] > 60 && second[1] > 2 * second[0], `the component's green: ${second}`)
  assert.equal(first[3], 255)
  assert.equal(away[3], 0, `cut off, and nothing behind: ${away}`)
  assert.equal(spot(80, 20)[3], 0, 'clear between them')
  r.win.destroy()
  await noErrors('render')
}

export async function recordVideo(context) {
  const { js, click, wait, temp } = context
  console.log('Visuals smoke: screen recording')
  const kit = await viewportKit(context)
  const { noErrors, nav, shot, view } = kit
  await block(context, kit)
  await click('Evaluate')
  await click('Record Video')
  await wait(() => js(`!!document.querySelector('.panel .primary')`), 'the panel')
  await js(`(() => {
    const select = document.querySelector('.panel select')
    select.value = '1280,720'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const path = join(temp, 'video.webm')
  // The first place can't be written to: the recording is kept, and may go elsewhere.
  await js(`(() => {
    window.__recordingAsked = []
    window.__recordingConfirm = window.confirm
    window.confirm = (text) => { window.__recordingAsked.push(text); return true }
  })()`)
  await js(`document.querySelector('.panel .primary').click()`)
  await wait(() => js(`!!document.querySelector('.recording-badge')`), 'recording')
  await view('front')
  await view('iso')
  await shot('recording')
  await wait(
    () => js(`!/ 0:0[01]/.test(document.querySelector('.recording-badge').innerText)`),
    'two seconds',
  )
  const answers = answerDialogs([join(temp, 'no such folder', 'video.webm'), join(temp, 'video')])
  await js(`document.querySelector('.recording-badge button').click()`)
  await wait(() => js(`document.body.innerText.includes('Saved video.webm')`), 'saved')
  answers.restore()
  const asked = await js('window.confirm = window.__recordingConfirm; window.__recordingAsked')
  assert.equal(asked.length, 1, `asked once: ${asked}`)
  assert.match(asked[0], /could not be saved.*ENOENT/)
  assert.ok(await nav('e.onDrawn === null'), 'no more copying')

  // It plays, in a window without the app's content rules: size, length, and the model on its ground.
  writeFileSync(join(temp, 'video.html'), '<video muted src="video.webm"></video>')
  const player = new BrowserWindow({ show: false })
  await player.loadFile(join(temp, 'video.html'))
  const video = await player.webContents.executeJavaScript(`(async () => {
    const v = document.querySelector('video')
    const once = (event) => new Promise((done, fail) => {
      v.addEventListener(event, done, { once: true })
      v.addEventListener('error', () => fail(new Error(v.error.message)), { once: true })
    })
    if (v.readyState < 2) await once('loadeddata')
    const seeked = once('seeked')
    v.currentTime = v.duration - 0.2
    await seeked
    const g = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext('2d')
    g.drawImage(v, 0, 0)
    const at = (x, y) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, model: at(640, 360), corner: at(8, 8) }
  })()`)
  player.destroy()
  const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
  if (base) copyFileSync(path, base.replace(/\.png$/, '') + '-visuals-recording.webm')
  assert.deepEqual([video.width, video.height], [1280, 720])
  assert.ok(video.duration >= 2 && video.duration < 120, `${video.duration} s`)
  const [model, corner] = [video.model, video.corner].map((c) => c[0] + c[1] + c[2])
  assert.ok(corner > 600 && model < corner - 60, `the model is in it: ${JSON.stringify(video)}`)
  await noErrors('recording')
}

export async function solarAccess(context) {
  const { js, call, click, wait } = context
  console.log('Visuals smoke: solar access')
  const kit = await viewportKit(context)
  const { nav, noErrors, shot, store, view } = kit
  await block(context, kit)
  // A ledge over the upper half of the front.
  const { id: ledge } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id: ledge, op: { op: 'rectangle', a: [0, 30], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: ledge, end1: { type: 'blind', depth: 26 } },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await view('iso')
  const before = await nav(
    `({ shadows: e.renderer.shadowMap.enabled, intensity: e.scene.environmentIntensity, children: e.scene.children.length })`,
  )
  await store(
    `s.editDisplay('display.light.add', { name: 'Sun', kind: { type: 'sun', latitude: 48, longitude: 11, time: '2026-06-21T12:00', utc_offset: 2 } }).then(() => true)`,
  )
  const lights = await store('s.snapshot.display.lights.length')
  await click('Evaluate')
  await click('Solar Access')
  await wait(() => js(`!!document.querySelector('.solar-time')`), 'the sun is worked out')
  const moment = () => js(`document.querySelector('.solar-time').innerText`)
  const move = (to) =>
    js(`(() => {
      const range = document.querySelector('.panel input[type=range]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, ${to})
      range.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
  assert.match(await js(`document.querySelector('.panel').innerText`), /Sunrise 05:/)
  // Noon, then evening: the sun moves from south to west, and the shadow with it.
  const sun = () =>
    nav(`(() => {
      const l = e.scene.children.flatMap((c) => c.children).find((o) => o.isDirectionalLight && o.castShadow)
      return l?.visible ? l.position.clone().sub(l.target.position).normalize().toArray() : null
    })()`)
  /** How bright the ground is at a point, 0 to 255 of shadow. */
  const shade = (p) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio(), b = new Uint8Array(4)
      const s = e.toScreen(v.target.clone().set(${p.join()}))
      gl.readPixels(Math.floor(s.x * r), Math.floor((e.viewSize.height - s.y) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return b[3]
    })()`)
  /** How bright the model is at a point, 0 to 255. */
  const tone = (p) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio(), b = new Uint8Array(4)
      const s = e.toScreen(v.target.clone().set(${p.join()}))
      gl.readPixels(Math.floor(s.x * r), Math.floor((e.viewSize.height - s.y) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return (b[0] + b[1] + b[2]) / 3
    })()`)
  await move(36)
  await kit.frame()
  assert.match(await moment(), /12:00/)
  const noon = await sun()
  assert.ok(noon[1] > 0.8 && noon[2] > 0.2, `noon in the south: ${noon}`)
  // North of the block, in its shadow, and south of it, in the sun. Seen from above.
  await view('top')
  const [north, south] = [await shade([30, 0, -5]), await shade([30, 0, 40])]
  assert.ok(north > 40 && south < 10, `shadows: ${north} north, ${south} south`)
  // The ledge shades the front beneath it, but not down to the ground.
  await view('front')
  const [under, below] = [await tone([30, 25, 20]), await tone([30, 5, 20])]
  assert.ok(under < below - 20, `the model shades itself: ${under} under the ledge, ${below} below`)
  await view('iso')
  await shot('solar-noon')
  await move(78)
  await kit.frame()
  assert.match(await moment(), /19:00/)
  const evening = await sun()
  assert.ok(evening[0] < -0.5 && evening[1] < 0.5, `evening in the west: ${evening}`)
  await shot('solar-evening')
  await js(
    `[...document.querySelectorAll('.panel button')].find((b) => b.textContent === 'Play').click()`,
  )
  const from = await moment()
  await wait(async () => (await moment()) !== from, 'time passes')
  await js(
    `[...document.querySelectorAll('.panel button')].find((b) => b.textContent === 'Pause').click()`,
  )
  await js(
    `[...document.querySelectorAll('.panel button')].find((b) => b.textContent === 'Keep as Light').click()`,
  )
  await wait(() => store(`s.snapshot.display.lights.length === ${lights + 1}`), 'the sun is kept')

  // The viewport is as it was afterwards.
  await js(`document.querySelector('.panel [aria-label="Cancel"], .panel .cancel').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'closed')
  assert.deepEqual(
    await nav(
      `({ shadows: e.renderer.shadowMap.enabled, intensity: e.scene.environmentIntensity, children: e.scene.children.length })`,
    ),
    before,
  )
  await noErrors('solar access')
}
