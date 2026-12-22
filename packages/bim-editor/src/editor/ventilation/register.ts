import { createElement } from 'react'
import CircuitBoard from 'lucide-react/icons/circuit-board'
import Fan from 'lucide-react/icons/fan'
import Flame from 'lucide-react/icons/flame'
import TableProperties from 'lucide-react/icons/table-properties'
import Thermometer from 'lucide-react/icons/thermometer'
import Wind from 'lucide-react/icons/wind'
import { ADDON_UI } from '@permitzip/bim-pack-mechanical/ui'
import type { BuildingModelRibbonContext } from '../building-model-ribbon'
import { contributionsFrom, tabsFrom } from '../contributions/screens'
import type { PartSectionProps, RailSectionProps, RouteSectionProps, RunSectionProps, SpaceLoadsSectionProps } from '../contributions/types'

const RAIL_ID = ADDON_UI.slots[0].id
const THERMAL_LOADS_RAIL_ID = 'thermal-loads-panel'
const KITCHEN_HEAT_RAIL_ID = 'kitchen-heat-panel'

function automationRail(initial: 'system' | 'points' | 'sequence' | 'proof' | 'bacnet' | 'alarms' | 'trends' | 'commissioning') {
  return () => import('./AutomationPanel').then(({ AutomationPanel }) =>
    function RailSection(props: RailSectionProps) {
      return createElement(AutomationPanel, { ...props, initial })
    })
}

/** This add-on's loader map: each id in its `ADDON_UI` and the screen code behind it (here and in `../balance`). */
export const SCREENS = contributionsFrom(ADDON_UI, {
  tabs: {
    ...tabsFrom(ADDON_UI, () => import('./mechanical-tab')),
    'mechanical.automation': () => import('./automation-tab').then(m => ({ build: m.automationTab })),
  },
  commands: {
    'sheet-ventilation-table': () =>
      Promise.all([import('./ribbon'), import('../balance/ribbon')]).then(([v, b]) => ({
        command: (ctx: BuildingModelRibbonContext) => {
          const place = ctx.sheet?.placeTable
          return v.ventilationTableCommand(place ? () => place((sheet, submit, levelId) => b.placeTableBlock(sheet, v.ventilationTableBlock(levelId ? { kind: 'level', levelId } : { kind: 'model' }), submit)) : undefined, ctx.editBlocked)
        },
      })),
    'model-automation': () => import('./automation-tab').then(m => ({ command: m.automationCommand })),
    'model-ventilation': () =>
      import('./ribbon').then((m) => ({
        command: (ctx: BuildingModelRibbonContext) => {
          const rail = ctx.plan?.openRail
          return m.ventilationPanelCommand('model', rail ? () => rail.open(RAIL_ID) : null, rail ? rail.blocked : null)
        },
      })),
    'sheet-pressurization-table': () =>
      import('../balance/ribbon').then((b) => ({
        command: (ctx: BuildingModelRibbonContext) => {
          const place = ctx.sheet?.placeTable
          return b.pressurizationTableCommand(place ? () => place((sheet, submit) => b.placeTableBlock(sheet, b.pressurizationTableBlock({ kind: 'model' }), submit)) : undefined, ctx.editBlocked)
        },
      })),
    'model-thermal-loads': () =>
      import('./ribbon').then((m) => ({
        command: (ctx: BuildingModelRibbonContext) => {
          const rail = ctx.plan?.openRail
          return m.thermalLoadsPanelCommand(rail ? () => rail.open(THERMAL_LOADS_RAIL_ID) : null, rail ? rail.blocked : null)
        },
      })),
    'model-kitchen-heat': () =>
      import('./ribbon').then((m) => ({
        command: (ctx: BuildingModelRibbonContext) => {
          const rail = ctx.plan?.openRail
          return m.kitchenHeatPanelCommand(rail ? () => rail.open(KITCHEN_HEAT_RAIL_ID) : null, rail ? rail.blocked : null)
        },
      })),
  },
  icons: { CircuitBoard, Fan, Flame, TableProperties, Thermometer, Wind },
  components: {
    'automation-system': automationRail('system'),
    'automation-points': automationRail('points'),
    'automation-sequence': automationRail('sequence'),
    'automation-proof': automationRail('proof'),
    'automation-bacnet': automationRail('bacnet'),
    'automation-alarms': automationRail('alarms'),
    'automation-trends': automationRail('trends'),
    'automation-commissioning': automationRail('commissioning'),
    [RAIL_ID]: () =>
      import('./VentilationPanel').then((m) => {
        function RailSection(props: RailSectionProps) {
          return createElement(m.VentilationPanel, { ...props, adoption: null })
        }
        return RailSection
      }),
    'run-transition-shape': () =>
      import('./RunTransitionShape').then((m) => {
        function TransitionShapeSection({ element, canEdit, onCommand }: RunSectionProps) {
          return element.kind === 'run_fitting' ? createElement(m.RunTransitionShape, { key: `shape:${element.id}:${element.version}`, fitting: element, canEdit, onCommand }) : null
        }
        return TransitionShapeSection
      }),
    'run-design': () =>
      import('./RunDuctDesign').then((m) => {
        function DesignSection({ element, model, canEdit, onCommand, onResize }: RunSectionProps) {
          return createElement(m.RunDuctDesign, { element, model, canEdit, onCommand, onResize })
        }
        return DesignSection
      }),
    'run-pressure': () =>
      import('./RunPressure').then((m) => {
        function PressureSection({ element, model, canEdit, actorName, onCommand }: RunSectionProps) {
          return createElement(m.RunPressure, { element, model, canEdit, actorName, onCommand })
        }
        return PressureSection
      }),
    'part-air-side': () =>
      import('./PartAirSideFields').then((m) => {
        function AirSideSection(props: PartSectionProps) {
          return createElement(m.PartAirSideFields, props)
        }
        return AirSideSection
      }),
    'part-control-points': () =>
      import('./ControlPointsFields').then((m) => {
        function ControlPointsSection({ model, part, type, canEdit, onCommand }: PartSectionProps) {
          return model ? createElement(m.ControlPointsFields, { key: part.id, model, part, type, canEdit, onCommand }) : null
        }
        return ControlPointsSection
      }),
    'control-point': () => import('./ControlPointsFields').then((m) => m.ControlPointSection),
    [THERMAL_LOADS_RAIL_ID]: () =>
      import('./ThermalLoadsPanel').then((m) => {
        function ThermalLoadsSection(props: RailSectionProps) {
          return createElement(m.ThermalLoadsPanel, {
            ...props,
            canEdit: props.canEdit ?? false,
            onCommand: props.onCommand,
            onSelectElement: props.onSelectSpace,
            onOpenView: props.onOpenView,
          })
        }
        return ThermalLoadsSection
      }),
    [KITCHEN_HEAT_RAIL_ID]: () =>
      import('./KitchenHeatPanel').then((m) => {
        function KitchenHeatSection(props: RailSectionProps) {
          return createElement(m.KitchenHeatPanel, props)
        }
        return KitchenHeatSection
      }),
    'space-kitchen-heat': () =>
      import('./KitchenHeatLine').then((m) => {
        function SpaceKitchenHeatSection(props: SpaceLoadsSectionProps) {
          return createElement(m.KitchenHeatLine, props)
        }
        return SpaceKitchenHeatSection
      }),
    'mechanical-workflow': () => import('./workflow-host').then((m) => m.WorkflowHost),
    'route-design': () =>
      import('./RouteDuctDesignFields').then((m) => {
        function RouteDesignSection(props: RouteSectionProps) {
          return props.choices.kind === 'duct' ? createElement(m.RouteDuctDesignFields, props) : null
        }
        return RouteDesignSection
      }),
  },
})
