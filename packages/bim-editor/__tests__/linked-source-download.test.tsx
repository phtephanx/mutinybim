/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { MutinyThemeProvider, TooltipProvider } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { LinkedModelsPanel } from '../src/editor/LinkedModelsPanel'
import type { LinkedModelsResponse, ReviewState } from '../src/contracts/building-model/linked-contract'

const path = '/api/linked/arch/source?versionId=v3'

async function openOptions(sourceIfcDownloadPath?: string, reviewState: ReviewState = 'accepted', scheme: 'light' | 'dark' = 'light') {
  const models: LinkedModelsResponse = {
    canEdit: false, revitModel: null, autodeskExport: null, docsImports: [],
    references: [{
      id: 'arch', label: 'Entry', discipline: 'architecture', source: 'ifc_upload', isProjectModel: false,
      currentVersionId: 'v3', sourceIfcDownloadPath,
      adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, adjustedAt: null, docsItem: null,
      versions: [{
        id: 'v3', number: 3, status: 'ready', error: null, source: 'ifc_upload', originalFileName: 'entry.ifc',
        suppliedBy: { name: 'Test', organization: null }, bytes: 1000, createdAt: '2026-10-01T00:00:00Z',
        placementBasis: 'file_origin', reviewState, alignment: 'automatic', alignmentNote: null,
        alignmentRemedy: null, readyAt: '2026-10-01T00:00:10Z',
      }],
    }],
  }
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const list = jest.fn(async () => jsonAnswer(models))
  const port = { list, update: jest.fn(), unlink: jest.fn() }
  const host = { ...local, data: { ...local.data, linkedModels: port } }
  const panel = (projectId: string) => (
    <MutinyThemeProvider colorScheme={scheme}>
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <LinkedModelsPanel projectId={projectId} linkOpen={false} onLinkOpenChange={jest.fn()} onViewChange={jest.fn()} onCanEditChange={jest.fn()} fixtureReferences={[]} />
        </TooltipProvider>
      </EditorHostProvider>
    </MutinyThemeProvider>
  )
  const view = render(panel('demo'))
  const trigger = await screen.findByRole('button', { name: 'Options for Entry' })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  await screen.findByRole('menu')
  return { reload: (projectId: string) => view.rerender(panel(projectId)), list }
}

it.each(['light', 'dark'] as const)('offers a reader the active IFC through the host route in %s mode', async (scheme) => {
  await openOptions(path, 'accepted', scheme)
  const action = screen.getByRole('menuitem', { name: 'Download source IFC (version 3)' })
  expect(action).toHaveAttribute('href', new URL(path, window.location.origin).href)
  expect(action).toHaveAttribute('rel', 'noopener noreferrer')
})

it.each([undefined, '//example.test/source', 'https://example.test/source'])('omits a missing or external route (%s)', async (route) => {
  await openOptions(route)
  expect(screen.queryByRole('menuitem', { name: /Download source IFC/ })).toBeNull()
})

it('does not offer a rejected version', async () => {
  await openOptions(path, 'rejected')
  expect(screen.queryByRole('menuitem', { name: /Download source IFC/ })).toBeNull()
})

it.each(['/api/linked/arch/source?versionId=v2', path + '&versionId=v2'])('hides a stale or ambiguous version route (%s)', async (route) => {
  await openOptions(route)
  expect(screen.queryByRole('menuitem', { name: /Download source IFC/ })).toBeNull()
})

it('withdraws the previous project’s source immediately while the next list loads', async () => {
  const { list, reload } = await openOptions(path)
  list.mockImplementationOnce(() => new Promise(() => {}))
  reload('other')
  expect(screen.queryByRole('menuitem', { name: /Download source IFC/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Options for Entry' })).toBeNull()
})

it('withdraws the previous source after read permission is revoked', async () => {
  const { list, reload } = await openOptions(path)
  list.mockResolvedValueOnce(jsonAnswer({ error: 'Access expired' }, 403))
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    reload('demo')
    await screen.findByText(/Access expired/)
    expect(screen.queryByRole('menuitem', { name: /Download source IFC/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Options for Entry' })).toBeNull()
  } finally {
    error.mockRestore()
  }
})

it('keeps the editor origin for a host route that names the version in its path', async () => {
  const base = document.createElement('base')
  base.href = 'https://example.test/'
  document.head.appendChild(base)
  try {
    await openOptions('/api/linked/arch/versions/v3/source')
    expect(screen.getByRole('menuitem', { name: /Download source IFC/ })).toHaveAttribute('href', window.location.origin + '/api/linked/arch/versions/v3/source')
  } finally {
    base.remove()
  }
})
