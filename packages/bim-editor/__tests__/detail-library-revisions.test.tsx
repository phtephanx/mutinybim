/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  DETAIL_SOURCE_FEATURE,
  asRevision,
  commandSchema,
  detailAssemblyCommands,
  detailLocalState,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type DetailAssemblyDef,
  type DetailSource,
  type DrawingItem,
  type ModelState,
  type Sheet,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { reviseDetailItem, type DetailAssemblyItem } from '@permitzip/bim-library'
import { createLocalDataHost } from '../src/host/local-data'
import { SheetContentLibraryDialog } from '../src/editor/views-sheets/SheetContentLibraryDialog'
import { DetailRevisionDialog } from '../src/editor/views-sheets/DetailRevisionDialog'
import { loadDetailLibrary, publishDetailRevision, readDetailStanding, saveReusableDetail, type DetailLibraryAccess } from '../src/editor/views-sheets/detail-library-client'

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') (globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
})

const DRAWING: DetailAssemblyDef = {
  id: 'drawn',
  name: 'Drawn',
  discipline: 'structure',
  category: 'Footings',
  widthMm: 1000,
  heightMm: 600,
  items: [
    { id: 'footing', kind: 'rect', points: [{ x: 0, y: 0 }, { x: 1000, y: 300 }], lineStyle: { weight: 'wide' } },
    { id: 'bars', kind: 'line', points: [{ x: 60, y: 60 }, { x: 940, y: 60 }], lineStyle: { weight: 'thin', pattern: 'dashed' } },
    { id: 'note', kind: 'text_note', at: { x: 700, y: 560 }, width: 80, text: '#5 EACH WAY', textSize: 3, leaders: [{ to: { x: 900, y: 60 }, arrow: 'dot' }] },
  ],
}

let counter = 0
const uid = (tag: string) => `${tag}-${Date.now()}-${++counter}`

function run(model: ModelState, command: Record<string, unknown> & { readonly type: string }): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)))
  if (!res.ok) throw new Error('error' in res ? res.error.message : 'command failed')
  return { ...res.model, revision: asRevision(model.revision + 1) }
}
const items = (m: ModelState, owner: string) => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === 'drawing_item' && e.ownerId === owner && !e.deleted)
const access = (projectId: string, host = createLocalDataHost()): DetailLibraryAccess => ({ port: host.firmLibrary, projectId })

function drawnModel(): { model: ModelState; view: ViewElement; sheet: Sheet } {
  let m: ModelState = { modelId: uid('model'), revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  m = run(m, { type: 'create_view', viewId: 'v1', name: 'Typical pad footing', viewType: 'detail', props: { scale: 20 } })
  m = run(m, { type: 'batch_edits', label: 'draw', commands: detailAssemblyCommands(DRAWING, { ownerId: 'v1', idPrefix: 'd', origin: { x: 4000, y: 2500 } }) })
  m = run(m, { type: 'create_sheet', sheetId: 'sheet-1', number: 'S-101', name: 'Details' })
  const view = m.elements.v1
  const sheet = m.elements['sheet-1']
  if (view?.kind !== 'view' || sheet?.kind !== 'sheet') throw new Error('setup')
  return { model: m, view, sheet }
}

/** Saves the drawn detail to the firm library, places it from the Content Library dialog, and returns the model with the placed copy. */
async function saveAndPlace(lib: DetailLibraryAccess): Promise<{ model: ModelState; placedViewId: string; itemId: string; scopeId: string }> {
  const { model, view, sheet } = drawnModel()
  const loaded = await loadDetailLibrary(lib)
  const scope = loaded.scopes.find((s) => s.kind === 'firm' && s.canPublish)
  if (!scope) throw new Error('no firm scope')
  const saved = await saveReusableDetail(lib, model, view.id, { name: uid('Typical pad footing'), discipline: 'structure', category: 'Footings', scope, defaultScale: 20 }, loaded.scopes)
  if (!saved.ok) throw new Error(saved.message)
  const submitted: Command[] = []
  const { unmount } = render(
    <SheetContentLibraryDialog getServerFeatures={() => [DETAIL_SOURCE_FEATURE]} sheet={sheet} model={model} submit={(c) => (submitted.push(c), null)} onClose={jest.fn()} onPlaced={jest.fn()} detailLibrary={lib} />,
  )
  await screen.findByTestId(`sheet-content-row-${saved.itemId}`)
  fireEvent.click(screen.getByTestId(`sheet-content-check-${saved.itemId}`))
  fireEvent.click(screen.getByTestId('sheet-content-library-place'))
  unmount()
  const batch = submitted[0]
  if (batch?.type !== 'batch_edits') throw new Error('expected a batch')
  let after = model
  for (const c of batch.commands) after = run(after, c as never)
  const created = batch.commands.find((c) => c.type === 'create_view')
  if (created?.type !== 'create_view') throw new Error('no view')
  return { model: after, placedViewId: created.viewId, itemId: saved.itemId, scopeId: scope.id }
}

/** The library's current item, republished by someone else as the next revision with an extra bar. */
async function publishNext(lib: DetailLibraryAccess, scopeId: string, itemId: string, extra = true): Promise<DetailAssemblyItem> {
  const loaded = await loadDetailLibrary(lib)
  const current = loaded.layers.find((l) => l.scope.id === scopeId)?.items.find((i) => i.id === itemId)
  if (!current) throw new Error('item missing')
  const def = current.definition as unknown as DetailAssemblyDef
  const next = reviseDetailItem(current, extra ? { ...def, items: [...def.items, { id: 'bars-extra', kind: 'line', points: [{ x: 60, y: 140 }, { x: 940, y: 140 }], lineStyle: { weight: 'thin', pattern: 'dashed' } }] } : def)
  const answer = await lib.port!.publish({ scope: scopeId, item: { type: 'detail_assembly', body: next }, baseRevision: current.revision })
  expect(answer.ok).toBe(true)
  const after = await loadDetailLibrary(lib)
  return after.layers.find((l) => l.scope.id === scopeId)!.items.find((i) => i.id === itemId)!
}

describe('Typical detail revisions and provenance', () => {
  it('records which library item and revision a placed detail came from, apart from its own identity, and keeps it through reopen and copy', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    const view = model.elements[placedViewId]
    if (view?.kind !== 'view') throw new Error('view')
    const source = view.props?.detailSource as DetailSource
    expect(source).toMatchObject({ itemId, scope: scopeId, revision: 1 })
    expect(source.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(view.id).not.toBe(source.itemId)
    expect(detailLocalState(model, placedViewId).state).toBe('unchanged')
    const reopened = JSON.parse(JSON.stringify(model)) as ModelState
    expect(detailLocalState(reopened, placedViewId).state).toBe('unchanged')
    const copied = run(model, { type: 'duplicate_view', viewId: placedViewId, newViewId: 'copy-view' })
    expect(detailLocalState(copied, 'copy-view')).toMatchObject({ state: 'unchanged', source: { itemId, revision: 1 } })
  })

  it('a detail placed from the built-in list has no library source recorded', async () => {
    const { model, view } = drawnModel()
    expect(detailLocalState(model, view.id).state).toBe('none')
    expect(await readDetailStanding(access(uid('p')), model, view.id)).toBeNull()
  })

  it('offers a newer revision without changing the placed copy, and the library is not changed by looking', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    const before = JSON.stringify(items(model, placedViewId))
    const next = await publishNext(lib, scopeId, itemId)
    expect(next.revision).toBe(2)
    const standing = await readDetailStanding(lib, model, placedViewId)
    expect(standing?.update).toMatchObject({ kind: 'newer', locallyModified: false, latest: { revision: 2 } })
    expect(JSON.stringify(items(model, placedViewId))).toBe(before)
    expect(detailLocalState(model, placedViewId).state).toBe('unchanged')
  })

  it('shows "Newer library revision available", keeps the current drawing when asked, and updates only when chosen, in one step', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    await publishNext(lib, scopeId, itemId)
    const view = model.elements[placedViewId] as ViewElement
    const submitted: Command[] = []
    const onClose = jest.fn()
    const onDone = jest.fn()
    render(<DetailRevisionDialog getServerFeatures={() => [DETAIL_SOURCE_FEATURE]} model={model} view={view} library={lib} submit={(c) => (submitted.push(c), null)} onClose={onClose} onDone={onDone} />)
    expect(await screen.findByTestId('detail-revision-state')).toHaveTextContent('Newer library revision available: revision 2')
    expect(screen.getByTestId('detail-revision-preview')).toBeInTheDocument()
    expect(screen.queryByTestId('detail-revision-modified')).toBeNull()
    fireEvent.click(screen.getByTestId('detail-revision-keep'))
    expect(onClose).toHaveBeenCalled()
    expect(submitted).toHaveLength(0)

    fireEvent.click(screen.getByTestId('detail-revision-update'))
    await waitFor(() => expect(submitted).toHaveLength(1))
    const batch = submitted[0]
    if (batch?.type !== 'batch_edits') throw new Error('one atomic batch (one undo step)')
    const updated = run(model, batch as never)
    expect(items(updated, placedViewId)).toHaveLength(items(model, placedViewId).length + 1)
    expect((updated.elements[placedViewId] as ViewElement).props?.detailSource).toMatchObject({ itemId, revision: 2 })
    expect(detailLocalState(updated, placedViewId).state).toBe('unchanged')
    expect(onDone).toHaveBeenCalledWith(expect.stringContaining('revision 2'))
    // The library still holds revision 2 exactly as published; the update only read it.
    const after = await readDetailStanding(lib, updated, placedViewId)
    expect(after?.update.kind).toBe('current')
  })

  it('warns that a locally changed copy will be replaced, and offers no silent replacement', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    const edited = run(model, { type: 'add_drawing_item', itemId: 'mine', ownerId: placedViewId, shape: 'line', points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] })
    await publishNext(lib, scopeId, itemId)
    const standing = await readDetailStanding(lib, edited, placedViewId)
    expect(standing?.update).toMatchObject({ kind: 'newer', locallyModified: true })
    const submitted: Command[] = []
    render(<DetailRevisionDialog getServerFeatures={() => [DETAIL_SOURCE_FEATURE]} model={edited} view={edited.elements[placedViewId] as ViewElement} library={lib} submit={(c) => (submitted.push(c), null)} onClose={jest.fn()} onDone={jest.fn()} />)
    expect(await screen.findByTestId('detail-revision-modified')).toHaveTextContent('Updating replaces those changes')
    expect(screen.getByTestId('detail-revision-update')).toHaveTextContent('Replace my changes and update')
    expect(submitted).toHaveLength(0)
    expect(items(edited, placedViewId).some((i) => i.id === 'mine')).toBe(true)
  })

  it('says so when the library no longer holds the detail, and changes nothing', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId } = await saveAndPlace(lib)
    const orphan = run(model, { type: 'set_view_properties', viewId: placedViewId, props: { detailSource: { ...((model.elements[placedViewId] as ViewElement).props?.detailSource as DetailSource), itemId: 'gone-from-library' } } })
    const standing = await readDetailStanding(lib, orphan, placedViewId)
    expect(standing?.update.kind).toBe('source_missing')
    render(<DetailRevisionDialog getServerFeatures={() => [DETAIL_SOURCE_FEATURE]} model={orphan} view={orphan.elements[placedViewId] as ViewElement} library={lib} submit={() => null} onClose={jest.fn()} onDone={jest.fn()} />)
    expect(await screen.findByTestId('detail-revision-state')).toHaveTextContent('no longer has this detail')
    expect(screen.queryByTestId('detail-revision-update')).toBeNull()
  })

  it('says nothing is known, rather than "missing", when the library cannot be read', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId } = await saveAndPlace(lib)
    const standing = await readDetailStanding({ port: undefined, projectId: 'x' }, model, placedViewId)
    expect(standing?.update.kind).toBe('unavailable')
  })

  it('still finds the source and offers the update from another project, through the shared firm library', async () => {
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(access(uid('first')))
    const other = access(uid('second'))
    await publishNext(other, scopeId, itemId)
    expect((await readDetailStanding(other, model, placedViewId))?.update).toMatchObject({ kind: 'newer', latest: { revision: 2 } })
  })

  it('saves a changed copy as the next revision, refuses when the library moved on, and never overwrites the newer one', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    const edited = run(model, { type: 'add_drawing_item', itemId: 'mine', ownerId: placedViewId, shape: 'line', points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] })

    // Someone else publishes revision 2 first: this copy is based on 1, so saving is refused and revision 2 stays.
    await publishNext(lib, scopeId, itemId)
    const refused = await publishDetailRevision(lib, edited, placedViewId)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.message).toMatch(/already has revision 2/)
    const stillTwo = (await loadDetailLibrary(lib)).layers.find((l) => l.scope.id === scopeId)!.items.find((i) => i.id === itemId)!
    expect(stillTwo.revision).toBe(2)

    // A copy based on the library's current revision can be saved as revision 3, and then reads as current.
    const lib2 = access(uid('p2'))
    const fresh = await saveAndPlace(lib2)
    const edited2 = run(fresh.model, { type: 'add_drawing_item', itemId: 'mine', ownerId: fresh.placedViewId, shape: 'line', points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] })
    const ok = await publishDetailRevision(lib2, edited2, fresh.placedViewId)
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.source.revision).toBe(2)
    const linked = run(edited2, { type: 'set_view_properties', viewId: fresh.placedViewId, props: { detailSource: ok.source } })
    expect(detailLocalState(linked, fresh.placedViewId).state).toBe('unchanged')
    expect((await readDetailStanding(lib2, linked, fresh.placedViewId))?.update.kind).toBe('current')
    await waitFor(() => expect(ok.message).toMatch(/revision 2/))
  })

  it('rejects a stale publication acknowledgement, a conflicting source and a revoked save', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId } = await saveAndPlace(lib)
    const edited = run(model, { type: 'add_drawing_item', itemId: 'mine', ownerId: placedViewId, shape: 'line', points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] })
    const publish = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => JSON.stringify({ ok: true }) }))
    const stale = { ...lib, port: { ...lib.port!, publish } }
    const source = (edited.elements[placedViewId] as ViewElement).props!.detailSource!
    const conflicting = run(edited, { type: 'set_view_properties', viewId: placedViewId, props: { detailSource: { ...source, contentHash: 'sha256:' + '0'.repeat(64) } } })
    expect((await publishDetailRevision(stale, conflicting, placedViewId)).ok).toBe(false)
    expect((await publishDetailRevision(stale, edited, placedViewId, () => false)).ok).toBe(false)
    expect(publish).not.toHaveBeenCalled()
    expect(await publishDetailRevision(stale, edited, placedViewId)).toMatchObject({ ok: false, message: expect.stringContaining('not relinked') })
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('disables writes on older hosts and rechecks local edits and library changes before updating', async () => {
    const lib = access(uid('p'))
    const { model, placedViewId, itemId, scopeId } = await saveAndPlace(lib)
    await publishNext(lib, scopeId, itemId)
    const edited = run(model, { type: 'add_drawing_item', itemId: 'mine', ownerId: placedViewId, shape: 'line', points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] })
    const submit = jest.fn(() => null)
    const props = { model, view: model.elements[placedViewId] as ViewElement, library: lib, submit, onClose: jest.fn(), onDone: jest.fn() }
    const ui = render(<DetailRevisionDialog {...props} getServerFeatures={() => []} />)
    expect(await screen.findByTestId('detail-revision-update')).toBeDisabled()
    ui.rerender(<DetailRevisionDialog {...props} model={edited} getServerFeatures={() => [DETAIL_SOURCE_FEATURE]} />)
    expect(screen.queryByTestId('detail-revision-update')).toBeNull()
    expect(await screen.findByTestId('detail-revision-update')).toHaveTextContent('Replace my changes')
    await publishNext(lib, scopeId, itemId, false)
    fireEvent.click(screen.getByTestId('detail-revision-update'))
    expect(await screen.findByTestId('detail-revision-error')).toHaveTextContent('changed')
    expect(submit).not.toHaveBeenCalled()
  })

  it('the Content Library dialog places a firm detail with its source recorded, in the same single batch', async () => {
    const { model, placedViewId } = await saveAndPlace(access(uid('p')))
    expect((model.elements[placedViewId] as ViewElement).props?.detailSource).toBeDefined()
  })
})
