// SPDX-License-Identifier: Apache-2.0
import {
  fineLengthText, lengthText, measureRoofJunctionClearance, surfaceBoundPlacement, surfaceFaceKinds, surfaceFaceRow,
  uncoveredRoofSpans, unitSystemOf, type BimElement, type RoofJunctionWitness, type RoofUncoveredSpan, type SurfaceBinding,
  type UnitSystem, type Vec2, type Wall,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { clip, feet } from "../format";
import type { LintElementKind, RuleContext, RuleDef } from "../registry";
import { clearanceWitnesses, finePositiveLength, ROUND_OFF_MM } from "./junction-measurements";

const TARGET = "wall-junction-target";
const COVERAGE = "wall-junction-coverage";
const CLEARANCE = "wall-junction-clearance";
type RuleId = typeof TARGET | typeof COVERAGE | typeof CLEARANCE;

function coverageMessage({ startMm, endMm }: RoofUncoveredSpan, count: number, units: UnitSystem): string {
  const spanMm = endMm - startMm;
  let miss = lengthText(spanMm, units);
  let from = lengthText(startMm, units);
  let to = lengthText(endMm, units);
  if (miss === lengthText(0, units) || from === to) {
    miss = finePositiveLength(spanMm, units);
    from = fineLengthText(startMm, units);
    to = fineLengthText(endMm, units);
  }
  const location = from === to ? `near station ${from}` : `stations ${from}–${to}`;
  const longest = count > 1 ? `, longest of ${count} spans` : "";
  return `Bound roof misses ${miss} of the wall top in plan (${location}${longest}).`;
}

function junctionReads(): readonly LintElementKind[] {
  const set = activePackSet();
  return set.memo("lint.wall-junction.reads", () => {
    const roofs = surfaceFaceKinds(set).filter((kind) => surfaceFaceRow(kind, set)?.role === "roof");
    // Surface rows supply the installed roof kinds. The wall level locates the plan marker.
    return ["level", ...roofs] as LintElementKind[];
  });
}

function emitFinding(ctx: RuleContext, rule: RuleId, wall: Wall, roofId: string, point: Vec2, markerMm: number, message: string): void {
  ctx.emit({
    rule, severity: "warning", elementIds: [wall.id, roofId], message: clip(message),
    at: { level: ctx.levelNameOf(wall), x_ft: feet(point.x, 5), y_ft: feet(point.y, 5), z_ft: feet(markerMm, 5) },
  });
}

function emitPlanFinding(ctx: RuleContext, rule: RuleId, wall: Wall, roofId: string, point: Vec2, message: string): void {
  const level = wall.placement?.kind === "line" ? ctx.model.elements[wall.placement.levelId] : undefined;
  const markerMm = level?.kind === "level" && Number.isFinite(level.elevationMm) ? level.elevationMm : 0;
  emitFinding(ctx, rule, wall, roofId, point, markerMm, message);
}

/** Keep a positive distance visible when the model's ordinary dimensions round it to zero. */
function clearanceLength(mm: number, units: UnitSystem): string {
  const rounded = lengthText(mm, units);
  if (mm === 0 || rounded !== lengthText(0, units)) return rounded;
  return finePositiveLength(mm, units);
}

function relativeHeight(mm: number, units: UnitSystem): string {
  if (Math.abs(mm) <= ROUND_OFF_MM) return lengthText(0, units);
  return `${clearanceLength(Math.abs(mm), units)} ${mm < 0 ? "below" : "above"}`;
}

function clearanceMessage(witnesses: readonly RoofJunctionWitness[], marker: RoofJunctionWitness, binding: SurfaceBinding, units: UnitSystem): string {
  if (witnesses.some(w => w.offAxis)) {
    const offset = binding.offsetMm ?? 0;
    const position = (w: RoofJunctionWitness) => {
      const location = w.offAxis ? "at the roof edge" : "on the wall axis";
      return `${relativeHeight(offset - w.deltaMm, units)} ${location}, station ${clearanceLength(w.stationMm, units)}`;
    };
    const intro = `Wall top relative to roof ${binding.face ?? "underside"} (intended ${relativeHeight(offset, units)}). Measured `;
    const all = `${intro}${witnesses.map(position).join(" and ")}.`;
    if (witnesses.length < 2 || clip(all) === all) return all;
    // Both positions do not fit in one message. Keep the larger deviation, where the marker is, and say which way the other goes.
    return `${intro}${position(marker)}; too ${marker.deltaMm > 0 ? "high" : "low"} elsewhere.`;
  }
  const deviations = witnesses.map(w => `${relativeHeight(-w.deltaMm, units)} at station ${clearanceLength(w.stationMm, units)}`);
  return `Wall top is ${deviations.join(" and ")} (roof height with saved offset).`;
}

function checkVerticalClearance(ctx: RuleContext, wall: Wall, roof: BimElement, binding: SurfaceBinding): void {
  const result = clearanceWitnesses(measureRoofJunctionClearance(ctx.model.elements, wall, roof), ctx.config.tolerance_in);
  if (!result) return;
  const { marker, witnesses } = result;
  emitFinding(ctx, CLEARANCE, wall, roof.id, marker.point, marker.wallTopMm, clearanceMessage(witnesses, marker, binding, unitSystemOf(ctx.model)));
}

function junctionRule(id: RuleId, title: string): RuleDef {
  return {
    id, title, version: 1, pack: "coordination", severity: "warning", scope: "element", kinds: ["wall"],
    get reads() { return junctionReads(); },
    run(ctx, wall) {
      if (wall.kind !== "wall") return;
      const binding = surfaceBoundPlacement(wall)?.topSurface;
      if (!binding?.elementId || (binding.to !== "roof" && binding.to !== "structure")) return;

      const roofId = binding.elementId;
      const roof = ctx.model.elements[roofId];
      if (id === TARGET) {
        // A missing generic structure record might have been a slab or deck. A named roof is explicit.
        if (!roof && binding.to === "roof") {
          emitPlanFinding(ctx, id, wall, roofId, wall.start, "The wall top refers to a missing roof. Choose its intended roof.");
        }
        return;
      }

      if (!roof) return;
      if (id === CLEARANCE) {
        checkVerticalClearance(ctx, wall, roof, binding);
        return;
      }
      const surface = surfaceFaceRow(roof.kind);
      if (surface?.role !== "roof") return;
      const outline = surface.footprint(roof, ctx.model.elements);
      if (!outline || outline.length < 3) return;

      const dx = wall.end.x - wall.start.x;
      const dy = wall.end.y - wall.start.y;
      const length = Math.hypot(dx, dy);
      if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(wall.thickness) || wall.thickness <= 0) return;
      const toleranceMm = ctx.config.tolerance_in * 25.4;
      const spans = uncoveredRoofSpans(wall.start, wall.end, wall.thickness, outline)
        .filter((span) => span.endMm - span.startMm > toleranceMm);
      const longest = spans.reduce<(typeof spans)[number] | undefined>((best, span) =>
        !best || span.endMm - span.startMm > best.endMm - best.startMm ? span : best, undefined);
      if (!longest) return;

      const stationFraction = (longest.startMm + longest.endMm) / (2 * length);
      const point = { x: wall.start.x + dx * stationFraction, y: wall.start.y + dy * stationFraction };
      const message = coverageMessage(longest, spans.length, unitSystemOf(ctx.model));
      emitPlanFinding(ctx, id, wall, roofId, point, message);
    },
  };
}

export const wallJunctionRules: readonly RuleDef[] = [
  junctionRule(TARGET, "A wall's explicitly bound roof is missing"),
  junctionRule(COVERAGE, "A wall's bound roof stops short of the wall in plan"),
  junctionRule(CLEARANCE, "A wall top differs from its intended roof height"),
];
