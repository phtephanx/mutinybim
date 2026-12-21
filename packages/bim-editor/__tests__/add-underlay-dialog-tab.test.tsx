/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ACadVersion, BlockRecord, CadDocument, DxfWriter, Insert } from '@node-projects/acad-ts'
import { createHash } from 'node:crypto'
import { parseCadFile, parseVectorPdf } from '@permitzip/bim-cad'
import { GlobalWorkerOptions } from 'pdfjs-dist'
import { DEFAULT_SETTINGS, asRevision, executeCommand, type ModelState } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { jsonAnswer } from '../src/host/local-data'
import { TooltipProvider } from '../src/ui/tooltip'
import { AddUnderlayDialog } from '../src/editor/spaces/AddUnderlayDialog'

// This suite checks the editor-to-reader-to-command handoff. Real DXF
// decoding and persistence are covered in the CAD package's native tests.
jest.mock('../src/assets/pdf-worker', () => ({ PDF_WORKER_SRC: '/pdf.worker.min.mjs' }))
jest.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' } }))
jest.mock('@permitzip/bim-cad', () => ({
  parseVectorPdf: jest.fn(async () => ({
    page: 2, pageCount: 2,
    vectors: { layers: [{ name: '0' }], segments: [[0, 0, 10, 0, 0]], bounds: { minX: 0, minY: 0, maxX: 10, maxY: 0 } },
    warnings: [],
  })),
  parseCadFile: jest.fn(() => ({
    format: 'dxf',
    vectors: { layers: [{ name: '0' }], segments: [[0, 0, 10, 0, 0]], bounds: { minX: 0, minY: 0, maxX: 10, maxY: 0 } },
    warnings: [],
  })),
}))

const underlays = {
  candidates: jest.fn(async () => jsonAnswer({ files: [] })),
  pageInfo: jest.fn(async () => jsonAnswer({})),
  linework: jest.fn(async () => jsonAnswer({ segments: [] })),
}

function modelWith(name: string): ModelState {
  return { modelId: 'underlay-tab-test', revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: name === 'a' ? 'imperial' : 'metric' } }
}

function modelWithLevels(levelIds: string[]): ModelState {
  let model: ModelState = {
    modelId: 'underlay-tab-test',
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
  levelIds.forEach((id, i) => {
    const res = executeCommand(model, {
      type: 'create_level',
      levelId: id,
      name: `Level ${id}`,
      elevationMm: i * 3000,
    })
    if (!res.ok) throw new Error(res.error.message)
    model = { ...res.model, revision: asRevision(model.revision + 1) }
  })
  return model
}

function ui(model: ModelState, submit = () => null) {
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync', underlays })
  return (
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <AddUnderlayDialog open onOpenChange={() => {}} projectId="sample-warehouse" model={model} levelId={null} levelName={null} submit={submit} onPlaced={() => {}} />
      </TooltipProvider>
    </EditorHostProvider>
  )
}

describe('Add underlay picker tab', () => {
  it('keeps the tab the person chose when the model saves while the picker is open', () => {
    const { rerender } = render(ui(modelWith('a')))
    expect(screen.getByTestId('underlay-tab-workspace').getAttribute('aria-selected')).toBe('true')
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    expect(screen.getByTestId('underlay-tab-local').getAttribute('aria-selected')).toBe('true')
    // An unrelated save hands the dialog a new model object with the same hosts.
    rerender(ui(modelWith('b')))
    expect(screen.getByTestId('underlay-tab-local').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('underlay-tab-workspace').getAttribute('aria-selected')).toBe('false')
  })

  it('moves the host choice off a level deleted while the picker is open', () => {
    const { rerender } = render(ui(modelWithLevels(['L1', 'L2'])))
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    expect(screen.getByTestId('cad-host-plane').textContent).toContain('Level L1')
    rerender(ui(modelWithLevels(['L2'])))
    expect(screen.getByTestId('cad-host-plane').textContent).toContain('Level L2')
  })

  it('sets the PDF worker on first use and places the chosen page', async () => {
    const submit = jest.fn(() => null)
    render(ui(modelWithLevels(['L1']), submit))
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    fireEvent.change(screen.getByLabelText('PDF page'), { target: { value: '2' } })
    const bytes = Uint8Array.of(1, 2, 3)
    fireEvent.change(screen.getByTestId('cad-file-input'), {
      target: { files: [{ name: 'Floor.pdf', arrayBuffer: async () => bytes.buffer }] },
    })
    await screen.findByText('Page 2 of 2')
    expect(GlobalWorkerOptions.workerSrc).toBe('/pdf.worker.min.mjs')
    expect(parseVectorPdf).toHaveBeenCalledWith(bytes, { page: 2 })
    fireEvent.click(screen.getByTestId('add-underlay-link-cad'))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'place_underlay', source: expect.objectContaining({ format: 'pdf', page: 2 }),
    }), expect.any(String))
  })

  it('binds original DXF bytes, not the filename or normalized linework, to the native placement', async () => {
    const submit = jest.fn(() => null)
    render(ui(modelWithLevels(['L1']), submit))
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0',
      '10', '0', '20', '0', '30', '0', '11', '10', '21', '0', '31', '0',
      '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\n')
    const bytes = Uint8Array.from(dxf, (c) => c.charCodeAt(0))
    fireEvent.change(screen.getByTestId('cad-file-input'), {
      target: { files: [{ name: 'A-101.dxf', arrayBuffer: async () => bytes.buffer }] },
    })
    const link = screen.getByTestId('add-underlay-link-cad') as HTMLButtonElement
    await waitFor(() => expect(link.disabled).toBe(false))
    fireEvent.click(link)
    expect(parseCadFile).toHaveBeenCalledWith(bytes, { fileName: 'A-101.dxf' })
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'place_underlay',
        source: expect.objectContaining({ name: 'A-101.dxf', sourceFileDigest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }),
      }),
      expect.any(String),
    )
  })

  it.each(['light', 'dark'] as const)('shows the native reader’s external drawing warning in %s mode', async (colorScheme) => {
    const actualCad = jest.requireActual<typeof import('@permitzip/bim-cad')>('@permitzip/bim-cad')
    ;(parseCadFile as jest.Mock).mockImplementationOnce(actualCad.parseCadFile)
    const doc = new CadDocument(ACadVersion.AC1018)
    const external = new BlockRecord('ExternalStructure', 'external/structure.dwg')
    doc.blockRecords?.add(external)
    doc.entities?.add(new Insert(external))
    const chunks: string[] = []
    DxfWriter.writeToStream({ write: (chunk: string) => { chunks.push(chunk) } }, doc, false)
    const bytes = new TextEncoder().encode(chunks.join(''))
    render(
      <MutinyThemeProvider colorScheme={colorScheme}>
        {ui(modelWithLevels(['L1']))}
      </MutinyThemeProvider>,
    )
    fireEvent.mouseDown(screen.getByTestId('underlay-tab-local'))
    fireEvent.click(screen.getByTestId('underlay-tab-local'))
    fireEvent.change(screen.getByTestId('cad-file-input'), {
      target: { files: [{ name: 'A-101.dxf', arrayBuffer: async () => bytes.buffer }] },
    })
    const warning = await screen.findByTestId('cad-intake-warnings')
    expect(warning.textContent).toContain('External drawing declarations: 1. Referenced files were not opened.')
    expect(warning.textContent).not.toContain('external/structure.dwg')
  })
})
