import { areaConvexPieces, isConvexRing, signedPolygonArea, subtractPlanPrisms, type PlanPrism, type Vec2 } from "@permitzip/bim-kernel";

/**
 * A strip footing that butts to pads: `struct.footing_butts_to` on the strip is `{ "pads": [id, …], "tolMm": n }`.
 *
 * It is an explicit, reversible association between two footings that each keep their own id, type, mark, tags and
 * schedule row. It never merges them. What it changes is how the STRIP's concrete is computed: the part of the strip that
 * lies under a pad is the pad's concrete, so it is taken out of the strip (and counted once, in the pad); where the strip
 * is deeper than the pad, the part below the pad's bottom stays the strip's. Editing the pad (moving, resizing, turning,
 * changing its thickness) changes the strip's termination with no further edit, because nothing is stored but the link.
 *
 * It states nothing about structural continuity, load transfer or a shared design.
 *
 * The geometry here is pure: callers hand in each footing's world outline and depth. A pad or strip whose outline isn't
 * convex, a stepped one, a pad whose top is not within `tolMm` of the strip's, or one that no longer exists leaves that
 * pad out (the strip is then drawn and counted without it) and says why.
 */
export const FOOTING_BUTTS_KEY = "struct.footing_butts_to";
export const BUTTS_MAX = 16;
export const BUTT_TOL_MAX_MM = 50;
const EPS_AREA_MM2 = 1;

export interface Butts {
  readonly pads: readonly string[];
  readonly tolMm: number;
}
export type ButtsRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly butts: Butts } | { readonly kind: "invalid"; readonly reason: string };

export function readFootingButts(values: unknown): ButtsRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_BUTTS_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored butt-to list is not valid JSON" };
  }
  const o = parsed as { pads?: unknown; tolMm?: unknown } | null;
  if (!o || !Array.isArray(o.pads) || !o.pads.every((x) => typeof x === "string" && x.length > 0) || typeof o.tolMm !== "number" || !(o.tolMm >= 0) || o.tolMm > BUTT_TOL_MAX_MM) return { kind: "invalid", reason: `the stored butt-to list is not { pads: [ids], tolMm: 0 to ${BUTT_TOL_MAX_MM} }` };
  const pads = [...new Set(o.pads as string[])];
  if (pads.length === 0) return { kind: "none" };
  if (pads.length > BUTTS_MAX) return { kind: "invalid", reason: `a strip butts to at most ${BUTTS_MAX} footings` };
  return { kind: "ok", butts: { pads, tolMm: o.tolMm } };
}

export const buttsText = (butts: Butts): string => JSON.stringify({ pads: [...new Set(butts.pads)], tolMm: butts.tolMm });

type Pt = Vec2;
const area = (poly: readonly Pt[]) => Math.abs(signedPolygonArea(poly));

export interface ButtInput {
  /** The strip's world outline, its thickness, and its top elevation (mm). */
  readonly strip: { readonly outline: readonly Pt[]; readonly thicknessMm: number; readonly topMm: number; readonly stepped: boolean };
  readonly pads: readonly { readonly id: string; readonly outline: readonly Pt[] | null; readonly thicknessMm: number | null; readonly topMm: number | null; readonly stepped: boolean; readonly exists: boolean }[];
  readonly tolMm: number;
}
/** A slab of the strip's concrete: a plan polygon between two depths below the strip's top. */
export type ButtSlab = PlanPrism;
export interface ButtResult {
  /** The pads that took part. */
  readonly active: readonly string[];
  /** Why each pad left out is not part of it. */
  readonly inactive: readonly { readonly id: string; readonly reason: string }[];
  readonly slabs: readonly ButtSlab[];
  /** The strip's exposed top area, mm². */
  readonly areaMm2: number;
  readonly volumeMm3: number;
}

/** The strip's concrete with the pads taken out of it. With no active pad this is the strip alone, as if it butted to nothing. */
export function computeButt(input: ButtInput): ButtResult {
  const inactive: { id: string; reason: string }[] = [];
  const strip = input.strip.outline;
  const t = input.strip.thicknessMm;
  const whole = (): ButtResult => ({ active: [], inactive, slabs: [{ outline: strip, fromMm: 0, toMm: t }], areaMm2: area(strip), volumeMm3: area(strip) * t });
  if (input.strip.stepped) {
    for (const p of input.pads) inactive.push({ id: p.id, reason: "the strip has a stepped bottom, which can't butt to a footing" });
    return whole();
  }
  if (!isConvexRing(strip)) {
    for (const p of input.pads) inactive.push({ id: p.id, reason: "the strip's outline isn't convex" });
    return whole();
  }
  const cutters: PlanPrism[] = [];
  const uncutArea = area(strip);
  const active: string[] = [];
  for (const pad of input.pads) {
    if (!pad.exists || !pad.outline || pad.thicknessMm === null || pad.topMm === null) {
      inactive.push({ id: pad.id, reason: !pad.exists ? "it no longer exists" : "it has no usable outline or thickness" });
      continue;
    }
    const bad = pad.stepped ? "it has a stepped bottom" : !isConvexRing(pad.outline) ? "its outline isn't convex" : Math.abs(pad.topMm - input.strip.topMm) > input.tolMm ? "its top is too far from the strip's top for the specified tolerance" : null;
    if (bad) {
      inactive.push({ id: pad.id, reason: bad });
      continue;
    }
    // Tolerance decides whether a link applies. It never moves either solid.
    const fromMm = input.strip.topMm - pad.topMm;
    const toMm = fromMm + pad.thicknessMm;
    const outline = pad.outline;
    if (fromMm >= t || toMm <= 0 ||
        uncutArea - areaConvexPieces(strip, [outline]).reduce((sum, piece) => sum + area(piece), 0) <= EPS_AREA_MM2) {
      inactive.push({ id: pad.id, reason: "it doesn't overlap the strip" });
      continue;
    }
    active.push(pad.id);
    cutters.push({ outline, fromMm, toMm });
  }
  if (active.length === 0) return whole();
  const slabs = subtractPlanPrisms({ outline: strip, fromMm: 0, toMm: t }, cutters);
  const areaMm2 = slabs.reduce((s, sl) => sl.fromMm === 0 ? s + area(sl.outline) : s, 0);
  const volumeMm3 = slabs.reduce((s, sl) => s + area(sl.outline) * (sl.toMm - sl.fromMm), 0);
  return { active, inactive, slabs, areaMm2, volumeMm3 };
}
