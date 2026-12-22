// SPDX-License-Identifier: Apache-2.0

import { siteOf, type ModelState } from "@permitzip/bim-kernel";
import { BUILT_IN_WEATHER_STATIONS, findBuiltInWeatherStation, resolveBuiltInWeatherStation, type BuiltInWeatherStation } from "./epjson/weather-catalog";

/**
 * Where a site's climate zone came from. Every consumer that needs a zone
 * (envelope limits, design days, annual weather) reads it through
 * `resolveSiteClimate`, so a site with no zone is never silently treated as
 * another climate.
 */
export type SiteClimateSource =
  /** Passed by the caller for this check only (`climateZone` option). */
  | "override"
  /** `site.climate.climateZone` on the model. */
  | "authored"
  /** The zone of the built-in weather station the site pins (`weatherAssetRef` / `stationId`). */
  | "weather_station"
  /** Estimated from the site's latitude/longitude: the zone of the nearest built-in reference station. */
  | "nearest_reference_station"
  /** Nothing on the site says where it is: the assumed default zone. */
  | "assumed_default";

export interface ResolvedSiteClimate {
  readonly climateZone: string;
  readonly source: SiteClimateSource;
  /** The built-in station the zone was taken from (weather_station / nearest_reference_station). */
  readonly stationRef?: string;
  /** Great-circle distance from the site to that station, km (nearest_reference_station). */
  readonly distanceKm?: number;
  /** Set unless the zone was authored or overridden: say it next to every number that uses the zone. */
  readonly warning?: string;
}

/** The zone used when nothing on the site locates it. Always reported with a warning. */
export const ASSUMED_DEFAULT_CLIMATE_ZONE = "4A";
/** A built-in reference station farther than this from the site is not used to estimate its zone. */
export const NEAREST_STATION_MAX_KM = 150;

const EARTH_RADIUS_KM = 6371.0088;

function greatCircleKm(latA: number, lonA: number, latB: number, lonB: number): number {
  const toRad = Math.PI / 180;
  const dLat = (latB - latA) * toRad;
  const dLon = (lonB - lonA) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA * toRad) * Math.cos(latB * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The built-in reference station nearest a latitude/longitude, with its distance in km. */
export function nearestBuiltInWeatherStation(
  latitudeDeg: number,
  longitudeDeg: number,
): { readonly station: BuiltInWeatherStation; readonly distanceKm: number } | null {
  let best: { station: BuiltInWeatherStation; distanceKm: number } | null = null;
  for (const station of BUILT_IN_WEATHER_STATIONS) {
    const d = greatCircleKm(latitudeDeg, longitudeDeg, station.latitudeDeg, station.longitudeDeg);
    if (!best || d < best.distanceKm) best = { station, distanceKm: d };
  }
  return best;
}

function exactStation(ref: string | undefined): BuiltInWeatherStation | null {
  if (!ref || !ref.trim()) return null;
  const s = findBuiltInWeatherStation(ref);
  // findBuiltInWeatherStation also matches a bare zone family ("4B" -> 4A): only accept a station it names.
  if (!s) return null;
  const norm = ref.trim().toLowerCase();
  return norm === s.ref.toLowerCase() || norm === s.wmoStation.toLowerCase() ? s : null;
}

/**
 * The climate zone for a model's site, and where it came from: an override,
 * the authored `site.climate.climateZone`, the pinned built-in weather
 * station, the nearest built-in reference station to the site's
 * latitude/longitude (within 150 km), or, when the site says nothing, the
 * assumed 4A default. Every source but an authored or overridden zone carries
 * a `warning` to show beside the results.
 */
export function resolveSiteClimate(model: ModelState, opts?: { readonly climateZone?: string }): ResolvedSiteClimate {
  const override = opts?.climateZone?.trim().toUpperCase();
  if (override) return { climateZone: override, source: "override" };
  const site = siteOf(model);
  const authored = site.climate?.climateZone?.trim().toUpperCase();
  if (authored) return { climateZone: authored, source: "authored" };

  const pinned = exactStation(site.climate?.weatherAssetRef) ?? exactStation(site.climate?.stationId);
  if (pinned) {
    return {
      climateZone: pinned.climateZone,
      source: "weather_station",
      stationRef: pinned.ref,
      warning: `Site has no climate zone; using ${pinned.climateZone} from its weather station ${pinned.ref}. Set site.climate.climateZone from the adopted code's county table.`,
    };
  }

  const loc = site.location;
  if (loc && Number.isFinite(loc.latitudeDeg) && Number.isFinite(loc.longitudeDeg) && !(loc.latitudeDeg === 0 && loc.longitudeDeg === 0)) {
    const near = nearestBuiltInWeatherStation(loc.latitudeDeg, loc.longitudeDeg);
    if (near && near.distanceKm <= NEAREST_STATION_MAX_KM) {
      const km = Math.round(near.distanceKm);
      return {
        climateZone: near.station.climateZone,
        source: "nearest_reference_station",
        stationRef: near.station.ref,
        distanceKm: km,
        warning: `Site has no climate zone; estimated ${near.station.climateZone} from the nearest reference station (${near.station.city}, ${km} km away). Confirm it against the adopted code's county table and set site.climate.climateZone.`,
      };
    }
    const where = `${loc.latitudeDeg.toFixed(2)}, ${loc.longitudeDeg.toFixed(2)}`;
    return {
      climateZone: ASSUMED_DEFAULT_CLIMATE_ZONE,
      source: "assumed_default",
      warning: `CLIMATE ZONE NOT SET: the site (${where}) has no climate zone and no reference station within ${NEAREST_STATION_MAX_KM} km, so ${ASSUMED_DEFAULT_CLIMATE_ZONE} is ASSUMED. Limits, design days and annual weather may be for the wrong climate; set site.climate.climateZone.`,
    };
  }

  return {
    climateZone: ASSUMED_DEFAULT_CLIMATE_ZONE,
    source: "assumed_default",
    warning: `CLIMATE ZONE NOT SET: the site has no climate zone, weather station or location, so ${ASSUMED_DEFAULT_CLIMATE_ZONE} is ASSUMED. Limits, design days and annual weather may be for the wrong climate; set site.climate.climateZone or site.location.`,
  };
}

/** The station used for annual starter weather may differ from the site's
 * climate zone. Preserve the selected key so a substitution can be disclosed
 * without reinterpreting an asset name as an authored climate zone. */
export function resolveSiteWeatherStation(model: ModelState) {
  const climate = resolveSiteClimate(model);
  const asset = siteOf(model).climate?.weatherAssetRef;
  const assetMatch = asset ? resolveBuiltInWeatherStation(asset) : null;
  const candidates = [
    { ref: climate.stationRef, source: climate.source },
    { ref: asset, source: "asset" },
    { ref: climate.climateZone, source: climate.source },
  ] as const;
  for (const { ref, source } of candidates) {
    if (!ref) continue;
    const match = ref === asset ? assetMatch : resolveBuiltInWeatherStation(ref);
    if (match) {
      return { climate, selection: { ...match, ref, source, unresolvedAsset: Boolean(asset && !assetMatch) } };
    }
  }
  return { climate, selection: null };
}

/** Use the same starter EPW and explanation in an annual export and a native
 * worker request. A worker can resolve a weatherId outside the catalog. */
export function resolveAnnualStarterWeather(
  model: ModelState,
  requested?: { readonly key: "annual.weatherRef" | "weatherId"; readonly ref: string },
) {
  const site = requested ? undefined : resolveSiteWeatherStation(model);
  const selection = requested ? resolveBuiltInWeatherStation(requested.ref) : site?.selection;
  if (!selection) return null;
  const { station } = selection;
  const source = site?.selection?.source;
  const key = requested?.key ?? "The site climate setting";
  let reason: string;
  if (!selection.exact) {
    reason = `${key} "${requested?.ref ?? site?.selection?.ref}" matches no built-in station exactly. The climate zone number was used to substitute a starter station.`;
  } else if (source === "assumed_default") {
    reason = "The default is assumed. Set annual.weatherRef to select a station.";
  } else if (source === "nearest_reference_station") {
    reason = `Estimated from the nearest reference station (${site?.climate.distanceKm} km away). Confirm the site's climate zone separately.`;
  } else {
    reason = `Selected by ${requested?.key ?? "the site climate settings"}.`;
  }
  if (site?.selection?.unresolvedAsset) reason += " The site weather asset could not be matched to a built-in station.";
  if (site && site.climate.climateZone !== station.climateZone) {
    reason += ` The station zone differs from the site's ${site.climate.source === "assumed_default" ? "assumed" : "configured"} zone (${site.climate.climateZone}).`;
  }
  const warning = `Annual export sets Site:Location to ${station.city}, ${station.region} (station zone ${station.climateZone}) and uses synthesized starter weather. ${reason}`;
  return { station, warning };
}
