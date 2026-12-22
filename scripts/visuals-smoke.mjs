// Phase 7 desktop smoke: how the model is viewed. Each scenario lives in
// scripts/visuals; OPENFORGE_SMOKE_VISUALS picks some of them by name.
import { appearances, componentLooks, textureMapping } from './visuals/appearances.mjs'
import { displayTab, displayTabAssembly } from './visuals/display-tab.mjs'
import { appearanceExport } from './visuals/export.mjs'
import { materialLifetime } from './visuals/lifetime.mjs'
import { lighting } from './visuals/lighting.mjs'
import { navigation } from './visuals/navigation.mjs'
import { paneScenes, viewSections } from './visuals/pane-scenes.mjs'
import { paneSections, paneViews } from './visuals/pane-tools.mjs'
import { assemblySection, modelBreak, sectionView } from './visuals/section.mjs'
import { recordVideo, renderWindow, solarAccess } from './visuals/render.mjs'
import { renderDetails } from './visuals/render-details.mjs'
import { scenes } from './visuals/scenes.mjs'
import { coveredLines, displayStyles } from './visuals/styles.mjs'
import { viewports } from './visuals/viewports.mjs'
import { viewTools } from './visuals/view-tools.mjs'

const SCENARIOS = {
  navigation,
  viewTools,
  displayStyles,
  coveredLines,
  appearanceExport,
  textureMapping,
  appearances,
  componentLooks,
  viewports,
  scenes,
  lighting,
  materialLifetime,
  displayTab,
  displayTabAssembly,
  sectionView,
  modelBreak,
  assemblySection,
  paneSections,
  paneViews,
  paneScenes,
  viewSections,
  renderWindow,
  renderDetails,
  recordVideo,
  solarAccess,
}

export async function visualsSmoke(context) {
  const { js } = context
  const only = process.env.OPENFORGE_SMOKE_VISUALS?.split(',')
  for (const name of only ?? []) if (!SCENARIOS[name]) throw new Error(`no scenario ${name}`)
  await js(`window.__visualsConfirm = window.confirm; window.confirm = () => true; void 0`)
  try {
    for (const [name, run] of Object.entries(SCENARIOS)) {
      if (!only || only.includes(name)) await run(context)
    }
  } finally {
    await js(`window.confirm = window.__visualsConfirm; void 0`)
  }
}
