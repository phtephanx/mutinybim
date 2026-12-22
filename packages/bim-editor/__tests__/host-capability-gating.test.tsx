import '@testing-library/jest-dom'
import { randomUUID } from 'node:crypto'
import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import type { EditorDrawingSetsPort } from '@permitzip/bim-editor-host'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { DEFAULT_SNAP_GRID_MM } from '../src/editor/snap-grid'
import { buildingModelRibbon, type BuildingModelRibbonContext } from '../src/editor/building-model-ribbon'
import type { RibbonCommand, RibbonTab } from '../src/editor/ribbon/types'
import { drawingSetsUnavailableReason, ifcExportUnavailableReason } from '../src/editor/host-capability-reasons'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'
import { CodesOfRecordDialog, tellSignersAfterCodeSaved } from '../src/editor/code-change/CodesOfRecordDialog'

/**
 * #798, #799, #801: a host that doesn't serve Export IFC or Print set shows those commands disabled with the
 * reason before anyone presses them, and saving a code of record where the host keeps no approvals shows the
 * save and that nobody was notified, never a red "not available here".
 */

const AUTHORITY = 'ws://127.0.0.1:3095/sync'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function emptyModel(): ModelState {
  return { modelId: 'capability-gating', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
}

function stubDrawingSets(): EditorDrawingSetsPort {
  const answer = async () => new Response('{}', { status: 200 })
  return { status: answer, print: answer, issue: answer }
}

function ribbonCtx(overrides: Partial<BuildingModelRibbonContext> = {}): BuildingModelRibbonContext {
  return {
    tool: 'select',
    chooseTool: jest.fn(),
    canEdit: true,
    editBlocked: null,
    modelToolsOff: false,
    sheetLabel: null,
    openView: null,
    openSheet: null,
    planOpen: false,
    drawingOpen: null,
    drawingTool: 'select',
    drawingTools: ['select', 'text', 'line', 'tag', 'dimension'],
    setDrawingTool: jest.fn(),
    lastDetailShape: 'line',
    openModel: jest.fn(),
    viewDisplay: 'model',
    setViewDisplay: jest.fn(),
    request: jest.fn(),
    sectionDrawing: false,
    toggleSection: jest.fn(),
    routeAs: jest.fn(),
    route: {
      kind: 'duct',
      axisLock: 'auto',
      setAxisLock: jest.fn(),
      riseStyle: 'vertical',
      setRiseStyle: jest.fn(),
      offsetArmed: false,
      toggleOffset: jest.fn(),
      inheritArmed: false,
      toggleInherit: jest.fn(),
      chooseElbow: jest.fn(),
      chooseTakeoff: jest.fn(),
      finishBlocked: null,
      finish: jest.fn(),
      stop: jest.fn(),
    },
    boxFilter: { duct: true, pipe: true, parts: true },
    setBoxFilter: jest.fn(),
    boxSelect: jest.fn(),
    parts: { newPart: jest.fn(), newBlocked: null, editPart: jest.fn(), editBlocked: null, inPlace: jest.fn(), inPlaceBlocked: null, inPlaceActive: false },
    selection: null,
    clearSelection: jest.fn(),
    deleteSelected: jest.fn(),
    resizeSelected: jest.fn(),
    splitSelected: jest.fn(),
    chooseFittingType: jest.fn(),
    reducerShape: jest.fn(),
    focusRunInsulation: jest.fn(),
    showPressure: jest.fn(),
    editType: jest.fn(),
    createSimilar: jest.fn(),
    addElbowOnRun: jest.fn(),
    snapGrid: { mm: DEFAULT_SNAP_GRID_MM, set: jest.fn() },
    viewGraphics: null,
    live3dOpen: true,
    projection: 'perspective',
    toggleProjection: jest.fn(),
    crop3d: { active: true, on: false, shown: false, toggleOn: jest.fn(), toggleShown: jest.fn(), toSelection: jest.fn(), newView: jest.fn(), reset: jest.fn(), selectionBlocked: null },
    workingAngle: { active: false, label: '', startPick: jest.fn(), clear: jest.fn(), alignCrop: jest.fn(), alignCropBlocked: null },
    sectionBoxOn: false,
    toggleSectionBox: jest.fn(),
    fitAll: jest.fn(),
    schedule: { openEquipmentList: jest.fn(), loadSchedules: [], openBuiltinList: jest.fn() },
    manage: { openProjectInfo: jest.fn(), openModelSettings: jest.fn(), openAddons: jest.fn(), openCodes: jest.fn(), openConnectAgent: jest.fn(), openParameters: jest.fn() },
    organization: { openTagStyles: jest.fn(), openFilters: jest.fn(), openPhases: jest.fn(), openGroups: jest.fn(), openTextStyles: jest.fn(), openKeynotes: jest.fn(), openLineStyles: jest.fn(), openTemplates: jest.fn(), openProjectParams: jest.fn() },
    coordinates: { openDialog: jest.fn(), toggleOrigin: jest.fn(), originShown: false, pickNorth: jest.fn(), pickingNorth: false },
    hasSheets: true,
    ...overrides,
  } as BuildingModelRibbonContext
}

function findCommand(tabs: readonly RibbonTab[], id: string): RibbonCommand {
  const walk = (commands: readonly RibbonCommand[]): RibbonCommand | null => {
    for (const c of commands) {
      if (c.id === id) return c
      const child = c.children ? walk(c.children) : null
      if (child) return child
    }
    return null
  }
  for (const tab of tabs) {
    for (const group of tab.groups) {
      const hit = walk(group.commands)
      if (hit) return hit
    }
  }
  throw new Error(`No ribbon command ${id}`)
}

beforeAll(() => {
  if (globalThis.crypto && !globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: randomUUID, configurable: true })
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.scrollIntoView = () => undefined
})

describe('host capability gating (#798, #799)', () => {
  it('the standalone host without IFC export or set printing gives a reason for each; a host that serves them gives none', () => {
    const bare = createLocalEditorHost({ authorityUrl: AUTHORITY })
    expect(bare.data.ifcExport).toBeUndefined()
    expect(bare.data.drawingSets).toBeUndefined()
    expect(ifcExportUnavailableReason(bare.data, bare.capabilities)).toMatch(/^Export IFC: not available here, because this computer/)
    expect(ifcExportUnavailableReason(bare.data, bare.capabilities)).toContain('documents.exportModel')
    expect(drawingSetsUnavailableReason(bare.data, bare.capabilities)).toMatch(/^Printing and issuing sets: not available here, because this computer/)

    // Connecting an AI doesn't enable a missing print or export service.
    expect(bare.capabilities?.connectHint).toBeNull()
    expect(ifcExportUnavailableReason(bare.data, bare.capabilities)).not.toMatch(/Connect it in|open this model/i)
    expect(drawingSetsUnavailableReason(bare.data, bare.capabilities)).toBe("Printing and issuing sets: not available here, because this computer doesn't provide it.")
    const hinted = createLocalEditorHost({ authorityUrl: AUTHORITY, connectHint: 'Settings › Integrations' })
    expect(ifcExportUnavailableReason(hinted.data, hinted.capabilities)).toContain('Connect it in Settings › Integrations.')

    const printing = createLocalEditorHost({ authorityUrl: AUTHORITY, drawingSets: stubDrawingSets() })
    expect(drawingSetsUnavailableReason(printing.data, printing.capabilities)).toBeNull()
    const exporting = { ...bare.data, ifcExport: { list: jest.fn(), start: jest.fn(), download: jest.fn() } }
    expect(ifcExportUnavailableReason(exporting, bare.capabilities)).toBeNull()
  })

  it('shows Export IFC, Print set and Issue set disabled with the reason before they are pressed', () => {
    const tabs = buildingModelRibbon(ribbonCtx({ ifcExportUnavailableReason: 'No IFC here.', drawingSetsUnavailableReason: 'No sets here.' }))
    expect(findCommand(tabs, 'export-ifc').disabledReason).toBe('No IFC here.')
    expect(findCommand(tabs, 'print-set').disabledReason).toBe('No sets here.')
    expect(findCommand(tabs, 'issue-set').disabledReason).toBe('No sets here.')
  })

  it('keeps them enabled where the host serves them', () => {
    const tabs = buildingModelRibbon(ribbonCtx({ ifcExportUnavailableReason: null, drawingSetsUnavailableReason: null }))
    expect(findCommand(tabs, 'export-ifc').disabledReason).toBeNull()
    expect(findCommand(tabs, 'print-set').disabledReason).toBeNull()
    expect(findCommand(tabs, 'issue-set').disabledReason).toBeNull()
  })

  it('disables the Views and sheets panel Print set and Issue set where the host prints no sets', () => {
    const model = run(run(emptyModel(), { type: 'create_level', levelId: 'lvl-1', name: 'L1', elevationMm: 0 }), { type: 'create_sheet', sheetId: 's-1', number: 'M-101', name: 'Mechanical plan' })
    const panel = (host: ReturnType<typeof createLocalEditorHost>) => (
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={jest.fn()} onRequest={jest.fn()} onRenameView={jest.fn()} />
        </TooltipProvider>
      </EditorHostProvider>
    )
    const { rerender } = render(panel(createLocalEditorHost({ authorityUrl: AUTHORITY })))
    expect(screen.getByTestId('panel-print-set')).toBeDisabled()
    expect(screen.getByTestId('panel-issue-set')).toBeDisabled()
    rerender(panel(createLocalEditorHost({ authorityUrl: AUTHORITY, drawingSets: stubDrawingSets() })))
    expect(screen.getByTestId('panel-print-set')).toBeEnabled()
    expect(screen.getByTestId('panel-issue-set')).toBeEnabled()
  })
})

describe('saving a code of record (#801)', () => {
  it('shows the save, not a red "not available here", where the host keeps no approvals', async () => {
    const host = createLocalEditorHost({ authorityUrl: AUTHORITY })
    expect(host.data.codeChange).toBeUndefined()
    const submit = jest.fn(() => null)
    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <CodesOfRecordDialog projectId="p" modelId="capability-gating" model={emptyModel()} canEdit actorName="Sam" submit={submit} onClose={jest.fn()} />
        </TooltipProvider>
      </EditorHostProvider>,
    )
    fireEvent.change(document.getElementById('codes-instrument')!, { target: { value: 'IBC' } })
    fireEvent.change(document.getElementById('codes-edition')!, { target: { value: '2021' } })
    fireEvent.click(screen.getByTestId('codes-save'))
    expect(await screen.findByText(/^Saved\. Nobody was notified, because no record is kept here/)).toBeInTheDocument()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/not available here/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('still reports the save when telling the signers fails afterwards', async () => {
    const port = {
      notices: jest.fn(),
      markRead: jest.fn(),
      signoffs: jest.fn(async () => {
        throw new Error('The approvals could not be loaded.')
      }),
      record: jest.fn(),
      override: jest.fn(),
    }
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const words = await tellSignersAfterCodeSaved(port as never, {
      projectId: 'p',
      modelId: 'capability-gating',
      before: [],
      after: [{ discipline: 'building', instrument: 'IBC', edition: '2021' }],
      current: { codesOfRecord: [{ discipline: 'building', instrument: 'IBC', edition: '2021' }] } as never,
    })
    spy.mockRestore()
    expect(words).toMatch(/^Saved\. /)
    expect(words).toContain("weren't told")
    expect(port.record).not.toHaveBeenCalled()
  })

  it('says nobody was notified, and why, where the host keeps no approvals', async () => {
    await expect(tellSignersAfterCodeSaved(undefined, { projectId: 'p', modelId: 'm', before: [], after: [], current: {} as never })).resolves.toBe('Saved. Nobody was notified, because no record is kept here of which code each approval was checked against.')
  })
})
