/**
 * The view cube in the corner of a viewport: it turns with the view, and
 * clicking one of its 26 faces, edges and corners looks from there.
 */
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { CUBE_REGIONS, type CubeRegion, vec } from './orientation'
import type { ViewCamera } from './view-camera'
import './view-cube.css'

/** Pixels per unit of cube half width; its far corners stay inside the box. */
const SCALE = 26

/** Lettering on a face: its reading direction and up, as in the standard view. */
function textMatrix(r: CubeRegion, turn: THREE.Quaternion): string {
  const back = vec(r.orientation.back)
  const up = vec(r.orientation.up)
  const x = new THREE.Vector3().crossVectors(up, back).applyQuaternion(turn)
  const y = up.negate().applyQuaternion(turn)
  const o = back.applyQuaternion(turn)
  return `matrix(${[x.x, -x.y, y.x, -y.y, o.x, -o.y].map((v) => (v * SCALE).toFixed(3)).join(' ')})`
}

const relative = (view: ViewCamera) => view.standardFrame.clone().invert().multiply(view.quaternion)

export function ViewCube({ view }: { view: ViewCamera }) {
  // The view as it is turned from the front view, which the document may redefine.
  const [orientation, setOrientation] = useState(() => relative(view))
  useEffect(() => {
    let frame = 0
    const update = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const now = relative(view)
        setOrientation((q) => (q.equals(now) ? q : now))
      })
    }
    update()
    const stop = view.subscribe(update)
    return () => {
      stop()
      cancelAnimationFrame(frame)
    }
  }, [view])

  const turn = orientation.clone().invert()
  // The cube is convex, so what faces the viewer never overlaps.
  const shown = CUBE_REGIONS.map((region) => ({
    region,
    facing: vec(region.orientation.back).normalize().applyQuaternion(turn).z,
  })).filter((r) => r.facing > 0.02)
  const facingMost = shown.reduce((a, b) => (b.facing > a.facing ? b : a)).region
  return (
    <svg
      className="view-cube"
      viewBox="-46 -46 92 92"
      role="group"
      aria-label="View cube"
      aria-description={`${facingMost.label}. Arrow keys turn the view, Enter faces it squarely.`}
      // One Tab stop: the arrow keys reach every region.
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        view.orient(facingMost.orientation)
      }}
    >
      {shown.map(({ region, facing }) => (
        <g key={region.id}>
          <polygon
            role="button"
            aria-label={region.label}
            data-view={region.id}
            className={facing > 1 - 1e-6 ? 'current' : undefined}
            style={{ '--lit': `${Math.round(55 + 45 * facing)}%` } as React.CSSProperties}
            points={region.outline
              .map((p) => {
                const v = vec(p).applyQuaternion(turn)
                return `${(v.x * SCALE).toFixed(2)},${(-v.y * SCALE).toFixed(2)}`
              })
              .join(' ')}
            onClick={() => view.orient(region.orientation)}
          >
            <title>{region.label}</title>
          </polygon>
          {region.kind === 'face' && (
            <text transform={textMatrix(region, turn)} pointerEvents="none">
              {region.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  )
}
