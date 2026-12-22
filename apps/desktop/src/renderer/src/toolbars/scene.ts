/** Commands for the scene, lights, and the realistic and cartoon displays. */
import type { PanelType } from '../store'
import { documentDisplay } from '../viewport/display-state'
import type { Definition } from './commands'
import { noModel } from './display'

const panel = (type: PanelType, label: string): Definition => ({
  label,
  icon: 'scene',
  view: true,
  run: (s) => s.openPanel({ type }),
  unavailable: noModel,
})

const mode = (name: 'realistic' | 'cartoon', label: string): Definition => ({
  label,
  icon: 'styleShaded',
  view: true,
  run: (s) => s.editDisplay('display.options.set', { [name]: !documentDisplay(s)?.[name] }),
  active: (s) => !!documentDisplay(s)?.[name],
  unavailable: noModel,
})

export const sceneCommands = {
  scene: panel('scene', 'Scene'),
  lights: panel('lights', 'Lights'),
  realistic: mode('realistic', 'Realistic Display'),
  cartoon: mode('cartoon', 'Cartoon Display'),
} satisfies Record<string, Definition>
