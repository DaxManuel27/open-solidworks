/** Commands for saved orientations, cameras, snapshots and walk-throughs. */
import type { PanelType, useStore } from '../store'
import { toggleOrientationDialog, useOrientationDialog } from '../views/Orientation'
import type { Definition } from './commands'
import type { IconId } from './icons'

type State = ReturnType<typeof useStore.getState>

const panel = (type: PanelType, label: string, icon: IconId): Definition => ({
  label,
  icon,
  run: (s) => s.openPanel({ type }),
  unavailable: (s: State) =>
    s.drawing
      ? 'Open a part or assembly to use this'
      : s.panel
        ? 'Finish or cancel the current panel'
        : s.sketch
          ? 'Exit the sketch first'
          : undefined,
})

export const viewToolCommands = {
  orientationDialog: {
    label: 'Orientation Dialog',
    icon: 'orientation',
    view: true,
    run: toggleOrientationDialog,
    active: () => useOrientationDialog.getState().open,
    unavailable: (s) => (s.drawing ? 'Open a part or assembly to use this' : undefined),
  },
  cameras: panel('cameras', 'Cameras', 'camera'),
  snapshots: panel('snapshots', 'Snapshots', 'snapshot'),
  walkThrough: panel('walk_through', 'Walk-through', 'walk'),
} satisfies Record<string, Definition>
