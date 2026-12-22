// SPDX-License-Identifier: Apache-2.0
import { formulaEngine, type CellValue, type CompiledFormula, type FieldSignature, type FormulaSchema, type FormulaType, type LookupTableSignature } from "@permitzip/bim-formula";
import { findUnit, kindsOfUnit, toSI, type Kind, type Quantity } from "@permitzip/bim-units";
import type { ResolvedProvisionSet } from "./amend";
import type { Provision, ProvisionDerived, ProvisionFact, ProvisionRelation, ProvisionTable, ProvisionVocabulary } from "./types";

/**
 * Checks a provision set and readies its formulas. Every problem comes back in
 * words with the line it is on; a set with any problem is never evaluated.
 */

const TEXT: FormulaType = { type: "text" };
const YES_NO: FormulaType = { type: "boolean" };
const NUMBER: FormulaType = { type: "quantity", kind: "dimensionless", unit: "1" };

/** The types a unit can be read as, the most usual first. */
function typesOfUnit(text: string | undefined): readonly FormulaType[] {
  if (text === undefined) return [NUMBER];
  const unit = findUnit(text);
  return unit ? kindsOfUnit(unit).map((kind) => ({ type: "quantity", kind, unit })) : [];
}
export const cellOf = (v: number | string | boolean | null | undefined, type: FormulaType): CellValue =>
  v === null || v === undefined ? null : type.type === "quantity" ? (typeof v === "number" && Number.isFinite(v) ? (toSI(v, type.unit) as Quantity<Kind>) : null) : typeof v === (type.type === "text" ? "string" : "boolean") ? (v as string | boolean) : null;

/** Where a value may be read: about one item, over the whole check, or both (project facts and parameters). */
type Level = "item" | "overall" | "both";

export interface Compiled {
  readonly formula: CompiledFormula;
  /** What it reads directly. */
  readonly reads: readonly string[];
}

/** A table cell found by row and column, in canonical units. */
export interface CellReader {
  readonly row: Compiled;
  readonly across: Compiled | null;
  readonly find: (row: CellValue, across: CellValue) => CellValue | "none" | undefined;
  readonly table: ProvisionTable;
}

export type DerivedPlan =
  | { readonly how: "value"; readonly value: Compiled }
  | { readonly how: "cell"; readonly cell: CellReader }
  | { readonly how: "any"; readonly relation: ProvisionRelation; readonly when: Compiled; readonly fields: ReadonlyMap<string, { readonly field: string; readonly fact: ProvisionFact; readonly type: FormulaType }> }
  | { readonly how: "sum"; readonly of: Compiled; readonly when: Compiled | null };

export interface DerivedEntry {
  readonly def: ProvisionDerived;
  readonly type: FormulaType;
  readonly plan: DerivedPlan;
  readonly level: Level;
}

export interface CompiledCase<T extends string> {
  readonly when: Compiled | null;
  readonly then: T;
  readonly mustShow: boolean;
  readonly reason?: string;
  readonly section?: string;
}

export interface CompiledProvision {
  readonly def: Provision;
  readonly cases: readonly CompiledCase<"required" | "not_required" | "unknown">[];
  readonly provided: Compiled | readonly CompiledCase<"yes" | "no" | "unknown">[] | null;
  /** The exceptions that release it when claimed. */
  readonly released: readonly { readonly id: string; readonly label: string; readonly section?: string }[];
  /** Everything it rests on, through derived values: facts, `param.x`, `table.x`, `claim.x`, `derived.x`, `result.x`. */
  readonly rests: ReadonlySet<string>;
  /** The values shown beside the answer. */
  readonly inputs: readonly string[];
}

export interface FactEntry {
  readonly fact: ProvisionFact;
  readonly type: FormulaType;
}

export interface CompiledProvisionSet extends ResolvedProvisionSet {
  readonly vocabulary: ProvisionVocabulary;
  readonly facts: ReadonlyMap<string, FactEntry>;
  readonly params: ReadonlyMap<string, { readonly value: CellValue; readonly type: FormulaType; readonly label: string }>;
  readonly derived: ReadonlyMap<string, DerivedEntry>;
  readonly provisions: readonly CompiledProvision[];
  readonly overall: readonly CompiledProvision[];
}

export type ProvisionSetCompilation = { readonly ok: true; readonly compiled: CompiledProvisionSet } | { readonly ok: false; readonly problems: readonly string[] };

/** `{a.b}` in a reason. */
export const TEMPLATE = /\{([a-z][a-z0-9_.]*)\}/g;
/** These skip a missing value, which would let an unknown pass. */
const SKIPS_MISSING = /\b(min|max|sum|avg|count|list)\s*\(/;

export function claimPath(id: string): string {
  return `claim.${id.replace(":", ".")}`;
}

export function compileProvisionSet(resolved: ResolvedProvisionSet, vocabulary: ProvisionVocabulary): ProvisionSetCompilation {
  const c = new Compiler(resolved, vocabulary);
  const compiled = c.run();
  return c.problems.length > 0 ? { ok: false, problems: [...new Set(c.problems)].slice(0, 30) } : { ok: true, compiled };
}

class Compiler {
  readonly problems: string[] = [];
  private readonly facts = new Map<string, FactEntry>();
  private readonly params = new Map<string, { value: CellValue; type: FormulaType; label: string }>();
  private readonly tables = new Map<string, LookupTableSignature>();
  private readonly derived = new Map<string, DerivedEntry>();
  /** Names that failed on their own line, so what reads them isn't reported twice. */
  private readonly failed = new Set<string>();
  private readonly working: string[] = [];

  constructor(private readonly resolved: ResolvedProvisionSet, private readonly vocabulary: ProvisionVocabulary) {}

  private bad(where: string, message: string): void {
    this.problems.push(`${where}: ${message}`);
  }

  private unique(what: string, names: readonly string[]): void {
    for (const [i, n] of names.entries()) if (names.indexOf(n) !== i) this.bad(`${what} ${n}`, "is written twice");
  }

  /** A declared type, or null after reporting a unit it can't read. */
  private typeOf(where: string, unit: string | undefined): FormulaType | null {
    const [type] = typesOfUnit(unit);
    if (type) return type;
    this.bad(where, `there is no unit "${unit}"`);
    return null;
  }

  private addFact(fact: ProvisionFact): void {
    const type = fact.type === "text" ? TEXT : fact.type === "boolean" ? YES_NO : this.typeOf(`fact ${fact.name}`, fact.unit);
    if (type) this.facts.set(fact.name, { fact, type });
  }

  run(): CompiledProvisionSet {
    const { set } = this.resolved;
    this.unique("parameter", set.parameters.map((p) => p.name));
    this.unique("table", set.tables.map((t) => t.name));
    this.unique("derived value", set.derived.map((d) => d.name));
    this.unique("exception", set.exceptions.map((e) => e.id));
    this.unique("provision", [...set.provisions, ...set.overall].map((p) => p.id));

    for (const fact of this.vocabulary.facts) this.addFact(fact);
    for (const f of set.facts) {
      const name = `${f.of === "item" ? this.vocabulary.item : "project"}.${f.name}`;
      if (this.facts.has(name)) this.bad(`fact ${name}`, "is already read by the check; use it as it is");
      else this.addFact({ name, label: f.label, type: f.type, ...(f.unit !== undefined ? { unit: f.unit } : {}), ask: `${f.label} (${f.name})` });
    }
    for (const p of set.parameters) {
      const type = typeof p.value === "string" ? TEXT : typeof p.value === "boolean" ? YES_NO : this.typeOf(`parameter ${p.name}`, p.unit);
      if (type) this.params.set(p.name, { value: cellOf(p.value, type), type, label: p.label ?? p.name.replaceAll("_", " ") });
      else this.failed.add(`param.${p.name}`);
    }
    for (const t of set.tables) this.addTable(t);
    for (const d of set.derived) this.derive(d.name);
    const ids = new Set(set.provisions.map((p) => p.id));
    for (const e of set.exceptions) for (const id of e.releases) if (!ids.has(id)) this.bad(`exception ${e.id}`, `releases ${id}, which isn't a provision`);
    const provisions = throughResults(set.provisions.map((p) => this.provision(p, "item")));
    const overall = set.overall.map((p) => this.provision(p, "overall"));
    this.resultsInOrder();
    return { ...this.resolved, vocabulary: this.vocabulary, facts: this.facts, params: this.params, derived: this.derived, provisions, overall };
  }

  // -------------------------------------------------------------- tables

  private columnType(t: ProvisionTable, i: number): FormulaType | null {
    const col = t.columns[i];
    const cells = t.rows.map((r) => r[i + 1]).filter((v) => v !== null && v !== "none" && v !== undefined);
    const kinds = new Set(cells.map((v) => typeof v));
    if (kinds.size > 1) return this.bad(`table ${t.name}, column ${col?.name}`, "mixes numbers, words and yes/no"), null;
    return kinds.has("string") ? TEXT : kinds.has("boolean") ? YES_NO : this.typeOf(`table ${t.name}, column ${col?.name}`, col?.unit);
  }

  private addTable(t: ProvisionTable): void {
    const where = `table ${t.name}`;
    const before = this.problems.length;
    this.unique(`${where}, column`, t.columns.map((c) => c.name));
    const key = t.key.unit === undefined && t.rows.every((r) => typeof r[0] === "string") ? TEXT : this.typeOf(where, t.key.unit);
    if (!key) return;
    if (t.key.match === "floor" && key.type !== "quantity") this.bad(where, "floor needs number keys");
    for (const r of t.rows) {
      if (r.length !== t.columns.length + 1) this.bad(where, `row ${String(r[0])} has ${r.length - 1} cells for ${t.columns.length} columns`);
      if (cellOf(r[0], key) === null) this.bad(where, `row key ${String(r[0])} isn't ${key.type === "text" ? "a word" : "a number"}`);
    }
    this.unique(`${where}, row`, t.rows.map((r) => String(r[0])));
    if (t.across && t.columns.some((c) => c.at === undefined)) this.bad(where, "is read across, so every column needs `at`");
    for (const [i, col] of t.columns.entries()) {
      const value = this.columnType(t, i);
      if (value && this.problems.length === before) this.tables.set(`${t.name}.${col.name}`, { key, value, match: t.key.match, rows: t.rows.map((r) => ({ key: cellOf(r[0], key), value: r[i + 1] === "none" ? null : cellOf(r[i + 1], value) })) });
    }
    if (this.problems.length > before) this.failed.add(`table.${t.name}`);
  }

  // -------------------------------------------------------------- fields and formulas

  private field(path: string): FieldSignature | undefined {
    const [head = "", ...rest] = path.split(".");
    const tail = rest.join(".");
    switch (head) {
      case "param": {
        const p = this.params.get(tail);
        return p && { type: p.type, label: p.label };
      }
      case "stated":
        return this.facts.has(tail) ? { type: YES_NO, label: `whether ${this.facts.get(tail)?.fact.label} is stated` } : undefined;
      case "claim":
        return this.resolved.set.exceptions.some((e) => claimPath(e.id) === path) ? { type: YES_NO } : undefined;
      case "result":
        return this.resolved.set.provisions.some((p) => p.id === tail) ? { type: TEXT } : undefined;
      case "derived":
      case "none":
      case "least":
      case "most": {
        const d = this.derive(tail);
        if (!d || (head === "none" && d.plan.how !== "cell") || ((head === "least" || head === "most") && d.plan.how !== "sum")) return undefined;
        return { type: head === "none" ? YES_NO : d.type, label: d.def.label ?? tail.replaceAll("_", " ") };
      }
      default: {
        const f = this.facts.get(path);
        return f && { type: f.type, label: f.fact.label };
      }
    }
  }

  private formula(where: string, source: string, expect: readonly FormulaType[] | null, row?: (path: string) => FieldSignature | undefined): Compiled | null {
    const skips = SKIPS_MISSING.exec(source.replace(/"[^"]*"/g, ""));
    if (skips) return this.bad(where, `${skips[1]}() leaves out a value nobody stated, so an unknown could pass. Compare with if(), or use a derived \`any\` or \`sum\``), null;
    const schema: FormulaSchema = { field: (p) => row?.(p) ?? this.field(p), relationship: () => undefined, table: (n) => this.tables.get(n) };
    let failure: ReturnType<typeof formulaEngine.compile> | undefined;
    for (const type of expect ?? [undefined]) {
      const out = formulaEngine.compile(source, schema, type ? { expect: type } : {});
      if (out.ok) {
        const { fields, tables } = out.formula.dependencies;
        return { formula: out.formula, reads: [...fields, ...tables.map((t) => `table.${t.split(".")[0] ?? t}`)] };
      }
      failure ??= out;
    }
    const errors = failure && !failure.ok ? failure.errors.filter((e) => ![...this.failed].some((f) => e.message.includes(f.replace(/^(table)\./, "")))) : [];
    if (errors.length > 0) this.bad(where, `"${source}" can't be used: ${errors.map((e) => e.message).join("; ")}`);
    return null;
  }

  // -------------------------------------------------------------- derived values

  private derive(name: string): DerivedEntry | undefined {
    const known = this.derived.get(name);
    if (known || this.failed.has(`derived.${name}`)) return known;
    const def = this.resolved.set.derived.find((d) => d.name === name);
    if (!def) return undefined;
    if (this.working.includes(name)) {
      this.bad(`derived value ${name}`, `${[...this.working.slice(this.working.indexOf(name)), name].join(" uses ")}, in a circle`);
      this.failed.add(`derived.${name}`);
      return undefined;
    }
    this.working.push(name);
    const made = this.plan(def);
    this.working.pop();
    if (!made) return void this.failed.add(`derived.${name}`);
    const entry: DerivedEntry = { def, ...made };
    this.derived.set(name, entry);
    return entry;
  }

  private plan(def: ProvisionDerived): Omit<DerivedEntry, "def"> | null {
    const where = `derived value ${def.name}`;
    const expect = def.unit === undefined ? null : typesOfUnit(def.unit);
    if (expect?.length === 0) return this.bad(where, `there is no unit "${def.unit}"`), null;
    const levelOf = (...parts: readonly (Compiled | null)[]): Level | null => {
      const levels = new Set(parts.flatMap((p) => p?.reads ?? []).map((r) => this.levelOf(r)));
      if (levels.has("item") && levels.has("overall")) return this.bad(where, "mixes a value about one item with one added up over the whole check"), null;
      return levels.has("item") ? "item" : levels.has("overall") ? "overall" : "both";
    };
    if (def.value !== undefined) {
      const value = this.formula(where, def.value, expect);
      const level = value && levelOf(value);
      return value && level ? { type: value.formula.type, plan: { how: "value", value }, level } : null;
    }
    if (def.sum) {
      const of = this.formula(where, def.sum.of, expect);
      const when = def.sum.when === undefined ? null : this.formula(where, def.sum.when, [YES_NO]);
      if (!of || (def.sum.when !== undefined && !when)) return null;
      if (of.formula.type.type !== "quantity") return this.bad(where, "only numbers add up"), null;
      if (levelOf(of, when) === "overall") return this.bad(where, "adds up a value that is already over the whole check"), null;
      return { type: of.formula.type, plan: { how: "sum", of, when }, level: "overall" };
    }
    if (def.any) {
      const relation = this.vocabulary.relations?.find((r) => r.name === def.any?.in);
      if (!relation) return this.bad(where, `there is nothing called ${def.any.in} to look through. Use ${(this.vocabulary.relations ?? []).map((r) => r.name).join(", ") || "a value"}`), null;
      const fields = new Map<string, { field: string; fact: ProvisionFact; type: FormulaType }>(relation.fields.flatMap((fact) => {
        const type = fact.type === "text" ? TEXT : fact.type === "boolean" ? YES_NO : this.typeOf(where, fact.unit);
        return type ? [[`${relation.row}.${fact.name}`, { field: fact.name, fact, type }] as const] : [];
      }));
      const when = this.formula(where, def.any.when, [YES_NO], (p) => { const f = fields.get(p); return f && { type: f.type, label: f.fact.label }; });
      return when ? { type: YES_NO, plan: { how: "any", relation, when, fields }, level: "item" } : null;
    }
    return def.cell ? this.cellPlan(where, def.cell, levelOf) : null;
  }

  private cellPlan(where: string, spec: NonNullable<ProvisionDerived["cell"]>, levelOf: (...parts: readonly (Compiled | null)[]) => Level | null): Omit<DerivedEntry, "def"> | null {
    const t = this.resolved.set.tables.find((x) => x.name === spec.table);
    if (this.failed.has(`table.${spec.table}`)) return null;
    if (!t) return this.bad(where, `there is no table ${spec.table}`), null;
    if (t.across ? spec.across === undefined || spec.column !== undefined : spec.column === undefined || spec.across !== undefined) return this.bad(where, t.across ? `table ${t.name} is read across: give \`across\`, not \`column\`` : `name a \`column\` of table ${t.name}`), null;
    const at = spec.column === undefined ? -1 : t.columns.findIndex((c) => c.name === spec.column);
    if (spec.column !== undefined && at < 0) return this.bad(where, `table ${t.name} has no column ${spec.column}`), null;
    const first = this.tables.get(`${t.name}.${t.columns[Math.max(at, 0)]?.name}`);
    if (!first) return null;
    if (t.across && new Set(t.columns.map((c) => JSON.stringify(this.tables.get(`${t.name}.${c.name}`)?.value))).size > 1) return this.bad(where, `the columns of table ${t.name} don't all hold the same kind of value`), null;
    const row = this.formula(where, spec.row, [first.key]);
    const headType = t.across ? (t.across.unit === undefined && t.columns.every((c) => typeof c.at === "string") ? TEXT : this.typeOf(where, t.across.unit)) : null;
    const across = spec.across !== undefined && headType ? this.formula(where, spec.across, [headType]) : null;
    if (!row || (spec.across !== undefined && !across)) return null;
    const rows = t.rows.map((r) => ({ key: cellOf(r[0], first.key), cells: r.slice(1).map((v) => (v === "none" ? ("none" as const) : cellOf(v, first.value))) }));
    const heads = headType ? t.columns.map((c) => cellOf(c.at ?? null, headType)) : [];
    const find = (rowKey: CellValue, acrossKey: CellValue): CellValue | "none" | undefined => {
      const r = pick(rows.map((x) => x.key), rowKey, t.key.match);
      const c = t.across ? pick(heads, acrossKey, t.across.match) : at;
      return r < 0 || c < 0 ? undefined : (rows[r]?.cells[c] ?? null);
    };
    const level = levelOf(row, across);
    return level ? { type: first.value, plan: { how: "cell", cell: { row, across, find, table: t } }, level } : null;
  }

  private levelOf(path: string): Level {
    const [head = "", tail = ""] = path.split(/\.(.*)/s);
    if (head === "param" || head === "table" || head === "project") return "both";
    if (head === "least" || head === "most") return "overall";
    if (head === "stated") return this.levelOf(tail);
    if (head === "derived" || head === "none") return this.derived.get(tail)?.level ?? "both";
    return "item";
  }

  // -------------------------------------------------------------- provisions

  private provision(def: Provision, level: "item" | "overall"): CompiledProvision {
    const where = `provision ${def.id}`;
    const all: Compiled[] = [];
    const read = (source: string): Compiled | null => {
      const f = this.formula(where, source, [YES_NO]);
      if (f) all.push(f);
      return f;
    };
    const template = (text: string | undefined): void => {
      for (const [, path] of (text ?? "").matchAll(TEMPLATE)) {
        if (path === undefined || this.failed.has(path) || this.failed.has(path.replace(/^(none|least|most)\./, "derived."))) continue;
        if (!this.field(path)) this.bad(where, `{${path}} in its words isn't a value it can read`);
        else if (level === "overall" && this.levelOf(path) === "item") this.bad(where, `{${path}} is about one item, and this is checked over all of them`);
      }
    };
    const cases = <T extends string>(list: readonly { readonly when?: string | undefined; readonly then: T; readonly must_show?: boolean | undefined; readonly reason?: string | undefined; readonly section?: string | undefined }[], what: string): CompiledCase<T>[] => {
      list.forEach((c, i) => {
        if ((i === list.length - 1) !== (c.when === undefined)) this.bad(where, i === list.length - 1 ? `the last ${what} needs no \`when\`: it is the answer when none of the others is` : `${what} ${i + 1} has no \`when\`, so the ones after it are never read`);
        if (c.must_show && c.then !== "not_required") this.bad(where, `${what} ${i + 1}: must_show is only for an exception, a case whose answer is not_required`);
        template(c.reason);
      });
      return list.map((c) => ({ when: c.when === undefined ? null : read(c.when), then: c.then, mustShow: c.must_show ?? false, ...(c.reason !== undefined ? { reason: c.reason } : {}), ...(c.section !== undefined ? { section: c.section } : {}) }));
    };
    const compiledCases = cases(def.cases, "case");
    const provided = def.provided === undefined ? null : typeof def.provided === "string" ? read(def.provided) : cases(def.provided, "`provided` case");
    template(def.open);
    if (level === "overall") for (const r of all.flatMap((f) => f.reads)) if (this.levelOf(r) === "item") this.bad(where, `{${r}} is about one item, and this is checked over all of them. Add it up with a derived \`sum\``);
    if (level === "item") for (const r of all.flatMap((f) => f.reads)) if (this.levelOf(r) === "overall") this.bad(where, `{${r}} is over the whole check. Move this provision to \`overall\``);
    for (const path of def.inputs ?? []) if (!this.field(path) && !this.failed.has(path)) this.bad(where, `inputs names ${path}, which isn't a value it can read`);
    const released = level === "item" ? this.resolved.set.exceptions.filter((e) => e.releases.includes(def.id)).map((e) => ({ id: e.id, label: e.label, ...(e.section !== undefined ? { section: e.section } : {}) })) : [];
    const rests = new Set<string>([`result.${def.id}`, ...released.map((e) => claimPath(e.id))]);
    for (const f of all) for (const r of f.reads) this.spread(r, rests);
    const inputs = def.inputs ?? [...new Set(all.flatMap((f) => f.reads).flatMap((r) => this.shown(r)))].slice(0, 10);
    return { def, cases: compiledCases, provided, released, rests, inputs };
  }

  /** Everything `path` rests on, through derived values. */
  private spread(path: string, into: Set<string>): void {
    const at = path.replace(/^(none|least|most)\./, "derived.").replace(/^stated\./, "");
    if (into.has(at)) return;
    into.add(at);
    if (at.startsWith("derived.")) for (const r of this.partsOf(at.slice(8))) this.spread(r, into);
  }

  private partsOf(name: string): readonly string[] {
    const plan = this.derived.get(name)?.plan;
    if (!plan) return [];
    if (plan.how === "value") return plan.value.reads;
    if (plan.how === "any") return plan.when.reads.filter((r) => !plan.fields.has(r));
    if (plan.how === "sum") return [...plan.of.reads, ...(plan.when?.reads ?? [])];
    return [`table.${plan.cell.table.name}`, ...plan.cell.row.reads, ...(plan.cell.across?.reads ?? [])];
  }

  /** The facts worth printing beside an answer: those read, and a derived `any` or `sum` as itself. */
  private shown(path: string): readonly string[] {
    if (this.facts.has(path)) return [path];
    const name = /^(?:derived|none|least|most)\.(.+)$/.exec(path)?.[1];
    const how = name === undefined ? undefined : this.derived.get(name)?.plan.how;
    if (name === undefined || how === undefined) return [];
    return how === "any" || how === "sum" ? [`derived.${name}`] : this.partsOf(name).flatMap((r) => this.shown(r));
  }

  /** A provision may read another's result, never its own through a chain. */
  private resultsInOrder(): void {
    const { set } = this.resolved;
    const uses = new Map(set.provisions.map((p) => {
      const into = new Set<string>();
      for (const text of [...p.cases.map((c) => c.when), ...(typeof p.provided === "string" ? [p.provided] : (p.provided ?? []).map((c) => c.when))]) for (const [, path] of (text ?? "").matchAll(TEMPLATE)) if (path !== undefined) this.spread(path, into);
      return [p.id, [...into].filter((r) => r.startsWith("result.")).map((r) => r.slice(7))] as const;
    }));
    for (const cycle of formulaEngine.findCycles(uses)) this.bad(`provision ${cycle[0]}`, `${cycle.join(", ")} each wait for the other's result`);
  }
}

/** An answer that follows another provision rests on what that one rests on. */
function throughResults(provisions: readonly CompiledProvision[]): readonly CompiledProvision[] {
  const byResult = new Map(provisions.map((p) => [`result.${p.def.id}`, p.rests]));
  return provisions.map((p) => {
    const rests = new Set(p.rests);
    // A set being walked also gives what is added to it, so this follows chains and ends in a circle.
    for (const r of rests) for (const more of byResult.get(r) ?? []) rests.add(more);
    return { ...p, rests };
  });
}

/** The index a key matches, or -1. Numbers match within rounding, as the formula language compares them. */
function pick(keys: readonly CellValue[], key: CellValue, match: "exact" | "floor"): number {
  if (key === null) return -1;
  if (typeof key !== "number") return keys.indexOf(key);
  const tolerance = 1e-12 * Math.abs(key);
  let best = -1;
  keys.forEach((k, i) => {
    if (typeof k !== "number") return;
    if (match === "exact" ? Math.abs(k - key) <= tolerance : k <= key + tolerance && (best < 0 || k > (keys[best] as number))) best = i;
  });
  return best;
}
