// The Orientation dialog, cameras, snapshots and walk-throughs.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dot, near, nearVec, unit, viewportKit } from './kit.mjs'

export async function viewTools(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: orientation dialog, cameras, snapshots, walk-through')
  const kit = await viewportKit(context)
  const { canvas, drag, frame, menu, nav, noErrors, pose, shot, store, view } = kit
  const middle = [canvas.x + canvas.w / 2, canvas.y + canvas.h / 2]
  const display = async () => (await call('display.get')).display
  const panel = async (item) => {
    await menu('Orientation', item)
    await wait(() => js(`!!document.querySelector('.sidebar .panel')`), `${item} opens`)
  }
  const closePanel = async () => {
    await js(`document.querySelector('.sidebar .panel .cancel').click()`)
    await wait(() => store('!s.panel'), 'the panel closes')
  }
  /** Type into a React input and leave it. */
  const type = (selector, text) =>
    js(`(() => {
      const el = ${selector}
      el.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.blur()
    })()`)
  const field = (label) =>
    `[...document.querySelectorAll('.sidebar .field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(label)}).querySelector('input')`
  const key = (code, type = 'keydown', init = {}) =>
    js(
      `document.querySelector('.viewport canvas').dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${code === 'Escape' ? 'Escape' : code.replace('Key', '').toLowerCase()}', bubbles: true, cancelable: true, ...${JSON.stringify(init)} })), void 0`,
    )
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // Two blocks, 40 mm cubes side by side.
  await store(`s.newDoc().then(() => true)`)
  for (const x of [0, 60]) {
    const sketch = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
    await call('sketch.edit', { id: sketch, op: { op: 'rectangle', a: [x, 0], b: [x + 40, 40] } })
    await call('sketch.close')
    await call('feature.add', {
      feature: { type: 'extrude', sketch, end1: { type: 'blind', depth: 40 }, merge: false },
    })
  }
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  await view('fit')

  // ---- Orientation dialog ----

  await menu('Orientation', 'Orientation Dialog')
  const dialog = () => js(`!!document.querySelector('.orientation-dialog')`)
  const pick = (selector) =>
    js(`document.querySelector('.orientation-dialog ${selector}').click(), void 0`)
  assert.ok(await dialog(), 'the dialog opens')
  await pick('[data-view="right"]')
  nearVec((await pose()).back, [1, 0, 0], 1e-6, 'right, from the dialog')
  assert.equal(await dialog(), false, 'it closes once a view is picked')
  await menu('Orientation', 'Orientation Dialog')
  await click('Keep open')
  await pick('[data-view="top"]')
  nearVec((await pose()).back, [0, 1, 0], 1e-6, 'top')
  assert.ok(await dialog(), 'pinned, it stays')

  // Named views.
  await nav('(v.step(0.4, 0.3, 0), true)')
  const odd = await pose()
  await js(`document.querySelector('[aria-label="New view name"]').focus()`)
  await type(`document.querySelector('[aria-label="New view name"]')`, 'Corner')
  await click('Save View')
  await wait(() => store(`s.snapshot.display.named_views.length === 1`), 'a named view')
  await click('Save View')
  await wait(() => store(`s.snapshot.display.named_views.length === 2`), 'one with its own name')
  assert.deepEqual(
    (await display()).named_views.map((v) => v.name),
    ['Corner', 'View 1'],
  )
  await view('front')
  await pick('[data-name="Corner"] .saved-name')
  let p = await pose()
  nearVec(p.back, odd.back, 1e-6, 'the named view comes back')
  near(p.halfHeight, odd.halfHeight, 1e-6, 'at its zoom')
  await click('Delete View 1')
  await wait(() => store(`s.snapshot.display.named_views.length === 1`), 'a view deleted')

  // Not pinned, one click goes to the view and closes the dialog; two rename it.
  await click('Keep open')
  const corner = await js(`(() => {
    const r = document.querySelector('.orientation-dialog [data-name="Corner"] .saved-name').getBoundingClientRect()
    return [r.left + r.width / 2, r.top + r.height / 2]
  })()`)
  kit.input('mouseMove', ...corner)
  for (const clickCount of [1, 2]) {
    kit.input('mouseDown', ...corner, { button: 'left', clickCount })
    kit.input('mouseUp', ...corner, { button: 'left', clickCount })
  }
  await wait(
    () => js(`!!document.querySelector('.orientation-dialog [aria-label="Name"]')`),
    'name',
  )
  await pause(700)
  await type(`document.querySelector('.orientation-dialog [aria-label="Name"]')`, 'Edge')
  await wait(() => store(`s.snapshot.display.named_views[0].name === 'Edge'`), 'a view renamed')
  assert.ok(await dialog(), 'the dialog waits for the name')
  await pick('[data-name="Edge"] .saved-name')
  await wait(async () => !(await dialog()), 'a single click closes it')
  await menu('Orientation', 'Orientation Dialog')
  await click('Keep open')

  // Redefining front turns every standard view and the cube.
  await view('top')
  await click('Update')
  await wait(() => store('!!s.snapshot.display.front'), 'front redefined')
  p = await pose()
  nearVec(p.back, [0, 1, 0], 1e-6, 'the view itself stays')
  const current = () => js(`document.querySelector('.view-cube .current')?.dataset.view ?? null`)
  await frame()
  assert.equal(await current(), 'front', 'the cube says front')
  for (const [name, back, up] of [
    ['front', [0, 1, 0], [0, 0, -1]],
    ['back', [0, -1, 0], [0, 0, -1]],
    ['left', [-1, 0, 0], [0, 0, -1]],
    ['right', [1, 0, 0], [0, 0, -1]],
    ['top', [0, 0, -1], [0, -1, 0]],
    ['bottom', [0, 0, 1], [0, 1, 0]],
    ['iso', unit([1, 1, -1]), null],
    ['dimetric', unit([1, 1, -0.534]), null],
    ['trimetric', unit([1, 0.75, -0.65]), null],
  ]) {
    p = await view(name)
    nearVec(p.back, back, 1e-6, `${name} follows front`)
    if (up) nearVec(p.up, up, 1e-6, `${name} is the right way up`)
    await frame()
    if (up) assert.equal(await current(), name, `the cube shows ${name}`)
  }
  await shot('orientation')
  await js(
    `document.querySelector('.view-cube [data-view="front"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
  )
  nearVec((await pose()).back, [0, 1, 0], 1e-6, 'front on the cube')
  // Any standard view can be the one that is matched.
  await js(`(() => {
    const el = document.querySelector('[aria-label="Current view becomes"]')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, 'right')
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await click('Update')
  await wait(async () => {
    await frame()
    return (await current()) === 'right'
  }, 'the old top is right')
  await store(`s.undo().then(() => true)`)
  await wait(async () => (await frame(), await current()) === 'front', 'undone')
  await click('Reset')
  await wait(() => store('s.snapshot.display.front === null'), 'front as it was')
  nearVec((await view('front')).back, [0, 0, 1], 1e-6, 'the original front')
  // Unpinned again: later scenarios expect it to close once a view is picked.
  await click('Keep open')
  await click('Close')
  assert.equal(await dialog(), false)
  await noErrors('orientation dialog')

  // ---- Cameras ----

  const before = await view('iso')
  await panel('Cameras')
  await click('Add Camera from View')
  await wait(() => store('s.snapshot.display.cameras.length === 1'), 'a camera')
  const camera = async () => (await display()).cameras[0]
  let c = await camera()
  assert.ok(c.pose.fov > 0, 'it has a field of view')
  nearVec(unit(c.pose.position.map((x, i) => x - c.pose.target[i])), before.back, 1e-6, 'its view')
  await click(`Look through ${c.name}`)
  p = await pose()
  nearVec(p.position, c.pose.position, 1e-4, 'the view is at the camera')
  near(p.fov, c.pose.fov, 1e-9, 'through its lens')

  // Navigating moves the camera: one edit for the whole drag.
  let revision = await store('s.snapshot.revision')
  await drag(middle, [middle[0] + 80, middle[1] + 30])
  await wait(
    async () => dot(unit((await camera()).pose.position), unit(c.pose.position)) < 0.9999,
    'the camera moved',
  )
  p = await pose()
  c = await camera()
  nearVec(c.pose.position, p.position, 1e-4, 'to where the view is')
  assert.equal(await store('s.snapshot.revision'), revision + 1, 'as one edit')
  await store(`s.undo().then(() => true)`)
  await wait(
    async () => dot((await pose()).back, before.back) > 1 - 1e-6,
    'undo brings the view back with the camera',
  )
  c = await camera()

  // Its numbers: the view follows them.
  await type(field('Roll'), '30')
  await wait(async () => Math.abs((await camera()).roll - Math.PI / 6) < 1e-9, 'rolled')
  await wait(async () => dot((await pose()).up, before.up) < 0.9, 'the view rolls')
  near(dot((await pose()).up, before.up), Math.cos(Math.PI / 6), 1e-6, 'by 30°')
  await type(field('Field of view'), '50')
  await wait(async () => Math.abs((await pose()).fov - (50 * Math.PI) / 180) < 1e-9, 'its lens')
  // Moved by hand, it keeps its roll.
  await drag(middle, [middle[0] + 60, middle[1]])
  const eye = c.pose.position
  await wait(
    async () => Math.hypot(...(await camera()).pose.position.map((x, i) => x - eye[i])) > 1,
    'moved',
  )
  near((await camera()).roll, Math.PI / 6, 1e-9, 'the roll is kept')
  await shot('camera')

  // Locked, nothing by hand moves it or the view.
  await click(`Lock ${c.name}`)
  await wait(async () => (await camera()).locked, 'locked')
  p = await pose()
  revision = await store('s.snapshot.revision')
  await drag(middle, [middle[0] - 90, middle[1] + 40])
  await js(
    `document.querySelector('.viewport canvas').dispatchEvent(new WheelEvent('wheel', { clientX: ${middle[0]}, clientY: ${middle[1]}, deltaY: -300, bubbles: true, cancelable: true })), void 0`,
  )
  await kit.key('ArrowRight')
  await view('fit')
  await pause(500)
  assert.deepEqual(await pose(), p, 'the view did not move')
  assert.equal(await store('s.snapshot.revision'), revision, 'nor the camera')
  assert.ok(await js(`document.querySelector('.camera-fields').disabled`), 'nor by numbers')

  // Going to another view leaves it, back to the projection from before.
  const stays = (await camera()).pose
  p = await view('front')
  nearVec(p.back, [0, 0, 1], 1e-6, 'front leaves the camera')
  assert.equal(p.fov, undefined, 'orthographic again')
  assert.equal(await js(`!!document.querySelector('.view-badge')`), false, 'no camera badge')
  await drag(middle, [middle[0] + 50, middle[1]])
  await pause(500)
  assert.deepEqual((await camera()).pose, stays, 'the camera stays')
  await view('front')
  await click(`Look through ${c.name}`)
  assert.ok((await pose()).fov)
  await click('Leave Camera')
  p = await pose()
  nearVec(p.back, [0, 0, 1], 1e-6, 'back to the view before')
  assert.equal(p.fov, undefined)
  // Deleting the camera in use leaves it too.
  await click(`Look through ${c.name}`)
  await pose()
  await click(`Delete ${c.name}`)
  await wait(() => store('!s.snapshot.display.cameras.length'), 'deleted')
  await frame()
  assert.equal(
    await js(`!!document.querySelector('.view-badge')`),
    false,
    'nothing to look through',
  )
  await store(`s.undo().then(() => true)`)

  // Looking through cameras without a lens, or that don't say, is not an edit.
  const at = { position: [20, 20, 90], target: [20, 20, 20], up: [0, 1, 0] }
  for (const [name, more] of [
    ['Flat', { height: 120 }],
    ['Plain', {}],
  ]) {
    await store(
      `s.editDisplay('display.camera.add', ${JSON.stringify({ name, pose: { ...at, ...more } })}).then(() => true)`,
    )
    revision = await store('s.snapshot.revision')
    await click(`Look through ${name}`)
    p = await pose()
    nearVec(p.target, at.target, 1e-6, `through ${name}`)
    assert.equal(p.height, more.height, `${name} has its projection`)
    await pause(700)
    assert.equal(await store('s.snapshot.revision'), revision, `${name}: looking is not an edit`)
  }
  await click('Look through Flat')
  await pose()
  await drag(middle, [middle[0] + 60, middle[1]])
  await wait(() => store(`s.snapshot.revision === ${revision + 1}`), 'moving it is one')
  await click('Leave Camera')
  await closePanel()
  await noErrors('cameras')

  // ---- Snapshots ----

  const bodies = await store('s.scene.bodies.map((b) => b.id)')
  await call('body.display', { id: bodies[1], hidden: true })
  await store(`s.run('doc.info').then(() => true)`)
  await view('right')
  await menu('Display Style', 'Wireframe')
  await panel('Snapshots')
  await click('Take Snapshot')
  await wait(() => store('s.snapshot.display.snapshots.length === 1'), 'a snapshot')
  const [saved] = (await display()).snapshots
  assert.deepEqual(saved.hidden, [bodies[1]], 'it knows what is hidden')
  assert.equal(saved.style, 'wireframe')
  assert.ok(await js(`!!document.querySelector('.saved-row img')`), 'with a thumbnail')
  await call('body.display', { id: bodies[1], hidden: false })
  await store(`s.run('doc.info').then(() => true)`)
  await store(`s.editDisplay('display.options.set', { style: 'shaded' }).then(() => true)`)
  await view('iso')
  const hiddenFaces = () => nav('e.body.hidden.face.size')
  assert.equal(await hiddenFaces(), 0, 'both blocks show')
  revision = await store('s.snapshot.revision')
  await js(`document.querySelector('.saved-row .saved-name').click(), void 0`)
  p = await pose()
  nearVec(p.back, [1, 0, 0], 1e-6, 'the snapshot turns the view')
  assert.equal(await hiddenFaces(), 6, 'hides the block')
  assert.equal(await nav('e.style'), 'wireframe', 'and brings its style')
  assert.equal(await store('s.snapshot.revision'), revision, 'without an edit')
  await shot('snapshot')
  await js(`document.querySelector('.saved-row .saved-name').click(), void 0`)
  await frame()
  assert.equal(await hiddenFaces(), 0, 'and lets go again')
  assert.equal(await nav('e.style'), 'shaded')
  await closePanel()
  await noErrors('snapshots')

  // ---- Walk-through ----

  await view('front')
  await panel('Walk-through')
  await click('Start Walking')
  await frame()
  const start = await pose()
  assert.ok(start.fov, 'walking is in perspective')
  nearVec(start.back, [0, 0, 1], 1e-6, 'from the current view')
  await click('Record')
  await wait(() => js(`!!document.querySelector('.view-badge .recording')`), 'recording')
  await key('KeyW')
  await wait(async () => (await pose()).position[2] < start.position[2] - 5, 'walked forward')
  await key('KeyW', 'keyup')
  p = await pose()
  near(p.position[0], start.position[0], 1e-6, 'straight on')
  near(p.position[1], start.position[1], 1e-6, 'and level')
  assert.equal(await store('s.sketch'), null, 'the keys are the walk’s alone')
  await drag(middle, [middle[0] + 100, middle[1]])
  p = await pose()
  near(Math.atan2(-p.back[0], p.back[2]), 0.4, 1e-6, 'dragging looks around')
  await key('KeyD')
  await wait(async () => (await pose()).position[0] > p.position[0] + 3, 'sideways')
  await key('KeyD', 'keyup')
  await shot('walk')
  const stop = await pose()
  await key('Escape')
  await wait(() => store('s.snapshot.display.walks.length === 1'), 'the walk is recorded')
  assert.ok(await store(`s.panel?.type === 'walk_through'`), 'Escape ends the walk, not the panel')
  const [path] = (await display()).walks
  assert.ok(path.keys.length >= 3 && path.keys.length < 60, `few keys: ${path.keys.length}`)
  nearVec(path.keys[0].pose.position, start.position, 1e-6, 'it starts at the start')
  nearVec(path.keys.at(-1).pose.position, stop.position, 1e-6, 'and ends at the end')

  assert.ok((await pose()).fov, 'the view stays as the walk left it')
  p = await view('front')
  assert.equal(p.fov, undefined, 'another view is in the projection from before')
  await click(`Play ${path.name}`)
  await wait(async () => {
    const z = (await nav('v.pose().position'))[2]
    return z < start.position[2] - 2 && z > stop.position[2] - 1
  }, 'playing')
  await wait(() => js(`!document.querySelector('.view-badge')`), 'played')
  p = await pose()
  nearVec(p.position, stop.position, 1e-4, 'playback ends where the walk did')
  await click('Previous View')
  p = await pose()
  nearVec(p.back, [0, 0, 1], 1e-6, 'one step back past all of it')
  assert.equal(p.fov, undefined, 'in the projection from before')
  // Moving by hand takes over from a playback.
  await click(`Play ${path.name}`)
  await frame()
  await kit.key('ArrowRight')
  await wait(() => js(`!document.querySelector('.view-badge')`), 'stopped by hand')

  // Opening a drawing ends a walk: its keys and frames go with the viewport.
  const file = join(temp, 'view-tools.ofp')
  await call('doc.save', { path: file })
  await store(`s.run('doc.info').then(() => true)`)
  await click('Start Walking')
  await key('KeyW')
  p = await nav('(window.__walked = v, v.pose().position)')
  await wait(async () => (await nav('v.pose().position'))[2] < p[2] - 1, 'walking')
  const kept = await display()
  await store(`s.run('drawing.new').then(() => true)`)
  await wait(() => js(`!document.querySelector('.viewport canvas')`), 'a drawing')
  const walked = () => js('window.__walked.pose().position')
  p = await walked()
  await pause(300)
  assert.deepEqual(await walked(), p, 'nothing moves the view that is gone')
  assert.equal(
    await js(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }))`,
    ),
    true,
    'the drawing has its keys',
  )
  await store(`s.run('doc.open', { path: ${JSON.stringify(file)} }).then(() => true)`)
  await wait(() => js(`!!document.querySelector('.viewport canvas')`), 'the part again')
  await frame()
  await panel('Walk-through')
  await closePanel()
  await noErrors('walk-through')

  // ---- Save and reopen ----

  await store(`s.newDoc().then(() => true)`)
  await store(`s.run('doc.open', { path: ${JSON.stringify(file)} }).then(() => true)`)
  const reopened = await display()
  for (const key of ['named_views', 'cameras', 'snapshots', 'walks'])
    assert.deepEqual(reopened[key], kept[key], `${key} survive saving`)

  // ---- Assemblies ----

  await store(`s.newAssembly().then(() => true)`)
  for (const x of [0, 200])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(file)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await view('iso')
  const second = await store('s.asmScene.instances[1].key')
  await store(
    `s.editDisplay('display.snapshot.add', { pose: ${JSON.stringify(await nav('v.pose()'))}, hidden_components: [${JSON.stringify(second)}] }).then(() => true)`,
  )
  await panel('Snapshots')
  const placed = () => nav('n.tools.assembly.placed.length')
  assert.equal(await placed(), 2)
  await js(`document.querySelector('.saved-row .saved-name').click(), void 0`)
  await frame()
  assert.equal(await placed(), 1, 'the snapshot hides a component')
  await click('Take Snapshot')
  await wait(() => store('s.assembly.display.snapshots.length === 2'), 'another')
  assert.deepEqual((await display()).snapshots[1].hidden_components, [second], 'as shown')
  await js(`document.querySelector('.saved-row .saved-name').click(), void 0`)
  await frame()
  assert.equal(await placed(), 2)
  await closePanel()
  await noErrors('assembly snapshots')
  await store(`s.newDoc().then(() => true)`)
}
