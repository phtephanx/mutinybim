import { elementInCrop } from "../drawing/element-in-crop";
import { visibleViewLevelElements } from "../drawing/view-visibility";
import { resolveViewElement } from "../documents";
import { documentIndex } from "../commands/views";
import { readonlyElementValues, isLiveElement, recordsOfKinds } from "../store";
import { asRevision, DEFAULT_SETTINGS, type BimElement, type ElementId, type ModelState, type Sheet, type ViewElement } from "../types";
import type { TagSpec } from "./annotations";
import type { RenderedBlock } from "../blocks/types";
import type { KeynoteBadgeShape, SheetTableGraphics } from "../drawing/table-graphics";

/**
 * Keynotes (round 15, SH15): a short key on a drawing ("3") standing for a
 * longer note ("Provide fire damper at rated wall"), listed once per sheet.
 * One concept for every trade: any element carries its keynote as its own
 * value (`keynote`), a tag with the `keynote` field prints the key, and a
 * sheet's keynote list (a field block table of kind `keynotes`) lists only
 * the keys that appear on the views placed on it, with the words from the
 * keynote table it was given (a library `keynote_table` row, copied). Trade
 * keynote lists are library rows from add-ons or the firm, never kernel code.
 */

export const KEYNOTE_FIELD = "keynote";

export interface KeynoteRow {
  readonly key: string;
  readonly text: string;
  readonly group?: string;
}

/** A keynote table as a sheet's keynote list keeps it: the library row's id, revision and rows, copied when placed. */
export interface KeynoteTableSnapshot {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly keynotes: readonly KeynoteRow[];
}

export interface KeynotesTableSpec {
  readonly kind: "keynotes";
  /** The sheet whose placed views the list reads. */
  readonly sheetId: ElementId;
  readonly table: KeynoteTableSnapshot;
  /** Keynote callout badge shape drawn beside each description (default `"box"`). */
  readonly keyBadge?: KeynoteBadgeShape;
  /** Print group sub-header banners from `KeynoteRow.group` (default `true`). */
  readonly showGroups?: boolean;
  /** Print `KEY | DESCRIPTION` column headers under the title (default `true`). */
  readonly showColumnHeaders?: boolean;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
}

/** The keynote an element carries ("3"), or null. */
export function keynoteOf(el: BimElement): string | null {
  const values = "values" in el ? (el.values as Readonly<Record<string, unknown>> | undefined) : undefined;
  const v = values?.[KEYNOTE_FIELD];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** Per model revision (the elements record): the elements that carry a keynote, found once and shared by every sheet's list. */
const carrierCache = new WeakMap<object, ReadonlySet<string>>();

function keynoteCarriers(elements: ModelState["elements"]): ReadonlySet<string> {
  const hit = carrierCache.get(elements);
  if (hit) return hit;
  const found = new Set<string>();
  for (const el of readonlyElementValues(elements)) if (isLiveElement(el) && keynoteOf(el) !== null) found.add(el.id);
  carrierCache.set(elements, found);
  return found;
}

/** Natural order: 2 before 10, M-3 before M-12. */
export function compareKeynoteKeys(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** Carrier visibility is per placed view, even when another view keeps a duplicate key on the sheet. */
function visibleCarriers(model: ModelState, view: ViewElement, ids: ReadonlySet<string>): BimElement[] {
  const candidates = visibleViewLevelElements(model, view, ids);
  return candidates.length ? candidates.filter(elementInCrop(model, view)) : [];
}

/** Only a dedicated keynote marker follows the list. Independent labels and
 * multi-field tags retain their own visibility, including missing-host warnings. */
export function keynoteTagFilter(model: ModelState, view: ViewElement): (tag: TagSpec) => boolean {
  let visible: Set<string> | undefined;
  return tag => {
    if (tag.styleId || tag.template !== "fields" || tag.fields?.length !== 1 || tag.fields[0] !== KEYNOTE_FIELD) return true;
    if (!visible) visible = new Set(visibleCarriers(model, view, keynoteCarriers(model.elements)).map(el => el.id));
    return visible.has(tag.elementId);
  };
}

/**
 * The keys that appear on a sheet: carried by elements its placed plans and
 * sections show (level, crop and per-view visibility). One per key, in natural
 * order.
 */
export function sheetKeynoteKeys(model: Pick<ModelState, "elements"> & Partial<ModelState>, sheet: Sheet): string[] {
  const keys = new Set<string>();
  const carriers = keynoteCarriers(model.elements);
  if (!carriers.size) return [];
  const state: ModelState = { modelId: "", revision: asRevision(0), connections: [], settings: DEFAULT_SETTINGS, ...model };
  for (const vp of documentIndex(state).viewportsBySheet.get(sheet.id) ?? []) {
    const raw = state.elements[vp.viewId];
    if (raw?.kind !== "view" || raw.deleted) continue;
    if (!["floor_plan", "ceiling_plan", "section", "elevation"].includes(raw.viewType)) continue;
    const view = resolveViewElement(state.elements, raw);
    for (const el of visibleCarriers(state, view, carriers)) {
      const key = keynoteOf(el);
      if (key) keys.add(key);
    }
  }
  return [...keys].sort(compareKeynoteKeys);
}

/** The sheet's keynote list as a block's text: "KEY  words" per line, grouped as the table groups them; a key the table lacks says so. */
export function renderKeynotesTable(model: Pick<ModelState, "elements">, spec: KeynotesTableSpec): RenderedBlock {
  const sheet = model.elements[spec.sheetId];
  if (sheet?.kind !== "sheet" || sheet.deleted) return { text: "This keynote list's sheet no longer exists", unresolved: ["sheet"], dependsOn: [] };
  const keys = sheetKeynoteKeys(model, sheet);
  const byKey = new Map(spec.table.keynotes.map((k) => [k.key, k] as const));
  const missing = keys.filter((k) => !byKey.has(k));
  const lines: string[] = [];
  let group: string | undefined;
  for (const key of keys) {
    const row = byKey.get(key);
    if (row?.group && row.group !== group) {
      group = row.group;
      lines.push(row.group.toUpperCase());
    }
    lines.push(`${key}  ${row ? row.text : `(not in ${spec.table.name})`}`);
  }
  const dependsOn = [spec.sheetId, ...recordsOfKinds(model.elements, ["viewport"]).flatMap((vp) => (vp.kind === "viewport" && isLiveElement(vp) && vp.sheetId === spec.sheetId ? [vp.id, vp.viewId] : []))];
  return { text: lines.length > 0 ? lines.join("\n") : "No keynotes on this sheet yet", unresolved: missing, dependsOn };
}
