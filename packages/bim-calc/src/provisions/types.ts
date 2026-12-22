// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

/**
 * A code's provisions as data, for any trade.
 *
 * A provision set is one edition of one code: its numbers (`parameters`),
 * its tables, values worked out from them (`derived`), the exceptions a
 * designer can claim, and the provisions, each a list of cases. Every
 * condition is a formula in the MutinyBIM formula language, checked for units
 * when the set is saved and never run as code. An amended set names its
 * `base` and lists what changes, each change with its reason, so a state or
 * city amendment stays linked to the edition it departs from.
 *
 * What a formula may read about the thing being checked (a unit's capacity,
 * a room's area) is the trade's `ProvisionVocabulary`. Nothing here names a
 * trade, a code or a place.
 *
 * Numbers, short labels and the author's own words only. Never a code's text.
 */

const NAME = /^[a-z][a-z0-9_]*$/;
const PATH = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const name = z.string().regex(NAME, "use lower case letters, digits and underscores, starting with a letter").max(60);
const words = (max: number) => z.string().trim().min(1).max(max);
const unit = z.string().trim().min(1).max(20);
const formula = words(1200);
/** A formula reads these as `{param.x}`, `{derived.x}`, `{result.x}`, `{claim.group.name}`, and any fact by its own name. `{stated.<fact>}` says whether a fact is known, and `{none.x}` whether a derived table cell is "none". */
const scalar = z.union([z.number().finite(), z.string().max(200), z.boolean()]);

/** The id of a set: what a script asks for and a project records. */
export const provisionSetIdSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]*$/i, "use letters, digits, dots, dashes and underscores").max(80);

const parameterSchema = z.strictObject({ name, label: words(160).optional(), value: scalar, unit: unit.optional(), section: words(160).optional() });

const cell = z.union([z.number().finite(), z.string().max(200), z.boolean(), z.null()]);

const tableSchema = z.strictObject({
  name,
  label: words(160).optional(),
  /** `floor`: the row with the largest key at or below the value looked up. Without a unit the keys are text. */
  key: z.strictObject({ unit: unit.optional(), match: z.enum(["exact", "floor"]) }),
  /** For a table read by row and column: how a column's `at` is matched. */
  across: z.strictObject({ unit: unit.optional(), match: z.enum(["exact", "floor"]) }).optional(),
  columns: z.array(z.strictObject({ name, at: z.union([z.number().finite(), z.string().max(80)]).optional(), unit: unit.optional() })).min(1).max(40),
  /**
   * Each row: the key, then one cell per column. `"none"` is a cell the code
   * leaves out on purpose ("not required"); `null` is one nobody has filled
   * in, so what reads it is unknown, never passed.
   */
  rows: z.array(z.array(cell).min(2).max(41)).min(1).max(400),
  section: words(160).optional(),
});

const derivedSchema = z
  .strictObject({
    name,
    label: words(160).optional(),
    /** A formula. */
    value: formula.optional(),
    /** One table cell. `row` and `across` are formulas; `column` names a column of a table that isn't read across. */
    cell: z.strictObject({ table: name, row: formula, column: name.optional(), across: formula.optional() }).optional(),
    /** Whether any related row meets the condition: yes, no, or unknown when a row that could decide it can't be read. */
    any: z.strictObject({ in: name, when: formula }).optional(),
    /** Added up over everything in the check, for `overall` provisions. `{least.x}` and `{most.x}` bound it while something isn't stated. Amounts are zero or more. */
    sum: z.strictObject({ of: formula, when: formula.optional() }).optional(),
    /** The unit the value is worked out and shown in. */
    unit: unit.optional(),
  })
  .refine((d) => [d.value, d.cell, d.any, d.sum].filter((v) => v !== undefined).length === 1, "give one of value, cell, any or sum");

/** A value the trade's vocabulary doesn't have: read from the checked thing's own parameter of that name, or from the project. */
const factSchema = z.strictObject({
  name,
  of: z.enum(["item", "project"]),
  label: words(160),
  type: z.enum(["quantity", "text", "boolean"]),
  unit: unit.optional(),
});

const exceptionSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9_]*$/, "write it as group:name, in lower case").max(100),
  label: words(400),
  section: words(160).optional(),
  /** The provisions it releases when claimed. Empty: only formulas read it (`{claim.<group>.<name>}`). */
  releases: z.array(name).max(60),
});

const caseOf = <const T extends readonly [string, ...string[]]>(answers: T) =>
  z.strictObject({
    /** The condition. Left out: always. The first case that is true answers. */
    when: formula.optional(),
    then: z.enum(answers),
    /** An exception the stated values must show: not taken when they are missing. Only for `not_required`, so it never makes an answer easier. */
    must_show: z.boolean().optional(),
    /** The author's own words. `{unit.supply_airflow}` prints a value. */
    reason: words(600).optional(),
    section: words(200).optional(),
  });

const provisionSchema = z.strictObject({
  id: name,
  label: words(160),
  /** A short name for warnings and lists. */
  short: words(80).optional(),
  section: words(200),
  /** Raise a check-rule warning when it is required and the product doesn't state it. */
  warn: z.boolean().optional(),
  cases: z.array(caseOf(["required", "not_required", "unknown"])).min(1).max(40),
  /** Whether the product provides it: a yes/no formula, or cases. Left out: a person confirms it. */
  provided: z.union([formula, z.array(caseOf(["yes", "no", "unknown"])).min(1).max(20)]).optional(),
  /** Said when the answer is unknown, after what is missing. */
  open: words(600).optional(),
  /** The values to show beside the answer. Default: every fact its formulas read. */
  inputs: z.array(z.string().regex(PATH).max(120)).max(30).optional(),
});

const identity = {
  schema: z.literal(1),
  id: provisionSetIdSchema,
  /** As it prints: "IECC 2021 C403". */
  label: words(120),
  version: words(40).optional(),
  /** What a project's code record calls it: "IECC". */
  instrument: words(80).optional(),
  edition: words(40).optional(),
  /** Where it was adopted, when it holds that place's amendments. */
  jurisdiction: words(120).optional(),
  /** Where the numbers were read, and when. */
  source: words(600).optional(),
};

const wholeSchema = z.strictObject({
  ...identity,
  instrument: words(80),
  edition: words(40),
  parameters: z.array(parameterSchema).max(300).default([]),
  tables: z.array(tableSchema).max(100).default([]),
  facts: z.array(factSchema).max(60).default([]),
  derived: z.array(derivedSchema).max(200).default([]),
  exceptions: z.array(exceptionSchema).max(200).default([]),
  provisions: z.array(provisionSchema).min(1).max(100),
  /** Provisions checked once over everything in the check (a building total). */
  overall: z.array(provisionSchema).max(40).default([]),
  /** What this set doesn't hold, printed with every result. */
  not_checked: z.array(words(200)).max(40).default([]),
});

const why = { reason: words(600), section: words(200).optional(), source: words(400).optional() };
const changeSchema = z.discriminatedUnion("change", [
  z.strictObject({ change: z.literal("parameter"), name, value: scalar, unit: unit.optional(), label: words(160).optional(), ...why }),
  /** Replaces the rows with these keys, and adds rows with new ones. */
  z.strictObject({ change: z.literal("rows"), table: name, rows: tableSchema.shape.rows, ...why }),
  z.strictObject({ change: z.literal("table"), table: tableSchema, ...why }),
  z.strictObject({ change: z.literal("fact"), fact: factSchema, ...why }),
  z.strictObject({ change: z.literal("derived"), derived: derivedSchema, ...why }),
  z.strictObject({ change: z.literal("exception"), exception: exceptionSchema, ...why }),
  z.strictObject({ change: z.literal("remove_exception"), id: words(100), ...why }),
  z.strictObject({ change: z.literal("provision"), provision: provisionSchema, scope: z.enum(["item", "overall"]).optional(), ...why }),
  z.strictObject({ change: z.literal("remove_provision"), id: name, ...why }),
]);

const amendedSchema = z.strictObject({ ...identity, base: provisionSetIdSchema, changes: z.array(changeSchema).max(300) });

/** What a model stores: a whole set, or one amended from another. */
export const storedProvisionSetSchema = z.union([amendedSchema, wholeSchema]);

export type ProvisionSet = z.output<typeof wholeSchema>;
export type AmendedProvisionSet = z.output<typeof amendedSchema>;
export type StoredProvisionSet = ProvisionSet | AmendedProvisionSet;
/** As an author writes one: the empty lists may be left out. */
export type ProvisionSetInput = z.input<typeof wholeSchema> | z.input<typeof amendedSchema>;
export type ProvisionChange = z.output<typeof changeSchema>;
export type Provision = z.output<typeof provisionSchema>;
export type ProvisionTable = z.output<typeof tableSchema>;
export type ProvisionDerived = z.output<typeof derivedSchema>;
export type ProvisionException = z.output<typeof exceptionSchema>;
export type ProvisionDeclaredFact = z.output<typeof factSchema>;

export const isAmendedProvisionSet = (s: StoredProvisionSet): s is AmendedProvisionSet => "base" in s;

/** Reads a set from outside: the set, or what is wrong with it in words. */
export function parseProvisionSet(raw: unknown): { readonly ok: true; readonly set: StoredProvisionSet } | { readonly ok: false; readonly problems: readonly string[] } {
  const amended = typeof raw === "object" && raw !== null && "base" in raw;
  const parsed = amended ? amendedSchema.safeParse(raw) : wholeSchema.safeParse(raw);
  if (parsed.success) return { ok: true, set: parsed.data };
  return { ok: false, problems: parsed.error.issues.slice(0, 20).map((i) => `${i.path.length > 0 ? `${i.path.join(".")}: ` : ""}${i.message}`) };
}

// ---------------------------------------------------------------- what a trade supplies

/** A value formulas can read about the thing checked. */
export interface ProvisionFact {
  /** `unit.supply_airflow`. */
  readonly name: string;
  readonly label: string;
  readonly type: "quantity" | "text" | "boolean";
  readonly unit?: string;
  /** What to state when it's missing: "the design supply airflow (supply_airflow_cfm)". Default: the label. */
  readonly ask?: string;
}

/** Rows related to the thing checked: the rooms a unit serves. Read in `any`, each field as `{room.area}`. */
export interface ProvisionRelation {
  readonly name: string;
  /** What one row is called in a formula: `room`. */
  readonly row: string;
  readonly ask: string;
  readonly fields: readonly ProvisionFact[];
}

export interface ProvisionVocabulary {
  readonly id: string;
  /** What one checked thing is called in a formula: `unit`. A set's own item facts read as `{unit.<name>}`. */
  readonly item: string;
  readonly facts: readonly ProvisionFact[];
  readonly relations?: readonly ProvisionRelation[];
}

export interface ProvisionValue {
  /** In the fact's unit. */
  readonly value: number | string | boolean;
  /** Where it came from. */
  readonly from?: string;
}

/** What is known about one thing. A fact left out is unknown. */
export interface ProvisionSubject {
  readonly values: Readonly<Record<string, ProvisionValue | undefined>>;
  /** Why a missing fact is missing, when the trade knows more than "not stated". */
  readonly missing?: Readonly<Record<string, string>>;
  /** Rows by relation; null or absent when they aren't known. */
  readonly related?: Readonly<Record<string, readonly { readonly label: string; readonly values: Readonly<Record<string, ProvisionValue["value"] | null>> }[] | null>>;
  /** Exceptions claimed, by id. */
  readonly claims?: readonly string[];
}

export type ProvisionRequirement = "required" | "not_required" | "unknown";
export type ProvisionProvided = "yes" | "no" | "unknown";

export interface ProvisionResult {
  readonly id: string;
  readonly label: string;
  readonly short: string;
  readonly warn: boolean;
  /** Whether the code asks for it here. */
  readonly requirement: ProvisionRequirement;
  /** Whether the product states it. */
  readonly provided: ProvisionProvided;
  readonly section: string;
  /** The values used, with where each came from. */
  readonly input: string;
  readonly reason: string;
  /** Local changes this answer rests on, each with its reason. */
  readonly amendments: readonly string[];
}
