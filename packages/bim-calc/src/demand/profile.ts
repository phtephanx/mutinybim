import { isReadonlyArray } from "@permitzip/bim-kernel";
import { UNITS, isKind, isUnitCode, unitAllowed, type Kind, type UnitCode } from "@permitzip/bim-units";
import { z } from "zod";
import type { Citation } from "../types";
import { DemandProfileError } from "./errors";
import { compileDemandFormulas, runDemandFormula, type DemandFormulas } from "./formula";

/**
 * A demand profile: the rules that turn the raw inventory below one node (a
 * panel, a feeder, a switchboard, a service; equally a water main, a gas
 * meter or an air handler) into a calculated load, written as data.
 *
 * The evaluator names no trade and no unit. A profile says what its loads
 * are measured in (`loadUnit`: VA, fixture units, Btu/h, cfm) and, when the
 * answer is a different thing, what the calculated load is measured in
 * (`demandUnit`: fixture units in, gpm out). Load classes are open strings
 * owned by whoever writes the profile, facts about the node are declared
 * with their units, and every number carries the clause or the firm
 * decision it rests on. A profile is plain JSON: it can be stored on a
 * model, published to a firm library, compared and pinned by id and
 * version.
 *
 * The input is always the raw inventory, never the demands of the nodes
 * below: a count-based or stepped rule gives a different answer at each
 * level of a distribution, so each node is evaluated from scratch on its
 * own totals.
 */

export const DEMAND_PROFILE_SCHEMA = 2;

/** A measure: the kind of quantity and the unit its numbers are written in. */
export interface DemandUnit {
  readonly kind: Kind;
  readonly unit: UnitCode;
}

/** Where one figure comes from. `source` defaults to "code". */
export interface DemandProfileCite {
  readonly source?: Citation["source"];
  readonly code: string;
  readonly edition: string | null;
  readonly clause: string;
  readonly detail?: string;
}

/** One band of a stepped rule: the load up to `upTo` (null: no upper limit) counts at `factor`. */
export interface DemandProfileStep {
  readonly upTo: number | null;
  readonly factor: number;
}

/** One point of a curve: at `at` (a total in the load unit, or a number of units) the calculated load is `value`. */
export interface DemandCurvePoint {
  readonly at: number;
  readonly value: number;
}

/** How one line's pooled load becomes a calculated load. */
export type DemandRule =
  /** The connected load, unchanged. */
  | { readonly kind: "full" }
  /** One factor on the whole line; with `minUnits`, only when at least that many units are present (otherwise 100%). */
  | { readonly kind: "factor"; readonly factor: number; readonly minUnits?: number }
  /** Bands of the total, each at its own factor. */
  | { readonly kind: "stepped"; readonly steps: readonly DemandProfileStep[] }
  /** A factor chosen by the number of units; `floorLargest` keeps the result at or above the sum of that many largest units. */
  | { readonly kind: "by_count"; readonly rows: readonly { readonly minUnits: number; readonly factor: number }[]; readonly floorLargest?: number }
  /** A load chosen by the number of units: `base + perUnit x (units - overUnits)`, never more than the connected load when both are the same measure. */
  | { readonly kind: "value_by_count"; readonly rows: readonly { readonly minUnits: number; readonly base: number; readonly perUnit?: number; readonly overUnits?: number }[] }
  /** A factor by size rank: the largest `units` units at the first factor, the next at the second; `units: null` is everything left. */
  | { readonly kind: "ranked"; readonly ranks: readonly { readonly units: number | null; readonly factor: number }[] }
  /**
   * The calculated load read from a curve, by the line's total or its number
   * of units. `between` says what happens between two points: a straight
   * line, the next point up, or the last point passed. At or below the first
   * point the first value is used. `beyond` says what happens past the last
   * point: hold its value, carry the last slope on, or refuse (the default).
   */
  | { readonly kind: "curve"; readonly by: "total" | "units"; readonly points: readonly DemandCurvePoint[]; readonly between: "linear" | "next" | "previous"; readonly beyond?: "hold" | "extend" | "refuse" }
  /** The largest result of several rules on the same loads. */
  | { readonly kind: "larger_of"; readonly rules: readonly DemandRule[] }
  /** The smallest result of several rules on the same loads. */
  | { readonly kind: "smaller_of"; readonly rules: readonly DemandRule[] }
  /**
   * A formula in the MutinyBIM formula language, checked for units when the
   * profile is validated. It reads `{total}`, `{units}`, `{largest}`,
   * `{smallest}`, `{continuous}`, any declared fact as `{fact.<name>}`, the
   * loads one by one (`sum(loads, {value} * {count})`) and the profile's
   * tables (`lookup(<table>, {units})`). Its result is the calculated load.
   */
  | { readonly kind: "formula"; readonly expression: string };

/** Several load classes pooled and put through one rule. */
export interface DemandClassLine {
  readonly kind?: "classes";
  readonly key: string;
  readonly label: string;
  readonly classes: readonly string[];
  readonly rule: DemandRule;
  /** Each unit counts as at least this much in the rule (the connected column keeps the stated load). */
  readonly minUnitValue?: number;
  /** The number of units comes from this fact (dwelling units served) instead of the loads modelled. */
  readonly unitsFact?: string;
  /** Replaces the generated wording of the rule on reports. */
  readonly basis?: string;
  readonly cite: readonly DemandProfileCite[];
}

/** A share of the largest single unit among some classes, added once (the largest motor at 25%). */
export interface DemandAdderLine {
  readonly kind: "largest_adder";
  readonly key: string;
  readonly label: string;
  readonly classes: readonly string[];
  readonly factor: number;
  readonly cite: readonly DemandProfileCite[];
}

/** Sets of loads that never run together: only the largest set counts. Ties keep the set listed first. */
export interface DemandNoncoincidentLine {
  readonly kind: "noncoincident";
  readonly key: string;
  readonly sets: readonly {
    readonly key: string;
    readonly label: string;
    readonly parts: readonly { readonly class: string; readonly label: string; readonly factor?: number; readonly cite?: readonly DemandProfileCite[] }[];
  }[];
  readonly cite: readonly DemandProfileCite[];
}

export type DemandLine = DemandClassLine | DemandAdderLine | DemandNoncoincidentLine;

/**
 * A fact about the node a profile reads: floor area, dwelling units served,
 * the number of small-appliance circuits. Declared with its unit so a value
 * is never a bare number, and so a formula that uses it is unit-checked.
 */
export interface DemandFact extends DemandUnit {
  /** `floor_area`, `dwelling_units`: letters, digits and underscores. */
  readonly name: string;
  readonly label: string;
  /** Used when the node gives no value. Absent: each rule that reads the fact says what it does without it. */
  readonly default?: number;
}

/** A table a formula reads with `lookup(name, key)`. Quantities are written in the units given. */
export interface DemandTable {
  /** Letters, digits and underscores, starting with a letter. */
  readonly name: string;
  readonly label: string;
  readonly key: DemandUnit;
  readonly value: DemandUnit;
  /** `exact`: the key must match a row. `floor`: the row with the largest key at or below the value looked up. */
  readonly match: "exact" | "floor";
  readonly rows: readonly { readonly key: number; readonly value: number }[];
  readonly cite: readonly DemandProfileCite[];
}

/**
 * A load worked out from a fact about the node (floor area, a unit count)
 * rather than from modelled devices. `replaces` names the classes it stands
 * in for: when the fact is given, modelled loads of those classes are left
 * out so nothing is counted twice; when it is absent, they are used and the
 * result says so.
 */
export interface DemandFactLoad {
  readonly key: string;
  readonly class: string;
  readonly label: string;
  /** The name of a declared fact. */
  readonly fact: string;
  /** Load, in the load unit, for each one of the fact's unit. */
  readonly perUnit: number;
  /** When true this load cannot be inferred from modeled devices or omitted. */
  readonly requiredPositive?: boolean;
  readonly replaces?: readonly string[];
  readonly continuous?: boolean;
  readonly cite: readonly DemandProfileCite[];
}

/** A load the rules require whether or not it is modelled (a small-appliance circuit at a fixed load). */
export interface DemandFixedLoad {
  readonly key: string;
  readonly class: string;
  readonly label: string;
  /** Load of one, in the load unit. */
  readonly value: number;
  /** Default 1. `quantityFact` names a declared fact that overrides it when given; a smaller given count is noted in the result. */
  readonly quantity?: number;
  readonly quantityFact?: string;
  readonly continuous?: boolean;
  readonly cite: readonly DemandProfileCite[];
}

export interface DemandProfile {
  /** Retain totals and sources for review, withholding sizing. Inherited by derived profiles. */
  readonly inventoryOnly?: boolean;
  readonly schema: typeof DEMAND_PROFILE_SCHEMA;
  /** Stable id a schedule stores ("nec-2023", "acme.dwelling-optional"). */
  readonly id: string;
  readonly label: string;
  /** Bumps whenever a value or a citation changes. */
  readonly version: string;
  /**
   * "transcribed": checked against the source it cites. "unverified": entered
   * but not yet checked; every result says so. "firm": a firm or project
   * decision, not a code value.
   */
  readonly verification: { readonly status: "transcribed" | "unverified" | "firm"; readonly note: string };
  /** What the loads are measured in. Every load figure in the profile is in this unit. */
  readonly loadUnit: DemandUnit;
  /** What the calculated load is measured in, when it is not the load unit (fixture units in, gpm out). */
  readonly demandUnit?: DemandUnit;
  /** Continuous loads count at `factor` for sizing; `classes` are continuous when the load doesn't say. */
  readonly continuous: { readonly factor: number; readonly classes: readonly string[] };
  readonly facts?: readonly DemandFact[];
  readonly tables?: readonly DemandTable[];
  readonly factLoads?: readonly DemandFactLoad[];
  readonly fixedLoads?: readonly DemandFixedLoad[];
  /** In report order. */
  readonly lines: readonly DemandLine[];
  /** Classes no line names: counted at 100% on one line, or refused. Stored class ids are open, so a profile always says which. */
  readonly unlisted: { readonly rule: "full" | "refuse"; readonly key: string; readonly label: string; readonly cite: readonly DemandProfileCite[] };
}

/** Identical loads below the node: `quantity` units of `value` each. */
export interface DemandProfileLoad {
  readonly class: string;
  /** The load of one unit, in the profile's load unit. */
  readonly value: number;
  readonly quantity: number;
  /** Absent: the profile's default for the class. */
  readonly continuous?: boolean;
  readonly label?: string;
}

export interface DemandProfileInput {
  readonly loads: readonly DemandProfileLoad[];
  /** Facts about the node by name, each in the unit the profile declares for it. Names the profile doesn't declare are ignored. */
  readonly facts?: Readonly<Record<string, number>>;
}

export interface DemandProfileRow {
  readonly key: string;
  readonly label: string;
  readonly units: number;
  /** In the load unit. */
  readonly connected: number;
  /** In the demand unit. */
  readonly demand: number;
  /** demand / connected, for display; 0 when nothing is connected or the two are different measures. */
  readonly factor: number;
  /** The continuous share of `demand`. */
  readonly continuous: number;
  readonly basis: string;
  readonly cite: readonly Citation[];
}

export interface DemandProfileResult {
  readonly profile: { readonly id: string; readonly version: string; readonly label: string };
  readonly loadUnit: DemandUnit;
  readonly demandUnit: DemandUnit;
  readonly rows: readonly DemandProfileRow[];
  /** In the load unit. */
  readonly connected: number;
  /** In the demand unit, as are `continuous` and `sizing`. */
  readonly demand: number;
  readonly continuous: number;
  /** The calculated load with the continuous part at the profile's continuous factor. */
  readonly sizing: number | null;
  readonly sizingHold?: { readonly code: "inventory_only"; readonly profile: string; readonly message: string };
  /** Keys of the noncoincident sets left out. */
  readonly omitted: readonly string[];
  /** The facts the rules read, with the value used; `given: false` when it was the profile's default. */
  readonly facts: readonly { readonly name: string; readonly label: string; readonly value: number; readonly unit: UnitCode; readonly given: boolean }[];
  readonly notes: readonly string[];
  /** True when the profile's values are not yet checked against their source. */
  readonly unverified: boolean;
}

export { DemandProfileError };

/** One group of identical units, as the rules see it. */
export interface DemandUnitGroup {
  readonly value: number;
  readonly quantity: number;
  readonly continuous: boolean;
  readonly label: string;
}

const sum = (list: readonly DemandUnitGroup[]): number => list.reduce((a, u) => a + u.value * u.quantity, 0);
const sumContinuous = (list: readonly DemandUnitGroup[]): number => list.reduce((a, u) => a + (u.continuous ? u.value * u.quantity : 0), 0);
const count = (list: readonly DemandUnitGroup[]): number => list.reduce((a, u) => a + u.quantity, 0);
const pct = (factor: number): string => `${Math.round(factor * 1000) / 10}%`;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
const SMALL_NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const inWords = (n: number): string => SMALL_NUMBERS[n] ?? String(n);
const symbol = (unit: UnitCode): string => UNITS[unit].symbol || unit;
const rounded = (value: number): string => String(Math.round(value * 100) / 100);
/** "7460 VA": a whole number of the unit, as schedules print it. */
const amount = (value: number, unit: UnitCode): string => `${Math.round(value)} ${symbol(unit)}`;
const precise = (value: number, unit: UnitCode): string => `${rounded(value)} ${symbol(unit)}`;

/** A band width in words: thousands of VA read as kVA, anything else in its own unit. */
function span(value: number, unit: UnitCode): string {
  if (unit === "VA") return `${rounded(value / 1000)} kVA`;
  return precise(value, unit);
}

export function demandProfileCitation(c: DemandProfileCite): Citation {
  const where = `${c.code}${c.edition ? ` ${c.edition}` : ""} ${c.clause}`;
  return { source: c.source ?? "code", code: c.code, edition: c.edition, clause: c.clause, ...(c.detail ? { detail: c.detail } : {}), text: `${where}${c.detail ? `, ${c.detail}` : ""}` };
}

const cites = (list: readonly DemandProfileCite[]): Citation[] => list.map(demandProfileCitation);

/** The measure a profile's calculated load is in. */
export function demandUnitOf(profile: Pick<DemandProfile, "loadUnit" | "demandUnit">): DemandUnit {
  return profile.demandUnit ?? profile.loadUnit;
}

const sameUnit = (a: DemandUnit, b: DemandUnit): boolean => a.kind === b.kind && a.unit === b.unit;

/** Bands applied to a total: the first 10 kVA at 100%, the rest at 50%. */
export function steppedDemand(total: number, steps: readonly DemandProfileStep[]): number {
  let left = total;
  let from = 0;
  let out = 0;
  for (const s of steps) {
    const upTo = s.upTo ?? Number.POSITIVE_INFINITY;
    const width = Math.min(left, upTo - from);
    if (width <= 0) break;
    out += width * s.factor;
    left -= width;
    from = upTo;
  }
  return out;
}

function steppedWords(steps: readonly DemandProfileStep[], unit: UnitCode): string {
  if (steps.length === 1) return pct(steps[0]!.factor);
  const parts: string[] = [];
  let from = 0;
  for (const [i, s] of steps.entries()) {
    if (s.upTo === null) parts.push(`the rest at ${pct(s.factor)}`);
    else parts.push(`${i === 0 ? "first" : "next"} ${span(s.upTo - from, unit)} at ${pct(s.factor)}`);
    from = s.upTo ?? from;
  }
  return parts.join(", ");
}

/** Sum the largest units by group without expanding large quantities. */
function largestUnitTotal(list: readonly DemandUnitGroup[], remaining: number): number {
  let total = 0;
  for (const u of [...list].sort((a, b) => b.value - a.value)) {
    const take = Math.min(remaining, u.quantity);
    total += take * u.value;
    remaining -= take;
    if (remaining === 0) break;
  }
  return total;
}

/** Where `x` falls on a curve; null when it is past the last point and the curve refuses to go on. */
export function curveValue(rule: Extract<DemandRule, { kind: "curve" }>, x: number): number | null {
  const points = rule.points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (x <= first.at) return first.value;
  if (x > last.at) {
    const beyond = rule.beyond ?? "refuse";
    if (beyond === "hold" || (beyond !== "refuse" && rule.between === "previous")) return last.value;
    if (beyond === "refuse") return null;
    const before = points[points.length - 2];
    if (!before) return last.value;
    return last.value + ((last.value - before.value) / (last.at - before.at)) * (x - last.at);
  }
  for (let i = 1; i < points.length; i++) {
    const hi = points[i]!;
    if (x > hi.at) continue;
    const lo = points[i - 1]!;
    if (x === hi.at || rule.between === "next") return hi.value;
    if (rule.between === "previous") return lo.value;
    return lo.value + ((hi.value - lo.value) / (hi.at - lo.at)) * (x - lo.at);
  }
  return last.value;
}

interface RuleContext {
  readonly profile: DemandProfile;
  readonly line: string;
  readonly list: readonly DemandUnitGroup[];
  /** The number of units the rule counts: the loads', or a fact's. */
  readonly units: number;
  readonly facts: ReadonlyMap<string, number>;
  readonly formulas: DemandFormulas;
  /** True when the calculated load and the loads are the same measure, so a rule may hold its answer at the connected load. */
  readonly sameMeasure: boolean;
}

function applyRule(rule: DemandRule, ctx: RuleContext): { readonly demand: number; readonly basis: string } {
  const { list, units } = ctx;
  const loadUnit = ctx.profile.loadUnit.unit;
  const outUnit = demandUnitOf(ctx.profile).unit;
  const total = sum(list);
  switch (rule.kind) {
    case "full":
      return { demand: total, basis: "100%" };
    case "factor": {
      if (rule.minUnits !== undefined && units < rule.minUnits) return { demand: total, basis: `100% (fewer than ${plural(rule.minUnits, "unit")})` };
      return { demand: total * rule.factor, basis: rule.minUnits !== undefined ? `${plural(units, "unit")} at ${pct(rule.factor)}` : pct(rule.factor) };
    }
    case "stepped":
      return { demand: steppedDemand(total, rule.steps), basis: steppedWords(rule.steps, loadUnit) };
    case "by_count": {
      const factor = rule.rows.find((r) => units >= r.minUnits)?.factor ?? 1;
      const floor = rule.floorLargest ? largestUnitTotal(list, rule.floorLargest) : 0;
      const demand = Math.min(total, Math.max(total * factor, floor));
      const floorGoverns = floor > total * factor + 1e-9;
      return { demand, basis: `${plural(units, "unit")} at ${pct(factor)}${floorGoverns ? `; held at the ${inWords(rule.floorLargest ?? 0)} largest (${amount(floor, loadUnit)})` : ""}` };
    }
    case "value_by_count": {
      const row = rule.rows.find((r) => units >= r.minUnits);
      if (!row) {
        if (!ctx.sameMeasure) throw new DemandProfileError(`${ctx.line} of ${ctx.profile.label} has no row for ${plural(units, "unit")}. Add a row that starts at ${units} or fewer.`);
        return { demand: total, basis: "100% (no row for this count)" };
      }
      const tabulated = row.base + (row.perUnit ?? 0) * Math.max(0, units - (row.overUnits ?? 0));
      const held = ctx.sameMeasure && tabulated > total;
      return { demand: held ? total : tabulated, basis: `${plural(units, "unit")}: ${amount(tabulated, outUnit)} by count${held ? ", held at the connected load" : ""}` };
    }
    case "ranked": {
      const sorted = [...list].sort((a, b) => b.value - a.value);
      let at = 0;
      let used = 0;
      let demand = 0;
      const words: string[] = [];
      for (const [i, rank] of rule.ranks.entries()) {
        let want = rank.units ?? Number.POSITIVE_INFINITY;
        let taken = 0;
        while (want > 0 && at < sorted.length) {
          const group = sorted[at]!;
          const take = Math.min(want, group.quantity - used);
          demand += take * group.value * rank.factor;
          taken += take;
          want -= take;
          used += take;
          if (used === group.quantity) {
            at += 1;
            used = 0;
          }
        }
        if (taken > 0) words.push(`${rank.units === null ? "the rest" : `${i === 0 ? "largest" : "next"}${taken > 1 ? ` ${taken}` : ""}`} at ${pct(rank.factor)}`);
      }
      return { demand, basis: words.join(", ") || "100%" };
    }
    case "curve": {
      const x = rule.by === "units" ? units : total;
      const value = curveValue(rule, x);
      const where = rule.by === "units" ? plural(units, "unit") : precise(total, loadUnit);
      if (value === null) throw new DemandProfileError(`${ctx.line} of ${ctx.profile.label} has a curve that stops at ${rule.by === "units" ? plural(rule.points[rule.points.length - 1]!.at, "unit") : precise(rule.points[rule.points.length - 1]!.at, loadUnit)}; this node has ${where}. Add points to the curve, or say what it does beyond its last point.`);
      return { demand: value, basis: `${where} on the curve: ${precise(value, outUnit)}` };
    }
    case "larger_of":
    case "smaller_of": {
      const larger = rule.kind === "larger_of";
      let best: { readonly demand: number; readonly basis: string } | null = null;
      for (const inner of rule.rules) {
        const out = applyRule(inner, ctx);
        if (!best || (larger ? out.demand > best.demand : out.demand < best.demand)) best = out;
      }
      return { demand: best!.demand, basis: `${best!.basis} (the ${larger ? "larger" : "smaller"} of ${rule.rules.length} rules)` };
    }
    case "formula":
      return runDemandFormula(ctx.formulas, rule.expression, { profile: ctx.profile, line: ctx.line, list, units, facts: ctx.facts });
  }
}

// Profiles travel as JSON. Check their shape before walking references or
// doing arithmetic. Cross-line diagnostics below retain the author's keys.
/**
 * The name of a fact or a table: letters, digits and underscores, starting
 * with a letter. One pattern for the profile that declares a fact, the read
 * that gives it, the text on a node and the script kit, so a fact a profile
 * can declare is a fact every caller can supply.
 */
export const DEMAND_FACT_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * How large a stored profile may be. A profile is plain data from a script,
 * a library or another model, so its size is bounded before it is walked.
 * The limits are far above any code table: they stop a mistake or an abuse,
 * never a real method.
 */
export const DEMAND_PROFILE_LIMITS = {
  /** Lines, tables, facts, fact loads and fixed loads of a profile; overrides of a derived one. */
  lines: 200,
  /** Rules inside `larger_of` / `smaller_of`; classes of a line; sets and parts of a noncoincident line; citations of one figure. */
  list: 64,
  /** Steps, count rows, ranks and curve points of one rule. */
  steps: 256,
  /** Rows of a lookup table. */
  tableRows: 2000,
  /** An id, a key, a class, a version, a fact name. */
  key: 120,
  /** A label, a clause, a reason, who decided. */
  text: 500,
  /** A note, a citation's detail, a line's own wording. */
  note: 2000,
} as const;
const L = DEMAND_PROFILE_LIMITS;

const worded = (max: number) => z.string().regex(/\S/).max(max);
const text = worded(L.text);
const short = worded(L.key);
const name = z.string().regex(DEMAND_FACT_NAME, "use letters, digits and underscores, starting with a letter").max(L.key);
const units = z.number().int().nonnegative();
const finite = z.number().refine(Number.isFinite, "must be a finite number");
const measure = z.object({ kind: z.string().refine(isKind, "is not a kind of quantity the unit library knows"), unit: z.string().refine(isUnitCode, "is not a unit the unit library knows") });
const cite = z.array(z.object({
  source: z.enum(["code", "design_criteria", "method"]).optional(),
  code: text, edition: text.nullable(), clause: text, detail: z.string().max(L.note).optional(),
})).max(L.list);
const classes = z.array(short).max(L.list);
const named = { key: short, label: text, cite };
const load = { ...named, class: short, continuous: z.boolean().optional() };
/** Rules nest (`larger_of`); a stored profile that nests deeper than this is refused rather than walked. */
export const DEMAND_RULE_MAX_DEPTH = 4;
type RuleShape = z.ZodType<DemandRule>;
const rule: RuleShape = z.lazy(() => z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("full") }),
  z.object({ kind: z.literal("factor"), factor: finite, minUnits: units.optional() }),
  z.object({ kind: z.literal("stepped"), steps: z.array(z.object({ upTo: finite.nullable(), factor: finite })).max(L.steps) }),
  z.object({ kind: z.literal("by_count"), rows: z.array(z.object({ minUnits: units, factor: finite })).max(L.steps), floorLargest: units.optional() }),
  z.object({ kind: z.literal("value_by_count"), rows: z.array(z.object({
    minUnits: units, base: finite.nonnegative(), perUnit: finite.nonnegative().optional(), overUnits: units.optional(),
  })).max(L.steps) }),
  z.object({ kind: z.literal("ranked"), ranks: z.array(z.object({ units: z.number().int().positive().nullable(), factor: finite })).max(L.steps) }),
  z.object({ kind: z.literal("curve"), by: z.enum(["total", "units"]), points: z.array(z.object({ at: finite.nonnegative(), value: finite.nonnegative() })).max(L.steps), between: z.enum(["linear", "next", "previous"]), beyond: z.enum(["hold", "extend", "refuse"]).optional() }),
  z.object({ kind: z.literal("larger_of"), rules: z.array(rule).max(L.list) }),
  z.object({ kind: z.literal("smaller_of"), rules: z.array(rule).max(L.list) }),
  z.object({ kind: z.literal("formula"), expression: text.max(2000) }),
])) as RuleShape;
const part = z.object({ class: short, label: text, factor: finite.optional(), cite: cite.min(1).optional() });
const storedProfile = z.object({
  inventoryOnly: z.boolean().optional(),
  schema: z.number(), id: z.string().max(L.key), label: text, version: z.string().max(L.key),
  verification: z.object({ status: z.enum(["transcribed", "unverified", "firm"]), note: z.string().max(L.note) }),
  loadUnit: measure,
  demandUnit: measure.optional(),
  continuous: z.object({ factor: finite, classes }),
  facts: z.array(z.object({ ...measure.shape, name, label: text, default: finite.nonnegative().optional() })).max(L.lines).optional(),
  tables: z.array(z.object({ name, label: text, key: measure, value: measure, match: z.enum(["exact", "floor"]), rows: z.array(z.object({ key: finite, value: finite })).max(L.tableRows), cite })).max(L.lines).optional(),
  factLoads: z.array(z.object({ ...load, fact: short, perUnit: finite, requiredPositive: z.boolean().optional(), replaces: classes.optional() })).max(L.lines).optional(),
  fixedLoads: z.array(z.object({ ...load, value: finite, quantity: units.optional(), quantityFact: short.optional() })).max(L.lines).optional(),
  lines: z.array(z.discriminatedUnion("kind", [
    z.object({ ...named, kind: z.literal("classes").optional(), classes, rule, minUnitValue: finite.optional(), unitsFact: short.optional(), basis: z.string().max(L.note).optional() }),
    z.object({ ...named, kind: z.literal("largest_adder"), classes, factor: finite }),
    z.object({ key: short, kind: z.literal("noncoincident"), sets: z.array(z.object({ key: short, label: text, parts: z.array(part).max(L.list) })).max(L.list), cite }),
  ])).max(L.lines),
  unlisted: z.object({ ...named, rule: z.enum(["full", "refuse"]) }),
});

// Check depth before parsing. A stored list can be too wide to spread into Math.max.
function ruleTooDeep(rule: unknown, depth = 1): boolean {
  if (depth > DEMAND_RULE_MAX_DEPTH) return true;
  if (typeof rule !== "object" || rule === null || !("rules" in rule)) return false;
  const children = rule.rules;
  return isReadonlyArray(children) && children.some(child => ruleTooDeep(child, depth + 1));
}

interface Checked {
  readonly problems: readonly string[];
  readonly formulas: DemandFormulas;
}

const checked = new WeakMap<DemandProfile, Checked>();
const NO_FORMULAS: DemandFormulas = new Map();

function check(profile: DemandProfile): Checked {
  if (typeof profile !== "object" || profile === null) return { problems: ["the profile is not an object"], formulas: NO_FORMULAS };
  let out = checked.get(profile);
  if (!out) {
    out = checkProfile(profile);
    checked.set(profile, out);
  }
  return out;
}

function checkProfile(profile: DemandProfile): Checked {
  for (const line of isReadonlyArray(profile.lines) ? profile.lines : []) {
    if (line && typeof line === "object" && "rule" in line && ruleTooDeep(line.rule)) return { problems: [`${String(line.key)}: rules nest more than ${DEMAND_RULE_MAX_DEPTH} deep`], formulas: NO_FORMULAS };
  }
  const parsed = storedProfile.safeParse(profile);
  if (!parsed.success) return { problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "profile"}: ${issue.message}`), formulas: NO_FORMULAS };
  const problems: string[] = [];
  const bad = (what: string) => problems.push(what);
  if (profile.schema !== DEMAND_PROFILE_SCHEMA) bad(`schema ${String(profile.schema)} is not ${DEMAND_PROFILE_SCHEMA}`);
  if (!profile.id.trim()) bad("the profile has no id");
  if (!profile.version.trim()) bad("the profile has no version");
  if (!(profile.continuous.factor >= 1 && profile.continuous.factor <= 2)) bad("the continuous factor must be between 1 and 2");
  const unitOk = (what: string, m: DemandUnit) => {
    if (!unitAllowed(m.kind, m.unit)) bad(`${what}: ${m.unit} is not a unit of ${m.kind}`);
  };
  unitOk("the load unit", profile.loadUnit);
  if (profile.demandUnit) unitOk("the demand unit", profile.demandUnit);
  const sameMeasure = sameUnit(profile.loadUnit, demandUnitOf(profile));
  const outUnit = demandUnitOf(profile).unit;

  const countFacts = new Set<string>();
  const facts = new Set<string>();
  for (const f of profile.facts ?? []) {
    if (facts.has(f.name)) bad(`the fact ${f.name} is declared twice`);
    facts.add(f.name);
    if (f.kind === "count") {
      countFacts.add(f.name);
      if (f.default !== undefined && !Number.isSafeInteger(f.default)) bad(`the default for ${f.name} must be a whole count`);
    }
    unitOk(`the fact ${f.name}`, f);
  }
  const needFact = (where: string, fact: string) => {
    if (!facts.has(fact)) bad(`${where} reads the fact ${fact}, which the profile doesn't declare${facts.size ? ` (declared: ${[...facts].join(", ")})` : ""}`);
  };
  const needCount = (where: string, fact: string) => {
    needFact(where, fact);
    if (facts.has(fact) && !countFacts.has(fact)) bad(`${where} needs a count for ${fact}`);
  };
  const tables = new Set<string>();
  for (const t of profile.tables ?? []) {
    if (tables.has(t.name)) bad(`the table ${t.name} is declared twice`);
    tables.add(t.name);
    unitOk(`the key of table ${t.name}`, t.key);
    unitOk(`the value of table ${t.name}`, t.value);
    if (t.rows.length === 0) bad(`the table ${t.name} has no rows`);
    if (new Set(t.rows.map((r) => r.key)).size !== t.rows.length) bad(`the table ${t.name} lists a key twice`);
    if (t.cite.length === 0) bad(`the table ${t.name} has no citation: every figure names the clause or decision it rests on`);
  }

  const factorOk = (f: number) => Number.isFinite(f) && f >= 0 && f <= 1;
  const keys = new Set<string>();
  const pooled = new Map<string, string>();
  const key = (k: string) => {
    if (!k.trim()) bad("a line has no key");
    if (keys.has(k)) bad(`the key ${k} is used twice`);
    keys.add(k);
  };
  const needCite = (k: string, list: readonly DemandProfileCite[]) => {
    if (list.length === 0) bad(`${k} has no citation: every figure names the clause or decision it rests on`);
  };
  const expressions: { readonly line: string; readonly expression: string }[] = [];
  const checkRule = (where: string, r: DemandRule): void => {
    const scales = () => {
      if (!sameMeasure) bad(`${where}: a ${r.kind} rule gives a load in ${symbol(profile.loadUnit.unit)}, but this profile's calculated load is in ${symbol(outUnit)}. Use a curve, value_by_count or formula rule.`);
    };
    switch (r.kind) {
      case "full":
        return scales();
      case "factor":
        scales();
        if (!factorOk(r.factor)) bad(`${where}: the factor must be between 0 and 1`);
        return;
      case "stepped": {
        scales();
        let last = 0;
        for (const [i, s] of r.steps.entries()) {
          if (!factorOk(s.factor)) bad(`${where}: the factor of band ${i + 1} must be between 0 and 1`);
          if (s.upTo === null && i !== r.steps.length - 1) bad(`${where}: only the last band may be open-ended`);
          if (s.upTo !== null && !(s.upTo > last)) bad(`${where}: band ${i + 1} must end above the one before it`);
          last = s.upTo ?? last;
        }
        if (r.steps.length === 0 || r.steps[r.steps.length - 1]!.upTo !== null) bad(`${where}: the last band must be open-ended`);
        return;
      }
      case "by_count":
      case "value_by_count":
        if (r.kind === "by_count") scales();
        if (r.rows.length === 0) bad(`${where} has no rows`);
        for (const [i, row] of r.rows.entries()) {
          if (i > 0 && !(row.minUnits < r.rows[i - 1]!.minUnits)) bad(`${where}: rows run from the largest count down`);
          if ("factor" in row && !factorOk(row.factor)) bad(`${where}: the factor at ${row.minUnits} units must be between 0 and 1`);
        }
        return;
      case "ranked":
        scales();
        if (r.ranks.length === 0) bad(`${where} has no ranks`);
        for (const [i, rank] of r.ranks.entries()) {
          if (!factorOk(rank.factor)) bad(`${where}: the factor of rank ${i + 1} must be between 0 and 1`);
          if (rank.units === null && i !== r.ranks.length - 1) bad(`${where}: only the last rank may take the rest`);
        }
        if (r.ranks.length > 0 && r.ranks[r.ranks.length - 1]!.units !== null) bad(`${where}: the last rank must take the rest (units: null), so every unit has a factor`);
        return;
      case "curve":
        if (r.points.length === 0) bad(`${where}: the curve has no points`);
        for (const [i, p] of r.points.entries()) if (i > 0 && !(p.at > r.points[i - 1]!.at)) bad(`${where}: curve points run from the smallest up, each above the one before`);
        if (r.beyond === "extend" && r.between !== "linear") bad(`${where}: only a straight-line curve can carry on past its last point`);
        return;
      case "larger_of":
      case "smaller_of":
        if (r.rules.length < 2) bad(`${where}: ${r.kind} needs at least two rules`);
        for (const [i, inner] of r.rules.entries()) checkRule(`${where}, rule ${i + 1}`, inner);
        return;
      case "formula":
        expressions.push({ line: where, expression: r.expression });
        return;
    }
  };
  for (const line of profile.lines) {
    key(line.key);
    needCite(line.key, line.cite);
    if ((line.kind === "noncoincident" || line.kind === "largest_adder") && "rule" in line) {
      bad(`${line.key} cannot take a class rule. A ${line.kind} line has its own calculation.`);
    }
    if (line.kind === "largest_adder") {
      if (!sameMeasure) bad(`${line.key}: a share of the largest unit is a load in ${symbol(profile.loadUnit.unit)}, but this profile's calculated load is in ${symbol(outUnit)}`);
      if (!factorOk(line.factor)) bad(`${line.key}: the factor must be between 0 and 1`);
      if (line.classes.length === 0) bad(`${line.key} names no class`);
    } else if (line.kind === "noncoincident") {
      if (!sameMeasure) bad(`${line.key}: noncoincident sets are loads in ${symbol(profile.loadUnit.unit)}, but this profile's calculated load is in ${symbol(outUnit)}`);
      if (line.sets.length < 2) bad(`${line.key} needs at least two sets`);
      const alternatives = new Set<string>();
      for (const set of line.sets) {
        if (alternatives.has(set.key)) bad(`${line.key}: the set ${set.key} is used twice`);
        alternatives.add(set.key);
        const classes = new Set<string>();
        if (set.parts.length === 0) bad(`${line.key}: the set ${set.key} is empty`);
        for (const p of set.parts) {
          if (classes.has(p.class)) bad(`${line.key}: ${set.key} counts ${p.class} twice`);
          classes.add(p.class);
          if (p.factor !== undefined && !factorOk(p.factor)) bad(`${line.key}: the factor of ${p.class} must be between 0 and 1`);
          const owner = pooled.get(p.class);
          if (owner && owner !== line.key) bad(`the class ${p.class} is on ${owner} and ${line.key}`);
          pooled.set(p.class, line.key);
        }
      }
    } else {
      if (line.classes.length === 0) bad(`${line.key} names no class`);
      for (const c of line.classes) {
        if (pooled.has(c)) bad(`the class ${c} is on ${pooled.get(c)} and ${line.key}`);
        pooled.set(c, line.key);
      }
      if (line.minUnitValue !== undefined && !(line.minUnitValue > 0)) bad(`${line.key}: the minimum unit load must be above zero`);
      if (line.unitsFact !== undefined) needCount(line.key, line.unitsFact);
      checkRule(line.key, line.rule);
    }
  }
  for (const l of [...(profile.factLoads ?? []), ...(profile.fixedLoads ?? [])]) {
    key(l.key);
    needCite(l.key, l.cite);
  }
  for (const f of profile.factLoads ?? []) {
    needFact(f.key, f.fact);
    if (!(f.perUnit > 0)) bad(`${f.key}: the load per unit must be above zero`);
  }
  for (const f of profile.fixedLoads ?? []) {
    if (f.quantityFact !== undefined) needCount(f.key, f.quantityFact);
    if (!(f.value > 0)) bad(`${f.key}: the load must be above zero`);
  }
  key(profile.unlisted.key);
  needCite(profile.unlisted.key, profile.unlisted.cite);
  if (profile.unlisted.rule === "full" && !sameMeasure) bad(`${profile.unlisted.key}: classes with no rule can't be counted at 100% when the calculated load is in ${symbol(outUnit)}; refuse them instead`);
  if (problems.length > 0 || expressions.length === 0) return { problems, formulas: NO_FORMULAS };
  const compiled = compileDemandFormulas(profile, expressions);
  return { problems: compiled.problems, formulas: compiled.formulas };
}

/** Every problem with a profile, in plain words; empty when it can be evaluated. */
export function validateDemandProfile(profile: DemandProfile): string[] {
  return [...check(profile).problems];
}

/** Refuse unusable stored data before a caller reads even the profile metadata. */
export function assertDemandProfile(profile: DemandProfile): void {
  const problems = check(profile).problems;
  if (problems.length > 0) throw new DemandProfileError(`The demand profile ${(profile as { id?: string } | null)?.id || "(no id)"} can't be used: ${problems.join("; ")}.`);
}

/** A summary with totals, counts and the largest loads cannot recover these inputs. */
export function demandFormulaNeedsIndividualLoads(profile: DemandProfile, expression: string): boolean {
  assertDemandProfile(profile);
  const formula = check(profile).formulas.get(expression);
  if (!formula) throw new DemandProfileError("The formula does not belong to this demand profile.");
  const { fields, relationships } = formula.dependencies;
  return fields.includes("smallest") || relationships.some((r) => r.name === "loads");
}

/**
 * The calculated load of one node under a profile. Deterministic: the same
 * profile and inventory give the same rows in the same order.
 */
export function evaluateDemandProfile(profile: DemandProfile, input: DemandProfileInput): DemandProfileResult {
  assertDemandProfile(profile);
  const formulas = check(profile).formulas;
  const loadUnit = profile.loadUnit.unit;
  const sameMeasure = sameUnit(profile.loadUnit, demandUnitOf(profile));
  const notes: string[] = [];

  // Facts: the node's value, else the profile's default. Names the profile doesn't declare are not its business.
  const facts = new Map<string, number>();
  const usedFacts: DemandProfileResult["facts"][number][] = [];
  for (const f of profile.facts ?? []) {
    const given = input.facts?.[f.name];
    if (given !== undefined && !(Number.isFinite(given) && given >= 0)) throw new DemandProfileError(`${f.label} (${f.name}) must be zero or more ${symbol(f.unit)}; ${String(given)} was given.`);
    const value = given ?? f.default;
    if (value === undefined) continue;
    if (f.kind === "count" && !Number.isSafeInteger(value)) throw new DemandProfileError(`${f.label} (${f.name}) must be a whole count.`);
    facts.set(f.name, value);
    usedFacts.push({ name: f.name, label: f.label, value, unit: f.unit, given: given !== undefined });
  }

  const continuousByDefault = new Set(profile.continuous.classes);
  const byClass = new Map<string, DemandUnitGroup[]>();
  const add = (loadClass: string, unit: DemandUnitGroup) => {
    const list = byClass.get(loadClass) ?? [];
    list.push(unit);
    byClass.set(loadClass, list);
  };
  for (const [i, l] of input.loads.entries()) {
    if (!Number.isSafeInteger(l.quantity) || l.quantity < 0) throw new DemandProfileError(`Load ${i + 1} needs a whole count of zero or more.`);
    if (!(l.value > 0) || l.quantity === 0) continue;
    add(l.class, { value: l.value, quantity: l.quantity, continuous: l.continuous ?? continuousByDefault.has(l.class), label: l.label ?? `${l.class} ${i + 1}` });
  }

  // Loads worked out from facts stand in for the modelled loads they replace.
  for (const f of profile.factLoads ?? []) {
    const value = facts.get(f.fact);
    if (value === undefined || !(value > 0)) {
      if (f.requiredPositive) {
        const fact = profile.facts?.find((item) => item.name === f.fact);
        throw new DemandProfileError(`Enter a positive ${f.fact}${fact ? ` (${fact.unit})` : ""} for ${f.label}.`);
      }
      if (f.replaces?.length) notes.push(`${f.label}: ${f.fact} was not given, so the modelled ${f.replaces.join(" and ")} loads were used instead.`);
      continue;
    }
    for (const replaced of f.replaces ?? []) {
      const dropped = byClass.get(replaced);
      if (dropped?.length) notes.push(`${f.label} stands in for ${amount(sum(dropped), loadUnit)} of modelled ${replaced} load.`);
      byClass.delete(replaced);
    }
    add(f.class, { value: f.perUnit * value, quantity: 1, continuous: f.continuous ?? continuousByDefault.has(f.class), label: f.label });
  }
  for (const f of profile.fixedLoads ?? []) {
    const given = f.quantityFact ? facts.get(f.quantityFact) : undefined;
    const quantity = given ?? f.quantity ?? 1;
    // The profile's default count may be a minimum its cited rule sets; a smaller count is reported, never refused here.
    if (given !== undefined && f.quantity !== undefined && given < f.quantity) notes.push(`${f.label}: ${f.quantityFact} is ${given}, fewer than the ${f.quantity} this profile assumes by default. Check the count against the cited rule.`);
    if (quantity >= 1) add(f.class, { value: f.value, quantity, continuous: f.continuous ?? continuousByDefault.has(f.class), label: f.label });
  }

  const rows: DemandProfileRow[] = [];
  const used = new Set<string>();
  const omitted: string[] = [];
  const omittedClasses = new Set<string>();
  let omittedConnected = 0;
  const pool = (classes: readonly string[]): DemandUnitGroup[] => classes.flatMap((c) => byClass.get(c) ?? []);
  const row = (key: string, label: string, list: readonly DemandUnitGroup[], unitCount: number, demand: number, basis: string, cite: readonly DemandProfileCite[]) => {
    const connected = sum(list);
    const share = connected > 0 ? sumContinuous(list) / connected : 0;
    rows.push({ key, label, units: unitCount, connected, demand, factor: sameMeasure && connected > 0 ? demand / connected : 0, continuous: demand * share, basis, cite: cites(cite) });
  };

  // Noncoincident sets are settled first, so an adder never counts a unit that was left out.
  const kept = new Map<string, string | null>();
  for (const line of profile.lines) {
    if (line.kind !== "noncoincident") continue;
    let best: { readonly key: string; readonly value: number } | null = null;
    const present = line.sets.filter((set) => set.parts.some((p) => (byClass.get(p.class) ?? []).length > 0));
    for (const set of present) {
      const value = set.parts.reduce((a, p) => a + sum(byClass.get(p.class) ?? []) * (p.factor ?? 1), 0);
      if (!best || value > best.value) best = { key: set.key, value };
    }
    kept.set(line.key, best?.key ?? null);
    if (!best) continue;
    const keptSet = line.sets.find((s) => s.key === best.key)!;
    const keptClasses = new Set(keptSet.parts.map((p) => p.class));
    const dropped = new Set<string>();
    for (const set of present) {
      if (set.key === best.key) continue;
      omitted.push(set.key);
      for (const p of set.parts) if (!keptClasses.has(p.class)) dropped.add(p.class);
    }
    for (const c of dropped) {
      omittedClasses.add(c);
      omittedConnected += sum(byClass.get(c) ?? []);
    }
    if (present.length > 1) notes.push(`${keptSet.label} (${amount(best.value, loadUnit)}) is the largest of ${present.map((s) => s.label.toLowerCase()).join(", ")}; the others are left out.`);
  }

  for (const line of profile.lines) {
    if (line.kind === "largest_adder") {
      const candidates = pool(line.classes.filter((c) => !omittedClasses.has(c)));
      if (candidates.length === 0) continue;
      const largest = candidates.reduce((a, u) => (u.value > a.value ? u : a));
      rows.push({ key: line.key, label: line.label, units: 1, connected: 0, demand: largest.value * line.factor, factor: 0, continuous: 0, basis: `${pct(line.factor)} of ${largest.label} (${amount(largest.value, loadUnit)})`, cite: cites(line.cite) });
      continue;
    }
    if (line.kind === "noncoincident") {
      const keptKey = kept.get(line.key);
      const set = line.sets.find((s) => s.key === keptKey);
      for (const p of line.sets.flatMap((s) => s.parts)) used.add(p.class);
      if (!set) continue;
      const alone = line.sets.filter((s) => s.parts.some((p) => (byClass.get(p.class) ?? []).length > 0)).length <= 1;
      for (const p of set.parts) {
        const list = byClass.get(p.class) ?? [];
        if (list.length === 0) continue;
        const factor = p.factor ?? 1;
        row(p.class, p.label, list, count(list), sum(list) * factor, pct(factor), [...(alone ? [] : line.cite), ...(p.cite ?? (alone ? line.cite : []))]);
      }
      continue;
    }
    for (const c of line.classes) used.add(c);
    const list = pool(line.classes);
    if (list.length === 0) continue;
    let unitCount = count(list);
    if (line.unitsFact !== undefined) {
      const fromFact = facts.get(line.unitsFact);
      if (fromFact === undefined) notes.push(`${line.label}: ${line.unitsFact} was not given, so the ${plural(unitCount, "modelled unit")} were counted instead.`);
      else unitCount = fromFact;
    }
    const ruled = line.minUnitValue === undefined ? list : list.map((u) => (u.value < line.minUnitValue! ? { ...u, value: line.minUnitValue! } : u));
    const out = applyRule(line.rule, { profile, line: line.key, list: ruled, units: unitCount, facts, formulas, sameMeasure });
    if (!(Number.isFinite(out.demand) && out.demand >= 0)) throw new DemandProfileError(`${line.key} of ${profile.label} worked out to ${String(out.demand)}, which is not a load. Check the rule.`);
    const raised = sum(ruled) - sum(list);
    row(line.key, line.label, list, unitCount, out.demand, `${line.basis ?? out.basis}${raised > 0 ? `; each unit counted at ${amount(line.minUnitValue!, loadUnit)} or more` : ""}`, line.cite);
  }

  const unlisted = [...byClass.keys()].filter((c) => !used.has(c)).sort();
  if (unlisted.length > 0) {
    if (profile.unlisted.rule === "refuse") throw new DemandProfileError(`The demand profile ${profile.id} has no rule for ${unlisted.join(", ")}. Add the class to a line, or choose a profile that covers it.`);
    const list = pool(unlisted);
    row(profile.unlisted.key, profile.unlisted.label, list, count(list), sum(list), "100%", profile.unlisted.cite);
    if (unlisted.some((c) => c !== profile.unlisted.key)) notes.push(`${profile.label} has no rule for ${unlisted.join(", ")}; counted at 100%.`);
  }

  const connected = rows.reduce((a, r) => a + r.connected, 0) + omittedConnected;
  const demand = rows.reduce((a, r) => a + r.demand, 0);
  const continuous = rows.reduce((a, r) => a + r.continuous, 0);
  const unverified = profile.verification.status === "unverified";
  const sizingHold = profile.inventoryOnly
    ? { code: "inventory_only" as const, profile: profile.id, message: "Inventory only. Verify loads and choose a sizing profile before selecting equipment." }
    : undefined;
  if (sizingHold) notes.push(sizingHold.message);
  if (unverified) notes.push(`${profile.label} is not yet checked against its source: ${profile.verification.note}`);
  return {
    profile: { id: profile.id, version: profile.version, label: profile.label },
    loadUnit: profile.loadUnit,
    demandUnit: demandUnitOf(profile),
    rows,
    connected,
    demand,
    continuous,
    ...(sizingHold ? { sizingHold } : {}),
    sizing: sizingHold ? null : demand + continuous * (profile.continuous.factor - 1),
    omitted,
    facts: usedFacts,
    notes,
    unverified,
  };
}

/** One change a project or firm makes to a profile it otherwise keeps, and why. */
export interface DemandProfileOverride {
  /** The key of a class line (give `rule`) or of a largest-unit adder (give `factor`). */
  readonly line: string;
  readonly rule?: DemandRule;
  readonly factor?: number;
  /** Why, in the engineer's words. Printed with the line. */
  readonly reason: string;
  /** Who decided ("J. Rivera, PE"). */
  readonly by?: string;
}

// Check metadata before looking up lines. The resulting profile validates rule depth, shape and units.
const storedChange = z.object({
  inventoryOnly: z.boolean().optional(),
  id: z.string().max(L.key), label: text, version: short,
  overrides: z.array(z.object({ line: short, reason: z.string().max(L.text), by: z.string().max(L.text).optional() })).max(L.lines),
});

const DERIVED_KEYS = new Set(["id", "label", "version", "base", "overrides", "inventoryOnly"]);

/**
 * What is wrong with the shape of a derived profile (`base` and `overrides`),
 * in words; none when it is well formed. The one check a model, a firm
 * library and the form run when a derived profile is saved or loaded. Whether
 * the base exists and has the lines named is decided where the profile is
 * used (`overrideDemandProfile`), because the base can change.
 */
export function derivedDemandProfileProblems(stored: unknown): string[] {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return ["the profile is not an object"];
  const p = stored as Readonly<Record<string, unknown>>;
  const problems: string[] = [];
  const word = (value: unknown, max: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= max;
  for (const k of Object.keys(p)) if (!DERIVED_KEYS.has(k)) problems.push(`a derived profile has no "${k.slice(0, 40)}": it keeps id, label, version, base, inventoryOnly and overrides, and takes everything else from its base`);
  if (p.inventoryOnly !== undefined && typeof p.inventoryOnly !== "boolean") problems.push("inventoryOnly must be true or false");
  if (!word(p.id, L.key)) problems.push(`the profile needs an id (at most ${L.key} characters)`);
  if (!word(p.label, L.text)) problems.push(`the profile needs a label (at most ${L.text} characters)`);
  if (!word(p.version, L.key)) problems.push(`the profile needs a version (at most ${L.key} characters)`);
  if (!word(p.base, L.key)) problems.push("a derived profile names the profile it starts from (base)");
  else if (p.base === p.id) problems.push("a derived profile can't start from itself");
  if (!isReadonlyArray(p.overrides)) return [...problems, "a derived profile lists its overrides (an empty list changes nothing)"];
  if (p.overrides.length > L.lines) return [...problems, `a derived profile has at most ${L.lines} overrides`];
  const overridden = new Set<string>();
  for (const raw of p.overrides) {
    const o = (typeof raw === "object" && raw !== null ? raw : {}) as Readonly<Record<string, unknown>>;
    if (!word(o.line, L.key)) {
      problems.push("an override names no line");
      continue;
    }
    if (overridden.has(o.line)) problems.push(`${o.line} is overridden twice`);
    overridden.add(o.line);
    if (!word(o.reason, L.text)) problems.push(`the override of ${o.line} gives no reason (at most ${L.text} characters)`);
    if (o.by !== undefined && (typeof o.by !== "string" || o.by.length > L.text)) problems.push(`the override of ${o.line}: who decided (by) is text of at most ${L.text} characters`);
    const hasRule = o.rule !== undefined;
    const hasFactor = o.factor !== undefined;
    if (hasRule === hasFactor) problems.push(`the override of ${o.line} gives ${hasRule ? "both a rule and a factor" : "neither a rule nor a factor"}: a class line takes a rule, a largest-unit adder takes a factor`);
    else if (hasFactor && !(typeof o.factor === "number" && Number.isFinite(o.factor))) problems.push(`the override of ${o.line}: the factor must be a finite number`);
    else if (hasRule && (ruleTooDeep(o.rule) || !rule.safeParse(o.rule).success)) problems.push(`the override of ${o.line}: its rule is not one the evaluator reads`);
  }
  return problems;
}

/** What a derived profile changes: its own identity and the lines it departs on. */
export interface DemandProfileChange {
  readonly inventoryOnly?: boolean;
  readonly id: string;
  readonly label: string;
  readonly version: string;
  readonly overrides: readonly DemandProfileOverride[];
}

/**
 * A profile with a project's or firm's overrides laid over it. The result is
 * a new profile with its own id, marked as a firm decision (it stays
 * unverified when its base is), and each changed line cites the reason
 * instead of the clause it replaced. An override with no reason, or of a
 * line the profile doesn't have, is refused.
 */
export function overrideDemandProfile(base: DemandProfile, change: DemandProfileChange): DemandProfile {
  assertDemandProfile(base);
  // A change can arrive as plain data from a script or a stored record, so its shape is checked in words before it is read.
  const worded = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  if (!worded(change?.id) || change.id === base.id) throw new DemandProfileError("An overridden profile needs an id of its own.");
  if (!worded(change.label) || !worded(change.version)) throw new DemandProfileError(`The overridden profile ${change.id} needs a label and a version.`);
  if (!isReadonlyArray(change.overrides)) throw new DemandProfileError(`The overridden profile ${change.id} needs a list of overrides.`);
  for (const o of change.overrides) {
    if (!worded(o?.line)) throw new DemandProfileError(`An override of ${base.label} doesn't name its line. Its lines: ${base.lines.map((l) => l.key).join(", ")}.`);
    if (!worded(o.reason)) throw new DemandProfileError(`The override of ${o.line} gives no reason. Say why the line departs from ${base.label}.`);
  }
  const parsed = storedChange.safeParse(change);
  if (!parsed.success) throw new DemandProfileError(`Invalid demand profile change: ${parsed.error.issues.map((issue) => issue.path.join(".") || "change").join(", ")}.`);
  const byLine = new Map<string, DemandProfileOverride>();
  for (const o of change.overrides) {
    const target = base.lines.find((l) => l.key === o.line);
    if (!target) throw new DemandProfileError(`${base.label} has no line ${o.line}. Its lines: ${base.lines.map((l) => l.key).join(", ")}.`);
    if (target.kind === "noncoincident") throw new DemandProfileError(`${o.line} is a noncoincident line; only a class line's rule or an adder's factor can be overridden.`);
    if (target.kind === "largest_adder" ? o.factor === undefined || o.rule !== undefined : o.rule === undefined || o.factor !== undefined) {
      throw new DemandProfileError(target.kind === "largest_adder" ? `${o.line} is a largest-unit adder: give the override a factor, not a rule.` : `${o.line} is a class line: give the override a rule, not a factor.`);
    }
    if (byLine.has(o.line)) throw new DemandProfileError(`${o.line} is overridden twice.`);
    byLine.set(o.line, o);
  }
  const lines = base.lines.map((line): DemandLine => {
    const o = byLine.get(line.key);
    if (!o || line.kind === "noncoincident") return line;
    const decided: DemandProfileCite[] = [{ source: "design_criteria", code: change.label, edition: null, clause: `version ${change.version}, override of ${base.label}`, detail: `${o.reason.trim()}${o.by ? ` (${o.by.trim()})` : ""}` }];
    if (line.kind === "largest_adder") return { ...line, factor: o.factor!, cite: decided };
    const { basis: _generated, ...rest } = line;
    return { ...rest, rule: o.rule!, cite: decided };
  });
  const out: DemandProfile = { ...base, ...(change.inventoryOnly ? { inventoryOnly: true } : {}), id: change.id, label: change.label, version: change.version, verification: { status: base.verification.status === "unverified" ? "unverified" : "firm", note: `Overrides ${[...byLine.keys()].join(", ")} of ${base.label} (${base.version}).${base.verification.status === "unverified" ? ` The base profile is itself unverified: ${base.verification.note}` : ""}` }, lines };
  const problems = validateDemandProfile(out);
  if (problems.length > 0) throw new DemandProfileError(`That override can't be used: ${problems.join("; ")}.`);
  return out;
}
