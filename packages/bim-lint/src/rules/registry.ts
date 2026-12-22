import type { BimElement, Component, ElementKind, ModelState, Vec2 } from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-kernel/packs";
import type { Aabb, PairMeasure } from "../geometry/convex";
import { isKnownRulePack, type Finding, type LintConfig, type LinkedModelIndex, type LinkedRef, type RulePack, type Ruleset, type Severity } from "../types";
import type { BodyRecord, IndexState, Surface } from "../index-state";

/**
 * Rules are data plus a small pure function. A new rule is one file (or a
 * few lines in its pack), one line in RULES, and a golden test that fires
 * and one near miss that doesn't. Rules never edit the model and never
 * rank: they report what a deterministic test found. A rule that catches an
 * error says so with `emitNotChecked`: finding nothing reads as a pass.
 */

export type RuleScope =
  /** Runs for each of our elements in scope whose kind it lists. */
  | "element"
  /** Runs for views, sheets, viewports and diagram views the edit touched (all of them in a full check). */
  | "document"
  /** Runs for systems with an element in scope. */
  | "system"
  /** Runs only on the elements this edit changed, comparing them with how they were. */
  | "edit";

export interface RuleContext {
  readonly model: ModelState;
  readonly config: LintConfig;
  /** A scoped caller can flag dependencies it could not load for a subject. */
  readonly readIssue?: (element: BimElement) => string | undefined;
  /** Linked inputs in scope for this run. Empty when include_linked is false. */
  readonly linked: readonly LinkedModelIndex[];
  /** The model before the edit (edit-scope rules only). */
  readonly previous: ModelState | null;
  /** Elements the edit changed (empty in a full check): pair findings are worded from their side. */
  readonly changed: ReadonlySet<string>;
  /** Kinds changed across both sides of a committed edit, when known. */
  readonly changedKinds?: ReadonlySet<string>;
  /** When set, clash pairs are measured only from these elements (see LintScope.pairsFrom). */
  readonly pairsFrom: ReadonlySet<string> | null;
  /** True when an agent made the edit being linted. */
  readonly editedByAgent: boolean;
  /** Project name the title block should print, when the caller knows it. */
  readonly projectName: string | null;
  /**
   * This rule's parameters as they apply now: each declared default
   * (`RuleDef.params`), then the firm's, the project's and the session's
   * values over it. A stored value of the wrong type or out of range is
   * left out, so the default applies. Empty for a rule that declares none
   * and has none set.
   */
  readonly params: Readonly<Record<string, RuleParamValue>>;
  body(id: string): BodyRecord | undefined;
  /** Bodies whose boxes meet `box`. Body and surface reads respect include_linked. */
  bodiesNear(box: Aabb): BodyRecord[];
  /** Native components whose conservative plan bounds meet this rectangle, regardless of height. */
  componentsNear(min: Vec2, max: Vec2): Component[];
  /** Like bodiesNear, without linked bodies that are never clash obstacles (spaces, openings, furniture). */
  obstaclesNear(box: Aabb): BodyRecord[];
  /** Surfaces (slabs, roofs, spaces, rooms) whose plan footprint contains the point. */
  surfacesAt(x: number, y: number): Surface[];
  /** Surfaces whose box meets `box`. */
  surfacesNear(box: Aabb): Surface[];
  /** Run elements (segments, fittings) of a system, and the parts they connect. */
  systemMembers(systemId: string): readonly string[];
  /** Clash measurements already made for this pair (to this far distance), kept until either element changes. */
  measured(a: string, b: string, far: number): PairMeasure | undefined;
  remember(a: string, b: string, far: number, m: PairMeasure): void;
  /** Our ceiling components (hosts for ceiling terminals). */
  nativeCeilings(): readonly string[];
  /** True when two of our elements are joined by a link, or both join the same fitting or segment (they meet by design). */
  joined(a: string, b: string): boolean;
  /**
   * False when two of our elements never stand at the same time by their phases (one is
   * demolished before the other is built): they can't clash. True for linked or unknown ids.
   */
  coexists(a: string, b: string): boolean;
  levelNameOf(el: BimElement): string;
  /** Floor elevation of one of our levels by name (exact or normalised), or null. */
  elevationOfLevel(name: string): number | null;
  name(id: string): string;
  /**
   * A value worked out once per check run and shared by every call of every rule in that run.
   * A rule that runs per system (or per element) but needs a read of the whole model asks for it
   * here, so the read is made once however many systems the run visits. `key` names the value;
   * start it with the rule's or the add-on's own name. Nothing is kept between runs.
   */
  once<T>(key: string, compute: () => T): T;
  emit(f: Omit<Finding, "id" | "elementIds"> & { readonly elementIds: readonly string[]; readonly linked?: readonly LinkedRef[] }): void;
}

export interface AvailabilityContext {
  /** A script slice can omit records even inside the area being checked. */
  readonly partial?: boolean;
  /** A before/after comparison with explicit pair subjects, rather than a catalog or full scan. */
  readonly scopedEdit?: boolean;
  readonly model: ModelState;
  /** Linked inputs in scope for this run. Empty when include_linked is false. */
  readonly linked: readonly LinkedModelIndex[];
  readonly hasNativeCeilings: boolean;
}

/** Built-in kernel element kind or add-on-owned kind (`pack.kind`). */
export type LintElementKind = ElementKind | `${string}.${string}`;

export interface RuleDef {
  readonly id: string;
  readonly version: number;
  readonly pack: RulePack;
  /**
   * Include this add-on rule in coordination checks and their named category
   * (`checks.clashReport({ types: ["junctions"] })`, `["structure"]`).
   */
  readonly coordinationGroup?: "junctions" | "structure" | "door_clearance";
  /** The rule reports solids that overlap, so a check for hard clashes (`types: ["hard"]`) runs it too. */
  readonly hardClash?: boolean;
  /** A cheap element rule to run on touched parts during script preview, even without a requested clash report. */
  readonly previewOnPlacement?: boolean;
  readonly severity: Severity;
  /** Plain words: what it flags. */
  readonly title: string;
  readonly scope: RuleScope;
  readonly kinds?: readonly LintElementKind[];
  /** Narrow a document kind before dispatch, so coverage counts only documents this rule can check. */
  documentTarget?(model: ModelState, element: BimElement): boolean;
  /**
   * Other kinds the rule reads (a column rule that reads the footing under
   * it). When an edit changes one, the rule re-runs on every element it
   * lints, not only those near the edit, so a deleted footing re-flags its
   * column. Element-scope rules only.
   */
  readonly reads?: readonly LintElementKind[];
  /** The records this subject uses, including missing named targets. Used to load scoped previews and match indirect edits without changing a finding's identity. */
  dependencyIds?(model: ModelState, subject: BimElement): readonly string[];
  /** Check the inputs of a named rule before finding its subjects. A missing system may itself be an incomplete read. */
  partialModelReadIssue?(model: ModelState, scope: PackReadScope): string | null;
  /** Check a partial script slice against a subject's named dependencies, when bringing every record of a kind is unnecessary. */
  partialReadIssue?(model: ModelState, subject: BimElement, scope: PackReadScope): string | null;
  /** Specific owners to recheck when their named targets change, including deleted target ids. */
  readersOf?(index: Pick<IndexState, "wallsAttachedTo">, changedIds: readonly string[]): Iterable<BimElement>;
  /**
   * Restrict the rule to pair subjects (see RuleContext.pairsFrom), except
   * for edits whose declared dependencies reach the whole edit scope.
   */
  readonly pairsOnly?: boolean;
  /** Obstacles whose edits must also recheck nearby pair subjects, even when
   * the obstacle runs pair rules itself. Supply the maximum search distance
   * beyond the normal clash tolerance, in millimetres. */
  readonly pairObstacles?: {
    readonly kinds: readonly LintElementKind[];
    readonly paddingMm?: number;
    /** Recheck this rule across the existing edit scope when any of these
     * kinds change. Use for associations that need no physical contact. */
    readonly fullScopeOn?: readonly LintElementKind[];
  };
  /**
   * Where the rule runs among the others, lower first (built-in groups are
   * 100–1200 in steps of 100). A rule without one runs after every ranked
   * rule, in the order it was contributed.
   */
  readonly rank?: number;
  /**
   * What a firm or a project can set on this rule, by name: each parameter's
   * type, default and what it does. Read in `run` from `ctx.params`. Listed
   * wherever rules are listed (the rules panel, `checks.rules`, the published
   * rule reference), so say the unit in `unit` and the meaning in plain words.
   */
  readonly params?: Readonly<Record<string, RuleParamDef>>;
  /**
   * Where the limits this rule checks against are set, when they are not its
   * own parameters: a script read or a settings record, in words a person can
   * follow ("plumbing.getCodeRules(ctx).venting"). Listed with the rule.
   */
  readonly limits?: string;
  /** Null when it can run on this model; else why it can't yet (shown as "not available"). */
  available?(ctx: AvailabilityContext): string | null;
  run(ctx: RuleContext, el: BimElement): void;
}

/** A rule that inherits metadata from its subject's named type only needs
 * that record. Untyped instances need none. Keep missing reads distinct
 * from a missing type in a complete catalogue. */
export function elementTypeReadIssue(rule: string, kind: LintElementKind): NonNullable<RuleDef["partialReadIssue"]> {
  return (model, subject, scope) => {
    if (subject.kind === kind && "typeId" in subject && typeof subject.typeId === "string"
      && subject.typeId && !model.elements[subject.typeId] && !scope.holdsAll("element_type")) {
      return `To run ${rule}, include ${kind} type "${subject.typeId}" in reads.ids or add element_type to reads.kinds.`;
    }
    return null;
  };
}

/** Which packs each ruleset runs. */
export const RULESET_PACKS: Readonly<Record<Ruleset, readonly RulePack[]>> = {
  default: ["coordination", "placement", "clearance", "systems", "documents", "electrical"],
  coordination: ["coordination", "placement", "clearance"],
  documents: ["documents"],
  issue: ["coordination", "placement", "clearance", "systems", "documents", "electrical", "process"],
};

/** Rulesets that also run every add-on pack's rules (a pack's `pack` is its namespace, never a built-in pack). */
const RULESETS_WITH_PACK_RULES: ReadonlySet<Ruleset> = new Set<Ruleset>(["default", "issue"]);

function includedInRuleset(rule: RuleDef, packs: ReadonlySet<string>, withPackRules: boolean): boolean {
  return packs.has(rule.pack) || (withPackRules && !isKnownRulePack(rule.pack)) ||
    (rule.coordinationGroup !== undefined && packs.has("coordination"));
}

/** Scalar or string-list parameter value passed as a rule override from project or firm settings. */
export type RuleParamValue = number | string | boolean | readonly string[];

export type RuleParamType = "number" | "string" | "boolean" | "string_list";

/** One parameter a rule declares: plain data, so it can be listed, published and checked without running the rule. */
export interface RuleParamDef {
  readonly type: RuleParamType;
  /** The value the rule uses when nobody has set one. */
  readonly default: RuleParamValue;
  /** Plain words: what the value changes. */
  readonly description: string;
  /** The unit a number is in ("in", "ft", "%", "ratio"). */
  readonly unit?: string;
  /** Smallest and largest number accepted. */
  readonly min?: number;
  readonly max?: number;
  /** The only words accepted (a `string`, or each item of a `string_list`). */
  readonly options?: readonly string[];
}

/** Per-rule override supplied by project or firm settings (enable/disable, severity, or parameter thresholds). */
export interface RuleOverride {
  readonly enabled?: boolean;
  readonly severity?: Severity;
  readonly params?: Readonly<Record<string, RuleParamValue>>;
  /** Why the rule departs from how it ships. */
  readonly note?: string;
}

/** Map of rule id → override from project or firm settings. */
export type RuleOverrideMap = Readonly<Record<string, RuleOverride>>;

/** Extended configuration view that optionally carries per-rule overrides alongside standard LintConfig fields. */
export interface ExtensibleRuleConfig extends Pick<LintConfig, "ruleset" | "disabled_rules"> {
  readonly rule_overrides?: RuleOverrideMap;
}

/** Where a rule's setting comes from: the model's firm record, its project record, or this session's own settings. */
export type RuleSettingSource = "firm" | "project" | "session";

/** One declared parameter with the value in force. */
export interface RuleParamEntry extends RuleParamDef {
  readonly name: string;
  readonly value: RuleParamValue;
  /** True when a setting replaced the default. */
  readonly overridden: boolean;
}

/** Inspectable metadata for one lint rule under a given configuration. */
export interface RuleConfigEntry {
  readonly id: string;
  readonly version: number;
  readonly pack: RulePack;
  /** "kernel" for built-in rules, or "addon" for add-on contributed rules. */
  readonly source: "kernel" | "addon";
  readonly scope: RuleScope;
  readonly title: string;
  readonly defaultSeverity: Severity;
  readonly severity: Severity;
  readonly inRuleset: boolean;
  readonly enabled: boolean;
  readonly hasOverride: boolean;
  /** Parameter values in force: declared defaults with any settings over them. */
  readonly params: Readonly<Record<string, RuleParamValue>>;
  /** The parameters the rule declares, each with its default and the value in force. */
  readonly parameters: readonly RuleParamEntry[];
  /** Where the limits it checks against are set, when they are not its parameters (`RuleDef.limits`). */
  readonly limits?: string;
  /** The layers that set something on this rule, lowest first. Present when the caller says where settings came from (`inspectLintRules` with layers). */
  readonly setBy?: readonly RuleSettingSource[];
}

/** Whether a rule ships with the built-in kernel or comes from an add-on pack. */
export function ruleSourceOf(rule: Pick<RuleDef, "id" | "pack">, builtinIds?: ReadonlySet<string>): "kernel" | "addon" {
  if (builtinIds) return builtinIds.has(rule.id) ? "kernel" : "addon";
  return isKnownRulePack(rule.pack) ? "kernel" : "addon";
}

/** Merge layered rule overrides (e.g. firm defaults overridden by project settings) without mutating inputs. */
export function mergeRuleOverrides(base?: RuleOverrideMap, patch?: RuleOverrideMap): RuleOverrideMap {
  if (!base && !patch) return {};
  if (!base) return { ...patch };
  if (!patch) return { ...base };
  const merged: Record<string, RuleOverride> = { ...base };
  for (const [ruleId, next] of Object.entries(patch)) {
    const prev = merged[ruleId];
    if (!prev) {
      merged[ruleId] = next;
    } else {
      const params = prev.params || next.params ? { ...(prev.params ?? {}), ...(next.params ?? {}) } : undefined;
      merged[ruleId] = {
        ...prev,
        ...next,
        ...(params ? { params } : {}),
      };
    }
  }
  return merged;
}

const isStringList = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

/** Why `value` can't be this parameter's value, in words; null when it can. */
export function ruleParamProblem(name: string, def: RuleParamDef, value: unknown): string | null {
  const unit = def.unit ? ` ${def.unit}` : "";
  if (def.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return `${name} is a number${def.unit ? ` in ${def.unit}` : ""}`;
    if (def.min !== undefined && value < def.min) return `${name} can't be less than ${def.min}${unit}; ${value} was given`;
    if (def.max !== undefined && value > def.max) return `${name} can't be more than ${def.max}${unit}; ${value} was given`;
    return null;
  }
  if (def.type === "boolean") return typeof value === "boolean" ? null : `${name} is true or false`;
  if (def.type === "string") {
    if (typeof value !== "string") return `${name} is text`;
    return def.options && !def.options.includes(value) ? `${name} is one of ${def.options.join(", ")}; "${value}" was given` : null;
  }
  if (!isStringList(value)) return `${name} is a list of words`;
  const unknown = def.options ? value.find((v) => !def.options?.includes(v)) : undefined;
  return unknown !== undefined ? `${name} takes ${def.options?.join(", ")}; "${unknown}" was given` : null;
}

/**
 * Why these settings can't be saved for `rule`, in words (a strict writer's
 * check; readers skip a bad value instead). A rule that declares no
 * parameters takes none.
 */
export function ruleOverrideProblems(rule: Pick<RuleDef, "id" | "params">, override: RuleOverride): string[] {
  const out: string[] = [];
  const declared = rule.params ?? {};
  for (const [name, value] of Object.entries(override.params ?? {})) {
    const def = declared[name];
    if (!def) {
      const names = Object.keys(declared);
      out.push(`${rule.id} has no parameter "${name}"${names.length > 0 ? ` (it takes ${names.join(", ")})` : " (it takes none)"}`);
      continue;
    }
    const problem = ruleParamProblem(name, def, value);
    if (problem) out.push(`${rule.id}: ${problem}`);
  }
  return out;
}

/** A rule's declared defaults by parameter name. */
export function ruleParamDefaults(rule: Pick<RuleDef, "params">): Readonly<Record<string, RuleParamValue>> {
  const out: Record<string, RuleParamValue> = {};
  for (const [name, def] of Object.entries(rule.params ?? {})) out[name] = def.default;
  return out;
}

/**
 * A rule's parameter values in force: declared defaults, then the settings
 * over them. A setting for a declared parameter that is the wrong type or
 * out of range is skipped (the default applies); a setting for a name the
 * rule doesn't declare is passed through as given, as rules without a
 * declaration have always read them.
 */
export function effectiveRuleParams(rule: Pick<RuleDef, "params">, set?: Readonly<Record<string, RuleParamValue>>): Readonly<Record<string, RuleParamValue>> {
  const out: Record<string, RuleParamValue> = { ...ruleParamDefaults(rule) };
  if (!set) return out;
  const declared = rule.params ?? {};
  for (const [name, value] of Object.entries(set)) {
    const def = declared[name];
    if (def && ruleParamProblem(name, def, value) !== null) continue;
    out[name] = value;
  }
  return out;
}

/** Read effective parameter values for one rule by merging rule defaults with any configured overrides. */
export function resolveRuleParams<T extends Readonly<Record<string, RuleParamValue>> = Readonly<Record<string, RuleParamValue>>>(
  config: ExtensibleRuleConfig,
  ruleId: string,
  defaults?: T,
): Readonly<Record<string, RuleParamValue>> {
  const overrideParams = config.rule_overrides?.[ruleId]?.params;
  if (!overrideParams) return defaults ? { ...defaults } : {};
  return { ...(defaults ?? {}), ...overrideParams };
}

const sameValue = (a: RuleParamValue, b: RuleParamValue): boolean =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));

/** Resolve one rule's effective state (enabled, severity, source, params) under `config`. */
export function resolveRuleConfig(
  rule: RuleDef,
  config: ExtensibleRuleConfig,
  builtinIds?: ReadonlySet<string>,
  setBy?: readonly RuleSettingSource[],
): RuleConfigEntry {
  const packs = new Set<string>(RULESET_PACKS[config.ruleset]);
  const withPackRules = RULESETS_WITH_PACK_RULES.has(config.ruleset);
  const off = new Set(config.disabled_rules);
  const inRuleset = includedInRuleset(rule, packs, withPackRules);
  const override = config.rule_overrides?.[rule.id];
  const enabled =
    override?.enabled !== undefined ? override.enabled : inRuleset && !off.has(rule.id);
  const severity = override?.severity ?? rule.severity;
  const params = effectiveRuleParams(rule, override?.params);
  const parameters = Object.entries(rule.params ?? {}).map(([name, def]): RuleParamEntry => {
    const value = params[name] ?? def.default;
    return { name, ...def, value, overridden: !sameValue(value, def.default) };
  });
  const hasOverride =
    override !== undefined &&
    (override.enabled !== undefined ||
      override.severity !== undefined ||
      (override.params !== undefined && Object.keys(override.params).length > 0));
  return {
    id: rule.id,
    version: rule.version,
    pack: rule.pack,
    source: ruleSourceOf(rule, builtinIds),
    scope: rule.scope,
    title: rule.title,
    defaultSeverity: rule.severity,
    severity,
    inRuleset,
    enabled,
    hasOverride,
    params,
    parameters,
    ...(rule.limits ? { limits: rule.limits } : {}),
    ...(setBy && setBy.length > 0 ? { setBy } : {}),
  };
}

/** Inspect every rule in `rules` with its resolved configuration, source, severity, and active overrides. */
export function inspectLintRules(
  rules: readonly RuleDef[],
  config: ExtensibleRuleConfig,
  builtinIds?: ReadonlySet<string>,
  setBy?: Readonly<Record<string, readonly RuleSettingSource[]>>,
): RuleConfigEntry[] {
  return rules.map((r) => resolveRuleConfig(r, config, builtinIds, setBy?.[r.id]));
}

export function rulesFor(rules: readonly RuleDef[], config: ExtensibleRuleConfig): RuleDef[] {
  const packs = new Set<string>(RULESET_PACKS[config.ruleset]);
  const withPackRules = RULESETS_WITH_PACK_RULES.has(config.ruleset);
  const off = new Set(config.disabled_rules);
  const overrides = config.rule_overrides;
  const out: RuleDef[] = [];
  for (const r of rules) {
    const override = overrides?.[r.id];
    const inRuleset = includedInRuleset(r, packs, withPackRules);
    const enabled = override?.enabled !== undefined ? override.enabled : inRuleset && !off.has(r.id);
    if (!enabled) continue;
    // A rule can escalate a finding above its declared severity. An explicit setting also covers those findings.
    const severityOverride = override?.severity;
    const withParams = r.params !== undefined || override?.params !== undefined;
    if (!severityOverride && !withParams) {
      out.push(r);
      continue;
    }
    const params = withParams ? Object.freeze(effectiveRuleParams(r, override?.params)) : undefined;
    // One derived context per run: the engine builds a context once per run and calls the rule on every element with it.
    const derived = new WeakMap<RuleContext, RuleContext>();
    const contextFor = (ctx: RuleContext): RuleContext => {
      let own = derived.get(ctx);
      if (!own) {
        own = {
          ...ctx,
          ...(params ? { params } : {}),
          ...(severityOverride ? { emit: (f) => ctx.emit({ ...f, severity: severityOverride, ...(f.severity !== severityOverride ? { severityFrom: f.severity } : {}) }) } : {}),
        };
        derived.set(ctx, own);
      }
      return own;
    };
    out.push({
      ...r,
      ...(severityOverride ? { severity: severityOverride } : {}),
      run: (ctx, el) => r.run(contextFor(ctx), el),
    });
  }
  return out;
}

const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 2, warning: 1, info: 0 };

/** True when `to` is less serious than `from`. */
export function severityLowered(from: Severity, to: Severity | undefined): boolean {
  return to !== undefined && SEVERITY_ORDER[to] < SEVERITY_ORDER[from];
}

/**
 * True when a rule's title cites a code clause: a code's letters followed by a
 * section number ("IPC 903.5", "IPC Table 909.1", "NEC 210.8", "NFPA 13"), or "§".
 * Turning such a rule off or making it less serious is a departure from that
 * code, so a stored setting that does it has to say why.
 */
export function citesCodeClause(title: string): boolean {
  return /\b[A-Z]{2,}[A-Z0-9-]*\s+(?:\d{4}\s+)?(?:Table\s+)?\d+(?:\.\d+)*\b|§\s*\d/.test(title);
}

const MAX_ID = 160;

/** A finding's subject as it goes into the id: trimmed, with the id's own separator escaped so it can't read as another part. Empty: none. */
function findingSubject(subject: string | undefined): string {
  return (subject ?? "").trim().replace(/%/g, "%25").replace(/\|/g, "%7C");
}

/** Stable finding id: rule plus sorted ids (ours, then linked GlobalIds), then `subject:<what was reviewed>` when the finding has one; long ones are shortened deterministically. */
export function findingId(rule: string, elementIds: readonly string[], linked: readonly LinkedRef[] = [], subject?: string): string {
  const about = findingSubject(subject);
  const parts = [...[...elementIds].sort(), ...linked.map((l) => `linked:${l.globalId}`).sort(), ...(about ? [`subject:${about}`] : [])];
  const id = `${rule}:${parts.join("|")}`;
  if (id.length <= MAX_ID) return id;
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${id.slice(0, MAX_ID - 10)}#${(h >>> 0).toString(16)}`;
}
