// SPDX-License-Identifier: Apache-2.0
/**
 * A merge conflict as a script, an agent or a review reads it: which element
 * (id, record kind, name), what kind of conflict, and which fields. One
 * summary for every merge that reports conflicts (a branch into Main or its
 * parent, a rebase, a branch into a branch), so none of them prints three
 * copies of a long list to say that two of its items differ.
 *
 * A short value is kept as it is. A long list, map or text is replaced by
 * what changed against the merge base on each side: sizes, counts and the
 * first few ids. Private notes are never printed: the field is named and its
 * values are withheld.
 */
import { canonicalJson } from "../canonical";
import { privateNoteFieldReplacer } from "../graph/audience-projection";
import type { BimElement, ElementId } from "../types";
import { MODEL_SETTINGS_MERGE_ID, type MergeConflict, type MergeConflictKind, type MergeFieldConflict, type MergeTargetLock } from "./merge-types";

/** A field value is printed whole when each of base, ours and theirs fits this many characters of JSON. */
export const MERGE_SUMMARY_VALUE_CHARS = 200;
/** Ids (or map keys) a side's difference names per list before it only counts. */
export const MERGE_SUMMARY_IDS_SHOWN = 5;
/** Fields one conflict lists before it counts the rest (`fieldCount`). */
export const MERGE_SUMMARY_FIELDS_SHOWN = 20;
/** Dependent ids one conflict lists before it counts the rest (`dependentIdCount`). */
export const MERGE_SUMMARY_DEPENDENTS_SHOWN = 50;
/** Longest element name a conflict carries. */
const ELEMENT_NAME_MAX = 120;

/** How one side's long value differs from the merge base. */
export interface MergeSideDifference {
  /** Items in the list, keys in the map, or characters in the text on this side (0 when it has none). */
  readonly size: number;
  /** Items or keys this side has that the base lacks. */
  readonly added: number;
  /** Items or keys the base has that this side lacks. */
  readonly removed: number;
  /** Items or keys both have with different content (for a text or other value: 1 when it differs from the base). */
  readonly changed: number;
  /** The first few added ids or keys, when the items have ids. */
  readonly addedIds?: readonly string[];
  readonly removedIds?: readonly string[];
  readonly changedIds?: readonly string[];
  /** The same items as the base in a different order. */
  readonly reordered?: true;
}

/** One conflicting field: its path with either its three short values or a compact difference. */
export interface MergeFieldSummary {
  /** Dot-separated field path, the `field` a resolution names. */
  readonly path: string;
  readonly base?: unknown;
  /** The receiving side's value (Main, the parent or the merge target). */
  readonly ours?: unknown;
  /** The incoming side's value (the branch). */
  readonly theirs?: unknown;
  /** In place of the values when one of them is long. */
  readonly compact?: {
    readonly type: "list" | "map" | "text" | "value";
    readonly baseSize: number;
    readonly ours: MergeSideDifference;
    readonly theirs: MergeSideDifference;
  };
  /** The field holds private notes: named, never printed. */
  readonly withheld?: true;
}

/** A conflict without long values: what `summarizeMergeConflict` returns. */
export interface MergeConflictSummary {
  readonly elementId: string;
  /** The record kind of the element (`"wall"`, `"level"`, `"view"`), when the merge read it. */
  readonly elementKind?: string;
  /** Its mark, name or label, when it has one. */
  readonly elementName?: string;
  readonly kind?: MergeConflictKind;
  readonly words: string;
  readonly fields?: readonly MergeFieldSummary[];
  /** All conflicting fields, when more than `fields` lists. */
  readonly fieldCount?: number;
  readonly duplicateOfElementId?: string;
  readonly dependentIds?: readonly string[];
  /** All dependent ids, when more than `dependentIds` lists. */
  readonly dependentIdCount?: number;
  readonly lock?: MergeTargetLock;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(el: BimElement, key: "mark" | "name" | "label"): string | null {
  const value: unknown = Reflect.get(el, key);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Each conflict with its element's record kind and name, read once where the
 * merge already holds the records. A conflict on the model settings, or on an
 * id the merge read no record for, is returned as it is.
 */
export function identifyMergeConflicts<C extends MergeConflict>(conflicts: readonly C[], recordOf: (id: ElementId) => BimElement | null | undefined): C[] {
  return conflicts.map((conflict) => {
    if (conflict.elementKind !== undefined || conflict.elementId === MODEL_SETTINGS_MERGE_ID) return conflict;
    const el = recordOf(conflict.elementId);
    if (!el) return conflict;
    const name = textOf(el, "mark") ?? textOf(el, "name") ?? textOf(el, "label");
    return { ...conflict, elementKind: el.kind, ...(name ? { elementName: name.slice(0, ELEMENT_NAME_MAX) } : {}) };
  });
}

const withoutNotes = privateNoteFieldReplacer();

/** The value as an outside reader may see it: private notes removed at any depth. */
function shared(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") return value ?? null;
  const text = JSON.stringify(value, withoutNotes);
  return text === undefined ? null : (JSON.parse(text) as unknown);
}

interface Indexed {
  /** How many times each key occurs. */
  readonly counts: Map<string, number>;
  /** The content under each key, for keys that name an item. */
  readonly content: Map<string, string>;
  /** Every key is an id or a plain value a person can read. */
  readonly named: boolean;
  readonly order: readonly string[];
  readonly size: number;
}

function indexOf(value: unknown): Indexed {
  const counts = new Map<string, number>();
  const content = new Map<string, string>();
  const order: string[] = [];
  let named = true;
  const add = (key: string, body: string | null): void => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (body !== null) content.set(key, body);
    order.push(key);
  };
  if (Array.isArray(value)) {
    for (const item of value as readonly unknown[]) {
      if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") add(String(item), null);
      else if (isRecord(item) && typeof item.id === "string" && item.id !== "") add(item.id, canonicalJson(item));
      else {
        named = false;
        add(canonicalJson(item ?? null), null);
      }
    }
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) add(key, canonicalJson(value[key] ?? null));
  }
  return { counts, content, named, order, size: order.length };
}

function shown(ids: readonly string[]): readonly string[] {
  return ids.slice(0, MERGE_SUMMARY_IDS_SHOWN).map((id) => (id.length > ELEMENT_NAME_MAX ? `${id.slice(0, ELEMENT_NAME_MAX)}…` : id));
}

function collectionDifference(base: Indexed, side: Indexed): MergeSideDifference {
  const addedIds: string[] = [];
  const removedIds: string[] = [];
  const changedIds: string[] = [];
  let added = 0;
  let removed = 0;
  for (const [key, count] of side.counts) {
    const extra = count - (base.counts.get(key) ?? 0);
    if (extra > 0) {
      added += extra;
      addedIds.push(key);
    }
  }
  for (const [key, count] of base.counts) {
    const missing = count - (side.counts.get(key) ?? 0);
    if (missing > 0) {
      removed += missing;
      removedIds.push(key);
    }
  }
  for (const [key, body] of side.content) {
    const before = base.content.get(key);
    if (before !== undefined && before !== body) changedIds.push(key);
  }
  const named = base.named && side.named;
  const reordered = added === 0 && removed === 0 && changedIds.length === 0 && base.order.join("\u0000") !== side.order.join("\u0000");
  return {
    size: side.size,
    added,
    removed,
    changed: changedIds.length,
    ...(named && addedIds.length > 0 ? { addedIds: shown(addedIds) } : {}),
    ...(named && removedIds.length > 0 ? { removedIds: shown(removedIds) } : {}),
    ...(changedIds.length > 0 ? { changedIds: shown(changedIds) } : {}),
    ...(reordered ? { reordered: true as const } : {}),
  };
}

function plainSize(value: unknown): number {
  if (typeof value === "string") return value.length;
  return value === null || value === undefined ? 0 : canonicalJson(value).length;
}

function summarizeField(field: MergeFieldConflict): MergeFieldSummary {
  const { path } = field;
  if (path.split(".").some((part) => part === "privateNote" || part === "privateNotes")) return { path, withheld: true };
  const base = shared(field.base);
  const ours = shared(field.ours);
  const theirs = shared(field.theirs);
  if ([base, ours, theirs].every((value) => canonicalJson(value).length <= MERGE_SUMMARY_VALUE_CHARS)) return { path, base, ours, theirs };
  const sample = [theirs, ours, base].find((value) => value !== null);
  if (Array.isArray(sample) || isRecord(sample)) {
    const list = Array.isArray(sample);
    // A side that holds another shape (removed, or a plain value) counts as empty.
    const side = (value: unknown) => indexOf(list === Array.isArray(value) && (list || isRecord(value)) ? value : null);
    const indexedBase = side(base);
    return {
      path,
      compact: { type: list ? "list" : "map", baseSize: indexedBase.size, ours: collectionDifference(indexedBase, side(ours)), theirs: collectionDifference(indexedBase, side(theirs)) },
    };
  }
  const before = canonicalJson(base);
  const plain = (value: unknown): MergeSideDifference => ({ size: plainSize(value), added: 0, removed: 0, changed: canonicalJson(value) === before ? 0 : 1 });
  return { path, compact: { type: typeof sample === "string" ? "text" : "value", baseSize: plainSize(base), ours: plain(ours), theirs: plain(theirs) } };
}

/**
 * One conflict, small enough to print: the same keys a conflict has
 * (`elementId`, `kind`, `words`, `fields[].path`), short values kept, long
 * ones replaced by `compact`, long lists cut with their totals beside them.
 */
export function summarizeMergeConflict(conflict: MergeConflict): MergeConflictSummary {
  const fields = conflict.fields ?? [];
  const dependents = conflict.dependentIds ?? [];
  return {
    elementId: conflict.elementId,
    ...(conflict.elementKind !== undefined ? { elementKind: conflict.elementKind } : {}),
    ...(conflict.elementName !== undefined ? { elementName: conflict.elementName } : {}),
    ...(conflict.kind !== undefined ? { kind: conflict.kind } : {}),
    words: conflict.words,
    ...(conflict.fields ? { fields: fields.slice(0, MERGE_SUMMARY_FIELDS_SHOWN).map(summarizeField) } : {}),
    ...(fields.length > MERGE_SUMMARY_FIELDS_SHOWN ? { fieldCount: fields.length } : {}),
    ...(conflict.duplicateOfElementId !== undefined ? { duplicateOfElementId: conflict.duplicateOfElementId } : {}),
    ...(conflict.dependentIds ? { dependentIds: dependents.slice(0, MERGE_SUMMARY_DEPENDENTS_SHOWN) } : {}),
    ...(dependents.length > MERGE_SUMMARY_DEPENDENTS_SHOWN ? { dependentIdCount: dependents.length } : {}),
    ...(conflict.lock ? { lock: conflict.lock } : {}),
  };
}

/** `summarizeMergeConflict` over a list. */
export function summarizeMergeConflicts(conflicts: readonly MergeConflict[]): MergeConflictSummary[] {
  return conflicts.map(summarizeMergeConflict);
}
