/** Commands for pictures and video of the model, and the sun on it. */
import type { useStore } from '../store'
import { stopRecording, useRecording } from '../render/recorder'
import type { Definition } from './commands'
import type { CommandGroup } from './layout'

type State = ReturnType<typeof useStore.getState>

const idle = (s: State) =>
  s.drawing
    ? 'Open a part or assembly to use this'
    : s.panel
      ? 'Finish or cancel the current panel'
      : s.sketch
        ? 'Exit the sketch first'
        : undefined
const model = (s: State) =>
  idle(s) ??
  ((s.assembly ? s.assembly.components.length : s.scene?.body || s.scene?.meshes?.length)
    ? undefined
    : s.assembly
      ? 'Insert components first'
      : 'Requires a body')

export const renderCommands = {
  render: {
    label: 'Render',
    icon: 'render',
    run: (s) => s.openPanel({ type: 'render' }),
    unavailable: model,
  },
  recordVideo: {
    label: 'Record Video',
    icon: 'recordVideo',
    run: (s) =>
      useRecording.getState().seconds === null
        ? s.openPanel({ type: 'record_video' })
        : stopRecording(),
    active: () => useRecording.getState().seconds !== null,
    unavailable: (s) => (useRecording.getState().seconds !== null ? undefined : idle(s)),
  },
  solarAccess: {
    label: 'Solar Access',
    icon: 'solarAccess',
    run: (s) => s.openPanel({ type: 'solar_access' }),
    unavailable: model,
  },
} satisfies Record<string, Definition>

export const renderGroup: CommandGroup = {
  label: 'Render',
  columns: [
    [{ command: 'render', variant: 'large' }],
    [{ command: 'recordVideo' }, { command: 'solarAccess' }],
  ],
}
