/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  asElementId,
  ingestDemGridToLocalPoints,
  localSiteMmToWgs84,
  type DemElevationGrid,
  type SiteGeoOrigin,
} from "@permitzip/bim-kernel";
import { ingestDemGridToGradingSurface } from "../src/site-context-dem";
import { gradingSurfaceQuery, gradingSurfaceRecord, type GradingSurface } from "../src/surfaces";

const sw = { latitudeDeg: 0, longitudeDeg: 0 };
const ne = localSiteMmToWgs84(24_000, 2_000, sw);
const origin: SiteGeoOrigin = {
  ...sw,
  trueNorthDeg: 90,
  basePointMm: { x: 1_000, y: 2_000 },
  elevationMm: 20_000,
};
const grid: DemElevationGrid = {
  cols: 25,
  rows: 3,
  boundsWgs84: { south: 0, west: 0, north: ne.latitudeDeg, east: ne.longitudeDeg },
  datumOffsetM: 0.5,
  // An eastward ramp with a 4 m ridge only at source column 12.
  elevationsM: Array.from({ length: 75 }, (_, i) => {
    const col = i % 25;
    return 20 + Math.floor(i / 25) + col / 8 + (col === 12 ? 4 : 0);
  }),
};
const source = {
  kind: "synthetic",
  provider: "Ridge fixture",
  resolutionM: 0.5,
  spacingM: 1,
  notice: "Generated terrain, no surveyed elevations.",
} as const;
const centre = { xMm: 2_000, yMm: -10_000 };

function terrainAtCentre(surface: GradingSurface | null) {
  if (!surface) throw new Error("Expected the synthetic grading surface");
  return gradingSurfaceQuery(gradingSurfaceRecord(asElementId(surface.id), surface))
    ?.elevationAt(centre.xMm, centre.yMm);
}

it("preserves the rotated corners but can remove a narrow ridge on the default untagged import", () => {
  const reduced = ingestDemGridToLocalPoints(grid, origin);
  const all = ingestDemGridToLocalPoints(grid, origin, { maxGridDim: 25 });
  expect([reduced.sampledRows, reduced.sampledCols, reduced.points.length]).toEqual([3, 24, 72]);
  expect([all.sampledRows, all.sampledCols, all.points.length]).toEqual([3, 25, 75]);

  // In this frame east goes toward -Y and north toward +X. The elevation
  // includes +0.5 m datum adjustment followed by -20 m site elevation.
  const corners = [
    { xMm: 3_000, yMm: 2_000, elevationMm: 500 },
    { xMm: 3_000, yMm: -22_000, elevationMm: 3_500 },
    { xMm: 1_000, yMm: 2_000, elevationMm: 2_500 },
    { xMm: 1_000, yMm: -22_000, elevationMm: 5_500 },
  ];
  for (const { points, sampledCols: cols } of [reduced, all]) {
    expect([points[0], points[cols - 1], points[2 * cols], points[3 * cols - 1]]).toMatchObject(corners);
  }
  expect(all.points[37]).toMatchObject({ ...centre, elevationMm: 7_000 });
  // Source column 13 provides the height, but X/Y use the target lattice
  // fraction 12/23 rather than the source column fraction 13/24.
  expect(reduced.points[36]).toMatchObject({ xMm: 2_000, yMm: -10_521.7, elevationMm: 3_125 });
  const coarseTin = ingestDemGridToGradingSurface(grid, origin);
  const fullTin = ingestDemGridToGradingSurface(grid, origin, { maxGridDim: 25 });
  expect(coarseTin?.name).toBe(fullTin?.name);
  expect(coarseTin?.sourceNotice).toBeUndefined();
  expect(terrainAtCentre(coarseTin)).toBeCloseTo(3_000);
  expect(terrainAtCentre(fullTin)).toBeCloseTo(7_000);
});

it("keeps every tagged height despite the requested limit and preserves the source notice", () => {
  const tagged = { ...grid, demSource: source };
  const opts = { maxGridDim: 2 };
  const all = ingestDemGridToLocalPoints(grid, origin, { maxGridDim: 25 });
  expect(ingestDemGridToLocalPoints(tagged, origin, opts)).toEqual(all);
  const surface = ingestDemGridToGradingSurface(tagged, origin, opts);
  expect(surface?.sourceNotice).toBe(source.notice);
  expect(surface?.name).toContain("0.5 m · 1.0 m spacing");
  expect(terrainAtCentre(surface)).toBeCloseTo(7_000);
});

it("omits legacy no-data posts but rejects an incomplete tagged grid before building a TIN", () => {
  const nodataValue = -9999;
  const hole = {
    ...grid,
    nodataValue,
    elevationsM: grid.elevationsM.map((z, i) => i % 25 === 12 ? nodataValue : z),
  };
  const opts = { maxGridDim: 25 };
  const missingPosts = ingestDemGridToLocalPoints(hole, origin, opts);
  expect(missingPosts.points).toHaveLength(72);
  expect(missingPosts.points.some(p => p.yMm === centre.yMm)).toBe(false);
  // The legacy path is a point cloud, not a mask. With no explicit
  // boundary, faces interpolate across the missing column.
  expect(terrainAtCentre(ingestDemGridToGradingSurface(hole, origin, opts))).toBeCloseTo(3_000);
  const taggedHole = { ...hole, demSource: source };
  expect(() => ingestDemGridToLocalPoints(taggedHole, origin)).toThrow(/without missing elevations/);
  expect(() => ingestDemGridToGradingSurface(taggedHole, origin)).toThrow(/without missing elevations/);
});
