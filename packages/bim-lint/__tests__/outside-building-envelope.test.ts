/**
 * @jest-environment node
 *
 * `outside-building` with traced rooms but no slab or roof: a corridor nobody
 * has traced as a room. Before: every device in it was "outside every room on
 * its level", an error, though walls close around it and a modeled room shares
 * a wall with it. A missing room polygon is not proof that a device is outside.
 *
 * Now, with only rooms and spaces to go on, the walls on the device's level say
 * which of three things it is:
 *   - inside: closed walls enclose it and share a wall with a modeled room (quiet);
 *   - unconfirmed: it is inside the extent of the modeled rooms but the walls
 *     leave a gap around it, or enclose it away from every modeled room (a warning);
 *   - outside: no walls enclose it and it is past the modeled rooms (the same error).
 * Slab and roof footprints are unchanged: with one near, the old rule applies.
 */
import { asElementId, withUpgradePolicy, type BimElement } from "@permitzip/bim-kernel";
import { config, engineFor, FT, Model } from "./fixtures";

const meta = { version: 0, authoredRev: {} };
const WALL = 200;
const HEIGHT = 3000;

const room = (id: string, x0: number, y0: number, x1: number, y1: number, level = "Level 1"): BimElement =>
  ({ ...meta, id: asElementId(id), kind: "room", number: id, name: id, outline: [{ x: x0 * FT, y: y0 * FT }, { x: x1 * FT, y: y0 * FT }, { x: x1 * FT, y: y1 * FT }, { x: x0 * FT, y: y1 * FT }], areaSqM: 1, partition: { level, zone: "Z1", discipline: "architecture" } }) as BimElement;

type Pt = readonly [number, number];
function wall(m: Model, id: string, a: Pt, b: Pt, levelId = "lvl-1"): void {
  withUpgradePolicy(() => true, () => m.ok({ type: "create_element", elementId: id, kind: "wall", levelId, size: { thicknessMm: WALL, heightMm: HEIGHT }, placement: { kind: "line", start: { x: a[0] * FT, y: a[1] * FT }, end: { x: b[0] * FT, y: b[1] * FT } } }));
}

/** A 40 x 20 ft building on Level 1: walls round it and one across at x = 20; an office traced west of the partition, the corridor east of it untraced. */
function clinic(opts: { gapInNorth?: boolean; walls?: boolean } = {}): Model {
  const m = new Model();
  m.put(room("office", 0.5, 0.5, 19.5, 19.5));
  if (opts.walls === false) return m;
  wall(m, "south", [0, 0], [40, 0]);
  wall(m, "east", [40, 0], [40, 20]);
  if (opts.gapInNorth) {
    wall(m, "north-e", [40, 20], [34, 20]);
    wall(m, "north-w", [26, 20], [0, 20]);
  } else {
    wall(m, "north", [40, 20], [0, 20]);
  }
  wall(m, "west", [0, 20], [0, 0]);
  wall(m, "part", [20, 0], [20, 20]);
  return m;
}

function findings(m: Model, ids: string[] = ["unit"]) {
  return engineFor(m.head, [])
    .check({ config: config({ ruleset: "issue" }), onlyRules: ["outside-building"] })
    .filter((f) => ids.some((id) => f.elementIds.includes(asElementId(id))))
    .map((f) => ({ severity: f.severity, message: f.message }));
}

const at = (m: Model, x: number, y: number, levelId = "lvl-1"): void => {
  m.placeRtu("unit", { x: x * FT, y: y * FT }, 0, levelId);
};

describe("outside-building with rooms only: the walls tell inside from outside", () => {
  it("a device inside a traced room is fine (unchanged)", () => {
    const m = clinic();
    at(m, 10, 10);
    expect(findings(m)).toEqual([]);
  });

  it("a device in a corridor with no room polygon, closed in by walls that share a wall with a modeled room, is inside", () => {
    const m = clinic();
    at(m, 30, 10);
    expect(findings(m)).toEqual([]);
  });

  it("a device past the exterior wall, with no walls around it, is still outside (the error)", () => {
    const m = clinic();
    at(m, 60, 10);
    const f = findings(m);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "error" });
    expect(f[0]?.message).toMatch(/is outside every room on its level/);
  });

  it("a device west of the building is still outside", () => {
    const m = clinic();
    at(m, -25, 10);
    expect(findings(m)).toMatchObject([{ severity: "error" }]);
  });

  it("with no walls modeled at all, nothing says it is inside: the same error as before", () => {
    const m = clinic({ walls: false });
    at(m, 30, 10);
    expect(findings(m)).toMatchObject([{ severity: "error" }]);
  });

  it("an exterior wall with a gap leaves the corridor unconfirmed: a warning that names the gap, not an error and not a pass", () => {
    const m = clinic({ gapInNorth: true });
    at(m, 30, 10);
    const f = findings(m);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "warning" });
    expect(f[0]?.message).toMatch(/can't be confirmed|cannot be confirmed/i);
    expect(f[0]?.message).toMatch(/gap/i);
  });

  it("a closed wall ring away from every modeled room, inside their extent, is unconfirmed, not inside", () => {
    // The office is traced; a walled box 6 ft square sits in the corridor, touching no modeled room.
    const m = new Model();
    m.put(room("office", 0.5, 0.5, 19.5, 19.5), room("annex", 60.5, 0.5, 79.5, 19.5));
    wall(m, "b-s", [24, 2], [40, 2]);
    wall(m, "b-e", [40, 2], [40, 18]);
    wall(m, "b-n", [40, 18], [24, 18]);
    wall(m, "b-w", [24, 18], [24, 2]);
    at(m, 32, 10);
    expect(findings(m)).toMatchObject([{ severity: "warning" }]);
  });

  it("a walled yard past every modeled room is outside, however closed it is", () => {
    const m = clinic();
    wall(m, "y-s", [70, 0], [90, 0]);
    wall(m, "y-e", [90, 0], [90, 20]);
    wall(m, "y-n", [90, 20], [70, 20]);
    wall(m, "y-w", [70, 20], [70, 0]);
    at(m, 80, 10);
    expect(findings(m)).toMatchObject([{ severity: "error" }]);
  });

  it("disconnected wall pieces do not make a building: the corridor is not inside", () => {
    const m = new Model();
    m.put(room("office", 0.5, 0.5, 19.5, 19.5));
    wall(m, "s1", [20, 0], [40, 0]);
    wall(m, "e1", [40, 4], [40, 20]);
    wall(m, "n1", [38, 20], [24, 20]);
    at(m, 30, 10);
    const f = findings(m);
    expect(f).toHaveLength(1);
    expect(f[0]?.severity === "warning" || f[0]?.severity === "error").toBe(true);
  });

  it("two separate buildings: a corridor device in the second is inside; one between them is not", () => {
    const m = clinic();
    m.put(room("annex-room", 100.5, 0.5, 119.5, 19.5));
    wall(m, "a-s", [100, 0], [140, 0]);
    wall(m, "a-e", [140, 0], [140, 20]);
    wall(m, "a-n", [140, 20], [100, 20]);
    wall(m, "a-w", [100, 20], [100, 0]);
    wall(m, "a-p", [120, 0], [120, 20]);
    m.placeRtu("corridor-b", { x: 130 * FT, y: 10 * FT }, 0, "lvl-1");
    m.placeRtu("between", { x: 70 * FT, y: 10 * FT }, 0, "lvl-1");
    expect(findings(m, ["corridor-b"])).toEqual([]);
    expect(findings(m, ["between"])).toMatchObject([{ severity: "error" }]);
  });

  it("each level reads its own walls: Level 2's corridor is inside by Level 2's walls; Level 1's walls do not vouch for it", () => {
    const m = clinic();
    m.ok({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 3600 });
    m.put(room("office-2", 0.5, 0.5, 19.5, 19.5, "Level 2"));
    // Level 2 has its own office walls only on the west half: no closed corridor.
    wall(m, "w2-s", [0, 0], [20, 0], "lvl-2");
    wall(m, "w2-n", [20, 20], [0, 20], "lvl-2");
    wall(m, "w2-w", [0, 20], [0, 0], "lvl-2");
    wall(m, "w2-p", [20, 0], [20, 20], "lvl-2");
    at(m, 30, 10, "lvl-2");
    expect(findings(m)).not.toEqual([]);
  });
});

it("ignores a demolished wall even if it would close the corridor", () => {
  const m = clinic();
  at(m, 30, 10);
  withUpgradePolicy(() => true, () => m.ok({ type: "set_element_phases", ids: ["east"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" }));
  expect(findings(m)).toHaveLength(1);
});

it("requires a shared edge, not just the nearest corner of the office", () => {
  const m = clinic({ walls: false });
  wall(m, "south", [20, 20], [40, 20]);
  wall(m, "east", [40, 20], [40, 40]);
  wall(m, "north", [40, 40], [20, 40]);
  wall(m, "west", [20, 40], [20, 20]);
  at(m, 30, 30);
  expect(findings(m)).toMatchObject([{ severity: "error" }]);
});
