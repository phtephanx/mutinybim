/**
 * @jest-environment node
 *
 * Issue #257, through a script: the sentence a refused step returns is in
 * the units of the model the script runs on (`settings.unitSystem`; feet and
 * inches when the model has none), and so is the kit's own `ScriptRunError`.
 * On `main` the door was "1829 mm wide … the wall is 4877 mm long" on every
 * model, and a damper past a duct's end "(5486 mm) … (length 4877 mm)".
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type ModelSettings, type ModelState } from "@permitzip/bim-kernel";
import type { ScriptReads } from "@permitzip/bim-library";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, mechanical, routes, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

function modelWithLevel(settings: ModelSettings): ModelState {
  const empty: ModelState = { modelId: "r257-kit", revision: asRevision(0), elements: {}, connections: [], settings };
  const made = withFeatures(() => executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }));
  if (!made.ok) throw new Error(made.error.message);
  return made.model;
}

const READS: ScriptReads = { levels: true, kinds: ["wall", "opening", "run_segment", "run_fitting", "mep_system"] };

async function stoppedBy(settings: ModelSettings, body: (ctx: ScriptContext) => void): Promise<string> {
  const script = defineScript({ kind: "layout", reads: READS, parameters: {}, run: (ctx) => body(ctx) });
  try {
    await withFeatures(() => runScript(script, { slice: sliceModel(modelWithLevel(settings), script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:r257-kit" }));
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error("The script was expected to stop, and it ran.");
}

const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
const METRIC: ModelSettings = { ...DEFAULT_SETTINGS, unitSystem: "metric" };

/** A 6 ft door 14 ft along a 16 ft wall. */
const door = (ctx: ScriptContext) => {
  const wall = building.walls(ctx, { level: "L1", points: [at(0, 0), at(16, 0)], thickness: units.in(6), height: units.ft(10) });
  building.door(ctx, { wall: wall.element(1), along: units.ft(14), width: units.ft(6) });
};

/** A damper 18 ft from the end of a 16 ft duct. */
const damper = (ctx: ScriptContext) => {
  const run = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(12), units.in(10)), system: { id: "sa-1", kind: "supply_air", name: "Supply air" }, height: units.ft(10), points: [at(0, 0), at(16, 0)] });
  mechanical.placeDamper(ctx, { segment: run.segment(1), fromEnd: units.ft(18) });
};

/** A 6 in round riser turning through a 90° elbow at the far end. */
const riserDamper = (riseMm: number, atMm: number) => (ctx: ScriptContext) => {
  const run = routes.along(ctx, {
    level: "L1", domain: "duct", size: routes.round(units.in(6)),
    system: { id: "sa-1", kind: "supply_air", name: "Supply air" },
    height: units.mm(0),
    points: [at(0, 0), { ...at(0, 0), height: units.mm(riseMm) }, { ...at(5, 0), height: units.mm(riseMm) }],
  });
  mechanical.placeDamper(ctx, { segment: run.segment(1), at: units.mm(atMm) });
};

describe("r257 kit refusals in display units", () => {
  it("a door too wide for its wall reads in feet and inches on a model with no unit system", async () => {
    expect(await stoppedBy(DEFAULT_SETTINGS, door)).toMatch(/The door is 6'-0" wide and doesn't fit there: the wall is 16'-0" long\. Move it along the wall or make it narrower$/);
  });

  it("the same door reads in millimetres on a metric model", async () => {
    expect(await stoppedBy(METRIC, door)).toMatch(/The door is 1 829 mm wide and doesn't fit there: the wall is 4 877 mm long\. Move it along the wall or make it narrower$/);
  });

  it("counts the elbow and both straight limits before suggesting a move", async () => {
    // 150 mm at the start + 150 mm body + max(150, 228.6 mm elbow) = 528.6 mm.
    for (const station of [114.3, 225.1]) {
      const message = await stoppedBy(METRIC, riserDamper(457.2, station));
      expect(message).toMatch(/mechanical\.placeDamper: .*can't fit anywhere on the .*duct.*Reroute.*at least 529 mm/);
      expect(message).not.toMatch(/Move|pipe/);
    }
    expect(await stoppedBy(DEFAULT_SETTINGS, riserDamper(457.2, 225.1))).toContain(`at least 1'-8 13/16"`);
  });

  it("checks the suggested center against both clearances after rounding", async () => {
    // At the limiting length, 304 mm from the end is only 224.6 mm from the start.
    for (const station of [100, 400]) {
      const metric = await stoppedBy(METRIC, riserDamper(528.6, station));
      expect(metric).toContain("225 mm from its start to clear both ends");
      const imperial = await stoppedBy(DEFAULT_SETTINGS, riserDamper(528.6, station));
      expect(imperial).toMatch(/Center .* between the two end clearances using finer precision/);
      expect(imperial).not.toMatch(/Move it at least|can.t fit anywhere/);
    }
    const script = defineScript({ kind: "layout", reads: READS, parameters: {}, run: riserDamper(528.6, 225) });
    const output = await withFeatures(() => runScript(script, { slice: sliceModel(modelWithLevel(METRIC), script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:r257-exact" }));
    expect(output.kind).toBe("edits");
  });

  it("still suggests moving a damper when only one end is too close", async () => {
    expect(await stoppedBy(METRIC, riserDamper(1000, 900))).toMatch(/duct beside it.*Move it at least 304 mm from its end/);
  });

  it("the kit's own refusal follows the model too", async () => {
    expect(await stoppedBy(DEFAULT_SETTINGS, damper)).toMatch(/^mechanical\.placeDamper fromEnd \(18'-0"\) falls outside segment \S+ \(length 16'-0"\)\.$/);
    expect(await stoppedBy(METRIC, damper)).toMatch(/^mechanical\.placeDamper fromEnd \(5 486 mm\) falls outside segment \S+ \(length 4 877 mm\)\.$/);
  });
});
