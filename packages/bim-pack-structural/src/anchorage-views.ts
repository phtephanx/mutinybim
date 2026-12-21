// SPDX-License-Identifier: Apache-2.0
import { paperLengthText, type BimElement, type ClassPlanGraphicsRow, type ClassSolidPart, type ClassSolidsRow, type PlanGraphic, type Vec2 } from "@permitzip/bim-kernel";
import { ANCHOR_ASSEMBLY_CLASS, plateToPlan, readAnchorAssembly, type AnchorAssemblyInput, type RodPoint } from "./anchorage";

/**
 * What an anchor assembly draws, from the one stored record the schedules and
 * checks read, so plan, section, 3D and quantities cannot disagree:
 *
 * - 3D and sections: the plate as one prism and the rods as upright prisms
 *   (`ANCHOR_ASSEMBLY_BODY`). A section that cuts through a rod cuts its
 *   16-sided prism; the plate is a solid prism across its holes, which the
 *   rods fill (the hole's clearance round a rod is not drawn). The
 *   quantities do subtract the holes.
 * - Plan: the plate outline, each hole as a circle, each rod filled, and a tag
 *   with the plate mark, the rod count and the rod diameter.
 *
 * A record that does not state a drawable plate draws nothing rather than a guess.
 */

const ROD_SIDES = 16;

/** A circle as a regular polygon in plan, mm. */
function circle(c: Vec2, r: number, sides = ROD_SIDES): readonly Vec2[] {
  return Array.from({ length: sides }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / sides), y: c.y + r * Math.sin((2 * Math.PI * i) / sides) }));
}

const pos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

function finiteRods(a: AnchorAssemblyInput): readonly RodPoint[] {
  return (a.rods ?? []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

function plateCorners(center: Vec2, rotationDeg: number, w: number, d: number): readonly Vec2[] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => plateToPlan(center, rotationDeg, { x: sx! * w / 2, y: sy! * d / 2 }));
}

export const ANCHOR_ASSEMBLY_BODY: ClassSolidsRow = {
  classId: ANCHOR_ASSEMBLY_CLASS,
  label: "Base plate and anchor rods",
  solids(el, ctx) {
    const a = readAnchorAssembly(el);
    if (!a || !pos(a.plateWidthMm) || !pos(a.plateDepthMm) || !pos(a.plateThicknessMm)) return null;
    const offMm = el.kind === "component" && el.placement?.kind === "point" ? el.placement.offsetMm : 0;
    const bearing = ctx.floorMm + offMm;
    const parts: ClassSolidPart[] = [
      { shape: { form: "prism", category: "structure", role: "architecture", outline: plateCorners(a.center, a.rotationDeg, a.plateWidthMm, a.plateDepthMm), z0: bearing, z1: bearing + a.plateThicknessMm } },
    ];
    const rods = finiteRods(a);
    if (pos(a.rodDiameterMm) && pos(a.rodLengthMm) && pos(a.rodEmbedmentMm) && rods.length > 0) {
      const z0 = bearing - a.rodEmbedmentMm;
      const z1 = z0 + a.rodLengthMm;
      const r = a.rodDiameterMm / 2;
      parts.push({
        shape: {
          form: "prisms",
          category: "structure",
          role: "architecture",
          blocks: rods.map((p) => ({ outline: circle(plateToPlan(a.center, a.rotationDeg, p), r), z0, z1 })),
        },
      });
    }
    return parts;
  },
};

export const ANCHOR_ASSEMBLY_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: ANCHOR_ASSEMBLY_CLASS,
  label: "Base plate and anchor rods",
  planGraphics(el: BimElement, ctx) {
    const a = readAnchorAssembly(el);
    if (!a || !pos(a.plateWidthMm) || !pos(a.plateDepthMm)) return null;
    const out: PlanGraphic[] = [{ form: "polyline", points: plateCorners(a.center, a.rotationDeg, a.plateWidthMm, a.plateDepthMm), closed: true, pen: "medium" }];
    const rods = finiteRods(a);
    for (const p of rods) {
      const at = plateToPlan(a.center, a.rotationDeg, p);
      if (pos(a.holeDiameterMm)) out.push({ form: "arc", center: at, radiusMm: a.holeDiameterMm / 2, startDeg: 0, sweepDeg: 360, pen: "thin" });
      if (pos(a.rodDiameterMm)) out.push({ form: "polyline", points: circle(at, a.rodDiameterMm / 2), closed: true, pen: "medium", fill: "#222222" });
    }
    const mark = (el as { values?: Readonly<Record<string, unknown>> }).values?.["mark"];
    const text = [typeof mark === "string" && mark.trim() ? mark.trim() : null, rods.length > 0 && pos(a.rodDiameterMm) ? `(${rods.length}) \u00d8${paperLengthText(a.rodDiameterMm, ctx.unitSystem)} RODS` : null].filter((t): t is string => t !== null);
    if (text.length > 0 && ctx.discipline === "structure") {
      const off = Math.hypot(a.plateWidthMm, a.plateDepthMm) / 2 + Math.max(120, 1.5 * ctx.scale);
      text.forEach((t, i) => out.push({ form: "tag_place", at: { x: a.center.x + off * 0.7, y: a.center.y + off * 0.7 - i * Math.max(120, 2.4 * ctx.scale) }, rotationDeg: 0, text: t, heightMm: 2.0, anchor: "start", bold: i === 0 }));
    }
    return out;
  },
};
