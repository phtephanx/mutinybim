// SPDX-License-Identifier: Apache-2.0
import { unitSystemOf } from "@permitzip/bim-kernel";
import type { BimElement, ModelState } from "@permitzip/bim-kernel/types";
import type { RuleContext, RuleDef } from "@permitzip/bim-pack/runtime";
import { isPedestal } from "./frame";
import { allAnchorFindings, readAnchorAssembly, type FindingSeverity } from "./anchorage";

/**
 * Anchor assembly checks, as two rules under their own ids so an accepted
 * warning (a plate wider than its pedestal) can never hide an error (two rods
 * in one place). Both read the stored assembly through the same function the
 * `anchorage` script kit and the schedule's check column use, so a script, the
 * editor and a schedule cannot disagree. They check geometry and references
 * only; neither compares a value with a capacity or a code minimum.
 */

export const ANCHOR_GEOMETRY_RULE_ID = "struct.anchor_assembly_geometry";
export const ANCHOR_REVIEW_RULE_ID = "struct.anchor_assembly_review";

const FT = 304.8;

function runFor(severity: FindingSeverity, rule: string) {
  return (ctx: RuleContext, el: BimElement): void => {
    const a = readAnchorAssembly(el);
    if (!a) return;
    const level = el.kind === "component" && el.placement?.kind === "point" ? el.placement.levelId : undefined;
    const at = { level: level ?? "", x_ft: a.center.x / FT, y_ft: a.center.y / FT, z_ft: 0 };
    for (const f of allAnchorFindings(el, ctx.model.elements, unitSystemOf(ctx.model))) {
      if (f.severity !== severity) continue;
      ctx.emit({
        rule,
        severity,
        elementIds: [el.id],
        at,
        message: f.message.slice(0, 160),
        fix: { tool: "bim_run_script", hint: "Change the assembly with anchorage.update, or fix the element it names" },
      });
    }
  };
}

/** The elements an assembly names: a change to one rechecks the assembly, a deleted one included. */
const dependencyIds = (model: ModelState, el: BimElement): readonly string[] => {
  const a = readAnchorAssembly(el);
  if (!a) return [];
  const ids = [a.columnId, a.supportId].filter((id): id is string => id !== null);
  const host = a.supportId ? model.elements[a.supportId] : undefined;
  if (host?.kind === "component" && isPedestal(host) && host.typeId) ids.push(host.typeId);
  return ids;
};

export const anchorGeometryRule = (pack: string): RuleDef => ({
  id: ANCHOR_GEOMETRY_RULE_ID,
  version: 1,
  pack,
  severity: "error",
  title: "Base plate and anchor rod geometry that cannot be built: non-positive sizes, a hole smaller than its rod, rods off or overlapping, embedment longer than the rod, a count that does not match, or a reference to nothing",
  scope: "element",
  kinds: ["component"],
  // The named column and pedestal can be any kind: dependencyIds names them, so a deleted one reruns the check.
  dependencyIds,
  limits: "Geometry and references only. It does not compare any value with a capacity, an edge distance minimum or a code.",
  run: runFor("error", ANCHOR_GEOMETRY_RULE_ID),
});

export const anchorReviewRule = (pack: string): RuleDef => ({
  id: ANCHOR_REVIEW_RULE_ID,
  version: 2,
  pack,
  severity: "warning",
  title: "Base plate larger than the pedestal or footing it names, a column that overhangs its plate, or a rod that does not project",
  scope: "element",
  kinds: ["component"],
  dependencyIds,
  limits: "Geometry only: a plate wider than its pedestal is allowed, so it is a warning to look at, not an error.",
  run: runFor("warning", ANCHOR_REVIEW_RULE_ID),
});
