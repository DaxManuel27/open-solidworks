// Phase 7 desktop smoke: how the model is viewed. Orientations, the view
// cube and navigation, driven by real mouse and keyboard input.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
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
    await displayStyles(context)
    await appearanceExport(context)
    await coveredLines(context)
  } finally {
    await js(`window.confirm = window.__visualsConfirm; void 0`)
  }
}

/** The Export panel's formats with appearances, for a part. */
async function appearanceExport(context) {
  const { js, call, wait, temp, saveAs } = context
  console.log('Visuals smoke: glTF, OBJ and 3MF export')
  const { menu, noErrors, shot, store } = await viewportKit(context)
  await store(`s.run('doc.new').then(() => true)`)
  const sketch = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  await call('sketch.edit', { id: sketch, op: { op: 'rectangle', a: [0, 0], b: [40, 30] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch, end1: { type: 'blind', depth: 10 } },
  })
  await call('appearance.assign', { targets: [{ type: 'part' }], library: 'Oak' })
  await store(`s.run('doc.info').then(() => true)`)
  for (const [kind, starts, says] of [
    ['glb', 'glTF', 'Exported look.glb'],
    ['gltf', '{', 'Exported look.gltf'],
    ['obj', '# OpenForge', 'Exported look.obj'],
    ['3mf', 'PK', 'Left out: texture Oak'],
  ]) {
    await menu('Save menu', 'Export')
    await wait(() => js(`!!document.querySelector('.panel select')`), 'export panel')
    await js(`(() => {
      const select = document.querySelector('.panel select')
      select.value = '${kind}'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await wait(() => js(`/Deviation/.test(document.querySelector('.panel').innerText)`), kind)
    if (kind === 'glb') await shot('export')
    const path = join(temp, `look.${kind}`)
    saveAs(path)
    await js(`document.querySelector('.panel .ok').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), `${kind} exported`)
    assert.ok(existsSync(path), `${kind} written`)
    assert.equal(readFileSync(path).toString('latin1', 0, starts.length), starts)
    await wait(() => js(`document.body.innerText.includes(${JSON.stringify(says)})`), says)
    if (kind === '3mf') await shot('export-3mf')
  }
  assert.ok(existsSync(join(temp, 'look.mtl')), 'materials beside the OBJ')
  await noErrors('export')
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

/** Reading what is drawn at points of the model. */
function inkOf({ nav }) {
  // Read the picture around model points: is there ink, and what covers them.
  const look = (points) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      return ${JSON.stringify(points)}.map((p) => {
        const s = e.toScreen(v.target.clone().set(...p))
        const b = new Uint8Array(36)
        gl.readPixels(Math.floor(s.x * r) - 1, Math.floor((e.viewSize.height - s.y) * r) - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, b)
        let ink = false
        for (let i = 0; i < 36; i += 4) ink ||= b[i + 3] > 110 && b[i] + b[i + 1] + b[i + 2] < 330
        return { ink, at: [...b.slice(16, 20)] }
      })
    })()`)
  /** How much of the line from `a` to `b` is drawn, 0 to 1, leaving out its ends. */
  const inked = async (a, b) => {
    // Closer together than the dashes, or they could all land on ink.
    const n = 240
    const points = Array.from({ length: n }, (_, i) =>
      a.map((x, k) => x + (b[k] - x) * (0.12 + (0.76 * i) / (n - 1))),
    )
    return (await look(points)).filter((p) => p.ink).length / n
  }
  const covered = async (point) => (await look([point]))[0].at[3] > 250
  return { inked, look, covered }
}
const all = (share, what) => assert.ok(share > 0.95, `${what} is drawn: ${share}`)
const none = (share, what) => assert.ok(share < 0.15, `${what} is not drawn: ${share}`)
const broken = (share, what) =>
  assert.ok(share > 0.4 && share < 0.95, `${what} is broken: ${share}`)

async function displayStyles(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: display styles, tangent edges, silhouettes, hidden types')
  const kit = await viewportKit(context)
  const { menu, nav, noErrors, onScreen, pose, shot, store, view } = kit

  const { inked, look, covered } = inkOf(kit)
  const style = async (name) => {
    await menu('Display Style', name)
    await pose()
  }
  const setSelect = (label, value) =>
    js(`(() => {
      const el = document.querySelector('.context-menu select[aria-label="${label}"]')
      el.value = ${JSON.stringify(value)}
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
  const rightClick = (selector) =>
    js(
      `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })), void 0`,
    )

  // The block with a filleted corner, and a separate cylinder beside it.
  await store(`s.run('doc.new').then(() => true)`)
  const extruded = async (ops) => {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    for (const op of ops) await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: {
        type: 'extrude',
        sketch: id,
        end1: { type: 'blind', depth: 20 },
        merge: false,
      },
    })
    return id
  }
  const sketch = await extruded([
    { op: 'rectangle', a: [0, 0], b: [60, 40] },
    { op: 'add_circle', center: { at: [15, 15] }, radius: 6 },
  ])
  const corner = (await call('doc.topology')).edges.find((x) =>
    [x.start, x.end].every((p) => Math.abs(p[0] - 60) < 0.1 && Math.abs(p[1] - 40) < 0.1),
  )
  await call('feature.add', { feature: { type: 'fillet', edges: [corner.ref], radius: 5 } })
  await extruded([{ op: 'add_circle', center: { at: [100, 20] }, radius: 10 }])
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  const mesh = await nav('e.body.mesh.geometry.uuid')

  const hiddenEdge = [
    [0, 0, 0],
    [0, 40, 0],
  ]
  const sharpEdge = [
    [60, 0, 20],
    [60, 35, 20],
  ]
  const tangentEdge = [
    [60, 35, 0],
    [60, 35, 20],
  ]
  const topFace = [45, 15, 20]

  await view('iso')
  all(await inked(...sharpEdge), 'shaded with edges: a sharp edge')
  none(await inked(...hiddenEdge), 'shaded with edges: a hidden edge')
  all(await inked(...tangentEdge), 'shaded with edges: a tangent edge')
  assert.ok(await covered(topFace), 'shaded with edges: faces')
  await shot('shaded-edges')

  await style('Shaded')
  none(await inked(...sharpEdge), 'shaded: a sharp edge')
  assert.ok(await covered(topFace), 'shaded: faces')

  await style('Hidden Lines Removed')
  all(await inked(...sharpEdge), 'hidden lines removed: a sharp edge')
  none(await inked(...hiddenEdge), 'hidden lines removed: a hidden edge')
  assert.ok(!(await covered(topFace)), 'hidden lines removed: no shading')
  const edgeAt = async (p) => {
    const at = await onScreen(p)
    return nav(`(() => {
      const p = e.pick(${at.join(',')}, ['edge'])
      if (!p) return null
      const t = e.topology(), i = t.edgeRanges[p.index] * 3, j = t.edgeRanges[p.index + 1] * 3 - 3
      return [[...t.edgePoints.slice(i, i + 3)], [...t.edgePoints.slice(j, j + 3)]]
    })()`)
  }
  assert.equal(await edgeAt([0, 27, 0]), null, 'a hidden edge is not picked')
  await shot('hidden-removed')

  await style('Hidden Lines Visible')
  all(await inked(...sharpEdge), 'hidden lines visible: a sharp edge')
  broken(await inked(...hiddenEdge), 'hidden lines visible: a hidden edge')
  const picked = await edgeAt([0, 27, 0])
  assert.ok(
    picked?.every((p) => Math.abs(p[0]) < 1e-3 && Math.abs(p[2]) < 1e-3),
    `the hidden edge can be picked: ${JSON.stringify(picked)}`,
  )
  await shot('hidden-visible')

  await style('Wireframe')
  all(await inked(...hiddenEdge), 'wireframe: an edge at the back')
  assert.ok(!(await covered(topFace)), 'wireframe: no faces')
  await shot('wireframe')

  // Selected faces are tinted, with the lines still there.
  await style('Hidden Lines Visible')
  const top = (await call('doc.topology')).faces.find(
    (f) => f.centroid[2] > 19.9 && f.centroid[0] < 60,
  )
  const { index } = await call('select.locate', { ref: top.ref })
  await store(`s.pick({ kind: 'face', index: ${index} }, false).then(() => true)`)
  await kit.frame()
  const [{ at: tint }] = await look([topFace])
  assert.ok(
    tint[3] > 40 && tint[3] < 200 && tint[2] > tint[0],
    `a selected face is tinted: ${tint}`,
  )
  broken(await inked(...hiddenEdge), 'a hidden edge behind a selected face')
  await store(`(s.clearSelection(), true)`)

  // Tangent edges follow the document's setting, and undo.
  await style('Hidden Lines Removed')
  await menu('Display Style', 'Tangent Edges Phantom')
  await wait(() => store(`s.snapshot.display.tangent_edges === 'phantom'`), 'phantom is stored')
  await kit.frame()
  broken(await inked(...tangentEdge), 'a phantom tangent edge')
  all(await inked(...sharpEdge), 'a sharp edge beside phantom ones')
  await menu('Display Style', 'Tangent Edges Removed')
  await wait(() => store(`s.snapshot.display.tangent_edges === 'removed'`), 'removed is stored')
  await kit.frame()
  none(await inked(...tangentEdge), 'a removed tangent edge')
  await store(`s.undo().then(() => s.undo()).then(() => true)`)
  await kit.frame()
  all(await inked(...tangentEdge), 'a tangent edge again after undo')

  // Silhouettes, from the top: the cylinder's sides have no edges.
  await view('top')
  const side = [
    [110, 20, 0],
    [110, 20, 20],
  ]
  all(await inked(...side), 'the outline of a cylinder')
  await view('left')
  // Behind the block, seen from the left.
  const far = [
    [100, 30, 0],
    [100, 30, 20],
  ]
  none(await inked(...far), 'an outline behind the block')
  await style('Hidden Lines Visible')
  broken(await inked(...far), 'a dashed outline behind the block')
  // Turning finds new outlines without uploading anything.
  await nav('(v.rotate(0, 60), true)')
  const turned = (await pose()).back
  const across = unit([-turned[1], turned[0]])
  assert.ok(Math.abs(across[0]) > 0.3, 'turned round the cylinder')
  const out = [100 + 10 * across[0], 20 + 10 * across[1]]
  assert.ok((await inked([...out, 0], [...out, 20])) > 0.4, 'the outline moved with the view')
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'nothing was uploaded')

  // One body in its own style, from its menu in the tree.
  await style('Shaded with Edges')
  const second = await store('s.scene.bodies.find((b) => b.faces.length === 3).id')
  await rightClick(`[data-body="${second}"]`)
  await setSelect('Display style', 'hidden_lines_visible')
  await wait(
    () =>
      store(`s.snapshot.display.body_styles[${JSON.stringify(second)}] === 'hidden_lines_visible'`),
    'the body style is stored',
  )
  await view('iso')
  assert.ok(await covered(topFace), 'the other body is still shaded')
  assert.ok(!(await covered([100, 20, 20])), 'the styled body is not')
  await shot('body-style')
  await view('left')
  none(await inked(...far), 'hidden lines behind another, shaded body')
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'styles never replace the mesh')

  // A 3D view keeps its style.
  await style('Wireframe')
  // An earlier area may have left the strip open.
  await js(`document.querySelector('.views-strip-tab')?.click()`)
  await click('＋Capture 3D View')
  await wait(() => store('s.snapshot.display.views3d.length === 1'), 'a 3D view')
  assert.equal(await store('s.snapshot.display.views3d[0].style'), 'wireframe')
  await store(`(window.__openforgeStore.setState({ activeView3d: null }), true)`)
  await style('Shaded')
  await js(`document.querySelector('.view-card').click()`)
  await pose()
  assert.equal(await nav('e.style'), 'wireframe', 'the 3D view brings its style back')
  await js(`document.querySelector('.views-strip-close').click()`)
  await store(`(window.__openforgeStore.setState({ activeView3d: null }), true)`)
  await style('Shaded with Edges')

  // The view's style is stored in the document: undo, redo, save and reopen keep it.
  const viewStyle = async (want, what) => {
    await wait(() => store(`s.snapshot.display.style === ${JSON.stringify(want)}`), what)
    assert.equal((await call('display.get')).display.style, want, what)
    await pose()
    assert.equal(await nav('e.style'), want ?? 'shaded_with_edges', `${what}: the view follows`)
  }
  await viewStyle('shaded_with_edges', 'the style is stored')
  await style('Hidden Lines Removed')
  await viewStyle('hidden_lines_removed', 'another style is stored')
  await store(`s.undo().then(() => true)`)
  await viewStyle('shaded_with_edges', 'undo brings the earlier style back')
  await store(`s.redo().then(() => true)`)
  await viewStyle('hidden_lines_removed', 'redo brings the style back')
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'undo and redo keep the mesh')
  const styled = join(temp, 'visuals-view-style.ofp')
  await call('doc.save', { path: styled })
  await store(`s.newDoc().then(() => true)`)
  await viewStyle(null, 'a new document has no style of its own')
  await store(`s.run('doc.open', { path: ${JSON.stringify(styled)} }).then(() => true)`)
  await viewStyle('hidden_lines_removed', 'the style is reopened')
  none(await inked(...hiddenEdge), 'reopened: a hidden edge')
  await style('Shaded with Edges')
  await viewStyle('shaded_with_edges', 'back to the default')
  await noErrors('display styles')

  // Types of entity.
  const front = { type: 'front_plane' }
  const hole = (await call('doc.topology')).faces.find((f) => Math.abs(f.radius - 6) < 0.01)
  await call('feature.add', {
    feature: { type: 'plane', mode: 'offset', reference: front, distance: 30 },
  })
  await call('feature.add', { feature: { type: 'axis', mode: 'cylinder', face: hole.ref } })
  await call('feature.add', {
    feature: { type: 'point', mode: 'coordinates', x: 5, y: 50, z: 10 },
  })
  await call('display.camera.add', {
    pose: { position: [150, 60, 60], target: [30, 20, 10], up: [0, 1, 0], fov: 0.6 },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.datums.length === 3'), 'three datums')
  await view('iso')
  const shown = () =>
    nav(`({
      ...Object.fromEntries(e.datumGroup.children.map((o) => [o.userData.type, o.visible])),
      sketches: e.sketchGroup.visible,
      origins: e.originGroup.visible,
      temporary_axes: e.temporaryGroup.children.length > 0,
      cameras: e.glyphGroup.children.some((o) => o.userData.type === 'cameras'),
      lights: e.glyphGroup.children.some((o) => o.userData.type === 'lights'),
    })`)
  const defaults = {
    planes: true,
    axes: true,
    points: true,
    sketches: true,
    origins: true,
    temporary_axes: false,
    cameras: false,
    lights: false,
  }
  assert.deepEqual(await shown(), defaults)
  const toggled = async (item, type, visible) => {
    await click(item)
    await wait(async () => (await shown())[type] === visible, `${item} ${visible}`)
  }
  await click('Hide/Show Types')
  await toggled('Planes', 'planes', false)
  await toggled('Axes', 'axes', false)
  await toggled('Points', 'points', false)
  await toggled('Origins', 'origins', false)
  await toggled('Temporary Axes', 'temporary_axes', true)
  await toggled('Cameras', 'cameras', true)
  await toggled('Lights', 'lights', true)
  assert.ok(await js(`!!document.querySelector('.of-menu')`), 'the menu stays open')
  // The hole's and the cylinder's axes; the fillet has none.
  const ends = await nav(
    `[...e.temporaryGroup.children[0].geometry.getAttribute('position').array]`,
  )
  assert.equal(ends.length, 12, 'two temporary axes')
  assert.deepEqual(
    [0, 6]
      .map((i) =>
        ends
          .slice(i, i + 2)
          .map(Math.round)
          .join(),
      )
      .sort(),
    ['100,20', '15,15'],
  )
  await shot('types')
  const choices = await shown()
  await click('Hide All Types')
  await wait(async () => Object.values(await shown()).every((x) => !x), 'everything is hidden')
  assert.equal((await call('display.get')).display.hidden_types.all, true, 'stored')
  const plane = await onScreen([30, 20, 30])
  assert.equal(await nav(`e.pick(${plane.join(',')}, ['datum'])`), null, 'hidden, so not picked')
  await click('Hide All Types')
  await wait(async () => (await shown()).cameras, 'the choices come back')
  assert.deepEqual(await shown(), choices)
  await toggled('Planes', 'planes', true)
  await js(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
  )

  // Relations and dimension names while a sketch is open.
  await store(`s.editSketch(${sketch}).then(() => true)`)
  await store(
    `s.sketchEdit({ op: 'constraint', constraint: { type: 'radius', curve: s.sketch.curves.find((c) => c.type === 'circle').id, value: 6 } }).then(() => true)`,
  )
  const labels = (kind) => js(`document.querySelectorAll('.viewport .label.${kind}').length`)
  const dimension = () => js(`document.querySelector('.viewport .label.dim')?.textContent`)
  await wait(async () => (await labels('rel')) > 0 && (await labels('dim')) > 0, 'sketch labels')
  assert.doesNotMatch(await dimension(), /=/)
  await click('Hide/Show Types')
  await click('Sketch Relations')
  await wait(async () => (await labels('rel')) === 0, 'relations are hidden')
  assert.ok((await labels('dim')) > 0, 'dimensions are not')
  await click('Dimension Names')
  await wait(async () => /^D\d+ = /.test(await dimension()), 'dimension names')
  await click('Dimension Names')
  await click('Hide/Show Types')
  await store(`s.closeSketch().then(() => true)`)
  await noErrors('hidden types')

  // Components of an assembly in their own styles.
  const path = join(temp, 'visuals-styles.ofp')
  await call('doc.save', { path })
  // Mesh bodies have no edges, but creases and outlines.
  await call('feature.add', { feature: { type: 'convert_to_mesh', body: second } })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => nav('e.meshBodies.length === 1'), 'a mesh body')
  await style('Hidden Lines Removed')
  await view('top')
  all(await inked(...side), 'the outline of a mesh body')
  assert.ok(!(await covered([103, 30, 10])), 'a mesh body without shading')
  await style('Shaded')
  assert.ok(await covered([103, 30, 10]), 'a shaded mesh body')
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  assert.equal(await nav('e.style'), 'shaded_with_edges', 'another document, its own style')
  for (const x of [0, 200])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await view('iso')
  const key = await store('s.asmScene.instances[1].key')
  await rightClick(`[data-component="${key.join('/')}"]`)
  await setSelect('Display style', 'hidden_lines_visible')
  await wait(() => store('s.assembly.display.component_styles.length === 1'), 'stored')
  await store(`(s.selectComponents([]), true)`)
  await kit.frame()
  const moved = (p) => [p[0] + 200, p[1], p[2]]
  assert.ok(await covered(topFace), 'the first component is shaded')
  none(await inked(...hiddenEdge), 'a hidden edge of the first component')
  assert.ok(!(await covered(moved(topFace))), 'the second is not')
  broken(await inked(...hiddenEdge.map(moved)), 'a hidden edge of the second component')
  await shot('component-style')
  await style('Wireframe')
  all(await inked(...hiddenEdge), 'the first component follows the view')
  broken(await inked(...hiddenEdge.map(moved)), 'the second keeps its own')
  await wait(
    () => store(`s.assembly.display.style === 'wireframe'`),
    "the assembly's style is stored",
  )
  await store(`s.undo().then(() => true)`)
  await wait(() => nav(`e.style === 'shaded_with_edges'`), "undo in an assembly's view")
  assert.equal(await store('s.assembly.display.style'), null, 'as before it was set')
  assert.equal(await store('s.asmScene.instances.length'), 2, 'the components stay drawn')
  await noErrors('component styles')
  await store(`s.newDoc().then(() => true)`)
  await pose()
}

/** Lines that something in front should cover, and picking past it. */
async function coveredLines(context) {
  const { call, wait, temp } = context
  console.log('Visuals smoke: long bores, thin panels, picking through mixed styles')
  const kit = await viewportKit(context)
  const { frame, input, nav, noErrors, onScreen, pose, shot, store, view } = kit
  const { inked, covered } = inkOf(kit)
  const style = async (name) => {
    await store(`s.editDisplay('display.options.set', { style: '${name}' }).then(() => true)`)
    await wait(() => nav(`e.style === '${name}'`), name)
    await frame()
  }
  const perspective = async (on) => {
    await nav(`(e.setPerspective(${on}), true)`)
    await pose()
  }
  /** Extrude shapes drawn on the front plane from `from` to `from + depth`. */
  const extrude = async (ops, from, depth) => {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    for (const op of ops) await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: {
        type: 'extrude',
        sketch: id,
        end1: { type: 'blind', depth },
        start_offset: from,
        merge: false,
      },
    })
  }
  /** The most that a colour differs from the middle one in the 9 by 9 pixels round a point. */
  const uneven = (p) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      const s = e.toScreen(v.target.clone().set(${p.join(',')}))
      const b = new Uint8Array(324)
      gl.readPixels(Math.floor(s.x * r) - 4, Math.floor((e.viewSize.height - s.y) * r) - 4, 9, 9, gl.RGBA, gl.UNSIGNED_BYTE, b)
      return Math.max(...b.map((x, i) => Math.abs(x - b[160 + (i % 4)])))
    })()`)
  const circle = (at, radius) => ({ op: 'add_circle', center: { at }, radius })
  const part = async (bodies, what) => {
    await store(`s.run('doc.new').then(() => true)`)
    for (const [ops, from, depth] of bodies) await extrude(ops, from, depth)
    await store(`s.run('doc.info').then(() => true)`)
    await wait(() => store(`s.scene?.bodies.length === ${bodies.length}`), what)
  }

  // A long square bar with a round bore, and a shaft beside it.
  await part(
    [
      [[{ op: 'rectangle', a: [-10, -10], b: [10, 10] }, circle([0, 0], 8)], 0, 300],
      [[circle([0, 40], 10)], 0, 300],
    ],
    'a bar and a shaft',
  )
  for (const lens of [false, true]) {
    const name = lens ? 'in perspective' : 'orthographic'
    await perspective(lens)
    await view('right')
    const along = (y) => [
      [0, y, 0],
      [0, y, 300],
    ]
    for (const [wanted, bore] of [
      ['hidden_lines_removed', none],
      ['hidden_lines_visible', broken],
    ]) {
      await style(wanted)
      await shot(`bore-${wanted}${lens ? '-perspective' : ''}`)
      for (const y of [-8, 8]) bore(await inked(...along(y)), `${wanted} ${name}: the bore`)
      all(await inked([10, 10, 0], [10, 10, 300]), `${wanted} ${name}: the bar's edge`)
      for (const y of [30, 50]) all(await inked(...along(y)), `${wanted} ${name}: the shaft`)
    }
  }
  await perspective(false)

  // Close up, no part of the width of the shaft's outline is under its facets.
  await style('hidden_lines_removed')
  for (const [name, back] of [
    ['square on', [1, 0, 0]],
    ['at an angle', unit([1, 0.4, 0.7])],
  ]) {
    // Where the outline is: square to both the axis and the line of sight.
    const side = unit([-back[1], back[0], 0])
    const at = [side[0] * 10, 40 + side[1] * 10, 150]
    const eye = at.map((x, i) => x + back[i] * 300)
    await nav(
      `(e.goToPose(${JSON.stringify({ position: eye, target: at, up: [0, 0, 1], height: 2 })}), true)`,
    )
    await pose()
    const width = await nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      const c = v.target.clone().set(${at.join(',')})
      const s = e.toScreen(c), t = e.toScreen(c.add(v.target.clone().set(0, 0, 0.01)))
      const l = Math.hypot(t.x - s.x, t.y - s.y), n = [-(t.y - s.y) / l, (t.x - s.x) / l]
      let ink = 0
      for (let i = -60; i <= 60; i++) {
        const b = new Uint8Array(4)
        gl.readPixels(Math.round((s.x + n[0] * i / 2) * r), Math.round((e.viewSize.height - s.y - n[1] * i / 2) * r), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b)
        if (b[3] > 60 && b[0] + b[1] + b[2] < 500) ink += 0.5
      }
      return ink
    })()`)
    await shot(`shaft-close-${name.replaceAll(' ', '-')}`)
    assert.ok(width >= 1 && width <= 3, `the shaft's outline ${name} is whole: ${width} px`)
  }

  // A seam is not drawn, so it is picked only for panels that ask for edges.
  const seam = await nav(`(() => {
    const t = e.topology()
    for (let i = 0; i + 1 < t.edgeRanges.length; i++) {
      const p = [...t.edgePoints.slice(3 * t.edgeRanges[i], 3 * t.edgeRanges[i] + 3)]
      if (t.edgeFlags[i] === 2 && p[1] > 25) return { index: i, p }
    }
  })()`)
  assert.ok(seam, 'the shaft has a seam')
  const out = unit([seam.p[0], seam.p[1] - 40, 0])
  const mid = [seam.p[0], seam.p[1], 150]
  await nav(
    `(e.goToPose(${JSON.stringify({ position: mid.map((x, i) => x + out[i] * 300), target: mid, up: [0, 0, 1], height: 40 })}), true)`,
  )
  await pose()
  const onSeam = (await onScreen(mid)).join(',')
  assert.equal((await nav(`e.pick(${onSeam}, ['edge', 'face'])`))?.kind, 'face', 'the face there')
  assert.deepEqual(
    await nav(`e.pick(${onSeam}, ['edge', 'face'], true)`),
    { kind: 'edge', index: seam.index },
    'the seam, when asked for',
  )

  // A thin panel hides what is fixed to its back, however small it is drawn.
  await part(
    [
      [[{ op: 'rectangle', a: [0, 0], b: [1500, 1000] }], 0, 1.5],
      [[{ op: 'rectangle', a: [300, 300], b: [1200, 700] }], -40, 40],
    ],
    'a panel with a rib',
  )
  const rib = [
    [300, 300, 0],
    [1200, 300, 0],
  ]
  const rim = [
    [0, 0, 1.5],
    [1500, 0, 1.5],
  ]
  for (const lens of [false, true]) {
    await perspective(lens)
    for (const wanted of ['shaded_with_edges', 'hidden_lines_removed'])
      for (const out of [1, 8]) {
        await style(wanted)
        await view('front')
        await nav(`(v.zoom(${out}, v.target.clone()), true)`)
        await pose()
        const what = `${wanted}, ${(await nav('v.pixel')).toFixed(1)} mm a pixel, perspective ${lens}`
        await shot(`panel-${wanted}-${out}${lens ? '-perspective' : ''}`)
        none(await inked(...rib), `the rib behind the panel: ${what}`)
        assert.ok((await uneven([300, 300, 0])) < 12, `nor its edges seen end-on: ${what}`)
        all(await inked(...rim), `the panel's own edge: ${what}`)
        await view('back')
        await nav(`(v.zoom(${out}, v.target.clone()), true)`)
        await pose()
        all(await inked([300, 300, -40], [1200, 300, -40]), `the rib from behind: ${what}`)
      }
  }
  await perspective(false)
  await noErrors('covered lines')

  // A small block inside a big one, each in its own style: as bodies, then
  // as components. What is drawn is what can be picked.
  const box = (a, b) => [{ op: 'rectangle', a: [a, a], b: [b, b] }]
  const [outer, inner] = [
    [box(0, 100), 0, 100],
    [box(30, 70), 30, 40],
  ]
  const cases = [
    // Outer and inner style; what is picked on the inner block's front edge,
    // its rear edge, its face, and the outer block's rear edge.
    ['shaded_with_edges', 'wireframe', 'outer', 'outer', 'outer', 'outer'],
    ['shaded_with_edges', 'hidden_lines_visible', 'outer', 'outer', 'outer', 'outer'],
    ['hidden_lines_removed', 'wireframe', 'outer', 'outer', 'outer', 'outer'],
    ['hidden_lines_visible', 'shaded_with_edges', 'outer', 'outer', 'outer', 'outer edge'],
    ['wireframe', 'shaded_with_edges', 'inner edge', 'inner', 'inner', 'outer edge'],
    ['wireframe', 'hidden_lines_visible', 'inner edge', 'inner edge', 'inner', 'outer edge'],
  ]
  const check = async (pickAt, setStyles) => {
    for (const [outside, inside, ...expected] of cases) {
      await setStyles(outside, inside)
      await frame()
      const points = [
        [50, 70, 70],
        [50, 30, 30],
        [50, 50, 70],
        [50, 0, 0],
      ]
      for (const [i, p] of points.entries())
        assert.equal(
          await pickAt(p),
          expected[i],
          `${inside} inside ${outside}: ${['front edge', 'rear edge', 'face', 'outer rear edge'][i]}`,
        )
      assert.equal(
        await covered([50, 50, 70]),
        outside.startsWith('shaded') || (inside.startsWith('shaded') && outside === 'wireframe'),
        `${inside} inside ${outside}: shading`,
      )
    }
  }
  // Slightly from above, so that front and rear edges are apart on screen.
  const pose3 = { position: [50, 150, 550], target: [50, 50, 50], up: [0, 1, 0], height: 160 }
  const look3 = async () => {
    await nav(`(e.goToPose(${JSON.stringify(pose3)}), true)`)
    await pose()
  }
  const answer = (pick, own) =>
    pick && `${own ? 'inner' : 'outer'}${pick.kind === 'edge' ? ' edge' : ''}`

  await part([outer, inner], 'nested bodies')
  await look3()
  const bodies = await store(
    `s.scene.bodies.map((b) => ({ id: b.id, faces: b.faces, edges: b.edges }))`,
  )
  const small = await nav(`(() => {
    const t = e.topology()
    return [...t.vertices.slice(0, 3)].every((x) => x > 29 && x < 71) ? 0 : 1
  })()`)
  const innerBody = bodies.find((b) => b.edges.includes(0) === (small === 0))
  const outerBody = bodies.find((b) => b !== innerBody)
  await check(
    async (p) => {
      const pick = await nav(`e.pick(${(await onScreen(p)).join(',')}, ['edge', 'face'])`)
      return answer(
        pick,
        innerBody[pick?.kind === 'edge' ? 'edges' : 'faces'].includes(pick?.index),
      )
    },
    async (outside, inside) => {
      for (const [body, style] of [
        [outerBody, outside],
        [innerBody, inside],
      ])
        await store(
          `s.editDisplay('display.body_style.set', { bodies: ['${body.id}'], style: '${style}' }).then(() => true)`,
        )
    },
  )

  const paths = []
  for (const [name, body] of [
    ['outer', outer],
    ['inner', inner],
  ]) {
    await part([body], name)
    paths.push(join(temp, `visuals-${name}.ofp`))
    await call('doc.save', { path: paths.at(-1) })
  }
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const path of paths)
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [0, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await look3()
  const keys = await store('s.asmScene.instances.map((i) => i.key)')
  await check(
    async (p) => {
      const pick = await nav(
        `n.tools.assembly.pick(${(await onScreen(p)).join(',')}, ['edge', 'face'])`,
      )
      return answer(pick, pick?.component.join() === keys[1].join())
    },
    async (outside, inside) => {
      for (const [i, style] of [outside, inside].entries())
        await store(
          `s.editDisplay('display.component_style.set', { component: ${JSON.stringify(keys[i])}, style: '${style}' }).then(() => true)`,
        )
    },
  )
  await shot('nested')
  assert.ok(
    await nav('[...n.tools.assembly.parts.values()].every((p) => p.passes.size === 1)'),
    'lines of styles no longer used are freed',
  )

  // A drag the system takes away ends where it was, and no longer follows.
  const place = () => store('s.asmPreview?.[1].transform ?? s.asmScene.instances[1].transform')
  const alt = { button: 'left', clickCount: 1, modifiers: ['alt'] }
  const held = { button: 'left', modifiers: ['alt', 'leftButtonDown'] }
  const grab = await onScreen([50, 50, 70])
  const start = await place()
  input('mouseMove', ...grab)
  input('mouseDown', ...grab, alt)
  for (const x of [20, 40]) {
    input('mouseMove', grab[0] + x, grab[1], held)
    await frame()
  }
  await wait(async () => (await place())[12] > start[12] + 1, 'the inner component is dragged')
  await nav(
    `(e.canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })), true)`,
  )
  await wait(() => store('s.asmPreview === null'), 'the drag ends')
  const left = await place()
  assert.ok(left[12] > start[12] + 1, 'it stays where it was dragged')
  input('mouseMove', grab[0] + 90, grab[1], held)
  await frame()
  input('mouseUp', grab[0] + 90, grab[1], alt)
  await frame()
  assert.deepEqual(await place(), left, 'and lets go of the cursor')
  await store(`s.undo().then(() => true)`)
  nearVec(await place(), start, 1e-9, 'one step to undo')
  await noErrors('mixed styles')
  await store(`s.newDoc().then(() => true)`)
  await pose()
}
