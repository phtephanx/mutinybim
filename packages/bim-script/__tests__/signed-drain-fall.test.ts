/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, plumbing, routes, runScript, sliceModel, units, type DrainFallSpec, type DrainFallReport } from "../src";

installFirstPartyAddOns();

const basis = (drop: number) => ({ drop: units.in(drop), per: units.ft(12), source: "Synthetic " + drop });
async function review(options: Partial<DrainFallSpec> = {}, vertical = false, planResidualMm = 0, raised = false): Promise<DrainFallReport> {
  const model: ModelState = { modelId: "fall", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const reports: DrainFallReport[] = [];
  const def = defineScript({
    kind: "route", reads: { levels: true, kinds: ["run_segment"] }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const pipe = routes.along(ctx, {
        level, height: units.ft(raised ? 10 : 0), domain: "pipe", size: routes.pipe(units.in(4), "pvc"),
        system: { id: "fall-test", kind: "sanitary", name: "Test drain" },
        ...(vertical ? {
          points: [{ x: units.ft(700), y: units.ft(700) }, { x: units.mm(700 * 304.8 + planResidualMm), y: units.ft(700), height: units.ft(-3) }],
        } : {
          points: [{ x: units.ft(700), y: units.ft(700) }, { x: units.ft(raised ? 701 : 712), y: units.ft(700) }],
          slope: { rise: units.in(0.25), per: units.ft(1) }, flow: "with_points" as const,
        }),
      });
      const result = plumbing.drainFall(ctx, {
        segment: pipe.segment(1), upstream: "start", downstream: "end", ...options,
      });
      reports.push(result);
      ctx.report("Fall", result);
    },
  });
  await runScript(def, { slice: sliceModel(model, def.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:fall" });
  if (!reports[0]) throw new Error("Missing fall result");
  return reports[0];
}

it("reverses the sign when endpoint bindings change", async () => {
  const forward = await review();
  const backward = await review({ upstream: "end", downstream: "start" });
  expect(forward.modelledDropMm).toBeCloseTo(76.2);
  expect(forward.planMm).toBeCloseTo(3657.6);
  expect(backward.modelledRatio).toBeCloseTo(-3 / 144);
  expect(backward.modelledDropMm).toBeCloseTo(-76.2);
});

it("never substitutes a passing model slope for a missing or insufficient design", async () => {
  expect(await review({ minimum: basis(2) })).toMatchObject({ design: null, designAgainstMinimum: "unknown", modelAgainstDesign: "unknown" });
  expect(await review({ minimum: basis(2), design: basis(1) })).toMatchObject({ designAgainstMinimum: "short", modelAgainstDesign: "meets" });
  expect(await review({ minimum: basis(2), design: basis(4) })).toMatchObject({
    design: { source: "Synthetic 4" }, minimum: { source: "Synthetic 2" }, designAgainstMinimum: "meets", modelAgainstDesign: "short",
  });
});

it("matches equal ratios away from the origin without rounding a real shortage away", async () => {
  expect((await review({ design: basis(3) })).modelAgainstDesign).toBe("meets");
  expect((await review({ design: basis(3.00001) })).modelAgainstDesign).toBe("short");
});

it("preserves an exact quarter-inch fall over one foot at ten feet elevation", async () => {
  const result = await review({ design: basis(3) }, false, 0, true);
  expect(result).toMatchObject({ planMm: 304.8, modelledDropMm: 6.35, modelAgainstDesign: "meets" });
  expect((await review({ design: basis(3.00001) }, false, 0, true)).modelAgainstDesign).toBe("short");
});

it("reports a vertical drop without inventing a horizontal slope", async () => {
  expect(await review({ design: basis(1) }, true)).toMatchObject({ planMm: 0, modelledRatio: null, modelAgainstDesign: "unknown" });
});

it("keeps a kernel-plumb pipe with a small plan residual out of slope comparisons", async () => {
  const report = await review({ design: basis(1), minimum: basis(2) }, true, 0.005);
  expect(report.planMm).toBeCloseTo(0.005, 6);
  expect(report.modelledDropMm).toBeCloseTo(914.4);
  expect(report).toMatchObject({ modelledRatio: null, modelAgainstDesign: "unknown", designAgainstMinimum: "short" });
});

it("rejects ambiguous bindings, missing records and unsupported criteria", async () => {
  await expect(review({ downstream: "start" })).rejects.toThrow(/opposite/);
  await expect(review({ segment: "missing" })).rejects.toThrow(/pipe segment/);
  await expect(review({ design: { ...basis(2), source: " " } })).rejects.toThrow(/sourced design/);
  await expect(review({ minimum: { ...basis(2), per: units.mm(0) } })).rejects.toThrow(/sourced minimum/);
});
