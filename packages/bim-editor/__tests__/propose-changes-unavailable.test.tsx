/** @jest-environment jsdom */
/**
 * A host can keep linked models without a service that converts them (the web
 * app on managed storage). Propose changes is then switched off with the
 * reason, instead of opening a dialog that can only fail.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import type { EditorIfcImportPort } from '@permitzip/bim-editor-host'
import { MutinyThemeProvider, TooltipProvider } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { LinkedModelsPanel } from '../src/editor/LinkedModelsPanel'
import type { LinkedModelsResponse } from '../src/contracts/building-model/linked-contract'

async function openMenu(ifcImport?: EditorIfcImportPort, status: 'ready' | 'converting' = 'ready') {
  const models: LinkedModelsResponse = {
    canEdit: true, revitModel: null, autodeskExport: null, docsImports: [],
    references: [{
      id: 'arch', label: 'Entry', discipline: 'architecture', source: 'ifc_upload', isProjectModel: false,
      currentVersionId: 'v1', adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, adjustedAt: null, docsItem: null,
      versions: [{
        id: 'v1', number: 1, status, error: null, source: 'ifc_upload', originalFileName: 'entry.ifc',
        suppliedBy: { name: 'Test', organization: null }, bytes: 1000, createdAt: '2026-10-01T00:00:00Z',
        placementBasis: 'file_origin', reviewState: 'accepted', alignment: 'automatic', alignmentNote: null,
        alignmentRemedy: null, readyAt: status === 'ready' ? '2026-10-01T00:00:10Z' : null,
      }],
    }],
  }
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const linkedModels = { list: async () => jsonAnswer(models), update: jest.fn(), unlink: jest.fn() }
  const host = { ...local, data: { ...local.data, linkedModels, ifcImport }, capabilities: { ...local.capabilities, hostName: 'MutinyBIM' } }
  render(
    <MutinyThemeProvider colorScheme="light">
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <LinkedModelsPanel projectId="demo" linkOpen={false} onLinkOpenChange={jest.fn()} onViewChange={jest.fn()} onCanEditChange={jest.fn()} fixtureReferences={[]} />
        </TooltipProvider>
      </EditorHostProvider>
    </MutinyThemeProvider>,
  )
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Options for Entry' }), { key: 'Enter' })
  await screen.findByRole('menu')
  return screen.getByTestId('linked-model-propose')
}

const service = (): EditorIfcImportPort => ({
  state: jest.fn(async () => jsonAnswer({ error: 'not asked here' }, 500)),
  start: jest.fn(), progress: jest.fn(), stop: jest.fn(),
}) as unknown as EditorIfcImportPort

it('is switched off with the reason when nothing here converts a linked model', async () => {
  const item = await openMenu()
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(item).toHaveTextContent("Propose changes to this model")
  expect(item).toHaveTextContent("Not available here: MutinyBIM doesn't convert linked models yet.")
  fireEvent.click(item)
  expect(screen.queryByTestId('propose-changes-dialog')).toBeNull()
})

it('opens as before when the host converts linked models', async () => {
  const item = await openMenu(service())
  expect(item).not.toHaveAttribute('aria-disabled')
  expect(item).not.toHaveTextContent('Not available here')
  fireEvent.click(item)
  expect(await screen.findByTestId('propose-changes-dialog')).toBeInTheDocument()
})

it('still waits for a version that is being prepared', async () => {
  const item = await openMenu(service(), 'converting')
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(item).toHaveTextContent('once this version is ready')
})
