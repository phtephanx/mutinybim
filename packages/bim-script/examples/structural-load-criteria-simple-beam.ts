// SPDX-License-Identifier: Apache-2.0
/**
 * Explicitly use one saved project criterion in the existing simple-beam calc.
 *
 * This read-only Showcase example uses a synthetic 40 psf floor-live value on
 * L2, an explicitly supplied 10 ft tributary width and the actual straight
 * Showcase beam bm-l2-b2. It confirms the simple-support idealization. Its
 * nominal 8 ft model span is 8.00197 ft after coordinate rounding; with
 * 400 plf the calc returns about 1,600.4 lbf end reactions and 3,202 lbf-ft
 * maximum moment. It includes no combination or self-weight.
 *
 * Run: npm run example -- structural-load-criteria-simple-beam --showcase
 */
import { defineScript, structural, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "service_catalog", "determination"], calc: ["struct.simple_beam"] },
  parameters: {},
  run(ctx) {
    if (!ctx.model.find("bm-l2-b2")) {
      ctx.report("Showcase example prerequisite", {
        status: "not_available",
        message: "This example needs the synthetic Showcase beam bm-l2-b2 and its saved L2 floor-live criterion. Run with --showcase; no beam or load is created by this script.",
      });
      return;
    }
    const result = structural.simpleBeamFromCriteria(ctx, {
      beamId: "bm-l2-b2",
      criterion: "floorLiveLoad",
      tributaryWidth: units.ft(10),
      supportCondition: "simply_supported",
    });
    const { calculation } = result;
    if (!calculation.ok) throw new Error(calculation.reason);

    const value = (key: string) => calculation.run.values.find((item) => item.key === key)?.value ?? null;
    ctx.report("User/agent-initiated simple-beam calculation", {
      beamId: result.beamId,
      level: result.levelName,
      criterion: result.criterion,
      source: result.criterionSource,
      areaLoad: `${result.areaLoadPsf} psf`,
      explicitTributaryWidth: `${result.tributaryWidthFt} ft`,
      derivedUniformLoad: `${result.lineLoadPlf} plf`,
      span: `${result.spanFt} ft`,
      startReaction: { value: value("start_reaction"), unit: "lbf" },
      endReaction: { value: value("end_reaction"), unit: "lbf" },
      maximumMoment: { value: value("max_moment"), unit: "lbf.ft" },
      governingLoadingStandard: result.governingLoadingStandard,
      assumptions: result.assumptions,
      calculationIssues: calculation.run.issues,
    });
    ctx.label(`Explicit ${result.criterion} check: ${result.lineLoadPlf} plf on ${result.spanFt} ft`);
  },
});
