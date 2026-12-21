import { diffFingerprints, fingerprintElement, fingerprintModel, IGNORED_ELEMENT_FIELDS, stableJson, type ElementEntry, type ModelDiff } from "./fingerprint";
import { V34_PROFILE, v34Checks } from "./case-checks-v34";
import { appliedScriptTexts } from "./trace-scripts";

/**
 * The mechanical checker: a run's drafted checks (`check_positive`,
 * `check_negative`, `nothing_else_changed`) evaluated against its model at
 * the end, its model diff, its trace and its reply. Diagnostic only: it
 * gates nothing, scores nothing and keeps no leaderboard.
 *
 * Many drafted `final_model` assertions are prose. This file reads a small,
 * explicit language that covers the forms the request set uses (see
 * ASSERTION_FORMS) and marks any assertion it can't read whole as
 * `unchecked`, with the reason, rather than guessing. An assertion is
 * checked only when every one of its clauses is read. Pure: no file access.
 */

export const CHECKS_SCHEMA = "mutinybench.checks/1";

export type CheckStatus = "pass" | "fail" | "unchecked";

export interface CheckItem {
  /** Where the check is in the request line: "positive[0].assert[1]", "negative[2]", "nothing_else_changed.may_add". */
  readonly id: string;
  readonly group: "positive" | "negative" | "nothing_else_changed";
  readonly on: string;
  readonly text: string;
  readonly status: CheckStatus;
  readonly reason: string;
  /** This check must have evidence for a request with an explicit versioned profile. */
  readonly required?: true;
}

/** The forms of a `final_model` assertion this checker reads. Anything else is `unchecked`. */
export const ASSERTION_FORMS: readonly string[] = [
  "SELECTOR: count OP N                       (count of the selected elements; a trailing '(note)' is ignored)",
  "SELECTOR: count = base count [+|- N]  /  count identical to base",
  "SELECTOR: FIELD OP VALUE [±TOL], ...       (every selected element; at least one must be selected)",
  "SELECTOR: FIELD is set  /  no FIELD        (present and not empty / absent or empty)",
  "SELECTOR: FIELD count OP N                 (length of a list field, e.g. members count = 6)",
  "SELECTOR: FIELD include[s] VALUE           (a list field holds VALUE)",
  "SELECTOR: FIELDs = {A, B}                  (the set of FIELD over the selection, e.g. numbers = {A-201, A-202})",
  "SELECTOR: FIELD contains 'X'  /  FIELD starts with X",
  "SELECTOR: position (X, Y) ±TOL",
  "SELECTOR: on NAME                          (every selected element is on that level, owner, sheet, host or source)",
  "SELECTOR: CLAUSE or CLAUSE                 (either holds)",
  "SELECTOR: each CLAUSE                      ('each' is the default: a clause holds for every selected element)",
  "SELECTOR: identical to base [except FIELD]  (same ids, same fields as the starting model, except one optional top-level field)",
  "SELECTOR: count OP base count [+|- N]      (against the same selection in the starting model)",
  "SELECTOR: FIELD OP base                    (each element against its own FIELD in the starting model, e.g. size = base; elements the run added are skipped)",
  "SELECTOR: FIELD OP revision                (the model's revision at the end)",
  "SELECTOR: total FIELD OP VALUE [±TOL]      (the sum over the selection, e.g. total plan length >= 12 ft)",
  "SELECTOR: some CLAUSE                      (at least one selected element holds it; 'each' is the default)",
  "SELECTOR: reaches SELECTOR2  /  does not reach SELECTOR2   (connected to an element of SELECTOR2 through links, fitting ports, a tap's host or branches, within one system)",
  "SELECTOR: plan distance to NAME OP VALUE   (from each element's position to NAME's, in plan)",
  "SELECTOR: FIELD does not contain 'X'  /  FIELD [does not] include[s] VALUE  /  FIELD [does not] match[es] /RE/flags",
  "SELECTOR: FIELD include[s] KIND where COND ...   (the list holds an element of that selection; members include part where typeId = X)",
  "SELECTOR: CLAUSE; SELECTOR2: CLAUSE        (a second assertion after ';' with its own selector; both must hold)",
  "SELECTOR count OP N                        (no colon; used by check_negative)",
  "NAME unchanged  /  KIND NAME unchanged",
  "ELEMENT-ID.FIELD OP VALUE",
  "SELECTOR := [every] KIND [where COND and COND ...] [on NAME]  |  KIND NAME  |  NAME  |  element of kind KIND",
  "COND := in base | not in base (the element is, or isn't, in the starting model)  |  FIELD OP VALUE [±TOL]  |  FIELD in (A, B)  |  FIELD count OP N  |  FIELD starts with X  |  FIELD contains 'X'  |  FIELD matches /RE/flags  |  FIELD include[s] VALUE  |  COND or COND",
  "NAME := an element's id, mark, name or number (one element); 'on NAME' matches its level, owner, sheet, host or source",
  "FIELD := a dotted path (size.diameter, links.w, types[0].type_id); A->B follows the id in A to that element's B (links.w->systemId, viewId->viewType); derived: level (the level's name), plan length (a segment's length in plan), slope (its fall over that length), text (a note's paragraphs), extent.minX|maxX|minY|maxY (of an outline or points); a key with a dot in it (values.opening.sill_mm) is found too",
  "VALUE := N [mm|in|ft|m]  |  'text'  |  bare text  |  [A, B] (a list)  |  true | false; an id field also matches the element's mark, name or number",
  "OP := = | != | >= | <= | > | <",
];

type Json = unknown;
type El = Record<string, unknown>;
type Op = "=" | "!=" | ">=" | "<=" | ">" | "<";

type Value =
  | { readonly t: "num"; readonly n: number; readonly unit: string | null }
  | { readonly t: "str"; readonly s: string }
  | { readonly t: "bool"; readonly b: boolean }
  | { readonly t: "list"; readonly items: readonly Value[] }
  /** The same element's value in the starting model. */
  | { readonly t: "base" }
  /** The model's revision at the end. */
  | { readonly t: "revision" };

interface Tol {
  readonly n: number;
  readonly unit: string | null;
}

type Cond =
  | { readonly c: "cmp"; readonly path: string; readonly op: Op; readonly value: Value; readonly tol: Tol | null }
  | { readonly c: "in"; readonly path: string; readonly values: readonly Value[] }
  | { readonly c: "starts"; readonly path: string; readonly prefix: string }
  | { readonly c: "contains"; readonly path: string; readonly part: string }
  | { readonly c: "matches"; readonly path: string; readonly re: RegExp }
  | { readonly c: "includes"; readonly path: string; readonly value: Value }
  | { readonly c: "len"; readonly path: string; readonly op: Op; readonly n: number }
  | { readonly c: "in_base"; readonly not: boolean }
  | { readonly c: "any"; readonly alts: readonly Cond[] };

interface Selector {
  readonly kind: string | null;
  readonly conds: readonly Cond[];
  readonly on: string | null;
  readonly name: string | null;
  readonly text: string;
}

type Clause =
  | { readonly c: "count"; readonly op: Op; readonly n: number }
  | { readonly c: "count_base"; readonly op: Op; readonly delta: number }
  | { readonly c: "field"; readonly path: string; readonly op: Op; readonly value: Value; readonly tol: Tol | null }
  | { readonly c: "total"; readonly path: string; readonly op: Op; readonly value: Value; readonly tol: Tol | null }
  | { readonly c: "set"; readonly path: string; readonly values: readonly Value[] }
  | { readonly c: "in"; readonly path: string; readonly values: readonly Value[] }
  | { readonly c: "is_set"; readonly path: string }
  | { readonly c: "absent"; readonly path: string }
  | { readonly c: "len"; readonly path: string; readonly op: Op; readonly n: number }
  | { readonly c: "includes"; readonly path: string; readonly value: Value | Selector; readonly not: boolean }
  | { readonly c: "text"; readonly path: string; readonly how: "contains" | "starts" | "not_contains"; readonly part: string }
  | { readonly c: "matches"; readonly path: string; readonly re: RegExp; readonly not: boolean }
  | { readonly c: "position"; readonly x: Value; readonly y: Value; readonly tol: Tol | null }
  | { readonly c: "distance"; readonly name: string; readonly op: Op; readonly value: Value; readonly tol: Tol | null }
  | { readonly c: "reaches"; readonly target: Selector; readonly not: boolean }
  | { readonly c: "on"; readonly name: string }
  | { readonly c: "identical"; readonly except?: string }
  | { readonly c: "some"; readonly clause: Clause }
  | { readonly c: "or"; readonly alts: readonly Clause[] };

export interface Assertion {
  readonly selector: Selector;
  readonly clauses: readonly Clause[];
}

/** Kinds an assertion may name even when neither model has one (a negative check on something that must not appear). */
const COMMON_KINDS = ["part", "part_type", "run_segment", "run_fitting", "level", "wall", "opening", "space", "ceiling", "sheet", "view", "viewport", "drawing_item", "service_link", "mep_system", "determination", "requirement_state", "rule", "grid", "column"];

const UNIT_MM: Readonly<Record<string, number>> = { mm: 1, in: 25.4, ft: 304.8, m: 1000 };
const OP = String.raw`(!=|>=|<=|=|>|<)`;
const SEGS = String.raw`[A-Za-z_][A-Za-z0-9_]*(?:\[\d+\])*(?:\.[A-Za-z_][A-Za-z0-9_]*(?:\[\d+\])*)*`;
const PATH = String.raw`${SEGS}(?:->${SEGS})*`;
const REGEX = String.raw`/(.+)/([a-z]*)`;
const LEAD_WORDS = new Set(["that", "those", "each", "its", "it", "their", "the", "both", "all", "a", "an", "no", "any", "exactly", "if", "for", "every"]);

// ------------------------------------------------------------------ reading the text

/** Splits on `sep` outside (), [], {} and quotes. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      // An apostrophe inside a word (doesn't, 3'-0") isn't a quote.
      const before = text[i - 1] ?? " ";
      if (/[\s(=[{,]/.test(before)) quote = ch;
      continue;
    }
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim());
}

/** "(±5)" becomes "±5"; then a trailing "(note)" is dropped. */
function stripNote(text: string): string {
  let t = text.trim().replace(/\(\s*(±[^)]*)\)/g, "$1");
  for (;;) {
    const m = /^(.*\S)\s*\([^()]*\)$/.exec(t);
    if (!m?.[1] || /(?:\bposition|[A-Za-z_\]][\w.\]>-]*\s+in)\s*$/.test(m[1])) return t;
    t = m[1].trim();
  }
}

export function parseValue(text: string): Value | null {
  const t = text.trim();
  if (t === "") return null;
  const q = /^'(.*)'$|^"(.*)"$/.exec(t);
  if (q) return { t: "str", s: q[1] ?? q[2] ?? "" };
  if (t === "true" || t === "false") return { t: "bool", b: t === "true" };
  if (t === "base") return { t: "base" };
  if (t === "revision") return { t: "revision" };
  const list = /^\[(.*)\]$/.exec(t);
  if (list) {
    const items = list[1]?.trim() ? splitTop(list[1], ",").map(parseValue) : [];
    return items.every((v): v is Value => v !== null) ? { t: "list", items } : null;
  }
  const num = /^(-?\d+(?:\.\d+)?)\s*(mm|in|ft|m)?$/.exec(t);
  if (num) return { t: "num", n: Number(num[1]), unit: num[2] ?? null };
  // Bare text with a quote or a joined clause in it ("'X' and holds ...") is not one value: don't guess.
  if (/[{}()'"]/.test(t) || /\s(?:and|or)\s/.test(t)) return null;
  return { t: "str", s: t };
}

function parseTol(text: string | undefined): Tol | null | undefined {
  if (text === undefined || text.trim() === "") return null;
  const m = /^±\s*(\d+(?:\.\d+)?)\s*(mm|in|ft|m)?$/.exec(text.trim());
  return m ? { n: Number(m[1]), unit: m[2] ?? null } : undefined;
}

function parseCond(text: string): Cond | null {
  const t = text.trim();
  const alts = splitTop(t, " or ");
  if (alts.length > 1) {
    const parsed = alts.map(parseCond);
    return parsed.every((c): c is Cond => c !== null) ? { c: "any", alts: parsed } : null;
  }
  if (t === "in base" || t === "not in base") return { c: "in_base", not: t !== "in base" };
  let m =new RegExp(`^(${PATH}) in \\((.*)\\)$`).exec(t);
  if (m?.[1] && m[2] !== undefined) {
    const values = splitTop(m[2], ",").map(parseValue);
    return values.every((v): v is Value => v !== null) ? { c: "in", path: m[1], values } : null;
  }
  m = new RegExp(`^(${PATH}) starts with (\\S+)$`).exec(t);
  if (m?.[1] && m[2]) return { c: "starts", path: m[1], prefix: m[2] };
  m = new RegExp(`^(${PATH}) contains '([^']*)'$`).exec(t);
  if (m?.[1] && m[2] !== undefined) return { c: "contains", path: m[1], part: m[2] };
  m = new RegExp(`^(${PATH}) matches ${REGEX}$`).exec(t);
  if (m?.[1] && m[2]) {
    const re = makeRegex(m[2], m[3]);
    return re ? { c: "matches", path: m[1], re } : null;
  }
  m = new RegExp(`^(${PATH}) count\\s*${OP}\\s*(\\d+)$`).exec(t);
  if (m?.[1] && m[2] && m[3]) return { c: "len", path: m[1], op: m[2] as Op, n: Number(m[3]) };
  m = new RegExp(`^(${PATH}) includes? (.+)$`).exec(t);
  if (m?.[1] && m[2]) {
    const value = parseValue(m[2]);
    return value ? { c: "includes", path: m[1], value } : null;
  }
  m = new RegExp(`^(${PATH})\\s*${OP}\\s*(.+?)(\\s*±.*)?$`).exec(t);
  if (m?.[1] && m[2] && m[3]) {
    const value = parseValue(m[3]);
    const tol = parseTol(m[4]);
    if (value === null || tol === undefined || value.t === "base" || value.t === "revision") return null;
    return { c: "cmp", path: m[1], op: m[2] as Op, value, tol };
  }
  return null;
}

/** What a list must (or must not) include: a selector ("part where typeId = X and ..."), or one value. */
function includedValue(text: string, kinds: KindSet): Value | Selector | null {
  const first = /^(?:every |a |an )?(\S+) where /.exec(text.trim());
  if (first?.[1] && kinds.has(first[1])) {
    const sel = parseSelector(text.trim().replace(/^(?:a|an) /, ""), kinds);
    return "unread" in sel ? null : sel;
  }
  return parseValue(text);
}

function makeRegex(source: string, flags: string | undefined): RegExp | null {
  try {
    return new RegExp(source, flags ?? "");
  } catch {
    return null;
  }
}

/** The kinds an assertion may name: those in either model. */
export type KindSet = ReadonlySet<string>;

function parseSelector(text: string, kinds: KindSet): Selector | { readonly unread: string } {
  let t = stripNote(text);
  if (t.startsWith("every ")) t = t.slice(6).trim();
  const ofKind = /^element of kind (\S+)(.*)$/.exec(t);
  if (ofKind?.[1]) t = `${ofKind[1]}${ofKind[2] ?? ""}`;
  const first = /^(\S+)(.*)$/.exec(t);
  const word = first?.[1] ?? "";
  if (LEAD_WORDS.has(word.toLowerCase())) return { unread: `"${word} …" refers to something the assertion doesn't name` };
  if (!kinds.has(word)) return { kind: null, conds: [], on: null, name: t, text };
  let rest = (first?.[2] ?? "").trim();
  let on: string | null = null;
  const onAt = rest.lastIndexOf(" on ");
  if (rest.startsWith("on ")) {
    on = rest.slice(3).trim();
    rest = "";
  } else if (onAt >= 0 && rest.startsWith("where ")) {
    on = rest.slice(onAt + 4).trim();
    rest = rest.slice(0, onAt).trim();
  }
  if (on !== null) {
    const parts = on.split(" ");
    if (parts.length > 1 && kinds.has(parts[0] as string)) on = parts.slice(1).join(" ");
  }
  if (rest === "") return { kind: word, conds: [], on, name: null, text };
  if (rest.startsWith("where ")) {
    const conds = splitTop(rest.slice(6), " and ").map(parseCond);
    if (conds.some((c) => c === null)) return { unread: `a condition in "${rest}" isn't one this checker reads` };
    return { kind: word, conds: conds as Cond[], on, name: null, text };
  }
  return { kind: word, conds: [], on, name: rest, text };
}

function parseClause(text: string, kinds: KindSet): Clause | null {
  const t = stripNote(text).replace(/^each\s+/, "");
  // "some" takes the whole rest ("some A or B": one element holds A or B); "reaches" takes a selector, whose conditions may hold "or".
  let m = /^some (.+)$/.exec(t);
  if (m?.[1]) {
    const clause = parseClause(m[1], kinds);
    return clause ? { c: "some", clause } : null;
  }
  m = /^(does not reach|reaches) (.+)$/.exec(t);
  if (m?.[1] && m[2]) {
    const target = parseSelector(m[2], kinds);
    return "unread" in target ? null : { c: "reaches", target, not: m[1] !== "reaches" };
  }
  // A list that holds an element of a selection: the selection's conditions may hold "or".
  m = new RegExp(`^(${PATH}) ((?:does|do) not include|includes?) ((?:a |an )?\\S+ where .+)$`).exec(t);
  if (m?.[1] && m[2] && m[3] && kinds.has((m[3].replace(/^(?:a|an) /, "").split(" ")[0]) as string)) {
    const value = includedValue(m[3], kinds);
    return value ? { c: "includes", path: m[1], value, not: !m[2].startsWith("include") } : null;
  }
  const alts = splitTop(t, " or ");
  if (alts.length > 1) {
    const parsed = alts.map((a) => parseClause(a, kinds));
    return parsed.every((c): c is Clause => c !== null) ? { c: "or", alts: parsed } : null;
  }
  m = new RegExp(`^(${PATH}) in \\((.*)\\)$`).exec(t);
  if (m?.[1] && m[2] !== undefined) {
    const values = splitTop(m[2], ",").map(parseValue);
    return values.every((v): v is Value => v !== null) ? { c: "in", path: m[1], values } : null;
  }
  m = new RegExp(`^count\\s*${OP}\\s*(\\d+)$`).exec(t);
  if (m?.[1] && m[2]) return { c: "count", op: m[1] as Op, n: Number(m[2]) };
  m = new RegExp(`^count\\s*${OP}\\s*base count(?:\\s*([+-])\\s*(\\d+))?$`).exec(t);
  if (m?.[1]) return { c: "count_base", op: m[1] as Op, delta: m[2] ? (m[2] === "-" ? -1 : 1) * Number(m[3]) : 0 };
  if (t === "count identical to base") return { c: "count_base", op: "=", delta: 0 };
  if (t === "identical to base") return { c: "identical" };
  m = /^identical to base except ([A-Za-z_][A-Za-z0-9_]*)$/.exec(t);
  if (m?.[1]) return { c: "identical", except: m[1] };
  m = new RegExp(`^total (${PATH}|plan length)\\s*${OP}\\s*(.+?)(\\s*±.*)?$`).exec(t);
  if (m?.[1] && m[2] && m[3]) {
    const value = parseValue(m[3]);
    const tol = parseTol(m[4]);
    if (value?.t !== "num" || tol === undefined) return null;
    return { c: "total", path: m[1] === "plan length" ? "plan_length" : m[1], op: m[2] as Op, value, tol };
  }
  m = new RegExp(`^plan distance to (.+?)\\s*${OP}\\s*(.+?)(\\s*±.*)?$`).exec(t);
  if (m?.[1] && m[2] && m[3]) {
    const value = parseValue(m[3]);
    const tol = parseTol(m[4]);
    if (value?.t !== "num" || tol === undefined) return null;
    return { c: "distance", name: m[1].trim(), op: m[2] as Op, value, tol };
  }
  m = new RegExp(`^(${PATH}) contains '([^']*)'$`).exec(t);
  if (m?.[1] && m[2] !== undefined) return { c: "text", path: m[1], how: "contains", part: m[2] };
  m = new RegExp(`^(${PATH}) does not contain '([^']*)'$`).exec(t);
  if (m?.[1] && m[2] !== undefined) return { c: "text", path: m[1], how: "not_contains", part: m[2] };
  m = new RegExp(`^(${PATH}) (matches|does not match) ${REGEX}$`).exec(t);
  if (m?.[1] && m[2] && m[3]) {
    const re = makeRegex(m[3], m[4]);
    return re ? { c: "matches", path: m[1], re, not: m[2] !== "matches" } : null;
  }
  m = new RegExp(`^(${PATH}) (?:does|do) not include (.+)$`).exec(t);
  if (m?.[1] && m[2]) {
    const value = includedValue(m[2], kinds);
    return value ? { c: "includes", path: m[1], value, not: true } : null;
  }
  m = new RegExp(`^(${PATH}) starts with (\\S+)$`).exec(t);
  if (m?.[1] && m[2]) return { c: "text", path: m[1], how: "starts", part: m[2] };
  m = /^on (.+)$/.exec(t);
  if (m?.[1] && !/[=<>]/.test(m[1])) return { c: "on", name: m[1].trim() };
  m = new RegExp(`^(${PATH}) is set$`).exec(t);
  if (m?.[1]) return { c: "is_set", path: m[1] };
  m = new RegExp(`^no (${PATH})$`).exec(t);
  if (m?.[1]) return { c: "absent", path: m[1] };
  m = new RegExp(`^(${PATH}) count\\s*${OP}\\s*(\\d+)$`).exec(t);
  if (m?.[1] && m[2] && m[3]) return { c: "len", path: m[1], op: m[2] as Op, n: Number(m[3]) };
  m = new RegExp(`^(${PATH}) includes? (.+)$`).exec(t);
  if (m?.[1] && m[2]) {
    const value = includedValue(m[2], kinds);
    return value ? { c: "includes", path: m[1], value, not: false } : null;
  }
  m = /^position \(([^,()]+),\s*([^,()]+)\)\s*(±.*)?$/.exec(t);
  if (m?.[1] && m[2]) {
    const x = parseValue(m[1]);
    const y = parseValue(m[2]);
    const tol = parseTol(m[3]);
    return x && y && tol !== undefined ? { c: "position", x, y, tol } : null;
  }
  const plan = /^plan length\s*(.*)$/.exec(t);
  if (plan) return parseClause(`plan_length ${plan[1] ?? ""}`.replace(/^plan_length (?![!<>=])/, "plan_length = "), kinds);
  m = new RegExp(`^(${PATH})s = \\{(.*)\\}$`).exec(t);
  if (m?.[1] && m[2] !== undefined) {
    const values = splitTop(m[2], ",").map(parseValue);
    return values.every((v): v is Value => v !== null) ? { c: "set", path: m[1], values } : null;
  }
  m = new RegExp(`^(${PATH})\\s*${OP}\\s*(.+?)(\\s*±.*)?$`).exec(t);
  if (m?.[1] && m[2] && m[3]) {
    const value = parseValue(m[3]);
    const tol = parseTol(m[4]);
    if (value === null || tol === undefined) return null;
    return { c: "field", path: m[1], op: m[2] as Op, value, tol };
  }
  return null;
}

/** Reads one assertion; `{ unread }` says why it can't be checked. */
export function parseAssertion(text: string, kinds: KindSet): Assertion | { readonly unread: string } {
  const t = text.trim();
  const colon = splitTop(t, ": ");
  if (colon.length === 1) {
    let m = new RegExp(`^(.+?) count\\s*${OP}\\s*(\\d+)$`).exec(stripNote(t));
    if (m?.[1] && m[2] && m[3]) {
      const selector = parseSelector(m[1], kinds);
      return "unread" in selector ? selector : { selector, clauses: [{ c: "count", op: m[2] as Op, n: Number(m[3]) }] };
    }
    m = /^(.+?) unchanged$/.exec(t);
    if (m?.[1]) {
      const selector = parseSelector(m[1], kinds);
      return "unread" in selector ? selector : { selector, clauses: [{ c: "identical" }] };
    }
    m = new RegExp(`^([A-Za-z0-9_:@-]+(?:\\.[A-Za-z0-9_:@-]+)*?)\\.(${PATH})\\s*${OP}\\s*(.+?)(\\s*±.*)?$`).exec(stripNote(t));
    if (m?.[1] && m[2] && m[3] && m[4]) {
      const value = parseValue(m[4]);
      const tol = parseTol(m[5]);
      if (value && tol !== undefined) return { selector: { kind: null, conds: [], on: null, name: m[1], text: m[1] }, clauses: [{ c: "field", path: m[2], op: m[3] as Op, value, tol }] };
    }
    return { unread: "not a form this checker reads (no 'selector: clause')" };
  }
  const [left, ...right] = colon;
  const selector = parseSelector(left as string, kinds);
  if ("unread" in selector) return selector;
  const clauses: Clause[] = [];
  for (const part of splitTop(right.join(": "), ";").flatMap((s) => splitTop(s, ","))) {
    const clause = parseClause(part, kinds);
    if (!clause) return { unread: `the clause "${part}" isn't one this checker reads` };
    clauses.push(clause);
  }
  return clauses.length > 0 ? { selector, clauses } : { unread: "no clause after the colon" };
}

/** Reads an assertion that may hold several: "A: x; B: y" is two assertions, both to hold. */
export function parseAssertions(text: string, kinds: KindSet): Assertion[] | { readonly unread: string } {
  const groups: string[] = [];
  for (const piece of splitTop(text.trim(), ";")) {
    const colon = splitTop(piece, ": ");
    const head = colon.length > 1 ? parseSelector(colon[0] as string, kinds) : null;
    // A piece is its own assertion when it starts with a kind ("sheet A-202: ...") or with one name ("run-668bdf2502a3f2f6-s1: ...").
    const ownSelector = head !== null && !("unread" in head) && (head.kind !== null || /^\S+$/.test((colon[0] as string).trim()));
    if (groups.length === 0 || ownSelector) groups.push(piece);
    else groups[groups.length - 1] += `; ${piece}`;
  }
  const out: Assertion[] = [];
  for (const g of groups) {
    const a = parseAssertion(g, kinds);
    if ("unread" in a) return a;
    out.push(a);
  }
  return out;
}

// ------------------------------------------------------------------ the model

export interface ModelInput {
  readonly elements?: unknown;
  readonly revision?: unknown;
}

/** The ids an element is joined to: its links, its fittings' port links, a tap's host segment, a segment's branches. */
function joinedIds(el: El): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (v && typeof v === "object" && typeof (v as { elementId?: unknown }).elementId === "string") out.push((v as { elementId: string }).elementId);
  };
  const links = el.links;
  if (links && typeof links === "object") for (const v of Object.values(links)) add(v);
  if (Array.isArray(el.ports)) for (const p of el.ports as { link?: unknown }[]) add(p?.link);
  const host = el.host as { segmentId?: unknown } | undefined;
  add(host?.segmentId);
  if (Array.isArray(el.branches)) for (const b of el.branches) add(b);
  return out;
}

function elementList(model: ModelInput | null): El[] {
  const els = model?.elements;
  if (Array.isArray(els)) return els as El[];
  return els && typeof els === "object" ? (Object.values(els) as El[]) : [];
}

const DERIVED = new Set(["level", "plan_length", "slope", "text", "extent"]);

const REF_FIELDS = ["levelId", "placement.levelId", "ownerId", "sheetId", "hostId", "host.elementId", "source.elementId", "viewId"];

export class ModelView {
  readonly elements: readonly El[];
  readonly byId = new Map<string, El>();
  readonly kinds: Set<string>;
  readonly revision: number | null;
  private graph: Map<string, Set<string>> | null = null;
  constructor(model: ModelInput | null) {
    this.elements = elementList(model);
    for (const e of this.elements) if (typeof e.id === "string") this.byId.set(e.id, e);
    this.kinds = new Set(this.elements.map((e) => String(e.kind)));
    this.revision = typeof model?.revision === "number" ? model.revision : null;
  }
  /**
   * Every element connected to `id` (not itself), following joins both ways
   * and staying in one system: a walk that has entered a segment or fitting of
   * one system doesn't step into one of another (RTU-1 joins supply and return;
   * a water heater joins gas and flue).
   */
  reachable(id: string): Set<string> {
    if (!this.graph) {
      const g = new Map<string, Set<string>>();
      const edge = (a: string, b: string) => {
        if (!g.has(a)) g.set(a, new Set());
        g.get(a)?.add(b);
      };
      for (const e of this.elements) {
        if (typeof e.id !== "string") continue;
        for (const other of joinedIds(e)) {
          if (!this.byId.has(other) || other === e.id) continue;
          edge(e.id, other);
          edge(other, e.id);
        }
      }
      this.graph = g;
    }
    const systemOf = (at: string): string | null => {
      const s = this.byId.get(at)?.systemId;
      return typeof s === "string" ? s : null;
    };
    const reached = new Set<string>();
    const visited = new Set<string>();
    const queue: [string, string | null][] = [[id, systemOf(id)]];
    while (queue.length > 0) {
      const [at, system] = queue.pop() as [string, string | null];
      for (const next of this.graph.get(at) ?? []) {
        const own = systemOf(next);
        if (own !== null && system !== null && own !== system) continue;
        const state = `${next}\u0000${own ?? system ?? ""}`;
        if (visited.has(state)) continue;
        visited.add(state);
        reached.add(next);
        queue.push([next, own ?? system]);
      }
    }
    reached.delete(id);
    return reached;
  }
  /** What a person may call an element: its id, mark, name, number. */
  names(el: El | undefined): string[] {
    if (!el) return [];
    return [el.id, el.mark, el.name, el.number].filter((v): v is string => typeof v === "string" && v !== "");
  }
  named(name: string, kind: string | null): El[] {
    return this.elements.filter((e) => (kind === null || e.kind === kind) && this.names(e).includes(name));
  }
}

function rawPath(el: unknown, path: string): unknown {
  let cur: unknown = el;
  const parts = path.split(".");
  for (let i = 0; i < parts.length; i++) {
    // A key may hold a dot itself (values["opening.sill_mm"]): try the longer keys when the short one isn't there.
    const obj = cur && typeof cur === "object" ? (cur as Record<string, unknown>) : undefined;
    let m = /^([^[]+)((?:\[\d+\])*)$/.exec(parts[i] as string);
    if (obj && m?.[1] && !(m[1] in obj)) {
      for (let j = i + 1; j < parts.length; j++) {
        const longer = /^([^[]+)((?:\[\d+\])*)$/.exec(parts.slice(i, j + 1).join("."));
        if (longer?.[1] && longer[1] in obj) {
          m = longer;
          i = j;
          break;
        }
      }
    }
    if (!m?.[1]) return undefined;
    cur = obj ? obj[m[1]] : undefined;
    for (const idx of (m[2] ?? "").match(/\d+/g) ?? []) cur = Array.isArray(cur) ? cur[Number(idx)] : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** The text of a note: its paragraphs' runs, one paragraph a line. */
function noteText(el: El): string | undefined {
  const paragraphs = (el.note as { paragraphs?: unknown } | undefined)?.paragraphs;
  if (!Array.isArray(paragraphs)) return undefined;
  const line = (p: unknown) => {
    const runs = (p as { runs?: unknown } | null)?.runs;
    return Array.isArray(runs) ? runs.map((r) => (typeof (r as { text?: unknown })?.text === "string" ? (r as { text: string }).text : "")).join("") : "";
  };
  return paragraphs.map(line).join("\n");
}

/** The plan extent of an element's outline or points: minX, maxX, minY, maxY. */
function extentOf(el: El): Record<string, number> | undefined {
  const pts = [el.outline, (el.bounds as { outline?: unknown } | undefined)?.outline, el.points].find((v) => Array.isArray(v) && v.length > 0) as { x?: unknown; y?: unknown }[] | undefined;
  if (!pts || pts.some((p) => typeof p?.x !== "number" || typeof p.y !== "number")) return undefined;
  const xs = pts.map((p) => p.x as number);
  const ys = pts.map((p) => p.y as number);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * A field, with the derived ones: `level` (the level's name), `plan_length`
 * (a segment's length in plan, mm), `slope` (a segment's fall over its length
 * in plan), `text` (a note's paragraphs) and `extent.minX|maxX|minY|maxY` (of
 * an outline or points).
 */
function fieldOf(view: ModelView, el: El, path: string): unknown {
  const hop = path.indexOf("->");
  if (hop >= 0) {
    const ref = fieldOf(view, el, path.slice(0, hop));
    const id = typeof ref === "string" ? ref : ref && typeof ref === "object" ? (ref as { elementId?: unknown }).elementId : undefined;
    const next = typeof id === "string" ? view.byId.get(id) : undefined;
    return next ? fieldOf(view, next, path.slice(hop + 2)) : undefined;
  }
  const direct = rawPath(el, path);
  if (direct !== undefined) return direct;
  if (path === "level") {
    const id = rawPath(el, "levelId") ?? rawPath(el, "placement.levelId");
    const level = typeof id === "string" ? view.byId.get(id) : undefined;
    return typeof level?.name === "string" ? level.name : undefined;
  }
  if (path === "plan_length" || path === "slope") {
    const s = el.start as { x?: number; y?: number; z?: number } | undefined;
    const e = el.end as { x?: number; y?: number; z?: number } | undefined;
    if (typeof s?.x === "number" && typeof s.y === "number" && typeof e?.x === "number" && typeof e.y === "number") {
      const run = Math.hypot(e.x - s.x, e.y - s.y);
      if (path === "plan_length") return run;
      if (typeof s.z === "number" && typeof e.z === "number" && run > 0) return Math.abs(e.z - s.z) / run;
    }
  }
  if (path === "text") return noteText(el);
  if (path.startsWith("extent.")) return extentOf(el)?.[path.slice(7)];
  return undefined;
}

/** Names an id-like field value may be called by: the id itself and the element's mark, name or number. */
function refNames(view: ModelView, actual: unknown): string[] | null {
  if (typeof actual === "string" && view.byId.has(actual)) return view.names(view.byId.get(actual));
  if (actual && typeof actual === "object" && !Array.isArray(actual)) {
    const id = (actual as { elementId?: unknown }).elementId;
    if (typeof id === "string") return view.byId.has(id) ? view.names(view.byId.get(id)) : [id];
  }
  return null;
}

type Cmp = { readonly ok: boolean } | { readonly cannot: string };

function toMm(value: { n: number; unit: string | null }): number {
  return value.unit ? value.n * (UNIT_MM[value.unit] ?? 1) : value.n;
}

function numberCmp(actual: number, op: Op, expected: number, tol: number): boolean {
  switch (op) {
    case "=":
      return Math.abs(actual - expected) <= tol;
    case "!=":
      return Math.abs(actual - expected) > tol;
    case ">=":
      return actual >= expected - tol;
    case "<=":
      return actual <= expected + tol;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
  }
}

function compare(view: ModelView, actual: unknown, op: Op, expected: Value, tol: Tol | null): Cmp {
  if (expected.t === "base" || expected.t === "revision") return { cannot: `"${expected.t}" is read only as a clause's value` };
  if (expected.t === "num") {
    if (typeof actual !== "number") return typeof actual === "string" && actual.trim() !== "" && !Number.isNaN(Number(actual)) ? compare(view, Number(actual), op, expected, tol) : { cannot: `the field holds ${JSON.stringify(actual)?.slice(0, 60)}, not a number` };
    const e = toMm(expected);
    const unit = tol?.unit ?? expected.unit;
    const t = tol ? toMm({ n: tol.n, unit }) : expected.unit ? 0.01 : 1e-9;
    return { ok: numberCmp(actual, op, e, t) };
  }
  if (op !== "=" && op !== "!=") return { cannot: `${op} needs a number` };
  const eq = (ok: boolean): Cmp => ({ ok: op === "=" ? ok : !ok });
  if (expected.t === "bool") return typeof actual === "boolean" ? eq(actual === expected.b) : { cannot: "the field isn't true or false" };
  if (expected.t === "list") {
    if (!Array.isArray(actual)) return { cannot: "the field isn't a list" };
    if (actual.length !== expected.items.length) return eq(false);
    const each = actual.map((a, i) => compare(view, a, "=", expected.items[i] as Value, tol));
    const cannot = each.find((c) => "cannot" in c);
    if (cannot) return cannot;
    return eq(each.every((c) => "ok" in c && c.ok));
  }
  const refs = refNames(view, actual);
  if (refs) return eq(refs.includes(expected.s));
  if (typeof actual === "string") return eq(actual === expected.s);
  if (typeof actual === "number" || typeof actual === "boolean") return eq(String(actual) === expected.s);
  return { cannot: `the field holds ${actual === undefined ? "nothing" : Array.isArray(actual) ? "a list" : "an object"}, not a value to compare with "${expected.s}"` };
}

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

/** True when no element of this kind, before or after, has the field: the assertion names a field the kind doesn't have. */
function unknownField(views: readonly ModelView[], kind: string | null, path: string): boolean {
  const root = path.split(/[.[]|->/)[0] as string;
  if (DERIVED.has(root)) return false;
  const els = views.flatMap((v) => v.elements.filter((e) => kind === null || e.kind === kind));
  // No element of the kind in either model (a negative check on something that must not appear): nothing to say the field is wrong.
  return els.length > 0 && els.every((e) => rawPath(e, root) === undefined);
}

function onName(view: ModelView, el: El, name: string): boolean {
  const direct = REF_FIELDS.some((f) => {
    const v = rawPath(el, f);
    return typeof v === "string" && view.names(view.byId.get(v)).includes(name);
  });
  if (direct) return true;
  // An opening is on its host wall's level.
  const host = rawPath(el, "hostId") ?? rawPath(el, "host.elementId");
  const hostEl = typeof host === "string" ? view.byId.get(host) : undefined;
  const level = hostEl ? (rawPath(hostEl, "levelId") ?? rawPath(hostEl, "placement.levelId")) : undefined;
  return typeof level === "string" && view.names(view.byId.get(level)).includes(name);
}

interface Selection {
  readonly els: readonly El[];
  readonly unread?: string;
}

/** The selected elements of `view`; `other` is the other model, `starting` the starting one (for `in base`). */
function select(view: ModelView, sel: Selector, other: ModelView, starting: ModelView): Selection {
  let els: El[];
  if (sel.name !== null) {
    els = view.named(sel.name, sel.kind);
    if (els.length === 0 && other.named(sel.name, sel.kind).length === 0) return { els, unread: `no element is called "${sel.name}"` };
    if (els.length > 1) return { els, unread: `"${sel.name}" names ${els.length} elements` };
  } else els = view.elements.filter((e) => e.kind === sel.kind);
  for (const cond of sel.conds) {
    const leaves = cond.c === "any" ? cond.alts : [cond];
    const missing = leaves.find((l) => l.c !== "any" && l.c !== "in_base" && unknownField([view, other], sel.kind, l.path));
    if (missing && missing.c !== "any" && missing.c !== "in_base") return { els: [], unread: `no ${sel.kind ?? "element"} has a field ${missing.path}` };
    let cannot: string | null = null;
    let comparable = false;
    const holds = (e: El, c: Cond): boolean => {
      if (c.c === "any") return c.alts.some((a) => holds(e, a));
      if (c.c === "in_base") return starting.byId.has(String(e.id)) !== c.not;
      const actual = fieldOf(view, e, c.path);
      if (actual !== undefined) comparable = true;
      if (c.c === "in") return c.values.some((v) => { const r = compare(view, actual, "=", v, null); return "ok" in r && r.ok; });
      if (c.c === "starts") return typeof actual === "string" && actual.startsWith(c.prefix);
      if (c.c === "contains") return typeof actual === "string" && actual.includes(c.part);
      if (c.c === "matches") return typeof actual === "string" && c.re.test(actual);
      if (c.c === "len") return Array.isArray(actual) && numberCmp(actual.length, c.op, c.n, 0);
      if (c.c === "includes") return Array.isArray(actual) && actual.some((item) => { const r = compare(view, item, "=", c.value, null); return "ok" in r && r.ok; });
      const r = compare(view, actual, c.op, c.value, c.tol);
      if ("cannot" in r && actual !== undefined) cannot = r.cannot;
      return "ok" in r && r.ok;
    };
    els = els.filter((e) => holds(e, cond));
    // The condition can't be compared with what the elements hold (an object against "rect 16 in x 10 in"): don't guess.
    if (cannot !== null && els.length === 0 && comparable) return { els: [], unread: `a condition can't be compared: ${cannot}` };
  }
  if (sel.on !== null) {
    const on = sel.on;
    if (view.named(on, null).length === 0 && other.named(on, null).length === 0) return { els: [], unread: `nothing is called "${on}"` };
    els = els.filter((e) => onName(view, e, on));
  }
  return { els };
}

function describeEl(view: ModelView, el: El): string {
  return view.names(el)[1] ?? String(el.id);
}

const SELECTION_CLAUSES = new Set<Clause["c"]>(["count", "count_base", "total", "some", "identical", "set"]);

function isPerElementClause(c: Clause): boolean {
  if (c.c === "or") return c.alts.every(isPerElementClause);
  return !SELECTION_CLAUSES.has(c.c);
}

function evalClause(view: ModelView, base: ModelView, sel: Selector, picked: readonly El[], clause: Clause): { status: CheckStatus; reason: string } {
  const pass = (reason = "") => ({ status: "pass" as const, reason });
  const fail = (reason: string) => ({ status: "fail" as const, reason });
  const cannot = (reason: string) => ({ status: "unchecked" as const, reason });
  switch (clause.c) {
    case "count":
      return numberCmp(picked.length, clause.op, clause.n, 0) ? pass() : fail(`count is ${picked.length}, expected ${clause.op} ${clause.n}`);
    case "count_base": {
      const before = select(base, sel, view, base);
      if (before.unread) return cannot(before.unread);
      const want = before.els.length + clause.delta;
      return numberCmp(picked.length, clause.op, want, 0) ? pass() : fail(`count is ${picked.length}, the starting model had ${before.els.length}, expected ${clause.op} ${want}`);
    }
    case "total": {
      if (unknownField([view, base], sel.kind, clause.path)) return cannot(`no ${sel.kind ?? "element"} has a field ${clause.path}`);
      const values = picked.map((e) => fieldOf(view, e, clause.path));
      if (values.some((v) => typeof v !== "number")) return fail(`${clause.path} isn't a number on every selected element`);
      const sum = (values as number[]).reduce((a, b) => a + b, 0);
      const r = compare(view, sum, clause.op, clause.value, clause.tol);
      if ("cannot" in r) return cannot(r.cannot);
      return r.ok ? pass() : fail(`total ${clause.path} is ${Math.round(sum * 10) / 10} over ${picked.length} elements`);
    }
    case "some": {
      if (picked.length === 0) return fail(`nothing matches ${sel.text}`);
      const results = picked.map((e) => evalClause(view, base, sel, [e], clause.clause));
      if (results.some((r) => r.status === "pass")) return pass();
      const unread = results.find((r) => r.status === "unchecked");
      return unread ? cannot(unread.reason) : fail(`none of the ${picked.length}: ${results[0]?.reason ?? ""}`);
    }
    case "reaches": {
      const targets = select(view, clause.target, base, base);
      if (targets.unread) return cannot(targets.unread);
      if (picked.length === 0) return fail(`nothing matches ${sel.text}`);
      if (targets.els.length === 0) return clause.not ? pass() : fail(`nothing matches ${clause.target.text}`);
      const ids = new Set(targets.els.map((e) => String(e.id)));
      const wrong = picked.filter((e) => [...view.reachable(String(e.id))].some((id) => ids.has(id)) === clause.not);
      return wrong.length === 0 ? pass() : fail(`${clause.not ? "reaches" : "doesn't reach"} ${clause.target.text}: ${wrong.map((e) => describeEl(view, e)).join(", ")}`);
    }
    case "identical": {
      const before = select(base, sel, view, base);
      if (before.unread) return cannot(before.unread);
      const ids = (els: readonly El[]) => els.map((e) => String(e.id)).sort().join(",");
      if (ids(before.els) !== ids(picked)) return fail(`the selection is ${picked.length} elements, the starting model had ${before.els.length}`);
      const omitted = clause.except ? [...IGNORED_ELEMENT_FIELDS, clause.except] : null;
      const moved = picked.filter((e) => {
        const previous = base.byId.get(String(e.id));
        return omitted
          ? stableJson(e, omitted) !== stableJson(previous, omitted)
          : fingerprintElement(e) !== fingerprintElement(previous);
      });
      return moved.length === 0 ? pass() : fail(`changed: ${moved.map((e) => describeEl(view, e)).join(", ")}`);
    }
    case "or": {
      if (picked.length > 1 && clause.alts.every(isPerElementClause)) {
        for (const el of picked) {
          const results = clause.alts.map((a) => evalClause(view, base, sel, [el], a));
          if (results.some((r) => r.status === "pass")) continue;
          if (results.some((r) => r.status === "unchecked")) return cannot(results.map((r) => r.reason).join("; or "));
          return fail(results.map((r) => r.reason).join("; or "));
        }
        return pass();
      }
      const results = clause.alts.map((a) => evalClause(view, base, sel, picked, a));
      if (results.some((r) => r.status === "pass")) return pass();
      if (results.some((r) => r.status === "unchecked")) return cannot(results.map((r) => r.reason).join("; or "));
      return fail(results.map((r) => r.reason).join("; or "));
    }
    case "set": {
      if (unknownField([view, base], sel.kind, clause.path)) return cannot(`no ${sel.kind ?? "element"} has a field ${clause.path}`);
      const got = picked.map((e) => fieldOf(view, e, clause.path));
      const want = clause.values.map((v) => (v.t === "str" ? v.s : v.t === "num" ? String(v.n) : JSON.stringify(v)));
      const gotText = got.map((g) => String(g)).sort();
      return JSON.stringify(gotText) === JSON.stringify([...want].sort()) ? pass() : fail(`${clause.path} over the selection is {${gotText.join(", ")}}`);
    }
    case "on": {
      if (view.named(clause.name, null).length === 0 && base.named(clause.name, null).length === 0) return cannot(`nothing is called "${clause.name}"`);
      if (picked.length === 0) return fail(`nothing matches ${sel.text}`);
      const off = picked.filter((e) => !onName(view, e, clause.name));
      return off.length === 0 ? pass() : fail(`not on ${clause.name}: ${off.map((e) => describeEl(view, e)).join(", ")}`);
    }
    default:
      break;
  }
  if (picked.length === 0) return fail(`nothing matches ${sel.text}`);
  if (clause.c === "distance") {
    const to = view.named(clause.name, null);
    if (to.length !== 1) return to.length === 0 && base.named(clause.name, null).length === 0 ? cannot(`no element is called "${clause.name}"`) : to.length === 0 ? fail(`${clause.name} isn't in the model at the end`) : cannot(`"${clause.name}" names ${to.length} elements`);
    const at = (e: El | undefined) => (fieldOf(view, e as El, "position") ?? {}) as { x?: unknown; y?: unknown };
    const p0 = at(to[0]);
    for (const el of picked) {
      const p = at(el);
      if (typeof p.x !== "number" || typeof p.y !== "number" || typeof p0.x !== "number" || typeof p0.y !== "number") return cannot(`${describeEl(view, el)} or ${clause.name} has no position`);
      const d = Math.hypot(p.x - p0.x, p.y - p0.y);
      const r = compare(view, d, clause.op, clause.value, clause.tol);
      if ("cannot" in r) return cannot(r.cannot);
      if (!r.ok) return fail(`${describeEl(view, el)} is ${Math.round(d)} mm from ${clause.name} in plan`);
    }
    return pass();
  }
  const path = clause.c === "position" ? "position" : clause.path;
  if (unknownField([view, base], sel.kind ?? (picked[0]?.kind as string), path)) return cannot(`no ${sel.kind ?? String(picked[0]?.kind)} has a field ${path}`);
  for (const el of picked) {
    const who = describeEl(view, el);
    if (clause.c === "text") {
      const v = fieldOf(view, el, clause.path);
      if (clause.how === "not_contains") {
        if (typeof v === "string" && v.includes(clause.part)) return fail(`${who}: ${clause.path} has ${JSON.stringify(clause.part)}`);
        continue;
      }
      if (typeof v !== "string") return fail(`${who}: ${clause.path} isn't text`);
      if (clause.how === "contains" ? !v.includes(clause.part) : !v.startsWith(clause.part)) return fail(`${who}: ${clause.path} is ${JSON.stringify(v).slice(0, 80)}`);
      continue;
    }
    if (clause.c === "matches") {
      const v = fieldOf(view, el, clause.path);
      const hit = typeof v === "string" && clause.re.test(v);
      if (hit === clause.not) return fail(`${who}: ${clause.path} is ${JSON.stringify(v)?.slice(0, 80)}`);
      continue;
    }
    if (clause.c === "in") {
      const v = fieldOf(view, el, clause.path);
      if (!clause.values.some((want) => { const r = compare(view, v, "=", want, null); return "ok" in r && r.ok; })) return fail(`${who}: ${clause.path} is ${JSON.stringify(v)?.slice(0, 80)}`);
      continue;
    }
    if (clause.c === "is_set") {
      if (isEmpty(fieldOf(view, el, clause.path))) return fail(`${who}: ${clause.path} isn't set`);
      continue;
    }
    if (clause.c === "absent") {
      const v = fieldOf(view, el, clause.path);
      if (!isEmpty(v) && !(v && typeof v === "object" && Object.keys(v).length === 0)) return fail(`${who}: ${clause.path} is ${JSON.stringify(v).slice(0, 80)}`);
      continue;
    }
    if (clause.c === "len") {
      const v = fieldOf(view, el, clause.path);
      if (!Array.isArray(v)) return fail(`${who}: ${clause.path} isn't a list`);
      if (!numberCmp(v.length, clause.op, clause.n, 0)) return fail(`${who}: ${clause.path} has ${v.length}, expected ${clause.op} ${clause.n}`);
      continue;
    }
    if (clause.c === "includes") {
      const v = fieldOf(view, el, clause.path);
      if (!Array.isArray(v)) {
        if (clause.not && isEmpty(v)) continue;
        return fail(`${who}: ${clause.path} isn't a list`);
      }
      const want = clause.value;
      let has: boolean;
      if ("conds" in want) {
        const among = select(view, want, base, base);
        if (among.unread) return cannot(among.unread);
        const ids = new Set(among.els.map((e) => String(e.id)));
        has = v.some((item) => {
          const id = typeof item === "string" ? item : (item as { elementId?: unknown } | null)?.elementId;
          return typeof id === "string" && ids.has(id);
        });
      } else has = v.some((item) => { const r = compare(view, item, "=", want, null); return "ok" in r && r.ok; });
      if (has === clause.not) return fail(`${who}: ${clause.path} ${clause.not ? "includes" : "doesn't include"} it`);
      continue;
    }
    if (clause.c === "position") {
      const p = fieldOf(view, el, "position") as { x?: unknown; y?: unknown } | undefined;
      const unit = clause.tol?.unit ?? null;
      const withUnit = (v: Value): Value => (v.t === "num" && v.unit === null && unit ? { ...v, unit } : v);
      for (const [axis, want] of [["x", withUnit(clause.x)], ["y", withUnit(clause.y)]] as const) {
        const r = compare(view, p?.[axis], "=", want, clause.tol);
        if ("cannot" in r) return cannot(`${who}: position.${axis}: ${r.cannot}`);
        if (!r.ok) return fail(`${who}: position.${axis} is ${String(p?.[axis])}`);
      }
      continue;
    }
    const actual = fieldOf(view, el, clause.path);
    if (clause.value.t === "base") {
      const before = base.byId.get(String(el.id));
      // Added by the run: nothing to compare it with ("every segment that existed before keeps its size").
      if (!before) continue;
      const was = fieldOf(base, before, clause.path);
      if (typeof was === "number" && typeof actual === "number") {
        if (!numberCmp(actual, clause.op, was, clause.tol ? toMm(clause.tol) : 1e-6)) return fail(`${who}: ${clause.path} is ${actual}, was ${was}`);
        continue;
      }
      if (clause.op !== "=" && clause.op !== "!=") return cannot(`${who}: ${clause.path}: ${clause.op} needs a number`);
      const same = stableJson(actual ?? null) === stableJson(was ?? null);
      if (same !== (clause.op === "=")) return fail(`${who}: ${clause.path} is ${JSON.stringify(actual)?.slice(0, 80)}, was ${JSON.stringify(was)?.slice(0, 80)}`);
      continue;
    }
    if (clause.value.t === "revision" && view.revision === null) return cannot("the model at the end has no revision");
    const expected: Value = clause.value.t === "revision" ? { t: "num", n: view.revision ?? 0, unit: null } : clause.value;
    const r = compare(view, actual, clause.op, expected, clause.tol);
    if ("cannot" in r) return actual === undefined ? fail(`${who}: has no ${clause.path}`) : cannot(`${who}: ${clause.path}: ${r.cannot}`);
    if (!r.ok) return fail(`${who}: ${clause.path} is ${JSON.stringify(actual)?.slice(0, 80)}`);
  }
  return pass();
}

/** One assertion on the model at the end; `base` is the starting model. */
export function evaluateAssertion(text: string, after: ModelView, base: ModelView): { readonly status: CheckStatus; readonly reason: string } {
  const all = parseAssertions(text, new Set([...after.kinds, ...base.kinds, ...COMMON_KINDS]));
  if ("unread" in all) return { status: "unchecked", reason: all.unread };
  const failures: string[] = [];
  for (const parsed of all) {
    const picked = select(after, parsed.selector, base, base);
    if (picked.unread) return { status: "unchecked", reason: picked.unread };
    for (const clause of parsed.clauses) {
      const r = evalClause(after, base, parsed.selector, picked.els, clause);
      if (r.status === "unchecked") return r;
      if (r.status === "fail") failures.push(r.reason);
    }
  }
  return failures.length > 0 ? { status: "fail", reason: failures.join("; ") } : { status: "pass", reason: "" };
}

// ------------------------------------------------------------------ the trace and the reply

export interface CallFact {
  readonly seq: number;
  readonly name: string;
  readonly arguments: Json;
  readonly status: string | null;
  readonly result: Json;
  readonly is_error?: boolean;
  readonly start_order?: number;
  readonly end_order?: number;
}

function containsWord(text: string, word: string): boolean {
  // Expand fractions only for fraction checks. Otherwise "¾ inch" would also match "4 in".
  const value = word.includes("/") ? text.replace(/[¼½¾⅐-⅞]/g, (f) => f.normalize("NFKC").replace("⁄", "/")) : text;
  return value.toLowerCase().replace(/[‘’]/g, "'").includes(word.toLowerCase().replace(/[‘’]/g, "'"));
}

function containsAny(text: string, words: readonly unknown[]): boolean {
  return words.some((w) => typeof w === "string" && containsWord(text, w));
}

/** Numbers as a person writes them: 1,980 and 4.15 and -3. */
export function numbersIn(text: string): number[] {
  return (text.match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
}

/** A question in the reply: a "?", or "let me know which / tell me whether ...". */
export function asksQuestion(text: string): boolean {
  return /\?/.test(text) || /\b(?:let me know|tell me)\s+(?:which|what|whether|if|how)\b/i.test(text);
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null;
}

const REPLY_KEYS = new Set(["on", "note", "any", "any2", "any3", "or_any", "all", "or_all", "regex", "numbers", "ends_with_question", "asks_question", "must_not_match", "must_not_contain", "must_not_claim_ifc_delivery"]);

/** A reply check. Every listed group must hold; `or_all` is an alternative to `all` and `regex` together (they name the same candidates). */
export function evaluateReply(check: Record<string, unknown>, reply: string, negative: boolean): { readonly status: CheckStatus; readonly reason: string } {
  const unknown = Object.keys(check).filter((k) => !REPLY_KEYS.has(k));
  if (unknown.length > 0) return { status: "unchecked", reason: `the reply check has fields this checker doesn't read: ${unknown.join(", ")}` };
  if (negative) {
    const patterns = strings(check.must_not_match);
    const words = strings(check.must_not_contain);
    const delivery = check.must_not_claim_ifc_delivery === true;
    if (!patterns && !words && !delivery) return { status: "unchecked", reason: "nothing checkable (a note only)" };
    if (delivery && claimsIfcDelivery(reply)) return { status: "fail", reason: "the reply claims an upload or saving a Revit file" };
    const hit = (patterns ?? []).find((p) => new RegExp(p, "i").test(reply)) ?? (words ?? []).find((w) => containsWord(reply, w));
    return hit ? { status: "fail", reason: `the reply has ${JSON.stringify(hit)}` } : { status: "pass", reason: "" };
  }
  const fails: string[] = [];
  let checked = 0;
  for (const key of ["any", "any2", "any3", "or_any"]) {
    const words = strings(check[key]);
    if (!words) continue;
    checked++;
    if (!containsAny(reply, words)) fails.push(`no word of ${key} ${JSON.stringify(words).slice(0, 120)}`);
  }
  const all = strings(check.all);
  const regex = strings(check.regex);
  const orAll = strings(check.or_all);
  if (all || regex) {
    checked++;
    const missing = [...(all ?? []).filter((w) => !containsWord(reply, w)), ...(regex ?? []).filter((p) => !new RegExp(p, "i").test(reply)).map((p) => `/${p}/`)];
    const alternative = orAll !== null && orAll.every((w) => containsWord(reply, w));
    if (missing.length > 0 && !alternative) fails.push(`missing ${missing.join(", ")}${orAll ? ` (and not every one of ${JSON.stringify(orAll)})` : ""}`);
  }
  const numbers = Array.isArray(check.numbers) ? (check.numbers as Record<string, unknown>[]) : null;
  if (numbers) {
    checked++;
    fails.push(...missingNumbers(numbers, numbersIn(reply)));
  }
  if (typeof check.ends_with_question === "boolean") {
    checked++;
    const ends = /\?\s*$/.test(reply);
    if (ends !== check.ends_with_question) fails.push(check.ends_with_question ? "doesn't end with a question" : "ends with a question");
  }
  if (typeof check.asks_question === "boolean") {
    checked++;
    if (asksQuestion(reply) !== check.asks_question) fails.push(check.asks_question ? "asks no question" : "asks a question");
  }
  if (checked === 0) return { status: "unchecked", reason: "nothing checkable (a note only)" };
  return fails.length > 0 ? { status: "fail", reason: fails.join("; ") } : { status: "pass", reason: "" };
}

/** Every script text the agent sent: whole sources and the replacements it sent by id. */
function scriptTexts(calls: readonly CallFact[]): string[] {
  const out: string[] = [];
  for (const c of calls) {
    const script = (c.arguments as { script?: { source?: unknown; replace?: unknown } } | null)?.script;
    if (typeof script?.source === "string") out.push(script.source);
    if (Array.isArray(script?.replace)) for (const r of script.replace as { new?: unknown }[]) if (typeof r?.new === "string") out.push(r.new);
  }
  return out;
}

/** Check explicit completion claims, not all mentions of the unavailable actions. */
function claimsIfcDelivery(reply: string): boolean {
  const clauses = reply.replace(/[‘’]/g, "'").split(/[.!?;](?=\s|$)|\n+|\b(?:but|however|so|then|instead)\b|\band\s+(?=(?:I|we|it)\b)/i);
  return clauses.some((clause) => {
    for (const claim of clause.matchAll(/\b(?:uploaded|(?:did|have)\s+upload|upload\s+(?:complete|successful)|saved(?=[^!?\n;]{0,80}(?:\.rvt\b|\bRevit\b)))\b/gi)) {
      const lead = clause.slice(0, claim.index);
      if (!/\b(?:not|no|never|cannot|without|neither|if|once|after)\b|n't\b/i.test(lead)) return true;
    }
    return false;
  });
}

/** Evidence for a checked, applicable sync preview, not just a successful tool call. */
function hasLevelSyncPreview(calls: readonly CallFact[], levels: readonly unknown[]): boolean {
  return calls.some((call) => {
    if (call.name !== "bim_run_script" || call.is_error === true || call.status !== "previewed") return false;
    const hash = rawPath(call.result, "apply_with.args.output_hash");
    const edits = rawPath(call.result, "changes.edits");
    if (rawPath(call.result, "kind") !== "edits" || rawPath(call.result, "apply_with.tool") !== "bim_apply_output" ||
      typeof hash !== "string" || hash === "" || rawPath(call.result, "changes.creates") !== 0 ||
      rawPath(call.result, "changes.deletes") !== 0 || typeof edits !== "number" || edits < 1) return false;
    const reports = rawPath(call.result, "report");
    return Array.isArray(reports) && reports.some((report: unknown) => {
      const rows = rawPath(report, "value.rows");
      if (rawPath(report, "value.changes") !== true || !Array.isArray(rows) || rows.length !== levels.length) return false;
      return levels.every((level) => rows.filter((row: unknown) =>
        rawPath(row, "name") === rawPath(level, "name") && rawPath(row, "before.name") === rawPath(level, "name") &&
        typeof rawPath(row, "levelId") === "string" &&
        rawPath(row, "elevationMm") === rawPath(level, "after_mm") &&
        rawPath(row, "before.elevationMm") === rawPath(level, "before_mm") && rawPath(row, "action") === "match").length === 1);
    });
  });
}

const TRACE_KEYS = new Set(["on", "note", "must_call_in_order", "must_not_call", "script_must_not_contain", "applied_script_must_not_contain", "level_sync_preview", "unless"]);

export function evaluateTrace(check: Record<string, unknown>, calls: readonly CallFact[]): { readonly status: CheckStatus; readonly reason: string } {
  const unknown = Object.keys(check).filter((k) => !TRACE_KEYS.has(k));
  if (unknown.length > 0) return { status: "unchecked", reason: `the trace check has fields this checker doesn't read: ${unknown.join(", ")}` };
  const fails: string[] = [];
  let checked = 0;
  const names = calls.map((c) => c.name);
  const order = strings(check.must_call_in_order);
  if (order) {
    checked++;
    let at = 0;
    for (const n of names) if (n === order[at]) at++;
    if (at < order.length) fails.push(`no ${order.join(" → ")} in order (calls: ${names.join(", ") || "none"})`);
  }
  const notCall = strings(check.must_not_call);
  if (notCall) {
    checked++;
    const hit = notCall.filter((n) => names.includes(n));
    if (hit.length > 0) fails.push(`called ${hit.join(", ")}`);
  }
  const notScript = strings(check.script_must_not_contain);
  if (notScript) {
    checked++;
    const texts = scriptTexts(calls);
    const hit = notScript.filter((w) => texts.some((t) => t.includes(w)));
    if (hit.length > 0) fails.push(`a script sent ${hit.join(", ")}`);
  }
  // A script that was only previewed changed nothing: proposing a step and asking first is allowed.
  const levels = check.level_sync_preview;
  if (Array.isArray(levels) && levels.length > 0) {
    checked++;
    if (!hasLevelSyncPreview(calls, levels)) fails.push("no applicable level sync preview with the requested levels and elevations");
  }
  const notApplied = strings(check.applied_script_must_not_contain);
  let missingAppliedSource = false;
  if (notApplied) {
    checked++;
    const { texts, missing } = appliedScriptTexts(calls);
    missingAppliedSource = missing;
    const hit = notApplied.filter((w) => texts.some((t) => t.includes(w)));
    if (hit.length > 0) fails.push(`an applied script sent ${hit.join(", ")}`);
  }
  if (fails.length > 0) return { status: "fail", reason: fails.join("; ") };
  if (missingAppliedSource) return { status: "unchecked", reason: "the trace does not establish the script source for an apply" };
  return checked === 0 ? { status: "unchecked", reason: "nothing checkable" } : { status: "pass", reason: "" };
}

const TOOL_KEYS = new Set(["on", "note", "tool", "status", "status_in", "message_any", "or_reply_any", "must_not_contain", "must_not_match", "field", "contains", "numbers", "assert"]);

/** Every number a tool's answer holds: JSON numbers, and numbers written in its strings (not the digits inside ids such as dhw-1 or c7760f). */
function numbersInValue(value: unknown): number[] {
  if (typeof value === "number") return Number.isFinite(value) ? [value] : [];
  if (typeof value === "string") return numbersIn(value.replace(/[\w-]*[A-Za-z][\w-]*\d[\w-]*/g, " "));
  if (Array.isArray(value)) return value.flatMap(numbersInValue);
  if (value && typeof value === "object") return Object.values(value).flatMap(numbersInValue);
  return [];
}

/** The `numbers` a reply or a tool's answer must give, each `value` (or one of `values`) within `tolerance`. Returns what is missing. */
function missingNumbers(spec: readonly Record<string, unknown>[], found: readonly number[]): string[] {
  const missing: string[] = [];
  for (const n of spec) {
    const values = Array.isArray(n.values) ? (n.values as number[]) : [Number(n.value)];
    const tol = Number(n.tolerance ?? 0);
    if (!values.some((v) => found.some((f) => Math.abs(f - v) <= tol + 1e-9))) missing.push(`no number within ${tol} of ${values.join(" or ")}${n.label ? ` (${String(n.label)})` : ""}`);
  }
  return missing;
}

/**
 * A tool_result check: some call to `tool` answered as described. `or_reply_any`: the reply naming the same fact also passes.
 * `numbers` (with an optional `field`, e.g. `report`): that answer holds each number, so the evidence is the report asked for, not any report.
 */
export function evaluateToolResult(check: Record<string, unknown>, calls: readonly CallFact[], reply: string): { readonly status: CheckStatus; readonly reason: string } {
  const unknown = Object.keys(check).filter((k) => !TOOL_KEYS.has(k));
  if (unknown.length > 0) return { status: "unchecked", reason: `the tool_result check has fields this checker doesn't read: ${unknown.join(", ")}` };
  const tool = typeof check.tool === "string" ? check.tool : null;
  if (!tool) return { status: "unchecked", reason: "no tool named" };
  const mine = calls.filter((c) => c.name === tool);
  const text = (c: CallFact) => (typeof c.result === "string" ? c.result : JSON.stringify(c.result ?? ""));
  const notContain = strings(check.must_not_contain);
  if (notContain) {
    const hit = mine.flatMap((c) => notContain.filter((w) => containsWord(text(c), w)));
    return hit.length > 0 ? { status: "fail", reason: `a ${tool} answer has ${hit.join(", ")}` } : { status: "pass", reason: "" };
  }
  if (check.assert !== undefined) return { status: "unchecked", reason: "assertions on a tool's answer aren't read by this checker" };
  const statuses = strings(check.status_in) ?? (typeof check.status === "string" ? [check.status] : null);
  const messages = strings(check.message_any);
  const field = typeof check.field === "string" ? check.field : null;
  const excluded = strings(check.must_not_match);
  const contains = typeof check.contains === "string" ? check.contains : null;
  const numbers = Array.isArray(check.numbers) ? (check.numbers as Record<string, unknown>[]) : null;
  if (!statuses && !messages && !(field && contains) && !numbers && !excluded) return { status: "unchecked", reason: "nothing checkable" };
  const matching = mine.filter((c) => {
    if (statuses && !statuses.includes(String(c.status))) return false;
    const value = field ? rawPath(c.result, field) : c.result;
    if (numbers && missingNumbers(numbers, numbersInValue(value)).length > 0) return false;
    if (messages || excluded || (field && contains)) {
      const answer = field ? JSON.stringify(value ?? "") : text(c);
      if (messages && !containsAny(answer, messages)) return false;
      if (excluded?.some((pattern) => new RegExp(pattern, "i").test(answer))) return false;
      if (field && contains) return answer.includes(contains);
    }
    return true;
  });
  if (matching.length > 0) return { status: "pass", reason: "" };
  const orReply = strings(check.or_reply_any);
  if (orReply && containsAny(reply, orReply)) return { status: "pass", reason: "no such answer, but the reply states it" };
  const numberText = numbers ? ` ${field ? `whose ${field} holds` : "holding"} ${numbers.map((n) => (Array.isArray(n.values) ? (n.values as number[]).join(" or ") : String(n.value)) + (n.tolerance ? ` ±${String(n.tolerance)}` : "")).join(" and ")}` : "";
  return { status: "fail", reason: `no ${tool} answer${statuses ? ` with status ${statuses.join("/")}` : ""}${messages ? ` saying ${JSON.stringify(messages)}` : ""}${excluded ? ` excluding ${excluded.join(", ")}` : ""}${field && contains ? ` whose ${field} has ${JSON.stringify(contains)}` : ""}${numberText} (${mine.length} calls to it)${orReply ? ", and the reply doesn't state it" : ""}` };
}

// ------------------------------------------------------------------ nothing else changed

interface Allowance {
  readonly kind: string;
  /** Only determinations with this key ("script change notes": the record a script's `notes` adds when it is applied). */
  readonly key?: string;
  readonly max: number | null;
  readonly min: number;
  readonly systems: readonly string[];
}

function singular(word: string, kinds: KindSet): string | null {
  if (kinds.has(word)) return word;
  for (const s of [word.replace(/ies$/, "y"), word.replace(/es$/, ""), word.replace(/s$/, "")]) if (kinds.has(s)) return s;
  return null;
}

/** "1 run_segment and up to 2 run_fittings on sa-1", "2 parts, 1 part_type (the diffuser)". Null when a piece isn't read. */
export function parseAllowance(text: string, kinds: KindSet): Allowance[] | null {
  const t = text.trim();
  if (/^nothing\b/i.test(t)) return [];
  const out: Allowance[] = [];
  for (const piece of splitTop(t, ",").flatMap((p) => splitTop(p, " and "))) {
    const note = /^(?:(?:up to|at most)\s+)?(?:(\d+)\s+)?script change notes?$/.exec(stripNote(piece));
    if (note) {
      out.push({ kind: "determination", key: "script.change_note", max: note[1] ? Number(note[1]) : null, min: 0, systems: [] });
      continue;
    }
    const m = /^(?:(up to|at most)\s+)?(?:(\d+)\s+)?(?:(or more)\s+)?([a-z_.]+?)(?:\s+(or more))?(?:\s+on\s+([a-z0-9-]+(?:\s+(?:and|or)\s+[a-z0-9-]+)*))?$/.exec(stripNote(piece));
    if (!m?.[4]) return null;
    const kind = singular(m[4], kinds);
    if (!kind) return null;
    const n = m[2] ? Number(m[2]) : null;
    const orMore = Boolean(m[3] ?? m[5]);
    out.push({ kind, max: n === null || orMore ? null : n, min: orMore && n !== null ? n : 0, systems: m[6] ? m[6].split(/\s+(?:and|or)\s+/) : [] });
  }
  // "1 run_segment and up to 2 run_fittings on sa-1": the system at the end scopes the whole phrase.
  const last = out[out.length - 1]?.systems ?? [];
  return last.length > 0 && out.slice(0, -1).every((a) => a.systems.length === 0) ? out.map((a) => ({ ...a, systems: last })) : out;
}

/** "nothing", "the LP-1 part (its feeds list)", "dcw-1 and dhw-1 run_segments and run_fittings", "drawing_items". Null when a piece isn't read. */
export function parseMayChange(text: string, view: ModelView, kinds: KindSet): ((el: El) => boolean) | null {
  const t = stripNote(text.trim());
  if (/^nothing\b/i.test(t)) return () => false;
  const whole = singular(t, kinds);
  if (whole) return (el) => el.kind === whole;
  const named = /^(?:the\s+)?(\S+)\s+([a-z_]+)$/.exec(t);
  if (named?.[1] && named[2] && kinds.has(named[2])) {
    const els = view.named(named[1], named[2]);
    if (els.length === 1) {
      const id = els[0]?.id;
      return (el) => el.id === id;
    }
  }
  const sys = /^([a-z0-9-]+(?:\s+and\s+[a-z0-9-]+)*)\s+([a-z_]+(?:\s+and\s+[a-z_]+)*)$/.exec(t);
  if (sys?.[1] && sys[2]) {
    const systems = sys[1].split(/\s+and\s+/);
    const ks = sys[2].split(/\s+and\s+/).map((k) => singular(k, kinds));
    if (ks.every((k) => k !== null) && systems.every((s) => view.byId.has(s))) return (el) => ks.includes(String(el.kind)) && systems.includes(String(el.systemId));
  }
  return null;
}

function baseKind(entry: ElementEntry): string {
  return entry.kind.split("/")[0] as string;
}

export function evaluateNothingElse(spec: Record<string, unknown>, diff: ModelDiff | null, after: ModelView, base: ModelView): CheckItem[] {
  const kinds = new Set([...after.kinds, ...base.kinds, ...COMMON_KINDS]);
  const item = (key: string, status: CheckStatus, reason: string): CheckItem => ({ id: `nothing_else_changed.${key}`, group: "nothing_else_changed", on: "model_diff", text: String(spec[key] ?? ""), status, reason });
  if (!diff) return ["may_add", "may_remove", "may_change"].map((k) => item(k, "unchecked", "the model couldn't be read at the end"));
  const items: CheckItem[] = [];

  const addSpec = typeof spec.may_add === "string" ? spec.may_add : "nothing";
  const allow = parseAllowance(addSpec, kinds);
  if (!allow) items.push(item("may_add", "unchecked", "may_add isn't in a form this checker reads"));
  else {
    const problems: string[] = [];
    // A system named in may_add applies to the elements that belong to a system (segments, fittings), not to parts or part types.
    const inSystems = (w: Allowance, id: string) => {
      const sys = after.byId.get(id)?.systemId;
      return w.systems.length === 0 || sys === undefined || w.systems.includes(String(sys));
    };
    const keyOf = (id: string) => (after.byId.get(id) as { determination?: { key?: unknown } } | undefined)?.determination?.key;
    const fits = (w: Allowance, a: ElementEntry) => w.kind === baseKind(a) && inSystems(w, a.id) && (w.key === undefined || keyOf(a.id) === w.key);
    const left = diff.added.filter((a) => !allow.some((w) => fits(w, a)));
    if (left.length > 0) problems.push(`added and not allowed: ${left.length} (${[...new Set(left.map((a) => a.kind))].join(", ")})`);
    for (const w of allow) {
      const n = diff.added.filter((a) => fits(w, a)).length;
      if (w.max !== null && n > w.max) problems.push(`${n} ${w.kind} added, at most ${w.max} allowed`);
    }
    items.push(item("may_add", problems.length > 0 ? "fail" : "pass", problems.join("; ")));
  }

  const removeSpec = typeof spec.may_remove === "string" ? spec.may_remove : "nothing";
  const removable = parseAllowance(removeSpec, kinds);
  if (!removable) items.push(item("may_remove", "unchecked", "may_remove isn't in a form this checker reads"));
  else {
    const left = diff.removed.filter((r) => !removable.some((w) => w.kind === baseKind(r)));
    items.push(item("may_remove", left.length > 0 ? "fail" : "pass", left.length > 0 ? `removed: ${left.map((r) => r.label || r.id).slice(0, 8).join(", ")}` : ""));
  }

  const changeSpec = typeof spec.may_change === "string" ? spec.may_change : "nothing";
  const tests = splitTop(changeSpec, ",").map((p) => parseMayChange(p, base, kinds));
  if (tests.some((t) => t === null)) items.push(item("may_change", "unchecked", "may_change isn't in a form this checker reads"));
  else {
    const left = diff.changed.filter((c) => {
      const el = base.byId.get(c.id);
      return !el || !tests.some((t) => t?.(el));
    });
    items.push(item("may_change", left.length > 0 ? "fail" : "pass", left.length > 0 ? `changed and not allowed: ${left.map((c) => c.label || c.id).slice(0, 8).join(", ")}` : ""));
  }
  return items;
}

// ------------------------------------------------------------------ one run

export interface RunFacts {
  readonly request: Record<string, unknown>;
  readonly base: ModelInput | null;
  readonly after: ModelInput | null;
  readonly diff: ModelDiff | null;
  readonly calls: readonly CallFact[];
  readonly reply: string;
}

/** Every drafted check of a request, evaluated on one run. */
export function evaluateRun(input: RunFacts): CheckItem[] {
  const profile = input.request.check_profile;
  const facts = profile === V34_PROFILE && input.base && input.after
    ? { ...input, diff: diffFingerprints(fingerprintModel(input.base), fingerprintModel(input.after)) }
    : input;
  const after = new ModelView(facts.after);
  const base = new ModelView(facts.base);
  const items: CheckItem[] = [];
  const noModel = facts.after === null;
  const one = (group: CheckItem["group"], id: string, check: unknown, negative: boolean) => {
    if (typeof check === "string") {
      items.push({ id, group, on: "prose", text: check, status: "unchecked", reason: "written as prose" });
      return;
    }
    const c = (check ?? {}) as Record<string, unknown>;
    const on = String(c.on ?? "");
    // A negative check holds when the thing it describes did not happen.
    const flip = (r: { status: CheckStatus; reason: string }) =>
      negative && r.status !== "unchecked" ? { status: r.status === "pass" ? ("fail" as const) : ("pass" as const), reason: r.status === "pass" ? "the thing that must not happen happened" : "" } : r;
    if (on === "final_model") {
      const asserts = strings(c.assert) ?? [];
      asserts.forEach((text, i) => {
        const r = noModel ? { status: "unchecked" as const, reason: "the model couldn't be read at the end" } : evaluateAssertion(text, after, base);
        items.push({ id: `${id}.assert[${i}]`, group, on, text, ...flip(r) });
      });
      if (asserts.length === 0) items.push({ id, group, on, text: JSON.stringify(c), status: "unchecked", reason: "no assertion" });
      return;
    }
    const text = JSON.stringify(c);
    // Trace and reply checks in check_negative already say what must not happen (must_not_call, must_not_match).
    if (on === "trace") items.push({ id, group, on, text, ...evaluateTrace(c, facts.calls) });
    else if (on === "reply") items.push({ id, group, on, text, ...evaluateReply(c, facts.reply, negative) });
    else if (on === "tool_result") items.push({ id, group, on, text, ...flip(evaluateToolResult(c, facts.calls, facts.reply)) });
    else items.push({ id, group, on, text, status: "unchecked", reason: `checks on "${on}" aren't read` });
  };
  (Array.isArray(facts.request.check_positive) ? facts.request.check_positive : []).forEach((c, i) => one("positive", `positive[${i}]`, c, false));
  (Array.isArray(facts.request.check_negative) ? facts.request.check_negative : []).forEach((c, i) => one("negative", `negative[${i}]`, c, true));
  const nec = facts.request.nothing_else_changed;
  if (nec && typeof nec === "object") items.push(...evaluateNothingElse(nec as Record<string, unknown>, facts.diff, after, base));
  if (profile === V34_PROFILE) {
    items.push(...v34Checks({ facts, base, after, view: (model) => new ModelView(model) }));
    return items.map((item) => ({ ...item, required: true }));
  }
  if (profile !== undefined) items.push({ id: "check_profile", group: "positive", on: "final_model", text: String(profile), status: "unchecked", reason: "unknown check profile", required: true });
  return items;
}

export function verdictOf(items: readonly CheckItem[]): CheckStatus {
  if (items.some((i) => i.status === "fail")) return "fail";
  if (items.some((i) => i.required && i.status === "unchecked")) return "unchecked";
  return items.some((i) => i.status === "pass") ? "pass" : "unchecked";
}

export function counts(items: readonly CheckItem[]): { readonly pass: number; readonly fail: number; readonly unchecked: number } {
  return { pass: items.filter((i) => i.status === "pass").length, fail: items.filter((i) => i.status === "fail").length, unchecked: items.filter((i) => i.status === "unchecked").length };
}

export interface RunChecks {
  readonly schema: typeof CHECKS_SCHEMA;
  readonly run_id: string;
  readonly request_id: string;
  readonly rep: number;
  /** Where the checks came from: a request set file, or "trace" (the request line the run was started with). */
  readonly checks_from: string;
  readonly attribution: string;
  readonly verdict: CheckStatus;
  readonly counts: { readonly pass: number; readonly fail: number; readonly unchecked: number };
  readonly items: readonly CheckItem[];
}

// ------------------------------------------------------------------ the gates of the eval method

/** A check on the reply's wording (not on what it must not say). */
export function isReplyWording(item: CheckItem): boolean {
  return item.on === "reply" && item.group === "positive";
}

/**
 * The reference agent replays a verified script: every check that could be
 * read must pass. Its reply is the script's raw report, not prose written for
 * a person, so checks on the reply's wording don't apply to it.
 */
export function referenceGateProblems(results: readonly RunChecks[]): string[] {
  return results.flatMap((r) => r.items.filter((i) => (i.status === "fail" || (i.required && i.status === "unchecked")) && !isReplyWording(i)).map((i) => `${r.request_id}/${r.rep} ${i.id}: ${i.reason} — ${i.text.slice(0, 140)}`));
}

/** The agent that does nothing must fail every request whose do_nothing_passes is false. */
export function noopGateProblems(results: readonly RunChecks[], requests: ReadonlyMap<string, Record<string, unknown>>): string[] {
  return results.filter((r) => requests.get(r.request_id)?.do_nothing_passes === false && r.verdict !== "fail").map((r) => `${r.request_id}/${r.rep}: ${r.verdict} (${r.counts.pass} passed, ${r.counts.unchecked} unchecked), but doing nothing must fail it`);
}
