// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, mechanical, runScript, sliceModel, units } from "../src";

beforeAll(() => installFirstPartyAddOns());

async function calculate(scope: "empty" | "missing" | "room", apply: boolean) {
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
      result = mechanical.designDayLoads(ctx, { apply, ...(scope === "missing" ? { spaceIds: ["unmatched"] } : {}) });
      ctx.report("Load result", result.ok);
    },
  });
  await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:scope" });
  if (!result) throw new Error("No design-day result");
  return result;
}

it.each(["empty", "missing"] as const)("rejects %s space scope even when the calculator ran", async (scope) => {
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
