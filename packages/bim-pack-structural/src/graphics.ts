import { rectangularTube } from "./hss-designation";
import { componentPlanOutline, columnSectionHolePlan, columnSectionPlan, lengthText, paperTextWidth, memberSectionOutline, sectionOutlineBox, type BimElement, type ClassPlanGraphicsRow, type PlanGraphic, type PlanGraphicsContext, type Vec2 } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { sectionNameOf, steelSectionOf, STRUCT_KEYS } from "./frame";
import { liveLoadRate } from "./live-loads";
import { outlineExtent } from "./footing-outline";
import { drawnFootingThicknessMm, footingPlanFootprint, pedestalHeightMm, pedestalIsRound, pedestalOutline, precastBlockoutsOf, precastSectionOf } from "./bodies";
import { blockedOutPlanOutline, keptAlong } from "./blockouts";
import { structuralAnnotationOf, relativeOffsetText, tosOffsetFor, type StructuralAnnotationViewProps, type TosReference } from "./annotation-model";
import { beamCamberInches, camberInchesText, kipsText } from "./tag-fields";
import { foundationCallout } from "./foundation-annotation";

/**
 * Structural framing, column, footing, and one-way deck plan graphics
 * (`kernel.class_plan_graphics`):
 * - Steel columns (`struct.column_steel`): crisp AISC wide-flange I-section
 *   filled solid in plan, rotated to `placement.rotationDeg`, with a mark tag.
 * - Steel beams (`struct.beam_steel`): NCS framing-plan heavy centerline with
 *   short end setbacks at columns, optional fine-detail flange lines, and an
 *   upright centered mark/section callout (with camber when set).
 * - Precast concrete beams (`struct.beam_precast`): the member's outline at
 *   its widest (a double tee's flange, an inverted tee's ledges), web faces
 *   thin, double-tee stems dashed below the flange the way precast framing
 *   plans draw them, and a mark + designation tag along the member. A
 *   blockout (`struct.blockouts`) notches the outline, and a stem or web
 *   face it cuts stops at the notch.
 * - Footings (`struct.footing_pad`, and any other `struct.footing` with a
 *   body): NCS dashed footing outline below grade at the footing's size and
 *   turn, with a footing mark + dimension callout.
 * - One-way floor & roof decks (`struct.floor_deck`, `struct.roof_deck`):
 *   slab perimeter + holes with an NCS double-headed span-direction arrow and
 *   live-load designation at the deck centroid.
 */

const FT = 304.8;
const IN = 25.4;

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });

function rotPoint(c: Vec2, dx: number, dy: number, cos: number, sin: number): Vec2 {
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

function rectPoly(c: Vec2, x0: number, x1: number, y0: number, y1: number, cos: number, sin: number): readonly Vec2[] {
  return [rotPoint(c, x0, y0, cos, sin), rotPoint(c, x1, y0, cos, sin), rotPoint(c, x1, y1, cos, sin), rotPoint(c, x0, y1, cos, sin)];
}

function textVal(el: BimElement, key: string): string | null {
  if (el.kind === "load_point") return null;
  const vals = "values" in el ? el.values : undefined;
  const v = vals?.[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function feetInchesCompact(mm: number): string {
  const totalIn = Math.round(mm / IN);
  const ft = Math.floor(totalIn / 12);
  const inch = totalIn % 12;
  return `${ft}'-${inch}"`;
}

function uprightDeg(rad: number): number {
  let deg = (rad * 180) / Math.PI;
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  return deg;
}

function centroid(outline: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const q of outline) {
    x += q.x;
    y += q.y;
  }
  return outline.length > 0 ? { x: x / outline.length, y: y / outline.length } : { x: 0, y: 0 };
}

export const STEEL_COLUMN_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.column_steel",
  label: "Steel column section",
  planGraphics(el, ctx) {
    if (el.kind !== "column") return null;
    const c = el.position;
    const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const secName = sectionNameOf(ctx.elements, el);
    const sec = steelSectionOf(ctx.elements, el);
    const tube = rectangularTube(secName);
    const dMm = sec ? to(sec.depth, "mm") : tube?.depthMm ?? el.size.y;
    const bfMm = sec ? to(sec.flangeWidth, "mm") : tube?.widthMm ?? el.size.x;
    // Keep thin flanges legible at 1/8" and 3/16" framing scales while staying inside the column footprint.
    const tfMm = Math.min(dMm * 0.24, Math.max(sec ? to(sec.flangeThickness, "mm") : 18, 22));
    const twMm = Math.min(bfMm * 0.22, Math.max(sec ? to(sec.webThickness, "mm") : 14, 18));
    const hx = bfMm / 2;
    const hy = dMm / 2;
    // A column with its own outline (from an IFC file) is cut as that outline, whatever section it names.
    const own = columnSectionPlan(el);
    const hole = own && columnSectionHolePlan(el);
    const ownBox = own ? sectionOutlineBox(memberSectionOutline(el) ?? []) : null;
    const out: PlanGraphic[] = own && ownBox
      ? [
        { form: "polyline", points: rectPoly(c, ownBox.minX - 12, ownBox.maxX + 12, ownBox.minY - 12, ownBox.maxY + 12, cos, sin), closed: true, pen: "none", fill: "#ffffff" },
        { form: "polyline", points: own, closed: true, pen: "cut", fill: "#222222" },
        // A hollow column's void is the sheet showing through, outlined as the cut is.
        ...(hole ? [{ form: "polyline" as const, points: hole, closed: true, pen: "cut" as const, fill: "#ffffff" }] : []),
      ]
      : tube ? [
        { form: "polyline", points: rectPoly(c, -hx, hx, -hy, hy, cos, sin), closed: true, pen: "cut", fill: "#222222" },
        { form: "polyline", points: rectPoly(c, -hx + tube.wallMm, hx - tube.wallMm, -hy + tube.wallMm, hy - tube.wallMm, cos, sin), closed: true, pen: "cut", fill: "#ffffff" },
      ] : [
        // White background mask under the column section so grid lines break cleanly behind the steel profile.
        { form: "polyline", points: rectPoly(c, -hx - 12, hx + 12, -hy - 12, hy + 12, cos, sin), closed: true, pen: "none", fill: "#ffffff" },
        // Wide-flange I-section: top flange, web, bottom flange filled solid dark steel.
        { form: "polyline", points: rectPoly(c, -hx, hx, hy - tfMm, hy, cos, sin), closed: true, pen: "cut", fill: "#222222" },
        { form: "polyline", points: rectPoly(c, -twMm / 2, twMm / 2, -hy + tfMm, hy - tfMm, cos, sin), closed: true, pen: "cut", fill: "#222222" },
        { form: "polyline", points: rectPoly(c, -hx, hx, -hy, -hy + tfMm, cos, sin), closed: true, pen: "cut", fill: "#222222" },
      ];
    const mark = textVal(el, "mark");
    const annotation = structuralAnnotationOf(ctx.viewHints?.structuralAnnotation);
    if (columnKeyActive(el, annotation)) {
      out.push(...compactColumnKey(el, ctx, { c, hx, hy, mark, secName }));
    } else if (mark && ctx.discipline === "structure") {
      const off = Math.max(hx, hy) + Math.max(180, 2.2 * ctx.scale);
      out.push({ form: "tag_place", at: { x: c.x + off, y: c.y + off * 0.65 }, rotationDeg: 0, text: mark, heightMm: 2.0, anchor: "start", bold: true });
    }
    return out;
  },
};

/** Length of the moment symbol along the beam, paper mm. */
export const MOMENT_SYMBOL_PAPER_MM = 2.4;

const elementValue = (el: BimElement, key: string): unknown => (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[key];

/** Filled triangle: its base sits on the beam end, its point runs `size` model mm inward along the beam (`inward`, a unit vector). */
export function momentTriangle(end: Vec2, inward: Vec2, size: number, _which: "start" | "end"): PlanGraphic {
  const n = { x: -inward.y, y: inward.x };
  const half = size * 0.5;
  return { form: "polyline", points: [add(end, mul(n, half)), add(end, mul(n, -half)), add(end, mul(inward, size))], closed: true, pen: "thin", fill: "#000000" };
}

/** Values on a column that opt it into the compact column and foundation annotation. */
const COLUMN_OPT_IN_KEYS = ["struct.footing", "struct.base_plate", "struct.base_plate_size", "struct.base_note", "struct.grade_note"] as const;

/** Whether a steel column prints the compact key: its view asks for it, or the column carries annotation values of its own. */
export function columnKeyActive(el: BimElement, annotation: StructuralAnnotationViewProps | null): boolean {
  if (annotation?.notation === "legacy") return false;
  if (annotation?.notation === "compact") return true;
  return COLUMN_OPT_IN_KEYS.some((k) => elementValue(el, k) !== undefined);
}

/**
 * The compact column annotation: leg 1 is the mark, the section (with a typed grade note) and the base plate;
 * leg 2 the footing's mark and size over its top of footing. Each leg hangs off the column on its own leader; a
 * line with no value is not printed. A footing in question is one `?`, never a guess.
 */
export function compactColumnKey(el: BimElement, ctx: PlanGraphicsContext, k: { readonly c: Vec2; readonly hx: number; readonly hy: number; readonly mark: string | null; readonly secName: string | null }): PlanGraphic[] {
  const units = ctx.unitSystem === "metric" ? "metric" : "imperial";
  const callout = foundationCallout({ elements: ctx.elements }, el, k.secName, units);
  const leg1 = [...(k.mark ? [k.mark] : []), ...callout.column];
  const leg2 = callout.footing;
  const out: PlanGraphic[] = [];
  const off = Math.max(k.hx, k.hy) + Math.max(180, 2.2 * ctx.scale);
  const step = 2.8 * ctx.scale;
  // Hang the callout off the side of the column with no framing on it: of the four diagonals, the one farthest from every beam that meets the column.
  const dir = calloutDirection(ctx.elements, k.c);
  const anchor = dir.x >= 0 ? "start" : "end";
  const x = k.c.x + dir.x * off;
  let y = k.c.y + dir.y * off * 0.65;
  const blocks = [leg1, leg2].filter((b) => b.length > 0);
  for (const lines of blocks) {
    // Upward callouts stack their lines upward so the first line stays nearest the column.
    const sign = dir.y >= 0 ? -1 : 1;
    const top = dir.y >= 0 ? y + (lines.length - 1) * step : y;
    out.push({ form: "line", a: { x: k.c.x + dir.x * k.hx, y: k.c.y + dir.y * k.hy }, b: { x: x - dir.x * 0.6 * ctx.scale, y: dir.y >= 0 ? top - 0.5 * ctx.scale : y + 0.5 * ctx.scale + (lines.length - 1) * 0 }, pen: "thin" });
    lines.forEach((text, i) => out.push({ form: "tag_place", at: { x, y: (dir.y >= 0 ? top : y) + sign * i * step }, rotationDeg: 0, text, heightMm: KEY_TEXT_MM, anchor, bold: i === 0 }));
    y += dir.y >= 0 ? (lines.length + 0.6) * step : -(lines.length + 0.6) * step;
  }
  return out;
}

const beamEndIndex = new WeakMap<object, Map<string, { readonly dx: number; readonly dy: number; readonly x: number; readonly y: number }[]>>();
const CELL_MM = 1000;
const cellKey = (x: number, y: number) => `${Math.floor(x / CELL_MM)},${Math.floor(y / CELL_MM)}`;

/** Beam ends bucketed by plan cell, each with the direction the beam leaves its end, once per elements record. */
function beamEnds(elements: Readonly<Record<string, BimElement>>) {
  const hit = beamEndIndex.get(elements);
  if (hit) return hit;
  const map = new Map<string, { dx: number; dy: number; x: number; y: number }[]>();
  const add2 = (p: Vec2, q: Vec2) => {
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1) return;
    const k = cellKey(p.x, p.y);
    const list = map.get(k) ?? [];
    list.push({ dx: (q.x - p.x) / len, dy: (q.y - p.y) / len, x: p.x, y: p.y });
    map.set(k, list);
  };
  for (const el of Object.values(elements)) {
    if (el.kind !== "beam" || ("deleted" in el && el.deleted)) continue;
    add2(el.start, el.end);
    add2(el.end, el.start);
  }
  beamEndIndex.set(elements, map);
  return map;
}

/**
 * Which diagonal a column's callout hangs off: of NE, NW, SW and SE, the one with the widest angle to every beam
 * that leaves this column (within 400 mm of its centre). With no beam, or a tie, the first of NE, SE, NW, SW.
 */
export function calloutDirection(elements: Readonly<Record<string, BimElement>>, c: Vec2): Vec2 {
  const map = beamEnds(elements);
  const near: { dx: number; dy: number }[] = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    for (const e of map.get(cellKey(c.x + i * CELL_MM, c.y + j * CELL_MM)) ?? []) if (Math.hypot(e.x - c.x, e.y - c.y) <= 400) near.push(e);
  }
  const candidates = [{ x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 }] as const;
  if (near.length === 0) return candidates[0];
  let best: Vec2 = candidates[0];
  let bestGap = -1;
  for (const cand of candidates) {
    const len = Math.hypot(cand.x, cand.y);
    const gap = Math.min(...near.map((b) => Math.acos(Math.max(-1, Math.min(1, (cand.x * b.dx + cand.y * b.dy) / len)))));
    if (gap > bestGap + 1e-9) {
      best = cand;
      bestGap = gap;
    }
  }
  return best;
}

/** The member's own annotation values, the ones that opt a beam into the compact key wherever it is drawn. */
const COMPACT_OPT_IN_KEYS = ["struct.reaction_start", "struct.reaction_end", "struct.stud_count", "struct.grade_note"] as const;

/**
 * Whether a steel beam prints the compact key: the view asks for it (`notation: "compact"`), or the beam carries
 * annotation values of its own (a reaction, a stud count, a grade note), which only a deliberate edit can add.
 * A beam in a view that says "legacy" always keeps the older label. Older drawings have neither, so they print as before.
 */
export function compactKeyActive(el: BimElement, annotation: StructuralAnnotationViewProps | null): boolean {
  if (annotation?.notation === "legacy") return false;
  if (annotation?.notation === "compact") return true;
  return COMPACT_OPT_IN_KEYS.some((k) => elementValue(el, k) !== undefined);
}

interface CompactKeyInput {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly u: Vec2;
  readonly n: Vec2;
  readonly len: number;
  readonly secName: string | null;
  readonly refs: readonly TosReference[];
}

/** Paper mm: a beam end's reaction sits this far in from the end, and the key's lines this far off the beam. */
const KEY_TEXT_MM = 2;
const REACTION_INSET_MM = 1.2;

/**
 * The compact beam key, in the owner's order, each part printed only when it has a value:
 * - above the beam at midspan: section, studs, camber (`W18X35 24 ST C=3/4"`);
 * - above the beam at each end: that end's reaction (`15`, `12.5`) in kips, read along the beam;
 * - below the beam at midspan: the offset from its reference (`[-6"]`) and the grade note typed for it (`[65 KSI]`).
 * Reactions belong to the physical end: the start value is always at the start end, whichever way the beam runs.
 */
export function compactBeamKey(el: BimElement, ctx: PlanGraphicsContext, k: CompactKeyInput): PlanGraphic[] {
  if (el.kind !== "beam") return [];
  const out: PlanGraphic[] = [];
  const units = ctx.unitSystem === "metric" ? "metric" : "imperial";
  const dx = k.b.x - k.a.x;
  const dy = k.b.y - k.a.y;
  const deg = uprightDeg(Math.atan2(dy, dx));
  const up = k.n.y < -0.01 || (Math.abs(k.n.y) <= 0.01 && k.n.x < 0) ? mul(k.n, -1) : k.n;
  const lift = Math.max(160, 2.2 * ctx.scale);
  const mid = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };

  const main: string[] = [];
  if (k.secName) main.push(k.secName);
  const studs = elementValue(el, "struct.stud_count");
  if (typeof studs === "number" && Number.isInteger(studs) && studs > 0) main.push(`${studs} ST`);
  const camber = beamCamberInches(ctx.elements, el);
  if (camber === "unverified") main.push("VERIFY CAMBER UNITS");
  else if (camber !== null) main.push(`C=${camberInchesText(camber)}"`);
  if (main.length > 0 && k.len > 1000) out.push({ form: "tag_place", at: add(mid, mul(up, lift)), rotationDeg: deg, ref: "centerline_mid", text: main.join(" "), heightMm: KEY_TEXT_MM, anchor: "middle", bold: true });

  const below: string[] = [];
  const offsetText = relativeOffsetText(tosOffsetFor(ctx.elements, k.refs, el), units);
  if (offsetText) below.push(`[${offsetText}]`);
  const note = elementValue(el, "struct.grade_note");
  if (typeof note === "string" && note.trim() !== "") below.push(`[${note.trim()}]`);
  if (below.length > 0 && k.len > 1000) out.push({ form: "tag_place", at: add(mid, mul(up, -lift * 1.35)), rotationDeg: deg, ref: "centerline_mid", text: below.join(" "), heightMm: KEY_TEXT_MM, anchor: "middle" });

  // Reactions: each end's own value, just inside that end, on the same side as the key.
  const inset = REACTION_INSET_MM * ctx.scale;
  for (const [key, end, inward] of [["struct.reaction_start", k.a, k.u], ["struct.reaction_end", k.b, mul(k.u, -1)]] as const) {
    const raw = elementValue(el, key);
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) continue;
    // The text hangs from its end inward: anchored "start" when that end is the left of the reading direction, "end" otherwise.
    const endIsLeft = (inward.x * Math.cos((deg * Math.PI) / 180) + inward.y * Math.sin((deg * Math.PI) / 180)) > 0;
    out.push({ form: "tag_place", at: add(add(end, mul(inward, inset)), mul(up, lift)), rotationDeg: deg, text: kipsText(raw), heightMm: KEY_TEXT_MM, anchor: endIsLeft ? "start" : "end" });
  }
  return out;
}

export const STEEL_BEAM_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.beam_steel",
  label: "Steel beam framing",
  planGraphics(el, ctx) {
    if (el.kind !== "beam") return null;
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) return null;
    const u = { x: dx / len, y: dy / len };
    const n = { x: -u.y, y: u.x };
    // Standard structural framing stick setback (~7" from column center) when span is long enough.
    const setback = len > 1200 ? Math.min(200, len * 0.08) : 0;
    const a = add(el.start, mul(u, setback));
    const b = add(el.end, mul(u, -setback));
    const secName = sectionNameOf(ctx.elements, el);
    const sec = steelSectionOf(ctx.elements, el);
    const out: PlanGraphic[] = [{ form: "line", a, b, pen: "wide" }];
    if (ctx.detail === "fine") {
      // Its own outline's sides (from an IFC file, maybe off the line), else the named section's flange.
      const own = memberSectionOutline(el);
      const box = own ? sectionOutlineBox(own) : null;
      // Unknown widths retain the framing stick and label only.
      const halfBf = sec ? to(sec.flangeWidth, "mm") / 2 : null;
      const sides = box ? [box.maxX, box.minX] : halfBf === null ? [] : [halfBf, -halfBf];
      for (const side of sides) {
        out.push({ form: "line", a: add(a, mul(n, side)), b: add(b, mul(n, side)), pen: "thin", dash: "dashed" });
      }
    }
    // A moment end the engineer classified draws the filled triangle against its column, sized on paper so it scales with the sheet.
    // Only an explicit "moment" draws; a shear end, an unset end and a beam that merely meets a column draw nothing.
    for (const [which, key, at, dir] of [["start", "struct.connection_start", a, u], ["end", "struct.connection_end", b, mul(u, -1)]] as const) {
      if (elementValue(el, key) !== "moment") continue;
      out.push(momentTriangle(at, dir, MOMENT_SYMBOL_PAPER_MM * ctx.scale, which));
    }
    const annotation = structuralAnnotationOf(ctx.viewHints?.structuralAnnotation);
    if (compactKeyActive(el, annotation)) {
      out.push(...compactBeamKey(el, ctx, { a, b, u, n, len, secName, refs: annotation?.references ?? [] }));
      return out;
    }
    const labelParts: string[] = [];
    const secDisplay = sec?.label ?? secName;
    if (secDisplay) labelParts.push(secDisplay);
    const camber = beamCamberInches(ctx.elements, el);
    if (camber === "unverified") labelParts.push("[VERIFY CAMBER UNITS]");
    else if (camber !== null) labelParts.push(`[C=${Math.round(camber * 16) / 16}"]`);
    if (labelParts.length > 0 && len > 1000) {
      const mid = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
      const deg = uprightDeg(Math.atan2(dy, dx));
      const upNormal = n.y < -0.01 || (Math.abs(n.y) <= 0.01 && n.x < 0) ? mul(n, -1) : n;
      // A vertical baseline sits to the right of the stick but the upright
      // letters grow back toward it. Keep the same clear gap to the glyphs
      // as on a horizontal beam, also when the endpoints are reversed.
      const heightMm = 2;
      const textAngle = deg * Math.PI / 180;
      const facesStick = -Math.sin(textAngle) * upNormal.x + Math.cos(textAngle) * upNormal.y < 0;
      const offsetMm = Math.max(160, 2.2 * ctx.scale) + (facesStick ? heightMm * ctx.scale : 0);
      out.push({
        form: "tag_place",
        at: add(mid, mul(upNormal, offsetMm)),
        rotationDeg: deg,
        ref: "centerline_mid",
        text: labelParts.join(" "),
        heightMm,
        anchor: "middle",
        bold: true,
      });
    }
    return out;
  },
};

export const PRECAST_BEAM_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.beam_precast",
  label: "Precast beam framing",
  planGraphics(el, ctx) {
    if (el.kind !== "beam" || memberSectionOutline(el)) return null;
    const sec = precastSectionOf(ctx.elements, el);
    if (!sec || sec.member !== "beam") return null;
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) return null;
    const u = { x: dx / len, y: dy / len };
    const n = { x: -u.y, y: u.x };
    const across = (s: number, along: Vec2): Vec2 => add(along, mul(n, s));
    const line = (s: number): readonly [Vec2, Vec2] => [across(s, el.start), across(s, el.end)];
    const xs = sec.profile.map((p) => p.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const blockouts = precastBlockoutsOf(el, sec);
    const at = (s: number, x: number): Vec2 => across(x, add(el.start, mul(u, s)));
    const outline = blockouts ? blockedOutPlanOutline(sec.profile, blockouts, len).map((q) => at(q.s, q.x)) : [across(lo, el.start), across(hi, el.start), across(hi, el.end), across(lo, el.end)];
    const out: PlanGraphic[] = [{ form: "polyline", points: outline, closed: true, pen: "medium" }];
    /** A line along the member at `f` across it, where it is still there (a blockout cuts it short). */
    const lineAlong = (f: number, pen: { readonly pen: "thin"; readonly dash?: "hidden" }) => {
      if (!blockouts) {
        const [a, b] = line(f);
        out.push({ form: "line", a, b, ...pen });
        return;
      }
      for (const [s0, s1] of keptAlong(sec.profile, blockouts, len, f)) out.push({ form: "line", a: at(s0, f), b: at(s1, f), ...pen });
    };
    if (sec.family === "double_tee" && sec.stemSpacing && sec.stemWidthBottom) {
      // Stems hang below the flange: hidden lines at each stem's bottom faces (fine), or its centreline.
      const c = to(sec.stemSpacing, "mm") / 2;
      const hb = to(sec.stemWidthBottom, "mm") / 2;
      for (const centre of [-c, c]) {
        const faces = ctx.detail === "coarse" ? [centre] : [centre - hb, centre + hb];
        for (const f of faces) lineAlong(f, { pen: "thin", dash: "hidden" });
      }
    } else if ((sec.family === "inverted_tee" || sec.family === "l_beam") && sec.webWidth) {
      // The web rises above the ledges: its faces are seen from above, the ledge tops between them and the outline.
      const hw = to(sec.webWidth, "mm") / 2;
      for (const f of [-hw, hw]) {
        if (Math.abs(f - lo) < 1 || Math.abs(f - hi) < 1) continue;
        lineAlong(f, { pen: "thin" });
      }
    }
    const mark = textVal(el, "mark");
    const text = mark ? `${mark} ${sec.label}` : sec.label;
    if (len > 1000) {
      const mid = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
      out.push({ form: "tag_place", at: mid, rotationDeg: uprightDeg(Math.atan2(dy, dx)), ref: "centerline_mid", text, heightMm: 2.0, anchor: "middle", bold: true });
    }
    return out;
  },
};

/**
 * A footing's dashed below-grade outline at its plan size and turn, with its mark and size. A strip that butts to pads
 * draws the footprint its body has (`footingPlanFootprint`), so plan, 3D, sections and takeoff show the same concrete.
 */
function footingPlanGraphics(el: BimElement, ctx: PlanGraphicsContext): PlanGraphic[] | null {
  if (el.kind !== "component") return null;
  const c = el.position;
  const footprint = footingPlanFootprint(ctx.elements, el);
  if (!footprint) return null;
  const points = [...footprint.outlines.flat(), ...footprint.edges.flat()];
  if (points.length === 0) return null;
  const out: PlanGraphic[] = [
    // Below-grade spread footing perimeter in dashed medium linework.
    ...footprint.outlines.map((outline): PlanGraphic => ({ form: "polyline", points: outline, closed: true, pen: "medium", dash: "hidden" })),
    ...footprint.edges.map(([a, b]): PlanGraphic => ({ form: "line", a, b, pen: "medium", dash: "hidden" })),
  ];
  const mark = textVal(el, "mark");
  const extent = outlineExtent(el.values, el.size);
  const sizeText = ctx.unitSystem === "metric"
    ? `${lengthText(extent.x, "metric")} × ${lengthText(extent.y, "metric")}`
    : `${feetInchesCompact(extent.x)}×${feetInchesCompact(extent.y)}`;
  const text = mark ? `${mark} (${sizeText})` : sizeText;
  // The label sits under the footprint: below its lowest corner (a rectangle's bottom edge, as before).
  const lowest = Math.min(...points.map((p) => p.y));
  const labelOffY = lowest - c.y - Math.max(180, 2.4 * ctx.scale);
  out.push({
    form: "tag_place",
    at: { x: c.x, y: c.y + labelOffY },
    rotationDeg: 0,
    text,
    heightMm: 1.9,
    anchor: "middle",
  });
  return out;
}

export const PAD_FOOTING_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.footing_pad",
  label: "Pad footing",
  planGraphics: footingPlanGraphics,
};

/**
 * Every other footing (strip, combined, imported of any predefined type) that
 * has a body draws the pad's outline. One with no stated thickness has no body,
 * so it draws nothing in plan, as before.
 */
export const FOOTING_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.footing",
  label: "Footing",
  planGraphics: (el, ctx) => (drawnFootingThicknessMm(ctx.elements, el) === null ? null : footingPlanGraphics(el, ctx)),
};

const PILE_CAP_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  ...PAD_FOOTING_PLAN_GRAPHICS,
  classId: "struct.pile_cap",
  label: "Pile cap",
};

const PILE_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.pile",
  label: "Pile",
  planGraphics(el) {
    if (el.kind !== "component" || !(el.size.x > 0)) return null;
    return [{ form: "arc", center: el.position, radiusMm: el.size.x / 2, startDeg: 0, sweepDeg: 360, pen: "medium" }];
  },
};

/** A pedestal in plan: a solid outline (it stands above the footing's hidden one) with its mark and size. One with no stated height draws nothing, as it has no body. */
const PEDESTAL_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.pedestal",
  label: "Foundation pedestal",
  planGraphics(el, ctx) {
    if (el.kind !== "component" || pedestalHeightMm(ctx.elements, el) === null) return null;
    const outline = pedestalOutline(ctx.elements, el);
    if (!outline) return null;
    const round = pedestalIsRound(ctx.elements, el);
    const out: PlanGraphic[] = [round ? { form: "arc", center: el.position, radiusMm: el.size.x / 2, startDeg: 0, sweepDeg: 360, pen: "medium" } : { form: "polyline", points: outline, closed: true, pen: "medium" }];
    const mark = textVal(el, "mark");
    const sizeText = round ? `Ø${ctx.unitSystem === "metric" ? lengthText(el.size.x, "metric") : feetInchesCompact(el.size.x)}` : ctx.unitSystem === "metric" ? `${lengthText(el.size.x, "metric")} × ${lengthText(el.size.y, "metric")}` : `${feetInchesCompact(el.size.x)}×${feetInchesCompact(el.size.y)}`;
    const reach = round ? el.size.x / 2 : Math.max(...outline.map((p) => Math.abs(p.y - el.position.y)));
    out.push({ form: "tag_place", at: { x: el.position.x, y: el.position.y - (reach + Math.max(180, 2.4 * ctx.scale)) }, rotationDeg: 0, text: mark ? `${mark} (${sizeText})` : sizeText, heightMm: 1.9, anchor: "middle" });
    return out;
  },
};

function deckPlanGraphics(el: BimElement, ctx: PlanGraphicsContext, kindLabel: string): PlanGraphic[] | null {
  if (el.kind !== "slab" || el.outline.length < 3 || ctx.discipline !== "structure") return null;
  const out: PlanGraphic[] = [{ form: "polyline", points: el.outline, closed: true, pen: "thin" }];
  if (el.placement?.kind === "area" && el.placement.holes) {
    for (const hole of el.placement.holes) {
      if (hole.length >= 3) out.push({ form: "polyline", points: hole, closed: true, pen: "thin" });
    }
  }
  const spanDeg = el.placement?.kind === "area" ? el.placement.spanDirectionDeg : undefined;
  if (spanDeg !== undefined) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const q of el.outline) {
      if (q.x < minX) minX = q.x;
      if (q.x > maxX) maxX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.y > maxY) maxY = q.y;
    }
    // Place the span symbol in the open lower-left quadrant (28% × 25%) so it stays clear of mid-bay girders and gridlines.
    const preferred: Vec2 =
      Number.isFinite(minX) && maxX - minX > 4 * FT && maxY - minY > 4 * FT
        ? { x: minX + (maxX - minX) * 0.28, y: minY + (maxY - minY) * 0.25 }
        : centroid(el.outline);
    const rad = (spanDeg * Math.PI) / 180;
    const u = { x: Math.cos(rad), y: Math.sin(rad) };
    const n = { x: -u.y, y: u.x };
    const useId = textVal(el, STRUCT_KEYS.occupancy);
    const rate = useId ? liveLoadRate(useId) : null;
    const psfText = rate ? ` (${Math.round(to(rate.value, "psf"))} PSF LL)` : "";
    const text = `${kindLabel}${psfText}`;
    // On a short rectangular deck, keep the arrow inside the span and put
    // the live label beside it across the wider dimension. Work in span
    // coordinates so the same placement applies to a rotated deck.
    const center = centroid(el.outline);
    const along = (q: Vec2, axis: Vec2) => Math.abs((q.x - center.x) * axis.x + (q.y - center.y) * axis.y);
    const first = el.outline[0] ?? center;
    const halfSpan = along(first, u);
    const halfWidth = along(first, n);
    const compact = el.outline.length === 4 && !(el.placement?.kind === "area" && el.placement.holes?.length)
      && halfSpan > 0 && halfSpan < 5.2 * FT && halfWidth > 2 * halfSpan
      && paperTextWidth(text, 1.9, true) * ctx.scale < halfWidth * 1.25
      && el.outline.every(q => Math.abs(along(q, u) - halfSpan) < 1 && Math.abs(along(q, n) - halfWidth) < 1);
    const c = compact ? add(center, mul(n, halfWidth * 0.52)) : preferred;
    const halfSpanArrow = compact ? halfSpan / 2 : 2.6 * FT;
    const headLen = halfSpanArrow / 4;
    const headHalf = headLen * (0.32 / 0.65);
    const pA = add(c, mul(u, -halfSpanArrow));
    const pB = add(c, mul(u, halfSpanArrow));
    out.push(
      // NCS one-way deck span symbol: double-headed shaft with arrowheads at both ends.
      { form: "line", a: pA, b: pB, pen: "medium" },
      { form: "line", a: pA, b: add(add(pA, mul(u, headLen)), mul(n, headHalf)), pen: "medium" },
      { form: "line", a: pA, b: add(add(pA, mul(u, headLen)), mul(n, -headHalf)), pen: "medium" },
      { form: "line", a: pB, b: add(add(pB, mul(u, -headLen)), mul(n, headHalf)), pen: "medium" },
      { form: "line", a: pB, b: add(add(pB, mul(u, -headLen)), mul(n, -headHalf)), pen: "medium" },
    );
    const deg = uprightDeg(compact ? rad + Math.PI / 2 : rad);
    const upN = n.y < -0.01 || (Math.abs(n.y) <= 0.01 && n.x < 0) ? mul(n, -1) : n;
    out.push({
      form: "text",
      at: compact ? add(center, mul(n, -halfWidth * 0.26)) : add(c, mul(upN, FT)),
      text,
      heightMm: 1.9,
      rotationDeg: deg,
      anchor: "middle",
      bold: true,
    });
  }
  return out;
}

export const FLOOR_DECK_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.floor_deck",
  label: "Structural floor deck",
  planGraphics(el, ctx) {
    return deckPlanGraphics(el, ctx, "FLOOR DECK");
  },
};

export const ROOF_DECK_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: "struct.roof_deck",
  label: "Structural roof deck",
  planGraphics(el, ctx) {
    return deckPlanGraphics(el, ctx, "ROOF DECK");
  },
};

export const STRUCTURAL_PLAN_GRAPHICS: readonly ClassPlanGraphicsRow[] = [
  STEEL_COLUMN_PLAN_GRAPHICS,
  STEEL_BEAM_PLAN_GRAPHICS,
  PRECAST_BEAM_PLAN_GRAPHICS,
  PAD_FOOTING_PLAN_GRAPHICS,
  FOOTING_PLAN_GRAPHICS,
  FLOOR_DECK_PLAN_GRAPHICS,
  ROOF_DECK_PLAN_GRAPHICS,
  PILE_CAP_PLAN_GRAPHICS,
  PILE_PLAN_GRAPHICS,
  {
    classId: "struct.rebar",
    label: "Straight reinforcing bar",
    planGraphics(el) {
      if (el.kind !== "component") return null;
      return [{ form: "polyline", closed: true, points: componentPlanOutline(el), pen: "thin" }];
    },
  },
  PEDESTAL_PLAN_GRAPHICS,
];
