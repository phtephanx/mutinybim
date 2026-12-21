/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { commandRequestSchema, planCommit, siteOf, type DemElevationGrid, type SiteContextProviderBundle } from '@permitzip/bim-kernel'
import { commit, modelOf, rect, tryCommit } from '../../bim-kernel/__tests__/q7-fixtures'
import { siteContextImportCommand } from '../src/editor/lighting/site-context-import-command'
import type { EditorDataAnswer, EditorSiteContextPort } from '@permitzip/bim-editor-host'
import {
  SiteContextImportDialog,
  type SiteContextApplyPayload,
} from '../src/editor/lighting/SiteContextImportDialog'

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') {
    ;(globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  }
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

function openSiteContextDialog() {
  fireEvent.click(screen.getByTestId('site-context-trigger'))
  return screen.getByTestId('site-context-dialog')
}

function activateTab(testId: string) {
  const trigger = screen.getByTestId(testId)
  fireEvent.mouseDown(trigger, { button: 0 })
  fireEvent.click(trigger)
}

function makeJsonAnswer(body: unknown, status = 200): EditorDataAnswer {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

const SF_BOUNDS = {
  south: 37.7739,
  west: -122.4208,
  north: 37.7759,
  east: -122.418,
} as const

const MOCK_DEM_GRID: DemElevationGrid = {
  cols: 3,
  rows: 3,
  boundsWgs84: SF_BOUNDS,
  elevationsM: [15.2, 15.0, 14.8, 14.9, 14.5, 14.2, 14.4, 14.0, 13.8],
}

const MOCK_PROVIDER_BUNDLE: SiteContextProviderBundle = {
  buildingsGeoJson: {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'bldg-east',
        properties: { name: 'East Office', height: '18 m' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-122.419, 37.7748],
              [-122.4187, 37.7748],
              [-122.4187, 37.775],
              [-122.419, 37.775],
              [-122.419, 37.7748],
            ],
          ],
        },
      },
      {
        type: 'Feature',
        id: 'bldg-west',
        properties: { name: 'West Annex', 'building:levels': 4 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-122.4201, 37.7748],
              [-122.4198, 37.7748],
              [-122.4198, 37.775],
              [-122.4201, 37.775],
              [-122.4201, 37.7748],
            ],
          ],
        },
      },
    ],
  },
  demGrid: MOCK_DEM_GRID,
  imagery: {
    uri: 'https://tiles.example.test/sf-ortho.png',
    boundsWgs84: SF_BOUNDS,
    opacity: 0.9,
  },
  provider: 'osm-overture',
  attribution: '© OpenStreetMap contributors',
}

const SAMPLE_IMPORT_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'origin-parcel',
      properties: { name: 'Subject Parcel Footprint', height: '12 m' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-74.00602, 40.71279],
            [-74.00594, 40.71279],
            [-74.00594, 40.71285],
            [-74.00602, 40.71285],
            [-74.00602, 40.71279],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'north-tower',
      properties: { name: 'North Context Tower', height: '24 m' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-74.00615, 40.71325],
            [-74.00585, 40.71325],
            [-74.00585, 40.71345],
            [-74.00615, 40.71345],
            [-74.00615, 40.71325],
          ],
        ],
      },
    },
  ],
})

describe('SiteContextImportDialog', () => {
  it('opens the dialog from the trigger pre-populated with initial site coordinates', () => {
    render(
      <SiteContextImportDialog
        initialLatitudeDeg={37.7749}
        initialLongitudeDeg={-122.4194}
        initialTrueNorthDeg={12.5}
        defaultRadiusM={200}
        onApply={jest.fn()}
      />,
    )

    expect(screen.queryByTestId('site-context-dialog')).toBeNull()
    const trigger = screen.getByTestId('site-context-trigger')
    expect(trigger).toHaveTextContent('Site Context')

    const dialog = openSiteContextDialog()
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByTestId('site-context-tab-fetch')).toBeInTheDocument()
    expect(within(dialog).getByTestId('site-context-tab-geojson')).toBeInTheDocument()
    expect(within(dialog).getByTestId('site-context-lat')).toHaveValue(37.7749)
    expect(within(dialog).getByTestId('site-context-lon')).toHaveValue(-122.4194)
    expect(within(dialog).getByTestId('site-context-north')).toHaveValue(12.5)
    expect(within(dialog).getByTestId('site-context-radius')).toHaveValue(200)
    expect(within(dialog).getByTestId('site-context-apply')).toBeDisabled()
  })

  it('fetches via siteContextPort, shows preview counts, and applies parsed massing, imagery, and DEM', async () => {
    const fetchContext = jest.fn<
      ReturnType<EditorSiteContextPort['fetchContext']>,
      Parameters<EditorSiteContextPort['fetchContext']>
    >(async () => makeJsonAnswer(MOCK_PROVIDER_BUNDLE))
    const siteContextPort: EditorSiteContextPort = { fetchContext }
    const onApply = jest.fn<void, [SiteContextApplyPayload]>()

    render(
      <SiteContextImportDialog
        initialOrigin={{
          latitudeDeg: 37.77490049,
          longitudeDeg: -122.41940049,
          trueNorthDeg: 370,
          elevationMm: 12000,
        }}
        siteContextPort={siteContextPort}
        onApply={onApply}
      />,
    )

    openSiteContextDialog()
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))

    const preview = await screen.findByTestId('site-context-preview')
    expect(fetchContext).toHaveBeenCalledTimes(1)
    expect(fetchContext).toHaveBeenCalledWith({
      latitudeDeg: 37.7749,
      longitudeDeg: -122.4194,
      radiusM: 150,
      layers: ['buildings', 'terrain', 'imagery'],
      elevationMm: 12000,
    }, { signal: expect.any(AbortSignal) })

    expect(within(preview).getByTestId('site-context-preview-buildings')).toHaveTextContent(
      '2 buildings',
    )
    expect(within(preview).getByTestId('site-context-preview-dem')).toHaveTextContent('DEM 3×3')
    expect(within(preview).getByTestId('site-context-preview-imagery')).toHaveTextContent(
      'Imagery ready',
    )
    expect(within(preview).getByTestId('site-context-preview-provider')).toHaveTextContent(
      'osm-overture',
    )
    expect(within(preview).getByTestId('site-context-preview-attribution')).toHaveTextContent(
      '© OpenStreetMap contributors',
    )

    const applyButton = screen.getByTestId('site-context-apply')
    expect(applyButton).not.toBeDisabled()
    fireEvent.click(applyButton)

    expect(onApply).toHaveBeenCalledTimes(1)
    const payload = onApply.mock.calls[0]?.[0]
    expect(payload).toBeDefined()
    if (!payload) throw new Error('Expected SiteContextApplyPayload')

    expect(payload.latitudeDeg).toBe(37.7749)
    expect(payload.longitudeDeg).toBe(-122.4194)
    expect(payload.trueNorthDeg).toBe(10)
    expect(payload.elevationMm).toBe(12000)
    expect(payload.attribution).toBe('© OpenStreetMap contributors')
    expect(payload.demGrid).toEqual(MOCK_DEM_GRID)
    const planned = siteContextImportCommand(modelOf([]), payload)
    expect(planned.commands).toContainEqual(expect.objectContaining({
      type: 'civil.build_grading_surface', role: 'existing', featureLineIds: [],
    }))

    const massing = payload.visualContextPatch.surroundingMassing
    expect(massing).toHaveLength(2)
    const byLabel = new Map((massing ?? []).map((item) => [item.label, item]))
    expect(byLabel.get('East Office')?.heightMm).toBe(18000)
    expect(byLabel.get('East Office')?.outline.length).toBeGreaterThanOrEqual(3)
    expect(byLabel.get('West Annex')?.heightMm).toBe(14400)

    const drape = payload.visualContextPatch.imageryDrape
    expect(drape).toBeDefined()
    expect(drape?.uri).toBe('https://tiles.example.test/sf-ortho.png')
    expect(drape?.opacity).toBe(0.9)
    expect(drape ? drape.boundsMm.maxX - drape.boundsMm.minX : 0).toBeGreaterThan(0)
    expect(drape ? drape.boundsMm.maxY - drape.boundsMm.minY : 0).toBeGreaterThan(0)

    await waitFor(() => {
      expect(screen.queryByTestId('site-context-dialog')).toBeNull()
    })
  })

  it('replaces only fetched buildings on narrower or empty results and preserves omitted buildings', async () => {
    const location = { latitudeDeg: 40.7128, longitudeDeg: -74.006 }
    const legacy = { id: 'ctx-mass-1', outline: rect(0, 0, 100, 100), heightMm: 4200 }
    let model = commit(modelOf([]), { type: 'set_site_location', location })
    model = commit(model, { type: 'set_site_visual_context', surroundingMassing: [legacy] })
    const collection = JSON.parse(SAMPLE_IMPORT_GEOJSON)
    const fetchContext = jest.fn()
      .mockResolvedValueOnce(makeJsonAnswer({ buildingsGeoJson: collection }))
      .mockResolvedValueOnce(makeJsonAnswer({ buildingsGeoJson: { ...collection, features: collection.features.slice(0, 1) } }))
      .mockResolvedValueOnce(makeJsonAnswer({ imagery: MOCK_PROVIDER_BUNDLE.imagery }))
      .mockResolvedValueOnce(makeJsonAnswer({ buildingsGeoJson: { type: 'FeatureCollection', features: [] } }))
    render(<SiteContextImportDialog initialOrigin={location} siteContextPort={{ fetchContext }} onApply={(payload) => {
      model = commit(model, siteContextImportCommand(model, payload))
    }} />)
    // Manual imports can have exactly the same source ids as live data.
    openSiteContextDialog()
    activateTab('site-context-tab-geojson')
    fireEvent.change(screen.getByTestId('site-context-geojson-input'), { target: { value: SAMPLE_IMPORT_GEOJSON } })
    fireEvent.click(screen.getByTestId('site-context-apply'))
    const saved = () => siteOf(model).visualContext?.surroundingMassing ?? []
    const manual = saved()
    expect(manual).toHaveLength(3)
    const fetchAtRadius = async (radius: number) => {
      openSiteContextDialog()
      activateTab('site-context-tab-fetch')
      fireEvent.change(screen.getByTestId('site-context-radius'), { target: { value: String(radius) } })
      fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
      await screen.findByTestId('site-context-preview')
      fireEvent.click(screen.getByTestId('site-context-apply'))
      expect(screen.queryByTestId('site-context-dialog')).toBeNull()
    }
    await fetchAtRadius(150)
    expect(saved()).toHaveLength(5)
    await fetchAtRadius(25)
    expect(saved()).toHaveLength(4)
    const narrowed = saved()
    await fetchAtRadius(25)
    expect(saved()).toEqual(narrowed)
    expect(siteOf(model).visualContext?.imageryDrape).toBeDefined()
    await fetchAtRadius(10)
    expect(saved()).toEqual(manual)
  })

  it('never treats invalid provider geometry as an empty collection', async () => {
    const port = { fetchContext: async () => makeJsonAnswer({ buildingsGeoJson: null }) }
    const onApply = jest.fn()
    render(<SiteContextImportDialog siteContextPort={port} onApply={onApply} />)
    openSiteContextDialog()
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
    expect(await screen.findByTestId('site-context-preview')).toHaveTextContent(/invalid building footprints/i)
    expect(screen.getByTestId('site-context-apply')).toBeDisabled()
    expect(onApply).not.toHaveBeenCalled()
  })

  it('falls back to deterministic offline site context when the provider returns an error', async () => {
    const siteContextPort: EditorSiteContextPort = {
      fetchContext: jest.fn(async () => makeJsonAnswer({ error: 'upstream unavailable' }, 503)),
    }
    const onApply = jest.fn<void, [SiteContextApplyPayload]>()

    render(
      <SiteContextImportDialog
        initialLatitudeDeg={40.7128}
        initialLongitudeDeg={-74.006}
        siteContextPort={siteContextPort}
        onApply={onApply}
      />,
    )

    openSiteContextDialog()
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))

    const preview = await screen.findByTestId('site-context-preview')
    expect(screen.getByTestId('site-context-fetch-error')).toHaveTextContent(
      /HTTP 503.*offline site context fallback/i,
    )
    expect(within(preview).getByTestId('site-context-preview-buildings')).toHaveTextContent(
      '8 buildings',
    )
    expect(within(preview).getByTestId('site-context-preview-dem')).toHaveTextContent('No DEM')
    expect(within(preview).getByTestId('site-context-preview-imagery')).toHaveTextContent(
      'Imagery ready',
    )
    expect(within(preview).getByTestId('site-context-preview-provider')).toHaveTextContent(
      'local-synthetic',
    )
    expect(screen.getByTestId('site-context-apply')).toBeDisabled()
    expect(screen.getByTestId('site-context-preview')).toHaveTextContent(/preview only/i)
    expect(onApply).not.toHaveBeenCalled()
  })

  it.each([
    { provider: 'local-synthetic' },
    { provider: 'osm-overpass+local-synthetic' },
    { provider: 'demo', previewOnly: true },
  ])('keeps simulated or mixed HTTP 200 data read-only ($provider)', async (source) => {
    const onApply = jest.fn()
    const port = { fetchContext: async () => makeJsonAnswer({ ...MOCK_PROVIDER_BUNDLE, ...source }) }
    render(<SiteContextImportDialog siteContextPort={port} onApply={onApply} />)
    openSiteContextDialog()
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
    expect(await screen.findByTestId('site-context-preview')).toHaveTextContent(/preview only/i)
    const apply = screen.getByTestId('site-context-apply')
    expect(apply).toBeDisabled()
    fireEvent.click(apply)
    expect(onApply).not.toHaveBeenCalled()
  })

  it.each(['lat', 'lon', 'north', 'radius', 'layer-buildings', 'layer-terrain', 'layer-imagery', 'cancel'])(
    'drops a fetched preview when changing %s',
    async (field) => {
      const onApply = jest.fn()
      const port = { fetchContext: async () => makeJsonAnswer(MOCK_PROVIDER_BUNDLE) }
      render(<SiteContextImportDialog siteContextPort={port} onApply={onApply} />)
      openSiteContextDialog()
      fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
      await screen.findByTestId('site-context-preview')
      expect(screen.getByTestId('site-context-apply')).toBeEnabled()
      const input = screen.getByTestId(`site-context-${field}`)
      if (field === 'cancel') {
        fireEvent.click(input)
        openSiteContextDialog()
      } else if (field.startsWith('layer-')) {
        fireEvent.click(input)
      } else {
        fireEvent.change(input, { target: { value: '25' } })
      }
      expect(screen.queryByTestId('site-context-preview')).toBeNull()
      expect(screen.getByTestId('site-context-apply')).toBeDisabled()
      expect(onApply).not.toHaveBeenCalled()
    },
  )

  it('keeps manual GeoJSON usable without carrying over simulated layers after a missing endpoint', async () => {
    const original = globalThis.fetch
    globalThis.fetch = jest.fn().mockResolvedValue(makeJsonAnswer({}, 404))
    try {
      const onApply = jest.fn<void, [SiteContextApplyPayload]>()
      render(<SiteContextImportDialog onApply={onApply} />)
      openSiteContextDialog()
      fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
      expect(await screen.findByTestId('site-context-fetch-error')).toHaveTextContent('HTTP 404')
      expect(screen.getByTestId('site-context-apply')).toBeDisabled()
      activateTab('site-context-tab-geojson')
      fireEvent.change(screen.getByTestId('site-context-geojson-input'), { target: { value: SAMPLE_IMPORT_GEOJSON } })
      fireEvent.click(screen.getByTestId('site-context-apply'))
      expect(onApply).toHaveBeenCalledTimes(1)
      const payload = onApply.mock.calls[0]?.[0]
      expect(payload?.visualContextPatch.surroundingMassing).toHaveLength(2)
      expect(payload?.visualContextPatch.imageryDrape).toBeUndefined()
      expect(payload?.demGrid).toBeUndefined()
    } finally {
      globalThis.fetch = original
    }
  })

  it('cancels a pending HTTP fetch on layer edits and ignores its late response', async () => {
    const original = globalThis.fetch
    let finish!: (answer: EditorDataAnswer) => void
    const pending = new Promise<EditorDataAnswer>((resolve) => { finish = resolve })
    const request = jest.fn().mockReturnValue(pending)
    globalThis.fetch = request
    try {
      const onApply = jest.fn()
      render(<SiteContextImportDialog onApply={onApply} />)
      openSiteContextDialog()
      fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
      const signal = request.mock.calls[0]?.[1]?.signal as AbortSignal
      expect(signal.aborted).toBe(false)
      fireEvent.click(screen.getByTestId('site-context-layer-terrain'))
      expect(signal.aborted).toBe(true)
      await act(async () => finish(makeJsonAnswer(MOCK_PROVIDER_BUNDLE)))
      expect(screen.queryByTestId('site-context-preview')).toBeNull()
      expect(screen.getByTestId('site-context-apply')).toBeDisabled()
      expect(onApply).not.toHaveBeenCalled()
    } finally {
      globalThis.fetch = original
    }
  })

  it('ignores late results across a controlled close and new fetch even if the host ignores cancellation', async () => {
    let finish!: (answer: EditorDataAnswer) => void
    const pending = new Promise<EditorDataAnswer>((resolve) => { finish = resolve })
    const fetchContext = jest.fn().mockReturnValueOnce(pending).mockResolvedValue(makeJsonAnswer(MOCK_PROVIDER_BUNDLE))
    const props = { siteContextPort: { fetchContext }, onApply: jest.fn() }
    const { rerender } = render(<SiteContextImportDialog {...props} open />)
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
    rerender(<SiteContextImportDialog {...props} open={false} />)
    rerender(<SiteContextImportDialog {...props} open />)
    fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
    expect(await screen.findByTestId('site-context-preview-provider')).toHaveTextContent('osm-overture')
    await act(async () => finish(makeJsonAnswer({ ...MOCK_PROVIDER_BUNDLE, provider: 'stale' })))
    expect(screen.getByTestId('site-context-preview-provider')).toHaveTextContent('osm-overture')
    fireEvent.click(screen.getByTestId('site-context-apply'))
    expect(props.onApply).toHaveBeenCalledTimes(1)
  })

  it('uses the new site origin if another editor moves the site while GeoJSON is open', () => {
    const location = { latitudeDeg: 40.7128, longitudeDeg: -74.006 }
    const moved = { latitudeDeg: 40.713, longitudeDeg: -74.005 }
    const located = commit(modelOf([]), { type: 'set_site_location', location: moved })
    const before = commit(located, { type: 'set_true_north', angleDeg: 45 })
    const onApply = jest.fn<void, [SiteContextApplyPayload]>()
    const { rerender } = render(<SiteContextImportDialog open initialOrigin={location} onApply={onApply} />)
    activateTab('site-context-tab-geojson')
    fireEvent.change(screen.getByTestId('site-context-geojson-input'), { target: { value: SAMPLE_IMPORT_GEOJSON } })

    rerender(<SiteContextImportDialog open initialOrigin={{ ...moved, trueNorthDeg: 45 }} onApply={onApply} />)
    fireEvent.click(screen.getByTestId('site-context-apply'))
    const payload = onApply.mock.calls[0]?.[0]
    if (!payload) throw new Error('Expected pasted footprints to remain available')
    expect(payload).toMatchObject({ ...moved, trueNorthDeg: 45 })
    const command = siteContextImportCommand(before, payload)
    expect(command.commands.map((step) => step.type)).toEqual(['set_site_visual_context'])
    expect(siteOf(commit(before, command)).visualContext?.surroundingMassing).toHaveLength(2)
  })

  it.each([
    { type: 'set_true_north', angleDeg: 45 },
    { type: 'set_project_origin', mode: 'move_point', position: { x: 5000, y: 1000, z: 0 } },
  ])('refuses projected footprints if $type lands between submission and commit', (move) => {
    const location = { latitudeDeg: 40, longitudeDeg: -74 }
    const before = commit(modelOf([]), { type: 'set_site_location', location })
    const command = siteContextImportCommand(before, {
      ...location, trueNorthDeg: 0,
      visualContextPatch: { surroundingMassing: [{ id: 'block', outline: rect(0, 0, 100, 100), heightMm: 4200 }] },
    })
    expect(command.commands.map((step) => step.type)).toEqual(['set_site_visual_context'])
    const submitted = commandRequestSchema.parse({
      actor: { id: 'importer', name: 'Importer', kind: 'human' },
      idempotencyKey: 'site-import', baseRevision: before.revision, command,
    })
    expect(planCommit(before, [], submitted).ok).toBe(true)
    const moved = tryCommit(before, move)
    if (!moved.ok) throw new Error(moved.message)
    expect(planCommit(moved.model, [moved.changeset], submitted)).toMatchObject({
      ok: false, error: { code: 'stale_base', message: expect.stringContaining('Preview it again') },
    })
    expect(siteOf(moved.model).visualContext).toBeUndefined()
  })

  it('commits pasted footprints in one revision at an unchanged origin and preserves unrelated layers', () => {
    const location = { latitudeDeg: 40.7128, longitudeDeg: -74.006, elevationMm: 0 }
    const located = commit(modelOf([]), { type: 'set_site_location', location })
    const imageryDrape = { uri: '/ortho.png', boundsMm: { minX: 0, minY: 0, maxX: 200, maxY: 200 } }
    const existing = { id: 'existing', outline: rect(0, 0, 100, 100), heightMm: 4200 }
    const before = commit(located, { type: 'set_site_visual_context', imageryDrape, surroundingMassing: [existing] })
    let after = before
    render(
      <SiteContextImportDialog
        initialOrigin={location}
        onApply={(payload) => {
          const command = siteContextImportCommand(before, payload)
          after = commit(before, command)
        }}
      />,
    )
    openSiteContextDialog()
    activateTab('site-context-tab-geojson')
    fireEvent.change(screen.getByTestId('site-context-geojson-input'), { target: { value: SAMPLE_IMPORT_GEOJSON } })
    fireEvent.click(screen.getByTestId('site-context-apply'))
    expect(after.revision).toBe(before.revision + 1)
    const saved = siteOf(after)
    expect(saved.location).toEqual(location)
    expect(saved.visualContext?.imageryDrape).toEqual(imageryDrape)
    expect(saved.visualContext?.surroundingMassing).toHaveLength(3)
    expect(saved.visualContext?.surroundingMassing).toEqual(expect.arrayContaining([
      existing, expect.objectContaining({ label: 'North Context Tower', heightMm: 24000 }),
    ]))
    // A repeated id updates its own footprint. Equivalent angles must not veto the change.
    const update = siteContextImportCommand(after, {
      ...location, trueNorthDeg: 360,
      visualContextPatch: { surroundingMassing: [{ ...existing, heightMm: 5200 }] },
    })
    const updated = siteOf(commit(after, update))
    expect(updated.visualContext?.surroundingMassing).toHaveLength(3)
    expect(updated.visualContext?.surroundingMassing).toContainEqual({ ...existing, heightMm: 5200 })
    const northOnly = siteContextImportCommand(after, {
      ...location, trueNorthDeg: 12,
      visualContextPatch: { imageryDrape, surroundingMassing: saved.visualContext?.surroundingMassing },
    })
    expect(northOnly.commands).toEqual([{ type: 'set_true_north', angleDeg: 12 }])
    expect(siteOf(commit(after, northOnly)).trueNorthDeg).toBe(12)
    expect(tryCommit(before, { type: 'set_site_location', location }).ok).toBe(false)
  })

  it('commits changed location and north without clearing unrequested context', () => {
    const before = modelOf([])
    const command = siteContextImportCommand(before, {
      latitudeDeg: 40, longitudeDeg: -74, trueNorthDeg: 15,
      visualContextPatch: { surroundingMassing: [{ id: 'block', outline: rect(0, 0, 100, 100), heightMm: 4200 }] },
    })
    const after = siteOf(commit(before, command))
    expect(after.trueNorthDeg).toBe(15)
    expect(after.location?.latitudeDeg).toBe(40)
    expect(after.visualContext?.surroundingMassing?.[0]?.id).toBe('block')
  })

  it('imports pasted GeoJSON building footprints with exclusion radius filtering and applies them', async () => {
    const onApply = jest.fn<void, [SiteContextApplyPayload]>()

    render(
      <SiteContextImportDialog
        initialLatitudeDeg={40.7128}
        initialLongitudeDeg={-74.006}
        initialTrueNorthDeg={0}
        onApply={onApply}
      />,
    )

    openSiteContextDialog()
    activateTab('site-context-tab-geojson')

    const textarea = screen.getByTestId('site-context-geojson-input')
    fireEvent.change(textarea, { target: { value: '{not valid json' } })
    expect(screen.getByTestId('site-context-geojson-error')).toHaveTextContent(/Invalid JSON/i)
    expect(screen.getByTestId('site-context-apply')).toBeDisabled()

    fireEvent.change(textarea, { target: { value: SAMPLE_IMPORT_GEOJSON } })
    expect(screen.getByTestId('site-context-geojson-summary')).toHaveTextContent(
      '2 footprints parsed',
    )

    // Exclude the footprint centered near the project origin.
    fireEvent.change(screen.getByTestId('site-context-exclude-radius'), {
      target: { value: '25' },
    })
    expect(screen.getByTestId('site-context-geojson-summary')).toHaveTextContent(
      '1 footprint parsed',
    )

    const applyButton = screen.getByTestId('site-context-apply')
    expect(applyButton).not.toBeDisabled()
    fireEvent.click(applyButton)

    expect(onApply).toHaveBeenCalledTimes(1)
    const payload = onApply.mock.calls[0]?.[0]
    expect(payload).toBeDefined()
    if (!payload) throw new Error('Expected SiteContextApplyPayload')

    expect(payload.latitudeDeg).toBe(40.7128)
    expect(payload.longitudeDeg).toBe(-74.006)
    expect(payload.trueNorthDeg).toBe(0)
    expect(payload.demGrid).toBeUndefined()
    expect(payload.visualContextPatch.surroundingMassing).toHaveLength(1)

    const imported = payload.visualContextPatch.surroundingMassing?.[0]
    expect(imported).toBeDefined()
    expect(imported?.id).toBe('ctx-mass:manual:v1:north-tower')
    expect(imported?.label).toBe('North Context Tower')
    expect(imported?.heightMm).toBe(24000)
    expect(imported?.outline).toHaveLength(4)

    await waitFor(() => {
      expect(screen.queryByTestId('site-context-dialog')).toBeNull()
    })
  })
})


it('shows terrain-only coverage without fabricating a DEM or enabling import', async () => {
  const siteContextPort: EditorSiteContextPort = {
    fetchContext: jest.fn(async () => makeJsonAnswer({
      provider: 'open-elevation', demCoverage: { status: 'partial' }, attribution: '23/49 valid. Terrain withheld.',
    })),
  }
  render(<SiteContextImportDialog siteContextPort={siteContextPort} onApply={jest.fn()} />)
  openSiteContextDialog()
  fireEvent.click(screen.getByTestId('site-context-fetch-btn'))
  const preview = await screen.findByTestId('site-context-preview')
  expect(preview).toHaveTextContent('23/49 valid')
  expect(preview).toHaveTextContent('No DEM')
  expect(screen.queryByTestId('site-context-fetch-error')).toBeNull()
  expect(screen.getByTestId('site-context-apply')).toBeDisabled()
})

it('preserves all 441 live samples and the source in the native editor command', () => {
  const demGrid = {
    ...MOCK_DEM_GRID, cols: 21, rows: 21, elevationsM: Array.from({ length: 441 }, (_, i) => i),
    demSource: { kind: 'live', provider: 'Copernicus GLO-30', resolutionM: 30, spacingM: 30, notice: 'Fixture credit' },
  } as const
  const edit = siteContextImportCommand(modelOf([]), {
    latitudeDeg: 40.7128, longitudeDeg: -74.006, trueNorthDeg: 0, visualContextPatch: {}, demGrid,
  })
  expect(edit.commands.at(-1)).toMatchObject({
    type: 'civil.build_grading_surface', name: expect.stringContaining('Live DEM · Copernicus GLO-30 ≈30 m'), sourceNotice: 'Fixture credit',
    spotPoints: expect.arrayContaining([expect.objectContaining({ id: 'dem-r20-c20', elevationMm: 440000 })]),
  })
})
