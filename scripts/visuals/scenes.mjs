// Scenes, lights, and the realistic and cartoon displays.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { near, viewportKit } from './kit.mjs'

/** Drawn small: software rendering takes seconds for a large picture with all effects. */
export async function scenes(context) {
  const { win } = context
  const size = win.getContentSize()
  win.setContentSize(820, 620)
  try {
    await context.js('new Promise((resolve) => setTimeout(resolve, 200))')
    await inSmallWindow(context)
  } finally {
    win.setContentSize(...size)
  }
}

async function inSmallWindow(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: scenes, lights, realistic and cartoon displays')
  const kit = await viewportKit(context)
  const { frame, nav, noErrors, pose, shot, store } = kit
  /** Turn the view, and wait for the shadows and reflections a slow turn leaves out. */
  const view = async (name) => {
    await kit.view(name)
    await wait(() => nav('e.stage.quality.full'), 'all effects')
  }
  const edit = async (method, params) => {
    await store(
      `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
    )
    await frame()
  }
  const options = (change) => edit('display.options.set', change)
  const scene = (change) => edit('display.scene.set', change)
  const display = () => store('(s.assembly ?? s.snapshot).display')
  /** Average RGBA of 9 x 9 pixels around model points. */
  const colors = (points) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      return ${JSON.stringify(points)}.map((p) => {
        const s = e.toScreen(v.target.clone().set(...p))
        const b = new Uint8Array(324)
        gl.readPixels(Math.floor(s.x * r) - 4, Math.floor((e.viewSize.height - s.y) * r) - 4, 9, 9, gl.RGBA, gl.UNSIGNED_BYTE, b)
        return [0, 1, 2, 3].map((k) => { let t = 0; for (let i = k; i < 324; i += 4) t += b[i]; return t / 81 })
      })
    })()`)
  const color = async (point) => (await colors([point]))[0]
  const grey = async (point) => {
    const [r, g, b] = await color(point)
    return (r + g + b) / 3
  }
  /** RGBA at a place in the view, from 0 to 1, the bottom left first. */
  const at = (x, y) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), b = new Uint8Array(4)
      gl.readPixels(Math.floor(${x} * gl.drawingBufferWidth), Math.floor(${y} * gl.drawingBufferHeight), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return [...b]
    })()`)
  /** The whole picture, as a number. */
  const picture = () =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const b = new Uint8Array(4 * w * h)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b)
      let n = 0
      for (const x of b) n = (Math.imul(n, 31) + x) | 0
      return n
    })()`)
  const apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))

  // A step 10 high with a wall at one end, and a round bar lying over it.
  await store(`s.newDoc().then(() => true)`)
  for (const [op, merge] of [
    [{ op: 'rectangle', a: [0, 0], b: [60, 10] }, false],
    [{ op: 'rectangle', a: [0, 10], b: [10, 45] }, true],
    [{ op: 'add_circle', center: { at: [48, 25] }, radius: 9 }, false],
  ]) {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 40 }, merge },
    })
  }
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  await options({ style: 'shaded' })
  await view('iso')
  const mesh = await nav('e.body.mesh.geometry.uuid')
  const plain = await picture()
  assert.equal((await at(0.02, 0.98))[3], 0, "no scene: the theme's own background")
  assert.ok(await nav('e.headlight.visible'), "no scene: the app's light")
  await shot('scene-none')

  // ---- Every library scene ----
  const library = await call('display.scene.library')
  const seen = new Map()
  for (const { name, background, environment } of library.scenes) {
    await scene({ library: name })
    assert.equal(await nav('e.stage.environment.name'), environment, `${name}: environment`)
    const [top, bottom] = [await at(0.02, 0.98), await at(0.02, 0.02)]
    assert.ok(top[3] === 255 && bottom[3] === 255, `${name}: a background`)
    if (background.type === 'gradient') {
      const mixed = (y) => background.bottom.map((c, i) => 255 * (c + (background.top[i] - c) * y))
      // The floor's shadow does not reach the corners.
      assert.ok(apart(top.slice(0, 3), mixed(0.98)) < 4, `${name}: top ${top}`)
    }
    seen.set(name, await picture())
    await shot(`scene-${name.toLowerCase().replaceAll(' ', '-')}`)
  }
  assert.equal(new Set(seen.values()).size, library.scenes.length, 'each looks its own way')
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'the model was not sent again')
  await store(`s.run('doc.undo').then(() => true)`)
  await frame()
  assert.equal((await display()).scene.name, library.scenes.at(-2).name, 'a scene is undone')
  assert.equal(await picture(), seen.get(library.scenes.at(-2).name), 'and looks as before')

  await scene({ scene: null })
  assert.equal(await picture(), plain, 'without a scene all is as it was')

  // ---- Background ----
  const studio = library.scenes.find((s) => s.name === 'Studio')
  const set = (change) => scene({ scene: { ...studio, ...change } })
  await set({ background: { type: 'color', color: [0.2, 0.6, 0.4] } })
  assert.ok(apart(await at(0.5, 0.98), [51, 153, 102, 255]) <= 2, 'a colour')
  await set({ background: { type: 'image', image: { type: 'builtin', name: 'wood_oak' } } })
  await wait(() => nav('e.textures.loading === 0'), 'the image')
  await frame()
  const wood = await at(0.02, 0.98)
  assert.ok(wood[3] === 255 && wood[0] > wood[2] + 15, `an image: ${wood}`)
  await shot('scene-image')
  const around = { background: { type: 'environment' }, environment: 'warehouse', floor: false }
  await set(around)
  const facing = await picture()
  await set({ ...around, environment_rotation: 1 })
  assert.notEqual(await picture(), facing, 'the environment turns')
  await set({ ...around, environment_intensity: 0.4 })
  await shot('scene-dim')
  await set({ background: { type: 'none' } })
  assert.equal((await at(0.02, 0.98))[3], 0, 'none')

  // ---- Floor, from above with the light from one side ----
  const side = { type: 'directional', direction: [-0.6, 1, 0] }
  const { lights } = await display()
  await edit('display.light.delete', { ids: lights.map((l) => l.id) })
  assert.deepEqual((await display()).lights, [], 'no lights')
  await edit('display.light.add', { kind: side, name: 'Side', shadows: true })
  const lamp = (await display()).lights[0].id
  const white = { background: { type: 'color', color: [1, 1, 1] } }
  await set(white)
  await view('top')
  const shaded = [64, 0, 20]
  const open = [-6, 0, 20]
  assert.ok((await grey(shaded)) < 200, `a shadow on the floor: ${await grey(shaded)}`)
  assert.ok((await grey(open)) > 250, 'and light beside it')
  await shot('scene-floor-shadow')
  await set({ ...white, floor_shadows: false })
  assert.ok((await grey(shaded)) > 250, 'floor without shadows')
  await set({ ...white, floor: false })
  assert.ok((await grey(shaded)) > 250, 'no floor')
  await edit('display.light.update', { id: lamp, shadows: false })
  await set(white)
  assert.ok((await grey(shaded)) > 250, 'a light without shadows')
  await edit('display.light.update', { id: lamp, shadows: true })

  // The reflection, seen from the front a little from above, below the model.
  await view('iso')
  const below = [60, -8, 40]
  await set({ ...white, floor_shadows: false })
  const bare = await grey(below)
  await set({ ...white, floor_shadows: false, floor_reflectivity: 0.8 })
  const mirrored = await grey(below)
  assert.ok(bare > 250 && mirrored < 235, `a reflection: ${bare} to ${mirrored}`)
  await shot('scene-reflection')

  // ---- Realistic display ----
  await set({ ...white, floor_shadows: false })
  await view('top')
  const dark = [20, 10, 20]
  const lit = [34, 10, 20]
  const before = await colors([dark, lit])
  near(before[0][0], before[1][0], 12, 'no shadows on the model yet')
  // Its wall now stands between the light and the step.
  await options({ realistic: true })
  assert.ok((await grey(dark)) < (await grey(lit)) - 25, 'the model shades itself')
  await shot('realistic-top')
  await edit('display.light.update', { id: lamp, shadows: false })
  await view('iso')
  await wait(() => nav('e.stage.quality.full'), 'all effects')
  // The corner under the wall, and a spot in the open.
  const corner = [11, 10, 30]
  const flat = [24, 10, 38]
  const full = await colors([corner, flat])
  await shot('realistic-occlusion')
  // Slow frames while moving leave the effects out, and stillness brings them back.
  // The timer that restores them runs in the page, so take the picture in one go.
  const without = await nav(`(() => {
    const now = performance.now()
    for (let i = 8; i >= 0; i--) e.stage.frame(now - i * 100, true)
    if (e.stage.quality.full) return null
    e.draw()
    const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
    return ${JSON.stringify([corner, flat])}.map((p) => {
      const s = e.toScreen(v.target.clone().set(...p)), b = new Uint8Array(4)
      gl.readPixels(Math.floor(s.x * r), Math.floor((e.viewSize.height - s.y) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return [...b]
    })
  })()`)
  assert.ok(without, 'dropped while slow')
  assert.ok(full[0][0] < without[0][0] - 8, `corners darken: ${full[0]} from ${without[0]}`)
  near(full[1][0], without[1][0], 8, 'open faces do not')
  await wait(() => nav('e.stage.quality.full'), 'the effects come back when still')
  await edit('display.light.update', { id: lamp, shadows: true })

  await scene({ library: 'Warehouse' })
  await view('iso')
  await shot('realistic-iso')
  await store(`(s.setView('front'), true)`)
  await pose()
  await options({ perspective: true })
  await view('iso')
  await shot('realistic-perspective')
  await options({ perspective: false })

  // ---- Cartoon display ----
  await options({ realistic: false })
  await scene({ library: 'Studio' })
  await view('top')
  /** Different greys across the bar, and how dark its silhouette is. */
  const bar = async () => {
    const across = await colors(
      Array.from({ length: 30 }, (_, i) => [40.5 + (15 * i) / 29, 34, 20]),
    )
    return new Set(across.map((c) => Math.round(c[1] / 3))).size
  }
  const ends = async () => {
    const found = await nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      const s = e.toScreen(v.target.clone().set(57, 25, 20)), b = new Uint8Array(4 * 13)
      gl.readPixels(Math.floor(s.x * r) - 6, Math.floor((e.viewSize.height - s.y) * r), 13, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return Math.min(...Array.from({ length: 13 }, (_, i) => b[4 * i]))
    })()`)
    return found
  }
  const smooth = { tones: await bar(), end: await ends() }
  await options({ cartoon: true })
  const banded = { tones: await bar(), end: await ends() }
  assert.ok(smooth.tones > 2 * banded.tones, `bands: ${smooth.tones} to ${banded.tones}`)
  assert.ok(banded.end < 60 && smooth.end > 80, `outlines: ${smooth.end} to ${banded.end}`)
  await view('iso')
  await shot('cartoon')
  await options({ cartoon: false })

  // ---- The sun, placed by the core ----
  const sun = {
    type: 'sun',
    latitude: 40,
    longitude: -105,
    time: '2026-06-21T15:00',
    utc_offset: -6,
  }
  await edit('display.light.add', { kind: sun, shadows: true })
  const { direction } = await call('display.sun', {
    latitude: 40,
    longitude: -105,
    time: sun.time,
    utc_offset: -6,
  })
  const placed = await nav(`(() => {
    const l = e.stage.lights.children.filter((l) => l.isDirectionalLight).at(-1)
    return l.position.clone().sub(l.target.position).normalize().toArray()
  })()`)
  assert.ok(apart(placed, direction) < 1e-3, `the sun: ${placed}, ${direction}`)
  const up = await nav('e.stage.lights.children.filter((l) => l.isDirectionalLight).length')
  const sunId = (await display()).lights.at(-1).id
  await edit('display.light.update', { id: sunId, kind: { ...sun, time: '2026-06-21T23:30' } })
  const down = await nav('e.stage.lights.children.filter((l) => l.isDirectionalLight).length')
  assert.equal(down, up - 1, 'no sun at night')
  await edit('display.light.delete', { ids: [sunId] })
  // One of each other kind.
  await edit('display.light.add', { kind: { type: 'ambient' } })
  await edit('display.light.add', {
    kind: { type: 'point', position: [80, 60, 60] },
    color: [1, 0.5, 0.3],
    shadows: true,
  })
  await edit('display.light.add', {
    kind: {
      type: 'spot',
      position: [-40, 90, 80],
      target: [30, 10, 20],
      angle: 0.4,
      penumbra: 0.4,
    },
    color: [0.4, 0.6, 1],
    shadows: true,
  })
  await options({ realistic: true })
  await shot('scene-lights')
  assert.deepEqual(
    await nav(`e.stage.lights.children.filter((l) => l.isLight).map((l) => l.type)`),
    ['DirectionalLight', 'AmbientLight', 'PointLight', 'SpotLight'],
  )
  await options({ realistic: false })

  // ---- The panels ----
  const choose = async (label, text) => {
    const find = `[...document.querySelectorAll('label')].find((l) => l.firstElementChild?.textContent === ${JSON.stringify(label)})?.querySelector('select')`
    await wait(() => js(`!!${find}`), label)
    await js(`(() => {
      const el = ${find}
      el.value = [...el.options].find((o) => o.textContent === ${JSON.stringify(text)}).value
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
  }
  /** Drag a slider to some values, and let go at the last. */
  const slide = (label, values, release) =>
    js(`(() => {
      const el = [...document.querySelectorAll('.live-slider')].find((l) => l.firstElementChild.textContent === ${JSON.stringify(label)}).querySelector('input')
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      for (const v of ${JSON.stringify(values)}) {
        set.call(el, v)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      if (${release}) el.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
  await click('Scene')
  await choose('Scene', 'Outdoor')
  await wait(async () => (await display()).scene.name === 'Outdoor', 'the scene is chosen')
  await frame()
  const revision = await store('s.snapshot.revision')
  await slide('Brightness', [0.5, 1.2, 0.4], false)
  await frame()
  near(await nav('e.scene.environmentIntensity'), 0.4, 1e-6, 'shown while dragging')
  assert.equal(await store('s.snapshot.revision'), revision, 'but not stored')
  await slide('Brightness', [0.6], true)
  await wait(async () => (await display()).scene.environment_intensity === 0.6, 'stored once')
  assert.equal(await store('s.snapshot.revision'), revision + 1, 'as one edit')
  await shot('scene-panel')
  await js(`document.activeElement?.blur()`)
  await store(`(s.openPanel({ type: 'lights' }), true)`)
  const count = (await display()).lights.length
  await choose('Add a light', 'Sun')
  await wait(async () => (await display()).lights.length === count + 1, 'a sun is added')
  await wait(() => js(`!!document.querySelector('[data-sun]')`), "the sun's settings")
  await shot('lights-panel')
  await store(`s.closePanel().then(() => true)`)

  const path = join(temp, 'visuals-scene.ofp')
  await call('doc.save', { path })

  // ---- An assembly ----
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const x of [0, 90])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await store(`(s.selectComponents([]), true)`)
  await scene({ library: 'Studio' })
  await options({ realistic: true, style: 'shaded' })
  await view('top')
  await shot('scene-assembly')
  // The default key light comes from +X +Z: the wall shades the floor behind it.
  assert.ok(
    (await grey([-8, 0, 10])) < (await grey([-8, 0, 50])) - 20,
    'components cast shadows on the floor',
  )
  await options({ realistic: false, cartoon: true })
  await view('iso')
  await shot('cartoon-assembly')

  // A new part looks as parts always did.
  await store(`s.newDoc().then(() => true)`)
  await frame()
  assert.ok(await nav('e.headlight.visible && !e.stage.background.object.visible'), 'a new part')
  await noErrors('scenes')
}
