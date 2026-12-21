import {
  canonicalJson,
  demSurfaceProperties,
  ingestDemGridToLocalPoints,
  isFetchedSiteMassingId,
  mergeSiteMassing,
  normalizeAngleDeg,
  normalizeSiteDrape,
  normalizeSiteLocation,
  normalizeSiteMassing,
  siteOf,
  type Command,
  type ModelState,
} from '@permitzip/bim-kernel'
import type { SiteContextApplyPayload } from './SiteContextImportDialog'

type SiteImport = Extract<Command, { type: 'batch_edits' }>

/** Build one undoable import. A no-op step would cause the kernel to refuse the whole batch. */
export function siteContextImportCommand(model: ModelState, payload: SiteContextApplyPayload): SiteImport {
  const site = siteOf(model)
  const commands: SiteImport['commands'] = []
  const location = normalizeSiteLocation({
    ...site.location,
    latitudeDeg: payload.latitudeDeg,
    longitudeDeg: payload.longitudeDeg,
    ...(payload.elevationMm !== undefined ? { elevationMm: payload.elevationMm } : {}),
  })
  if (
    site.location?.latitudeDeg !== location.latitudeDeg ||
    site.location.longitudeDeg !== location.longitudeDeg ||
    (site.location.elevationMm ?? 0) !== (location.elevationMm ?? 0)
  ) {
    commands.push({ type: 'set_site_location', location })
  }
  const trueNorthDeg = normalizeAngleDeg(payload.trueNorthDeg)
  if (trueNorthDeg !== site.trueNorthDeg) commands.push({ type: 'set_true_north', angleDeg: trueNorthDeg })

  // Omitted layers are preserved by set_site_visual_context, including decals and scatter.
  const { imageryDrape, surroundingMassing } = payload.visualContextPatch
  const saved = site.visualContext?.surroundingMassing ?? []
  // The provider owns only tagged fetch results. Legacy ids have no reliable provenance.
  const massing = surroundingMassing === undefined ? undefined : mergeSiteMassing(
    payload.importMode === 'fetch' ? saved.filter((item) => !isFetchedSiteMassingId(item.id)) : saved,
    surroundingMassing,
    payload.massingSources,
  )
  const newMassing = massing && canonicalJson(massing.map(normalizeSiteMassing)) !== canonicalJson(saved)
  const newDrape = imageryDrape && canonicalJson(normalizeSiteDrape(imageryDrape)) !== canonicalJson(site.visualContext?.imageryDrape ?? null)
  if (newMassing || newDrape) {
    commands.push({
      type: 'set_site_visual_context',
      ...(newDrape ? { imageryDrape } : {}),
      ...(newMassing && massing ? { surroundingMassing: massing.map((item) => ({ ...item, outline: [...item.outline] })) } : {}),
    })
  }
  if (payload.demGrid) {
    const origin = { ...location, trueNorthDeg, basePointMm: site.basePoint }
    const { points } = ingestDemGridToLocalPoints(payload.demGrid, origin, { maxGridDim: 20 })
    if (points.length < 3) throw new Error('The terrain grid needs at least three valid elevation samples.')
    commands.push({
      type: 'civil.build_grading_surface',
      id: 'dem-existing-ground',
      ...demSurfaceProperties(payload.demGrid),
      role: 'existing',
      featureLineIds: [],
      spotPoints: points.map(({ id, xMm, yMm, elevationMm }) => ({ id, xMm, yMm, elevationMm })),
    } as unknown as SiteImport['commands'][number])
  }
  if (!commands.length) throw new Error('No site changes to apply.')
  // The coordinates are already projected. A rebase could retain another editor’s new origin.
  return { type: 'batch_edits', label: 'Import georeferenced site context', expectedHeadRevision: model.revision, commands }
}
