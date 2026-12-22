/** Gathers a render job from the open document: the model as stored, without highlights. */
import { sizeProblem } from '../../../shared/render'
import type { Appearance, SectionView, TextureRef } from '../../../shared/tools.gen'
import { call } from '../core'
import {
  type AsmScene,
  type AssemblyLook,
  type DisplaySettings,
  type MeshPayload,
  type PartLook,
  type RenderSettings,
  type Scene,
  type SectionCut,
  type SectionCutPlane,
  type TextureFile,
  type Vec3,
  DEFAULT_APPEARANCE,
  decodeF32,
  decodeU32,
} from '../protocol'
import { useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { documentDisplay, typeShown } from '../viewport/display-state'
import { currentSection } from '../viewport/view-section'
import {
  type DecalLayer,
  type ImageUse,
  type RenderJob,
  type RenderObject,
  type RenderShape,
  type SurfaceLayer,
  imageKey,
} from './job'

/** What faces without an appearance show: the core's `Appearance::default`. */
const PLAIN: Appearance = { name: 'Default' }
/** Unassigned graphics meshes, and components from a pattern or mirror, as the viewport has them. */
const MESH: Appearance = {
  name: 'Mesh',
  color: [0xa9 / 255, 0xb7 / 255, 0xa4 / 255],
  roughness: 0.7,
  metalness: 0.02,
}
const DERIVED: Appearance = { name: 'Derived', color: [0xc9 / 255, 0xd1 / 255, 0xd9 / 255] }

/** The triangles of some faces, as they are in the mesh's index. */
function trianglesOf(indices: Uint32Array, ranges: Uint32Array, faces: number[]): Uint32Array {
  const spans = faces.map((f) => indices.subarray(ranges[f]! * 3, ranges[f + 1]! * 3))
  const out = new Uint32Array(spans.reduce((n, s) => n + s.length, 0))
  let at = 0
  for (const s of spans) {
    out.set(s, at)
    at += s.length
  }
  return out
}

function partShape(
  mesh: MeshPayload,
  look: PartLook | undefined,
  shown: (face: number) => boolean,
  decals: boolean,
  base: Appearance,
): RenderShape {
  const indices = decodeU32(mesh.indices)
  const ranges = decodeU32(mesh.face_ranges)
  const table = look ? decodeU32(look.face_appearance) : new Uint32Array()
  const byLook = new Map<number, number[]>()
  for (let f = 0; f < ranges.length - 1; f++) {
    if (!shown(f)) continue
    const entry = table[f] ?? DEFAULT_APPEARANCE
    const faces = byLook.get(entry)
    if (faces) faces.push(f)
    else byLook.set(entry, [f])
  }
  const surfaces = [...byLook].map(([entry, faces]): SurfaceLayer => ({
    look: look?.appearance_table[entry] ?? base,
    indices: trianglesOf(indices, ranges, faces),
  }))
  const layers: DecalLayer[] = []
  const levels = new Map<number, number>()
  for (const d of decals ? (look?.decals ?? []) : []) {
    const faces = d.face_indices.filter((f) => shown(f) && f < ranges.length - 1)
    if (d.hidden || !faces.length) continue
    const level = 1 + Math.max(...faces.map((f) => levels.get(f) ?? 0))
    for (const f of faces) levels.set(f, level)
    const { image, mask, mapping, opacity } = d
    layers.push({
      decal: { image, mask, mapping, opacity },
      indices: trianglesOf(indices, ranges, faces),
      level,
    })
  }
  return {
    positions: decodeF32(mesh.positions),
    normals: decodeF32(mesh.normals),
    uvs: decodeF32(mesh.uvs),
    colors: null,
    surfaces,
    decals: layers,
  }
}

type Model = Pick<RenderJob, 'shapes' | 'objects'> & {
  /** The appearance of a cut face's body or component. */
  cutLook: (body: string, component?: string[]) => Appearance
}

function partModel(scene: Scene, look: PartLook | undefined, decals: boolean): Model {
  const model: Model = { shapes: [], objects: [], cutLook: () => PLAIN }
  const { body } = scene
  if (body) {
    // A face shared with a body that is shown is shown.
    const hidden = new Set(scene.bodies.flatMap((b) => (b.hidden ? b.faces : [])))
    for (const b of scene.bodies) if (!b.hidden) for (const f of b.faces) hidden.delete(f)
    model.shapes.push(partShape(body, look, (f) => !hidden.has(f), decals, PLAIN))
    model.objects.push({ shape: 0 })
    const table = look ? decodeU32(look.face_appearance) : new Uint32Array()
    model.cutLook = (id) => {
      const face = scene.bodies.find((b) => b.id === id)?.faces[0]
      return look?.appearance_table[table[face ?? -1] ?? -1] ?? PLAIN
    }
  }
  for (const m of scene.meshes ?? []) {
    if (m.hidden) continue
    const own = look?.appearance_table[look.mesh_appearance[m.id] ?? -1]
    const colors = m.colors && !own ? decodeU32(m.colors) : null
    model.objects.push({ shape: model.shapes.length })
    model.shapes.push({
      positions: decodeF32(m.positions),
      normals: null,
      uvs: null,
      colors:
        colors &&
        Float32Array.from(
          { length: colors.length * 3 },
          (_, i) =>
            // As the viewport takes them: linear already.
            ((colors[Math.floor(i / 3)]! >> (16 - 8 * (i % 3))) & 255) / 255,
        ),
      surfaces: [
        {
          look: own ?? (colors ? { ...MESH, color: [1, 1, 1] } : MESH),
          indices: decodeU32(m.indices),
        },
      ],
      decals: [],
    })
  }
  return model
}

function assemblyModel(
  scene: AsmScene,
  positions: Map<string, number[]>,
  look: AssemblyLook | undefined,
  decals: boolean,
): Model {
  const shapes: RenderShape[] = []
  const objects: RenderObject[] = []
  const known = new Map<string, number>()
  const looks = new Map<string, Appearance>()
  for (const i of scene.instances) {
    const mesh = i.part && scene.parts[i.part]
    if (i.hidden || !i.part || !mesh) continue
    const derived = i.derived !== null
    const key = `${i.part}:${derived}`
    let shape = known.get(key)
    if (shape === undefined) {
      shape = shapes.length
      known.set(key, shape)
      shapes.push(partShape(mesh, mesh.look, () => true, decals, derived ? DERIVED : PLAIN))
    }
    const id = i.key.join('/')
    const override = look?.appearance_table[look.component_appearance[id] ?? -1]
    looks.set(id, override ?? shapes[shape]!.surfaces[0]?.look ?? PLAIN)
    objects.push({
      shape,
      matrix: positions.get(id) ?? i.transform,
      ...(override ? { override } : {}),
    })
  }
  return {
    shapes,
    objects,
    cutLook: (_, component) => looks.get(component?.join('/') ?? '') ?? PLAIN,
  }
}

/** Cut the model as the section view does, and close it with the cut faces. */
async function addSection(
  job: RenderJob,
  model: Model,
  section: SectionView,
  part: Scene | null,
  asm: AsmScene | null,
): Promise<void> {
  const caps = section.caps ?? true
  let cut: SectionCut | null = null
  let planes: SectionCutPlane[]
  if (caps) {
    cut = await call<SectionCut>('display.section.geometry', { section })
    planes = cut.planes
  } else
    planes = (await call<{ planes: SectionCutPlane[] }>('display.section.planes', { section }))
      .planes
  job.cuts = planes.map((p) => p.clip)
  if (part?.body && section.exclude?.length) {
    // Bodies left whole are an object of their own.
    const whole = new Set(
      part.bodies.flatMap((b) => (section.exclude!.includes(b.id) ? b.faces : [])),
    )
    const visible = new Set(part.bodies.flatMap((b) => (b.hidden ? [] : b.faces)))
    const { look } = part
    const decals = !!job.shapes[0]?.decals.length
    job.shapes[0] = partShape(
      part.body,
      look,
      (f) => visible.has(f) && !whole.has(f),
      decals,
      PLAIN,
    )
    job.objects.push({ shape: job.shapes.length, uncut: true })
    job.shapes.push(
      partShape(part.body, look, (f) => visible.has(f) && whole.has(f), decals, PLAIN),
    )
  }
  if (asm && section.exclude_components?.length) {
    const drawn = asm.instances.filter((i) => !i.hidden && i.part && asm.parts[i.part])
    drawn.forEach((i, n) => {
      if (section.exclude_components!.some((k) => k.every((v, d) => i.key[d] === v)))
        job.objects[n]!.uncut = true
    })
  }
  if (!cut?.mesh) return
  const { mesh, faces } = cut
  const color = section.cap_color
  const shape = partShape(mesh, undefined, () => true, false, PLAIN)
  const [indices, ranges] = [decodeU32(mesh.indices), decodeU32(mesh.face_ranges)]
  shape.surfaces = faces.map((f, i) => ({
    look: color ? { name: 'Cut', color } : model.cutLook(f.body, f.component),
    indices: trianglesOf(indices, ranges, [i]),
  }))
  job.objects.push({ shape: job.shapes.length, uncut: true })
  job.shapes.push(shape)
}

function* imagesOf(job: RenderJob): Generator<[TextureRef, ImageUse]> {
  const looks = [
    ...job.shapes.flatMap((s) => s.surfaces.map((l) => l.look)),
    ...job.objects.flatMap((o) => o.override ?? []),
  ]
  for (const look of looks) {
    if (look.texture) yield [look.texture, 'color']
    if (look.normal_map) yield [look.normal_map, 'normal']
    else if (look.bump_map) yield [look.bump_map, 'bump']
  }
  for (const s of job.shapes) for (const d of s.decals) yield [d.decal.image, 'color']
  if (job.scene?.background.type === 'image') yield [job.scene.background.image, 'color']
}

const vec = (a: Vec3, b: Vec3, f: (x: number, y: number) => number): Vec3 => [
  f(a[0], b[0]),
  f(a[1], b[1]),
  f(a[2], b[2]),
]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** Where to render from: a camera of the document, or the view with all it shows. */
function cameraOf(display: DisplaySettings, settings: RenderSettings): RenderJob['camera'] {
  const camera = display.cameras.find((c) => c.id === settings.camera)
  if (camera) {
    const { pose, roll } = camera
    const ahead = unit(vec(pose.target, pose.position, (t, p) => t - p))
    const right = unit(cross(ahead, pose.up))
    const up = cross(right, ahead)
    // Its right-hand side turns by `roll` about the line of sight.
    const [c, s] = [Math.cos(roll), Math.sin(roll)]
    return { ...pose, up: vec(up, right, (u, r) => u * c + r * s) }
  }
  const view = activeEngine()!.viewCamera
  const pose = view.pose()
  // A picture narrower than the view shows as much from side to side.
  const wider = Math.max(1, view.aspect / (settings.width / settings.height))
  return {
    ...pose,
    ...(pose.fov ? { fov: 2 * Math.atan(Math.tan(pose.fov / 2) * wider) } : {}),
    ...(pose.height ? { height: pose.height * wider } : {}),
  }
}

/** A CSS colour as sRGB 0–1. */
function cssColor(name: string): Vec3 {
  const g = new OffscreenCanvas(1, 1).getContext('2d')!
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#ccc'
  g.fillRect(0, 0, 1, 1)
  const [r, gr, b] = g.getImageData(0, 0, 1, 1).data
  return [r! / 255, gr! / 255, b! / 255]
}

export const viewportBackdrop = (): RenderJob['backdrop'] => ({
  top: cssColor('--viewport-top'),
  bottom: cssColor('--viewport-bottom'),
})

export async function collectJob(settings: RenderSettings): Promise<RenderJob> {
  const s = useStore.getState()
  const display = documentDisplay(s)
  const engine = activeEngine()
  if (!display || !engine) throw new Error('Open a part or assembly to render')
  const problem = sizeProblem(settings.width, settings.height)
  if (problem) throw new Error(problem)
  const decals = typeShown(display, 'decals')
  const asm = s.assembly ? s.asmScene : null
  const part = s.scene && { ...s.scene, look: s.snapshot?.look ?? s.scene.look }
  const moved = new Map((s.asmPreview ?? []).map((i) => [i.key.join('/'), i.transform]))
  const model = asm
    ? assemblyModel(asm, moved, s.assembly!.look, decals)
    : part
      ? partModel(part, part.look, decals)
      : null
  if (!model?.objects.length) throw new Error('There is nothing to render')
  const job: RenderJob = {
    name: ((s.assembly ?? s.snapshot)?.path?.split(/[\\/]/).pop() ?? 'Untitled').replace(
      /\.of[pad]$/i,
      '',
    ),
    settings,
    camera: cameraOf(display, settings),
    shapes: model.shapes,
    objects: model.objects,
    cuts: [],
    scene: display.scene,
    lights: display.lights.filter((l) => l.render),
    backdrop: viewportBackdrop(),
    images: {},
  }
  const shown = currentSection()
  const section = shown === undefined ? display.section : shown
  if (section) await addSection(job, model, section, asm ? null : part, asm)
  const wanted = new Map([...imagesOf(job)].map((i) => [imageKey(...i), i]))
  await Promise.all(
    [...wanted].map(async ([key, [texture, map]]) => {
      const file = await call<TextureFile>('appearance.texture.get', { texture, map })
      const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
      job.images[key] = { mime: file.mime, bytes }
    }),
  )
  return job
}
