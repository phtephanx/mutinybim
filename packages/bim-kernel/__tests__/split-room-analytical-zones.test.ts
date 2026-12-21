// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A room split into sub-rooms keeps the parent (split_space, A13b), but the
 * energy model, design-day loads and envelope totals add up the sub-rooms
 * only (`nestedRows` "children_only"): the model-wide analytical boundaries
 * list 101A and 101B, never Office 101 beside them, so its volume, floor and
 * walls are counted once. A room on its own is still listed, and the parent
 * can still be read on its own.
 */
import { asElementId } from "../src";
import { bindModelPacks, PackSet, unbindModelPacks } from "../src/packs";
import { extractModelAnalyticalBoundaries, extractSpaceAnalyticalBoundaries } from "../src/spaces/analytical-boundaries";
import { leafSpaces, leafSpaceIdsUnder } from "../src/spaces/nesting";
import { box, modelWith } from "./a13b-fixtures";
import { Log } from "./a13a-fixtures";
import { LINE } from "./a13b-split-fixtures";

const ID = "split-room-analytical-zones";

beforeAll(() => bindModelPacks(ID, PackSet.create([])));
afterAll(() => unbindModelPacks(ID));

/** Office 101 (5.8 × 3.8 m inside its walls) and, beside it, Store 102 (3.8 × 3.8 m), on Level 1. */
function twoRooms(): Log {
  const m = new Log(modelWith([...box("W", 0, 0, 6000, 4000), ...box("S", 6000, 0, 10000, 4000)], ID));
  m.ok({ type: "place_space_in_walls", spaceId: "s-101", levelId: "L1", seed: { x: 2500, y: 2000 }, number: "101", name: "Office" });
  m.ok({ type: "place_space_in_walls", spaceId: "s-102", levelId: "L1", seed: { x: 8000, y: 2000 }, number: "102", name: "Store" });
  return m;
}

describe("a split room is represented by its sub-rooms in the analytical boundaries", () => {
  it("control: before the split both rooms are listed once", () => {
    const m = twoRooms();
    const all = extractModelAnalyticalBoundaries(m.head);
    expect(all.spaces.map((s) => s.spaceId)).toEqual(["s-101", "s-102"]);
    expect(all.totals.spaceCount).toBe(2);
    expect(leafSpaces(m.head.elements).map((s) => s.id)).toEqual(["s-101", "s-102"]);
    expect(leafSpaceIdsUnder(m.head.elements, asElementId("s-101"))).toEqual(["s-101"]);
  });

  it("after the split lists 101A and 101B, not Office 101, and counts its volume and area once", () => {
    const m = twoRooms();
    const before = extractModelAnalyticalBoundaries(m.head);
    m.ok({ type: "split_space", spaceId: "s-101", line: LINE });
    const after = extractModelAnalyticalBoundaries(m.head);

    expect(after.spaces.map((s) => s.spaceId)).toEqual(["s-101-A", "s-101-B", "s-102"]);
    expect(after.bySpaceId.has(asElementId("s-101"))).toBe(false);
    expect(after.totals.spaceCount).toBe(3);
    // The sub-rooms together hold exactly the room they came from.
    expect(after.totals.floorAreaM2).toBeCloseTo(before.totals.floorAreaM2, 6);
    expect(after.totals.volumeM3).toBeCloseTo(before.totals.volumeM3, 6);
    expect(after.totals.exteriorWallGrossAreaM2).toBeCloseTo(before.totals.exteriorWallGrossAreaM2, 6);

    // Nothing points at the parent: every neighbour faces a sub-room.
    const adjacent = after.spaces.flatMap((s) => s.surfaces.map((f) => (f.adjacency.kind === "surface" ? f.adjacency.adjacentSpaceId : undefined)));
    expect(adjacent).not.toContain("s-101");

    expect(leafSpaces(m.head.elements).map((s) => s.id)).toEqual(["s-101-A", "s-101-B", "s-102"]);
    expect(leafSpaceIdsUnder(m.head.elements, asElementId("s-101"))).toEqual(["s-101-A", "s-101-B"]);
    expect(leafSpaceIdsUnder(m.head.elements, asElementId("s-101-B"))).toEqual(["s-101-B"]);
    expect(leafSpaceIdsUnder(m.head.elements, asElementId("missing"))).toEqual([]);
  });

  it("still reads the parent room on its own, whole, after the model-wide read", () => {
    const m = twoRooms();
    m.ok({ type: "split_space", spaceId: "s-101", line: LINE });
    const all = extractModelAnalyticalBoundaries(m.head);
    const parent = extractSpaceAnalyticalBoundaries(m.head, asElementId("s-101"));
    expect(parent?.spaceId).toBe("s-101");
    const kids = all.spaces.filter((s) => s.spaceId.startsWith("s-101-"));
    expect(parent!.floorAreaM2).toBeCloseTo(kids.reduce((a, s) => a + s.floorAreaM2, 0), 6);
  });

  it("a sub-room split again is represented by its own sub-rooms", () => {
    const m = twoRooms();
    m.ok({ type: "split_space", spaceId: "s-101", line: LINE });
    m.ok({ type: "split_space", spaceId: "s-101-A", line: { start: { x: -200, y: 2000 }, end: { x: 3000, y: 2000 } } });
    const ids = extractModelAnalyticalBoundaries(m.head).spaces.map((s) => s.spaceId);
    expect(ids).toEqual(["s-101-A-A", "s-101-A-B", "s-101-B", "s-102"]);
    expect(leafSpaceIdsUnder(m.head.elements, asElementId("s-101"))).toEqual(["s-101-A-A", "s-101-A-B", "s-101-B"]);
  });
});
