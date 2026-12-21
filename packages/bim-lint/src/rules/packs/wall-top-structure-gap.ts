// SPDX-License-Identifier: Apache-2.0
import {
  elementMarkText, lengthText, organizationOf, phaseCoversOverlap, slabCutKinds, surfaceFaceKinds, surfaceFaceRow, unitSystemOf, wallHeadStations,
  type BimElement, type UnitSystem, type Wall, type WallHeadStation,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { verticalSpan, type Aabb } from "../../geometry/convex";
import { clip, feet } from "../format";
import type { LintElementKind, RuleContext, RuleDef } from "../registry";
import { finePositiveLength, ROUND_OFF_MM } from "./junction-measurements";

export const WALL_TOP_STRUCTURE_GAP = "wall-top-structure-gap";

const MM_PER_IN = 25.4;

function reads(): readonly LintElementKind[] {
  const set = activePackSet();
  return set.memo("lint.wall-top-structure-gap.reads", () => {
    const faced = surfaceFaceKinds(set).filter((kind) => surfaceFaceRow(kind, set)?.role !== "ceiling");
    // Faced kinds supply the slabs and roofs over a wall; beams and tees hang between; cutters change slab material.
    return [...new Set(["level", "organization", "beam", ...faced, ...slabCutKinds()])] as LintElementKind[];
  });
}

function gapText(mm: number, units: UnitSystem): string {
  const rounded = lengthText(mm, units);
  return rounded === lengthText(0, units) ? finePositiveLength(mm, units) : rounded;
}

function markOf(el: BimElement): string {
  return elementMarkText(el).trim() || el.id;
}

function structureWords(el: BimElement): string {
  if (el.kind === "slab") return `slab ${markOf(el)}`;
  const row = surfaceFaceRow(el.kind);
  return `${(row?.label ?? el.kind).toLowerCase()} ${markOf(el)}`;
}

/**
 * A beam or precast tee over the station between the wall top and the
 * structure: the wall stands under the member, not short of the slab. Read
 * each piece's vertical span at the axis and both faces. A sloping beam can
 * occupy the slot at one station and leave it open at the next.
 */
function underMember(ctx: RuleContext, wall: Wall, station: WallHeadStation): boolean {
  const across = station.probes;
  const low = station.wallTopMm;
  const high = station.structure.elevationMm;
  const box: Aabb = {
    min: { x: Math.min(...across.map((p) => p.x)), y: Math.min(...across.map((p) => p.y)), z: low },
    max: { x: Math.max(...across.map((p) => p.x)), y: Math.max(...across.map((p) => p.y)), z: high },
  };
  for (const body of ctx.bodiesNear(box)) {
    if (body.elementId !== null) {
      const beam = ctx.model.elements[body.elementId];
      // A later or removed member cannot hide an earlier or later gap.
      if (beam?.kind !== "beam" || !phaseCoversOverlap(organizationOf(ctx.model), beam, wall, station.structure.element)) continue;
    } else if (body.linkedKind !== "beam") continue;
    for (const piece of body.pieces()) {
      for (const p of across) {
        const span = verticalSpan(piece, p.x, p.y);
        if (span && span.lo < high - ROUND_OFF_MM && span.hi > low + ROUND_OFF_MM) return true;
      }
    }
  }
  return false;
}

/** An unbound wall top short of the structure over it. A top attached to a surface is wall-top-slab-clearance's and wall-junction-clearance's. */
export const wallTopStructureGapRule: RuleDef = {
  id: WALL_TOP_STRUCTURE_GAP,
  title: "A wall top stops short of the slab or flat roof over it",
  version: 1,
  pack: "coordination",
  severity: "warning",
  scope: "element",
  kinds: ["wall"],
  get reads() {
    return reads();
  },
  params: {
    min_gap_in: {
      type: "number", default: 0.5, unit: "in", min: 0, max: 12,
      description: "A gap up to this size between a wall top and the slab or roof over it is a fit-up allowance and is not reported.",
    },
    max_gap_in: {
      type: "number", default: 24, unit: "in", min: 1, max: 240,
      description: "A wall that stops more than this far under the slab or roof over it is taken as a deliberate low wall and is not reported.",
    },
  },
  run(ctx, wall) {
    if (wall.kind !== "wall") return;
    const minMm = Number(ctx.params.min_gap_in ?? 0.5) * MM_PER_IN;
    const maxMm = Number(ctx.params.max_gap_in ?? 24) * MM_PER_IN;
    if (!(maxMm > minMm)) return;
    let worst: WallHeadStation | null = null;
    for (const station of wallHeadStations(ctx.model, wall)) {
      if (!station.structureFlat || station.gapMm <= minMm + ROUND_OFF_MM || station.gapMm > maxMm + ROUND_OFF_MM) continue;
      if (worst && station.gapMm <= worst.gapMm) continue;
      if (underMember(ctx, wall, station)) continue;
      worst = station;
    }
    if (!worst) return;
    const units = unitSystemOf(ctx.model);
    const structure = worst.structure.element;
    const message = `Wall ${markOf(wall)} stops ${gapText(worst.gapMm, units)} short of the underside of ${structureWords(structure)} over it, ` +
      `${lengthText(worst.stationMm, units)} from its start. Attach its top to the structure above.`;
    ctx.emit({
      rule: WALL_TOP_STRUCTURE_GAP, severity: "warning", elementIds: [wall.id, structure.id], message: clip(message),
      at: { level: ctx.levelNameOf(wall), x_ft: feet(worst.point.x, 5), y_ft: feet(worst.point.y, 5), z_ft: feet(worst.wallTopMm, 5) },
    });
  },
};
