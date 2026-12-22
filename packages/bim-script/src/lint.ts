import { BOUNDING_ELEMENT_POINT, disciplineWriteProblem } from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { scriptCodeAtSourceOffsets, scriptDefaultExport, scriptSourceFindings, type ScriptReads, type ScriptSourceFinding } from "@permitzip/bim-library";
import { KIT_NAMESPACES, ctxFirstCallWords, ctxFirstKitCalls } from "./kit-ctx";
import { scriptCommands, searchCommands } from "./reference";
import { sheetNameWarnings, sheetReadsWarnings } from "./sheet-check";
import { NEXT_STEP, ctxFirstNext, readKindNext, referenceSearch } from "./next-step";
export { nativeFirstOutputWarnings, nativeFirstSourceWarnings, type NativeFirstWarning, type NativeFirstWarningCode } from "./native-first-check";

/**
 * The kit's lint, before anything runs: the library's source rules
 * (imports only the kit; no network, process, clock, randomness, timers or
 * run-time code), and the shape every script has (one default export of
 * `defineScript`, a kind). Each finding names its line. Runs no script code.
 */

/** `next`: the fix, written as the script writes it (the `next` convention in next-step.ts). */
export type ScriptLintFinding = ScriptSourceFinding & { readonly rule: "source" | "shape"; readonly next?: string };

const KINDS = ["part", "layout", "route"] as const;

export function lintScript(source: string): ScriptLintFinding[] {
  const out: ScriptLintFinding[] = scriptSourceFindings(source).map((f) => ({ ...f, rule: "source" }));
  const binding = scriptDefaultExport(source);
  const line = binding ? source.slice(0, binding.exportAt).split("\n").length : 0;
  if (!binding) out.push({ line: 0, rule: "shape", message: "The script has no `export default defineScript({ ... })`.", next: NEXT_STEP.defineScript });
  else if (!binding.definesScript) out.push({ line, rule: "shape", message: "The default export isn't defineScript({ ... }).", next: NEXT_STEP.defineScript });
  if (!/\bimport\s*\{[^}]*\bdefineScript\b[^}]*\}\s*from\s*["']@permitzip\/bim-script["']/.test(source)) out.push({ line: 1, rule: "shape", message: 'The script doesn\'t import defineScript: import { defineScript } from "@permitzip/bim-script".', next: NEXT_STEP.importDefineScript });
  const kind = /\bkind\s*:\s*["']([a-z_]+)["']/.exec(source);
  if (!kind) out.push({ line, rule: "shape", message: `The script doesn't say its kind: kind: "${KINDS.join('" | "')}".`, next: NEXT_STEP.kind });
  return out.sort((a, b) => a.line - b.line);
}

/** Something a script calls that needs data its reads don't send. A warning: the script may make that data itself before the call. */
export interface ScriptReadsWarning {
  readonly line: number;
  readonly rule: "reads";
  readonly message: string;
  readonly next?: string;
}

/**
 * What the script calls against what it declares it reads, before anything
 * runs: a kit function that works from model data the script neither reads
 * nor draws fails in the run with words about the model ("nothing on this
 * level bounds rooms yet"), not about the reads. This says it up front.
 */
export function readsWarnings(source: string, reads: ScriptReads): ScriptReadsWarning[] {
  const out: ScriptReadsWarning[] = [];
  const lines = source.split("\n");
  const lineOf = (re: RegExp) => lines.findIndex((l) => re.test(l)) + 1;

  const traces = lineOf(/\bbuilding\.spaceInWalls\s*\(/);
  if (traces > 0) {
    const rows = activePackSet().items(BOUNDING_ELEMENT_POINT);
    const read = reads.all === true || rows.some((r) => reads.kinds?.includes(r.kind)) || reads.ids !== undefined;
    const draws = /\bbuilding\.(walls|wall|elements)\s*\(|["']create_elements["']/.test(source);
    if (!read && !draws) {
      const [first] = rows;
      out.push({ line: traces, rule: "reads", message: `Line ${traces} calls building.spaceInWalls, which traces the walls around a point, but you didn't read walls: add "${first?.kind ?? "wall"}" to reads.kinds, or draw the walls in the script first.`, next: readKindNext(first?.kind ?? "wall") });
    }
  }

  if (!reads.all && !reads.levels && !/\bbuilding\.level\s*\(|["']create_level["']/.test(source)) {
    lines.forEach((l, i) => {
      const named = /\blevel\s*:\s*["']([^"']*\s[^"']*)["']/.exec(l);
      if (named) out.push({ line: i + 1, rule: "reads", message: `Line ${i + 1} gives the level as "${named[1]}". A level argument is the level's id; to use its name instead, read the levels (reads.levels: true).`, next: NEXT_STEP.readLevels });
    });
  }
  out.push(...sheetReadsWarnings(source, reads).map((w) => ({ line: w.line, rule: "reads" as const, message: w.message })));
  return out;
}

/** Something the script calls that the kit doesn't have: it would fail in the run, so it is said before one is spent. */
export interface ScriptKitWarning {
  readonly line: number;
  readonly rule: "kit";
  readonly message: string;
  readonly next?: string;
}

const KIT_NAMESPACE_MEMBER_RE = new RegExp(`(?<![.\\w$"'\\\`])(${Object.keys(KIT_NAMESPACES).join("|")})\\.([A-Za-z_$][\\w$]*)`, "g");
const KIT_IMPORT = /\bimport\s*\{([^}]*)\}\s*from\s*["']@permitzip\/bim-script["'];?/;

/** Up to four real names close to a wrong one: those that contain it or are contained in it first, then those that start the same. */
function nearNames(want: string, have: readonly string[]): string[] {
  const w = want.toLowerCase();
  const within = have.filter((h) => h.toLowerCase().includes(w) || w.includes(h.toLowerCase()));
  const sameStart = have.filter((h) => !within.includes(h) && h.toLowerCase().slice(0, 4) === w.slice(0, 4));
  return [...within, ...sameStart].slice(0, 4);
}

/** The script declares its own `name` (a variable, a parameter), so `name.x` isn't the kit's. */
function declaresOwn(body: string, name: string): boolean {
  return new RegExp(String.raw`\b(?:const|let|var|function|class)\s+${name}\b|[({,\[]\s*${name}\s*(?:[,)}\]]|:\s*[A-Za-z{])|\b${name}\s*=>`).test(body);
}

/** Literal first arguments by their opening: what the call gives where ctx belongs, and how to write it with ctx. */
const LITERAL_ARGS: readonly (readonly [RegExp, string, string])[] = [
  [/^\)/, "with no arguments", ""],
  [/^\{/, "with an object literal", "{ ... }"],
  [/^\[/, "with a list literal", "[ ... ]"],
  [/^["'`]/, "with a text literal", "\"...\""],
  [/^-?\.?\d/, "with a number", "..."],
  [/^(?:null|undefined|true|false)\b/, "with a literal value", "..."],
];

/**
 * A ctx-first kit call whose first argument is plainly not the script context:
 * none at all, or a literal (an object, list, text, number). An identifier or
 * an expression may be the context under another name, so it is left alone.
 */
function notCtxArgument(source: string, afterMember: number): { readonly words: string; readonly literal: string } | null {
  const open = /^\s*\(\s*/.exec(source.slice(afterMember, afterMember + 200));
  if (!open) return null;
  const rest = source.slice(afterMember + open[0].length, afterMember + open[0].length + 40);
  for (const [re, words, literal] of LITERAL_ARGS) if (re.test(rest)) return { words, literal };
  return null;
}

/**
 * Kit calls that can't work, found by reading the source (nothing runs): a
 * function the kit's `units`, `routes`, `parts`, `building`, `equipment`,
 * `documents` or `checks` doesn't have, a namespace function that takes
 * `ctx` first called without it (`rendering.setSiteContext({ ... })`), and a
 * `ctx.edit({ type: "..." })` whose command no schema here has. Each names its line and the closest real
 * names. Warnings, not findings: a script that names its own variable
 * `parts` is left alone, and anything this misses still fails in the run
 * with its line.
 */
export function kitUseWarnings(source: string): ScriptKitWarning[] {
  const out: ScriptKitWarning[] = [];
  const kitImport = KIT_IMPORT.exec(source);
  const imported = new Set(
    (kitImport?.[1] ?? "")
      .split(",")
      .map((n) => n.trim())
      .filter((n) => n.length > 0 && !/\sas\s/.test(n)),
  );
  const code = scriptCodeAtSourceOffsets(source);
  const body = kitImport ? code.slice(0, kitImport.index) + code.slice(kitImport.index + kitImport[0].length) : code;
  const lines = source.split("\n");
  const lineAt = (index: number) => source.slice(0, index).split("\n").length;
  const commented = (line: number) => /^\s*(\/\/|\*|\/\*)/.test(lines[line - 1] ?? "");
  const seen = new Set<string>();

  for (const m of code.matchAll(KIT_NAMESPACE_MEMBER_RE)) {
    const ns = m[1] ?? "";
    const member = m[2] ?? "";
    const kit = KIT_NAMESPACES[ns];
    if (kit && member in kit) {
      const call = ctxFirstKitCalls().get(`${ns}.${member}`);
      const got = call ? notCtxArgument(code, (m.index ?? 0) + m[0].length) : null;
      if (!call || !got || !imported.has(ns) || seen.has(`ctx:${ns}.${member}`) || declaresOwn(body, ns)) continue;
      const line = lineAt(m.index ?? 0);
      seen.add(`ctx:${ns}.${member}`);
      const written = ctxFirstCallWords(call);
      const literal = ` write ${ns}.${member}(ctx${got.literal ? `, ${got.literal}` : ""}).`;
      out.push({ line, rule: "kit", message: `Line ${line} calls ${ns}.${member} ${got.words} where the script context belongs. The namespace form takes ctx first, ${written}:${literal}`, next: ctxFirstNext(ns, member, got.literal) });
      continue;
    }
    if (!kit || !imported.has(ns) || member in Array.prototype || seen.has(`${ns}.${member}`) || declaresOwn(body, ns)) continue;
    const line = lineAt(m.index ?? 0);
    seen.add(`${ns}.${member}`);
    const near = nearNames(member, Object.keys(kit));
    out.push({ line, rule: "kit", message: `Line ${line} calls ${ns}.${member}, but the kit's ${ns} has no ${member}.${near.length > 0 ? ` Near: ${near.map((n) => `${ns}.${n}`).join(", ")}.` : ""} bim_script_reference({ search: "${ns}" }) lists what it has.`, next: referenceSearch(ns) });
  }

  let commands: readonly string[] | null = null;
  for (const m of source.matchAll(/\bctx\.edit\(\s*\{\s*type\s*:\s*["']([A-Za-z_]+)["']/g)) {
    const type = m[1] ?? "";
    const line = lineAt(m.index ?? 0);
    commands ??= scriptCommands().map((c) => c.type);
    if (commands.includes(type) || seen.has(`edit.${type}`) || commented(line)) continue;
    seen.add(`edit.${type}`);
    const near = [...new Set([...searchCommands(type, 4).map((c) => c.type), ...nearNames(type, commands)])].slice(0, 4);
    out.push({ line, rule: "kit", message: `Line ${line} sends ctx.edit a "${type}" command, and there is no such command.${near.length > 0 ? ` Near: ${near.join(", ")}.` : ""} bim_script_reference({ command: "<name>" }) gives one command's fields; ({ search }) finds one.`, next: referenceSearch(type) });
  }
  out.push(...disciplineLiteralWarnings(source, code, body, lineAt, imported));
  out.push(...sheetNameWarnings(source).map((w) => ({ line: w.line, rule: "kit" as const, message: w.message })));
  return out.sort((a, b) => a.line - b.line);
}

/** Kit calls whose `discipline` is a view's or sheet's discipline id (other `discipline` fields, such as a code rule's, use other words). */
const VIEW_SHEET_DISCIPLINE_CALLS: Readonly<Record<string, ReadonlySet<string>>> = {
  documents: new Set(["sheet", "setSheet", "planView", "ceilingView", "sectionView", "elevationView", "profileView", "detailView", "enlargedPlan", "setView", "setDiagram", "viewTemplate", "placeLegend"]),
  drafting: new Set(["view"]),
};
/** Commands whose `discipline` (or `props.discipline`) is a view's or sheet's discipline id. */
const VIEW_SHEET_DISCIPLINE_COMMANDS = new Set(["create_view", "set_view_properties", "create_sheet", "set_sheet_properties", "create_view_template", "update_view_template"]);

/**
 * Check literal view and sheet discipline fields before running the script.
 * Work on code with string bodies and comments blanked at their original
 * offsets. Only a direct field (or a raw view command's props.discipline)
 * is a discipline id. Fields inside title blocks and note text are unrelated.
 */
function disciplineLiteralWarnings(source: string, code: string, body: string, lineAt: (index: number) => number, imported: ReadonlySet<string>): ScriptKitWarning[] {
  const out: ScriptKitWarning[] = [];
  const seen = new Set<string>();
  for (const call of code.matchAll(/(?<![.\w$])(documents|drafting|ctx)\.([A-Za-z_$][\w$]*)\s*\(/g)) {
    const [, ns, method] = call;
    if (!ns || !method) continue;
    const raw = ns === "ctx";
    if (raw ? method !== "edit" : !VIEW_SHEET_DISCIPLINE_CALLS[ns]?.has(method) || !imported.has(ns) || declaresOwn(body, ns)) continue;
    const tokens = /[()[\]{}]|\b(type|props|discipline)\s*:\s*/g;
    tokens.lastIndex = call.index + call[0].length;
    let depth = 0;
    let props = -1;
    let type = "";
    const fields: { id: string; offset: number; inProps: boolean }[] = [];
    for (let token; (token = tokens.exec(code));) {
      const field = token[1];
      if (!field) {
        if ("([{".includes(token[0])) depth++;
        else if (--depth < 0) break;
        if (depth < 2) props = -1;
        continue;
      }
      if (depth === 1 && raw && field === "props" && code[tokens.lastIndex] === "{") {
        props = 2;
        continue;
      }
      if (depth !== 1 && depth !== props) continue;
      if (field !== "discipline" && !(raw && depth === 1 && field === "type")) continue;
      // Leave computed expressions (including string concatenation) to the run.
      if (!/^["']\s*[,}]/.test(code.slice(tokens.lastIndex))) continue;
      const id = /^(["'])([^"'\\\n]*)\1/.exec(source.slice(tokens.lastIndex))?.[2];
      if (id === undefined) continue;
      if (field === "type") type = id;
      else fields.push({ id, offset: token.index, inProps: depth === props });
    }
    if (raw && !VIEW_SHEET_DISCIPLINE_COMMANDS.has(type)) continue;
    const sheet = raw ? type === "create_sheet" || type === "set_sheet_properties" : method === "sheet" || method === "setSheet";
    for (const field of fields) {
      if (field.inProps !== (raw && !sheet)) continue;
      const id = sheet ? field.id.trim() : field.id;
      if (id.startsWith("firm:") || id.includes(".")) continue;
      const problem = disciplineWriteProblem(id);
      if (!problem) continue;
      const line = lineAt(field.offset);
      if (seen.has(`${line}:${id}`)) continue;
      seen.add(`${line}:${id}`);
      const callee = raw ? `the ${type} command` : `${ns}.${method}`;
      out.push({ line, rule: "kit", message: `Line ${line} gives ${callee} the discipline "${id}": ${problem}.` });
    }
  }
  return out;
}
