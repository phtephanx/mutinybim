import { z } from "zod";
import { round } from "../geometry";
import { elementsOfKind } from "../store";
import type { DrawingItem } from "../documents";
import type { ModelState, Vec2 } from "../types";
import { battSpecSchema, categoryOf, componentPlacementSchema, DRAFTING_CATEGORIES, detailItemBounds, lineStyleSchema, regionFillSchema } from "./detailing";
import { dimensionPointRange, dimensionPoints, dimSpecSchema } from "./annotations";
import { componentReuseProblem } from "./component-forms";
import { detailAssemblyItemId, type DetailAssemblyDef, type DetailAssemblyItemSpec } from "./detail-assemblies";
import { lineSpacingSchema, noteBoxSchema, noteContentProblem, paragraphsFromPlain, noteLeaderSchema, noteParagraphsSchema, NOTE_LIMITS, type NoteLeader } from "./rich-text";

/**
 * Detail assemblies in both directions: the definition's validation, and the
 * inverse of `detailAssemblyCommands`, turning the content of a drawn detail
 * view back into a reusable `DetailAssemblyDef` (Save as reusable detail).
 *
 * Capture refuses rather than drops: an item the definition cannot carry is
 * named, and nothing is produced, so a saved detail never quietly lacks a
 * line, a note or a dimension the engineer drew.
 */

const num = z.number().finite();
const vec2 = z.object({ x: num, y: num }).strict();
const pair = z.tuple([vec2, vec2]);
const category = z.enum(DRAFTING_CATEGORIES);
const base = { id: z.string().min(1).max(80).optional(), lineStyle: lineStyleSchema.optional(), category: category.optional() };

const itemSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("line"), points: pair }).strict(),
  z.object({ ...base, kind: z.literal("polyline"), points: z.array(vec2).min(2).max(500), closed: z.boolean().optional() }).strict(),
  z.object({ ...base, kind: z.literal("rect"), points: pair }).strict(),
  z.object({ ...base, kind: z.literal("arc"), points: z.tuple([vec2, vec2, vec2]), ccw: z.boolean().optional() }).strict(),
  z.object({ ...base, kind: z.literal("circle"), points: pair }).strict(),
  z.object({ ...base, kind: z.literal("spline"), points: z.array(vec2).min(2).max(500), closed: z.boolean().optional() }).strict(),
  z.object({ ...base, kind: z.literal("region"), points: z.array(vec2).min(3).max(500), fill: regionFillSchema }).strict(),
  z.object({ ...base, kind: z.literal("component"), at: vec2, component: componentPlacementSchema }).strict(),
  z.object({ ...base, kind: z.literal("repeat"), points: pair, component: componentPlacementSchema }).strict(),
  z.object({ ...base, kind: z.literal("batt"), points: pair, batt: battSpecSchema }).strict(),
  z.object({ ...base, kind: z.literal("dimension"), points: z.array(vec2).min(2).max(50), dim: dimSpecSchema.omit({ refs: true, anchors3d: true, axis3d: true }) }).strict(),
  z
    .object({
      id: z.string().min(1).max(80).optional(),
      kind: z.literal("text_note"),
      at: vec2,
      width: noteBoxSchema.shape.width,
      height: noteBoxSchema.shape.height.optional(),
      rotation: num.optional(),
      textSize: num.min(NOTE_LIMITS.minSizeMm).max(NOTE_LIMITS.maxSizeMm).optional(),
      lineSpacing: lineSpacingSchema.optional(),
      mask: z.boolean().optional(),
      paragraphs: noteParagraphsSchema.optional(),
      text: z.string().max(20000).optional(),
      leader: vec2.optional(),
      leaders: z.array(noteLeaderSchema.omit({ anchor: true })).max(9).optional(),
    })
    .strict(),
]);

export const MAX_DETAIL_ASSEMBLY_ITEMS = 2000;

/** The definition stored in a library item or registered by a pack. Accepts what `detailAssemblyCommands` can expand. */
export const detailAssemblyDefSchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    discipline: z.string().trim().min(1).max(80),
    category: z.string().trim().min(1).max(80),
    description: z.string().max(2000).optional(),
    standardRef: z.string().max(400).optional(),
    defaultScale: z.number().positive().max(100000).optional(),
    widthMm: z.number().finite().positive(),
    heightMm: z.number().finite().positive(),
    items: z.array(itemSchema).min(1).max(MAX_DETAIL_ASSEMBLY_ITEMS),
  })
  .strict()
  .superRefine((def, ctx) => {
    const seen = new Set<string>();
    def.items.forEach((item, i) => {
      if (item.kind === "dimension") {
        const [min, max] = dimensionPointRange(item.dim);
        if (item.points.length < min || item.points.length > max) ctx.addIssue({ code: "custom", path: ["items", i, "points"], message: "Wrong number of points for this dimension." });
        if (item.dim.kind === "spot_coordinate" || item.dim.kind === "spot_elevation") ctx.addIssue({ code: "custom", path: ["items", i, "dim"], message: "Spot dimensions refer to the source model." });
      }
      const id = detailAssemblyItemId("detail", item.id, i);
      if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["items", i, "id"], message: `Two items share the id "${id}". Each item id appears once.` });
      seen.add(id);
      // Library publication can receive an inline definition without going
      // through capture. Reject model references before sharing the drawing.
      if (item.kind === "component" || item.kind === "repeat") {
        const problem = componentReuseProblem(item.component);
        if (problem) ctx.addIssue({ code: "custom", path: ["items", i, "component"], message: problem });
      }
      if (item.kind === "text_note") {
        const content = item.paragraphs ?? paragraphsFromPlain(item.text ?? "");
        const problem = noteParagraphsSchema.safeParse(content).success ? noteContentProblem(content) : "The note exceeds the drawing text limits.";
        if (problem) ctx.addIssue({ code: "custom", path: ["items", i], message: problem });
      }
    });
  });

/** Narrow untrusted, deserialized definitions before passing them to the drafting engine. */
export function isDetailAssemblyDef(value: unknown): value is DetailAssemblyDef {
  return detailAssemblyDefSchema.safeParse(value).success;
}

/** Problems with a definition, in words a person can act on (empty when it is usable). */
export function detailAssemblyDefProblems(value: unknown): string[] {
  const r = detailAssemblyDefSchema.safeParse(value);
  if (r.success) return [];
  return r.error.issues.slice(0, 8).map((issue) => `${issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""}${issue.message}`);
}

export interface CaptureDetailOptions {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly description?: string;
  readonly standardRef?: string;
  /** The scale denominator the detail is drawn for; absent: the view's own scale. */
  readonly defaultScale?: number;
  /** Save just these items; absent: everything live in the view. */
  readonly itemIds?: readonly string[];
}

export interface CaptureProblem {
  readonly itemId: string;
  readonly shape: string;
  /** In words: why a reusable detail cannot hold it. */
  readonly reason: string;
}

export type CaptureDetailResult =
  | { readonly ok: true; readonly definition: DetailAssemblyDef; readonly itemCount: number; readonly notices: readonly string[] }
  | { readonly ok: false; readonly message: string; readonly unsupported: readonly CaptureProblem[] };

const SHAPE_WORDS: Readonly<Record<string, string>> = {
  tag: "tag",
  callout: "callout",
  cloud: "revision cloud",
  figure: "figure",
  field_block: "field block",
  markup: "markup",
};

function unsupportedReason(item: DrawingItem): string | null {
  if (item.lineStyle?.tone !== undefined || item.lineStyle?.endDot !== undefined) return "it has a line tone or end dot that a reusable detail does not store";
  switch (item.shape) {
    case "line": case "polyline": case "rect": case "arc": case "circle": case "spline": case "region": case "batt":
      return null;
    case "dimension":
      if (item.dim?.kind === "spot_coordinate" || item.dim?.kind === "spot_elevation") return "it states coordinates or elevation in the source model";
      return item.dim && !item.dim.anchors3d && !item.dim.axis3d ? null : "it measures the 3D model, which a drawn detail does not carry";
    case "component": case "repeat":
      return item.component ? componentReuseProblem(item.component) : "it has no component definition";
    case "text":
      if (item.note?.leader?.anchor || item.note?.leaders?.some((l) => l.anchor)) return "its leader is attached to the source model";
      return item.note ? null : "it is an old plain-text note; retype it as a note so its box and wrapping are kept";
    default: {
      const word = SHAPE_WORDS[item.shape] ?? item.shape;
      return `a reusable detail cannot yet hold a ${word}`;
    }
  }
}

const r2 = (n: number): number => round(n);

/** Reads one drawing item as a definition item, translated by `-origin`. Throws on a shape `unsupportedReason` allows but is malformed. */
function itemSpecOf(item: DrawingItem, origin: Vec2, id: string): DetailAssemblyItemSpec {
  const t = (p: Vec2): Vec2 => ({ x: r2(p.x - origin.x), y: r2(p.y - origin.y) });
  const styled = {
    id,
    ...(item.lineStyle && (item.lineStyle.weight || item.lineStyle.pattern) ? { lineStyle: { ...(item.lineStyle.weight ? { weight: item.lineStyle.weight } : {}), ...(item.lineStyle.pattern ? { pattern: item.lineStyle.pattern } : {}) } } : {}),
    ...(item.category && item.category !== categoryOf({ shape: item.shape, fill: item.fill }) ? { category: item.category } : {}),
  };
  const p = item.points;
  function required<T>(value: T | undefined): T {
    if (value === undefined) throw new Error(`Drawing item "${item.id}" is incomplete.`);
    return value;
  }
  switch (item.shape) {
    case "line": return { ...styled, kind: "line", points: [t(required(p[0])), t(required(p[1]))] };
    case "rect": return { ...styled, kind: "rect", points: [t(required(p[0])), t(required(p[1]))] };
    case "circle": return { ...styled, kind: "circle", points: [t(required(p[0])), t(required(p[1]))] };
    case "arc": return { ...styled, kind: "arc", points: [t(required(p[0])), t(required(p[1])), t(required(p[2]))], ...(item.ccw !== undefined ? { ccw: item.ccw } : {}) };
    case "polyline": return { ...styled, kind: "polyline", points: p.map(t), ...(item.closed !== undefined ? { closed: item.closed } : {}) };
    case "spline": return { ...styled, kind: "spline", points: p.map(t), ...(item.closed !== undefined ? { closed: item.closed } : {}) };
    case "region": return { ...styled, kind: "region", points: p.map(t), fill: { ...required(item.fill) } };
    case "component": return { ...styled, kind: "component", at: t(required(p[0])), component: { ...required(item.component) } };
    case "repeat": return { ...styled, kind: "repeat", points: [t(required(p[0])), t(required(p[1]))], component: { ...required(item.component) } };
    case "batt": return { ...styled, kind: "batt", points: [t(required(p[0])), t(required(p[1]))], batt: { ...required(item.batt) } };
    case "dimension": {
      if (!item.dim) throw new Error("Missing dimension specification.");
      const { refs: _followed, anchors3d: _a, axis3d: _x, ...dim } = item.dim;
      return { ...styled, kind: "dimension", points: p.map(t), dim };
    }
    default: {
      const note = required(item.note);
      const all: NoteLeader[] = [...(note.leader ? [note.leader] : []), ...(note.leaders ?? [])];
      const leaders = all.map((l) => ({ to: t(l.to), ...(l.elbow ? { elbow: t(l.elbow) } : {}), ...(l.arrow ? { arrow: l.arrow } : {}) }));
      return {
        id,
        kind: "text_note",
        at: t(required(p[0])),
        width: note.box.width,
        ...(note.box.height !== null ? { height: note.box.height } : {}),
        ...(note.box.rotation ? { rotation: note.box.rotation } : {}),
        ...(item.textSize !== undefined ? { textSize: item.textSize } : {}),
        ...(note.lineSpacing !== 1 ? { lineSpacing: note.lineSpacing } : {}),
        ...(note.mask ? { mask: true } : {}),
        paragraphs: note.paragraphs,
        ...(leaders.length > 0 ? { leaders } : {}),
      };
    }
  }
}

/** The live drawing items of a detail view, in stored order. */
export function detailViewItems(model: Pick<ModelState, "elements">, viewId: string): DrawingItem[] {
  // Include unsupported shapes such as markup so capture can refuse them
  // explicitly. The render index separates markup from ordinary drawing items.
  return elementsOfKind(model.elements, "drawing_item").filter(e => e.ownerId === viewId && !e.deleted);
}

/**
 * Turns the drawn content of detail view `viewId` into a reusable
 * definition with stable local coordinates (lower-left of the content at 0,0).
 * Geometry, relative placement, text and line styles are kept exactly. An
 * item the definition cannot carry makes the whole capture refuse and names it.
 */
export function captureDetailAssembly(model: Pick<ModelState, "elements">, viewId: string, opts: CaptureDetailOptions): CaptureDetailResult {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted || view.viewType !== "detail") {
    return { ok: false, message: "Pick a detail view to save as a reusable detail.", unsupported: [] };
  }
  const wanted = opts.itemIds ? new Set(opts.itemIds) : null;
  const items = detailViewItems(model, viewId).filter((i) => !wanted || wanted.has(i.id));
  if (wanted && items.length !== wanted.size) return { ok: false, message: "Some selected items are missing or outside this detail view. Nothing was saved.", unsupported: [] };
  if (items.length > MAX_DETAIL_ASSEMBLY_ITEMS) return { ok: false, message: `Choose at most ${MAX_DETAIL_ASSEMBLY_ITEMS} items to save as a reusable detail.`, unsupported: [] };
  if (items.length === 0) return { ok: false, message: "That detail has nothing in it to save.", unsupported: [] };
  const unsupported: CaptureProblem[] = [];
  for (const [index, item] of items.entries()) {
    let reason = unsupportedReason(item);
    if (!reason && item.shape === "dimension" && item.dim?.refs?.some((r) => r !== null)) {
      // Stored points are fallbacks. Freeze what the sheet measures today,
      // never a stale endpoint or a reference outside the readable drawing.
      const outside = item.dim.refs.some((r) => {
        if (!r) return false;
        const target = model.elements[r.elementId];
        return target?.kind !== "drawing_item" || target.ownerId !== viewId || target.deleted;
      });
      if (outside) reason = "a referenced item is missing or outside this detail view";
      else {
        const resolved = dimensionPoints(model, view, item);
        if (resolved.orphaned.length) reason = "a dimension endpoint no longer resolves";
        else items[index] = { ...item, points: resolved.points };
      }
    }
    if (reason) unsupported.push({ itemId: item.id, shape: item.shape, reason });
  }
  const first = unsupported[0];
  if (first) {
    return {
      ok: false,
      message: `${unsupported.length} item${unsupported.length === 1 ? "" : "s"} can't go into a reusable detail yet (${first.shape}: ${first.reason}). Nothing was saved. Delete ${unsupported.length === 1 ? "it" : "them"} from the detail or save a selection without ${unsupported.length === 1 ? "it" : "them"}.`,
      unsupported,
    };
  }
  // One drawing can have many thousands of vertices. Bound them without
  // collecting the whole drawing or spreading it into a function call.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function include(p: Vec2) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  for (const item of items) {
    for (const p of item.points) include(p);
    if (item.note) {
      for (const l of [...(item.note.leader ? [item.note.leader] : []), ...(item.note.leaders ?? [])]) {
        include(l.to);
        if (l.elbow) include(l.elbow);
      }
    }
    const b = detailItemBounds(item, (p) => p);
    if (b) {
      include(b.min);
      include(b.max);
    }
  }
  const origin = { x: minX, y: minY };
  let specs: DetailAssemblyItemSpec[];
  try {
    specs = items.map((item, i) => itemSpecOf(item, origin, String(i + 1).padStart(3, "0")));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "A drawing item is incomplete.", unsupported: [] };
  }
  const scale = opts.defaultScale ?? view.props?.scale;
  const definition: DetailAssemblyDef = {
    id: opts.id,
    name: opts.name.trim(),
    discipline: opts.discipline,
    category: opts.category,
    ...(opts.description ? { description: opts.description } : {}),
    ...(opts.standardRef ? { standardRef: opts.standardRef } : {}),
    ...(scale !== undefined ? { defaultScale: scale } : {}),
    widthMm: Math.max(1, r2(maxX - minX)),
    heightMm: Math.max(1, r2(maxY - minY)),
    items: specs,
  };
  const problems = detailAssemblyDefProblems(definition);
  if (problems.length > 0) return { ok: false, message: `The detail could not be saved: ${problems[0]}`, unsupported: [] };
  // A dimension that followed another drawn item is saved as the plain measurement: say so, never keep a link the copy cannot honor.
  const notices = items.flatMap((item) =>
    item.shape === "dimension" && item.dim?.refs?.some((r) => r !== null)
      ? [`A dimension followed other items in this view. It is saved as fixed measurements and will not follow anything when the detail is placed again.`]
      : [],
  );
  return { ok: true, definition, itemCount: specs.length, notices: [...new Set(notices)] };
}
