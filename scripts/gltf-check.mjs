// Runs the Khronos glTF validator on exported files: the appearance acceptance
// example as a part and as an assembly, and every library appearance.
//
//   cargo build && pnpm check:gltf [file.glb ...]
//
// With files, checks those instead. OPENFORGE_CORE overrides the core binary and
// OPENFORGE_GLTF_DIR keeps the exported files there. Exit status is nonzero on any
// validation error or warning.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import validator from 'gltf-validator'

let failed = false
async function check(file) {
  const report = await validator.validateBytes(new Uint8Array(readFileSync(file)), {
    uri: basename(file),
    maxIssues: 1000,
  })
  const { numErrors, numWarnings, numInfos, messages } = report.issues
  const { drawCallCount, totalTriangleCount } = report.info
  console.log(
    `${basename(file)}: ${numErrors} errors, ${numWarnings} warnings, ${numInfos} notes; ` +
      `${drawCallCount} draw calls, ${totalTriangleCount} triangles, ` +
      `extensions ${report.info.extensionsUsed?.join(', ') ?? 'none'}`,
  )
  const seen = new Map()
  for (const m of messages) seen.set(m.code, { ...m, count: (seen.get(m.code)?.count ?? 0) + 1 })
  for (const m of seen.values()) console.log(`  ${m.code} ×${m.count}: ${m.message} ${m.pointer}`)
  if (numErrors || numWarnings) failed = true
}

async function examples(dir) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const exe = process.platform === 'win32' ? 'openforge.exe' : 'openforge'
  const core = spawn(process.env.OPENFORGE_CORE ?? join(root, 'target/debug', exe), ['serve'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map()
  readline.createInterface({ input: core.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    pending.get(m.id)?.(m)
    pending.delete(m.id)
  })
  let next = 0
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next
      pending.set(id, (m) =>
        m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result),
      )
      core.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  const extrude = async (op, depth) => {
    const { id } = await call('sketch.new', { plane: { type: 'front_plane' } })
    await call('sketch.edit', { id, op })
    await call('sketch.close')
    const feature = { type: 'extrude', sketch: id, end1: { type: 'blind', depth } }
    return (await call('feature.add', { feature })).features.at(-1).id
  }
  const files = []
  const write = async (name) => {
    const path = join(dir, name)
    const { skipped } = await call('export', { path })
    if (skipped.length) throw new Error(`${name} left out ${JSON.stringify(skipped)}`)
    files.push(path)
  }

  // Brushed aluminium on the part, red paint on the boss, oak in a box mapping
  // on the plate's top and a masked decal around the boss.
  await call('doc.new')
  const plate = await extrude({ op: 'rectangle', a: [0, 0], b: [60, 40] }, 5)
  const boss = await extrude({ op: 'add_circle', center: { at: [30, 20] }, radius: 12 }, 30)
  const assign = (target, look) => call('appearance.assign', { targets: [target], ...look })
  await assign({ type: 'part' }, { library: 'Brushed Aluminum' })
  await assign(
    { type: 'feature', id: boss },
    { appearance: { name: 'Red paint', color: [0.8, 0.05, 0.05], clearcoat: 1 } },
  )
  const top = { type: 'face', name: `${plate}.end` }
  const box = { kind: 'box', size: [50, 50] }
  const oak = { type: 'builtin', name: 'wood_oak' }
  await assign(
    { type: 'face', face: top },
    { appearance: { name: 'Oak', texture: oak, mapping: box } },
  )
  // The checker's dark squares clear, over half the boss.
  const checker = { type: 'builtin', name: 'checker' }
  const { data } = await call('appearance.texture.get', { texture: checker })
  const { texture } = await call('appearance.texture.add', { data, name: 'Badge' })
  const side = await sideOf(call, boss)
  await call('appearance.decal.add', {
    name: 'Badge',
    image: { type: 'stored', id: texture.id },
    mask: { type: 'color', color: [0, 0, 0], tolerance: 0.3 },
    faces: [side],
  })
  const pose = { position: [150, 120, 200], target: [30, 20, 10], up: [0, 1, 0] }
  await call('display.camera.add', { name: 'Hero', pose: { ...pose, fov: 0.5 }, roll: 0.1 })
  await call('display.camera.add', { name: 'Flat', pose: { ...pose, height: 100 } })
  await write('part.glb')
  await write('part.gltf')
  const part = join(dir, 'part.ofp')
  await call('doc.save', { path: part })

  // Every mapping kind on the round boss, and glowing glass on the rest.
  const glass = { transmission: 0.9, ior: 1.33, emissive: [0.2, 0.4, 1], emissive_strength: 3 }
  await assign({ type: 'face', face: top }, { appearance: { name: 'Glow', ...glass } })
  for (const kind of ['surface', 'projection', 'box', 'cylindrical', 'spherical']) {
    const mapping = { kind, origin: [30, 20, 15], size: [20, 20], rotation: 0.4 }
    const appearance = {
      name: kind,
      texture: { type: 'builtin', name: 'grid' },
      bump_map: { type: 'builtin', name: 'knurl' },
      mapping,
    }
    await assign({ type: 'part' }, { appearance })
    await assign({ type: 'feature', id: boss }, { appearance })
    await write(`mapping-${kind}.glb`)
  }

  // An assembly: one component as it is, one in gold.
  await call('asm.new')
  await call('asm.insert', { path: part })
  const h = Math.SQRT1_2
  await call('asm.insert', {
    path: part,
    transform: { translation: [80, 0, 0], rotation: [0, h, 0, h] },
  })
  await call('appearance.assign', { components: [['2']], library: 'Gold' })
  await call('display.camera.add', { name: 'Hero', pose: { ...pose, fov: 0.5 } })
  await write('assembly.glb')

  // The library, one component each.
  await call('asm.new')
  const { categories } = await call('appearance.library')
  const names = categories.flatMap((c) => c.appearances.map((a) => a.name))
  for (const [i, library] of names.entries()) {
    const translation = [(i % 8) * 80, 0, Math.floor(i / 8) * 80]
    const transform = { translation, rotation: [0, 0, 0, 1] }
    const { key } = await call('asm.insert', { path: part, transform })
    await call('appearance.assign', { components: [[key]], library })
  }
  await write('library.glb')
  core.stdin.end()
  return files
}

/** The boss's round side, named after its sketch's circle. */
async function sideOf(call, boss) {
  for (let k = 1; k < 20; k++) {
    const face = { type: 'face', name: `${boss}.s${k}` }
    try {
      await call('measure', { refs: [face] })
      return face
    } catch {
      // Not this one.
    }
  }
  throw new Error('the boss has no side')
}

const given = process.argv.slice(2)
if (given.length) {
  for (const f of given) await check(f)
} else {
  const kept = process.env.OPENFORGE_GLTF_DIR
  if (kept) mkdirSync(kept, { recursive: true })
  const dir = kept ?? mkdtempSync(join(tmpdir(), 'openforge-gltf-'))
  try {
    for (const f of await examples(dir)) await check(f)
  } finally {
    if (!kept) rmSync(dir, { recursive: true, force: true })
  }
}
process.exit(failed ? 1 : 0)
