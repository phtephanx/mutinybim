import { z } from "zod";
import { drawRunFitting, drawRunSegment, graphicSegments, levelOf, partPlanOutline, planGraphicsContext, planGraphicsOf, type BimElement, type ModelState, type RunFitting, type RunSegment, type Vec2 } from "@permitzip/bim-kernel";
import { MAX_TOUCHED_IDS, type ScriptApprovalPlan } from "@permitzip/bim-mcp";

const MAX_RECORDS = 24;
const MAX_LEVELS = 4;
const MAX_SEGMENTS = 384;
export const PLAN_VIEW_WIDTH = 640;
export const PLAN_VIEW_HEIGHT = 360;
const CANVAS = { width: PLAN_VIEW_WIDTH, height: PLAN_VIEW_HEIGHT, inset: 20 };
type Segment = readonly [Vec2, Vec2];
type Shape = { readonly level: string; readonly segments: readonly Segment[] };
type Strokes = { before: Segment[]; after: Segment[]; unchanged: Segment[] };
type Panels = ReadonlyMap<string, Strokes>;

function circle(center: Vec2, radius: number): Segment[] {
  const points = Array.from({ length: 16 }, (_, i) => {
    const angle = 2 * Math.PI * i / 16;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
  return points.map((a, i) => [a, points[(i + 1) % points.length]!] as const);
}

// Use the sheet's physical outlines without labels or view-wide schematic gaps.
function runOutline(model: ModelState, el: RunSegment | RunFitting): Segment[] {
  const segments: Segment[] = [];
  const options = { detail: "fine", showInsulation: false, verticalProfile: true } as const;
  // Stop even a single oversized symbol at the review limit. Never return
  // a partial outline as evidence for a changed element.
  const overflow = new Error("Too many lines for the review");
  const line = (a: Vec2, b: Vec2) => {
    if (segments.length === MAX_SEGMENTS) throw overflow;
    segments.push([a, b]);
  };
  try {
    if (el.kind === "run_fitting") {
      if (el.ports.length > MAX_SEGMENTS) return [];
      drawRunFitting(model, el, line, false, 48, options);
    } else {
      if (el.branches.length > MAX_SEGMENTS || (el.flex?.path.length ?? 0) > MAX_SEGMENTS) return [];
      drawRunSegment(model, el, line, null, 48, options);
    }
  } catch (error) {
    if (error === overflow) return [];
    throw error;
  }
  return segments;
}

function shape(model: ModelState, el: BimElement | undefined): Shape | undefined {
  if (!el || (el.kind !== "part" && el.kind !== "wall" && el.kind !== "beam" && el.kind !== "column" && el.kind !== "run_segment" && el.kind !== "run_fitting")) return undefined;
  // Use only known physical plan representations. The review never pictures model
  // notes, arbitrary drawing text or user-authored render contents.
  const level = levelOf(model.elements, el)?.id;
  if (!level || (el.kind === "part" && el.planned)) return undefined;
  let segments: Segment[];
  if (el.kind === "part") {
    segments = partPlanOutline(model, el, { scale: 48 }).outline.flatMap<Segment>((piece) => piece.kind === "seg" ? [[piece.a, piece.b]] : circle(piece.c, piece.r));
  } else if (el.kind === "run_segment" || el.kind === "run_fitting") {
    segments = runOutline(model, el);
  } else {
    // Long storefronts may generate one group of mullion lines per metre.
    // Do not lay out a kilometre of them to prepare this small review.
    if ((el.kind === "wall" || el.kind === "beam") && Math.hypot(el.start.x - el.end.x, el.start.y - el.end.y) > 400_000) return undefined;
    const graphics = planGraphicsOf(el, planGraphicsContext(model, { scale: 48, levelId: level, detail: "medium", drawing: "view" }));
    segments = graphics?.flatMap(graphicSegments) ?? [];
  }
  if (!segments.length || segments.length > MAX_SEGMENTS || segments.some(([a, b]) => [a.x, a.y, b.x, b.y].some((n) => !Number.isFinite(n) || Math.abs(n) > 1e12))) return undefined;
  return { level, segments };
}

function serializePanels(panels: Panels, before: ModelState, after: ModelState): ScriptApprovalPlan["panels"] {
  return [...panels].map(([id, layers], i) => {
    // All three layers share one transform so position and scale don't jump
    // when the person switches from the old to the new checked result.
    const points = [...layers.before, ...layers.after, ...layers.unchanged].flat();
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const loX = Math.min(...xs), hiX = Math.max(...xs), loY = Math.min(...ys), hiY = Math.max(...ys);
    const scale = Math.min((CANVAS.width - 2 * CANVAS.inset) / Math.max(hiX - loX, 1), (CANVAS.height - 2 * CANVAS.inset) / Math.max(hiY - loY, 1));
    const centerXmm = (loX + hiX) / 2, centerYmm = (loY + hiY) / 2;
    const coord = (p: Vec2) => `${(CANVAS.width / 2 + (p.x - centerXmm) * scale).toFixed(2)} ${(CANVAS.height / 2 - (p.y - centerYmm) * scale).toFixed(2)}`;
    const path = (lines: readonly Segment[]) => lines.map(([a, b]) => `M${coord(a)}L${coord(b)}`).join("");
    const level = after.elements[id] ?? before.elements[id];
    return {
      level: (level?.kind === "level" ? level.name : `Plan level ${i + 1}`).slice(0, 100),
      before: path(layers.before), after: path(layers.after), unchanged: path(layers.unchanged),
      worldBasis: { centerXmm, centerYmm, mmPerUnit: 1 / scale },
    };
  });
}

/** Linework only, from the checked base and result. No model, image or file is saved. */
export function buildScriptApprovalPlan(before: ModelState, after: ModelState, changedIds: readonly string[]): ScriptApprovalPlan | undefined {
  const panels = new Map<string, Strokes>();
  let omitted = Math.max(0, changedIds.length - MAX_RECORDS);
  let remaining = MAX_SEGMENTS;
  function layer(s: Shape, k: keyof Strokes): void {
    const p = panels.get(s.level) ?? { before: [], after: [], unchanged: [] };
    p[k].push(...s.segments);
    panels.set(s.level, p);
  }
  for (const id of changedIds.slice(0, MAX_RECORDS)) {
    const old = before.elements[id], next = after.elements[id];
    const a = shape(before, old), b = shape(after, next);
    // Never draw an unsupported side as though it were a deletion/addition.
    if ((!a && old) || (!b && next) || (!a && !b)) { omitted++; continue; }
    const same = a && b && a.level === b.level && JSON.stringify(a.segments) === JSON.stringify(b.segments);
    const size = (a?.segments.length ?? 0) + (same ? 0 : (b?.segments.length ?? 0));
    const newLevels = new Set([a?.level, b?.level].filter((level) => level !== undefined && !panels.has(level)));
    if (size > remaining || panels.size + newLevels.size > MAX_LEVELS) { omitted++; continue; }
    remaining -= size;
    if (same) layer(a, "unchanged");
    else {
      if (a) layer(a, "before");
      if (b) layer(b, "after");
    }
  }
  return panels.size ? { omitted, panels: serializePanels(panels, before, after) } : undefined;
}

export interface ApprovalPlanEvidence {
  readonly format: "script-plan/v1";
  readonly baseRevision: number;
  readonly plan: ScriptApprovalPlan;
  /** What the change touches and reads (#1401): a later change elsewhere on the same model or branch leaves it approvable. Absent: any later change makes it stale. */
  readonly touchedIds?: readonly string[];
}

/** Touched ids a waiting plan keeps (the tool server sends at most this many). */
export const MAX_PLAN_TOUCHED_IDS = MAX_TOUCHED_IDS;

const path = z.string().refine(s => s.length <= MAX_SEGMENTS * 40 && /^(?:M\d{1,3}\.\d{2} \d{1,3}\.\d{2}L\d{1,3}\.\d{2} \d{1,3}\.\d{2})*$/.test(s));
const coordinate = z.number().min(-1e12).max(1e12);
const panel = z.looseObject({
  level: z.string().max(100), before: path, after: path, unchanged: path,
  worldBasis: z.looseObject({ centerXmm: coordinate, centerYmm: coordinate, mmPerUnit: z.number().positive().max(1e10) }).optional(),
});
// Reject oversized lists before inspecting every saved panel or touched id.
function boundedList<T extends z.ZodType>(item: T, max: number) {
  return z.unknown().refine(value => Array.isArray(value) && value.length <= max).pipe(z.array(item));
}
const evidence: z.ZodType<ApprovalPlanEvidence> = z.looseObject({
  format: z.literal("script-plan/v1"), baseRevision: z.int(),
  plan: z.looseObject({ omitted: z.int().nonnegative(), panels: boundedList(panel, MAX_LEVELS).refine(rows => rows.length > 0) }),
  touchedIds: boundedList(z.string().min(1).max(200), MAX_PLAN_TOUCHED_IDS).optional(),
});

/** A bounded, server-authored review payload in the existing approval row. */
export function approvalPlanEvidence(value: unknown): ApprovalPlanEvidence | undefined {
  return evidence.safeParse(value).data;
}

/**
 * Where a waiting plan stands against the model or branch it would change
 * (#1401): `current` (nothing landed since), `rebased` (later changes touch
 * none of its ids, so it stays approvable and the assistant's retry re-checks
 * it on the latest revision), `conflict` (a later change touched its ids) or
 * `stale` (the model is gone or the plan carries no ids to compare).
 */
export type ApprovalStanding =
  | { readonly state: "current" }
  | { readonly state: "rebased"; readonly onto: number; readonly later: number }
  | { readonly state: "conflict"; readonly onto: number; readonly ids: readonly string[] }
  | { readonly state: "stale" };

/** Whether a standing still lets the person approve. */
export function standingAllowsApproval(standing: ApprovalStanding): boolean {
  return standing.state === "current" || standing.state === "rebased";
}

/** Compare a waiting plan with what landed since its base revision. `changesSince` reads only the changesets after that revision. */
export async function approvalStanding(
  review: ApprovalPlanEvidence,
  modelId: string,
  head: { readonly modelId: string; readonly revision: number } | null,
  changesSince: (revision: number) => Promise<readonly { readonly revision: number; readonly elements: readonly { readonly id: string }[]; readonly removedIds?: readonly string[] }[] | null>,
): Promise<ApprovalStanding> {
  if (!head || head.modelId !== modelId || head.revision < review.baseRevision) return { state: "stale" };
  if (head.revision === review.baseRevision) return { state: "current" };
  if (!review.touchedIds?.length) return { state: "stale" };
  const touched = new Set(review.touchedIds);
  const hit = new Set<string>();
  const later = await changesSince(review.baseRevision);
  // A missing, compacted or advancing history cannot prove a disjoint edit.
  if (!later || later.length !== head.revision - review.baseRevision ||
      later.some((cs, i) => cs.revision !== review.baseRevision + i + 1)) return { state: "stale" };
  for (const cs of later) {
    for (const el of cs.elements) if (touched.has(el.id)) hit.add(el.id);
    for (const id of cs.removedIds ?? []) if (touched.has(id)) hit.add(id);
  }
  return hit.size > 0 ? { state: "conflict", onto: head.revision, ids: [...hit] } : { state: "rebased", onto: head.revision, later: later.length };
}
