// SPDX-License-Identifier: Apache-2.0
import { Bell, Cable, ChartLine, ListChecks, CircuitBoard, ClipboardCheck, ListOrdered, Network, TableProperties } from 'lucide-react'
import type { BuildingModelRibbonContext } from '../building-model-ribbon'
import { tradeTab } from '../ribbon/trade-tab'
import type { RibbonCommand, RibbonGroup, RibbonTab } from '../ribbon/types'

function open(ctx: BuildingModelRibbonContext, section: string, id: string, label: string, icon: RibbonCommand['icon'], description: string): RibbonCommand {
  const rail = ctx.plan?.openRail
  return {
    id, label, icon, description, keywords: ['building automation', 'BAS', 'DDC', 'HVAC controls', 'RTU', label],
    disabledReason: rail ? rail.blocked : 'Open a plan to review HVAC controls.',
    ...(rail ? { run: () => rail.open('automation-' + section) } : {}),
    testId: 'ribbon-' + id,
  }
}

export function automationCommand(ctx: BuildingModelRibbonContext) {
  return open(ctx, 'system', 'model-automation', 'HVAC controls', CircuitBoard, 'Open Building Automation for equipment, controls and commissioning')
}

export function automationTab(ctx: BuildingModelRibbonContext, select: RibbonGroup): RibbonTab {
  return tradeTab({
    id: 'mechanical.automation', label: 'Building Automation', select, create: [],
    connect: { id: 'bas-systems', label: 'Equipment', commands: [
      open(ctx, 'system', 'bas-system', 'Systems', Network, 'Review serving equipment, controller, sensor and airflow'),
      open(ctx, 'bacnet', 'bas-bacnet', 'BACnet', Cable, 'Map device and object instances, verify points and export CSV'),
      open(ctx, 'points', 'bas-points', 'Points & I/O', TableProperties, 'Assign controller terminals and download the point list'),
    ] },
    analyze: { id: 'bas-tests', label: 'Commissioning', commands: [
      open(ctx, 'commissioning', 'bas-commissioning', 'Field tests', ListChecks, 'Record commissioning observations and retests'),
      open(ctx, 'proof', 'bas-proof', 'Fan proof', ClipboardCheck, 'Check a simulated fan request against independent feedback'),
    ] },
    design: { id: 'bas-design', label: 'Controls design', commands: [
      open(ctx, 'sequence', 'bas-sequence', 'Sequence', ListOrdered, 'Review the operating schedule and sequence of operation'),
      open(ctx, 'alarms', 'bas-alarms', 'Alarms', Bell, 'Inspect priority, delay, reset and simulated alarm history'),
      open(ctx, 'trends', 'bas-trends', 'Trends', ChartLine, 'Review sample intervals, retention and offline point history'),
    ] },
  })
}
