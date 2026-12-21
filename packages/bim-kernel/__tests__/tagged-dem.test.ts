/** @jest-environment node */
import { demSurfaceProperties, ingestDemGridToLocalPoints, siteBoundingBoxWgs84, type DemElevationGrid } from "../src";

const origin = { latitudeDeg: 43, longitudeDeg: -80 };
const grid: DemElevationGrid = {
  cols: 7, rows: 7, boundsWgs84: siteBoundingBoxWgs84(origin, 90),
  elevationsM: Array.from({ length: 49 }, (_, i) => i),
  demSource: { kind: "live", provider: "Example", resolutionM: 30, spacingM: 30, notice: "© Owner. ".repeat(40) },
};

it("preserves every tagged post and its full credit across callers", () => {
  const points = ingestDemGridToLocalPoints(grid, origin, { maxGridDim: 2 }).points;
  expect(points).toHaveLength(49);
  expect(points[0]?.elevationMm).toBe(0);
  expect(points.at(-1)?.elevationMm).toBe(48000);
  expect(demSurfaceProperties(grid, "Ground")).toEqual({
    name: "Live DEM · Example ≈30 m · 30.0 m spacing · approximate, not survey",
    sourceNotice: grid.demSource!.notice,
  });
  expect(demSurfaceProperties({ ...grid, demSource: { ...grid.demSource!, kind: "synthetic" } }).name).toMatch(/^Synthetic DEM/);
  const { demSource, ...untagged } = grid;
  expect(demSurfaceProperties(untagged, "Ground")).toEqual({ name: "Ground" });
  expect(ingestDemGridToLocalPoints(untagged, origin, { maxGridDim: 2 }).points).toHaveLength(4);
});

it("rejects partial, ambiguous or oversized tagged grids before building any geometry", () => {
  for (const bad of [{ nodataValue: 42 }, { elevationsM: grid.elevationsM.slice(1) }, { rows: 0 }, { cols: 7.5 },
    { boundsWgs84: { ...grid.boundsWgs84, west: grid.boundsWgs84.east } },
    { boundsWgs84: { ...grid.boundsWgs84, south: NaN } }, { datumOffsetM: Infinity },
    { demSource: { ...grid.demSource!, provider: "  " } },
    { elevationsM: [...grid.elevationsM.slice(1), NaN] },
    { cols: 65, elevationsM: Array(455).fill(1) }, { demSource: { ...grid.demSource!, spacingM: 0 } }]) {
    expect(() => ingestDemGridToLocalPoints({ ...grid, ...bad }, origin)).toThrow(/complete grid/);
  }
});

it("keeps the survey warning visible even for long provider names", () => {
  const source = { ...grid.demSource!, provider: "Long provider ".repeat(20), resolutionM: 1 / 3, spacingM: 100, surface: "DSM" as const };
  const { name } = demSurfaceProperties({ ...grid, demSource: source });
  expect(name.length).toBeLessThanOrEqual(120);
  expect(name).toMatch(/approximate, not survey$/);
});
