/**
 * @jest-environment node
 *
 * `building.sectionalDoor` keeps the section count, track radius, lift and operator on the door's type, so an edit to
 * the type reaches every door of that type without its own value. Before this change each door also got a copy, which
 * hid the type's edit. Doors made then keep their copies until those are cleared.
 */
import {
  activeClassRegistry, classSolidsOf, DEFAULT_SETTINGS, ELEMENT_TYPES_FEATURE, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, elementTypeValue, executeCommand,
  withUpgradePolicy, type Command, type ModelState, type Opening, type Revision,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units, type SectionalDoorSpec } from "../src";

beforeAll(() => { installFirstPartyAddOns(); });

const EMPTY: ModelState = { modelId: "sectional-type", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

function apply(start: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => {
    let model = start;
    for (const command of commands) {
      const r = executeCommand(model, command);
      if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
      model = { ...r.model, revision: (model.revision + 1) as Revision };
    }
    return model;
  });
}

const spec = { width: units.mm(3000), height: units.mm(2400), trackRadiusIn: 15, liftType: "high_lift", highLift: units.mm(457), sections: 6, operator: "jackshaft" } as const;
async function twoDoors(values?: Record<string, number | string>, given: Partial<Pick<SectionalDoorSpec, "sections" | "height">> = {}): Promise<ModelState> {
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["wall", "opening", "element_type"] },
    parameters: {},
    run(ctx) {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.mm(0) });
      const wall = building.wall(ctx, { id: "wall", level, thickness: units.mm(200), height: units.mm(5000), from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(12000), y: units.mm(0) } });
      building.sectionalDoor(ctx, { ...spec, ...given, wall, id: "a", newTypeId: "high-lift", along: units.mm(3000) });
      building.sectionalDoor(ctx, { ...spec, ...given, wall, id: "b", typeId: "high-lift", along: units.mm(9000), ...(values ? { values } : {}) });
    },
  });
  const out = await runScript(script, {
    slice: sliceModel(EMPTY, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE]),
    values: {}, scriptHash: "sha256:sectional-type",
  });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  return apply(EMPTY, out.batches.flatMap((batch) => batch.commands));
}

/** Panels are the parts that aren't the four track lengths. */
const panels = (model: ModelState, id: string) =>
  (classSolidsOf(model.elements[id] as Opening, { elements: model.elements, floorMm: 0 }, activeClassRegistry())?.length ?? 0) - 4;

it("a section count edited on the type redraws its doors; a door's own value still wins, until it is cleared", async () => {
  const model = await twoDoors();
  expect([panels(model, "a"), panels(model, "b")]).toEqual([6, 6]);
  const typed = apply(model, [{ type: "set_element_values", elementIds: ["high-lift"], values: { "architecture.sectional_section_count": 7 } }]);
  expect([panels(typed, "a"), panels(typed, "b")]).toEqual([7, 7]);
  const own = apply(typed, [{ type: "set_element_values", elementIds: ["b"], values: { "architecture.sectional_section_count": 5 } }]);
  expect([panels(own, "a"), panels(own, "b")]).toEqual([7, 5]);
  const cleared = apply(own, [{ type: "set_element_values", elementIds: ["b"], values: { "architecture.sectional_section_count": null } }]);
  expect(panels(cleared, "b")).toBe(7);
});

it("reads the track radius, lift and operator from the type", async () => {
  const model = await twoDoors();
  const door = model.elements.a as Opening;
  expect(Object.keys(door.values ?? {}).filter((key) => key.startsWith("architecture.sectional_"))).toEqual([]);
  expect(["track_radius_mm", "lift_type", "high_lift_mm", "section_count", "operator"].map((key) => elementTypeValue(model.elements, door, `architecture.sectional_${key}`)))
    .toEqual([381, "high_lift", 457, 6, "jackshaft"]);
});

it("works out the same section count as the drawn door when none is given", async () => {
  const model = await twoDoors(undefined, { sections: undefined, height: units.mm(2710) }); // 2710 / 450 rounded up
  expect(elementTypeValue(model.elements, model.elements.a as Opening, "architecture.sectional_section_count")).toBe(7);
  const none = apply(model, [{ type: "set_element_values", elementIds: ["high-lift"], values: { "architecture.sectional_section_count": null } }]);
  expect([panels(model, "a"), panels(none, "a")]).toEqual([7, 7]);
});

it.each([["section_count", 9], ["track_radius_mm", 304.8], ["lift_type", "standard"], ["high_lift_mm", 300], ["operator", "trolley"]] as const)(
  "refuses architecture.sectional_%s passed in values, and names the options to use", async (key, value) => {
    await expect(twoDoors({ [`architecture.sectional_${key}`]: value })).rejects.toThrow(/with sections, trackRadiusIn, liftType/);
  });
