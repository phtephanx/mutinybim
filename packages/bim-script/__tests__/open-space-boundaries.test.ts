/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, canonicalJson, edgeBoundaryValueKey, SPACE_ROLE_KEY, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units, type ModelSlice } from "../src";

const rect = (left: number, right: number, bottom = 0, top = 3000) => [
  { x: left, y: bottom }, { x: right, y: bottom }, { x: right, y: top }, { x: left, y: top },
];
const start = { x: 3000, y: 0 };
const end = { x: 3000, y: 3000 };
const clear = { status: "checked", findings: [] };
const unknown = { status: "not_verified", reason: expect.stringMatching(/\S/) };
const question = (width: number) => ({
  status: "checked", findings: [{
    id: expect.stringMatching(/\S/), severity: "info", subjects: ["a", "b"], width: units.mm(width),
    words: "These two spaces share an open walkable boundary with no modeled divider. Is the split intentional?",
  }],
});
// A run reduced by a pipe or cut on a slant does not land on a round number.
const about = (width: number) => ({
  status: "checked", findings: [{ subjects: ["a", "b"], width: { value: expect.closeTo(width / 1000, 5) } }],
});

beforeAll(() => { installFirstPartyAddOns(); });

type Pair = { rooms?: boolean; west?: Vec2[]; east?: Vec2[]; holes?: Vec2[][]; floor?: Vec2[] };
function pair({ rooms = false, west = rect(0, 3000), east = rect(3000, 6000), holes = [], floor = rect(-500, 6500, -500, 6500) }: Pair = {}) {
  const m = twoLevels("open-boundary");
  m.ok({ type: "create_element", kind: "slab", elementId: "floor", levelId: "L1", classId: "struct.floor_deck",
    size: { thicknessMm: 200 }, placement: { kind: "area", outline: floor, holes } });
  const areas = [{ number: "101", name: "West", outline: west }, { number: "102", name: "East", outline: east }];
  if (rooms) {
    m.ok({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: areas.map((r, i) => ({ ...r, roomId: i ? "b" : "a" })) });
  } else {
    m.ok({ type: "create_space", spaces: areas.map((r, i) => ({ ...r, levelId: "L1", spaceId: i ? "b" : "a" })) });
  }
  return m;
}

function wall(m: ReturnType<typeof pair>, elementId: string, from: number, to: number) {
  m.ok({ type: "create_element", elementId, kind: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 3000, y: from }, end: { x: 3000, y: to } }, size: { thicknessMm: 150, heightMm: 3000 } });
}

async function check(model: ModelState, options: { spaceIds?: string[]; slabId?: string; reads?: ModelSlice["reads"]; stage?: boolean } = {}) {
  const { spaceIds = ["a", "b"], slabId = "floor", reads = { all: true }, stage } = options;
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) {
      if (stage) ctx.edit({ type: "create_element", kind: "slab", levelId: "L2", elementId: "staged", placement: { kind: "area", outline: rect(0, 6000) } });
      ctx.report("Review", checks.openSpaceBoundaries(ctx, { spaceIds, slabId }));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sample" });
  if (!stage) expect(out).toMatchObject({ kind: "edits", steps: 0, batches: [] });
  return out.report?.[0]?.value;
}

it.each([false, true])("asks once per pair, independent of order, with no edits (native rooms: %s)", async rooms => {
  const { head } = pair({ rooms });
  const before = canonicalJson(head);
  const first = await check(head);
  expect(first).toMatchObject(question(3000));
  expect(await check(head, { spaceIds: ["b", "a", "b"] })).toEqual(first);
  expect(canonicalJson(head)).toBe(before);
});

it("ignores corner contact, overlapping interiors and a gap between outlines", async () => {
  for (const east of [rect(3000, 6000, 3000, 6000), rect(2000, 5000), rect(3001, 6000)]) {
    expect(await check(pair({ east }).head)).toMatchObject(clear);
  }
});

it("requires reads.all even when a selection includes every native id", async () => {
  const { head } = pair();
  expect(await check(head, { reads: { ids: Object.keys(head.elements) } })).toMatchObject(unknown);
});

it("excludes a stair and withholds judgment if the stair geometry cannot be resolved", async () => {
  const m = pair();
  m.ok({ type: "create_element", kind: "architecture.stair", elementId: "stair", levelId: "L1",
    placement: { kind: "line", start, end }, size: { widthMm: 1000 },
    values: { "architecture.top_level": "L2", "architecture.risers": 20 } });
  expect(await check(m.head)).toMatchObject(clear);
  const elements = { ...m.head.elements };
  delete elements.L2;
  expect(await check({ ...m.head, elements })).toMatchObject(unknown);
});

it("keeps a wall as a divider even when it contains a door, and refuses a read that omits it", async () => {
  const m = pair();
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1",
    placement: { kind: "line", start, end }, size: { thicknessMm: 150, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(clear);
  m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", hostId: "wall",
    s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 } });
  expect(await check(m.head)).toMatchObject(clear);
  expect(await check(m.head, { reads: { levels: true, ids: ["a", "b", "floor"] } })).toMatchObject(unknown);
});

it("honors an explicit separator or an intentional virtual edge on either side", async () => {
  const { head } = pair();
  expect(await check({ ...head, elements: { ...head.elements, line: {
    kind: "space_separator", id: asElementId("line"), levelId: asElementId("L1"), start, end, version: 1, authoredRev: {},
  } } })).toMatchObject(clear);
  for (const [id, edge] of [["a", 1], ["b", 3]] as const) {
    const space = head.elements[id];
    if (space?.kind !== "space") throw new Error("Missing test space.");
    const marked = { ...space, values: { [edgeBoundaryValueKey(edge)]: "interior_virtual" } };
    expect(await check({ ...head, elements: { ...head.elements, [id]: marked } })).toMatchObject(clear);
  }
});

it("requires a continuous 600 mm run with floor 300 mm into both spaces", async () => {
  const cut = (hole: Vec2[]) => check(pair({ holes: [hole] }).head);
  expect(await cut(rect(2800, 3200))).toMatchObject(clear);
  expect(await cut(rect(3100, 3200))).toMatchObject(clear);
  expect(await cut(rect(2800, 3200, 500, 2500))).toMatchObject(clear);
  expect(await cut(rect(2800, 3200, 600, 2500))).toMatchObject(question(600));
  expect(await cut(rect(2800, 3200, 800, 1800))).toMatchObject(question(1200));
});

it("subtracts an open-to-below space even when only the two occupied spaces were selected", async () => {
  const m = pair();
  m.ok({ type: "create_space", spaces: [{ spaceId: "void", levelId: "L1", number: "103", name: "Stair", outline: rect(2800, 3200) }] });
  const stair = m.head.elements.void;
  if (stair?.kind !== "space") throw new Error("Missing stair void.");
  const air = { ...stair, values: { [SPACE_ROLE_KEY]: "void_open_to_below" } };
  expect(await check({ ...m.head, elements: { ...m.head.elements, void: air } })).toMatchObject(clear);
});

it("withholds the result for missing or invalid subjects, missing floor, staged edits and different levels", async () => {
  const m = pair();
  expect(await check(m.head, { slabId: "missing" })).toMatchObject(unknown);
  expect(await check(m.head, { spaceIds: ["a", "missing"] })).toMatchObject(unknown);
  expect(await check(m.head, { spaceIds: ["a", "floor"] })).toMatchObject(unknown);
  expect(await check(m.head, { stage: true })).toMatchObject(unknown);
  m.ok({ type: "edit_space", spaceId: "b", levelId: "L2" });
  expect(await check(m.head)).toMatchObject(unknown);
});

it("withholds the question when a saved outline skips a corner", async () => {
  const { head } = pair();
  const area = head.elements.a;
  if (area?.kind !== "space" || area.bounds.kind !== "outline") throw new Error("Missing first space");
  const outline = [...area.bounds.outline];
  delete outline[1];
  const broken = { ...area, bounds: { ...area.bounds, outline } };
  expect(await check({ ...head, elements: { ...head.elements, a: broken } })).toMatchObject(unknown);
});

it("keeps a continuous edge across redundant vertices and reversed winding", async () => {
  const east = [...rect(3000, 6000), { x: 3000, y: 1800 }, { x: 3000, y: 500 }].reverse();
  expect(await check(pair({ east }).head)).toMatchObject(question(3000));
});

it("reports the longest remaining run beside a short divider and a column", async () => {
  const m = pair();
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L1",
    placement: { kind: "line", start, end: { x: 3000, y: 1000 } }, size: { thicknessMm: 150, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(question(2000));
  m.ok({ type: "create_element", elementId: "column", kind: "column", levelId: "L1",
    placement: { kind: "point", position: { x: 3000, y: 2000 } }, size: { widthMm: 400, depthMm: 400, heightMm: 3000 } });
  expect(await check(m.head)).toMatchObject(question(800));
});

it.each([
  { base: 0, height: 700, blocked: true },
  { base: 2100, height: 700, blocked: false },
  { base: 2000, height: 700, blocked: true },
  { base: 2001, height: 700, blocked: false },
  { base: -700, height: 700, blocked: false },
  { base: -699, height: 700, blocked: true },
  // Legacy casework without its own height is drawn from the floor, regardless of offset.
  { base: 2100, height: undefined, blocked: true },
])("checks a cabinet with base $base mm and height $height against the crossing", async ({ base, height, blocked }) => {
  const m = pair();
  m.ok({ type: "create_element", kind: "component", category: "casework", elementId: "cabinet", levelId: "L1",
    placement: { kind: "point", position: { x: 3000, y: 1500 } }, baseOffsetMm: base,
    size: { widthMm: 400, depthMm: 3000, heightMm: height } });
  expect(await check(m.head)).toMatchObject(blocked ? clear : question(3000));
});

it.each([
  { base: 0, blocked: true },
  { base: 2100, blocked: false },
  { base: 2000, blocked: true },
  { base: 2001, blocked: false },
  { base: -700, blocked: false },
  { base: -699, blocked: true },
])("checks casework on another datum at a world base of $base mm", async ({ base, blocked }) => {
  const m = pair();
  m.ok({ type: "create_level", levelId: "upper", name: "Upper datum", elevationMm: 3000 });
  m.ok({ type: "create_element", kind: "component", category: "casework", elementId: "cabinet", levelId: "upper",
    placement: { kind: "point", position: { x: 3000, y: 1500 } }, baseOffsetMm: base - 3000,
    size: { widthMm: 400, depthMm: 3000, heightMm: 700 } });
  expect(await check(m.head)).toMatchObject(blocked ? clear : question(3000));
});

it.each([
  // The beam runs across both rooms. Its low end is outside the 600 mm strip.
  { from: 1000, to: 5000, width: 3000 },
  { from: 1000, to: 2000, width: 1400 },
  { from: 2200, to: 2200, width: 1400 },
  { from: 2201, to: 2201, width: 3000 },
])("clips a beam rising from $from to $to mm to the crossing height", async ({ from, to, width }) => {
  const m = pair();
  const line = { kind: "line", start: { x: 0, y: 1500 }, end: { x: 6000, y: 1500 } };
  m.ok({ type: "create_element", kind: "beam", levelId: "L1", elementId: "beam", placement: line,
    size: { widthMm: 200, depthMm: 200 } });
  m.ok({ type: "set_element_placement", elementId: "beam", placement: {
    ...line, levelId: "L1", startOffsetMm: from, endOffsetMm: to, lateral: "center", vertical: "top",
  } });
  expect(await check(m.head)).toMatchObject(about(width));
});

it("asks beside a pipe elbow and withholds the result only where an unresolved body decides it", async () => {
  const m = pair();
  // The swept elbow includes the solder hub, 1.10 times the 2-inch copper tube OD.
  m.ok({ type: "route_run", idPrefix: "cw", levelId: "L1", domain: "pipe", elevationMm: 500,
    size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, system: { id: "cw", kind: "domestic_cold_water", name: "Cold water" },
    points: [{ x: 1000, y: 1500, elevationMm: 500 }, { x: 3000, y: 1500, elevationMm: 500 }, { x: 3000, y: 1500, elevationMm: 2500 }] });
  expect(await check(m.head)).toMatchObject(about(1500 - 53.975 * 1.10 / 2));
  wall(m, "wall", 0, 2300);
  expect(await check(m.head)).toMatchObject(about(700));
  const elbow = m.head.elements["cw-f1"];
  if (elbow?.kind !== "run_fitting") throw new Error("Missing test elbow.");
  const position = { x: 3000, y: 2650, z: 500 };
  const bend = { ...elbow, id: asElementId("lone"), position, ports: elbow.ports.map(({ link: _, ...port }) => ({ ...port, position })) };
  // With a fitting family the sweep still blocks the crossing even without linked runs.
  expect(await check({ ...m.head, elements: { ...m.head.elements, lone: bend } })).toMatchObject(clear);
  // Without the family only the box remains. That cannot establish a clear crossing.
  const { family: _family, ...lone } = bend;
  const beside = () => ({ ...m.head, elements: { ...m.head.elements, lone } });
  expect(await check(beside())).toMatchObject({ status: "not_verified", reason: expect.stringContaining("lone") });
  wall(m, "rest", 2300, 3000);
  expect(await check(beside())).toMatchObject(clear);
});

it("names a slab that does not carry the shared edge, unless a divider settles the answer", async () => {
  const uncovered = { status: "not_verified", reason: expect.stringContaining("Slab floor does not cover the shared edge of a and b") };
  // A slab joint below the edge, then a slab somewhere else.
  for (const floor of [rect(-500, 3000, -500, 6500), rect(7000, 9000)]) {
    expect(await check(pair({ floor }).head)).toMatchObject(uncovered);
  }
  const south = pair({ floor: rect(-500, 6500, -500, 1500) });
  expect(await check(south.head)).toMatchObject(question(1500));
  wall(south, "wall", 0, 1500);
  expect(await check(south.head)).toMatchObject(uncovered);
  wall(south, "rest", 1500, 3000);
  expect(await check(south.head)).toMatchObject(clear);
  expect(await check(pair({ floor: rect(0, 6000) }).head)).toMatchObject(question(3000));
});

it("reads a topping up to 200 mm above the datum as floor and a higher platform as a divider", async () => {
  const raised = (thicknessMm: number) => {
    const m = pair();
    const outline = rect(0, 3000);
    m.ok({ type: "create_element", kind: "slab", elementId: "topping", levelId: "L1", classId: "arch.slab",
      size: { thicknessMm }, placement: { kind: "area", outline } });
    m.ok({ type: "set_element_placement", elementId: "topping", placement: { kind: "area", levelId: "L1", outline, vertical: "bottom", offsetMm: 0 } });
    return check(m.head);
  };
  expect(await raised(20)).toMatchObject(question(3000));
  expect(await raised(200)).toMatchObject(question(3000));
  expect(await raised(201)).toMatchObject(clear);
});

it("joins slanted sides whose corners were rounded to the grid, but no wider gap or overlap", async () => {
  // The side from (3000, 0) to (4000, 3000) passes y = 1000 at x = 3333.333...
  for (const x of [3333.333, 3333.334]) {
    const east = [{ x, y: 1000 }, { x: 6000, y: 1000 }, { x: 6000, y: 3000 }, { x: 4000, y: 3000 }];
    for (const redundant of [[], [{ x: 3333.333, y: 1000 }, { x: 3666.667, y: 2000 }]]) {
      const west = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, ...redundant, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
      expect(await check(pair({ west, east }).head)).toMatchObject(about(1908.185));
    }
  }
  for (const left of [2999.99, 3000.01]) expect(await check(pair({ east: rect(left, 6000) }).head)).toMatchObject(clear);
});
