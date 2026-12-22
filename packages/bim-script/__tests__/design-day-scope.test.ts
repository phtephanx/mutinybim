// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { savedAirflowBasis, savedAirflowIsOutOfDate, THERMAL_WRITEBACK_CHANNELS } from "@permitzip/bim-pack-thermal";
import { asRevision, channelValueIn, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, mechanical, runScript, sliceModel, units, type DesignDayLoadsSpec } from "../src";

beforeAll(() => installFirstPartyAddOns());

async function calculate(scope: "empty" | "missing" | "room" | "none" | "wrongUnit", apply: boolean, supply: Pick<DesignDayLoadsSpec, "supplyDeltaTF" | "heatingSupplyDeltaTF"> = {}) {
  const model: ModelState = { modelId: "load-scope", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  let result: ReturnType<typeof mechanical.designDayLoads> | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true, calc: ["mech.thermal_design_day_loads"] },
    parameters: {},
    run(ctx) {
      if (scope !== "empty") {
        const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
        building.space(ctx, {
          id: "room", level, number: "1", name: "Room",
          outline: ([[0, 0], [4000, 0], [4000, 3000], [0, 3000]] as const).map(([x, y]) => ({ x: units.mm(x), y: units.mm(y) })),
          ceilingHeight: units.mm(3000),
        });
      }
      result = mechanical.designDayLoads(ctx, { apply, ...supply, ...(scope === "missing" ? { spaceIds: ["unmatched"] } : scope === "none" ? { spaceIds: [] } : scope === "wrongUnit" ? { spaceIds: ["room"], unitId: "unknown" } : {}) });
      ctx.report("Load result", result.ok);
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:scope" });
  if (!result) throw new Error("No design-day result");
  return { ...result, output };
}

it.each(["empty", "missing", "none", "wrongUnit"] as const)("rejects %s space scope even when the calculator ran", async (scope) => {
  const res = await calculate(scope, true);
  expect(res.raw.ok).toBe(true);
  expect(res.issues).toContainEqual(expect.objectContaining({ severity: "error", message: expect.stringContaining("No spaces matched") }));
  expect(res.appliedLoadPoints).toBe(0);
  expect(res.ok).toBe(false);
});

it.each([true, false])("keeps warnings non-blocking with apply=%s", async (apply) => {
  const res = await calculate("room", apply);
  expect(res.issues.some(i => i.severity === "warning")).toBe(true);
  expect(res.ok).toBe(true);
  expect(res.spaces).toHaveLength(1);
  expect(res.appliedLoadPoints).toBe(apply ? 1 : 0);
});

it("saves each room's airflow with the supply air difference it was sized with", async () => {
  const res = await calculate("room", true, { supplyDeltaTF: 15, heatingSupplyDeltaTF: 30 });
  expect(res).toMatchObject({ supplyDeltaTF: 15, heatingSupplyDeltaTF: 30 });
  const commands = res.output.kind === "edits" ? res.output.batches.flatMap((b) => b.commands) : [];
  const load = commands.flatMap((c) => (c.type === "create_load" ? c.loads : []))[0];
  if (!load?.values) throw new Error("no load was saved");
  const saved = { basis: load.basis, source: load.source, values: load.values };
  expect(savedAirflowBasis(saved)).toMatchObject({ coolingSupplyDeltaTC: 8.3333, heatingSupplyDeltaTC: 16.6667 });
  expect(savedAirflowIsOutOfDate(saved)).toBe(false);
  // The sheet reads this channel before cfm, so both carry the airflow.
  expect(channelValueIn(load.values, THERMAL_WRITEBACK_CHANNELS.supplyAirflow, "cfm")).toBeCloseTo(load.values.cfm ?? 0, 1);
  // Five degrees less difference moves a third more air for the same load.
  const usual = await calculate("room", false);
  expect(res.coolingTotalBtuh).toBe(usual.coolingTotalBtuh);
  expect(res.supplyCfm).toBeGreaterThan(usual.supplyCfm);
});


it("saves the actual default differences before display rounding", async () => {
  const result = await calculate("room", true);
  const loads = result.output.kind === "edits" ? result.output.batches.flatMap(b => b.commands).flatMap(c => c.type === "create_load" ? c.loads : []) : [];
  const saved = loads[0];
  if (!saved?.values) throw new Error("missing design-day result");
  expect(savedAirflowBasis({ basis: saved.basis, source: saved.source, values: saved.values })).toMatchObject({ coolingSupplyDeltaTC: 11.1, heatingSupplyDeltaTC: 18.9 });
});
