import { applyKeyedTextPatch, applyTextReplaces, type TextReplaceOp } from "../../annotation/text-patch";
import { KernelError } from "../../model";
import type { ScheduleColumnDef, ScheduleDefinition, ScheduleDefinitionV2, ScheduleFilter, ScheduleGroup, ScheduleSort } from "../definition";
import type { FormNote, FormScheduleDefinition } from "../forms/types";
import { scheduleV1ToV2 } from "./v1";

/**
 * Column-by-column and text-patch schedule edits (`edit_schedule` steps):
 * the one way the grid's column menu, the agent's schedule tool and a script's
 * `documents.editSchedule` change what a schedule shows — covering list
 * schedules (v1 & v2) and form schedules (tabular form, distribution, and slot-based
 * equipment connection). Each step names one change; a command carrying
 * several is one undo step.
 */
/** Column-sheet steps emitted by the visual Schedule Builder diff (`scheduleStepsBetween`). */
export type ScheduleColumnStep =
  /** Insert a column at `at` (0 is first); absent: last. */
  | { readonly op: "add_column"; readonly column: ScheduleColumnDef; readonly at?: number }
  | { readonly op: "move_column"; readonly columnId: string; readonly to: number }
  | { readonly op: "remove_column"; readonly columnId: string }
  /** The heading people read; null: the field's own label again. */
  | { readonly op: "rename_column"; readonly columnId: string; readonly heading: string | null }
  | { readonly op: "filter"; readonly filters: readonly ScheduleFilter[] }
  | { readonly op: "sort"; readonly sort: readonly ScheduleSort[] }
  | { readonly op: "auto_count"; readonly show: boolean }
  | { readonly op: "group"; readonly groups: readonly ScheduleGroup[] }
  /** A column's total; without `columnId`, the grand totals row. */
  | { readonly op: "totals"; readonly columnId?: string; readonly show: boolean }
  /** Its width on paper, mm (dragged where the schedule sits on a sheet); null: sized to its text again. */
  | { readonly op: "resize_column"; readonly columnId: string; readonly widthMm: number | null };

export type ScheduleStep =
  | ScheduleColumnStep
  /** Targeted find-and-replace on one list schedule column's heading without rewriting it whole. */
  | { readonly op: "patch_column_heading"; readonly columnId: string; readonly replace: readonly TextReplaceOp[] }
  /** Set the schedule title (`name` on list schedules, `template.title` on form schedules). */
  | { readonly op: "rename_title"; readonly title: string }
  /** Targeted find-and-replace on the schedule title (list or form). */
  | { readonly op: "patch_title"; readonly replace: readonly TextReplaceOp[] }
  /** List schedules: replace the footer notes list (empty array clears it). */
  | { readonly op: "set_footer_notes"; readonly expectedNotes?: readonly string[]; readonly notes: readonly string[] }
  /** List schedules: targeted find-and-replace inside one footer note by 0-based `index`. */
  | { readonly op: "patch_footer_note"; readonly expectedNotes?: readonly string[]; readonly index: number; readonly replace: readonly TextReplaceOp[] }
  /** List schedules: remove one footer note by 0-based `index`. */
  | { readonly op: "remove_footer_note"; readonly expectedNotes?: readonly string[]; readonly index: number }
  /** Form schedules: insert a footnote or update an existing footnote matching `mark`. */
  | { readonly op: "upsert_form_note"; readonly note: FormNote }
  /** Form schedules: remove a footnote by `mark`. */
  | { readonly op: "remove_form_note"; readonly mark: string }
  /** Form schedules: targeted find-and-replace inside a footnote's text by `mark`. */
  | { readonly op: "patch_form_note"; readonly mark: string; readonly replace: readonly TextReplaceOp[] }
  /** Form schedules: targeted find-and-replace on a header field's value template by `label`. */
  | { readonly op: "patch_form_header"; readonly label: string; readonly replace: readonly TextReplaceOp[] }
  /** Form schedules: targeted find-and-replace on one body column's heading by 0-based `columnIndex`. */
  | { readonly op: "patch_form_column_heading"; readonly columnIndex: number; readonly replace: readonly TextReplaceOp[] };

export const SCHEDULE_FOOTER_NOTES_MAX_ITEMS = 20;
export const SCHEDULE_FOOTER_NOTE_MAX_LENGTH = 300;

export type ScheduleStepsResult = { readonly ok: true; readonly definition: ScheduleDefinitionV2 } | { readonly ok: false; readonly reason: string; readonly step: number };

export type FormScheduleStepsResult = { readonly ok: true; readonly form: FormScheduleDefinition } | { readonly ok: false; readonly reason: string; readonly step: number };

/** What a schedule view stores, as the step engine reads it. */
export interface StoredSchedule {
  readonly schedule?: ScheduleDefinition;
  readonly formSchedule?: FormScheduleDefinition;
  readonly scheduleV2?: ScheduleDefinitionV2;
}

/**
 * The v2 schedule a view's steps apply to: its own v2 schedule, or an old
 * list schedule read as v2 (the first edit stores it as v2, one undo puts the
 * old one back). Null with a reason when it has none or is a form.
 */
export function editableScheduleOf(name: string, props: StoredSchedule | undefined): { readonly ok: true; readonly definition: ScheduleDefinitionV2 } | { readonly ok: false; readonly reason: string } {
  if (props?.scheduleV2) return props.scheduleV2.presentation.kind === "form" ? { ok: false, reason: formReason(name) } : { ok: true, definition: props.scheduleV2 };
  if (props?.schedule) return { ok: true, definition: { ...scheduleV1ToV2(props.schedule), ...(props.schedule.title ? {} : { name }) } };
  if (props?.formSchedule) return { ok: false, reason: formReason(name) };
  return { ok: false, reason: `"${name}" isn't a schedule.` };
}

function formReason(name: string): string {
  return `"${name}" is laid out by its form, so it has no columns to change one by one. Change its template in its properties.`;
}

function columnLabel(c: ScheduleColumnDef): string {
  return c.heading ?? c.id;
}

function indexOf(columns: readonly ScheduleColumnDef[], id: string): number {
  return columns.findIndex((c) => c.id === id);
}

function clamp(n: number, max: number): number {
  return Math.max(0, Math.min(n, max));
}

function withoutTotal(c: ScheduleColumnDef): ScheduleColumnDef {
  const { total: _total, ...rest } = c;
  return rest;
}

function withoutWidth(c: ScheduleColumnDef): ScheduleColumnDef {
  const { widthMm: _widthMm, ...rest } = c;
  return rest;
}

function withoutHeading(c: ScheduleColumnDef): ScheduleColumnDef {
  const { heading: _heading, ...rest } = c;
  return rest;
}

function withFooterNotes(def: ScheduleDefinitionV2, notes: readonly string[]): ScheduleDefinitionV2 {
  if (notes.length === 0) {
    const { footerNotes: _footerNotes, ...rest } = def;
    return rest;
  }
  return { ...def, footerNotes: notes };
}

/** One step on a definition, or the reason it can't be done, in the operator's words. */
function applyStep(def: ScheduleDefinitionV2, step: ScheduleStep): ScheduleDefinitionV2 | string {
  // Check the list as seen at the start of this step, even when the command
  // was queued offline. An index alone can address a different note after a removal.
  if ("expectedNotes" in step && step.expectedNotes) {
    const current = def.footerNotes ?? [];
    if (step.expectedNotes.length !== current.length || step.expectedNotes.some((note, i) => note !== current[i])) {
      return "The footer notes changed. Review the current notes before saving again.";
    }
  }
  const columns = def.columns;
  switch (step.op) {
    case "add_column": {
      if (indexOf(columns, step.column.id) >= 0) return `This schedule already has a column "${step.column.id}". Give the new one another id.`;
      const at = step.at === undefined ? columns.length : clamp(step.at, columns.length);
      return { ...def, columns: [...columns.slice(0, at), step.column, ...columns.slice(at)] };
    }
    case "move_column": {
      const from = indexOf(columns, step.columnId);
      if (from < 0) return `There is no column "${step.columnId}" to move.`;
      const moving = columns[from];
      if (!moving) return `There is no column "${step.columnId}" to move.`;
      const rest = columns.filter((_, i) => i !== from);
      const to = clamp(step.to, rest.length);
      return { ...def, columns: [...rest.slice(0, to), moving, ...rest.slice(to)] };
    }
    case "remove_column": {
      const at = indexOf(columns, step.columnId);
      if (at < 0) return `There is no column "${step.columnId}" to remove.`;
      if (columns.length === 1) return "A schedule keeps at least one column. Add another before removing this one.";
      return { ...def, columns: columns.filter((_, i) => i !== at) };
    }
    case "rename_column": {
      const at = indexOf(columns, step.columnId);
      if (at < 0) return `There is no column "${step.columnId}" to rename.`;
      const heading = step.heading?.trim() ?? "";
      return { ...def, columns: columns.map((c, i) => (i !== at ? c : heading === "" ? withoutHeading(c) : { ...c, heading })) };
    }
    case "patch_column_heading": {
      const at = indexOf(columns, step.columnId);
      if (at < 0) return `There is no column "${step.columnId}" to patch.`;
      const col = columns[at]!;
      try {
        const nextHeading = applyTextReplaces(columnLabel(col), step.replace, `schedule column "${step.columnId}"`, [], 60).trim();
        if (nextHeading.length === 0) return `Patching column "${step.columnId}" left an empty heading.`;
        return { ...def, columns: columns.map((c, i) => (i !== at ? c : { ...c, heading: nextHeading })) };
      } catch (e) {
        return e instanceof KernelError ? e.message : String(e);
      }
    }
    case "rename_title": {
      const title = step.title.trim();
      if (title.length === 0) return "Schedule title cannot be empty.";
      return { ...def, name: title };
    }
    case "patch_title": {
      try {
        const nextTitle = applyTextReplaces(def.name, step.replace, `schedule "${def.name}"`, [], 120).trim();
        if (nextTitle.length === 0) return `Patching schedule "${def.name}" left an empty title.`;
        return { ...def, name: nextTitle };
      } catch (e) {
        return e instanceof KernelError ? e.message : String(e);
      }
    }
    case "set_footer_notes": {
      if (step.notes.length > SCHEDULE_FOOTER_NOTES_MAX_ITEMS) {
        return `A schedule keeps at most ${SCHEDULE_FOOTER_NOTES_MAX_ITEMS} footer notes; this change gives ${step.notes.length}.`;
      }
      const trimmed: string[] = [];
      for (const [i, rawNote] of step.notes.entries()) {
        const note = rawNote.trim();
        if (note.length === 0) return `Footer note ${i + 1} cannot be empty. Remove blank entries instead.`;
        if (note.length > SCHEDULE_FOOTER_NOTE_MAX_LENGTH) {
          return `Footer note ${i + 1} has ${note.length} characters, exceeding the limit of ${SCHEDULE_FOOTER_NOTE_MAX_LENGTH}.`;
        }
        trimmed.push(note);
      }
      return withFooterNotes(def, trimmed);
    }
    case "patch_footer_note": {
      const notes = def.footerNotes ?? [];
      if (notes.length === 0) {
        return `"${def.name}" has no footer notes to patch. Add them with set_footer_notes first.`;
      }
      if (!Number.isInteger(step.index) || step.index < 0 || step.index >= notes.length) {
        return `Footer note index ${step.index} is out of range for "${def.name}" (0..${notes.length - 1}).`;
      }
      const existingNote = notes[step.index];
      if (existingNote === undefined) {
        return `Footer note index ${step.index} is out of range for "${def.name}" (0..${notes.length - 1}).`;
      }
      if (step.replace.length === 0) {
        return "Provide at least one replacement in replace.";
      }
      try {
        const nextNote = applyTextReplaces(
          existingNote,
          step.replace,
          `schedule "${def.name}" footer note ${step.index}`,
          [],
        ).trim();
        if (nextNote.length === 0) {
          return `Patching footer note ${step.index} left it empty. Use remove_footer_note to delete it.`;
        }
        if (nextNote.length > SCHEDULE_FOOTER_NOTE_MAX_LENGTH) {
          return `Patching footer note ${step.index} produced ${nextNote.length} characters, exceeding the limit of ${SCHEDULE_FOOTER_NOTE_MAX_LENGTH}.`;
        }
        return withFooterNotes(def, notes.map((n, i) => (i === step.index ? nextNote : n)));
      } catch (e) {
        return e instanceof KernelError ? e.message : String(e);
      }
    }
    case "remove_footer_note": {
      const notes = def.footerNotes ?? [];
      if (notes.length === 0) {
        return `"${def.name}" has no footer notes to remove.`;
      }
      if (!Number.isInteger(step.index) || step.index < 0 || step.index >= notes.length) {
        return `Footer note index ${step.index} is out of range for "${def.name}" (0..${notes.length - 1}).`;
      }
      return withFooterNotes(def, notes.filter((_, i) => i !== step.index));
    }
    case "upsert_form_note":
    case "remove_form_note":
    case "patch_form_note":
    case "patch_form_header":
    case "patch_form_column_heading":
      return `"${def.name}" is a list schedule, so form-schedule step "${step.op}" doesn't apply.`;
    case "filter":
      return { ...def, filters: step.filters };
    case "sort":
      return { ...def, sort: step.sort };
    case "auto_count": {
      if (def.itemize) return "Combine identical rows before changing the automatic Count column.";
      if (!step.show) return { ...def, showAutoCount: false };
      const { showAutoCount: _auto, ...rest } = def;
      return rest;
    }
    case "group":
      return { ...def, groups: step.groups };
    case "totals": {
      if (step.columnId === undefined) return { ...def, grandTotals: step.show };
      const at = indexOf(columns, step.columnId);
      if (at < 0) return `There is no column "${step.columnId}" to total.`;
      const column = columns[at];
      if (column && step.show && (column.kind === "expand" || (column.kind === "aggregate" && column.fn === "list"))) return `"${columnLabel(column)}" lists items, so it has no total.`;
      return { ...def, columns: columns.map((c, i) => (i !== at ? c : step.show ? { ...c, total: true } : withoutTotal(c))) };
    }
    case "resize_column": {
      const at = indexOf(columns, step.columnId);
      if (at < 0) return `There is no column "${step.columnId}" to resize.`;
      const w = step.widthMm;
      return { ...def, columns: columns.map((c, i) => (i !== at ? c : w === null ? withoutWidth(c) : { ...c, widthMm: w })) };
    }
  }
}

/** Every step in order; the first that can't be done stops the edit, and nothing changes. */
export function applyScheduleSteps(def: ScheduleDefinitionV2, steps: readonly ScheduleStep[]): ScheduleStepsResult {
  let next = def;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step) continue;
    const out = applyStep(next, step);
    if (typeof out === "string") return { ok: false, reason: steps.length > 1 ? `Step ${i + 1}: ${out}` : out, step: i };
    next = out;
  }
  return { ok: true, definition: next };
}

function applyFormStep(form: FormScheduleDefinition, step: ScheduleStep): FormScheduleDefinition | string {
  const tpl = form.template;
  try {
    switch (step.op) {
      case "rename_title": {
        const title = step.title.trim();
        if (title.length === 0) return "Form schedule title cannot be empty.";
        return { ...form, template: { ...tpl, title } };
      }
      case "patch_title": {
        const nextTitle = applyTextReplaces(tpl.title, step.replace, `form schedule "${tpl.name}" title`, [], 160).trim();
        if (nextTitle.length === 0) return `Patching form schedule "${tpl.name}" left an empty title.`;
        return { ...form, template: { ...tpl, title: nextTitle } };
      }
      case "upsert_form_note": {
        const notes = applyKeyedTextPatch(tpl.notes, { upsert: [step.note] }, {
          keyOf: (n) => n.mark,
          textOf: (n) => n.text,
          withText: (n, text) => ({ ...n, text }),
          label: `form schedule "${tpl.name}" notes`,
          keyLabel: "note mark",
          maxLength: 200,
          maxItems: 24,
        });
        return { ...form, template: { ...tpl, notes } };
      }
      case "remove_form_note": {
        const notes = applyKeyedTextPatch(tpl.notes, { remove: [step.mark] }, {
          keyOf: (n) => n.mark,
          textOf: (n) => n.text,
          withText: (n, text) => ({ ...n, text }),
          label: `form schedule "${tpl.name}" notes`,
          keyLabel: "note mark",
          maxLength: 200,
          maxItems: 24,
        });
        return { ...form, template: { ...tpl, notes } };
      }
      case "patch_form_note": {
        const notes = applyKeyedTextPatch(tpl.notes, { replace: [{ key: step.mark, replace: step.replace }] }, {
          keyOf: (n) => n.mark,
          textOf: (n) => n.text,
          withText: (n, text) => ({ ...n, text }),
          label: `form schedule "${tpl.name}" notes`,
          keyLabel: "note mark",
          maxLength: 200,
          maxItems: 24,
        });
        return { ...form, template: { ...tpl, notes } };
      }
      case "patch_form_header": {
        const idx = tpl.header.fields.findIndex((f) => f.label === step.label);
        if (idx < 0) return `There is no header field "${step.label}" in form schedule "${tpl.name}".`;
        const cur = tpl.header.fields[idx]!;
        const value = applyTextReplaces(cur.value, step.replace, `form schedule "${tpl.name}" header "${step.label}"`, [], 120);
        const fields = tpl.header.fields.map((f, i) => (i === idx ? { ...f, value } : f));
        return { ...form, template: { ...tpl, header: { ...tpl.header, fields } } };
      }
      case "patch_form_column_heading": {
        const cols = tpl.body.columns;
        if (step.columnIndex < 0 || step.columnIndex >= cols.length) {
          return `Column index ${step.columnIndex} is out of range for form schedule "${tpl.name}" (0..${Math.max(0, cols.length - 1)}).`;
        }
        const cur = cols[step.columnIndex]!;
        const heading = applyTextReplaces(cur.heading, step.replace, `form schedule "${tpl.name}" column ${step.columnIndex}`, [], 40).trim();
        if (heading.length === 0) return `Patching column ${step.columnIndex} left an empty heading.`;
        const columns = cols.map((c, i) => (i === step.columnIndex ? { ...c, heading } : c));
        return { ...form, template: { ...tpl, body: { ...tpl.body, columns } } };
      }
      case "set_footer_notes":
      case "patch_footer_note":
      case "remove_footer_note":
        return `"${tpl.name}" is a form schedule, so list-schedule step "${step.op}" doesn't apply. Use upsert_form_note, patch_form_note, or remove_form_note for template notes; form footer notes have no incremental step yet.`;
      default:
        return formReason(tpl.name);
    }
  } catch (e) {
    return e instanceof KernelError ? e.message : String(e);
  }
}

/** Applies targeted steps in order to a form schedule (`formSchedule` or v2 form presentation). */
export function applyFormScheduleSteps(form: FormScheduleDefinition, steps: readonly ScheduleStep[]): FormScheduleStepsResult {
  let next = form;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step) continue;
    const out = applyFormStep(next, step);
    if (typeof out === "string") return { ok: false, reason: steps.length > 1 ? `Step ${i + 1}: ${out}` : out, step: i };
    next = out;
  }
  return { ok: true, form: next };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameExcept(a: ScheduleColumnDef, b: ScheduleColumnDef, keys: readonly ("heading" | "total" | "widthMm")[]): boolean {
  const strip = (c: ScheduleColumnDef) => Object.fromEntries(Object.entries(c).filter(([k]) => !(keys as readonly string[]).includes(k)));
  return same(strip(a), strip(b));
}

/**
 * The steps that turn `before` into `after`, or null when the change is more
 * than columns, filters, sort, groups and totals (a new source, name or
 * form): that is a whole new definition, saved as one. The builder's Save
 * sends these, so it and the column menu make the same edit.
 */
export function scheduleStepsBetween(before: ScheduleDefinitionV2, after: ScheduleDefinitionV2): readonly ScheduleColumnStep[] | null {
  const { columns: bc, filters: bf, sort: bs, groups: bg, grandTotals: bt, showAutoCount: bcShow, ...bRest } = before;
  const { columns: ac, filters: af, sort: as, groups: ag, grandTotals: at, showAutoCount: acShow, ...aRest } = after;
  if (!same(bRest, aRest)) return null;
  const steps: ScheduleColumnStep[] = [];
  const afterIds = new Set(ac.map((c) => c.id));
  const beforeById = new Map(bc.map((c) => [c.id, c]));
  // Remove, then add, then put every column where it ends up, then headings and totals.
  let current: ScheduleColumnDef[] = [];
  for (const c of bc) {
    if (afterIds.has(c.id)) current.push(c);
    else steps.push({ op: "remove_column", columnId: c.id });
  }
  for (let i = 0; i < ac.length; i++) {
    const c = ac[i];
    if (!c) continue;
    const was = beforeById.get(c.id);
    if (!was) {
      const at = Math.min(i, current.length);
      steps.push({ op: "add_column", column: c, at });
      current = [...current.slice(0, at), c, ...current.slice(at)];
      continue;
    }
    if (!sameExcept(was, c, ["heading", "total", "widthMm"])) return null;
  }
  for (let i = 0; i < ac.length; i++) {
    const c = ac[i];
    if (!c) continue;
    if (current[i]?.id === c.id) continue;
    const from = current.findIndex((x) => x.id === c.id);
    const moving = current[from];
    if (from < 0 || !moving) return null;
    steps.push({ op: "move_column", columnId: c.id, to: i });
    const rest = current.filter((_, k) => k !== from);
    current = [...rest.slice(0, i), moving, ...rest.slice(i)];
  }
  for (const c of ac) {
    const was = beforeById.get(c.id);
    if (!was) continue;
    if (was.heading !== c.heading) steps.push({ op: "rename_column", columnId: c.id, heading: c.heading ?? null });
    if (Boolean(was.total) !== Boolean(c.total)) steps.push({ op: "totals", columnId: c.id, show: Boolean(c.total) });
    if (was.widthMm !== c.widthMm) steps.push({ op: "resize_column", columnId: c.id, widthMm: c.widthMm ?? null });
  }
  if (!same(bf, af)) steps.push({ op: "filter", filters: af });
  if (!same(bs, as)) steps.push({ op: "sort", sort: as });
  if (!same(bg, ag)) steps.push({ op: "group", groups: ag });
  if ((bcShow ?? true) !== (acShow ?? true)) steps.push({ op: "auto_count", show: acShow ?? true });
  if (bt !== at) steps.push({ op: "totals", show: at });
  return steps;
}
