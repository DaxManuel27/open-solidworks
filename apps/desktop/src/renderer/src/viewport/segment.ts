/** Lines as they appear on screen, for picking. */
import * as THREE from 'three'

/** How near a line passes to the cursor, and how deep it is there. */
export interface Nearness {
  /** Pixels. */
  distance: number
  /** Distance in front of the camera, mm. */
  depth: number
}

/**
 * How near the line from `p` to `q` passes to a screen point, in a view
 * `width` by `height` pixels. The part behind the camera doesn't count;
 * null when nothing else is left.
 */
export function segmentNearness(
  camera: THREE.Camera,
  width: number,
  height: number,
  x: number,
  y: number,
  p: THREE.Vector3,
  q: THREE.Vector3,
): Nearness | null {
  const ahead = camera.getWorldDirection(new THREE.Vector3())
  const depth = (v: THREE.Vector3) => v.clone().sub(camera.position).dot(ahead)
  const lens = camera instanceof THREE.PerspectiveCamera ? camera : null
  let a = p
  let b = q
  let da = depth(a)
  let db = depth(b)
  if (lens) {
    if (da < lens.near && db < lens.near) return null
    if (da < lens.near) {
      a = a.clone().lerp(b, (lens.near - da) / (db - da))
      da = lens.near
    } else if (db < lens.near) {
      b = b.clone().lerp(a, (lens.near - db) / (da - db))
      db = lens.near
    }
  }
  const screen = (v: THREE.Vector3) => {
    const s = v.clone().project(camera)
    return { x: ((s.x + 1) / 2) * width, y: ((1 - s.y) / 2) * height }
  }
  const sa = screen(a)
  const sb = screen(b)
  const dx = sb.x - sa.x
  const dy = sb.y - sa.y
  const length2 = dx * dx + dy * dy
  const t =
    length2 > 0 ? Math.max(0, Math.min(1, ((x - sa.x) * dx + (y - sa.y) * dy) / length2)) : 0
  return {
    distance: Math.hypot(sa.x + t * dx - x, sa.y + t * dy - y),
    // Halfway on screen is not halfway along the line in perspective.
    depth: lens ? 1 / ((1 - t) / da + t / db) : da + (db - da) * t,
  }
}
