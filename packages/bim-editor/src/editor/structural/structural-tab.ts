import { Settings2, SquareStack } from 'lucide-react'
import type { RibbonGroup, RibbonTab } from '../ribbon/types'
import { tradeTab } from '../ribbon/trade-tab'

export interface StructuralAction {
  readonly run: () => void
  readonly blocked: string | null
}

export interface StructuralRibbon {
  readonly loadCriteria: StructuralAction
  readonly padFooting: StructuralAction
}

function structuralTab(r: StructuralRibbon, select: RibbonGroup): RibbonTab {
  return tradeTab({
    id: 'structural',
    label: 'Structural',
    select,
    create: [],
    design: {
      id: 'structural-project-settings',
      label: 'Project settings',
      commands: [{
        id: 'structural.load-criteria',
        label: 'Load criteria…',
        icon: Settings2,
        description: 'Record project gravity criteria by level; saving never assigns loads or starts analysis, while an explicit script may use one selected criterion in a supported calculation',
        disabledReason: r.loadCriteria.blocked,
        run: r.loadCriteria.run,
        keywords: ['structural', 'project', 'settings', 'load', 'dead', 'live', 'snow', 'equipment', 'floor', 'roof'],
        testId: 'ribbon-structural-load-criteria',
      }, {
        id: 'structural.pad-footing',
        label: 'Design pad footing…',
        icon: SquareStack,
        description: 'Design or check the selected column’s isolated pad footing, base plate and four anchor rods (ACI 318-19, AISC 360-22, Design Guide 1; Tekla Structural Designer 2026 US method) and apply it after you confirm',
        disabledReason: r.padFooting.blocked,
        run: r.padFooting.run,
        keywords: ['structural', 'footing', 'pad', 'spread', 'base plate', 'anchor', 'rod', 'foundation', 'design', 'check'],
        testId: 'ribbon-structural-pad-footing',
      }],
    },
  })
}

const noop = () => undefined
export const TABS = { structural: structuralTab }
export const waitingRibbon = (reason: string): StructuralRibbon => ({ loadCriteria: { run: noop, blocked: reason }, padFooting: { run: noop, blocked: reason } })
