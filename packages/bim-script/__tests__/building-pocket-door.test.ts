/**
 * @jest-environment node
 *
 * `building.door({ pocket: true })`: a pocket door from a script. It slides
 * left unless told otherwise, `hinge: "right"` slides it right, and a swing
 * operation with `pocket` is refused in words. Fails before the change: the
 * kit had no pocket option and wrote no `architecture.door_pocket`.
 */
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, WALLS_TOP_CONSTRAINT_FEATURE, withUpgradePolicy, type ModelState, type Opening, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, runScript, sliceModel, units, type CasedOpeningSpec, type DoorSpec } from "../src";

const EMPTY: ModelState = { modelId: "pocket-script", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

/** One wall with the doors and cased openings given, run through the kit and applied. */
async function withDoors(doors: readonly Omit<DoorSpec, "wall">[], passages: readonly Omit<CasedOpeningSpec, "wall">[] = []): Promise<ModelState> {
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["wall", "opening"] },
    parameters: {},
    run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: units.ft(0), id: "L1" });
      const walls = building.walls(ctx, { level: l1, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }], thickness: units.in(6), height: units.ft(9) });
      for (const d of doors) building.door(ctx, { ...d, wall: walls.element(1) });
      for (const p of passages) building.opening(ctx, { ...p, wall: walls.element(1) });
    },
  });
  const out = await runScript(script, { slice: sliceModel(EMPTY, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE]), values: {}, scriptHash: "sha256:pocket-door-test" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  let model = EMPTY;
  withUpgradePolicy(
    () => true,
    () => {
      for (const batch of out.batches) {
        for (const cmd of batch.commands) {
          const r = executeCommand(model, cmd);
          if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
          model = { ...r.model, revision: (model.revision + 1) as Revision };
        }
      }
    },
  );
  return model;
}

describe("building.opening", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("reaches the floor unless a sill is given", async () => {
    const size = { width: units.in(36), height: units.in(84) };
    const m = await withDoors([], [
      { id: "c1", along: units.ft(5), ...size },
      { id: "c2", along: units.ft(12), ...size, sill: units.mm(100) },
    ]);
    expect(m.elements.c1).toMatchObject({ openingType: "cased_opening", values: { "opening.sill_mm": 0 } });
    expect(m.elements.c2).toMatchObject({ openingType: "cased_opening", values: { "opening.sill_mm": 100 } });
  });
});

describe("building.door pocket option", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("makes a pocket door that slides left, right with hinge right, or both ways", async () => {
    const m = await withDoors([
      { id: "p1", along: units.ft(5), width: units.in(32), height: units.in(80), mark: "P1", pocket: true },
      { id: "p2", along: units.ft(15), width: units.in(32), height: units.in(80), mark: "P2", pocket: true, hinge: "right" },
      { id: "p3", along: units.ft(24), width: units.in(60), height: units.in(80), mark: "P3", pocket: true, operation: "sliding_double" },
    ]);
    expect((m.elements.p1 as Opening).values).toMatchObject({ "architecture.door_operation": "SLIDING_TO_LEFT", "architecture.door_pocket": true });
    expect((m.elements.p2 as Opening).values).toMatchObject({ "architecture.door_operation": "SLIDING_TO_RIGHT", "architecture.door_pocket": true });
    expect((m.elements.p3 as Opening).values).toMatchObject({ "architecture.door_operation": "DOUBLE_DOOR_SLIDING", "architecture.door_pocket": true });
  });

  it("allows an instance to override a type pocket with an ordinary sliding leaf", async () => {
    const m = await withDoors([{ id: "p4", along: units.ft(5), width: units.in(32), operation: "sliding_left", pocket: false }]);
    expect((m.elements.p4 as Opening).values).toMatchObject({ "architecture.door_pocket": false });
  });

  it("refuses a pocket on a door that swings", async () => {
    await expect(withDoors([{ id: "s1", along: units.ft(5), width: units.in(32), pocket: true, operation: "SINGLE_SWING_LEFT" }])).rejects.toThrow(
      `A pocket door slides into its wall; SINGLE_SWING_LEFT doesn't slide. Use operation "sliding_left", "sliding_right" or "sliding_double", or leave it out.`,
    );
  });
});
