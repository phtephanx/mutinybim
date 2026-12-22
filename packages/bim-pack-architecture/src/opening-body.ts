import { openingFillOffsetMm, hostLineOf, hostVoidRow, openingCutOf, wallBaseAtMm, type BimElement, type ClassSolidPart, type KindSolidContext, type Vec2 } from "@permitzip/bim-kernel";
import { FRAME_DEPTH_KEY } from "./parameters";
import { resolveDoorSide } from "./graphics";
import { FRAME_FACE_MM } from "./opening-dimensions";
import { valueOf } from "./values";

export const SILL_PROUD_MM = 25;
export { FRAME_DEPTH_KEY } from "./parameters";

export interface Hole {
  /** Frame overlap into the opening. A lining outside its clear size has none. */
  readonly overlapMm: number;
  readonly start: Vec2;
  readonly u: Vec2;
  /** The wall's left normal. */
  readonly n: Vec2;
  /** Along the wall from its start. */
  readonly a: number;
  readonly b: number;
  /** World z of the void's sill and head. */
  readonly lo: number;
  readonly hi: number;
  /**
   * How far the hole reaches past the door or window toward the wall's start and end and above its head, mm
   * (`OPENING_CUT_KEYS`); `a..b` and `lo..hi` are then its own size. The frame widens to fill that; a reach below is
   * left open, as the floor's build-up runs through it.
   */
  readonly past: { readonly start: number; readonly end: number; readonly above: number };
  readonly wallMm: number;
  readonly frameMm: number;
  readonly measuredFill: boolean;
  /** 1: opens to the wall's left; -1: its right. */
  readonly side: 1 | -1;
}

function positive(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** Resolve this one registered void. A full-depth lining fills only the extra cut around a flush panel. */
export function holeOf(el: BimElement, ctx: KindSolidContext, profile: "frame" | "lining" = "frame"): Hole | null {
  if (!("hostId" in el) || typeof el.hostId !== "string") return null;
  const host = ctx.elements[el.hostId];
  const line = host ? hostLineOf(host, ctx.elements) : null;
  const v = host && line ? hostVoidRow(el.kind)?.voidOf(el, host, ctx.elements) : null;
  if (!line || !v || v.profile.length === 0) return null;
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return null;
  let a = Infinity;
  let b = -Infinity;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of v.profile) {
    a = Math.min(a, p.x);
    b = Math.max(b, p.x);
    lo = Math.min(lo, p.y);
    hi = Math.max(hi, p.y);
  }
  // The hole can reach past the door or window itself: draw that at its own size, in a frame that fills the rest.
  const cut = el.kind === "opening" ? openingCutOf(el, ctx.elements) : null;
  if (cut) {
    a += cut.start;
    b -= cut.end;
    lo += cut.below;
    hi -= cut.above;
  }
  const past = { start: cut?.start ?? 0, end: cut?.end ?? 0, above: cut?.above ?? 0 };
  const overlapMm = profile === "frame" ? FRAME_FACE_MM : 0;
  if (b - a < 2 * overlapMm + 1 || hi - lo < 2 * overlapMm + 1) return null;
  const u = { x: dx / len, y: dy / len };
  const wallMm = line.widthMm > 0 ? line.widthMm : FRAME_FACE_MM * 2;
  const across = el.kind === "opening" ? openingFillOffsetMm(el) : null;
  const acrossMm = across ?? 0;
  const depthMm = positive(valueOf(el, ctx.elements, FRAME_DEPTH_KEY)) ?? wallMm;
  const frameMm = profile === "lining" ? wallMm : across !== null ? depthMm : Math.min(depthMm, wallMm + 2 * SILL_PROUD_MM);
  const hostBaseMm = host ? wallBaseAtMm(host, (a + b) / 2) : 0;
  return { overlapMm, measuredFill: across !== null, start: { x: line.start.x - u.y * acrossMm, y: line.start.y + u.x * acrossMm }, u, n: { x: -u.y, y: u.x }, a, b, lo: ctx.floorMm + hostBaseMm + lo, hi: ctx.floorMm + hostBaseMm + hi, past, wallMm, frameMm, side: resolveDoorSide(el, ctx.elements) };
}

/** A box in the wall: `s0..s1` along it, `d0..d1` across it from its centreline (toward its left), `z0..z1` up. */
export function box(h: Hole, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, look?: ClassSolidPart["look"]): ClassSolidPart {
  const at = (s: number, d: number): Vec2 => ({ x: h.start.x + h.u.x * s + h.n.x * d, y: h.start.y + h.u.y * s + h.n.y * d });
  const outline = [at(s0, d0), at(s1, d0), at(s1, d1), at(s0, d1)];
  return { shape: { form: "prism", outline, z0, z1, category: "doors_windows", role: "architecture" }, ...(look ? { look } : {}) };
}

/** Jambs from `bottom` to the head, and the head, the frame's full depth. */
export function frame(h: Hole, bottom: number, out: ClassSolidPart[]): void {
  const d = h.frameMm / 2;
  const f = h.overlapMm;
  const top = h.hi + h.past.above;
  if (f + h.past.start > 0) out.push(box(h, h.a - h.past.start, h.a + f, -d, d, bottom, top));
  if (f + h.past.end > 0) out.push(box(h, h.b - f, h.b + h.past.end, -d, d, bottom, top));
  if (f + h.past.above > 0) out.push(box(h, h.a + f, h.b - f, -d, d, h.hi - f, top));
}
