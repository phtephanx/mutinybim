/**
 * @jest-environment node
 *
 * Facade parts placed free (no host) that are bolted to the outside face of
 * an exterior wall: an eave bracket row under a cornice, an eyebrow pergola
 * whose ledger bears on the wall. Their centres stand past the slab's edge
 * by design. Re-hosting them on the wall face is no fix: it turns their
 * local +Y into the room and flips exterior trim inward.
 *
 * Fails before the fix: `outside-building` read every one of them as
 * equipment outside the modeled footprint (an error), though the wall holds
 * them up; a standing one was also `floating-equipment` with nothing under it.
 *
 * Still found: the same row 300 mm off the face (near the wall, not on it),
 * a row 60 mm off a wall turned off the grid (inside the wall's axis-aligned
 * box, clear of its face), a row past the wall's end, and a bench standing in
 * mid-air out in the parking lot.
 */
import { asElementId, withUpgradePolicy, type BimElement, type PartTypeDefinition } from "@permitzip/bim-kernel";
import type { LinkedModelIndex } from "../src";
import { config, engineFor, Model } from "./fixtures";

const meta = { version: 0, authoredRev: {} };
/** The building is turned this far off the grid, as surveyed buildings often are. */
const TURN_DEG = 0.4;
const WALL = 200;
const LENGTH = 20_000;
const DEPTH = 8000;
const HEIGHT = 3000;

const rad = (TURN_DEG * Math.PI) / 180;
/** Building frame (x along the south facade, y north into the building) to world. */
const world = (x: number, y: number) => ({ x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) });

type Box = readonly [readonly [number, number, number], readonly [number, number, number]];

function freeType(name: string, boxes: readonly Box[], mounting?: string): PartTypeDefinition {
  return {
    familyName: name, typeName: "Test", category: "generic",
    typeParams: mounting ? [{ name: "mounting", label: "Mounting", kind: "text" }] : [], typeValues: mounting ? { mounting } : {},
    instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: boxes.map(([center, size]) => ({ kind: "box" as const, center: [...center] as [number, number, number], size: [...size] as [number, number, number] })),
    symbol: [{ kind: "rect", center: [0, 0], size: [boxes[0]![1][0], boxes[0]![1][1]] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

/** Five brackets 150 mm wide, 300 mm out from the face, 250 mm tall, 900 mm apart: local +Y is out of the face, y = 0 on it. */
const BRACKET_ROW = freeType("Eave bracket row", [-1800, -900, 0, 900, 1800].map((x): Box => [[x, 150, 125], [150, 300, 250]]));

/** A 20 m x 8 m room turned 0.4 degrees: four walls on Level 1, its slab to their outside faces. */
function building(): Model {
  const m = new Model();
  const h = WALL / 2;
  const wall = (id: string, a: readonly [number, number], b: readonly [number, number]) =>
    withUpgradePolicy(() => true, () => m.ok({ type: "create_element", elementId: id, kind: "wall", levelId: "lvl-1", size: { thicknessMm: WALL, heightMm: HEIGHT }, placement: { kind: "line", start: world(...a), end: world(...b) } }));
  wall("south", [0, 0], [LENGTH, 0]);
  wall("east", [LENGTH, 0], [LENGTH, DEPTH]);
  wall("north", [LENGTH, DEPTH], [0, DEPTH]);
  wall("west", [0, DEPTH], [0, 0]);
  m.put({ ...meta, id: asElementId("slab-1"), kind: "slab", outline: [world(-h, -h), world(LENGTH + h, -h), world(LENGTH + h, DEPTH + h), world(-h, DEPTH + h)], thickness: 150, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" } } as BimElement);
  return m;
}

/** A free part on the south facade's outside: `along` the wall, `out` mm off its outside face, turned so its local +Y points outdoors. */
function onSouth(m: Model, id: string, type: PartTypeDefinition, along: number, out: number, offsetMm: number): void {
  withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: id, typeId: `type-${id}`, partType: type, levelId: "lvl-1", position: world(along, -WALL / 2 - out), rotationDeg: TURN_DEG + 180, offsetMm, mark: id.toUpperCase() }));
}

function findingsOf(m: Model, id: string, linked: LinkedModelIndex[] = []): string[] {
  return engineFor(m.head, linked)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.elementIds.includes(asElementId(id)))
    .map((f) => `${f.rule}: ${f.message}`);
}

const PLACEMENT = /^(outside-building|floating-equipment|buried-equipment)/;
const COORDINATION = /^(outside-building|floating-equipment|buried-equipment|clash-hard|clash-soft)/;

describe("outside-building: free facade parts bearing on a wall's outside face", () => {
  it("an eave bracket row touching a turned facade's outside face, past the slab's edge, is held up by the wall", () => {
    const m = building();
    onSouth(m, "eb-1", BRACKET_ROW, LENGTH / 2, 0, 2600);
    // Nor does it clash with the wall it bears on: touching the face is how it is held, as for a part mounted on the face.
    expect(findingsOf(m, "eb-1").filter((f) => COORDINATION.test(f))).toEqual([]);
  });

  it("within tolerance_in of the face (6 mm off) it still bears; 300 mm off it is outside the building", () => {
    const near = building();
    onSouth(near, "eb-2", BRACKET_ROW, LENGTH / 2, 6, 2600);
    expect(findingsOf(near, "eb-2").filter((f) => COORDINATION.test(f))).toEqual([]);
    const off = building();
    onSouth(off, "eb-3", BRACKET_ROW, LENGTH / 2, 300, 2600);
    expect(findingsOf(off, "eb-3").filter((f) => f.startsWith("outside-building"))).toEqual([expect.stringMatching(/^outside-building: EB-3 is outside the modeled footprint/)]);
  });

  it("25 mm off the face, past the 1/2 in. tolerance, it bears on nothing: outside the building, and too close to the wall", () => {
    const m = building();
    onSouth(m, "eb-7", BRACKET_ROW, LENGTH / 2, 25, 2600);
    expect(findingsOf(m, "eb-7").filter((f) => COORDINATION.test(f)).map((f) => f.split(":")[0]).sort()).toEqual(["clash-soft", "outside-building"]);
  });

  it("set 100 mm into the wall it still bears on it, and is a hard clash with it", () => {
    const m = building();
    onSouth(m, "eb-8", BRACKET_ROW, LENGTH / 2, -100, 2600);
    expect(findingsOf(m, "eb-8").filter((f) => COORDINATION.test(f)).map((f) => f.split(":")[0])).toEqual(["clash-hard"]);
  });

  it("60 mm off the turned facade, inside its axis-aligned box but clear of its face, it is outside the building", () => {
    // Near the wall's east end the 0.4 degree turn lifts the face 120 mm above its box's south edge.
    const m = building();
    onSouth(m, "eb-4", BRACKET_ROW, LENGTH - 2500, 60, 2600);
    expect(findingsOf(m, "eb-4").filter((f) => f.startsWith("outside-building"))).toHaveLength(1);
  });

  it("past the wall's end, or above its top, the face bears nothing", () => {
    const past = building();
    onSouth(past, "eb-5", BRACKET_ROW, -3000, 0, 2600);
    expect(findingsOf(past, "eb-5").filter((f) => f.startsWith("outside-building"))).toHaveLength(1);
    const above = building();
    onSouth(above, "eb-6", BRACKET_ROW, LENGTH / 2, 0, HEIGHT + 300);
    expect(findingsOf(above, "eb-6").filter((f) => f.startsWith("outside-building"))).toHaveLength(1);
  });

  it("a standing eyebrow pergola whose ledger bears on the wall is neither outside nor floating; 300 mm off, it is both", () => {
    // A 100 mm ledger on the face and 1.2 m rafters projecting outward, declared floor-mounted.
    const pergola = freeType("Eyebrow pergola", [[[0, 50, 100], [3000, 100, 200]], [[0, 700, 150], [3000, 1200, 100]]], "floor");
    const m = building();
    onSouth(m, "pg-1", pergola, 6000, 0, 2300);
    expect(findingsOf(m, "pg-1").filter((f) => PLACEMENT.test(f))).toEqual([]);
    const off = building();
    onSouth(off, "pg-2", pergola, 6000, 300, 2300);
    const found = findingsOf(off, "pg-2").filter((f) => PLACEMENT.test(f)).map((f) => f.split(":")[0]).sort();
    expect(found).toEqual(["floating-equipment", "outside-building"]);
  });

  it("a linked architect's facade, turned with the building, bears the row as our own wall does", () => {
    // The architect's model has the walls and floor; ours has only the bracket row. The wall is its plan hull, not its box.
    const h = WALL / 2;
    const flat = (pts: ReadonlyArray<{ x: number; y: number }>) => pts.flatMap((q) => [q.x, q.y]);
    const boxOf = (pts: ReadonlyArray<{ x: number; y: number }>, z0: number, z1: number) =>
      [Math.min(...pts.map((q) => q.x)), Math.min(...pts.map((q) => q.y)), z0, Math.max(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.y)), z1] as const;
    const wallHull = [world(0, -h), world(LENGTH, -h), world(LENGTH, h), world(0, h)];
    const slabHull = [world(-h, -h), world(LENGTH + h, -h), world(LENGTH + h, DEPTH + h), world(-h, DEPTH + h)];
    const linked: LinkedModelIndex = {
      modelId: "linked-facade", label: "Architecture", discipline: "architecture", storeys: [{ name: "Level 1", elevationMm: 0 }],
      elements: [
        { globalId: "slab-a", name: "Floor", ifcClass: "IFCSLAB", kind: "slab", storey: "Level 1", box: boxOf(slabHull, -150, 0), hull: flat(slabHull) },
        { globalId: "wall-s", name: "South facade", ifcClass: "IFCWALL", kind: "wall", storey: "Level 1", box: boxOf(wallHull, 0, HEIGHT), hull: flat(wallHull) },
      ],
    };
    const on = new Model();
    onSouth(on, "eb-9", BRACKET_ROW, LENGTH / 2, 0, 2600);
    expect(findingsOf(on, "eb-9", [linked]).filter((f) => PLACEMENT.test(f))).toEqual([]);
    const off = new Model();
    onSouth(off, "eb-10", BRACKET_ROW, LENGTH - 2500, 60, 2600);
    expect(findingsOf(off, "eb-10", [linked]).filter((f) => f.startsWith("outside-building"))).toHaveLength(1);
  });

  it("a bench standing in mid-air out in the parking lot is still outside the building", () => {
    const m = building();
    const bench = freeType("Bench", [[[0, 0, 225], [1200, 400, 450]]]);
    withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: "bn-1", typeId: "bench", partType: bench, levelId: "lvl-1", position: world(5000, -6000), offsetMm: 1000, mark: "BN-1" }));
    expect(findingsOf(m, "bn-1").filter((f) => f.startsWith("outside-building"))).toEqual([expect.stringMatching(/BN-1 is outside the modeled footprint/)]);
  });
});
