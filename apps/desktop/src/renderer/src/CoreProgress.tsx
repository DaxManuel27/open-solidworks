import { useEffect, useRef, useState } from 'react'

/** Requests that finish sooner than this never show progress. */
const SHOW_AFTER = 250

interface Shown {
  id: number
  fraction: number
  message: string
}

/**
 * Progress of a long core request (recognition, analyses, publishing,
 * exports) with a Cancel button. Short requests never flash it: it appears
 * only once a request has run for a quarter second.
 */
export function CoreProgress() {
  const [shown, setShown] = useState<Shown | null>(null)
  const started = useRef(new Map<number, number>())
  useEffect(() => {
    return window.openforge.onProgress((p) => {
      if (p.fraction === null) {
        started.current.delete(p.id)
        setShown((s) => (s?.id === p.id ? null : s))
        return
      }
      const now = performance.now()
      if (!started.current.has(p.id)) started.current.set(p.id, now)
      const begun = started.current.get(p.id)!
      const update = { id: p.id, fraction: p.fraction, message: p.message }
      if (now - begun >= SHOW_AFTER) setShown(update)
      else
        setTimeout(() => {
          if (started.current.has(p.id)) setShown((s) => s ?? update)
        }, SHOW_AFTER)
    })
  }, [])
  if (!shown) return null
  return (
    <span className="core-progress" role="status">
      <span className="core-progress-text">{shown.message || 'Working…'}</span>
      <span className="core-progress-bar" aria-hidden>
        <span style={{ width: `${Math.round(shown.fraction * 100)}%` }} />
      </span>
      <button className="link" onClick={() => window.openforge.cancelCore()}>
        Cancel
      </button>
    </span>
  )
}
