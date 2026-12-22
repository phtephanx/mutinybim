/** @jest-environment node */
import { withPackSet } from "../src/packs";
import { lineJoinsOf, lineMeetingsOf, wallEndAttachmentContact } from "../src/joins/solve";
import { roomAt } from "../src/spaces/boundaries/room-at";
import { followBoundingEdits } from "../src/spaces/boundaries/follow";
import { asElementId, type BimElement, type Space } from "../src";
import { box, L1, modelWith, wall, BUILTINS } from "./a13b-fixtures";

const shell = box("outside", 0, 0, 6000, 4000);
const seed = { x: 1000, y: 2000 };
function below(id: string, x: number, base = -500, height = 500): BimElement {
  const start = { x, y: 0 }, end = { x, y: 4000 };
  return wall(id, start, end, { height, thickness: 300,
    placement: { kind: "line", start, end, levelId: L1, startOffsetMm: base, endOffsetMm: base, lateral: "center", vertical: "bottom" } });
}

describe("walls finishing at the level", () => {
  it("a wall under the room neither splits it on a fresh trace nor rewrites it on an edit", () => withPackSet(BUILTINS, () => {
    const found = roomAt(modelWith(shell).elements, L1, seed);
    if (!found.ok) throw Error("expected a room");
    const space: Space = { id: asElementId("office"), kind: "space", version: 1, authoredRev: {}, number: "101", name: "Office", levelId: L1,
      bounds: { kind: "bounded", levelId: L1, seed, boundary: found.boundary, outline: found.outline }, origin: { kind: "drawn" } };
    const model = modelWith([...shell, space]);
    const stem = below("stem", 3000);
    const edited = { ...model.elements, [stem.id]: stem };
    const touched = [stem.id];
    followBoundingEdits(model, edited, touched);
    expect(touched).toEqual(["stem"]);
    expect(edited[space.id]).toBe(space);
    expect(roomAt(edited, L1, seed)).toEqual(found);
    const through = roomAt(modelWith([...shell, below("through", 3000, -500, 2500)]).elements, L1, seed);
    if (!through.ok) throw Error("expected west room");
    expect(Math.max(...through.outline.map(p => p.x))).toBe(2850);
    expect(through.boundary.map(r => r.elementId)).toContain("through");
  }));

  it("a below-level wall cannot close a gap at the room level", () => withPackSet(BUILTINS, () => {
    const model = modelWith([...shell.filter(w => w.id !== "outside-e"), below("stem", 6000)]);
    expect(roomAt(model.elements, L1, seed).ok).toBe(false);
  }));

  it("meeting only in plan neither trims upper corners nor carries the lower wall on an edit", () => withPackSet(BUILTINS, () => {
    const lower = below("stem", 3000);
    const m = modelWith([...shell, lower, below("under-west", 0)]);
    if (lower.kind !== "wall") throw Error("expected a wall");
    expect(wallEndAttachmentContact(m.elements, lower, "start", { wallId: asElementId("outside-s"), part: "face" }))
      .toEqual({ met: false, why: "elevation" });
    expect(lineMeetingsOf(m.elements, "stem")?.atEnds).toEqual([]);
    expect(lineMeetingsOf(m.elements, "outside-s")?.onFace).toEqual([]);
    expect(lineJoinsOf(m.elements, "outside-w")).toEqual(lineJoinsOf(modelWith(shell).elements, "outside-w"));
  }));

  it("joins a sloping wall only where its height overlaps the other wall", () => withPackSet(BUILTINS, () => {
    // The top rises from -300 to +300. It is 200 below the floor at the west tee and 200 above at the east tee.
    const ramp = wall("ramp", { x: 0, y: 0 }, { x: 6000, y: 0 }, {
      height: 500, bodyProfile: [{ atMm: 0, baseMm: -800, topMm: -300 }, { atMm: 6000, baseMm: -200, topMm: 300 }],
    });
    const west = wall("west", { x: 1000, y: 0 }, { x: 1000, y: 4000 });
    const east = wall("east", { x: 5000, y: 0 }, { x: 5000, y: 4000 });
    const m = modelWith([ramp, west, east]);
    if (west.kind !== "wall") throw Error("expected a wall");
    expect(wallEndAttachmentContact(m.elements, west, "start", { wallId: ramp.id, part: "face" }))
      .toEqual({ met: false, why: "elevation" });
    expect(lineMeetingsOf(m.elements, "west")?.atEnds).toEqual([]);
    expect(lineMeetingsOf(m.elements, "ramp")?.onFace).toEqual([{ otherId: "east", otherEnd: "start" }]);
    expect(lineMeetingsOf(m.elements, "east")?.atEnds).toEqual([{ end: "start", otherId: "ramp", otherEnd: null }]);
  }));

  it("uses profiled elevations and retains joins between lower walls", () => withPackSet(BUILTINS, () => {
    const under = wall("lower", { x: 0, y: 0 }, { x: 6000, y: 0 }, {
      height: 500, bodyProfile: [{ atMm: 0, baseMm: -500, topMm: 0 }, { atMm: 6000, baseMm: -700, topMm: -200 }],
    });
    const m = modelWith([...shell, under, below("crossing", 3000)]);
    expect(lineMeetingsOf(m.elements, "crossing")?.atEnds)
      .toEqual([{ end: "start", otherId: "lower", otherEnd: null }]);
    expect(roomAt(m.elements, L1, seed)).toEqual(roomAt(modelWith(shell).elements, L1, seed));
  }));
});
