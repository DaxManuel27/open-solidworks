/** Lets appearances be dropped on the model, and asks how much of it they are for. */
import './display.css'
import { useEffect, useRef, useState } from 'react'
import { type AsmPick, useStore } from '../store'
import { activeEngine } from '../viewport/active'
import { useNavigation } from '../viewport/navigation'
import { dropped, isAppearance } from './drag'
import {
  type Chosen,
  type Place,
  assign,
  placeLabel,
  placesOfComponent,
  placesOfFace,
} from './places'

interface Offer {
  x: number
  y: number
  name: string
  chosen: Chosen
  places: { place: Place; label: string }[]
}

/** Mark the component under a drag, over what is marked already. */
function markComponent(hover: AsmPick | null): void {
  const s = useStore.getState()
  useNavigation.getState().tools?.assembly.setHighlights({
    hover,
    selected: s.asmSelection.flatMap((x) => (x.pick ? [x.pick] : [])),
    components: s.asmComponents,
    marks: s.asmMarks,
  })
}

/** What is under the cursor: a component, a face or a mesh body. */
function under(x: number, y: number) {
  if (useStore.getState().assembly) {
    const pick = useNavigation.getState().tools?.assembly.pick(x, y, ['face'])
    return pick ? { type: 'component' as const, pick } : null
  }
  const engine = activeEngine()
  const face = engine?.pick(x, y, ['face'])
  if (face?.kind === 'face') return { type: 'face' as const, index: face.index }
  const mesh = engine?.pickFacet(x, y)
  return mesh ? { type: 'mesh' as const, body: mesh.body } : null
}

export function AppearanceDrop() {
  const anchor = useRef<HTMLDivElement>(null)
  const [offer, setOffer] = useState<Offer | null>(null)

  useEffect(() => {
    const host = anchor.current?.parentElement
    if (!host) return
    let frame = 0
    const mark = (x: number, y: number) => {
      const at = under(x, y)
      if (useStore.getState().assembly) markComponent(at?.type === 'component' ? at.pick : null)
      else
        useStore.setState({
          highlights: at?.type === 'face' ? [{ kind: 'face', index: at.index }] : [],
        })
    }
    const unmark = () => {
      cancelAnimationFrame(frame)
      frame = 0
      if (useStore.getState().assembly) markComponent(null)
      else useStore.setState({ highlights: [] })
    }
    const onOver = (e: DragEvent) => {
      if (!isAppearance(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
      const { clientX, clientY } = e
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          mark(clientX, clientY)
        })
    }
    const onLeave = (e: DragEvent) => {
      if (isAppearance(e) && !host.contains(e.relatedTarget as Node | null)) unmark()
    }
    const onDrop = (e: DragEvent) => {
      const what = dropped(e)
      if (!what) return
      e.preventDefault()
      unmark()
      const at = under(e.clientX, e.clientY)
      const s = useStore.getState()
      if (!at) {
        s.toast('Drop it on the model', 'info')
        return
      }
      const { clientX: x, clientY: y } = e
      const places =
        at.type === 'component'
          ? Promise.resolve(placesOfComponent(at.pick.component))
          : at.type === 'mesh'
            ? Promise.resolve<Place[]>([{ type: 'body', body: at.body }, { type: 'part' }])
            : placesOfFace(at.index)
      places.then(
        (found) => {
          // Nothing to choose from.
          if (found.length === 1) void assign(found, what.chosen)
          else {
            const now = useStore.getState()
            const places = found.map((place) => ({ place, label: placeLabel(now, place) }))
            setOffer({ x, y, ...what, places })
          }
        },
        (err: Error) => s.toast(err.message),
      )
    }
    host.addEventListener('dragover', onOver)
    host.addEventListener('dragleave', onLeave)
    host.addEventListener('drop', onDrop)
    return () => {
      cancelAnimationFrame(frame)
      host.removeEventListener('dragover', onOver)
      host.removeEventListener('dragleave', onLeave)
      host.removeEventListener('drop', onDrop)
    }
  }, [])

  useEffect(() => {
    if (!offer) return
    const close = () => setOffer(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [offer])

  return (
    <div ref={anchor} className="look-drop">
      {offer && (
        <div
          className="context-menu"
          role="menu"
          aria-label={`Apply ${offer.name} to`}
          style={{ left: offer.x, top: Math.min(offer.y, window.innerHeight - 170) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="look-drop-title">Apply {offer.name} to</div>
          {offer.places.map(({ place, label }) => (
            <button
              key={JSON.stringify(place)}
              role="menuitem"
              onClick={() => {
                setOffer(null)
                void assign([place], offer.chosen)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
