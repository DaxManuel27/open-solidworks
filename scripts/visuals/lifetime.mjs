// Shaders and materials last through edits, previews and hovering.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { eyes, isColor, png } from './appearances.mjs'
import { viewportKit } from './kit.mjs'

export async function materialLifetime(context) {
  const { js, call, wait, temp } = context
  console.log('Visuals smoke: shaders are kept')
  const kit = await viewportKit(context)
  const { canvas, frame, input, nav, noErrors, onScreen, store, view } = kit
  const { color } = eyes(kit)
  const leave = async () => {
    input('mouseMove', canvas.x + 4, canvas.y + canvas.h / 2)
    await frame()
  }
  /** Do something once, then twice more: the shaders in use at the end must be the same ones. */
  const keeps = async (what, act) => {
    await act()
    await nav(`(e.draw(), window.__programs = [...e.renderer.info.programs], true)`)
    for (let i = 0; i < 2; i++) await act()
    const change = await nav(`(() => {
      e.draw()
      const [was, now] = [window.__programs, e.renderer.info.programs]
      return [was.filter((p) => !now.includes(p)), now.filter((p) => !was.includes(p))]
        .map((list) => list.map((p) => p.name + ' ' + p.id))
    })()`)
    assert.deepEqual(change, [[], []], `${what}: shaders dropped and compiled`)
  }

  await store(`s.newDoc().then(() => true)`)
  const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
  await call('sketch.edit', { id, op: { op: 'rectangle', a: [0, 0], b: [60, 40] } })
  await call('sketch.close')
  await call('feature.add', {
    feature: { type: 'extrude', sketch: id, end1: { type: 'blind', depth: 20 } },
  })
  const { ref: top } = (await call('doc.topology')).faces.find((f) => f.centroid[2] > 19.9)
  const { texture } = await call('appearance.texture.add', {
    data: png(8, () => [0, 0, 255, 255]).toString('base64'),
    name: 'blue.png',
  })
  await call('appearance.assign', {
    targets: [{ type: 'part' }],
    appearance: {
      name: 'Red',
      color: [0.8, 0.02, 0.02],
      roughness: 0.8,
      bump_map: { type: 'stored', id: texture.id },
    },
  })
  await call('appearance.decal.add', {
    image: { type: 'stored', id: texture.id },
    faces: [top],
    mapping: { kind: 'projection', origin: [45, 30, 20], size: [20, 10] },
  })
  await store(`s.run('doc.info').then(() => true)`)
  await leave()
  await view('iso')
  await wait(() => nav('e.textures.loading === 0'), 'the images')
  const decal = [45, 30, 20]
  isColor('blue', await color(decal), 'the decal')

  // Until its image is there a decal is clear, not a white rectangle.
  const loaded = (on) =>
    nav(`(e.decals.decals[0].materials[0].values.colorImage.value.userData.loaded = ${on}, true)`)
  await loaded(false)
  isColor('red', await color(decal), 'the face under a decal without its image')
  await loaded(true)

  let distance = 60
  await keeps('an edit', async () => {
    const body = await nav('e.body.mesh.uuid')
    await call('feature.add', {
      feature: {
        type: 'plane',
        mode: 'offset',
        reference: { type: 'front_plane' },
        distance: distance++,
      },
    })
    await store(`s.run('doc.info').then(() => true)`)
    await wait(async () => (await nav('e.body.mesh.uuid')) !== body, 'a new mesh')
    await frame()
  })
  isColor('blue', await color(decal), 'the decal after edits')
  await keeps('a preview', async () => {
    for (const shown of ['null', 's.scene']) {
      await js(`(() => {
        const s = window.__openforgeStore.getState()
        const e = window.__openforgeNavigation.getState().tools.engine
        e.setPreview(${shown})
        e.draw()
      })()`)
    }
  })

  await nav('(e.setPreview(null), true)')

  const path = join(temp, 'visuals-lifetime.ofp')
  await call('doc.save', { path })
  await store(`s.newAssembly().then(() => true)`)
  await wait(() => store('!!s.assembly'), 'an assembly')
  await store(
    `s.run('asm.insert', { path: ${JSON.stringify(path)}, transform: { translation: [0, 0, 0], rotation: [0, 0, 0, 1] } }).then(() => true)`,
  )
  await wait(() => store('s.asmScene?.instances.length === 1'), 'a component')
  await view('iso')
  await wait(() => nav('e.textures.loading === 0'), 'the decal')
  const overlay = (n) =>
    wait(() => nav(`n.tools.assembly.overlay.children.length === ${n}`), `${n} highlights`)
  for (const [what, spot] of [
    ['a face', [15, 10, 20]],
    ['an edge', [30, 0, 20]],
  ]) {
    const [x, y] = await onScreen(spot)
    // It ends with the highlight on, whose shader is then compared.
    await keeps(`hovering ${what} of a component`, async () => {
      await leave()
      await overlay(0)
      await frame()
      input('mouseMove', x, y)
      await overlay(1)
      await frame()
    })
  }
  await leave()
  await overlay(0)
  await frame()
  isColor('blue', await color(decal), 'the decal after hovering')
  await noErrors('shaders are kept')
  await store(`s.newDoc().then(() => true)`)
  await kit.pose()
}
