// How the parts of the display work on each other: the app's own light, shared
// materials in the cartoon display, solar access in a scene, and the settings
// in the Display tab.
import assert from 'node:assert/strict'
import { eyes, leave } from './appearances.mjs'
import { viewportKit } from './kit.mjs'

export async function lighting(context) {
  const { js, call, click, wait } = context
  console.log('Visuals smoke: headlight, shared materials, solar access in a scene, Display tab')
  const kit = await viewportKit(context)
  const { frame, nav, noErrors, shot, store, view } = kit
  const { color } = eyes(kit)
  const edit = async (method, params) => {
    await store(
      `s.editDisplay(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`,
    )
    await frame()
  }
  const display = () => store('s.snapshot.display')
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

  await store(`s.newDoc().then(() => true)`)
  const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 } },
  })
  const { ref: front } = (await call('doc.topology')).faces.find((f) => f.centroid[2] > 19.9)
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 1'), 'a body')
  await leave(kit)

  // ---- The app's own light ----
  await view('iso')
  await shot('headlight-plain')
  // A face square to the view is not a mirror of the light beside the viewer.
  await edit('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: { name: 'Gloss', color: [0.1, 0.45, 0.2], roughness: 0.15, clearcoat: 1 },
  })
  await shot('headlight-gloss-iso')
  for (const [name, at] of [
    ['front', [30, 20, 20]],
    ['top', [30, 40, 10]],
    ['right', [60, 20, 10]],
  ]) {
    await view(name)
    const [r, g, b] = await color(at)
    assert.ok(g > r + 40 && g > b + 25 && r < 180, `${name}: gloss paint is green: ${r} ${g} ${b}`)
    await shot(`headlight-gloss-${name}`)
  }
  await view('iso')

  // ---- Highlight materials are shared and stay, and take part in the cartoon display ----
  await store(`s.setHighlights([${JSON.stringify(front)}]).then(() => true)`)
  await frame()
  const programs = () => nav('(e.draw(), e.renderer.info.programs.length)')
  const kept = () => nav('[...e.overlayMaterials.made.values()].map((m) => m.uuid)')
  await programs()
  const [before, marked] = [await kept(), await picture()]
  const steps = () =>
    nav(`(e.draw(), [e.body.mesh.material].flat().slice(1, 4).some((m) => 'CARTOON' in m.defines))`)
  assert.equal(await steps(), false, 'no steps')
  await edit('display.options.set', { cartoon: true })
  assert.equal(await steps(), true, 'a marked face has steps too')
  await shot('cartoon-marked')
  await edit('display.options.set', { cartoon: false })
  assert.equal(await picture(), marked, 'and is as before after it')
  assert.deepEqual(await kept(), before, 'with the same materials')
  await store(`s.setHighlights([]).then(() => true)`)

  // ---- Solar access in a scene, with everything on ----
  await edit('display.light.add', {
    name: 'Sun',
    kind: { type: 'sun', latitude: 48, longitude: 11, time: '2026-06-21T12:00', utc_offset: 2 },
  })
  await edit('display.scene.set', { library: 'Studio' })
  await edit('display.options.set', { realistic: true })
  assert.equal((await display()).realistic, true)
  await wait(() => nav('e.stage.quality.full'), 'all effects')
  const dressed = await picture()
  await click('Evaluate')
  await click('Solar Access')
  await wait(() => js(`!!document.querySelector('.solar-time')`), 'the sun is worked out')
  const state = () =>
    nav(`(e.draw(), {
      lamps: (() => { const on = []; e.scene.traverseVisible((o) => o.isLight && on.push(o.type)); return on })(),
      floor: e.stage.floor.object.visible,
      tones: e.renderer.toneMapping,
      cartoon: e.scene.userData.cartoon,
      receives: e.body.mesh.receiveShadow,
    })`)
  assert.deepEqual(
    await state(),
    { lamps: ['DirectionalLight'], floor: false, tones: 0, cartoon: false, receives: true },
    'the sun alone',
  )
  await shot('solar-scene')
  await js(`document.querySelector('.panel .cancel').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'closed')
  await wait(() => nav('e.stage.quality.full'), 'all effects')
  assert.equal(await picture(), dressed, 'the scene is back')
  await edit('display.options.set', { realistic: false })

  // ---- The Display tab ----
  await click('Display')
  await wait(() => js(`!!document.querySelector('[data-section=scene] select')`), 'the scene')
  await js(`(() => {
    const el = document.querySelector('[data-section=scene] select')
    el.value = [...el.options].find((o) => o.textContent === 'Outdoor').value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await wait(async () => (await display()).scene.name === 'Outdoor', 'a scene is chosen')
  const { lights } = await display()
  const row = (l) => `document.querySelector('[data-light="${l.id}"]')`
  const selected = () =>
    js(`[...document.querySelectorAll('.display-tree .selected .name')].map((e) => e.textContent)`)
  await js(`${row(lights[1])}.click()`)
  await wait(async () => (await selected())[0] === lights[1].name, 'a light is selected')
  assert.ok(
    await js(`!!document.querySelector('[data-section=lights] .live-slider')`),
    'with its settings',
  )
  await js(`${row(lights[1])}.scrollIntoView()`)
  await shot('display-lights')
  await js(`document.querySelector('[data-appearance]').click()`)
  await wait(async () => (await selected())[0] === 'Gloss', 'an appearance is selected')
  assert.equal((await selected()).length, 1, 'one row in the whole tab')
  await js(`${row(lights[1])}.click()`)
  await wait(async () => (await selected())[0] === lights[1].name, 'the light again')
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }))`)
  await wait(async () => (await display()).lights.length === lights.length - 1, 'Delete')
  const left = await display()
  assert.ok(!left.lights.some((l) => l.id === lights[1].id), 'removes that light')
  const { assignments } = await call('appearance.list', {})
  assert.equal(assignments.length, 1, 'and nothing else')
  assert.deepEqual(await selected(), [])
  await store(`(s.setSidebar('features'), true)`)
  await noErrors('lighting')
}
