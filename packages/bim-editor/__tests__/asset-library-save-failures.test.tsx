/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PackSet } from '@permitzip/bim-kernel/packs'
import type { EditorHost } from '@permitzip/bim-editor-host'
import { AssetLibraryPanel, type AssetLibraryPanelProps } from '../src/editor/architecture/AssetLibraryPanel'
import { EditorHostProvider } from '../src/host/context'
import { createLocalEditorHost } from '../src/host/local'

/**
 * A material or 3D asset the library server didn't save must say so, stay
 * usable, and be easy to send again. The fake server keeps rows the way the
 * dev server does: by ID, with files stored by their hash.
 */

type Reply = { readonly status: number; readonly body: unknown } | 'drop'
interface Sent { readonly route: string; readonly headers: Readonly<Record<string, string>>; readonly body: unknown }

// Exercise the library rows in isolation instead of rendering every installed pack on each retry.
const packs = PackSet.create([])
const HASH = 'a'.repeat(64)
const FILE_URL = `/api/library/blobs/${HASH}.glb`

function fakeServer() {
  const rows = { materials: new Map<string, unknown>(), assets: new Map<string, unknown>() }
  const sent: Sent[] = []
  /** The next answer for a route, instead of the normal one. */
  const next = new Map<string, Reply | Promise<Reply>>()
  const answer = async (url: string, init?: RequestInit): Promise<Reply> => {
    const route = url.replace('/api/library/', '')
    if (route !== 'blobs' && route !== 'materials' && route !== 'assets') throw new Error(`Unexpected request to ${url}`)
    if (init?.method !== 'POST') return { status: 200, body: route === 'blobs' ? {} : { [route]: [...rows[route].values()] } }
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    sent.push({ route, headers: Object.fromEntries(new Headers(init.headers)), body })
    const planned = next.get(route)
    next.delete(route)
    if (planned) return planned
    if (route === 'blobs') return { status: 201, body: { key: `${HASH}.glb`, sha256: HASH, url: FILE_URL } }
    const kind = route === 'materials' ? 'material' : 'asset'
    const row = (body as Record<string, { id: string }>)[kind]
    if (!row) return { status: 400, body: { error: 'Nothing to save.' } }
    rows[route].set(row.id, row)
    return { status: 201, body: { [kind]: row } }
  }
  const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    const reply = await answer(url, init)
    if (reply === 'drop') throw new TypeError('Failed to fetch')
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body, text: async () => JSON.stringify(reply.body) }
  })
  return { rows, sent, next, fetchMock }
}

let server: ReturnType<typeof fakeServer>
let host: EditorHost
let saved: jest.SpyInstance
const realFetch = globalThis.fetch
const setFetch = (value: unknown) => Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value })

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  server = fakeServer()
  setFetch(server.fetchMock)
  host = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: 'sample', displayName: 'Sample User' })
  saved = jest.spyOn(host.notify, 'success').mockImplementation(() => 0)
})

afterEach(() => {
  setFetch(realFetch)
  jest.restoreAllMocks()
})

async function open(tab: 'materials' | 'assets', props: Partial<AssetLibraryPanelProps> = {}) {
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<EditorHostProvider host={host}><AssetLibraryPanel packSet={packs} activeTab={tab} {...props} /></EditorHostProvider>)
  })
  return view
}

const click = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el)
  })
}

async function addMaterial(name = 'Reclaimed Oak') {
  if (!screen.queryByTestId('material-author-dialog')) await click(screen.getByTestId('asset-library-new-material-btn'))
  fireEvent.change(screen.getByTestId('material-author-name'), { target: { value: name } })
  await click(screen.getByTestId('material-author-submit'))
}

async function addAsset(filename = 'drafting-stool.glb', name = 'Drafting Stool') {
  await click(screen.getByTestId('asset-library-upload-glb-toggle'))
  const bytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0])
  // Use the browser's promise-based file read even when jsdom offers only FileReader.
  const file = new File([bytes], filename)
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.slice().buffer })
  }
  await act(async () => {
    fireEvent.change(screen.getByTestId('glb-upload-input'), { target: { files: [file] } })
  })
  expect(screen.getByTestId('glb-upload-staged-file')).toHaveTextContent(filename)
  fireEvent.change(screen.getByTestId('glb-upload-name'), { target: { value: name } })
  await click(screen.getByTestId('glb-upload-submit'))
}

const OUT_OF_SPACE: Reply = { status: 500, body: { error: 'The library is out of disk space.' } }

const failures = [
  ['a material on a dropped connection', 'materials', 'materials', 'drop', /Couldn't reach the app to save the material/],
  ['a material the server fails on', 'materials', 'materials', OUT_OF_SPACE, /out of disk space/],
  ['a material the server never confirms', 'materials', 'materials', { status: 200, body: {} }, /didn't confirm it/],
  ['an asset on a dropped connection', 'assets', 'blobs', 'drop', /Couldn't reach the app to upload/],
  ['an asset whose upload the server fails on', 'assets', 'blobs', OUT_OF_SPACE, /out of disk space/],
  ['a material missing its color', 'materials', 'materials', { status: 201, body: { material: { id: 'x', name: 'Reclaimed Oak' } } }, /didn't confirm it/],
  ['an asset whose upload has no hash', 'assets', 'blobs', { status: 201, body: { url: FILE_URL } }, /didn't confirm it/],
  ['an asset whose upload has conflicting hashes', 'assets', 'blobs', { status: 201, body: { url: FILE_URL, sha256: HASH, blob: { sha256: '9'.repeat(64) } } }, /didn't confirm it/],
  ['an asset with a different file', 'assets', 'assets', { status: 201, body: { asset: { id: 'x', name: 'Drafting Stool', uri: FILE_URL + '.other.glb' } } }, /didn't confirm it/],
  ['an asset whose upload reply has no address', 'assets', 'blobs', { status: 201, body: { ok: true } }, /upload the \.glb file: the server's answer didn't confirm it/],
  ['an asset whose upload reply has an unsafe address', 'assets', 'blobs', { status: 201, body: { url: 'javascript:alert(1)', sha256: HASH } }, /didn't confirm it/],
  ['an asset whose upload reply has an unusable hash', 'assets', 'blobs', { status: 201, body: { url: FILE_URL, sha256: 'bad' } }, /didn't confirm it/],
  ['an asset the server uploads but fails to register', 'assets', 'assets', { status: 500, body: {} }, /Couldn't save the asset to the library \(error 500\)/],
  ['an asset the server registers under another name', 'assets', 'assets', { status: 201, body: { asset: { id: 'x', name: 'Other', uri: FILE_URL } } }, /didn't confirm it/],
] as const satisfies readonly (readonly [string, 'materials' | 'assets', string, Reply, RegExp])[]

describe('Library saves that fail', () => {
  it.each(failures)('says so for %s, keeps it usable and saves it once on Try again', async (_what, tab, route, reply, reason) => {
    server.next.set(route, reply)
    await open(tab)
    await (tab === 'materials' ? addMaterial() : addAsset())
    const [name, card, id] = tab === 'materials'
      ? ['Reclaimed Oak', 'material-card-custom.reclaimed_oak', 'custom.reclaimed_oak']
      : ['Drafting Stool', 'asset-card-custom.drafting_stool', 'custom.drafting_stool']

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(`Not saved to the libraryYou can use it here until you reload or close this page.${name}:`)
    expect(alert.textContent).toMatch(reason)
    expect(screen.getByTestId(card)).toBeInTheDocument()
    expect(screen.queryByTestId('material-author-dialog')).toBeNull()
    expect(screen.queryByTestId('glb-upload-section')).toBeNull()
    expect(server.rows[tab].size).toBe(0)

    await click(screen.getByRole('button', { name: `Try again for ${name}` }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId(card)).toBeInTheDocument()
    expect([...server.rows[tab].keys()]).toEqual([id])
    if (tab === 'assets') expect(server.rows.assets.get(id)).toMatchObject({ uri: FILE_URL })
    expect(saved).toHaveBeenCalledWith(`Saved ${name} to the library.`)
  })

  it('does not make a second row when the first save landed but its reply was lost', async () => {
    const { fetchMock } = server
    setFetch(async (url: string, init?: RequestInit) => {
      const res = await fetchMock(url, init)
      if (init?.method === 'POST') throw new TypeError('Failed to fetch')
      return res
    })
    await open('materials')
    await addMaterial()
    expect(server.rows.materials.size).toBe(1)
    setFetch(fetchMock)
    await click(screen.getByRole('button', { name: /Try again/ }))
    expect(server.sent).toHaveLength(2)
    expect(server.sent[1]?.body).toEqual(server.sent[0]?.body)
    expect(server.rows.materials.size).toBe(1)
  })

  it('keeps the warning up while Try again keeps failing', async () => {
    server.next.set('materials', 'drop')
    await open('materials')
    await addMaterial()
    server.next.set('materials', OUT_OF_SPACE)
    await click(screen.getByRole('button', { name: /Try again/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('Reclaimed Oak: The library is out of disk space.')
    expect(saved).not.toHaveBeenCalled()
  })

  it('keeps the item and Try again when the Library is closed and opened again', async () => {
    server.next.set('assets', 'drop')
    const view = await open('assets')
    await addAsset()
    view.unmount()
    await open('assets')
    expect(screen.getByRole('alert')).toHaveTextContent('Drafting Stool')
    expect(screen.getByTestId('asset-card-custom.drafting_stool')).toBeInTheDocument()
    await click(screen.getByRole('button', { name: /Try again/ }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(server.rows.assets.size).toBe(1)
  })

  it('keeps an item whose retry finishes after the Library was closed and opened again', async () => {
    server.next.set('materials', 'drop')
    const view = await open('materials')
    await addMaterial()
    let finish!: (reply: Reply) => void
    server.next.set('materials', new Promise<Reply>((resolve) => { finish = resolve }))
    await click(screen.getByRole('button', { name: /Try again/ }))
    view.unmount()
    await open('materials') // Reads the server's list before the save lands.
    expect(screen.getByRole('button', { name: 'Saving Reclaimed Oak' })).toBeDisabled()
    await act(async () => finish({ status: 201, body: { material: { id: 'custom.reclaimed_oak', name: 'Reclaimed Oak', color: '#998866' } } }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('material-card-custom.reclaimed_oak')).toBeInTheDocument()
  })

  it('does not offer an item to a different library server, or where there is none', async () => {
    server.next.set('materials', 'drop')
    const view = await open('materials')
    await addMaterial()
    view.unmount()
    const none = await open('materials', { libraryApiBase: null })
    expect(screen.queryByRole('alert')).toBeNull()
    none.unmount()
    await open('materials')
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('keeps items with their own server when a panel without a host changes servers', async () => {
    server.next.set('materials', 'drop')
    const panel = (base: string | null) => <AssetLibraryPanel packSet={packs} activeTab="materials" libraryApiBase={base} />
    let view!: ReturnType<typeof render>
    await act(async () => { view = render(panel('/api/library')) })
    await addMaterial()
    for (const base of ['/api/library/other', null]) {
      await act(async () => { view.rerender(panel(base)) })
      expect(screen.queryByTestId('asset-library-unsaved')).toBeNull()
      expect(screen.queryByTestId('material-card-custom.reclaimed_oak')).toBeNull()
      if (base) expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't reach the app to load/)
      else expect(screen.queryByRole('alert')).toBeNull()
    }
    await act(async () => { view.rerender(panel('/api/library')) })
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('shows a readable list when the other list contains an invalid definition', async () => {
    server.rows.assets.set('bad', { id: 'bad', name: 'Invalid', uri: 'javascript:alert(1)' })
    server.rows.materials.set('oak', { id: 'oak', name: 'Oak', color: '#998866' })
    await open('materials')
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load visual assets")
    expect(screen.getByTestId('material-card-oak')).toHaveTextContent('Oak')
    expect(screen.queryByTestId('asset-library-unsaved')).toBeNull()
  })

  it('takes an unsaved item off the list on Remove', async () => {
    server.next.set('materials', 'drop')
    await open('materials')
    await addMaterial()
    await click(screen.getByRole('button', { name: /Remove Reclaimed Oak/ }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('material-card-custom.reclaimed_oak')).toBeNull()
  })

  it('never lets an older version land on top of a newer one', async () => {
    server.next.set('materials', 'drop')
    await open('materials')
    await addMaterial()
    let finish!: (reply: Reply) => void
    server.next.set('materials', new Promise<Reply>((resolve) => { finish = resolve }))
    await click(screen.getByRole('button', { name: /Try again/ }))
    expect(screen.getByRole('button', { name: 'Saving Reclaimed Oak' })).toBeDisabled()

    await click(screen.getByTestId('asset-library-new-material-btn'))
    fireEvent.change(screen.getByTestId('material-author-color'), { target: { value: '#112233' } })
    await addMaterial()
    expect(server.sent).toHaveLength(2)
    await act(async () => finish(OUT_OF_SPACE))
    await waitFor(() => expect(server.sent).toHaveLength(3))
    expect(server.rows.materials.get('custom.reclaimed_oak')).toMatchObject({ color: '#112233' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('Library saves the server refuses', () => {
  const refusal: Reply = { status: 403, body: { error: 'Shared library publishing is unavailable.' } }

  it.each(['materials', 'assets'] as const)('keep the %s form filled in, and offer no Try again', async (tab) => {
    server.next.set(tab === 'materials' ? 'materials' : 'blobs', refusal)
    await open(tab)
    await (tab === 'materials' ? addMaterial() : addAsset())
    const [error, field, card, submit] = tab === 'materials'
      ? ['material-author-error', 'material-author-name', 'material-card-custom.reclaimed_oak', 'material-author-submit']
      : ['glb-upload-error', 'glb-upload-name', 'asset-card-custom.drafting_stool', 'glb-upload-submit']

    expect(screen.getByTestId(error)).toHaveTextContent('Shared library publishing is unavailable.')
    expect(screen.getByTestId(field)).toHaveValue(tab === 'materials' ? 'Reclaimed Oak' : 'Drafting Stool')
    expect(screen.getByTestId('asset-library-unsaved')).toHaveTextContent('Shared library publishing is unavailable.')
    expect(screen.queryByText('Try again')).toBeNull()
    expect(screen.queryByTestId(card)).toBeNull()
    expect(screen.getByTestId('asset-library-unsaved')).not.toHaveTextContent('You can use')

    await click(screen.getByTestId(submit))
    expect(screen.queryByTestId('asset-library-unsaved')).toBeNull()
    expect(screen.queryByTestId(field)).toBeNull()
    expect(server.rows[tab].size).toBe(1)
  })

  it('replace the refused item when the form is saved under a corrected name', async () => {
    server.next.set('materials', { status: 400, body: { error: 'Pick a shorter name.' } })
    await open('materials')
    await addMaterial('Reclaimed Oak From The Old Barn')
    await addMaterial('Barn Oak')
    expect(screen.queryByTestId('asset-library-unsaved')).toBeNull()
    expect(screen.queryByTestId('material-card-custom.reclaimed_oak_from_the_old_barn')).toBeNull()
    expect(screen.getByTestId('material-card-custom.barn_oak')).toBeInTheDocument()
  })

  it.each(['hiding the upload', 'changing tabs'])('keep the refused item when %s threw its form away', async (how) => {
    server.next.set('blobs', { status: 400, body: { error: 'Pick a shorter file name.' } })
    const view = await open('assets')
    await addAsset()
    if (how === 'hiding the upload') await click(screen.getByTestId('asset-library-upload-glb-toggle'))
    else {
      const show = (tab: 'materials' | 'assets') => act(async () => { view.rerender(<EditorHostProvider host={host}><AssetLibraryPanel packSet={packs} activeTab={tab} /></EditorHostProvider>) })
      await show('materials')
      await show('assets')
      await click(screen.getByTestId('asset-library-upload-glb-toggle'))
    }
    await addAsset('lamp.glb', 'Lamp')
    expect(screen.getByTestId('asset-card-custom.lamp')).toBeInTheDocument()
    expect(screen.getByTestId('asset-card-custom.drafting_stool')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Drafting Stool')
  })

  it('offer Try again while the same file is still being uploaded', async () => {
    server.next.set('blobs', { status: 409, body: { error: 'Not enough space or this upload is still pending.' } })
    await open('assets')
    await addAsset()
    expect(screen.getByRole('button', { name: /Try again/ })).toBeEnabled()
  })

  it.each([401, 429])('offer Try again after a %i, which passes once the person signs in or waits', async (status) => {
    server.next.set('materials', { status, body: { error: 'Not now.' } })
    await open('materials')
    await addMaterial()
    expect(screen.getByRole('button', { name: /Try again/ })).toBeEnabled()
  })
})

describe('Library saves that need no warning', () => {
  it('leave a form opened for another file alone when an earlier upload finishes', async () => {
    let finish!: (reply: Reply) => void
    server.next.set('blobs', new Promise<Reply>((resolve) => { finish = resolve }))
    await open('assets')
    await addAsset()
    await click(screen.getByTestId('asset-library-upload-glb-toggle'))
    await click(screen.getByTestId('asset-library-upload-glb-toggle'))
    fireEvent.change(screen.getByTestId('glb-upload-name'), { target: { value: 'Lamp' } })
    await act(async () => finish({ status: 201, body: { sha256: HASH, url: FILE_URL } }))
    await waitFor(() => expect(server.rows.assets.size).toBe(1))
    expect(screen.getByTestId('glb-upload-name')).toHaveValue('Lamp')
  })

  it('saves a material and an asset without one', async () => {
    const view = await open('materials')
    await addMaterial()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('material-author-dialog')).toBeNull()
    view.unmount()
    await open('assets')
    await addAsset('椅子.glb')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('asset-card-custom.drafting_stool')).toBeInTheDocument()
    expect(server.sent.map((s) => s.route)).toEqual(['materials', 'blobs', 'assets'])
    // A header can't hold the name as typed: a real browser throws before sending it.
    expect(server.sent[1]?.headers['x-filename']).toBe(encodeURIComponent('椅子.glb'))
    expect(server.sent[2]?.body).toMatchObject({ scope: 'personal', blobSha256: HASH, asset: { uri: FILE_URL } })
  })

  it('keeps a saved item when the server’s list was read before it and arrives after', async () => {
    let arrive!: () => void
    const waiting = new Promise<void>((resolve) => { arrive = resolve })
    const { fetchMock } = server
    setFetch(async (url: string, init?: RequestInit) => {
      const res = await fetchMock(url, init)
      if (init?.method !== 'POST') await waiting
      return res
    })
    await open('materials')
    await addMaterial()
    await act(async () => arrive())
    expect(screen.getByTestId('material-card-custom.reclaimed_oak')).toBeInTheDocument()
  })

  it('shows a saved item as the server has it once the Library is opened again', async () => {
    const view = await open('materials')
    await addMaterial()
    server.rows.materials.set('custom.reclaimed_oak', { id: 'custom.reclaimed_oak', name: 'Reclaimed Oak', color: '#112233' })
    view.unmount()
    await open('materials')
    expect(screen.getByTestId('material-card-custom.reclaimed_oak')).toHaveTextContent('#112233')
  })

  it.each(['materials', 'assets'] as const)('shows one card when the server keeps one of the %s under its own ID', async (tab) => {
    const [name, kind, id] = tab === 'materials' ? ['Reclaimed Oak', 'material', 'custom.reclaimed_oak'] : ['Drafting Stool', 'asset', 'custom.drafting_stool']
    const row = { id: 'server-7', name, color: '#8b5a2b', uri: FILE_URL }
    server.next.set(tab, { status: 201, body: { [kind]: row } })
    const view = await open(tab)
    await (tab === 'materials' ? addMaterial() : addAsset())
    if (tab === 'materials') expect(screen.getByTestId('material-card-server-7')).toHaveTextContent(row.color.toUpperCase())
    server.rows[tab].set(row.id, row)
    view.unmount()
    await open(tab)
    expect(screen.getByTestId(`${kind}-card-server-7`)).toHaveTextContent(name)
    expect(screen.queryByTestId(`${kind}-card-${id}`)).toBeNull()
  })

  it('passes on the hash the hosted store keeps under `blob`', async () => {
    server.next.set('blobs', { status: 201, body: { blob: { sha256: HASH }, url: FILE_URL, deduplicated: false } })
    await open('assets')
    await addAsset()
    expect(server.sent[1]?.body).toMatchObject({ blobSha256: HASH })
  })

  it('stays quiet and sends nothing without a library server', async () => {
    const view = await open('materials', { libraryApiBase: null })
    await addMaterial()
    expect(screen.getByTestId('material-card-custom.reclaimed_oak')).toBeInTheDocument()
    view.unmount()
    await open('assets', { libraryApiBase: null })
    await addAsset()
    expect(screen.getByTestId('asset-card-custom.drafting_stool')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(server.fetchMock).not.toHaveBeenCalled()
  })

  it('leaves saving to a host that brings its own', async () => {
    const onCreateMaterial = jest.fn(async () => {})
    const onUploadVisualAsset = jest.fn(async () => {})
    const view = await open('materials', { onCreateMaterial })
    await addMaterial()
    view.unmount()
    await open('assets', { onUploadVisualAsset })
    await addAsset()
    expect(onCreateMaterial).toHaveBeenCalledTimes(1)
    expect(onUploadVisualAsset).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(server.sent).toEqual([])
  })

  it.each(['materials', 'assets'] as const)('shows a host’s own %s error in the form, with no library warning', async (tab) => {
    const reject = async () => { throw new Error('The firm library is read-only.') }
    await open(tab, tab === 'materials' ? { onCreateMaterial: reject } : { onUploadVisualAsset: reject })
    await (tab === 'materials' ? addMaterial() : addAsset())
    expect(screen.getByTestId(tab === 'materials' ? 'material-author-error' : 'glb-upload-error')).toHaveTextContent('The firm library is read-only.')
    expect(screen.queryByTestId('asset-library-unsaved')).toBeNull()
    expect(screen.queryByTestId(/^(material|asset)-card-custom/)).toBeNull()
  })
})
