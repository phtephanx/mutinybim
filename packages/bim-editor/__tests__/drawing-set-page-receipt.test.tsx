/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type ElementId, type ModelState, type Sheet } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import type { EditorDataAnswer, EditorDrawingSetsPort } from '@permitzip/bim-editor-host'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { IssueSetDialog, PrintSetDialog } from '../src/editor/views-sheets/DrawingSetDialogs'

const sheet = (id: string, number: string, title: string): Sheet => ({
  kind: 'sheet', id: id as ElementId, number, title, version: 1, authoredRev: {}, viewIds: [],
})
const first = sheet('sheet-first', 'A-101', 'Ground floor')
const second = sheet('sheet-second', 'A-201', 'Upper floor')
const model: ModelState = {
  modelId: 'paper-set-test', revision: asRevision(4), elements: { [second.id]: second, [first.id]: first }, connections: [], settings: DEFAULT_SETTINGS,
}
const baseProps = { projectId: 'project', modelId: model.modelId, model, onCancel: jest.fn(), save: { pending: 0, waitForSaved: async () => true } }
const page = (s: Sheet, n: number) => ({ number: s.number, title: s.title, page: n })
function reply(body: unknown): EditorDataAnswer {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
}
function printReply(sheets: ReturnType<typeof page>[]) {
  return reply({ status: 'printed', revision: 5, sheets, backgroundsMissing: [], printNotes: [], downloadUrl: '/print.pdf', expiresInSeconds: 60 })
}
function show(component: React.ReactNode, data: Partial<EditorDrawingSetsPort>, scheme: 'light' | 'dark' = 'light') {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const unused = jest.fn(async () => reply({ status: 'refused', message: 'Unexpected request' }))
  const host = { ...local, data: { ...local.data, drawingSets: { print: unused, issue: unused, status: unused, ...data } } }
  const wrap = (child: React.ReactNode) => <MutinyThemeProvider colorScheme={scheme}><EditorHostProvider host={host}>{child}</EditorHostProvider></MutinyThemeProvider>
  const view = render(wrap(component))
  return (child: React.ReactNode) => view.rerender(wrap(child))
}

it.each(['light', 'dark'] as const)('shows selected page order and the actual print receipt in %s', async (scheme) => {
  const print = jest.fn(async () => printReply([page(second, 1)]))
  show(<PrintSetDialog {...baseProps} />, { print }, scheme)
  const picker = within(screen.getByTestId('set-sheet-picker'))
  expect(picker.getByText(/^Planned page 1 · \d+.* in$/)).toBeVisible()
  expect(picker.getByText(/^Planned page 2 · \d+.* in$/)).toBeVisible()
  expect(screen.getByRole('dialog').closest<HTMLElement>('[data-mutiny-root]')?.dataset.mutinyScheme).toBe(scheme)
  fireEvent.click(picker.getByRole('checkbox', { name: /A-101 Ground floor/ }))
  expect(picker.getByText(/^Not selected · /)).toBeVisible()
  expect(picker.queryByText(/^Planned page 2/)).toBeNull()
  fireEvent.click(screen.getByTestId('print-set-confirm'))
  const receipt = within(await screen.findByTestId('drawing-set-receipt'))
  expect(print).toHaveBeenCalledWith({ projectId: 'project', modelId: 'paper-set-test', input: { sheets: [second.id] } })
  expect(receipt.getByText('1 confirmed page from saved model Rev 5.')).toBeVisible()
  expect(receipt.getByText('Printed · Page 1')).toBeVisible()
  expect(receipt.queryByText('A-101')).toBeNull()
  expect(receipt.queryByTestId('drawing-set-output-not-confirmed')).toBeNull()
})

it('shows exact millimetres for ISO pages and preserves the inch label for US paper in the same print set', () => {
  const iso = { ...second, props: { titleBlock: 'iso_a0_mutinybim' } } satisfies Sheet
  const mixed = { ...model, elements: { ...model.elements, [iso.id]: iso } }
  show(<PrintSetDialog {...baseProps} model={mixed} />, {})
  const picker = within(screen.getByTestId('set-sheet-picker'))
  expect(picker.getByText('Planned page 1 · 36 × 24 in')).toBeVisible()
  expect(picker.getByText('Planned page 2 · ISO A0, 1189 × 841 mm')).toBeVisible()
})

it('does not present an unreported selected sheet as printed', async () => {
  show(<PrintSetDialog {...baseProps} />, { print: async () => printReply([page(first, 1)]) })
  fireEvent.click(screen.getByTestId('print-set-confirm'))
  expect(await screen.findByTestId('drawing-set-output-not-confirmed')).toHaveTextContent('A-201 did not appear')
  expect(screen.getByRole('list', { name: 'Printed pages' })).not.toHaveTextContent('A-201')
})

it('uses the pinned issue check and the per-page issued revisions for the receipt', async () => {
  const issue = jest.fn(async () => reply({
    status: 'issued', message: 'Filed the set.', issueId: 'test-issue', revision: 6, downloadUrl: '/issued.pdf',
    sheets: [{ ...page(first, 1), revision: '2' }, { ...page(second, 2), revision: '2' }],
  }))
  show(<IssueSetDialog {...baseProps} canIssue blockedReason="" onPrintAgain={jest.fn()} />, {
    issue,
    status: async () => reply({
      check: {
        status: 'ready', message: 'Matches the last print', revision: 5, nextRevision: '2',
        comparison: { status: 'matches_print', printedRevision: 5, printedAt: '2026-01-02T00:00:00Z' },
        sheets: [{ number: first.number, title: first.title, lastRevision: '1' }, { number: second.number, title: second.title, lastRevision: '1' }],
      },
      history: { lastPrint: null, issues: [] },
    }),
  })
  await screen.findByText(/Issues from saved Rev 5/)
  // The host may only return a download link. The revision row is optional.
  const description = screen.getByText(/open the issued PDF here/i)
  expect(description).not.toHaveTextContent(/Workspace|where the PDF is kept|Adds the revision row/)
  fireEvent.click(screen.getByTestId('issue-set-confirm'))
  const issued = within(await screen.findByRole('list', { name: 'Issued pages' }))
  expect(issue).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ expectedRevision: 5 }) }))
  expect(issued.getByText('Issued · Page 2')).toBeVisible()
  expect(issued.getAllByText(/Sheet rev 2/)).toHaveLength(2)
  expect(screen.getByTestId('drawing-set-receipt')).toHaveTextContent('saved model Rev 6')
  expect(screen.getByTestId('issue-set-result')).toHaveTextContent('Filed the set.')
  expect(screen.getByTestId('issue-set-dialog')).not.toHaveTextContent(/add a revision row/i)
  expect(screen.getByRole('link', { name: 'Open the issued PDF' })).toHaveAttribute('href', '/issued.pdf')
})

it('does not show an output receipt for a refused print', async () => {
  show(<PrintSetDialog {...baseProps} />, { print: async () => reply({ status: 'refused', message: 'The saved sheets changed.' }) })
  fireEvent.click(screen.getByTestId('print-set-confirm'))
  expect(await screen.findByText('The saved sheets changed.')).toBeVisible()
  expect(screen.queryByTestId('drawing-set-receipt')).toBeNull()
})

describe('picking sheets to issue', () => {
  const ready = (over: object = {}) => reply({
    check: { status: 'ready', message: 'Compared.', revision: 6, nextRevision: '2', sheets: [page(first, 1), page(second, 2)], comparison: { status: 'matches_print' }, ...over },
    history: { issues: [], lastPrint: null },
  })
  const issueDialog = (props: Partial<React.ComponentProps<typeof IssueSetDialog>> = {}) => (
    <IssueSetDialog {...baseProps} canIssue blockedReason="" onPrintAgain={jest.fn()} {...props} />
  )
  const checkedPages: EditorDrawingSetsPort['status'] = async ({ sheets }) =>
    ready({ sheets: [first, second].filter((s) => !sheets || sheets.includes(s.id)).map((s, i) => page(s, i + 1)) })
  const box = (name: RegExp) => within(screen.getByTestId('set-sheet-picker')).getByRole('checkbox', { name })
  const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 700)) })

  it('keeps the list while it checks, and checks once for several quick picks', async () => {
    let finish: (answer: EditorDataAnswer) => void = () => {}
    const status = jest.fn<Promise<EditorDataAnswer>, [unknown]>(async () => ready())
    show(issueDialog(), { status })
    await screen.findByTestId('set-sheet-picker')
    expect(screen.getByTestId('issue-set-confirm')).toBeEnabled()
    status.mockImplementation(() => new Promise((done) => { finish = done }))
    fireEvent.click(box(/A-101/))
    fireEvent.click(box(/A-101/))
    fireEvent.click(box(/A-201/))
    expect(box(/A-101/)).toBeChecked()
    expect(box(/A-201/)).not.toBeChecked()
    expect(screen.getByTestId('issue-check-pending')).toHaveTextContent('Checking the set…')
    // The earlier answer isn't shown as if it covered the new pick, and can't be issued on.
    expect(screen.getByTestId('issue-set-confirm')).toBeDisabled()
    expect(screen.getByTestId('issue-print-check').closest('.invisible')).not.toBeNull()
    expect(status).toHaveBeenCalledTimes(1)
    await settle()
    expect(status).toHaveBeenCalledTimes(2)
    expect(status).toHaveBeenLastCalledWith({ projectId: 'project', modelId: 'paper-set-test', sheets: [first.id] })
    await act(async () => finish(ready({ sheets: [page(first, 1)] })))
    expect(screen.queryByTestId('issue-check-pending')).toBeNull()
    expect(screen.getByTestId('issue-set-confirm')).toBeEnabled()
  })

  it("keeps the hint line's space while it checks, so the list doesn't shift in a scrolled dialog", async () => {
    show(issueDialog(), { status: async ({ sheets }) => ready({
      comparison: { status: 'no_print' }, ...(sheets ? { sheets: [page(second, 1)] } : {}),
    }) })
    expect(await screen.findByTestId('issue-blocked-reason')).not.toHaveClass('invisible')
    fireEvent.click(box(/A-101/))
    expect(screen.getByTestId('issue-blocked-reason')).toHaveClass('invisible')
    await settle()
    expect(screen.getByTestId('issue-blocked-reason')).not.toHaveClass('invisible')
  })

  it("keeps a revision number the person typed, and doesn't ask the host about no sheets", async () => {
    const status = jest.fn(checkedPages)
    show(issueDialog(), { status })
    await screen.findByTestId('set-sheet-picker')
    expect(screen.getByLabelText('Rev')).toHaveValue('2')
    fireEvent.change(screen.getByLabelText('Rev'), { target: { value: 'B' } })
    fireEvent.click(box(/A-101/))
    fireEvent.click(box(/A-201/))
    await settle()
    expect(status).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('issue-check-pending')).toHaveTextContent('Pick at least one sheet')
    expect(screen.getByTestId('issue-set-confirm')).toBeDisabled()
    fireEvent.click(box(/A-201/))
    await waitFor(() => expect(screen.getByTestId('issue-set-confirm')).toBeEnabled(), { timeout: 3000 })
    expect(status).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('Rev')).toHaveValue('B')
  })

  it("doesn't issue on an earlier answer after a check fails, and can check again", async () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {})
    const status = jest.fn(checkedPages)
    show(issueDialog(), { status })
    await screen.findByTestId('set-sheet-picker')
    status.mockRejectedValueOnce(new Error('The set could not be reached.'))
    fireEvent.click(box(/A-101/))
    expect(await screen.findByText('The set could not be reached.', undefined, { timeout: 3000 })).toBeVisible()
    expect(screen.getByTestId('issue-set-confirm')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.getByTestId('issue-set-confirm')).toBeEnabled(), { timeout: 3000 })
    expect(screen.queryByText('The set could not be reached.')).toBeNull()
    quiet.mockRestore()
  })

  it('invalidates a check immediately for pending edits and fresh revisions, ignoring a late answer', async () => {
    let finish: (answer: EditorDataAnswer) => void = () => {}
    const status = jest.fn(checkedPages)
    const issue = jest.fn()
    const update = show(issueDialog(), { status, issue })
    const confirm = screen.getByTestId('issue-set-confirm')
    await waitFor(() => expect(confirm).toBeEnabled())
    update(issueDialog({ save: { ...baseProps.save, pending: 1 } }))
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    expect(issue).not.toHaveBeenCalled()
    status.mockImplementationOnce(() => new Promise((done) => { finish = done }))
    update(issueDialog())
    await settle()
    expect(status).toHaveBeenCalledTimes(2)
    update(issueDialog({ model: { ...model, revision: asRevision(6) } }))
    await act(async () => finish(ready({ revision: 5 })))
    expect(confirm).toBeDisabled()
    await settle()
    expect(confirm).toBeEnabled()
    update(issueDialog({ model: { ...model, revision: asRevision(7) } }))
    expect(confirm).toBeDisabled()
    await settle()
    expect(screen.getByText(/The saved set differs/)).toBeVisible()
    expect(confirm).toBeDisabled()
  })

  it('never checks or issues an unpicked replacement, and keeps sheet IDs opaque', async () => {
    const replacement = sheet('new', 'A-301', 'Roof')
    const special = sheet('all', first.number, first.title)
    const initial = { ...model, elements: { [special.id]: special, [second.id]: second } }
    const status = jest.fn(checkedPages)
    const issue = jest.fn(async () => reply({ status: 'refused', message: 'Refresh the issue.' }))
    const update = show(issueDialog({ model: initial }), { status, issue })
    await screen.findByTestId('set-sheet-picker')
    status.mockResolvedValueOnce(ready({ sheets: [page(special, 1)] }))
    update(issueDialog({ model: { ...initial, elements: { [special.id]: special, [replacement.id]: replacement } } }))
    expect(box(/A-301/)).not.toBeChecked()
    expect(screen.getByText(/Sheets .1 of 2/)).toBeVisible()
    await settle()
    expect(status).toHaveBeenLastCalledWith(expect.objectContaining({ sheets: ['all'] }))
    fireEvent.click(screen.getByTestId('issue-set-confirm'))
    expect(await screen.findByText('Refresh the issue.')).toBeVisible()
    expect(issue).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ sheets: ['all'] }) }))
    expect(screen.getByTestId('issue-set-confirm')).toBeDisabled()
  })

  it('lets the user fix a refused selection and blocks a comparison covering extra sheets', async () => {
    const status = jest.fn(checkedPages)
      .mockResolvedValueOnce(reply({ check: { status: 'refused', message: 'A-101 is held.' } }))
      .mockResolvedValueOnce(ready())
    show(issueDialog(), { status })
    expect(await screen.findByText('A-101 is held.')).toBeVisible()
    fireEvent.click(box(/A-101/))
    await settle()
    expect(screen.getByText(/The saved set differs/)).toBeVisible()
    expect(screen.getByTestId('issue-set-confirm')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await settle()
    expect(screen.getByTestId('issue-set-confirm')).toBeEnabled()
  })

  it('requires a fresh acknowledgement for a changed set and respects a loss of edit access', async () => {
    const status: EditorDrawingSetsPort['status'] = async ({ sheets }) => ready({
      comparison: { status: 'no_print' }, ...(sheets ? { sheets: [page(second, 1)] } : {}),
    })
    const update = show(issueDialog(), { status })
    const confirm = screen.getByTestId('issue-set-confirm')
    fireEvent.click(await screen.findByTestId('issue-accept-changes'))
    expect(confirm).toBeEnabled()
    fireEvent.click(box(/A-101/))
    await settle()
    expect(screen.getByTestId('issue-accept-changes')).not.toBeChecked()
    expect(confirm).toBeDisabled()
    fireEvent.click(screen.getByTestId('issue-accept-changes'))
    expect(confirm).toBeEnabled()
    update(issueDialog({ canIssue: false, blockedReason: 'View only' }))
    expect(confirm).toBeDisabled()
    expect(screen.getByText('View only')).toBeVisible()
  })

  it('locks edits during issue and never shows the previous model’s receipt on another branch', async () => {
    let finish: (answer: EditorDataAnswer) => void = () => {}
    const issue: EditorDrawingSetsPort['issue'] = () => new Promise((done) => { finish = done })
    const update = show(issueDialog(), { status: checkedPages, issue })
    await screen.findByTestId('set-sheet-picker')
    fireEvent.change(screen.getByLabelText('Rev'), { target: { value: 'B' } })
    fireEvent.click(screen.getByTestId('issue-set-confirm'))
    expect(screen.getByLabelText('Rev')).toBeDisabled()
    expect(screen.getByLabelText('Issue')).toBeDisabled()
    expect(box(/A-101/)).toBeDisabled()
    await act(async () => finish(reply({
      status: 'issued', message: 'Issued.', issueId: 'i', revision: 7, downloadUrl: '/i.pdf',
      sheets: [page(first, 1), page(second, 2)],
    })))
    expect(screen.getByTestId('drawing-set-receipt')).toBeVisible()
    update(issueDialog({ modelId: 'another' }))
    expect(screen.queryByTestId('drawing-set-receipt')).toBeNull()
    expect(await screen.findByLabelText('Rev')).toHaveValue('2')
  })
})
