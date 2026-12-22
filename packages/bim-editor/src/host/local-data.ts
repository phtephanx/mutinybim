import { hubChangeOrderMoves } from '../contracts/bim/change-orders/model'
import type {
  EditorChangeOrdersPort,
  EditorCostSourcePort,
  EditorDataAnswer,
  EditorDataHost,
  EditorDrawingSetsPort,
  EditorFirmLibraryPort,
  EditorLayoutPrefsPort,
  EditorResponsibilitiesPort,
  EditorRouteDefaultsPort,
  EditorSchedulePrefsPort,
  EditorSigningPort,
  EditorTitleBlocksPort,
  EditorViewPrefsPort,
} from '@permitzip/bim-editor-host'
import type { FileLibraryProvider, LibraryQuery, LibraryStorage } from '@permitzip/bim-library'
import type { CodeCheckView, SignoffEntriesResponse, SigningKeysResponse } from '../contracts/bim/signing/api'

/**
 * The standalone app's server requests: what one computer can answer by
 * itself. The library browser reads the built-in catalog and add-ons.
 * A connected firm parts host supplies the editor's reusable part types.
 * Layout, schedule column widths, route defaults and view positions last
 * for this visit.
 */

/** A host answer with a JSON body, the way a server would send it. */
export function jsonAnswer(body: unknown, status = 200): EditorDataAnswer {
  const text = JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text) as unknown,
    text: async () => text,
  }
}

const NO_FIRM_LIBRARY = 'This computer has no firm library to save to. The built-in library still works; to share items with a firm, open the model where a firm library is connected.'

function refusal(message: string): EditorDataAnswer {
  return jsonAnswer({ ok: false, code: 'read_only', message, error: message }, 403)
}

const BUILTIN = 'builtin'

const LOCAL_FIRM = 'firm:local'
const projectScopeOf = (projectId: string): string => `project:${projectId}`

/** Browser storage for the libraries on this computer; a plain in-memory map where there is none (tests, private windows that refuse it). */
function libraryStorage(): LibraryStorage {
  try {
    const stored = globalThis.localStorage as LibraryStorage | undefined
    if (stored) return stored
  } catch {
    // Storage can throw when a browser blocks it; the in-memory copy below is used instead.
  }
  return memoryLibraryStorage
}
const memoryData = new Map<string, string>()
const memoryLibraryStorage: LibraryStorage = {
  get length() {
    return memoryData.size
  },
  getItem: (key) => memoryData.get(key) ?? null,
  setItem: (key, value) => void memoryData.set(key, value),
  key: (index) => [...memoryData.keys()][index] ?? null,
}

/**
 * The libraries this computer can read and write: the built-in catalog, this
 * computer's own library (shared by every project opened here) and, when a
 * project is open, that project's library. Each is a `.mutinylib.json` file
 * in browser storage, read and written by the same `FileLibraryProvider` a
 * firm uses. Built fresh for each request so a save is seen at once; the
 * built-in layer is checked once and reused.
 */
function localLibrary(): (projectId?: string) => Promise<FileLibraryProvider> {
  let modules: Promise<[typeof import('@permitzip/bim-library'), typeof import('@permitzip/bim-library/bim-formula'), typeof import('@permitzip/bim-library/bim-calc')]> | null = null
  return async (projectId) => {
    modules ??= Promise.all([import('@permitzip/bim-library'), import('@permitzip/bim-library/bim-formula'), import('@permitzip/bim-library/bim-calc')]).catch((err: unknown) => {
      console.error('[local-data] the built-in library could not be loaded', err)
      modules = null
      throw err
    })
    const [{ FileLibraryProvider: Provider, builtinLibrarySource, storageLibraryFileSystem }, { bimFormulaEngine, bimUnitsCatalog }, { bimDemandProfileCheck }] = await modules
    const projectSource = projectId
      ? [{ scope: { id: projectScopeOf(projectId), kind: 'project' as const, name: 'This project' }, kind: 'folder' as const, path: `project/${encodeURIComponent(projectId)}` }]
      : []
    return new Provider({
      env: { formula: bimFormulaEngine, units: bimUnitsCatalog, checkDemandProfile: bimDemandProfileCheck },
      sources: [...projectSource, { scope: { id: LOCAL_FIRM, kind: 'firm' as const, name: 'My library (this computer)' }, kind: 'folder' as const, path: 'firm' }, builtinLibrarySource()],
      fs: storageLibraryFileSystem(libraryStorage()),
    })
  }
}

/** The project a scope id names (`project:<id>`); undefined for any other scope. */
const projectOfScope = (scope: string): string | undefined => (scope.startsWith('project:') ? scope.slice('project:'.length) : undefined)

export type LocalFirmPartsPort = Required<Pick<EditorFirmLibraryPort, 'partTypes' | 'publishPartTypeAtRevision'>>

const ONLY_DETAILS_HERE = 'This computer can keep reusable details in its own library. Other kinds of library items need a connected firm library to save to.'

function localFirmLibrary(parts?: LocalFirmPartsPort): EditorFirmLibraryPort {
  const library = localLibrary()
  const items = async (query: { readonly scope: string; readonly type?: string; readonly text?: string; readonly includeDeprecated?: boolean }): Promise<EditorDataAnswer> => {
    const provider = await library(projectOfScope(query.scope))
    const { scope, ...filters } = query
    // The type is the item type the editor asked for; an unknown one simply lists nothing.
    const listed = await provider.list(scope, filters as LibraryQuery).catch((err: unknown) => {
      // A scope this computer doesn't keep (another project's) has nothing to list.
      if (err instanceof Error && 'code' in err && err.code === 'unknown_scope') return []
      throw err
    })
    return jsonAnswer({ items: listed })
  }
  return {
    async scopes(input) {
      const provider = await library(input?.projectId)
      const scopes = await provider.scopes()
      const capabilities = await Promise.all(
        scopes.map(async (s) => {
          const base = await provider.capabilities(s.id)
          return { scope: s.id, ...base, ...(s.id === BUILTIN ? { reason: NO_FIRM_LIBRARY } : {}) }
        }),
      )
      return jsonAnswer({ scopes, capabilities })
    },
    async get(input) {
      const provider = await library(input.projectId)
      try {
        return jsonAnswer({ item: await provider.get(input.id, input.revision) })
      } catch (err) {
        return jsonAnswer({ error: err instanceof Error ? err.message : 'That library item could not be read.' }, 404)
      }
    },
    listOfType: ({ scope, type }) => items({ scope, type }),
    search: (query) => items(query),
    async publish({ scope, item, baseRevision }) {
      const candidate = item as { readonly type?: unknown }
      if (candidate.type !== 'detail_assembly') return refusal(ONLY_DETAILS_HERE)
      const provider = await library(projectOfScope(scope))
      if (!provider.publish) return refusal(NO_FIRM_LIBRARY)
      const result = await provider.publish(scope, item as Parameters<typeof provider.publish>[1], baseRevision)
      return jsonAnswer(result, result.ok ? 200 : result.code === 'conflict' ? 409 : result.code === 'invalid' ? 422 : 403)
    },
    fields: async () => jsonAnswer({ fields: [], project: { allowed: false, reason: NO_FIRM_LIBRARY } }),
    partTypes: parts ? () => parts.partTypes() : async () => jsonAnswer({ canPublish: false, partTypes: [] }),
    ...(parts && { publishPartTypeAtRevision: (input) => parts.publishPartTypeAtRevision(input) }),
    publishPartType: async () => refusal(NO_FIRM_LIBRARY),
    importPartType: async () => refusal(NO_FIRM_LIBRARY),
    // Only older hosts have a separate catalog for Place part.
    firmParts: async () => refusal(NO_FIRM_LIBRARY),
    scheduleTemplates: async () => jsonAnswer({ canWrite: false, firm: [] }),
    saveScheduleTemplate: async () => refusal(NO_FIRM_LIBRARY),
  }
}

/** No firm title blocks here: new sheets use the built-in title block types. */
const localTitleBlocks: EditorTitleBlocksPort = {
  list: async () => jsonAnswer({ choices: [], defaultId: null, canWrite: false }),
  makeDefault: async () => refusal(NO_FIRM_LIBRARY),
}

type Collapsed = { readonly [sectionId: string]: boolean }

function memoryLayoutPrefs(): EditorLayoutPrefsPort {
  const surfaces = new Map<string, { readonly surface: string; readonly collapsed: Collapsed; readonly widthPx: number | null }>()
  return {
    read: async () => jsonAnswer({ surfaces: [...surfaces.values()] }),
    async save(input) {
      surfaces.set(input.surface, { surface: input.surface, collapsed: input.collapsed, widthPx: input.widthPx })
      return jsonAnswer({ ok: true })
    },
  }
}

function memorySchedulePrefs(): EditorSchedulePrefsPort {
  const widths = new Map<string, { readonly [column: string]: number }>()
  const lastOpened = new Map<string, string>()
  const key = (projectId: string, viewId: string) => `${projectId}\u0000${viewId}`
  return {
    read: async ({ projectId, viewId }) => jsonAnswer({ viewId, columnWidths: widths.get(key(projectId, viewId)) ?? {}, frozenColumns: null, expandedRows: [], lastOpenedViewId: lastOpened.get(projectId) ?? null }),
    async opened({ projectId, viewId }) {
      lastOpened.set(projectId, viewId)
      return jsonAnswer({ ok: true })
    },
    async saveColumnWidths({ projectId, viewId, columnWidths }) {
      widths.set(key(projectId, viewId), columnWidths)
      return jsonAnswer({ ok: true })
    },
  }
}

const ROUTE_DOMAINS = ['duct', 'pipe'] as const
type RouteSettings = { readonly [setting: string]: unknown }

function memoryRouteDefaults(): EditorRouteDefaultsPort {
  const saved = new Map<string, RouteSettings>()
  const key = (scope: string, domain: string) => `${scope}\u0000${domain}`
  const rows = (projectId: string) =>
    ROUTE_DOMAINS.map((domain) => {
      const allProjects = saved.get(key('all', domain)) ?? null
      const thisProject = saved.get(key(projectId, domain)) ?? null
      const effective = allProjects || thisProject ? { ...(allProjects ?? {}), ...(thisProject ?? {}) } : null
      return { domain, allProjects, thisProject, effective }
    })
  const isSettings = (value: unknown): value is RouteSettings => typeof value === 'object' && value !== null && !Array.isArray(value)
  return {
    read: async ({ projectId }) => jsonAnswer({ defaults: rows(projectId) }),
    async save({ projectId, domain, scope, settings }) {
      const at = key(scope === 'all' ? 'all' : projectId, domain)
      if (settings === null) saved.delete(at)
      else if (isSettings(settings)) saved.set(at, settings)
      else return jsonAnswer({ error: 'Those route defaults are not settings this page can keep.' }, 400)
      return jsonAnswer({ defaults: rows(projectId) })
    },
  }
}

/** Where each 3D view was left and whether each view opens on its printed drawing, kept for this visit. */
function memoryViewPrefs(): EditorViewPrefsPort {
  const cameras = new Map<string, Map<string, unknown>>()
  const displays = new Map<string, Map<string, 'model' | 'drawing'>>()
  const of = <V>(byProject: Map<string, Map<string, V>>, projectId: string): Map<string, V> => {
    let m = byProject.get(projectId)
    if (!m) byProject.set(projectId, (m = new Map<string, V>()))
    return m
  }
  return {
    cameras: async ({ projectId }) => jsonAnswer({ cameras: Object.fromEntries(of(cameras, projectId)) }),
    async saveCamera({ projectId, viewKey, camera }) {
      of(cameras, projectId).set(viewKey, camera)
      return jsonAnswer({ viewKey })
    },
    displays: async ({ projectId }) => jsonAnswer({ displays: Object.fromEntries(of(displays, projectId)) }),
    async saveDisplay({ projectId, viewId, display }) {
      of(displays, projectId).set(viewId, display)
      return jsonAnswer({ viewId, display })
    },
  }
}

/**
 * Local multi-book reference price books (`costSource` port) so standalone / devserver Takeoff
 * schedules demonstrate live in-memory 5D pricing, Material/Labor/Equipment/OH&P breakdowns,
 * Schematic (UniFormat II) -> CD (CSI 2018) progression, and Contractor Bid Hot-Swap Leveling.
 * Rates never enter the shared BIM model.
 */
function memoryCostSource(seedShowcase = false): EditorCostSourcePort {
  const viewerCo = {
    organizationId: '00000000-0000-4000-8000-000000000001',
    name: seedShowcase ? 'Campus Engineer & Estimator (Local)' : 'Local Estimator',
  }
  const apexCo = { organizationId: '00000000-0000-4000-8000-000000000002', name: 'Apex Critical Infrastructure (GC Bid A)' }
  const summitCo = { organizationId: '00000000-0000-4000-8000-000000000003', name: 'Summit Mission Critical (GC Bid B)' }
  const devCo = { organizationId: '00000000-0000-4000-8000-000000000004', name: 'Campus Owner Pro Forma' }

  const books = seedShowcase
    ? [
    {
      id: 'campus-ref-2026',
      name: "Engineer's Estimate — Detailed CSI 2018",
      basis: 'estimate' as const,
      basisLevel: 'detailed_line',
      currency: 'USD',
      effectiveDate: '2026-12-01',
      notes: 'AACE Class 2 CSI MasterFormat 2018 baseline with full Material, Crew Labor Hours, Equipment, Indirects (10%) and OH&P (8%).',
      owner: viewerCo,
      mine: true,
      sharedOnProjects: [] as string[],
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'gc-bid-apex-2026',
      name: 'GC Bid A — Apex Critical Infrastructure',
      basis: 'contract' as const,
      basisLevel: 'contractor_bid',
      currency: 'USD',
      effectiveDate: '2026-12-03',
      notes: 'Complete turnkey Tier III Data Center + Campus bid covering all 9 CSI trade divisions.',
      owner: apexCo,
      mine: false,
      sharedOnProjects: ['showcase-demo'],
      updatedAt: '2026-12-03T00:00:00Z',
    },
    {
      id: 'gc-bid-summit-2026',
      name: 'GC Bid B — Summit Mission Critical',
      basis: 'contract' as const,
      basisLevel: 'contractor_bid',
      currency: 'USD',
      effectiveDate: '2026-12-04',
      notes: 'Competitive structural/cooling bid; excludes Division 27 05 36 overhead data cable tray (flagged in bid leveling!).',
      owner: summitCo,
      mine: false,
      sharedOnProjects: ['showcase-demo'],
      updatedAt: '2026-12-04T00:00:00Z',
    },
    {
      id: 'dev-schematic-2026',
      name: 'Developer Schematic Pro Forma (UniFormat II)',
      basis: 'budget' as const,
      basisLevel: 'schematic_assembly',
      currency: 'USD',
      effectiveDate: '2026-11-15',
      notes: 'AACE Class 4 early-phase UniFormat II assembly benchmarks (Substructure, Shell, MEP Services, IT Mission Critical).',
      owner: devCo,
      mine: false,
      sharedOnProjects: ['showcase-demo'],
      updatedAt: '2026-11-15T00:00:00Z',
    },
  ]
    : []

  const ratesByBook: Readonly<Record<string, readonly unknown[]>> = seedShowcase
    ? {
    'campus-ref-2026': [
      {
        system: 'firm:csi_2018', code: '03 30 00', stageId: null, typeKey: null, measure: 'qto.volume', unit: 'yd3', unitRateMinor: 68_500,
        breakdown: { materialMinor: 28_000, laborHoursPerUnit: 2.4, laborRateMinor: 9_500, crew: 'C-14 Concrete', equipmentMinor: 6_800, indirectPct: 10, markupPct: 8 },
        description: 'Cast-in-place structural slabs & pad footings ($685/yd³)',
      },
      {
        system: 'firm:csi_2018', code: '05 12 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 14_500,
        breakdown: { materialMinor: 7_400, laborHoursPerUnit: 0.42, laborRateMinor: 11_000, crew: 'E-2 Structural Steel', equipmentMinor: 1_200, indirectPct: 10, markupPct: 8 },
        description: 'Structural steel columns & roof girders ($145/lf)',
      },
      {
        system: 'firm:csi_2018', code: '22 30 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 925_000,
        breakdown: { materialMinor: 520_000, laborHoursPerUnit: 22, laborRateMinor: 11_500, crew: 'Q-1 Plumbing', equipmentMinor: 18_000, indirectPct: 10, markupPct: 8 },
        description: 'Building A water heater & RPZ backflow assembly ($9,250/ea)',
      },
      {
        system: 'firm:csi_2018', code: '23 74 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 2_425_000,
        breakdown: { materialMinor: 1_480_000, laborHoursPerUnit: 44, laborRateMinor: 11_800, crew: 'Q-9 Sheet Metal', equipmentMinor: 72_000, indirectPct: 10, markupPct: 8 },
        description: 'Building A packaged RTU & exhaust fan ($24,250/ea)',
      },
      {
        system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 32_000,
        breakdown: { materialMinor: 15_500, laborHoursPerUnit: 0.92, laborRateMinor: 12_000, crew: 'Q-15 Pipefitter', equipmentMinor: 1_400, indirectPct: 10, markupPct: 8 },
        description: 'Data hall chilled-water & liquid cooling headers ($320/lf)',
      },
      {
        system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 6_800_000,
        breakdown: { materialMinor: 4_350_000, laborHoursPerUnit: 96, laborRateMinor: 12_200, crew: 'Q-16 Chiller Rigging', equipmentMinor: 245_000, indirectPct: 10, markupPct: 8 },
        description: 'Air-cooled chillers, CRAHs & liquid-cooling CDUs ($68,000/ea)',
      },
      {
        system: 'firm:csi_2018', code: '26 24 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 8_500_000,
        breakdown: { materialMinor: 5_400_000, laborHoursPerUnit: 124, laborRateMinor: 12_800, crew: 'R-3 Electrical Gear', equipmentMinor: 260_000, indirectPct: 10, markupPct: 8 },
        description: '2N generators, transformers, 4000A SWBD, UPS & batteries ($85,000/ea)',
      },
      {
        system: 'firm:csi_2018', code: '26 25 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 42_000,
        breakdown: { materialMinor: 23_800, laborHoursPerUnit: 0.85, laborRateMinor: 12_500, crew: '2-Elec Busway', equipmentMinor: 1_400, indirectPct: 10, markupPct: 8 },
        description: '2N overhead enclosed busway A & B ($420/lf)',
      },
      {
        system: 'firm:csi_2018', code: '27 05 36', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 16_500,
        breakdown: { materialMinor: 7_200, laborHoursPerUnit: 0.55, laborRateMinor: 11_200, crew: '1-Elec Comms', equipmentMinor: 600, indirectPct: 10, markupPct: 8 },
        description: 'Open 18"×4" fiber/data cable tray grid ($165/lf)',
      },
      {
        system: 'firm:csi_2018', code: '27 11 16', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 1_250_000,
        breakdown: { materialMinor: 780_000, laborHoursPerUnit: 20, laborRateMinor: 11_500, crew: '2-Comms Tech', equipmentMinor: 40_000, indirectPct: 10, markupPct: 8 },
        description: '42U high-density IT server & MMR cabinets ($12,500/ea)',
      },
    ],
    'gc-bid-apex-2026': [
      { system: 'firm:csi_2018', code: '03 30 00', stageId: null, typeKey: null, measure: 'qto.volume', unit: 'yd3', unitRateMinor: 71_000, breakdown: { materialMinor: 29_500, laborHoursPerUnit: 2.35, laborRateMinor: 9_800, crew: 'Apex C-14', equipmentMinor: 7_100, indirectPct: 9, markupPct: 7 }, description: 'Apex concrete package' },
      { system: 'firm:csi_2018', code: '05 12 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 13_800, breakdown: { materialMinor: 7_100, laborHoursPerUnit: 0.39, laborRateMinor: 11_000, crew: 'Apex E-2', equipmentMinor: 1_100, indirectPct: 9, markupPct: 7 }, description: 'Apex structural steel package' },
      { system: 'firm:csi_2018', code: '22 30 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 900_000, breakdown: { materialMinor: 510_000, laborHoursPerUnit: 20, laborRateMinor: 11_500, crew: 'Apex Q-1', equipmentMinor: 16_000, indirectPct: 9, markupPct: 7 }, description: 'Apex plumbing equipment' },
      { system: 'firm:csi_2018', code: '23 74 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 2_380_000, breakdown: { materialMinor: 1_450_000, laborHoursPerUnit: 42, laborRateMinor: 11_800, crew: 'Apex Q-9', equipmentMinor: 68_000, indirectPct: 9, markupPct: 7 }, description: 'Apex RTU & exhaust' },
      { system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 33_500, breakdown: { materialMinor: 16_400, laborHoursPerUnit: 0.96, laborRateMinor: 12_200, crew: 'Apex Q-15', equipmentMinor: 1_500, indirectPct: 9, markupPct: 7 }, description: 'Apex chilled-water piping' },
      { system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 6_650_000, breakdown: { materialMinor: 4_250_000, laborHoursPerUnit: 92, laborRateMinor: 12_200, crew: 'Apex Q-16', equipmentMinor: 230_000, indirectPct: 9, markupPct: 7 }, description: 'Apex chillers, CRAHs & CDUs' },
      { system: 'firm:csi_2018', code: '26 24 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 8_250_000, breakdown: { materialMinor: 5_250_000, laborHoursPerUnit: 118, laborRateMinor: 12_800, crew: 'Apex R-3', equipmentMinor: 250_000, indirectPct: 9, markupPct: 7 }, description: 'Apex 2N critical power gear' },
      { system: 'firm:csi_2018', code: '26 25 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 40_500, breakdown: { materialMinor: 23_000, laborHoursPerUnit: 0.80, laborRateMinor: 12_500, crew: 'Apex Busway', equipmentMinor: 1_300, indirectPct: 9, markupPct: 7 }, description: 'Apex 2N overhead busway' },
      { system: 'firm:csi_2018', code: '27 05 36', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 17_200, breakdown: { materialMinor: 7_600, laborHoursPerUnit: 0.58, laborRateMinor: 11_400, crew: 'Apex Comms', equipmentMinor: 600, indirectPct: 9, markupPct: 7 }, description: 'Apex overhead fiber tray' },
      { system: 'firm:csi_2018', code: '27 11 16', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 1_210_000, breakdown: { materialMinor: 760_000, laborHoursPerUnit: 18, laborRateMinor: 11_500, crew: 'Apex IT', equipmentMinor: 35_000, indirectPct: 9, markupPct: 7 }, description: 'Apex 42U server cabinets' },
    ],
    // GC Bid B intentionally omits CSI 27 05 36 (Cable Trays) so Bid Leveling flags a real scope exclusion!
    'gc-bid-summit-2026': [
      { system: 'firm:csi_2018', code: '03 30 00', stageId: null, typeKey: null, measure: 'qto.volume', unit: 'yd3', unitRateMinor: 64_000, breakdown: { materialMinor: 26_500, laborHoursPerUnit: 2.2, laborRateMinor: 9_200, crew: 'Summit C-14', equipmentMinor: 6_200, indirectPct: 8, markupPct: 6 }, description: 'Summit concrete package' },
      { system: 'firm:csi_2018', code: '05 12 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 15_200, breakdown: { materialMinor: 7_900, laborHoursPerUnit: 0.45, laborRateMinor: 11_200, crew: 'Summit E-2', equipmentMinor: 1_300, indirectPct: 8, markupPct: 6 }, description: 'Summit structural steel package' },
      { system: 'firm:csi_2018', code: '22 30 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 960_000, breakdown: { materialMinor: 540_000, laborHoursPerUnit: 24, laborRateMinor: 11_800, crew: 'Summit Q-1', equipmentMinor: 18_000, indirectPct: 8, markupPct: 6 }, description: 'Summit plumbing' },
      { system: 'firm:csi_2018', code: '23 74 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 2_500_000, breakdown: { materialMinor: 1_530_000, laborHoursPerUnit: 46, laborRateMinor: 12_000, crew: 'Summit Q-9', equipmentMinor: 75_000, indirectPct: 8, markupPct: 6 }, description: 'Summit RTU' },
      { system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 29_500, breakdown: { materialMinor: 14_200, laborHoursPerUnit: 0.85, laborRateMinor: 11_800, crew: 'Summit Q-15', equipmentMinor: 1_200, indirectPct: 8, markupPct: 6 }, description: 'Summit cooling headers' },
      { system: 'firm:csi_2018', code: '23 64 26', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 6_450_000, breakdown: { materialMinor: 4_100_000, laborHoursPerUnit: 88, laborRateMinor: 12_000, crew: 'Summit Q-16', equipmentMinor: 220_000, indirectPct: 8, markupPct: 6 }, description: 'Summit chillers & CDUs' },
      { system: 'firm:csi_2018', code: '26 24 00', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 8_850_000, breakdown: { materialMinor: 5_650_000, laborHoursPerUnit: 130, laborRateMinor: 13_000, crew: 'Summit R-3', equipmentMinor: 270_000, indirectPct: 8, markupPct: 6 }, description: 'Summit 2N critical power' },
      { system: 'firm:csi_2018', code: '26 25 00', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 44_000, breakdown: { materialMinor: 25_000, laborHoursPerUnit: 0.90, laborRateMinor: 12_800, crew: 'Summit Busway', equipmentMinor: 1_500, indirectPct: 8, markupPct: 6 }, description: 'Summit 2N busway' },
      { system: 'firm:csi_2018', code: '27 11 16', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 1_190_000, breakdown: { materialMinor: 745_000, laborHoursPerUnit: 18, laborRateMinor: 11_200, crew: 'Summit IT', equipmentMinor: 35_000, indirectPct: 8, markupPct: 6 }, description: 'Summit IT cabinets' },
    ],
    'dev-schematic-2026': [
      { system: 'firm:uniformat_ii', code: 'A10', stageId: null, typeKey: null, measure: 'qto.volume', unit: 'yd3', unitRateMinor: 72_000, description: 'UniFormat II A10 — Foundations & Slab-on-Grade ($720/yd³ schematic)' },
      { system: 'firm:uniformat_ii', code: 'B10', stageId: null, typeKey: null, measure: 'qto.length', unit: 'ft', unitRateMinor: 15_500, description: 'UniFormat II B10 — Superstructure Framing ($155/lf schematic)' },
      { system: 'firm:uniformat_ii', code: 'D30', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 6_200_000, description: 'UniFormat II D30 — HVAC & Mission-Critical Cooling Allowance' },
      { system: 'firm:uniformat_ii', code: 'D50', stageId: null, typeKey: null, measure: 'qto.count', unit: 'ea', unitRateMinor: 8_900_000, description: 'UniFormat II D50 — 2N Electrical & Critical Power Allowance' },
    ],
  }
    : {}

  return {
    list: async () => jsonAnswer({ companies: [{ ...viewerCo, via: 'membership' }], canWrite: false, books }),
    read: async ({ id }) => {
      const book = books.find((b) => b.id === id)
      return book ? jsonAnswer({ book, rates: ratesByBook[id] ?? [], readerCompany: viewerCo }) : jsonAnswer({ error: 'No local price book with that id.' }, 404)
    },
    create: async () => refusal(NO_FIRM_LIBRARY),
    update: async () => refusal(NO_FIRM_LIBRARY),
    remove: async () => refusal(NO_FIRM_LIBRARY),
    replaceRates: async () => refusal(NO_FIRM_LIBRARY),
    shares: async () => jsonAnswer({ shares: [] }),
    shareTargets: async () => jsonAnswer({ companies: [] }),
    share: async () => refusal(NO_FIRM_LIBRARY),
    unshare: async () => refusal(NO_FIRM_LIBRARY),
  }
}

/**
 * Local in-memory responsibilities & merge-review adapter (`#33`) so standalone / devserver
 * Checklist and Responsibilities screens work cleanly without unavailable-host error cards.
 */
function memoryResponsibilities(seedShowcase = false): EditorResponsibilitiesPort {
  const viewerId = 'local-pe-1'
  const powers = { canName: true, canApprove: true, canPropose: true }
  const responsibilities = seedShowcase
    ? [
    {
      id: 'resp-lead-mep',
      partyKind: 'person' as const,
      personId: viewerId,
      organizationId: null,
      firmEntryId: null,
      label: 'Lead Engineer of Record (Local PE)',
      discipline: 'electrical',
      scope: { wholeDiscipline: true },
      wholeDiscipline: true,
      scopeWords: 'Whole electrical discipline',
      approvalRule: 'any_one' as const,
      namedAt: '2026-12-01T00:00:00Z',
      acceptedAt: '2026-12-01T00:00:00Z',
      acceptedSignoffSeq: 1,
      pendingRequest: false,
      counts: true,
      isMine: true,
    },
    {
      id: 'resp-lead-mech',
      partyKind: 'person' as const,
      personId: viewerId,
      organizationId: null,
      firmEntryId: null,
      label: 'Lead Engineer of Record (Local PE)',
      discipline: 'mechanical',
      scope: { wholeDiscipline: true },
      wholeDiscipline: true,
      scopeWords: 'Whole mechanical discipline',
      approvalRule: 'any_one' as const,
      namedAt: '2026-12-01T00:00:00Z',
      acceptedAt: '2026-12-01T00:00:00Z',
      acceptedSignoffSeq: 2,
      pendingRequest: false,
      counts: true,
      isMine: true,
    },
  ]
    : []
  return {
    list: async ({ projectId }) =>
      jsonAnswer({
        modelId: projectId,
        viewerId,
        powers,
        leads: seedShowcase ? [{ ref: viewerId, label: 'Lead Engineer of Record (Local PE)' }] : [],
        deciders: seedShowcase ? [{ id: viewerId, label: 'Lead Engineer of Record (Local PE)' }] : [],
        canDecideRequests: true,
        candidates: seedShowcase ? [{ id: viewerId, label: 'Lead Engineer of Record (Local PE)', email: null }] : [],
        firms: [],
        responsibilities,
      }),
    name: async () => jsonAnswer({ id: `resp-${Date.now()}` }),
    take: async () => jsonAnswer({ id: `resp-${Date.now()}`, outcome: 'taken', signoffSeq: 3, already: false, sentTo: [] }),
    decideRequest: async ({ id, input }) => jsonAnswer({ id, granted: (input as { grant?: unknown } | null)?.grant === true }),
    remove: async ({ id }) => jsonAnswer({ id }),
    accept: async ({ id }) => jsonAnswer({ id, acceptedAt: new Date().toISOString(), signoffSeq: 4 }),
    merges: async ({ projectId }) => jsonAnswer({ modelId: projectId, viewerId, powers, proposals: [] }),
    proposeMerge: async () => jsonAnswer({ id: `proposal-${Date.now()}`, refreshed: false }),
    decideMergePart: async () => jsonAnswer({ error: 'There are no merge proposals to review on this computer.' }, 404),
    recordLanded: async () => jsonAnswer({ error: 'There are no merge proposals to review on this computer.' }, 404),
  }
}

/**
 * Local in-memory Change Orders & Change Significance adapter (`#33`) so standalone / devserver
 * demonstrates AIA-style Change Orders (separate from Designer of Record pricing) out of the box.
 */
function memoryChangeOrders(seedShowcase = false): EditorChangeOrdersPort {
  const viewerId = 'local-owner-1'
  const sampleOrders: Array<Record<string, unknown>> = seedShowcase
    ? [
    {
      id: 'pco-campus-001',
      contractTrack: 'construction_co',
      number: 'PCO-001',
      target: { kind: 'version_range', fromRevision: 1, toRevision: 1200 },
      targetWords: 'Bulletin ASI-002 · Building B Data Hall 02 Busway & CRAH Scope',
      title: 'PCO-001 — Data Hall 02 Overhead 2N Busway & Liquid Cooling Expansion',
      description:
        'GC pricing proposal responding to Bulletin ASI-002 & RFI-101: adds East Pod Data Hall 02 4000A 2N overhead busways, two 300 kW CRAH units, and 4" chilled-water header piping. Shared record carries quantities only; each party prices privately with its own cost book.',
      addressee: { kind: 'organization', id: '00000000-0000-4000-8000-000000000001', label: 'Campus Owner / Developer' },
      status: 'sent',
      statusKnown: 'sent',
      statusWords: 'Submitted by GC · Awaiting EOR review & Owner approval',
      reason: 'Owner-directed Tier III capacity expansion from 1.2 MW to 2.4 MW (Data Hall 02 pod).',
      citation: 'ASI-002 / RFI-101 / SUB-26-01 / Sheets E-152 & M-152',
      deltaDigest: 'sha256:pco-campus-001-qty-delta',
      openedByLabel: 'Apex Critical Infrastructure (GC)',
      openedByRole: 'gc',
      openedAt: '2026-12-04T14:00:00Z',
      sentAt: '2026-12-04T15:30:00Z',
      decidedAt: null,
      iAmAddressee: true,
      iOpenedIt: false,
      addresseeHasLogin: true,
      invitePending: false,
      addresseeEmail: null,
      waitingWords: 'Awaiting EOR technical scope review & Owner commercial approval',
      linkedRecordIds: ['q-campus-busway-clearance', 'sub-campus-26-01', 'det-campus-busway-basis', 'div-campus-crah-plenum'],
      elementIds: ['show-hall-busway-a-dh2-s1', 'show-hall-busway-a-dh2-s2', 'dc-crah-1', 'dc-crah-2'],
      quantityDeltas: [
        { system: 'firm:csi_2018', measure: 'qto.length', csiCode: '26 25 00', description: '4000A 2N Overhead Feeder Busway (Data Hall 02)', deltaQty: 184, unit: 'ft' },
        { system: 'firm:csi_2018', measure: 'qto.count', csiCode: '23 64 26', description: '300 kW Chilled-Water CRAH Units + Plenum', deltaQty: 2, unit: 'ea' },
        { system: 'firm:csi_2018', measure: 'qto.length', csiCode: '23 21 13', description: '4" Insulated CHW Distribution Header Piping', deltaQty: 140, unit: 'ft' },
      ],
    },
    {
      id: 'asr-campus-001',
      contractTrack: 'design_asr',
      number: 'ASR-001',
      target: { kind: 'version_range', fromRevision: 1, toRevision: 1200 },
      targetWords: 'Owner-Directed Redesign · Data Hall 02 (1.2 MW → 2.4 MW)',
      title: 'ASR-001 — Additional Engineering Services: Data Hall 02 Redesign & IFC Re-Seal',
      description:
        'Separate Owner ↔ Design Firm Additional Services Request covering revised electrical short-circuit study, chilled-water hydraulic re-calc, and re-sealed Sheets E-152 / M-152. Kept strictly separate from the GC construction contract.',
      addressee: { kind: 'organization', id: '00000000-0000-4000-8000-000000000001', label: 'Campus Owner / Developer' },
      status: 'draft',
      statusKnown: 'draft',
      statusWords: 'Draft (Design Firm ↔ Owner)',
      reason: 'Owner-requested post-DD capacity increase outside base design scope.',
      citation: 'ASI-002 / Issued Set DD-REV-1',
      deltaDigest: 'sha256:asr-campus-001-scope',
      openedByLabel: 'MEP Design Firm (EOR)',
      openedByRole: 'eor',
      openedAt: '2026-12-04T16:15:00Z',
      sentAt: null,
      decidedAt: null,
      iAmAddressee: true,
      iOpenedIt: true,
      addresseeHasLogin: true,
      invitePending: false,
      addresseeEmail: null,
      waitingWords: 'Draft — EOR to submit to Owner for Additional Services authorization',
      linkedRecordIds: ['issued-campus-dd-rev1', 'det-campus-busway-basis'],
      elementIds: ['show-hall-busway-a-dh2-s1', 'dc-crah-1'],
      quantityDeltas: [
        { system: 'firm:csi_2018', csiCode: '01 31 00', description: 'Electrical Short-Circuit / Coordination Study Revision', deltaQty: 32, unit: 'h' },
        { system: 'firm:csi_2018', csiCode: '01 31 00', description: 'Mechanical CHW Hydraulic Re-Calc & Sheet Re-Seal', deltaQty: 24, unit: 'h' },
      ],
    },
  ]
    : []
  const sampleEvents = new Map<string, Array<Record<string, unknown>>>(
    seedShowcase
      ? [
          [
            'pco-campus-001',
            [
              { from: null, to: 'draft', reason: 'GC opened PCO-001 from EOR Bulletin ASI-002 & RFI-101', citation: 'ASI-002 / RFI-101', at: '2026-12-04T14:00:00Z' },
              { from: 'draft', to: 'sent', reason: 'GC submitted private quantity-delta pricing for EOR technical review & Owner approval', citation: 'Sheets E-152 / M-152', at: '2026-12-04T15:30:00Z' },
            ],
          ],
          [
            'asr-campus-001',
            [
              { from: null, to: 'draft', reason: 'EOR drafted Additional Services scope for post-DD capacity expansion', citation: 'DD-REV-1', at: '2026-12-04T16:15:00Z' },
            ],
          ],
        ]
      : [],
  )
  const companies = seedShowcase
    ? [
        { kind: 'organization', id: '00000000-0000-4000-8000-000000000002', label: 'Apex Critical Infrastructure (GC Bid A)', detail: 'General Contractor' },
        { kind: 'organization', id: '00000000-0000-4000-8000-000000000003', label: 'Summit Mission Critical (GC Bid B)', detail: 'General Contractor' },
      ]
    : []
  // One local host can open several projects, including the same sample ids in each.
  const projects = new Map<string, { orders: typeof sampleOrders; eventsByOrder: typeof sampleEvents }>()
  function project(projectId: string) {
    let data = projects.get(projectId)
    if (!data) {
      const orders = sampleOrders.map((order) => ({ ...order }))
      const eventsByOrder = new Map([...sampleEvents].map(([id, events]) => [id, [...events]]))
      data = { orders, eventsByOrder }
      projects.set(projectId, data)
    }
    return data
  }

  // The sample orders and a new order's request don't name the model: it is always the open project's.
  const forProject = (order: Record<string, unknown>, projectId: string) => ({
    ...order,
    target: { ...(order.target as object), modelId: projectId },
    canReviewScope: order.contractTrack === 'construction_co',
  })
  return {
    significance: async ({ projectId }) => jsonAnswer({ modelId: projectId, viewerId, current: [], mine: [] }),
    classify: async () => jsonAnswer({ id: `sig-${Date.now()}`, targetKey: 'local', kind: 'design_change' }),
    list: async ({ projectId }) =>
      jsonAnswer({
        modelId: projectId,
        powers: { canOpen: true, canInvite: false, onProject: true },
        orders: project(projectId).orders.map((o) => forProject(o, projectId)),
      }),
    read: async ({ projectId, id }) => {
      const { orders, eventsByOrder } = project(projectId)
      const order = orders.find((o) => o.id === id)
      return order ? jsonAnswer({ order: forProject(order, projectId), events: eventsByOrder.get(id) ?? [] }) : jsonAnswer({ error: 'Change order not found.' }, 404)
    },
    open: async ({ projectId, body }) => {
      const { orders, eventsByOrder } = project(projectId)
      const b = body as Record<string, unknown>
      const addressee = b.addressee as { readonly id?: string } | undefined
      const track = b.contractTrack === 'design_asr' ? 'design_asr' : 'construction_co'
      const prefix = track === 'design_asr' ? 'ASR' : 'PCO'
      const num = String(orders.length + 1).padStart(3, '0')
      const id = `${prefix.toLowerCase()}-local-${orders.length + 1}`
      const now = new Date().toISOString()
      const openedByLabel =
        typeof b.openedByLabel === 'string' && b.openedByLabel.trim()
          ? b.openedByLabel.trim()
          : track === 'design_asr'
            ? 'Design Firm (EOR)'
            : 'General Contractor (GC)'
      orders.unshift({
        id,
        contractTrack: track,
        number: `${prefix}-${num}`,
        target: b.target ?? { kind: 'version_range', fromRevision: 1, toRevision: 2 },
        targetWords: typeof b.targetWords === 'string' && b.targetWords.trim() ? b.targetWords.trim() : 'Working revision range',
        title: String(b.title ?? `${prefix}-${num} — New Change Order`),
        description: typeof b.description === 'string' ? b.description : null,
        // A picked contact or company arrives by id only.
        addressee: addressee
          ? { label: companies.find((c) => c.id === addressee.id)?.label ?? 'The addressed party', ...addressee }
          : { kind: 'organization', id: '00000000-0000-4000-8000-000000000001', label: 'Owner / Developer' },
        status: 'draft',
        statusKnown: 'draft',
        statusWords: 'Draft',
        reason: typeof b.reason === 'string' ? b.reason : null,
        citation: typeof b.citation === 'string' ? b.citation : null,
        deltaDigest: typeof b.deltaDigest === 'string' ? b.deltaDigest : null,
        openedByLabel,
        openedByRole: track === 'design_asr' ? 'eor' : 'gc',
        openedAt: now,
        sentAt: null,
        decidedAt: null,
        iAmAddressee: true,
        iOpenedIt: true,
        addresseeHasLogin: true,
        invitePending: false,
        addresseeEmail: null,
        waitingWords: 'Draft — submit for review when ready',
        linkedRecordIds: Array.isArray(b.linkedRecordIds) ? b.linkedRecordIds : [],
        elementIds: Array.isArray(b.elementIds) ? b.elementIds : [],
        quantityDeltas: Array.isArray(b.quantityDeltas) ? b.quantityDeltas : [],
      })
      eventsByOrder.set(id, [{ from: null, to: 'draft', reason: `Opened by ${openedByLabel}`, citation: typeof b.citation === 'string' ? b.citation : null, at: now }])
      return jsonAnswer({ id })
    },
    setStatus: async ({ projectId, id, input }) => {
      const { orders, eventsByOrder } = project(projectId)
      const order = orders.find((o) => o.id === id)
      if (!order) return jsonAnswer({ error: 'Change order not found.' }, 404)
      const body = input as { status: string; reason?: string; citation?: string }
      const prev = String(order.status)
      const moves = hubChangeOrderMoves({
        status: prev,
        iOpenedIt: order.iOpenedIt === true,
        iAmAddressee: order.iAmAddressee === true,
        canReviewScope: order.contractTrack === 'construction_co',
      })
      if (!moves.some((move) => move === body.status)) return jsonAnswer({ error: 'This action is unavailable. Check the current status of this change order.' }, 409)
      const statusLabels: Record<string, string> = {
        draft: 'Draft',
        sent: 'Submitted · Awaiting EOR review & Owner approval',
        eor_reviewed: 'EOR Technically Reviewed · Ready for Owner Approval',
        accepted: 'Approved / Executed Change Order',
        refused: 'Refused by Owner',
        no_cost: 'Closed — No Cost Impact',
        withdrawn: 'Withdrawn',
      }
      order.status = body.status
      order.statusKnown = body.status
      order.statusWords = statusLabels[body.status] ?? body.status.replace(/_/g, ' ')
      if (body.reason) order.reason = body.reason
      if (body.citation) order.citation = body.citation
      const now = new Date().toISOString()
      if (body.status === 'sent' && !order.sentAt) order.sentAt = now
      if (body.status === 'accepted' || body.status === 'refused' || body.status === 'no_cost') order.decidedAt = now
      const list = eventsByOrder.get(id) ?? []
      list.push({ from: prev, to: body.status, reason: body.reason ?? `Status changed to ${body.status}`, citation: body.citation ?? null, at: now })
      eventsByOrder.set(id, list)
      return jsonAnswer({ id, status: body.status, order: forProject(order, projectId), events: list })
    },
    searchAddressees: async () => jsonAnswer({ options: companies, note: null }),
    invite: async () => refusal(NO_FIRM_LIBRARY),
    linkInvite: async () => refusal(NO_FIRM_LIBRARY),
    forMe: async () => jsonAnswer({ orders: [] }),
  }
}

/** Local standalone signing ledger: answers cleanly so Responsibilities & Sign-off screens never show host-unavailable errors. */
function memorySigning(): EditorSigningPort {
  const localMsg = 'Local standalone preview — hardware/PQC passkey enrolment is available when connected to a signing host.'
  const noCodes = { ok: false, reason: localMsg, locked: false } satisfies CodeCheckView
  return {
    keys: async () => jsonAnswer({ keys: [], rpId: 'localhost', totp: { state: 'none', addedAt: null, lastUsedAt: null, lockedUntil: null }, attachWindowMinutes: 0 } satisfies SigningKeysResponse),
    beginPasskey: async () => refusal(localMsg),
    addPasskey: async () => refusal(localMsg),
    renamePasskey: async () => refusal(localMsg),
    removePasskey: async () => refusal(localMsg),
    entries: async () => jsonAnswer({ entries: [], attachWindowMinutes: 0, keyLogs: [] } satisfies SignoffEntriesResponse),
    attachSignature: async () => refusal(localMsg),
    attachVerification: async () => refusal(localMsg),
    beginTotp: async () => refusal(localMsg),
    confirmTotp: async () => jsonAnswer(noCodes),
    removeTotp: async () => jsonAnswer(noCodes),
    checkTotp: async () => jsonAnswer(noCodes),
  }
}

export interface LocalDataHostOptions {
  /** Seed Showcase demo records (Change Orders, reference price books, responsibilities). Must stay false for real projects. */
  readonly showcaseSeed?: boolean
}

/** The standalone app's server requests: what one computer and the local model server can answer. */
export function createLocalDataHost(
  parts?: LocalFirmPartsPort,
  drawingSets?: EditorDrawingSetsPort,
  options?: LocalDataHostOptions,
): EditorDataHost {
  const seedShowcase = Boolean(options?.showcaseSeed)
  return {
    ...(seedShowcase && { sampleDecisionTemplates: true }),
    firmLibrary: localFirmLibrary(parts),
    ...(drawingSets && { drawingSets }),
    titleBlocks: localTitleBlocks,
    costSource: memoryCostSource(seedShowcase),
    responsibilities: memoryResponsibilities(seedShowcase),
    changeOrders: memoryChangeOrders(seedShowcase),
    signing: memorySigning(),
    layoutPrefs: memoryLayoutPrefs(),
    schedulePrefs: memorySchedulePrefs(),
    routeDefaults: memoryRouteDefaults(),
    viewPrefs: memoryViewPrefs(),
  }
}
