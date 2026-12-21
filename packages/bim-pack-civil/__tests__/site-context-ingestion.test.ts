/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  buildSiteImageryDrapeFromGeoBounds,
  generateSyntheticSiteContextBundle,
  ingestDemGridToLocalPoints,
  ingestSiteMassingGeoJson,
  latLonToWebMercatorTile,
  localSiteMmToWgs84,
  siteBoundingBoxWgs84,
  webMercatorTileBoundsWgs84,
  wgs84ToLocalSiteMm,
  type DemElevationGrid,
  type SiteContextProviderBundle,
  type SiteGeoOrigin,
} from "@permitzip/bim-kernel";
import {
  ingestDemGridToGradingSurface,
  ingestSiteContextBundle,
  previewSiteContextBundle,
} from "../src/site-context-dem";

function squareRingWgs84(
  centerXMm: number,
  centerYMm: number,
  sizeMm: number,
  origin: SiteGeoOrigin,
): [number, number][] {
  const half = sizeMm / 2;
  const corners = [
    localSiteMmToWgs84(centerXMm - half, centerYMm - half, origin),
    localSiteMmToWgs84(centerXMm + half, centerYMm - half, origin),
    localSiteMmToWgs84(centerXMm + half, centerYMm + half, origin),
    localSiteMmToWgs84(centerXMm - half, centerYMm + half, origin),
  ];
  const first = corners[0]!;
  return [
    ...corners.map((c): [number, number] => [c.longitudeDeg, c.latitudeDeg]),
    [first.longitudeDeg, first.latitudeDeg],
  ];
}

describe("site-context geodetic transforms and civil TIN ingestion", () => {
  const rotatedOrigin: SiteGeoOrigin = {
    latitudeDeg: 38.8977,
    longitudeDeg: -77.0365,
    elevationMm: 15_000,
    trueNorthDeg: 27.5,
    basePointMm: { x: 12_500, y: -8_400 },
  };

  it("round-trips wgs84ToLocalSiteMm <-> localSiteMmToWgs84 with non-zero trueNorthDeg and basePointMm", () => {
    const atOrigin = wgs84ToLocalSiteMm(
      rotatedOrigin.latitudeDeg,
      rotatedOrigin.longitudeDeg,
      rotatedOrigin,
    );
    expect(atOrigin.x).toBeCloseTo(12_500, 1);
    expect(atOrigin.y).toBeCloseTo(-8_400, 1);

    const localPoints = [
      { x: 12_500, y: -8_400 },
      { x: 45_000, y: 18_000 },
      { x: -22_000, y: 61_500 },
      { x: 80_250, y: -44_750 },
    ] as const;

    for (const pt of localPoints) {
      const wgs = localSiteMmToWgs84(pt.x, pt.y, rotatedOrigin);
      const back = wgs84ToLocalSiteMm(wgs.latitudeDeg, wgs.longitudeDeg, rotatedOrigin);
      expect(Math.abs(back.x - pt.x)).toBeLessThanOrEqual(0.2);
      expect(Math.abs(back.y - pt.y)).toBeLessThanOrEqual(0.2);
    }

    const probeLat = rotatedOrigin.latitudeDeg + 0.0012;
    const probeLon = rotatedOrigin.longitudeDeg - 0.0018;
    const local = wgs84ToLocalSiteMm(probeLat, probeLon, rotatedOrigin);
    const backWgs = localSiteMmToWgs84(local.x, local.y, rotatedOrigin);
    expect(Math.abs(backWgs.latitudeDeg - probeLat)).toBeLessThan(1e-6);
    expect(Math.abs(backWgs.longitudeDeg - probeLon)).toBeLessThan(1e-6);

    // With trueNorthDeg = 90 (true north points along plan +X), moving north advances +X.
    const eastNorthOrigin: SiteGeoOrigin = {
      latitudeDeg: 38.8977,
      longitudeDeg: -77.0365,
      trueNorthDeg: 90,
      basePointMm: { x: 0, y: 0 },
    };
    const northLocal = wgs84ToLocalSiteMm(
      eastNorthOrigin.latitudeDeg + 0.001,
      eastNorthOrigin.longitudeDeg,
      eastNorthOrigin,
    );
    expect(northLocal.x).toBeGreaterThan(100_000);
    expect(Math.abs(northLocal.y)).toBeLessThan(1);

    // siteBoundingBoxWgs84 spans +-radiusM around an unrotated origin.
    const alignedOrigin: SiteGeoOrigin = {
      latitudeDeg: 38.8977,
      longitudeDeg: -77.0365,
      elevationMm: 0,
      trueNorthDeg: 0,
      basePointMm: { x: 0, y: 0 },
    };
    const bbox = siteBoundingBoxWgs84(alignedOrigin, 200);
    expect(bbox.south).toBeLessThan(alignedOrigin.latitudeDeg);
    expect(bbox.north).toBeGreaterThan(alignedOrigin.latitudeDeg);
    expect(bbox.west).toBeLessThan(alignedOrigin.longitudeDeg);
    expect(bbox.east).toBeGreaterThan(alignedOrigin.longitudeDeg);
    const sw = wgs84ToLocalSiteMm(bbox.south, bbox.west, alignedOrigin);
    const ne = wgs84ToLocalSiteMm(bbox.north, bbox.east, alignedOrigin);
    expect(sw.x).toBeCloseTo(-200_000, -1);
    expect(sw.y).toBeCloseTo(-200_000, -1);
    expect(ne.x).toBeCloseTo(200_000, -1);
    expect(ne.y).toBeCloseTo(200_000, -1);
  });

  it("maps Web Mercator tile coordinates and bounds into a local SiteImageryDrape", () => {
    const tile = latLonToWebMercatorTile(
      rotatedOrigin.latitudeDeg,
      rotatedOrigin.longitudeDeg,
      16,
    );
    expect(tile.z).toBe(16);
    expect(tile.x).toBeGreaterThanOrEqual(0);
    expect(tile.x).toBeLessThan(Math.pow(2, 16));
    expect(tile.y).toBeGreaterThanOrEqual(0);
    expect(tile.y).toBeLessThan(Math.pow(2, 16));

    const bounds = webMercatorTileBoundsWgs84(tile.z, tile.x, tile.y);
    expect(bounds.south).toBeLessThanOrEqual(rotatedOrigin.latitudeDeg);
    expect(bounds.north).toBeGreaterThanOrEqual(rotatedOrigin.latitudeDeg);
    expect(bounds.west).toBeLessThanOrEqual(rotatedOrigin.longitudeDeg);
    expect(bounds.east).toBeGreaterThanOrEqual(rotatedOrigin.longitudeDeg);

    const uri = "data:image/png;base64,iVBORw0KGgo=";
    const drape = buildSiteImageryDrapeFromGeoBounds(uri, bounds, rotatedOrigin, { opacity: 0.72 });
    expect(drape.uri).toBe(uri);
    expect(drape.opacity).toBe(0.72);
    expect(drape.boundsMm.minX).toBeLessThan(rotatedOrigin.basePointMm!.x);
    expect(drape.boundsMm.maxX).toBeGreaterThan(rotatedOrigin.basePointMm!.x);
    expect(drape.boundsMm.minY).toBeLessThan(rotatedOrigin.basePointMm!.y);
    expect(drape.boundsMm.maxY).toBeGreaterThan(rotatedOrigin.basePointMm!.y);

    const clampedHigh = buildSiteImageryDrapeFromGeoBounds(uri, bounds, rotatedOrigin, { opacity: 2.5 });
    const clampedLow = buildSiteImageryDrapeFromGeoBounds(uri, bounds, rotatedOrigin, { opacity: 0.001 });
    expect(clampedHigh.opacity).toBe(1);
    expect(clampedLow.opacity).toBe(0.05);
  });

  it("ingests GeoJSON Polygon and MultiPolygon footprints with height units, min_height, exclusion radius, and nearest-first cap", () => {
    const origin: SiteGeoOrigin = {
      latitudeDeg: 37.7749,
      longitudeDeg: -122.4194,
      basePointMm: { x: 1000, y: 2000 },
    };

    const geojson = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "metric-tower",
          properties: {
            name: "Metric Tower",
            height: "12 m",
            min_height: "3 m",
          },
          geometry: {
            type: "Polygon",
            coordinates: [squareRingWgs84(26_000, 2_000, 10_000, origin)],
          },
        },
        {
          type: "Feature",
          id: "imperial-hall",
          properties: {
            height: "40 ft",
          },
          geometry: {
            type: "Polygon",
            coordinates: [squareRingWgs84(41_000, 2_000, 10_000, origin)],
          },
        },
        {
          type: "Feature",
          id: "leveled-block",
          properties: {
            "building:levels": 4,
          },
          geometry: {
            type: "Polygon",
            coordinates: [squareRingWgs84(61_000, 2_000, 10_000, origin)],
          },
        },
        {
          type: "Feature",
          id: "multi-campus",
          properties: {
            "building:levels": "2",
          },
          geometry: {
            type: "MultiPolygon",
            coordinates: [
              [squareRingWgs84(81_000, 2_000, 8_000, origin)],
              [squareRingWgs84(95_000, 2_000, 8_000, origin)],
            ],
          },
        },
      ],
    };

    const parsed = ingestSiteMassingGeoJson(geojson, origin);
    expect(parsed).toHaveLength(5);

    const byId = new Map(parsed.map((item) => [item.id, item]));
    expect(byId.get("ctx-mass-metric-tower")).toMatchObject({
      label: "Metric Tower",
      heightMm: 12_000,
      baseElevationMm: 3_000,
    });
    expect(byId.get("ctx-mass-metric-tower")!.outline).toHaveLength(4);
    expect(byId.get("ctx-mass-imperial-hall")!.heightMm).toBe(12_192);
    expect(byId.get("ctx-mass-imperial-hall")!.baseElevationMm).toBeUndefined();
    expect(byId.get("ctx-mass-leveled-block")!.heightMm).toBe(14_400);
    expect(byId.get("ctx-mass-multi-campus-1")!.heightMm).toBe(7_200);
    expect(byId.get("ctx-mass-multi-campus-2")!.heightMm).toBe(7_200);

    // Exclusion radius and nearest-first cap on scrambled input order
    const distanceCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "d90",
          properties: { height: "10 m" },
          geometry: { type: "Polygon", coordinates: [squareRingWgs84(91_000, 2_000, 6_000, origin)] },
        },
        {
          type: "Feature",
          id: "at-origin",
          properties: { height: "10 m" },
          geometry: { type: "Polygon", coordinates: [squareRingWgs84(1_000, 2_000, 6_000, origin)] },
        },
        {
          type: "Feature",
          id: "d50",
          properties: { height: "10 m" },
          geometry: { type: "Polygon", coordinates: [squareRingWgs84(51_000, 2_000, 6_000, origin)] },
        },
        {
          type: "Feature",
          id: "d25",
          properties: { height: "10 m" },
          geometry: { type: "Polygon", coordinates: [squareRingWgs84(26_000, 2_000, 6_000, origin)] },
        },
      ],
    };

    const capped = ingestSiteMassingGeoJson(distanceCollection, origin, {
      excludeRadiusMm: 15_000,
      maxFootprints: 2,
    });
    expect(capped.map((m) => m.id)).toEqual(["ctx-mass-d25", "ctx-mass-d50"]);
  });

  it("samples DEM grids with nodata filtering and builds a downsampled GradingSurface TIN", () => {
    const origin: SiteGeoOrigin = {
      latitudeDeg: 40.7128,
      longitudeDeg: -74.006,
      elevationMm: 10_000,
    };
    const boundsWgs84 = siteBoundingBoxWgs84(origin, 100);
    const cols = 10;
    const rows = 10;
    const elevationsM: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        elevationsM.push(10 + r * 0.25 + c * 0.15);
      }
    }

    const cleanGrid: DemElevationGrid = {
      cols,
      rows,
      boundsWgs84,
      elevationsM,
    };

    const nodataElevations = [...elevationsM];
    nodataElevations[0] = -9999;
    const nodataGrid: DemElevationGrid = {
      ...cleanGrid,
      elevationsM: nodataElevations,
      nodataValue: -9999,
      datumOffsetM: 1,
    };

    const sampledNodata = ingestDemGridToLocalPoints(nodataGrid, origin, { maxGridDim: 10 });
    expect(sampledNodata.sampledCols).toBe(10);
    expect(sampledNodata.sampledRows).toBe(10);
    expect(sampledNodata.points).toHaveLength(99);
    // Point (r=0, c=1): elevM = 10.15, +1 datumOffset = 11.15 m = 11150 mm, -10000 siteElev = 1150 mm.
    expect(sampledNodata.points[0]!.elevationMm).toBeCloseTo(1150, 1);

    const surface = ingestDemGridToGradingSurface(cleanGrid, origin, {
      id: "dem-tin",
      name: "Existing Ground",
      role: "existing",
      maxGridDim: 6,
    });
    expect(surface).not.toBeNull();
    expect(surface!.id).toBe("dem-tin");
    expect(surface!.name).toBe("Existing Ground");
    expect(surface!.role).toBe("existing");
    expect(surface!.points).toHaveLength(36);
    expect(surface!.faces.length).toBeGreaterThan(0);

    for (const face of surface!.faces) {
      expect(face.a).toBeGreaterThanOrEqual(0);
      expect(face.a).toBeLessThan(surface!.points.length);
      expect(face.b).toBeGreaterThanOrEqual(0);
      expect(face.b).toBeLessThan(surface!.points.length);
      expect(face.c).toBeGreaterThanOrEqual(0);
      expect(face.c).toBeLessThan(surface!.points.length);
      expect(face.a).not.toBe(face.b);
      expect(face.b).not.toBe(face.c);
      expect(face.a).not.toBe(face.c);
    }

    const degenerate: DemElevationGrid = {
      cols: 1,
      rows: 1,
      boundsWgs84,
      elevationsM: [10],
    };
    expect(ingestDemGridToGradingSurface(degenerate, origin)).toBeNull();
  });

  it.each([
    { previewOnly: true },
    { previewOnly: "false" as unknown as boolean },
    { provider: 42 as unknown as string },
    { provider: "local-synthetic" },
    { provider: "osm-overpass+local-synthetic", previewOnly: false },
  ])("refuses preview provenance %j before projecting any layers", (provenance) => {
    const bundle = {
      ...provenance,
      get demGrid(): DemElevationGrid {
        throw new Error("Unexpected DEM read");
      },
    };
    expect(() => ingestSiteContextBundle(bundle, rotatedOrigin)).toThrow(/preview-only/i);
  });

  it.each([{}, { provider: "open-elevation+esri-world-imagery", previewOnly: false }])(
    "keeps import-ready geometry for live and unmarked DEMs %j",
    (provenance) => {
      const boundsWgs84 = siteBoundingBoxWgs84(rotatedOrigin, 100);
      const ingested = ingestSiteContextBundle({
        ...provenance,
        imagery: { uri: "https://example.org/orthophoto.png", boundsWgs84 },
        demGrid: { boundsWgs84, cols: 2, rows: 2, elevationsM: [15, 16, 17, 18] },
      }, rotatedOrigin);
      expect(ingested.terrainSurface?.role).toBe("existing");
      expect(ingested.terrainFaceCount).toBe(2);
      expect(ingested.visualContextPatch.imageryDrape?.uri).toBe("https://example.org/orthophoto.png");
    },
  );

  it("previews synthetic geometry without producing import-ready fields", () => {
    const origin: SiteGeoOrigin = {
      latitudeDeg: 38.8977,
      longitudeDeg: -77.0365,
      elevationMm: 12_000,
    };

    const bundle: SiteContextProviderBundle = generateSyntheticSiteContextBundle(origin, 120);
    expect(bundle.provider).toBe("local-synthetic");
    expect(bundle.previewOnly).toBe(true);
    expect(bundle.attribution).toBeTruthy();
    expect(bundle.buildingsGeoJson).toBeDefined();
    expect(bundle.demGrid).toBeDefined();
    expect(bundle.imagery).toBeDefined();

    expect(() => ingestSiteContextBundle(bundle, origin)).toThrow(/preview-only/i);
    const preview = previewSiteContextBundle(bundle, origin, {
      massing: {
        excludeRadiusMm: 10_000,
        defaultMaterialId: "mat-context-mass",
      },
      terrain: {
        id: "ctx-ground",
        maxGridDim: 8,
      },
    });

    expect(preview.previewOnly).toBe(true);
    expect(preview.provider).toBe(bundle.provider);
    expect(preview.attribution).toBe(bundle.attribution);
    expect(preview).not.toHaveProperty("visualContextPatch");
    expect(preview).not.toHaveProperty("terrainSurface");
    expect(preview.buildingCount).toBe(8);
    expect(preview.massing).toHaveLength(8);
    for (const mass of preview.massing!) {
      expect(mass.outline).toHaveLength(4);
      expect(mass.heightMm).toBeGreaterThan(0);
      expect(mass.materialId).toBe("mat-context-mass");
    }

    expect(preview.imagery).toBeDefined();
    expect(preview.imagery!.uri.startsWith("data:image/png;base64,")).toBe(true);
    expect(preview.imagery!.boundsMm.maxX).toBeGreaterThan(
      preview.imagery!.boundsMm.minX,
    );
    expect(preview.imagery!.boundsMm.maxY).toBeGreaterThan(
      preview.imagery!.boundsMm.minY,
    );

    expect(preview.terrainMesh).not.toBeNull();
    expect(preview.terrainMesh).not.toHaveProperty("role");
    expect(preview.terrainMesh).not.toHaveProperty("id");
    expect(preview.terrainMesh!.points).toHaveLength(64);
    expect(preview.terrainFaceCount).toBe(preview.terrainMesh!.faces.length);
    expect(preview.terrainFaceCount).toBeGreaterThan(0);

    // Partial layer selection (imagery only)
    const imageryOnly = generateSyntheticSiteContextBundle(origin, 120, {
      includeBuildings: false,
      includeTerrain: false,
      includeImagery: true,
    });
    expect(() => ingestSiteContextBundle(imageryOnly, origin)).toThrow(/preview-only/i);
    const imageryPreview = previewSiteContextBundle(imageryOnly, origin);
    expect(imageryPreview.buildingCount).toBe(0);
    expect(imageryPreview.terrainMesh).toBeNull();
    expect(imageryPreview.terrainFaceCount).toBe(0);
    expect(imageryPreview.massing).toBeUndefined();
    expect(imageryPreview.imagery).toBeDefined();
  });
});

it("keeps every tagged live height, preserves provenance and refuses holes before triangulation", () => {
  const origin = { latitudeDeg: 43, longitudeDeg: -80 };
  const grid: DemElevationGrid = {
    demSource: { kind: "live", provider: "Copernicus GLO-30", resolutionM: 30, surface: "DSM", notice: "Fixture credit", spacingM: 50000 / 20 },
    boundsWgs84: siteBoundingBoxWgs84(origin, 25000), rows: 21, cols: 21,
    elevationsM: Array.from({ length: 441 }, (_, i) => i),
  };
  const tin = ingestDemGridToGradingSurface(grid, origin)!;
  expect(tin.points).toHaveLength(441);
  expect(tin.faces).toHaveLength(800);
  expect(tin.name).toContain("Live DEM · Copernicus GLO-30 ≈30 m DSM · 2500.0 m spacing");
  expect(tin.role).toBe("existing");
  expect(tin.sourceNotice).toBe("Fixture credit");
  expect(ingestDemGridToLocalPoints(grid, origin).points.at(-1)?.elevationMm).toBe(440000);
  expect(() => ingestDemGridToGradingSurface({ ...grid, nodataValue: 330 }, origin)).toThrow(/complete grid/);
});
