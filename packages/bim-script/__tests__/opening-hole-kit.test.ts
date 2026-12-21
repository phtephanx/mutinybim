/**
 * @jest-environment node
 *
 * `building.door({ hole })`, `building.setOpeningHole` and `building.openingHole` through `runScript`: the same checks
 * as the kernel (a reach of 0 or more, a hole inside the wall and clear of its neighbours), and the hole read back is
 * the one the wall is cut with.
 */
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE, fineLengthText, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units } from "../src";

beforeAll(() => installFirstPartyAddOns());

it.each(["metric", "imperial"] as const)("in %s a script makes, reads, changes and clears a door's hole, and is refused what the kernel refuses", async (unitSystem) => {
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["wall", "opening", "element_type"] },
    parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
      const wall = building.wall(ctx, { level, from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(1300), y: units.mm(0) }, thickness: units.mm(200), height: units.mm(2800) });
      const spec = { wall, along: units.mm(600), width: units.mm(900), height: units.mm(2100) };
      // On a 1300 mm wall the door runs 150..1050: 150 is all the room there is at the start.
      expect(() => building.door(ctx, { ...spec, hole: { start: units.mm(151) } })).toThrow(/run past the end of its wall/);
      expect(() => building.door(ctx, { ...spec, hole: { start: units.mm(-1) } })).toThrow(/0 or more/);
      expect(() => building.door(ctx, { ...spec, hole: { start: units.mm(-25.4) } })).toThrow(fineLengthText(-25.4, unitSystem));
      const door = building.door(ctx, { ...spec, hole: { start: units.mm(150), end: units.mm(40), above: units.mm(90) } });
      expect(building.openingHole(ctx, door)).toMatchObject({ reach: { start: 150, end: 40, below: 0, above: 90 }, from: 0, to: 1090, bottom: 0, top: 2190 });
      expect(() => building.setOpeningHole(ctx, door, { end: units.mm(251) })).toThrow(/run past the end of its wall/);
      expect(() => building.setOpeningHole(ctx, door, { end: units.mm(-0.5) })).toThrow(fineLengthText(-0.5, unitSystem));
      building.setOpeningHole(ctx, door, { end: units.mm(250) });
      expect(building.openingHole(ctx, door).to).toBe(1300);
      building.setOpeningHole(ctx, door, null);
      expect(building.openingHole(ctx, door)).toMatchObject({ reach: { start: 0, end: 0, below: 0, above: 0 }, from: 150, to: 1050 });
    },
  });
  const empty: ModelState = { modelId: "kit-hole", revision: 0 as Revision, elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } };
  const out = await runScript(script, { slice: sliceModel(empty, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE]), values: {}, scriptHash: "sha256:kit-hole" });
  expect(out.kind).toBe("edits");
});
