// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf } from "@permitzip/bim-kernel";
import { recordedProvisionSet } from "@permitzip/bim-calc";
import { clip, feet, type RuleDef } from "@permitzip/bim-lint";
import { energyCodeProject, energyCodeUnitOf, evaluateEnergyCode } from "../energy-code/read-units";
import { ENERGY_CODE_SCOPE } from "../energy-code/vocabulary";

const RULE = "energy-code-option-missing";

/**
 * A unit past an energy-code threshold without the option it brings in, for
 * the provisions the project's code marks `warn`. The code is the project's
 * code of record: with none recorded, or one that isn't held here, the rule
 * says nothing. It also says nothing when the rated capacity or the site's
 * climate zone isn't stated: an unknown is for the calc's report, not a
 * warning on every early model.
 */
export const energyCodeOptionRule: RuleDef = {
  id: RULE,
  version: 1,
  pack: "systems",
  severity: "warning",
  title: "A unit is past an energy-code threshold without the option it requires",
  scope: "element",
  kinds: ["part"],
  // The code of record and saved codes set the limits; zones and rooms carry the crowding.
  reads: ["determination", "service_catalog", "zone", "space"],
  limits: "the project's energy code of record: mechanical.energyCode(ctx), changed with mechanical.saveEnergyCode",
  partialModelReadIssue(_model, scope) {
    const missing = ["part", "part_type", "zone", "space", "level", "determination", "service_catalog"].filter((kind) => !scope.holdsAll(kind));
    return missing.length ? `To check energy-code options, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
  },
  run(ctx, el) {
    if (el.kind !== "part") return;
    const code = ctx.once(`${RULE}.code`, () => recordedProvisionSet(ctx.model, ENERGY_CODE_SCOPE));
    if (!code.ok) return;
    const unit = energyCodeUnitOf(ctx.model, el);
    if (!unit || "skipped" in unit) return;
    const project = ctx.once(`${RULE}.project`, () => energyCodeProject(ctx.model));
    const short = (evaluateEnergyCode(code.set, [unit], project, { warnOnly: true }).items[0]?.results ?? []).filter((c) => c.requirement === "required" && c.provided !== "yes");
    if (short.length === 0) return;
    const { cooling } = unit.data;
    const size = cooling.kind === "rated" ? ` (${Math.round(cooling.btuh).toLocaleString("en-US")} Btu/h)` : "";
    const list = short.map((c) => `${c.short}${c.provided === "no" ? "" : " (not stated)"}`);
    const { x, y } = el.position;
    ctx.emit({
      rule: RULE,
      severity: "warning",
      elementIds: [el.id],
      at: { level: ctx.levelNameOf(el), x_ft: feet(x), y_ft: feet(y), z_ft: feet(el.offsetMm + levelElevationOf(ctx.model.elements, el.levelId)) },
      message: clip(`${unit.label}${size} needs under ${code.set.set.label}: ${list.join(", ")}.`),
      fix: { tool: "bim_run_script", hint: "mechanical.energyCodeCheck gives each section and reason; state the option with PartBuilder.energyCodeData" },
    });
  },
};
