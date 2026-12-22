// Export formats that carry appearances.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { viewportKit } from './kit.mjs'

/** The Export panel's formats with appearances, for a part. */
export async function appearanceExport(context) {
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
