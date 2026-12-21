import {
  areaConvexPieces, planOutlineProblem as outlineProblem, unionPlanOutlines as unionPolygons, planOutlineContains as containsPoint,
  PLAN_OUTLINE_SNAP_MM as SNAP_MM, signedPolygonArea, type Vec2,
} from "@permitzip/bim-kernel";

export { outlineProblem, unionPolygons, containsPoint, SNAP_MM };
export {
  unionPlanRegion as unionRegion, type PlanUnionResult as UnionResult, type PlanRegionResult as RegionResult,
  PLAN_OUTLINE_MIN_VERTICES as OUTLINE_MIN_VERTICES, PLAN_OUTLINE_MAX_VERTICES as OUTLINE_MAX_VERTICES,
  PLAN_OUTLINE_MIN_AREA_MM2 as MIN_AREA_MM2,
} from "@permitzip/bim-kernel";

/**
 * Polygon footprints for footings: reading, validating and joining an optional outline.
 *
 * A footing is a component whose plan is its `size` box turned by its rotation. It may also state an outline in
 * `struct.footing_outline`: a JSON list of [x, y] corners, mm, in the footing's own frame (relative to its position,
 * before its rotation). A footing without one is the rectangle it always was; this file is never read for it.
 * The outline is the footprint when stated. A footing made with one has its outline's bounding box as its `size`; a footing
 * changed by a join keeps the size it had (no command resizes a component) and every reader here takes its extent from the
 * outline, never `size`, so width and depth are read with `outlineExtent`.
 * Outlines are simple polygons only: no repeated corners, no crossing edges, no zero area. Concave is fine.
 */

export const FOOTING_OUTLINE_KEY = "struct.footing_outline";
/** The marks of footings a join absorbed, kept on the survivor as a record. */
export const FOOTING_JOINED_KEY = "struct.footing_joined_from";

export type Pt = Vec2;
export type OutlineRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly points: readonly Pt[] } | { readonly kind: "invalid"; readonly reason: string };

export const signedArea = signedPolygonArea;
export const polygonArea = (p: readonly Pt[]): number => Math.abs(signedArea(p));
export function perimeter(p: readonly Pt[]): number {
  const first = p[0];
  if (!first) return 0;
  return p.reduce((sum, q, i) => {
    const next = p[i + 1] ?? first;
    return sum + Math.hypot(next.x - q.x, next.y - q.y);
  }, 0);
}
export const boundsOf = (p: readonly Pt[]) => {
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

/** The stored outline of a footing's values: none, valid corners, or why the stored text can't be used. */
export function readFootingOutline(values: unknown): OutlineRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_OUTLINE_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored outline is not valid JSON" };
  }
  if (!Array.isArray(parsed) || !parsed.every((c) => Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number")) return { kind: "invalid", reason: "the stored outline is not a list of [x, y] corners" };
  const points = (parsed as [number, number][]).map(([x, y]) => ({ x, y }));
  const problem = outlineProblem(points);
  return problem ? { kind: "invalid", reason: problem } : { kind: "ok", points };
}

/** The outline as stored text: counter-clockwise, rounded to 0.001 mm. Throws in words for an invalid one. */
export function outlineText(points: readonly Pt[]): string {
  const problem = outlineProblem(points);
  if (problem) throw new Error(`This footing outline can't be used: ${problem}.`);
  const ccw = signedArea(points) < 0 ? [...points].reverse() : [...points];
  return JSON.stringify(ccw.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000]));
}

export const rotate = (p: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) };
};
/** A footing's local corner in world coordinates. */
export const toWorld = (local: Pt, position: Pt, rotationDeg: number): Pt => {
  const q = rotate(local, rotationDeg);
  return { x: position.x + q.x, y: position.y + q.y };
};
export const toLocal = (world: Pt, position: Pt, rotationDeg: number): Pt => rotate({ x: world.x - position.x, y: world.y - position.y }, -rotationDeg);

/** A footing's width and depth as its schedule reads them: the outline's bounding box when stated, else its size. */
export function outlineExtent(values: unknown, size: Pt): Pt {
  const o = readFootingOutline(values);
  if (o.kind !== "ok") return size;
  const b = boundsOf(o.points);
  return { x: b.maxX - b.minX, y: b.maxY - b.minY };
}

/* ---------- stepped bottoms ---------- */

/** A footing's steps: JSON list of `{ thicknessMm, outlines }`, shallowest first, corners in the footing's own frame. */
export const FOOTING_STEPS_KEY = "struct.footing_steps";
export const STEPS_MAX = 8;
export const STEPS_MAX_CORNERS = 400;
/** Two depths closer than this, mm, are one depth. */
export const STEP_MIN_DELTA_MM = 0.5;

/**
 * One depth of a footing with a stepped bottom. `outlines` is the part of the footprint that is AT LEAST `thicknessMm`
 * deep, as separate simple polygons (a deeper stretch at each end of a shallower one is two). The first step is the
 * whole footprint (the same polygon as `struct.footing_outline`) at the shallowest depth; every later step lies inside the
 * one before. Every footing's top is the same plane, so each step's concrete is the slab between its depth and the
 * next shallower one: nothing is counted twice and nothing is given a depth it does not have.
 */
export interface FootingStep {
  readonly thicknessMm: number;
  readonly outlines: readonly (readonly Pt[])[];
}
export type StepsRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly steps: readonly FootingStep[] } | { readonly kind: "invalid"; readonly reason: string };

/** Why these steps can't be used, in words; null when they can. */
export function stepsProblem(steps: readonly FootingStep[]): string | null {
  if (steps.length < 2) return "a stepped bottom needs at least two depths";
  if (steps.length > STEPS_MAX) return `a stepped bottom takes at most ${STEPS_MAX} depths, and this has ${steps.length}`;
  let corners = 0;
  for (const [i, step] of steps.entries()) {
    if (!Number.isFinite(step.thicknessMm) || !(step.thicknessMm > 0)) return `depth ${i + 1} is not a positive thickness`;
    const prior = steps[i - 1];
    if (prior && !(step.thicknessMm - prior.thicknessMm >= STEP_MIN_DELTA_MM)) return `depth ${i + 1} is not deeper than depth ${i}`;
    if (step.outlines.length === 0) return `depth ${i + 1} has no footprint`;
    if (i === 0 && step.outlines.length !== 1) return "the shallowest depth is the whole footprint, which is one polygon";
    for (const [j, o] of step.outlines.entries()) {
      corners += o.length;
      const why = outlineProblem(o);
      if (why) return `depth ${i + 1}, piece ${j + 1}: ${why}`;
    }
    for (const [a, first] of step.outlines.entries()) {
      for (const [b, second] of step.outlines.entries()) {
        if (b <= a) continue;
        const r = unionPolygons(first, second);
        if (r.ok) return `depth ${i + 1}: pieces ${a + 1} and ${b + 1} overlap or share an edge, so they are one piece`;
        if (r.reason === "invalid" || r.reason === "hole") return `depth ${i + 1}: pieces ${a + 1} and ${b + 1} can't sit together (${r.message})`;
      }
    }
    if (prior) {
      const above = prior.outlines;
      // Corners alone can miss a bridge across a notch or between two disconnected pieces.
      for (const o of step.outlines) {
        const outside = areaConvexPieces(o, above).reduce((sum, piece) => sum + polygonArea(piece), 0);
        if (outside > SNAP_MM * perimeter(o) || o.some((q) => !above.some((u) => containsPoint(u, q, SNAP_MM)))) return `depth ${i + 1} reaches outside the shallower depth above it`;
      }
    }
  }
  if (corners > STEPS_MAX_CORNERS) return `the steps have ${corners} corners in all, over the ${STEPS_MAX_CORNERS} allowed`;
  return null;
}

/** The stored steps of a footing's values: none, valid steps, or why the stored text can't be used. */
export function readFootingSteps(values: unknown): StepsRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_STEPS_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored steps are not valid JSON" };
  }
  const corner = (c: unknown): c is [number, number] => Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number";
  if (!Array.isArray(parsed) || !parsed.every((s) => s && typeof s === "object" && typeof (s as { thicknessMm?: unknown }).thicknessMm === "number" && Array.isArray((s as { outlines?: unknown }).outlines) && (s as { outlines: unknown[] }).outlines.every((o) => Array.isArray(o) && o.every(corner)))) {
    return { kind: "invalid", reason: "the stored steps are not a list of { thicknessMm, outlines }" };
  }
  const steps: FootingStep[] = (parsed as { thicknessMm: number; outlines: [number, number][][] }[]).map((s) => ({ thicknessMm: s.thicknessMm, outlines: s.outlines.map((o) => o.map(([x, y]) => ({ x, y }))) }));
  const problem = stepsProblem(steps);
  return problem ? { kind: "invalid", reason: problem } : { kind: "ok", steps };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Steps as stored text: pieces counter-clockwise, rounded to 0.001 mm. Throws in words for steps that can't be used. */
export function stepsText(steps: readonly FootingStep[]): string {
  const problem = stepsProblem(steps);
  if (problem) throw new Error(`These footing steps can't be used: ${problem}.`);
  return JSON.stringify(steps.map((s) => ({ thicknessMm: r3(s.thicknessMm), outlines: s.outlines.map((o) => (signedArea(o) < 0 ? [...o].reverse() : [...o]).map((p) => [r3(p.x), r3(p.y)])) })));
}

/** The footing's concrete, mm³: each depth's slab (its depth less the shallower one's) over the area that deep. Exact; counts nothing twice. */
export function stepsVolumeMm3(steps: readonly FootingStep[]): number {
  let volume = 0;
  let above = 0;
  for (const s of steps) {
    volume += s.outlines.reduce((a, o) => a + polygonArea(o), 0) * (s.thicknessMm - above);
    above = s.thicknessMm;
  }
  return volume;
}

/** The deepest bottom of a stepped footing, mm below its top. */
export function stepsDeepestMm(steps: readonly FootingStep[]): number {
  const deepest = steps[steps.length - 1];
  if (!deepest) throw new Error("A stepped footing has no depths.");
  return deepest.thicknessMm;
}
