import { BASELINE_PARAMETER_SETS } from "@permitzip/bim-library";
import { paramUnitBinding, type IfcKeptMeasure, type IfcKeptProperty, type IfcKeptScalar, type IfcKeptSet, type IfcKeptValue, type ParamDef, type ParameterIfc, type Registry } from "@permitzip/bim-kernel";
import { parameterUnit, LEGACY_PARAM_UNITS, PARAM_UNIT_BINDINGS } from "@permitzip/bim-units";
import { $, bool, en, int, list, opt, real, str, typed, type StepGraph, type StepRef, type StepValue } from "./step";
import { isRatioMeasure, measureOf, unitTypeOfMeasure, type UnitSet } from "./units";

/**
 * Where each parameter goes in IFC (KERNEL-FOUNDATION §3.2): the registry's
 * own fields with an `ifc` home (built-in, firm, project and pack fields),
 * then the built-in baseline parameter sets. A parameter with no home is
 * written in `MutinyBIM_Parameters`, never under a reserved `Pset_`/`Qto_`
 * name of our own.
 */

export interface ParameterHome {
  /** The parameter key (`elec.voltage`, `load.dfu`, `firm:acme.hood_id`). */
  readonly key: string;
  /** Other keys naming the same parameter (`param.voltage`). */
  readonly aliases?: readonly string[];
  readonly ifc: ParameterIfc;
}

export const UNMAPPED_PARAMETER_SET = "MutinyBIM_Parameters";
/** Explicit public exchange fields only. A connector may also carry private project inputs. */
export const CONNECTOR_SET = "MutinyBIM_Connector";
export const CONNECTOR_KIND = "Kind";
export const RATED_VOLTAGES = "electrical.rated_voltages";

export class ParameterHomes {
  private readonly byKey = new Map<string, ParameterIfc>();

  constructor(homes: readonly ParameterHome[]) {
    for (const h of homes) {
      for (const k of [h.key, ...(h.aliases ?? [])]) {
        if (!this.byKey.has(k)) this.byKey.set(k, h.ifc);
      }
    }
  }

  /** Keep the physical flag and the exported property in step after a type or operation changes. */
  activeFlag(key: string, read: (key: string) => unknown): boolean {
    if (read(key) !== true) return false;
    const home = this.byKey.get(key);
    const condition = home && "pset" in home ? home.trueWhen : undefined;
    if (!condition) return true;
    const controlling = read(condition.key);
    return typeof controlling === "string" && condition.oneOf.includes(controlling.trim().toUpperCase());
  }

  /** The home of the first key that has one. */
  find(keys: readonly string[]): ParameterIfc | null {
    for (const k of keys) {
      const home = this.byKey.get(k);
      if (home) return home;
    }
    return null;
  }
}

/** Every registry field that names an IFC home, under its key, its aliases and the part parameter it is stored as. */
export function registryParameterHomes(registry: Registry): ParameterHome[] {
  const out: ParameterHome[] = [];
  const seen = new Set<string>();
  for (const cls of registry.listClasses({ includeAbstract: true })) {
    for (const f of registry.fieldsFor(cls.id)) {
      if (!f.ifc || seen.has(`${cls.id}|${f.path}`)) continue;
      seen.add(`${cls.id}|${f.path}`);
      const stored = f.writer.kind === "parameter" ? [`param.${f.writer.name}`] : [];
      out.push({ key: f.key ?? f.path, aliases: [f.path, ...(f.aliases ?? []), ...stored], ifc: f.ifc });
    }
  }
  return out;
}

/** The built-in baseline sets' homes (bim-library), under each parameter's key and its stored part parameter. */
export function baselineParameterHomes(): ParameterHome[] {
  return BASELINE_PARAMETER_SETS.flatMap((set) => [
    ...set.parameters.map((p) => ({ key: p.field.key, aliases: p.field.storage.kind === "parameter" ? [`param.${p.field.storage.name}`] : [], ifc: p.ifc })),
    ...set.provided.map((p) => ({ key: p.key, ifc: p.ifc })),
  ]);
}

/** A part parameter as a built-in baseline set stores it: what a value found at that set's IFC home is a value of. */
export type HomedPartParameter = Pick<ParamDef, "name" | "label" | "kind" | "unit">;

let baselinePartParameters: Map<string, HomedPartParameter> | null = null;

/**
 * The part parameter the built-in baseline sets write to a set and property (or quantity), or null when none does:
 * the way back from a standard home to the parameter, for a value with no key beside it. A quantity is a number in
 * the unit the set stores it in, under the part parameter's own unit name where it has one.
 */
export function baselinePartParameter(set: string, property: string): HomedPartParameter | null {
  if (!baselinePartParameters) {
    baselinePartParameters = new Map();
    for (const { field, ifc } of BASELINE_PARAMETER_SETS.flatMap((s) => s.parameters)) {
      if (field.storage.kind !== "parameter") continue;
      const place = "qto" in ifc ? `${ifc.qto}\n${ifc.quantity}` : `${ifc.pset}\n${ifc.property}`;
      const { name } = field.storage;
      let parameter: HomedPartParameter | null = null;
      if (field.valueType === "quantity") {
        const unit = LEGACY_PARAM_UNITS.find((u) => PARAM_UNIT_BINDINGS[u].unit === field.unit) ?? field.unit;
        parameter = { name, label: field.label, kind: "number", ...(unit !== undefined ? { unit } : {}) };
      } else if (field.valueType === "boolean" || field.valueType === "text") parameter = { name, label: field.label, kind: field.valueType };
      if (parameter && !baselinePartParameters.has(place)) baselinePartParameters.set(place, parameter);
    }
  }
  return baselinePartParameters.get(`${set}\n${property}`) ?? null;
}

/** Whether a parameter definition is the one a baseline home gives back: its name, label, kind and the unit it stores. */
export function isHomedPartParameter(homed: HomedPartParameter | null, p: Pick<ParamDef, "name" | "label" | "kind" | "unit">): boolean {
  return homed !== null && homed.name === p.name && homed.label === p.label && homed.kind === p.kind && paramUnitBinding(parameterUnit(homed))?.unit === paramUnitBinding(parameterUnit(p))?.unit;
}

/** One value on its way to a property or quantity set. */
export type PropertyInput =
  | {
      readonly kind: "number";
      readonly name: string;
      readonly value: number;
      readonly unit?: string;
      readonly measure?: "IFCPOSITIVELENGTHMEASURE" | "IFCNONNEGATIVELENGTHMEASURE" | "IFCRATIOMEASURE" | "IFCNORMALISEDRATIOMEASURE" | "IFCPOSITIVERATIOMEASURE" | "IFCCOUNTMEASURE";
      /** Written as an IfcPropertyBoundedValue with this value as its set point and no bounds, where the standard set defines a bounded value. */
      readonly bounded?: boolean;
    }
  | { readonly kind: "text"; readonly name: string; readonly value: string }
  | { readonly kind: "bool"; readonly name: string; readonly value: boolean }
  /** Written as an IfcPropertyEnumeratedValue: the values a standard set's enumeration names (`ConductorFunction`), as labels. */
  | { readonly kind: "enum"; readonly name: string; readonly values: readonly string[] };

/** Values grouped by the set they land in, for one object. */
export class PropertyBag {
  readonly psets = new Map<string, Map<string, PropertyInput>>();
  readonly qtos = new Map<string, Map<string, PropertyInput & { readonly kind: "number" }>>();

  /**
   * Put a value in its home, or `fallbackSet` under its name. A later value of the same set and name wins, unless `fallbackKey`
   * is given: then a value whose name is taken in `fallbackSet` goes under the first free `name [fallbackKey]`, `name [fallbackKey] 2`, …
   * Answers where it went.
   */
  put(home: ParameterIfc | null, input: PropertyInput, fallbackSet = UNMAPPED_PARAMETER_SET, fallbackKey?: string): { readonly set: string; readonly name: string } {
    if (home && "qto" in home && input.kind === "number") {
      this.qto(home.qto).set(home.quantity, { ...input, name: home.quantity });
      return { set: home.qto, name: home.quantity };
    }
    if (home && "pset" in home) {
      this.pset(home.pset).set(home.property, { ...input, name: home.property });
      return { set: home.pset, name: home.property };
    }
    const values = this.pset(fallbackSet);
    let name = input.name;
    if (fallbackKey !== undefined) for (let n = 1; values.has(name); n++) name = `${input.name} [${fallbackKey}]${n > 1 ? ` ${n}` : ""}`;
    values.set(name, { ...input, name });
    return { set: fallbackSet, name };
  }

  set(setName: string, input: PropertyInput): void {
    this.pset(setName).set(input.name, input);
  }

  quantity(setName: string, input: PropertyInput & { readonly kind: "number" }): void {
    this.qto(setName).set(input.name, input);
  }

  /** Sets an imported element kept from its file (`provenance.ifcSets`), by set name then property name: written where the model writes no value of that name. */
  readonly keptPsets = new Map<string, Map<string, IfcKeptProperty>>();
  readonly keptQtos = new Map<string, Map<string, IfcKeptProperty>>();

  /** Keep a set the file gave the element. A property already kept under its set and name stays. */
  keep(set: IfcKeptSet): void {
    const into = set.kind === "properties" ? this.keptPsets : this.keptQtos;
    let m = into.get(set.name);
    if (!m) into.set(set.name, (m = new Map()));
    for (const p of set.properties) if (!m.has(p.name)) m.set(p.name, p);
  }

  get empty(): boolean {
    return this.psets.size === 0 && this.qtos.size === 0 && this.keptPsets.size === 0 && this.keptQtos.size === 0;
  }

  /** How many property sets the bag writes, its own and kept ones together. */
  get propertySetCount(): number {
    return new Set([...this.psets.keys(), ...this.keptPsets.keys()]).size;
  }

  get quantitySetCount(): number {
    return new Set([...this.qtos.keys(), ...this.keptQtos.keys()]).size;
  }

  private pset(name: string): Map<string, PropertyInput> {
    let m = this.psets.get(name);
    if (!m) this.psets.set(name, (m = new Map()));
    return m;
  }

  private qto(name: string): Map<string, PropertyInput & { readonly kind: "number" }> {
    let m = this.qtos.get(name);
    if (!m) this.qtos.set(name, (m = new Map()));
    return m;
  }
}

const LABEL_MAX = 255;

const COUNT_MEASURE = "IFCCOUNTMEASURE";

/**
 * A count as the whole number it is, or null when it isn't one. IfcCountMeasure is an INTEGER in IFC 4.3 (it was a
 * number in IFC 4), so a count is written without a decimal point, and one that isn't whole can't be written as a
 * count at all. Nor can one too large to be exact (past 2^53): it is written as the real it is.
 */
function wholeCount(value: number): number | null {
  const whole = Math.round(value);
  return Number.isSafeInteger(whole) && Math.abs(value - whole) < 1e-9 ? whole + 0 : null;
}

function nominal(units: UnitSet, input: Exclude<PropertyInput, { readonly kind: "enum" }>): StepValue {
  switch (input.kind) {
    case "number": {
      const m = measureOf(input.value, input.unit);
      units.note(m.unitType);
      const measure = input.measure ?? m.measure;
      if (measure === COUNT_MEASURE) {
        // A whole count is an integer; one that isn't keeps its value as a plain real instead of being rounded.
        const whole = wholeCount(m.value);
        return whole === null ? typed("IFCREAL", real(m.value)) : typed(COUNT_MEASURE, int(whole));
      }
      return typed(measure, real(m.value));
    }
    case "bool":
      return typed("IFCBOOLEAN", { bool: input.value });
    case "text":
      return input.value.length <= LABEL_MAX ? typed("IFCLABEL", str(input.value)) : typed("IFCTEXT", str(input.value));
  }
}

const QUANTITY_OF_MEASURE: Readonly<Record<string, { readonly entity: string }>> = {
  IFCLENGTHMEASURE: { entity: "IFCQUANTITYLENGTH" },
  IFCAREAMEASURE: { entity: "IFCQUANTITYAREA" },
  IFCVOLUMEMEASURE: { entity: "IFCQUANTITYVOLUME" },
  IFCMASSMEASURE: { entity: "IFCQUANTITYWEIGHT" },
  IFCCOUNTMEASURE: { entity: "IFCQUANTITYCOUNT" },
  IFCTIMEMEASURE: { entity: "IFCQUANTITYTIME" },
};

function quantityEntity(g: StepGraph, units: UnitSet, q: PropertyInput & { readonly kind: "number" }): StepRef {
  const m = measureOf(q.value, q.unit);
  const known = QUANTITY_OF_MEASURE[m.measure];
  units.note(m.unitType);
  if (known && m.measure !== COUNT_MEASURE) return g.add(known.entity, [str(q.name), $, $, real(m.value), $]);
  // IfcQuantityCount's value is an integer, and not below zero; a count that isn't whole is written as a number below
  // instead of being rounded, and so is a negative one.
  const whole = known ? wholeCount(m.value) : null;
  if (known && whole !== null && whole >= 0) return g.add(known.entity, [str(q.name), $, $, int(whole), $]);
  // IfcQuantityNumber (new in 4.3): a code's own units (fixture units) and any other number, in the project unit of its type.
  return g.add("IFCQUANTITYNUMBER", [str(q.name), $, $, real(m.value), $]);
}

export interface WrittenSet {
  readonly name: string;
  readonly ref: StepRef;
  /**
   * What names the set's GlobalId: its name, or for a quantity set written beside a property set of the same name
   * (legal IFC, rare) its name and `(quantities)`, so the two never share one.
   */
  readonly key: string;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Write a bag's property and quantity sets, sorted by name, each property sorted by name; then, in each set, the
 * kept properties of that set the model wrote no value of the same name for, in the file's order. `guidOf` names
 * each set's GlobalId from its `key`.
 */
export function writeSets(g: StepGraph, units: UnitSet, bag: PropertyBag, guidOf: (setName: string) => string): WrittenSet[] {
  const out: WrittenSet[] = [];
  const kept = new KeptWriter(g, units);
  const propertySets = new Set<string>();
  for (const name of [...new Set([...bag.psets.keys(), ...bag.keptPsets.keys()])].sort(byName)) {
    const props = bag.psets.get(name) ?? new Map<string, PropertyInput>();
    const items = [...props.values()]
      .sort((a, b) => byName(a.name, b.name))
      .map((p) =>
        p.kind === "enum"
          ? g.add("IFCPROPERTYENUMERATEDVALUE", [str(p.name), $, list(p.values.map((v) => typed("IFCLABEL", str(v)))), $])
          : p.kind === "number" && p.bounded
            ? g.add("IFCPROPERTYBOUNDEDVALUE", [str(p.name), $, $, $, $, nominal(units, p)])
            : g.add("IFCPROPERTYSINGLEVALUE", [str(p.name), $, nominal(units, p), $]),
      );
    for (const [propName, p] of bag.keptPsets.get(name) ?? []) {
      const ref = props.has(propName) ? null : kept.property(p);
      if (ref) items.push(ref);
    }
    if (items.length === 0) continue;
    propertySets.add(name);
    out.push({ name, key: name, ref: g.add("IFCPROPERTYSET", [str(guidOf(name)), $, str(name), $, list(items)]) });
  }
  for (const name of [...new Set([...bag.qtos.keys(), ...bag.keptQtos.keys()])].sort(byName)) {
    const qs = bag.qtos.get(name) ?? new Map<string, PropertyInput & { readonly kind: "number" }>();
    const items = [...qs.values()].sort((a, b) => byName(a.name, b.name)).map((q) => quantityEntity(g, units, q));
    for (const [qName, q] of bag.keptQtos.get(name) ?? []) {
      const ref = qs.has(qName) ? null : kept.property(q);
      if (ref) items.push(ref);
    }
    if (items.length === 0) continue;
    const key = propertySets.has(name) ? `${name} (quantities)` : name;
    out.push({ name, key, ref: g.add("IFCELEMENTQUANTITY", [str(guidOf(key)), $, str(name), $, $, list(items)]) });
  }
  return out;
}

/** Measures whose value is an IFC INTEGER. */
const INTEGER_MEASURES: ReadonlySet<string> = new Set([
  "IFCINTEGER", "IFCCOUNTMEASURE", "IFCINTEGERCOUNTRATEMEASURE", "IFCDAYINMONTHNUMBER", "IFCDAYINWEEKNUMBER", "IFCMONTHINYEARNUMBER",
  "IFCYEARNUMBER", "IFCHOURINDAY", "IFCMINUTEINHOUR", "IFCCARDINALPOINTREFERENCE", "IFCTIMESTAMP",
]);
const TRUTH_MEASURES: ReadonlySet<string> = new Set(["IFCBOOLEAN", "IFCLOGICAL"]);

/** The quantity entity of each kind of kept quantity. */
const KEPT_QUANTITY_ENTITY = {
  length: "IFCQUANTITYLENGTH",
  area: "IFCQUANTITYAREA",
  volume: "IFCQUANTITYVOLUME",
  weight: "IFCQUANTITYWEIGHT",
  time: "IFCQUANTITYTIME",
  count: "IFCQUANTITYCOUNT",
  number: "IFCQUANTITYNUMBER",
} as const;

/** A number written as a measure that has a unit, with no unit the file settled for it. */
const unitless = (m: IfcKeptMeasure, values: readonly (IfcKeptScalar | null | undefined)[]): boolean =>
  !m.unit && !!m.measure && !!unitTypeOfMeasure(m.measure) && !isRatioMeasure(m.measure) && values.some((x) => typeof x === "number");

/** Whether a kept value holds a number in a unit the file didn't settle (a group: any of its properties). */
function unsettled(v: IfcKeptValue): boolean {
  switch (v.kind) {
    case "single": return unitless(v, [v.value]);
    case "list": return unitless(v, v.values);
    case "bounded": return unitless(v, [v.lower, v.upper, v.setPoint]);
    case "enumerated": return unitless(v, v.values);
    case "table": return unitless(v.definingMeasure ?? {}, v.defining) || unitless(v.definedMeasure ?? {}, v.defined);
    case "complex": return false;
    case "quantity": return !v.unit && v.quantity !== "count" && v.quantity !== "number";
  }
}

const SIZE_UNIT_TYPES: ReadonlySet<string> = new Set(["LENGTHUNIT", "AREAUNIT", "VOLUMEUNIT"]);
/**
 * Whether a value written this way is a size: its measure type is a length, area or volume measure, or its number
 * is in a length, area or volume unit (an `IfcReal` the file gave a unit in millimetres is a length).
 */
const sizeMeasure = (measure: string | undefined, unit?: string): boolean =>
  (!!measure && SIZE_UNIT_TYPES.has(unitTypeOfMeasure(measure) ?? "")) || (!!unit && SIZE_UNIT_TYPES.has(measureOf(1, unit).unitType ?? ""));

/** Whether a kept value is a length, an area or a volume: a size, which an edit to the element can make wrong. */
function isSize(v: IfcKeptValue): boolean {
  switch (v.kind) {
    case "single":
    case "list":
    case "bounded":
    case "enumerated":
      return sizeMeasure(v.measure, v.unit);
    case "table": return sizeMeasure(v.definingMeasure?.measure, v.definingMeasure?.unit) || sizeMeasure(v.definedMeasure?.measure, v.definedMeasure?.unit);
    case "complex": return false;
    case "quantity": return true;
  }
}

function withoutSizeProperties(props: readonly IfcKeptProperty[], left: string[]): IfcKeptProperty[] {
  const out: IfcKeptProperty[] = [];
  for (const p of props) {
    if (p.value.kind === "complex") {
      // Removing a nested size can leave the number of direct children unchanged.
      const before = left.length;
      const inner = withoutSizeProperties(p.value.properties, left);
      if (inner.length > 0) out.push(left.length === before ? p : { ...p, value: { ...p.value, properties: inner } });
    } else if (isSize(p.value)) left.push(p.name);
    else out.push(p);
  }
  return out;
}

/**
 * A kept property set without its lengths, areas and volumes (in a group too), for an element edited since it was
 * imported: a size the file wrote in a property set (a width, an area, a height) no longer describes it. Null when
 * nothing is left. `left` gets the names left out.
 */
export function keptSetWithoutSizes(set: IfcKeptSet, left: string[]): IfcKeptSet | null {
  const before = left.length;
  const properties = withoutSizeProperties(set.properties, left);
  if (left.length === before) return set;
  return properties.length > 0 ? { ...set, properties } : null;
}

/** How many kept properties an export of this graph left out because a number in them has no unit the file settled. */
export function keptValuesLeftOut(g: StepGraph): number {
  return KeptWriter.leftOut.get(g) ?? 0;
}

/**
 * Writes properties an imported element kept from its file as the file wrote them (`IfcKeptProperty`). A number in a
 * unit is written in the project's unit of its kind, as the measure the file wrote it as. A number whose unit the file
 * didn't settle is written as a plain real, so it claims no unit. One enumeration is written once per file.
 */
class KeptWriter {
  private static readonly enumerations = new WeakMap<StepGraph, Map<string, { readonly ref: StepRef; readonly key: string }>>();
  static readonly leftOut = new WeakMap<StepGraph, number>();

  constructor(private readonly g: StepGraph, private readonly units: UnitSet) {}

  /** The property written, or null when it holds a number whose unit the file didn't settle: no measure would say it truly. */
  property(p: IfcKeptProperty): StepRef | null {
    if (unsettled(p.value)) {
      KeptWriter.leftOut.set(this.g, (KeptWriter.leftOut.get(this.g) ?? 0) + 1);
      return null;
    }
    const { g } = this;
    const name = str(p.name);
    const description = opt(p.description);
    const v = p.value;
    switch (v.kind) {
      case "single":
        return g.add("IFCPROPERTYSINGLEVALUE", [name, description, this.scalar(v.value, v), $]);
      case "list":
        return g.add("IFCPROPERTYLISTVALUE", [name, description, list(v.values.map((x) => this.scalar(x, v))), $]);
      case "bounded": {
        const at = (x: IfcKeptScalar | undefined): StepValue => (x === undefined ? $ : this.scalar(x, v));
        return g.add("IFCPROPERTYBOUNDEDVALUE", [name, description, at(v.upper), at(v.lower), $, at(v.setPoint)]);
      }
      case "enumerated": {
        const m = { ...(v.measure ? { measure: v.measure } : {}), ...(v.unit ? { unit: v.unit } : {}) };
        return g.add("IFCPROPERTYENUMERATEDVALUE", [name, description, list(v.values.map((x) => this.scalar(x, m))), v.enumeration ? this.enumeration(v.enumeration, m) : $]);
      }
      case "table":
        return g.add("IFCPROPERTYTABLEVALUE", [
          name, description,
          list(v.defining.map((x) => this.scalar(x, v.definingMeasure ?? {}))),
          list(v.defined.map((x) => this.scalar(x, v.definedMeasure ?? {}))),
          opt(v.expression), $, $, v.interpolation ? en(v.interpolation) : $,
        ]);
      case "complex": {
        const items = v.properties.flatMap((q) => this.property(q) ?? []);
        // A group of quantities is an IfcPhysicalComplexQuantity; its Discrimination is required.
        return v.properties.length > 0 && v.properties.every((q) => q.value.kind === "quantity")
          ? g.add("IFCPHYSICALCOMPLEXQUANTITY", [name, description, list(items), str(v.usage ?? ""), $, opt(v.usage)])
          : g.add("IFCCOMPLEXPROPERTY", [name, description, str(v.usage ?? ""), list(items)]);
      }
      case "quantity": {
        const formula = opt(v.formula);
        if (v.quantity === "count") {
          const whole = Math.round(v.value);
          if (Number.isSafeInteger(whole) && Math.abs(v.value - whole) < 1e-9 && whole >= 0) return g.add("IFCQUANTITYCOUNT", [name, description, $, int(whole), formula]);
          return g.add("IFCQUANTITYNUMBER", [name, description, $, real(v.value), formula]);
        }
        const m = v.unit ? measureOf(v.value, v.unit) : null;
        if (m) this.units.note(m.unitType);
        return g.add(KEPT_QUANTITY_ENTITY[v.quantity], [name, description, $, real(m && m.unitType ? m.value : v.value), formula]);
      }
    }
  }

  private scalar(x: IfcKeptScalar | null, m: IfcKeptMeasure): StepValue {
    if (x === null) return m.measure === "IFCLOGICAL" ? typed("IFCLOGICAL", en("U")) : $;
    if (typeof x === "boolean") return typed(m.measure && TRUTH_MEASURES.has(m.measure) ? m.measure : "IFCBOOLEAN", bool(x));
    if (typeof x === "string") return typed(m.measure && !TRUTH_MEASURES.has(m.measure) && !INTEGER_MEASURES.has(m.measure) ? m.measure : "IFCLABEL", str(x));
    if (m.unit) {
      const w = measureOf(x, m.unit);
      if (w.unitType) {
        this.units.note(w.unitType);
        const measure = m.measure && unitTypeOfMeasure(m.measure) === w.unitType ? m.measure : w.measure;
        return typed(measure, real(w.value));
      }
    }
    const measure = m.measure;
    // A measure with a unit and no settled unit: the number is the file's, in a unit this doesn't know; claim none.
    if (!measure || (unitTypeOfMeasure(measure) && !isRatioMeasure(measure) && !m.unit)) return typed("IFCREAL", real(x));
    if (INTEGER_MEASURES.has(measure) && Number.isSafeInteger(x)) return typed(measure, int(x));
    return typed(INTEGER_MEASURES.has(measure) || TRUTH_MEASURES.has(measure) ? "IFCREAL" : measure, real(x));
  }

  private enumeration(e: { readonly name: string; readonly choices: readonly IfcKeptScalar[] }, m: IfcKeptMeasure): StepValue {
    let written = KeptWriter.enumerations.get(this.g);
    if (!written) KeptWriter.enumerations.set(this.g, (written = new Map()));
    const key = JSON.stringify([e.choices, m.measure ?? null, m.unit ?? null]);
    const had = written.get(e.name);
    // An enumeration's name is unique in a file: one of the same name and other choices can't be written again.
    if (had) return had.key === key ? had.ref : $;
    const ref = this.g.add("IFCPROPERTYENUMERATION", [str(e.name), list(e.choices.map((x) => this.scalar(x, m))), $]);
    written.set(e.name, { ref, key });
    return ref;
  }
}
