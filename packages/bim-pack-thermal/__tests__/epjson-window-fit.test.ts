// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * EnergyPlus refuses a FenestrationSurface:Detailed its base surface does not
 * contain ("Surface Openings have too much area for base surface"). A window
 * on a wall that bounds two rooms is written once per room, on the face that
 * holds that part; one that reaches above a room's ceiling is cut to fit; one
 * with no part on the face is reported, not written. Each is a row in
 * `openingFits` and a warning: no window is dropped silently.
 */
import { asElementId, DEFAULT_SETTINGS, type BimElement, type ModelState, type Opening, type Space, type Vec2, type Vec3, type Wall } from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "../src";
import { fitSubSurfaceToBase } from "../src/epjson/fenestration-fit";

const core = { version: 1, authoredRev: {} };
const levelId = asElementId("L1");

function wall(id: string, start: Vec2, end: Vec2, height = 4000): Wall {
  return {
    ...core, id: asElementId(id), kind: "wall", wallType: "Exterior", height, thickness: 200, start, end,
    partition: { level: "Level 1", zone: "Z1", discipline: "architecture" },
    placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
  };
}

function win(id: string, host: Wall, offset: number, width: number, height: number, sillMm: number): Opening {
  return {
    ...core, id: asElementId(id), kind: "opening", openingType: "window", mark: id.toUpperCase(), hostId: host.id,
    offset, width, height, position: { x: host.start.x + offset, y: host.start.y }, values: { "opening.sill_mm": sillMm },
  };
}

function room(id: string, x0: number, x1: number, walls: readonly [Wall, Wall, Wall, Wall]): Space {
  const outline = [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: 4000 }, { x: x0, y: 4000 }];
  return {
    ...core, id: asElementId(id), kind: "space", number: id.toUpperCase(), name: id, levelId, origin: { kind: "drawn" }, ceilingHeightMm: 3000,
    bounds: {
      kind: "bounded", levelId, seed: { x: (x0 + x1) / 2, y: 2000 }, outline,
      boundary: walls.map((w, i) => ({ elementId: w.id, start: outline[i]!, end: outline[(i + 1) % 4]! })),
    },
  };
}

/** Rooms A (x 0..4 m) and B (x 4..8 m) under a 3 m ceiling, both bounded by one 8 m, 4 m tall south wall. */
function twoRooms(openings: (south: Wall) => readonly Opening[]): ModelState {
  const s = wall("w-s", { x: 0, y: 0 }, { x: 8000, y: 0 });
  const e = wall("w-e", { x: 8000, y: 0 }, { x: 8000, y: 4000 });
  const n = wall("w-n", { x: 8000, y: 4000 }, { x: 0, y: 4000 });
  const w = wall("w-w", { x: 0, y: 4000 }, { x: 0, y: 0 });
  const mid = { ...wall("w-mid", { x: 4000, y: 0 }, { x: 4000, y: 4000 }), wallType: "Interior", thickness: 100 } as Wall;
  const list: BimElement[] = [
    { ...core, id: levelId, kind: "level", name: "Level 1", elevationMm: 0, buildingStory: true },
    s, e, n, w, mid,
    room("a", 0, 4000, [s, mid, n, w]),
    room("b", 4000, 8000, [s, e, n, mid]),
    ...openings(s),
  ];
  const elements: Record<string, BimElement> = {};
  for (const el of list) elements[el.id] = el;
  return { modelId: "window-fit", revision: 0 as ModelState["revision"], settings: DEFAULT_SETTINGS, connections: [], elements };
}

type Entry = Record<string, unknown>;
const xyz = (e: Entry, i: number): Vec3 => [Number(e[`vertex_${i}_x_coordinate`]), Number(e[`vertex_${i}_y_coordinate`]), Number(e[`vertex_${i}_z_coordinate`])];

/** Each written window's vertices, and whether every one is inside its base surface's box. */
function written(model: ModelState) {
  const compiled = compileModelToEpJson(model);
  const surfaces = compiled.epJson["BuildingSurface:Detailed"] as Record<string, Entry>;
  const fens = (compiled.epJson["FenestrationSurface:Detailed"] ?? {}) as Record<string, Entry>;
  const rows = Object.entries(fens).map(([name, f]) => {
    const base = surfaces[String(f.building_surface_name)]!;
    const bv = (base.vertices as Array<Record<string, number>>).map((v): Vec3 => [v.vertex_x_coordinate!, v.vertex_y_coordinate!, v.vertex_z_coordinate!]);
    const verts = [1, 2, 3, 4].map((i) => xyz(f, i));
    const inside = verts.every((v) => [0, 1, 2].every((k) => v[k]! >= Math.min(...bv.map((b) => b[k]!)) - 1e-6 && v[k]! <= Math.max(...bv.map((b) => b[k]!)) + 1e-6));
    const xs = verts.map((v) => v[0]);
    const zs = verts.map((v) => v[2]);
    const areaM2 = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
    return { name, zone: String(base.zone_name), inside, areaM2, x: [Math.min(...xs), Math.max(...xs)], z: [Math.min(...zs), Math.max(...zs)], baseAreaM2: areaOf(bv) };
  });
  return { compiled, rows };
}

function areaOf(v: readonly Vec3[]): number {
  const xs = v.map((p) => p[0]);
  const zs = v.map((p) => p[2]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
}

const zoneOf = (spaceId: string) => (name: string) => name.endsWith(`_${spaceId}`);

describe("epJSON windows fit their base surface", () => {
  it("writes a window across the room line once per room, each part on the wall surface that holds it", () => {
    // 3 m wide, centred on x = 4 m: the Showcase's 219A / 219B window.
    const { compiled, rows } = written(twoRooms((s) => [win("win-line", s, 4000, 3000, 1500, 900)]));
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.inside).toBe(true);
      expect(r.areaM2).toBeLessThan(r.baseAreaM2);
      expect(r.areaM2).toBeCloseTo(2.25, 6);
    }
    const a = rows.find((r) => zoneOf("a")(r.zone))!;
    const b = rows.find((r) => zoneOf("b")(r.zone))!;
    expect(a.x).toEqual([2.5, 4]);
    expect(b.x).toEqual([4, 5.5]);
    expect(compiled.openingFits.map((f) => ({ zone: f.zoneName, split: f.split, clipped: f.clipped, of: f.openingAreaM2, wrote: f.exportedAreaM2 }))).toEqual([
      { zone: a.zone, split: true, clipped: false, of: 4.5, wrote: 2.25 },
      { zone: b.zone, split: true, clipped: false, of: 4.5, wrote: 2.25 },
    ]);
    expect(compiled.warnings.filter((w) => w.includes("WIN-LINE (win-line) crosses from wall surface"))).toHaveLength(2);
  });

  it("splits a window centred in one room that reaches into the next, keeping its whole area", () => {
    const { compiled, rows } = written(twoRooms((s) => [win("win-off", s, 3500, 2000, 1500, 900)]));
    expect(rows.every((r) => r.inside)).toBe(true);
    expect(rows.map((r) => r.areaM2).sort((p, q) => p - q)).toEqual([0.75, 2.25].map((v) => expect.closeTo(v, 6)));
    expect(compiled.openingFits.every((f) => f.split && !f.clipped)).toBe(true);
  });

  it("cuts a window that reaches above the room's ceiling to fit, and says so", () => {
    // Sill 0.9 m + 2.5 m = head 3.4 m, under a 3 m ceiling.
    const { compiled, rows } = written(twoRooms((s) => [win("win-tall", s, 2000, 1000, 2500, 900)]));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.inside).toBe(true);
    expect(rows[0]!.z).toEqual([0.9, 3]);
    expect(compiled.openingFits).toEqual([expect.objectContaining({ elementId: "win-tall", split: false, clipped: true, openingAreaM2: 2.5, exportedAreaM2: 2.1 })]);
    expect(compiled.warnings.join("\n")).toMatch(/WIN-TALL \(win-tall\) reaches past wall surface .* cut to the 2\.1 m² that fits of its 2\.5 m²/);
  });

  it("reports a window with no part inside the room's wall surface instead of dropping it silently", () => {
    // A clerestory above the 3 m ceiling: sill 3.2 m on the 4 m wall.
    const { compiled, rows } = written(twoRooms((s) => [win("win-high", s, 2000, 1000, 500, 3200)]));
    expect(rows).toHaveLength(0);
    expect(compiled.openingFits).toEqual([expect.objectContaining({ elementId: "win-high", clipped: true, exportedAreaM2: 0 })]);
    expect(compiled.openingFits[0]!.fenestrationName).toBeUndefined();
    expect(compiled.warnings.join("\n")).toMatch(/WIN-HIGH \(win-high\) has no part inside wall surface .* not in the energy model/);
  });

  it("leaves a window that already fits as it is, with no row", () => {
    const { compiled, rows } = written(twoRooms((s) => [win("win-ok", s, 2000, 1000, 1500, 900)]));
    expect(rows).toEqual([expect.objectContaining({ inside: true, x: [1.5, 2.5], z: [0.9, 2.4] })]);
    expect(compiled.openingFits).toEqual([]);
  });
});

describe("fitSubSurfaceToBase", () => {
  const rect = (x0: number, x1: number, z0: number, z1: number): Vec3[] => [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]];

  it("cuts to the lowest point of a sloped top over the window's width, keeping the vertex order", () => {
    // A gable end: 3 m at x = 0 rising to 5 m at x = 4 m.
    const gable: Vec3[] = [[0, 0, 0], [4000, 0, 0], [4000, 0, 5000], [0, 0, 3000]];
    const fit = fitSubSurfaceToBase(gable, rect(1000, 2000, 1000, 4500));
    expect(fit).toEqual({ kind: "clipped", verticesMm: rect(1000, 2000, 1000, 3500), areaM2: 2.5 });
  });

  it("cuts the ends at the base's ends and reports a window wholly outside it", () => {
    const base = rect(0, 3000, 0, 3000);
    expect(fitSubSurfaceToBase(base, rect(2500, 3500, 500, 1500))).toEqual({ kind: "clipped", verticesMm: rect(2500, 3000, 500, 1500), areaM2: 0.5 });
    expect(fitSubSurfaceToBase(base, rect(3200, 3600, 500, 1500))).toEqual({ kind: "outside" });
    const inside = rect(500, 1500, 500, 1500);
    expect(fitSubSurfaceToBase(base, inside)).toEqual({ kind: "inside", verticesMm: inside });
  });
});
