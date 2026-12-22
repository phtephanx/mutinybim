import { z } from "zod";
import { KernelError } from "../model";
import type { ElementId } from "../types";
import type { NoteParagraph, NoteRun } from "./rich-text";

/**
 * Shared targeted text-patching primitives used across every text-bearing
 * command in the kernel (rich text notes, plain drawing annotations, live
 * field blocks, keynote tables, list & form schedules, sheet fields &
 * revisions, and element/part string parameters).
 *
 * Mirrors the exact `{ old, new, all? }` patch semantics used by scripts so
 * people and agents can edit a single word, note row, column heading, or
 * schedule cell without reconstructing and resending the whole block.
 */

export const TEXT_PATCH_MAX_OPS = 50;

export const textReplaceOpSchema = z
  .object({
    /** Exact substring to find. */
    old: z.string().min(1).max(4000),
    /** Replacement text (empty string deletes the match). */
    new: z.string().max(4000),
    /** Replace every occurrence instead of requiring a single unambiguous match. */
    all: z.boolean().optional(),
  })
  .strict();

export type TextReplaceOp = z.infer<typeof textReplaceOpSchema>;

export const textReplaceOpsSchema = z.array(textReplaceOpSchema).min(1).max(TEXT_PATCH_MAX_OPS);

export interface RichTextPatch {
  readonly replace?: readonly TextReplaceOp[];
  readonly insertParagraphs?: readonly { readonly at: number; readonly paragraphs: readonly NoteParagraph[] }[];
  readonly removeParagraphs?: readonly number[];
  readonly appendParagraphs?: readonly NoteParagraph[];
}

export interface KeyedTextPatch<T> {
  readonly upsert?: readonly T[];
  readonly remove?: readonly string[];
  readonly replace?: readonly { readonly key: string; readonly replace: readonly TextReplaceOp[] }[];
}

function previewSnippet(s: string): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= 48 ? flat : `${flat.slice(0, 45)}...`;
}

function failPatch(message: string, elementIds: readonly ElementId[] = []): never {
  throw new KernelError("invalid_value", message, elementIds);
}

function findMatchOffsets(
  haystack: string,
  needle: string,
  label?: string,
  elementIds: readonly ElementId[] = [],
): number[] {
  if (needle.length === 0) {
    failPatch(
      label ? `Text patch search text cannot be empty in ${label}.` : "Text patch search text cannot be empty.",
      elementIds,
    );
  }
  const out: number[] = [];
  let pos = 0;
  while (pos <= haystack.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    out.push(idx);
    pos = idx + needle.length;
  }
  return out;
}

/**
 * Applies ordered `{ old, new, all? }` replacements to a plain string.
 * Refuses when a match is missing or ambiguous (more than one occurrence
 * without `all: true`), or when the result exceeds `maxLength`.
 */
export function applyTextReplaces(
  text: string,
  ops: readonly TextReplaceOp[],
  label: string,
  elementIds: readonly ElementId[] = [],
  maxLength?: number,
): string {
  let current = text;
  for (const op of ops) {
    const offsets = findMatchOffsets(current, op.old, label, elementIds);
    if (offsets.length === 0) {
      failPatch(`Text patch could not find "${previewSnippet(op.old)}" in ${label}.`, elementIds);
    }
    if (!op.all && offsets.length > 1) {
      failPatch(
        `Text patch matched "${previewSnippet(op.old)}" ${offsets.length} times in ${label}; include more surrounding text or pass all: true.`,
        elementIds,
      );
    }
    if (op.all) {
      current = current.split(op.old).join(op.new);
    } else {
      const idx = offsets[0]!;
      current = current.slice(0, idx) + op.new + current.slice(idx + op.old.length);
    }
  }
  if (maxLength !== undefined && current.length > maxLength) {
    failPatch(`Text patch in ${label} produced ${current.length} characters, exceeding the limit of ${maxLength}.`, elementIds);
  }
  return current;
}

function sameRunStyle(a: NoteRun, b: NoteRun): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    a.size === b.size
  );
}

function mergeAdjacentRuns(runs: readonly NoteRun[]): NoteRun[] {
  const out: NoteRun[] = [];
  for (const r of runs) {
    if (r.text.length === 0) continue;
    const prev = out[out.length - 1];
    if (prev && sameRunStyle(prev, r)) {
      out[out.length - 1] = { ...prev, text: prev.text + r.text };
    } else {
      out.push(r);
    }
  }
  return out.length > 0 ? out : [{ text: "" }];
}

function replaceSpanInRuns(runs: readonly NoteRun[], mStart: number, mEnd: number, replacement: string): NoteRun[] {
  const out: NoteRun[] = [];
  let cursor = 0;
  let inserted = false;
  for (const run of runs) {
    const s = cursor;
    const e = cursor + run.text.length;
    cursor = e;
    if (e <= mStart || s >= mEnd) {
      out.push(run);
      continue;
    }
    if (mStart > s) {
      out.push({ ...run, text: run.text.slice(0, mStart - s) });
    }
    if (!inserted) {
      inserted = true;
      if (replacement.length > 0) {
        out.push({ ...run, text: replacement });
      }
    }
    if (mEnd < e) {
      out.push({ ...run, text: run.text.slice(mEnd - s) });
    }
  }
  return mergeAdjacentRuns(out);
}

function applyOpToParagraphs(
  paragraphs: readonly NoteParagraph[],
  op: TextReplaceOp,
  label: string,
  elementIds: readonly ElementId[],
): NoteParagraph[] {
  const perParagraph = paragraphs.map((p) => findMatchOffsets(p.runs.map((r) => r.text).join(""), op.old, label, elementIds));
  const total = perParagraph.reduce((sum, list) => sum + list.length, 0);
  if (total === 0) {
    failPatch(`Text patch could not find "${previewSnippet(op.old)}" in ${label}.`, elementIds);
  }
  if (!op.all && total > 1) {
    failPatch(
      `Text patch matched "${previewSnippet(op.old)}" ${total} times in ${label}; include more surrounding text or pass all: true.`,
      elementIds,
    );
  }
  return paragraphs.map((p, idx) => {
    const offsets = perParagraph[idx]!;
    if (offsets.length === 0) return p;
    let runs: NoteRun[] = [...p.runs];
    // Apply right-to-left so earlier match indices stay valid.
    for (let i = offsets.length - 1; i >= 0; i--) {
      const start = offsets[i]!;
      runs = replaceSpanInRuns(runs, start, start + op.old.length, op.new);
    }
    return { ...p, runs };
  });
}

/**
 * Applies targeted edits (`replace`, `removeParagraphs`, `insertParagraphs`,
 * `appendParagraphs`) to rich-text note paragraphs while preserving existing
 * run styles (`bold`, `italic`, `underline`, `sizeMm`), alignment, and list
 * formatting on untouched runs.
 */
export function applyRichTextPatch(
  paragraphs: readonly NoteParagraph[],
  patch: RichTextPatch,
  label: string,
  elementIds: readonly ElementId[] = [],
): NoteParagraph[] {
  let next: NoteParagraph[] = [...paragraphs];

  if (patch.replace && patch.replace.length > 0) {
    for (const op of patch.replace) {
      next = applyOpToParagraphs(next, op, label, elementIds);
    }
  }

  if (patch.removeParagraphs && patch.removeParagraphs.length > 0) {
    const uniqueSorted = [...new Set(patch.removeParagraphs)].sort((a, b) => b - a);
    for (const idx of uniqueSorted) {
      if (idx < 0 || idx >= next.length) {
        failPatch(`Paragraph index ${idx} is out of range for ${label} (0..${Math.max(0, next.length - 1)}).`, elementIds);
      }
      next.splice(idx, 1);
    }
  }

  if (patch.insertParagraphs && patch.insertParagraphs.length > 0) {
    for (const ins of patch.insertParagraphs) {
      if (ins.at < 0 || ins.at > next.length) {
        failPatch(`Insert index ${ins.at} is out of range for ${label} (0..${next.length}).`, elementIds);
      }
      next.splice(ins.at, 0, ...ins.paragraphs);
    }
  }

  if (patch.appendParagraphs && patch.appendParagraphs.length > 0) {
    next.push(...patch.appendParagraphs);
  }

  if (next.length === 0) {
    failPatch(`Text patch removed every paragraph from ${label}; delete the note instead or leave at least one paragraph.`, elementIds);
  }

  return next;
}

/**
 * Applies keyed row patches (`remove`, `upsert`, `replace`) to any ordered
 * keyed text table (keynote dictionaries, form schedule notes, sheet revision
 * tables) without resending unchanged entries.
 */
export function applyKeyedTextPatch<T>(
  items: readonly T[],
  patch: KeyedTextPatch<T>,
  cfg: {
    readonly keyOf: (item: T) => string;
    readonly textOf: (item: T) => string;
    readonly withText: (item: T, nextText: string) => T;
    readonly label: string;
    readonly keyLabel: string;
    readonly maxLength?: number;
    readonly maxItems?: number;
    readonly elementIds?: readonly ElementId[];
  },
): T[] {
  const ids = cfg.elementIds ?? [];
  const next: T[] = [...items];

  if (patch.remove && patch.remove.length > 0) {
    for (const key of patch.remove) {
      const idx = next.findIndex((it) => cfg.keyOf(it) === key);
      if (idx < 0) failPatch(`No ${cfg.keyLabel} "${key}" in ${cfg.label} to remove.`, ids);
      next.splice(idx, 1);
    }
  }

  if (patch.upsert && patch.upsert.length > 0) {
    for (const entry of patch.upsert) {
      const key = cfg.keyOf(entry);
      const idx = next.findIndex((it) => cfg.keyOf(it) === key);
      if (idx >= 0) next[idx] = entry;
      else next.push(entry);
    }
  }

  if (patch.replace && patch.replace.length > 0) {
    for (const entry of patch.replace) {
      const idx = next.findIndex((it) => cfg.keyOf(it) === entry.key);
      if (idx < 0) failPatch(`No ${cfg.keyLabel} "${entry.key}" in ${cfg.label} to patch.`, ids);
      const cur = next[idx]!;
      const patchedText = applyTextReplaces(
        cfg.textOf(cur),
        entry.replace,
        `${cfg.label} (${cfg.keyLabel} "${entry.key}")`,
        ids,
        cfg.maxLength,
      );
      next[idx] = cfg.withText(cur, patchedText);
    }
  }

  if (cfg.maxItems !== undefined && next.length > cfg.maxItems) {
    failPatch(`${cfg.label} has ${next.length} entries, exceeding the limit of ${cfg.maxItems}.`, ids);
  }

  return next;
}
