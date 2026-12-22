// Scenes, shadows and effects together with sections and breaks, in four viewports.
import assert from 'node:assert/strict'
import { near } from './kit.mjs'
import { paneKit } from './pane-tools.mjs'

const paint = (color) => ({ name: 'Paint', color, roughness: 0.8 })

/** Drawn small: software rendering takes seconds for a large picture with all effects. */
export async function paneScenes(context) {
  const { win } = context
  const size = win.getContentSize()
  // Odd, so that the viewports differ by a pixel.
  win.setContentSize(901, 701)
  try {
    await context.js('new Promise((resolve) => setTimeout(resolve, 200))')
    await inSmallWindow(context)
  } finally {
    win.setContentSize(...size)
  }
}

async function inSmallWindow(context) {
  const { call, wait } = context
  console.log('Visuals smoke: a scene with shadows, sections and breaks in four viewports')
  const kit = await paneKit(context)
  const { nav, store, shot, view, frame, at, strongest, extrude, activate, settled, cutsAt } = kit
  const edit = async (method, params) => {
    await store(
      `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
    )
    await frame()
    await wait(() => nav('e.stage.quality.full'), 'all effects')
  }
  const grey = async (p) => (await at(p)).slice(0, 3).reduce((s, c) => s + c / 3, 0)

  // Two green blocks, 40 high.
  await store(`s.newDoc().then(() => true)`)
  await extrude([{ op: 'rectangle', a: [0, 0], b: [60, 40] }], 20)
  await extrude([{ op: 'rectangle', a: [80, 0], b: [100, 40] }], 20)
  await call('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: paint([0.02, 0.6, 0.05]),
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two blocks')
  const block = await store('s.scene.bodies[1].id')

  // Light from behind and above: shadows fall to the front, as long as the blocks are high.
  const { scenes } = await call('display.scene.library')
  const studio = {
    ...scenes.find((s) => s.name === 'Studio'),
    background: { type: 'color', color: [0.9, 0.9, 0.9] },
    floor_reflectivity: 0,
  }
  await edit('display.scene.set', { scene: studio })
  const { lights } = await store('s.snapshot.display')
  await edit('display.light.delete', { ids: lights.map((l) => l.id) })
  await edit('display.light.add', {
    kind: { type: 'directional', direction: [0, 1, -1] },
    name: 'Back',
    shadows: true,
  })
  await view('iso')
  await kit.four()
  for (const name of ['front', 'iso', 'top']) {
    await activate(name)
    await view('fit')
  }
  // Room for the shadows.
  await activate('top')
  await nav('(v.goTo({ halfHeight: v.settled.halfHeight * 2 }), true)')
  await settled()
  await kit.leave()
  // A slow turn leaves the shadows out for a moment.
  await wait(() => nav('e.stage.quality.full'), 'all effects')

  // ---- Shadows of what is cut ----
  const [near45, near55] = [
    [30, 0, 45],
    [30, 0, 55],
  ]
  const [other55, open] = [
    [90, 0, 55],
    [30, 0, 70],
  ]
  const light = await grey(open)
  near(light, 230, 4, 'the background shows through the floor')
  await shot('pane-scene')
  for (const p of [near45, near55, other55])
    assert.ok((await grey(p)) < light - 40, `a shadow at ${p}`)
  const planes = [{ reference: { type: 'front_plane' }, offset: 10 }]
  await kit.section({ planes, cap_color: [0.9, 0.05, 0.05] })
  await cutsAt([10], 'the document')
  await frame()
  assert.ok((await grey(near45)) < light - 40, 'what is left casts its shadow')
  near(await grey(near55), light, 4, 'what is cut away casts none')
  near(await grey(other55), light, 4, 'nor in the other block')
  await kit.section({ planes, cap_color: [0.9, 0.05, 0.05], exclude: [block] })
  await frame()
  near(await grey(near55), light, 4, 'still none')
  assert.ok((await grey(other55)) < light - 40, 'a block left whole casts a whole shadow')
  // A lamp's shadows are drawn with another shader.
  await edit('display.light.add', {
    kind: { type: 'point', position: [90, 80, -30] },
    name: 'Lamp',
    shadows: true,
  })
  const both = await store('s.snapshot.display.lights')
  await edit('display.light.update', { id: both[0].id, display: false })
  const beyond = [90, 0, 65]
  assert.ok((await grey(beyond)) < light - 40, 'whole under a lamp too')
  await kit.section({ planes, cap_color: [0.9, 0.05, 0.05] })
  await frame()
  near(await grey(beyond), light, 4, 'and cut')
  await edit('display.light.delete', { ids: [both[1].id] })
  await edit('display.light.update', { id: both[0].id, display: true })

  // Each viewport has its own background, all the way to its edges, and its own cap.
  const corners = await nav(`(() => {
    e.draw()
    const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
    return n.panes.list.flatMap(({ rect: q }) => [[q.x + 2, q.y + 2], [q.x + q.width - 3, q.y + q.height - 3]].map(([x, y]) => {
      const b = new Uint8Array(4)
      gl.readPixels(Math.floor(x * r), Math.floor((e.canvas.clientHeight - y) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return [...b]
    }))
  })()`)
  assert.equal(corners.length, 8)
  for (const c of corners) assert.ok(c[3] === 255 && c[0] > 150, `a background: ${corners}`)
  for (const name of ['front', 'iso']) {
    await activate(name)
    strongest(await at([30, 20, 10]), 0, `${name}: capped`)
  }
  await shot('pane-scene-section')

  // ---- Effects see the caps, not the hollow behind them ----
  await edit('display.options.set', { realistic: true })
  for (const name of ['front', 'iso']) {
    await activate(name)
    const [middle, edge] = [await grey([30, 20, 10]), await grey([2, 20, 10])]
    near(edge, middle, 10, `${name}: a cap is evenly lit up to its edge`)
  }
  await shot('pane-scene-realistic')
  // Viewports that differ by a pixel don't make their buffers anew.
  const buffers = () =>
    nav(`(e.stage.surfaces.tidy(), e.draw(), e.stage.surfaces.tidy(), e.draw(),
      [...e.stage.surfaces.buffers.values()].map((b) => b.target.texture.uuid).sort().join())`)
  const before = await buffers()
  assert.ok(before.length > 36, 'viewports of several sizes')
  assert.equal(await buffers(), before, 'the same buffers')
  await edit('display.options.set', { realistic: false, cartoon: true })
  await activate('front')
  const darkest = (p) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio(), b = new Uint8Array(4 * 11)
      const s = e.toScreen(v.target.clone().set(${p.join()}))
      gl.readPixels(Math.floor(s.x * r) - 5, Math.floor((e.canvas.clientHeight - s.y) * r), 11, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return Math.min(...Array.from({ length: 11 }, (_, i) => Math.max(b[4 * i], b[4 * i + 1], b[4 * i + 2])))
    })()`)
  assert.ok((await darkest([60, 20, 10])) < 70, 'a cap is outlined')
  assert.ok((await darkest([30, 20, 10])) > 100, 'but not across')
  await activate('right')
  assert.ok((await darkest([60, 20, 20])) > 180, 'what is cut away has no outline')
  await shot('pane-scene-cartoon')
  await edit('display.options.set', { cartoon: false })

  // ---- The floor mirrors the caps ----
  await edit('display.scene.set', {
    scene: { ...studio, floor_shadows: false, floor_reflectivity: 0.8 },
  })
  await activate('iso')
  const mirrored = await at([45, -8, 10])
  assert.ok(mirrored[0] > mirrored[1] + 25, `a cap in the floor: ${mirrored}`)
  await shot('pane-scene-mirror')
  await edit('display.scene.set', { scene: studio })
  await kit.section(null)
  await cutsAt([], 'no section')

  // ---- A break: both halves on one background, each on its floor ----
  await edit('display.model_break.set', {
    model_break: { normal: [1, 0, 0], start: 20, end: 40, gap: 6 },
  })
  await wait(() => nav('!!e.cutting.modelBreak'), 'a break')
  for (const effect of ['plain', 'realistic', 'cartoon']) {
    const options = { realistic: effect === 'realistic', cartoon: effect === 'cartoon' }
    await edit('display.options.set', options)
    const { realistic, cartoon } = await store('s.snapshot.display')
    assert.deepEqual({ realistic, cartoon }, options)
    await activate('front')
    strongest(await at([10, 20, 20]), 1, 'the near half')
    strongest(await at([50, 20, 20]), 1, 'the far half')
    // Beside the lines at its ends.
    near(await grey([30, 35, 20]), 230, 12, 'the background in the gap')
    await activate('top')
    for (const x of [10, 50])
      assert.ok((await grey([x, 0, 45])) < 190, `the shadow of the half at ${x}`)
    near(await grey([30, 0, 45]), 230, 4, 'none in the gap')
    near(await grey([50, 0, 70]), 230, 4, 'and light beyond')
    await shot(`pane-scene-break-${effect}`)
  }
  await edit('display.options.set', { cartoon: false })
  await edit('display.model_break.set', { model_break: null })
  await kit.noErrors('a scene in four viewports')
  await store(`s.newDoc().then(() => true)`)
}

/** Sections that a snapshot or a named view brings, against the document's own. */
export async function viewSections(context) {
  const { js, click, wait } = context
  console.log('Visuals smoke: sections of snapshots and named views over the document’s')
  const kit = await paneKit(context)
  const { nav, store, shot, view, frame, at, strongest, clear, extrude, settled, cutsAt } = kit
  await store(`s.newDoc().then(() => true)`)
  await extrude([{ op: 'rectangle', a: [0, 0], b: [60, 40] }], 20)
  await extrude([{ op: 'rectangle', a: [80, 0], b: [100, 40] }], 20)
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two blocks')
  const [one, two] = await store('s.scene.bodies.map((b) => b.id)')
  await view('front')
  await view('fit')
  const cut = (offset) => ({
    planes: [{ reference: { type: 'front_plane' }, offset }],
    by_geometry: true,
    cap_color: [0.9, 0.05, 0.05],
  })
  await kit.section(cut(10))
  await cutsAt([10], 'the document')
  const faces = () => wait(() => nav('!!e.cutting.kernel'), 'cut faces')
  await faces()
  await kit.leave()
  strongest(await at([30, 20, 10]), 0, 'a cut face')
  strongest(await at([90, 20, 10]), 0, 'and the other')
  /** The cut face at a point of the model. */
  const faceAt = async (p) => {
    const [x, y] = await kit.onScreen(p)
    return nav(`e.cutting.cutFaceAt(${x}, ${y})`)
  }
  assert.notEqual(await faceAt([90, 20, 10]), null, 'to pick')

  // A snapshot that hides the second block hides its cut face and the outline of that.
  const { pose } = await nav('({ pose: v.pose() })')
  const edit = (method, params) =>
    store(`s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`)
  await edit('display.snapshot.add', { name: 'One', pose, hidden: [two], section: cut(5) })
  await edit('display.named_view.add', { name: 'Uncut', pose })
  await click('Display')
  const row = `document.querySelector('.display-tree [data-name="One"] .saved-name')`
  await wait(() => js(`!!${row}`), 'the snapshot')
  await js(`${row}.click(), void 0`)
  await cutsAt([5], 'the snapshot')
  await faces()
  await settled()
  await kit.leave()
  strongest(await at([30, 20, 5]), 0, 'the cut face of what is shown')
  clear(await at([90, 20, 5]), 'the hidden block')
  clear(await at([80, 20, 5]), 'its outline')
  assert.equal(await faceAt([90, 20, 5]), null, 'nothing to pick')
  assert.notEqual(await faceAt([30, 20, 5]), null, 'but here')
  await shot('section-snapshot')

  // Hiding something in the document takes the view back, with the document's section.
  await store(
    `s.run('body.display', { id: ${JSON.stringify(one)}, hidden: true }).then(() => true)`,
  )
  await cutsAt([10], 'the document again')
  await store(`s.run('doc.undo').then(() => true)`)

  // A named view without a section shows the model whole, until another view is wanted.
  await kit.menu('Orientation', 'Orientation Dialog')
  await js(`document.querySelector('.orientation-dialog [data-name="Uncut"] .saved-name').click()`)
  await cutsAt([], 'the named view')
  await view('top')
  await cutsAt([10], 'a standard view')
  await frame()
  await kit.noErrors('sections of views')
  await store(`s.newDoc().then(() => true)`)
}
