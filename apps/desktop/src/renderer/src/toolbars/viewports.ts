/** Commands of the Viewports menu. */
import type { ViewportLayout } from '../../../shared/tools.gen'
import type { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import type { Definition } from './commands'
import type { IconId } from './icons'

type State = ReturnType<typeof useStore.getState>

const viewports = (s: State) => documentDisplay(s)?.viewports ?? { layout: 'single', linked: true }
const noModel = (s: State) => (s.drawing ? 'Open a part or assembly to use this' : undefined)

const layout = (name: ViewportLayout, label: string, icon: IconId): Definition => ({
  label,
  icon,
  view: true,
  run: (s) =>
    s.editDisplay('display.options.set', { viewports: { ...viewports(s), layout: name } }),
  active: (s) => viewports(s).layout === name,
  unavailable: noModel,
})

export const viewportCommands = {
  viewportSingle: layout('single', 'Single View', 'viewportSingle'),
  viewportTwoHorizontal: layout(
    'two_horizontal',
    'Two Views, Side by Side',
    'viewportTwoHorizontal',
  ),
  viewportTwoVertical: layout('two_vertical', 'Two Views, Stacked', 'viewportTwoVertical'),
  viewportFour: layout('four', 'Four Views', 'viewportFour'),
  viewportLinked: {
    label: 'Link Views',
    icon: 'viewportFour',
    view: true,
    run: (s) => {
      const now = viewports(s)
      return s.editDisplay('display.options.set', { viewports: { ...now, linked: !now.linked } })
    },
    active: (s) => viewports(s).linked,
    unavailable: (s) =>
      noModel(s) ?? (viewports(s).layout !== 'four' ? 'Requires the four-view layout' : undefined),
  },
} satisfies Record<string, Definition>
