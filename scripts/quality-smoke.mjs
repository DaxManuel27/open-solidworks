// Phase 7 desktop smoke: surface quality analyses through the real ribbon,
// panels, store, viewport and core. Fails on renderer errors, including
// WebGL shader compile errors, which only show at run time.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

export async function qualitySmoke({ js, call, wait, win }) {
  console.log('Phase 7 smoke: zebra, curvature, thickness, edge continuity, combs and symmetry')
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
  const field = (label, n = 0) =>
    `[...document.querySelectorAll('.panel label')].filter(l => l.querySelector('span')?.textContent === ${JSON.stringify(label)})[${n}]`
  const choose = async (label, value) => {
    await js(`(() => {
      const select = ${field(label)}?.querySelector('select'); if (!select) throw new Error('Missing select ${label}');
      select.value = ${JSON.stringify(String(value))}; select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await frame()
  }
  const type = async (label, value) => {
    await js(`(() => {
      const input = ${field(label)}?.querySelector('input'); if (!input) throw new Error('Missing field ${label}');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(String(value))});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await frame()
    await js(
      `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`,
    )
    await js('document.activeElement.blur()')
    await frame()
  }
  const panel = (title) =>
    wait(
      () => js(`document.querySelector('.panel-title')?.textContent === ${JSON.stringify(title)}`),
      `${title} panel`,
    )
  const closePanel = async () => {
    await js(`document.querySelector('.panel .ok').click()`)
    await wait(() => js(`!document.querySelector('.panel')`), 'panel closed')
    assert.equal(await store('s.analysis'), null, 'overlay cleared when the panel closes')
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
      base.replace(/\.png$/, '') + `-quality-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  const noErrors = async (what) => {
    const errors = await js('[...window.__smokeErrors, ...window.__consoleErrors]')
    assert.deepEqual(errors, [], `${what}: renderer errors`)
  }

  // Earlier scenarios can leave the PMI manager tab open; this one reads the
  // feature tree.
  await js(
    `[...document.querySelectorAll('.manager-tabs button')].find(b => b.textContent === 'Features').click()`,
  )

  // A 40 × 30 × 20 block with a rounded top edge and a 2 mm shell.
  await run('doc.new')
  const sketch = (await call('sketch.new', { plane: { type: 'front_plane' } })).id
  await call('sketch.edit', { id: sketch, op: { op: 'rectangle', a: [0, 0], b: [40, 30] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch, end1: { type: 'blind', depth: 20 } },
  })
  const topology = await call('doc.topology')
  const edge = topology.edges.find(
    (e) =>
      e.curve === 'line' &&
      e.start[2] > 19.9 &&
      e.end[2] > 19.9 &&
      e.start[1] > 29.9 &&
      e.end[1] > 29.9,
  ).ref
  await call('feature.add', { feature: { type: 'fillet', edges: [edge], radius: 6 } })
  const bottom = (await call('doc.topology')).faces.find((f) => Math.abs(f.centroid[2]) < 1e-6).ref
  await call('feature.add', { feature: { type: 'shell', faces: [bottom], thickness: 2 } })
  await run('doc.info')
  await store(`(s.setView('iso'), true)`)
  await tab('Evaluate')

  // Zebra stripes draw with a shader in place of the body.
  await command('zebraStripes')
  await panel('Zebra Stripes')
  await wait(() => store('!!s.analysis?.zebra'), 'zebra overlay')
  await frame()
  await noErrors('zebra')
  await shot('zebra')
  await choose('Direction', 'vertical')
  await wait(() => store(`s.analysis?.zebra?.direction === 'vertical'`), 'vertical stripes')
  await closePanel()

  // Curvature: the fillet reads 1/6 mm.
  await command('curvatureAnalysis')
  await panel('Curvature')
  await choose('Curvature', 'maximum')
  await wait(() => store('!!s.analysis?.field'), 'curvature field')
  const max = await store('s.analysis.field.max')
  assert.ok(Math.abs(max - 1 / 6) < 1e-4, `fillet curvature ${max}`)
  await noErrors('curvature')
  await shot('curvature')
  await closePanel()

  // Thickness: the shell reads 2 mm, under a 3 mm target.
  await command('thicknessAnalysis')
  await panel('Thickness Analysis')
  await type('Target thickness', '3')
  await js(
    `[...document.querySelectorAll('.panel button')].find(b => b.textContent === 'Calculate').click()`,
  )
  await wait(() => store('!!s.analysis?.field'), 'thickness field')
  const values = await store(
    `(() => { const v = s.analysis.field.values; let n = 0; for (const x of v) if (Math.abs(x - 2) < 0.01) n++; return n / v.length })()`,
  )
  assert.ok(values > 0.5, `share of 2 mm readings ${values}`)
  await wait(() => js(`document.querySelectorAll('.region-row').length > 0`), 'thin regions listed')
  await noErrors('thickness')
  await shot('thickness')
  await closePanel()

  // Edge continuity marks the smooth fillet edges green.
  await command('edgeContinuity')
  await panel('Edge Continuity')
  await wait(() => store('(s.analysis?.lines?.length ?? 0) > 0'), 'continuity marks')
  assert.ok(await store('s.analysis.lines.some(l => l.color === 0x16a34a)'), 'tangent edges green')
  await noErrors('edge continuity')
  await shot('continuity')
  await closePanel()

  // Combs on the fillet's edge.
  const arc = (await call('doc.topology')).edges.find((e) => e.curve === 'circle')?.ref
  if (arc) {
    await command('curvatureCombs')
    await panel('Curvature Combs')
    await store(`(s.pickTarget.onPick({ kind: 'edge', index: 0 }, ${JSON.stringify(arc)}), true)`)
    await wait(() => store('(s.analysis?.lines?.length ?? 0) === 2'), 'comb lines')
    await noErrors('combs')
    await closePanel()
  }

  // Symmetry about the block's middle plane.
  await command('symmetryCheck')
  await panel('Symmetry Check')
  await wait(() => store('Object.keys(s.analysis?.faces ?? {}).length > 0'), 'symmetry colours')
  await noErrors('symmetry')
  await shot('symmetry')
  await closePanel()
  // Evaluate tools. A material from the library: brass, with properties.
  await command('material')
  await panel('Material')
  // The library comes from the core after the panel opens.
  const brass = `[...document.querySelectorAll('.material-row')].find(b => b.textContent.startsWith('Brass'))`
  await wait(() => js(`!!${brass}`), 'the material library')
  await js(`${brass}.click()`)
  await frame()
  assert.ok(await js(`document.querySelector('.panel').textContent.includes('Elastic modulus')`))
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'material set')
  assert.equal(await store('s.snapshot.material.name'), 'Brass')

  // Mass properties show the brass density and the inertia tensors.
  await command('mass')
  await panel('Mass Properties')
  await wait(
    () => js(`document.querySelector('.panel').textContent.includes('8500 kg/m³')`),
    'brass mass',
  )
  assert.ok(await js(`document.querySelector('.panel').textContent.includes('Moments of Inertia')`))
  await js(`document.querySelector('.panel .cancel').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'mass closed')

  // Section properties of the cut the right plane makes through the block.
  await command('sectionProperties')
  await panel('Section Properties')
  await choose('Of', 'plane')
  await store(
    `(s.pickTarget.onPick({ kind: 'std_plane', ref: { type: 'right_plane' } }, { type: 'right_plane' }), true)`,
  )
  await wait(
    () => js(`document.querySelector('.panel').textContent.includes('Polar moment')`),
    'section results',
  )
  await closePanel()

  // A mass sensor appears in the tree with its reading.
  await command('sensors')
  await panel('Sensors')
  await js(
    `[...document.querySelectorAll('.panel button')].find(b => b.textContent === 'Add sensor').click()`,
  )
  await wait(() => store('(s.snapshot.sensors ?? []).length === 1'), 'sensor added')
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('.tree-item.meta')].some(e => e.textContent.startsWith('Sensors (1)'))`,
      ),
    'sensors folder',
  )

  // Performance evaluation times every feature.
  await command('performance')
  await panel('Performance Evaluation')
  await js(
    `[...document.querySelectorAll('.panel button')].find(b => b.textContent.startsWith('Rebuild all')).click()`,
  )
  await wait(() => js(`document.querySelectorAll('.perf-row').length === 4`), 'per-feature times')
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'performance closed')

  // Check entity finds nothing wrong with a modelled part.
  await command('checkEntity')
  await panel('Check Entity')
  await js(
    `[...document.querySelectorAll('.panel button')].find(b => b.textContent === 'Check').click()`,
  )
  await wait(
    () => js(`document.querySelector('.panel').textContent.includes('No invalid geometry')`),
    'check result',
  )
  await js(`document.querySelector('.panel .ok').click()`)
  await wait(() => js(`!document.querySelector('.panel')`), 'check closed')
  await noErrors('evaluate tools')
  await shot('evaluate')
  console.log('Phase 7 quality smoke passed')
}
