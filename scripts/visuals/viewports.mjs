// One, two and four viewports: layouts, the active one, linked pan and zoom.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { near, nearVec, unit, viewportKit } from './kit.mjs'

export async function viewports(context) {
  const { js, call, wait, temp } = context
  console.log('Visuals smoke: one, two and four viewports')
  const kit = await viewportKit(context)
  const { canvas, clickAt, drag, frame, input, key, menu, nav, noErrors, shot, store, view } = kit

  await store(`s.newDoc().then(() => true)`)
  const sketch = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  await call('sketch.edit', { id: sketch, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch, end1: { type: 'blind', depth: 20 } },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await view('iso')
  await view('fit')

  /** The panes by where they are: their direction, centre, scale and place on the page. */
  const panes = async () => {
    await frame()
    await wait(() => nav('n.panes.list.every(p => p.view.animation === null)'), 'views settle')
    await frame()
    const list = await nav(`n.panes.frames().map((f, i) => {
      const { rect, view } = n.panes.list[i], r = e.canvas.getBoundingClientRect()
      return {
        id: f.id, active: f.active, left: f.left, top: f.top,
        back: view.target.clone().set(0, 0, 1).applyQuaternion(view.quaternion).toArray(),
        target: view.target.toArray(), pixel: view.pixel, perspective: view.perspective,
        x: r.left + rect.x, y: r.top + rect.y, w: rect.width, h: rect.height,
      }
    })`)
    const at = (left, top) => list.find((p) => p.left === left && p.top === top)
    return { list, active: list.find((p) => p.active), at }
  }
  const middle = (p) => [p.x + p.w / 2, p.y + p.h / 2]
  /** Off the model in a pane, clear of its cube and the toolbar. */
  const corner = (p) => [p.x + p.w - 12, p.y + p.h - 12]
  const layout = async (item, count) => {
    await menu('Viewports', item)
    await wait(() => nav(`n.panes.frames().length === ${count}`), item)
    return panes()
  }
  /** What is drawn on the whole canvas, as a hash. */
  const picture = () =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const b = new Uint8Array(4 * w * h)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b)
      let hash = 0
      for (const v of b) hash = (hash * 31 + v) | 0
      return hash
    })()`)
  /** Whether the model is drawn at a point of the page. */
  const drawnAt = ([x, y]) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), s = e.renderer.getPixelRatio(), r = e.canvas.getBoundingClientRect()
      const b = new Uint8Array(4)
      gl.readPixels(Math.floor((${x} - r.left) * s), Math.floor((r.bottom - ${y}) * s), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return b[3] > 250
    })()`)

  const cubes = () => js(`document.querySelectorAll('.view-cube').length`)
  const single = await panes()
  assert.equal(single.list.length, 1)
  assert.equal(await cubes(), 1)
  assert.equal(await js(`document.querySelectorAll('.pane').length`), 0, 'no frame round one view')
  nearVec([single.list[0].w, single.list[0].h], [canvas.w, canvas.h], 0.5, 'it fills the canvas')
  const before = await picture()

  // Four: standard views on a common scale, and the view there was, active.
  let p = await layout('Four Views', 4)
  assert.equal(await cubes(), 4)
  const iso = unit([1, 1, 1])
  const places = [
    [0, 0, [0, 1, 0], 'top'],
    [0.5, 0, iso, 'the view there was'],
    [0, 0.5, [0, 0, 1], 'front'],
    [0.5, 0.5, [1, 0, 0], 'right'],
  ]
  for (const [left, top, back, what] of places) {
    const pane = p.at(left, top)
    nearVec(pane.back, back, 1e-6, what)
    assert.equal(await drawnAt(middle(pane)), true, `${what} is drawn`)
    assert.equal(await drawnAt(corner(pane)), false, `${what} is clear round the model`)
  }
  const same = (a, b, what) => {
    nearVec(a.target, b.target, 1e-6, `${what}: centre`)
    near(a.pixel, b.pixel, 1e-9, `${what}: scale`)
  }
  const square = () => [p.at(0, 0), p.at(0, 0.5), p.at(0.5, 0.5)]
  for (const pane of square()) same(pane, p.at(0, 0.5), 'they start together')
  assert.equal(p.active, p.at(0.5, 0))
  await shot('viewports-four')
  assert.equal(await store(`s.snapshot.display.viewports.layout`), 'four', 'stored')

  // A click picks in the pane it lands in and activates it; the pointer alone doesn't.
  const topology = await call('doc.topology')
  const faceAt = (c) =>
    topology.faces.findIndex((f) => f.centroid.every((v, i) => Math.abs(v - c[i]) < 0.1))
  const faces = { front: faceAt([30, 20, 20]), top: faceAt([30, 40, 10]) }
  const wants = [
    [p.at(0, 0.5), faces.front],
    [p.at(0, 0), faces.top],
  ]
  for (const [pane, face] of wants) {
    const [x, y] = middle(pane).map(Math.round)
    assert.equal(
      await nav(`e.inPaneAt(${x}, ${y}, () => e.pick(${x}, ${y}, ['face']))?.index`),
      face,
      'seen in the pane under the cursor',
    )
    assert.notEqual((await panes()).active.id, pane.id, 'looking activates nothing')
    await clickAt(x, y)
    await wait(() => store(`s.selection[0]?.pick.index === ${face}`), 'the face is picked')
    assert.equal((await panes()).active.id, pane.id, 'active')
  }
  await store(`(s.clearSelection(), true)`)

  // Zooming and panning the front view move the other two along, not the pictorial.
  const wheel = ([x, y], deltaY) =>
    js(
      `document.querySelector('.viewport canvas').dispatchEvent(new WheelEvent('wheel', { clientX: ${x}, clientY: ${y}, deltaY: ${deltaY}, bubbles: true, cancelable: true })), void 0`,
    )
  const pan = async (from, dx, dy) => {
    const [x, y] = from.map(Math.round)
    input('mouseMove', x, y)
    input('mouseDown', x, y, { button: 'right', clickCount: 1 })
    for (let i = 1; i <= 4; i++) {
      const to = [x + (dx * i) / 4, y + (dy * i) / 4]
      input('mouseMove', ...to, { button: 'right', modifiers: ['rightButtonDown'] })
      await frame()
    }
    input('mouseUp', x + dx, y + dy, { button: 'right', clickCount: 1 })
    await frame()
  }
  let was = p
  await wheel(middle(p.at(0, 0.5)), -300)
  p = await panes()
  assert.equal(p.active, p.at(0, 0.5), 'the wheel activates what it zooms')
  near(p.active.pixel / was.at(0, 0.5).pixel, Math.exp(-0.45), 1e-6, 'zoomed in')
  for (const pane of square()) same(pane, p.active, 'zoomed together')
  same(p.at(0.5, 0), was.at(0.5, 0), 'the pictorial stays')
  was = p
  await pan(corner(p.active), 40, -20)
  p = await panes()
  nearVec(
    p.active.target,
    [
      was.active.target[0] - 40 * p.active.pixel,
      was.active.target[1] - 20 * p.active.pixel,
      was.active.target[2],
    ],
    1e-6,
    'panned',
  )
  for (const pane of square()) same(pane, p.active, 'panned together')
  same(p.at(0.5, 0), was.at(0.5, 0), 'the pictorial stays')

  // Fit shows the model in all of them.
  await key('f')
  p = await panes()
  nearVec(p.active.target, [30, 20, 10], 1e-6, 'fitted')
  for (const pane of square()) same(pane, p.active, 'fitted together')

  // Turned away, a view goes its own way.
  await key('ArrowRight')
  await panes()
  was = await panes()
  await wheel(middle(was.active), -300)
  p = await panes()
  same(p.at(0, 0), was.at(0, 0), 'not linked to a turned view')
  await view('front')
  p = await panes()
  for (const pane of square()) same(pane, p.active, 'linked again')

  // Unlinked, nothing else moves.
  await menu('Viewports', 'Link Views')
  await wait(() => store(`s.snapshot.display.viewports.linked === false`), 'unlinked')
  was = await panes()
  await wheel(middle(was.active), -300)
  p = await panes()
  assert.ok(p.active.pixel < was.active.pixel * 0.7)
  same(p.at(0, 0), was.at(0, 0), 'unlinked')
  await menu('Viewports', 'Link Views')
  await wait(() => store(`s.snapshot.display.viewports.linked === true`), 'linked')
  p = await panes()
  for (const pane of square()) same(pane, p.active, 'brought together')

  // Commands go to the active view; a cube turns, and activates, its own.
  await clickAt(...corner(p.at(0.5, 0.5)))
  await menu('Orientation', 'Left')
  p = await panes()
  nearVec(p.at(0.5, 0.5).back, [-1, 0, 0], 1e-6, 'the active view turned')
  nearVec(p.at(0, 0).back, [0, 1, 0], 1e-6, 'the others did not')
  const cube = await js(`(() => {
    const pane = document.querySelectorAll('.pane')[1]
    const r = pane.querySelector('[data-view="front"]').getBoundingClientRect()
    return [r.left + r.width / 2, r.top + r.height / 2]
  })()`)
  await clickAt(...cube)
  p = await panes()
  assert.equal(p.active, p.at(0.5, 0), 'its cube activates a view')
  nearVec(p.active.back, [0, 0, 1], 1e-6, 'and turns it')
  await view('iso')

  // Pivots, areas and pictures belong to the active view.
  p = await panes()
  await menu('Orientation', 'Perspective')
  await wait(() => store(`s.snapshot.display.perspective`), 'perspective')
  p = await panes()
  assert.deepEqual(
    p.list.filter((x) => x.perspective).map((x) => x.id),
    [p.active.id],
    'only the active view',
  )
  await menu('Orientation', 'Perspective')
  await context.click('Zoom to Area')
  was = await panes()
  const [mx, my] = middle(was.active).map(Math.round)
  await drag([mx - 30, my - 20], [mx + 30, my + 20])
  p = await panes()
  near(p.active.pixel / was.active.pixel, 60 / was.active.w, 0.03, 'zoomed to a box in the pane')
  await context.click('Previous View')
  p = await panes()
  same(p.active, was.active, 'previous view')
  const thumbnail = await nav('e.thumbnail(64, 40)')
  assert.ok(thumbnail.length > 100)
  same((await panes()).active, p.active, 'a thumbnail moves nothing')
  await noErrors('four viewports')

  // The layout survives saving and reopening.
  const path = join(temp, 'visuals-viewports.ofp')
  await call('doc.save', { path })
  await store(`s.newDoc().then(() => true)`)
  await wait(() => nav('n.panes.frames().length === 1'), 'a new document has one view')
  await store(
    `s.run('doc.open', { path: ${JSON.stringify(path)} }).then(() => (s.setView('fit'), true))`,
  )
  await wait(() => nav('n.panes.frames().length === 4'), 'four again')
  p = await panes()
  nearVec(p.at(0, 0.5).back, [0, 0, 1], 1e-6, 'front')
  nearVec(p.at(0, 0.5).target, [30, 20, 10], 1e-6, 'fitted to the model')
  assert.equal(p.active, p.at(0.5, 0))
  assert.equal(await nav('v.canGoBack'), false, 'no earlier views')

  // Two, stacked and side by side, keep the active view; then one, as before.
  await clickAt(...corner(p.at(0, 0.5)))
  p = await layout('Two Views, Side by Side', 2)
  nearVec(p.at(0, 0).back, [0, 0, 1], 1e-6, 'the active view stays')
  nearVec(p.at(0.5, 0).back, [1, 0, 0], 1e-6, 'the right view beside it')
  was = p
  await wheel(middle(p.at(0.5, 0)), -300)
  p = await panes()
  same(p.at(0, 0), was.at(0, 0), 'two views are not linked')
  await shot('viewports-two')
  await menu('Viewports', 'Two Views, Stacked')
  await wait(() => nav('n.panes.frames().some(f => f.top > 0)'), 'stacked')
  p = await panes()
  assert.equal(p.list[0].w, Math.round(canvas.w))
  nearVec(p.at(0, 0.5).back, [1, 0, 0], 1e-6, 'the active view stays')
  nearVec(p.at(0, 0).back, [0, 1, 0], 1e-6, 'the top view above it')
  await shot('viewports-stacked')
  await clickAt(...corner(p.at(0, 0.5)))
  p = await layout('Single View', 1)
  assert.equal(await cubes(), 1)
  nearVec(p.list[0].back, [1, 0, 0], 1e-6, 'the active view stays')
  await view('iso')
  await view('fit')
  await panes()
  assert.equal(await picture(), before, 'one view draws what it did at first')

  // Undo and redo bring layouts back.
  await store('s.undo().then(() => true)')
  await wait(() => nav('n.panes.frames().length === 2'), 'undone')
  await store('s.redo().then(() => true)')
  await wait(() => nav('n.panes.frames().length === 1'), 'redone')

  // While sketching, a press in another view only activates it.
  await layout('Four Views', 4)
  await store(`s.startSketch({ type: 'front_plane' }).then(() => true)`)
  await wait(() => store('!!s.sketch'), 'a sketch')
  await store(`(s.setSketchTool('point'), true)`)
  p = await panes()
  nearVec(p.active.back, [0, 0, 1], 1e-6, 'the active view faces the sketch')
  const points = () => store('s.sketch.points.length')
  const [n, other] = [await points(), p.at(0, 0.5)]
  await clickAt(...corner(other))
  assert.equal((await panes()).active.id, other.id)
  assert.equal(await points(), n, 'nothing drawn yet')
  await clickAt(...corner(other))
  await wait(async () => (await points()) > n, 'then it draws')
  await shot('viewports-sketch')
  await store(`s.closeSketch().then(() => true)`)
  await wait(() => store('!s.sketch'), 'the sketch closed')
  await store(`s.undo().then(() => true)`)
  await noErrors('sketching in a view')

  // Assemblies pick and move in the pane under the cursor too.
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  await store(
    `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [0, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
  )
  await wait(() => store('s.asmScene?.instances.length === 1'), 'a component')
  p = await layout('Four Views', 4)
  await clickAt(...middle(p.at(0, 0)))
  await wait(() => store(`s.asmSelection[0]?.geometry?.type === 'plane'`), 'a component face')
  nearVec(await store('s.asmSelection[0].geometry.normal'), [0, 1, 0], 1e-6, 'its top')
  await shot('viewports-assembly')
  await noErrors('viewports')
  await store(`s.newDoc().then(() => true)`)
}
