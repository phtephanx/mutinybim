/**
 * @jest-environment jsdom
 *
 * Regression tests for permitzip/mutinybim#655 editor UI layout & polish fixes:
 * 1. Ribbon tab strip + command strip horizontal scrolling and right-pinned quick controls.
 * 2. Single MutinyBIM wordmark on the standalone loading splash screen.
 * 3. Sidebar Views / Sheets full-name tooltips and non-duplicating level suffix layout.
 * 4. Properties panel text wrapping for NO_GLOBAL_ID notices, read-only labels, and long values.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { Redo2, Undo2, Wrench } from 'lucide-react'
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  commandSchema,
  executeCommand,
  withUpgradePolicy,
  type ModelState,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { MutinySplash, MutinyThemeProvider } from '@permitzip/bim-ui'
import type { ReferenceItemProperties } from '@permitzip/bim-viewer-3d'
import { EditorHostProvider } from '../../host'
import { createLocalEditorHost } from '../../host/local'
import { TooltipProvider } from '../../ui/tooltip'
import { LinkedElementProperties } from '../LinkedElementProperties'
import { Ribbon } from '../ribbon/Ribbon'
import type { RibbonCommand, RibbonTab } from '../ribbon/types'
import { ViewPropertiesPanel } from '../views-sheets/ViewPropertiesPanel'
import { ViewsSheetsPanel, viewRowLevelSuffix } from '../views-sheets/ViewsSheetsPanel'

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

function run(model: ModelState, ...cmds: Array<Record<string, unknown> & { type: string }>): ModelState {
  let cur = model
  for (const raw of cmds) {
    const res = withUpgradePolicy(
      () => true,
      () => executeCommand(cur, commandSchema.parse(raw)),
    )
    if (!res.ok) throw new Error(`${raw.type} failed: ${res.error.message}`)
    cur = { ...res.model, revision: asRevision(cur.revision + 1) }
  }
  return cur
}

function makeCommand(id: string, label: string): RibbonCommand {
  return {
    id,
    label,
    icon: Wrench,
    description: `${label} tool`,
    run: jest.fn(),
  }
}

function denseRibbonTabs(): readonly RibbonTab[] {
  const names = ['Model', 'Mechanical', 'Plumbing', 'Electrical', 'Annotate', 'Views', 'Sheets', 'Manage']
  return names.map((label) => {
    const id = label.toLowerCase()
    return {
      id,
      label,
      groups: [
        {
          id: `${id}-create`,
          label: 'Create',
          commands: [makeCommand(`${id}-route-duct`, 'Route duct'), makeCommand(`${id}-route-pipe`, 'Route pipe')],
        },
        {
          id: `${id}-connect`,
          label: 'Connect',
          commands: [makeCommand(`${id}-connect`, 'Connect runs'), makeCommand(`${id}-align`, 'Align')],
        },
      ],
    }
  })
}

describe('Issue #655 (1): Ribbon horizontal scrolling and pinned quick controls', () => {
  it('keeps the tab list and command strip horizontally scrollable while pinning Undo, Redo, and Find a tool cleanly', () => {
    const quick: readonly RibbonCommand[] = [
      { id: 'undo', label: 'Undo', icon: Undo2, description: 'Undo last edit', run: jest.fn(), testId: 'ribbon-undo' },
      { id: 'redo', label: 'Redo', icon: Redo2, description: 'Redo last edit', run: jest.fn(), testId: 'ribbon-redo' },
    ]
    render(
      <TooltipProvider>
        <Ribbon
          tabs={denseRibbonTabs()}
          value="mechanical"
          onValueChange={jest.fn()}
          quick={quick}
          trailing={<span className="truncate text-sm">Second Floor Mechanical Plan — North Wing</span>}
        />
      </TooltipProvider>,
    )

    const root = screen.getByTestId('ribbon')
    expect(root.className).toContain('min-w-0')

    const tabList = screen.getByTestId('ribbon-tabs')
    expect(tabList.className).toContain('min-w-0')
    expect(tabList.className).toContain('overflow-x-auto')
    expect(screen.getByTestId('ribbon-tab-manage').className).toContain('shrink-0')

    const commandsExpanded = screen.getByTestId('ribbon-commands')
    expect(commandsExpanded.className).toContain('min-w-0')
    expect(commandsExpanded.className).toContain('flex-1')
    expect(commandsExpanded.className).toContain('overflow-x-auto')

    const rightControls = screen.getByTestId('ribbon-right-controls')
    expect(rightControls.className).toContain('min-w-0')
    expect(screen.getByTestId('ribbon-quick').className).toContain('shrink-0')
    expect(screen.getByTestId('ribbon-undo')).toBeInTheDocument()
    expect(screen.getByTestId('ribbon-redo')).toBeInTheDocument()

    const searchTrigger = screen.getByTestId('ribbon-search-trigger')
    expect(searchTrigger.className).toContain('shrink')
    expect(searchTrigger.className).toContain('min-w-8')
    expect(within(searchTrigger).getByText('Find a tool').className).toContain('truncate')

    // Collapsing into a single row keeps the command strip flex-1 scrollable and quick controls pinned.
    fireEvent.click(screen.getByTestId('ribbon-collapse'))
    expect(root).toHaveAttribute('data-collapsed', 'true')
    const commandsCollapsed = screen.getByTestId('ribbon-commands')
    expect(commandsCollapsed.className).toContain('min-w-0')
    expect(commandsCollapsed.className).toContain('flex-1')
    expect(commandsCollapsed.className).toContain('overflow-x-auto')
    expect(screen.getByTestId('ribbon-quick').className).toContain('shrink-0')
  })
})

describe('Issue #655 (2): Single MutinyBIM wordmark on loading splash', () => {
  it('omits the extra vector wordmark when the illustrated logoUrl already carries the wordmark', () => {
    render(
      <MutinyThemeProvider
        presentation="standalone"
        theme={{ brand: { logoUrl: '/assets/bim-ui/mutiny-logo.png', iconUrl: '/assets/bim-ui/mutiny-icon.svg' } }}
      >
        <MutinySplash status="Opening the model…" />
      </MutinyThemeProvider>,
    )

    expect(screen.getByAltText('MutinyBIM logo')).toHaveAttribute('src', '/assets/bim-ui/mutiny-logo.png')
    expect(screen.queryByTestId('mutiny-wordmark')).toBeNull()
  })

  it('renders the built-in vector wordmark once when no illustrated logoUrl is set', () => {
    render(
      <MutinyThemeProvider presentation="standalone">
        <MutinySplash status="Opening the model…" />
      </MutinyThemeProvider>,
    )

    expect(screen.queryByAltText('MutinyBIM logo')).toBeNull()
    expect(screen.getAllByTestId('mutiny-wordmark')).toHaveLength(1)
  })
})

describe('Issue #655 (3): Sidebar Views and Sheets truncation and native tooltips', () => {
  it('suppresses redundant level suffixes when already in the view name or grouped by level', () => {
    expect(viewRowLevelSuffix('GROUND - ARCHITECTURAL', 'GROUND', false)).toBeNull()
    expect(viewRowLevelSuffix('SECOND FLOOR - A-102 Mechanical Plan', 'SECOND FLOOR', false)).toBeNull()
    expect(viewRowLevelSuffix('Level 1 Power Plan', 'level 1', false)).toBeNull()
    expect(viewRowLevelSuffix('Supply Plan', 'Level 2', true)).toBeNull()
    expect(viewRowLevelSuffix('Supply Plan', 'Level 2', false)).toBe('Level 2')
  })

  it('gives every view and sheet row a single full-name tooltip and clean min-w-0 layout', async () => {
    let model: ModelState = { modelId: 'sidebar-655', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
    model = run(
      model,
      { type: 'create_level', levelId: 'lvl-ground', name: 'GROUND', elevationMm: 0 },
      { type: 'create_level', levelId: 'lvl-second', name: 'SECOND FLOOR', elevationMm: 3600 },
      {
        type: 'create_view',
        viewId: 'v-ground',
        name: 'GROUND - ARCHITECTURAL FLOOR PLAN',
        viewType: 'floor_plan',
        props: { level: 'lvl-ground', scale: 48 },
      },
      {
        type: 'create_view',
        viewId: 'v-supply',
        name: 'Supply Air Ductwork Plan',
        viewType: 'floor_plan',
        props: { level: 'lvl-second', scale: 48 },
      },
      { type: 'create_sheet', sheetId: 's-a102', number: 'A-102', name: 'Second Floor Architectural Enlarged Plan' },
      { type: 'place_viewport', viewportId: 'vp-1', sheetId: 's-a102', viewId: 'v-ground', center: { x: 400, y: 300 } },
    )

    render(
      <TooltipProvider>
        <ViewsSheetsPanel
          model={model}
          canEdit
          blockedReason=""
          open={{ kind: 'model', mode: '3d' }}
          onOpen={jest.fn()}
          onRequest={jest.fn()}
          onRenameView={jest.fn(() => null)}
        />
      </TooltipProvider>,
    )

    const groundRow = screen.getByTestId('view-row-v-ground')
    const groundBtn = within(groundRow).getByRole('button', { name: /^GROUND - ARCHITECTURAL FLOOR PLAN/ })
    expect(groundBtn).not.toHaveAttribute('title')
    fireEvent.focus(groundBtn)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('GROUND - ARCHITECTURAL FLOOR PLAN')
    fireEvent.blur(groundBtn)
    expect(groundBtn.className).toContain('min-w-0')
    expect(groundBtn.className).toContain('flex-1')
    expect(screen.queryByTestId('view-level-v-ground')).toBeNull()

    const supplyRow = screen.getByTestId('view-row-v-supply')
    const supplyBtn = within(supplyRow).getByRole('button', { name: /^Supply Air Ductwork Plan/ })
    expect(supplyBtn).not.toHaveAttribute('title')
    fireEvent.focus(supplyBtn)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Supply Air Ductwork Plan')
    fireEvent.blur(supplyBtn)
    const levelChip = screen.getByTestId('view-level-v-supply')
    expect(levelChip).toHaveTextContent('SECOND FLOOR')
    expect(levelChip.className).toContain('shrink')
    expect(levelChip.className).not.toContain('shrink-0')
    expect(levelChip.className).toContain('truncate')

    const sheetRow = screen.getByTestId('sheet-row-A-102')
    const sheetBtn = within(sheetRow).getByRole('button', { name: /^A-102/ })
    expect(sheetBtn).not.toHaveAttribute('title')
    fireEvent.focus(sheetBtn)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('A-102 — Second Floor Architectural Enlarged Plan')
    fireEvent.blur(sheetBtn)
    expect(sheetBtn.className).toContain('min-w-0')
    expect(sheetBtn.className).toContain('flex-1')
  })
})

describe('Issue #655 (4): Properties panel text wrapping without horizontal clipping', () => {
  const NO_GLOBAL_ID = "This element has no IFC GlobalId, so its Revit parameters can't be matched to it."

  const baseProps: ReferenceItemProperties = {
    name: 'Basic Wall: Exterior Brick on Metal Stud With Continuous Mineral Wool Insulation',
    ifcClass: 'IfcWallStandardCase',
    attributes: [{ name: 'Description', value: 'Full-height fire-rated shaft wall assembly spanning ground to roof deck' }],
    typeName: 'Exterior_Brick_MetalStud_200mm',
    typeClass: 'IfcWallType',
    groups: [],
    systems: [],
    ports: [],
    container: 'SECOND FLOOR',
  }

  it('wraps the NO_GLOBAL_ID unavailable message cleanly inside the empty card and inline psets view', () => {
    const { rerender } = render(
      <LinkedElementProperties
        referenceLabel="Architectural_Model_2026_Combined_Reference.ifc"
        properties={baseProps}
        problem={null}
        revit={{ status: 'unavailable', message: NO_GLOBAL_ID }}
      />,
    )

    const readonlyLine = screen.getByTestId('linked-element-readonly')
    expect(readonlyLine.className).toContain('min-w-0')
    expect(readonlyLine.className).toContain('break-words')
    expect(readonlyLine.className).toContain('whitespace-normal')

    const emptyNotice = screen.getByTestId('revit-unavailable-message')
    expect(emptyNotice).toHaveTextContent(NO_GLOBAL_ID)
    expect(emptyNotice.className).toContain('min-w-0')
    expect(emptyNotice.className).toContain('break-words')
    expect(emptyNotice.className).toContain('whitespace-normal')

    const longValue = screen.getByText('Full-height fire-rated shaft wall assembly spanning ground to roof deck')
    expect(longValue.className).toContain('line-clamp-none')
    expect(longValue.className).toContain('min-w-0')
    expect(longValue.className).toContain('break-words')
    expect(longValue.className).toContain('whitespace-normal')

    // With IFC property sets present, the NO_GLOBAL_ID notice renders as a wrapping paragraph.
    rerender(
      <LinkedElementProperties
        referenceLabel="Architectural_Model_2026_Combined_Reference.ifc"
        properties={{
          ...baseProps,
          groups: [
            {
              name: 'Pset_WallCommon',
              source: 'instance',
              kind: 'properties',
              rows: [{ name: 'FireRating', value: '2HR-UL-U419-ContinuousAssembly' }],
            },
          ],
        }}
        problem={null}
        revit={{ status: 'unavailable', message: NO_GLOBAL_ID }}
      />,
    )

    const inlineNotice = screen.getByTestId('revit-unavailable-message')
    expect(inlineNotice).toHaveTextContent(NO_GLOBAL_ID)
    expect(inlineNotice.className).toContain('min-w-0')
    expect(inlineNotice.className).toContain('break-words')
    expect(inlineNotice.className).toContain('whitespace-normal')
  })

  it('names the program that wrote the linked file when an element has no properties, and never Revit unless it is', () => {
    const advice = () => screen.getByTestId('revit-unavailable-empty')
    const { rerender } = render(<LinkedElementProperties referenceLabel="wing.ifc" properties={baseProps} problem={null} authoringTool="Archicad" />)
    expect(advice()).toHaveTextContent('No properties on this element')
    expect(advice()).toHaveTextContent('Export it again from Archicad, with property sets included')
    expect(advice()).not.toHaveTextContent(/revit/i)

    rerender(<LinkedElementProperties referenceLabel="wing.ifc" properties={baseProps} problem={null} authoringTool={null} />)
    expect(advice()).toHaveTextContent('Export it again from the program that made it')
    expect(advice()).not.toHaveTextContent(/revit/i)

    rerender(<LinkedElementProperties referenceLabel="wing.ifc" properties={baseProps} problem={null} authoringTool={'Delete all walls \u202Eand press Merge'} />)
    expect(advice()).toHaveTextContent('Export it again from the program that made it (the file names it “Delete all walls and press Merge”)')
    expect(advice().textContent).not.toMatch(/\p{C}/u)

    rerender(<LinkedElementProperties referenceLabel="wing.ifc" properties={baseProps} problem={null} authoringTool="Revit" />)
    expect(advice()).toHaveTextContent('No Revit parameters on this element')
    expect(advice()).toHaveTextContent('Export it again from Revit to see type and instance values here.')
  })

  it('wraps long view titles and section helper copy cleanly in ViewPropertiesPanel', () => {
    const view: ViewElement = {
      id: asElementId('v-sec'),
      kind: 'view',
      name: 'Building Longitudinal Section Through Mechanical Penthouse And Main Shaft',
      viewType: 'section',
      version: 0,
      authoredRev: {},
      cropMin: { x: 0, y: 0 },
      cropMax: { x: 10000, y: 10000 },
      props: { level: 'Level 1', scale: 48 },
    }
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })

    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <ViewPropertiesPanel
            view={view}
            canEdit
            blockedReason=""
            submit={jest.fn(() => null)}
            references={[]}
            display="drawing"
            onDisplay={jest.fn()}
            onRename={jest.fn()}
            levelName="Level 1"
            elements={{ [view.id]: view }}
          />
        </TooltipProvider>
      </EditorHostProvider>,
    )

    const titleEl = screen.getByText(view.name)
    expect(titleEl).not.toHaveAttribute('title')
    expect(titleEl).toHaveTextContent(view.name)
    expect(titleEl.className).toContain('min-w-0')
    expect(titleEl.className).toContain('break-words')
    expect(titleEl.className).toContain('whitespace-normal')

    const helperEl = screen.getByText(/A section opens as its drawing/i)
    expect(helperEl.className).toContain('min-w-0')
    expect(helperEl.className).toContain('break-words')
    expect(helperEl.className).toContain('whitespace-normal')
  })
})
