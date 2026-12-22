// Phase 7 desktop smoke: how the model is viewed. Orientations, the view
// cube and navigation, driven by real mouse and keyboard input.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const near = (a, b, tolerance, what) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b} ± ${tolerance}`)
const nearVec = (a, b, tolerance, what) =>
  assert.ok(
    a.every((v, i) => Math.abs(v - b[i]) <= tolerance),
    `${what}: ${a} is not ${b} ± ${tolerance}`,
  )
const unit = (v) => v.map((x) => x / Math.hypot(...v))
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)

export async function visualsSmoke(context) {
  const { js } = context
  await js(`window.__visualsConfirm = window.confirm; window.confirm = () => true; void 0`)
  try {
    await navigation(context)
  } finally {
    await js(`window.confirm = window.__visualsConfirm; void 0`)
  }
}

/** Ways to drive and measure the viewport. */
async function viewportKit({ js, click, wait, win }) {
  const frame = () =>
    js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const store = (expr) =>
    js(`(async () => { const s = window.__openforgeStore.getState(); return ${expr} })()`)
  // `v` is the view's camera and `e` its engine.
  const nav = (expr) =>
    js(
      `(() => { const n = window.__openforgeNavigation.getState(), v = n.view, e = n.tools.engine; return ${expr} })()`,
    )
  const shot = async (name) => {
    const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
    if (!base) return
    await frame()
    writeFileSync(
      base.replace(/\.png$/, '') + `-visuals-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  const noErrors = async (what) =>
    assert.deepEqual(await js('window.__smokeErrors'), [], `${what}: renderer errors`)

  // The view once any animation is over.
  const pose = async () => {
    await frame()
    await wait(() => nav('v.animation === null'), 'view settles')
    await frame()
    const p = await nav('v.pose()')
    const back = unit(p.position.map((x, i) => x - p.target[i]))
    return { ...p, back, halfHeight: await nav('v.settled.halfHeight') }
  }
  /** Where a model point is on the page. */
  const onScreen = (p) =>
    nav(`(() => {
      const r = e.canvas.getBoundingClientRect()
      const s = e.toScreen(v.target.clone().set(${p.join(',')}))
      return [r.left + s.x, r.top + s.y]
    })()`)
  const input = (type, x, y, extra = {}) =>
    win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra })
  const press = { button: 'left', clickCount: 1 }
  const clickAt = async (x, y) => {
    input('mouseMove', x, y)
    input('mouseDown', x, y, press)
    input('mouseUp', x, y, press)
    await frame()
  }
  const drag = async (from, to, steps = 6) => {
    input('mouseMove', ...from)
    input('mouseDown', ...from, press)
    for (let i = 1; i <= steps; i++) {
      const at = from.map((v, k) => v + ((to[k] - v) * i) / steps)
      input('mouseMove', ...at, { button: 'left', modifiers: ['leftButtonDown'] })
      await frame()
    }
    input('mouseUp', ...to, press)
    await frame()
  }
  const key = async (key, init = {}) => {
    await js(
      `document.querySelector('.viewport canvas').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(init)} })), void 0`,
    )
    await frame()
  }
  const menu = async (label, item) => {
    await click(label)
    await click(item)
  }
  const view = async (name) => {
    await store(`(s.setView(${JSON.stringify(name)}), true)`)
    return pose()
  }
  const canvas = await nav(
    '(() => { const r = e.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()',
  )

  return {
    canvas,
    clickAt,
    drag,
    frame,
    input,
    key,
    menu,
    nav,
    noErrors,
    onScreen,
    pose,
    shot,
    store,
    view,
  }
}

async function navigation(context) {
  const { js, call, click, wait, win, temp } = context
  console.log('Visuals smoke: orientations, view cube, zoom, rotate, roll, perspective')
  const kit = await viewportKit(context)
  const { canvas, clickAt, drag, frame, key, menu, nav } = kit
  const { noErrors, onScreen, pose, shot, store, view } = kit

  // A 60 × 40 × 20 block with a hole, off the origin.
  await store(`s.run('doc.new').then(() => true)`)
  const sketch = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  await call('sketch.edit', { id: sketch, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.edit', {
    id: sketch,
    op: { op: 'add_circle', center: { at: [15, 15] }, radius: 6 },
  })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch, end1: { type: 'blind', depth: 20 } },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await frame()
  const topology = await call('doc.topology')
  const faceAt = (centroid) => {
    const f = topology.faces.find((x) =>
      x.centroid.every((v, i) => Math.abs(v - centroid[i]) < 0.1),
    )
    assert.ok(f, `face at ${centroid}`)
    return f
  }

  // Menu orientations; dimetric and trimetric match the drawing views.
  for (const [item, back] of [
    ['Back', [0, 0, -1]],
    ['Left', [-1, 0, 0]],
    ['Bottom', [0, -1, 0]],
    ['Dimetric', [1, 0.534, 1]],
    ['Trimetric', [1, 0.65, 0.75]],
    ['Isometric', [1, 1, 1]],
  ]) {
    await menu('Orientation', item)
    nearVec((await pose()).back, unit(back), 1e-6, item)
  }
  await shot('cube')

  // All 26 faces, edges and corners of the view cube, clicked where they are drawn.
  const seen = new Set()
  for (const y of [1, 0, -1])
    for (const z of [1, 0, -1])
      for (const x of [1, 0, -1]) {
        if (!x && !y && !z) continue
        const id = [
          z > 0 ? 'front' : z < 0 ? 'back' : '',
          y > 0 ? 'top' : y < 0 ? 'bottom' : '',
          x > 0 ? 'right' : x < 0 ? 'left' : '',
        ]
          .filter(Boolean)
          .join('-')
        const spot = () =>
          js(`(() => {
            const p = document.querySelector('.view-cube [data-view="${id}"]')
            if (!p) return null
            const pts = [...p.points].map(q => q.matrixTransform(p.getScreenCTM()))
            const at = k => pts.reduce((s, q) => s + q[k], 0) / pts.length
            const [x, y] = [at('x'), at('y')]
            return document.elementFromPoint(Math.round(x), Math.round(y)) === p ? [x, y] : null
          })()`)
        // Turn round first when it is on the far side of the cube, or too edge-on to hit.
        let at = await spot()
        for (const turn of [...id.split('-'), 'iso']) {
          if (at) break
          await view(turn)
          at = await spot()
        }
        assert.ok(at, `${id} is on the cube`)
        await clickAt(...at)
        const p = await pose()
        nearVec(p.back, unit([x, y, z]), 1e-6, `cube ${id}`)
        near(dot(p.up, p.back), 0, 1e-6, `cube ${id} is square`)
        assert.ok(
          y && !x && !z ? p.up[2] === -y || Math.abs(p.up[2] + y) < 1e-6 : p.up[1] > 0.5,
          id,
        )
        assert.equal(
          await js(`document.querySelector('.view-cube .current')?.dataset.view`),
          id,
          'current view marked',
        )
        seen.add(p.back.map((v) => v.toFixed(3)).join())
      }
  assert.equal(seen.size, 26, '26 different orientations')

  // Normal To faces the selected plane, then flips on each further press.
  await view('iso')
  const right = faceAt([60, 20, 10])
  const select = async (face) => {
    const { index } = await call('select.locate', { ref: face.ref })
    await store(`s.pick({ kind: 'face', index: ${index} }, false).then(() => true)`)
    return index
  }
  await select(right)
  for (const side of [1, -1, 1]) {
    await click('Normal To')
    await wait(async () => (await pose()).back[0] * side > 0.999, `normal to, side ${side}`)
  }

  // Zoom to Area fills the view with the box that was dragged.
  let before = await view('front')
  await click('Zoom to Area')
  const from = await onScreen([30, 35, 20])
  const to = await onScreen([50, 25, 20])
  await drag(from, to, 3)
  let after = await pose()
  const share = Math.max((to[0] - from[0]) / canvas.w, (to[1] - from[1]) / canvas.h)
  near(after.halfHeight / before.halfHeight, share, 0.03 * share, 'zoom to area scale')
  nearVec(after.target.slice(0, 2), [40, 30], 0.3, 'zoom to area centre')
  assert.equal(await nav('n.tool'), null, 'the tool ends after one box')

  // Previous View steps back through both changes.
  await click('Previous View')
  let p = await pose()
  near(p.halfHeight, before.halfHeight, 1e-6, 'previous view zoom')
  nearVec(p.target, before.target, 1e-6, 'previous view centre')
  await click('Previous View')
  nearVec((await pose()).back, [1, 0, 0], 1e-6, 'the view before that')

  // Zoom to Selection frames the picked face.
  before = await view('iso')
  const hole = topology.faces.find((f) => f.area > 700 && f.area < 800)
  assert.ok(hole, 'the hole')
  await select(hole)
  await menu('Zoom to Area menu', 'Zoom to Selection')
  after = await pose()
  nearVec(after.back, before.back, 1e-6, 'zoom to selection keeps the orientation')
  nearVec(after.target, [15, 15, 10], 0.05, 'zoom to selection centre')
  assert.ok(after.halfHeight < before.halfHeight / 2, 'zoom to selection zooms in')

  // Rotate about a vertex: it stays put on screen while the view turns.
  await store(`(s.clearSelection(), true)`)
  before = await view('iso')
  const corner = [60, 40, 20]
  await menu('Zoom to Area menu', 'Rotate About Entity')
  let at = await onScreen(corner)
  await clickAt(...at)
  assert.ok(await nav('!!n.tools.pivot && !n.tools.pivot.axis'), 'a vertex pivot')
  nearVec(await nav('n.tools.pivot.point.toArray()'), corner, 1e-4, 'pivot on the vertex')
  const middle = [canvas.x + canvas.w / 2, canvas.y + canvas.h / 2]
  await drag(middle, [middle[0] + 90, middle[1] + 40])
  after = await pose()
  assert.ok(dot(after.back, before.back) < 0.9, 'the view turned')
  nearVec(await onScreen(corner), at, 0.1, 'the vertex stays put')
  assert.equal(await store('s.selection.length'), 0, 'the tool does not select')
  await shot('rotate-about')

  // About a straight edge: every point of the edge stays put.
  await click('Previous View')
  await pose()
  await clickAt(...(await onScreen([30, 40, 20])))
  assert.ok(await nav('!!n.tools.pivot?.axis'), 'an edge pivot has an axis')
  const ends = [
    [0, 40, 20],
    [60, 40, 20],
  ]
  const pinned = [await onScreen(ends[0]), await onScreen(ends[1])]
  const free = await onScreen([60, 0, 20])
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const cos = dot(unit((await pose()).back), [1, 0, 0])
  await drag(middle, [middle[0] + 20, middle[1] + 80])
  p = await pose()
  near(dot(p.back, [1, 0, 0]), cos, 1e-6, 'the angle to the edge is kept')
  assert.ok(apart(await onScreen([60, 0, 20]), free) > 20, 'the model turned about the edge')
  nearVec(await onScreen(ends[0]), pinned[0], 0.1, 'edge start stays put')
  nearVec(await onScreen(ends[1]), pinned[1], 0.1, 'edge end stays put')
  await key('Escape')
  assert.equal(await nav('n.tool'), null, 'Escape ends the tool')

  // Roll by dragging a quarter turn round the centre: the picture turns with the cursor.
  await view('front')
  await menu('Zoom to Area menu', 'Roll View')
  const [cx, cy] = middle
  await drag([cx + 120, cy], [cx, cy - 120])
  p = await pose()
  nearVec(p.back, [0, 0, 1], 1e-6, 'roll keeps looking the same way')
  nearVec(p.up, [1, 0, 0], 0.01, 'rolled a quarter turn anticlockwise')
  await key('Escape')

  // Arrow keys: 15° each, a right angle with Shift, roll with Alt; quick presses add up.
  await view('front')
  for (let i = 0; i < 3; i++) await key('ArrowRight')
  nearVec((await pose()).back, unit([-1, 0, 1]), 1e-6, 'three presses turn 45°')
  await view('front')
  await key('ArrowLeft', { shiftKey: true })
  nearVec((await pose()).back, [1, 0, 0], 1e-6, 'Shift turns 90°')
  await view('front')
  await key('ArrowDown')
  nearVec((await pose()).back, [0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)], 1e-6, 'down')
  await view('front')
  await key('ArrowRight', { altKey: true })
  p = await pose()
  nearVec(p.back, [0, 0, 1], 1e-6, 'Alt rolls')
  nearVec(p.up, [-Math.sin(Math.PI / 12), Math.cos(Math.PI / 12), 0], 1e-6, 'clockwise')

  // A held key is one step of the history, however long it is held.
  before = await view('front')
  await key('ArrowRight')
  for (let i = 0; i < 60; i++) await key('ArrowRight', { repeat: true })
  await pose()
  await click('Previous View')
  nearVec((await pose()).back, before.back, 1e-6, 'one step back past a held key')

  // After a menu pick the keyboard turns the view, not the toolbar.
  await menu('Orientation', 'Front')
  await pose()
  win.webContents.focus()
  for (const type of ['keyDown', 'keyUp'])
    win.webContents.sendInputEvent({ type, keyCode: 'Right' })
  await wait(async () => (await pose()).back[0] < -0.2, 'a real arrow key after a menu pick')

  // Normal To squares up a rolled view before it flips.
  await select(faceAt([60, 20, 10]))
  await click('Normal To')
  await wait(async () => (await pose()).back[0] > 0.999, 'normal to')
  const level = (await pose()).up
  await key('ArrowRight', { altKey: true })
  assert.ok(dot((await pose()).up, level) < 0.99, 'rolled')
  await click('Normal To')
  await wait(async () => dot((await pose()).up, level) > 1 - 1e-6, 'squared up')
  near((await pose()).back[0], 1, 1e-6, 'still the same side')
  await click('Normal To')
  await wait(async () => (await pose()).back[0] < -0.999, 'then the far side')
  await store(`(s.clearSelection(), true)`)

  // Tab reaches the view cube; Enter looks from its nearest region.
  await view('front')
  await key('ArrowRight')
  await pose()
  await js(
    `(() => { const c = document.querySelector('.view-cube'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })()`,
  )
  nearVec((await pose()).back, [0, 0, 1], 1e-6, 'Enter on the cube')
  await noErrors('navigation')

  // Previous View brings the projection back too, so the eye never ends up in the model.
  await view('front')
  await nav('(v.zoom(0.1, v.target.clone()), true)')
  before = await pose()
  await view('fit')
  await nav('(e.setPerspective(true), true)')
  assert.ok((await pose()).fov, 'perspective')
  await click('Previous View')
  after = await pose()
  assert.equal(after.fov, undefined, 'the earlier view was orthographic')
  near(after.halfHeight, before.halfHeight, 1e-6, 'and as close')
  await view('front')
  await nav(
    '(e.goToPose({ position: [30, 20, 200], target: [30, 20, 20], up: [0, 1, 0], fov: 0.6 }), true)',
  )
  near((await pose()).fov, 0.6, 1e-9, 'a perspective pose')
  await click('Previous View')
  assert.equal((await pose()).fov, undefined, 'orthographic before the pose')

  // Perspective keeps the size of what is in the middle and still picks.
  await view('iso')
  const topIndex = await select(topology.faces.find((f) => f.centroid[2] > 19.9))
  await store(`(s.clearSelection(), true)`)
  const spread = async () => apart(await onScreen([0, 40, 20]), await onScreen([60, 40, 20]))
  const width = await spread()
  await menu('Orientation', 'Perspective')
  const stored = async (on, what) => {
    await wait(() => store(`s.snapshot.display.perspective === ${on}`), what)
    assert.equal((await call('display.get')).display.perspective, on, what)
    assert.equal((await pose()).fov !== undefined, on, `${what}: the view follows`)
  }
  await stored(true, 'perspective is stored in the document')
  await store(`s.undo().then(() => true)`)
  await stored(false, 'undo goes back to orthographic')
  await store(`s.redo().then(() => true)`)
  await stored(true, 'redo brings perspective back')
  p = await pose()
  assert.ok(p.fov > 0 && p.height === undefined, 'a perspective pose has a field of view')
  near(await spread(), width, width * 0.15, 'perspective keeps the size')
  await view('iso')
  for (const c of [0, 60].flatMap((x) => [0, 40].flatMap((y) => [0, 20].map((z) => [x, y, z])))) {
    const [x, y] = await onScreen(c)
    assert.ok(
      x > canvas.x && x < canvas.x + canvas.w && y > canvas.y && y < canvas.y + canvas.h,
      `perspective fit shows ${c}`,
    )
  }
  await shot('perspective')
  await clickAt(...(await onScreen([45, 25, 20])))
  await wait(() => store('s.selection.length === 1'), 'a face picked in perspective')
  assert.equal(await store('s.selection[0].pick.index'), topIndex, 'the face under the cursor')
  // Zooming to a corner on the far side keeps the eye outside the model.
  await nav(
    `(e.goToPose({ position: [-300, 200, 200], target: [30, 20, 10], up: [0, 1, 0], fov: 0.5 }), true)`,
  )
  await pose()
  const far = await nav(`(() => {
    const p = e.topology().vertices
    for (let i = 0; i < p.length; i += 3) if (p[i] > 59.9 && p[i + 1] < 0.1 && p[i + 2] < 0.1) return i / 3
  })()`)
  await store(`s.pick({ kind: 'vertex', index: ${far} }, false).then(() => true)`)
  await menu('Zoom to Area menu', 'Zoom to Selection')
  p = await pose()
  nearVec(p.target, [60, 0, 0], 1e-3, 'zoomed to the far corner')
  assert.ok(
    p.position.some((v, i) => v < 0 || v > [60, 40, 20][i]),
    `the eye is outside the block: ${p.position}`,
  )
  await store(`(s.clearSelection(), true)`)
  // An edge that runs past the eye can still be picked where it is seen.
  await nav(
    `(e.goToPose({ position: [30, 42, 24], target: [60, 40, 20], up: [0, 1, 0], fov: 0.5 }), true)`,
  )
  await pose()
  const along = await onScreen([50, 40, 20])
  assert.equal(
    (await nav(`e.pick(${along.join(',')}, ['edge'])`))?.kind,
    'edge',
    'an edge from behind the eye',
  )
  await nav(`(e.setPerspective(true), true)`)
  await view('iso')
  // The wheel keeps the point under the cursor where it is, however close.
  // Mouse events have whole pixels, so take the point under one.
  at = (await onScreen([45, 25, 20])).map(Math.round)
  const spot = await nav(`e.surfaceAt(${at.join(',')}).toArray()`)
  const size = await spread()
  for (let i = 0; i < 4; i++)
    await js(
      `document.querySelector('.viewport canvas').dispatchEvent(new WheelEvent('wheel', { clientX: ${at[0]}, clientY: ${at[1]}, deltaY: -400, bubbles: true, cancelable: true })), void 0`,
    )
  await pose()
  nearVec(await onScreen(spot), at, 0.5, 'perspective zoom holds the cursor')
  assert.ok((await spread()) > size * 3, 'zoomed in')
  assert.equal((await nav(`e.hitFace(${at.join(',')})`)).index, topIndex, 'still in front of it')
  await click('Previous View')
  near(await pose().then(spread), size, 1, 'a run of wheel steps is one step back')

  // A 3D view brings its projection back with it.
  const saved = await pose()
  await menu('Orientation', 'Perspective')
  assert.equal((await pose()).fov, undefined, 'orthographic again')
  await nav(
    `(e.goToPose(${JSON.stringify({ position: saved.position, target: saved.target, up: saved.up, fov: saved.fov })}), true)`,
  )
  p = await pose()
  near(p.fov, saved.fov, 1e-9, 'field of view restored')
  nearVec(p.position, saved.position, 1e-6, 'eye restored')
  await menu('Orientation', 'Perspective')
  await stored(false, 'orthographic is stored again')
  await noErrors('perspective')

  // Another document starts with no tool, pivot or earlier views.
  await menu('Zoom to Area menu', 'Rotate About Entity')
  assert.equal(await nav('n.tool'), 'rotate_about')
  assert.ok(await nav('v.canGoBack'))
  const block = join(temp, 'visuals-first.ofp')
  await call('doc.save', { path: block })
  await store(`s.newDoc().then(() => true)`)
  await pose()
  assert.equal(await nav('n.tool'), null, 'the tool ended with its document')
  assert.equal(await nav('v.canGoBack'), false, 'no views of the last document')
  await store(`s.run('doc.open', { path: ${JSON.stringify(block)} }).then(() => true)`)
  await pose()

  // Assemblies: frame and turn about a component, face a picked plane.
  const path = join(temp, 'visuals-block.ofp')
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const x of [0, 200])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  before = await view('iso')
  const second = await store('s.asmScene.instances[1].key')
  await store(`(s.selectComponents([${JSON.stringify(second)}]), true)`)
  await menu('Zoom to Area menu', 'Zoom to Selection')
  after = await pose()
  nearVec(after.target, [230, 20, 10], 0.05, 'zoomed to the component')
  assert.ok(after.halfHeight < before.halfHeight / 2, 'zoomed in on it')
  await store(`(s.selectComponents([]), true)`)
  await menu('Zoom to Area menu', 'Rotate About Entity')
  at = await onScreen([260, 40, 20])
  await clickAt(...at)
  nearVec(await nav('n.tools.pivot.point.toArray()'), [260, 40, 20], 1e-3, 'component vertex')
  await drag(middle, [middle[0] - 80, middle[1] + 30])
  await pose()
  nearVec(await onScreen([260, 40, 20]), at, 0.1, 'the component vertex stays put')
  await key('Escape')
  await view('iso')
  await clickAt(...(await onScreen([245, 25, 20])))
  await wait(() => store(`s.asmSelection[0]?.geometry?.type === 'plane'`), 'a component face')
  for (const side of [1, -1]) {
    await click('Normal To')
    await wait(async () => (await pose()).back[2] * side > 0.999, `component face, side ${side}`)
  }
  await shot('assembly')
  await noErrors('assembly navigation')
  await store(`s.newDoc().then(() => true)`)
}
