import type { Ceiling } from "../ceilings/types";
import type { SectionCut } from "../documents";
import { add, scale, segmentSpansInOutline, sub, tiltedZ, unit } from "../geometry";
import { readSlabEdgeThickenings } from "../placement/slab-edge-thickening";
import { slabTop } from "../placement/slab-top";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";

/** A hosted cloud draws and picks only where the section crosses its interior, with no invented thickness. */
export function ceilingSectionCuts(model: ModelState, view: ViewElement, el: Ceiling, look: Vec2 | null): { a: Vec2; b: Vec2 }[] {
  const cut = view.props?.section;
  if (view.viewType !== "section" || !cut || !look || !el.spaceId || el.form !== "cloud" ||
      el.slope || el.holes?.length || el.outline.length !== 4) return [];
  const host = model.elements[el.spaceId];
  const level = model.elements[el.levelId];
  if (host?.kind !== "space" || host.levelId !== el.levelId || level?.kind !== "level") return [];
  const sides = el.outline.map((q) => (q.x - cut.start.x) * look.x + (q.y - cut.start.y) * look.y);
  if (!sides.some((s) => s < -1e-6) || !sides.some((s) => s > 1e-6)) return [];
  const y = level.elevationMm + el.heightMm;
  return segmentSpansInOutline(el.outline, cut.start, cut.end).map(([s0, s1]) => ({ a: { x: s0, y }, b: { x: s1, y } }));
}

/** Section fills of the floor and its thickened edges, in the cut's distance/elevation frame. */
export function slabSectionCuts(el: Extract<BimElement, { kind: "slab" }>, cut: SectionCut, slabFloor: number): Vec2[][] {
  const axis = unit(sub(cut.end, cut.start));
  const polygons: Vec2[][] = [];
  // A sloped floor (a ramp) cuts as a sloped band: its top is read from the one plane at each end of the cut.
  const plane = slabTop(el);
  const topAt = (s: number): number => slabFloor + tiltedZ(plane.topMm, plane.tilt, add(cut.start, scale(axis, s)));
  const holes = el.placement?.kind === "area" ? el.placement.holes : undefined;
  for (const [s0, s1] of segmentSpansInOutline(el.outline, cut.start, cut.end, holes)) {
    const t0 = topAt(s0);
    const t1 = topAt(s1);
    polygons.push([{ x: s0, y: t0 - el.thickness }, { x: s1, y: t1 - el.thickness }, { x: s1, y: t1 }, { x: s0, y: t0 }]);
  }
  // Its turned-down edges cut below its underside: where the line crosses a band, a plumb-deep block (a taper narrows toward its bottom).
  for (const r of readSlabEdgeThickenings(el).resolved) {
    const tops = segmentSpansInOutline(r.topPlan, cut.start, cut.end);
    const bottoms = segmentSpansInOutline(r.bottomPlan, cut.start, cut.end);
    tops.forEach(([s0, s1], k) => {
      const [c0, c1] = (bottoms.length === tops.length ? bottoms[k] : undefined) ?? [s0, s1];
      const under = (s: number) => topAt(s) - el.thickness;
      polygons.push([{ x: s0, y: under(s0) }, { x: s1, y: under(s1) }, { x: c1, y: under(c1) - r.thickening.depthMm }, { x: c0, y: under(c0) - r.thickening.depthMm }]);
    });
  }
  return polygons;
}
