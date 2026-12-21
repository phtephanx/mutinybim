import { unitSystemOf, type Primitive, type Vec2, type ViewGraphicsRow } from "@permitzip/bim-kernel";
import { referenceElevationText, structuralAnnotationOf, structuralAnnotationViewSchema, STRUCTURAL_ANNOTATION_HINTS_KEY } from "./annotation-model";

/**
 * Reference top-of-steel markers on a framing plan: a circle with two opposite quarters filled, a shoulder line
 * with `TOS EL` above it and the elevation below it. Sized on paper, so the marker keeps its size at any scale.
 * A reference whose level is gone prints `?` under the line: an unresolved elevation is never drawn as zero.
 */

export const TOS_MARKER_RADIUS_MM = 1.8;
export const TOS_MARKER_SHOULDER_MM = 16;
export const TOS_MARKER_TEXT_MM = 2;

/** The marker's primitives at paper point `p` (the circle's centre), shoulder running right. */
export function tosMarkerPrimitives(p: Vec2, elevationText: string | null): Primitive[] {
  const r = TOS_MARKER_RADIUS_MM;
  const out: Primitive[] = [{ kind: "circle", at: p, r, pen: "medium" }];
  const quarter = (from: number): Vec2[] => {
    const pts: Vec2[] = [p];
    for (let i = 0; i <= 8; i++) {
      const t = ((from + (i * 90) / 8) * Math.PI) / 180;
      pts.push({ x: p.x + r * Math.cos(t), y: p.y + r * Math.sin(t) });
    }
    return pts;
  };
  out.push({ kind: "fill", points: quarter(0), grey: 0 }, { kind: "fill", points: quarter(180), grey: 0 });
  const end = { x: p.x + r + TOS_MARKER_SHOULDER_MM, y: p.y };
  out.push({ kind: "line", a: { x: p.x + r, y: p.y }, b: end, pen: "medium" });
  const mid = (p.x + r + end.x) / 2;
  out.push({ kind: "text", at: { x: mid, y: p.y - 0.8 }, text: "TOS EL", size: TOS_MARKER_TEXT_MM, anchor: "middle", bold: true });
  out.push({ kind: "text", at: { x: mid, y: p.y + 0.8 + TOS_MARKER_TEXT_MM }, text: elevationText ?? "?", size: TOS_MARKER_TEXT_MM, anchor: "middle", bold: true });
  return out;
}

export const STRUCTURAL_ANNOTATION_VIEW_GRAPHICS: ViewGraphicsRow = {
  id: "structural.annotation",
  label: "Structural annotation",
  hintsKey: STRUCTURAL_ANNOTATION_HINTS_KEY,
  order: 60,
  hintsSchema: structuralAnnotationViewSchema,
  draw(ctx, hints) {
    const record = structuralAnnotationOf(hints);
    if (!record?.references) return;
    const units = unitSystemOf(ctx.model);
    for (const ref of record.references) {
      ctx.prims.push(...tosMarkerPrimitives(ctx.toPaper(ref.at), referenceElevationText(ctx.model, ref, units)));
    }
  },
};
