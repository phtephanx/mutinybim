/** @jest-environment node */
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { lintEdit } from "../src";
import { config, engineFor, FT, Model } from "./fixtures";

const square = (x: number) => [
  { x, y: 0 }, { x: x + 20 * FT, y: 0 }, { x: x + 20 * FT, y: 20 * FT }, { x, y: 20 * FT },
];
const centre = { x: 10 * FT, y: 10 * FT };
const options = { config: config({ ruleset: "issue" }), onlyRules: ["outside-building", "floating-equipment", "buried-equipment"] };
const check = (m: Model) => engineFor(m.head, []).check(options);

function wing(): Model {
  const m = new Model();
  m.ok({ type: "create_space", spaces: [{ spaceId: "store", levelId: "lvl-1", number: "101", name: "Storage", outline: square(0) }] });
  return m;
}

function addPad(m: Model): void {
  withUpgradePolicy(() => true, () => m.ok({
    type: "create_element", kind: "slab", elementId: "pad", levelId: "lvl-1",
    placement: { kind: "area", outline: square(80 * FT) }, size: { thicknessMm: 150 },
  }));
}

it("a unit inside a drawn space stays inside when a distant slab is added", () => {
  const m = wing();
  m.placeRtu("unit", centre, 0, "lvl-1");
  expect(check(m)).toEqual([]);
  addPad(m);
  expect(check(m)).toEqual([]);
});

it("measures a lift from the space floor, never the top of the space", () => {
  const m = wing();
  m.placeRtu("unit", centre, 2 * FT, "lvl-1");
  expect(check(m)).toEqual([expect.objectContaining({
    rule: "floating-equipment", elementIds: ["unit"], message: expect.stringContaining(`UNIT floats 2'-0" above space 101 Storage`),
  })]);
});

it("rechecks a stationary unit after moving a space away and back, and after a level change", () => {
  const m = wing();
  addPad(m);
  m.placeRtu("unit", centre, 0, "lvl-1");
  const engine = engineFor(m.head, []);
  const edit = (command: Parameters<Model["ok"]>[0]) => {
    const before = m.head;
    const changedIds = m.ok(command);
    const block = lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity });
    expect(block.status).toBe("ok");
    expect(engine.check(options)).toEqual(check(m));
    return block;
  };
  const moved = edit({ type: "edit_space", spaceId: "store", outline: square(30 * FT) });
  expect(moved.new.map(f => f.rule)).toEqual(["outside-building", "floating-equipment"]);
  expect(moved.new[0]?.msg).toContain(`20'-0" past the edge of space 101 Storage`);
  expect(edit({ type: "edit_space", spaceId: "store", outline: square(0) }).resolved)
    .toEqual(["floating-equipment:unit", "outside-building:unit"]);
  edit({ type: "update_level", levelId: "lvl-1", elevationMm: 3 * FT });
  expect(engine.check(options)).toEqual([]);
  expect(engine.near(["unit"], 1000).host).toBe(`space 101 Storage floor 3'-0"`);
});

it("a table entry and an unaccepted proposal cannot cover an exterior unit", () => {
  const m = new Model();
  addPad(m);
  m.placeRtu("unit", centre, 0, "lvl-1");
  m.ok({ type: "create_space", spaces: [
    { spaceId: "entry", name: "Storage", number: "101" },
    { spaceId: "proposal", name: "Office", number: "102", levelId: "lvl-1", outline: square(0),
      origin: { kind: "detected", detector: "test", confidence: 0.8 } },
  ] });
  expect(check(m).map(f => f.id)).toEqual(["outside-building:unit", "floating-equipment:unit"]);
  m.ok({ type: "edit_space", spaceId: "proposal", accept: true });
  expect(check(m)).toEqual([]);
});

it("a space removed before installation cannot cover, support or locate the unit", () => {
  const m = wing();
  addPad(m);
  m.placeRtu("unit", centre, 0, "lvl-1");
  const engine = engineFor(m.head, []);
  const before = m.head;
  const changedIds = withUpgradePolicy(() => true, () => m.ok({
    type: "set_element_phases", ids: ["store"], phaseCreated: "phase-existing", phaseDemolished: "phase-new",
  }));
  const block = lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity });
  expect(check(m).map(f => f.rule)).toEqual(["outside-building", "floating-equipment"]);
  expect(block.new.map(f => f.rule)).toEqual(["outside-building", "floating-equipment"]);
  expect(engine.near(["unit"], 1000)).toMatchObject({ host: null, room: null });
  withUpgradePolicy(() => true, () => m.ok({
    type: "set_element_phases", ids: ["store"], phaseCreated: "phase-new", phaseDemolished: "phase-new",
  }));
  expect(check(m)).toEqual([]);
});
