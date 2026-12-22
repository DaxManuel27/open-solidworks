// Phase 7 desktop smoke: publish a plate with three 3D views to a 3D PDF
// from the default template, then edit the template in the editor, save it
// and publish with it.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function publishSmoke({ js, call, wait, win, temp, dialogs }) {
  console.log('Phase 7 smoke: publish to 3D PDF and the template editor')
  await js(`(() => {
    window.__consoleErrors = []
    const original = console.error
    console.error = (...args) => { window.__consoleErrors.push(args.map(String).join(' ')); original(...args) }
  })()`)
  const frame = () =>
    js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const store = (expr) =>
    js(`(async () => { const s = window.__openforgeStore.getState(); return ${expr} })()`)
  const run = (method, params = {}) =>
    store(`s.run(${JSON.stringify(method)}, ${JSON.stringify(params)}).then(() => true)`)
  const tab = (label) =>
    js(
      `[...document.querySelectorAll('.of-tabs button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`,
    )
  const command = async (id) => {
    await wait(
      () => js(`!!document.querySelector('[data-command="${id}"]:not(:disabled)')`),
      `${id} enabled`,
    )
    await js(`document.querySelector('[data-command="${id}"]').click()`)
  }
  const button = (root, label) =>
    `[...document.querySelectorAll(${JSON.stringify(`${root} button`)})].find(b => b.textContent.trim() === ${JSON.stringify(label)})`
  const press = async (root, label) => {
    await wait(() => js(`!!(${button(root, label)}) && !(${button(root, label)}).disabled`), label)
    await js(`(${button(root, label)}).click()`)
  }
  const shot = async (name) => {
    const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
    if (!base) return
    await frame()
    writeFileSync(
      base.replace(/\.png$/, '') + `-publish-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  const noErrors = async (what) => {
    const errors = await js('[...window.__smokeErrors, ...window.__consoleErrors]')
    assert.deepEqual(errors, [], `${what}: renderer errors`)
  }
  const pdfOk = (path, views) => {
    const pdf = readFileSync(path).toString('latin1')
    assert.ok(pdf.startsWith('%PDF-'), 'a PDF')
    assert.ok(pdf.includes('/Subtype /U3D') || pdf.includes('/Subtype/U3D'), 'a U3D stream')
    for (const v of views) assert.ok(pdf.includes(v), `view ${v} in the PDF`)
    return pdf
  }

  // A 120 × 80 × 15 plate with three holes, toleranced by Auto Tolerance.
  await run('doc.new')
  const base = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  await call('sketch.edit', { id: base, op: { op: 'rectangle', a: [0, 0], b: [120, 80] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: base, end1: { type: 'blind', depth: 15 } },
  })
  const holes = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  for (const x of [20, 40, 60])
    await call('sketch.edit', {
      id: holes,
      op: { op: 'add_circle', center: { at: [x, 60] }, radius: 3 },
    })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: holes, cut: true, end1: { type: 'through_all' } },
  })
  await call('pmi.recognize')
  await run('pmi.auto_scheme')
  await run('doc.info')
  // Three 3D views.
  const poses = {
    Isometric: { position: [260, 240, 220], target: [60, 40, 7.5], up: [0, 0, 1], height: 140 },
    Front: { position: [60, 40, 300], target: [60, 40, 7.5], up: [0, 1, 0], height: 100 },
    Top: { position: [60, 300, 7.5], target: [60, 40, 7.5], up: [0, 0, -1], height: 140 },
  }
  for (const [name, pose] of Object.entries(poses)) await run('display.view3d.add', { name, pose })
  await wait(() => store(`(s.snapshot.display?.views3d ?? []).length === 3`), 'three 3D views')

  // Publish from the Annotations tab with the default template.
  await tab('Annotations')
  await command('publish3dPdf')
  await wait(
    () => js(`document.querySelector('.panel-title')?.textContent === 'Publish to 3D PDF'`),
    'publish panel',
  )
  await wait(
    () => js(`document.querySelectorAll('.publish-view input:checked').length === 3`),
    'every view chosen',
  )
  await js(`(() => {
    const t = document.querySelector('.panel textarea')
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(t, 'BREAK SHARP EDGES\\nDEBURR ALL HOLES'); t.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  // The page preview draws the notes laid out by the core.
  await wait(
    () =>
      js(
        `!!document.querySelector('.publish-preview canvas') && !!document.querySelector('.publish-preview .page-poster')`,
      ),
    'page preview with poster',
  )
  await frame()
  await noErrors('publish panel')
  await shot('panel')
  const pdf = join(temp, 'plate-3d.pdf')
  dialogs.save(pdf)
  await wait(() => js(`!!document.querySelector('.panel .ok:not(:disabled)')`), 'publish ready')
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'published')
  assert.ok(existsSync(pdf), 'PDF written')
  const text = pdfOk(pdf, ['Isometric', 'Front', 'Top'])
  assert.ok(text.includes('/EmbeddedFiles'), 'STEP attached')
  const toast = await store(`s.toasts.at(-1)?.text ?? ''`)
  assert.match(toast, /with 3 view\(s\)/)

  // Edit the template: add a text region, save it, publish with it.
  await command('publish3dPdf')
  await wait(() => js(`!!document.querySelector('.publish-preview canvas')`), 'publish panel again')
  await press('.panel', 'Edit…')
  await wait(
    () => js(`!!document.querySelector('.tpl-editor .page-canvas svg')`),
    'template editor',
  )
  const regions = () => js(`document.querySelectorAll('.tpl-list-item').length`)
  const before = await regions()
  await press('.tpl-side', 'Text')
  await js(`(() => {
    const svg = document.querySelector('.tpl-editor .page-canvas svg')
    const b = svg.getBoundingClientRect()
    const at = { clientX: b.left + b.width * 0.5, clientY: b.top + b.height * 0.1, button: 0, pointerId: 1, bubbles: true }
    svg.dispatchEvent(new PointerEvent('pointerdown', at))
    svg.dispatchEvent(new PointerEvent('pointerup', at))
  })()`)
  await wait(async () => (await regions()) === before + 1, 'text region added')
  await wait(() => js(`!!document.querySelector('.tpl-props textarea')`), 'text properties')
  // Undo and redo with the keyboard stay inside the editor.
  await js(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`,
  )
  await wait(async () => (await regions()) === before, 'undone')
  await js(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`,
  )
  await wait(async () => (await regions()) === before + 1, 'redone')
  await wait(
    () => js(`document.querySelector('.tpl-editor .page-canvas')?.dataset.laidOut === 'true'`),
    'editor page laid out',
  )
  await frame()
  await noErrors('template editor')
  await shot('editor')
  const template = join(temp, 'smoke.oft3d')
  dialogs.save(template)
  await press('.tpl-bar', 'Save As…')
  await wait(
    () => js(`document.querySelector('.tpl-status')?.textContent.startsWith('Saved')`),
    'template saved',
  )
  const saved = await call('publish.template.read', { path: template })
  assert.equal(saved.template.regions.filter((r) => r.type === 'text').length >= 1, true)
  await press('.tpl-bar', 'Use for publishing')
  await wait(() => js(`!document.querySelector('.tpl-editor')`), 'editor closed')
  const pdf2 = join(temp, 'plate-custom.pdf')
  dialogs.save(pdf2)
  await wait(() => js(`!!document.querySelector('.panel .ok:not(:disabled)')`), 'publish ready')
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'published with the template')
  pdfOk(pdf2, ['Isometric'])
  await noErrors('publish with template')

  // The ribbon's template editor opens over the window and closes clean
  // (confirming that the unsaved template may go).
  await js(`(window.confirm = () => true, true)`)
  await command('pdfTemplate')
  await wait(() => js(`!!document.querySelector('.tpl-editor')`), 'ribbon template editor')
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(() => js(`!document.querySelector('.tpl-editor')`), 'template editor closed')
  await store(`(s.closePanel(), true)`)
  await noErrors('ribbon template editor')
  console.log('Phase 7 publish smoke passed')
}
