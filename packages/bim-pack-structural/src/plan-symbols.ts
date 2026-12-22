import { fineLengthText, lengthText, paperTextWidth, slabTop, symbolOfComponent, type BimElement, type Symbol2D, type SymbolDef, type UnitSystem } from "@permitzip/bim-kernel";
import type { ComponentDraft, ComponentFormDef, ComponentOptionDef, ComponentOptions, ComponentSize } from "@permitzip/bim-pack/runtime";
import { Sketch } from "./detail-components";

/**
 * Structural plan symbols: the compact drafting marks a structural plan carries
 * to state a construction condition, as drawing content (not model elements).
 *
 * - `structural.deck_bare`: bare metal roof deck. A circle hatched with parallel
 *   lines, a solid tapered leader and a boxed note.
 * - `structural.deck_composite`: concrete over metal deck. The same marker with
 *   a note naming topping, reinforcement and the top-of-structural-concrete
 *   elevation; the note sits beside the circle on a long leader or above it on
 *   a short one.
 * - `structural.negative_moment_note`: a boxed reinforcement note with one or
 *   two tapered leaders to the girders it applies to.
 *
 * They are placed and edited as parametric drawing components (`drafting.component`
 * in a script, the detail-component placement in the editor), so they move,
 * rotate, delete, undo, save and print like any drawing item. They model no deck,
 * rib, slab or bar and design nothing: every figure in a note is what the engineer
 * typed (or a snapshot of a slab's own elevation taken on request). A missing
 * figure is left out of the note, never filled in.
 *
 * Unlike a section component, a plan symbol is paper-sized: its circle, box,
 * leader and text keep their printed size whatever the view's scale. The option
 * `viewScale` is the scale denominator of the view it is placed in; its overall
 * size is that many times the printed size. Placing it through the script
 * helper sets it from the view. Lengths in options are printed (paper) mm.
 *
 * Families, for the placement lists and the script catalogue:
 * Structural, Deck Symbols (deck_bare, deck_composite) and Structural,
 * Reinforcement Symbols (negative_moment_note).
 */

export const DECK_BARE_SYMBOL = "structural.deck_bare";
export const DECK_COMPOSITE_SYMBOL = "structural.deck_composite";
export const NEGATIVE_MOMENT_SYMBOL = "structural.negative_moment_note";

export const STRUCTURAL_PLAN_SYMBOL_FAMILIES = {
  "Deck Symbols": [DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL],
  "Reinforcement Symbols": [NEGATIVE_MOMENT_SYMBOL],
} as const;

// ── Note text: what the engineer entered, nothing else ────────────────────────

const clean = (s: string | undefined | null): string => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

export interface BareDeckFields {
  readonly profile?: string;
  readonly gauge?: string;
  /** Type or manufacturer reference, e.g. `TYPE "B"`. */
  readonly deckType?: string;
  /** The sheet the general notes are on, e.g. `S0.02`. */
  readonly reference?: string;
  readonly instructions?: string;
}

const deckDescription = (f: Pick<BareDeckFields, "profile" | "gauge" | "deckType">): string => [clean(f.profile), clean(f.gauge) ? `${clean(f.gauge)} GA` : "", clean(f.deckType)].filter(Boolean).join(" ");

/** `1.5WR 22 GA TYPE "B" MTL DECK REF GENERAL NOTES ON SHT S0.02`, with only what was given. */
export function bareDeckNote(f: BareDeckFields): string {
  const desc = deckDescription(f);
  const ref = clean(f.reference);
  const first = [desc, desc || ref ? "MTL DECK" : "", ref ? `REF GENERAL NOTES ON SHT ${ref}` : ""].filter(Boolean).join(" ");
  return [first, clean(f.instructions)].filter(Boolean).join("\n");
}

export interface CompositeDeckFields extends BareDeckFields {
  /** As it should print, e.g. `3"` (use `formatPlanLength` to write it in the project's units). */
  readonly topping?: string;
  readonly total?: string;
  /** Welded-wire reinforcement designation, e.g. `6x6 W2.9xW2.9 WWF`. */
  readonly wwr?: string;
  /** The elevation figure only, e.g. `114'-0"`. */
  readonly tosc?: string;
}

/** The TOSC line, then `3" CONC SLAB REINF WITH 6x6 W2.9xW2.9 WWF ON 3VL 20 GA MTL DECK REF GENERAL NOTES ON SHT S0.01 (TOTAL SLAB THICKNESS = 6")`. */
export function compositeDeckNote(f: CompositeDeckFields): string {
  const desc = deckDescription(f);
  const ref = clean(f.reference);
  const slab = [clean(f.topping) ? `${clean(f.topping)} CONC SLAB` : "", clean(f.wwr) ? `REINF WITH ${clean(f.wwr)}` : ""].filter(Boolean).join(" ");
  const deck = [desc ? `ON ${desc} MTL DECK` : "", ref ? `REF GENERAL NOTES ON SHT ${ref}` : ""].filter(Boolean).join(" ");
  const total = clean(f.total) ? `(TOTAL SLAB THICKNESS = ${clean(f.total)})` : "";
  const body = [slab, deck, clean(f.instructions), total].filter(Boolean).join(" ");
  return [clean(f.tosc) ? `${TOSC_PREFIX}${clean(f.tosc)}` : "", body].filter(Boolean).join("\n");
}

export interface NegativeMomentFields {
  readonly barSize?: string;
  /** As it should print, e.g. `8'-0"`. */
  readonly barLength?: string;
  readonly spacing?: string;
  /** Clear cover or offset from TOSC, e.g. `1"`. */
  readonly cover?: string;
  /** Where it applies, e.g. `OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED`. */
  readonly location?: string;
  readonly instructions?: string;
}

/** `#3 x 8'-0" AT 12" OC 1" CLR FROM TOSC OVER EVERY GIRDER ...`, with only what was given. */
export function negativeMomentNote(f: NegativeMomentFields): string {
  const bar = [clean(f.barSize), clean(f.barLength) ? `x ${clean(f.barLength)}` : ""].filter(Boolean).join(" ");
  const parts = [bar, clean(f.spacing) ? `AT ${clean(f.spacing)} OC` : "", clean(f.cover) ? `${clean(f.cover)} CLR FROM TOSC` : "", clean(f.location), clean(f.instructions)];
  return parts.filter(Boolean).join(" ");
}

/**
 * A length as the project reads it in a note: inches under a foot (`3"`) and feet-inches above
 * (`8'-0"`) for an imperial project, millimetres for a metric one.
 */
export function formatPlanLength(mm: number, units: UnitSystem): string {
  return units === "imperial" && Math.abs(mm) < 12 * 25.4 - 1e-6 ? fineLengthText(mm, units) : lengthText(mm, units);
}

export const TOSC_PREFIX = "TOSC EL = ";

/** Store generated dimensions in mm in the note template. Only an explicit
 * noteUnits setting opts into substitution. Freehand text is always literal. */
export function planLengthToken(mm: number): string {
  if (!Number.isFinite(mm)) throw new Error("A plan dimension must be a finite length.");
  return `{mm:${mm}}`;
}

function slabToscMm(elements: Readonly<Record<string, BimElement>>, slabId: string): number | null {
  const slab = elements[slabId];
  if (slab?.kind !== "slab" || ("deleted" in slab && slab.deleted)) return null;
  const p = slab.placement;
  if (p?.kind !== "area" || (p.slope && p.slope.rise !== 0)) return null;
  const level = elements[p.levelId];
  if (level?.kind !== "level" || ("deleted" in level && level.deleted)) return null;
  const elevation = level.elevationMm + slabTop(slab).topMm;
  return Number.isFinite(elevation) ? elevation : null;
}

/** Elevations use the same level datum and display precision as the model. */
export function slabToscToken(elements: Readonly<Record<string, BimElement>>, slabId: string): string | null {
  const mm = slabToscMm(elements, slabId);
  return mm === null ? null : `{tosc:${mm}}`;
}

export function slabToscFigure(elements: Readonly<Record<string, BimElement>>, slabId: string, units: UnitSystem): string | null {
  const mm = slabToscMm(elements, slabId);
  return mm === null ? null : lengthText(mm, units);
}

export type PlanSymbolLinkState = "current" | "stale" | "slab_missing" | "no_elevation" | "no_tosc_line";

/**
 * Whether a note linked to a slab still states that slab's elevation. Only the
 * TOSC line is linked; every other word is the engineer's and is never judged
 * or rewritten here.
 */
export function planSymbolLinkState(elements: Readonly<Record<string, BimElement>>, note: string, slabId: string, units: UnitSystem): { readonly state: PlanSymbolLinkState; readonly current: string | null; readonly stated: string | null } {
  const elevations = note.split("\n").filter((l) => l.startsWith(TOSC_PREFIX));
  const stated = elevations.length === 1 ? elevations[0]?.slice(TOSC_PREFIX.length) ?? null : null;
  const slab = elements[slabId];
  if (!slab || slab.kind !== "slab" || ("deleted" in slab && slab.deleted)) return { state: "slab_missing", current: null, stated };
  const current = slabToscFigure(elements, slabId, units);
  if (current === null) return { state: "no_elevation", current, stated };
  if (stated === null) return { state: "no_tosc_line", current, stated };
  return { state: stated === current ? "current" : "stale", current, stated };
}

/** The note with its TOSC line replaced by `figure`, every other line untouched; null when it has no TOSC line to replace. */
export function withToscFigure(note: string, figure: string): string | null {
  const lines = note.split("\n");
  const i = lines.findIndex((l) => l.startsWith(TOSC_PREFIX));
  if (i < 0 || lines.some((line, index) => index !== i && line.startsWith(TOSC_PREFIX))) return null;
  lines[i] = `${TOSC_PREFIX}${figure}`;
  return lines.join("\n");
}

// ── Layout (printed mm; origin at the marker or the note's centre) ────────────

type P = readonly [number, number];
type Seg = { readonly pts: readonly P[]; readonly pen: "thin" | "medium" | "wide" };
interface Geo {
  readonly lines: Seg[];
  readonly fills: (readonly P[])[];
  readonly texts: { readonly x: number; readonly y: number; readonly lineOffsetMm: number; readonly text: string }[];
  readonly cap: number;
}

const PAD = 1.4;
const CHAR_W = 0.95;
const LINE_H = 1.5;

/** Word-wrapped lines; a paragraph break (a new line in the note) always starts a new line. */
export function wrapPlanNote(note: string, maxChars: number, cap?: number, width?: number): string[] {
  const out: string[] = [];
  const fits = (text: string) => text.length <= maxChars && (cap === undefined || width === undefined || paperTextWidth(text, cap) <= width);
  for (const para of note.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && fits(`${line} ${word}`)) {
        line += ` ${word}`;
        continue;
      }
      if (line) out.push(line);
      line = "";
      // Long designations and wide glyphs must still fit the printed box.
      for (const char of word) {
        if (line && !fits(line + char)) {
          out.push(line);
          line = "";
        }
        line += char;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** A text option holds at most this many characters; a longer note continues in the next option. */
export const PLAN_NOTE_PART_MAX = 120;
export const PLAN_NOTE_KEYS = ["note", "note2", "note3", "note4"] as const;
/** The longest note a symbol keeps: four options of 120 characters. */
export const PLAN_NOTE_MAX = PLAN_NOTE_KEYS.length * PLAN_NOTE_PART_MAX;

/** Split for storage only, preserving separators and line breaks exactly. */
export function planNoteOptions(note: string): Record<string, string> {
  if (note.length > PLAN_NOTE_MAX) throw new Error(`The note is ${note.length} characters; a plan symbol keeps at most ${PLAN_NOTE_MAX}. Shorten it, or put the rest in a general note.`);
  if (note.split(/\s+/).some((word) => word.length > PLAN_NOTE_PART_MAX)) throw new Error(`A word in the note is longer than ${PLAN_NOTE_PART_MAX} characters. Break it up.`);
  const parts: Record<string, string> = {};
  let start = 0;
  for (const key of PLAN_NOTE_KEYS) {
    let end = Math.min(start + PLAN_NOTE_PART_MAX, note.length);
    if (end < note.length && note.charCodeAt(end - 1) >= 0xd800 && note.charCodeAt(end - 1) <= 0xdbff) end--;
    parts[key] = note.slice(start, end);
    if (end === note.length) return parts;
    start = end;
  }
  throw new Error("Shorten the note to fit four text fields without splitting a character.");
}

export function rawPlanNoteOf(options: ComponentOptions | undefined): string {
  return PLAN_NOTE_KEYS.map((k) => (typeof options?.[k] === "string" ? String(options[k]) : "")).join("");
}

/** Resolve only typed mm placeholders. Never parse engineering prose or round a formatted measurement twice. */
export function planNoteOf(options: ComponentOptions | undefined, units?: UnitSystem): string {
  const note = rawPlanNoteOf(options);
  const original = options?.["noteUnits"];
  if (original !== "metric" && original !== "imperial") return note;
  const display = units ?? original;
  return note.replace(/\{(mm|tosc):(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\}/g, (literal, kind: string, value: string) => {
    const mm = Number(value);
    if (!Number.isFinite(mm)) return literal;
    return kind === "tosc" ? lengthText(mm, display) : formatPlanLength(mm, display);
  });
}

const num = (o: ComponentOptions, k: string): number => Number(o[k]);
const str = (o: ComponentOptions, k: string): string => String(o[k]);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function wedge(e: P, normalOut: P, target: P, base: number): P[] {
  const t: P = [-normalOut[1], normalOut[0]];
  return [[e[0] + (t[0] * base) / 2, e[1] + (t[1] * base) / 2], [e[0] - (t[0] * base) / 2, e[1] - (t[1] * base) / 2], target];
}

function noteBox(o: ComponentOptions, cx: number, cy: number, geo: { lines: Seg[]; texts: Geo["texts"] }, noteLines: readonly string[]): { bw: number; bh: number } {
  const cap = num(o, "textSize");
  const bw = num(o, "noteWidth");
  const bh = noteLines.length * cap * LINE_H + 2 * PAD;
  geo.lines.push({ pts: [[cx - bw / 2, cy - bh / 2], [cx + bw / 2, cy - bh / 2], [cx + bw / 2, cy + bh / 2], [cx - bw / 2, cy + bh / 2], [cx - bw / 2, cy - bh / 2]], pen: "medium" });
  // One shared baseline keeps the paragraph upright and in order when its box turns.
  noteLines.forEach((text, i) => geo.texts.push({ x: cx, y: cy - cap / 2, lineOffsetMm: (i - (noteLines.length - 1) / 2) * cap * LINE_H, text }));
  return { bw, bh };
}

function linesOf(o: ComponentOptions): string[] {
  const cap = num(o, "textSize");
  const width = num(o, "noteWidth") - 2 * PAD;
  return wrapPlanNote(planNoteOf(o), Math.max(1, Math.floor(width / (CHAR_W * cap))), cap, width);
}

function markerGeometry(o: ComponentOptions): Geo {
  const geo = { lines: [] as Seg[], fills: [] as (readonly P[])[], texts: [] as Geo["texts"] };
  const D = num(o, "circleDia");
  const R = D / 2;
  geo.lines.push({ pts: Array.from({ length: 41 }, (_, i): P => [R * Math.cos((i / 40) * 2 * Math.PI), R * Math.sin((i / 40) * 2 * Math.PI)]), pen: "medium" });
  const vertical = str(o, "hatch") === "vertical";
  for (let k = 1; k < 6; k++) {
    const a = -R + (k * D) / 6;
    const half = Math.sqrt(Math.max(0, R * R - a * a));
    geo.lines.push({ pts: vertical ? [[a, -half], [a, half]] : [[-half, a], [half, a]], pen: "thin" });
  }
  const noteLines = linesOf(o);
  if (noteLines.length > 0) {
    const cap = num(o, "textSize");
    const bw = num(o, "noteWidth");
    const bh = noteLines.length * cap * LINE_H + 2 * PAD;
    const gap = num(o, "leaderGap");
    const shift = num(o, "noteShift");
    const base = Math.min(num(o, "leaderBase"), bw - 2, bh - 2);
    const pos = str(o, "notePos");
    const horiz = pos === "above" || pos === "below";
    const limit = Math.max(0, (horiz ? bw : bh) / 2 - base / 2 - 1);
    const attach = clamp(num(o, "attachShift"), -limit, limit);
    let cx = shift;
    let cy = 0;
    let e: P = [0, 0];
    let n: P = [0, -1];
    if (pos === "above") { cy = R + gap + bh / 2; e = [cx + attach, cy - bh / 2]; n = [0, -1]; }
    else if (pos === "below") { cy = -(R + gap + bh / 2); e = [cx + attach, cy + bh / 2]; n = [0, 1]; }
    else if (pos === "right") { cx = R + gap + bw / 2; cy = shift; e = [cx - bw / 2, cy + attach]; n = [-1, 0]; }
    else { cx = -(R + gap + bw / 2); cy = shift; e = [cx + bw / 2, cy + attach]; n = [1, 0]; }
    noteBox(o, cx, cy, geo, noteLines);
    const d = Math.hypot(e[0], e[1]) || 1;
    geo.fills.push(wedge(e, n, [(e[0] / d) * R, (e[1] / d) * R], base));
  }
  return { ...geo, cap: num(o, "textSize") };
}

/** Printed mm: four marks, 5.5 apart and 16 long, centred across the girder; the first at the leader tip, the rest stepping away from the note. */
export const REBAR_MARK_COUNT = 4;
export const REBAR_MARK_PITCH = 5.5;
export const REBAR_MARK_LENGTH = 16;

function negativeMomentGeometry(o: ComponentOptions): Geo {
  const geo = { lines: [] as Seg[], fills: [] as (readonly P[])[], texts: [] as Geo["texts"] };
  const noteLines = linesOf(o);
  const { bw, bh } = noteBox(o, 0, 0, geo, noteLines.length > 0 ? noteLines : [""]);
  const base = Math.min(num(o, "leaderBase"), bw - 2, bh - 2);
  const targets: P[] = [[num(o, "leader1X"), num(o, "leader1Y")]];
  if (o["twoLeaders"] === true) targets.push([num(o, "leader2X"), num(o, "leader2Y")]);
  for (const t of targets) {
    const ex = Math.abs(t[0]) - bw / 2;
    const ey = Math.abs(t[1]) - bh / 2;
    // Hide the entire group if its first stroke would run through the note.
    // The other strokes extend away from the box.
    if (ey <= 0 && ex <= REBAR_MARK_LENGTH / 2) continue;
    // Symbolic top-bar marks: four parallel lines across the girder, the first at this leader's tip. They show
    // that bars are there; they do not give the count, spacing or length (the note does).
    const away = t[1] >= 0 ? 1 : -1;
    for (let i = 0; i < REBAR_MARK_COUNT; i++) {
      const y = t[1] + i * REBAR_MARK_PITCH * away;
      geo.lines.push({ pts: [[t[0] - REBAR_MARK_LENGTH / 2, y], [t[0] + REBAR_MARK_LENGTH / 2, y]], pen: "medium" });
    }
    const m = base / 2 + 1;
    if (ey >= ex) {
      const s = Math.sign(t[1]);
      geo.fills.push(wedge([clamp(t[0], -(bw / 2 - m), bw / 2 - m), (s * bh) / 2], [0, s], t, base));
    } else {
      const s = Math.sign(t[0]);
      geo.fills.push(wedge([(s * bw) / 2, clamp(t[1], -(bh / 2 - m), bh / 2 - m)], [s, 0], t, base));
    }
  }
  return { ...geo, cap: num(o, "textSize") };
}

function bounds(g: Geo): { minX: number; minY: number; maxX: number; maxY: number } {
  const pts = [...g.lines.flatMap((l) => l.pts), ...g.fills.flat()];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function sizeOf(g: Geo, scale: number): ComponentSize {
  const b = bounds(g);
  return { widthMm: Math.max(1, (b.maxX - b.minX) * scale), heightMm: Math.max(1, (b.maxY - b.minY) * scale) };
}

function drawGeo(g: Geo, scale: number, size: ComponentSize): ComponentDraft {
  const b = bounds(g);
  const k = new Sketch(size.widthMm, size.heightMm);
  const at = (p: P): [number, number] => [(p[0] - b.minX) * scale, (p[1] - b.minY) * scale];
  for (const l of g.lines) k.line(l.pts.map(at), l.pen);
  for (const f of g.fills) k.fill(f.map(at), 0);
  for (const t of g.texts) {
    const [x, y] = at([t.x, t.y]);
    if (t.text) k.labels.push({ at: k.p(x, y), sizeMm: g.cap, anchor: "middle", text: t.text, orientation: "along", lineOffsetMm: t.lineOffsetMm });
  }
  return k.draft();
}

// ── Options and forms ─────────────────────────────────────────────────────────

const sn = (name: string, label: string, min: number, max: number, def: number, help?: string): ComponentOptionDef => ({ name, label: `${label} (whole mm)`, kind: "count", min, max, default: def, ...(help ? { help } : {}) });
const ln = (name: string, label: string, min: number, max: number, def: number, help?: string): ComponentOptionDef => ({ name, label, kind: "length", minMm: min, maxMm: max, default: def, ...(help ? { help } : {}) });

const NOTE_OPTIONS = (help: string): readonly ComponentOptionDef[] =>
  PLAN_NOTE_KEYS.map((name, i) => ({ name, label: i === 0 ? "Note text" : `Note text, continued (${i + 1})`, kind: "text" as const, maxLength: PLAN_NOTE_PART_MAX, default: "", help: i === 0 ? `${help} Up to ${PLAN_NOTE_MAX} characters; a longer note continues in the next fields.` : "Carries on from the field above." }));
const SHARED: readonly ComponentOptionDef[] = [
  { name: "noteUnits", label: "Generated length units", kind: "choice", values: ["literal", "imperial", "metric"], default: "literal", help: "Leave hand-written notes literal. Generated dimensions keep the original millimetres and print in the model units." },
  { name: "viewScale", label: "View scale (1 : n)", kind: "count", min: 1, max: 1000, default: 48, help: "The scale denominator of the view it is placed in. The symbol keeps its printed size at that scale." },
  ln("textSize", "Text height (printed)", 1.5, 6, 2.4, "Capital height on the sheet."),
  ln("noteWidth", "Note box width (printed)", 20, 160, 55),
  ln("leaderBase", "Leader width at the box (printed)", 1, 20, 6, "The tapered leader is this wide where it leaves the box and a point at the far end."),
];

function markerOptions(note: string, notePos: string, gap: number, hatch: string): readonly ComponentOptionDef[] {
  return [
    ...NOTE_OPTIONS(note),
    ...SHARED,
    ln("circleDia", "Circle diameter (printed)", 4, 40, 9),
    { name: "hatch", label: "Circle hatch", kind: "choice", values: ["horizontal", "vertical"], default: hatch },
    { name: "notePos", label: "Note box position", kind: "choice", values: ["above", "below", "left", "right"], default: notePos },
    ln("leaderGap", "Distance from circle to note box (printed)", 2, 150, gap, "A long gap gives the long side leader; a short one the compact leader above the circle."),
    sn("noteShift", "Slide the note box sideways (printed)", -80, 80, 0),
    sn("attachShift", "Slide the leader along the box edge (printed)", -60, 60, 0),
    { name: "linkedSlab", label: "Linked slab id", kind: "text", modelReference: true, maxLength: 80, default: "", help: "Set by the script helper when the elevation line was read from a slab; empty for a hand-written note." },
  ];
}

const NEG_OPTIONS: readonly ComponentOptionDef[] = [
  ...NOTE_OPTIONS("The reinforcement instruction, as the engineer states it."),
  ...SHARED,
  { name: "twoLeaders", label: "Second leader", kind: "flag", default: true },
  sn("leader1X", "First leader point, across from the box centre (printed)", -200, 200, -32),
  sn("leader1Y", "First leader point, up from the box centre (printed)", -200, 200, -16),
  sn("leader2X", "Second leader point, across from the box centre (printed)", -200, 200, 32),
  sn("leader2Y", "Second leader point, up from the box centre (printed)", -200, 200, -16),
];

interface PlanSymbol {
  readonly sym: Pick<Symbol2D, "id" | "name" | "category">;
  readonly options: readonly ComponentOptionDef[];
  readonly geometry: (o: ComponentOptions) => Geo;
}

const PLAN_SYMBOLS: readonly PlanSymbol[] = [
  {
    sym: { id: DECK_BARE_SYMBOL, name: "Deck symbol: bare metal roof deck (drafting note)", category: "annotation" },
    options: markerOptions("Deck profile, gauge, type and the sheet of the general notes, as the engineer states them.", "above", 8, "horizontal"),
    geometry: markerGeometry,
  },
  {
    sym: { id: DECK_COMPOSITE_SYMBOL, name: "Deck symbol: concrete over metal deck (drafting note)", category: "annotation" },
    options: markerOptions("Topping, reinforcement, deck, elevation and references, as the engineer states them.", "right", 40, "vertical"),
    geometry: markerGeometry,
  },
  {
    sym: { id: NEGATIVE_MOMENT_SYMBOL, name: "Reinforcement symbol: negative-moment bars over girders (drafting note)", category: "annotation" },
    options: NEG_OPTIONS,
    geometry: negativeMomentGeometry,
  },
];

const defaults = (options: readonly ComponentOptionDef[]): ComponentOptions => Object.fromEntries(options.map((d) => [d.name, d.default]));
/** A default sample note so the default form shows the symbol's layout. */
const SAMPLE = "NOTE TEXT";
const sample = (o: ComponentOptions): ComponentOptions => ({ ...o, note: planNoteOf(o) === "" ? SAMPLE : o["note"] ?? "" });

type DisplayContext = { readonly unitSystem: UnitSystem };
function displayOptions(o: ComponentOptions, context?: DisplayContext): ComponentOptions {
  return context && o["noteUnits"] !== "literal" ? { ...o, noteUnits: context.unitSystem } : o;
}

export const STRUCTURAL_PLAN_SYMBOL_FORMS: readonly ComponentFormDef[] = PLAN_SYMBOLS.map((s) => ({
  id: s.sym.id,
  options: s.options,
  size: (o, _given, context?: DisplayContext) => sizeOf(s.geometry(displayOptions(o, context)), num(o, "viewScale")),
  draw: (o, size, context?: DisplayContext) => drawGeo(s.geometry(displayOptions(o, context)), num(o, "viewScale"), size),
}));

const R3 = (n: number): number => Math.round(n * 1e3) / 1e3;

/** The default forms as symbol rows (`SYMBOL_POINT`), drawn at the default 1:48 with a placeholder note. */
export const STRUCTURAL_PLAN_SYMBOLS: readonly SymbolDef[] = PLAN_SYMBOLS.map((s) => {
  const o = sample(defaults(s.options));
  const g = s.geometry(o);
  const size = sizeOf(g, num(o, "viewScale"));
  const draft = drawGeo(g, num(o, "viewScale"), size);
  return symbolOfComponent({ ...s.sym, widthMm: R3(size.widthMm), heightMm: R3(size.heightMm), prims: draft.prims });
});
