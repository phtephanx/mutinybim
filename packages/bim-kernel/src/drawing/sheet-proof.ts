/**
 * Print Proof: a printed sheet checked against the model that printed it.
 *
 * MutinyBIM draws its own sheets, so the answer key is free. `sheetProof`
 * redraws each viewport of a sheet exactly as the sheet prints it, works out
 * which model element or drawing item printed each piece of text, and reports
 * where the paper says something the model does not:
 *
 * - `collision`: two printed labels (tags, marks, space labels, dimension
 *   text, notes) land on top of each other (#718), or a sheet note covers
 *   text in a schedule. Their boxes cross by at least 1 mm both ways,
 *   or one is at least half covered. `tight`: they
 *   cross by 0.3 to 1 mm, touching rather than illegible. Text boxes are
 *   estimated from the kernel's glyph widths, not measured from a font, so a
 *   near miss can read as a hit and the other way round. A view where so
 *   many labels collide that its scale can't hold them is `dense`.
 * - `label_off_host`: a space's or room's label prints outside its own
 *   outline (#746), unless a leadered tag points back to it.
 * - `value_mismatch`: a printed value disagrees with the model: an authored
 *   tag's text vs its host's mark, a tag printing "?" because its host has no
 *   value, a list-schedule cell the evaluated schedule holds but the paper
 *   doesn't print. Title-block fields set but not printed are the
 *   `title-field-not-printing` lint rule's job (bim-lint), not repeated here.
 * - `unit_leak`: on a metric model, printed text still says feet, inches,
 *   square feet or linear feet (#659), each tagged by source: `generated`
 *   (the kernel formatted a model value), `typed` (words a person entered) or
 *   `nominal` (a trade size such as 4" PVC, a name in metric markets too).
 *   The words inside text boxes are read too: a note's are typed, a live
 *   diagram's labels and a field block's lines are the kernel's.
 * - `title_block_overflow`: a title block value that does not fit its slot
 *   even wrapped and shrunk to the legible minimum (`title-block-fit.ts`),
 *   so it prints cut short with "…". The sheet is not issuable as drawn.
 *   A value that wrapped or shrank to fit is not a finding.
 * - `note_overhang`: a sheet note prints outside the border or into the title strip.
 * - `viewport_overhang`: a viewport's printed frame runs past the sheet's
 *   drawing area (inside the border, left of the title block), the same rule
 *   and words as the warning an edit gets (`frameOverhang`).
 * - `viewport_overlap`: two viewports' printed frames overlap (by more than
 *   0.5 mm both ways), e.g. a schedule whose footer notes or grand total run
 *   down onto the schedule placed under it.
 *
 * Pure: it builds scenes and reads the model, and changes nothing.
 */
import { drawTag, tagHasLeader } from "../annotation/annotations";
import { textWidth } from "../annotation/text-layout";
import { OVERHANG_TOLERANCE_MM, sheetDrawingBounds } from "../layout/sheet-layout";
import { boxToPaper, type TextBlock } from "../annotation/text-note";
import { elementLook } from "../categories/element";
import { documentIndex } from "../commands/views";
import { resolveViewElement } from "../documents";
import { fineLengthText, unitSystemOf } from "../display-units";
import { convexIntersectionArea, signedPolygonArea } from "../placement/area-pieces";
import { viewModelLevel } from "../levels";
import { elementsOfKind } from "../store";
import { formatScheduleCell } from "../schedules/cell-links";
import { scheduleV2Paper } from "../schedules/paper";
import { scheduleTable, type EvaluatedSchedule } from "../schedules/schedule";
import { spaceOutlines } from "../spaces/space-geometry";
import { spacesOnLevel } from "../spaces/space-index";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";
import { pointInPolygon } from "./polygon-clip";
import type { Primitive } from "./sheet";
import { estimatedTextBox } from "./printed-text";
export { estimatedTextBox } from "./printed-text";
import { buildSheetSceneFor, drawView, sheetViewportOverhangs, sheetViewportOverlaps, frameForViewport, modelToPaper, paperToModel, planAutoPartMarks, sheetViewports, spaceLabelAnchorInView, spaceLabelLines, type SheetDrawOptions, type ViewFrame } from "./views";

export type SheetProofKind = "collision" | "tight" | "label_off_host" | "value_mismatch" | "unit_leak" | "title_block_overflow" | "viewport_overhang" | "viewport_overlap" | "note_overhang";

/** Where an imperial string on a metric sheet came from. */
export type UnitLeakSource = "generated" | "typed" | "nominal";

export interface SheetProofFinding {
  readonly kind: SheetProofKind;
  /** The elements, drawing items or views involved (a view id when the text has no model owner). */
  readonly ids: readonly string[];
  /** Paper mm on the sheet. */
  readonly at: Vec2;
  readonly message: string;
  /** Unit leaks: who wrote the imperial text. */
  readonly source?: UnitLeakSource;
  /** Collisions and tight pairs: the view both labels print in (absent: across views or sheet notes). */
  readonly viewId?: string;
  /** Collisions and tight pairs inside a dense view (see `SheetProofView.dense`). */
  readonly dense?: boolean;
}

/** One viewport's labels: how many print, how many sit in a collision, and whether it is too dense for its scale. */
export interface SheetProofView {
  readonly viewId: string;
  readonly labels: number;
  readonly crowded: number;
  /** At least DENSE_VIEW_MIN_LABELS labels and DENSE_VIEW_CROWDED_SHARE of them in a collision: the scale can't hold them. */
  readonly dense: boolean;
}

export interface SheetProofResult {
  readonly sheetId: string;
  readonly sheetNumber: string;
  readonly findings: readonly SheetProofFinding[];
  readonly counts: Readonly<Record<SheetProofKind, number>>;
  /** Distinct labels in at least one collision. */
  readonly crowdedLabels: number;
  readonly views: readonly SheetProofView[];
}

export interface SheetProofOptions extends Partial<Pick<SheetDrawOptions, "projectName" | "projectNumber" | "firmName" | "backgrounds">> {
  /** Boxes must overlap by more than this to count at all, paper mm (default 0.3). */
  readonly overlapToleranceMm?: number;
  /** Only the label checks (collision, tight): skips schedule value checks, hosts and units. */
  readonly labelsOnly?: boolean;
}

type TextPrim = Extract<Primitive, { kind: "text" }>;

type OwnerKind = "tag" | "space_label" | "part_mark" | "dimension" | "note" | "grid" | "element_tag" | "view";

interface PrintedText {
  readonly text: string;
  readonly poly: readonly Vec2[];
  readonly center: Vec2;
  readonly box: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
  /** Element or drawing item that printed it; null: the view itself (marks, level heads, unattributed). */
  readonly owner: string | null;
  readonly ownerKind: OwnerKind;
  readonly viewId: string | null;
  /** Viewport index on the sheet; -1 for sheet-level text. */
  readonly vp: number;
  /** A schedule cell's row: the elements it lists. */
  readonly rowIds?: readonly string[];
}

const DEFAULT_TOLERANCE_MM = 0.3;
/** Boxes crossing this far both ways (paper mm) collide. */
export const COLLISION_DEPTH_MM = 1.0;
/** A label this much covered by another collides, however shallow the crossing. */
export const COLLISION_COVERED_SHARE = 0.5;
/** A view is dense when it prints at least this many labels... */
export const DENSE_VIEW_MIN_LABELS = 40;
/** ...and at least this share of them collide. */
export const DENSE_VIEW_CROWDED_SHARE = 0.3;
const key = (text: string, at: Vec2) => `${text}|${at.x.toFixed(2)}|${at.y.toFixed(2)}`;

function bboxOf(poly: readonly Vec2[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function centerOf(poly: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

/** Penetration depth of two convex polygons by separating axes (<= 0: apart). */
function penetration(a: readonly Vec2[], b: readonly Vec2[]): number {
  let least = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) continue;
      const nx = -(q.y - p.y) / len;
      const ny = (q.x - p.x) / len;
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const v of a) {
        const d = v.x * nx + v.y * ny;
        if (d < aMin) aMin = d;
        if (d > aMax) aMax = d;
      }
      for (const v of b) {
        const d = v.x * nx + v.y * ny;
        if (d < bMin) bMin = d;
        if (d > bMax) bMax = d;
      }
      const over = Math.min(aMax, bMax) - Math.max(aMin, bMin);
      if (over < least) least = over;
      if (least <= 0) return least;
    }
  }
  return least;
}

function printed(t: TextPrim, owner: string | null, ownerKind: OwnerKind, viewId: string | null, vp: number): PrintedText {
  const poly = estimatedTextBox(t);
  return { text: t.text, poly, center: centerOf(poly), box: bboxOf(poly), owner, ownerKind, viewId, vp };
}

/**
 * What a text box prints, grouped by paragraph so soft-wrapped lines (e.g.
 * "Length 10" followed by "ft") stay joined for unit-leak checks. Its words are
 * laid out in the box rather than drawn as text primitives, so the unit check
 * reads them here. Only a stored note holds words a person typed. A field
 * block's filled-in template and a live diagram's labels are laid out by the
 * kernel from the model, so they are traced like the rest of its untraced text.
 * A list number or bullet is not part of the words.
 */
function blockLines(model: ModelState, block: TextBlock, viewId: string | null, vp: number): PrintedText[] {
  const item = elementOf(model, block.itemId);
  const note = item?.kind === "drawing_item" && item.shape === "text";
  const byParagraph = new Map<number, { parts: string[]; minX: number; minY: number; maxX: number; maxY: number }>();
  for (const line of block.layout.lines) {
    const text = line.pieces.filter((p) => !p.marker).map((p) => p.text).join("").trim();
    if (!text) continue;
    const entry = byParagraph.get(line.paragraph);
    if (entry) {
      entry.parts.push(text);
      entry.minX = Math.min(entry.minX, line.left);
      entry.minY = Math.min(entry.minY, line.top);
      entry.maxX = Math.max(entry.maxX, line.right);
      entry.maxY = Math.max(entry.maxY, line.top + line.height);
    } else {
      byParagraph.set(line.paragraph, { parts: [text], minX: line.left, minY: line.top, maxX: line.right, maxY: line.top + line.height });
    }
  }
  const out: PrintedText[] = [];
  for (const p of byParagraph.values()) {
    const poly = [
      { x: p.minX, y: p.minY },
      { x: p.maxX, y: p.minY },
      { x: p.maxX, y: p.maxY },
      { x: p.minX, y: p.maxY },
    ].map((pt) => boxToPaper(block, pt));
    out.push({ text: p.parts.join(" "), poly, center: centerOf(poly), box: bboxOf(poly), owner: note ? block.itemId : null, ownerKind: note ? "note" : "view", viewId, vp });
  }
  return out;
}

/** Check each printed line in paper coordinates. Empty box space and leaders can cross the frame. */
function noteOverhang(block: TextBlock, area: ReturnType<typeof sheetDrawingBounds>): Vec2 | undefined {
  const t = OVERHANG_TOLERANCE_MM;
  for (const line of block.layout.lines) {
    const first = line.pieces.find(piece => piece.text.trim());
    if (!first) continue;
    const leading = first.text.slice(0, first.text.length - first.text.trimStart().length);
    const left = first.x + textWidth(first.face, leading, first.em);
    for (const x of [left, line.right]) {
      for (const y of [line.top, line.top + line.height]) {
        const p = boxToPaper(block, { x, y });
        if (p.x < area.min.x - t || p.x > area.max.x + t || p.y < area.min.y - t || p.y > area.max.y + t) return p;
      }
    }
  }
  return undefined;
}

function noteBox(origin: Vec2, w: number, h: number, rotation: number): Vec2[] {
  const rad = (rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ].map((p) => ({ x: origin.x + p.x * c - p.y * s, y: origin.y + p.x * s + p.y * c }));
}

const isPlan = (v: ViewElement) => v.viewType === "floor_plan" || v.viewType === "ceiling_plan";

/** Imperial units in printed text, by family. */
const IMPERIAL: ReadonlyArray<{ readonly family: string; readonly re: RegExp }> = [
  { family: "ft-in", re: /\d\s*['′]\s*-?\s*\d+(?:\s+\d+\/\d+)?\s*["″]/ },
  { family: "sq ft", re: /\d\s*(?:SF|SQ\.?\s*FT|ft²|ft2|sq\.?\s*ft)(?![A-Za-z0-9])/i },
  { family: "LF", re: /\d\s*LF\b/ },
  { family: "feet", re: /\d\s*['′](?![\w'])|\d\s*(?:FT|ft|feet|FEET)\b/ },
  // "in. w.g." / "in. w.c." is a pressure, not a length (rate and pressure units are their own family, #659 leaves them out).
  { family: "inches", re: /\d\s*["″]|\d\s*(?:in\.|IN\.|inch(?:es)?|INCH(?:ES)?)(?!\s*w\.?\s*[gc])/i },
];

/** Angles in degrees, minutes and seconds (`N 90°00'00" E`): the same marks as feet and inches, and no length. */
// Allow spaces in compass bearings. A freestanding degree value followed
// by a separate length (e.g. a bend and its offset) must keep that length.
const DMS_ANGLE = /\b[NS]\s*\d{1,3}\s*°\s*[0-5]?\d(?:\.\d+)?\s*['′](?:\s*[0-5]?\d(?:\.\d+)?\s*["″])?\s*[EW]\b|\d{1,3}°[0-5]?\d(?:\.\d+)?['′](?:[0-5]?\d(?:\.\d+)?["″])?/gi;

/** The imperial unit family a printed string uses, or null. */
export function imperialUnitIn(text: string): string | null {
  const lengths = text.replace(DMS_ANGLE, "°");
  for (const { family, re } of IMPERIAL) if (re.test(lengths)) return family;
  return null;
}

function elementOf(model: ModelState, id: string | null): BimElement | undefined {
  if (!id) return undefined;
  const el = model.elements[id];
  return el && !("deleted" in el && el.deleted) ? el : undefined;
}

function hostOutlines(model: ModelState, el: BimElement | undefined): Array<readonly Vec2[]> {
  if (!el) return [];
  if (el.kind === "space") return spaceOutlines(model.elements, el);
  if (el.kind === "room") return el.outline.length >= 3 ? [el.outline] : [];
  return [];
}

function describe(t: PrintedText): string {
  const where = t.owner ? `${t.ownerKind.replace("_", " ")} ${t.owner}` : t.rowIds?.length ? `schedule ${t.viewId} row ${t.rowIds[0]}` : t.viewId ? `view ${t.viewId}` : "sheet";
  return `"${t.text}" (${where})`;
}

/**
 * Check one printed sheet against the model: overlapping labels, labels off
 * their space, printed values that disagree with the model, and imperial
 * units on a metric model. Each finding names the sheet's items and where on
 * the paper (mm) to look.
 */
export function sheetProof(model: ModelState, sheetId: string, opts: SheetProofOptions = {}): SheetProofResult {
  const sheet = model.elements[sheetId];
  if (!sheet || sheet.kind !== "sheet" || sheet.deleted) throw new Error(`Sheet ${sheetId} does not exist`);
  const tol = opts.overlapToleranceMm ?? DEFAULT_TOLERANCE_MM;
  const drawOpts: SheetDrawOptions = { projectName: opts.projectName ?? "", ...(opts.projectNumber ? { projectNumber: opts.projectNumber } : {}), ...(opts.firmName ? { firmName: opts.firmName } : {}), ...(opts.backgrounds ? { backgrounds: opts.backgrounds } : {}) };
  const findings: SheetProofFinding[] = [];
  const labels: PrintedText[] = [];
  const allTexts: PrintedText[] = [];
  const scheduleCells: PrintedText[] = [];
  const viewTextKeys = new Set<string>();
  const index = documentIndex(model);
  const hasSheetNotes = index.itemsByOwner.get(sheet.id)?.some((item) => item.shape === "text");

  // Grid labels are the same for every view on the sheet: read them once, on the first view that needs them.
  let grids: ReadonlyMap<string, string> | undefined;
  const viewIds: string[] = [];
  let vpIndex = 0;
  for (const { viewport, view: rawView } of sheetViewports(model, sheet)) {
    const vp = vpIndex++;
    const view = resolveViewElement(model.elements, rawView);
    const frame = frameForViewport(model, viewport, rawView);
    const prims: Primitive[] = [];
    const tags: Parameters<typeof drawView>[1] = [];
    const blocks: NonNullable<Parameters<typeof drawView>[6]> = [];
    drawView(prims, tags, model, rawView, frame, opts.backgrounds?.[rawView.id] ?? [], blocks);
    const texts = prims.filter((p): p is TextPrim => p.kind === "text");
    for (const t of texts) viewTextKeys.add(key(t.text, t.at));

    if (view.viewType === "schedule") {
      // Lint needs only printed ink, and only where a sheet note could cover it.
      if (opts.labelsOnly && !hasSheetNotes) continue;
      const rows = opts.labelsOnly ? [] : scheduleProof(model, view, frame, texts, findings);
      texts.forEach((t, i) => {
        const cell = { ...printed(t, null, "view", view.id, vp), ...(rows[i] ? { rowIds: rows[i]! } : {}) };
        if (hasSheetNotes && t.text.trim()) scheduleCells.push(cell);
        if (!opts.labelsOnly) allTexts.push(cell);
      });
      continue;
    }

    grids ??= gridIdsByLabel(model);
    const owners = attribute(model, view, rawView, frame, texts, tags, index.itemsByOwner.get(view.id) ?? [], grids);
    texts.forEach((t, i) => {
      const o = owners[i]!;
      const pt = printed(t, o.owner, o.kind, view.id, vp);
      allTexts.push(pt);
      labels.push(pt);
    });
    // Notes in the view: one box each (their own lines are laid out together).
    for (const b of blocks) {
      const poly = noteBox(b.origin, b.layout.width, b.layout.height, b.rotation);
      labels.push({ text: "note", poly, center: centerOf(poly), box: bboxOf(poly), owner: b.itemId, ownerKind: "note", viewId: view.id, vp });
    }

    viewIds[vp] = view.id;
    if (opts.labelsOnly) continue;
    if (isPlan(view)) labelOffHost(model, frame, labels.filter((l) => l.vp === vp), findings);
    tagValueProof(model, view, labels.filter((l) => l.vp === vp), tags, findings);
  }

  // The whole printed sheet (titles, title block, sheet tables) for units; sheet notes join the overlap check as boxes.
  const scene = buildSheetSceneFor(model, sheetId, { ...drawOpts, includeMarkups: true });
  for (const p of scene.primitives) {
    if (p.kind !== "stroke" || !p.markupLabel?.coversText) continue;
    const label = p.markupLabel;
    findings.push({
      kind: "collision", ids: label.markupIds ?? [sheetId], at: round(label.at),
      message: "A review label covers printed text. Move the markup before printing the check set.",
    });
  }
  for (const p of scene.primitives) {
    if (p.kind !== "text" || viewTextKeys.has(key(p.text, p.at))) continue;
    allTexts.push(printed(p, null, "view", null, -1));
  }
  const viewNotes = new Map<string | null, PrintedText>();
  for (const l of labels) if (l.ownerKind === "note") viewNotes.set(l.owner, l);
  for (const b of scene.textBlocks ?? []) {
    const inView = viewNotes.get(b.itemId);
    if (!inView) {
      const poly = noteBox(b.origin, b.layout.width, b.layout.height, b.rotation);
      labels.push({ text: "note", poly, center: centerOf(poly), box: bboxOf(poly), owner: b.itemId, ownerKind: "note", viewId: null, vp: -1 });
    }
    // Units read every text box the finished sheet prints, a view's and the sheet's own. A note the sheet turned into a table is not among them: its cells are text primitives, read above.
    if (!opts.labelsOnly) allTexts.push(...blockLines(model, b, inView?.viewId ?? null, inView?.vp ?? -1));
  }

  const crowded = overlaps(labels, scheduleCells, tol, findings);
  const views: SheetProofView[] = [];
  viewIds.forEach((viewId, vp) => {
    if (!viewId) return;
    const mine = labels.filter((l) => l.vp === vp && l.ownerKind !== "note");
    const hit = mine.filter((l) => crowded.has(l)).length;
    views.push({ viewId, labels: mine.length, crowded: hit, dense: mine.length >= DENSE_VIEW_MIN_LABELS && hit >= DENSE_VIEW_CROWDED_SHARE * mine.length });
  });
  const denseIds = new Set(views.filter((v) => v.dense).map((v) => v.viewId));
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;
    if ((f.kind === "collision" || f.kind === "tight") && f.viewId && denseIds.has(f.viewId)) findings[i] = { ...f, dense: true };
  }
  if (!opts.labelsOnly && unitSystemOf(model) === "metric") {
    const authored = authoredTagTexts(model);
    for (const t of allTexts) {
      const family = imperialUnitIn(t.text);
      if (!family) continue;
      const ids = t.rowIds && t.rowIds.length > 0 ? [...t.rowIds.slice(0, 3), t.viewId ?? sheetId] : [t.owner ?? t.viewId ?? sheetId];
      const source = leakSource(t, authored);
      findings.push({ kind: "unit_leak", ids, at: round(t.center), message: `metric model prints ${family} (${source}): ${describe(t)}`, source });
    }
  }

  if (!opts.labelsOnly) {
    // Text heights and available slot widths can be smaller than the paper ruler step.
    const units = unitSystemOf(model);
    // The title block's own values: one finding per value that cannot fit its slot even at the legible minimum.
    for (const fit of scene.titleBlockFits ?? []) {
      if (fit.fits) continue;
      findings.push({
        kind: "title_block_overflow",
        ids: [sheetId],
        at: round(fit.at),
        message: `title block ${fit.field.replace(/_/g, " ")} "${fit.text}" does not fit its ${fineLengthText(fit.widthMm, units)} slot even at ${fineLengthText(fit.size, units)} text; it prints as "${fit.lines.join(" ")}". Shorten it, or use a title block with a wider slot.`,
      });
    }
    for (const o of sheetViewportOverhangs(model, sheetId)) {
      const vp = model.elements[o.viewportId];
      const at = vp?.kind === "viewport" ? round(vp.center) : { x: 0, y: 0 };
      findings.push({ kind: "viewport_overhang", ids: [o.viewportId, o.viewId], at, viewId: o.viewId, message: o.message });
    }
    for (const o of sheetViewportOverlaps(model, sheetId)) {
      findings.push({ kind: "viewport_overlap", ids: [...o.viewportIds, ...o.viewIds], at: round({ x: (o.box.min.x + o.box.max.x) / 2, y: (o.box.min.y + o.box.max.y) / 2 }), message: o.message });
    }
    const area = sheetDrawingBounds(sheet);
    for (const block of scene.textBlocks ?? []) {
      const item = elementOf(model, block.itemId);
      if (item?.kind !== "drawing_item" || item.shape !== "text" || item.ownerId !== sheet.id) continue;
      const at = noteOverhang(block, area);
      if (at) findings.push({
        kind: "note_overhang", ids: [item.id], at: round(at),
        message: `Note on sheet ${sheet.number} prints beyond the border or into the title block. Move the note or narrow its text box.`,
      });
    }
  }

  const counts: Record<SheetProofKind, number> = { collision: 0, tight: 0, label_off_host: 0, value_mismatch: 0, unit_leak: 0, title_block_overflow: 0, viewport_overhang: 0, viewport_overlap: 0, note_overhang: 0 };
  for (const f of findings) counts[f.kind] += 1;
  return { sheetId, sheetNumber: sheet.number, findings, counts, crowdedLabels: crowded.size, views };
}

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

/** Each grid's id by the label its bubble prints, from the kind index. */
function gridIdsByLabel(model: ModelState): Map<string, string> {
  const grids = new Map<string, string>();
  for (const el of elementsOfKind(model.elements, "grid")) grids.set(el.label, el.id);
  return grids;
}

/** Which element or drawing item printed each text of one view. */
function attribute(
  model: ModelState,
  view: ViewElement,
  rawView: ViewElement,
  frame: ViewFrame,
  texts: readonly TextPrim[],
  tags: readonly { readonly elementId: string; readonly text: string; readonly at: Vec2 }[],
  items: readonly BimElement[],
  grids: ReadonlyMap<string, string>,
): Array<{ owner: string | null; kind: OwnerKind }> {
  const toPaper = (p: Vec2) => modelToPaper(frame, p);
  const byKey = new Map<string, Array<{ owner: string; kind: OwnerKind }>>();
  const pushKey = (k: string, entry: { owner: string; kind: OwnerKind }) => {
    const list = byKey.get(k);
    if (list) list.push(entry);
    else byKey.set(k, [entry]);
  };
  // Drawing-item tags: replay each one alone and remember every occurrence in order so coincident tags keep distinct owners.
  for (const item of items) {
    if (item.kind !== "drawing_item" || item.shape !== "tag" || !item.tag) continue;
    const prims: Primitive[] = [];
    try {
      drawTag({ model, view, toPaper, scale: frame.scale, prims }, item);
    } catch {
      continue;
    }
    for (const p of prims) if (p.kind === "text") pushKey(key(p.text, p.at), { owner: item.id, kind: "tag" });
  }
  for (const t of tags) {
    const k = key(t.text, t.at);
    if (!byKey.has(k)) pushKey(k, { owner: t.elementId, kind: "element_tag" });
  }

  // Default space labels: shared layout primitive transformed through the viewport's exact frame (rotation-aware).
  const spaceAt: Array<{ id: string; lines: ReadonlyArray<{ readonly up: string; readonly at: Vec2 }> }> = [];
  if (isPlan(view)) {
    const level = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
    if (level) {
      for (const space of spacesOnLevel(model.elements, level.id)) {
        if (!elementLook(model, view, space).visible) continue;
        const mid = spaceLabelAnchorInView(model, view, space);
        if (!mid) continue;
        const lines = spaceLabelLines(model, space, mid, frame.scale).map((l) => ({ up: l.text.trim().toUpperCase(), at: toPaper(l.at) }));
        if (lines.length > 0) spaceAt.push({ id: space.id, lines });
      }
    }
  }
  const marks = isPlan(view) ? safeMarks(model, rawView, frame) : [];

  return texts.map((t) => {
    if (t.noteId) return { owner: t.noteId, kind: "dimension" as const };
    const hits = byKey.get(key(t.text, t.at));
    if (hits && hits.length > 0) return hits.length > 1 ? hits.shift()! : hits[0]!;
    const up = t.text.trim().toUpperCase();
    const space = spaceAt.find((s) => s.lines.some((l) => l.up === up && Math.hypot(l.at.x - t.at.x, l.at.y - t.at.y) < 0.05));
    if (space) return { owner: space.id, kind: "space_label" as const };
    const c = centerOf(estimatedTextBox(t));
    const mark = marks.find((m) => m.text === t.text && c.x >= m.box.min.x - 1 && c.x <= m.box.max.x + 1 && c.y >= m.box.min.y - 1 && c.y <= m.box.max.y + 1);
    if (mark) return { owner: mark.partId, kind: "part_mark" as const };
    const near = tags.find((g) => g.text === t.text && Math.hypot(g.at.x - t.at.x, g.at.y - t.at.y) < 6);
    if (near) return { owner: near.elementId, kind: "element_tag" as const };
    const grid = grids.get(t.text);
    if (grid && t.bold) return { owner: grid, kind: "grid" as const };
    return { owner: null, kind: "view" as const };
  });
}

function safeMarks(model: ModelState, view: ViewElement, frame: ViewFrame) {
  try {
    return planAutoPartMarks(model, view, frame);
  } catch {
    return [];
  }
}

/** Text boxes that cross by more than the tolerance, as collisions or tight pairs; returns the labels in a collision. A label's own lines and a note's own text never count. */
function overlaps(labels: readonly PrintedText[], scheduleCells: PrintedText[], tol: number, findings: SheetProofFinding[]): Set<PrintedText> {
  const crowded = new Set<PrintedText>();
  const sorted = [...labels].sort((a, b) => a.box.minX - b.box.minX);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (b.box.minX > a.box.maxX - tol) break;
      compare(a, b);
    }
  }
  // A note can use blank table space. Sweep down the paper, comparing
  // each printed cell only with nearby sheet notes, never with other cells.
  if (scheduleCells.length) {
    const byTop = (a: PrintedText, b: PrintedText) => a.box.minY - b.box.minY;
    const notes = labels.filter((l) => l.vp === -1 && l.ownerKind === "note").sort(byTop);
    const active = new Set<PrintedText>();
    let next = 0;
    for (const cell of scheduleCells.sort(byTop)) {
      while (next < notes.length) {
        const note = notes[next];
        if (!note || note.box.minY > cell.box.maxY - tol) break;
        active.add(note);
        next++;
      }
      for (const note of active) {
        if (note.box.maxY < cell.box.minY + tol) active.delete(note);
        else if (note.box.minX <= cell.box.maxX - tol && cell.box.minX <= note.box.maxX - tol) compare(note, cell);
      }
    }
  }
  return crowded;

  function compare(a: PrintedText, b: PrintedText): void {
    if (b.box.minY > a.box.maxY - tol || a.box.minY > b.box.maxY - tol) return;
    if (a.owner !== null && a.owner === b.owner) return;
    // The same words printed twice in place (a mask pass under the ink) are one label, unless two different owners print them.
    if (a.text === b.text && (a.owner === null || b.owner === null) && Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < 0.05) return;
    const depth = penetration(a.poly, b.poly);
    if (depth <= tol) return;
    const covered = convexIntersectionArea(a.poly, b.poly) / Math.max(1e-9, Math.min(Math.abs(signedPolygonArea(a.poly)), Math.abs(signedPolygonArea(b.poly))));
    const collides = depth >= COLLISION_DEPTH_MM || covered >= COLLISION_COVERED_SHARE;
    if (collides) {
      crowded.add(a);
      crowded.add(b);
    }
    const ids = [...new Set([a.owner ?? a.viewId ?? "sheet", b.owner ?? b.viewId ?? "sheet"])];
    findings.push({
      kind: collides ? "collision" : "tight",
      ids,
      at: round({ x: (a.center.x + b.center.x) / 2, y: (a.center.y + b.center.y) / 2 }),
      message: `estimated boxes of ${describe(a)} and ${describe(b)} ${collides ? "collide" : "touch"}: ${Math.round(covered * 100)} % covered`,
      ...(a.vp === b.vp && a.viewId ? { viewId: a.viewId } : {}),
    });
  }
}

/**
 * Trade sizes that stay imperial names in metric markets: a size with its
 * material code (4" PVC, 3/4" EMT, 2" CU), nominal lumber (2x4).
 */
const NOMINAL = /\d(?:[\d\s/.-]*\d)?\s*["″]\s*(?:Ø\s*)?(?:PVC|EMT|RMC|ENT|FMC|LFMC|CPVC|PEX|HDPE|DIP|DI|CI|CU|COPPER|STEEL|GALV|SCH\.?\s*\d+|NPS|C)\b|\b[1-9]x(?:[2-9]|1[02])\b/i;

/** The imperial text is a trade size's name, not a length. */
export function isNominalSize(text: string): boolean {
  return NOMINAL.test(text);
}

/** Texts printed by authored `tag` elements (words a person typed), by host. */
function authoredTagTexts(model: ModelState): Set<string> {
  const out = new Set<string>();
  for (const el of elementsOfKind(model.elements, "tag")) out.add(`${el.targetId}|${el.text}`);
  return out;
}

/**
 * Who wrote a leaked imperial string. Kernel-drawn dimension text, tags,
 * marks, scale labels and short measurement cells are generated; space names,
 * a note's words, authored tag text and prose are typed. Untraced text (a
 * live diagram's labels and a field block's lines included) counts as generated
 * when the measurement is nearly all it says (at most 8 other letters).
 */
function leakSource(t: PrintedText, authored: ReadonlySet<string>): UnitLeakSource {
  if (isNominalSize(t.text)) return "nominal";
  if (t.ownerKind === "space_label" || t.ownerKind === "note") return "typed";
  if (t.ownerKind === "element_tag" && authored.has(`${t.owner}|${t.text}`)) return "typed";
  if (t.ownerKind === "dimension" || t.ownerKind === "part_mark" || t.ownerKind === "tag" || t.ownerKind === "element_tag" || t.ownerKind === "grid") return "generated";
  if (/^\s*SCALE:/i.test(t.text)) return "generated";
  const rest = t.text.replace(/\d[\d\s'′"″/.,+×x-]*(?:ft²|ft2|sq\.?\s*ft|SF|LF|FT|ft|feet|in\.?|inch(?:es)?)?/gi, " ").replace(/[^A-Za-z]/g, "");
  return rest.length <= 8 ? "generated" : "typed";
}

/** A space or room label printed outside its own outline (a leadered tag may sit outside on purpose). */
function labelOffHost(model: ModelState, frame: ViewFrame, labels: readonly PrintedText[], findings: SheetProofFinding[]): void {
  const byOwner = new Map<string, PrintedText[]>();
  for (const l of labels) {
    if (!l.owner || (l.ownerKind !== "space_label" && l.ownerKind !== "tag" && l.ownerKind !== "part_mark")) continue;
    const list = byOwner.get(l.owner) ?? [];
    list.push(l);
    byOwner.set(l.owner, list);
  }
  for (const [owner, list] of byOwner) {
    const own = elementOf(model, owner);
    let host = own;
    if (own?.kind === "drawing_item") {
      if (!own.tag || tagHasLeader(model, own.tag)) continue;
      host = elementOf(model, own.tag.elementId);
    }
    const outlines = hostOutlines(model, host);
    if (outlines.length === 0 || !host) continue;
    const c = centerOf(list.map((l) => l.center));
    const m = paperToModel(frame, c);
    if (outlines.some((o) => pointInPolygon(m, o, 1))) continue;
    const name = "name" in host && typeof host.name === "string" ? host.name : host.id;
    findings.push({
      kind: "label_off_host",
      ids: [...new Set([owner, host.id])],
      at: round(c),
      message: `label of ${host.kind} ${name} (${list.map((l) => `"${l.text}"`).join(", ")}) prints outside its outline`,
    });
  }
}

/** Match `mark` as a complete identifier token (allowing surrounding prose, rejecting prefix matches like FD-1 in FD-10). */
function containsIdentifierToken(text: string, mark: string): boolean {
  const escaped = mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, "i").test(text);
}

/** Authored tag text against its host, and tags that print "?" for a value the host lacks. */
function tagValueProof(model: ModelState, view: ViewElement, labels: readonly PrintedText[], tags: readonly { readonly elementId: string; readonly text: string; readonly at: Vec2 }[], findings: SheetProofFinding[]): void {
  for (const l of labels) {
    if (l.ownerKind !== "tag" || l.text.trim() !== "?") continue;
    const item = elementOf(model, l.owner);
    const hostId = item?.kind === "drawing_item" ? item.tag?.elementId : undefined;
    findings.push({ kind: "value_mismatch", ids: [l.owner!, ...(hostId ? [hostId] : [])], at: round(l.center), message: `tag prints "?" in view ${view.id}: its host has no value for the field the tag names` });
  }
  const tagEls = elementsOfKind(model.elements, "tag");
  if (tagEls.length === 0) return;
  for (const t of tags) {
    const authored = tagEls.find((e) => e.targetId === t.elementId && e.text === t.text);
    if (!authored) continue;
    const host = elementOf(model, authored.targetId);
    const mark = host && "mark" in host && typeof host.mark === "string" ? host.mark.trim() : "";
    const at = round(t.at);
    if (!host) findings.push({ kind: "value_mismatch", ids: [authored.id, authored.targetId], at, message: `tag "${t.text}" prints for ${authored.targetId}, which is gone` });
    else if (mark && !containsIdentifierToken(t.text, mark)) findings.push({ kind: "value_mismatch", ids: [authored.id, host.id], at, message: `tag prints "${t.text}" but its host's mark is "${mark}"` });
  }
}

/** A list schedule's rows as evaluated from the model (v1 or v2); null for form schedules. */
function evaluatedRows(model: ModelState, view: ViewElement): EvaluatedSchedule | null {
  try {
    if (view.props?.schedule) return scheduleTable(model, view.props.schedule).evaluated;
    if (view.props?.scheduleV2) {
      const paper = scheduleV2Paper(model, view.props.scheduleV2);
      return paper.kind === "list" ? paper.table.evaluated : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Every value a list schedule holds prints on the paper (word for word, any
 * case), and each printed cell is traced to its row's elements. Cells print
 * row by row in order, so the walk only moves forward.
 */
function scheduleProof(model: ModelState, view: ViewElement, frame: ViewFrame, texts: readonly TextPrim[], findings: SheetProofFinding[]): Array<readonly string[] | null> {
  const owners: Array<readonly string[] | null> = texts.map(() => null);
  const ev = evaluatedRows(model, view);
  if (!ev) return owners;
  const cells: Array<{ r: number; c: number; up: string }> = [];
  ev.rows.forEach((row, r) => {
    // A group row prints as written; every other cell prints what the schedule's own formatter makes of it (a link prints its label).
    const groupRow = ev.rowStyles?.[r] === "group";
    row.forEach((cell, c) => {
      const shown = (groupRow ? cell : formatScheduleCell(cell, { columnKey: ev.columnKeys?.[c], heading: ev.headings[c] }).text).trim();
      if (shown) cells.push({ r, c, up: shown.toUpperCase() });
    });
  });
  let next = 0;
  texts.forEach((t, i) => {
    const up = t.text.trim().toUpperCase();
    if (!up) return;
    for (let k = next; k < Math.min(cells.length, next + 40); k++) {
      if (!cells[k]!.up.includes(up)) continue;
      owners[i] = ev.elementIds[cells[k]!.r] ?? [];
      next = k;
      return;
    }
  });
  const words = new Set<string>();
  for (const t of texts) for (const w of t.text.toUpperCase().split(/\s+/)) if (w) words.add(w);
  const at = round({ x: frame.center.x - frame.size.x / 2, y: frame.center.y - frame.size.y / 2 });
  for (const { r, c, up } of cells) {
    const missing = up.split(/\s+/).filter((w) => w && !words.has(w));
    if (missing.length === 0) continue;
    const ids = (ev.elementIds[r] ?? []).slice(0, 3);
    findings.push({ kind: "value_mismatch", ids: [view.id, ...ids], at, message: `schedule ${ev.title} column ${ev.headings[c] ?? c}: model value "${ev.rows[r]?.[c] ?? ""}" doesn't print (missing ${missing.slice(0, 3).join(" ")})` });
  }
  return owners;
}
