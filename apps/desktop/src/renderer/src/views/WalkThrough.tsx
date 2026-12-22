/** Walk-through: start walking, and the recorded walks. */
import { useState } from 'react'
import { useStore } from '../store'
import { Choice, PanelShell, Section } from '../panels/fields'
import { formatLength } from '../units'
import { cameraPose } from '../viewport/camera-view'
import { walkLength } from '../viewport/pose-math'
import { playWalk, startWalk, stopWalk, toggleRecording, useWalk } from '../viewport/walk'
import { RowButton, SavedRow, edit, useDisplayList } from './common'

const seconds = (t: number) => `${t.toFixed(1)} s`

/** The controls and list alone, for any panel or tab to show. */
export function WalkList() {
  const walks = useDisplayList('walks')
  const cameras = useDisplayList('cameras')
  const [from, setFrom] = useState(0)
  const { mode, name } = useWalk()
  // The camera may have been deleted since.
  const camera = cameras.find((c) => c.id === from)
  return (
    <>
      <Section title="Walk">
        <Choice
          label="Start from"
          value={camera?.id ?? 0}
          options={[
            { value: 0, label: 'Current view' },
            ...cameras.map((c) => ({ value: c.id, label: c.name })),
          ]}
          onChange={setFrom}
        />
        {mode === 'walking' ? (
          <button onClick={stopWalk}>Stop Walking</button>
        ) : (
          <button onClick={() => startWalk(camera && cameraPose(camera))}>Start Walking</button>
        )}
        <p className="hint">
          W A S D or the arrow keys walk and turn, Q and E go down and up, dragging looks around.
          Shift is faster, the wheel sets the speed, R records and Esc stops.
        </p>
      </Section>
      <Section title="Recorded walks">
        <ul className="saved-list" aria-label="Recorded walks">
          {walks.map((w) => {
            const playing = mode === 'playing' && name === w.name
            const toggle = () => (playing ? stopWalk() : playWalk(w.name, w.keys))
            return (
              <SavedRow
                key={w.name}
                name={w.name}
                title={`Play, ${seconds(walkLength(w.keys))}`}
                active={playing}
                onUse={toggle}
                onRename={(new_name) =>
                  void edit('display.walk.update', { name: w.name, new_name })
                }
              >
                <RowButton label={playing ? `Stop ${w.name}` : `Play ${w.name}`} onClick={toggle}>
                  {playing ? '■' : '▶'}
                </RowButton>
                <RowButton
                  label={`Delete ${w.name}`}
                  onClick={() => {
                    if (playing) stopWalk()
                    void edit('display.walk.delete', { names: [w.name] })
                  }}
                >
                  ×
                </RowButton>
              </SavedRow>
            )
          })}
        </ul>
        {!walks.length && <p className="hint">Press R or Record while walking to record one.</p>}
      </Section>
    </>
  )
}

export function WalkThroughPanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Walk-through" onCancel={() => (stopWalk(), void close())}>
      <WalkList />
    </PanelShell>
  )
}

/** What the walk is doing, over the viewport. */
export function WalkBar() {
  const { mode, name, recording, time, length, speed } = useWalk()
  const units = useStore((s) => s.snapshot?.units)
  if (!mode || !units) return null
  return (
    <div className="view-badge" role="status" aria-label="Walk-through">
      {mode === 'playing' ? (
        <>
          <span>{name}</span>
          <progress value={time} max={length} />
          <span>
            {time.toFixed(1)} / {seconds(length)}
          </span>
        </>
      ) : (
        <>
          <span>Walking, {formatLength(speed, units)}/s</span>
          <button
            className={recording ? 'recording' : ''}
            aria-label={recording ? 'Stop Recording' : 'Record'}
            title="R"
            onClick={toggleRecording}
          >
            {recording ? `■ Stop Recording, ${seconds(time)}` : '● Record'}
          </button>
        </>
      )}
      <button onClick={stopWalk} title="Esc">
        Stop
      </button>
    </div>
  )
}
