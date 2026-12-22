/**
 * Caps over the solids a plane cuts, drawn on the GPU. Of the part of a solid
 * behind the plane, a line of sight that meets the plane inside it leaves
 * once more than it enters; counting both in the stencil buffer marks where
 * the cap is, and a rectangle in the plane is drawn there. Moving a plane only
 * moves the rectangle.
 */
import * as THREE from 'three'
import type { Appearance } from '../../../shared/tools.gen'
import { AppearanceMaterial } from './appearance-material'
import { SKIP_BREAK, skipPlanes } from './clip-shader'
import { CAP_LAYER, showShadows } from './surface-effects'
import type { TextureStore } from './textures'

/** A solid that can be capped. */
export interface CapSource {
  /** Body ID, or a component's keys joined with `/`. */
  owner: string
  /** The solid's faces: groups of a geometry whose buffers the model shares. */
  geometry: THREE.BufferGeometry
  /** Shared with what is drawn, so it follows a dragged component. */
  matrix: THREE.Matrix4 | null
  look: Appearance
  /** Left whole by the section: only a model break cuts it. */
  whole: boolean
}

/** A solid's faces as a geometry of its own, over the buffers of a mesh. */
export function capGeometry(
  mesh: THREE.BufferGeometry,
  runs: { start: number; count: number }[],
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  const position = mesh.getAttribute('position')
  const index = mesh.getIndex()!
  g.setAttribute('position', position)
  g.setIndex(index)
  const box = new THREE.Box3()
  const p = new THREE.Vector3()
  for (const r of runs) {
    g.addGroup(r.start, r.count, 0)
    for (let i = r.start; i < r.start + r.count; i++)
      box.expandByPoint(p.fromBufferAttribute(position, index.getX(i)))
  }
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
  skipPlanes(g, SKIP_BREAK)
  return g
}

/** Free a `capGeometry`, leaving the model its buffers. */
export function disposeCapGeometry(g: THREE.BufferGeometry): void {
  g.deleteAttribute('position')
  g.setIndex(null)
  g.dispose()
}

/** The material of a cut through something that looks like `look`. */
export function capMaterial(textures: TextureStore, look: Appearance): AppearanceMaterial {
  // Its texture goes on flat, as if the solid were made of it.
  const m = new AppearanceMaterial(textures, {
    ...look,
    opacity: 1,
    transmission: 0,
    mapping: { ...look.mapping, kind: 'box', origin: [0, 0, 0], axis: [0, 0, 1], up: [0, 1, 0] },
  })
  return m
}

/** One look on one plane: solids to count, then the rectangle to draw. */
interface Job {
  plane: THREE.Plane
  /** The half of a model break it closes, or null for a section's plane. */
  half: 0 | 1 | null
  members: { source: CapSource; meshes: THREE.Mesh[] }[]
  sheet: THREE.Mesh
  material: AppearanceMaterial
  /** Draws which way the cap faces, for effects worked out from the surfaces. */
  facing: THREE.MeshNormalMaterial
  counting: THREE.Material[]
  drawn: boolean
}

export interface CapPlanes {
  section: THREE.Plane[]
  halves: [THREE.Plane, THREE.Plane] | null
}

/** Caps are drawn after hidden lines and before shaded faces, which are at 0. */
const FIRST = -1.9
const LAST = -0.1

export class Caps {
  readonly group = new THREE.Group()
  private jobs: Job[] = []
  /** Cut by sections, and by both halves of a break. */
  private sheets: [THREE.PlaneGeometry, THREE.PlaneGeometry] | null = null
  private sheetSize = 0

  constructor(private readonly textures: TextureStore) {}

  /** Start again for other planes, solids or looks. */
  build(planes: CapPlanes, sources: CapSource[], look: Appearance | null): void {
    this.clear()
    const add = (
      plane: THREE.Plane,
      others: THREE.Plane[],
      half: Job['half'],
      solids: CapSource[],
    ) => {
      const byLook = new Map<string, CapSource[]>()
      for (const s of solids) {
        const key = `${half !== null && s.whole} ${JSON.stringify(look ?? s.look)}`
        byLook.set(key, [...(byLook.get(key) ?? []), s])
      }
      for (const alike of byLook.values()) {
        const material = capMaterial(this.textures, look ?? alike[0]!.look)
        material.clippingPlanes = half !== null && alike[0]!.whole ? [] : others
        const facing = new THREE.MeshNormalMaterial({
          side: material.side,
          blending: THREE.NoBlending,
          clippingPlanes: material.clippingPlanes,
        })
        for (const m of [material, facing])
          Object.assign(m, {
            stencilWrite: true,
            stencilFunc: THREE.NotEqualStencilFunc,
            stencilRef: 0,
          })
        const sheet: THREE.Mesh = showShadows(new THREE.Mesh(undefined, material))
        sheet.layers.enable(CAP_LAYER)
        sheet.matrixAutoUpdate = false
        sheet.frustumCulled = false
        sheet.raycast = () => {}
        sheet.userData.cap = true
        sheet.onAfterRender = (renderer) => (renderer as THREE.WebGLRenderer).clearStencil()
        const counting = [THREE.BackSide, THREE.FrontSide].map((side) => count(side, plane))
        const members = alike.map((source) => ({
          source,
          meshes: counting.map((m) => {
            const mesh = new THREE.Mesh(source.geometry, [m])
            mesh.layers.enable(CAP_LAYER)
            mesh.matrixAutoUpdate = false
            if (source.matrix) mesh.matrix = source.matrix
            mesh.raycast = () => {}
            return mesh
          }),
        }))
        this.group.add(...members.flatMap((m) => m.meshes), sheet)
        this.jobs.push({ plane, half, members, sheet, material, facing, counting, drawn: false })
      }
    }
    planes.section.forEach((p, i) =>
      add(
        p,
        planes.section.filter((_, j) => j !== i),
        null,
        sources.filter((s) => !s.whole),
      ),
    )
    planes.halves?.forEach((p, half) => add(p, planes.section, half as 0 | 1, sources))
    const step = (LAST - FIRST) / Math.max(1, 2 * this.jobs.length)
    this.jobs.forEach((job, i) => {
      for (const m of job.members)
        for (const mesh of m.meshes) mesh.renderOrder = FIRST + 2 * i * step
      job.sheet.renderOrder = FIRST + (2 * i + 1) * step
    })
  }

  /**
   * Follow the planes: `bounds` is the model's box, and `wanted` leaves out
   * solids whose sections are drawn some other way.
   */
  place(bounds: THREE.Box3, wanted: (source: CapSource) => boolean): void {
    const centre = bounds.getCenter(new THREE.Vector3())
    const size = (bounds.getSize(new THREE.Vector3()).length() || 100) * 3
    if (!this.sheets || Math.abs(size - this.sheetSize) > 1e-6 * size) {
      this.sheets?.forEach((g) => g.dispose())
      this.sheets = [new THREE.PlaneGeometry(size, size), new THREE.PlaneGeometry(size, size)]
      skipPlanes(this.sheets[1], SKIP_BREAK)
      this.sheetSize = size
    }
    const sphere = new THREE.Sphere()
    for (const job of this.jobs) {
      job.drawn = false
      for (const { source, meshes } of job.members) {
        sphere.copy(source.geometry.boundingSphere!)
        if (source.matrix) sphere.applyMatrix4(source.matrix)
        const cut =
          Math.abs(job.plane.distanceToPoint(sphere.center)) < sphere.radius &&
          (job.half !== null || wanted(source))
        for (const mesh of meshes) {
          mesh.visible = cut
          mesh.matrixWorldNeedsUpdate = true
        }
        job.drawn ||= cut
      }
      job.sheet.visible = job.drawn
      job.sheet.geometry = this.sheets[job.half === null ? 0 : 1]
      if (!job.drawn) continue
      const { sheet, plane } = job
      const z = plane.normal.clone().negate()
      const x = new THREE.Vector3(0, 1, 0).cross(z)
      if (x.length() < 1e-6) x.set(1, 0, 0)
      x.normalize()
      sheet.matrix
        .makeBasis(x, new THREE.Vector3().crossVectors(z, x), z)
        .setPosition(plane.projectPoint(centre, new THREE.Vector3()))
      sheet.matrixWorldNeedsUpdate = true
    }
  }

  /** Draw the ends of one half of a break only. */
  showHalf(half: 0 | 1): void {
    for (const job of this.jobs) {
      if (job.half === null) continue
      const shown = job.drawn && job.half === half
      job.sheet.visible = shown
      // Culled solids stay out: `place` runs before every frame.
      for (const m of job.members)
        for (const mesh of m.meshes) mesh.layers.mask = shown ? 1 | (1 << CAP_LAYER) : 0
    }
  }

  /** Have the caps show which way they face while `draw` draws them. */
  readonly asFacing = (draw: () => void): void => {
    for (const job of this.jobs) job.sheet.material = job.facing
    try {
      draw()
    } finally {
      for (const job of this.jobs) job.sheet.material = job.material
    }
  }

  clear(): void {
    this.group.clear()
    for (const job of this.jobs) {
      job.material.free()
      job.facing.dispose()
      for (const m of job.counting) m.dispose()
    }
    this.jobs = []
  }

  dispose(): void {
    this.clear()
    this.sheets?.forEach((g) => g.dispose())
  }
}

/** Counts the faces seen from one side, whatever is in front of them. */
function count(side: THREE.Side, plane: THREE.Plane): THREE.Material {
  const op = side === THREE.BackSide ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp
  return new THREE.MeshBasicMaterial({
    side,
    clippingPlanes: [plane],
    colorWrite: false,
    depthWrite: false,
    depthTest: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: op,
    stencilZFail: op,
    stencilZPass: op,
  })
}
