/** Commands of the section view and the model break view. */
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import { cutsAnything, removeSection, shownSection } from '../viewport/section-state'
import type { Definition } from './commands'

type State = ReturnType<typeof useStore.getState>

const model = (s: State) =>
  s.drawing
    ? 'Open a part or assembly to use this'
    : s.panel
      ? 'Finish or cancel the current panel'
      : s.sketch
        ? 'Exit the sketch first'
        : !s.scene?.bodies.length && !s.scene?.meshes?.length && !s.asmScene?.instances.length
          ? 'There is nothing to cut yet'
          : undefined

export const sectionCommands = {
  section: {
    label: 'Section View',
    icon: 'section',
    view: true,
    run: (s) => s.openPanel({ type: 'model_section' }),
    active: (s) => s.panel?.type === 'model_section' || cutsAnything(shownSection()),
    unavailable: model,
  },
  removeSection: {
    label: 'Remove Section',
    icon: 'section',
    view: true,
    run: () => removeSection(),
    unavailable: (s) =>
      model(s) ?? (cutsAnything(shownSection()) ? undefined : 'The model is not cut'),
  },
  modelBreak: {
    label: 'Model Break View',
    icon: 'sectionView',
    view: true,
    run: (s) => s.openPanel({ type: 'model_break' }),
    active: (s) => s.panel?.type === 'model_break' || !!documentDisplay(s)?.model_break,
    unavailable: model,
  },
  removeBreak: {
    label: 'Remove Break',
    icon: 'sectionView',
    view: true,
    run: (s) => s.editDisplay('display.model_break.set', { model_break: null }),
    unavailable: (s) =>
      model(s) ?? (documentDisplay(s)?.model_break ? undefined : 'The model is not broken'),
  },
} satisfies Record<string, Definition>
