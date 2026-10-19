// Phase 7 desktop smoke: model-based definition. Recognise a plate's
// features, then dimension, datum and tolerance them through the real
// ribbon, panels, PMI tree and viewport.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

export async function mbdSmoke({ js, call, wait, win }) {
  console.log('Phase 7 smoke: recognise features, size dimension, datum, position tolerance')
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
  const field = (label) =>
    `[...document.querySelectorAll('.panel label')].find(l => l.querySelector('span')?.textContent === ${JSON.stringify(label)})`
  const choose = async (label, value) => {
    await js(`(() => {
      const select = ${field(label)}?.querySelector('select'); if (!select) throw new Error('Missing select ${label}');
      select.value = ${JSON.stringify(String(value))}; select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await frame()
  }
  const panel = (title) =>
    wait(
      () => js(`document.querySelector('.panel-title')?.textContent === ${JSON.stringify(title)}`),
      `${title} panel`,
    )
  const accept = async (what) => {
    await wait(() => js(`!!document.querySelector('.panel .ok:not(:disabled)')`), `${what} ready`)
    await js(`document.querySelector('.panel .ok').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), `${what} accepted`)
  }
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
  const shot = async (name) => {
    const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
    if (!base) return
    await frame()
    writeFileSync(
      base.replace(/\.png$/, '') + `-mbd-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  const noErrors = async (what) => {
    const errors = await js('[...window.__smokeErrors, ...window.__consoleErrors]')
    assert.deepEqual(errors, [], `${what}: renderer errors`)
  }

  // A 120 × 80 × 15 plate with three Ø6 holes in a row and a counterbore.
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
  await run('doc.info')
  await store(`(s.setView('iso'), true)`)

  // Recognise from the Annotations tab: the PMI tree lists the holes.
  await tab('Annotations')
  await command('pmiRecognize')
  await wait(() => store(`(s.snapshot.pmi?.features ?? []).length > 0`), 'features recognised')
  const pattern = await store(
    `s.snapshot.pmi.features.find(f => f.feature.pattern && f.feature.members.length === 3)?.id ?? null`,
  )
  assert.ok(pattern, 'a pattern of three holes')
  assert.equal(await store('s.sidebar'), 'pmi')
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('.tree-item.folder')].some(e => e.textContent.includes('Holes (3)'))`,
      ),
    'holes in the PMI tree',
  )

  // A size dimension on the pattern: 3X ⌀6 THRU.
  await command('sizeDimension')
  await panel('Size Dimension')
  await choose('Feature', pattern)
  await accept('size dimension')
  await wait(() => store(`(s.snapshot.pmi?.annotations ?? []).length === 1`), 'size annotation')
  assert.deepEqual(await store('s.snapshot.pmi.annotations[0].text'), ['3X ⌀6.00 THRU'])

  // Datum A on the bottom face, picked in the graphics area.
  const bottom = (await call('doc.topology')).faces.find(
    (f) => Math.abs(f.centroid[2]) < 1e-6 && f.area > 9000,
  )
  await command('pmiDatum')
  await panel('Datum')
  const located = await call('select.locate', { ref: bottom.ref })
  await store(
    `(s.pickTarget.onPick({ kind: 'face', index: ${located.index} }, ${JSON.stringify(bottom.ref)}), true)`,
  )
  await accept('datum')
  await wait(
    () => store(`s.snapshot.pmi.annotations.some(a => a.kind === 'datum' && a.text[0] === 'A')`),
    'datum A',
  )

  // Position of the holes to A.
  await command('pmiGtol')
  await panel('Geometric Tolerance')
  await js(`(() => {
    const sel = [...document.querySelectorAll('.panel select')].find(s => [...s.options].some(o => o.textContent === 'Or choose a feature…'));
    sel.value = '${pattern}'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await frame()
  await choose('Primary datum', 'A')
  await accept('position tolerance')
  await wait(() => store(`s.snapshot.pmi.annotations.some(a => a.kind === 'gtol')`), 'frame')
  const rows = await store(`s.snapshot.pmi.annotations.find(a => a.kind === 'gtol').rows`)
  assert.deepEqual(rows, [{ symbol: '⌖', tolerance: '⌀0.1', datums: ['A'] }])
  await frame()
  await noErrors('annotations')
  await shot('annotations')

  // Clicking an annotation selects it in the PMI tree; Delete removes it.
  const id = await store(`s.snapshot.pmi.annotations.find(a => a.kind === 'gtol').id`)
  await store(`(s.selectPmi(${id}), true)`)
  await wait(
    () => js(`!!document.querySelector('.pmi-tree .tree-item.selected')`),
    'selected in tree',
  )
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`)
  await wait(
    () => store(`!s.snapshot.pmi.annotations.some(a => a.kind === 'gtol')`),
    'frame deleted',
  )
  await noErrors('delete')

  // Auto Tolerance finishes the part; Tolerance Status shows it all green.
  await command('autoTolerance')
  await panel('Auto Tolerance')
  await accept('auto tolerance')
  await wait(
    () =>
      store(
        `(s.snapshot.pmi.status ?? []).length > 0 && s.snapshot.pmi.status.every(x => x.status === 'fully')`,
      ),
    'every feature fully toleranced',
  )
  await command('toleranceStatus')
  await panel('Tolerance Status')
  await wait(() => store(`s.analysis?.title === 'Tolerance Status'`), 'status overlay')
  const green = await store(
    `Object.values(s.analysis.faces).every(c => c === 0x16a34a) && Object.keys(s.analysis.faces).length > 0`,
  )
  assert.ok(green, 'status colours faces green')
  await frame()
  await noErrors('tolerance status')
  await shot('tolerance-status')
  await accept('tolerance status')
  await wait(() => store(`s.analysis === null`), 'overlay cleared')

  // 3D views: capture the current view with a thumbnail, show it, delete it.
  await js(`document.querySelector('.views-strip-tab').click()`)
  await wait(() => js(`!!document.querySelector('.view-card.capture')`), 'views strip')
  await js(`document.querySelector('.view-card.capture').click()`)
  await wait(() => store(`(s.snapshot.display?.views3d ?? []).length === 1`), '3D view captured')
  const view = await store(`s.snapshot.display.views3d[0]`)
  assert.equal(view.name, '3D View 1')
  assert.ok(view.thumbnail && view.thumbnail.length > 500, 'thumbnail captured')
  assert.equal(await store(`s.activeView3d`), view.id)
  await wait(
    () =>
      js(
        `(() => { const i = document.querySelector('.view-card img'); return !!i && i.complete && i.naturalWidth > 0 })()`,
      ),
    'thumbnail shown',
  )
  await frame()
  await noErrors('3d view')
  await shot('3d-views')
  // Clicking the active view goes back to every annotation.
  await js(`document.querySelector('.view-card.active').click()`)
  await wait(() => store(`s.activeView3d === null`), 'view released')
  await run('display.view3d.delete', { ids: [view.id] })
  await wait(
    () => js(`document.querySelectorAll('.view-card:not(.capture)').length === 0`),
    'view deleted',
  )
  console.log('Phase 7 MBD smoke passed')
}
