/** The Display tab: what the model looks like, and the appearance library to change it with. */
import './display.css'
import { useState } from 'react'
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import { Library } from './Library'
import { SECTIONS } from './sections'

export function DisplayTab() {
  const display = useStore(documentDisplay)
  const assembly = useStore((s) => !!s.assembly)
  const [closed, setClosed] = useState<Record<string, boolean>>({})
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
                  onClick={() => setClosed((c) => ({ ...c, [id]: !c[id] }))}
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
