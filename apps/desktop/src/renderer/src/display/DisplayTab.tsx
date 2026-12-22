/** The Display tab: what the model looks like, and the appearance library to change it with. */
import './display.css'
import { useEffect } from 'react'
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import { Library } from './Library'
import { SECTIONS } from './sections'
import { unselectRow, useTab } from './tab-state'

export function DisplayTab() {
  const display = useStore(documentDisplay)
  const assembly = useStore((s) => !!s.assembly)
  const closed = useTab((s) => s.closed)
  // Rows are gone when the tab is; so are their marks.
  useEffect(() => unselectRow, [])
  return (
    <div className="display-tab">
      <div className="tree display-tree">
        {SECTIONS.filter((s) => !(s.partOnly && assembly)).map(
          ({ id, title, count, Rows, add }) => (
            <section key={id} data-section={id} aria-label={title}>
              <div className="tree-item folder display-head">
                <button
                  className="display-toggle"
                  aria-expanded={!closed[id]}
                  onClick={() => useTab.setState({ closed: { ...closed, [id]: !closed[id] } })}
                >
                  {closed[id] ? '▸' : '▾'} {title}
                  {count && display ? ` (${count(display)})` : ''}
                </button>
                {add && (
                  <button
                    className="link"
                    title={add.label}
                    aria-label={add.label}
                    onClick={add.run}
                  >
                    +
                  </button>
                )}
              </div>
              {!closed[id] && <Rows />}
            </section>
          ),
        )}
      </div>
      <Library />
    </div>
  )
}
