import { SHEET_NAME_MAX_CHARS, SHEET_NUMBER_MAX_CHARS, VIEW_NAME_MAX_CHARS } from "@permitzip/bim-kernel";
import { scriptCodeAtSourceOffsets, type ScriptReads } from "@permitzip/bim-library";

/**
 * Sheet scripting mistakes said before a run (bim_check_output), so they no
 * longer surface only as a stopped run:
 *
 * - a kit call that checks the whole sheet against the whole model
 *   (`documents.proofSheet`, `documents.planPicks`) when the script's reads
 *   don't send the whole model (`reads: { all: true }`);
 * - a literal view, table or sheet name (or sheet number) longer than the
 *   model takes.
 *
 * Warnings, not findings: only literal text is read; a computed name is left
 * to the run, whose kit helpers refuse it in the same words.
 */
export interface SheetCheckWarning {
  readonly line: number;
  readonly rule: "reads" | "kit";
  readonly message: string;
}

/** Kit calls that read the whole working model and stop on a partial one. */
const WHOLE_MODEL_SHEET_CALLS: Readonly<Record<string, string>> = {
  "documents.proofSheet": "checks the sheet against the whole model that prints it",
  "documents.planPicks": "reads every element a plan can pick",
};

/** Kit calls whose spec `name` is a view's name (a static table and a schedule are views). */
const VIEW_NAME_CALLS = new Set([
  "documents.planView",
  "documents.ceilingView",
  "documents.sectionView",
  "documents.elevationView",
  "documents.detailView",
  "documents.profileView",
  "documents.enlargedPlan",
  "documents.staticTable",
  "documents.schedule",
  "drafting.view",
]);
const SHEET_CALLS = new Set(["documents.sheet", "documents.setSheet"]);
const RAW_VIEW_COMMANDS = new Set(["create_view", "rename_view", "duplicate_view"]);
const RAW_SHEET_COMMANDS = new Set(["create_sheet", "set_sheet_properties"]);

const lineAt = (source: string, index: number) => source.slice(0, index).split("\n").length;

/** Reads warnings for whole-model sheet calls. */
export function sheetReadsWarnings(source: string, reads: ScriptReads): SheetCheckWarning[] {
  if (reads.all === true) return [];
  const code = scriptCodeAtSourceOffsets(source);
  const out: SheetCheckWarning[] = [];
  const seen = new Set<string>();
  for (const m of code.matchAll(/(?<![.\w$])(documents\.(?:proofSheet|planPicks))\s*\(/g)) {
    const call = m[1] ?? "";
    if (seen.has(call)) continue;
    seen.add(call);
    const line = lineAt(source, m.index ?? 0);
    out.push({
      line,
      rule: "reads",
      message: `Line ${line} calls ${call}, which ${WHOLE_MODEL_SHEET_CALLS[call]}, so it needs the whole model: set reads: { all: true } (in the script and in this call). With these reads the run stops at that line.`,
    });
  }
  return out;
}

/** The string literal fields at depth 1 of the call's first object argument (or of `ctx.edit({ ... })`). */
function literalFields(source: string, code: string, open: number): { readonly field: string; readonly value: string; readonly offset: number }[] {
  const out: { field: string; value: string; offset: number }[] = [];
  let depth = 0;
  const token = /[()[\]{}]|\b(type|name|number)\s*:\s*/g;
  token.lastIndex = open;
  for (let t; (t = token.exec(code)); ) {
    const field = t[1];
    if (!field) {
      if ("([{".includes(t[0])) depth++;
      else if (--depth <= 0) break;
      continue;
    }
    // Depth 2 is inside `(` and the spec's `{`.
    if (depth !== 2) continue;
    const value = /^(["'])((?:[^"'\\\n]|\\.)*)\1\s*[,}\n]/.exec(source.slice(token.lastIndex));
    if (value) out.push({ field, value: value[2] ?? "", offset: t.index });
  }
  return out;
}

/** Literal names longer than the model takes. */
export function sheetNameWarnings(source: string): SheetCheckWarning[] {
  const code = scriptCodeAtSourceOffsets(source);
  const out: SheetCheckWarning[] = [];
  const tooLong = (line: number, callee: string, what: string, value: string, max: number) =>
    out.push({ line, rule: "kit", message: `Line ${line} gives ${callee} a ${what} of ${value.trim().length} characters; the most is ${max}, so the run would stop there. Shorten it (put the longer words in a sheet note or a title block field).` });
  for (const m of code.matchAll(/(?<![.\w$])(documents|drafting|ctx)\.([A-Za-z_$][\w$]*)\s*\(/g)) {
    const callee = `${m[1]}.${m[2]}`;
    const open = (m.index ?? 0) + m[0].length - 1;
    const raw = callee === "ctx.edit";
    if (!raw && !VIEW_NAME_CALLS.has(callee) && !SHEET_CALLS.has(callee)) continue;
    const fields = literalFields(source, code, open);
    const type = raw ? fields.find((f) => f.field === "type")?.value ?? "" : "";
    const sheet = raw ? RAW_SHEET_COMMANDS.has(type) : SHEET_CALLS.has(callee);
    if (raw && !sheet && !RAW_VIEW_COMMANDS.has(type)) continue;
    const label = raw ? `the ${type} command` : callee;
    for (const f of fields) {
      const n = f.value.trim().length;
      const line = lineAt(source, f.offset);
      if (f.field === "name" && n > (sheet ? SHEET_NAME_MAX_CHARS : VIEW_NAME_MAX_CHARS)) tooLong(line, label, sheet ? "sheet name" : "view name", f.value, sheet ? SHEET_NAME_MAX_CHARS : VIEW_NAME_MAX_CHARS);
      if (f.field === "number" && sheet && n > SHEET_NUMBER_MAX_CHARS) tooLong(line, label, "sheet number", f.value, SHEET_NUMBER_MAX_CHARS);
    }
  }
  return out;
}
