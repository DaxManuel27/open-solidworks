// MBD, analysis and publishing performance through the native core (Phase 7
// budgets).
// Build first, then:
//   node scripts/phase-7-performance.mjs                measure and print
//   node scripts/phase-7-performance.mjs --set-budgets  measure 3 runs, write budgets
//   node scripts/phase-7-performance.mjs --check        measure, compare with budgets
// OPENFORGE_CORE may select a release binary. OPENFORGE_BUDGET_SCALE multiplies
// the budgets for slower machines (default 1). OPENFORGE_PERF_OUTPUT keeps the
// fixture parts, the STEP file and the 3D PDF in that directory.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, tmpdir } from 'node:os'
import { Buffer } from 'node:buffer'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { performance } from 'node:perf_hooks'
import { bigPlate, bracket, circle, extrude, rect, rings } from './phase-7-corpus.mjs'

const root = resolve(import.meta.dirname, '..')
const binary =
  process.env.OPENFORGE_CORE ??
  join(root, 'target/debug', process.platform === 'win32' ? 'openforge.exe' : 'openforge')
const argv = process.argv.slice(2)
const checking = argv.includes('--check')
const settingBudgets = argv.includes('--set-budgets')
const budgetsFile = join(root, 'docs/phase-7-budgets.json')
const scale = Number(process.env.OPENFORGE_BUDGET_SCALE ?? 1)

class Core {
  constructor() {
    this.next = 0
    this.pending = new Map()
    this.child = spawn(binary, ['serve'], { stdio: ['pipe', 'pipe', 'inherit'] })
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      const r = JSON.parse(line)
      if (r.method) return // progress notifications
      const p = this.pending.get(r.id)
      this.pending.delete(r.id)
      if (r.error) p.reject(new Error(r.error.message))
      else p.resolve(r.result)
    })
  }
  call(method, params = {}) {
    const id = ++this.next
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }
  stop() {
    this.child.kill()
  }
}

const atLeast = (n, least, what) => {
  if (!(n >= least)) throw new Error(`${n} ${what}, expected at least ${least}`)
}

async function measure(dir) {
  const kept = process.env.OPENFORGE_PERF_OUTPUT ?? dir
  const out = {}
  const core = new Core()
  const call = (method, params) => core.call(method, params)
  const timed = async (key, method, params) => {
    const t = performance.now()
    const result = await call(method, params)
    out[key] = performance.now() - t
    return result
  }
  const analysis = (key, a) => timed(key, 'doc.analysis', { analysis: a })

  // Recognition and auto scheme on a plate with 2,000 faces.
  const faces = await bigPlate(call)
  atLeast(faces, 2000, 'faces')
  const { pmi } = await timed('recognize_2000_faces_ms', 'pmi.recognize')
  atLeast(pmi.features.length, 660, 'features')
  const { added } = await timed('auto_scheme_2000_faces_ms', 'pmi.auto_scheme')
  atLeast(added, 600, 'annotations')
  // What every PMI edit pays: the whole state laid out again.
  await timed('pmi_state_2000_faces_ms', 'pmi.state')

  // AP242 export of 100 holes, each its own size, under a full scheme.
  await call('doc.new')
  const holes = Array.from({ length: 100 }, (_, i) =>
    circle([10 + (i % 10) * 20, 10 + Math.floor(i / 10) * 20], 3 + i * 0.05),
  )
  await extrude(call, [rect([0, 0], [200, 200]), ...holes], 10)
  await call('pmi.recognize')
  await call('pmi.auto_scheme')
  const step = await timed('ap242_200_annotations_ms', 'export', { path: join(kept, 'pmi.step') })
  atLeast(step.pmi.written, 200, 'annotations written')

  // Wall thickness of the bracket at the default resolution, both ways.
  await bracket(call)
  await analysis('thickness_ray_ms', { type: 'thickness', target: 8, method: 'ray' })
  await analysis('thickness_sphere_ms', { type: 'thickness', target: 8, method: 'sphere' })

  // Curvature at the finest precision: once with the tessellation it needs,
  // then of another kind on the tessellation kept from it.
  await rings(call)
  const curved = { type: 'curvature', precision: 1 }
  const { field } = await analysis('curvature_first_200k_ms', { ...curved, kind: 'mean' })
  atLeast(Buffer.from(field.values, 'base64').length / 4, 200_000, 'vertices')
  await analysis('curvature_200k_ms', { ...curved, kind: 'gaussian' })

  // 3D PDF of an assembly of 500k triangles.
  const path = join(kept, 'rings.ofp')
  await call('doc.save', { path })
  await call('asm.new')
  for (let i = 0; i < 14; i++)
    await call('asm.insert', {
      path,
      transform: { translation: [150 * i, 0, 0], rotation: [0, 0, 0, 1] },
    })
  const pdf = await timed('pdf_500k_triangles_ms', 'publish.pdf', { path: join(kept, 'rings.pdf') })
  atLeast(pdf.triangles, 500_000, 'triangles')
  core.stop()
  return out
}
const dir = mkdtempSync(join(tmpdir(), 'openforge-phase7-perf-'))
try {
  const runs = settingBudgets ? 3 : 1
  const results = []
  for (let i = 0; i < runs; i++) results.push(await measure(dir))
  const machine = `${cpus()[0]?.model ?? 'unknown'}, ${platform()} ${arch()}`
  console.log(`Phase 7 performance (MBD, analysis, publishing), ${machine}`)
  for (const [k, v] of Object.entries(results[0])) console.log(`  ${k.padEnd(28)} ${v.toFixed(1)}`)
  if (settingBudgets) {
    const budgets = {}
    for (const k of Object.keys(results[0])) {
      const worst = Math.max(...results.map((r) => r[k]))
      budgets[k] = Math.max(50, Math.ceil(worst * 3))
    }
    writeFileSync(
      budgetsFile,
      JSON.stringify(
        {
          recorded_at_utc: new Date().toISOString(),
          machine,
          build_profile: binary.includes('release') ? 'release' : 'debug',
          fixture:
            'Recognition, prismatic auto scheme and PMI state on a 480 x 400 x 10 plate with 336 pockets and 336 holes (over 2,000 faces); AP242 export of a plate with 100 holes of different sizes under a full scheme (over 200 annotations); wall thickness of a filleted angle bracket at the default resolution, by ray and by sphere; curvature of eight rings at precision 1 (over 200k vertices), with and without tessellating; 3D PDF of fourteen of those parts in an assembly (over 500k triangles)',
          rule: 'Each budget is three times the slowest of three runs (at least 50 ms). Scale with OPENFORGE_BUDGET_SCALE on slower machines.',
          budgets,
          observed: results,
        },
        null,
        2,
      ) + '\n',
    )
    console.log(`wrote ${budgetsFile}`)
  }
  if (checking) {
    if (!existsSync(budgetsFile)) throw new Error('no budgets recorded; run with --set-budgets')
    const { budgets } = JSON.parse(readFileSync(budgetsFile, 'utf8'))
    const over = Object.entries(budgets).filter(([k, b]) => !(results[0][k] <= b * scale))
    for (const [k, b] of over)
      console.error(
        `over budget: ${k} ${results[0][k]?.toFixed(1)} ms > ${(b * scale).toFixed(0)} ms`,
      )
    if (over.length) process.exitCode = 1
    else console.log('within budgets')
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
