// SPDX-License-Identifier: Apache-2.0
/**
 * Local `/api/site-context` handler for `bim-devserver`.
 *
 * Serves deterministic georeferenced site context (`SiteContextProviderBundle`)
 * offline by default via `generateSyntheticSiteContextBundle`, and optionally
 * proxies live OSM Overpass building footprints, Open-Elevation DEM grids, and
 * aerial imagery tiles when `liveEnabled === true` (or
 * `process.env.BIM_LIVE_SITE_CONTEXT === "1"`), always guarded by a 6-second
 * `AbortController` timeout. An incomplete live DEM is never filled with synthetic terrain.
 */
import { copernicusGlo30 } from "./copernicus-dem";
import { openElevation, type DemSource } from "./dem-source";
export type { DemSource } from "./dem-source";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  generateSyntheticSiteContextBundle,
  latLonToWebMercatorTile,
  siteBoundingBoxWgs84,
  webMercatorTileBoundsWgs84,
  type DemElevationGrid,
  type SiteContextImageryPayload,
  type SiteContextProviderBundle,
  type SiteGeoOrigin,
} from "@permitzip/bim-kernel";

export type SiteContextLayer = "buildings" | "terrain" | "imagery";

export interface LocalSiteContextHandlerOptions {
  /** Enable live external GIS fetches (default: `process.env.BIM_LIVE_SITE_CONTEXT === "1"`). */
  readonly liveEnabled?: boolean;
  /** Optional custom `fetch` implementation for tests or proxy injection. */
  readonly fetchImpl?: typeof fetch;
  /** Trusted server configuration only. The request cannot supply a URL. */
  readonly demSource?: DemSource;
}

interface ParsedSiteContextRequest {
  readonly origin: SiteGeoOrigin;
  readonly radiusM: number;
  readonly includeBuildings: boolean;
  readonly includeTerrain: boolean;
  readonly includeImagery: boolean;
}

const MAX_BODY_BYTES = 64 * 1024;
const LIVE_FETCH_TIMEOUT_MS = 6_000;
const DEFAULT_RADIUS_M = 120;
const MAX_RADIUS_M = 25_000;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const VALID_LAYERS: ReadonlySet<string> = new Set<SiteContextLayer>([
  "buildings",
  "terrain",
  "imagery",
]);

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

async function readBodyBytes(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new Error(`Request body exceeds ${maxBytes} byte limit.`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBuildingTags(tags: Record<string, unknown> | undefined): boolean {
  if (!tags) return false;
  const building = tags.building;
  if (typeof building === "string" && building.trim().length > 0 && building.trim().toLowerCase() !== "no") {
    return true;
  }
  const part = tags["building:part"];
  if (typeof part === "string" && part.trim().length > 0 && part.trim().toLowerCase() !== "no") {
    return true;
  }
  return false;
}

function coordsEqual(a: readonly [number, number], b: readonly [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function closeRing(points: readonly (readonly [number, number])[]): [number, number][] | null {
  if (points.length < 3) return null;
  const ring: [number, number][] = points.map(([lon, lat]) => [lon, lat]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last) return null;
  if (!coordsEqual(first, last)) {
    ring.push([first[0], first[1]]);
  }
  return ring.length >= 4 ? ring : null;
}

function stitchWayRings(segments: readonly (readonly [number, number][])[]): [number, number][][] {
  const closed: [number, number][][] = [];
  const open: [number, number][][] = [];

  for (const seg of segments) {
    if (seg.length < 2) continue;
    const first = seg[0];
    const last = seg[seg.length - 1];
    if (first && last && seg.length >= 4 && coordsEqual(first, last)) {
      closed.push(seg.map(([lon, lat]) => [lon, lat]));
    } else {
      open.push(seg.map(([lon, lat]) => [lon, lat]));
    }
  }

  while (open.length > 0) {
    const current = open.shift();
    if (!current || current.length === 0) continue;
    let merged = true;
    while (merged) {
      merged = false;
      const head = current[0];
      const tail = current[current.length - 1];
      if (!head || !tail) break;
      if (current.length >= 4 && coordsEqual(head, tail)) break;

      for (let i = 0; i < open.length; i++) {
        const candidate = open[i];
        if (!candidate || candidate.length < 2) continue;
        const cHead = candidate[0];
        const cTail = candidate[candidate.length - 1];
        if (!cHead || !cTail) continue;

        if (coordsEqual(tail, cHead)) {
          current.push(...candidate.slice(1));
          open.splice(i, 1);
          merged = true;
          break;
        }
        if (coordsEqual(tail, cTail)) {
          current.push(...candidate.slice(0, -1).reverse());
          open.splice(i, 1);
          merged = true;
          break;
        }
        if (coordsEqual(head, cTail)) {
          current.unshift(...candidate.slice(0, -1));
          open.splice(i, 1);
          merged = true;
          break;
        }
        if (coordsEqual(head, cHead)) {
          current.unshift(...candidate.slice(1).reverse());
          open.splice(i, 1);
          merged = true;
          break;
        }
      }
    }
    const ring = closeRing(current);
    if (ring) closed.push(ring);
  }

  return closed;
}

/**
 * Convert an OSM Overpass JSON response (`out body; >; out skel qt;` or
 * `out geom;`) into a GeoJSON `FeatureCollection` of `Polygon` / `MultiPolygon`
 * building footprints ready for `ingestSiteMassingGeoJson`.
 */
export function overpassToBuildingGeoJson(overpassJson: unknown): {
  type: "FeatureCollection";
  features: unknown[];
} {
  if (!isRecord(overpassJson) || !Array.isArray(overpassJson.elements)) {
    return { type: "FeatureCollection", features: [] };
  }

  const elements = overpassJson.elements;
  const nodesById = new Map<number, readonly [number, number]>();
  for (const raw of elements) {
    if (!isRecord(raw) || raw.type !== "node") continue;
    const id = raw.id;
    const lat = raw.lat;
    const lon = raw.lon;
    if (
      typeof id === "number" &&
      Number.isFinite(id) &&
      typeof lat === "number" &&
      Number.isFinite(lat) &&
      typeof lon === "number" &&
      Number.isFinite(lon)
    ) {
      nodesById.set(id, [lon, lat]);
    }
  }

  interface ParsedWay {
    readonly id: number;
    readonly coords: [number, number][];
    readonly tags: Record<string, unknown> | undefined;
  }

  const waysById = new Map<number, ParsedWay>();
  const features: unknown[] = [];

  for (const raw of elements) {
    if (!isRecord(raw) || raw.type !== "way") continue;
    const id = raw.id;
    if (typeof id !== "number" || !Number.isFinite(id)) continue;

    const coords: [number, number][] = [];
    if (Array.isArray(raw.nodes)) {
      for (const nodeId of raw.nodes) {
        if (typeof nodeId !== "number") continue;
        const pt = nodesById.get(nodeId);
        if (pt) coords.push([pt[0], pt[1]]);
      }
    } else if (Array.isArray(raw.geometry)) {
      for (const g of raw.geometry) {
        if (!isRecord(g)) continue;
        const lat = g.lat;
        const lon = g.lon;
        if (typeof lat === "number" && Number.isFinite(lat) && typeof lon === "number" && Number.isFinite(lon)) {
          coords.push([lon, lat]);
        }
      }
    }

    const tags = isRecord(raw.tags) ? raw.tags : undefined;
    waysById.set(id, { id, coords, tags });

    if (isBuildingTags(tags)) {
      const ring = closeRing(coords);
      if (ring) {
        features.push({
          type: "Feature",
          id: `way/${id}`,
          properties: { ...tags },
          geometry: {
            type: "Polygon",
            coordinates: [ring],
          },
        });
      }
    }
  }

  for (const raw of elements) {
    if (!isRecord(raw) || raw.type !== "relation") continue;
    const id = raw.id;
    if (typeof id !== "number" || !Number.isFinite(id)) continue;
    const tags = isRecord(raw.tags) ? raw.tags : undefined;
    if (!isBuildingTags(tags) || !Array.isArray(raw.members)) continue;

    const outerSegments: [number, number][][] = [];
    const innerSegments: [number, number][][] = [];

    for (const member of raw.members) {
      if (!isRecord(member) || member.type !== "way" || typeof member.ref !== "number") continue;
      const way = waysById.get(member.ref);
      if (!way || way.coords.length < 2) continue;
      const role = typeof member.role === "string" ? member.role.trim().toLowerCase() : "";
      if (role === "inner") {
        innerSegments.push(way.coords);
      } else if (role === "outer" || role === "") {
        outerSegments.push(way.coords);
      }
    }

    const outerRings = stitchWayRings(outerSegments);
    if (outerRings.length === 0) continue;
    const innerRings = stitchWayRings(innerSegments);

    if (outerRings.length === 1) {
      const outer = outerRings[0];
      if (!outer) continue;
      features.push({
        type: "Feature",
        id: `relation/${id}`,
        properties: { ...tags },
        geometry: {
          type: "Polygon",
          coordinates: [outer, ...innerRings],
        },
      });
    } else {
      features.push({
        type: "Feature",
        id: `relation/${id}`,
        properties: { ...tags },
        geometry: {
          type: "MultiPolygon",
          coordinates: outerRings.map((ring) => [ring]),
        },
      });
    }
  }

  return { type: "FeatureCollection", features };
}

function validateRequestPayload(raw: unknown):
  | { readonly ok: true; readonly value: ParsedSiteContextRequest }
  | { readonly ok: false; readonly error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const { latitudeDeg, longitudeDeg, radiusM, layers, elevationMm } = raw;

  if (
    typeof latitudeDeg !== "number" ||
    !Number.isFinite(latitudeDeg) ||
    latitudeDeg < -90 ||
    latitudeDeg > 90
  ) {
    return { ok: false, error: "latitudeDeg must be a finite number between -90 and 90." };
  }

  if (
    typeof longitudeDeg !== "number" ||
    !Number.isFinite(longitudeDeg) ||
    longitudeDeg < -180 ||
    longitudeDeg > 180
  ) {
    return { ok: false, error: "longitudeDeg must be a finite number between -180 and 180." };
  }

  let resolvedRadiusM = DEFAULT_RADIUS_M;
  if (radiusM !== undefined) {
    if (
      typeof radiusM !== "number" ||
      !Number.isFinite(radiusM) ||
      radiusM <= 0 ||
      radiusM > MAX_RADIUS_M
    ) {
      return {
        ok: false,
        error: `radiusM must be a finite number greater than 0 and at most ${MAX_RADIUS_M}.`,
      };
    }
    resolvedRadiusM = radiusM;
  }

  let resolvedElevationMm = 0;
  if (elevationMm !== undefined) {
    if (typeof elevationMm !== "number" || !Number.isFinite(elevationMm)) {
      return { ok: false, error: "elevationMm must be a finite number when provided." };
    }
    resolvedElevationMm = elevationMm;
  }

  let includeBuildings = true;
  let includeTerrain = true;
  let includeImagery = true;

  if (layers !== undefined) {
    if (!Array.isArray(layers) || layers.length === 0) {
      return {
        ok: false,
        error: "layers must be a non-empty array of 'buildings', 'terrain', or 'imagery'.",
      };
    }
    const chosen = new Set<string>();
    for (const entry of layers) {
      if (typeof entry !== "string" || !VALID_LAYERS.has(entry)) {
        return {
          ok: false,
          error: "layers may only contain 'buildings', 'terrain', or 'imagery'.",
        };
      }
      chosen.add(entry);
    }
    includeBuildings = chosen.has("buildings");
    includeTerrain = chosen.has("terrain");
    includeImagery = chosen.has("imagery");
  }

  return {
    ok: true,
    value: {
      origin: {
        latitudeDeg,
        longitudeDeg,
        elevationMm: resolvedElevationMm,
      },
      radiusM: resolvedRadiusM,
      includeBuildings,
      includeTerrain,
      includeImagery,
    },
  };
}

// The deadline covers headers, response bodies and all batches together.
// Race even an injected provider that fails to honour its abort signal.
async function withinDeadline<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, LIVE_FETCH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([expired, read(controller.signal)]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveOverpassBuildings(
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  origin: SiteGeoOrigin,
  radiusM: number,
): Promise<{ type: "FeatureCollection"; features: unknown[] } | null> {
  try {
    const bbox = siteBoundingBoxWgs84(origin, radiusM);
    const query =
      `[out:json][timeout:6];` +
      `(way["building"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});` +
      `relation["building"](${bbox.south},${bbox.west},${bbox.north},${bbox.east}););` +
      `out body;>;out skel qt;`;
    const response = await fetchImpl(OVERPASS_URL, {
      signal,
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        accept: "application/json",
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!response.ok) return null;
    const raw: unknown = await response.json();
    if (!isRecord(raw) || !Array.isArray(raw.elements)) return null;
    return overpassToBuildingGeoJson(raw);
  } catch {
    return null;
  }
}

type Coverage = NonNullable<SiteContextProviderBundle["demCoverage"]>;

export async function fetchSiteDem(
  fetchImpl: typeof fetch, origin: SiteGeoOrigin, radiusM: number, source: DemSource = openElevation,
): Promise<{ demCoverage: Coverage; demGrid?: DemElevationGrid }> {
  const radius = Math.max(10, Math.min(MAX_RADIUS_M, radiusM));
  // Limit even an injected provider to the native bounded TIN path.
  const dimension = Math.min(61, source.maxDimension, Math.max(7, 2 * Math.ceil(radius / source.resolutionM) + 1));
  if (!Number.isInteger(dimension) || dimension < 7 || dimension % 2 === 0 ||
      !Number.isInteger(source.batchSize) || source.batchSize < 1 ||
      !Number.isFinite(source.resolutionM) || source.resolutionM <= 0) throw Error("Invalid DEM configuration");
  const requested = dimension * dimension;
  const spacingM = 2 * radius / (dimension - 1);
  const boundsWgs84 = siteBoundingBoxWgs84(origin, radius);
  const { north, south, east, west } = boundsWgs84;
  const elevationsM = new Array<number>(requested);
  let received = 0, attempted = 0, batches = 0;
  const finished = await withinDeadline(async signal => {
    if (north <= south || Math.abs(origin.latitudeDeg - (north + south) / 2) > 1e-9 || west < -180 || east > 180) return "outside";
    for (let start = 0; start < requested; start += source.batchSize) {
      if (signal.aborted) break;
      const locations = Array.from({ length: Math.min(source.batchSize, requested - start) }, (_, offset) => {
        const index = start + offset;
        return {
          latitude: north - Math.floor(index / dimension) / (dimension - 1) * (north - south),
          longitude: west + index % dimension / (dimension - 1) * (east - west),
        };
      });
      attempted += locations.length;
      batches++;
      try {
        const stop = await source.read({ locations, fetchImpl, signal, accept(index, elevation) {
          if (signal.aborted || !Number.isInteger(index) || index < 0 || index >= locations.length ||
              !Number.isFinite(elevation) || elevationsM[start + index] !== undefined) return;
          elevationsM[start + index] = elevation;
          received++;
        } });
        if (stop) return stop;
      } catch { /* Keep valid samples for reporting only. */ }
    }
    return "done";
  });
  const status = finished === null ? "timeout" : finished === "quota" || finished === "denied" ? finished
    : received === requested ? "complete" : received ? "partial" : "unavailable";
  const demCoverage: Coverage = { dimension, spacingM, requested, attempted, received, batches, status };
  if (status !== "complete") return { demCoverage };
  return { demCoverage, demGrid: {
    cols: dimension, rows: dimension, boundsWgs84, elevationsM,
    demSource: { kind: "live", provider: source.provider, resolutionM: source.resolutionM, spacingM,
      surface: source.surface, notice: source.notice },
  } };
}

async function fetchLiveTileImagery(
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  origin: SiteGeoOrigin,
  radiusM: number,
): Promise<SiteContextImageryPayload | null> {
  try {
    const cosLat = Math.max(0.1, Math.cos((origin.latitudeDeg * Math.PI) / 180));
    const idealZoom = Math.floor(Math.log2((EARTH_CIRCUMFERENCE_M * cosLat) / Math.max(20, radiusM * 2)));
    const zoom = Math.max(12, Math.min(18, idealZoom));
    const tile = latLonToWebMercatorTile(origin.latitudeDeg, origin.longitudeDeg, zoom);
    const boundsWgs84 = webMercatorTileBoundsWgs84(tile.z, tile.x, tile.y);
    const tileUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`;

    const response = await fetchImpl(tileUrl, {
      signal,
      method: "GET",
      headers: { accept: "image/png,image/jpeg,image/webp,*/*" },
    });
    if (!response.ok) return null;
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0) return null;
    return {
      uri: `data:${contentType};base64,${bytes.toString("base64")}`,
      boundsWgs84,
      opacity: 0.9,
    };
  } catch {
    return null;
  }
}

/**
 * Create a Node HTTP route handler for `POST /api/site-context` in `bim-devserver`.
 * Returns `true` when the request path was handled, or `false` to pass through.
 */
export function createLocalSiteContextHandler(opts?: LocalSiteContextHandlerOptions) {
  const liveEnabled =
    opts?.liveEnabled !== undefined ? opts.liveEnabled : process.env.BIM_LIVE_SITE_CONTEXT === "1";
  const fetchImpl = opts?.fetchImpl ?? globalThis.fetch;
  const source = opts?.demSource ?? (process.env.BIM_DEM_SOURCE === "copernicus-glo30" ? copernicusGlo30() : openElevation);

  return async function handleLocalSiteContext(
    req: IncomingMessage,
    res: ServerResponse,
    url?: URL,
  ): Promise<boolean> {
    const resolvedUrl = url ?? new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (resolvedUrl.pathname !== "/api/site-context") return false;

    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed. Use POST /api/site-context." });
      return true;
    }

    let parsedBody: unknown;
    try {
      const raw = await readBodyBytes(req, MAX_BODY_BYTES);
      parsedBody = JSON.parse(raw.toString("utf8"));
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Request body must be valid JSON.",
      });
      return true;
    }

    const validated = validateRequestPayload(parsedBody);
    if ("error" in validated) {
      sendJson(res, 400, { error: validated.error });
      return true;
    }

    const { origin, radiusM, includeBuildings, includeTerrain, includeImagery } = validated.value;
    const synthetic = generateSyntheticSiteContextBundle(origin, radiusM, {
      includeBuildings,
      includeTerrain: includeTerrain && !liveEnabled,
      includeImagery,
    });

    if (!liveEnabled) {
      sendJson(res, 200, synthetic);
      return true;
    }

    const [liveBuildings, liveDem, liveImagery] = await Promise.all([
      includeBuildings ? withinDeadline(signal => fetchLiveOverpassBuildings(fetchImpl, signal, origin, radiusM)) : Promise.resolve(null),
      includeTerrain ? fetchSiteDem(fetchImpl, origin, radiusM, source) : Promise.resolve(null),
      includeImagery ? withinDeadline(signal => fetchLiveTileImagery(fetchImpl, signal, origin, radiusM)) : Promise.resolve(null),
    ]);

    const liveSources: string[] = [];
    const attributions: string[] = [];
    if (liveBuildings) {
      liveSources.push("osm-overpass");
      attributions.push("Buildings © OpenStreetMap contributors (Overpass API)");
    }
    if (liveDem) {
      const { received, requested, spacingM, status } = liveDem.demCoverage;
      if (liveDem.demGrid) liveSources.push(source.id);
      attributions.push(`Existing ground (approx.): ${source.provider}, ≈${source.resolutionM} m ${source.surface}, sampled every ${spacingM.toFixed(1)} m. ` +
        "Indicative only — not a survey; verify levels on site. " +
        (source.surface === "DSM" ? "Includes buildings/vegetation. " : "") +
        `${received}/${requested} valid (${status}). ` +
        (status === "quota" ? "HTTP 429. Coordinate allowance or rate limit reached. " : "") +
        (liveDem.demGrid ? "" : "Terrain withheld. ") + source.notice);
    }
    if (liveImagery) {
      liveSources.push("esri-world-imagery");
      attributions.push("Imagery © Esri World Imagery");
    }

    if (liveSources.length === 0 && !liveDem) {
      sendJson(res, 200, synthetic);
      return true;
    }

    const buildingsGeoJson = includeBuildings ? (liveBuildings ?? synthetic.buildingsGeoJson) : undefined;
    const demGrid = liveDem?.demGrid;
    const imagery = includeImagery ? (liveImagery ?? synthetic.imagery) : undefined;

    const usedSyntheticFallback =
      (includeBuildings && !liveBuildings) ||
      (includeImagery && !liveImagery);
    if (usedSyntheticFallback) {
      attributions.push("Partial synthetic fallback for unavailable layers");
    }

    const bundle: SiteContextProviderBundle = {
      ...(buildingsGeoJson !== undefined ? { buildingsGeoJson } : {}),
      ...(demGrid !== undefined ? { demGrid } : {}),
      ...(imagery !== undefined ? { imagery } : {}),
      ...(liveDem ? { demCoverage: liveDem.demCoverage } : {}),
      previewOnly: usedSyntheticFallback || (includeTerrain && !demGrid),
      provider: [...liveSources, ...(usedSyntheticFallback ? ["local-synthetic"] : [])].join("+") || source.id,
      attribution: attributions.join("; "),
    };

    sendJson(res, 200, bundle);
    return true;
  };
}
