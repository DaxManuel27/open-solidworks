// Sections, breaks, saved views, cameras and walks with several viewports.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dot, near, nearVec } from './kit.mjs'
import { sectionKit } from './section.mjs'

const paint = (color) => ({ name: 'Paint', color, roughness: 0.8 })
const cutAt = (offset) => ({ planes: [{ reference: { type: 'front_plane' }, offset }] })

/** Drive panes by the name of the view each starts with. */
export async function paneKit(context) {
  const { wait } = context
  const kit = await sectionKit(context)
  const { nav, frame, menu } = kit
  const settled = async () => {
    await frame()
    await wait(() => nav('n.panes.list.every(p => p.view.animation === null)'), 'views settle')
    await frame()
  }
  let ids = {}
  const four = async () => {
    await menu('Viewports', 'Four Views')
    await wait(() => nav('n.panes.frames().length === 4'), 'four views')
    await settled()
    const [top, iso, front, right] = await nav('n.panes.list.map(p => p.id)')
    ids = { top, iso, front, right }
  }
  const activate = async (name) => {
    await nav(`(n.panes.activate(${ids[name]}), true)`)
    await frame()
  }
  const poses = () =>
    nav(`n.panes.list.map(p => ({ back: v.target.clone().set(0, 0, 1).applyQuaternion(p.view.settled.quaternion).toArray(),
      target: p.view.settled.target.toArray(), pixel: p.view.pixel, held: p.view.held }))`)
  const section = (s) =>
    kit.store(
      `s.editDisplay('display.section.${s ? 'set' : 'clear'}', ${JSON.stringify(s ? { section: s } : {})}).then(() => true)`,
    )
  const offsets = async () => (await kit.planes()).map((p) => Math.round(p[3]))
  const cutsAt = (list, what) =>
    wait(async () => (await offsets()).join() === list.join(), `${what}: cut at ${list}`)
  return { ...kit, settled, four, activate, poses, section, cutsAt }
}

export async function paneSections(context) {
  const { js, call, click, wait } = context
  console.log('Visuals smoke: sections and breaks in four viewports')
  const kit = await paneKit(context)
  const { nav, store, shot, view, frame, at, strongest, clear, pick, planes, extrude } = kit
  const { activate, settled, cutsAt } = kit

  // A green block with a bore.
  await store(`s.newDoc().then(() => true)`)
  await extrude(
    [
      { op: 'rectangle', a: [0, 0], b: [60, 40] },
      { op: 'add_circle', center: { at: [15, 20] }, radius: 6 },
    ],
    20,
  )
  await call('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: paint([0.02, 0.6, 0.05]),
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 1'), 'a block')
  await view('iso')
  await view('fit')
  await kit.four()
  const whole = await nav('e.renderer.info.memory.geometries')

  // The panel's section cuts all of them, each capped inside its own rectangle.
  await activate('iso')
  await click('Section View')
  await wait(async () => (await planes()).length === 1, 'a cut')
  await settled()
  await kit.leave()
  // Clear of the handles, which are drawn at the middle of the plane.
  const cutEverywhere = async (z) => {
    await activate('front')
    strongest(await at([45, 30, z]), 1, 'front: capped')
    clear(await at([15, 20, z]), 'front: the bore is open')
    assert.equal(await pick([45, 30, z]), null, 'front: the cap covers what is behind')
    await activate('iso')
    strongest(await at([45, 30, z]), 1, 'pictorial: capped')
    assert.equal(await pick([45, 30, z]), null, 'pictorial: covered')
    await activate('top')
    clear(await at([52, 40, z + 4]), 'top: cut away')
    strongest(await at([52, 40, z - 4]), 1, 'top: the rest')
    assert.equal(await pick([52, 40, z + 4]), null, 'top: nothing to pick')
    assert.ok(await pick([52, 40, z - 4]), 'top: a face to pick')
    await activate('right')
    clear(await at([60, 4, z + 4]), 'right: cut away')
    strongest(await at([60, 4, z - 4]), 1, 'right: the rest')
  }
  await cutEverywhere(10)
  await shot('panes-section')

  // The arrow is dragged in a pane that was not active, and every pane follows.
  await activate('top')
  const [from, to] = await kit.handle('plane 1 offset', 4)
  await activate('front')
  await kit.drag(from, to)
  const moved = (await planes())[0][3]
  near(moved, 14, 1.2, 'the plane follows its arrow in the top view')
  await kit.leave()
  await cutEverywhere(moved)
  const state = await nav(`(() => {
    e.draw()
    const r = e.renderer, gl = r.getContext()
    return { scissor: r.getScissorTest(), viewport: [...gl.getParameter(gl.VIEWPORT)],
      size: [gl.drawingBufferWidth, gl.drawingBufferHeight], clip: r.localClippingEnabled, planes: r.clippingPlanes.length }
  })()`)
  assert.equal(state.scissor, false, 'the scissor is put back')
  assert.deepEqual(state.viewport, [0, 0, ...state.size], 'and the viewport')
  assert.equal(state.clip || state.planes > 0, false, 'and clipping')
  await kit.title('Cancel (Esc)')
  await cutsAt([], 'cancelled')

  // A break draws each pane twice, in place.
  await store(
    `s.editDisplay('display.model_break.set', { model_break: { normal: [1, 0, 0], start: 28, end: 48, gap: 6 } }).then(() => true)`,
  )
  await wait(() => nav('!!e.cutting.modelBreak'), 'a break')
  for (const name of ['top', 'front', 'iso']) {
    await activate(name)
    await view('fit')
    await settled()
    const [inside, outside] = [25, 52].map((x) => [x, 35, 20])
    if (name === 'top') for (const p of [inside, outside]) [p[1], p[2]] = [40, 10]
    strongest(await at(inside), 1, `${name}: the near half`)
    strongest(await at(outside), 1, `${name}: the far half`)
    if (name !== 'iso')
      clear(await at([44, name === 'top' ? 40 : 3, name === 'top' ? 17 : 20]), `${name}: the gap`)
    // Fitted to the shortened model, not the whole one.
    near((await nav('v.target.toArray()'))[0], 23, 0.5, `${name}: fitted to what is drawn`)
  }
  await activate('right')
  strongest(await at([60, 20, 10]), 1, 'right: along the break')
  await shot('panes-break')
  await store(`s.editDisplay('display.model_break.set', { model_break: null }).then(() => true)`)
  await wait(() => nav('!e.cutting.modelBreak'), 'whole again')

  // A body left whole by the section, then no section: nothing is lost or piles up.
  await kit.section({ ...cutAt(10), exclude: [await store('s.scene.bodies[0].id')] })
  await cutsAt([10], 'the document')
  await activate('front')
  await view('fit')
  await settled()
  strongest(await at([45, 30, 20]), 1, 'left whole')
  await kit.section(null)
  await cutsAt([], 'removed')
  await frame()
  strongest(await at([45, 30, 20]), 1, 'whole')
  assert.ok((await nav('e.renderer.info.memory.geometries')) < whole + 20, 'nothing piles up')
  assert.equal(await js(`document.querySelectorAll('.pane').length`), 4)
  await kit.noErrors('sections in four viewports')
  await store(`s.newDoc().then(() => true)`)
}

export async function paneViews(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: snapshots, cameras and walks in several viewports')
  const kit = await paneKit(context)
  const { nav, store, shot, view, pose, frame, extrude, poses } = kit
  const { activate, settled, section, cutsAt } = kit
  const display = async () => (await call('display.get')).display
  const others = (list) => [0, 2, 3].map((i) => list[i])
  const press = (key) =>
    js(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: ${JSON.stringify(key)}, bubbles: true, cancelable: true })), void 0`,
    )
  const row = (name) =>
    js(
      `document.querySelector('.display-tree [data-name=${JSON.stringify(name)}] .saved-name').click(), void 0`,
    )

  await store(`s.newDoc().then(() => true)`)
  await extrude([{ op: 'rectangle', a: [0, 0], b: [60, 40] }], 20)
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 1'), 'a block')
  await view('iso')
  await view('fit')
  await kit.four()
  await activate('iso')
  await click('Appearance')
  await wait(() => js(`!!document.querySelector('.display-tab')`), 'the Display tab')

  // ---- A section in a snapshot, from the Display tab ----

  await section(cutAt(10))
  await cutsAt([10], 'the document')
  await click('Take Snapshot')
  await wait(() => store('s.snapshot.display.snapshots.length === 1'), 'a snapshot')
  const [saved] = (await display()).snapshots
  assert.equal(saved.section?.planes.length, 1, 'stored with its section')
  await call('display.named_view.add', { name: 'Cut', pose: saved.pose, section: cutAt(15) })
  await section(cutAt(5))
  await cutsAt([5], 'the document again')
  await view('front')
  await settled()
  let was = await poses()
  const revision = await store('s.snapshot.revision')
  await row(saved.name)
  await cutsAt([10], 'the snapshot')
  await settled()
  let now = await poses()
  assert.deepEqual(others(now), others(was), 'the other viewports stay')
  assert.ok(
    dot(
      now[1].back,
      [1, 1, 1].map((x) => x / Math.sqrt(3)),
    ) >
      1 - 1e-6,
    'the view turns',
  )
  assert.equal(await store('s.snapshot.revision'), revision, 'without an edit')
  await kit.leave()
  const drawn = async (name, p) => (await activate(name), (await kit.at(p))[3] > 240)
  assert.equal(await drawn('top', [30, 40, 7]), true, 'every viewport shows its section')
  assert.equal(await drawn('top', [30, 40, 13]), false, 'and nothing beyond it')
  await activate('iso')
  await shot('panes-snapshot')
  await row(saved.name)
  await cutsAt([5], "leaving it brings back the document's section")

  // A named view brings its section too.
  await kit.menu('Orientation', 'Orientation Dialog')
  await js(`document.querySelector('.orientation-dialog [data-name="Cut"] .saved-name').click()`)
  await cutsAt([15], 'the named view')
  await section(null)
  await cutsAt([], 'no section')

  // Updated uncut, the snapshot has no section any more.
  await click(`Update ${saved.name} to the current view`)
  await wait(async () => !(await display()).snapshots[0].section, 'updated without a section')

  // Delete removes the selected row, and only that.
  await click('Add Camera from View')
  await wait(() => store('s.snapshot.display.cameras.length === 1'), 'a camera')
  await wait(() => js(`!!document.querySelector('.display-tree .camera-fields')`), 'its settings')
  await shot('panes-display-tab')
  await row(saved.name)
  assert.equal(await js(`!!document.querySelector('.camera-fields')`), false, 'one selected row')
  await press('Delete')
  await wait(() => store('!s.snapshot.display.snapshots.length'), 'the snapshot is deleted')
  assert.equal((await display()).cameras.length, 1, 'the camera is not')

  // ---- A camera belongs to one viewport ----

  const [camera] = (await display()).cameras
  await view('iso')
  await settled()
  await click(`Look through ${camera.name}`)
  await settled()
  assert.deepEqual(
    (await poses()).map((p) => p.held),
    [false, true, false, false],
  )
  await click(`Lock ${camera.name}`)
  await wait(async () => (await display()).cameras[0].locked, 'locked')
  was = await poses()
  await kit.key('ArrowRight')
  await settled()
  assert.deepEqual(await poses(), was, 'the locked view stays')
  await activate('front')
  await kit.key('ArrowRight')
  await settled()
  now = await poses()
  assert.ok(dot(now[2].back, was[2].back) < 0.999, 'another viewport turns')
  assert.deepEqual(now[1], was[1], 'without the camera')
  // Looking through it elsewhere lets go of the first view.
  await click(`Stop looking through ${camera.name}`)
  await settled()
  await click(`Look through ${camera.name}`)
  await settled()
  assert.deepEqual(
    (await poses()).map((p) => p.held),
    [false, false, true, false],
  )
  // Closing its viewport ends it.
  await activate('iso')
  await kit.menu('Viewports', 'Single View')
  await wait(() => nav('n.panes.frames().length === 1'), 'one view')
  await wait(() => js(`!document.querySelector('.view-badge')`), 'the camera view is over')
  await kit.four()

  // ---- A redefined front, and walks ----

  await store(
    `s.editDisplay('display.front.set', { pose: { position: [0, 100, 0], target: [0, 0, 0], up: [0, 0, -1], height: 50 } }).then(() => true)`,
  )
  await wait(() => store('!!s.snapshot.display.front'), 'front redefined')
  await frame()
  const path = join(temp, 'visuals-pane-views.ofp')
  await call('doc.save', { path })
  await store(`s.newDoc().then(() => true)`)
  await wait(() => nav('n.panes.frames().length === 1'), 'a new document')
  await store(
    `s.run('doc.open', { path: ${JSON.stringify(path)} }).then(() => (s.setView('fit'), true))`,
  )
  await wait(() => nav('n.panes.frames().length === 4'), 'four again')
  await settled()
  now = await poses()
  nearVec(now[2].back, [0, 1, 0], 1e-6, 'front is as redefined')
  nearVec(now[0].back, [0, 0, -1], 1e-6, 'top follows it')
  nearVec(now[3].back, [1, 0, 0], 1e-6, 'so does right')
  near(now[0].pixel, now[2].pixel, 1e-9, 'still linked')

  // A walk that is over in one viewport neither holds it nor ends one in another.
  const keys = [0, 60].map((time) => ({
    time,
    pose: { position: [30, 20, 200 - time], target: [30, 20, 0], up: [0, 1, 0], fov: 1 },
  }))
  await store(
    `s.editDisplay('display.walk.add', { keys: ${JSON.stringify(keys)} }).then(() => true)`,
  )
  const [walk] = (await display()).walks
  await kit.menu('Orientation', 'Walk-through')
  await wait(() => store(`s.panel?.type === 'walk_through'`), 'the walks')
  const ids = await nav('n.panes.list.map(p => p.id)')
  await nav(`(n.panes.activate(${ids[1]}), true)`)
  await click(`Play ${walk.name}`)
  await frame()
  await click('Stop')
  await nav(`(n.panes.activate(${ids[3]}), true)`)
  await click(`Play ${walk.name}`)
  await frame()
  const badge = () => js(`!!document.querySelector('.view-badge')`)
  assert.ok(await badge(), 'playing')
  await nav(
    `(n.panes.list[1].view.rotate(40, 0), n.panes.list[1].view.orient({ back: [0, 0, 1], up: [0, 1, 0] }), true)`,
  )
  await frame()
  assert.ok(await badge(), 'moving the first viewport leaves the walk in the other')
  assert.deepEqual(
    (await poses()).map((p) => p.held),
    [false, false, false, true],
  )
  await click('Stop')
  await store(`(s.closePanel(), true)`)
  await wait(() => store('!s.panel'), 'closed')
  await pose()
  await kit.noErrors('views in several viewports')
  await store(`s.newDoc().then(() => true)`)
}
