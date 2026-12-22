import { render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, type ElementId, type ModelState } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { jsonAnswer } from '../src/host/local-data'
import { SheetCodeChangeBanner } from '../src/editor/code-change/SheetCodeChangeBanner'

const MODEL: ModelState = { modelId: 'demo', revision: 0 as ModelState['revision'], elements: {}, connections: [], settings: DEFAULT_SETTINGS }
const SHEET = { id: 'sheet-1' as ElementId, number: 'M-101' }

function banner(host: ReturnType<typeof createLocalEditorHost>) {
  return render(
    <EditorHostProvider host={host}>
      <SheetCodeChangeBanner projectId="p" modelId="demo" model={MODEL} sheet={SHEET} viewerId="sam" onRecheck={() => {}} />
    </EditorHostProvider>,
  )
}

describe('a sheet where the host keeps no sign-off log', () => {
  it('shows nothing: no error, no spinner, nothing asked', () => {
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    expect(host.data.codeChange).toBeUndefined()
    const { container } = banner(host)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('code-change-banner-error')).toBeNull()
  })

  it('still checks the approvals where the host has the log', async () => {
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const signoffs = jest.fn(async () => jsonAnswer({ modelId: 'demo', records: [], dispositions: [], departed: [] }))
    const host = { ...local, data: { ...local.data, codeChange: { notices: jest.fn(), markRead: jest.fn(), signoffs, record: jest.fn(), override: jest.fn() } } } as unknown as ReturnType<typeof createLocalEditorHost>
    banner(host)
    await waitFor(() => expect(signoffs).toHaveBeenCalledWith({ projectId: 'p', modelId: 'demo' }, expect.anything()))
  })

  it('reads Main\'s sign-off log on a working branch (the server refuses a branch id)', async () => {
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const signoffs = jest.fn(async () => jsonAnswer({ modelId: 'demo', records: [], dispositions: [], departed: [] }))
    const host = { ...local, data: { ...local.data, codeChange: { notices: jest.fn(), markRead: jest.fn(), signoffs, record: jest.fn(), override: jest.fn() } } } as unknown as ReturnType<typeof createLocalEditorHost>
    render(
      <EditorHostProvider host={host}>
        <SheetCodeChangeBanner projectId="p" modelId="demo~b9b966fa3a56" model={MODEL} sheet={SHEET} viewerId="sam" onRecheck={() => {}} />
      </EditorHostProvider>,
    )
    await waitFor(() => expect(signoffs).toHaveBeenCalledWith({ projectId: 'p', modelId: 'demo' }, expect.anything()))
  })

  it.each([
    ['an empty answer', {}],
    ['a different model', { modelId: 'other', records: [], dispositions: [], departed: [] }],
    ['no list of people who left', { modelId: 'demo', records: [], dispositions: [] }],
    ['a record without its number', { modelId: 'demo', dispositions: [], departed: [], records: [{ id: 'r1', recordKind: 'merge_approved', subjectId: 's', actorUserId: 'u', actorName: 'J. Rao', payload: {}, createdAt: '2026-12-01T00:00:00.000Z' }] }],
  ])('says the approvals could not be read for %s, with Retry', async (_, body) => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const signoffs = jest.fn(async () => jsonAnswer(body))
    banner({ ...local, data: { ...local.data, codeChange: { notices: jest.fn(), markRead: jest.fn(), signoffs, record: jest.fn(), override: jest.fn() } } })
    expect(await screen.findByTestId('code-change-banner-error')).toHaveTextContent("Couldn't load the approvals: this page can't read the app's answer.")
  })
})
