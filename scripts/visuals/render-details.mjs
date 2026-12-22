// What renders show besides the model, and what happens when something goes wrong.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { near, viewportKit } from './kit.mjs'
import { answerDialogs, block, editor, mean, paint, rendered, waitLong } from './render.mjs'

const quick = { width: 64, height: 64, samples: 8, bounces: 2, dpi: 72, denoise: false }

export async function renderDetails(context) {
  const { js, click, wait, temp } = context
  console.log('Visuals smoke: render details')
  const kit = await viewportKit(context)
  const { frame, nav, noErrors, store } = kit
  const edit = editor(kit)
  await block(context, kit)
  await edit('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: paint([0.5, 0.5, 0.5]),
  })

  let r = null
  /** Send the job from the panel; false if the panel refuses it. */
  const send = async (settings) => {
    await edit('display.render.set', { ...quick, time_limit: 0, ...settings })
    await click('Evaluate')
    await click('Render')
    await wait(() => js(`!!document.querySelector('.panel .primary')`), 'the render panel')
    // So that the last picture isn't taken for this one.
    await r?.js(`window.__openforgeTracer.progress = { state: 'old' }, void 0`)
    await js(`document.querySelector('.panel .primary').click()`)
  }
  const render = async (settings) => {
    await send(settings)
    await wait(() => js(`!document.querySelector('.panel')`), 'the job is sent')
    r = await rendered()
    return r.read()
  }

  // ---- The surroundings without perspective, as the viewport shows them ----
  await edit('display.options.set', { realistic: true })
  await edit('display.scene.set', {
    scene: {
      name: 'Hills',
      environment: 'outdoor',
      environment_rotation: 0.7,
      background: { type: 'environment' },
      floor: false,
    },
  })
  const pose = { position: [230, 60, 260], target: [30, 20, 10], up: [0, 1, 0], height: 240 }
  await edit('display.camera.add', { name: 'Hills', pose })
  const hills = await store('s.snapshot.display.cameras[0].id')
  const picture = await render({ camera: hills })
  await r.shot('render-environment')
  await nav(`(v.goToPose(${JSON.stringify(pose)}), true)`)
  await kit.pose()
  // Places in the render's square from -1 to 1, clear of the model.
  const places = [
    [-0.8, 0.8],
    [0.8, 0.8],
    [0, 0.85],
    [-0.85, 0],
    [0.85, 0],
    [-0.8, -0.8],
    [0.8, -0.8],
  ]
  const shown = await nav(`(() => {
    e.draw()
    const gl = e.renderer.getContext(), [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight]
    return ${JSON.stringify(places)}.map(([x, y]) => {
      const b = new Uint8Array(4)
      gl.readPixels(Math.floor(w / 2 + (x * h) / 2), Math.floor(((y + 1) * h) / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return [...b]
    })
  })()`)
  const drawn = places.map(([x, y]) =>
    mean(picture, Math.round(32 + 32 * x), Math.round(32 - 32 * y), 0),
  )
  const spread = [0, 1, 2].map(
    (c) => Math.max(...drawn.map((p) => p[c])) - Math.min(...drawn.map((p) => p[c])),
  )
  assert.ok(Math.max(...spread) > 30, `not one flat colour: ${JSON.stringify(drawn)}`)
  drawn.forEach((p, i) =>
    [0, 1, 2].forEach((c) =>
      near(
        p[c],
        shown[i][c],
        14,
        `the surroundings at ${places[i]}, ${JSON.stringify([p, shown[i]])}`,
      ),
    ),
  )
  await edit('display.options.set', { realistic: false })

  // ---- Lights without shadows, and floors without ----
  const ground = {
    name: 'Ground',
    environment: 'soft_box',
    environment_intensity: 0.1,
    background: { type: 'color', color: [0.7, 0.7, 0.7] },
    floor: true,
    floor_shadows: true,
    floor_reflectivity: 0,
  }
  await edit('display.scene.set', { scene: ground })
  const lights = await store('s.snapshot.display.lights.map((l) => l.id)')
  await edit('display.light.delete', { ids: lights })
  await edit('display.light.add', {
    name: 'Low',
    kind: { type: 'directional', direction: [1, 1, 0] },
    intensity: 1,
    shadows: true,
  })
  const low = await store('s.snapshot.display.lights[0].id')
  await edit('display.camera.add', {
    name: 'Above',
    pose: { position: [30, 300, 10], target: [30, 0, 10], up: [0, 0, -1], height: 160 },
  })
  const above = await store('s.snapshot.display.cameras[1].id')
  /** The floor in the block's shadow, to the left of it, and in the light, to the right. */
  const floor = async (name) => {
    const image = await render({ camera: above, samples: 24 })
    await r.shot(name)
    return [-15, 85].map((x) => mean(image, Math.round(32 + (x - 30) * 0.4), 32, 3)[0])
  }
  const cast = await floor('render-shadow')
  assert.ok(cast[0] < cast[1] - 40, `a shadow: ${cast}`)
  await edit('display.light.update', { id: low, shadows: false })
  const none = await floor('render-no-shadow')
  near(none[0], none[1], 20, 'a light without shadows casts none')
  near(none[1], cast[1], 15, 'and is as bright')
  await edit('display.light.update', { id: low, shadows: true })
  await edit('display.scene.set', {
    scene: { ...ground, floor_shadows: false, floor_reflectivity: 0.05 },
  })
  const clear = await floor('render-no-floor-shadow')
  near(clear[0], clear[1], 20, 'a floor without shadows catches none')

  // ---- Too large ----
  await send({ camera: above, width: 8192, height: 8192 })
  await wait(
    () => js(`document.querySelector('.panel')?.innerText.includes('67 megapixels')`),
    'the panel says that it is too large',
  )
  await js(`document.querySelector('.panel [aria-label="Cancel"], .panel .cancel').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'closed')

  // Nor does the main process take such pictures, before it asks anything.
  const answers = answerDialogs([])
  try {
    const refuse = (method, image, why) =>
      assert.rejects(
        r.js(
          `window.openforgeRender.${method}({ name: 'x', format: 'png', dpi: 72, ...${image} })`,
        ),
        why,
        `${method} ${image}`,
      )
    for (const method of ['saveImage', 'copyImage']) {
      await refuse(
        method,
        '{ width: 20000, height: 16, pixels: new Uint8Array(4) }',
        /at most 16384/,
      )
      await refuse(method, '{ width: 9000, height: 9000, pixels: new Uint8Array(4) }', /megapixels/)
      await refuse(method, '{ width: 2, height: 2, pixels: new Uint8Array(4) }', /incomplete/)
      await refuse(method, `{ width: 2, height: 2, pixels: 'x'.repeat(16) }`, /incomplete/)
    }
    await assert.rejects(js(`window.openforge.saveRecording('x', 'x')`), /empty/)
    assert.deepEqual(answers.offered, [], 'no dialog was shown')
  } finally {
    answers.restore()
  }

  // ---- A name without its extension doesn't replace a file unasked ----
  await render({ camera: above, samples: 1 })
  const [old, other] = [join(temp, 'bracket.v2.png'), join(temp, 'other.png')]
  writeFileSync(old, 'old')
  let workers = 0
  const count = () => workers++
  process.on('worker', count)
  const asked = answerDialogs([join(temp, 'bracket.v2'), other, join(temp, 'bracket.v2')])
  try {
    asked.replies.push('Cancel', 'Replace')
    await r.press('Save…')
    await r.says('Saved other.png')
    assert.deepEqual(asked.questions, ['bracket.v2.png already exists. Replace it?'])
    assert.equal(asked.offered[1], old, 'asked again for a name')
    assert.equal(readFileSync(old, 'utf8'), 'old', 'the file is as it was')
    assert.equal(workers, 1, 'encoded on a thread of its own')
    await r.press('Save…')
    await r.says('Saved bracket.v2.png')
    assert.deepEqual(readFileSync(old), readFileSync(other), 'replaced when told to')
  } finally {
    asked.restore()
    process.off('worker', count)
  }

  // ---- An image that can't be read: nothing of the others is left behind ----
  const images = await r.js(`(async () => {
    const make = window.createImageBitmap, close = ImageBitmap.prototype.close
    const n = { opened: 0, closed: 0 }
    window.createImageBitmap = async (...a) => {
      const bitmap = await make.apply(window, a)
      // Later than the one that fails.
      await new Promise((resolve) => setTimeout(resolve, 200))
      n.opened++
      return bitmap
    }
    ImageBitmap.prototype.close = function () { n.closed++; close.call(this) }
    const g = new OffscreenCanvas(4, 4)
    g.getContext('2d').fillRect(0, 0, 4, 4)
    const bytes = new Uint8Array(await (await g.convertToBlob()).arrayBuffer())
    const job = await window.openforgeRender.renderJob()
    const image = (bytes) => ({ mime: 'image/png', bytes })
    job.images = { good: image(bytes), bad: image(new Uint8Array(9)) }
    await window.__openforgeTracer.start(job)
    await new Promise((resolve) => setTimeout(resolve, 400))
    window.createImageBitmap = make
    ImageBitmap.prototype.close = close
    return { ...n, ...window.__openforgeTracer.progress }
  })()`)
  assert.equal(images.state, 'failed')
  assert.match(images.error, /image .* could not be read/)
  assert.deepEqual([images.opened, images.closed], [1, 1])

  // ---- The graphics card gives up: the window can render again ----
  await r.js(
    `window.__openforgeTracer.canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`,
  )
  await waitLong(async () => (await r.progress()).error?.includes('gave up'), 'the context is lost')
  await r.press('Render Again')
  await waitLong(async () => (await r.progress()).state !== 'failed', 'another start')
  await rendered()
  assert.equal(await r.js(`document.querySelectorAll('.render-stage canvas').length`), 1)

  // ---- A new job brings a minimized window back ----
  let restored = 0
  r.win.isMinimized = () => true
  r.win.restore = () => restored++
  await render({ camera: above, samples: 1 })
  assert.equal(restored, 1)

  // The window leads nowhere else.
  const page = r.win.webContents.getURL()
  assert.equal(await r.js(`window.open('about:blank') === null`), true, 'no more windows')
  await r.js(`location.href = 'https://example.invalid/', void 0`)
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(r.win.webContents.getURL(), page)

  r.win.destroy()
  await frame()
  await noErrors('render details')
}
