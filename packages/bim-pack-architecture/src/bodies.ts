import { hostLineOf, hostVoidRow, openingCutOf, wallBaseAtMm, type BimElement, type ClassSolidPart, type ClassSolidsRow, type KindSolidContext, type Vec2 } from "@permitzip/bim-kernel";
import { isPocketDoor, resolveDoorOperation, resolveDoorSide, WINDOW_PARTITIONING_KEY } from "./graphics";
import { BOTTOM_RAIL_MM, DIVIDER_MM, MIN_PANE_MM, readGlazingDividers, STILE_MM, type GlazingDividers } from "./glazing-dividers";
import { FRAME_FACE_MM, LEAF_GAP_MM, LEAF_MM } from "./opening-dimensions";
import { GLAZED_LEAF_KEY, GLAZING_DIVIDERS_KEY } from "./parameters";
import { railingClassParts } from "./railing";
import { SECTIONAL_DOOR_BODY } from "./sectional-door";
import { valueOf } from "./values";

/**
 * Doors and windows in 3D, by class (`kernel.class_solids`): what fills the
 * void the kernel cuts in the wall. A door is a frame (two jambs and a head)
 * and its leaf, closed, flush with the face it opens to (two leaves for a
 * double door); a window is a frame, a sill and see-through glass. Sized from
 * the void (width, sill and head, so the body sits exactly in the hole), the
 * wall's thickness and the type's frame depth. Sections and elevations cut
 * the same body.
 */

/** The type's frame depth across the wall, mm; absent: the wall's thickness. */
export const FRAME_DEPTH_KEY = "architecture.frame_depth";

/** A window sill's height and how far it stands proud of each wall face, mm. */
const SILL_MM = 40;
const SILL_PROUD_MM = 25;
/** Glass thickness, mm. */
const GLASS_MM = 6;

interface Hole {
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
  /** 1: opens to the wall's left; -1: its right. */
  readonly side: 1 | -1;
}

function positive(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function holeOf(el: BimElement, ctx: KindSolidContext): Hole | null {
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
  if (b - a < 2 * FRAME_FACE_MM + 1 || hi - lo < 2 * FRAME_FACE_MM + 1) return null;
  const u = { x: dx / len, y: dy / len };
  const wallMm = line.widthMm > 0 ? line.widthMm : FRAME_FACE_MM * 2;
  const frameMm = Math.min(positive(valueOf(el, ctx.elements, FRAME_DEPTH_KEY)) ?? wallMm, wallMm + 2 * SILL_PROUD_MM);
  const hostBaseMm = host ? wallBaseAtMm(host, (a + b) / 2) : 0;
  return { start: line.start, u, n: { x: -u.y, y: u.x }, a, b, lo: ctx.floorMm + hostBaseMm + lo, hi: ctx.floorMm + hostBaseMm + hi, past, wallMm, frameMm, side: resolveDoorSide(el, ctx.elements) };
}

/** A box in the wall: `s0..s1` along it, `d0..d1` across it from its centreline (toward its left), `z0..z1` up. */
function box(h: Hole, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, look?: ClassSolidPart["look"]): ClassSolidPart {
  const at = (s: number, d: number): Vec2 => ({ x: h.start.x + h.u.x * s + h.n.x * d, y: h.start.y + h.u.y * s + h.n.y * d });
  const outline = [at(s0, d0), at(s1, d0), at(s1, d1), at(s0, d1)];
  return { shape: { form: "prism", outline, z0, z1, category: "doors_windows", role: "architecture" }, ...(look ? { look } : {}) };
}

/** Jambs from `bottom` to the head, and the head, the frame's full depth. */
function frame(h: Hole, bottom: number, out: ClassSolidPart[]): void {
  const d = h.frameMm / 2;
  const f = FRAME_FACE_MM;
  const top = h.hi + h.past.above;
  out.push(box(h, h.a - h.past.start, h.a + f, -d, d, bottom, top));
  out.push(box(h, h.b - f, h.b + h.past.end, -d, d, bottom, top));
  out.push(box(h, h.a + f, h.b - f, -d, d, h.hi - f, top));
}

/** The moving panel, including the rails around the clear opening. Never
 * leave a solid backing behind the pane or invert the rails on a tiny leaf. */
function glazedPanel(h: Hole, a: number, b: number, offset: number, top: number, out: ClassSolidPart[], layout?: GlazingDividers | null): void {
  const stile = STILE_MM;
  const bottomRail = BOTTOM_RAIL_MM;
  const l0 = offset - LEAF_MM / 2;
  const l1 = offset + LEAF_MM / 2;
  // The validated grid accepts the exact pane minimum on an undivided axis.
  // Keep the legacy small-leaf fallback for doors without a usable grid.
  if (!layout?.horizontal && !layout?.vertical
    && (b - a <= 2 * stile + MIN_PANE_MM || top - h.lo <= bottomRail + stile + MIN_PANE_MM)) {
    out.push(box(h, a, b, l0, l1, h.lo, top));
    return;
  }
  out.push(box(h, a, a + stile, l0, l1, h.lo, top));
  out.push(box(h, b - stile, b, l0, l1, h.lo, top));
  out.push(box(h, a + stile, b - stile, l0, l1, h.lo, h.lo + bottomRail));
  out.push(box(h, a + stile, b - stile, l0, l1, top - stile, top));
  const left = a + stile, right = b - stile, low = h.lo + bottomRail, high = top - stile;
  // Run verticals continuously. Each horizontal stops at the next vertical,
  // so neither glass nor opaque members overlap at the intersections.
  const column = (x0: number, x1: number) => {
    let z = low;
    for (const fraction of layout?.horizontal ?? []) {
      const centre = low + fraction * (high - low);
      out.push(box(h, x0, x1, offset - GLASS_MM / 2, offset + GLASS_MM / 2, z, centre - DIVIDER_MM / 2, "glazing"));
      out.push(box(h, x0, x1, l0, l1, centre - DIVIDER_MM / 2, centre + DIVIDER_MM / 2));
      z = centre + DIVIDER_MM / 2;
    }
    out.push(box(h, x0, x1, offset - GLASS_MM / 2, offset + GLASS_MM / 2, z, high, "glazing"));
  };
  let x = left;
  for (const fraction of layout?.vertical ?? []) {
    const centre = left + fraction * (right - left);
    column(x, centre - DIVIDER_MM / 2);
    out.push(box(h, centre - DIVIDER_MM / 2, centre + DIVIDER_MM / 2, l0, l1, low, high));
    x = centre + DIVIDER_MM / 2;
  }
  column(x, right);
}

/** Three-sided lining only. The wall void stays open to the floor. */
export const CASED_OPENING_BODY: ClassSolidsRow = {
  classId: "arch.cased_opening",
  label: "Cased opening jambs and head",
  solids(el, ctx) {
    const h = holeOf(el, ctx);
    if (!h) return null;
    const out: ClassSolidPart[] = [];
    frame(h, h.lo, out);
    return out;
  },
};

export const DOOR_BODY: ClassSolidsRow = {
  classId: "arch.door",
  label: "Door frame and leaf",
  solids(el, ctx) {
    const h = holeOf(el, ctx);
    if (!h) return null;
    const out: ClassSolidPart[] = [];
    frame(h, h.lo, out);
    const op = resolveDoorOperation(el, ctx.elements);
    const face = (h.side * h.frameMm) / 2;
    const centered = op.includes("SLIDING") || op === "DOUBLE_SWING_LEFT" || op === "DOUBLE_SWING_RIGHT" || op === "DOUBLE_DOOR_DOUBLE_SWING" || op === "REVOLVING";
    const [d0, d1] = centered ? [-LEAF_MM / 2, LEAF_MM / 2] : [Math.min(face, face - h.side * LEAF_MM), Math.max(face, face - h.side * LEAF_MM)];
    const s0 = h.a + FRAME_FACE_MM;
    const s1 = h.b - FRAME_FACE_MM;
    const top = h.hi - FRAME_FACE_MM;
    if ((op === "SINGLE_SWING_LEFT" || op === "SINGLE_SWING_RIGHT") && valueOf(el, ctx.elements, GLAZED_LEAF_KEY) === true) {
      // Subtracting translated void bounds can round an exact minimum pane below 20 mm.
      const width = el.kind === "opening" ? el.width : h.b - h.a;
      const height = el.kind === "opening" ? el.height : h.hi - h.lo;
      const layout = readGlazingDividers(valueOf(el, ctx.elements, GLAZING_DIVIDERS_KEY), width, height);
      glazedPanel(h, s0, s1, (d0 + d1) / 2, top, out, layout);
    } else if (op.includes("SLIDING") && !isPocketDoor(el, ctx.elements)) {
      const mid = (s0 + s1) / 2;
      glazedPanel(h, s0, mid + 20, -LEAF_MM * 0.45, top, out);
      glazedPanel(h, mid - 20, s1, LEAF_MM * 0.45, top, out);
    } else if (op === "ROLLINGUP") {
      // Ribbed sectional overhead / garage door with horizontal panel rails and top vision lites
      const panels = 4;
      const panelH = (top - h.lo) / panels;
      for (let i = 0; i < panels; i++) {
        const z0 = h.lo + i * panelH;
        const z1 = z0 + panelH - 6;
        if (i === panels - 1 && panelH > 300) {
          const stile = 120;
          out.push(box(h, s0, s0 + stile, d0, d1, z0, z1));
          out.push(box(h, s1 - stile, s1, d0, d1, z0, z1));
          out.push(box(h, s0 + stile, s1 - stile, d0, d1, z0, z0 + 70));
          out.push(box(h, s0 + stile, s1 - stile, d0, d1, z1 - 70, z1));
          out.push(box(h, s0 + stile, s1 - stile, (d0 + d1) / 2 - GLASS_MM / 2, (d0 + d1) / 2 + GLASS_MM / 2, z0 + 70, z1 - 70, "glazing"));
        } else {
          out.push(box(h, s0, s1, d0, d1, z0, z1));
        }
      }
    } else if (op.includes("FOLDING")) {
      // Multi-panel bi-fold door leaves with narrow reveal gaps between panels
      const count = op === "DOUBLE_DOOR_FOLDING" ? 4 : 2;
      const panelW = (s1 - s0) / count;
      for (let i = 0; i < count; i++) {
        const a = s0 + i * panelW + (i === 0 ? 0 : LEAF_GAP_MM / 2);
        const b = s0 + (i + 1) * panelW - (i === count - 1 ? 0 : LEAF_GAP_MM / 2);
        out.push(box(h, a, b, d0, d1, h.lo, top));
      }
    } else if (op === "REVOLVING") {
      // Revolving door: center hub shaft + crossed wings spanning the vestibule
      const mid = (s0 + s1) / 2;
      const r = Math.max(150, (s1 - s0) / 2);
      const hub = 45;
      out.push(box(h, mid - hub, mid + hub, -hub, hub, h.lo, top));
      out.push(box(h, mid - r, mid + r, -GLASS_MM / 2, GLASS_MM / 2, h.lo + 80, top - 80, "glazing"));
      out.push(box(h, mid - GLASS_MM / 2, mid + GLASS_MM / 2, -r, r, h.lo + 80, top - 80, "glazing"));
    } else if (op === "SWING_FIXED_LEFT" || op === "SWING_FIXED_RIGHT") {
      // Active swinging leaf (60%) + vertical mullion + glazed fixed sidelite (40%)
      const clear = s1 - s0;
      const split = op === "SWING_FIXED_LEFT" ? s0 + clear * 0.6 : s1 - clear * 0.6;
      const mul = 40;
      out.push(box(h, split - mul / 2, split + mul / 2, -h.frameMm / 2, h.frameMm / 2, h.lo, top));
      const [actA, actB, fixA, fixB] = op === "SWING_FIXED_LEFT" ? [s0, split - mul / 2, split + mul / 2, s1] : [split + mul / 2, s1, s0, split - mul / 2];
      out.push(box(h, actA, actB, d0, d1, h.lo, top));
      if (fixB - fixA > 40) {
        out.push(box(h, fixA, fixB, -GLASS_MM / 2, GLASS_MM / 2, h.lo + 80, top - 40, "glazing"));
        out.push(box(h, fixA, fixB, -LEAF_MM / 2, LEAF_MM / 2, h.lo, h.lo + 80));
      }
    } else if (op.startsWith("DOUBLE_DOOR")) {
      const mid = (s0 + s1) / 2;
      out.push(box(h, s0, mid - LEAF_GAP_MM / 2, d0, d1, h.lo, top));
      out.push(box(h, mid + LEAF_GAP_MM / 2, s1, d0, d1, h.lo, top));
    } else {
      out.push(box(h, s0, s1, d0, d1, h.lo, top));
    }
    return out;
  },
};

export const WINDOW_BODY: ClassSolidsRow = {
  classId: "arch.window",
  label: "Window frame, sill, mullions and glass",
  solids(el, ctx) {
    const h = holeOf(el, ctx);
    if (!h) return null;
    const out: ClassSolidPart[] = [];
    const sillTop = h.lo + SILL_MM;
    const sillHalf = h.wallMm / 2 + SILL_PROUD_MM;
    out.push(box(h, h.a - h.past.start, h.b + h.past.end, -sillHalf, sillHalf, h.lo, sillTop));
    frame(h, sillTop, out);
    const d = h.frameMm / 2;
    const f = FRAME_FACE_MM;
    out.push(box(h, h.a + f, h.b - f, -d, d, sillTop, sillTop + f));
    const zBot = sillTop + f;
    const zTop = h.hi - f;
    const s0 = h.a + f;
    const s1 = h.b - f;
    if (zTop > zBot) {
      const part = String(valueOf(el, ctx.elements, WINDOW_PARTITIONING_KEY) ?? "SINGLE_PANEL");
      const mul = 36;
      const mulD = Math.min(d, 38);
      if (part === "DOUBLE_PANEL_VERTICAL" || part === "TRIPLE_PANEL_VERTICAL") {
        const count = part === "TRIPLE_PANEL_VERTICAL" ? 3 : 2;
        for (let i = 1; i < count; i++) {
          const m = s0 + ((s1 - s0) * i) / count;
          out.push(box(h, m - mul / 2, m + mul / 2, -mulD, mulD, zBot, zTop));
        }
        out.push(box(h, s0, s1, -GLASS_MM / 2, GLASS_MM / 2, zBot, zTop, "glazing"));
      } else if (part === "DOUBLE_PANEL_HORIZONTAL") {
        // Classic double-hung window: horizontal meeting rail + slightly offset upper/lower glazing panes
        const zMid = (zBot + zTop) / 2;
        out.push(box(h, s0, s1, -mulD, mulD, zMid - mul / 2, zMid + mul / 2));
        out.push(box(h, s0, s1, -GLASS_MM / 2 - 12, GLASS_MM / 2 - 12, zBot, zMid - mul / 2, "glazing"));
        out.push(box(h, s0, s1, -GLASS_MM / 2 + 12, GLASS_MM / 2 + 12, zMid + mul / 2, zTop, "glazing"));
      } else if (part === "TRIPLE_PANEL_TOP" || part === "TRIPLE_PANEL_BOTTOM") {
        const zBar = part === "TRIPLE_PANEL_TOP" ? zBot + (zTop - zBot) * 0.72 : zBot + (zTop - zBot) * 0.28;
        const sMid = (s0 + s1) / 2;
        out.push(box(h, s0, s1, -mulD, mulD, zBar - mul / 2, zBar + mul / 2));
        out.push(box(h, sMid - mul / 2, sMid + mul / 2, -mulD, mulD, part === "TRIPLE_PANEL_TOP" ? zBot : zBar, part === "TRIPLE_PANEL_TOP" ? zBar : zTop));
        out.push(box(h, s0, s1, -GLASS_MM / 2, GLASS_MM / 2, zBot, zTop, "glazing"));
      } else {
        out.push(box(h, s0, s1, -GLASS_MM / 2, GLASS_MM / 2, zBot, zTop, "glazing"));
      }
    }
    return out;
  },
};

export const RAILING_BODY: ClassSolidsRow = {
  classId: "arch.railing",
  label: "Railing posts, rails and infill",
  solids(el, ctx) {
    return railingClassParts(el, ctx);
  },
};

export const ARCHITECTURE_BODIES: readonly ClassSolidsRow[] = [DOOR_BODY, WINDOW_BODY, RAILING_BODY, CASED_OPENING_BODY, SECTIONAL_DOOR_BODY];
