import { Settings2 } from 'lucide-react'
import type { RibbonGroup, RibbonTab } from '../ribbon/types'
import { tradeTab } from '../ribbon/trade-tab'

export interface StructuralAction {
  readonly run: () => void
  readonly blocked: string | null
}

export interface StructuralRibbon {
  readonly loadCriteria: StructuralAction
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
      }],
    },
  })
}

const noop = () => undefined
export const TABS = { structural: structuralTab }
export const waitingRibbon = (reason: string): StructuralRibbon => ({ loadCriteria: { run: noop, blocked: reason } })
