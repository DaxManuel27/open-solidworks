/**
 * Materials of highlights and other overlays, made once per colour and kept.
 * three.js drops a shader with its last material, so making them anew for
 * each hover, preview or edit would compile the shader again.
 */
import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { withCartoon } from './cartoon'

export class OverlayMaterials {
  private readonly made = new Map<string, THREE.Material>()

  private keep<M extends THREE.Material>(key: string, make: () => M): M {
    let m = this.made.get(key) as M | undefined
    if (!m) {
      this.made.set(key, (m = make()))
      m.userData.kept = true
    }
    return m
  }

  /**
   * Shaded faces in one colour; `glass` ones hide nothing. `offset` 1 is that
   * of the model's faces, -1 is over them.
   */
  face(color: number, opacity = 1, glass = false, offset = 1): THREE.MeshStandardMaterial {
    return this.keep(`face ${color} ${opacity} ${glass} ${offset}`, () =>
      withCartoon(
        new THREE.MeshStandardMaterial({
          color,
          metalness: 0.05,
          roughness: 0.6,
          transparent: opacity < 1,
          opacity,
          depthWrite: !glass,
          polygonOffset: true,
          polygonOffsetFactor: offset,
          polygonOffsetUnits: offset,
          side: THREE.DoubleSide,
        }),
      ),
    )
  }

  /** A solid seen through everything. */
  clash(color: number): THREE.MeshStandardMaterial {
    return this.keep(
      `clash ${color}`,
      () =>
        new THREE.MeshStandardMaterial({
          color,
          transparent: true,
          opacity: 0.75,
          depthTest: false,
        }),
    )
  }

  /** Plain colour in front of everything, for handles. */
  flat(color: number, opacity = 1): THREE.MeshBasicMaterial {
    return this.keep(
      `flat ${color} ${opacity}`,
      () =>
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: opacity < 1, opacity }),
    )
  }

  /** Fat lines; three.js tells them the size of the view as it draws them. */
  line(color: number): LineMaterial {
    return this.keep(
      `line ${color}`,
      () => new LineMaterial({ color, linewidth: 3, depthTest: false }),
    )
  }

  point(color: number): THREE.PointsMaterial {
    return this.keep(
      `point ${color}`,
      () => new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false }),
    )
  }

  dispose(): void {
    for (const m of this.made.values()) m.dispose()
    this.made.clear()
  }
}

/** A geometry over the position and normal buffers of `mesh`. Free it with `freeShared`. */
export function sharedGeometry(mesh: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  for (const name of ['position', 'normal']) g.setAttribute(name, mesh.getAttribute(name))
  if (!mesh.boundingSphere) mesh.computeBoundingSphere()
  g.boundingSphere = mesh.boundingSphere
  g.setIndex(mesh.getIndex())
  g.userData.shared = true
  return g
}

/**
 * Free a geometry but not buffers it shares: three.js deletes those of every
 * attribute still on it, and what else draws with them loses its vertices.
 */
export function freeShared(g: THREE.BufferGeometry): void {
  if (g.userData.shared) {
    // Not only those it was made with: which planes cut it may be shared too.
    for (const name of Object.keys(g.attributes)) g.deleteAttribute(name)
    g.setIndex(null)
  }
  g.dispose()
}
