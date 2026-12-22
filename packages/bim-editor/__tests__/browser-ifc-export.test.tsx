import '@testing-library/jest-dom'
import { randomUUID } from 'node:crypto'
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, executeCommand, freezeElements, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createBrowserIfcExport, createLocalEditorHost } from '../src/host/local'
import { fileSnapshot, runFileWorker } from '../src/host/browser-file-worker'
import type { IfcFileJob } from '../src/host/ifc-worker-client'
import { TooltipProvider } from '../src/ui/tooltip'
import { ifcExportDownloadSchema, ifcExportListSchema, ifcExportViewSchema } from '../src/contracts/building-model/ifc-export-contract'
import { ifcExportUnavailableReason } from '../src/editor/host-capability-reasons'
import { IfcExportDialog, notesByWording } from '../src/editor/ifc-export/IfcExportDialog'

/**
 * Export IFC in the open apps: the writer runs in the browser on the saved model the editor holds, keeps the
 * file in the tab, and the dialog shows what the file holds and each kind of record it left out, with why,
 * before the download.
 */

const AUTHORITY = 'ws://127.0.0.1:3095/sync'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function savedModel(modelId = 'ifc-browser'): ModelState {
  let m: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  m = run(m, { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 })
  m = run(m, { type: 'create_sheet', sheetId: 's-1', number: 'M-101', name: 'Mechanical plan' })
  return run(m, { type: 'create_view', viewId: 'v-plan', name: 'Level 1 Plan', viewType: 'floor_plan', props: { level: 'L1', scale: 48 } })
}

beforeAll(() => {
  if (globalThis.crypto && !globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: randomUUID, configurable: true })
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.scrollIntoView = () => undefined
})

let blobs: Blob[] = []
beforeEach(() => {
  blobs = []
  const createObjectURL = jest.fn((blob: Blob) => `blob:http://localhost/ifc-${blobs.push(blob)}`)
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: jest.fn(), configurable: true, writable: true })
})

describe('createBrowserIfcExport', () => {
  it('writes the saved model as IFC 4.3 in the browser and answers with the review the contract reads', async () => {
    const port = createBrowserIfcExport({ byName: 'Sam', now: () => new Date('2026-12-21T12:00:00Z') })
    const model = savedModel()
    const view = ifcExportViewSchema.parse(await (await port.startFromModel!({ projectId: 'p', modelId: model.modelId, model, project: { name: 'Clinic', number: '24-01' } })).json())
    expect(view).toMatchObject({ status: 'ready', modelId: 'ifc-browser', revision: model.revision, byName: 'Sam', error: null, workspace: null })
    expect(view.file).toMatchObject({ name: '24-01-Clinic.ifc' })
    expect(view.file!.bytes).toBeGreaterThan(0)
    expect(view.counts).toMatchObject({ storeys: 1 })
    expect(view.review?.schema).toBe('IFC4X3_ADD2')
    expect(view.review?.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'sheet', count: 1, reason: expect.stringMatching(/drawing or document/) }),
      expect.objectContaining({ kind: 'view', count: 1 }),
    ]))

    const listed = ifcExportListSchema.parse(await (await port.list({ projectId: 'p', modelId: model.modelId })).json())
    expect(listed.exports.map((e) => e.jobId)).toEqual([view.jobId])
    expect(ifcExportListSchema.parse(await (await port.list({ projectId: 'other', modelId: model.modelId })).json()).exports).toEqual([])

    const link = ifcExportDownloadSchema.parse(await (await port.download({ projectId: 'p', modelId: model.modelId, artifactId: view.file!.artifactId })).json())
    expect(link.url).toMatch(/^blob:/)
    expect(blobs[0]?.size).toBe(view.file!.bytes)
    expect((await port.download({ projectId: 'p', modelId: model.modelId, artifactId: 'gone' })).status).toBe(404)
  })

  it('refuses a start without the model and a model that is not the one named, in words', async () => {
    const port = createBrowserIfcExport()
    const start = await port.start({ projectId: 'p', modelId: 'm' })
    expect(start.status).toBe(409)
    expect(await start.json()).toEqual({ error: expect.stringMatching(/in your browser/) })
    const wrong = await port.startFromModel!({ projectId: 'p', modelId: 'other', model: savedModel() })
    expect(wrong.status).toBe(409)
    expect((await port.startFromModel!({ projectId: 'p', modelId: 'm', model: { not: 'a model' } })).status).toBe(409)
  })

  it('keeps branch files and metadata out of other branches, including requests without a branch', async () => {
    const port = createBrowserIfcExport()
    const model = savedModel('bld~private')
    const projectId = 'bld'
    const entry = await port.startFromModel!({ projectId, modelId: model.modelId, model })
    const view = ifcExportViewSchema.parse(await entry.json())
    for (const scope of [{ projectId }, { projectId, modelId: 'bld' }, { projectId, modelId: 'bld~other' }]) {
      expect(await (await port.list(scope)).json()).toEqual({ exports: [] })
      expect((await port.download({ ...scope, artifactId: view.file!.artifactId })).status).toBe(404)
    }
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('abandons the export when the confirmed source changes during the lazy import', async () => {
    const port = createBrowserIfcExport()
    const model = savedModel()
    const scope = { projectId: 'p', modelId: model.modelId }
    let active = true
    const job = port.startFromModel!({ ...scope, model, isCurrent: () => active })
    active = false
    expect((await job).status).toBe(409)
    expect(await (await port.list(scope)).json()).toEqual({ exports: [] })
  })

  it('keeps the last five files of a project and lets the older ones go', async () => {
    const port = createBrowserIfcExport()
    const model = savedModel()
    const ids: string[] = []
    for (let i = 0; i < 6; i++) {
      const view = ifcExportViewSchema.parse(await (await port.startFromModel!({ projectId: 'p', modelId: model.modelId, model })).json())
      ids.push(view.jobId)
      if (i === 0) await port.download({ projectId: 'p', modelId: model.modelId, artifactId: view.file!.artifactId })
    }
    const listed = ifcExportListSchema.parse(await (await port.list({ projectId: 'p', modelId: model.modelId })).json())
    expect(listed.exports.map((e) => e.jobId)).toEqual(ids.slice(1).reverse())
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/ifc-1')
  })

  it('serves Export IFC on a local host that takes it, and the bare host still says why not', () => {
    const exporting = createLocalEditorHost({ authorityUrl: AUTHORITY, ifcExport: createBrowserIfcExport() })
    expect(ifcExportUnavailableReason(exporting.data, exporting.capabilities)).toBeNull()
    const bare = createLocalEditorHost({ authorityUrl: AUTHORITY })
    expect(ifcExportUnavailableReason(bare.data, bare.capabilities)).toMatch(/^Export IFC: not available here/)
  })
})

describe('IFC file worker', () => {
  function workerStub(): Worker {
    return Object.assign(new EventTarget(), {
      onerror: null, onmessage: null, onmessageerror: null, terminate: jest.fn(), postMessage: jest.fn(),
    })
  }

  function answer(worker: Worker, job: IfcFileJob, modelId = job.model.modelId) {
    const data = {
      jobId: job.jobId,
      result: {
        bytes: new Uint8Array([42]), schema: 'IFC4X3_ADD2',
        row: { modelId, revision: job.model.revision, fileName: job.fileName, byteLength: 1, mediaType: 'application/x-step', counts: {}, warnings: [] },
      },
    }
    worker.onmessage?.(new MessageEvent('message', { data }))
  }

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('can send a committed model before reload when there are no private notes to redact', () => {
    const source = savedModel()
    const elements = freezeElements(source.elements)
    const model = { ...source, elements }
    // The jsdom structuredClone fallback uses JSON, which silently accepts a Proxy.
    const { port1, port2 } = new MessageChannel()
    try {
      port1.postMessage(fileSnapshot(model))
      expect(receiveMessageOnPort(port2)?.message).toMatchObject({
        model: { modelId: model.modelId, revision: model.revision, elements: { L1: { name: 'Level 1' } } },
      })
      expect(model.elements).toBe(elements)
    } finally {
      port1.close()
      port2.close()
    }
  })

  it('posts only the public projection, limits concurrency and drops cancelled and stale results', async () => {
    const model = run(savedModel(), {
      type: 'record_determination', determinationId: 'd', subject: { kind: 'model' }, key: 'test.note', value: true,
      reasoning: 'Checked the project basis.', publicNote: 'Coordination confirmed.', privateNote: 'Internal only',
      decidedBy: 'Engineer', confidence: 'high',
    })
    const scope = { projectId: 'p', modelId: model.modelId }
    const first = workerStub()
    const second = workerStub()
    const createWorker = jest.fn(() => second).mockReturnValueOnce(first)
    const port = createBrowserIfcExport({ createWorker })
    const controller = new AbortController()
    const pending = port.startFromModel!({ ...scope, model, signal: controller.signal })
    await waitFor(() => expect(first.postMessage).toHaveBeenCalledTimes(1))
    const sent = JSON.stringify(jest.mocked(first.postMessage).mock.calls)
    expect(sent).toContain('Coordination confirmed.')
    expect(sent).not.toContain('Internal only')
    expect(model.elements.d).toMatchObject({ determination: { privateNote: 'Internal only' } })
    expect((await port.startFromModel!({ ...scope, model })).status).toBe(409)
    expect(createWorker).toHaveBeenCalledTimes(1)
    controller.abort()
    expect((await pending).status).toBe(409)
    expect(first.terminate).toHaveBeenCalledTimes(1)

    let current = true
    const retry = port.startFromModel!({ ...scope, model, isCurrent: () => current })
    await waitFor(() => expect(second.postMessage).toHaveBeenCalledTimes(1))
    current = false
    answer(second, jest.mocked(second.postMessage).mock.calls[0]![0])
    expect((await retry).status).toBe(409)
    expect(second.terminate).toHaveBeenCalledTimes(1)
    expect(await (await port.list(scope)).json()).toEqual({ exports: [] })
  })

  it.each(['wrong job', 'wrong model', 'startup error', 'success'])('releases the worker after %s and only publishes matching bytes', async (scenario) => {
    const worker = workerStub()
    const port = createBrowserIfcExport({ createWorker: () => worker })
    const model = savedModel()
    const scope = { projectId: 'p', modelId: model.modelId }
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const pending = port.startFromModel!({ ...scope, model })
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1))
    const job: IfcFileJob = jest.mocked(worker.postMessage).mock.calls[0]![0]
    if (scenario === 'startup error') worker.onerror?.(new ErrorEvent('error', { message: 'Could not load writer' }))
    else if (scenario === 'wrong job') answer(worker, { ...job, jobId: 'obsolete' })
    else answer(worker, job, scenario === 'wrong model' ? 'other' : model.modelId)
    const view = ifcExportViewSchema.parse(await (await pending).json())
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    if (scenario === 'success') {
      expect(view).toMatchObject({ status: 'ready', file: { bytes: 1 } })
      expect(log).not.toHaveBeenCalled()
    } else {
      expect(view).toMatchObject({ status: 'failed', file: null })
      expect((await port.download({ ...scope, artifactId: job.jobId })).status).toBe(404)
      expect(log).toHaveBeenCalledTimes(1)
    }
  })

  it('terminates an unresponsive writer after the deadline', async () => {
    const worker = workerStub()
    jest.useFakeTimers()
    const pending = runFileWorker(() => worker, {})
    jest.advanceTimersByTime(300_000)
    await expect(pending).rejects.toThrow(/five minutes/)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })
})

describe('IfcExportDialog on a host that writes in the browser', () => {
  function dialog(readSavedModel: () => ModelState | null) {
    const host = createLocalEditorHost({ authorityUrl: AUTHORITY, ifcExport: createBrowserIfcExport({ byName: 'Sam' }) })
    return render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <IfcExportDialog projectId="p" modelId="ifc-browser" pendingEdits={0} readSavedModel={readSavedModel} projectName="Clinic" onClose={jest.fn()} />
        </TooltipProvider>
      </EditorHostProvider>,
    )
  }

  it('exports the saved model, reviews what the file holds and left out, then downloads that file', async () => {
    const model = savedModel()
    dialog(() => model)
    expect(await screen.findByText('No IFC exports yet')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('ifc-export-start'))
    const review = await screen.findByTestId('ifc-export-review')
    expect(review).toHaveTextContent('IFC4X3_ADD2')
    expect(review).toHaveTextContent('1 storeys')
    expect(screen.getByTestId('ifc-export-left-out')).toHaveTextContent(/Left out of the file \(2 records\)/)
    expect(screen.getByTestId('ifc-export-left-out')).toHaveTextContent(/drawing or document/)

    const names: string[] = []
    const clicked = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download)
    })
    fireEvent.click(screen.getByTestId('ifc-export-download'))
    await screen.findByTestId('ifc-export-download')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(names).toEqual(['Clinic.ifc'])
    clicked.mockRestore()
  })

  it('offers only the reviewed download and drops evicted files without reopening the dialog', async () => {
    let model = savedModel()
    dialog(() => model)
    await screen.findByText('No IFC exports yet')
    for (let i = 0; i < 6; ++i) {
      model = { ...model, revision: (8 + i) as Revision }
      fireEvent.click(screen.getByTestId('ifc-export-start'))
      await screen.findByText(new RegExp('saved model revision ' + model.revision + '$'))
    }
    expect(screen.getAllByTestId('ifc-export-row')).toHaveLength(5)
    expect(screen.getAllByTestId('ifc-export-download')).toHaveLength(1)
    fireEvent.click(screen.getAllByTestId('ifc-export-review-file')[0]!)
    expect(screen.getByTestId('ifc-export-review')).toHaveTextContent('saved model revision 12')
    expect(screen.getByTestId('ifc-export-download').closest('[data-testid="ifc-export-row"]')).toHaveTextContent('Rev 12')
  })

  it('refuses a cached file after the active model is no longer available', async () => {
    let model: ModelState | null = savedModel()
    dialog(() => model)
    await screen.findByText('No IFC exports yet')
    fireEvent.click(screen.getByTestId('ifc-export-start'))
    const button = await screen.findByTestId('ifc-export-download')
    model = null
    fireEvent.click(button)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('shows every wording of the writer\'s notes once, with the elements it was said of', () => {
    const noBody = 'its part geometry did not resolve, so it has no body in the file'
    const size = 'the outside diameter is unknown. The body uses the trade size.'
    const whips = ['w-1', 'w-2', 'w-3', 'w-4']
    expect(notesByWording([...whips.map((id) => `${id}: ${size}`), `imp.boulder: ${noBody}`, 'Material layers of 2 walls: not written', `w-5: ${size}`])).toEqual([
      { note: size, count: 5, ids: [...whips, 'w-5'] },
      { note: noBody, count: 1, ids: ['imp.boulder'] },
      { note: 'Material layers of 2 walls: not written', count: 1, ids: [] },
    ])
  })

  it('says so, and writes nothing, while the saved model is not loaded', async () => {
    dialog(() => null)
    await screen.findByText('No IFC exports yet')
    fireEvent.click(screen.getByTestId('ifc-export-start'))
    expect(screen.queryByTestId('ifc-export-review')).toBeNull()
    expect(screen.queryByTestId('ifc-export-row')).toBeNull()
  })
})
