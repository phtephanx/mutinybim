/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import {
  MATERIAL_LAYER_SET_POINT,
  MATERIAL_POINT,
  VISUAL_ASSET_POINT,
  assemblyThermalSummary,
  type MaterialDef,
  type MaterialLayerSet,
  type VisualAssetDef,
} from '@permitzip/bim-kernel'
import {
  PACK_CONTRACT_VERSION,
  PackSet,
  contribute,
  definePack,
  withPackSet,
} from '@permitzip/bim-kernel/packs'
import { AssetLibraryPanel } from '../src/editor/architecture/AssetLibraryPanel'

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

function activateTab(testId: string) {
  const trigger = screen.getByTestId(testId)
  fireEvent.mouseDown(trigger, { button: 0 })
  fireEvent.click(trigger)
}

const ARCH_CHAIR_ASSET: VisualAssetDef = {
  id: 'architecture.lounge_chair',
  name: 'Nordic Lounge Chair',
  domain: 'architecture',
  category: 'furniture',
  catalogKind: 'item',
  description: 'Curated solid oak lounge chair with linen upholstery.',
  tags: ['seating', 'interior'],
  uri: 'https://assets.example.com/nordic-chair.glb',
  format: 'glb',
  boundsMm: { widthMm: 780, depthMm: 820, heightMm: 800 },
  previewColor: '#a67b5b',
  featured: true,
  license: 'CC0-1.0',
  author: 'Mutiny Studio',
}

const ELEC_CABLE_TRAY_ASSET: VisualAssetDef = {
  id: 'electrical.cable_tray_ladder',
  name: 'Ladder Cable Tray 600mm',
  domain: 'electrical',
  category: 'raceway',
  catalogKind: 'assembly',
  description: 'Ventilated aluminum ladder cable tray section for feeder runs.',
  tags: ['cable-tray', 'raceway'],
  uri: 'https://assets.example.com/cable-tray-600.glb',
  format: 'glb',
  boundsMm: { widthMm: 600, depthMm: 3000, heightMm: 100 },
  previewColor: '#b8c0c8',
  featured: true,
  license: 'Apache-2.0',
  author: 'MEP Catalog',
}

const ELEC_CONDUIT_ASSET: VisualAssetDef = {
  id: 'electrical.emt_conduit_sweep',
  name: 'EMT Conduit 90° Sweep',
  domain: 'electrical',
  category: 'conduit',
  catalogKind: 'item',
  description: 'Galvanized thin-wall EMT conduit sweep fitting.',
  tags: ['conduit', 'emt'],
  uri: 'https://assets.example.com/emt-sweep.glb',
  format: 'glb',
  boundsMm: { widthMm: 300, depthMm: 300, heightMm: 60 },
  previewColor: '#c4ccd4',
  featured: false,
  license: 'Apache-2.0',
  author: 'MEP Catalog',
}

const CIVIL_TREE_ASSET: VisualAssetDef = {
  id: 'civil.oak_tree_mature',
  name: 'Mature Red Oak Tree',
  domain: 'civil',
  category: 'landscape',
  catalogKind: 'vegetation',
  description: 'Deciduous canopy tree for architectural site context.',
  tags: ['tree', 'vegetation'],
  uri: 'https://assets.example.com/red-oak.glb',
  format: 'glb',
  boundsMm: { widthMm: 4500, depthMm: 4500, heightMm: 7200 },
  previewColor: '#4f7a4b',
  thumbnailUri: 'https://assets.example.com/red-oak-thumb.png',
  featured: true,
  license: 'CC0-1.0',
  author: 'Landscape OpenLib',
}

const COMMUNITY_PANEL_ASSET: VisualAssetDef = {
  id: 'electrical.community_panelboard_400a',
  name: '400A Distribution Panelboard',
  domain: 'electrical',
  category: 'switchgear',
  catalogKind: 'item',
  tags: ['panelboard', 'power'],
  uri: 'https://assets.example.com/panelboard-400a.glb',
  format: 'glb',
  boundsMm: { widthMm: 508, depthMm: 146, heightMm: 1524 },
  previewColor: '#7a848d',
  featured: true,
  license: 'CC-BY-4.0',
  author: 'OpenAEC Community',
  source: 'community',
  downloadCount: 1425,
}

const TEST_MATERIALS: readonly MaterialDef[] = [
  {
    id: 'architecture.wood_oak',
    name: 'Oak Wood',
    category: 'finish',
    color: '#b88c5a',
    roughness: 0.56,
    metalness: 0,
    clearcoat: 0.22,
    pattern: 'wood',
    thermalConductivityWPerMK: 0.13,
  },
  {
    id: 'architecture.low_e_glass',
    name: 'Low-E Double Glazing',
    category: 'glazing',
    color: '#b8d4dc',
    roughness: 0.08,
    metalness: 0.05,
    transmission: 0.82,
    pattern: 'glass',
  },
  {
    id: 'architecture.mineral_wool',
    name: 'Mineral Wool Insulation',
    category: 'insulation',
    color: '#d9c89e',
    roughness: 0.95,
    metalness: 0,
    pattern: 'insulation',
    thermalConductivityWPerMK: 0.036,
  },
  {
    id: 'architecture.gypsum_board',
    name: 'Gypsum Board',
    category: 'wall',
    color: '#ebe8e1',
    roughness: 0.88,
    metalness: 0,
    pattern: 'gypsum',
    thermalConductivityWPerMK: 0.16,
  },
  {
    id: 'electrical.cable_tray_aluminum',
    name: 'Aluminum Ladder Cable Tray',
    category: 'raceway',
    color: '#c8cfd6',
    roughness: 0.28,
    metalness: 0.9,
    pattern: 'metal',
  },
  {
    id: 'electrical.emt_conduit',
    name: 'EMT Steel Conduit',
    category: 'conduit',
    color: '#c4ccd4',
    roughness: 0.24,
    metalness: 0.88,
    pattern: 'metal',
  },
  {
    id: 'electrical.luminaire_diffuser',
    name: 'LED Luminaire Diffuser',
    category: 'luminaire',
    color: '#f8f6f0',
    roughness: 0.35,
    metalness: 0,
    emissive: '#fff4d6',
    emissiveIntensity: 1.4,
  },
  {
    id: 'mechanical.galvanized_duct',
    name: 'Galvanized Sheet-Metal Duct',
    category: 'duct',
    color: '#bfc7cf',
    roughness: 0.32,
    metalness: 0.84,
    pattern: 'metal',
  },
]

const ARCH_WALL_ASSEMBLY: MaterialLayerSet = {
  id: 'architecture.ext_wall_insulated',
  name: 'Insulated Timber Cladding Wall',
  layers: [
    { materialId: 'architecture.wood_oak', thicknessMm: 22, function: 'finish' },
    { materialId: 'architecture.mineral_wool', thicknessMm: 140, function: 'insulation' },
    { materialId: 'architecture.gypsum_board', thicknessMm: 16, function: 'finish' },
  ],
}

const ELEC_CHASE_ASSEMBLY: MaterialLayerSet = {
  id: 'electrical.fire_rated_chase',
  name: 'Electrical Riser Chase Assembly',
  layers: [
    { materialId: 'architecture.gypsum_board', thicknessMm: 32, function: 'finish' },
    { materialId: 'electrical.cable_tray_aluminum', thicknessMm: 100, function: 'structure' },
    { materialId: 'architecture.gypsum_board', thicknessMm: 32, function: 'finish' },
  ],
}

function makeCatalogPackSet(): PackSet {
  const byPrefix = <T extends { readonly id: string }>(items: readonly T[], prefix: string): readonly T[] =>
    items.filter((i) => i.id.startsWith(`${prefix}.`))
  return PackSet.create([
    definePack(
      { id: 'architecture', name: 'Architecture Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [
        contribute(VISUAL_ASSET_POINT, [ARCH_CHAIR_ASSET]),
        contribute(MATERIAL_POINT, byPrefix(TEST_MATERIALS, 'architecture')),
        contribute(MATERIAL_LAYER_SET_POINT, [ARCH_WALL_ASSEMBLY]),
      ],
    ),
    definePack(
      { id: 'electrical', name: 'Electrical Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [
        contribute(VISUAL_ASSET_POINT, [ELEC_CABLE_TRAY_ASSET, ELEC_CONDUIT_ASSET]),
        contribute(MATERIAL_POINT, byPrefix(TEST_MATERIALS, 'electrical')),
        contribute(MATERIAL_LAYER_SET_POINT, [ELEC_CHASE_ASSEMBLY]),
      ],
    ),
    definePack(
      { id: 'mechanical', name: 'Mechanical Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [contribute(MATERIAL_POINT, byPrefix(TEST_MATERIALS, 'mechanical'))],
    ),
    definePack(
      { id: 'civil', name: 'Civil Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [contribute(VISUAL_ASSET_POINT, [CIVIL_TREE_ASSET])],
    ),
    definePack(
      { id: 'plumbing_gas', name: 'Plumbing Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [],
    ),
    definePack(
      { id: 'struct', name: 'Structural Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [],
    ),
    definePack(
      { id: 'fire_protection', name: 'Fire Protection Test Pack', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` },
      [],
    ),
  ])
}

describe('AssetLibraryPanel', () => {
  it('renders all 3 tabs from active pack contributions (VISUAL_ASSET_POINT, MATERIAL_POINT, MATERIAL_LAYER_SET_POINT)', () => {
    const packSet = makeCatalogPackSet()

    // Verify reading directly from activePackSet() via withPackSet (no explicit packSet prop).
    const { unmount } = withPackSet(packSet, () =>
      render(<AssetLibraryPanel hasSelectedPart={true} onAttachVisualAsset={jest.fn()} />),
    )

    expect(screen.getByTestId('asset-library-tabs')).toBeInTheDocument()
    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('4')
    expect(screen.getByTestId('asset-library-count-materials')).toHaveTextContent(String(TEST_MATERIALS.length))
    expect(screen.getByTestId('asset-library-count-assemblies')).toHaveTextContent('2')

    // Visual Assets tab details: swatch, thumbnail, featured badge, dimensions (mm & ft), tags, author/license.
    expect(screen.getByTestId(`asset-card-${ARCH_CHAIR_ASSET.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`asset-swatch-${ARCH_CHAIR_ASSET.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`asset-featured-${ARCH_CHAIR_ASSET.id}`)).toHaveTextContent('Featured')
    expect(screen.getByTestId(`asset-dimensions-${ARCH_CHAIR_ASSET.id}`)).toHaveTextContent('780 × 820 × 800 mm')
    expect(screen.getByTestId(`asset-dimensions-${ARCH_CHAIR_ASSET.id}`)).toHaveTextContent('ft')
    expect(screen.getByTestId(`asset-meta-${ARCH_CHAIR_ASSET.id}`)).toHaveTextContent('By Mutiny Studio')
    expect(screen.getByTestId(`asset-meta-${ARCH_CHAIR_ASSET.id}`)).toHaveTextContent('License: CC0-1.0')
    expect(screen.getByTestId(`asset-thumbnail-${CIVIL_TREE_ASSET.id}`)).toHaveAttribute(
      'src',
      CIVIL_TREE_ASSET.thumbnailUri,
    )
    unmount()

    // Re-render with packSet prop so tab switches & re-renders keep reading the test pack set cleanly.
    render(
      <AssetLibraryPanel
        packSet={packSet}
        hasSelectedPart={true}
        onAttachVisualAsset={jest.fn()}
        onApplyMaterial={jest.fn()}
        onApplyLayerSet={jest.fn()}
      />,
    )

    // Tab 2: PBR Materials — verify R, M, Clearcoat, Transmission, Emissive badges.
    activateTab('asset-library-tab-materials')
    expect(screen.getByTestId('material-card-architecture.wood_oak')).toBeInTheDocument()
    expect(screen.getByTestId('material-roughness-architecture.wood_oak')).toHaveTextContent('R 0.56')
    expect(screen.getByTestId('material-metalness-architecture.wood_oak')).toHaveTextContent('M 0.00')
    expect(screen.getByTestId('material-clearcoat-architecture.wood_oak')).toHaveTextContent('Clearcoat 22%')
    expect(screen.getByTestId('material-transmission-architecture.low_e_glass')).toHaveTextContent('Trans 82%')
    expect(screen.getByTestId('material-emissive-electrical.luminaire_diffuser')).toHaveTextContent('Emissive')

    // Tab 3: Layer Assemblies — verify proportional layer bar, total thickness mm, and ISO 6946 R-value / U-value.
    activateTab('asset-library-tab-assemblies')
    const expectedThermal = withPackSet(packSet, () => assemblyThermalSummary(ARCH_WALL_ASSEMBLY))
    expect(expectedThermal.complete).toBe(true)
    expect(screen.getByTestId(`assembly-card-${ARCH_WALL_ASSEMBLY.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`assembly-layer-bar-${ARCH_WALL_ASSEMBLY.id}`)).toBeInTheDocument()
    for (let i = 0; i < ARCH_WALL_ASSEMBLY.layers.length; i++) {
      expect(screen.getByTestId(`assembly-layer-segment-${ARCH_WALL_ASSEMBLY.id}-${i}`)).toBeInTheDocument()
    }
    expect(screen.getByTestId(`assembly-thickness-${ARCH_WALL_ASSEMBLY.id}`)).toHaveTextContent('178 mm')
    expect(screen.getByTestId(`assembly-thermal-${ARCH_WALL_ASSEMBLY.id}`)).toHaveTextContent(
      `R-${expectedThermal.rImperial!.toFixed(1)}`,
    )
    expect(screen.getByTestId(`assembly-thermal-${ARCH_WALL_ASSEMBLY.id}`)).toHaveTextContent(
      `U ${expectedThermal.uValueWPerM2K!.toFixed(2)} W/m²·K`,
    )
  })

  it('filters across disciplines including Electrical cable tray and conduit assets, materials, and assemblies', () => {
    const packSet = makeCatalogPackSet()

    render(
      <AssetLibraryPanel
        packSet={packSet}
        hasSelectedPart={true}
        onAttachVisualAsset={jest.fn()}
        onApplyMaterial={jest.fn()}
        onApplyLayerSet={jest.fn()}
      />,
    )

    // Filter to Electrical discipline.
    fireEvent.click(screen.getByTestId('asset-library-discipline-electrical'))

    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('2')
    expect(screen.getByTestId(`asset-card-${ELEC_CABLE_TRAY_ASSET.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`asset-card-${ELEC_CONDUIT_ASSET.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`asset-card-${ARCH_CHAIR_ASSET.id}`)).toBeNull()
    expect(screen.queryByTestId(`asset-card-${CIVIL_TREE_ASSET.id}`)).toBeNull()

    // Switch to PBR Materials tab — only Electrical materials (cable tray, conduit, luminaire) remain.
    activateTab('asset-library-tab-materials')
    expect(screen.getByTestId('asset-library-count-materials')).toHaveTextContent('3')
    expect(screen.getByTestId('material-card-electrical.cable_tray_aluminum')).toBeInTheDocument()
    expect(screen.getByTestId('material-card-electrical.emt_conduit')).toBeInTheDocument()
    expect(screen.getByTestId('material-card-electrical.luminaire_diffuser')).toBeInTheDocument()
    expect(screen.queryByTestId('material-card-architecture.wood_oak')).toBeNull()
    expect(screen.queryByTestId('material-card-mechanical.galvanized_duct')).toBeNull()

    // Switch to Layer Assemblies tab — only Electrical Riser Chase Assembly remains.
    activateTab('asset-library-tab-assemblies')
    expect(screen.getByTestId('asset-library-count-assemblies')).toHaveTextContent('1')
    expect(screen.getByTestId(`assembly-card-${ELEC_CHASE_ASSEMBLY.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`assembly-card-${ARCH_WALL_ASSEMBLY.id}`)).toBeNull()

    // Reset back to All restores all assemblies.
    fireEvent.click(screen.getByTestId('asset-library-discipline-all'))
    expect(screen.getByTestId('asset-library-count-assemblies')).toHaveTextContent('2')
    expect(screen.getByTestId(`assembly-card-${ARCH_WALL_ASSEMBLY.id}`)).toBeInTheDocument()
  })

  it('filters by search query and toggles Featured only on visual assets', () => {
    const packSet = makeCatalogPackSet()

    render(
      <AssetLibraryPanel
        packSet={packSet}
        hasSelectedPart={true}
        onAttachVisualAsset={jest.fn()}
        onApplyMaterial={jest.fn()}
      />,
    )

    // Toggle Featured only: hides non-featured EMT Conduit Sweep, keeps featured items.
    const featuredToggle = screen.getByTestId('asset-library-featured-toggle')
    fireEvent.click(featuredToggle)
    expect(featuredToggle).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('3')
    expect(screen.queryByTestId(`asset-card-${ELEC_CONDUIT_ASSET.id}`)).toBeNull()
    expect(screen.getByTestId(`asset-card-${ELEC_CABLE_TRAY_ASSET.id}`)).toBeInTheDocument()

    // Turn Featured only back off -> EMT Conduit Sweep returns.
    fireEvent.click(featuredToggle)
    expect(featuredToggle).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('4')
    expect(screen.getByTestId(`asset-card-${ELEC_CONDUIT_ASSET.id}`)).toBeInTheDocument()

    // Search for "conduit" filters assets and materials alike.
    const searchInput = screen.getByTestId('asset-library-search')
    fireEvent.change(searchInput, { target: { value: 'conduit' } })
    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('1')
    expect(screen.getByTestId(`asset-card-${ELEC_CONDUIT_ASSET.id}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`asset-card-${ARCH_CHAIR_ASSET.id}`)).toBeNull()

    activateTab('asset-library-tab-materials')
    expect(screen.getByTestId('asset-library-count-materials')).toHaveTextContent('1')
    expect(screen.getByTestId('material-card-electrical.emt_conduit')).toBeInTheDocument()

    // Non-matching search shows Empty state with reset filters action.
    fireEvent.change(searchInput, { target: { value: 'nonexistent-xyz-item' } })
    expect(screen.getByTestId('asset-library-empty-materials')).toBeInTheDocument()
  })

  it('displays community catalog extraAssets with downloadCount badge and extraMaterials', () => {
    const packSet = makeCatalogPackSet()
    const communityMat: MaterialDef = {
      id: 'electrical.community_copper_busbar',
      name: 'Community Tin-Plated Copper Busbar',
      category: 'busbar',
      color: '#c88052',
      roughness: 0.22,
      metalness: 0.94,
      pattern: 'metal',
    }

    render(
      <AssetLibraryPanel
        packSet={packSet}
        extraAssets={[COMMUNITY_PANEL_ASSET]}
        extraMaterials={[communityMat]}
        hasSelectedPart={true}
        onAttachVisualAsset={jest.fn()}
        onApplyMaterial={jest.fn()}
      />,
    )

    expect(screen.getByTestId('asset-library-count-assets')).toHaveTextContent('5')
    expect(screen.getByTestId(`asset-card-${COMMUNITY_PANEL_ASSET.id}`)).toBeInTheDocument()
    expect(screen.getByTestId(`asset-downloads-${COMMUNITY_PANEL_ASSET.id}`)).toHaveTextContent('1,425')
    expect(screen.getByTestId(`asset-meta-${COMMUNITY_PANEL_ASSET.id}`)).toHaveTextContent('By OpenAEC Community')

    activateTab('asset-library-tab-materials')
    expect(screen.getByTestId(`material-card-${communityMat.id}`)).toBeInTheDocument()
  })

  it('invokes 1-click attach, scatter, apply material, and apply assembly callbacks and disables attach when no part is selected', () => {
    const packSet = makeCatalogPackSet()
    const onAttachVisualAsset = jest.fn()
    const onScatterAsset = jest.fn()
    const onApplyMaterial = jest.fn()
    const onApplyLayerSet = jest.fn()

    const { rerender } = render(
      <AssetLibraryPanel
        packSet={packSet}
        hasSelectedPart={false}
        onAttachVisualAsset={onAttachVisualAsset}
        onScatterAsset={onScatterAsset}
        onApplyMaterial={onApplyMaterial}
        onApplyLayerSet={onApplyLayerSet}
      />,
    )

    // Without a selected part, Attach to Selected is disabled with a helpful hint.
    const disabledAttachBtn = screen.getByTestId(`asset-attach-${ELEC_CABLE_TRAY_ASSET.id}`)
    expect(disabledAttachBtn).toBeDisabled()
    expect(screen.getByTestId(`asset-attach-hint-${ELEC_CABLE_TRAY_ASSET.id}`)).toHaveTextContent(
      /select a part/i,
    )

    // Scatter on Site is shown only on vegetation/context assets and works without a selected part.
    expect(screen.queryByTestId(`asset-scatter-${ELEC_CABLE_TRAY_ASSET.id}`)).toBeNull()
    const scatterBtn = screen.getByTestId(`asset-scatter-${CIVIL_TREE_ASSET.id}`)
    expect(scatterBtn).toBeEnabled()
    fireEvent.click(scatterBtn)
    expect(onScatterAsset).toHaveBeenCalledTimes(1)
    expect(onScatterAsset).toHaveBeenCalledWith(CIVIL_TREE_ASSET)

    // With a part selected, Attach to Selected fires onAttachVisualAsset(asset).
    rerender(
      <AssetLibraryPanel
        packSet={packSet}
        hasSelectedPart={true}
        selectedPartLabel="Cable Tray Run"
        onAttachVisualAsset={onAttachVisualAsset}
        onScatterAsset={onScatterAsset}
        onApplyMaterial={onApplyMaterial}
        onApplyLayerSet={onApplyLayerSet}
      />,
    )

    const enabledAttachBtn = screen.getByTestId(`asset-attach-${ELEC_CABLE_TRAY_ASSET.id}`)
    expect(enabledAttachBtn).toBeEnabled()
    fireEvent.click(enabledAttachBtn)
    expect(onAttachVisualAsset).toHaveBeenCalledTimes(1)
    expect(onAttachVisualAsset).toHaveBeenCalledWith(ELEC_CABLE_TRAY_ASSET)

    // Switch to PBR Materials tab -> Apply to Selected fires onApplyMaterial(material).
    activateTab('asset-library-tab-materials')
    fireEvent.click(screen.getByTestId('material-apply-electrical.cable_tray_aluminum'))
    expect(onApplyMaterial).toHaveBeenCalledTimes(1)
    expect(onApplyMaterial).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'electrical.cable_tray_aluminum' }),
    )

    // Switch to Layer Assemblies tab -> Apply Assembly fires onApplyLayerSet(layerSet).
    activateTab('asset-library-tab-assemblies')
    fireEvent.click(screen.getByTestId(`assembly-apply-${ARCH_WALL_ASSEMBLY.id}`))
    expect(onApplyLayerSet).toHaveBeenCalledTimes(1)
    expect(onApplyLayerSet).toHaveBeenCalledWith(ARCH_WALL_ASSEMBLY)
  })
})
