// SPDX-License-Identifier: Apache-2.0
import { formulaEngine, type CellValue, type FormulaType, type RowValues } from "@permitzip/bim-formula";
import { UNITS, fromSI } from "@permitzip/bim-units";
import { cellOf, claimPath, TEMPLATE, type Compiled, type CompiledCase, type CompiledProvision, type CompiledProvisionSet } from "./compile";
import type { ProvisionResult, ProvisionSubject } from "./types";

/**
 * Runs a provision set. A condition is yes, no or unknown. The cases are
 * walked in order: a yes ends the walk, and an unknown leaves its answer
 * possible and carries on. The result stands only when every answer still
 * possible is the same; otherwise it is unknown and says what to state. So a
 * missing value can never turn into a pass, whoever wrote the set.
 */

/** One thing in the check. */
export interface ProvisionItem {
  readonly label: string;
  readonly subject: ProvisionSubject;
}

export interface ProvisionReport {
  readonly items: readonly { readonly label: string; readonly results: readonly ProvisionResult[]; /** Exceptions claimed that this set doesn't have. */ readonly strayClaims: readonly string[] }[];
  readonly overall: readonly ProvisionResult[];
}

/**
 * Every provision for every item, then the ones over all of them. `project`
 * holds the project's facts, which every item shares. `warnOnly` answers only
 * the provisions marked `warn`, for a check that runs on every edit.
 */
export function evaluateProvisions(set: CompiledProvisionSet, items: readonly ProvisionItem[], project: ProvisionSubject, opts: { readonly warnOnly?: boolean } = {}): ProvisionReport {
  const wanted = (p: CompiledProvision): boolean => !opts.warnOnly || p.def.warn === true;
  const runs = items.map((i) => ({ label: i.label, run: new Run(set, merge(project, i.subject), null) }));
  const over = new Run(set, project, runs);
  const known = new Set(set.set.exceptions.map((e) => e.id));
  return {
    items: runs.map(({ label, run }, i) => ({ label, results: set.provisions.filter(wanted).map((p) => run.result(p)), strayClaims: (items[i]?.subject.claims ?? []).filter((c) => !known.has(c)) })),
    overall: set.overall.filter(wanted).map((p) => over.result(p)),
  };
}

const merge = (project: ProvisionSubject, item: ProvisionSubject): ProvisionSubject => ({ ...item, values: { ...project.values, ...item.values }, missing: { ...project.missing, ...item.missing } });

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string): string => (/[.!?]$/.test(s) ? capital(s) : `${capital(s)}.`);
const PLAIN = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const FINE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 });
function show(v: CellValue, type: FormulaType): string {
  if (v === null) return "not stated";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return v.replaceAll("_", " ");
  if (type.type !== "quantity") return "not stated";
  const n = fromSI(v, type.unit);
  const text = (n !== 0 && Math.abs(n) < 0.1 ? FINE : PLAIN).format(n);
  const symbol = type.unit === "1" ? "" : UNITS[type.unit].symbol;
  return symbol === "" ? text : symbol === "%" ? `${text}%` : `${text} ${symbol}`;
}

type Decided<T extends string> = { readonly answer: T; readonly by: CompiledCase<T>; /** Earlier cases that may hold instead, with the same answer. */ readonly or: readonly CompiledCase<T>[] } | { readonly answer: "unknown"; readonly by: null; readonly open: readonly Compiled[] };

class Run {
  private readonly memo = new Map<string, CellValue>();
  private readonly results = new Map<string, ProvisionResult>();
  private readonly row: RowValues = { field: (path) => this.value(path), related: () => [] };

  constructor(private readonly set: CompiledProvisionSet, private readonly subject: ProvisionSubject, private readonly items: readonly { readonly label: string; readonly run: Run }[] | null) {}

  // -------------------------------------------------------------- values

  value(path: string): CellValue {
    const known = this.memo.get(path);
    if (known !== undefined) return known;
    const v = this.read(path);
    this.memo.set(path, v);
    return v;
  }

  private read(path: string): CellValue {
    const [head = "", tail = ""] = path.split(/\.(.*)/s);
    switch (head) {
      case "param": return this.set.params.get(tail)?.value ?? null;
      case "stated": return this.value(tail) !== null;
      case "claim": return (this.subject.claims ?? []).some((c) => claimPath(c) === path);
      case "result": {
        const p = this.set.provisions.find((x) => x.def.id === tail);
        const r = p && this.result(p).requirement;
        return r === undefined || r === "unknown" ? null : r;
      }
      case "derived":
      case "none":
      case "least":
      case "most": return this.derived(head, tail);
      default: {
        const f = this.set.facts.get(path);
        return f ? cellOf(this.subject.values[path]?.value, f.type) : null;
      }
    }
  }

  private run(f: Compiled, row: RowValues = this.row): CellValue {
    const v = formulaEngine.evaluateRow(f.formula, row);
    return v.type === "empty" ? null : v.value;
  }

  private derived(head: string, name: string): CellValue {
    const plan = this.set.derived.get(name)?.plan;
    if (!plan) return null;
    switch (plan.how) {
      case "value": return this.run(plan.value);
      case "cell": {
        const found = plan.cell.find(this.run(plan.cell.row), plan.cell.across ? this.run(plan.cell.across) : null);
        if (found === undefined || found === null) return null;
        return head === "none" ? found === "none" : found === "none" ? null : found;
      }
      case "any": {
        const rows = this.subject.related?.[plan.relation.name];
        if (!rows) return null;
        const answers = rows.map((r) => this.run(plan.when, this.rowOf(plan.fields, r.values)));
        return answers.includes(true) ? true : answers.includes(null) ? null : false;
      }
      case "sum": {
        const { least, most } = this.sum(plan.of, plan.when);
        return head === "least" ? asCell(least) : head === "most" ? asCell(most) : most !== null && most === least ? asCell(least) : null;
      }
    }
  }

  private rowOf(fields: ReadonlyMap<string, { readonly field: string; readonly type: FormulaType }>, values: Readonly<Record<string, number | string | boolean | null>>): RowValues {
    return { field: (p) => { const f = fields.get(p); return f ? cellOf(values[f.field], f.type) : this.value(p); }, related: () => [] };
  }

  /** The total of what surely counts, and of everything that could; null when that has no limit. */
  private sum(of: Compiled, when: Compiled | null): { readonly least: number; readonly most: number | null; readonly open: readonly { readonly label: string; readonly needs: readonly string[] }[] } {
    let least = 0;
    let most: number | null = 0;
    const open: { label: string; needs: readonly string[] }[] = [];
    for (const { label, run } of this.items ?? []) {
      const counts = when ? run.run(when) : true;
      if (counts === false) continue;
      const v = run.run(of);
      if (counts === null || v === null) open.push({ label, needs: run.missing([...(counts === null && when ? [when] : []), ...(v === null ? [of] : [])]).labels });
      if (typeof v !== "number") most = null;
      else {
        if (counts === true) least += v;
        if (most !== null) most += v;
      }
    }
    return { least, most, open };
  }

  // -------------------------------------------------------------- what is missing

  private tableLabel(name: string): string {
    const t = this.set.set.tables.find((x) => x.name === name);
    return t?.label ?? t?.section ?? `table ${name}`;
  }

  /** The unknown values behind some formulas: what to ask for, why some are missing, and their short names. */
  private missing(formulas: readonly Compiled[]): { readonly ask: readonly string[]; readonly why: readonly string[]; readonly labels: readonly string[] } {
    const [ask, why, labels, seen, tables] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
    /** What each item in a total still needs. */
    const items = new Map<string, Set<string>>();
    const inside = (f: Compiled, row: RowValues = this.row): void => {
      const { fields, tables: gaps } = formulaEngine.whyEmpty(f.formula, row);
      for (const t of gaps) tables.add(t.split(".")[0] ?? t);
      fields.forEach(visit);
    };
    const visit = (path: string): void => {
      if (seen.has(path)) return;
      seen.add(path);
      const [head = "", tail = ""] = path.split(/\.(.*)/s);
      if (head === "result") {
        const p = this.set.provisions.find((x) => x.def.id === tail);
        const open = p ? this.openOf(p) : [];
        open.forEach((f) => inside(f));
        // An answer that is unknown for a reason of its own says so there.
        if (open.length === 0) why.add(`${p?.def.label ?? tail} is unknown`);
        return;
      }
      if (head === "derived" || head === "none" || head === "least" || head === "most") return visitDerived(tail);
      const fact = this.set.facts.get(path)?.fact;
      if (!fact) return;
      labels.add(fact.label);
      const reason = this.subject.missing?.[path];
      if (reason) why.add(reason);
      else ask.add(fact.ask ?? fact.label);
    };
    const visitDerived = (name: string): void => {
      const plan = this.set.derived.get(name)?.plan;
      if (!plan) return;
      if (plan.how === "value") return inside(plan.value);
      if (plan.how === "sum") {
        for (const { label, needs } of this.sum(plan.of, plan.when).open) items.set(label, new Set([...(items.get(label) ?? []), ...needs]));
        return;
      }
      if (plan.how === "cell") {
        inside(plan.cell.row);
        if (plan.cell.across) inside(plan.cell.across);
        const keys = [plan.cell.row, ...(plan.cell.across ? [plan.cell.across] : [])].map((k) => show(this.run(k), k.formula.type));
        if (!keys.includes("not stated")) why.add(`${this.tableLabel(plan.cell.table.name)} has no value for ${keys.join(", ")}`);
        return;
      }
      const rows = this.subject.related?.[plan.relation.name];
      if (!rows) return void ask.add(plan.relation.ask);
      const open = rows.filter((r) => this.run(plan.when, this.rowOf(plan.fields, r.values)) === null);
      for (const r of open.slice(0, 3)) {
        const gaps = formulaEngine.whyEmpty(plan.when.formula, this.rowOf(plan.fields, r.values)).fields;
        const own = gaps.flatMap((g) => { const f = plan.fields.get(g); return f ? [f.fact.ask ?? f.fact.label] : []; });
        if (own.length > 0) ask.add(`${own.join(" and ")} of ${r.label}`);
        gaps.filter((g) => !plan.fields.has(g)).forEach(visit);
      }
      if (open.length > 3) ask.add(`the same for ${open.length - 3} more`);
    };
    formulas.forEach((f) => inside(f));
    // Every total here has a value, but one with a range: say what would narrow it.
    if (ask.size + why.size + items.size === 0) for (const f of formulas) for (const path of f.reads) { const [head = "", tail = ""] = path.split(/\.(.*)/s); if (head === "least" || head === "most") visitDerived(tail); }
    if (ask.size + why.size + items.size === 0) for (const t of tables) why.add(`${this.tableLabel(t)} has no value for this`);
    for (const [label, needs] of items) ask.add(`${label} (${[...needs].join(", ") || "not stated"})`);
    return { ask: [...ask], why: [...why], labels: [...labels] };
  }

  // -------------------------------------------------------------- answers

  private decide<T extends string>(cases: readonly CompiledCase<T>[]): Decided<T> {
    const possible = new Set<T>();
    const open: Compiled[] = [];
    const or: CompiledCase<T>[] = [];
    for (const c of cases) {
      const v = c.when ? this.run(c.when) : true;
      if (v === false || (v === null && c.mustShow)) continue;
      possible.add(c.then);
      if (v === true) return possible.size === 1 ? { answer: c.then, by: c, or } : { answer: "unknown", by: null, open };
      or.push(c);
      if (c.when) open.push(c.when);
    }
    return { answer: "unknown", by: null, open };
  }

  private openOf(p: CompiledProvision): readonly Compiled[] {
    const d = this.decide(p.cases);
    return d.by ? [] : d.open;
  }

  private fill(text: string): string {
    return text.replace(TEMPLATE, (_all, path: string) => {
      const [head = "", tail = ""] = path.split(/\.(.*)/s);
      if (head === "derived" && this.set.derived.get(tail)?.plan.how === "cell" && this.value(`none.${tail}`) === true) return "none";
      const type = head === "param" ? this.set.params.get(tail)?.type : ["derived", "least", "most"].includes(head) ? this.set.derived.get(tail)?.type : this.set.facts.get(path)?.type;
      return show(this.value(path), type ?? { type: "text" });
    });
  }

  private wanted(formulas: readonly Compiled[], lead: string): string {
    const { ask, why } = this.missing(formulas);
    return [...why.map(sentence), ...(ask.length > 0 ? [`${lead} ${ask.join("; ")}.`] : [])].join(" ");
  }

  private inputText(path: string): string {
    const f = this.set.facts.get(path);
    if (f) {
      const v = this.value(path);
      const from = this.subject.values[path]?.from;
      return v === null ? `${f.fact.label} not stated` : `${f.fact.label} ${show(v, f.type)}${from ? ` (${from})` : ""}`;
    }
    const name = path.replace(/^[a-z]+\./, "");
    const d = this.set.derived.get(name);
    const label = d?.def.label ?? name.replaceAll("_", " ");
    if (d?.plan.how !== "any") return `${label} ${this.fill(`{${path}}`)}`;
    const { relation, when, fields } = d.plan;
    const rows = this.subject.related?.[relation.name];
    if (!rows) return `${label}: ${relation.name} not in the model`;
    const hits = rows.filter((r) => this.run(when, this.rowOf(fields, r.values)) === true);
    if (hits.length === 0) return `${label}: none of ${rows.length}${this.value(path) === null ? " so far" : ""}`;
    return `${label}: ${hits.slice(0, 4).map((r) => `${r.label} (${[...fields.values()].map((x) => show(cellOf(r.values[x.field], x.type), x.type)).join(", ")})`).join(", ")}${hits.length > 4 ? `, and ${hits.length - 4} more` : ""}`;
  }

  result(p: CompiledProvision): ProvisionResult {
    const known = this.results.get(p.def.id);
    if (known) return known;
    const made = this.make(p);
    this.results.set(p.def.id, made);
    return made;
  }

  private make(p: CompiledProvision): ProvisionResult {
    const { def } = p;
    const base = {
      id: def.id,
      label: def.label,
      short: def.short ?? def.label.toLowerCase(),
      warn: def.warn ?? false,
      input: p.inputs.map((i) => this.inputText(i)).join("; "),
      amendments: this.set.amendments.filter((a) => p.rests.has(a.target) && (!a.target.startsWith("claim.") || this.value(a.target) === true)).map((a) => a.text),
    };
    const given = this.provided(p);
    const claim = p.released.find((e) => this.subject.claims?.includes(e.id));
    if (claim) return { ...base, requirement: "not_required", provided: given.answer, section: claim.section ?? def.section, reason: `Exception claimed: ${sentence(claim.label)} Confirm it applies.` };
    const d = this.decide(p.cases);
    if (!d.by) return { ...base, requirement: "unknown", provided: given.answer, section: def.section, reason: [this.wanted(d.open, "State"), def.open ? this.fill(def.open) : ""].filter(Boolean).join(" ") || "It can't be worked out from what is stated." };
    const reasons = [...d.or, d.by].flatMap((c) => (c.reason ? [this.fill(c.reason)] : []));
    const reason = [reasons.length > 1 ? `The same answer either way: ${reasons.join(" Or: ")}` : (reasons[0] ?? ""), ...(d.answer === "required" ? [given.text] : []), ...(d.answer === "unknown" && def.open ? [this.fill(def.open)] : [])].filter(Boolean).join(" ");
    return { ...base, requirement: d.answer, provided: given.answer, section: d.by.section ?? def.section, reason: reason || (d.answer === "required" ? "It applies here." : "It doesn't apply here.") };
  }

  private provided(p: CompiledProvision): { readonly answer: "yes" | "no" | "unknown"; readonly text: string } {
    if (p.provided === null) return { answer: "unknown", text: "" };
    if ("formula" in p.provided) {
      const v = this.run(p.provided);
      return v === null ? { answer: "unknown", text: this.wanted([p.provided], "To confirm it, state") } : { answer: v === true ? "yes" : "no", text: "" };
    }
    const d = this.decide(p.provided);
    const reads = d.by ? p.provided.flatMap((c) => (c.when && d.answer === "unknown" ? [c.when] : [])) : d.open;
    return { answer: d.answer, text: [d.by?.reason ? this.fill(d.by.reason) : "", d.answer === "unknown" && !d.by?.reason ? this.wanted(reads, "To confirm it, state") : ""].filter(Boolean).join(" ") };
  }
}

const asCell = (v: number | null): CellValue => v as CellValue;
