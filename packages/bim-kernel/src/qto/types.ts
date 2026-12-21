import { defineExtensionPoint } from "../packs/contract";
import type { BimElement, ModelElementBase } from "../types";

/**
 * Quantities, classification, construction stages and the cost slots
 * (contract 1.4.0, lane Q). Cost flows developer → contractor → subs and
 * everyone between, and every party's numbers are commercially private, so
 * the shared model holds **quantities, never money**. A party's prices live
 * with that party and are multiplied by the model's quantities in the
 * reader's process only (`COST_SOURCE_POINT`).
 */

/** Peers read and store `classification` on types and instances. */
export const QTO_CLASSIFICATION_FEATURE = "qto:classification";
/** Peers read and store `construction_stage` records and the stage on elements. */
export const CONSTRUCTION_STAGES_FEATURE = "construction:stages";

// ── Measure rules ──────────────────────────────────────────────────────────

export const KNOWN_MEASURE_KINDS = ["length", "area", "volume", "count", "mass"] as const;
export type MeasureKind = (typeof KNOWN_MEASURE_KINDS)[number] | (string & {});

export interface MeasureDef {
  /** `qto.<name>` derived parameter key ("qto.length", "qto.area_net"). */
  readonly key: string;
  readonly kind: MeasureKind;
  /** bim-units code the value is in ("m", "m2", "m3", "ea", "kg"). */
  readonly unit: string;
  /** What it is measured from, in plain words ("centreline length", "face area net of openings"). */
  readonly from: string;
  /** Column heading words ("Length", "Net face area"). Absent: from the key. */
  readonly label?: string;
  /** The measure a change list leads with for this class (a wall's length, a door's count). Absent: not primary. */
  readonly primary?: boolean;
}

/**
 * How a class measures itself (v1): length of runs and walls, areas, volume,
 * count, mass from type parameters. A rule reads only the element and the
 * elements it names in `reads` (incremental: a measure re-runs when one of
 * those changes).
 */
export interface MeasureRuleDef {
  readonly id: string;
  readonly label: string;
  /** Element kinds it measures. */
  readonly kinds?: readonly string[];
  /** Class ids it measures (an explicit class wins over a kind). */
  readonly classes?: readonly string[];
  /** Whether slab geometry contributes to building floor area. Omitted for ordinary floors and non-slabs. */
  readonly countsAsFloorArea?: boolean;
  readonly measures: readonly MeasureDef[];
  /** Values by measure key; a measure it can't take is left out. */
  measure(element: BimElement, elements: Readonly<Record<string, BimElement>>): Readonly<Record<string, number>>;
  /** Other elements a measure of `element` read (hosted openings for a wall's net area). */
  reads?(element: BimElement, elements: Readonly<Record<string, BimElement>>): readonly string[];
  /** Narrows `kinds` / `classes` further (a rule for one service's links). Absent: every element they name. */
  appliesTo?(element: BimElement, elements: Readonly<Record<string, BimElement>>): boolean;
  /** A size or material its quantities also group by (`2" copper`, `#4 CU`). Absent: no such group. */
  sizeGroup?(element: BimElement, elements: Readonly<Record<string, BimElement>>): string | null;
}

export const MEASURE_RULE_POINT = defineExtensionPoint<MeasureRuleDef>({
  id: "kernel.measure_rule",
  version: 1,
  label: "Measure rules",
  idOf: (rule) => rule.id,
});

// ── Classification ─────────────────────────────────────────────────────────

/**
 * A code system (v1): a firm's own cost codes first, standard lists only
 * where the firm holds the right to use them (product owner decision 5). The kernel
 * bundles no licensed tables; codes arrive as the provider's data.
 */
export interface ClassificationSystemDef {
  /** `firm:cost_codes`, a pack's `acme.cost_codes`. */
  readonly id: string;
  readonly label: string;
  readonly version: string;
  /** Who may use it and under what licence, in plain words. */
  readonly licenceNote: string;
  /** The provider's codes, when it ships them. Absent: any code is accepted and named as given. */
  readonly codes?: readonly { readonly code: string; readonly label: string }[];
}

export const CLASSIFICATION_POINT = defineExtensionPoint<ClassificationSystemDef>({
  id: "kernel.classification",
  version: 1,
  label: "Classification systems",
  idOf: (system) => system.id,
});

/** One code on a type or an instance. An instance's code for a system wins over its type's. */
export interface ClassificationAssignment {
  readonly system: string;
  readonly code: string;
}

// ── Construction stages (record kind `construction_stage`) ─────────────────

/** Standard CPM dependency relationship between construction stages or milestones. */
export type StageDependencyType = "FS" | "SS" | "FF" | "SF";

/** A predecessor link on a construction stage with optional lag (positive) or fast-track lead (negative) in calendar days. */
export interface StageDependency {
  readonly predecessorId: string;
  readonly type: StageDependencyType;
  /** Calendar days: positive = lag (e.g. +7d cure), negative = lead (e.g. -10d overlap). Default 0. */
  readonly lagDays?: number;
}

/** One discontinuous work window inside a split construction stage (e.g. rough-in → procurement hold → trim). */
export interface StageSegment {
  readonly start: string;
  readonly finish: string;
  readonly label?: string;
}

/** A stage of construction or schedule milestone: work areas, classes, optional parent design phase, CPM dependencies, baseline, and planned dates. Never changes a design value. */
export interface ConstructionStageBody {
  readonly name: string;
  /** Sort order. */
  readonly order: number;
  /** `"task"` (default) spans start→finish; `"milestone"` is a zero-duration diamond at `plannedStart`. */
  readonly kind?: "task" | "milestone";
  /** Optional parent Design Phase (`phase` element id) that this construction stage sequences. */
  readonly phaseId?: string;
  /** Zones that are its work areas. */
  readonly zoneIds?: readonly string[];
  /** Classes built in it. */
  readonly classIds?: readonly string[];
  /** ISO 8601 dates. */
  readonly plannedStart?: string;
  readonly plannedFinish?: string;
  /** Optional pinned baseline dates for slippage / ahead-of-schedule variance comparison. */
  readonly baselineStart?: string;
  readonly baselineFinish?: string;
  /** Explicitly recorded progress (0..100). Never inferred from styling or geometry. */
  readonly percentComplete?: number;
  /** Predecessor links (`FS`/`SS`/`FF`/`SF`) with optional calendar-day lag/lead. */
  readonly dependencies?: readonly StageDependency[];
  /** Optional discontinuous work segments for split tasks (procurement holds, weather stops, phased restarts). */
  readonly segments?: readonly StageSegment[];
  /** Unified Record Bedrock fields: public notes, party-scoped private notes, cross-record links, document evidence, and temporal reliance. */
  readonly publicNote?: string;
  readonly privateNotes?: readonly import("../graph/record-bedrock").PartyPrivateNote[];
  readonly links?: readonly import("../graph/record-bedrock").RecordLink[];
  readonly evidence?: readonly import("../graph/document-evidence").DocumentEvidenceAnchor[];
  readonly reliance?: import("../validity").Reliance;
}

export interface ConstructionStageElement extends ModelElementBase {
  readonly kind: "construction_stage";
  readonly stage: ConstructionStageBody;
  readonly schemaVersion?: number;
}

// ── Cost slots (reserved; no prices are built in round 7) ──────────────────

export const KNOWN_COST_PARTIES = ["developer", "gc", "sub", "design_firm", "supplier", "lender"] as const;
export type CostPartyKind = (typeof KNOWN_COST_PARTIES)[number] | (string & {});

export interface CostParty {
  readonly kind: CostPartyKind;
  /** The company, as its host names it. */
  readonly id: string;
  readonly label: string;
}

export const KNOWN_COST_BASES = ["estimate", "budget", "contract", "change_order", "actual"] as const;
export type CostBasis = (typeof KNOWN_COST_BASES)[number] | (string & {});

/** AACE / AEC estimate maturity level (schematic pro forma -> systems -> detailed CSI -> contractor bid -> GMP/SOV). */
export const KNOWN_COST_BASIS_LEVELS = ["schematic_assembly", "systems", "detailed_line", "contractor_bid", "gmp_sov"] as const;
export type CostBasisLevel = (typeof KNOWN_COST_BASIS_LEVELS)[number] | (string & {});

/** Money in the reader's process only: an amount in minor units (cents) and an ISO 4217 currency code. Never stored in the model. */
export interface Money {
  readonly minor: number;
  readonly currency: string;
}

/** Labor productivity and crew rate per unit of measure (e.g., 0.85 crew-hr/ft at $115/hr). */
export interface LaborRateComponent {
  readonly hoursPerUnit: number;
  readonly ratePerHour: Money;
  readonly crew?: string;
}

/**
 * Industry-standard direct + indirect cost breakdown per unit of measure
 * (Material / Labor / Equipment / Subcontract + Indirects & OH&P percentages).
 * Optional so simple flat-rate price books remain concise while detailed
 * RSMeans, union-labor, and GC bid books expose full cost build-up.
 */
export interface CostRateBreakdown {
  readonly material?: Money;
  readonly labor?: LaborRateComponent;
  readonly equipment?: Money;
  readonly subcontract?: Money;
  /** General conditions / indirects percentage applied to direct cost (0–100). */
  readonly indirectPct?: number;
  /** Contractor overhead & profit / fee percentage applied to subtotal (0–100). */
  readonly markupPct?: number;
}

export type CostVisibility = { readonly kind: "party_only" } | { readonly kind: "shared_with"; readonly parties: readonly string[] };

/** Who owns a number (every cost line and every derived total). */
export interface CostProvenance {
  readonly ownedBy: { readonly party: string; readonly person?: string };
  readonly source: string;
  /** ISO 8601. */
  readonly date: string;
}

export interface CostRate {
  /** Classification code this rate targets; omit when targeting by native selector (`classId`, `groupKey`, `typeId`, etc.). */
  readonly classification?: ClassificationAssignment;
  /** Native class id selector (e.g. `"acme.partition"`). Matches lines whose `classId` or `group.key` (`"class:<id>"`) matches. */
  readonly classId?: string;
  /** Exact takeoff group key selector (e.g. `"class:acme.partition"`, `"type:t-1hr"`, `"kind:opening"`). */
  readonly groupKey?: string;
  readonly stageId?: string;
  readonly typeId?: string;
  /** Optional size/material group filter (matches `TakeoffTotal.sizeGroup`). */
  readonly sizeGroup?: string;
  /** Optional system record id filter (matches `TakeoffTotal.systemId`). */
  readonly systemId?: string;
  /** Optional system kind filter (matches `TakeoffTotal.systemKind`). */
  readonly systemKind?: string;
  /** Price per one unit of `measure` (all-in unit rate). */
  readonly unitRate: Money;
  /** Optional industry-standard unit cost build-up (material, labor hours/crew, equipment, subcontract, indirects & OH&P). */
  readonly breakdown?: CostRateBreakdown;
  readonly description?: string;
  /** The `qto.*` measure it prices. */
  readonly measure: string;
  /** bim-units code of one unit of the measure. */
  readonly per: string;
  readonly provenance: CostProvenance;
}

/**
 * A party's price source (v1/v2). The kernel multiplies its own quantities by a
 * bound rate snapshot in the reader's process; money never enters model
 * state, changesets or the model server. Any external costing standard
 * (UniFormat II, CSI MasterFormat, RSMeans, regional union labor, GC bid book)
 * swaps cleanly via `COST_SOURCE_POINT`.
 */
export interface CostSourceDef {
  readonly id: string;
  readonly party: CostParty;
  readonly basis: CostBasis;
  /** Optional estimate maturity level (schematic pro forma -> detailed line -> contractor bid -> GMP SOV). */
  readonly basisLevel?: CostBasisLevel;
  readonly currency: string;
  readonly effectiveDate: string;
  readonly visibility: CostVisibility;
  rates(): readonly CostRate[];
}

export const COST_SOURCE_POINT = defineExtensionPoint<CostSourceDef>({
  id: "kernel.cost_source",
  version: 1,
  label: "Cost sources",
  idOf: (source) => source.id,
});

/** A change order points at a scenario or a revision range; its quantity delta is computed, never typed. Reserved shape. */
export interface ChangeOrderLink {
  readonly id: string;
  readonly party: string;
  readonly scenarioId?: string;
  readonly fromRevision: number;
  readonly toRevision: number;
  readonly status: "draft" | "submitted" | "approved" | "rejected" | (string & {});
}

/**
 * Names reserved for later cost-source records (round 8+): pro forma and
 * feasibility inputs, budgets, draws and pay applications. Nothing reads or
 * writes them in round 7.
 */
/**
 * Round 11 D3a, reserved: a money amount two parties agreed (a change order's price, a pay
 * application's period). It lives in the parties' shared cost record, never in the model, and no
 * model command accepts it; it cites the model facts it rests on so anyone can re-derive the
 * quantities. Read shape only.
 */
export interface AgreedAmountRef {
  readonly parties: readonly [string, string];
  readonly subject: { readonly kind: "change_order" | "pay_application" | (string & {}); readonly id: string };
  readonly amount: Money;
  readonly cites: { readonly deltaDigest?: string; readonly gateDigest?: string; readonly priceBookVersion?: string };
  readonly agreedAt: string;
}

export const RESERVED_COST_RECORD_NAMES = ["pro_forma_input", "budget", "draw", "pay_application", "schedule_of_values"] as const;
