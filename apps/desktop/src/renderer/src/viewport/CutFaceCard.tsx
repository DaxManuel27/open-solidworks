/** The measurements of the picked cut face, over the viewport. */
import { bodyName } from '../panels/section'
import { useStore } from '../store'
import { formatArea, formatLength } from '../units'
import { useSection } from './section-state'
import './section.css'

export function CutFaceCard() {
  const face = useSection((s) => (s.picked === null ? undefined : s.faces?.faces[s.picked]))
  const units = useStore((s) => s.snapshot?.units)
  const name = useStore((s) => face && bodyName(s, face))
  if (!face || !units) return null
  return (
    <div className="cut-face-card" role="status" aria-label="Cut face">
      <strong>Cut face · {name}</strong>
      <button title="Close" onClick={() => useSection.setState({ picked: null })}>
        ×
      </button>
      <span>Area</span>
      <span>{formatArea(face.area, units)}</span>
      <span>Perimeter</span>
      <span>{formatLength(face.perimeter, units)}</span>
      <span>Centroid</span>
      <span>{face.centroid.map((v) => formatLength(v, units, false)).join(', ')}</span>
    </div>
  )
}
