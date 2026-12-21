/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_PARTITION,
  DEFAULT_SETTINGS,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_TOP_ID_KEY,
  asElementId,
  asRevision,
  assemblyThermalSummary,
  layerSetThicknessMm,
  materialLayerSetOf,
  projectMaterialRecordId,
  type BimElement,
  type Command,
  type ModelState,
  type ParamValue,
  type PartInstance,
  type PartTypeDefinition,
  type PartTypeElement,
  type Slab,
  type Wall,
} from '@permitzip/bim-kernel'
import { MaterialFinishPanel } from '../src/editor/architecture/MaterialFinishPanel'
import type { SubmitCommand } from '../src/editor/views-sheets/types'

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

function chooseOption(testId: string, option: RegExp) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

function makeWall(values?: Readonly<Record<string, ParamValue>>): Wall {
  return {
    id: asElementId('wall-1'),
    kind: 'wall',
    version: 1,
    authoredRev: {},
    partition: DEFAULT_PARTITION,
    start: { x: 0, y: 0 },
    end: { x: 4000, y: 0 },
    thickness: 200,
    height: 3000,
    wallType: 'exterior',
    ...(values ? { values } : {}),
  }
}

function makeSlab(values?: Readonly<Record<string, ParamValue>>): Slab {
  return {
    id: asElementId('slab-1'),
    kind: 'slab',
    version: 1,
    authoredRev: {},
    partition: DEFAULT_PARTITION,
    outline: [
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
      { x: 5000, y: 4000 },
      { x: 0, y: 4000 },
    ],
    thickness: 200,
    ...(values ? { values } : {}),
  }
}

function makePartType(visualAsset?: PartTypeDefinition['visualAsset']): PartTypeElement {
  return {
    id: asElementId('pt-chair'),
    kind: 'part_type',
    version: 1,
    authoredRev: {},
    partition: DEFAULT_PARTITION,
    definition: {
      familyName: 'Seating',
      typeName: 'Lounge Chair',
      category: 'generic',
      typeParams: [],
      typeValues: { [MATERIAL_ID_KEY]: 'architecture.wood_oak' },
      instanceParams: [],
      connectors: [],
      geometry: [
        {
          kind: 'box',
          center: [0, 0, 400],
          size: [700, 700, 800],
          material: 'body',
        },
      ],
      symbol: [],
      tagFields: ['mark'],
      source: { kind: 'builtin', libraryVersion: '1.0.0' },
      ...(visualAsset ? { visualAsset } : {}),
    },
  }
}

function makePartInstance(typeId = asElementId('pt-chair')): PartInstance {
  return {
    id: asElementId('part-1'),
    kind: 'part',
    version: 1,
    authoredRev: {},
    partition: DEFAULT_PARTITION,
    typeId,
    levelId: asElementId('level-1'),
    position: { x: 1000, y: 1000 },
    offsetMm: 0,
    rotationDeg: 0,
    mark: 'CH-1',
    values: {},
  }
}

function makeModel(elements: Readonly<Record<string, ModelState['elements'][string]>>): ModelState {
  return {
    modelId: 'test-model',
    revision: asRevision(1),
    settings: DEFAULT_SETTINGS,
    elements,
    connections: [],
  }
}

describe('MaterialFinishPanel', () => {
  it('renders primary material swatch, filters by category and search, and submits set_element_values with material.id', () => {
    const wall = makeWall({ [MATERIAL_ID_KEY]: 'architecture.gypsum_partition' })
    const model = makeModel({ [wall.id]: wall })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    const notify = jest.fn()

    render(
      <MaterialFinishPanel
        model={model}
        el={wall}
        what="wall"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    const picker = screen.getByTestId('material-swatch-picker')
    expect(picker).toHaveTextContent('Gypsum Board')
    expect(picker).toHaveTextContent('R 0.88')
    // Collapsed by default to keep the inspector compact.
    expect(screen.queryByTestId('material-search-input')).toBeNull()

    // Expand swatch picker.
    fireEvent.click(screen.getByTestId('material-swatch-trigger'))
    const searchInput = screen.getByTestId('material-search-input')
    expect(searchInput).toBeInTheDocument()

    // Filter by category chip ("finish" contains Oak Wood, excludes Red Brick which is in "wall").
    fireEvent.click(screen.getByTestId('material-category-finish'))
    expect(screen.getByTestId('material-swatch-architecture.wood_oak')).toBeInTheDocument()
    expect(screen.queryByTestId('material-swatch-architecture.brick_red')).toBeNull()

    // Reset category to All and filter via search input.
    fireEvent.click(screen.getByTestId('material-category-all'))
    fireEvent.change(searchInput, { target: { value: 'brick' } })
    expect(screen.getByTestId('material-swatch-architecture.brick_red')).toBeInTheDocument()
    expect(screen.queryByTestId('material-swatch-architecture.wood_oak')).toBeNull()

    // Click Red Brick swatch -> submits set_element_values with material.id.
    fireEvent.click(screen.getByTestId('material-swatch-architecture.brick_red'))
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [wall.id],
        values: { [MATERIAL_ID_KEY]: 'architecture.brick_red' },
      },
      'Change wall material',
    )

    // Click "Use type default" -> clears material.id to null.
    fireEvent.click(screen.getByTestId('material-reset-default'))
    expect(submit).toHaveBeenLastCalledWith(
      {
        type: 'set_element_values',
        elementIds: [wall.id],
        values: { [MATERIAL_ID_KEY]: null },
      },
      'Reset wall material to default',
    )
    expect(notify).not.toHaveBeenCalled()
  })

  it('assigns a registered material.layer_set and displays the visual layer stack and computed R-value', () => {
    const layerSetId = 'architecture.ext_wall_cedar_rainscreen'
    const expectedSet = materialLayerSetOf(layerSetId)
    expect(expectedSet).not.toBeNull()
    if (!expectedSet) return

    const wall = makeWall()
    const model = makeModel({ [wall.id]: wall })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    const notify = jest.fn()

    const { rerender } = render(
      <MaterialFinishPanel
        model={model}
        el={wall}
        what="wall"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    expect(screen.getByTestId('material-layer-set-section')).toBeInTheDocument()
    expect(screen.queryByTestId('material-layer-stack')).toBeNull()

    // Pick Cedar Rainscreen assembly from dropdown.
    chooseOption('material-layer-set-select', /Cedar Rainscreen/i)
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [wall.id],
        values: { [MATERIAL_LAYER_SET_KEY]: layerSetId },
      },
      'Change wall assembly',
    )

    // Re-render with the assigned layer set and verify proportional layer stack + thickness + R-value.
    const wallWithAssembly = makeWall({ [MATERIAL_LAYER_SET_KEY]: layerSetId })
    const updatedModel = makeModel({ [wallWithAssembly.id]: wallWithAssembly })
    rerender(
      <MaterialFinishPanel
        model={updatedModel}
        el={wallWithAssembly}
        what="wall"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    expect(screen.getByTestId('material-layer-stack')).toBeInTheDocument()
    for (let i = 0; i < expectedSet.layers.length; i++) {
      expect(screen.getByTestId(`material-layer-strip-${i}`)).toBeInTheDocument()
    }
    const expectedTotalMm = Math.round(layerSetThicknessMm(expectedSet))
    const expectedThermal = assemblyThermalSummary(expectedSet)
    expect(expectedThermal.complete).toBe(true)
    expect(screen.getByTestId('material-layer-thickness')).toHaveTextContent(`${expectedTotalMm} mm`)
    expect(screen.getByTestId('material-layer-rvalue')).toHaveTextContent(`R-${expectedThermal.rImperial!.toFixed(1)}`)
  })

  it('overrides Exterior and Interior face materials on a wall and Top and Bottom faces on a slab', () => {
    const wall = makeWall({ [MATERIAL_LAYER_SET_KEY]: 'architecture.ext_wall_cedar_rainscreen' })
    const wallModel = makeModel({ [wall.id]: wall })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    const notify = jest.fn()

    const { rerender } = render(
      <MaterialFinishPanel
        model={wallModel}
        el={wall}
        what="wall"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    const faceSection = screen.getByTestId('material-face-overrides')
    expect(faceSection).toHaveTextContent('From assembly')
    fireEvent.click(screen.getByTestId('material-face-overrides-trigger'))

    // Override Exterior face -> submits material.exterior_id.
    chooseOption('material-face-select-exterior', /^Red Brick$/i)
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [wall.id],
        values: { [MATERIAL_EXTERIOR_ID_KEY]: 'architecture.brick_red' },
      },
      'Change wall exterior finish',
    )

    // Override Interior face -> submits material.interior_id.
    chooseOption('material-face-select-interior', /^Oak Wood$/i)
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [wall.id],
        values: { [MATERIAL_INTERIOR_ID_KEY]: 'architecture.wood_oak' },
      },
      'Change wall interior finish',
    )

    // Horizontal host (slab) offers Top and Bottom face overrides.
    const slab = makeSlab()
    const slabModel = makeModel({ [slab.id]: slab })
    rerender(
      <MaterialFinishPanel
        model={slabModel}
        el={slab}
        what="floor"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    chooseOption('material-face-select-top', /^Oak Wood$/i)
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [slab.id],
        values: { [MATERIAL_TOP_ID_KEY]: 'architecture.wood_oak' },
      },
      'Change floor top finish',
    )

    chooseOption('material-face-select-bottom', /^Gypsum Board$/i)
    expect(submit).toHaveBeenCalledWith(
      {
        type: 'set_element_values',
        elementIds: [slab.id],
        values: { [MATERIAL_BOTTOM_ID_KEY]: 'architecture.gypsum_partition' },
      },
      'Change floor bottom finish',
    )
  })

  it('attaches via URL or local .glb upload and removes a visual asset on a part type via save_part_types', async () => {
    const partType = makePartType()
    const part = makePartInstance(partType.id)
    const model = makeModel({ [partType.id]: partType, [part.id]: part })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    const notify = jest.fn()

    const { rerender } = render(
      <MaterialFinishPanel
        model={model}
        el={part}
        what="part"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    expect(screen.getByTestId('visual-asset-section')).toBeInTheDocument()
    expect(screen.getByTestId('visual-asset-status')).toHaveTextContent('Parametric CAD geometry')
    expect(screen.queryByTestId('visual-asset-remove-btn')).toBeNull()

    // Attach via https:// URL with optional scale.
    fireEvent.change(screen.getByTestId('visual-asset-uri-input'), {
      target: { value: 'https://assets.example.com/chair.glb' },
    })
    fireEvent.change(screen.getByTestId('visual-asset-scale-input'), {
      target: { value: '1.25' },
    })
    fireEvent.click(screen.getByTestId('visual-asset-attach-btn'))

    expect(submit).toHaveBeenCalledTimes(1)
    const attachCmd = submit.mock.calls[0]?.[0] as Extract<Command, { type: 'save_part_types' }>
    expect(attachCmd).toEqual({
      type: 'save_part_types',
      label: 'Attach visual asset to Lounge Chair',
      types: [
        {
          typeId: partType.id,
          definition: {
            ...partType.definition,
            visualAsset: {
              format: 'glb',
              uri: 'https://assets.example.com/chair.glb',
              scale: 1.25,
            },
          },
        },
      ],
    })

    // Attach via local .glb file upload (base64 data:model/gltf-binary URI).
    const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00])
    const glbFile = new File([glbBytes], 'chair.glb', { type: 'model/gltf-binary' })
    fireEvent.change(screen.getByTestId('visual-asset-file-input'), {
      target: { files: [glbFile] },
    })

    await waitFor(() => {
      expect(screen.getByText(/chair\.glb/i)).toBeInTheDocument()
    })

    fireEvent.change(screen.getByTestId('visual-asset-scale-input'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('visual-asset-attach-btn'))

    expect(submit).toHaveBeenCalledTimes(2)
    const uploadCmd = submit.mock.calls[1]?.[0] as Extract<Command, { type: 'save_part_types' }>
    expect(uploadCmd.type).toBe('save_part_types')
    expect(uploadCmd.types[0]?.typeId).toBe(partType.id)
    expect(uploadCmd.types[0]?.definition.visualAsset).toEqual({
      format: 'glb',
      uri: 'data:model/gltf-binary;base64,Z2xURgIAAAA=',
    })

    // Reject oversized (> 2 MB) .glb upload without submitting.
    const oversized = new File([new Uint8Array(4)], 'huge.glb', { type: 'model/gltf-binary' })
    Object.defineProperty(oversized, 'size', { value: 3 * 1024 * 1024 })
    fireEvent.change(screen.getByTestId('visual-asset-file-input'), {
      target: { files: [oversized] },
    })
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/2 MB/i), 'error')
    expect(submit).toHaveBeenCalledTimes(2)

    // Re-render with attached visualAsset and test Remove.
    const attachedPartType = makePartType({
      format: 'glb',
      uri: 'https://assets.example.com/chair.glb',
      scale: 1.25,
    })
    const attachedModel = makeModel({ [attachedPartType.id]: attachedPartType, [part.id]: part })
    rerender(
      <MaterialFinishPanel
        model={attachedModel}
        el={part}
        what="part"
        submit={submit}
        editBlocked={null}
        notify={notify}
      />,
    )

    expect(screen.getByTestId('visual-asset-status')).toHaveTextContent(
      'https://assets.example.com/chair.glb',
    )
    fireEvent.click(screen.getByTestId('visual-asset-remove-btn'))

    expect(submit).toHaveBeenCalledTimes(3)
    const removeCmd = submit.mock.calls[2]?.[0] as Extract<Command, { type: 'save_part_types' }>
    expect(removeCmd.type).toBe('save_part_types')
    expect(removeCmd.label).toBe('Remove visual asset from Lounge Chair')
    expect(removeCmd.types[0]?.typeId).toBe(partType.id)
    expect(removeCmd.types[0]?.definition.visualAsset).toBeUndefined()
    expect('visualAsset' in (removeCmd.types[0]?.definition ?? {})).toBe(false)
  })
  it('lists a project material, assigns it, and saves it to the person\'s library with its credit and licence', async () => {
    const record = {
      id: projectMaterialRecordId('project.white_stucco'),
      kind: 'service_catalog',
      version: 1,
      authoredRev: {},
      partition: DEFAULT_PARTITION,
      trade: 'general',
      entry: { type: 'material', id: 'project.white_stucco', name: 'White stucco', category: 'finish', color: '#f2efe8', pattern: 'concrete', thermalConductivityWPerMK: 0.72, provenance: { author: 'Example designer', license: 'Apache-2.0' } },
    } as unknown as BimElement
    const wall = makeWall({ [MATERIAL_ID_KEY]: 'project.white_stucco' })
    const model = makeModel({ [wall.id]: wall, [record.id]: record })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    const notify = jest.fn()
    const fetchMock = jest.fn(async () => ({ ok: true, status: 201, json: async () => ({}) }))
    const realFetch = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch
    try {
      render(<MaterialFinishPanel model={model} el={wall} what="wall" submit={submit} editBlocked={null} notify={notify} />)
      expect(screen.getByTestId('material-swatch-picker')).toHaveTextContent('White stucco')
      expect(screen.getByTestId('material-project-row')).toHaveTextContent('project.white_stucco · by Example designer · Apache-2.0')

      // The picker lists it after the add-ons' materials.
      fireEvent.click(screen.getByTestId('material-swatch-trigger'))
      expect(screen.getByTestId('material-swatch-project.white_stucco')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('material-save-to-library'))
      await waitFor(() => expect(notify).toHaveBeenCalledWith('Saved White stucco to your library.'))
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { method: string; body: string }]
      expect(url).toBe('/api/library/materials')
      const body = JSON.parse(init.body) as Record<string, unknown>
      expect(body).toMatchObject({ scope: 'personal', name: 'White stucco', baseColor: '#f2efe8', license: 'Apache-2.0', author: 'Example designer', metadata: { thermalConductivityWPerMK: 0.72 } })
      expect(init.body).not.toContain('test-model')
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
