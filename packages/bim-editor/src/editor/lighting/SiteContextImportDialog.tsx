'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleAlert, Download, Globe, Layers, MapPin } from 'lucide-react'
import {
  buildSiteImageryDrapeFromGeoBounds,
  generateSyntheticSiteContextBundle,
  isSiteContextPreviewOnly,
  prepareSiteMassingImport,
  type SiteMassingSource,
  normalizeAngleDeg,
  normalizeSiteLocation,
  type DemElevationGrid,
  type SiteContextMassing,
  type SiteContextProviderBundle,
  type SiteGeoOrigin,
  type SiteVisualContext,
} from '@permitzip/bim-kernel'
import type { EditorSiteContextLayer, EditorSiteContextPort } from '@permitzip/bim-editor-host'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../ui/dialog'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Separator } from '../../ui/separator'
import { Spinner } from '../../ui/spinner'
import { Switch } from '../../ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import { Textarea } from '../../ui/textarea'

/** Payload emitted when the user applies fetched or imported site context to the model. */
export interface SiteContextApplyPayload {
  /** Only live fetches replace the previously fetched buildings. */
  readonly importMode?: 'fetch' | 'geojson'
  readonly massingSources?: readonly SiteMassingSource[]
  readonly latitudeDeg: number
  readonly longitudeDeg: number
  readonly trueNorthDeg: number
  readonly elevationMm?: number
  readonly visualContextPatch: Partial<SiteVisualContext>
  readonly demGrid?: DemElevationGrid
  readonly attribution?: string
}

export interface SiteContextImportDialogProps {
  /** Controlled open state (optional; defaults to uncontrolled internal state). */
  readonly open?: boolean
  /** Callback when the dialog open state changes. */
  readonly onOpenChange?: (open: boolean) => void
  /** Disable opening the site context dialog (e.g. outside 3D views). */
  readonly disabled?: boolean
  /** Hide the inline status-bar trigger button when opened from an external menu/popover. */
  readonly hideTrigger?: boolean
  /** Optional extra classes for the trigger button. */
  readonly className?: string
  /** Optional initial georeferenced origin used to pre-populate the form. */
  readonly initialOrigin?: Partial<SiteGeoOrigin> | null
  /** Convenience initial latitude in decimal degrees (overrides `initialOrigin.latitudeDeg`). */
  readonly initialLatitudeDeg?: number
  /** Convenience initial longitude in decimal degrees (overrides `initialOrigin.longitudeDeg`). */
  readonly initialLongitudeDeg?: number
  /** Convenience initial true north angle in degrees clockwise from plan +Y. */
  readonly initialTrueNorthDeg?: number
  /** Convenience initial datum elevation in millimetres. */
  readonly initialElevationMm?: number
  /** Default fetch radius around the project origin in metres (default 150). */
  readonly defaultRadiusM?: number
  /** Optional host-provided georeferenced site-context port. */
  readonly siteContextPort?: EditorSiteContextPort | null
  /** Optional HTTP endpoint used when `siteContextPort` is omitted (default `"/api/site-context"`). */
  readonly endpointUrl?: string
  /** Invoked when the user clicks "Apply to Site". */
  readonly onApply: (payload: SiteContextApplyPayload) => void | Promise<void>
}

type SiteContextTabId = 'fetch' | 'geojson'

interface FetchedSiteContextPreview {
  readonly invalidBuildings: boolean
  readonly massingSources?: readonly SiteMassingSource[]
  readonly surroundingMassing?: readonly SiteContextMassing[]
  readonly demGrid?: DemElevationGrid
  readonly imageryDrape?: SiteVisualContext['imageryDrape']
  readonly attribution?: string
  readonly provider?: string
  readonly previewOnly: boolean
}

type GeoJsonParseState =
  | { readonly status: 'empty'; readonly massing: readonly SiteContextMassing[]; readonly error: null }
  | { readonly status: 'error'; readonly massing: readonly SiteContextMassing[]; readonly error: string }
  | { readonly status: 'valid'; readonly sources: readonly SiteMassingSource[]; readonly massing: readonly SiteContextMassing[]; readonly error: null }

const DEFAULT_LATITUDE_DEG = 40.7128
const DEFAULT_LONGITUDE_DEG = -74.006
const DEFAULT_TRUE_NORTH_DEG = 0
const DEFAULT_RADIUS_M = 150
const DEFAULT_EXCLUDE_RADIUS_M = 0
const DEFAULT_ENDPOINT_URL = '/api/site-context'

const GEOJSON_PLACEHOLDER = `{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": { "name": "Adjacent Block", "building:levels": 4 },
      "geometry": {
        "type": "Polygon",
        "coordinates": [[[-74.0055, 40.7130], [-74.0052, 40.7130], [-74.0052, 40.7132], [-74.0055, 40.7132], [-74.0055, 40.7130]]]
      }
    }
  ]
}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isGeoBoundingBox(value: unknown): value is DemElevationGrid['boundsWgs84'] {
  if (!isRecord(value)) return false
  return (
    typeof value.south === 'number' &&
    Number.isFinite(value.south) &&
    typeof value.west === 'number' &&
    Number.isFinite(value.west) &&
    typeof value.north === 'number' &&
    Number.isFinite(value.north) &&
    typeof value.east === 'number' &&
    Number.isFinite(value.east)
  )
}

function isDemElevationGrid(value: unknown): value is DemElevationGrid {
  if (!isRecord(value)) return false
  if (
    typeof value.cols !== 'number' ||
    !Number.isFinite(value.cols) ||
    value.cols < 2 ||
    typeof value.rows !== 'number' ||
    !Number.isFinite(value.rows) ||
    value.rows < 2
  ) {
    return false
  }
  return (
    isGeoBoundingBox(value.boundsWgs84) &&
    Array.isArray(value.elevationsM) &&
    value.elevationsM.length >= Math.floor(value.cols) * Math.floor(value.rows)
  )
}

function normalizeProviderBundle(raw: unknown): SiteContextProviderBundle | null {
  if (!isRecord(raw)) return null
  const withheld = isRecord(raw.demCoverage) && raw.demCoverage.status !== 'complete'
  const demGrid = !withheld && isDemElevationGrid(raw.demGrid) ? raw.demGrid : undefined
  let imagery: SiteContextProviderBundle['imagery']
  if (
    isRecord(raw.imagery) &&
    typeof raw.imagery.uri === 'string' &&
    raw.imagery.uri.trim().length > 0 &&
    isGeoBoundingBox(raw.imagery.boundsWgs84)
  ) {
    imagery = {
      uri: raw.imagery.uri.trim(),
      boundsWgs84: raw.imagery.boundsWgs84,
      ...(typeof raw.imagery.opacity === 'number' && Number.isFinite(raw.imagery.opacity)
        ? { opacity: raw.imagery.opacity }
        : {}),
    }
  }
  const attribution =
    typeof raw.attribution === 'string' && raw.attribution.trim().length > 0
      ? raw.attribution.trim()
      : undefined
  const provider =
    typeof raw.provider === 'string' && raw.provider.trim().length > 0
      ? raw.provider.trim()
      : undefined
  const buildingsGeoJson = raw.buildingsGeoJson !== undefined ? raw.buildingsGeoJson : undefined

  if (!withheld && buildingsGeoJson === undefined && demGrid === undefined && imagery === undefined) {
    return null
  }
  return {
    // Older servers identify mixed live/synthetic bundles only in the provider list.
    previewOnly: withheld || isSiteContextPreviewOnly(raw),
    ...(buildingsGeoJson !== undefined ? { buildingsGeoJson } : {}),
    ...(demGrid !== undefined ? { demGrid } : {}),
    ...(imagery !== undefined ? { imagery } : {}),
    ...(attribution !== undefined ? { attribution } : {}),
    ...(provider !== undefined ? { provider } : {}),
  }
}

function isPlausibleGeoJson(value: unknown): boolean {
  if (Array.isArray(value)) return true
  if (!isRecord(value)) return false
  const type = value.type
  if (type === 'FeatureCollection') return Array.isArray(value.features)
  return type === 'Feature' || type === 'Polygon' || type === 'MultiPolygon'
}

function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function formatNumberInput(value: number): string {
  return Number.isFinite(value) ? String(value) : ''
}

function errorMessageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback
}

function resolveInitialNumber(
  direct: number | undefined,
  fromOrigin: number | undefined,
  fallback: number,
): number {
  if (direct !== undefined && Number.isFinite(direct)) return direct
  if (fromOrigin !== undefined && Number.isFinite(fromOrigin)) return fromOrigin
  return fallback
}

/**
 * Compact Site Context trigger + modal dialog for fetching live or offline
 * georeferenced site context (surrounding buildings, DEM terrain, aerial
 * imagery) or pasting raw GeoJSON building footprints.
 */
export function SiteContextImportDialog({
  open: controlledOpen,
  onOpenChange,
  disabled = false,
  hideTrigger = false,
  className,
  initialOrigin,
  initialLatitudeDeg,
  initialLongitudeDeg,
  initialTrueNorthDeg,
  initialElevationMm,
  defaultRadiusM = DEFAULT_RADIUS_M,
  siteContextPort,
  endpointUrl = DEFAULT_ENDPOINT_URL,
  onApply,
}: SiteContextImportDialogProps) {
  const resolvedLat = resolveInitialNumber(
    initialLatitudeDeg,
    initialOrigin?.latitudeDeg,
    DEFAULT_LATITUDE_DEG,
  )
  const resolvedLon = resolveInitialNumber(
    initialLongitudeDeg,
    initialOrigin?.longitudeDeg,
    DEFAULT_LONGITUDE_DEG,
  )
  const resolvedNorth = resolveInitialNumber(
    initialTrueNorthDeg,
    initialOrigin?.trueNorthDeg,
    DEFAULT_TRUE_NORTH_DEG,
  )
  const resolvedElevationMm =
    initialElevationMm !== undefined && Number.isFinite(initialElevationMm)
      ? initialElevationMm
      : initialOrigin?.elevationMm !== undefined && Number.isFinite(initialOrigin.elevationMm)
        ? initialOrigin.elevationMm
        : undefined
  const resolvedRadius = Number.isFinite(defaultRadiusM) ? defaultRadiusM : DEFAULT_RADIUS_M

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<SiteContextTabId>('fetch')

  // Tab 1: Georeferenced coordinates & fetch layers
  const [latInput, setLatInput] = useState<string>(() => formatNumberInput(resolvedLat))
  const [lonInput, setLonInput] = useState<string>(() => formatNumberInput(resolvedLon))
  const [radiusInput, setRadiusInput] = useState<string>(() => formatNumberInput(resolvedRadius))
  const [northInput, setNorthInput] = useState<string>(() => formatNumberInput(resolvedNorth))
  const [includeBuildings, setIncludeBuildings] = useState<boolean>(true)
  const [includeTerrain, setIncludeTerrain] = useState<boolean>(true)
  const [includeImagery, setIncludeImagery] = useState<boolean>(true)
  const [fetching, setFetching] = useState<boolean>(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [fetchedRecord, setFetchedRecord] = useState<SiteContextProviderBundle | null>(null)
  const pendingFetch = useRef<AbortController | null>(null)

  // Tab 2: Manual GeoJSON import
  const [geojsonInput, setGeojsonInput] = useState<string>('')
  const [excludeRadiusInput, setExcludeRadiusInput] = useState<string>(() =>
    formatNumberInput(DEFAULT_EXCLUDE_RADIUS_M),
  )

  // Apply state
  const [applying, setApplying] = useState<boolean>(false)
  const [applyError, setApplyError] = useState<string | null>(null)

  const isOpen = controlledOpen ?? uncontrolledOpen
  const handleOpenChange = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  // A collaborator can move or rotate the site while either tab is open.
  // Project pasted footprints against the new origin before Apply is available.
  useLayoutEffect(() => {
    setLatInput(formatNumberInput(resolvedLat))
    setLonInput(formatNumberInput(resolvedLon))
    setNorthInput(formatNumberInput(resolvedNorth))
    setApplyError(null)
  }, [isOpen, resolvedLat, resolvedLon, resolvedNorth])

  useEffect(() => {
    if (!isOpen) setRadiusInput(formatNumberInput(resolvedRadius))
  }, [isOpen, resolvedRadius])

  const parsedOrigin = useMemo<SiteGeoOrigin | null>(() => {
    const lat = parseFiniteNumber(latInput)
    const lon = parseFiniteNumber(lonInput)
    const north = parseFiniteNumber(northInput)
    if (lat === null || lon === null || north === null) return null
    if (lat < -85 || lat > 85 || lon < -180 || lon > 180) return null
    return {
      ...normalizeSiteLocation({ latitudeDeg: lat, longitudeDeg: lon, elevationMm: resolvedElevationMm }),
      trueNorthDeg: normalizeAngleDeg(north),
      ...(initialOrigin?.basePointMm ? { basePointMm: initialOrigin.basePointMm } : {}),
    }
  }, [latInput, lonInput, northInput, resolvedElevationMm, initialOrigin?.basePointMm])

  const parsedRadiusM = useMemo<number | null>(() => {
    const val = parseFiniteNumber(radiusInput)
    if (val === null || val < 10 || val > 25_000) return null
    return val
  }, [radiusInput])

  const parsedExcludeRadiusM = useMemo<number>(() => {
    const val = parseFiniteNumber(excludeRadiusInput)
    return val !== null && val >= 0 ? val : 0
  }, [excludeRadiusInput])

  const selectedLayers = useMemo<readonly EditorSiteContextLayer[]>(() => {
    const list: EditorSiteContextLayer[] = []
    if (includeBuildings) list.push('buildings')
    if (includeTerrain) list.push('terrain')
    if (includeImagery) list.push('imagery')
    return list
  }, [includeBuildings, includeTerrain, includeImagery])

  // Each preview belongs to one dialog session and one exact set of inputs.
  // Hosts may ignore abort, so check the signal again before publishing a result.
  useLayoutEffect(() => {
    setFetchedRecord(null)
    setFetchError(null)
    setFetching(false)
    return () => pendingFetch.current?.abort()
  }, [
    isOpen, disabled, activeTab, siteContextPort, endpointUrl,
    latInput, lonInput, northInput, radiusInput, selectedLayers,
    resolvedLat, resolvedLon, resolvedNorth, resolvedRadius, resolvedElevationMm,
    initialOrigin?.basePointMm?.x, initialOrigin?.basePointMm?.y,
  ])

  const fetchedPreview = useMemo<FetchedSiteContextPreview | null>(() => {
    if (!fetchedRecord || !parsedOrigin) return null
    const bundle = fetchedRecord
    const geojson = includeBuildings ? bundle.buildingsGeoJson : undefined
    const buildings = geojson !== undefined
      ? prepareSiteMassingImport(geojson, parsedOrigin, { source: 'fetch' })
      : undefined
    // A malformed response must never be interpreted as a request to clear buildings.
    const emptyCollection = Array.isArray(geojson)
      ? geojson.length === 0
      : isRecord(geojson) && geojson.type === 'FeatureCollection' && Array.isArray(geojson.features) && geojson.features.length === 0
    const demGrid = includeTerrain && bundle.demGrid ? bundle.demGrid : undefined
    const imageryDrape =
      includeImagery && bundle.imagery
        ? buildSiteImageryDrapeFromGeoBounds(
            bundle.imagery.uri,
            bundle.imagery.boundsWgs84,
            parsedOrigin,
            bundle.imagery.opacity !== undefined ? { opacity: bundle.imagery.opacity } : undefined,
          )
        : undefined
    const attribution = bundle.attribution ?? bundle.provider
    return {
      invalidBuildings: buildings?.massing.length === 0 && !emptyCollection,
      ...(buildings ? { surroundingMassing: buildings.massing, massingSources: buildings.sources } : {}),
      ...(demGrid !== undefined ? { demGrid } : {}),
      ...(imageryDrape !== undefined ? { imageryDrape } : {}),
      ...(attribution !== undefined ? { attribution } : {}),
      ...(bundle.provider !== undefined ? { provider: bundle.provider } : {}),
      previewOnly: bundle.previewOnly === true,
    }
  }, [fetchedRecord, parsedOrigin, includeBuildings, includeTerrain, includeImagery])

  const geojsonParse = useMemo<GeoJsonParseState>(() => {
    const trimmed = geojsonInput.trim()
    if (trimmed.length === 0) {
      return { status: 'empty', massing: [], error: null }
    }
    if (!parsedOrigin) {
      return {
        status: 'error',
        massing: [],
        error: 'Enter valid site latitude, longitude, and true north coordinates first.',
      }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err: unknown) {
      return {
        status: 'error',
        massing: [],
        error: `Invalid JSON: ${errorMessageOf(err, 'could not parse input.')}`,
      }
    }
    if (!isPlausibleGeoJson(parsed)) {
      return {
        status: 'error',
        massing: [],
        error: 'Expected a GeoJSON FeatureCollection, Feature, Polygon, or MultiPolygon.',
      }
    }
    const { massing, sources } = prepareSiteMassingImport(parsed, parsedOrigin, {
      source: 'manual',
      excludeRadiusMm: parsedExcludeRadiusM * 1000,
    })
    if (massing.length === 0) {
      return {
        status: 'error',
        massing: [],
        error:
          'No Polygon or MultiPolygon building footprints remained after applying the exclusion radius.',
      }
    }
    return { status: 'valid', massing, sources, error: null }
  }, [geojsonInput, parsedOrigin, parsedExcludeRadiusM])

  const handleFetchContext = async () => {
    if (fetching) return
    setApplyError(null)
    if (!parsedOrigin) {
      setFetchError('Enter valid coordinates (latitude in [-85, 85], longitude in [-180, 180]).')
      return
    }
    if (parsedRadiusM === null) {
      setFetchError('Enter a fetch radius between 10 and 25,000 metres.')
      return
    }
    if (selectedLayers.length === 0) {
      setFetchError('Select at least one site context layer to fetch.')
      return
    }

    const controller = new AbortController()
    pendingFetch.current = controller
    const { signal } = controller
    setFetching(true)
    setFetchError(null)
    setFetchedRecord(null)

    const requestInput = {
      latitudeDeg: parsedOrigin.latitudeDeg,
      longitudeDeg: parsedOrigin.longitudeDeg,
      radiusM: parsedRadiusM,
      layers: selectedLayers,
      ...(parsedOrigin.elevationMm !== undefined ? { elevationMm: parsedOrigin.elevationMm } : {}),
    }

    try {
      const response = siteContextPort
        ? await siteContextPort.fetchContext(requestInput, { signal })
        : await fetch(endpointUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestInput),
            signal,
          })
      if (signal.aborted) return
      if (!response.ok) throw new Error(`Site context provider responded with HTTP ${response.status}.`)
      const bundle = normalizeProviderBundle(await response.json())
      if (signal.aborted) return
      if (!bundle) throw new Error('Site context provider returned an empty payload.')
      setFetchedRecord(bundle)
    } catch (err: unknown) {
      if (signal.aborted) return
      setFetchedRecord(generateSyntheticSiteContextBundle(parsedOrigin, parsedRadiusM, {
        includeBuildings, includeTerrain: false, includeImagery,
      }))
      setFetchError(
        `${errorMessageOf(err, 'Live context fetch failed.')} Loaded deterministic offline site context fallback. No elevation data was imported.`,
      )
    } finally {
      if (!signal.aborted) {
        pendingFetch.current = null
        setFetching(false)
      }
    }
  }

  const canApply =
    isOpen &&
    !disabled &&
    !applying &&
    !fetching &&
    parsedOrigin !== null &&
    (activeTab === 'fetch'
      ? fetchedPreview !== null && !fetchedPreview.previewOnly && !fetchedPreview.invalidBuildings
      : geojsonParse.status === 'valid' && geojsonParse.massing.length > 0)

  const handleApplyClick = () => {
    if (!canApply || !parsedOrigin) return
    setApplyError(null)

    let payload: SiteContextApplyPayload
    if (activeTab === 'fetch') {
      if (!fetchedPreview) return
      const visualContextPatch: Partial<SiteVisualContext> = {
        ...(fetchedPreview.surroundingMassing !== undefined
          ? { surroundingMassing: fetchedPreview.surroundingMassing }
          : {}),
        ...(fetchedPreview.imageryDrape !== undefined
          ? { imageryDrape: fetchedPreview.imageryDrape }
          : {}),
      }
      payload = {
        latitudeDeg: parsedOrigin.latitudeDeg,
        longitudeDeg: parsedOrigin.longitudeDeg,
        trueNorthDeg: parsedOrigin.trueNorthDeg ?? 0,
        ...(parsedOrigin.elevationMm !== undefined
          ? { elevationMm: parsedOrigin.elevationMm }
          : {}),
        visualContextPatch,
        importMode: 'fetch',
        massingSources: fetchedPreview.massingSources,
        ...(fetchedPreview.demGrid !== undefined ? { demGrid: fetchedPreview.demGrid } : {}),
        ...(fetchedPreview.attribution !== undefined
          ? { attribution: fetchedPreview.attribution }
          : {}),
      }
    } else {
      if (geojsonParse.status !== 'valid' || geojsonParse.massing.length === 0) return
      payload = {
        latitudeDeg: parsedOrigin.latitudeDeg,
        longitudeDeg: parsedOrigin.longitudeDeg,
        trueNorthDeg: parsedOrigin.trueNorthDeg ?? 0,
        ...(parsedOrigin.elevationMm !== undefined
          ? { elevationMm: parsedOrigin.elevationMm }
          : {}),
        importMode: 'geojson',
        massingSources: geojsonParse.sources,
        visualContextPatch: {
          surroundingMassing: geojsonParse.massing,
        },
        attribution: 'Imported GeoJSON building footprints',
      }
    }

    try {
      const maybePromise = onApply(payload)
      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        setApplying(true)
        void Promise.resolve(maybePromise)
          .then(() => {
            handleOpenChange(false)
          })
          .catch((err: unknown) => {
            setApplyError(errorMessageOf(err, 'Could not apply site context.'))
          })
          .finally(() => {
            setApplying(false)
          })
      } else {
        handleOpenChange(false)
      }
    } catch (err: unknown) {
      setApplyError(errorMessageOf(err, 'Could not apply site context.'))
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className={cn('h-7 gap-1.5 px-2.5 text-xs', className)}
            data-testid="site-context-trigger"
            title="Fetch or import georeferenced site context (buildings, terrain DEM, aerial imagery)"
          >
            <Globe data-icon="inline-start" />
            Site Context
          </Button>
        </DialogTrigger>
      )}

      <DialogContent
        className="border-border bg-popover text-foreground sm:max-w-xl"
        data-testid="site-context-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Globe className="size-4 text-muted-foreground" />
            Site Context
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Fetch georeferenced surrounding buildings, terrain elevation grids, and aerial imagery,
            or paste GeoJSON building footprints anchored to your site origin.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            if (next === 'fetch' || next === 'geojson') {
              setActiveTab(next)
              setApplyError(null)
            }
          }}
        >
          <TabsList className="grid w-full grid-cols-2" aria-label="Site context source">
            <TabsTrigger value="fetch" data-testid="site-context-tab-fetch">
              Fetch Context
            </TabsTrigger>
            <TabsTrigger value="geojson" data-testid="site-context-tab-geojson">
              Import GeoJSON
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Fetch Context */}
          <TabsContent value="fetch" className="mt-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="site-context-lat"
                  className="text-xs font-medium text-foreground"
                >
                  Latitude (°)
                </FieldLabel>
                <Input
                  id="site-context-lat"
                  type="number"
                  step="any"
                  min={-85}
                  max={85}
                  value={latInput}
                  disabled={applying}
                  onChange={(e) => setLatInput(e.target.value)}
                  data-testid="site-context-lat"
                />
              </Field>

              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="site-context-lon"
                  className="text-xs font-medium text-foreground"
                >
                  Longitude (°)
                </FieldLabel>
                <Input
                  id="site-context-lon"
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={lonInput}
                  disabled={applying}
                  onChange={(e) => setLonInput(e.target.value)}
                  data-testid="site-context-lon"
                />
              </Field>

              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="site-context-radius"
                  className="text-xs font-medium text-foreground"
                >
                  Radius (m)
                </FieldLabel>
                <Input
                  id="site-context-radius"
                  type="number"
                  step="10"
                  min={10}
                  max={25000}
                  value={radiusInput}
                  disabled={applying}
                  onChange={(e) => setRadiusInput(e.target.value)}
                  data-testid="site-context-radius"
                />
              </Field>

              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="site-context-north"
                  className="text-xs font-medium text-foreground"
                >
                  True North (°)
                </FieldLabel>
                <Input
                  id="site-context-north"
                  type="number"
                  step="0.5"
                  min={-180}
                  max={180}
                  value={northInput}
                  disabled={applying}
                  onChange={(e) => setNorthInput(e.target.value)}
                  data-testid="site-context-north"
                />
              </Field>
            </div>

            <Separator />

            <div className="flex flex-col gap-2" aria-label="Site context layers">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Layers className="size-3.5" />
                Layers to Fetch
              </div>

              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel
                    htmlFor="site-context-layer-buildings"
                    className="text-xs font-normal text-foreground"
                  >
                    Surrounding Buildings
                  </FieldLabel>
                  <Switch
                    id="site-context-layer-buildings"
                    checked={includeBuildings}
                    disabled={applying}
                    onCheckedChange={setIncludeBuildings}
                    data-testid="site-context-layer-buildings"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <FieldLabel
                    htmlFor="site-context-layer-terrain"
                    className="text-xs font-normal text-foreground"
                  >
                    Terrain DEM
                  </FieldLabel>
                  <Switch
                    id="site-context-layer-terrain"
                    checked={includeTerrain}
                    disabled={applying}
                    onCheckedChange={setIncludeTerrain}
                    data-testid="site-context-layer-terrain"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <FieldLabel
                    htmlFor="site-context-layer-imagery"
                    className="text-xs font-normal text-foreground"
                  >
                    Aerial Imagery
                  </FieldLabel>
                  <Switch
                    id="site-context-layer-imagery"
                    checked={includeImagery}
                    disabled={applying}
                    onCheckedChange={setIncludeImagery}
                    data-testid="site-context-layer-imagery"
                  />
                </div>
              </div>
            </div>

            {includeTerrain && (
              <p className="text-xs text-muted-foreground">
                Live Open-Elevation uses up to 49 of 500 monthly coordinates per IP. Terrain is approximate, not survey.
              </p>
            )}
            <div className="flex items-center justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled || applying || fetching || !parsedOrigin || parsedRadiusM === null || selectedLayers.length === 0}
                onClick={() => {
                  void handleFetchContext()
                }}
                data-testid="site-context-fetch-btn"
              >
                {fetching ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Download data-icon="inline-start" />
                )}
                {fetching ? 'Fetching…' : 'Fetch Context'}
              </Button>
            </div>

            {fetchError ? (
              <Alert variant="destructive" data-testid="site-context-fetch-error">
                <CircleAlert />
                <AlertTitle>Context notice</AlertTitle>
                <AlertDescription>{fetchError}</AlertDescription>
              </Alert>
            ) : null}

            {fetchedPreview ? (
              <div
                className="flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5 text-xs"
                data-testid="site-context-preview"
              >
                {fetchedPreview.invalidBuildings && (
                  <p role="alert">The provider returned invalid building footprints. Fetch again or turn off buildings.</p>
                )}
                {fetchedPreview.previewOnly && (
                  <p className="font-medium">
                    Preview only. {includeTerrain && !fetchedPreview.demGrid
                      ? 'Terrain coverage is incomplete. Retry or turn off terrain.'
                      : 'This response includes simulated site data. Fetch live layers or import GeoJSON to apply changes.'}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" data-testid="site-context-preview-buildings">
                    {fetchedPreview.surroundingMassing
                      ? `${fetchedPreview.surroundingMassing.length} ${
                          fetchedPreview.surroundingMassing.length === 1 ? 'building' : 'buildings'
                        }`
                      : 'Buildings off'}
                  </Badge>
                  <Badge variant="secondary" data-testid="site-context-preview-dem">
                    {fetchedPreview.demGrid
                      ? `DEM ${fetchedPreview.demGrid.cols}×${fetchedPreview.demGrid.rows}`
                      : 'No DEM'}
                  </Badge>
                  <Badge variant="secondary" data-testid="site-context-preview-imagery">
                    {fetchedPreview.imageryDrape ? 'Imagery ready' : 'No imagery'}
                  </Badge>
                  {fetchedPreview.provider ? (
                    <Badge variant="outline" data-testid="site-context-preview-provider">
                      {fetchedPreview.provider}
                    </Badge>
                  ) : null}
                </div>
                {!fetchedPreview.previewOnly && !fetchedPreview.invalidBuildings && fetchedPreview.surroundingMassing && (
                  <p>Applying replaces previously fetched buildings and keeps manually imported footprints.</p>
                )}
                {fetchedPreview.attribution ? (
                  <p
                    className="text-[11px] text-muted-foreground"
                    data-testid="site-context-preview-attribution"
                  >
                    {fetchedPreview.attribution}
                  </p>
                ) : null}
              </div>
            ) : null}
          </TabsContent>

          {/* Tab 2: Import GeoJSON */}
          <TabsContent value="geojson" className="mt-3 flex flex-col gap-3">
            {parsedOrigin ? (
              <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted px-3 py-1.5 text-xs text-muted-foreground">
                <MapPin className="size-3.5 shrink-0" />
                <span className="tabular-nums">
                  Origin: {parsedOrigin.latitudeDeg.toFixed(4)}°,{' '}
                  {parsedOrigin.longitudeDeg.toFixed(4)}° · True North{' '}
                  {parsedOrigin.trueNorthDeg ?? 0}°
                </span>
              </div>
            ) : null}

            <Field className="gap-1.5">
              <FieldLabel
                htmlFor="site-context-geojson-input"
                className="text-xs font-medium text-foreground"
              >
                Building Footprints GeoJSON
              </FieldLabel>
              <Textarea
                id="site-context-geojson-input"
                rows={7}
                className="min-h-[140px] font-mono text-xs"
                placeholder={GEOJSON_PLACEHOLDER}
                value={geojsonInput}
                onChange={(e) => setGeojsonInput(e.target.value)}
                data-testid="site-context-geojson-input"
              />
              <FieldDescription className="text-[11px] text-muted-foreground">
                Paste a WGS84 GeoJSON FeatureCollection of Polygon or MultiPolygon footprints.
                Supports OSM height and building:levels properties.
              </FieldDescription>
            </Field>

            <Field className="gap-1.5">
              <FieldLabel
                htmlFor="site-context-exclude-radius"
                className="text-xs font-medium text-foreground"
              >
                Exclusion Radius (m)
              </FieldLabel>
              <Input
                id="site-context-exclude-radius"
                type="number"
                step="1"
                min={0}
                max={5000}
                value={excludeRadiusInput}
                onChange={(e) => setExcludeRadiusInput(e.target.value)}
                data-testid="site-context-exclude-radius"
              />
              <FieldDescription className="text-[11px] text-muted-foreground">
                Exclude footprints whose centroid falls within this distance of the project origin
                to avoid overlapping your modeled building.
              </FieldDescription>
            </Field>

            {geojsonParse.status === 'error' ? (
              <Alert variant="destructive" data-testid="site-context-geojson-error">
                <CircleAlert />
                <AlertTitle>GeoJSON validation error</AlertTitle>
                <AlertDescription>{geojsonParse.error}</AlertDescription>
              </Alert>
            ) : geojsonParse.status === 'valid' ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs"
                data-testid="site-context-geojson-summary"
              >
                <span className="font-medium text-foreground">GeoJSON ready to import</span>
                <Badge variant="secondary">
                  {geojsonParse.massing.length}{' '}
                  {geojsonParse.massing.length === 1 ? 'footprint' : 'footprints'} parsed
                </Badge>
              </div>
            ) : null}
          </TabsContent>
        </Tabs>

        {applyError ? (
          <Alert variant="destructive" data-testid="site-context-apply-error">
            <CircleAlert />
            <AlertTitle>Could not apply site context</AlertTitle>
            <AlertDescription>{applyError}</AlertDescription>
          </Alert>
        ) : null}

        <Separator />

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={applying}
            onClick={() => handleOpenChange(false)}
            data-testid="site-context-cancel"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!canApply}
            onClick={handleApplyClick}
            data-testid="site-context-apply"
          >
            {applying ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Check data-icon="inline-start" />
            )}
            {applying ? 'Applying…' : 'Apply to Site'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
