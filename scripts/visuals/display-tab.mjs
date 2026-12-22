// The Display tab: its rows, the library, dropping, the editors and decals.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eyes, isColor, isGrey, leave, png } from './appearances.mjs'
import { near, nearVec, viewportKit } from './kit.mjs'

const quoted = JSON.stringify

/** Ways to use the tab as a person does. */
function hands({ call, js, wait }, kit) {
  const { frame, input, nav, onScreen, store } = kit
  const labelled = (label) =>
    `[...document.querySelectorAll('.sidebar [aria-label]')].find(e => e.getAttribute('aria-label') === ${quoted(label)})`
  /** Type into or choose in a field, as React hears it. */
  const fill = async (label, value) => {
    await wait(() => js(`!!(${labelled(label)})`), label)
    await js(`(() => {
      const e = ${labelled(label)}
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${quoted(String(value))})
      e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })()`)
    await frame()
  }
  /** A labelled number: takes effect when the field is left. */
  const number = async (label, value) => {
    const find = `[...document.querySelectorAll('.sidebar label.field')].find(l => l.firstChild.textContent === ${quoted(label)})?.querySelector('input, select')`
    await wait(() => js(`!!${find}`), label)
    await js(`(() => {
      const e = ${find}
      e.focus()
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${quoted(String(value))})
      e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })()`)
    await js(`${find}.blur()`)
    await frame()
  }
  /** Drag what `selector` finds to a model point: over it, then down. */
  const carry = async (selector, point, { drop = true } = {}) => {
    const [x, y] = await onScreen(point)
    await wait(() => js(`!!document.querySelector(${quoted(selector)})`), selector)
    await js(`(() => {
      const data = window.__smokeDrag = new DataTransfer()
      const fire = (e, type) => e.dispatchEvent(new DragEvent(type,
        { bubbles: true, cancelable: true, dataTransfer: data, clientX: ${x}, clientY: ${y} }))
      fire(document.querySelector(${quoted(selector)}), 'dragstart')
      fire(document.querySelector('.viewport canvas'), 'dragover')
    })()`)
    await frame()
    if (!drop) return
    await js(`document.querySelector('.viewport canvas').dispatchEvent(new DragEvent('drop',
      { bubbles: true, cancelable: true, dataTransfer: window.__smokeDrag, clientX: ${x}, clientY: ${y} }))`)
  }
  const offered = async () => {
    await wait(
      () => js(`!!document.querySelector('.look-drop [role=menu]')`),
      'what to apply it to',
    )
    return js(
      `[...document.querySelectorAll('.look-drop [role=menuitem]')].map(e => e.textContent)`,
    )
  }
  const choose = async (label) => {
    const before = await store('s.snapshot.revision')
    await js(
      `[...document.querySelectorAll('.look-drop [role=menuitem]')].find(e => e.textContent === ${quoted(label)}).click()`,
    )
    await wait(() => store(`s.snapshot.revision > ${before}`), `applied to ${label}`)
    await frame()
  }
  const rows = (section) =>
    js(
      `[...document.querySelectorAll('[data-section=${section}] .tree-item:not(.display-head) .name')].map(e => e.textContent)`,
    )
  const hasRows = (section, wanted) =>
    wait(
      async () => (await rows(section)).join('|') === wanted.join('|'),
      `${section}: ${wanted.join(', ')}`,
    ).catch(async (e) => {
      throw new Error(`${e.message}, but ${(await rows(section)).join(', ')}`)
    })
  /** The middle of what `find` finds, scrolled into view. */
  const middleOf = (find) =>
    js(`(() => {
      const e = ${find}
      e.scrollIntoView({ block: 'nearest' })
      const r = e.getBoundingClientRect()
      return [r.left + r.width / 2, r.top + r.height / 2]
    })()`)
  const press = (x, y, clickCount) => {
    for (const type of ['mouseDown', 'mouseUp']) input(type, x, y, { button: 'left', clickCount })
  }
  /** Double-click with the mouse, which clicks a row twice before its editor opens. */
  const openRow = async (find) => {
    const [x, y] = await middleOf(find)
    input('mouseMove', x, y)
    press(x, y, 1)
    press(x, y, 2)
    await wait(() => js(`!!document.querySelector('.panel')`), 'the editor opens')
    // The core answers in order, so what the clicks asked for is back after this.
    await call('doc.info')
    await frame()
    assert.equal(await store('s.highlights.length'), 0, 'no marks cover what is edited')
  }
  const rowNamed = (name) =>
    `[...document.querySelectorAll('.display-tree .tree-item')].find(e => e.querySelector('.name')?.textContent === ${quoted(name)})?.querySelector('.name')`
  const open = (name) => openRow(rowNamed(name))
  const openDecal = () => openRow(`document.querySelector('[data-decal] .name')`)
  /** Click a row once, and wait for it to be the selected one. */
  const select = async (name) => {
    const [x, y] = await middleOf(rowNamed(name))
    input('mouseMove', x, y)
    press(x, y, 1)
    await wait(
      () => js(`${rowNamed(name)}.closest('.tree-item').classList.contains('selected')`),
      `${name} selected`,
    )
  }
  const pressDelete = async () => {
    await js(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })), void 0`,
    )
    await call('doc.info')
    await frame()
  }
  const panel = (title) =>
    wait(
      () => js(`document.querySelector('.panel-title')?.textContent === ${quoted(title)}`),
      title,
    )
  const ok = async () => {
    await js(`document.querySelector('.panel-head .ok').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), 'the panel closes')
    await frame()
  }
  const cancel = async () => {
    await js(`document.querySelector('.panel-head .cancel').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), 'the panel closes')
    await frame()
  }
  const thumbnails = () =>
    wait(
      () =>
        js(
          `(() => { const all = [...document.querySelectorAll('.display-tab .look-thumbnail')]; return all.length > 0 && all.every(e => e.tagName === 'IMG' && e.complete) })()`,
        ),
      'thumbnails',
    )
  const loaded = async () => {
    await wait(() => nav('e.textures.loading === 0'), 'the textures')
    await frame()
  }
  /** Mean colour of the middle of a library thumbnail. */
  const thumbnail = (name) =>
    js(`(async () => {
      const image = [...document.querySelectorAll('.look-item')].find(e => e.textContent === ${quoted(name)}).querySelector('img')
      await image.decode()
      const c = document.createElement('canvas'); c.width = c.height = 1
      const g = c.getContext('2d'), n = image.naturalWidth
      g.drawImage(image, n * 0.3, n * 0.3, n * 0.4, n * 0.4, 0, 0, 1, 1)
      return [...g.getImageData(0, 0, 1, 1).data]
    })()`)
  return {
    cancel,
    carry,
    choose,
    fill,
    hasRows,
    loaded,
    number,
    offered,
    ok,
    open,
    openDecal,
    panel,
    pressDelete,
    select,
    thumbnail,
    thumbnails,
  }
}

const item = (name) => `.look-item[title^="${name}:"]`

export async function displayTab(context) {
  const { js, call, click, temp, wait, openAs } = context
  console.log('Visuals smoke: the Display tab, library, appearance and decal editors')
  const kit = await viewportKit(context)
  const { clickAt, drag, frame, noErrors, onScreen, shot, store, view } = kit
  const { color } = eyes(kit)
  const ui = hands(context, kit)
  const revision = () => store('s.snapshot.revision')

  await store(`s.newDoc().then(() => true)`)
  for (const op of [
    { op: 'rectangle', a: [0, 0], b: [60, 40] },
    { op: 'add_circle', center: { at: [100, 20] }, radius: 15 },
  ]) {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    await call('sketch.edit', { id, op })
    await call('sketch.close')
    await call('feature.add', {
      feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 }, merge: false },
    })
  }
  await store(`s.run('doc.info').then(() => true)`)
  await wait(() => store('s.scene?.bodies.length === 2'), 'two bodies')
  const names = await store(
    `s.snapshot.features.filter((f) => f.type === 'extrude').map((f) => f.name)`,
  )
  const bodies = await store('s.scene.bodies.map((b) => b.name)')
  const at = { top: [20, 25, 20], right: [60, 20, 10], cylinder: [100, 20, 20] }
  await leave(kit)
  await view('iso')

  // The toolbar's Appearance opens the tab. Empty sections say so; scene, lights and cameras show.
  await click('Appearance')
  await wait(() => js(`!!document.querySelector('.display-tab')`), 'the Display tab')
  await wait(() => js(`!!document.querySelector('[data-section=scene] select')`), 'the scene')
  assert.equal(
    await js(
      `document.querySelector('[data-section=scene] select').selectedOptions[0].textContent`,
    ),
    'None (app default)',
  )
  await ui.hasRows('lights', ['Ambient', 'Key', 'Fill'])
  await ui.hasRows('cameras', [])
  await ui.thumbnails()
  const gold = await ui.thumbnail('Gold')
  assert.ok(gold[0] > gold[2] + 40, `gold is yellow: ${gold}`)
  const [brushed, plain] = [await ui.thumbnail('Chrome'), await ui.thumbnail('Cast Iron')]
  assert.ok(brushed[0] > plain[0] + 20, `chrome is brighter than iron: ${brushed}, ${plain}`)
  await shot('display-tab')

  // Drag one over the model, which marks the face, and drop it on the body.
  await click('Plastic')
  await ui.carry(item('Red Plastic'), at.top, { drop: false })
  await wait(() => store('s.highlights.length === 1'), 'the face under a drag is marked')
  await ui.carry(item('Red Plastic'), at.top)
  assert.deepEqual(await ui.offered(), [
    `Face of ${names[0]}`,
    `Feature: ${names[0]}`,
    `Body: ${bodies[0]}`,
    'Whole part',
  ])
  await shot('display-drop')
  await ui.choose(`Body: ${bodies[0]}`)
  assert.equal(await store('s.highlights.length'), 0, 'the mark is gone')
  isColor('red', await color(at.top), 'the body')
  isGrey(await color(at.cylinder), 'the other body')
  await ui.hasRows('appearances', ['Red Plastic', `Body: ${bodies[0]}`])

  // Nowhere to drop.
  const before = await revision()
  await ui.carry(item('Red Plastic'), [-60, 90, 0])
  await frame()
  assert.equal(await revision(), before, 'nothing happens beside the model')

  // A click goes on the selection: a face, then its feature, then without one the part.
  const pick = async (point) => {
    await clickAt(...(await onScreen(point)))
    await wait(() => store('s.selection.length === 1'), 'a selected face')
  }
  const applied = async (name) => {
    const was = await revision()
    await js(`document.querySelector(${quoted(item(name))}).click()`)
    await wait(async () => (await revision()) > was, `${name} applied`)
    await store(`(s.clearSelection(), true)`)
    await leave(kit)
    await frame()
  }
  await pick(at.right)
  await applied('Green Plastic')
  isColor('green', await color(at.right), 'the selected face')
  isColor('red', await color(at.top), 'the face beside it')
  await pick(at.cylinder)
  await ui.fill('Click applies to', 'feature')
  await applied('Blue Plastic')
  isColor('blue', await color(at.cylinder), 'the feature')
  await applied('Grey ABS')
  isColor('blue', await color(at.cylinder), 'the feature, over the part')
  await ui.hasRows('appearances', [
    'Red Plastic',
    `Body: ${bodies[0]}`,
    'Green Plastic',
    `Face of ${names[0]}`,
    'Blue Plastic',
    `Feature: ${names[1]}`,
    'Grey ABS',
    'Whole part',
  ])

  // The editor shows changes on the model without telling the core, and Cancel takes them back.
  await ui.open('Red Plastic')
  await ui.panel('Appearance')
  const opened = await revision()
  await ui.fill('Color', '#0820d0')
  await wait(async () => (await color(at.top))[2] > 100, 'the edit on the model')
  isColor('blue', await color(at.top), 'the edited body')
  isColor('green', await color(at.right), 'a face with its own')
  const sphere = await js(`(() => {
    const c = document.querySelector('.look-sphere')
    return [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data]
  })()`)
  isColor('blue', sphere, 'the sphere')
  await shot('display-editor')
  assert.equal(await revision(), opened, 'the core was not told')
  await ui.cancel()
  isColor('red', await color(at.top), 'cancelled')
  await ui.open('Red Plastic')
  await ui.panel('Appearance')
  await ui.fill('Color', '#0820d0')
  await ui.fill('Appearance name', 'Deep blue')
  await ui.ok()
  isColor('blue', await color(at.top), 'after OK')
  await store(`s.undo().then(() => true)`)
  await frame()
  isColor('red', await color(at.top), 'one step to undo')

  // Editing one of two places with an equal appearance leaves the other.
  await pick(at.cylinder)
  await applied('Red Plastic')
  isColor('red', await color(at.cylinder), 'the same appearance twice')
  await ui.hasRows('appearances', [
    'Red Plastic',
    `Body: ${bodies[0]}`,
    `Face of ${names[1]}`,
    'Green Plastic',
    `Face of ${names[0]}`,
    'Blue Plastic',
    `Feature: ${names[1]}`,
    'Grey ABS',
    'Whole part',
  ])
  await ui.open(`Face of ${names[1]}`)
  await ui.panel('Appearance')
  await ui.fill('Color', '#10b020')
  await wait(async () => (await color(at.cylinder))[1] > 90, 'the edit on the face')
  isColor('green', await color(at.cylinder), 'the edited face')
  isColor('red', await color(at.top), 'the body with an equal appearance')
  await ui.cancel()

  // A texture from a file, laid by a projection that is dragged in the view.
  const file = join(temp, 'halves.png')
  // Green left, blue right.
  writeFileSync(
    file,
    png(32, (x) => (x < 16 ? [0, 190, 0, 255] : [0, 0, 230, 255])),
  )
  await store(`s.editDisplay('appearance.clear', { all: true }).then(() => true)`)
  await pick(at.top)
  await click('Plastic')
  await applied('Matte White Plastic')
  await view('front')
  await ui.hasRows('appearances', ['Matte White Plastic', `Face of ${names[0]}`])
  const importImage = async () => {
    await ui.open('Matte White Plastic')
    await ui.panel('Appearance')
    openAs(file)
    await click('Import Image')
    await wait(
      () =>
        js(`!!document.querySelector('.sidebar select[aria-label=Image]')?.value.startsWith('s:')`),
      'the imported image',
    )
  }
  // Cancel takes the image out of the document again, and nothing else.
  const stored = () => store('s.snapshot.appearances.textures.length')
  await importImage()
  assert.equal(await stored(), 1, 'an image in the document')
  await ui.cancel()
  await wait(async () => (await stored()) === 0, 'the image is taken back')
  await ui.hasRows('appearances', ['Matte White Plastic', `Face of ${names[0]}`])
  await importImage()
  await ui.number('Mapping', 'projection')
  await click('Place on Face')
  await clickAt(...(await onScreen(at.top)))
  await wait(() => js(`!document.querySelector('.panel-body button.active')`), 'placed')
  await ui.number('Width', 40)
  await ui.loaded()
  await leave(kit)
  // Centred on the face, one tile from 10 to 50: green to 30, blue after.
  isColor('green', await color([20, 12, 20]), 'the left half')
  isColor('blue', await color([40, 12, 20]), 'the right half')
  await shot('display-mapping')
  const [from, to] = [await onScreen([30, 20, 20]), await onScreen([15, 20, 20])]
  const told = await revision()
  await drag(from, to)
  await leave(kit)
  await wait(async () => (await color([25, 12, 20]))[2] > 90, 'the texture follows the drag')
  isColor('blue', await color([25, 12, 20]), 'what was the left half')
  assert.equal(await revision(), told, 'nor was the core told of the drag')
  await ui.ok()
  const mapping = await store('s.snapshot.appearances.assignments[0].appearance.mapping')
  near(mapping.origin[0], 15, 0.5, 'the dragged origin')
  nearVec(mapping.size, [40, 40], 1e-6, 'the size typed in, in proportion')
  isColor('blue', await color([25, 12, 20]), 'after OK')

  // A decal on the same face, from a file: placed by the core, then sized and turned.
  await store(`s.editDisplay('appearance.clear', { all: true }).then(() => true)`)
  await pick([20, 12, 20])
  await click('Add Decal')
  await ui.panel('Add Decal')
  openAs(file)
  await click('Import Image')
  await wait(() => js(`!document.querySelector('.panel-head .ok').disabled`), 'a decal to place')
  await js(`document.querySelector('.panel-head .ok').click()`)
  await ui.panel('Decal')
  await ui.loaded()
  await leave(kit)
  isColor('green', await color([25, 20, 20]), "the decal's left half")
  isColor('blue', await color([35, 20, 20]), "the decal's right half")
  isGrey(await color([5, 5, 20]), 'beside it')
  await shot('display-decal')
  const placed = await store('s.snapshot.appearances.decals[0].mapping')
  // The corner sizes it about its middle.
  const [w, h] = placed.size
  const corner = [30 + w / 2, 20 + h / 2, 20]
  const smaller = [30 + w / 4, 20 + h / 4, 20]
  await drag(await onScreen(corner), await onScreen(smaller))
  await leave(kit)
  await ui.number('Rotation', 180)
  await ui.fill('Opacity', 0.9)
  await wait(async () => (await color([27, 20, 20]))[2] > 90, 'the turned decal')
  isColor('blue', await color([27, 20, 20]), 'turned half way')
  isGrey(await color([30 - 0.45 * w, 20, 20]), 'outside the smaller decal')
  await ui.ok()
  const after = await store('s.snapshot.appearances.decals[0]')
  nearVec(after.mapping.size, [w / 2, h / 2], 0.6, 'half the size')
  near(after.mapping.rotation, Math.PI, 1e-6, 'the rotation')
  near(after.opacity, 0.9, 1e-9, 'the opacity')

  // Wrapped round the cylinder, facing the viewer.
  await view('right')
  const round = (a, z) => [100 + 15 * Math.cos(a), 20 + 15 * Math.sin(a), z]
  const chips = () => js(`document.querySelectorAll('.refbox .chip').length`)
  await ui.openDecal()
  await ui.panel('Decal')
  // Putting it on another face adds that face, or it would show nowhere there.
  await click('Place on Face')
  await clickAt(...(await onScreen(round(0, 10))))
  await wait(async () => (await chips()) === 2, 'the face it was put on')
  await leave(kit)
  // Still turned half way, so blue is where green goes below.
  await wait(async () => (await color(round(-0.25, 10)))[2] > 90, 'the decal on that face')
  isColor('blue', await color(round(-0.25, 10)), 'the decal on that face')
  await shot('display-decal-placed')
  await ui.cancel()
  assert.equal(await store('s.snapshot.appearances.decals[0].faces.length'), 1, 'cancelled')
  await ui.openDecal()
  await ui.panel('Decal')
  await js(`document.querySelector('.refbox').click()`)
  await frame()
  await clickAt(...(await onScreen(round(0, 10))))
  await wait(async () => (await chips()) === 2, 'a second face')
  await click('Place on Face')
  await clickAt(...(await onScreen(round(0, 10))))
  await wait(() => js(`!document.querySelector('.panel-body button.active')`), 'placed')
  await ui.number('Rotation', 0)
  await ui.number('Width', 16)
  await leave(kit)
  assert.equal(
    await js(
      `[...document.querySelectorAll('label.field')].find(l => l.firstChild.textContent === 'Mapping').querySelector('select').value`,
    ),
    'cylindrical',
  )
  // Seen from +X, +Y is up and the image, upright along the axis, lies on its side.
  isColor('green', await color(round(-0.25, 10)), 'the left half, round the cylinder')
  isColor('blue', await color(round(0.25, 10)), 'the right half')
  await shot('display-decal-round')
  // Dragging the middle turns it round the axis.
  const middle = await onScreen(round(0, 10))
  await drag(middle, await onScreen(round(0.5, 10)))
  await leave(kit)
  isColor('green', await color(round(0.25, 10)), 'turned round the axis')
  await ui.ok()

  // Rows hide, reorder and remove.
  await click('Add Decal')
  await ui.panel('Add Decal')
  await ui.cancel()
  const { created } = await call('appearance.decal.add', {
    image: { type: 'builtin', name: 'checker' },
    faces: [await store('s.snapshot.appearances.decals[0].faces[0]')],
  })
  assert.ok(created, 'a second decal')
  await store(`s.run('doc.info').then(() => true)`)
  await ui.hasRows('decals', ['Decal 1', 'Decal 2'])
  const button = async (row, label) => {
    const was = await revision()
    await js(
      `document.querySelectorAll('[data-decal]')[${row}].querySelector('[aria-label="${label}"]').click()`,
    )
    await wait(async () => (await revision()) > was, label)
  }
  await button(1, 'Move Up')
  await ui.hasRows('decals', ['Decal 2', 'Decal 1'])
  await button(0, 'Hide')
  assert.equal(await store('s.snapshot.appearances.decals[0].hidden'), true)
  await button(0, 'Remove')
  await ui.hasRows('decals', ['Decal 1'])

  // Delete takes the last row clicked, not one clicked before it in another section.
  await store(
    `s.editDisplay('appearance.assign', { targets: [{ type: 'part' }], library: 'Gold' }).then(() => true)`,
  )
  await ui.hasRows('appearances', ['Gold', 'Whole part'])
  await js(`document.querySelector('[data-decal]').click()`)
  await js(`document.querySelector('[data-appearance=Gold]').click()`)
  await wait(() => store('s.highlights.length > 1'), 'the part is marked')
  await js(
    `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })), void 0`,
  )
  await ui.hasRows('appearances', [])
  await ui.hasRows('decals', ['Decal 1'])
  await wait(() => store('s.highlights.length === 0'), 'nothing is marked')

  // Nor does it take a row that was left for something in the model.
  await store(
    `s.editDisplay('appearance.assign', { targets: [{ type: 'part' }], library: 'Gold' }).then(() => true)`,
  )
  await ui.hasRows('appearances', ['Gold', 'Whole part'])
  await ui.select('Gold')
  await pick(round(0, 10))
  assert.equal(await js(`!!document.querySelector('.display-tree .selected')`), false, 'no row')
  await ui.pressDelete()
  await ui.hasRows('appearances', ['Gold', 'Whole part'])
  await store(`(s.clearSelection(), true)`)

  // Search looks through every category.
  await ui.fill('Search appearances', 'glass')
  const found = await js(
    `[...document.querySelectorAll('.look-item span')].map(e => e.textContent)`,
  )
  assert.ok(found.includes('Green Glass') && !found.includes('Gold'), found.join())
  await ui.thumbnails()
  await shot('display-search')
  await noErrors('the Display tab')
  await store(`(s.setSidebar('features'), true)`)
}

export async function displayTabAssembly(context) {
  const { js, call, click, temp, wait } = context
  console.log('Visuals smoke: the Display tab of an assembly')
  const kit = await viewportKit(context)
  const { clickAt, frame, noErrors, onScreen, shot, store, view } = kit
  const { color } = eyes(kit)
  const ui = hands(context, kit)
  await store(`s.newDoc().then(() => true)`)
  const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 } },
  })
  const part = join(temp, 'display-part.ofp')
  await call('doc.save', { path: part })
  const insert = async (path, x) => {
    await store(
      `s.run('asm.insert', { path: ${quoted(path)}, transform: { translation: [${x}, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
    )
  }
  await store(`s.newAssembly().then(() => true)`)
  await insert(part, 0)
  await insert(part, 100)
  const sub = join(temp, 'display-sub.ofa')
  await call('doc.save', { path: sub })
  await store(`s.newAssembly().then(() => true)`)
  await insert(sub, 0)
  await insert(part, 200)
  // The subassembly is an instance too.
  await wait(() => store('s.asmScene?.instances.length === 4'), 'three parts')
  await store(`(s.selectComponents([]), true)`)
  await leave(kit)
  await view('iso')
  const top = (x) => [x + 15, 20, 20]

  await click('Display')
  await ui.hasRows('lights', ['Ambient', 'Key', 'Fill'])
  assert.equal(await js(`!!document.querySelector('[data-section=decals]')`), false, 'no decals')
  // A nested part offers itself and the subassembly it is in.
  await click('Plastic')
  await ui.thumbnails()
  await ui.carry(item('Red Plastic'), top(100))
  const places = await ui.offered()
  assert.equal(places.length, 2, places.join())
  await ui.choose(places[1])
  isColor('red', await color(top(0)), 'all of the subassembly')
  isColor('red', await color(top(100)), 'all of the subassembly')
  isGrey(await color(top(200)), 'the part beside it')
  await ui.carry(item('Green Plastic'), top(100))
  await ui.offered()
  await ui.choose(places[0])
  isColor('green', await color(top(100)), 'the part inside')
  await ui.hasRows('appearances', ['Red Plastic', places[1], 'Green Plastic', places[0]])

  // Selected components take a click; the editor previews only what the override covers.
  const third = await store('s.asmScene.instances[3].key')
  await store(`(s.selectComponents([${quoted(third)}]), true)`)
  const was = await store('s.snapshot.revision')
  await js(`document.querySelector(${quoted(item('Red Plastic'))}).click()`)
  await wait(() => store(`s.snapshot.revision > ${was}`), 'applied')
  await store(`(s.selectComponents([]), true)`)
  await frame()
  isColor('red', await color(top(200)), 'the selected component')
  const last = await store(
    `s.assembly.components.find((c) => c.key[0] === ${quoted(third[0])}).name`,
  )
  await ui.hasRows('appearances', ['Red Plastic', places[1], last, 'Green Plastic', places[0]])
  // Delete doesn't take a row that was left for another component.
  await ui.select(last)
  assert.deepEqual(await store('s.asmComponents'), [third], 'the row marks its component')
  await clickAt(...(await onScreen(top(0))))
  await wait(() => store(`s.asmSelection.length === 1`), 'another component')
  const kept = await store('s.snapshot.revision')
  await ui.pressDelete()
  assert.equal(await store('s.snapshot.revision'), kept, 'nothing is deleted')
  await store(`(s.selectComponents([]), true)`)
  await leave(kit)

  await ui.open(last)
  await ui.panel('Appearance')
  // Nothing in the model can be selected over the look.
  await clickAt(...(await onScreen(top(200))))
  await call('doc.info')
  await frame()
  assert.deepEqual(await store('[s.asmComponents, s.asmSelection]'), [[], []], 'calm')
  await leave(kit)
  await ui.fill('Color', '#0820d0')
  await wait(async () => (await color(top(200)))[2] > 100, 'the edit on the component')
  isColor('blue', await color(top(200)), 'the edited component')
  isColor('red', await color(top(0)), 'the other with an equal appearance')
  isColor('green', await color(top(100)), 'and the one with its own')
  await shot('display-assembly')
  await ui.ok()
  isColor('blue', await color(top(200)), 'after OK')
  await noErrors('the Display tab of an assembly')
  await store(`(s.setSidebar('features'), true)`)
  await store(`s.newDoc().then(() => true)`)
  await kit.pose()
}
