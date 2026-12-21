import type { PartCategory } from "../parts";
import { readonlyElementValues, recordsOfKinds } from "../store";
import type { BimElement, ElementId, ElementKind, ModelState, ParamValue, PartInstance, PartTypeElement } from "../types";
import { elementTypeValue } from "../elements/types";
import type { ClassId, ClassIndex, ObjectClass, RecognitionCondition, Registry } from "./types";

/**
 * Class recognition compiled into one pass over the model. Each class's
 * recognition rule becomes a closure filed under the element kinds (and part
 * categories) it can match, so an element is only tested against classes that
 * could be it. An element belongs to every class that recognizes it directly;
 * ancestors are implied, never stored. Indexes are cached per (registry,
 * element record), so a schedule, a tag pass and an agent read in the same
 * revision share one scan.
 *
 * After an edit the index is carried, not rebuilt (`carryClassIndexes` with
 * the edit's changed ids): a class none of the changed elements was or now is
 * keeps its list, and a class one of them touched is re-listed from the kind
 * index over the kinds it can match, each element recognized once per object
 * (memoised). A record with no carried index is built cold in one pass.
 * An element's classes read in registry order, whatever the model holds.
 *
 * `param.<key>` reads a part's own value over its type's, and any other
 * element's own `values` over its element type's (`elementTypeValue`); a
 * type's edit re-lists the classes that read one.
 *
 * A condition may read the element's system (`system.systemKind`): a run
 * segment on a `civil.storm` system is a storm pipe with no class of its own.
 * Such classes are re-listed when a system changes, as part classes are when
 * a part type does.
 *
 * An element that names its class (`classId`, ElementCore) is in that class
 * when the registry knows it (and it isn't abstract), whatever the class's
 * recognition rule says; recognition rules still answer for everything else
 * it is. An id the registry doesn't know is kept as stored and ignored here.
 */

/** An element, its part type (parts) and its system (run segments, fittings): what a condition can read. */
type Test = (el: BimElement, type: PartTypeElement | undefined, system: BimElement | undefined, coreType: BimElement | undefined) => boolean;

interface Compiled {
  readonly id: ClassId;
  readonly slot: number;
  /** `null` when the rule has no `where` conditions (unconditional match). */
  readonly test: Test | null;
  readonly needsSystem: boolean;
  readonly needsCoreType: boolean;
}

/** Pre-grouped rules for one element kind or part category: separates unconditional hits from conditional predicates and tracks whether `system` or `coreType` lookups are ever needed for this bucket. */
interface RulePlan {
  readonly unconditionalSlots: readonly number[];
  /** Non-negative when `unconditionalSlots.length === 1`, `-1` otherwise (fast path for the common 1:1 kind→class case). */
  readonly singleUnconditionalSlot: number;
  readonly conditional: readonly Compiled[];
  readonly needsSystem: boolean;
  readonly needsCoreType: boolean;
}

interface Recognized {
  readonly type: PartTypeElement | undefined;
  readonly system: BimElement | undefined;
  readonly coreType: BimElement | undefined;
  readonly classes: readonly ClassId[];
}

interface Recognizer {
  readonly byKind: ReadonlyMap<string, readonly Compiled[]>;
  readonly byCategory: ReadonlyMap<PartCategory, readonly Compiled[]>;
  readonly byKindPlan: ReadonlyMap<string, RulePlan>;
  readonly byCategoryPlan: ReadonlyMap<PartCategory, RulePlan>;
  /** Classes with conditions only: tested against every element. */
  readonly anyKind: readonly Compiled[];
  readonly anyKindNeedsSystem: boolean;
  readonly anyKindNeedsCoreType: boolean;
  readonly rank: ReadonlyMap<ClassId, number>;
  readonly slotIds: readonly ClassId[];
  /** The element kinds a class can recognize directly; null when any kind can be (conditions only). */
  readonly kindsOf: ReadonlyMap<ClassId, readonly string[] | null>;
  /** Classes a part can be: a part type's edit can change any of them without touching the part. */
  readonly partClasses: ReadonlySet<ClassId>;
  /** Classes whose conditions read the element's system (`system.<property>`): a system's edit can change them without touching its runs. */
  readonly systemClasses: ReadonlySet<ClassId>;
  /** Classes whose conditions read `param.<key>`: an element type's edit can change them without touching its elements. */
  readonly paramClasses: ReadonlySet<ClassId>;
  /** Per element object, the classes that recognize it directly and the part type they were read with. */
  readonly memo: WeakMap<BimElement, Recognized>;
  /** Classes an element may name explicitly (`classId`): every class the registry knows that isn't abstract. */
  readonly explicit: ReadonlySet<ClassId>;
}

/** The registry-known class an element names itself (`classId`), or null. */
function explicitClassOf(r: Recognizer, el: BimElement): ClassId | null {
  const id: unknown = (el as { readonly classId?: unknown }).classId;
  return typeof id === "string" && r.explicit.has(id) ? id : null;
}

const NONE: readonly ClassId[] = Object.freeze([]);
const NO_RECORD: Readonly<Record<string, BimElement>> = Object.freeze({});

const recognizers = new WeakMap<Registry, Recognizer>();

function buildRulePlan(list: readonly Compiled[], allowCoreType: boolean): RulePlan {
  const unconditionalSlots: number[] = [];
  const conditional: Compiled[] = [];
  let needsSystem = false;
  let needsCoreType = false;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    if (c.test === null) {
      unconditionalSlots.push(c.slot);
    } else {
      conditional.push(c);
      if (c.needsSystem) needsSystem = true;
      if (allowCoreType && c.needsCoreType) needsCoreType = true;
    }
  }
  return {
    unconditionalSlots,
    singleUnconditionalSlot: unconditionalSlots.length === 1 ? (unconditionalSlots[0] ?? -1) : -1,
    conditional,
    needsSystem,
    needsCoreType,
  };
}

function recognizerFor(registry: Registry): Recognizer {
  const cached = recognizers.get(registry);
  if (cached) return cached;
  const byKind = new Map<string, Compiled[]>();
  const byCategory = new Map<PartCategory, Compiled[]>();
  const anyKind: Compiled[] = [];
  const rank = new Map<ClassId, number>();
  const slotIds: ClassId[] = [];
  const kindsOf = new Map<ClassId, readonly string[] | null>();
  const partClasses = new Set<ClassId>();
  const systemClasses = new Set<ClassId>();
  const paramClasses = new Set<ClassId>();
  const file = <K>(map: Map<K, Compiled[]>, key: K, c: Compiled) => {
    const list = map.get(key);
    if (list) list.push(c);
    else map.set(key, [c]);
  };
  for (const cls of registry.listClasses()) {
    const rule = cls.recognize;
    if (!rule) continue;
    const slot = rank.size;
    rank.set(cls.id, slot);
    slotIds.push(cls.id);
    const where = rule.where ?? [];
    const needsSystem = where.some((c) => c.path.startsWith(SYSTEM_PATH));
    const needsCoreType = where.some((c) => c.path.startsWith("param."));
    const compiled: Compiled = { id: cls.id, slot, test: compileConditions(where), needsSystem, needsCoreType };
    const kinds = rule.elementKinds ?? [];
    const categories = rule.partCategories ?? [];
    for (const kind of kinds) if (kind !== "part" || categories.length === 0) file(byKind, kind, compiled);
    for (const category of categories) file(byCategory, category, compiled);
    const any = kinds.length === 0 && categories.length === 0 && where.length > 0;
    if (any) anyKind.push(compiled);
    const direct = new Set<string>(kinds.filter((k) => k !== "part" || categories.length === 0));
    if (categories.length > 0) direct.add("part");
    kindsOf.set(cls.id, any ? null : [...direct]);
    if (any || direct.has("part")) partClasses.add(cls.id);
    if (needsSystem) systemClasses.add(cls.id);
    if (needsCoreType) paramClasses.add(cls.id);
  }
  const byKindPlan = new Map<string, RulePlan>();
  for (const [kind, list] of byKind) byKindPlan.set(kind, buildRulePlan(list, kind !== "part"));
  const byCategoryPlan = new Map<PartCategory, RulePlan>();
  for (const [category, list] of byCategory) byCategoryPlan.set(category, buildRulePlan(list, false));
  const anyKindNeedsSystem = anyKind.some((c) => c.needsSystem);
  const anyKindNeedsCoreType = anyKind.some((c) => c.needsCoreType);
  const explicit = new Set(registry.listClasses().map((c) => c.id));
  const built: Recognizer = {
    byKind,
    byCategory,
    byKindPlan,
    byCategoryPlan,
    anyKind,
    anyKindNeedsSystem,
    anyKindNeedsCoreType,
    rank,
    slotIds,
    kindsOf,
    partClasses,
    systemClasses,
    paramClasses,
    memo: new WeakMap(),
    explicit,
  };
  recognizers.set(registry, built);
  return built;
}

/** The classes that recognize `el` directly (read with its part type), in registry order; memoised per element object and type. */
function recognizeElement(r: Recognizer, el: BimElement, type: PartTypeElement | undefined, system: BimElement | undefined, coreType: BimElement | undefined): readonly ClassId[] {
  const hit = r.memo.get(el);
  if (hit && hit.type === type && hit.system === system && hit.coreType === coreType) return hit.classes;
  const found: ClassId[] = [];
  const tryAll = (candidates: readonly Compiled[] | undefined) => {
    if (!candidates) return;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c && (c.test === null || c.test(el, type, system, coreType)) && !found.includes(c.id)) found.push(c.id);
    }
  };
  if (type) tryAll(r.byCategory.get(type.definition.category));
  tryAll(r.byKind.get(el.kind));
  if (r.anyKind.length > 0) tryAll(r.anyKind);
  const ranked = found.length === 0 ? NONE : found.length > 1 ? found.sort((a, b) => (r.rank.get(a) ?? 0) - (r.rank.get(b) ?? 0)) : found;
  const named = explicitClassOf(r, el);
  const classes = named === null || ranked.includes(named) ? ranked : [named, ...ranked];
  r.memo.set(el, { type, system, coreType, classes });
  return classes;
}

/** A stored part type that actually carries a definition object (guards against malformed stored records). */
function partTypeWithDefinition(el: BimElement | undefined): PartTypeElement | undefined {
  return el?.kind === "part_type" && typeof el.definition === "object" && el.definition !== null ? el : undefined;
}

/** The part type a part is recognized with, looked up once per type id per record. */
function typeReader(elements: ModelState["elements"]): (el: BimElement) => PartTypeElement | undefined {
  const seen = new Map<string, PartTypeElement | undefined>();
  return (el) => {
    if (el.kind !== "part") return undefined;
    if (seen.has(el.typeId)) return seen.get(el.typeId);
    const type = partTypeWithDefinition(elements[el.typeId]);
    seen.set(el.typeId, type);
    return type;
  };
}

/** `system.<property>`: a property of the element's system (`system.systemKind`), for run segments and fittings. */
const SYSTEM_PATH = "system.";

/** The id of the system an element runs in, or null (only runs, fittings and risers have one). */
function systemIdOf(el: BimElement): string | null {
  const id: unknown = (el as { readonly systemId?: unknown }).systemId;
  return typeof id === "string" ? id : null;
}

/** The type a non-part element names (`typeId`: an `element_type`, or a part type), read from its record. */
function coreTypeIn(elements: ModelState["elements"], el: BimElement): BimElement | undefined {
  if (el.kind === "part") return undefined;
  const id: unknown = (el as { readonly typeId?: unknown }).typeId;
  return typeof id === "string" ? elements[id] : undefined;
}

/** The system an element is recognised with, read from the record it is in. */
function systemIn(elements: ModelState["elements"], el: BimElement): BimElement | undefined {
  const id = systemIdOf(el);
  return id === null ? undefined : elements[id];
}

function compileConditions(conditions: readonly RecognitionCondition[]): Test | null {
  if (conditions.length === 0) return null;
  if (conditions.length === 1) {
    const only = conditions[0];
    return only ? compileCondition(only) : null;
  }
  const tests = conditions.map(compileCondition);
  if (tests.length === 2) {
    const t0 = tests[0]!;
    const t1 = tests[1]!;
    return (el, type, system, coreType) => t0(el, type, system, coreType) && t1(el, type, system, coreType);
  }
  return (el, type, system, coreType) => {
    for (let i = 0; i < tests.length; i++) {
      if (!tests[i]!(el, type, system, coreType)) return false;
    }
    return true;
  };
}

type Scalar = string | number | boolean;

function normScalar(v: Scalar): Scalar {
  return typeof v === "string" ? v.toLowerCase() : v;
}

// Only code can register a part test. A copied or serialized condition has
// no executable behavior and cannot match by reproducing a test's name.
const partTests = new WeakMap<RecognitionCondition, Test>();

/** Refine a pack's part class using the same pure classifier as its other reads. */
export function partRecognitionCondition(path: string, matches: (part: PartInstance, type: PartTypeElement) => boolean): RecognitionCondition {
  const condition: RecognitionCondition = { path, op: "part_test" };
  partTests.set(condition, (el, type) => el.kind === "part" && type !== undefined && matches(el, type));
  return condition;
}

function compileCondition(cond: RecognitionCondition): Test {
  if (cond.op === "part_test") return partTests.get(cond) ?? (() => false);
  const read = compileRead(cond.path);
  const wanted = cond.value;
  switch (cond.op) {
    case "present":
      return (el, type, system, coreType) => present(read(el, type, system, coreType));
    case "absent":
      return (el, type, system, coreType) => !present(read(el, type, system, coreType));
    case "equals":
    case "not_equals": {
      const target = Array.isArray(wanted) ? undefined : (wanted as Scalar | undefined);
      const want = cond.op === "equals";
      if (target === undefined) return () => !want;
      if (typeof target === "string") {
        const lower = target.toLowerCase();
        return (el, type, system, coreType) => {
          const v = read(el, type, system, coreType);
          const same = typeof v === "string" && (v === target || v === lower || v.toLowerCase() === lower);
          return same === want;
        };
      }
      return (el, type, system, coreType) => {
        const v = read(el, type, system, coreType);
        return (v === target) === want;
      };
    }
    case "contains": {
      const needle = typeof wanted === "string" ? wanted.toLowerCase() : String(wanted ?? "").toLowerCase();
      return (el, type, system, coreType) => {
        const v = read(el, type, system, coreType);
        return v !== undefined && String(v).toLowerCase().includes(needle);
      };
    }
    case "in": {
      const set = new Set((Array.isArray(wanted) ? wanted : wanted === undefined ? [] : [wanted]).map(normScalar));
      return (el, type, system, coreType) => {
        const v = read(el, type, system, coreType);
        return v !== undefined && set.has(normScalar(v));
      };
    }
  }
}

function present(v: Scalar | undefined): boolean {
  return v !== undefined && v !== "";
}

function asScalar(v: unknown): Scalar | undefined {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : undefined;
}

function typeValue(type: PartTypeElement | undefined, name: string): ParamValue | undefined {
  if (!type) return undefined;
  const def = type.definition;
  return def.typeValues[name] ?? def.typeParams.find((p) => p.name === name)?.default;
}

function compileRead(path: string): (el: BimElement, type: PartTypeElement | undefined, system: BimElement | undefined, coreType: BimElement | undefined) => Scalar | undefined {
  if (path.startsWith(SYSTEM_PATH)) {
    const key = path.slice(SYSTEM_PATH.length);
    if (!(key in Object.prototype)) {
      return (_el, _type, system) => (system ? asScalar((system as unknown as Readonly<Record<string, unknown>>)[key]) : undefined);
    }
    return (_el, _type, system) => (system ? asScalar(property(system, key)) : undefined);
  }
  // A recognised id is the result of a previous pass. Treating it as an
  // explicit choice would cause fallback rules to undo themselves on edit.
  if (path === "explicitClassId") return (el) => {
    if ("classSource" in el && el.classSource === "recognised") return undefined;
    return "classId" in el ? asScalar(el.classId) : undefined;
  };
  if (path === "family") return (el, type) => (type ? type.definition.familyName : asScalar((el as { readonly familyName?: unknown }).familyName));
  if (path === "type") return (el, type) => (type ? type.definition.typeName : asScalar((el as { readonly typeName?: unknown }).typeName));
  if (path.startsWith("type.param.")) {
    const name = path.slice("type.param.".length);
    return (_el, type) => asScalar(typeValue(type, name));
  }
  if (path.startsWith("param.")) {
    const name = path.slice("param.".length);
    return (el, type, _system, coreType) => {
      if (el.kind === "part") return asScalar(el.values[name] ?? typeValue(type, name));
      // Instance over type, as every reader of a building element's values does (`elementTypeValue`).
      const typeRecord: Readonly<Record<string, BimElement>> = coreType ? { [coreType.id]: coreType } : NO_RECORD;
      return asScalar(elementTypeValue(typeRecord, el, name));
    };
  }
  if (!(path in Object.prototype)) {
    return (el) => asScalar((el as unknown as Readonly<Record<string, unknown>>)[path]);
  }
  return (el) => asScalar(property(el, path));
}

function property(el: BimElement, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(el, key) ? (el as unknown as Readonly<Record<string, unknown>>)[key] : undefined;
}

/** One cold pass: per class, the positions in `all` of the elements it recognizes directly, ascending. */
interface ColdPass {
  /** Per explicitly named class, the element kinds that name it. */
  readonly explicitKinds: ReadonlyMap<ClassId, ReadonlySet<ElementKind>>;
  readonly all: readonly BimElement[];
  readonly direct: ReadonlyMap<ClassId, ArrayLike<number>>;
}

/**
 * Reusable synchronous scratch buffer for `coldPass`'s first-slot table.
 * Unscanned by V8's GC and never retained across calls; grows on demand.
 */
let scratchFirstSlot = new Int32Array(0);

function getScratchFirstSlot(length: number): Int32Array {
  if (scratchFirstSlot.length < length) {
    let next = Math.max(1024, scratchFirstSlot.length);
    while (next < length) next <<= 1;
    scratchFirstSlot = new Int32Array(next);
  }
  scratchFirstSlot.fill(-1, 0, length);
  return scratchFirstSlot;
}

function coldPass(recognizer: Recognizer, elements: ModelState["elements"]): ColdPass {
  const all = readonlyElementValues(elements);
  const len = all.length;
  const slotCount = recognizer.slotIds.length;
  const firstSlot = getScratchFirstSlot(len);
  const counts = new Int32Array(slotCount);
  const extraAt: number[] = [];
  const extraSlot: number[] = [];
  const extraDirect = new Map<ClassId, number[]>();
  const explicitKinds = new Map<ClassId, Set<ElementKind>>();

  const byKindPlan = recognizer.byKindPlan;
  const byCategoryPlan = recognizer.byCategoryPlan;
  const anyKind = recognizer.anyKind;
  const hasAnyKind = anyKind.length > 0;
  const anyKindNeedsSystem = recognizer.anyKindNeedsSystem;
  const anyKindNeedsCoreType = recognizer.anyKindNeedsCoreType;
  const explicit = recognizer.explicit;
  const rank = recognizer.rank;

  // 1-entry inline caches: real and synthetic models place elements of the same kind / part type in runs.
  let lastKind = "";
  let lastKindPlan: RulePlan | undefined;
  let lastTypeId = "";
  let lastPartType: PartTypeElement | undefined;
  let lastCatPlan: RulePlan | undefined;

  const recordSlot = (at: number, s: number, extraStart: number): void => {
    const first = firstSlot[at]!;
    if (first === -1) {
      firstSlot[at] = s;
      counts[s] = counts[s]! + 1;
      return;
    }
    if (first === s) return;
    for (let j = extraStart; j < extraSlot.length; j++) {
      if (extraSlot[j] === s) return;
    }
    extraAt.push(at);
    extraSlot.push(s);
    counts[s] = counts[s]! + 1;
  };

  for (let at = 0; at < len; at++) {
    const el = all[at];
    if (el === undefined) continue;
    const kind = el.kind;
    if (kind !== lastKind) {
      lastKind = kind;
      lastKindPlan = byKindPlan.get(kind);
    }
    const kindPlan = lastKindPlan;

    // Fast path: non-part, no any-kind rules, single unconditional class, no conditional rules.
    if (kind !== "part" && !hasAnyKind && kindPlan !== undefined && kindPlan.singleUnconditionalSlot >= 0 && kindPlan.conditional.length === 0) {
      const s = kindPlan.singleUnconditionalSlot;
      firstSlot[at] = s;
      counts[s] = counts[s]! + 1;
      const rawClassId: unknown = (el as { readonly classId?: unknown }).classId;
      if (typeof rawClassId === "string" && explicit.has(rawClassId)) {
        const namedSlot = rank.get(rawClassId);
        if (namedSlot !== undefined) {
          if (namedSlot !== s) {
            extraAt.push(at);
            extraSlot.push(namedSlot);
            counts[namedSlot] = counts[namedSlot]! + 1;
          }
        } else {
          const list = extraDirect.get(rawClassId);
          if (list) {
            if (list[list.length - 1] !== at) list.push(at);
          } else extraDirect.set(rawClassId, [at]);
        }
        noteExplicit(explicitKinds, rawClassId, kind);
      }
      continue;
    }

    const extraStart = extraSlot.length;
    let type: PartTypeElement | undefined;
    let catPlan: RulePlan | undefined;
    if (kind === "part") {
      const tid = el.typeId;
      if (tid !== lastTypeId) {
        lastTypeId = tid;
        lastPartType = partTypeWithDefinition(elements[tid]);
        lastCatPlan = lastPartType ? byCategoryPlan.get(lastPartType.definition.category) : undefined;
      }
      type = lastPartType;
      catPlan = lastCatPlan;
    }

    const needSys = (kindPlan !== undefined && kindPlan.needsSystem) || (catPlan !== undefined && catPlan.needsSystem) || anyKindNeedsSystem;
    const needCore = kind !== "part" && ((kindPlan !== undefined && kindPlan.needsCoreType) || anyKindNeedsCoreType);
    const system = needSys ? systemIn(elements, el) : undefined;
    const coreType = needCore ? coreTypeIn(elements, el) : undefined;

    if (catPlan !== undefined) {
      const u = catPlan.unconditionalSlots;
      for (let i = 0; i < u.length; i++) recordSlot(at, u[i]!, extraStart);
      const cond = catPlan.conditional;
      for (let i = 0; i < cond.length; i++) {
        const c = cond[i]!;
        if (c.test!(el, type, system, coreType)) recordSlot(at, c.slot, extraStart);
      }
    }

    if (kindPlan !== undefined) {
      const u = kindPlan.unconditionalSlots;
      for (let i = 0; i < u.length; i++) recordSlot(at, u[i]!, extraStart);
      const cond = kindPlan.conditional;
      for (let i = 0; i < cond.length; i++) {
        const c = cond[i]!;
        if (c.test!(el, type, system, coreType)) recordSlot(at, c.slot, extraStart);
      }
    }

    if (hasAnyKind) {
      for (let i = 0; i < anyKind.length; i++) {
        const c = anyKind[i]!;
        if (c.test === null || c.test(el, type, system, coreType)) recordSlot(at, c.slot, extraStart);
      }
    }

    const rawClassId: unknown = (el as { readonly classId?: unknown }).classId;
    if (typeof rawClassId === "string" && explicit.has(rawClassId)) {
      const namedSlot = rank.get(rawClassId);
      if (namedSlot !== undefined) {
        recordSlot(at, namedSlot, extraStart);
      } else {
        const list = extraDirect.get(rawClassId);
        if (list) {
          if (list[list.length - 1] !== at) list.push(at);
        } else extraDirect.set(rawClassId, [at]);
      }
      noteExplicit(explicitKinds, rawClassId, kind);
    }
  }

  // Pack every class's ascending positions into one flat Int32Array (zero JS-array doubling, unscanned by GC).
  const offsets = new Int32Array(slotCount);
  let totalHits = 0;
  for (let s = 0; s < slotCount; s++) {
    offsets[s] = totalHits;
    totalHits += counts[s]!;
  }
  const flat = new Int32Array(totalHits);
  const cursor = offsets.slice();
  const extraLen = extraAt.length;
  if (extraLen === 0) {
    for (let at = 0; at < len; at++) {
      const s = firstSlot[at]!;
      if (s >= 0) {
        const pos = cursor[s]!;
        flat[pos] = at;
        cursor[s] = pos + 1;
      }
    }
  } else {
    let ei = 0;
    for (let at = 0; at < len; at++) {
      const s = firstSlot[at]!;
      if (s >= 0) {
        const pos = cursor[s]!;
        flat[pos] = at;
        cursor[s] = pos + 1;
      }
      while (ei < extraLen && extraAt[ei] === at) {
        const es = extraSlot[ei]!;
        const pos = cursor[es]!;
        flat[pos] = at;
        cursor[es] = pos + 1;
        ei++;
      }
    }
  }

  const direct = new Map<ClassId, ArrayLike<number>>();
  const slotIds = recognizer.slotIds;
  for (let s = 0; s < slotCount; s++) {
    const count = counts[s]!;
    if (count > 0) {
      const start = offsets[s]!;
      direct.set(slotIds[s]!, flat.subarray(start, start + count));
    }
  }
  for (const [cls, list] of extraDirect) direct.set(cls, list);
  return { all, direct, explicitKinds };
}

function noteExplicit(into: Map<ClassId, Set<ElementKind>>, cls: ClassId, kind: ElementKind): void {
  const kinds = into.get(cls);
  if (kinds) kinds.add(kind);
  else into.set(cls, new Set([kind]));
}

interface ClassList {
  /** Every class the list was asked for (an edit touching any of them drops it). */
  readonly classes: readonly ClassId[];
  readonly elements: readonly BimElement[];
}

const NO_CLASSES: ReadonlySet<ClassId> = new Set();

class RecordClassIndex implements ClassIndex {
  readonly fingerprint: string;
  readonly lists = new Map<string, ClassList>();
  private typeOfCache: ((el: BimElement) => PartTypeElement | undefined) | null = null;

  constructor(
    readonly registry: Registry,
    readonly recognizer: Recognizer,
    readonly elements: ModelState["elements"],
    /** The cold pass this index descends from: its positions still hold for every class not in `stale`. */
    readonly cold: ColdPass | null,
    /** Classes an edit since that pass touched. */
    readonly stale: ReadonlySet<ClassId>,
    /** Per class some element names explicitly, the kinds that do (only grows; a superset is safe, every candidate is re-tested). */
    readonly explicitKinds: ReadonlyMap<ClassId, ReadonlySet<ElementKind>>,
  ) {
    this.fingerprint = registry.fingerprint;
  }

  private typeOf(el: BimElement): PartTypeElement | undefined {
    this.typeOfCache ??= typeReader(this.elements);
    return this.typeOfCache(el);
  }

  private systemOf(el: BimElement): BimElement | undefined {
    return this.recognizer.systemClasses.size > 0 ? systemIn(this.elements, el) : undefined;
  }

  private coreTypeOf(el: BimElement): BimElement | undefined {
    return this.recognizer.paramClasses.size > 0 ? coreTypeIn(this.elements, el) : undefined;
  }

  classesOf(id: ElementId): readonly ClassId[] {
    const el = this.elements[id];
    return el ? recognizeElement(this.recognizer, el, this.typeOf(el), this.systemOf(el), this.coreTypeOf(el)) : NONE;
  }

  elementsOf(id: ClassId, opts?: { readonly includeSubclasses?: boolean }): readonly BimElement[] {
    const withSubclasses = opts?.includeSubclasses !== false;
    const key = `${withSubclasses ? "+" : "="}${id}`;
    const known = this.lists.get(key);
    if (known) return known.elements;
    const asked = withSubclasses ? this.registry.descendants(id) : [id];
    const classes = asked.filter((c) => this.recognizer.kindsOf.has(c) || this.explicitKinds.has(c));
    const elements = classes.length === 0 ? [] : this.cold && classes.every((c) => !this.stale.has(c)) ? this.fromCold(this.cold, classes) : this.fromKinds(classes);
    // Kept against every class asked for: an edit that names one explicitly must drop the list even when no element was in it yet.
    this.lists.set(key, { classes: asked, elements });
    return elements;
  }

  private fromCold(cold: ColdPass, classes: readonly ClassId[]): BimElement[] {
    const lists: ArrayLike<number>[] = [];
    for (let i = 0; i < classes.length; i++) {
      const l = cold.direct.get(classes[i]!);
      if (l !== undefined && l.length > 0) lists.push(l);
    }
    if (lists.length === 0) return [];
    if (lists.length === 1) {
      const pos = lists[0]!;
      const out = new Array<BimElement>(pos.length);
      let n = 0;
      for (let i = 0; i < pos.length; i++) {
        const el = cold.all[pos[i]!];
        if (el !== undefined) out[n++] = el;
      }
      if (n !== out.length) out.length = n;
      return out;
    }
    const seen = new Set<number>();
    for (let i = 0; i < lists.length; i++) {
      const l = lists[i]!;
      for (let j = 0; j < l.length; j++) seen.add(l[j]!);
    }
    const positions = [...seen].sort((a, b) => a - b);
    const out = new Array<BimElement>(positions.length);
    let n = 0;
    for (let i = 0; i < positions.length; i++) {
      const el = cold.all[positions[i]!];
      if (el !== undefined) out[n++] = el;
    }
    if (n !== out.length) out.length = n;
    return out;
  }

  /** Re-listed from the kind index over the kinds the classes can match, in model order. */
  private fromKinds(classes: readonly ClassId[]): BimElement[] {
    const kinds = new Set<string>();
    let anyKind = false;
    for (const c of classes) {
      const of = this.recognizer.kindsOf.get(c);
      if (of === null) anyKind = true;
      else for (const k of of ?? []) kinds.add(k);
      for (const k of this.explicitKinds.get(c) ?? []) kinds.add(k);
    }
    const candidates = anyKind ? readonlyElementValues(this.elements) : recordsOfKinds(this.elements, [...kinds]);
    const wanted = new Set(classes);
    const out: BimElement[] = [];
    for (const el of candidates) if (recognizeElement(this.recognizer, el, this.typeOf(el), this.systemOf(el), this.coreTypeOf(el)).some((c) => wanted.has(c))) out.push(el);
    return out;
  }

  /** This index moved onto `to`, a record that differs from this one only at `changedIds`. */
  carried(to: ModelState["elements"], changedIds: readonly string[]): RecordClassIndex {
    const r = this.recognizer;
    const toType = typeReader(to);
    const touched = new Set<ClassId>();
    let partTypeChanged = false;
    let systemChanged = false;
    let elementTypeChanged = false;
    const readsSystem = r.systemClasses.size > 0;
    const readsParams = r.paramClasses.size > 0;
    const note = (el: BimElement | undefined, type: PartTypeElement | undefined, system: BimElement | undefined, coreType: BimElement | undefined) => {
      if (!el) return;
      if (el.kind === "part_type") partTypeChanged = true;
      if (el.kind === "mep_system") systemChanged = true;
      if (el.kind === "element_type") elementTypeChanged = true;
      for (const c of recognizeElement(r, el, type, system, coreType)) touched.add(c);
    };
    let explicitKinds = this.explicitKinds;
    for (const id of changedIds) {
      const before = this.elements[id];
      const after = to[id];
      if (before === after) continue;
      note(before, before ? this.typeOf(before) : undefined, before && readsSystem ? systemIn(this.elements, before) : undefined, before && readsParams ? coreTypeIn(this.elements, before) : undefined);
      note(after, after ? toType(after) : undefined, after && readsSystem ? systemIn(to, after) : undefined, after && readsParams ? coreTypeIn(to, after) : undefined);
      const named = after ? explicitClassOf(r, after) : null;
      if (after && named !== null && !explicitKinds.get(named)?.has(after.kind)) {
        const next = new Map<ClassId, Set<ElementKind>>([...explicitKinds].map(([c, k]) => [c, new Set(k)]));
        noteExplicit(next, named, after.kind);
        explicitKinds = next;
      }
    }
    if (partTypeChanged) for (const c of r.partClasses) touched.add(c);
    if (systemChanged) for (const c of r.systemClasses) touched.add(c);
    if (elementTypeChanged) for (const c of r.paramClasses) touched.add(c);
    const stale = touched.size === 0 ? this.stale : new Set([...this.stale, ...touched]);
    // Once every class has been touched the cold positions answer nothing: let them go.
    const cold = this.cold && stale.size < r.rank.size ? this.cold : null;
    const child = new RecordClassIndex(this.registry, r, to, cold, cold ? stale : NO_CLASSES, explicitKinds);
    for (const [key, list] of this.lists) if (!list.classes.some((c) => touched.has(c))) child.lists.set(key, list);
    return child;
  }
}

/**
 * Per element record, its index under each registry. Weakly keyed on `Registry`
 * so discarded registries (and their cold-pass position arrays) can be collected
 * instead of pinning megabytes onto long-lived element records.
 */
interface HeldIndexes {
  readonly byRegistry: WeakMap<Registry, RecordClassIndex>;
  readonly refs: WeakRef<Registry>[];
}

const indexesByRecord = new WeakMap<object, HeldIndexes>();

function holdIndex(elements: ModelState["elements"], registry: Registry, index: RecordClassIndex): void {
  let held = indexesByRecord.get(elements);
  if (!held) {
    held = { byRegistry: new WeakMap(), refs: [] };
    indexesByRecord.set(elements, held);
  }
  if (!held.byRegistry.has(registry)) {
    // Prune collected registry refs opportunistically so `refs` never grows unboundedly.
    const refs = held.refs;
    let write = 0;
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i]!;
      if (ref.deref() !== undefined) refs[write++] = ref;
    }
    refs.length = write;
    refs.push(new WeakRef(registry));
  }
  held.byRegistry.set(registry, index);
}

/** The model's elements by class under `registry`: carried from the revision before when it was (`carryClassIndexes`), else one pass; cached per element record. */
export function buildClassIndex(registry: Registry, model: Pick<ModelState, "elements">): ClassIndex {
  const held = indexesByRecord.get(model.elements);
  const hit = held?.byRegistry.get(registry);
  if (hit) return hit;
  const recognizer = recognizerFor(registry);
  const cold = coldPass(recognizer, model.elements);
  const index = new RecordClassIndex(registry, recognizer, model.elements, cold, NO_CLASSES, cold.explicitKinds);
  holdIndex(model.elements, registry, index);
  return index;
}

/**
 * Moves every class index built on `from` onto `to`, a record that differs
 * from it only at `changedIds` (added, written or removed), so the next read
 * of `to` re-lists only the classes those elements were or now are. Call it
 * where a revision is made from the one before (as `shareLoadIndex` is). A
 * record nothing indexed is left alone; `to` keeps an index it already has.
 */
export function carryClassIndexes(from: ModelState["elements"], to: ModelState["elements"], changedIds: Iterable<string>): void {
  if (from === to) return;
  const held = indexesByRecord.get(from);
  if (!held) return;
  const ids = [...changedIds];
  const target = indexesByRecord.get(to);
  const refs = held.refs;
  let write = 0;
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!;
    const registry = ref.deref();
    if (registry === undefined) continue;
    refs[write++] = ref;
    if (target?.byRegistry.has(registry)) continue;
    const index = held.byRegistry.get(registry);
    if (index) holdIndex(to, registry, index.carried(to, ids));
  }
  refs.length = write;
}

/** Resolve a single subject, including its explicitly assigned class, without indexing the entire model. */
export function directClassesOf(registry: Registry, elements: ModelState["elements"], el: BimElement): readonly ClassId[] {
  const r = recognizerFor(registry);
  return recognizeElement(r, el,
    el.kind === "part" ? partTypeWithDefinition(elements[el.typeId]) : undefined,
    r.systemClasses.size > 0 ? systemIn(elements, el) : undefined,
    r.paramClasses.size > 0 ? coreTypeIn(elements, el) : undefined);
}

/** True when the element (and its part type, for parts) passes the class's own recognition rule. */
export function recognizes(cls: ObjectClass, el: BimElement, elements: ModelState["elements"]): boolean {
  const rule = cls.recognize;
  if (!rule) return false;
  const partType = el.kind === "part" ? partTypeWithDefinition(elements[el.typeId]) : undefined;
  const kinds = rule.elementKinds ?? [];
  const categories = rule.partCategories ?? [];
  const kindMatch = kinds.includes(el.kind) && !(el.kind === "part" && categories.length > 0);
  const categoryMatch = partType !== undefined && categories.includes(partType.definition.category);
  const anyKind = kinds.length === 0 && categories.length === 0 && (rule.where?.length ?? 0) > 0;
  if (!kindMatch && !categoryMatch && !anyKind) return false;
  const test = compileConditions(rule.where ?? []);
  return test === null ? true : test(el, partType, systemIn(elements, el), coreTypeIn(elements, el));
}
