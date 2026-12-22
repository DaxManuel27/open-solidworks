// Section views and model breaks: clipping, caps, handles, cut faces, picking.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { all, inkOf, near, nearVec, none, viewportKit } from './kit.mjs'

const paint = (color) => ({ name: 'Paint', color, roughness: 0.8 })
const GREEN = paint([0.02, 0.6, 0.05])
const BLUE = paint([0.03, 0.08, 0.8])

export async function sectionKit(context) {
  const { js, call, wait } = context
  const kit = await viewportKit(context)
  const { nav, store, frame, canvas, input } = kit
  const at = async (p) => (await inkOf(kit).look([p]))[0].at
  const strongest = (c, k, what) => {
    const rest = [0, 1, 2].filter((i) => i !== k).map((i) => c[i])
    assert.ok(c[3] > 240 && c[k] > 45 && c[k] > 1.5 * Math.max(...rest), `${what}: ${c}`)
  }
  const clear = (c, what) => assert.ok(c[3] < 30, `${what} shows nothing: ${c}`)
  /** Type into a field of the open panel. */
  const field = async (label, value, nth = 0) => {
    await js(`(() => {
      const f = [...document.querySelectorAll('.panel .field')].filter(
        (x) => x.querySelector('span')?.textContent === ${JSON.stringify(label)})[${nth}]
      const el = f.querySelector('input, select')
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      if (el.tagName === 'INPUT' && el.type === 'text') {
        el.focus()
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      }
    })()`)
    await frame()
  }
  const check = async (label) => {
    await js(`[...document.querySelectorAll('.panel .check')].find(
      (x) => x.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`)
    await frame()
  }
  const title = async (button) => {
    await js(`document.querySelector('.panel button[title=${JSON.stringify(button)}]').click()`)
    await wait(() => store('!s.panel'), 'the panel closes')
    await frame()
  }
  /** Where to hold a handle on the page, and a point further along it. */
  const handle = (name, further) =>
    nav(`(() => {
      let h
      e.scene.traverse((o) => { if (o.userData.handle === ${JSON.stringify(name)}) h = o })
      if (!h) return null
      h.updateMatrixWorld(true)
      const V = v.target.constructor, r = e.canvas.getBoundingClientRect()
      const page = (p) => { const s = e.toScreen(p); return [r.left + s.x, r.top + s.y] }
      const from = h.children[1].getWorldPosition(new V())
      const dir = new V(0, 1, 0).transformDirection(h.matrixWorld)
      return [page(from), page(from.clone().addScaledVector(dir, ${further}))]
    })()`)
  /** How much of a line is drawn: darker than the bodies. */
  const inked = async (a, b) => {
    const n = 120
    const points = Array.from({ length: n }, (_, i) =>
      a.map((x, k) => x + (b[k] - x) * (0.12 + (0.76 * i) / (n - 1))),
    )
    const drawn = await nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      return ${JSON.stringify(points)}.filter((p) => {
        const s = e.toScreen(v.target.clone().set(...p)), c = new Uint8Array(36)
        gl.readPixels(Math.floor(s.x * r) - 1, Math.floor((e.canvas.clientHeight - s.y) * r) - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, c)
        return [...Array(9).keys()].some((i) => {
          const q = [...c.slice(4 * i, 4 * i + 3)]
          return c[4 * i + 3] > 110 && Math.max(...q) < 112
        })
      }).length
    })()`)
    return drawn / n
  }
  const pick = async (p, kinds = ['face']) => {
    const [x, y] = await kit.onScreen(p)
    return nav(`e.pick(${x}, ${y}, ${JSON.stringify(kinds)})`)
  }
  const planes = () => nav('e.cutting.section.map((p) => [...p.normal.toArray(), p.constant])')
  const leave = async () => {
    input('mouseMove', canvas.x + 4, canvas.y + canvas.h / 2)
    await frame()
  }
  const extrude = async (ops, depth) => {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    for (const op of ops) await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth }, merge: false },
    })
  }
  const faceIndex = async (test) => {
    const f = (await call('doc.topology')).faces.find(test)
    return (await call('select.locate', { ref: f.ref })).index
  }
  return {
    ...kit,
    inked,
    at,
    strongest,
    clear,
    field,
    check,
    title,
    handle,
    pick,
    planes,
    leave,
    extrude,
    faceIndex,
  }
}

export async function sectionView(context) {
  const { js, call, click, wait, temp } = context
  console.log('Visuals smoke: section view of a part')
  const kit = await sectionKit(context)
  const { nav, store, shot, view, pose, at, strongest, clear, field, check, title, handle } = kit
  const {
    pick,
    planes,
    leave,
    extrude,
    faceIndex,
    drag,
    frame,
    noErrors,
    onScreen,
    clickAt,
    inked,
  } = kit

  // A green block with a bore, and a blue cylinder beside it.
  await store(`s.newDoc().then(() => true)`)
  await extrude(
    [
      { op: 'rectangle', a: [0, 0], b: [60, 40] },
      { op: 'add_circle', center: { at: [15, 20] }, radius: 6 },
    ],
    20,
  )
  await extrude([{ op: 'add_circle', center: { at: [90, 20] }, radius: 10 }], 20)
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  const [block, rod] = await store('s.scene.bodies.map((b) => b.id)')
  await call('appearance.assign', { targets: [{ type: 'body', body: block }], appearance: GREEN })
  await call('appearance.assign', { targets: [{ type: 'body', body: rod }], appearance: BLUE })
  await store(`s.run('doc.info').then(() => true)`)
  await view('front')
  await leave()
  const top = await faceIndex((f) => f.centroid[2] > 19.9 && f.centroid[0] < 60)
  assert.equal((await pick([45, 30, 20]))?.index, top, 'the top face before cutting')
  const mesh = await nav('e.body.mesh.geometry.uuid')

  // The panel starts with a cut through the middle.
  await click('Section View')
  await wait(async () => (await planes()).length === 1, 'the first cut')
  await frame()
  nearVec((await planes())[0], [0, 0, -1, 10], 0.01, 'the front plane at mid depth')
  strongest(await at([45, 30, 10]), 1, 'the block is capped in its colour')
  strongest(await at([90, 20, 10]), 2, 'the rod is capped in its colour')
  clear(await at([15, 20, 10]), 'the bore is open')
  assert.equal(await pick([45, 30, 20]), null, 'the cut-away face is not picked')
  await nav('(e.setPerspective(true), true)')
  await pose()
  strongest(await at([45, 30, 10]), 1, 'a cap in perspective')
  clear(await at([15, 20, 10]), 'the bore in perspective')
  assert.equal(await pick([45, 30, 10]), null, 'a cap in perspective covers the faces behind')
  await nav('(e.setPerspective(false), true)')
  await view('iso')
  await leave()
  none(await inked([60, 0, 20], [60, 40, 20]), 'an edge that is cut away')
  all(await inked([60, 0, 0], [60, 40, 0]), 'an edge that stays')
  strongest(await at([45, 30, 10]), 1, 'a cap seen at an angle')
  await shot('section-caps')

  // Dragging: the plane follows with nothing but uniforms and handles changing.
  // React gives an element new props whenever what shows it renders again.
  await js(`(() => {
    const own = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))]
    const buttons = [...document.querySelectorAll('.of-toolbar button')].map((el) => [el, own(el)])
    window.__rendered = () => [buttons.length, buttons.filter(([el, props]) => own(el) !== props).length]
  })()`)
  await nav(`(window.__programs = e.renderer.info.programs.length, true)`)
  const [from, to] = await handle('plane 1 offset', 5)
  await drag(from, to)
  const [moved] = await planes()
  near(moved[3], 15, 1.2, 'the plane follows its arrow')
  const [buttons, rendered] = await js('window.__rendered()')
  assert.ok(buttons > 10, `toolbar buttons: ${buttons}`)
  assert.equal(rendered, 0, 'the toolbars take no part in a drag')
  assert.equal(await nav('e.body.mesh.geometry.uuid'), mesh, 'nothing is uploaded again')
  assert.equal(
    await nav('e.renderer.info.programs.length'),
    await js('window.__programs'),
    'shaders',
  )
  strongest(await at([45, 30, moved[3]]), 1, 'the cap moves along')
  // Turned by its ring; then set by numbers.
  const ringAt = (turn) =>
    nav(`(() => {
      let h
      e.scene.traverse((o) => { if (o.userData.handle === 'plane 1 about y') h = o })
      h.updateMatrixWorld(true)
      const V = v.target.constructor, r = e.canvas.getBoundingClientRect(), a = 0.5 + ${turn}
      const p = e.toScreen(new V(Math.cos(a), Math.sin(a), 0).multiplyScalar(e.size * 0.16).applyMatrix4(h.matrixWorld))
      return [r.left + p.x, r.top + p.y]
    })()`)
  await drag(await ringAt(0), await ringAt(0.35))
  const [tilted] = await planes()
  near(Math.acos(-tilted[2]), 0.35, 0.05, 'the plane turns with its ring')
  await shot('section-turned')
  await field('Turn about Y', '0')
  await field('Offset', '12')
  nearVec((await planes())[0], [0, 0, -1, 12], 0.01, 'typed values')
  const answer = await call('display.section.planes', {
    section: {
      planes: [{ reference: { type: 'top_plane' }, offset: 7, rotation: [0.3, -0.5], flip: true }],
    },
  })
  // The other side; then a body left whole.
  await check('Keep the other side')
  await shot('section-flipped')
  none(await inked([60, 0, 0], [60, 40, 0]), 'an edge at the back, cut away')
  all(await inked([60, 0, 20], [60, 40, 20]), 'an edge at the front, kept')
  await check('Keep the other side')
  await store(`(window.__body = s.scene.bodies[1].name, true)`)
  await click('▸ Leave whole')
  await check(await js('window.__body'))
  await view('front')
  await leave()
  strongest(await at([90, 20, 20]), 2, 'a whole body')
  strongest(await at([45, 30, 12]), 1, 'beside a cut one')
  assert.ok(await pick([90, 20, 20]), 'a whole body is picked')
  assert.equal(await pick([45, 30, 20]), null, 'a cut one is not')
  await check(await js('window.__body'))

  // One colour for the caps, and three planes.
  await check('One colour for all cuts')
  const capped = await at([45, 30, 12])
  strongest(capped, 0, 'caps in their own colour')
  await check('One colour for all cuts')
  await click('Add plane 2')
  await field('Offset', '40', 1)
  await click('Add plane 3')
  await field('Offset', '25', 2)
  await wait(async () => (await planes()).length === 3, 'three planes')
  await view('iso')
  await leave()
  for (const p of [
    [30, 15, 12],
    [40, 15, 6],
    [30, 25, 6],
  ])
    strongest(await at(p), 1, `cap at ${p}`)
  await shot('section-three')

  // By geometry: faces that can be picked and measured.
  await field('Method', 'geometry')
  await wait(() => nav('!!e.cutting.kernel'), 'the kernel cuts')
  await frame()
  strongest(await at([30, 15, 12]), 1, 'a cut face looks like its body')
  await clickAt(...(await onScreen([32, 8, 12])))
  await wait(() => js(`!!document.querySelector('.cut-face-card')`), 'the cut face is picked')
  // 40 x 25, less the bore: its circle about (15, 20) r 6 is cut by y = 25.
  const { faces } = await call('display.section.geometry', {
    section: (await store('null')) ?? {
      planes: [
        { reference: { type: 'front_plane' }, offset: 12 },
        { reference: { type: 'right_plane' }, offset: 40 },
        { reference: { type: 'top_plane' }, offset: 25 },
      ],
    },
  })
  const segment = 36 * Math.acos(5 / 6) - 5 * Math.sqrt(11)
  const expected = 1000 - (36 * Math.PI - segment)
  near(faces.find((f) => f.plane === 0).area, expected, 0.01, 'the area of the cut face')
  const card = await js(`document.querySelector('.cut-face-card').textContent`)
  assert.ok(card.includes(expected.toFixed(1).slice(0, -2)), `the card shows it: ${card}`)
  await shot('section-geometry')

  // Refused, the panel stays open with what was filled in.
  await js(`(() => {
    const { getState, setState } = window.__openforgeStore
    const { editDisplay } = getState()
    setState({ editDisplay: async () => (setState({ editDisplay }), null) })
    document.querySelector('.panel button[title="OK (Enter)"]').click()
  })()`)
  await frame()
  assert.equal(await store('s.panel?.type'), 'model_section', 'a refused section stays open')
  assert.equal((await planes()).length, 3, 'as it was')

  // Stored with the document, undone, and kept in the file.
  await title('OK (Enter)')
  await wait(() => store('s.snapshot.display.section?.planes.length === 3'), 'it is stored')
  assert.equal((await planes()).length, 3, 'still cut')
  await wait(() => nav('!!e.cutting.kernel'), 'still by geometry')
  const path = join(temp, 'visuals-section.ofp')
  await call('doc.save', { path })
  await store(`s.newDoc().then(() => true)`)
  assert.equal((await planes()).length, 0, 'another document is whole')
  await store(`s.run('doc.open', { path: ${JSON.stringify(path)} }).then(() => true)`)
  await wait(async () => (await planes()).length === 3, 'cut again after opening')

  // Section properties of what the view cuts.
  await store(`(s.openPanel({ type: 'section_properties' }), true)`)
  await field('Of', 'view')
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('.results td')].some((x) => x.textContent.startsWith(${JSON.stringify(expected.toFixed(0))}))`,
      ),
    'section properties of the cut',
  )
  await title('Cancel (Esc)')

  // 3D views keep the section they were made with.
  await js(`document.querySelector('.views-strip-tab')?.click(), void 0`)
  await js(`document.querySelector('.view-card.capture').click(), void 0`)
  await wait(() => store('s.snapshot.display.views3d.length === 1'), 'a 3D view')
  assert.equal(
    await store('s.snapshot.display.views3d[0].section.planes.length'),
    3,
    'captured with its section',
  )
  await js(`document.querySelector('.view-card.active').click(), void 0`)
  await click('Section View menu')
  await click('Remove Section')
  await wait(async () => (await planes()).length === 0, 'the section is removed')
  await js(`document.querySelector('.view-card:not(.capture)').click(), void 0`)
  await wait(async () => (await planes()).length === 3, 'the 3D view cuts the model again')
  await js(`document.querySelector('.view-card.active').click(), void 0`)
  await wait(async () => (await planes()).length === 0, 'and is put away')
  await js(`document.querySelector('.views-strip-close').click(), void 0`)

  // Turns placed here agree with the core's.
  await call('display.section.set', {
    section: {
      planes: [{ reference: { type: 'top_plane' }, offset: 7, rotation: [0.3, -0.5], flip: true }],
    },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(async () => (await planes()).length === 1, 'a turned plane')
  nearVec((await planes())[0], answer.planes[0].clip, 5e-3, 'the same plane as the core')

  // Line styles, and an analysis with a shader of its own, are cut as well.
  await call('display.section.set', {
    section: { planes: [{ reference: { type: 'front_plane' }, offset: 10 }], exclude: [rod] },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(async () => Math.abs((await planes())[0]?.[3] - 10) < 0.01, 'cut across')
  await view('iso')
  await kit.menu('Display Style', 'Hidden Lines Visible')
  await pose()
  none(await inked([60, 0, 20], [60, 40, 20]), 'hidden lines: an edge that is cut away')
  assert.ok((await at([45, 30, 10]))[1] > 100, 'a cap covers the inside in line styles too')
  await shot('section-lines')
  await kit.menu('Display Style', 'Shaded with Edges')
  await store(`(s.openPanel({ type: 'zebra_stripes' }), true)`)
  await wait(() => store('!!s.analysis?.zebra'), 'zebra stripes')
  await view('right')
  await leave()
  clear(await at([60, 5, 15]), 'stripes on a part that is cut away')
  assert.ok((await at([60, 5, 5]))[3] > 240, 'stripes on what stays')
  await view('front')
  assert.ok((await at([90, 20, 20]))[3] > 240, 'stripes on a whole body')
  await shot('section-zebra')
  await title('Cancel (Esc)')

  // A zone, seen from the front.
  await call('display.section.set', {
    section: {
      zonal: [
        [20, 10, -5],
        [50, 30, 10],
      ],
      planes: [],
    },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(async () => (await planes()).length === 6, 'a zone')
  await view('front')
  strongest(await at([35, 20, 10]), 1, 'inside the zone')
  clear(await at([55, 20, 10]), 'outside the zone')
  await shot('section-zone')
  await noErrors('section view')
}

export async function modelBreak(context) {
  const { call, click, temp, wait } = context
  console.log('Visuals smoke: model break view')
  const kit = await sectionKit(context)
  const { nav, store, shot, view, title, field, extrude, handle, drag, onScreen, at, clear } = kit
  const { clickAt } = kit
  await store(`s.newDoc().then(() => true)`)
  await extrude([{ op: 'rectangle', a: [0, 0], b: [300, 20] }], 20)
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 1'), 'a bar')
  await view('front')
  await click('Section View menu')
  await click('Model Break View')
  await wait(() => nav('!!e.cutting.modelBreak'), 'the break')
  await field('From', '50')
  await field('To', '250')
  await field('Gap', '10')
  await view('front')
  await kit.leave()
  const [left, right] = [await onScreen([50, 10, 20]), await onScreen([250, 10, 20])]
  const scale = (left[0] - (await onScreen([0, 10, 20]))[0]) / 50
  near((right[0] - left[0]) / scale, 10, 0.2, 'the ends are a gap apart')
  assert.ok((await at([20, 10, 20]))[3] > 240, 'the near half')
  assert.ok((await at([280, 10, 20]))[3] > 240, 'the far half')
  clear(await at([150, 4, 20]), 'the gap')
  const far = await kit.pick([280, 10, 20])
  assert.equal(far?.kind, 'face', 'the far half is picked where it is drawn')
  const end = await onScreen([300, 7, 20])
  const edge = await nav(`(() => {
    const p = e.pick(${end.join(',')}, ['edge'])
    return p && e.pickPoints(p).map((q) => q.x)
  })()`)
  assert.ok(
    edge?.every((x) => Math.abs(x - 300) < 0.01),
    `the far edge: ${edge}`,
  )
  await shot('break')
  await drag(...(await handle('break end', -5)))
  near(await nav('e.cutting.modelBreak.end'), 245, 1, 'the end follows its arrow')
  await view('iso')
  await kit.leave()
  await shot('break-iso')
  await title('OK (Enter)')
  await wait(() => store('!!s.snapshot.display.model_break'), 'it is stored')

  // Zoom to Selection goes to where the far half is drawn.
  await view('front')
  const side = await kit.faceIndex((f) => f.centroid[0] > 299.9)
  await store(`s.pick({ kind: 'face', index: ${side} }, false).then(() => true)`)
  await nav('(n.tools.zoomToSelection(), true)')
  await kit.pose()
  near((await nav('v.pose().target'))[0], 300 - 195 + 10, 0.1, 'zoomed to the end of the far half')
  await store('(s.clearSelection(), true)')

  // Sketches are drawn on the whole model, and a click lands under the cursor.
  await store(`s.startSketch({ type: 'front_plane' }).then(() => true)`)
  await wait(() => store('!!s.sketch'), 'a sketch')
  assert.equal(await nav('e.cutting.modelBreak'), null, 'no break while sketching')
  await kit.frame()
  assert.equal(await nav('e.cutting.breakLines.some((g) => g.visible)'), false, 'nor its lines')
  await view('front')
  await store(`(s.setSketchTool('point'), true)`)
  await clickAt(...(await onScreen([280, 40, 0])))
  await wait(
    () => store('s.sketch.points.some((p) => Math.hypot(p.x - 280, p.y - 40) < 1)'),
    'the point is where it was clicked',
  )
  await shot('break-sketch')
  await store(`(s.setSketchTool('select'), true)`)
  await store(`s.closeSketch().then(() => true)`)
  await wait(() => store('!s.sketch'), 'the sketch closes')
  assert.ok(await nav('!!e.cutting.modelBreak'), 'the break is back')

  // Annotations are dragged where they are drawn.
  await call('pmi.add_annotation', {
    annotation: { type: 'note', text: 'Far end' },
    view: 1,
    at: [280, 40, 20],
  })
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.snapshot.pmi?.annotations.length === 1'), 'a note')
  await view('front')
  const note = () => store('s.snapshot.pmi.annotations[0]')
  await store(`(s.selectPmi(${(await note()).id}), true)`)
  await kit.frame()
  await drag(await onScreen([286, 43, 20]), await onScreen([286, 30, 20]))
  await wait(async () => (await note()).at[1] < 35, 'the note moved')
  nearVec((await note()).at, [286, 30, 20], 1.5, 'the note follows the cursor')

  // So are components.
  const path = join(temp, 'visuals-break-bar.ofp')
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  for (const y of [0, 60])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [0, ${y}, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two bars')
  await store('(s.selectComponents([]), true)')
  await store(
    `s.editDisplay('display.model_break.set', { model_break: { normal: [1, 0, 0], start: 50, end: 250, gap: 10 } }).then(() => true)`,
  )
  await view('front')
  await wait(() => nav('!!e.cutting.modelBreak'), 'the assembly is broken')
  const [held, to] = [await onScreen([280, 70, 20]), await onScreen([280, 85, 20])]
  const alt = { button: 'left', modifiers: ['alt', 'leftButtonDown'] }
  kit.input('mouseMove', ...held)
  kit.input('mouseDown', ...held, { ...alt, clickCount: 1 })
  for (let i = 1; i <= 5; i++) {
    kit.input('mouseMove', ...held.map((v, k) => v + ((to[k] - v) * i) / 5), alt)
    await kit.frame()
  }
  kit.input('mouseUp', ...to, { ...alt, clickCount: 1 })
  // The component may turn: what follows the cursor is the point it is held by.
  const grabbed = async () => {
    const m = await store('s.asmScene.instances[1].transform')
    return [0, 1].map((i) => m[i] * 280 + m[4 + i] * 10 + m[8 + i] * 20 + m[12 + i])
  }
  await wait(async () => (await grabbed())[1] > 80, 'the bar moved')
  await kit.frame()
  nearVec(await grabbed(), [280, 85], 1.5, 'the bar follows the cursor')
  await shot('break-assembly')

  await click('Section View menu')
  await click('Remove Break')
  await wait(() => nav('!e.cutting.modelBreak'), 'whole again')
  await kit.noErrors('model break')
}

export async function assemblySection(context) {
  const { call, click, wait, temp, js } = context
  console.log('Visuals smoke: section view of an assembly')
  const kit = await sectionKit(context)
  const { nav, store, shot, view, at, strongest, planes, onScreen, leave, extrude, inked } = kit
  await store(`s.newDoc().then(() => true)`)
  await extrude([{ op: 'rectangle', a: [0, 0], b: [60, 40] }], 20)
  await call('appearance.assign', { targets: [{ type: 'part' }], appearance: GREEN })
  const path = join(temp, 'visuals-section-part.ofp')
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  for (const x of [0, 100])
    await store(
      `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  await wait(() => store('s.asmScene?.instances.length === 2'), 'two components')
  await store('(s.selectComponents([]), true)')
  const key = await store('s.asmScene.instances[1].key')
  const component = async (p) => {
    const [x, y] = await onScreen(p)
    return nav(
      `(() => { const p = n.tools.assembly.pick(${x}, ${y}, ['face']); return p && p.component })()`,
    )
  }
  await view('front')
  await click('Section View')
  await wait(async () => (await planes()).length === 1, 'a cut')
  await leave()
  strongest(await at([30, 20, 10]), 1, 'a component is capped in its colour')
  assert.equal(await component([30, 20, 20]), null, 'its cut-away face is not picked')
  await kit.title('Cancel (Esc)')
  assert.equal((await planes()).length, 0, 'cancelling leaves it whole')
  await store(
    `s.editDisplay('display.section.set', { section: { planes: [{ reference: { type: 'front_plane' }, offset: 10 }], by_geometry: true, exclude_components: [${JSON.stringify(key)}] } }).then(() => true)`,
  )
  await wait(() => nav('!!e.cutting.kernel'), 'the kernel cuts')
  assert.deepEqual(await component([130, 20, 20]), key, 'a whole component is picked')
  await kit.clickAt(...(await onScreen([30, 20, 10])))
  await wait(() => js(`!!document.querySelector('.cut-face-card')`), 'the cut face is picked')
  assert.match(await js(`document.querySelector('.cut-face-card').textContent`), /2400/)
  await view('iso')
  await leave()
  strongest(await at([130, 20, 20]), 1, 'the whole one')
  none(await inked([60, 0, 20], [60, 40, 20]), 'an edge of the cut one')
  all(await inked([160, 0, 20], [160, 40, 20]), 'an edge of the whole one')
  await shot('section-assembly')

  // One of its solids can't be cut: caps close all of the component, once.
  const drawn = () =>
    nav(`(() => {
      e.draw()
      const { caps, kernel } = e.cutting
      return [kernel.mesh.geometry.groups.length, caps.jobs.filter((j) => j.drawn).length]
    })()`)
  assert.deepEqual(await drawn(), [1, 0], 'cut by the kernel')
  await nav(`(() => {
    const { input } = e.cutting
    const uncapped = [{ ...input.faces.faces[0], reason: 'the kernel could not cut it' }]
    e.cutting.set({ ...input, faces: { ...input.faces, uncapped } })
  })()`)
  assert.deepEqual(await drawn(), [0, 1], 'capped instead')
  strongest(await at([30, 20, 10]), 1, 'the capped component')
  await click('Section View menu')
  await click('Remove Section')
  await wait(async () => (await planes()).length === 0, 'whole again')
  await kit.noErrors('assembly section')
}
