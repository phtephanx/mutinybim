import { createLocalDataHost, jsonAnswer } from '../src/host/local-data'
import { EditorServiceUnavailableError, isEditorServiceUnavailable, unavailableWords } from '../src/host/unavailable'

describe("the standalone app's data host", () => {
  it('serves only what one computer can: the built-in library, title blocks, standalone hub adapters, and preferences kept for this visit', () => {
    const host = createLocalDataHost()
    expect(Object.keys(host).sort()).toEqual(['changeOrders', 'costSource', 'firmLibrary', 'layoutPrefs', 'responsibilities', 'routeDefaults', 'schedulePrefs', 'signing', 'titleBlocks', 'viewPrefs'])
    for (const absent of ['linkedModels', 'codeStudy', 'drawingSets', 'sheetImages', 'coordination', 'ifcExport'] as const) expect(host[absent]).toBeUndefined()
  })

  it('answers like a server: ok, status and the same body as JSON or text', async () => {
    const answer = jsonAnswer({ a: 1 }, 201)
    expect(answer.ok).toBe(true)
    expect(answer.status).toBe(201)
    await expect(answer.json()).resolves.toEqual({ a: 1 })
    await expect(answer.text()).resolves.toBe('{"a":1}')
    expect(jsonAnswer({}, 403).ok).toBe(false)
  })

  it('lists no firm title blocks and refuses to make one the default, in words', async () => {
    const { titleBlocks } = createLocalDataHost()
    await expect((await titleBlocks?.list())?.json()).resolves.toEqual({ choices: [], defaultId: null, canWrite: false })
    const refused = await titleBlocks?.makeDefault({ id: 'x' })
    expect(refused?.status).toBe(403)
    await expect(refused?.json()).resolves.toMatchObject({ error: expect.stringContaining('no firm library') })
  })

  it('has an empty firm scope, the built-in catalog to browse, and says why nothing can be published', async () => {
    const { firmLibrary } = createLocalDataHost()
    await expect((await firmLibrary?.listOfType({ scope: 'firm', type: 'class' }))?.json()).resolves.toEqual({ items: [] })
    const scopes = (await (await firmLibrary?.scopes())?.json()) as { scopes: { id: string }[]; capabilities: { scope: string; publish: boolean; reason: string }[] }
    expect(scopes.scopes.map((s) => s.id)).toEqual(['firm:local', 'builtin'])
    expect(scopes.capabilities.find((c) => c.scope === 'builtin')).toMatchObject({ scope: 'builtin', read: true, publish: false, reason: expect.stringContaining('no firm library') })
    const builtin = (await (await firmLibrary?.search({ scope: 'builtin', type: 'class' }))?.json()) as { items: { key: string }[] }
    expect(builtin.items.map((i) => i.key)).toContain('mep.water_heater')
    const publish = await firmLibrary?.publish({ scope: 'firm', item: {}, baseRevision: 0 })
    expect(publish?.status).toBe(403)
    await expect(publish?.json()).resolves.toMatchObject({ ok: false, code: 'read_only' })
    await expect((await firmLibrary?.scheduleTemplates())?.json()).resolves.toEqual({ canWrite: false, firm: [] })
  })

  describe('reusable details on this computer', () => {
    const drawing = (id: string) => ({ id, name: 'Typical pad footing', discipline: 'structure', category: 'Footings', widthMm: 600, heightMm: 300, items: [{ id: '001', kind: 'rect', points: [{ x: 0, y: 0 }, { x: 600, y: 300 }] }] })
    const detail = (id: string, definition: unknown = drawing(id)) => ({ type: 'detail_assembly', body: { id, revision: 1, key: id, name: 'Typical pad footing', discipline: 'structure', category: 'Footings', definition } })
    type Json = { ok?: boolean; code?: string; message?: string; items?: { id: string }[]; item?: { body: { id: string; definition?: { items: unknown[] } } }; scopes?: { id: string }[]; capabilities?: { scope: string; publish: boolean }[] }
    const read = async (a: Promise<{ json(): Promise<unknown> }> | undefined): Promise<Json> => (await (await a)?.json()) as Json

    it('keeps a saved detail in the firm library, lists it, reads its whole drawing back and offers it to every project', async () => {
      const { firmLibrary } = createLocalDataHost()
      const id = `firm:detail_assembly:persist-${Date.now()}`
      const saved = await firmLibrary?.publish({ scope: 'firm:local', item: detail(id), baseRevision: 0 })
      expect(saved?.status).toBe(200)
      const reopened = createLocalDataHost().firmLibrary
      expect((await read(reopened?.listOfType({ scope: 'firm:local', type: 'detail_assembly' }))).items?.map((i) => i.id)).toContain(id)
      const whole = await read(reopened?.get?.({ id, projectId: 'other-project' }))
      expect(whole.item?.body.definition?.items).toHaveLength(1)
      const scopes = await read(reopened?.scopes({ projectId: 'other-project' }))
      expect(scopes.capabilities?.find((c) => c.scope === 'firm:local')?.publish).toBe(true)
    })

    it('keeps a project detail in that project only', async () => {
      const { firmLibrary } = createLocalDataHost()
      const id = `project:detail_assembly:mine-${Date.now()}`
      const saved = await firmLibrary?.publish({ scope: 'project:p-one', item: detail(id), baseRevision: 0 })
      expect(saved?.status).toBe(200)
      expect((await read(firmLibrary?.scopes({ projectId: 'p-one' }))).scopes?.map((s) => s.id)).toContain('project:p-one')
      expect((await read(firmLibrary?.scopes({ projectId: 'p-two' }))).scopes?.map((s) => s.id)).not.toContain('project:p-one')
      expect((await read(firmLibrary?.listOfType({ scope: 'project:p-one', type: 'detail_assembly' }))).items?.map((i) => i.id)).toContain(id)
      expect((await read(firmLibrary?.listOfType({ scope: 'project:p-two', type: 'detail_assembly' }))).items ?? []).toEqual([])
    })

    it('does not overwrite an item that already has the id', async () => {
      const { firmLibrary } = createLocalDataHost()
      const id = `firm:detail_assembly:twice-${Date.now()}`
      expect((await firmLibrary?.publish({ scope: 'firm:local', item: detail(id), baseRevision: 0 }))?.status).toBe(200)
      const again = await firmLibrary?.publish({ scope: 'firm:local', item: detail(id), baseRevision: 0 })
      expect(again?.ok).toBe(false)
      expect(again?.status).toBe(409)
    })

    it('refuses a detail whose drawing is not valid, and any other kind of item', async () => {
      const { firmLibrary } = createLocalDataHost()
      const id = `firm:detail_assembly:bad-${Date.now()}`
      const bad = await firmLibrary?.publish({ scope: 'firm:local', item: detail(id, { id, name: 'x', widthMm: 1 }), baseRevision: 0 })
      expect(bad?.ok).toBe(false)
      expect((await read(firmLibrary?.listOfType({ scope: 'firm:local', type: 'detail_assembly' }))).items?.map((i) => i.id) ?? []).not.toContain(id)
      const other = await firmLibrary?.publish({ scope: 'firm:local', item: { type: 'class', body: {} }, baseRevision: 0 })
      expect(other?.status).toBe(403)
    })
  })

  it('keeps layout, schedule widths and Route defaults for this visit', async () => {
    const { layoutPrefs, schedulePrefs, routeDefaults } = createLocalDataHost()
    await layoutPrefs?.save({ surface: 'rail', collapsed: { levels: true }, widthPx: 300 }, { keepalive: false })
    await expect((await layoutPrefs?.read({}))?.json()).resolves.toEqual({ surfaces: [{ surface: 'rail', collapsed: { levels: true }, widthPx: 300 }] })

    await schedulePrefs?.opened({ projectId: 'demo', viewId: 'v1' }, {})
    await schedulePrefs?.saveColumnWidths({ projectId: 'demo', viewId: 'v1', columnWidths: { mark: 80 } })
    await expect((await schedulePrefs?.read({ projectId: 'demo', viewId: 'v1' }, {}))?.json()).resolves.toEqual({ viewId: 'v1', columnWidths: { mark: 80 }, frozenColumns: null, expandedRows: [], lastOpenedViewId: 'v1' })

    await routeDefaults?.save({ projectId: 'demo', domain: 'duct', scope: 'all', settings: { shape: 'round' } })
    const saved = (await (await routeDefaults?.save({ projectId: 'demo', domain: 'duct', scope: 'project', settings: { size: 12 } }))?.json()) as { defaults: { domain: string; effective: unknown }[] }
    expect(saved.defaults.find((d) => d.domain === 'duct')?.effective).toEqual({ shape: 'round', size: 12 })
    await routeDefaults?.save({ projectId: 'demo', domain: 'duct', scope: 'project', settings: null })
    const read = (await (await routeDefaults?.read({ projectId: 'demo' }))?.json()) as { defaults: { domain: string; thisProject: unknown }[] }
    expect(read.defaults.find((d) => d.domain === 'duct')?.thisProject).toBeNull()
  })

  it('starts empty for real models by default and only seeds Showcase fixtures when showcaseSeed is true', async () => {
    const clean = createLocalDataHost()
    const cleanOrders = (await (await clean.changeOrders?.list({ projectId: 'm-real-project' }, {}))?.json()) as { orders: unknown[] }
    const cleanAddressees = (await (await clean.changeOrders?.searchAddressees({ projectId: 'm-real-project', q: '' }, {}))?.json()) as { options: unknown[] }
    const cleanBooks = (await (await clean.costSource?.list({ projectId: 'm-real-project' }))?.json()) as { books: unknown[] }
    const cleanResp = (await (await clean.responsibilities?.list({ projectId: 'm-real-project' }, {}))?.json()) as { responsibilities: unknown[]; leads: unknown[] }
    expect(cleanOrders.orders).toEqual([])
    expect(cleanAddressees.options).toEqual([])
    expect(cleanBooks.books).toEqual([])
    expect(cleanResp.responsibilities).toEqual([])
    expect(cleanResp.leads).toEqual([])

    const seeded = createLocalDataHost(undefined, undefined, { showcaseSeed: true })
    const seededOrders = (await (await seeded.changeOrders?.list({ projectId: 'showcase-demo' }, {}))?.json()) as { orders: { id: string }[] }
    const seededBooks = (await (await seeded.costSource?.list({ projectId: 'showcase-demo' }))?.json()) as { books: { id: string }[] }
    const seededResp = (await (await seeded.responsibilities?.list({ projectId: 'showcase-demo' }, {}))?.json()) as { responsibilities: { id: string }[] }
    expect(seededOrders.orders.map((o) => o.id)).toEqual(['pco-campus-001', 'asr-campus-001'])
    expect(seededBooks.books.length).toBe(4)
    expect(seededResp.responsibilities.length).toBe(2)
  })
})

describe('"not available here"', () => {
  it('says what is missing, where, and what to do', () => {
    expect(unavailableWords('Linked models', { hostName: 'this computer', connectHint: null })).toBe("Linked models: not available here, because this computer doesn't provide it.")
    expect(unavailableWords('Linked models', { hostName: 'Acme', connectHint: 'Settings › Integrations' })).toContain('Connect it in Settings › Integrations')
    expect(unavailableWords('Export IFC', { hostName: 'MutinyBIM', connectHint: null })).toBe("Export IFC: not available here, because MutinyBIM doesn't provide it.")
    const err = new EditorServiceUnavailableError('The code study')
    expect(isEditorServiceUnavailable(err)).toBe(true)
    expect(err.message).toBe("The code study: not available here, because this app doesn't provide it.")
  })
})
