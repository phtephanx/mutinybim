import { symbolOfComponent, type Symbol2D, type SymbolDef, type SymbolPrim } from "@permitzip/bim-kernel";
import type { ComponentDraft, ComponentFormDef, ComponentLabel, ComponentOptionDef, ComponentOptions, ComponentSize } from "@permitzip/bim-pack/runtime";

/**
 * Structural and precast detail components (`structural.*`), contributed by
 * the Structural add-on as symbol rows (`SYMBOL_POINT`, the default form) and
 * parametric forms (`COMPONENT_FORM_POINT`: options such as bar size or stud
 * count, and how each draws for them).
 *
 * Geometry is authored in real millimetres in a local frame (x right, y up,
 * origin at the box's bottom-left) and normalised to the unit box the
 * placement scales, so round things stay round at their true size.
 *
 * Lineweight hierarchy: steel and other material cut in section is `wide`
 * (plates, HSS walls, pad outlines); reinforcing in elevation is `heavy`;
 * hardware seen beyond (rods, nuts, studs, washers) is `medium`; hatching,
 * threads, centrelines and weld-symbol linework are `thin`.
 *
 * Sizes follow published nominal values, restated here in our own words:
 * deformed bar diameters (ASTM A615 bar numbers), ACI 318 standard hook bend
 * diameters and extensions (Table 25.3.1 / 25.3.2), seven-wire prestressing
 * strand diameters (ASTM A416), common headed-stud head sizes, and the AWS
 * A2.4 fillet weld symbol layout.
 */

const IN = 25.4;
export const r3 = (n: number): number => Math.round(n * 1e4) / 1e4;

// ── Published nominal sizes ──────────────────────────────────────────────────

/** Deformed bar numbers and nominal diameters, inches. */
const BAR_DIAMETER_IN: Readonly<Record<string, number>> = {
  "#3": 0.375,
  "#4": 0.5,
  "#5": 0.625,
  "#6": 0.75,
  "#7": 0.875,
  "#8": 1.0,
  "#9": 1.128,
  "#10": 1.27,
  "#11": 1.41,
  "#14": 1.693,
  "#18": 2.257,
};
export const BAR_SIZES = Object.keys(BAR_DIAMETER_IN);

/** A bar's nominal diameter, mm. */
export function barDiameterMm(bar: string): number {
  const d = BAR_DIAMETER_IN[bar];
  if (d === undefined) throw new Error(`"${bar}" is not a bar size; use one of ${BAR_SIZES.join(", ")}.`);
  return d * IN;
}

export interface StandardHook {
  /** Bar diameter, mm. */
  readonly dbMm: number;
  /** Inside bend diameter, mm: 6 db for #3–#8, 8 db for #9–#11, 10 db for #14 and #18. */
  readonly bendDiameterMm: number;
  /** Straight extension past the bend, mm: 12 db for a 90° hook; the larger of 4 db and 2-1/2" for a 180° hook. */
  readonly extensionMm: number;
}

/** ACI 318 standard hook geometry for a bar size and hook angle. */
export function standardHook(bar: string, hook: "90" | "180"): StandardHook {
  const db = barDiameterMm(bar);
  const n = Number(bar.slice(1));
  const factor = n <= 8 ? 6 : n <= 11 ? 8 : 10;
  return { dbMm: db, bendDiameterMm: factor * db, extensionMm: hook === "90" ? 12 * db : Math.max(4 * db, 2.5 * IN) };
}

/** Seven-wire strand nominal diameters, inches. */
const STRAND_DIAMETER_IN: Readonly<Record<string, number>> = { "3/8": 0.375, "1/2": 0.5, "0.6": 0.6 };

/** Headed stud: head diameter and thickness, inches, by shank diameter. */
const STUD_IN: Readonly<Record<string, { readonly shank: number; readonly head: number; readonly headT: number }>> = {
  "1/2": { shank: 0.5, head: 1.0, headT: 0.3125 },
  "5/8": { shank: 0.625, head: 1.25, headT: 0.3125 },
  "3/4": { shank: 0.75, head: 1.25, headT: 0.375 },
  "7/8": { shank: 0.875, head: 1.375, headT: 0.375 },
};

/** Anchor rod diameters, inches. */
const ROD_IN: Readonly<Record<string, number>> = { "5/8": 0.625, "3/4": 0.75, "7/8": 0.875, "1": 1.0, "1-1/4": 1.25, "1-1/2": 1.5 };

// ── Unit-box drawing helpers (author in mm, emit unit box) ────────────────────

type Pen = "thin" | "medium" | "wide" | "heavy";
type Pattern = "solid" | "dashed" | "hidden" | "center" | "phantom" | "dotted";

export class Sketch {
  readonly prims: SymbolPrim[] = [];
  readonly labels: ComponentLabel[] = [];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {}

  p(x: number, y: number): readonly [number, number] {
    return [r3(x / this.w), r3(y / this.h)];
  }

  line(pts: readonly (readonly [number, number])[], pen: Pen, pattern?: Pattern): void {
    this.prims.push({ k: "line", pts: pts.map(([x, y]) => this.p(x, y)), pen, ...(pattern && pattern !== "solid" ? { pattern } : {}) });
  }

  rect(x: number, y: number, w: number, h: number, pen: Pen, pattern?: Pattern): void {
    this.line([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], pen, pattern);
  }

  fill(pts: readonly (readonly [number, number])[], grey: number): void {
    this.prims.push({ k: "fill", pts: pts.map(([x, y]) => this.p(x, y)), grey });
  }

  fillRect(x: number, y: number, w: number, h: number, grey: number): void {
    this.fill([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], grey);
  }

  circle(cx: number, cy: number, r: number, pen: Pen): void {
    this.prims.push({ k: "circle", c: this.p(cx, cy), r: r3(r / this.w), pen });
  }

  /** A round dot (filled polygon, true size). */
  dot(cx: number, cy: number, r: number, grey = 0, steps = 20): void {
    this.fill(arcPts(cx, cy, r, 0, 360, steps).slice(0, -1), grey);
  }

  label(x: number, y: number, text: string, anchor: ComponentLabel["anchor"], below = false, sizeMm = 2): void {
    if (!text) return;
    this.labels.push({ at: this.p(x, y), text, sizeMm, anchor, ...(below ? { below: true } : {}) });
  }

  /** Parallel hatch lines at `angleDeg` clipped to the box [x0,x1]×[y0,y1]. */
  hatchRect(x0: number, y0: number, x1: number, y1: number, angleDeg: number, spacing: number, pen: Pen = "thin"): void {
    for (const seg of hatchBox(x0, y0, x1, y1, angleDeg, spacing)) this.line(seg, pen);
  }

  draft(): ComponentDraft {
    return { prims: this.prims, ...(this.labels.length > 0 ? { labels: this.labels } : {}) };
  }
}

function arcPts(cx: number, cy: number, r: number, fromDeg: number, toDeg: number, steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((fromDeg + ((toDeg - fromDeg) * i) / steps) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

/** Lines at `angleDeg` every `spacing` mm, clipped to an axis-aligned box. */
export function hatchBox(x0: number, y0: number, x1: number, y1: number, angleDeg: number, spacing: number): [[number, number], [number, number]][] {
  const out: [[number, number], [number, number]][] = [];
  if (!(spacing > 0) || x1 <= x0 || y1 <= y0) return out;
  const a = (angleDeg * Math.PI) / 180;
  const d: [number, number] = [Math.cos(a), Math.sin(a)];
  const n: [number, number] = [-d[1], d[0]];
  const corners: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const offs = corners.map(([x, y]) => x * n[0] + y * n[1]);
  const lo = Math.min(...offs);
  const hi = Math.max(...offs);
  for (let o = Math.ceil(lo / spacing) * spacing; o <= hi; o += spacing) {
    // Points with x·n = o, parametrised along d, clipped to the box (Liang–Barsky on a line).
    const base: [number, number] = [n[0] * o, n[1] * o];
    let t0 = -1e12;
    let t1 = 1e12;
    const clip = (p: number, q: number): boolean => {
      if (Math.abs(p) < 1e-12) return q >= 0;
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      return t0 <= t1;
    };
    if (!clip(-d[0], base[0] - x0) || !clip(d[0], x1 - base[0]) || !clip(-d[1], base[1] - y0) || !clip(d[1], y1 - base[1])) continue;
    if (t1 - t0 < 1e-6) continue;
    out.push([
      [base[0] + d[0] * t0, base[1] + d[1] * t0],
      [base[0] + d[0] * t1, base[1] + d[1] * t1],
    ]);
  }
  return out;
}

/** A small deterministic generator, so a component draws the same every time. */
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const str = (o: ComponentOptions, k: string): string => String(o[k]);
const num = (o: ComponentOptions, k: string): number => Number(o[k]);
const flag = (o: ComponentOptions, k: string): boolean => o[k] === true;

// ── Option defs ──────────────────────────────────────────────────────────────

const BAR_OPTION: ComponentOptionDef = { name: "bar", label: "Bar size", kind: "choice", values: BAR_SIZES, default: "#5", help: "Deformed bar number; sets the bar diameter." };

const len = (name: string, label: string, minIn: number, maxIn: number, defIn: number, help?: string): ComponentOptionDef => ({
  name,
  label,
  kind: "length",
  minMm: r3(minIn * IN),
  maxMm: r3(maxIn * IN),
  default: r3(defIn * IN),
  ...(help ? { help } : {}),
});

// ── The components ───────────────────────────────────────────────────────────

interface StructuralComponent {
  readonly sym: Omit<Symbol2D, "prims">;
  readonly form: Omit<ComponentFormDef, "id">;
}

const given = (g: { readonly widthMm?: number; readonly heightMm?: number }, w: number, h: number): ComponentSize => ({ widthMm: g.widthMm ?? w, heightMm: g.heightMm ?? h });

const REBAR_SECTION: StructuralComponent = {
  sym: { id: "structural.rebar_section", name: "Reinforcing bar, cut (dot)", category: "structure", widthMm: 0.625 * IN, heightMm: 0.625 * IN },
  form: {
    options: [BAR_OPTION],
    size: (o, g) => {
      const db = barDiameterMm(str(o, "bar"));
      return given(g, db, db);
    },
    draw: (_o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      const r = Math.min(s.widthMm, s.heightMm) / 2;
      k.dot(s.widthMm / 2, s.heightMm / 2, r, 0, 24);
      return k.draft();
    },
  },
};

/** The hook's centreline in mm (x right, y up), bar along the bottom, bend at the right end. */
export function hookCenterline(bar: string, hook: "90" | "180", widthMm: number): { readonly pts: [number, number][]; readonly heightMm: number } {
  const { dbMm: db, bendDiameterMm: D, extensionMm: ext } = standardHook(bar, hook);
  const R = D / 2 + db / 2;
  const cx = Math.max(db / 2, widthMm - db / 2 - R);
  const cy = db / 2 + R;
  const straight: [number, number][] = [[0, db / 2], [cx, db / 2]];
  if (hook === "90") {
    const bend = arcPts(cx, cy, R, -90, 0, 12).slice(1);
    return { pts: [...straight, ...bend, [cx + R, cy + ext]], heightMm: cy + ext };
  }
  const bend = arcPts(cx, cy, R, -90, 90, 24).slice(1);
  return { pts: [...straight, ...bend, [Math.max(0, cx - ext), cy + R]], heightMm: cy + R + db / 2 };
}

const REBAR_HOOK: StructuralComponent = {
  sym: { id: "structural.rebar_hook", name: "Reinforcing bar standard hook (elevation)", category: "structure", widthMm: 18 * IN, heightMm: 9.7 * IN },
  form: {
    options: [BAR_OPTION, { name: "hook", label: "Hook", kind: "choice", values: ["90", "180"], default: "90", help: "Standard hook angle, degrees." }],
    size: (o, g) => {
      const w = g.widthMm ?? 18 * IN;
      return given(g, w, hookCenterline(str(o, "bar"), str(o, "hook") as "90" | "180", w).heightMm);
    },
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      k.line(hookCenterline(str(o, "bar"), str(o, "hook") as "90" | "180", s.widthMm).pts, "heavy");
      return k.draft();
    },
  },
};

const STRAND_PATTERN: StructuralComponent = {
  sym: { id: "structural.strand_pattern", name: "Prestressing strand pattern (dots)", category: "structure", widthMm: 6.5 * IN, heightMm: 0.5 * IN },
  form: {
    options: [
      { name: "strand", label: "Strand diameter", kind: "choice", values: Object.keys(STRAND_DIAMETER_IN), default: "1/2", help: "Nominal seven-wire strand diameter, inches." },
      { name: "rows", label: "Rows", kind: "count", min: 1, max: 8, default: 1 },
      { name: "columns", label: "Strands per row", kind: "count", min: 1, max: 24, default: 4 },
      len("spacing", "Strand spacing", 1.5, 12, 2, "Centre to centre, both ways."),
    ],
    size: (o, g) => {
      const d = (STRAND_DIAMETER_IN[str(o, "strand")] ?? 0.5) * IN;
      const sp = num(o, "spacing");
      return given(g, (num(o, "columns") - 1) * sp + d, (num(o, "rows") - 1) * sp + d);
    },
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      const d = (STRAND_DIAMETER_IN[str(o, "strand")] ?? 0.5) * IN;
      const cols = num(o, "columns");
      const rows = num(o, "rows");
      const x = (i: number) => (cols === 1 ? s.widthMm / 2 : d / 2 + (i * (s.widthMm - d)) / (cols - 1));
      const y = (j: number) => (rows === 1 ? s.heightMm / 2 : d / 2 + (j * (s.heightMm - d)) / (rows - 1));
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) k.dot(x(i), y(j), d / 2, 0, 16);
      return k.draft();
    },
  },
};

const BEARING_PAD: StructuralComponent = {
  sym: { id: "structural.bearing_pad", name: "Bearing pad, cut (elastomeric or random-oriented fiber)", category: "structure", widthMm: 4.5 * IN, heightMm: 0.5 * IN },
  form: {
    options: [{ name: "pad", label: "Pad type", kind: "choice", values: ["elastomeric", "random_fiber"], default: "elastomeric", help: "Plain elastomeric (cross-hatched) or random-oriented fiber (short random strokes)." }],
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      const { widthMm: w, heightMm: h } = s;
      k.fillRect(0, 0, w, h, 1);
      if (str(o, "pad") === "elastomeric") {
        // Tight cross-hatch, spacing set by the pad thickness so it reads at any size.
        const sp = Math.max(h / 2.5, 1);
        k.hatchRect(0, 0, w, h, 45, sp);
        k.hatchRect(0, 0, w, h, -45, sp);
      } else {
        // Random-oriented fibres: short strokes at seeded angles, no two pads alike in pattern but every draw the same.
        const rnd = seeded(Math.round(w * 7 + h * 13));
        const n = Math.max(6, Math.min(80, Math.round((w * h) / Math.max((h * h) / 3, 1))));
        const l = Math.min(h * 0.8, w / 6);
        for (let i = 0; i < n; i++) {
          const cx = l / 2 + rnd() * (w - l);
          const cy = h * 0.15 + rnd() * h * 0.7;
          const a = rnd() * Math.PI;
          const dx = (Math.cos(a) * l) / 2;
          const dy = Math.max(-h * 0.14, Math.min(h * 0.14, (Math.sin(a) * l) / 2));
          k.line([[cx - dx, cy - dy], [cx + dx, cy + dy]], "thin");
        }
      }
      k.rect(0, 0, w, h, "wide");
      return k.draft();
    },
  },
};

/**
 * A step in a footing or wall, as a plan or detail note: the outline jogs at the riser and the word STEP sits
 * above. A drafting indication only, drawn where the drafter puts it: the model has no step, and nothing
 * here checks, sizes or levels one. Rotate it to lie along the run; mirror it to put the high side the other way.
 */
const STEP_SYMBOL: StructuralComponent = {
  sym: { id: "structural.step_symbol", name: "Step symbol (drafting note; no stepped geometry)", category: "structure", widthMm: 24 * IN, heightMm: 12 * IN },
  form: {
    options: [
      { name: "label", label: "Text", kind: "text", maxLength: 12, default: "STEP", help: "Written above the step; leave empty for the line alone." },
      { name: "crossLine", label: "Cross line at the step", kind: "flag", default: true, help: "A thin dashed line through the riser, across the run, to show where the step falls." },
    ],
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      const { widthMm: w, heightMm: h } = s;
      const low = h * 0.3;
      const high = h * 0.6;
      k.line([[0, low], [w / 2, low], [w / 2, high], [w, high]], "medium");
      if (o["crossLine"] === true) k.line([[w / 2, 0], [w / 2, h * 0.8]], "thin", "dashed");
      const text = str(o, "label");
      if (text) k.labels.push({ at: [0.5, 0.92], text, sizeMm: 3, anchor: "middle", orientation: "along", mask: true });
      return k.draft();
    },
  },
};

function drawStud(k: Sketch, cx: number, top: number, length: number, dia: string): void {
  const st = STUD_IN[dia] ?? STUD_IN["3/4"]!;
  const ds = st.shank * IN;
  const hd = st.head * IN;
  const ht = Math.min(st.headT * IN, length / 4);
  const bottom = top - length;
  k.line([[cx - ds / 2, top], [cx - ds / 2, bottom + ht]], "medium");
  k.line([[cx + ds / 2, top], [cx + ds / 2, bottom + ht]], "medium");
  k.rect(cx - hd / 2, bottom, hd, ht, "medium");
  k.line([[cx, top], [cx, bottom]], "thin", "center");
}

const HEADED_STUD: StructuralComponent = {
  sym: { id: "structural.headed_stud", name: "Headed shear stud anchor (elevation)", category: "anchors", widthMm: 1.25 * IN, heightMm: 4 * IN },
  form: {
    options: [{ name: "diameter", label: "Shank diameter", kind: "choice", values: Object.keys(STUD_IN), default: "3/4", help: "Nominal shank diameter, inches; sets the head size. Height is the stud length." }],
    size: (o, g) => given(g, (STUD_IN[str(o, "diameter")] ?? STUD_IN["3/4"]!).head * IN, 4 * IN),
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      drawStud(k, s.widthMm / 2, s.heightMm, s.heightMm, str(o, "diameter"));
      return k.draft();
    },
  },
};

const EMBED_PLATE: StructuralComponent = {
  sym: { id: "structural.embed_plate", name: "Embed plate with headed studs (section)", category: "structure", widthMm: 8 * IN, heightMm: 4.5 * IN },
  form: {
    options: [
      { name: "studs", label: "Studs in this row", kind: "count", min: 1, max: 8, default: 2 },
      { name: "stud", label: "Stud diameter", kind: "choice", values: Object.keys(STUD_IN), default: "1/2" },
      len("thickness", "Plate thickness", 0.25, 2, 0.5),
      len("studLength", "Stud length", 2, 12, 4),
    ],
    size: (o, g) => given(g, 8 * IN, num(o, "thickness") + num(o, "studLength")),
    draw: (o, s) => {
      const k = new Sketch(s.widthMm, s.heightMm);
      const { widthMm: w, heightMm: h } = s;
      const t = Math.min(num(o, "thickness"), h / 2);
      // Plate face flush with the concrete surface at the top of the box; studs hang into the concrete.
      k.fillRect(0, h - t, w, t, 0);
      k.rect(0, h - t, w, t, "wide");
      const n = num(o, "studs");
      for (let i = 0; i < n; i++) drawStud(k, ((i + 0.5) * w) / n, h - t, h - t, str(o, "stud"));
      return k.draft();
    },
  },
};

const WELD_SYMBOL: StructuralComponent = {
  sym: { id: "structural.weld_symbol", name: "Fillet weld symbol (AWS A2.4)", category: "annotation", widthMm: 8 * IN, heightMm: 4 * IN },
  form: {
    options: [
      { name: "side", label: "Weld side", kind: "choice", values: ["arrow", "other", "both"], default: "arrow", help: "Arrow side draws below the reference line, other side above." },
      { name: "size", label: "Weld size", kind: "text", maxLength: 12, default: "1/4", help: "Leg size, written left of the weld symbol." },
      { name: "length", label: "Length / pitch", kind: "text", maxLength: 16, default: "", help: "Weld length or length-pitch, written right of the symbol." },
      { name: "fieldWeld", label: "Field weld", kind: "flag", default: false, help: "Flag at the arrow junction." },
      { name: "allAround", label: "Weld all around", kind: "flag", default: false, help: "Circle at the arrow junction." },
      { name: "tail", label: "Tail note", kind: "text", maxLength: 24, default: "", help: "Process or reference in the tail; leave empty for no tail." },
    ],
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const yRef = 0.6 * h;
      const xJ = 0.22 * w; // arrow meets the reference line
      const tail = str(o, "tail");
      const xEnd = tail ? 0.86 * w : w;
      // Reference line and arrow (leader) with a filled head at the joint.
      k.line([[xJ, yRef], [xEnd, yRef]], "thin");
      k.line([[xJ, yRef], [0, 0]], "thin");
      const ux = -xJ;
      const uy = -yRef;
      const l = Math.hypot(ux, uy) || 1;
      const head = Math.min(0.14 * h, 0.4 * l);
      const bx = (ux / l) * head;
      const by = (uy / l) * head;
      const nx = (-uy / l) * head * 0.3;
      const ny = (ux / l) * head * 0.3;
      k.fill([[0, 0], [-bx + nx, -by + ny], [-bx - nx, -by - ny]], 0);
      // Fillet weld triangle(s): vertical leg on the left, below the line for arrow side, above for other side.
      const leg = 0.2 * h;
      const xs = 0.5 * w;
      const side = str(o, "side");
      const sides: (1 | -1)[] = side === "both" ? [-1, 1] : side === "other" ? [1] : [-1];
      for (const dir of sides) {
        k.line([[xs, yRef], [xs, yRef + dir * leg], [xs + leg, yRef]], "thin");
        const gap = 0.05 * h;
        k.label(xs - gap, yRef + dir * gap, str(o, "size"), "end", dir < 0);
        k.label(xs + leg + gap, yRef + dir * gap, str(o, "length"), "start", dir < 0);
      }
      if (flag(o, "allAround")) k.circle(xJ, yRef, 0.07 * h, "thin");
      if (flag(o, "fieldWeld")) {
        const top = yRef + 0.36 * h;
        const f = 0.14 * h;
        k.line([[xJ, yRef], [xJ, top]], "thin");
        k.fill([[xJ, top], [xJ + f * 1.2, top - f / 2], [xJ, top - f]], 0);
      }
      if (tail) {
        k.line([[xEnd, yRef], [xEnd + 0.08 * w, yRef + 0.12 * h]], "thin");
        k.line([[xEnd, yRef], [xEnd + 0.08 * w, yRef - 0.12 * h]], "thin");
        k.label(xEnd + 0.1 * w, yRef - 0.05 * h, tail, "start", true);
      }
      return k.draft();
    },
  },
};

const DT_FLANGE_CONNECTOR: StructuralComponent = {
  sym: { id: "structural.dt_flange_connector", name: "Double-tee flange-to-flange connector (section)", category: "structure", widthMm: 14 * IN, heightMm: 4 * IN },
  form: {
    options: [
      { name: "jumper", label: "Jumper", kind: "choice", values: ["plate", "round_bar"], default: "plate", help: "Slug welded across the joint between the two faceplates." },
      len("gap", "Joint width", 0.25, 3, 1),
    ],
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const g = Math.min(num(o, "gap"), w / 4);
      const tp = Math.min(0.375 * IN, w / 20); // faceplate thickness
      const hp = 0.62 * h; // faceplate depth from the top of the flange
      const mid = w / 2;
      for (const dir of [-1, 1] as const) {
        const face = mid + (dir * g) / 2;
        const back = face + dir * tp;
        const x0 = Math.min(face, back);
        // Embedded faceplate at the joint, flush with the top of the flange.
        k.fillRect(x0, h - hp, tp, hp, 0);
        k.rect(x0, h - hp, tp, hp, "wide");
        // Deformed anchor bar welded to the back of the plate, bent down into the flange.
        const yBar = h - 0.32 * h;
        const run = 0.24 * w;
        k.line([[back, yBar], [back + dir * run, yBar], [back + dir * (w / 2 - g / 2 - tp - 0.06 * w), 0.18 * h]], "heavy");
      }
      // Jumper in the joint, welded to both faceplates (filled weld marks at its top corners), set down from
      // the flange top so the joint sealant and backer rod fit above it.
      const jTop = h - 0.32 * h;
      if (str(o, "jumper") === "plate") {
        const jt = Math.min(0.4 * h, jTop - (h - hp));
        k.fillRect(mid - g / 2, jTop - jt, g, jt, 0.55);
        k.rect(mid - g / 2, jTop - jt, g, jt, "wide");
      } else {
        const r = Math.min(g / 2, (jTop - (h - hp)) / 2);
        k.dot(mid, jTop - r, r, 0.55);
        k.circle(mid, jTop - r, r, "wide");
      }
      const wl = Math.min(g / 2, 0.08 * h);
      for (const dir of [-1, 1] as const) {
        const face = mid + (dir * g) / 2;
        k.fill([[face, jTop], [face - dir * wl, jTop], [face, jTop - wl]], 0);
      }
      return k.draft();
    },
  },
};

const ANCHOR_ROD: StructuralComponent = {
  sym: { id: "structural.anchor_rod", name: "Anchor rod with nut, washer and embedded head (elevation)", category: "anchors", widthMm: 2.25 * IN, heightMm: 18 * IN },
  form: {
    options: [
      { name: "diameter", label: "Rod diameter", kind: "choice", values: Object.keys(ROD_IN), default: "3/4" },
      len("projection", "Threaded projection", 2, 12, 4, "Threads shown above the top nut and washer down this far from the rod top."),
    ],
    size: (o, g) => given(g, 3 * (ROD_IN[str(o, "diameter")] ?? 0.75) * IN, 18 * IN),
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const d = Math.min((ROD_IN[str(o, "diameter")] ?? 0.75) * IN, w / 2);
      const cx = w / 2;
      const nutW = 1.5 * d;
      const nutH = 0.9 * d;
      const washerW = w;
      const washerT = Math.max(0.25 * d, 3);
      const proj = Math.min(num(o, "projection"), h * 0.6);
      const topNutY = h - 0.5 * d - nutH; // rod stands a half diameter proud of the nut
      const washerY = topNutY - washerT;
      // Embedded head: heavy hex nut at the bottom.
      const headY = 0;
      // Rod shank.
      k.line([[cx - d / 2, headY + nutH], [cx - d / 2, h]], "medium");
      k.line([[cx + d / 2, headY + nutH], [cx + d / 2, h]], "medium");
      k.line([[cx - d / 2, h], [cx + d / 2, h]], "medium");
      // Threads over the projection.
      const pitch = Math.max(d / 4, 2);
      for (let y = h - proj; y < h - pitch / 2; y += pitch) k.line([[cx - d / 2, y], [cx + d / 2, y + pitch / 2]], "thin");
      for (const [y, ww, hh] of [[headY, nutW, nutH], [topNutY, nutW, nutH], [washerY, washerW, washerT]] as const) {
        k.fillRect(cx - ww / 2, y, ww, hh, 1);
        k.rect(cx - ww / 2, y, ww, hh, "medium");
      }
      for (const y of [headY, topNutY]) {
        k.line([[cx - nutW / 4, y], [cx - nutW / 4, y + nutH]], "thin");
        k.line([[cx + nutW / 4, y], [cx + nutW / 4, y + nutH]], "thin");
      }
      k.line([[cx, -0.25 * d], [cx, h + 0.25 * d]], "thin", "center");
      return k.draft();
    },
  },
};

const BASE_PLATE: StructuralComponent = {
  sym: { id: "structural.base_plate", name: "Column base plate, cut, with anchor rod holes", category: "structure", widthMm: 14 * IN, heightMm: 1 * IN },
  form: {
    options: [
      len("thickness", "Plate thickness", 0.25, 4, 1),
      { name: "holes", label: "Rod holes in this cut", kind: "count", min: 0, max: 6, default: 2 },
      len("edge", "Hole edge distance", 0.75, 6, 1.75, "Plate edge to the first hole's centre."),
      len("hole", "Hole diameter", 0.5, 3.5, 1.3125, "Oversized hole for the anchor rod."),
    ],
    size: (o, g) => given(g, 14 * IN, num(o, "thickness")),
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const n = num(o, "holes");
      const hole = Math.min(num(o, "hole"), w / Math.max(2 * n, 2));
      const edge = Math.min(Math.max(num(o, "edge"), hole / 2), w / 2);
      const centres = n === 0 ? [] : n === 1 ? [w / 2] : Array.from({ length: n }, (_, i) => edge + (i * (w - 2 * edge)) / (n - 1));
      // Solid steel poché, interrupted at each hole; holes drawn as hidden lines through the thickness.
      let x = 0;
      for (const c of [...centres, w + hole]) {
        const a = Math.min(c - hole / 2, w);
        if (a > x) k.fillRect(x, 0, a - x, h, 0);
        x = Math.max(x, c + hole / 2);
      }
      for (const c of centres) {
        k.line([[c - hole / 2, 0], [c - hole / 2, h]], "thin", "hidden");
        k.line([[c + hole / 2, 0], [c + hole / 2, h]], "thin", "hidden");
        k.line([[c, -0.4 * h], [c, 1.4 * h]], "thin", "center");
      }
      k.rect(0, 0, w, h, "wide");
      return k.draft();
    },
  },
};

const GROUT_PAD: StructuralComponent = {
  sym: { id: "structural.grout_pad", name: "Non-shrink grout bed, cut (stippled)", category: "structure", widthMm: 16 * IN, heightMm: 1.5 * IN },
  form: {
    options: [{ name: "shoulder", label: "Edges", kind: "choice", values: ["square", "sloped"], default: "square", help: "Sloped: 45° grout shoulders past the plate edges." }],
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const inset = str(o, "shoulder") === "sloped" ? Math.min(h, w / 4) : 0;
      const outline: [number, number][] = [[0, 0], [w, 0], [w - inset, h], [inset, h]];
      k.fill(outline, 1);
      // Stipple: seeded dots spread over the bed, kept inside the sloped shoulders.
      const rnd = seeded(Math.round(w * 3 + h * 11));
      const r = Math.max(Math.min(h, w) * 0.035, 0.4);
      const count = Math.max(8, Math.min(220, Math.round((w * h) / Math.max((h * h) / 14, 1))));
      for (let i = 0; i < count; i++) {
        const y = r * 2 + rnd() * (h - 4 * r);
        const lo = inset * (y / h) + r * 2;
        const hi = w - inset * (y / h) - r * 2;
        if (hi <= lo) continue;
        k.dot(lo + rnd() * (hi - lo), y, r * (0.6 + rnd() * 0.6), 0, 6);
      }
      k.line([...outline, [0, 0]], "medium");
      return k.draft();
    },
  },
};

const SEALANT_BACKER_ROD: StructuralComponent = {
  sym: { id: "structural.sealant_backer_rod", name: "Joint sealant on backer rod (section)", category: "structure", widthMm: 0.75 * IN, heightMm: 1.25 * IN },
  form: {
    options: [{ name: "rod", label: "Backer rod", kind: "choice", values: ["closed_cell", "open_cell"], default: "closed_cell", help: "Closed-cell rod draws solid; open-cell dotted." }],
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      // Sealant bead: depth about half the joint width, tooled concave on top, bearing on the rod below.
      const depth = Math.min(w / 2, h * 0.45);
      const sag = Math.min(0.12 * w, depth / 3);
      const top = arcCurve(0, h, w, h, -sag, 10);
      const r = Math.min(w / 2, (h - depth) / 2);
      const cy = h - depth - r + Math.min(sag, r * 0.3);
      // Sealant: from the top-left, along the tooled face, down the right joint face to the rod, around the rod top, back up.
      const bead: [number, number][] = [...top, [w, h - depth + sag], ...arcPts(w / 2, cy, r, 0, 180, 12), [0, h - depth + sag]];
      k.fill(bead, 0.55);
      k.line([...bead, top[0]!], "medium");
      if (str(o, "rod") === "closed_cell") {
        k.dot(w / 2, cy, r, 0.9, 24);
        k.circle(w / 2, cy, r, "medium");
      } else {
        k.line(arcPts(w / 2, cy, r, 0, 360, 24), "medium", "dotted");
      }
      return k.draft();
    },
  },
};

/** Points along a shallow circular-ish sag from (x0,y0) to (x1,y1); `sag` < 0 dips down. */
function arcCurve(x0: number, y0: number, x1: number, y1: number, sag: number, steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + sag * 4 * t * (1 - t)];
  });
}

const HSS_SECTION: StructuralComponent = {
  sym: { id: "structural.hss_section", name: "Rectangular HSS, cut (hollow, rounded corners)", category: "structure", widthMm: 6 * IN, heightMm: 6 * IN },
  form: {
    options: [
      len("wall", "Wall thickness", 0.125, 1, 0.25),
      { name: "poche", label: "Wall poché", kind: "choice", values: ["solid", "none"], default: "solid", help: "Solid black walls, or outlines only." },
    ],
    draw: (o, s) => {
      const { widthMm: w, heightMm: h } = s;
      const k = new Sketch(w, h);
      const t = Math.min(num(o, "wall"), Math.min(w, h) / 4);
      // Corner radii: outside twice the wall, inside one wall.
      const ro = Math.min(2 * t, Math.min(w, h) / 2);
      const ri = Math.max(ro - t, 0);
      const outer = roundedRect(0, 0, w, h, ro);
      const inner = roundedRect(t, t, w - 2 * t, h - 2 * t, ri).reverse();
      if (str(o, "poche") === "solid") k.fill([...outer, outer[0]!, inner[inner.length - 1]!, ...inner], 0);
      k.line([...outer, outer[0]!], "wide");
      k.line([...inner, inner[0]!], "wide");
      return k.draft();
    },
  },
};

function roundedRect(x: number, y: number, w: number, h: number, r: number): [number, number][] {
  if (r <= 0) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  return [
    ...arcPts(x + w - r, y + r, r, -90, 0, 4),
    ...arcPts(x + w - r, y + h - r, r, 0, 90, 4),
    ...arcPts(x + r, y + h - r, r, 90, 180, 4),
    ...arcPts(x + r, y + r, r, 180, 270, 4),
  ];
}

const COMPONENTS: readonly StructuralComponent[] = [
  REBAR_SECTION,
  REBAR_HOOK,
  STRAND_PATTERN,
  BEARING_PAD,
  EMBED_PLATE,
  HEADED_STUD,
  WELD_SYMBOL,
  DT_FLANGE_CONNECTOR,
  ANCHOR_ROD,
  BASE_PLATE,
  GROUT_PAD,
  SEALANT_BACKER_ROD,
  HSS_SECTION,
  STEP_SYMBOL,
];

function defaults(form: Omit<ComponentFormDef, "id">): ComponentOptions {
  return Object.fromEntries(form.options.map((d) => [d.name, d.default]));
}

/** The parametric forms (`COMPONENT_FORM_POINT`). */
export const STRUCTURAL_COMPONENT_FORMS: readonly ComponentFormDef[] = COMPONENTS.map((c) => ({ id: c.sym.id, ...c.form }));

/** The default forms as detail components: every option at its default, at its default size. */
export const STRUCTURAL_DETAIL_COMPONENTS: readonly Symbol2D[] = COMPONENTS.map((c) => {
  const o = defaults(c.form);
  const size = c.form.size ? c.form.size(o, {}) : { widthMm: c.sym.widthMm, heightMm: c.sym.heightMm };
  return { ...c.sym, widthMm: r3(size.widthMm), heightMm: r3(size.heightMm), prims: c.form.draw(o, size).prims };
});

/** The symbol rows (`SYMBOL_POINT`). */
export const STRUCTURAL_DETAIL_SYMBOLS: readonly SymbolDef[] = STRUCTURAL_DETAIL_COMPONENTS.map(symbolOfComponent);
