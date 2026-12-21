import { ADDON_UI } from '@permitzip/bim-pack-structural/ui'
import { contributionsFrom, tabsFrom } from '../contributions/screens'

/** Structural's first-party ribbon tab and its load-criteria project settings workflow. */
export const SCREENS = contributionsFrom(ADDON_UI, {
  tabs: tabsFrom(ADDON_UI, () => import('./structural-tab')),
  components: { [ADDON_UI.slots[0].id]: () => import('./workflow-host').then((m) => m.WorkflowHost) },
})
