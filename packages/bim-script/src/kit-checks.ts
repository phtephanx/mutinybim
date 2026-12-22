import { readSprinklered } from "./sprinklered";
import type { SprinkleredReport } from "@permitzip/bim-pack-architecture";
export type { ExitMeasurement, ExitWidthSpec, ExitWidthRow, ExitWidthReport } from "@permitzip/bim-pack-architecture";
import { evaluateExitWidth, type ExitWidthReport, type ExitWidthSpec } from "@permitzip/bim-pack-architecture";
import {
  checkOpenSpaceBoundaries, type OpenSpaceBoundariesSpec, type OpenSpaceBoundary, type OpenSpaceBoundariesResult,
  asStair, checkInsulationFit, checkInsulationPenetration, checkStairArrival, DOOR_CLEARANCE_RULES, STAIR_ARRIVAL_RULE,
  type DoorLandingBasis, type StairArrivalResult, type InsulationFitResult, type InsulationFitSpec,
  type InsulationPenetrationResult, type InsulationPenetrationSpec,
} from "@permitzip/bim-pack-architecture";
import { arrivalReadIssue, previousArrivalReaders } from "./stair-reads";
export type { DecisionReview } from "@permitzip/bim-lint";
import { DUPLICATE_PIPE_RULE, NEARBY_FAMILY_RULE, prepareClashDecision, type DecisionReview, ALL_RULES, findingId, findingOnLevel, LintEngine, activeLintRules, ruleOverrideProblems, type RuleParamValue, effectiveLintConfig, inspectLintRules, linkedIndexesFromSources, notCheckedWords, planRuleSettings, readLintConfig, ruleSettingSources, rulesFor, rulesTurnedOff, type RuleTurnedOff, type Finding, type LinkedRef, type RuleParamEntry, type RuleSettingPatch, type RuleSettingSource, type Ruleset, type Severity } from "@permitzip/bim-lint";
import {
  DEFAULT_SETTINGS,
  MAX_REFERENCE_TRIANGLES,
  referenceSurfaceContacts,
  ROUTING_ZONE_KINDS,
  buildHistoryGraph,
  collapseHistoryRows,
  compareRegisters,
  type CompareRegistersSpec,
  type RegisterComparison,
  type RegisterSide,
  elementValues,
  elementsOfKind,
  evaluateRoutingZones,
  hostIdOf,
  openEndsOf,
  recordsOfKinds,
  rebaseCommands as kernelRebaseCommands,
  resolveThreeWayMerge,
  routingZoneRuleProblems,
  elementLevel,
  surfaceBoundPlacement,
  threeWayMerge,
  threeWayMergeSettings,
  type BimElement,
  type BuildHistoryGraphInput,
  type CollapsedHistoryLayout,
  type Command,
  type DetectedRoutingZone,
  type ElementId,
  type HistoryGraph,
  type HistoryGraphEdge,
  type HistoryGraphNode,
  type LinkedSurfaceSource,
  type MergeResolution,
  type ModelSettings,
  type ModelState,
  type OpenEnd,
  type RebaseCommandsResult,
  type RoutingZoneAppliesTo,
  type RoutingZoneCitation,
  type RoutingZoneKind,
  type RoutingZoneLayer,
  type RoutingZoneReport,
  blockingInputs,
  type BlockedResultInput,
  type BlockingInputsReport,
  type RoutingZoneRule,
  type RoutingZoneSeverity,
  type RoutingZoneViolation,
  type RoutingZoneViolationCode,
  type SettingsMergeResult,
  type ThreeWayMerge,
} from "@permitzip/bim-kernel";
import { previewPlacementFindings } from "./duplicate-preview";
import { touchedScopeOf, touchedScopeWarning } from "./touched-scope";
import { measureIn, type Measure } from "@permitzip/bim-units";
import type { Point3Spec } from "./kit-documents";
import type { ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys, nearestOf } from "./option-keys";
import { ScriptReadError, sliceAsModel, sliceHoldsAll, type ModelSlice } from "./slice";
import { ScriptBuildError, comparingResults, onCompleteWorking, onUneditedInput, onWorking, onWorkingWithTouched, reportKeys, sliceOf } from "./working";
import { floorFinishCoverage } from "./floor-finish-coverage";
import { orphanRuns, type OrphanRunsOptions, type OrphanRunsReport } from "./kit-reachability";
import { whichChanged, type WhichChangedReport, type WhichChangedSpec } from "./which-changed";
import { evaluateBuildingCode, type BuildingCodeReport, type BuildingCodeSpec } from "./kit-building-code";
import { evaluateGroupedLint, type GroupedLintOptions, type GroupedLintReport } from "./grouped-lint";
export type { GroupedLintOptions, GroupedLintReport, LintFindingGroup, LintFindingSample, LintRuleCheck } from "./grouped-lint";

export type { OpenSpaceBoundariesSpec, OpenSpaceBoundary, OpenSpaceBoundariesResult };
export type { FloorFinishCoverage, FloorFinishCoverageSpec } from "./floor-finish-coverage";
export type { InsulationFitResult, InsulationFitSpec, InsulationPenetrationResult, InsulationPenetrationSpec };

/**
 * `checks`: the coordination check (clashes, clearances, documents) on the
 * model as the script has it so far, the same engine and rules the
 * Coordination panel and bim_lint_check run. Read only: a script decides
 * what to move and sends it with `ctx.edit`. When linked reference models
 * are attached to the run, clashes and clearances against linked obstacles
 * are checked by default (`includeLinked: false` disables them).
 */

export const CLASH_TYPES = ["hard", "self", "soft", "clearance", "dedicated_space", "ceiling", "placement", "connectors", "junctions", "structure", "door_clearance", "drawings", "duplicates", "nearby_family"] as const;
export type ClashType = (typeof CLASH_TYPES)[number];

/** An absent stair has no marker. */
export type StairArrivalCheck = Omit<StairArrivalResult, "point"> & { readonly point?: StairArrivalResult["point"] };

export const CLASH_DETAIL_LEVELS = ["summary", "compact", "full"] as const;
export type ClashDetailLevel = (typeof CLASH_DETAIL_LEVELS)[number];

export const CLASH_SCOPES = ["touched", "level", "all"] as const;
export type ClashScope = (typeof CLASH_SCOPES)[number];

/** The severities a clash check keeps, worst first (`minSeverity` / `min_severity`). */
export const CLASH_SEVERITIES = ["error", "warning", "info"] as const satisfies readonly Severity[];

/** Words people send for a severity, and the severity each means. */
const SEVERITY_WORDS: Readonly<Record<string, Severity>> = {
  critical: "error", severe: "error", high: "error", major: "error", fatal: "error", blocking: "error", errors: "error",
  medium: "warning", moderate: "warning", minor: "warning", warn: "warning", warnings: "warning",
  low: "info", note: "info", notice: "info", information: "info", informational: "info", all: "info",
};

/** Words people send for a scope, and the scope each means. */
const SCOPE_WORDS: Readonly<Record<string, ClashScope>> = {
  changed: "touched", change: "touched", changes: "touched", edited: "touched", edits: "touched", modified: "touched",
  new: "touched", created: "touched", preview: "touched", diff: "touched", touch: "touched", mine: "touched",
  floor: "level", storey: "level", story: "level", levels: "level",
  model: "all", whole: "all", everything: "all", entire: "all", full: "all", global: "all", any: "all",
};

const SCOPE_MEANS: Readonly<Record<ClashScope, string>> = {
  touched: "what the script edited and what depends on it",
  level: "every finding on the level",
  all: "the whole model",
};

const alias = <T extends string>(words: Readonly<Record<string, T>>, key: string) => Object.hasOwn(words, key) ? words[key] : undefined;
const listed = (xs: readonly string[]) => xs.map((x) => `"${x}"`).join(", ");

/**
 * Why a clash check's `scope`, `minSeverity`, `types` or `detail` isn't one it
 * takes, in words that name the values it does take and the nearest one meant
 * ("hard" is a clash type, not a severity: did you mean min_severity: "error",
 * or types: ["hard"]?), or null when every value given is valid. `keys`
 * "tool" spells the fields as `bim_run_script`'s `clashes` option does
 * (`min_severity`); "script" as `checks.clashes` does (`minSeverity`).
 */
export function clashOptionsIssue(spec: { readonly scope?: unknown; readonly minSeverity?: unknown; readonly types?: unknown; readonly detail?: unknown }, keys: "tool" | "script" = "script"): string | null {
  const sev = keys === "tool" ? "min_severity" : "minSeverity";
  const problems: string[] = [];
  const word = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  if (spec.minSeverity !== undefined && !(CLASH_SEVERITIES as readonly unknown[]).includes(spec.minSeverity)) {
    const given = word(spec.minSeverity);
    const head = `${sev} is the lowest severity to keep: ${listed(CLASH_SEVERITIES)}; ${JSON.stringify(spec.minSeverity)} isn't one.`;
    const asType = (CLASH_TYPES as readonly string[]).includes(given) ? given : null;
    const meant = alias(SEVERITY_WORDS, given) ?? nearestOf(given, CLASH_SEVERITIES);
    if (asType) problems.push(`${head} "${asType}" is a clash type, not a severity. Did you mean ${sev}: "error", or types: ["${asType}"]?`);
    else problems.push(`${head}${meant ? ` Did you mean ${sev}: "${meant}"?` : ""}`);
  }
  if (spec.scope !== undefined && !(CLASH_SCOPES as readonly unknown[]).includes(spec.scope)) {
    const given = word(spec.scope);
    const meant = alias(SCOPE_WORDS, given) ?? nearestOf(given, CLASH_SCOPES);
    problems.push(`scope is ${CLASH_SCOPES.map((s) => `"${s}" (${SCOPE_MEANS[s]})`).join(", ")}; ${JSON.stringify(spec.scope)} isn't one.${meant ? ` Did you mean scope: "${meant}"?` : ""}`);
  }
  if (spec.types !== undefined) {
    const list = Array.isArray(spec.types) ? spec.types : [spec.types];
    for (const t of list) {
      if ((CLASH_TYPES as readonly unknown[]).includes(t)) continue;
      const given = word(t);
      const asSeverity = (CLASH_SEVERITIES as readonly string[]).includes(given) ? given : (alias(SEVERITY_WORDS, given) ?? null);
      const meant = nearestOf(given.replace(/s$/, ""), CLASH_TYPES) ?? nearestOf(given, CLASH_TYPES);
      const hint = asSeverity ? ` "${given}" is a severity: did you mean ${sev}: "${asSeverity}"?` : meant ? ` Did you mean "${meant}"?` : "";
      problems.push(`types takes ${listed(CLASH_TYPES)}; ${JSON.stringify(t)} isn't one.${hint}`);
      break;
    }
    if (!Array.isArray(spec.types)) problems.push(`types is a list, e.g. types: [${JSON.stringify(spec.types)}].`);
  }
  if (spec.detail !== undefined && !(CLASH_DETAIL_LEVELS as readonly unknown[]).includes(spec.detail)) {
    const meant = nearestOf(word(spec.detail), CLASH_DETAIL_LEVELS);
    problems.push(`detail is ${listed(CLASH_DETAIL_LEVELS)}; ${JSON.stringify(spec.detail)} isn't one.${meant ? ` Did you mean detail: "${meant}"?` : ""}`);
  }
  return problems.length > 0 ? problems.join(" ") : null;
}

// These checks require a named top/base surface or end join. Geometric checks can run independently.
const WALL_ATTACHMENT_RULES = ["wall-junction-target", "wall-junction-coverage", "wall-junction-base-target", "wall-junction-clearance", "wall-floor-junction-clearance", "wall-top-slab-clearance", "wall-end-junction"];

// These proximity reviews run only when requested by clash type or by the
// rule ID returned in a finding. Keep them out of ordinary coordination runs.
const PROXIMITY_REVIEWS = [DUPLICATE_PIPE_RULE, NEARBY_FAMILY_RULE];

const RULES_FOR_TYPE: Readonly<Record<ClashType, readonly string[]>> = {
  duplicates: ["duplicate-footprint", DUPLICATE_PIPE_RULE.id],
  nearby_family: [NEARBY_FAMILY_RULE.id],
  hard: ["clash-hard"],
  self: ["clash-self"],
  soft: ["clash-soft"],
  clearance: ["clearance-intrusion"],
  dedicated_space: ["dedicated-space-intrusion"],
  ceiling: ["duct-ceiling-clearance"],
  placement: ["outside-building", "floating-equipment", "buried-equipment", "no-host"],
  junctions: [...WALL_ATTACHMENT_RULES, "wall-top-structure-gap"],
  // "connector-open-end" is not a lint rule: one finding per open run end or free part connector, the
  // same ends checks.openEnds lists, so a connectors check never reports 0 while ends are open.
  connectors: ["connector-touching-not-joined", "connector-shape-size-mismatch", "connector-end-type-mismatch", "connector-service-mismatch", "connector-open-end"],
  // Add-on rules join by their `coordinationGroup` (the Structural add-on's member clashes, bearing and beam ends on nothing).
  structure: [],
  // Contributed by the Architecture add-on (coordinationGroup "door_clearance"): Beams, MEP and components in a door's swing or landing
  // (architecture.door_clearance) or an exterior door's landing (architecture.exterior_door_landing).
  door_clearance: [],
  drawings: ["off-linked-drawing"],
};

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

export interface ClashCheckSpec {
  /** "coordination" (default: hard and soft clashes, clearances), "default", "documents" or "issue". */
  readonly ruleset?: Ruleset;
  /** Filter findings to specific clash categories ("hard", "self", "soft", "clearance", "dedicated_space", "ceiling", "placement", "connectors", "junctions", "structure": member against member, precast bearing and beam ends on nothing; "door_clearance": Beams, MEP and components in a door's swing or landing; "drawings": walls and columns off a linked CAD or vector PDF drawing; "duplicates": slabs or same-category parts on one footprint and same-service pipes run twice; "nearby_family": same-level parts of one family under 1 m apart). */
  readonly types?: readonly ClashType[];
  /** Minimum severity to include ("error", "warning", or "info"). */
  readonly minSeverity?: Severity;
  /** "touched" (edited elements, the placed parts of an edited part type, and junctions that depend on them), "level", or "all" (default for checks.clashes). */
  readonly scope?: ClashScope;
  /** One level's findings only (its name). */
  readonly level?: string;
  /**
   * Only findings near these elements: within the scope radius (10 ft by default) of each one,
   * plus findings that depend on them. Scattered ids never widen the check to the span between them.
   * A finding near an id need not name it (two other pipes crossing within 10 ft of it): set
   * `involving: true` to keep only the findings that name one of the ids.
   */
  readonly ids?: readonly string[];
  /**
   * With `ids`: keep only the findings that name one of them as an element (the panel and the duct
   * in its dedicated space), not every finding near them. Default false.
   */
  readonly involving?: boolean;
  /** Include clashes and clearances against attached references (default true). Closed linked roof
   * and slab faces can disprove a static clearance-intrusion bounds overlap. Review remaining linked depths in section. */
  readonly includeLinked?: boolean;
  /** Distance threshold for hard clashes and junction findings (default 1/2"). */
  readonly tolerance?: Measure;
  /** Minimum clearance between MEP services (default 1"). */
  readonly softClearance?: Measure;
  /** Minimum clearance to architecture/structure (default 2"). */
  readonly structureClearance?: Measure;
  /** Maximum findings to return: `checks.clashReport` default 20, `checks.clashes` default all; at most 1000 (`MAX_CLASH_FINDINGS`; a larger number is held to it and the report says so). */
  readonly maxFindings?: number;
  /** Rules to leave out. */
  readonly skipRules?: readonly string[];
  /**
   * Run these rules and no others (their ids, as `checks.rules` lists them). The check then costs
   * what those rules cost, so a code check on a large model fits inside a script run. With no
   * `ruleset` given, every rule set is searched ("issue"). A misspelt id is refused.
   */
  readonly onlyRules?: readonly string[];
  /**
   * Parameters for this check only, by rule id, over the firm's and the project's stored values (`checks.rules`
   * lists each rule's parameters). For example `{ "architecture.door_clearance": { code_basis: "IBC 1010.1.5" } }`.
   * A rule or parameter that doesn't exist, or a value of the wrong type or out of range, is refused.
   */
  readonly ruleParams?: Readonly<Record<string, Readonly<Record<string, RuleParamValue>>>>;
}

/** `checks.doorClearance`: which doors' clear floor to check, and how deep the landing is. */
export interface DoorClearanceSpec {
  /** Where the landing depth comes from: "IRC R311.3" (36 in., exterior doors; the default) or "IBC 1010.1.5" (44 in. under the 2021 code); "IBC 1010.1.5 Exception" (36 in.) for Groups R-3 and U and within individual R-2 units. Legacy "IBC 1010.1.6" also uses 44 in. */
  readonly codeBasis?: DoorLandingBasis;
  /** A landing depth of the project's own, from the wall face in the direction of travel (over the code basis's). */
  readonly landingDepth?: Measure;
  /** How far the landing reaches past each jamb beyond the door's width (default 3 in.). */
  readonly widthAllowance?: Measure;
  /** "touched" (what this script edited), "level" or "all" (default). */
  readonly scope?: ClashScope;
  readonly level?: string;
  readonly ids?: readonly string[];
  /** With ids, keep only findings naming one of those elements. Default false also includes nearby findings. */
  readonly involving?: boolean;
  /** Check doors in attached linked IFC models too (default true when any is attached). */
  readonly includeLinked?: boolean;
  readonly minSeverity?: Severity;
  /** Maximum findings to return (default 100, capped like checks.clashes). */
  readonly maxFindings?: number;
}

export interface ClashReportSpec extends ClashCheckSpec {
  /** Response verbosity: "summary" (counts only), "compact" (rule/severity/elements/level/message), or "full" (adds coordinates & fix hints). Default "compact". */
  readonly detail?: ClashDetailLevel;
}

export interface RawClashReportOptions {
  readonly scope?: ClashScope;
  readonly ruleset?: Ruleset;
  readonly types?: readonly ClashType[];
  readonly minSeverity?: Severity;
  readonly detail?: ClashDetailLevel;
  readonly level?: string;
  readonly ids?: readonly string[];
  readonly involving?: boolean;
  readonly includeLinked?: boolean;
  readonly toleranceIn?: number;
  readonly softClearanceIn?: number;
  readonly structureClearanceIn?: number;
  readonly maxFindings?: number;
  readonly skipRules?: readonly string[];
  readonly onlyRules?: readonly string[];
  readonly ruleParams?: Readonly<Record<string, Readonly<Record<string, RuleParamValue>>>>;
}

/** One check rule as `checks.rules` lists it: what it is, what it ships with, and what is in force on this model. */
export interface CheckRuleInfo {
  /** What `onlyRules` and `skipRules` take, and what a finding's `rule` says. */
  readonly id: string;
  /** Plain words: what it flags, with its code clause when it has one. */
  readonly title: string;
  /** The severity in force: the rule's own, unless the firm or the project set another. */
  readonly severity: Severity;
  /** The severity the rule ships with. */
  readonly defaultSeverity: Severity;
  readonly version: number;
  /** The rule's group ("coordination", "systems", "documents", an add-on's own name, ...). */
  readonly pack: string;
  /** "kernel" for a built-in rule, "addon" for one an add-on contributes. */
  readonly source: "kernel" | "addon";
  /** What it runs on: each element, each pipe or duct system, each document, or an edit. */
  readonly scope: "element" | "system" | "document" | "edit";
  /** The rule sets that run it, as shipped. */
  readonly rulesets: readonly Ruleset[];
  /** Whether the rule set asked about (`ruleset`, default "default") includes it. */
  readonly inRuleset: boolean;
  /** Whether it runs in that rule set on this model, after the stored settings. */
  readonly enabled: boolean;
  /** The stored layers that set something on it, lowest first; empty when it runs as shipped. */
  readonly setBy: readonly RuleSettingSource[];
  /** Each declared parameter: type, default, unit, range, description, and the value in force. */
  readonly parameters: readonly RuleParamEntry[];
  /** Where the limits it checks against are set when they are not its own parameters (another rule's settings, a script read), in plain words. */
  readonly limits?: string;
}

export interface CheckRulesSpec {
  /** Only rules whose id or title contains every word given ("vent", "trap arm", "IPC 912"). */
  readonly search?: string;
  /** Only rules this rule set runs; `enabled` is worked out for it. Absent: every rule, with `enabled` for "default". */
  readonly ruleset?: Ruleset;
  /** Only rules of this pack ("coordination", "systems", an add-on's namespace). */
  readonly pack?: string;
  /** Only these rule ids. */
  readonly ids?: readonly string[];
  /** Only rules the model's stored settings change. */
  readonly changedOnly?: boolean;
}

export interface CompactClashFinding {
  readonly rule: string;
  readonly severity: Severity;
  /** The elements the finding names, as on a full finding (`Finding.elementIds`). */
  readonly elementIds: readonly string[];
  /** The same list as `elementIds`, kept for scripts that read it. */
  readonly elements: readonly string[];
  readonly linked?: readonly LinkedRef[];
  readonly level: string;
  readonly message: string;
  /** What the rule reviewed when that is not a model element (a library code, a saved table, a pricing baseline); part of the finding's id. */
  readonly subject?: string;
  /** The severity the rule itself gave it, when a firm, project or session setting changed it. */
  readonly severityFrom?: Severity;
  /** Who changed that severity, lowest layer first. */
  readonly setBy?: readonly ("firm" | "project" | "session")[];
}

export interface ClashReport {
  readonly warning?: string;
  readonly scope: ClashScope;
  readonly detail: ClashDetailLevel;
  readonly total: number;
  readonly shown: number;
  readonly include_linked?: boolean;
  readonly linked_models?: number;
  readonly by_severity: { readonly error: number; readonly warning: number; readonly info: number };
  readonly by_rule: Readonly<Record<string, number>>;
  /** With `ids`: how the findings were narrowed ("near" or "involving" them), how many ids were given, and the ids the model doesn't have (they narrow nothing). */
  readonly ids?: { readonly match: "near" | "involving"; readonly given: number; readonly notFound?: readonly string[] };
  /** Rules this check skipped because the firm's or the project's stored settings turned them off, with who and why. Absent: none. */
  readonly turned_off?: readonly RuleTurnedOff[];
  /** Check types that could not run on part of the scope (e.g. walls with no named junction), so a 0 is not a pass. Absent: none. */
  readonly not_checked?: readonly ClashNotChecked[];
  readonly findings?: readonly (CompactClashFinding | Finding)[];
}

const IN_PER_MM = 1 / 25.4;

function inches(m: Measure, what: string): number {
  if (m.kind !== "length") throw new Error(`${what} is a length; the value given is a ${m.kind}.`);
  return measureIn(m, "mm") * IN_PER_MM;
}

const ALL_RULESETS: readonly Ruleset[] = ["default", "coordination", "documents", "issue"];

/** The rule sets that run each rule. */
function rulesetsByRule(): ReadonlyMap<string, readonly Ruleset[]> {
  const out = new Map<string, Ruleset[]>();
  for (const ruleset of ALL_RULESETS) {
    for (const rule of rulesFor(activeLintRules(), readLintConfig({ ruleset }))) {
      const list = out.get(rule.id);
      if (list) list.push(ruleset);
      else out.set(rule.id, [ruleset]);
    }
  }
  return out;
}

/**
 * The check rules, with what each flags and what is in force on `model`: the
 * firm's and the project's stored settings applied over what ships. One list
 * for every use: reading rule ids to name in `onlyRules`, and reading or
 * changing a rule's severity and parameters.
 */
export function listCheckRules(model: Pick<ModelState, "elements">, spec: CheckRulesSpec = {}): readonly CheckRuleInfo[] {
  const words = (spec.search ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 0);
  const sets = rulesetsByRule();
  const session = readLintConfig({ ruleset: spec.ruleset ?? "default" });
  const builtin = new Set(ALL_RULES.map((r) => r.id));
  const sources = ruleSettingSources(model, session);
  const only = spec.ids && spec.ids.length > 0 ? new Set(spec.ids) : null;
  const out: CheckRuleInfo[] = [];
  for (const e of inspectLintRules(activeLintRules(), effectiveLintConfig(model, session), builtin, sources)) {
    const rulesets = sets.get(e.id) ?? [];
    if (spec.ruleset && !rulesets.includes(spec.ruleset)) continue;
    if (only && !only.has(e.id)) continue;
    if (spec.pack && e.pack !== spec.pack) continue;
    if (spec.changedOnly && (e.setBy?.length ?? 0) === 0) continue;
    const text = `${e.id} ${e.title}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    out.push({
      id: e.id,
      title: e.title,
      severity: e.severity,
      defaultSeverity: e.defaultSeverity,
      version: e.version,
      pack: e.pack,
      source: e.source,
      scope: e.scope,
      rulesets,
      inRuleset: e.inRuleset,
      enabled: e.enabled,
      setBy: e.setBy ?? [],
      parameters: e.parameters,
      ...(e.limits ? { limits: e.limits } : {}),
    });
  }
  return out;
}

/** `ruleParams` as the session layer of rule settings: every rule named, every parameter declared and in range. */
function sessionRuleParams(params: RawClashReportOptions["ruleParams"]): Record<string, { readonly params: Readonly<Record<string, RuleParamValue>> }> | undefined {
  if (params === undefined) return undefined;
  const rules = new Map(activeLintRules().map((r) => [r.id, r]));
  const out: Record<string, { readonly params: Readonly<Record<string, RuleParamValue>> }> = {};
  for (const [id, values] of Object.entries(params)) {
    const rule = rules.get(id);
    if (!rule) throw new ScriptBuildError(`ruleParams names "${id}", which is no check rule. checks.rules(ctx, { search }) lists the rule ids.`);
    const declared = Object.keys(rule.params ?? {});
    const unknown = Object.keys(values).find((k) => !declared.includes(k));
    if (unknown !== undefined) {
      throw new ScriptBuildError(`${id} has no parameter "${unknown}". ${declared.length > 0 ? `It takes ${declared.join(", ")}.` : "It takes none."}`);
    }
    const problems = ruleOverrideProblems(rule, { params: values });
    if (problems.length > 0) throw new ScriptBuildError(`ruleParams for ${id}: ${problems[0]}`);
    out[id] = { params: { ...values } };
  }
  return out;
}

/** `onlyRules` as the check takes it: every name a rule this rule set runs, or a refusal that says which name is wrong and what is close. */
function namedRules(model: ModelState, only: readonly string[] | undefined, ruleset: Ruleset, disabled: readonly string[]): readonly string[] | null {
  if (only === undefined) return null;
  if (only.length === 0) throw new ScriptBuildError("onlyRules is empty: name at least one rule (checks.rules(ctx) lists them), or leave onlyRules out to run the whole rule set.");
  const all = [...activeLintRules(), ...PROXIMITY_REVIEWS];
  const known = new Set(all.map((r) => r.id));
  const unknown = only.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    const first = unknown[0] as string;
    const stem = first.toLowerCase().split(/[-_.\s]+/).filter((w) => w.length > 2);
    const near = all.filter((r) => stem.some((w) => r.id.toLowerCase().includes(w))).map((r) => r.id).slice(0, 6);
    throw new ScriptBuildError(`No check rule is named "${first}".${near.length > 0 ? ` Close: ${near.join(", ")}.` : ""} checks.rules(ctx, { search }) lists the rule ids.`);
  }
  const config = effectiveLintConfig(model, readLintConfig({ ruleset, disabled_rules: [...disabled] }));
  for (const id of only) {
    if (disabled.includes(id)) throw new ScriptBuildError(`"${id}" is in both onlyRules and skipRules.`);
    if (config.rule_overrides?.[id]?.enabled === false) {
      throw new ScriptBuildError(`"${id}" is disabled in the saved rule settings. Check its source with checks.rules(ctx) before requesting it.`);
    }
  }
  const running = new Set(rulesFor(all, config).map((r) => r.id));
  const off = only.filter((id) => !running.has(id));
  if (off.length > 0) {
    throw new ScriptBuildError(`The "${ruleset}" rule set doesn't run "${off[0]}". Leave ruleset out (onlyRules then searches every rule set) or use ruleset: "issue".`);
  }
  return [...new Set(only)];
}

/**
 * The rules a check with these options would run but skips because the firm's
 * or the project's stored settings turned them off. A check result lists them,
 * so a rule a setting removed never just disappears from the results.
 */
export function clashRulesTurnedOff(model: ModelState, options: RawClashReportOptions = {}): readonly RuleTurnedOff[] {
  const ruleset: Ruleset = options.ruleset ?? (options.onlyRules ? "issue" : "coordination");
  const config = readLintConfig({ ruleset, ...(options.skipRules ? { disabled_rules: [...options.skipRules] } : {}) });
  const types = allowedRules(options.types);
  const only = options.onlyRules ? new Set(options.onlyRules) : null;
  return rulesTurnedOff(model, config, activeLintRules().filter((r) => (!types || types.has(r.id)) && (!only || only.has(r.id))));
}

function allowedRules(types: readonly ClashType[] | undefined): ReadonlySet<string> | null {
  if (!types || types.length === 0) return null;
  const out = new Set<string>();
  for (const t of types) {
    const list = RULES_FOR_TYPE[t];
    if (list) for (const r of list) out.add(r);
  }
  for (const rule of activeLintRules()) {
    if (rule.coordinationGroup && types.includes(rule.coordinationGroup)) out.add(rule.id);
    if (rule.previewOnPlacement && types.includes("placement")) out.add(rule.id);
    if (rule.hardClash && types.includes("hard")) out.add(rule.id);
  }
  return out;
}

/** Kinds with no body, that size, place or type nothing with one: drawings, and records of what was asked or decided. */
const BODILESS_KINDS: ReadonlySet<string> = new Set([
  "view", "view_template", "sheet", "viewport", "tag", "dimension", "drawing_item",
  "determination", "question", "requirement_state", "observation", "issued_artifact",
]);

/**
 * Whether a check with these options could answer differently after an edit to
 * records of `kinds` only. False for a sheet title or a text note, so a host
 * can skip indexing the whole model. An unknown kind, or a rule that reads
 * one of them, is checked.
 */
export function clashChecksRead(model: ModelState, options: RawClashReportOptions, kinds: Iterable<string>): boolean {
  const asked = [...new Set(kinds)];
  if (asked.some((kind) => !BODILESS_KINDS.has(kind))) return true;
  if (asked.length === 0) return false;
  const types = allowedRules(options.types);
  const only = options.onlyRules ? new Set(options.onlyRules) : null;
  const config = readLintConfig({ ruleset: options.ruleset ?? (only ? "issue" : "coordination"), ...(options.skipRules ? { disabled_rules: [...options.skipRules] } : {}) });
  return rulesFor([...activeLintRules(), ...PROXIMITY_REVIEWS], effectiveLintConfig(model, config))
    .filter((rule) => (!types || types.has(rule.id)) && (!only || only.has(rule.id)))
    .some((rule) => !rule.kinds || [...rule.kinds, ...(rule.reads ?? [])].some((kind) => asked.includes(kind)));
}

/** Named inputs for a scoped host to look up under the model's installed add-ons. */
export function junctionInputRules() {
  return activeLintRules().flatMap(rule =>
    rule.coordinationGroup === "junctions" && rule.kinds && rule.dependencyIds
      ? [{ kinds: rule.kinds, reads: rule.reads, dependencyIds: rule.dependencyIds, requiresArrivalSlab: rule.id === STAIR_ARRIVAL_RULE }]
      : []);
}

/** Use the same selection when loading a scoped preview and filtering its findings.
 * Removed or rehosted cuts and former level-name matches can vanish from the new inputs.
 * The old records are lookup keys only. Always measure the edited model. */
export function junctionInputFilter(model: ModelState, ids: ReadonlySet<string>, before?: ModelState) {
  const lostInput = before && [...ids].some(id => {
    const old = before.elements[id], next = model.elements[id];
    if (old?.kind === "level") return next?.kind !== "level" || old.name !== next.name;
    const host = hostIdOf(old);
    return host !== null && host !== hostIdOf(next);
  });
  const selected = (id: string) => ids.has(id);
  return (el: BimElement, inputs: ReturnType<typeof junctionInputRules>[number]["dependencyIds"], current = inputs(model, el)) =>
    ids.has(el.id) || current.some(selected) ||
    !!(lostInput && inputs(before, before.elements[el.id] ?? el).some(selected));
}

function reportLevel(model: ModelState, ref: string) {
  const q = ref.trim().toLowerCase();
  return elementsOfKind(model.elements, "level").find(el => el.id.toLowerCase() === q || el.name.toLowerCase() === q);
}

/** Match the same level by id or name when loading a scoped report and filtering its findings. */
export function clashLevelName(model: ModelState, ref: string): string {
  return reportLevel(model, ref)?.name ?? ref.trim();
}

/** Runs `@permitzip/bim-lint` on `model` with configurable clash types, severity, scope, tolerances and cap. */
export function evaluateClashes(
  model: ModelState,
  options: RawClashReportOptions = {},
  touchedIds: readonly string[] = [],
  input?: ModelSlice | ModelState,
  linkedSources?: readonly LinkedSurfaceSource[],
  /** Stop with an error once `performance.now()` passes this. Tested between elements, not while the model is indexed. */
  deadline?: number,
): readonly Finding[] {
  const scoped = touchedScopeOf(model, options, touchedIds)?.ids ?? touchedIds;
  return evaluateScopedClashes(model, options, scoped, input, linkedSources, deadline);
}

// Re-expanding a bounded scope would add the next page of instances while
// the report and junction preload still describe only the first page.
function evaluateScopedClashes(
  model: ModelState,
  options: RawClashReportOptions,
  scoped: readonly string[],
  input?: ModelSlice | ModelState,
  linkedSources?: readonly LinkedSurfaceSource[],
  deadline?: number,
): readonly Finding[] {
  const scope: ClashScope = options.scope ?? "all";
  const ids =
    options.ids && options.ids.length > 0
      ? options.ids
      : scope === "touched"
        ? scoped
        : undefined;
  // Named rules are looked for in every rule set unless the script names one.
  const ruleset: Ruleset = options.ruleset ?? (options.onlyRules ? "issue" : "coordination");
  const only = namedRules(model, options.onlyRules, ruleset, options.skipRules ?? []);
  if (scope === "touched" && (!ids || ids.length === 0)) return [];

  const slice = input && "format" in input ? input : undefined;
  const resolvedLinked = linkedSources ?? slice?.linkedSources ?? [];
  const effectiveIncludeLinked = options.includeLinked !== false && resolvedLinked.length > 0;
  const linkedIndexes = effectiveIncludeLinked ? linkedIndexesFromSources(resolvedLinked) : [];

  const config = readLintConfig({
    ruleset,
    include_linked: effectiveIncludeLinked,
    ...(options.toleranceIn !== undefined ? { tolerance_in: options.toleranceIn } : {}),
    ...(options.softClearanceIn !== undefined ? { soft_clearance_in: options.softClearanceIn } : {}),
    ...(options.structureClearanceIn !== undefined ? { structure_clearance_in: options.structureClearanceIn } : {}),
    ...(options.skipRules ? { disabled_rules: [...options.skipRules] } : {}),
    ...(options.ruleParams ? { rule_overrides: sessionRuleParams(options.ruleParams) } : {}),
  });
  const rules = allowedRules(options.types);
  const idSet = ids?.length ? new Set(ids) : null;
  const touched = scope === "touched" ? idSet : null;
  const involving = options.involving && options.ids?.length ? idSet : null;
  const before = touched && input ? ("format" in input ? sliceAsModel(input) : input) : undefined;
  const selected = idSet && junctionInputFilter(model, idSet, before);
  const affected = new Map<string, Set<string>>();
  const partial = slice && !slice.complete && !slice.reads.all
    ? { holdsAll: (kind: string) => sliceHoldsAll(slice, kind) } : null;
  if (partial || (selected && !involving)) {
    for (const rule of rulesFor(activeLintRules(), effectiveLintConfig(model, config))) {
      if ((rules && !rules.has(rule.id)) || (only && !only.includes(rule.id))) continue;
      if (partial && only) {
        const issue = rule.partialModelReadIssue?.(model, partial);
        if (issue) throw new ScriptReadError(issue);
      }
      if (!rule.coordinationGroup || !rule.kinds) continue;
      let subjects = recordsOfKinds(model.elements, rule.kinds);
      if (selected && rule.dependencyIds) {
        // The engine rechecks all readers of a changed kind. Keep only the ones
        // using this particular record, including when validating partial reads.
        const inputs = rule.dependencyIds;
        subjects = subjects.filter(el => selected(el, inputs));
        affected.set(rule.id, new Set(subjects.map(el => el.id)));
      }
      if (!partial) continue;
      if (rule.partialReadIssue) {
        for (const subject of subjects) {
          const issue = rule.partialReadIssue(model, subject, partial);
          if (issue) throw new ScriptReadError(issue);
        }
        continue;
      }
      const missing = rule.reads?.filter(kind => !partial.holdsAll(kind));
      if (missing?.length && subjects.length) {
        throw new ScriptReadError(`To run ${rule.id}, include ${missing.join(", ")} in reads.kinds or set reads.all to true.`);
      }
    }
  }
  const reviews = PROXIMITY_REVIEWS.filter((rule) => rules ? rules.has(rule.id) : only?.includes(rule.id));
  const engine = reviews.length
    ? new LintEngine([...activeLintRules().filter((rule) => !rules || rules.has(rule.id)), ...reviews])
    : new LintEngine();
  if (effectiveIncludeLinked && linkedIndexes.length > 0) {
    engine.build(model, linkedIndexes);
  } else {
    engine.build(model);
  }
  const raw = engine.check({
    config,
    ...(deadline !== undefined ? { deadline } : {}),
    ...(slice ? { readIssue: (el: BimElement) => arrivalReadIssue(slice, model, el) } : {}),
    ...(ids && ids.length > 0 ? { ids } : {}),
    ...(only ? { onlyRules: only } : {}),
  });

  const minRank = options.minSeverity ? SEVERITY_RANK[options.minSeverity] : 2;
  const previous = !involving && touched && input && (!rules || rules.has(STAIR_ARRIVAL_RULE))
    ? previousArrivalReaders(model, input.elements, touched) : undefined;
  const wantedLevel = options.level ? clashLevelName(model, options.level).toLowerCase() : null;
  const kept = raw.filter((f) => {
    if (rules && !rules.has(f.rule)) return false;
    if (idSet && (f.rule === "duplicate-footprint" || f.rule === DUPLICATE_PIPE_RULE.id || f.rule === NEARBY_FAMILY_RULE.id) &&
        !f.elementIds.some((id) => idSet.has(id))) return false;
    if (SEVERITY_RANK[f.severity] > minRank) return false;
    if (wantedLevel !== null && !findingOnLevel(f, model, wantedLevel)) return false;
    // A touched dependency can trigger a recheck without being named in its finding.
    if (involving) return f.elementIds.some(id => involving.has(id));
    const readers = affected.get(f.rule);
    if (touched && f.dependencyIds?.some(id => touched.has(id))) return true;
    if (idSet && (touched || readers) && !f.elementIds.some(id => idSet.has(id) || readers?.has(id))) {
      return f.rule === STAIR_ARRIVAL_RULE && !!previous && f.elementIds.some(id => previous.has(id));
    }
    return true;
  });
  const wantsOpenEnds = rules?.has(OPEN_END_RULE) && !only && !(options.skipRules ?? []).includes(OPEN_END_RULE) && minRank >= SEVERITY_RANK.warning;
  if (!wantsOpenEnds) return kept;
  const ends = evaluateOpenEnds(model, {
    scope,
    ...(options.level ? { level: options.level } : {}),
    ...(ids && ids.length > 0 ? { ids } : {}),
  }, scoped);
  return [...kept, ...[...ends.runEnds, ...ends.partConnectors].map((e) => openEndFinding(model, e))];
}

/** The finding id checks.clashReport gives an open run end or free part connector. */
export const OPEN_END_RULE = "connector-open-end";

const MM_PER_FT = 304.8;

function openEndFinding(model: ModelState, e: OpenEnd): Finding {
  const level = e.levelId ? model.elements[e.levelId] : undefined;
  const what = e.kind === "run_end" ? "run end" : "part connector";
  const fix = e.kind === "run_end"
    ? "connect it, cap it with routes.capEnd, or trim/extend it with routes.trimExtend"
    : "connect it, or mark it with parts.setConnectorDisposition (open_as_designed, capped, future)";
  return {
    id: findingId(OPEN_END_RULE, [e.elementId], [], e.port),
    rule: OPEN_END_RULE,
    severity: "warning",
    elementIds: [e.elementId],
    subject: e.port,
    at: {
      level: level?.kind === "level" ? level.name : "",
      x_ft: Math.round((e.at.x / MM_PER_FT) * 100) / 100,
      y_ft: Math.round((e.at.y / MM_PER_FT) * 100) / 100,
      z_ft: Math.round((e.at.z / MM_PER_FT) * 100) / 100,
    },
    message: `${e.elementName}: ${e.domain} ${what} ${e.port} is open. ${fix[0]!.toUpperCase()}${fix.slice(1)}.`.slice(0, 160),
    fix: { tool: "bim_run_script", hint: fix },
  };
}

/** Part of a check that had nothing to evaluate. Other rules can still report findings. */
export interface ClashNotChecked {
  readonly type: ClashType;
  readonly count: number;
  readonly message: string;
  /** Up to 20 of the elements it could not check. */
  readonly elementIds: readonly string[];
}

/** Unavailable attachment checks do not rule out independent geometric findings on the same walls. */
function junctionsNotChecked(model: ModelState, options: RawClashReportOptions, touchedIds: readonly string[]): ClashNotChecked | null {
  if (!WALL_ATTACHMENT_RULES.some((rule) => (!options.onlyRules || options.onlyRules.includes(rule)) && !options.skipRules?.includes(rule))) return null;
  const ids = options.ids && options.ids.length > 0 ? new Set(options.ids) : options.scope === "touched" ? new Set(touchedIds) : null;
  let levelId: string | null = null;
  if (options.level) {
    const q = options.level.trim().toLowerCase();
    const lv = elementValues(model.elements).find((el) => el.kind === "level" && (el.id.toLowerCase() === q || el.name.toLowerCase() === q));
    levelId = lv?.id ?? options.level;
  }
  const unchecked: string[] = [];
  for (const wall of elementsOfKind(model.elements, "wall")) {
    if (ids && !ids.has(wall.id)) continue;
    if (levelId !== null && elementLevel(model.elements, wall)?.id !== levelId) continue;
    const bound = surfaceBoundPlacement(wall);
    const named = Boolean(bound?.topSurface?.elementId || bound?.baseSurface?.elementId);
    const ends = wall.endAttachments ? Object.values(wall.endAttachments).some(Boolean) : false;
    if (!named && !ends) unchecked.push(wall.id);
  }
  if (unchecked.length === 0) return null;
  return {
    type: "junctions",
    count: unchecked.length,
    message: `not checked: ${unchecked.length} wall${unchecked.length === 1 ? " has" : "s have"} no named top/base attachment or end join. Only attachment checks require those references. Other junction findings still apply. Bind wall tops and bases with building.wall top/base { to, elementId }.`,
    elementIds: unchecked.slice(0, 20),
  };
}

/** The most findings `checks.clashes` and `checks.clashReport` list at once (`maxFindings` is held to it; `total` still counts every finding). */
export const MAX_CLASH_FINDINGS = 1000;

function clashFindingCap(asked: number): number {
  return Math.max(1, Math.min(MAX_CLASH_FINDINGS, Math.round(Number.isFinite(asked) ? asked : 20)));
}

/** A finding as the compact report lists it. */
export function compactClashFinding(f: Finding): CompactClashFinding {
  return {
    rule: f.rule,
    severity: f.severity,
    elementIds: f.elementIds,
    elements: f.elementIds,
    ...(f.linked && f.linked.length > 0 ? { linked: f.linked } : {}),
    level: f.at.level,
    message: f.message,
    ...(f.subject ? { subject: f.subject } : {}),
    ...(f.severityFrom ? { severityFrom: f.severityFrom, setBy: f.setBy ?? [] } : {}),
  };
}

const PARTIAL_CLASH_WARNING = "Clashes with omitted elements can be missed. To check the whole model, use reads: { all: true } without a level or zone filter.";

/** Formats clash findings into a summary, compact, or full report for scripts and `bim_run_script`. */
export function evaluateClashReport(
  model: ModelState,
  options: RawClashReportOptions = {},
  touchedIds: readonly string[] = [],
  input?: ModelSlice | ModelState,
  linkedSources?: readonly LinkedSurfaceSource[],
): ClashReport {
  const reach = touchedScopeOf(model, options, touchedIds);
  const scoped = reach?.ids ?? touchedIds;
  const all = evaluateScopedClashes(model, options, scoped, input, linkedSources);
  return clashSummary(model, options, all, scoped, reach, input, linkedSources);
}

/** The automatic review uses a warm index and the same report shape as a requested check. */
export function previewDuplicateReport(before: ModelState, after: ModelState, touched: readonly string[]): ClashReport | undefined {
  return previewPlacementReport(before, after, touched)?.duplicates;
}

/** Reuse the touched-instance index. Keep placement advice out of the duplicate counts. */
export function previewPlacementReport(before: ModelState, after: ModelState, touched: readonly string[]) {
  const review = previewPlacementFindings(before, after, touched);
  if (!review) return;
  const duplicates: Finding[] = [];
  const groups = new Map<string, { count: number; message: string }>();
  for (const finding of review.findings) {
    if (RULES_FOR_TYPE.duplicates.includes(finding.rule)) {
      duplicates.push(finding);
      continue;
    }
    const group = groups.get(finding.rule);
    if (group) group.count++;
    else groups.set(finding.rule, { count: 1, message: finding.message });
  }
  return {
    duplicates: clashSummary(after, { types: ["duplicates"], scope: "touched", maxFindings: 10 }, duplicates, review.reach.ids, review.reach),
    warnings: Array.from(groups, ([code, { count, message }]) => ({
      line: 0, rule: "placement", code, count,
      message: count === 1 ? message : count + " findings. First example: " + message,
    })),
  };
}

function clashSummary(
  model: ModelState, options: RawClashReportOptions, all: readonly Finding[], scoped: readonly string[],
  reach: ReturnType<typeof touchedScopeOf>, input?: ModelSlice | ModelState, linkedSources?: readonly LinkedSurfaceSource[],
): ClashReport {
  const scope: ClashScope = options.scope ?? "all";
  const detail: ClashDetailLevel = options.detail ?? "compact";
  const maxFindings = clashFindingCap(options.maxFindings ?? 20);
  const slice = input && "format" in input ? input : undefined;
  const resolvedLinked = linkedSources ?? slice?.linkedSources ?? [];
  const effectiveIncludeLinked = options.includeLinked !== false && resolvedLinked.length > 0;
  const linkedModels = effectiveIncludeLinked ? resolvedLinked.length : 0;
  const bySeverity = { error: 0, warning: 0, info: 0 };
  const byRule: Record<string, number> = {};
  for (const f of all) {
    bySeverity[f.severity] += 1;
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  }
  // The host checks its own model, independently of the script's reads. A
  // level filter (optionally narrowed to a zone) still limits an "all" report.
  const warning = slice && !slice.complete
    ? PARTIAL_CLASH_WARNING
    : scope === "all" && options.level
      ? "This report is limited to a level or zone. Remove the level and zone filters to check the whole model."
      : undefined;
  const capped = options.maxFindings !== undefined && options.maxFindings > MAX_CLASH_FINDINGS && all.length > MAX_CLASH_FINDINGS
    ? `maxFindings is held to ${MAX_CLASH_FINDINGS}; total counts all ${all.length}. Narrow with types, level, ids or onlyRules to list the rest.`
    : undefined;
  const reachCut = touchedScopeWarning(reach);
  const failed = notCheckedWords(all);
  const turnedOff = clashRulesTurnedOff(model, options);
  const givenIds = options.ids && options.ids.length > 0 ? [...new Set(options.ids)] : null;
  const notFound = givenIds?.filter((id) => !Object.hasOwn(model.elements, id) || !model.elements[id]) ?? [];
  const notChecked = options.types?.includes("junctions") ? junctionsNotChecked(model, options, scoped) : null;
  const report = {
    ...(turnedOff.length > 0 ? { turned_off: turnedOff } : {}),
    ...(notChecked ? { not_checked: [notChecked] } : {}),
    scope, detail, total: all.length,
    include_linked: effectiveIncludeLinked, linked_models: linkedModels,
    by_severity: bySeverity, by_rule: byRule,
    ...(givenIds ? { ids: { match: options.involving ? "involving" as const : "near" as const, given: givenIds.length, ...(notFound.length > 0 ? { notFound: notFound.slice(0, 20) } : {}) } } : {}),
    ...(warning || capped || reachCut || failed ? { warning: [failed, warning, capped, reachCut].filter(Boolean).join(" ") } : {}),
  };
  if (detail === "summary") return { ...report, shown: 0 };
  const sliced = all.slice(0, maxFindings);
  const findings = detail === "full" ? sliced : sliced.map(compactClashFinding);
  return { ...report, shown: findings.length, findings };
}

function toRawOptions(spec: ClashCheckSpec & { readonly detail?: ClashDetailLevel }): RawClashReportOptions {
  // A severity, scope or type the check doesn't take used to pass unread ("hard" kept every severity); now it is refused by name.
  const issue = clashOptionsIssue(spec, "script");
  if (issue) throw new ScriptBuildError(issue);
  return {
    ...(spec.scope ? { scope: spec.scope } : {}),
    ...(spec.ruleset ? { ruleset: spec.ruleset } : {}),
    ...(spec.types ? { types: spec.types } : {}),
    ...(spec.minSeverity ? { minSeverity: spec.minSeverity } : {}),
    ...(spec.detail ? { detail: spec.detail } : {}),
    ...(spec.level ? { level: spec.level } : {}),
    ...(spec.ids ? { ids: spec.ids } : {}),
    ...(spec.involving !== undefined ? { involving: spec.involving } : {}),
    ...(spec.includeLinked !== undefined ? { includeLinked: spec.includeLinked } : {}),
    ...(spec.tolerance ? { toleranceIn: inches(spec.tolerance, "Tolerance") } : {}),
    ...(spec.softClearance ? { softClearanceIn: inches(spec.softClearance, "Soft clearance") } : {}),
    ...(spec.structureClearance ? { structureClearanceIn: inches(spec.structureClearance, "Structure clearance") } : {}),
    ...(spec.maxFindings !== undefined ? { maxFindings: spec.maxFindings } : {}),
    ...(spec.skipRules ? { skipRules: spec.skipRules } : {}),
    ...(spec.onlyRules ? { onlyRules: spec.onlyRules } : {}),
    ...(spec.ruleParams ? { ruleParams: spec.ruleParams } : {}),
  };
}

export type ElementSnapshotMap = Readonly<Record<string, BimElement | null | undefined>>;

export interface MergeBranchesSpec {
  /** Common ancestor element map (or ModelState). */
  readonly base: ModelState | ElementSnapshotMap;
  /** Target side ("ours") element map; defaults to the live working model. */
  readonly ours?: ModelState | ElementSnapshotMap;
  /** Incoming branch ("theirs") element map (or ModelState). */
  readonly theirs: ModelState | ElementSnapshotMap;
  /** Optional explicit element IDs changed on `theirs` (inferred automatically when omitted). */
  readonly changedOnTheirs?: readonly string[];
  /** Optional explicit element IDs changed on `ours` (inferred automatically when omitted). */
  readonly changedOnOurs?: readonly string[];
  /** Optional per-element or per-field conflict resolutions supplied by the agent or reviewer. */
  readonly resolutions?: readonly MergeResolution[];
  /** Optional base `ModelSettings` for key-level three-way settings merge. */
  readonly baseSettings?: ModelSettings;
  /** Optional target (`ours`) `ModelSettings`; defaults to `ours.settings` or the live working model's `settings` when settings merge is requested. */
  readonly oursSettings?: ModelSettings;
  /** Optional incoming (`theirs`) `ModelSettings` for key-level three-way settings merge. */
  readonly theirsSettings?: ModelSettings;
}

export interface MergeBranchesReport extends ThreeWayMerge {
  readonly clean: boolean;
  /** Present when `baseSettings`, `oursSettings`, or `theirsSettings` is supplied. */
  readonly settings?: SettingsMergeResult;
}

export interface RebaseCommandsSpec {
  /** Base model snapshot the commands were originally authored against. */
  readonly base: ModelState;
  /** Optional explicit target head model snapshot; defaults to the live working model (requires a complete read). */
  readonly head?: ModelState;
  /** Ordered commands to replay onto the target head. */
  readonly commands: readonly Command[];
  /** Optional governing determination IDs explicitly acknowledged during rebase. */
  readonly overrideDeterminationIds?: readonly string[];
}

function assertNotPartialSlice(src: unknown, label: string, helper: string): void {
  if (
    src &&
    typeof src === "object" &&
    "reads" in src &&
    "elements" in src &&
    (src as { complete?: unknown }).complete !== true
  ) {
    throw new ScriptReadError(`${helper} cannot use an incomplete model slice for ${label}. Set reads: { all: true } or pass a complete snapshot.`);
  }
}

function asElementMap(src: ModelState | ElementSnapshotMap, label: string, helper: string): ElementSnapshotMap {
  assertNotPartialSlice(src, label, helper);
  return "elements" in src && typeof (src as ModelState).revision === "number"
    ? (src as ModelState).elements
    : (src as ElementSnapshotMap);
}

function settingsOfSnapshot(src: ModelState | ElementSnapshotMap | undefined): ModelSettings | undefined {
  return src && "settings" in src && typeof (src as ModelState).revision === "number"
    ? (src as ModelState).settings
    : undefined;
}

function mergeDocuments(target: ModelState | ElementSnapshotMap): BimElement[] {
  if ("elements" in target && typeof target.revision === "number") {
    return elementsOfKind((target as ModelState).elements, "view", "viewport", "drawing_item");
  }
  // A caller-supplied element map can contain null tombstones, which are
  // invalid in an indexed ModelState. Only inspect the supplied snapshot.
  const map = target as ElementSnapshotMap;
  const docs: BimElement[] = [];
  for (const id of Object.keys(map)) {
    const el = map[id];
    if (el?.kind === "view" || el?.kind === "viewport" || el?.kind === "drawing_item") docs.push(el);
  }
  return docs;
}

function inferChangedIds(base: ElementSnapshotMap, side: ElementSnapshotMap): ElementId[] {
  const keys = new Set<string>([...Object.keys(base), ...Object.keys(side)]);
  const changed: ElementId[] = [];
  for (const id of keys) {
    const a = base[id] ?? null;
    const b = side[id] ?? null;
    if (a === b) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) changed.push(id as ElementId);
  }
  return changed;
}

export interface OpenEndsSpec {
  /** "touched" (only elements this script created or edited, and the placed parts of a part type it edited), "level", or "all" (default). */
  readonly scope?: ClashScope;
  /** One level's open ends only (its id or name). */
  readonly level?: string;
  /** Restrict to specific element IDs. */
  readonly ids?: readonly string[];
  /** Restrict to connector/run domains (`"duct"`, `"pipe"`, `"electrical"`). */
  readonly domains?: readonly ("duct" | "pipe" | "electrical")[];
  /** Include ports marked `open_as_designed` / `capped` / `future` or hooded intakes (default false). */
  readonly includeIntentional?: boolean;
}

export interface OpenEndsReport {
  readonly scope: ClashScope;
  readonly total: number;
  readonly runEnds: readonly OpenEnd[];
  readonly partConnectors: readonly OpenEnd[];
  readonly intentionalCount: number;
  readonly byDomain: Readonly<Record<string, number>>;
  readonly summary: string;
}

export function evaluateOpenEnds(model: ModelState, spec: OpenEndsSpec = {}, touchedIds: readonly string[] = []): OpenEndsReport {
  const scope: ClashScope = spec.scope ?? "all";
  const reach = touchedScopeOf(model, spec, touchedIds);
  const ids = spec.ids?.length ? spec.ids : reach?.ids;
  if (scope === "touched" && (!ids || ids.length === 0)) {
    return { scope, total: 0, runEnds: [], partConnectors: [], intentionalCount: 0, byDomain: {}, summary: "No open run ends or unconnected part connectors" };
  }
  const wantedLevelId = spec.level ? reportLevel(model, spec.level)?.id ?? spec.level : null;
  const all = openEndsOf(model.elements, {
    ...(ids && ids.length > 0 ? { ids: ids as readonly ElementId[] } : {}),
    ...(spec.domains && spec.domains.length > 0 ? { domains: spec.domains } : {}),
    includeIntentional: true,
  }).filter((e) => wantedLevelId === null || e.levelId === wantedLevelId);
  const intentionalCount = all.filter((e) => e.disposition !== null).length;
  const visible = spec.includeIntentional ? all : all.filter((e) => e.disposition === null);
  const runEnds = visible.filter((e) => e.kind === "run_end");
  const partConnectors = visible.filter((e) => e.kind === "part_connector");
  const byDomain: Record<string, number> = {};
  for (const e of visible) byDomain[e.domain] = (byDomain[e.domain] ?? 0) + 1;
  const summary =
    visible.length === 0
      ? `No open run ends or unconnected part connectors${intentionalCount > 0 ? ` (${intentionalCount} intentionally open)` : ""}`
      : `${visible.length} open end${visible.length === 1 ? "" : "s"} (${runEnds.length} run end${runEnds.length === 1 ? "" : "s"}, ${partConnectors.length} part connector${partConnectors.length === 1 ? "" : "s"})${intentionalCount > 0 && !spec.includeIntentional ? `, ${intentionalCount} intentionally open` : ""}`;
  const cut = touchedScopeWarning(reach);
  return { scope, total: visible.length, runEnds, partConnectors, intentionalCount, byDomain, summary: cut ? `${cut} ${summary}` : summary };
}

export {
  ROUTING_ZONE_KINDS,
  type DetectedRoutingZone,
  type RoutingZoneAppliesTo,
  type RoutingZoneCitation,
  type RoutingZoneKind,
  type RoutingZoneLayer,
  type RoutingZoneReport,
  type RoutingZoneRule,
  type RoutingZoneSeverity,
  type RoutingZoneViolation,
  type RoutingZoneViolationCode,
};

export interface RoutingZonesSpec {
  /** Optional ad-hoc rules evaluated alongside (and overriding by id) active project, firm, and add-on rules. */
  readonly rules?: readonly RoutingZoneRule[];
  /** Optional firm-layer rules to include in layered resolution. */
  readonly firmRules?: readonly RoutingZoneRule[];
  /** Restrict evaluation to specific run domains (e.g. `["pipe"]`, `["duct", "conduit"]`). */
  readonly domains?: readonly string[];
  /** Restrict evaluation to these run segments. Omit to check all matching segments. */
  readonly segmentIds?: readonly string[];
  /** Restrict evaluation to specific rule IDs. */
  readonly onlyRuleIds?: readonly string[];
  /** Optional uniform 2D spatial grid cell size in mm (default 2000). */
  readonly cellSizeMm?: number;
}

export interface SetRoutingZoneRulesResult {
  readonly ruleCount: number;
  readonly ruleIds: readonly string[];
}

// A level or zone read may omit a cutter hosted from elsewhere even with
// reads.all or reads.kinds. Levels are global, cutters need a complete slice.
function insulationReads(ctx: ScriptContext) {
  const slice = sliceOf(ctx);
  return (kind: string) => !slice || slice.complete === true || (kind === "level" && sliceHoldsAll(slice, kind));
}

/** Which stored layer `checks.configureRules` writes: the project's own (default) or the firm's standard kept in this model. */
export const RULE_SETTING_LAYERS = ["project", "firm"] as const;
export type RuleSettingLayer = (typeof RULE_SETTING_LAYERS)[number];

/** What to set on one rule. A part left out keeps what the layer already has; `null` removes this layer's value, so the layer below (or the rule's default) applies. */
export type RuleSettingSpec = RuleSettingPatch;

export interface ConfigureRulesSpec {
  /** "project" (default) or "firm". The project's settings win over the firm's. */
  readonly layer?: RuleSettingLayer;
  /** Settings by rule id; `null` removes everything this layer sets on that rule. */
  readonly rules: Readonly<Record<string, RuleSettingSpec | null>>;
  /** true: these become the layer's only settings (rules not named lose theirs). */
  readonly replace?: boolean;
  /** Why: the standard, the reviewer, the date. Kept on the record. */
  readonly note?: string;
}

export interface ConfigureRulesResult {
  readonly layer: RuleSettingLayer;
  /** Rule ids whose stored setting in this layer changed; empty when the model already had these settings (no edit is staged). */
  readonly changed: readonly string[];
  /** The rules named, as they apply after this change. */
  readonly rules: readonly CheckRuleInfo[];
}

const LAYER_NAME: Readonly<Record<RuleSettingLayer, "Project" | "Firm">> = { project: "Project", firm: "Firm" };

export interface SurfaceContactsSpec {
  readonly min: Point3Spec;
  readonly max: Point3Spec;
  readonly triangles: readonly (readonly Point3Spec[])[];
}
export type SurfaceContactsResult = ReturnType<typeof referenceSurfaceContacts>;

function contactPointMm(p: Point3Spec) {
  if (p?.x?.kind !== "length" || p.y?.kind !== "length" || p.z?.kind !== "length") {
    throw new ScriptBuildError("Give x, y and z as lengths in checks.surfaceContacts.");
  }
  return { x: measureIn(p.x, "mm"), y: measureIn(p.y, "mm"), z: measureIn(p.z, "mm") };
}

export type MoveCheckSpec = Omit<import("@permitzip/bim-moves").StraightMove, "fromMm" | "toMm"> & { from: Measure; to: Measure };

const REGISTER_OPTIONS = knownOptionKeys<CompareRegistersSpec>({ a: true, b: true, key: true, fields: true });
const REGISTER_SIDE_OPTIONS = knownOptionKeys<RegisterSide>({ name: true, rows: true });

export const checks = {
  async move(ctx: ScriptContext, spec: MoveCheckSpec): Promise<import("@permitzip/bim-moves").MoveAnswer> {
    const { checkStraightMove, linkedMoveBounds } = await import("@permitzip/bim-moves");
    return onCompleteWorking(ctx, "checks.move", model => {
      const links = onUneditedInput(ctx, "checks.move", (_, slice) =>
        linkedMoveBounds(slice?.linkedSources ?? [], slice?.moveLinkInventoryComplete));
      return checkStraightMove(model, { partId: spec.partId, kind: spec.kind, localAxis: spec.localAxis,
        fromMm: measureIn(spec.from, "mm"), toMm: measureIn(spec.to, "mm") }, links);
    });
  },
  /** Ask about an unmarked split only when all saved dividers and floor cuts are visible. */
  openSpaceBoundaries(ctx: ScriptContext, spec: OpenSpaceBoundariesSpec): OpenSpaceBoundariesResult {
    return onUneditedInput(ctx, "checks.openSpaceBoundaries", (model, slice) => {
      if (!model || !slice?.complete || slice.reads.all !== true || slice.linkedSources?.length) {
        return { status: "not_verified", reason: "Use reads.all on a complete native model without linked references before staging edits." };
      }
      return checkOpenSpaceBoundaries(model, spec);
    });
  },
  /** Attach the current sprinkler evidence tag to every dependent code note. */
  sprinklered(ctx: ScriptContext, notes: readonly string[] = []): SprinkleredReport {
    return readSprinklered(ctx, notes);
  },
  /** Check supplied measurements and occupant allocations. Native stair geometry is nominal only. */
  exitWidth(ctx: ScriptContext, spec: ExitWidthSpec): ExitWidthReport {
    return onWorking(ctx, "checks.exitWidth", (model) => {
      const exits = spec.exits.map((exit) => {
        if (exit.kind !== "stair") return exit;
        const el = model.elements[exit.id];
        if (el && asStair(el)) return exit;
        // A missing stair cannot inherit measurements for a different or unavailable object.
        return { id: exit.id, kind: exit.kind, minimum: exit.minimum };
      });
      return evaluateExitWidth({ ...spec, exits });
    });
  },
  /** Test supplied faces against a 3D region without inferring a material thickness. */
  surfaceContacts({ min, max, triangles }: SurfaceContactsSpec): SurfaceContactsResult {
    if (!Array.isArray(triangles) || triangles.length > MAX_REFERENCE_TRIANGLES) {
      throw new ScriptBuildError(`Pass at most ${MAX_REFERENCE_TRIANGLES} triangles per check.`);
    }
    const faces = triangles.map((triangle, i) => {
      if (!Array.isArray(triangle) || triangle.length !== 3) throw new ScriptBuildError(`Give three points for triangle ${i}.`);
      return triangle.map(contactPointMm);
    });
    return referenceSurfaceContacts({ min: contactPointMm(min), max: contactPointMm(max) }, faces);
  },
  /** Compare a saved room or explicit zone with the named finish areas, before any script edits. */
  floorFinishCoverage,
  /** Check a selected insulation proxy against one solid, without inferring material or intent. */
  insulationPenetration(ctx: ScriptContext, spec: InsulationPenetrationSpec): InsulationPenetrationResult {
    return onWorking(ctx, "checks.insulationPenetration", model =>
      checkInsulationPenetration(model.elements, spec, insulationReads(ctx)));
  },
  /** Check an explicit contact or air gap over the requested planar patch. */
  insulationFit(ctx: ScriptContext, spec: InsulationFitSpec): InsulationFitResult {
    return onWorking(ctx, "checks.insulationFit", model =>
      checkInsulationFit(model.elements, spec, insulationReads(ctx)));
  },
  /**
   * Stage a change to the check rule settings kept in the model: turn a rule
   * off or on, set its severity, set its parameters, for the project (default)
   * or the firm. One edit, saved only when the person approves the preview
   * like any other; it is one undo, and a branch keeps its own until it merges.
   * Refuses a rule this model doesn't run and a parameter the rule doesn't
   * declare, in words.
   */
  configureRules(ctx: ScriptContext, spec: ConfigureRulesSpec): ConfigureRulesResult {
    if (!spec || typeof spec !== "object" || typeof spec.rules !== "object" || spec.rules === null) {
      throw new ScriptBuildError('checks.configureRules needs the rules to set, e.g. { rules: { "clash-soft": { severity: "error" } } }. List them with checks.rules(ctx).');
    }
    const layer: RuleSettingLayer = spec.layer ?? "project";
    if (!RULE_SETTING_LAYERS.includes(layer)) throw new ScriptBuildError(`checks.configureRules: layer is "project" or "firm"; "${String(spec.layer)}" was given.`);
    const plan = onWorking(ctx, "checks.configureRules", (model) => planRuleSettings(model, activeLintRules(), {
      layer: LAYER_NAME[layer],
      rules: spec.rules,
      ...(spec.replace !== undefined ? { replace: spec.replace } : {}),
      ...(spec.note !== undefined ? { note: spec.note } : {}),
    }));
    if (!plan.ok) throw new ScriptBuildError(`checks.configureRules: ${plan.problem}. checks.rules(ctx) lists every rule and its parameters.`);
    if (plan.entry) ctx.edit({ type: "save_catalog_entry", entry: plan.entry });
    const named = Object.keys(spec.rules);
    const rules = named.length === 0 ? [] : onWorking(ctx, "checks.configureRules", (model) => listCheckRules(model, { ids: named }));
    return { layer, changed: plan.changed, rules };
  },
  /**
   * Segments and fittings that reach no equipment: by default no part joined
   * to a run of `system`, directly (`run_segment.links`) or through a fitting
   * port (`run_fitting.ports[].link`). Check this before deleting "orphan"
   * runs. Reads: `part`, `run_segment`, `run_fitting` (and `mep_system` to name
   * a system).
   */
  orphanRuns(ctx: ScriptContext, options: OrphanRunsOptions = {}): OrphanRunsReport {
    return onWorking(ctx, "checks.orphanRuns", (model) => orphanRuns(model, options));
  },
  /** Check one upper stair connection, including unbound and unmeasurable cases that a finding count cannot distinguish. */
  stairArrival(ctx: ScriptContext, stairId: string, spec: { readonly tolerance?: Measure } = {}): StairArrivalCheck {
    return onWorking(ctx, "checks.stairArrival", model => {
      const el = model.elements[stairId];
      const stair = el && asStair(el);
      const toleranceMm = readLintConfig(spec.tolerance ? { tolerance_in: inches(spec.tolerance, "Tolerance") } : {}).tolerance_in * 25.4;
      if (!el || !stair) return { status: "unknown", stairId, toleranceMm, reason: "Read a native stair by id or include architecture.stair in reads.kinds." };
      return checkStairArrival(model.elements, stair, toleranceMm, arrivalReadIssue(sliceOf(ctx), model, el));
    });
  },
  /**
   * Building-code geometry for stairs, guards and parking garages (IBC 2021 1011, 1015, 406):
   * every item measured, each `fail`, `pass` (with the measured value and the limit) or
   * `unverified` (the model lacks what the check needs). Limits are the rules' parameters in
   * force, so `checks.configureRules` changes them for a jurisdiction. Needs `reads: { all: true }`.
   */
  buildingCode(ctx: ScriptContext, spec: BuildingCodeSpec = {}): BuildingCodeReport {
    return onCompleteWorking(ctx, "checks.buildingCode", (model) => evaluateBuildingCode(model, spec, (ids) => listCheckRules(model, { ids })));
  },
  /**
   * The check rules this model runs: each rule's id, what it flags (with its code clause), pack, version
   * and the rule sets that run it; its shipped severity and the one in force; whether it runs here; the
   * stored layers that changed it (firm, project); and each declared parameter with its default and the
   * value in force. Read the ids here, then run a named few with `checks.clashes(ctx, { onlyRules })`,
   * or change a rule for the project with `checks.configureRules`. Read only.
   */
  rules(ctx: ScriptContext, spec: CheckRulesSpec = {}): readonly CheckRuleInfo[] {
    return onWorking(ctx, "checks.rules", (model) => listCheckRules(model, spec));
  },
  /** Create a deterministic witness replay for two named elements in the complete working model. */
  inspectDecision(ctx: ScriptContext, spec: { subjectId: string; obstacleId: string; commandId: string; sequence: number }): Promise<DecisionReview> {
    const finish = onCompleteWorking(ctx, "checks.inspectDecision", model => prepareClashDecision(model, {
      subjectId: spec.subjectId, obstacleId: spec.obstacleId, sequence: spec.sequence, commandId: spec.commandId,
      actor: `script:${ctx.kind}`,
    }));
    return finish();
  },
  /** Every matching finding (worst first): rule, elements, location and fix hint. Routed services are checked against native roof solids, including slopes. Supports filtering by `types`, `minSeverity`, `scope`, tolerances, `maxFindings`, and `onlyRules` (run the named rules and no others). */
  clashes(ctx: ScriptContext, spec: ClashCheckSpec = {}): readonly Finding[] {
    const raw = toRawOptions(spec);
    return onWorkingWithTouched(ctx, "checks.clashes", (model, touchedIds) => {
      const slice = sliceOf(ctx);
      const reach = touchedScopeOf(model, raw, touchedIds);
      const all = evaluateScopedClashes(model, raw, reach?.ids ?? touchedIds, slice);
      if (!comparingResults(ctx)) {
        const cut = touchedScopeWarning(reach);
        if (cut) ctx.report("Clash check scope cut short", cut);
        const seen = reportKeys(ctx);
        if (slice && !slice.complete && !seen.has("partial-clashes")) {
          ctx.report("Clash check scope", PARTIAL_CLASH_WARNING);
          seen.add("partial-clashes");
        }
        const turnedOff = clashRulesTurnedOff(model, raw);
        if (turnedOff.length > 0) {
          // A later check can cover other rules or a setting changed earlier in this script.
          const added = turnedOff.filter((entry) => !seen.has(JSON.stringify(entry)));
          if (added.length > 0) {
            ctx.report("Rules the stored settings turned off", added);
            for (const entry of added) seen.add(JSON.stringify(entry));
          }
        }
      }
      return spec.maxFindings !== undefined ? all.slice(0, clashFindingCap(spec.maxFindings)) : all;
    });
  },
  /**
   * Beams, pipes, ducts, fittings, accessories, parts and floor-standing components in a door's clear floor: its leaf swing
   * (native doors) and the landing on each side (native and linked IFC doors), below the door head. The
   * `architecture.door_clearance` (warning) and `architecture.exterior_door_landing` (error) rules, run alone with these
   * parameters for this check only.
   */
  doorClearance(ctx: ScriptContext, spec: DoorClearanceSpec = {}): readonly Finding[] {
    const params: Record<string, RuleParamValue> = {
      ...(spec.codeBasis !== undefined ? { code_basis: spec.codeBasis } : {}),
      ...(spec.landingDepth ? { landing_depth_in: inches(spec.landingDepth, "Landing depth") } : {}),
      ...(spec.widthAllowance ? { width_allowance_in: inches(spec.widthAllowance, "Width allowance") } : {}),
    };
    return checks.clashes(ctx, {
      onlyRules: DOOR_CLEARANCE_RULES,
      scope: spec.scope ?? "all",
      maxFindings: spec.maxFindings ?? 100,
      ...(Object.keys(params).length > 0 ? { ruleParams: Object.fromEntries(DOOR_CLEARANCE_RULES.map((id) => [id, params])) } : {}),
      ...(spec.level !== undefined ? { level: spec.level } : {}),
      ...(spec.ids !== undefined ? { ids: spec.ids } : {}),
      ...(spec.involving !== undefined ? { involving: spec.involving } : {}),
      ...(spec.includeLinked !== undefined ? { includeLinked: spec.includeLinked } : {}),
      ...(spec.minSeverity !== undefined ? { minSeverity: spec.minSeverity } : {}),
    });
  },
  /** Configurable clash & clearance report (`detail: "summary" | "compact" | "full"`) with counts by severity and rule. */
  clashReport(ctx: ScriptContext, spec: ClashReportSpec = {}): ClashReport {
    const raw = toRawOptions(spec);
    return onWorkingWithTouched(ctx, "checks.clashReport", (model, touchedIds) => evaluateClashReport(model, raw, touchedIds, sliceOf(ctx)));
  },
  /** Unified inventory of open duct/pipe run ends and unconnected placed-part connectors (duct, pipe, electrical), respecting intentional dispositions (`connectorDispositions`, `openAsDesigned`, weather hoods). */
  openEnds(ctx: ScriptContext, spec: OpenEndsSpec = {}): OpenEndsReport {
    return onWorkingWithTouched(ctx, "checks.openEnds", (model, touchedIds) => evaluateOpenEnds(model, spec, touchedIds));
  },
  /**
   * Evaluate configurable spatial containment & routing-zone policy rules (layered
   * `addon -> firm -> project` plus any ad-hoc `rules` passed here) across matching
   * run segments using an O(N) 2D spatial grid over walls, ceilings, slabs and spaces.
   * Set wallFaceClearanceMm on a rule to check the outside width including wrap
   * along the entire segment. For a service_chase, name both parallel wall
   * IDs, maxGapMm and clearanceMm in serviceChases. Read both walls and levels.
   * The pair must stand throughout the run's lifetime.
   * Check framing, openings and fittings separately.
   */
  routingZones(ctx: ScriptContext, options: RoutingZonesSpec = {}): RoutingZoneReport {
    return onWorking(ctx, "checks.routingZones", (model) =>
      evaluateRoutingZones(model, {
        ...(options.rules ? { rules: options.rules } : {}),
        ...(options.firmRules ? { firmRules: options.firmRules } : {}),
        ...(options.domains ? { domains: options.domains } : {}),
        ...(options.segmentIds ? { segmentIds: options.segmentIds } : {}),
        ...(options.onlyRuleIds ? { onlyRuleIds: options.onlyRuleIds } : {}),
        ...(options.cellSizeMm !== undefined ? { cellSizeMm: options.cellSizeMm } : {}),
      }),
    );
  },
  /**
   * Declaratively configure project-level spatial containment & routing-zone policy
   * rules in one edit (`set_routing_zone_rules`), persisted on `organizationOf(model)`
   * so rules round-trip across undo/redo/sync and automatically feed `FINDING_SOURCE_POINT`.
   */
  setRoutingZoneRules(ctx: ScriptContext, rules: readonly RoutingZoneRule[]): SetRoutingZoneRulesResult {
    const problems = routingZoneRuleProblems(rules);
    if (problems.length > 0) {
      throw new ScriptBuildError(`checks.setRoutingZoneRules: ${problems[0]}`);
    }
    ctx.edit({
      type: "set_routing_zone_rules",
      rules: [...rules],
    });
    return {
      ruleCount: rules.length,
      ruleIds: rules.map((r) => r.id),
    };
  },
  /** Field-level 3-way branch merge & conflict inspection/resolution: auto-merges disjoint field edits (and optional `ModelSettings` via `threeWayMergeSettings`) and returns structured per-field conflicts (`base / ours / theirs`) for agents or reviewers to resolve. */
  mergeBranches(ctx: ScriptContext, spec: MergeBranchesSpec): MergeBranchesReport {
    const runMerge = (model: ModelState): MergeBranchesReport => {
      const baseMap = asElementMap(spec.base, "base", "checks.mergeBranches");
      const oursMap = spec.ours !== undefined ? asElementMap(spec.ours, "ours", "checks.mergeBranches") : model.elements;
      const theirsMap = asElementMap(spec.theirs, "theirs", "checks.mergeBranches");
      const at = (m: ElementSnapshotMap) => (id: ElementId): BimElement | null => m[id] ?? null;
      const onTheirs = (spec.changedOnTheirs ?? inferChangedIds(baseMap, theirsMap)) as ElementId[];
      const onOurs = (spec.changedOnOurs ?? inferChangedIds(baseMap, oursMap)) as ElementId[];
      const docs = onTheirs.some((id) => {
        const el = theirsMap[id];
        return el?.kind === "view" || el?.kind === "viewport" || el?.kind === "drawing_item";
      }) ? mergeDocuments(spec.ours ?? model) : undefined;
      const merged =
        spec.resolutions && spec.resolutions.length > 0
          ? resolveThreeWayMerge(at(baseMap), at(oursMap), at(theirsMap), onTheirs, onOurs, spec.resolutions, undefined, docs)
          : threeWayMerge(at(baseMap), at(oursMap), at(theirsMap), onTheirs, onOurs, undefined, docs);
      const mergeSettings =
        spec.baseSettings !== undefined || spec.oursSettings !== undefined || spec.theirsSettings !== undefined;
      const settings: SettingsMergeResult | undefined = mergeSettings
        ? threeWayMergeSettings(
            spec.baseSettings ?? settingsOfSnapshot(spec.base) ?? DEFAULT_SETTINGS,
            spec.oursSettings ?? (spec.ours !== undefined ? settingsOfSnapshot(spec.ours) : model.settings) ?? DEFAULT_SETTINGS,
            spec.theirsSettings ?? settingsOfSnapshot(spec.theirs) ?? DEFAULT_SETTINGS,
            spec.resolutions ?? [],
          )
        : undefined;
      const conflicts = settings?.conflict ? [...merged.conflicts, settings.conflict] : merged.conflicts;
      return {
        ...merged,
        conflicts,
        ...(settings ? { settings } : {}),
        clean: conflicts.length === 0,
      };
    };
    // A partial read can omit an existing record; that is not a deletion.
    return spec.ours === undefined
      ? onCompleteWorking(
          ctx,
          "checks.mergeBranches",
          runMerge,
          "checks.mergeBranches needs a complete working model when ours is omitted. Set reads: { all: true } or supply the full ours snapshot.",
        )
      : onWorkingWithTouched(ctx, "checks.mergeBranches", runMerge);
  },
  /** Rebase a command batch authored against an earlier `base` model onto the live working head (or an explicit `head` snapshot); preserves `originalDiff` even on conflict and surfaces structured `conflicts` + `blockingDeterminationIds`. */
  rebaseCommands(ctx: ScriptContext, spec: RebaseCommandsSpec): RebaseCommandsResult {
    assertNotPartialSlice(spec.base, "base", "checks.rebaseCommands");
    if (spec.head !== undefined) assertNotPartialSlice(spec.head, "head", "checks.rebaseCommands");
    const runRebase = (model: ModelState): RebaseCommandsResult =>
      kernelRebaseCommands(spec.base, spec.head ?? model, spec.commands, {
        ...(spec.overrideDeterminationIds ? { overrideDeterminationIds: spec.overrideDeterminationIds } : {}),
      });
    // A partial read can hide existing records or active governing determinations on head.
    return spec.head === undefined
      ? onCompleteWorking(
          ctx,
          "checks.rebaseCommands",
          runRebase,
          "checks.rebaseCommands needs a complete working model when head is omitted. Set reads: { all: true } or supply the full head snapshot.",
        )
      : onWorkingWithTouched(ctx, "checks.rebaseCommands", runRebase);
  },
  /**
   * Per missing input, how many of a run's results it holds back, and the
   * one to ask for first (`ask`). Each result says what it is missing
   * (`missing: []` when complete); one that doesn't is refused, never ready.
   */
  blockingInputs(_ctx: ScriptContext, results: readonly BlockedResultInput[]): BlockingInputsReport {
    try {
      return blockingInputs(results);
    } catch (error) {
      if (error instanceof TypeError) throw new Error(`checks.blockingInputs: ${error.message}`);
      throw error;
    }
  },
  /** Build a deterministic Git-style branch, commit & version DAG (`lanes`, `nodes`, `edges` incl. fork & merge curves, ahead/behind counts) from Main + branch history. */
  historyGraph(_ctx: ScriptContext, spec: BuildHistoryGraphInput): HistoryGraph {
    return buildHistoryGraph(spec);
  },
  /**
   * Which group of elements changed a result: works `result(ctx)` out on the
   * model as it is, then with each group taken out in memory (nothing is
   * saved), and names the groups whose removal changes it (`changedBy`) or,
   * given `before`, gives the earlier answer back (`restoredBy`).
   */
  whichChanged<T>(ctx: ScriptContext, spec: WhichChangedSpec<T>): WhichChangedReport<T> {
    return whichChanged(ctx, spec);
  },
  /** Bounded findings grouped by rule and level, with actual rule coverage on the native model the script read. */
  groupedClashReport(ctx: ScriptContext, spec: GroupedLintOptions = {}): GroupedLintReport {
    return onWorking(ctx, "checks.groupedClashReport", (model) => evaluateGroupedLint(model, spec, sliceOf(ctx)?.complete === true));
  },
  /** Collapse consecutive repetitive micro-commits on the same lane & actor into expandable groups while preserving tips, tags, fork points, and merge endpoints. */
  collapseHistoryRows(
    _ctx: ScriptContext,
    spec: {
      readonly nodes: readonly HistoryGraphNode[];
      readonly edges: readonly HistoryGraphEdge[];
      readonly minRunLength?: number;
      readonly expandedGroupIds?: readonly string[];
    },
  ): { readonly rows: CollapsedHistoryLayout["rows"]; readonly rowIndexByNodeId: Readonly<Record<string, number>> } {
    const out = collapseHistoryRows(spec.nodes, spec.edges, {
      ...(spec.minRunLength !== undefined ? { minRunLength: spec.minRunLength } : {}),
      ...(spec.expandedGroupIds ? { expandedGroupIds: new Set(spec.expandedGroupIds) } : {}),
    });
    return { rows: out.rows, rowIndexByNodeId: Object.fromEntries(out.rowIndexByNodeId.entries()) };
  },
  /** Join two registers of the same documents by a key column (door mark, equipment tag, panel and poles) and sort every row into agree, differ (cell by cell), and only in one register. Reads only the rows given. */
  compareRegisters(_ctx: ScriptContext, spec: CompareRegistersSpec): RegisterComparison {
    if (spec) assertKnownOptions(spec, REGISTER_OPTIONS, "checks.compareRegisters");
    for (const side of [spec?.a, spec?.b]) {
      if (side) assertKnownOptions(side, REGISTER_SIDE_OPTIONS, "checks.compareRegisters register");
    }
    try {
      return compareRegisters(spec);
    } catch (error) {
      if (error instanceof TypeError) throw new Error(`checks.compareRegisters: ${error.message}`);
      throw error;
    }
  },
};
