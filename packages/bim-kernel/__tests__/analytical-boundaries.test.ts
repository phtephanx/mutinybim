// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Tests for the shared 3D analytical space-boundary extractor (permitzip/mutinybim#304):
 * - Watertight 3D shell extraction for bounded & drawn-outline spaces
 * - Outward CCW normals, tilt/azimuth, exact divergence closure flux & volume
 * - Multi-story vertical adjacency (ground / interior / exterior / ceiling / roof)
 * - Sloped walls (`Wall.bodyProfile`) + sloped ceiling/roof surfaces (shed & gable)
 * - Reflex vertex / convexity detection on CW & CCW L-shaped outlines
 * - Thermal legacy text parsing (`@permitzip/bim-units` IP↔SI conversion)
 * - Sub-surface bounds, sibling overlap, and exterior shading overhangs
 * - Determinism and WeakMap cache identity
 */
import { createHash } from "node:crypto";
import { convert } from "@permitzip/bim-units";
import { asElementId, DEFAULT_SETTINGS, type BimElement, type Ceiling, type ElementId, type Level, type ModelState, type Opening, type Slab, type Space, type SpaceSeparator, type Vec2, type Wall, type WallBodyPoint } from "../src";
import {
  DEFAULT_SPACE_HEIGHT_MM,
  detectOutlineReflexVertices,
  extractExteriorShadingSurfaces,
  extractModelAnalyticalBoundaries,
  extractSpaceAnalyticalBoundaries,
  isOutlineConvex,
  opposingFaceOverlap,
  partitionOpposingFaces,
  parseThermalTextValue,
  resolveSpaceVerticalBounds,
} from "../src/spaces/analytical-boundaries";

const REV0 = 0 as ModelState["revision"];

function makeModel(elementsList: readonly BimElement[], id = "analytical-test"): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const el of elementsList) elements[el.id] = el;
  return {
    modelId: id,
    revision: REV0,
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function makeLevel(id: string, name: string, elevationMm: number, buildingStory?: boolean): Level {
  return {
    id: asElementId(id),
    kind: "level",
    version: 1,
    authoredRev: {},
    name,
    elevationMm,
    ...(buildingStory !== undefined ? { buildingStory } : {}),
  };
}

function makeWall(
  id: string,
  levelId: ElementId,
  levelName: string,
  start: Vec2,
  end: Vec2,
  opts: {
    readonly height?: number;
    readonly thickness?: number;
    readonly bodyProfile?: readonly WallBodyPoint[];
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Wall {
  return {
    id: asElementId(id),
    kind: "wall",
    version: 1,
    authoredRev: {},
    partition: { level: levelName, zone: "Z1", discipline: "architecture" },
    start,
    end,
    thickness: opts.thickness ?? 200,
    height: opts.height ?? 3000,
    wallType: "Exterior",
    placement: {
      kind: "line",
      levelId,
      start,
      end,
      startOffsetMm: 0,
      endOffsetMm: 0,
      lateral: "center",
      vertical: "bottom",
    },
    ...(opts.bodyProfile ? { bodyProfile: opts.bodyProfile } : {}),
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function makeOpening(
  id: string,
  host: Wall,
  openingType: "window" | "door",
  offset: number,
  width: number,
  height: number,
  opts: {
    readonly sillMm?: number;
    readonly placementOffsetMm?: number;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Opening {
  const dx = host.end.x - host.start.x;
  const dy = host.end.y - host.start.y;
  const len = Math.hypot(dx, dy) || 1;
  const values: Record<string, string | number | boolean> = { ...(opts.values ?? {}) };
  if (opts.sillMm !== undefined) values["opening.sill_mm"] = opts.sillMm;
  const levelId = host.placement?.kind === "line" ? host.placement.levelId : asElementId("L1");
  return {
    id: asElementId(id),
    kind: "opening",
    version: 1,
    authoredRev: {},
    openingType,
    mark: id.toUpperCase(),
    hostId: host.id,
    offset,
    width,
    height,
    position: { x: host.start.x + (dx * offset) / len, y: host.start.y + (dy * offset) / len },
    ...(opts.placementOffsetMm !== undefined
      ? {
          placement: {
            kind: "point",
            levelId,
            position: { x: host.start.x + (dx * offset) / len, y: host.start.y + (dy * offset) / len },
            offsetMm: opts.placementOffsetMm,
            rotationDeg: 0,
          },
        }
      : {}),
    ...(Object.keys(values).length > 0 ? { values } : {}),
  };
}

function makeBoundedRectSpace(
  id: string,
  number: string,
  name: string,
  levelId: ElementId,
  walls: readonly [Wall, Wall, Wall, Wall],
  corners: readonly [Vec2, Vec2, Vec2, Vec2],
  opts: { readonly ceilingHeightMm?: number; readonly slabToSlabMm?: number } = {},
): Space {
  const [p0, p1, p2, p3] = corners;
  const [w0, w1, w2, w3] = walls;
  return {
    id: asElementId(id),
    kind: "space",
    version: 1,
    authoredRev: {},
    number,
    name,
    levelId,
    origin: { kind: "drawn" },
    bounds: {
      kind: "bounded",
      levelId,
      seed: { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2 },
      outline: [p0, p1, p2, p3],
      boundary: [
        { elementId: w0.id, start: p0, end: p1 },
        { elementId: w1.id, start: p1, end: p2 },
        { elementId: w2.id, start: p2, end: p3 },
        { elementId: w3.id, start: p3, end: p0 },
      ],
    },
    ...(opts.ceilingHeightMm !== undefined ? { ceilingHeightMm: opts.ceilingHeightMm } : {}),
    ...(opts.slabToSlabMm !== undefined ? { slabToSlabMm: opts.slabToSlabMm } : {}),
  };
}

function makeOutlineSpace(
  id: string,
  number: string,
  name: string,
  levelId: ElementId,
  outline: readonly Vec2[],
  opts: { readonly ceilingHeightMm?: number; readonly slabToSlabMm?: number } = {},
): Space {
  return {
    id: asElementId(id),
    kind: "space",
    version: 1,
    authoredRev: {},
    number,
    name,
    levelId,
    origin: { kind: "drawn" },
    bounds: { kind: "outline", outline },
    ...(opts.ceilingHeightMm !== undefined ? { ceilingHeightMm: opts.ceilingHeightMm } : {}),
    ...(opts.slabToSlabMm !== undefined ? { slabToSlabMm: opts.slabToSlabMm } : {}),
  };
}

describe("opposing face projections", () => {
  // Rotated wall a long way from the world origin. The second face is 200 mm
  // across the wall, with an optional shift in height along the face.
  const face = (offset: number, rise: number) =>
    [[0, 0], [3000, 0], [3000, 3000], [0, 3000]].map(([s, z]) =>
      [1e8 + 0.6 * s! - 0.8 * offset, 2e8 + 0.8 * s! + 0.6 * offset, 10000 + z! + rise] as const);

  it("distinguishes thickness from an elevation shift in either order", () => {
    const a = face(0, 0);
    const b = face(200, 300).reverse();
    expect(opposingFaceOverlap(a, face(200, 0).reverse())).toEqual({ areaM2: expect.closeTo(9), coversSmaller: true });
    for (const result of [opposingFaceOverlap(a, b), opposingFaceOverlap(b, a)]) {
      expect(result).toEqual({ areaM2: expect.closeTo(8.1), coversSmaller: false });
    }
    expect(opposingFaceOverlap(a, face(200, 0))).toBeNull();
    expect(opposingFaceOverlap(a, [])).toBeNull();
    expect(opposingFaceOverlap(a, [[0, 0, 0], [0, 1, 0], [1, 0, 0]])).toBeNull();
  });

  it("conserves each opposing plane and the area of a rotated common patch", () => {
    const points = (offset: number, shift: number) => [[0, 0], [3000, 0], [3000, 3000], [0, 3000]].map(
      ([t = 0, h = 0]) => [10000 - (shift + t) * 0.6 + offset * 0.8, 20000 + (shift + t) * 0.8 + offset * 0.6, h] as const,
    );
    const first = points(0, 0), second = points(200, 300).reverse();
    const split = partitionOpposingFaces(first, second);
    expect(split?.separationMm).toBeCloseTo(200, 7);
    expect(split?.areaM2).toBeCloseTo(8.1, 7);
    expect(split?.first.remainder.map(r => r.areaM2)).toEqual([expect.closeTo(0.9, 7)]);
    expect(split?.second.remainder.map(r => r.areaM2)).toEqual([expect.closeTo(0.9, 7)]);
    expect(opposingFaceOverlap(split?.first.common ?? [], split?.second.common ?? [])?.coversSmaller).toBe(true);
    for (const [x, y] of split?.second.common ?? []) expect((x - 10000) * 0.8 + (y - 20000) * 0.6).toBeCloseTo(200, 7);
    expect(partitionOpposingFaces(first, points(0, 0))).toBeNull();
    expect(partitionOpposingFaces(first, points(0, 3000).reverse())).toBeNull();
  });

  it("uses a concave footprint rather than its bounding rectangle", () => {
    const a = [[0, 0, 0], [3000, 0, 0], [3000, 1000, 0], [1000, 1000, 0], [1000, 3000, 0], [0, 3000, 0]] as const;
    const b = a.map(([x, y]) => [3000 - x, 3000 - y, 250] as const).reverse();
    expect(opposingFaceOverlap(a, b)).toEqual({ areaM2: expect.closeTo(2), coversSmaller: false });
    expect(partitionOpposingFaces(a, b)).toBeNull();
  });
});

describe("analytical-boundaries (permitzip/mutinybim#304)", () => {
  describe("drawn outline wall joins", () => {
    const level = makeLevel("L1", "Level 1", 0);
    const at = (x: number, y = 0): Vec2 => ({ x, y });
    const wall = (id: string, start: number, end: number, y = 0) =>
      makeWall(id, level.id, level.name, at(start, y), at(end, y));
    const door = (host: Wall, station: number) => makeOpening(`door-${host.id}`, host, "door", station, 900, 2100);
    const room = (vertex?: number) => makeOutlineSpace("room", "101", "Garage", level.id,
      [at(0), ...(vertex === undefined ? [] : [at(vertex)]), at(12000), at(12000, 4000), at(0, 4000)],
      { ceilingHeightMm: 3000 });
    const extract = (space: Space, ...els: BimElement[]) =>
      extractSpaceAnalyticalBoundaries(makeModel([level, space, ...els]), space.id)!;
    const south = (result: ReturnType<typeof extract>) => result.surfaces.filter((s) => s.verticesMm.every(([, y]) => y === 0));
    const hosted = (result: ReturnType<typeof extract>) => south(result).flatMap((s) =>
      s.subSurfaces.map((sub) => [s.sourceElementId, sub.elementId, sub.withinHostBounds, sub.grossAreaM2]));
    const stations = (result: ReturnType<typeof extract>) =>
      south(result).map((s) => Math.min(...s.verticesMm.map(([x]) => x))).concat(12000);
    const neighbour = (i: number, lo: number, hi: number, setback = 0) => makeOutlineSpace(
      `neighbour-${i}`, `20${i}`, "Hall", level.id, [at(lo, -4000), at(hi, -4000), at(hi, -setback), at(lo, -setback)]);

    it.each([0, 1])("recovers both butt-joined doors with %i mm drift, even with the 0-offset score tie", (drift) => {
      const left = wall("left", 0, 6000);
      const right = wall("right", 12000, 6000, drift);
      const offset = wall("0-offset", 0, 6200, 100);
      const a = door(left, 3000);
      const b = door(right, 3000);
      const result = extract(room(), left, right, offset, a, b);
      expect(extract(room(), b, a, offset, right, left)).toEqual(result);
      expect(hosted(result)).toEqual([[left.id, a.id, true, 1.89], [right.id, b.id, true, 1.89]]);
      expect(result.watertight).toBe(true);
    });

    it.each([[6500, undefined], [6540, undefined], [6540, 6500]])(
      "clears the jambs of a door at %i mm with a drawn vertex at %s", (centre, vertex) => {
        const left = wall("left", 0, 7000);
        const right = wall("right", 6000, 12000);
        const a = door(left, centre);
        const result = extract(room(vertex), left, right, a);
        expect(stations(result)).toEqual([0, centre + 450, 12000]);
        expect(hosted(result)).toEqual([[left.id, a.id, true, 1.89]]);
      });

    it.each([false, true])("keeps full openings when no cut clears the jambs (third span %s)", (triple) => {
      const left = wall("left", 0, 7000);
      const right = wall("right", 6000, 12000);
      const middle = wall("middle", 6400, 6600);
      const a = door(left, 6540);
      const b = door(right, 460);
      const c = makeOpening("door-middle", middle, "door", 100, 160, 2100);
      const els = [left, right, a, b, ...(triple ? [middle, c] : [])];
      const result = extract(room(), ...els);
      expect(extract(room(), ...els.reverse())).toEqual(result);
      expect(hosted(result)).toEqual(expect.arrayContaining([[left.id, a.id, false, 1.89], [right.id, b.id, false, 1.89]]));
      if (triple) expect(hosted(result)).toContainEqual([expect.any(String), c.id, false, 0.336]);
      expect(hosted(result)).toHaveLength(triple ? 3 : 2);
      expect(result.watertight).toBe(true);
    });

    it("coalesces one host across a straight vertex and counts its door once", () => {
      const left = wall("left", 0, 5200);
      const middle = wall("middle", 5000, 7000);
      const right = wall("right", 6800, 12000);
      const a = door(middle, 1000);
      const result = extract(room(6000), left, middle, right, a);
      expect(stations(result)).toEqual([0, 5100, 6900, 12000]);
      expect(hosted(result)).toEqual([[middle.id, a.id, true, 1.89]]);
      expect(south(result).reduce((sum, s) => sum + s.netAreaM2, 0)).toBeCloseTo(36 - 1.89, 10);
    });

    it("keeps fallback local and preserves the closing tail door", () => {
      const main = wall("a-main", 0, 7000);
      const doubled = wall("0-doubled", 0, 7000, 0.5);
      const tail = wall("tail", 7000, 12000);
      const a = door(tail, 2500);
      const result = extract(room(), doubled, main, tail, a);
      expect(south(result).map((s) => s.sourceElementId)).toEqual([main.id, tail.id]);
      expect(hosted(result)).toEqual([[tail.id, a.id, true, 1.89]]);
    });

    it.each([0, 1])("splits an exact quarter overlap at %i° with 1 mm of lateral drift", (angle) => {
      const rad = angle * Math.PI / 180;
      const rotate = ({ x, y }: Vec2) => at(x * Math.cos(rad) - y * Math.sin(rad), x * Math.sin(rad) + y * Math.cos(rad));
      const left = makeWall("left", level.id, level.name, rotate(at(0)), rotate(at(4000)));
      const right = makeWall("right", level.id, level.name, rotate(at(3000, 1)), rotate(at(7000, 1)));
      const space = makeOutlineSpace("room", "101", "Garage", level.id, [at(0), at(7000), at(7000, 4000), at(0, 4000)].map(rotate));
      const result = extract(space, left, right, door(left, 1800), door(right, 2200));
      expect(result.surfaces.find((s) => s.sourceElementId === left.id)?.grossAreaM2).toBeCloseTo(10.5, 5);
      expect(result.surfaces.flatMap((s) => s.subSurfaces.map((sub) => sub.withinHostBounds))).toEqual([true, true]);
      expect(result.watertight).toBe(true);
    });

    it("preserves the whole-edge classification when both split midpoints miss", () => {
      const a = neighbour(1, 5000, 9000);
      const result = extract(room(), wall("left", 0, 8000), wall("right", 8000, 12000), a);
      expect(stations(result)).toEqual([0, 8000, 12000]);
      expect(south(result).map((s) => s.adjacency)).toEqual(Array(2).fill({ kind: "surface", adjacentSpaceId: a.id }));
    });

    it("merges a neighbour sliver at an impossible join before assigning the full openings", () => {
      const left = wall("left", 0, 7000);
      const right = wall("right", 6000, 12000);
      const result = extract(room(), left, right, door(left, 6540), door(right, 460),
        neighbour(1, 5500, 6499.9), neighbour(2, 6499.9, 8000));
      expect(hosted(result)).toHaveLength(2);
      for (const face of south(result)) {
        expect(face.subSurfaces.reduce((sum, s) => sum + s.grossAreaM2, 0)).toBeLessThanOrEqual(face.grossAreaM2);
      }
      expect(south(result).reduce((sum, s) => sum + s.netAreaM2, 0)).toBeCloseTo(36 - 3.78, 10);
    });

    it("refines a four-room row without turning 183 mm partitions or a setback into exterior wall", () => {
      const a = neighbour(1, 0, 3000);
      const b = neighbour(2, 3183, 6700);
      const c = neighbour(3, 6883, 8900, 800);
      const d = neighbour(4, 9083, 12000);
      const result = extract(room(), wall("left", 0, 8000), wall("right", 8000, 12000), a, b, c, d);
      expect(south(result).filter((s) => s.category === "exterior_wall").reduce((sum, s) => sum + s.grossAreaM2, 0)).toBe(0);
      expect(stations(result)).toEqual([0, 3000, 8000, 9083, 12000]);
      expect(south(result).map((s) => s.adjacency)).toEqual([a, b, b, d].map((s) => ({ kind: "surface", adjacentSpaceId: s.id })));
    });

    it.each([-7000, 5000])("excludes a same-level wall with a %i mm vertical offset", (offset) => {
      const left = wall("left", 0, 6000);
      const right = wall("right", 0, 12000);
      if (right.placement?.kind !== "line") throw new Error("Expected line placement");
      const displaced = { ...right, placement: { ...right.placement, startOffsetMm: offset, endOffsetMm: offset } };
      expect(extract(room(), displaced, left, door(displaced, 3000))).toEqual(extract(room(), left));
    });

    const profiledHost = makeWall("left", level.id, level.name, at(0), at(8000), { bodyProfile: [
      { atMm: 0, baseMm: 0, topMm: 3500 },
      { atMm: 4000, baseMm: 100, topMm: 4400 },
      { atMm: 8000, baseMm: 50, topMm: 3700 },
    ] });

    it("preserves the complete #335 output for one profiled host and its opening", () => {
      const before = extract(room(), profiledHost, door(profiledHost, 3000));
      const { spaceRole, excludedVoidAreaM2, ...legacy } = before;
      expect(spaceRole).toBe("occupied");
      expect(excludedVoidAreaM2).toBe(0);
      const checksum = createHash("sha256").update(JSON.stringify(legacy)).digest("hex");
      expect(checksum).toBe("98e2c32b60c034985760b5221e5f6bb4da2403c0c0ead9d338e2ce70ac88e8ef");
    });

    it("subdivides a profiled shell without changing its volume, floor, roof or existing door", () => {
      const host = profiledHost;
      const add = makeWall("right", level.id, level.name, at(8000), at(12000), { bodyProfile: [
        { atMm: 0, baseMm: 2000, topMm: 5000 },
        { atMm: 4000, baseMm: 1800, topMm: 4800 },
      ] });
      const a = door(host, 3000);
      const before = extract(room(), host, a);
      const after = extract(room(), host, a, add, door(add, 2200));
      expect(after.surfaces.slice(-2)).toEqual(before.surfaces.slice(-2));
      expect(after.verticalBounds).toEqual(before.verticalBounds);
      expect(after.volumeM3).toBe(before.volumeM3);
      expect(after.closureFluxM2).toBe(before.closureFluxM2);
      expect(south(after)[0]?.subSurfaces).toEqual(south(before)[0]?.subSurfaces);
      expect(hosted(after).map(([hostId, id]) => [hostId, id])).toEqual([[host.id, a.id], [add.id, `door-${add.id}`]]);
    });

    it("partitions a reversed-host opening at a retained interior adjacency boundary", () => {
      const left = wall("left", 8000, 0);
      const right = wall("right", 8000, 12000);
      const a = door(left, 2000);
      const result = extract(room(), left, right, a, neighbour(1, 0, 6000), neighbour(2, 6000, 12000));
      expect(south(result)).toHaveLength(3);
      expect(hosted(result)).toEqual([[left.id, a.id, true, 0.945], [left.id, a.id, true, 0.945]]);
      expect(result.exteriorWallGrossAreaM2).toBe(60);
    });

    it("subdivides both sides of an interzone partition when one outline sits on the wall face", () => {
      const left = wall("left", 0, 6000);
      const right = wall("right", 6000, 12000);
      const a = door(left, 3000);
      const b = door(right, 3000);
      const southRoom = makeOutlineSpace("south-room", "102", "Office", level.id,
        [at(0, -4000), at(12000, -4000), at(12000, -100), at(0, -100)], { ceilingHeightMm: 3000 });
      const northRoom = room();
      const model = makeModel([level, northRoom, southRoom, left, right, a, b]);
      const north = extractSpaceAnalyticalBoundaries(model, northRoom.id)!;
      const southRes = extractSpaceAnalyticalBoundaries(model, southRoom.id)!;
      const northShared = north.surfaces.filter((s) => s.adjacency.kind === "surface" && s.adjacency.adjacentSpaceId === southRoom.id);
      const southShared = southRes.surfaces.filter((s) => s.adjacency.kind === "surface" && s.adjacency.adjacentSpaceId === northRoom.id);
      expect(northShared.map((s) => [s.sourceElementId, s.grossAreaM2])).toEqual([[left.id, 18], [right.id, 18]]);
      expect(southShared.map((s) => [s.sourceElementId, s.grossAreaM2])).toEqual([[right.id, 18], [left.id, 18]]);
      expect(southShared.flatMap((s) => s.subSurfaces.map((sub) => [s.sourceElementId, sub.elementId, sub.withinHostBounds]))).toEqual([
        [right.id, b.id, true],
        [left.id, a.id, true],
      ]);
      expect(north.watertight).toBe(true);
      expect(southRes.watertight).toBe(true);
    });

    it("does not jump to an offset wall pair when a zero-offset interior wall ties the score", () => {
      const ownWall = wall("own", 0, 5800, -100);
      const farLeft = wall("far-left", 0, 6000, 0);
      const farRight = wall("far-right", 6000, 12000, 0);
      const southRoom = makeOutlineSpace("south-room", "102", "Office", level.id,
        [at(0, -4000), at(12000, -4000), at(12000, -100), at(0, -100)], { ceilingHeightMm: 3000 });
      const northRoom = room();
      const model = makeModel([level, northRoom, southRoom, ownWall, farLeft, farRight]);
      const southRes = extractSpaceAnalyticalBoundaries(model, southRoom.id)!;
      const southShared = southRes.surfaces.filter((s) => s.adjacency.kind === "surface" && s.adjacency.adjacentSpaceId === northRoom.id);
      expect(southShared).toHaveLength(1);
    });

    it("checks recovered collinear host openings against intermediate profiled-shell stations", () => {
      const dippedLeft = makeWall("left", level.id, level.name, at(0), at(7000), { bodyProfile: [
        { atMm: 0, baseMm: 0, topMm: 3000 },
        { atMm: 6500, baseMm: 0, topMm: 3000 },
        { atMm: 6700, baseMm: 0, topMm: 1000 },
        { atMm: 6900, baseMm: 0, topMm: 3000 },
        { atMm: 7000, baseMm: 0, topMm: 3000 },
      ] });
      const right = wall("right", 6000, 12000);
      const tallDoor = makeOpening("door-right", right, "door", 1200, 1400, 2100);
      const result = extract(room(), dippedLeft, right, tallDoor);
      expect(hosted(result)).toEqual([[right.id, tallDoor.id, false, 2.94]]);
    });
  });

  describe("1. Rectangular bounded room: watertightness, outward normals, area conservation & WWR", () => {
    it("extracts 6 watertight outward-normal surfaces with exact gross/net area conservation and WWR", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const p0: Vec2 = { x: 0, y: 0 };
      const p1: Vec2 = { x: 6000, y: 0 };
      const p2: Vec2 = { x: 6000, y: 4000 };
      const p3: Vec2 = { x: 0, y: 4000 };

      const wSouth = makeWall("w-s", l1.id, l1.name, p0, p1, { height: 3000, values: { "material.layer_set": "ext-wall-r20" } });
      const wEast = makeWall("w-e", l1.id, l1.name, p1, p2, { height: 3000 });
      const wNorth = makeWall("w-n", l1.id, l1.name, p2, p3, { height: 3000 });
      const wWest = makeWall("w-w", l1.id, l1.name, p3, p0, { height: 3000 });

      // South wall (6000 × 3000 = 18 m²) hosts 1 window (2000 × 1500 = 3.0 m²) and 1 door (900 × 2100 = 1.89 m²).
      const win = makeOpening("win-1", wSouth, "window", 2000, 2000, 1500, {
        sillMm: 900,
        values: { "architecture.thermal_transmittance": 1.6, "architecture.shgc": 0.38 },
      });
      const door = makeOpening("door-1", wSouth, "door", 4800, 900, 2100, {
        values: { "architecture.thermal_transmittance": 2.2 },
      });

      const space = makeBoundedRectSpace("sp-101", "101", "Office", l1.id, [wSouth, wEast, wNorth, wWest], [p0, p1, p2, p3], {
        ceilingHeightMm: 3000,
      });

      const model = makeModel([l1, wSouth, wEast, wNorth, wWest, win, door, space]);
      const res = extractSpaceAnalyticalBoundaries(model, space.id);
      expect(res).not.toBeNull();
      if (!res) return;

      expect(res.watertight).toBe(true);
      expect(res.closureFluxM2).toBeLessThan(1e-4);
      expect(res.surfaces).toHaveLength(6);
      expect(res.floorAreaM2).toBeCloseTo(24, 6);
      expect(res.volumeM3).toBeCloseTo(72, 6);
      expect(res.isConvex).toBe(true);
      expect(res.reflexVertices).toEqual([]);

      // Verify outward normals, tilt, and azimuth on all 6 faces.
      const byId = new Map(res.surfaces.map((s) => [s.id, s]));
      const south = byId.get("sp-101:wall:0")!;
      const east = byId.get("sp-101:wall:1")!;
      const north = byId.get("sp-101:wall:2")!;
      const west = byId.get("sp-101:wall:3")!;
      const floor = byId.get("sp-101:floor")!;
      const roof = byId.get("sp-101:roof")!;

      expect(south.normal).toEqual([0, -1, 0]);
      expect(south.tiltDeg).toBeCloseTo(90, 3);
      expect(south.azimuthDeg).toBeCloseTo(180, 3);
      expect(south.materialLayerSetId).toBe("ext-wall-r20");

      expect(east.normal).toEqual([1, 0, 0]);
      expect(east.azimuthDeg).toBeCloseTo(90, 3);

      expect(north.normal).toEqual([0, 1, 0]);
      expect(north.azimuthDeg).toBeCloseTo(0, 3);

      expect(west.normal).toEqual([-1, 0, 0]);
      expect(west.azimuthDeg).toBeCloseTo(270, 3);

      expect(floor.normal).toEqual([0, 0, -1]);
      expect(floor.tiltDeg).toBeCloseTo(180, 3);
      expect(floor.category).toBe("floor_ground");
      expect(floor.adjacency).toEqual({ kind: "ground" });

      expect(roof.normal).toEqual([0, 0, 1]);
      expect(roof.tiltDeg).toBeCloseTo(0, 3);
      expect(roof.category).toBe("roof");
      expect(roof.adjacency).toEqual({ kind: "outside" });

      // Exact gross/net conservation on South wall (18 - 3.0 - 1.89 = 13.11 m²).
      expect(south.grossAreaM2).toBeCloseTo(18, 6);
      expect(south.subSurfaces).toHaveLength(2);
      const subSum = south.subSurfaces.reduce((acc, s) => acc + s.grossAreaM2, 0);
      expect(subSum).toBeCloseTo(4.89, 6);
      expect(south.netAreaM2).toBeCloseTo(13.11, 6);
      expect(south.netAreaM2 + subSum).toBeCloseTo(south.grossAreaM2, 6);

      // Sub-surface properties & bounds
      const winSub = south.subSurfaces.find((s) => s.elementId === win.id)!;
      const doorSub = south.subSurfaces.find((s) => s.elementId === door.id)!;
      expect(winSub.withinHostBounds).toBe(true);
      expect(winSub.overlapsSiblingIds).toEqual([]);
      expect(winSub.sillMm).toBe(900);
      expect(winSub.normal).toEqual([0, -1, 0]);
      expect(winSub.uValue).toEqual({ kind: "u_value", source: "numeric", parsedNumericSi: 1.6, needsUpgrade: false });
      expect(winSub.shgc).toEqual({ kind: "shgc", source: "numeric", parsedNumericSi: 0.38, needsUpgrade: false });
      expect(doorSub.sillMm).toBe(0);
      expect(doorSub.withinHostBounds).toBe(true);

      // WWR: 3.0 m² window / 60.0 m² exterior wall = 0.05 (door excluded from windowAreaM2).
      expect(res.exteriorWallGrossAreaM2).toBeCloseTo(60, 6);
      expect(res.exteriorWallNetAreaM2).toBeCloseTo(55.11, 6);
      expect(res.windowAreaM2).toBeCloseTo(3.0, 6);
      expect(res.wwr).toBeCloseTo(0.05, 6);
    });

    it("classifies interior shared walls and virtual space separators (air_wall)", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const wS = makeWall("w-s", l1.id, l1.name, { x: 0, y: 0 }, { x: 8000, y: 0 });
      const wE = makeWall("w-e", l1.id, l1.name, { x: 8000, y: 0 }, { x: 8000, y: 4000 });
      const wN = makeWall("w-n", l1.id, l1.name, { x: 8000, y: 4000 }, { x: 0, y: 4000 });
      const wW = makeWall("w-w", l1.id, l1.name, { x: 0, y: 4000 }, { x: 0, y: 0 });
      const sep: SpaceSeparator = {
        id: asElementId("sep-mid"),
        kind: "space_separator",
        version: 1,
        authoredRev: {},
        levelId: l1.id,
        start: { x: 4000, y: 0 },
        end: { x: 4000, y: 4000 },
      };

      const spA: Space = {
        id: asElementId("sp-a"),
        kind: "space",
        version: 1,
        authoredRev: {},
        number: "101A",
        name: "West Half",
        levelId: l1.id,
        origin: { kind: "drawn" },
        bounds: {
          kind: "bounded",
          levelId: l1.id,
          seed: { x: 2000, y: 2000 },
          outline: [
            { x: 0, y: 0 },
            { x: 4000, y: 0 },
            { x: 4000, y: 4000 },
            { x: 0, y: 4000 },
          ],
          boundary: [
            { elementId: wS.id, start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
            { elementId: sep.id, start: { x: 4000, y: 0 }, end: { x: 4000, y: 4000 } },
            { elementId: wN.id, start: { x: 4000, y: 4000 }, end: { x: 0, y: 4000 } },
            { elementId: wW.id, start: { x: 0, y: 4000 }, end: { x: 0, y: 0 } },
          ],
        },
      };
      const spB: Space = {
        id: asElementId("sp-b"),
        kind: "space",
        version: 1,
        authoredRev: {},
        number: "101B",
        name: "East Half",
        levelId: l1.id,
        origin: { kind: "drawn" },
        bounds: {
          kind: "bounded",
          levelId: l1.id,
          seed: { x: 6000, y: 2000 },
          outline: [
            { x: 4000, y: 0 },
            { x: 8000, y: 0 },
            { x: 8000, y: 4000 },
            { x: 4000, y: 4000 },
          ],
          boundary: [
            { elementId: wS.id, start: { x: 4000, y: 0 }, end: { x: 8000, y: 0 } },
            { elementId: wE.id, start: { x: 8000, y: 0 }, end: { x: 8000, y: 4000 } },
            { elementId: wN.id, start: { x: 8000, y: 4000 }, end: { x: 4000, y: 4000 } },
            { elementId: sep.id, start: { x: 4000, y: 4000 }, end: { x: 4000, y: 0 } },
          ],
        },
      };

      const model = makeModel([l1, wS, wE, wN, wW, sep, spA, spB]);
      const resA = extractSpaceAnalyticalBoundaries(model, spA.id)!;
      const airWall = resA.surfaces.find((s) => s.sourceElementId === sep.id)!;
      expect(airWall.category).toBe("air_wall");
      expect(airWall.adjacency).toEqual({ kind: "surface", adjacentSpaceId: spB.id });
      expect(resA.watertight).toBe(true);
    });
  });

  describe("2. Multi-story stacked rooms & vertical bounds priority chain", () => {
    it("resolves ground, interior floor, ceiling, roof, and exterior cantilevered floor adjacencies", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const l2 = makeLevel("L2", "Level 2", 3600);
      const rect: Vec2[] = [
        { x: 0, y: 0 },
        { x: 5000, y: 0 },
        { x: 5000, y: 5000 },
        { x: 0, y: 5000 },
      ];
      const cantileverRect: Vec2[] = [
        { x: 10000, y: 0 },
        { x: 14000, y: 0 },
        { x: 14000, y: 4000 },
        { x: 10000, y: 4000 },
      ];

      const spL1 = makeOutlineSpace("sp-l1", "101", "Lobby", l1.id, rect);
      const spL2 = makeOutlineSpace("sp-l2", "201", "Office 2F", l2.id, rect);
      const spCantilever = makeOutlineSpace("sp-l2-cant", "202", "Cantilever", l2.id, cantileverRect);

      const model = makeModel([l1, l2, spL1, spL2, spCantilever]);
      const all = extractModelAnalyticalBoundaries(model);

      const bL1 = all.bySpaceId.get(spL1.id)!;
      const bL2 = all.bySpaceId.get(spL2.id)!;
      const bCant = all.bySpaceId.get(spCantilever.id)!;

      // L1 vertical bounds resolved from L2 elevation ("level_to_level")
      expect(bL1.verticalBounds.source).toBe("level_to_level");
      expect(bL1.verticalBounds.heightMm).toBe(3600);
      expect(bL1.verticalBounds.isAmbiguousDefault).toBe(false);

      // L2 has no story above or walls -> falls back to DEFAULT_SPACE_HEIGHT_MM ("default")
      expect(bL2.verticalBounds.source).toBe("default");
      expect(bL2.verticalBounds.heightMm).toBe(DEFAULT_SPACE_HEIGHT_MM);
      expect(bL2.verticalBounds.isAmbiguousDefault).toBe(true);

      // L1 floor = floor_ground (ground), L1 top = ceiling adjacent to sp-l2
      const l1Floor = bL1.surfaces.find((s) => s.id === "sp-l1:floor")!;
      const l1Top = bL1.surfaces.find((s) => s.category === "ceiling")!;
      expect(l1Floor.category).toBe("floor_ground");
      expect(l1Floor.adjacency).toEqual({ kind: "ground" });
      expect(l1Top.category).toBe("ceiling");
      expect(l1Top.adjacency).toEqual({ kind: "surface", adjacentSpaceId: spL2.id });

      // L2 floor = floor_interior adjacent to sp-l1, L2 top = roof (outside)
      const l2Floor = bL2.surfaces.find((s) => s.id === "sp-l2:floor")!;
      const l2Top = bL2.surfaces.find((s) => s.category === "roof")!;
      expect(l2Floor.category).toBe("floor_interior");
      expect(l2Floor.adjacency).toEqual({ kind: "surface", adjacentSpaceId: spL1.id });
      expect(l2Top.category).toBe("roof");
      expect(l2Top.adjacency).toEqual({ kind: "outside" });

      // Cantilevered L2 room has no room below and is above lowest story -> floor_exterior (outside)
      const cantFloor = bCant.surfaces.find((s) => s.id === "sp-l2-cant:floor")!;
      expect(cantFloor.category).toBe("floor_exterior");
      expect(cantFloor.adjacency).toEqual({ kind: "outside" });
    });

    it("follows the full vertical bounds priority chain", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const l2 = makeLevel("L2", "Level 2", 4000);
      const rect: Vec2[] = [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 4000 },
        { x: 0, y: 4000 },
      ];

      // 1. ceilingHeightMm wins over slabToSlabMm and L2
      const s1 = makeOutlineSpace("s1", "1", "A", l1.id, rect, { ceilingHeightMm: 2700, slabToSlabMm: 3500 });
      expect(resolveSpaceVerticalBounds(makeModel([l1, l2, s1]), s1)).toMatchObject({
        heightMm: 2700,
        source: "ceiling_height",
        isAmbiguousDefault: false,
      });

      // 2. slabToSlabMm wins over L2
      const s2 = makeOutlineSpace("s2", "2", "B", l1.id, rect, { slabToSlabMm: 3500 });
      expect(resolveSpaceVerticalBounds(makeModel([l1, l2, s2]), s2)).toMatchObject({
        heightMm: 3500,
        source: "slab_to_slab",
        isAmbiguousDefault: false,
      });

      // 3. Ceiling element above centroid wins over level_to_level
      const clg: Ceiling = {
        id: asElementId("clg-1"),
        kind: "ceiling",
        version: 1,
        authoredRev: {},
        levelId: l1.id,
        outline: rect,
        form: "flat",
        heightMm: 2850,
      };
      const s3 = makeOutlineSpace("s3", "3", "C", l1.id, rect);
      expect(resolveSpaceVerticalBounds(makeModel([l1, l2, clg, s3]), s3)).toMatchObject({
        heightMm: 2850,
        source: "ceiling_surface",
        ceilingElementId: clg.id,
        isAmbiguousDefault: false,
      });

      // 4. Roof slab on Roof datum sets hasRoofAbove and roofElementId
      const roofLvl = makeLevel("L-ROOF", "Roof", 3400, false);
      const roofSlab: Slab = {
        id: asElementId("slab-roof"),
        kind: "slab",
        version: 1,
        authoredRev: {},
        partition: { level: "Roof", zone: "Z1", discipline: "architecture" },
        outline: rect,
        thickness: 200,
      };
      const s4 = makeOutlineSpace("s4", "4", "D", l1.id, rect);
      expect(resolveSpaceVerticalBounds(makeModel([l1, roofLvl, roofSlab, s4]), s4)).toMatchObject({
        heightMm: 3200,
        source: "roof_surface",
        hasRoofAbove: true,
        roofElementId: roofSlab.id,
        isAmbiguousDefault: false,
      });

      // 5. Wall height median used when single story with bounding walls
      const w0 = makeWall("w0", l1.id, l1.name, rect[0]!, rect[1]!, { height: 3300 });
      const w1 = makeWall("w1", l1.id, l1.name, rect[1]!, rect[2]!, { height: 3300 });
      const w2 = makeWall("w2", l1.id, l1.name, rect[2]!, rect[3]!, { height: 3300 });
      const w3 = makeWall("w3", l1.id, l1.name, rect[3]!, rect[0]!, { height: 3300 });
      const s5 = makeBoundedRectSpace("s5", "5", "E", l1.id, [w0, w1, w2, w3], [rect[0]!, rect[1]!, rect[2]!, rect[3]!]);
      expect(resolveSpaceVerticalBounds(makeModel([l1, w0, w1, w2, w3, s5]), s5)).toMatchObject({
        heightMm: 3300,
        source: "wall_height",
        isAmbiguousDefault: false,
      });
    });
  });

  describe("3. Sloped walls (Wall.bodyProfile) + sloped roof/ceiling polygon", () => {
    it("builds watertight trapezoidal walls and tilted shed roof (tiltDeg > 0)", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const p0: Vec2 = { x: 0, y: 0 };
      const p1: Vec2 = { x: 6000, y: 0 };
      const p2: Vec2 = { x: 6000, y: 4000 };
      const p3: Vec2 = { x: 0, y: 4000 };

      // Shed slope: z = 2800 at y = 0 rising linearly with pitch 0.3 toward +Y (4000 mm at y = 4000).
      const wS = makeWall("w-s", l1.id, l1.name, p0, p1, { height: 2800 });
      const wE = makeWall("w-e", l1.id, l1.name, p1, p2, {
        height: 4000,
        bodyProfile: [
          { atMm: 0, baseMm: 0, topMm: 2800 },
          { atMm: 4000, baseMm: 0, topMm: 4000 },
        ],
      });
      const wN = makeWall("w-n", l1.id, l1.name, p2, p3, { height: 4000 });
      const wW = makeWall("w-w", l1.id, l1.name, p3, p0, {
        height: 4000,
        bodyProfile: [
          { atMm: 0, baseMm: 0, topMm: 4000 },
          { atMm: 4000, baseMm: 0, topMm: 2800 },
        ],
      });

      const slopedCeiling: Ceiling = {
        id: asElementId("clg-shed"),
        kind: "ceiling",
        version: 1,
        authoredRev: {},
        levelId: l1.id,
        outline: [p0, p1, p2, p3],
        form: "sloped",
        heightMm: 2800,
        reference: p0,
        slope: { directionDeg: 90, pitch: 0.3 },
      };

      const sp = makeBoundedRectSpace("sp-shed", "102", "Studio", l1.id, [wS, wE, wN, wW], [p0, p1, p2, p3]);
      const model = makeModel([l1, wS, wE, wN, wW, slopedCeiling, sp]);
      const res = extractSpaceAnalyticalBoundaries(model, sp.id)!;

      expect(res.watertight).toBe(true);
      expect(res.closureFluxM2).toBeLessThan(1e-4);
      // Volume = 6 m * 4 m * avgHeight(3.4 m) = 81.6 m³
      expect(res.volumeM3).toBeCloseTo(81.6, 4);

      const eastWall = res.surfaces.find((s) => s.id === "sp-shed:wall:1")!;
      const westWall = res.surfaces.find((s) => s.id === "sp-shed:wall:3")!;
      const roof = res.surfaces.find((s) => s.category === "roof")!;

      // Trapezoidal east & west walls: 4 m * (2.8 + 4.0) / 2 = 13.6 m²
      expect(eastWall.grossAreaM2).toBeCloseTo(13.6, 4);
      expect(westWall.grossAreaM2).toBeCloseTo(13.6, 4);

      // Sloped roof: tilt = atan(0.3) ≈ 16.699°, facing South (azimuth 180°), area = 6 * hypot(4, 1.2) ≈ 25.0567 m²
      const expectedTilt = (Math.atan(0.3) * 180) / Math.PI;
      expect(roof.tiltDeg).toBeGreaterThan(0);
      expect(roof.tiltDeg).toBeCloseTo(expectedTilt, 2);
      expect(roof.azimuthDeg).toBeCloseTo(180, 2);
      expect(roof.grossAreaM2).toBeCloseTo(6 * Math.hypot(4, 1.2), 4);
      expect(roof.normal[2]).toBeGreaterThan(0);
    });

    it("builds watertight gable walls and faceted pitched roof from Wall.bodyProfile without a ceiling record", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const p0: Vec2 = { x: 0, y: 0 };
      const p1: Vec2 = { x: 6000, y: 0 };
      const p2: Vec2 = { x: 6000, y: 4000 };
      const p3: Vec2 = { x: 0, y: 4000 };

      // Gable peak along x = 3000 at z = 4000, eaves at z = 2800 along x = 0 and x = 6000.
      const wS = makeWall("w-s", l1.id, l1.name, p0, p1, {
        height: 4000,
        bodyProfile: [
          { atMm: 0, baseMm: 0, topMm: 2800 },
          { atMm: 3000, baseMm: 0, topMm: 4000 },
          { atMm: 6000, baseMm: 0, topMm: 2800 },
        ],
      });
      const wE = makeWall("w-e", l1.id, l1.name, p1, p2, { height: 2800 });
      const wN = makeWall("w-n", l1.id, l1.name, p2, p3, {
        height: 4000,
        bodyProfile: [
          { atMm: 0, baseMm: 0, topMm: 2800 },
          { atMm: 3000, baseMm: 0, topMm: 4000 },
          { atMm: 6000, baseMm: 0, topMm: 2800 },
        ],
      });
      const wW = makeWall("w-w", l1.id, l1.name, p3, p0, { height: 2800 });

      const sp = makeBoundedRectSpace("sp-gable", "103", "Loft", l1.id, [wS, wE, wN, wW], [p0, p1, p2, p3]);
      const model = makeModel([l1, wS, wE, wN, wW, sp]);
      const res = extractSpaceAnalyticalBoundaries(model, sp.id)!;

      expect(res.watertight).toBe(true);
      expect(res.closureFluxM2).toBeLessThan(1e-4);
      // Gable south wall is a 5-vertex pentagon: 6*2.8 + 0.5*6*1.2 = 20.4 m²
      const south = res.surfaces.find((s) => s.id === "sp-gable:wall:0")!;
      expect(south.verticesMm).toHaveLength(5);
      expect(south.grossAreaM2).toBeCloseTo(20.4, 4);
      // Volume = 20.4 m² * 4 m = 81.6 m³
      expect(res.volumeM3).toBeCloseTo(81.6, 4);
      const roofFacets = res.surfaces.filter((s) => s.category === "roof");
      expect(roofFacets.length).toBeGreaterThanOrEqual(2);
      expect(roofFacets.every((f) => f.tiltDeg > 0 && f.normal[2] > 0)).toBe(true);
    });
  });

  describe("4. Non-convex L-shaped space & reflex vertex detection", () => {
    const lShapeCcw: readonly Vec2[] = [
      { x: 0, y: 0 },
      { x: 6000, y: 0 },
      { x: 6000, y: 3000 },
      { x: 3000, y: 3000 },
      { x: 3000, y: 6000 },
      { x: 0, y: 6000 },
    ];
    const lShapeCw: readonly Vec2[] = [...lShapeCcw].reverse();

    it("detects exact reflex vertex (3000, 3000) with interiorAngleDeg === 270 on both CCW and CW outlines", () => {
      expect(isOutlineConvex(lShapeCcw)).toBe(false);
      expect(isOutlineConvex(lShapeCw)).toBe(false);

      const reflexCcw = detectOutlineReflexVertices(lShapeCcw);
      const reflexCw = detectOutlineReflexVertices(lShapeCw);

      expect(reflexCcw).toHaveLength(1);
      expect(reflexCcw[0]).toEqual({ index: 3, point: { x: 3000, y: 3000 }, interiorAngleDeg: 270 });

      expect(reflexCw).toHaveLength(1);
      expect(reflexCw[0]?.point).toEqual({ x: 3000, y: 3000 });
      expect(reflexCw[0]?.interiorAngleDeg).toBe(270);
    });

    it("extracts a watertight 3D boundary for an L-shaped space and reports isConvex === false", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const sp = makeOutlineSpace("sp-lshape", "104", "L-Lounge", l1.id, lShapeCw, { ceilingHeightMm: 3000 });
      const res = extractSpaceAnalyticalBoundaries(makeModel([l1, sp]), sp.id)!;

      expect(res.isConvex).toBe(false);
      expect(res.reflexVertices).toHaveLength(1);
      expect(res.reflexVertices[0]?.point).toEqual({ x: 3000, y: 3000 });
      expect(res.reflexVertices[0]?.interiorAngleDeg).toBe(270);
      expect(res.watertight).toBe(true);
      expect(res.closureFluxM2).toBeLessThan(1e-4);
      // Floor area = 6*6 - 3*3 = 27 m², volume = 27 * 3 = 81 m³
      expect(res.floorAreaM2).toBeCloseTo(27, 6);
      expect(res.volumeM3).toBeCloseTo(81, 6);
    });
  });

  describe("5. Drawn-outline space (bounds.kind === 'outline')", () => {
    it("produces watertight 3D surfaces and detects adjacent drawn-outline spaces without walls", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const sp1 = makeOutlineSpace(
        "sp-out-1",
        "101",
        "Zone A",
        l1.id,
        [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
          { x: 5000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        { ceilingHeightMm: 3000 },
      );
      const sp2 = makeOutlineSpace(
        "sp-out-2",
        "102",
        "Zone B",
        l1.id,
        [
          { x: 5000, y: 0 },
          { x: 10000, y: 0 },
          { x: 10000, y: 4000 },
          { x: 5000, y: 4000 },
        ],
        { ceilingHeightMm: 3000 },
      );

      const model = makeModel([l1, sp1, sp2]);
      const r1 = extractSpaceAnalyticalBoundaries(model, sp1.id)!;
      const r2 = extractSpaceAnalyticalBoundaries(model, sp2.id)!;

      expect(r1.watertight).toBe(true);
      expect(r1.closureFluxM2).toBeLessThan(1e-4);
      expect(r1.surfaces).toHaveLength(6);
      expect(r1.volumeM3).toBeCloseTo(60, 6);

      // East wall of sp1 touches West wall of sp2 -> interior_wall adjacent to sp2
      const sharedWall1 = r1.surfaces.find((s) => s.normal[0] === 1)!;
      expect(sharedWall1.category).toBe("interior_wall");
      expect(sharedWall1.adjacency).toEqual({ kind: "surface", adjacentSpaceId: sp2.id });

      const sharedWall2 = r2.surfaces.find((s) => s.normal[0] === -1)!;
      expect(sharedWall2.category).toBe("interior_wall");
      expect(sharedWall2.adjacency).toEqual({ kind: "surface", adjacentSpaceId: sp1.id });
    });

    it("returns null for unplaced spaces (bounds.kind === 'none')", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const planned: Space = {
        id: asElementId("sp-none"),
        kind: "space",
        version: 1,
        authoredRev: {},
        number: "999",
        name: "Planned",
        levelId: l1.id,
        origin: { kind: "typed" },
        bounds: { kind: "none" },
      };
      expect(extractSpaceAnalyticalBoundaries(makeModel([l1, planned]), planned.id)).toBeNull();
    });
  });

  describe("6. Legacy text thermal values + out-of-bounds & overlapping sub-surface flags", () => {
    it("parses numeric, IP/SI legacy text, unparseable text, and missing thermal values via @permitzip/bim-units", () => {
      // Typed numbers
      expect(parseThermalTextValue(1.6, "u_value")).toEqual({
        kind: "u_value",
        source: "numeric",
        parsedNumericSi: 1.6,
        needsUpgrade: false,
      });
      expect(parseThermalTextValue(0.38, "shgc")).toEqual({
        kind: "shgc",
        source: "numeric",
        parsedNumericSi: 0.38,
        needsUpgrade: false,
      });

      // Legacy IP U-values ("U-0.28" and "0.28 Btu/hr-ft2-F")
      const expectedU028 = convert(0.28, "Btu/h.ft2.degF", "W/m2.K");
      const pU1 = parseThermalTextValue("U-0.28", "u_value");
      expect(pU1.source).toBe("legacy_text");
      expect(pU1.needsUpgrade).toBe(true);
      expect(pU1.originalText).toBe("U-0.28");
      expect(pU1.parsedNumericSi).toBeCloseTo(expectedU028, 3);

      const pU2 = parseThermalTextValue("0.28 Btu/hr-ft2-F", "u_value");
      expect(pU2.source).toBe("legacy_text");
      expect(pU2.needsUpgrade).toBe(true);
      expect(pU2.parsedNumericSi).toBeCloseTo(expectedU028, 3);

      // Legacy SI U-value ("1.6 W/m2K")
      const pUSi = parseThermalTextValue("1.6 W/m2K", "u_value");
      expect(pUSi.source).toBe("legacy_text");
      expect(pUSi.needsUpgrade).toBe(true);
      expect(pUSi.parsedNumericSi).toBeCloseTo(1.6, 4);

      // Legacy IP R-value ("R-20")
      const expectedR20 = convert(20, "h.ft2.degF/Btu", "m2.K/W");
      const pR = parseThermalTextValue("R-20", "r_value");
      expect(pR.source).toBe("legacy_text");
      expect(pR.needsUpgrade).toBe(true);
      expect(pR.parsedNumericSi).toBeCloseTo(expectedR20, 3);

      // Legacy text SHGC ("0.38")
      const pShgc = parseThermalTextValue("0.38", "shgc");
      expect(pShgc.source).toBe("legacy_text");
      expect(pShgc.needsUpgrade).toBe(true);
      expect(pShgc.parsedNumericSi).toBeCloseTo(0.38, 4);

      // Unparseable text ("TBD")
      const pBad = parseThermalTextValue("TBD", "u_value");
      expect(pBad).toEqual({
        kind: "u_value",
        source: "unparseable_text",
        originalText: "TBD",
        needsUpgrade: true,
      });

      // Missing
      expect(parseThermalTextValue(undefined, "u_value")).toEqual({
        kind: "u_value",
        source: "missing",
        needsUpgrade: false,
      });
    });

    it("flags legacy text glazing U-values, out-of-bounds openings, and overlapping sibling openings", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const p0: Vec2 = { x: 0, y: 0 };
      const p1: Vec2 = { x: 6000, y: 0 };
      const p2: Vec2 = { x: 6000, y: 4000 };
      const p3: Vec2 = { x: 0, y: 4000 };

      const wS = makeWall("w-s", l1.id, l1.name, p0, p1, { height: 3000 });
      const wE = makeWall("w-e", l1.id, l1.name, p1, p2, { height: 3000 });
      const wN = makeWall("w-n", l1.id, l1.name, p2, p3, { height: 3000 });
      const wW = makeWall("w-w", l1.id, l1.name, p3, p0, { height: 3000 });

      // Two overlapping windows on South wall + legacy text thermal strings
      const winA = makeOpening("win-a", wS, "window", 2000, 1600, 1200, {
        sillMm: 900,
        values: { "architecture.thermal_transmittance": "U-0.28", "architecture.shgc": "0.38" },
      });
      const winB = makeOpening("win-b", wS, "window", 2600, 1600, 1200, {
        sillMm: 900,
        values: { "architecture.thermal_transmittance": "1.6 W/m2K" },
      });
      // Out-of-bounds horizontally (offset 5800 + width/2 = 6400 > 6000) & unparseable U-value "TBD"
      const winOobHoriz = makeOpening("win-oob-h", wS, "window", 5800, 1200, 1000, {
        sillMm: 900,
        values: { "architecture.thermal_transmittance": "TBD" },
      });
      // Out-of-bounds vertically on East wall (sill 2000 + height 1500 = 3500 > wall height 3000)
      const winOobVert = makeOpening("win-oob-v", wE, "window", 2000, 1200, 1500, {
        placementOffsetMm: 2000,
      });

      const sp = makeBoundedRectSpace("sp-err", "105", "Test", l1.id, [wS, wE, wN, wW], [p0, p1, p2, p3], {
        ceilingHeightMm: 3000,
      });

      const model = makeModel([l1, wS, wE, wN, wW, winA, winB, winOobHoriz, winOobVert, sp]);
      const res = extractSpaceAnalyticalBoundaries(model, sp.id)!;

      const south = res.surfaces.find((s) => s.sourceElementId === wS.id)!;
      const east = res.surfaces.find((s) => s.sourceElementId === wE.id)!;

      const subA = south.subSurfaces.find((s) => s.elementId === winA.id)!;
      const subB = south.subSurfaces.find((s) => s.elementId === winB.id)!;
      const subOobH = south.subSurfaces.find((s) => s.elementId === winOobHoriz.id)!;
      const subOobV = east.subSurfaces.find((s) => s.elementId === winOobVert.id)!;

      expect(subA.withinHostBounds).toBe(true);
      expect(subA.overlapsSiblingIds).toEqual([winB.id]);
      expect(subA.uValue.source).toBe("legacy_text");
      expect(subA.uValue.needsUpgrade).toBe(true);
      expect(subA.uValue.parsedNumericSi).toBeCloseTo(convert(0.28, "Btu/h.ft2.degF", "W/m2.K"), 3);
      expect(subA.shgc.source).toBe("legacy_text");
      expect(subA.shgc.parsedNumericSi).toBeCloseTo(0.38, 4);

      expect(subB.withinHostBounds).toBe(true);
      expect(subB.overlapsSiblingIds).toEqual([winA.id]);
      expect(subB.uValue.source).toBe("legacy_text");
      expect(subB.uValue.parsedNumericSi).toBeCloseTo(1.6, 4);

      expect(subOobH.withinHostBounds).toBe(false);
      expect(subOobH.uValue.source).toBe("unparseable_text");
      expect(subOobH.uValue.originalText).toBe("TBD");
      expect(subOobH.uValue.needsUpgrade).toBe(true);

      expect(subOobV.withinHostBounds).toBe(false);
      expect(subOobV.sillMm).toBe(2000);
    });
  });

  describe("7. Exterior shading surfaces (roof/slab overhangs)", () => {
    it("extracts overhanging roof slab eaves around the exterior wall perimeter", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const lRoof = makeLevel("L-ROOF", "Roof", 3200, false);
      const roomRect: Vec2[] = [
        { x: 0, y: 0 },
        { x: 6000, y: 0 },
        { x: 6000, y: 4000 },
        { x: 0, y: 4000 },
      ];
      const sp = makeOutlineSpace("sp-1", "101", "Room", l1.id, roomRect);
      // 600 mm overhang on all four sides: [-600, 6600] x [-600, 4600]
      const roofSlab: Slab = {
        id: asElementId("roof-slab"),
        kind: "slab",
        version: 1,
        authoredRev: {},
        partition: { level: "Roof", zone: "Z1", discipline: "architecture" },
        outline: [
          { x: -600, y: -600 },
          { x: 6600, y: -600 },
          { x: 6600, y: 4600 },
          { x: -600, y: 4600 },
        ],
        thickness: 200,
      };
      // Ground slab flush with room should NOT emit shading
      const groundSlab: Slab = {
        id: asElementId("floor-slab"),
        kind: "slab",
        version: 1,
        authoredRev: {},
        partition: { level: "Level 1", zone: "Z1", discipline: "architecture" },
        outline: roomRect,
        thickness: 200,
      };

      const model = makeModel([l1, lRoof, sp, roofSlab, groundSlab]);
      const shading = extractExteriorShadingSurfaces(model);

      expect(shading).toHaveLength(4);
      expect(shading.every((s) => s.category === "shading" && s.sourceElementId === roofSlab.id)).toBe(true);
      // Total overhang area = 7.2 * 5.2 - 6 * 4 = 37.44 - 24 = 13.44 m²
      const totalShadingM2 = shading.reduce((sum, s) => sum + s.grossAreaM2, 0);
      expect(totalShadingM2).toBeCloseTo(13.44, 4);
    });
  });

  describe("8. Determinism & WeakMap cache identity", () => {
    it("returns the exact same cached reference for identical model.elements and deterministic equal output for a cloned record", () => {
      const l1 = makeLevel("L1", "Level 1", 0);
      const spB = makeOutlineSpace(
        "sp-b",
        "102",
        "B",
        l1.id,
        [
          { x: 5000, y: 0 },
          { x: 9000, y: 0 },
          { x: 9000, y: 4000 },
          { x: 5000, y: 4000 },
        ],
        { ceilingHeightMm: 3000 },
      );
      const spA = makeOutlineSpace(
        "sp-a",
        "101",
        "A",
        l1.id,
        [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
          { x: 5000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        { ceilingHeightMm: 3000 },
      );

      // Intentionally insert spB before spA to verify deterministic ID sorting.
      const model1 = makeModel([l1, spB, spA]);
      const model2 = makeModel([l1, spA, spB]);

      const first = extractModelAnalyticalBoundaries(model1);
      const second = extractModelAnalyticalBoundaries(model1);
      expect(second).toBe(first);
      expect(first.spaces.map((s) => s.spaceId)).toEqual([spA.id, spB.id]);

      const cloned = extractModelAnalyticalBoundaries(model2);
      expect(cloned).not.toBe(first);
      expect(cloned.spaces).toEqual(first.spaces);
      expect(cloned.totals).toEqual(first.totals);
      expect(cloned.shadingSurfaces).toEqual(first.shadingSurfaces);
    });
  });

  describe("9. An opening on a wall that bounds two rooms", () => {
    // One 8 m south wall bounds rooms A (x 0..4 m) and B (x 4..8 m), like a room split by a line.
    function twoRooms(offset: number, width: number) {
      const l1 = makeLevel("L1", "Level 1", 0);
      const wS = makeWall("w-s", l1.id, l1.name, { x: 0, y: 0 }, { x: 8000, y: 0 });
      const wE = makeWall("w-e", l1.id, l1.name, { x: 8000, y: 0 }, { x: 8000, y: 4000 });
      const wN = makeWall("w-n", l1.id, l1.name, { x: 8000, y: 4000 }, { x: 0, y: 4000 });
      const wW = makeWall("w-w", l1.id, l1.name, { x: 0, y: 4000 }, { x: 0, y: 0 });
      const wMid = makeWall("w-mid", l1.id, l1.name, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { thickness: 100 });
      const win = makeOpening("win", wS, "window", offset, width, 1500, { sillMm: 900 });
      const a = makeBoundedRectSpace("sp-a", "101A", "A", l1.id, [wS, wMid, wN, wW],
        [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }], { ceilingHeightMm: 3000 });
      const b = makeBoundedRectSpace("sp-b", "101B", "B", l1.id, [wS, wE, wN, wMid],
        [{ x: 4000, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 4000 }, { x: 4000, y: 4000 }], { ceilingHeightMm: 3000 });
      const model = makeModel([l1, wS, wE, wN, wW, wMid, win, a, b], `two-rooms-${offset}-${width}`);
      const south = (spaceId: ElementId) => extractSpaceAnalyticalBoundaries(model, spaceId)!.surfaces.find((s) => s.sourceElementId === wS.id)!;
      return { win, a: south(a.id), b: south(b.id) };
    }

    it.each([
      // Centred on the room line (the Showcase's 219A / 219B window): half in each room.
      { offset: 4000, width: 3000, inA: 1500, inB: 1500 },
      // Centred in A, reaching 0.5 m into B.
      { offset: 3500, width: 2000, inA: 1500, inB: 500 },
      // Centred in B, reaching 0.25 m into A.
      { offset: 4250, width: 1000, inA: 250, inB: 750 },
      // Wholly in A: one sub-surface, not split.
      { offset: 2000, width: 1000, inA: 1000, inB: 0 },
    ])("gives each room's face only the part on it: %j", ({ offset, width, inA, inB }) => {
      const { win, a, b } = twoRooms(offset, width);
      let total = 0;
      for (const [face, part] of [[a, inA], [b, inB]] as const) {
        const subs = face.subSurfaces.filter((s) => s.elementId === win.id);
        if (part === 0) {
          expect(subs).toHaveLength(0);
          continue;
        }
        expect(subs).toHaveLength(1);
        const sub = subs[0]!;
        expect(sub.widthMm).toBeCloseTo(part, 6);
        expect(sub.grossAreaM2).toBeCloseTo((part * 1500) / 1e6, 9);
        expect(sub.openingWidthMm).toBe(part === width ? undefined : width);
        expect(sub.withinHostBounds).toBe(true);
        expect(face.netAreaM2).toBeCloseTo(face.grossAreaM2 - sub.grossAreaM2, 9);
        // Every vertex lies on the host face: inside its x range and below the 3 m ceiling.
        const xs = face.verticesMm.map((v) => v[0]);
        for (const v of sub.verticesMm) {
          expect(v[0]).toBeGreaterThanOrEqual(Math.min(...xs) - 1e-6);
          expect(v[0]).toBeLessThanOrEqual(Math.max(...xs) + 1e-6);
          expect(v[1]).toBeCloseTo(0, 6);
          expect(v[2]).toBeGreaterThanOrEqual(900 - 1e-6);
          expect(v[2]).toBeLessThanOrEqual(2400 + 1e-6);
        }
        total += sub.grossAreaM2;
      }
      // The opening is counted once across both rooms.
      expect(total).toBeCloseTo((width * 1500) / 1e6, 9);
    });

    it("still flags an opening that runs past the wall's own end instead of cutting it", () => {
      const { win, b } = twoRooms(7800, 1000);
      const sub = b.subSurfaces.find((s) => s.elementId === win.id)!;
      expect(sub.widthMm).toBe(1000);
      expect(sub.openingWidthMm).toBeUndefined();
      expect(sub.withinHostBounds).toBe(false);
    });
  });
});
