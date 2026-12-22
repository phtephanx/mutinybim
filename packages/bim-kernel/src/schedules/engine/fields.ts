import { editDistance } from "../../edit-distance";
import { parameterUnit, PARAM_UNIT_BINDINGS, toSI, type Kind, type UnitCode } from "@permitzip/bim-units";
import { PARAM_NAME } from "../../part-dim";
import { paramUnitBinding, paramValue, type ParamDef } from "../../parts";
import type { FieldDef, FieldReadContext, FieldValue, Registry, RelationshipDef } from "../../registry/types";
import { elementsOfKind } from "../../store";
import type { BimElement, ModelState, ParamValue } from "../../types";
import { isRelationshipField, isResolvableFieldPath } from "../../fields/resolver";
import { BASE_FIELDS as LEGACY_BASE_FIELDS, DUCT_FIELDS as LEGACY_DUCT_FIELDS, legacyScheduleRecord, PANEL_FIELDS, PIPE_FIELDS as LEGACY_PIPE_FIELDS, POWERED_FIELDS, SHEET_FIELDS as LEGACY_SHEET_FIELDS } from "../records";
import type { CellValue, ColumnWriter, ValueType } from "./types";

/**
 * How the row engine reads one field path off one element.
 *
 * A registry field (a trade provider's reader, a library shared field) wins.
 * Until a provider registers a path, the v1 vocabulary (mark, family, type,
 * level, part parameters, duct values and the live electrical fields of
 * `fields/resolver.ts`) reads through `legacyScheduleRecord`, typed with the
 * `PARAM_UNITS` → unit adapter, so every v1 schedule reads into v2 unchanged.
 * Quantities always leave here in canonical SI.
 */

export type Elements = ModelState["elements"];

export interface FieldType {
  readonly valueType: ValueType;
  readonly kind?: Kind;
  /** The unit the model stores (and the default display unit). */
  readonly unit?: UnitCode;
  readonly choices?: readonly string[];
  readonly label: string;
  readonly writer: ColumnWriter | null;
  readonly lockedReason?: string;
  readonly sourceRef?: string;
  /** How an edit gets back into the model (the field's `writer`); absent when locked. */
  readonly target?: FieldWriteTarget;
  readonly prepareTypeEdit?: FieldDef["prepareTypeEdit"];
}

/** A field's writer, as the cell-edit planner needs it (`edit.ts`). */
export type FieldWriteTarget = { readonly kind: "parameter"; readonly scope: "instance" | "type"; readonly name: string } | Extract<FieldDef["writer"], { kind: "command" }>;

/** Reads a path off an element. `reads` collects every element id the value came from. */
export interface PathReader {
  readonly type: FieldType;
  /** Steps through relationships before the field (empty for an own field). */
  readonly steps: readonly RelationshipDef[];
  /** Wide model dependencies declared on the underlying registry field (e.g. structural load-path inputs). */
  readonly deps?: FieldDef["deps"];
  /** The value can reach many elements (needs an aggregate or expand column). */
  readonly many: boolean;
  /** Depends on model state no read set captures (v1 live electrical fields): every change re-reads it. */
  readonly coarse: boolean;
  /** The registry field's own rule for adding values across rows (`FieldDef.aggregation`); absent: the kind's. */
  readonly aggregation?: FieldDef["aggregation"];
  /** The record an element's value belongs to (`FieldDef.sharedBy`): totals fold it once per key. Own fields only. */
  sharedBy?(el: BimElement, elements: Elements): string | null;
  read(el: BimElement, elements: Elements, reads: string[]): CellValue;
  /** The final field read straight off an element already reached through the steps. */
  readAt(el: BimElement, elements: Elements, reads: string[]): CellValue;
}

// ---------------------------------------------------------------- registry fields

function writerOf(field: FieldDef): Pick<FieldType, "writer" | "lockedReason" | "sourceRef" | "target"> {
  const w = field.writer;
  if (w.kind === "parameter") return { writer: { scope: w.scope }, target: { kind: "parameter", scope: w.scope, name: w.name } };
  if (w.kind === "command") return { writer: { scope: w.scope ?? "instance" }, target: w };
  return { writer: null, lockedReason: w.reason, ...(w.sourceRef === undefined ? {} : { sourceRef: w.sourceRef }) };
}

function registryType(field: FieldDef): FieldType {
  const valueType: ValueType = field.valueType === "quantity" ? "quantity" : field.valueType === "boolean" ? "boolean" : field.valueType === "choice" ? "choice" : "text";
  return {
    valueType,
    ...(field.kind === undefined ? {} : { kind: field.kind as Kind }),
    ...(field.unit === undefined ? {} : { unit: field.unit as UnitCode }),
    ...(field.choices === undefined ? {} : { choices: field.choices }),
    label: field.label,
    ...writerOf(field),
    ...(field.prepareTypeEdit ? { prepareTypeEdit: field.prepareTypeEdit } : {}),
  };
}

/** A registry field value as a cell: quantities to SI, element lists to their count of ids as text. */
function registryCell(v: FieldValue, type: FieldType): CellValue {
  if (v === null || v === undefined) return null;
  if (type.valueType === "quantity") {
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    return type.unit ? toSI(v, type.unit) : v;
  }
  if (type.valueType === "boolean") return typeof v === "boolean" ? v : null;
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

function typeIdOf(el: BimElement): string | null {
  return "typeId" in el && typeof el.typeId === "string" && el.typeId.length > 0 ? el.typeId : null;
}

/** Elements a relationship step reaches from each of `from`, deduplicated in order. */
export function resolveStep(step: RelationshipDef, from: readonly BimElement[], elements: Elements, reads: string[], context: Omit<FieldReadContext, "elements"> = {}): BimElement[] {
  const resolve = step.resolve;
  if (!resolve) return [];
  const out: BimElement[] = [];
  const seen = new Set<string>();
  for (const el of from) {
    for (const id of resolve(el, { elements, ...context })) {
      if (seen.has(id)) continue;
      seen.add(id);
      // Recorded even when it doesn't exist yet: the row must re-read when it appears.
      reads.push(id);
      const target = elements[id];
      if (!target) continue;
      const t = typeIdOf(target);
      if (t) reads.push(t);
      out.push(target);
    }
  }
  return out;
}

function registryReader(registry: Registry, classId: string, path: string, context: Omit<FieldReadContext, "elements">): PathReader | null {
  const d = registry.describePath(classId, path);
  if (!d.ok || !d.field.read) return null;
  const field = d.field;
  const read = field.read;
  if (!read) return null;
  const readContext = (elements: Elements): FieldReadContext => ({ elements, ...context });
  const type: FieldType = d.steps.length === 0 ? registryType(field) : { ...withoutTarget(registryType(field)), writer: null, lockedReason: `Read through ${d.steps.map((s) => s.label.toLowerCase()).join(" › ")}`, sourceRef: path };
  return {
    type,
    steps: d.steps,
    ...(field.deps ? { deps: field.deps } : {}),
    ...(field.aggregation ? { aggregation: field.aggregation } : {}),
    ...(field.sharedBy && d.steps.length === 0 ? { sharedBy: (el: BimElement, elements: Elements) => field.sharedBy?.(el, readContext(elements)) ?? null } : {}),
    many: d.many,
    coarse: false,
    read(el, elements, reads) {
      reads.push(el.id);
      const t = typeIdOf(el);
      if (t) reads.push(t);
      let at: BimElement[] = [el];
      for (const step of d.steps) at = resolveStep(step, at, elements, reads, context);
      const first = at[0];
      return first === undefined ? null : registryCell(read(first, readContext(elements)), type);
    },
    readAt(el, elements, reads) {
      reads.push(el.id);
      const t = typeIdOf(el);
      if (t) reads.push(t);
      return registryCell(read(el, readContext(elements)), type);
    },
  };
}

// ---------------------------------------------------------------- v1 vocabulary

const LOCKED_MODEL = "Comes from the model; change it there";
const LOCKED_LIVE = "Read live from its connections; change the circuit or feeder";

const LEGACY_QUANTITIES: Readonly<Record<string, { readonly kind: Kind; readonly unit: UnitCode; readonly label: string }>> = {
  cfm: { kind: "flow_air", unit: "cfm", label: "CFM" },
  length: { kind: "length", unit: "mm", label: "LENGTH" },
  velocity_fpm: { kind: "velocity", unit: "ft/min", label: "VELOCITY (FPM)" },
  friction_in_per_100ft: { kind: "pressure_gradient", unit: "in_wc/100ft", label: "FRICTION (IN/100 FT)" },
  count: { kind: "count", unit: "ea", label: "COUNT" },
};

function paramUnitSignature(def: ParamDef): string | null {
  if (def.kind === "length") return "length:mm";
  if (def.kind === "angle") return "angle:deg";
  if (def.kind === "number") {
    if (def.unit === undefined) return null;
    const binding = paramUnitBinding(parameterUnit(def)) ?? PARAM_UNIT_BINDINGS.none;
    return `${binding.kind}:${binding.unit}`;
  }
  return def.kind;
}

/** Every parameter definition by name across matching part types (optionally scoped to the schedule's part categories). */
function paramDefs(elements: Elements, categories?: ReadonlySet<string>): ReadonlyMap<string, { def: ParamDef; scope: "instance" | "type"; conflicting: boolean }> {
  const out = new Map<string, { def: ParamDef; scope: "instance" | "type"; conflicting: boolean }>();
  for (const t of elementsOfKind(elements, "part_type")) {
    if (categories && categories.size > 0 && !categories.has(t.definition.category)) continue;
    const note = (def: ParamDef, scope: "instance" | "type") => {
      const seen = out.get(def.name);
      if (!seen) {
        out.set(def.name, { def, scope, conflicting: false });
        return;
      }
      if (seen.def.kind !== def.kind || seen.scope !== scope) {
        out.set(def.name, { ...seen, conflicting: true });
        return;
      }
      const seenSig = paramUnitSignature(seen.def);
      const curSig = paramUnitSignature(def);
      if (seenSig === null && curSig !== null) out.set(def.name, { ...seen, def });
      else if (seenSig !== null && curSig !== null && seenSig !== curSig) out.set(def.name, { ...seen, conflicting: true });
    };
    for (const p of t.definition.typeParams) note(p, "type");
    for (const p of t.definition.instanceParams) note(p, "instance");
  }
  return out;
}

function paramType(def: ParamDef, scope: "instance" | "type"): FieldType {
  if (def.formula) return paramTypeOf(def, scope);
  return { ...paramTypeOf(def, scope), target: { kind: "parameter", scope, name: def.name } };
}

function paramTypeOf(def: ParamDef, scope: "instance" | "type"): FieldType {
  const label = (def.label || def.name).toUpperCase();
  const writer: ColumnWriter = { scope };
  if (def.formula) return { valueType: def.kind === "text" || def.kind === "choice" ? "text" : def.kind === "boolean" ? "boolean" : "text", label, writer: null, lockedReason: `Calculated by the part: ${def.formula}` };
  if (def.kind === "length") return { valueType: "quantity", kind: "length", unit: "mm", label, writer };
  if (def.kind === "angle") return { valueType: "quantity", kind: "angle", unit: "deg", label, writer };
  if (def.kind === "number") {
    const binding = paramUnitBinding(parameterUnit(def)) ?? PARAM_UNIT_BINDINGS.none;
    return { valueType: "quantity", kind: binding.kind, unit: binding.unit, label, writer };
  }
  if (def.kind === "boolean") return { valueType: "boolean", label, writer };
  if (def.kind === "choice" && def.choices) return { valueType: "choice", choices: def.choices, label, writer };
  return { valueType: "text", label, writer };
}

function rawParam(el: BimElement, elements: Elements, name: string): ParamValue | undefined {
  if (el.kind === "part_type") {
    const def = el.definition;
    const typed = def.typeParams.find((p) => p.name === name);
    if (typed?.formula) {
      try {
        return paramValue(def, {}, name);
      } catch {
        return undefined;
      }
    }
    if (typed) return def.typeValues[name] ?? typed.default;
    return def.typeValues[name];
  }
  if (el.kind !== "part") return undefined;
  const type = elements[el.typeId];
  if (type?.kind !== "part_type") return undefined;
  const def = type.definition;
  const inst = def.instanceParams.find((p) => p.name === name);
  if (inst?.formula) {
    try {
      return paramValue(def, el.values, name);
    } catch {
      return undefined;
    }
  }
  if (inst) return el.values[name] ?? inst.default;
  const typed = def.typeParams.find((p) => p.name === name);
  if (typed?.formula) {
    try {
      return paramValue(def, el.values, name);
    } catch {
      return undefined;
    }
  }
  if (typed) return def.typeValues[name] ?? typed.default;
  return def.typeValues[name];
}

function bareParamPath(path: string): string | null {
  if (!path.startsWith("param.")) return null;
  const name = path.slice(6);
  return PARAM_NAME.test(name) ? name : null;
}

function paramReaderFor(name: string, type: FieldType): PathReader {
  const read = (el: BimElement, els: Elements, reads: string[]): CellValue => {
    reads.push(el.id);
    if (el.kind === "part") reads.push(el.typeId);
    const v = rawParam(el, els, name);
    if (v === undefined) return null;
    if (type.valueType === "quantity") return typeof v === "number" && type.unit ? toSI(v, type.unit) : null;
    if (type.valueType === "boolean") return typeof v === "boolean" ? v : null;
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
    return typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  };
  return { type, steps: [], many: false, coarse: false, read, readAt: read };
}

function paramPathReader(name: string, elements: Elements, categories?: ReadonlySet<string>, fallbackAll = true): PathReader | null {
  const param = paramDefs(elements, categories).get(name) ?? (fallbackAll && categories && categories.size > 0 ? paramDefs(elements).get(name) : undefined);
  if (!param) return null;
  const type: FieldType = param.conflicting ? { valueType: "text", label: (param.def.label || name).toUpperCase(), writer: null, lockedReason: "Part types disagree on this parameter's unit" } : paramType(param.def, param.scope);
  return paramReaderFor(name, type);
}

function customTypeParamReader(name: string): PathReader {
  const type: FieldType = {
    valueType: "text",
    label: name.replace(/_/g, " ").toUpperCase(),
    writer: { scope: "type" },
    target: { kind: "parameter", scope: "type", name },
  };
  return paramReaderFor(name, type);
}

/**
 * The last v1 record built: a row reads several v1 columns of one element in
 * a row, and building the record (type, level, every parameter) is most of a
 * v1 cell's cost. Keyed by the element, the element record and the live
 * fields it was built with, so a new revision or element never reads a stale one.
 */
let lastRecord: { el: BimElement; elements: Elements; live: string; rec: ReturnType<typeof legacyScheduleRecord> } | null = null;

function recordOf(el: BimElement, elements: Elements, live: readonly string[]): ReturnType<typeof legacyScheduleRecord> {
  const key = live.length === 0 ? "" : live.join("\u0000");
  if (lastRecord && lastRecord.el === el && lastRecord.elements === elements && lastRecord.live === key) return lastRecord.rec;
  const rec = legacyScheduleRecord({ elements }, el, live);
  lastRecord = { el, elements, live: key, rec };
  return rec;
}

function legacyRecordCell(el: BimElement, elements: Elements, path: string, live: readonly string[], reads: string[], type: FieldType): CellValue {
  const rec = recordOf(el, elements, live);
  if (!rec) {
    reads.push(el.id);
    return null;
  }
  for (const id of rec.reads) reads.push(id);
  if (type.valueType === "quantity") {
    if (path === "count") return 1;
    const n = rec.numbers[path];
    return n === undefined || !type.unit ? null : toSI(n, type.unit);
  }
  const text = rec.values[path];
  return text === undefined || text === "" ? null : text;
}

/** Identity aliases accepted on v1 schedules so v1 sheet printing and v2 schedule reads agree on `type_name` and `type_mark`. */
const V1_IDENTITY_ALIASES: Readonly<Record<string, string>> = {
  type_name: "TYPE NAME",
  type_mark: "TYPE MARK",
};

/** True when a v1 column names a built-in field (mark, level, cfm, a duct or sheet value, a live electrical path), not a part parameter. */
export function isV1BuiltinField(path: string): boolean {
  return path in LEGACY_BASE_FIELDS || path in V1_IDENTITY_ALIASES || path in LEGACY_SHEET_FIELDS || path in LEGACY_DUCT_FIELDS || path in LEGACY_PIPE_FIELDS || path in LEGACY_QUANTITIES || isRelationshipField(path);
}

/** The v1 reader for a path, or null when the v1 vocabulary doesn't know it. */
export function legacyReader(path: string, elements: Elements, categories?: ReadonlySet<string>): PathReader | null {
  const explicitParam = bareParamPath(path);
  if (explicitParam !== null) {
    return paramPathReader(explicitParam, elements, categories) ?? customTypeParamReader(explicitParam);
  }
  const base = LEGACY_BASE_FIELDS[path] ?? V1_IDENTITY_ALIASES[path] ?? LEGACY_SHEET_FIELDS[path] ?? LEGACY_DUCT_FIELDS[path] ?? LEGACY_PIPE_FIELDS[path];
  const quantity = LEGACY_QUANTITIES[path];
  if (quantity || base !== undefined) {
    const type: FieldType = quantity
      ? { valueType: "quantity", kind: quantity.kind, unit: quantity.unit, label: base ?? quantity.label, writer: null, lockedReason: LOCKED_MODEL }
      : { valueType: "text", label: base ?? path.toUpperCase(), ...(path === "mark" ? { writer: { scope: "instance" as const }, target: { kind: "command" as const, command: "set_parameters", argument: "mark" } } : { writer: null, lockedReason: LOCKED_MODEL }) };
    const read = (el: BimElement, els: Elements, reads: string[]) => legacyRecordCell(el, els, path, [], reads, type);
    return { type, steps: [], many: false, coarse: false, read, readAt: read };
  }
  if (isRelationshipField(path)) {
    if (path.includes(".") && !isResolvableFieldPath(path)) return null;
    const paramLabel = path.includes(".") ? undefined : paramDefs(elements, categories).get(path)?.def.label;
    const type: FieldType = { valueType: "text", label: POWERED_FIELDS[path] ?? PANEL_FIELDS[path] ?? (paramLabel ? paramLabel.toUpperCase() : path.replace(/[._]/g, " ").toUpperCase()), writer: null, lockedReason: LOCKED_LIVE, sourceRef: path };
    const read = (el: BimElement, els: Elements, reads: string[]) => legacyRecordCell(el, els, path, [path], reads, type);
    return { type, steps: [], many: false, coarse: true, read, readAt: read };
  }
  return paramPathReader(path, elements, categories);
}

// ---------------------------------------------------------------- one reader per (class, path)

/** Readers for paths, compiled once per registry, class and path. */
export class FieldReaders {
  private readonly cache = new Map<string, PathReader | null>();
  private readonly categoriesCache = new Map<string, ReadonlySet<string> | null>();
  private registryPaths: ReadonlySet<string> | undefined;
  constructor(
    private readonly registry: Registry,
    private readonly elements: () => Elements,
    /** The model's units, handed to every field read (`FieldReadContext.unitSystem`). */
    private readonly unitSystem?: "imperial" | "metric",
    /** The model's configured tolerance, handed to every field read in millimetres. */
    private readonly connectorToleranceMm?: number,
  ) {}

  private fieldReadContext(): Omit<FieldReadContext, "elements"> {
    return {
      ...(this.unitSystem === undefined ? {} : { unitSystem: this.unitSystem }),
      ...(this.connectorToleranceMm === undefined ? {} : { connectorToleranceMm: this.connectorToleranceMm }),
    };
  }

  private partCategoriesOf(classId: string | null): ReadonlySet<string> | undefined {
    if (!classId) return undefined;
    if (this.categoriesCache.has(classId)) return this.categoriesCache.get(classId) ?? undefined;
    const cats = new Set<string>();
    for (const id of this.registry.descendants(classId)) {
      for (const cat of this.registry.getClass(id)?.recognize?.partCategories ?? []) cats.add(cat);
    }
    const result = cats.size > 0 ? cats : null;
    this.categoriesCache.set(classId, result);
    return result ?? undefined;
  }

  /**
   * True when the registry owns a dotted path somewhere (a field of some
   * class, or a walk through a resolvable relationship): then a class without
   * it reads empty, never a v1 live value that happens to share the name.
   */
  private registryOwns(path: string): boolean {
    this.registryPaths ??= new Set(this.registry.listClasses({ includeAbstract: true }).flatMap((c) => this.registry.fieldsFor(c.id).map((f) => f.path)));
    if (!path.includes(".")) return false;
    if (this.registryPaths.has(path)) return true;
    const head = path.split(".")[0];
    return head !== undefined && this.registry.relationship(head)?.resolve !== undefined;
  }

  /** The reader for `path` on elements of `classId` (registry first, then v1, then a parameter name the class's fields store). */
  get(classId: string | null, path: string): PathReader | null {
    const key = `${classId ?? ""}\u0000${path}`;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    const own = classId ? registryReader(this.registry, classId, path, this.fieldReadContext()) : null;
    const categories = this.partCategoriesOf(classId);
    const reader = own ?? (this.registryOwns(path) ? null : legacyReader(path, this.elements(), categories)) ?? (classId ? this.parameterField(classId, path) : null);
    this.cache.set(key, reader);
    return reader;
  }

  /**
   * A bare part-parameter name that one of the class's fields writes
   * (`mca` → `own.mca` on equipment). v1 schedules name nameplate values by
   * their parameter, and a model with no part declaring it yet must still
   * open: the column reads blank until a part has a value. The heading stays
   * the v1 one (the name, upper case).
   */
  private parameterField(classId: string, path: string): PathReader | null {
    if (path.includes(".")) return null;
    const field = this.registry.fieldsFor(classId).find((f) => f.writer.kind === "parameter" && f.writer.name === path && f.read !== undefined);
    if (!field) return null;
    const reader = registryReader(this.registry, classId, field.path, this.fieldReadContext());
    return reader ? { ...reader, type: { ...reader.type, label: path.replace(/_/g, " ").toUpperCase() } } : null;
  }

  private partCategoriesForClasses(classes: readonly string[]): ReadonlySet<string> | undefined {
    const out = new Set<string>();
    for (const c of classes) {
      for (const cat of this.partCategoriesOf(c) ?? []) out.add(cat);
    }
    return out.size > 0 ? out : undefined;
  }

  /**
   * A parameter column's reader: declared part parameters for `classes` first,
   * then any known field, or, when no part type declares a parameter by that
   * name yet, a type-scoped writer for part classes so custom type parameters
   * can be entered inline. Null for a name that can't be a parameter.
   */
  parameter(classes: readonly string[], path: string): PathReader | null {
    const name = bareParamPath(path) ?? path;
    if (PARAM_NAME.test(name)) {
      const categories = this.partCategoriesForClasses(classes);
      const declared = paramPathReader(name, this.elements(), categories, false);
      if (declared) return declared;
    }
    const known = this.first(classes, path);
    if (known) return known;
    if (!PARAM_NAME.test(name)) return null;
    const supportsParts = classes.length === 0 || classes.some((c) => this.partCategoriesOf(c) !== undefined);
    if (supportsParts) return customTypeParamReader(name);
    const type: FieldType = { valueType: "text", label: name.replace(/_/g, " ").toUpperCase(), writer: null, lockedReason: `No part type has a parameter called ${name} yet; add it to the part type to fill this column.` };
    return paramReaderFor(name, type);
  }

  /** Up to three field paths on `classes` that look like `path`, closest first (for "did you mean"). */
  suggest(classes: readonly string[], path: string): string[] {
    const candidates = new Set<string>();
    for (const c of classes) for (const f of this.registry.fieldsFor(c)) if (f.read !== undefined) candidates.add(f.path);
    for (const k of Object.keys({ ...LEGACY_BASE_FIELDS, ...LEGACY_QUANTITIES })) candidates.add(k);
    const wanted = path.toLowerCase();
    const tail = wanted.split(".").pop() ?? wanted;
    const scored: { path: string; score: number }[] = [];
    for (const c of candidates) {
      if (c === path) continue;
      const lower = c.toLowerCase();
      const cTail = lower.split(".").pop() ?? lower;
      // A match on the last segment alone ranks just behind a whole-path match.
      const d = Math.min(editDistance(wanted, lower, { adjacentSwaps: true }), editDistance(tail, cTail, { adjacentSwaps: true }) + (lower === cTail ? 0 : 0.5));
      const limit = Math.max(1, Math.floor(tail.length / 3)) + 0.5;
      const prefix = Math.min(tail.length, cTail.length) >= 3 && (cTail.startsWith(tail) || tail.startsWith(cTail));
      if (d <= limit || prefix) scored.push({ path: c, score: d });
    }
    return scored.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path)).slice(0, 3).map((s) => s.path);
  }

  /** The first class in `classes` that has a reader for the path. */
  first(classes: readonly string[], path: string): PathReader | null {
    for (const c of classes) {
      const r = this.get(c, path);
      if (r) return r;
    }
    return classes.length === 0 ? this.get(null, path) : null;
  }
}

function withoutTarget(t: FieldType): FieldType {
  return { valueType: t.valueType, label: t.label, writer: t.writer, ...(t.kind === undefined ? {} : { kind: t.kind }), ...(t.unit === undefined ? {} : { unit: t.unit }), ...(t.choices === undefined ? {} : { choices: t.choices }) };
}
