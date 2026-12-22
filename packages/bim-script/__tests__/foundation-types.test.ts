/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, units } from "../src";

beforeAll(() => installFirstPartyAddOns());

it("requires the existing types to allocate marks and guards assignments with the same planner as the model", async () => {
  const empty: ModelState = { modelId: "fnd", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const seeded = withUpgradePolicy(() => true, () => executeCommand(empty, {
    type: "create_element_type", typeId: "existing", name: "F5.0", classId: "struct.foundation_type", forKinds: ["component"],
    values: { "struct.fnd_mark": "F5.0", "struct.fnd_family": "pad" },
  }));
  if (!seeded.ok) throw new Error(seeded.error.message);
  const model = seeded.model;
  const script = (all: boolean) => defineScript({
    kind: "layout", reads: all ? { all: true } : { kinds: ["component"] }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const pad = building.footing(ctx, { level, at: { x: units.ft(0), y: units.ft(0) }, width: units.ft(5), thickness: units.in(18) });
      const t = building.foundationType(ctx, { family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18) });
      expect(t.mark).toBe("F5.0A");
      expect(() => building.foundationType(ctx, { family: "pad", width: units.ft(-2) })).toThrow(/more than zero/);
      const pier = building.foundationType(ctx, { family: "pier", width: units.in(24), height: units.in(36) });
      expect(() => building.assignFoundationType(ctx, pad, pier.id)).toThrow(/shape/);
      building.assignFoundationType(ctx, pad, t.id);
      expect(building.previewFoundationTypes(ctx)).toEqual([]);
    },
  });
  const run = (all: boolean) => {
    const s = script(all);
    const slice = sliceModel(model, s.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE]);
    return runScript(s, { slice, values: {}, scriptHash: "sha256:foundation-types" });
  };
  await expect(run(false)).rejects.toThrow(/element_type/);
  await expect(run(true)).resolves.toMatchObject({ kind: "edits" });
});
