import { canonicalJson } from "../canonical";
import { elementTypeValue } from "../elements/types";
import { OPENING_SHAPE_KEY, openingSillMm } from "../hosting/rows";
import { elementsOfKind } from "../store";
import type { BimElement, ElementId, IfcKeptProperty, IfcKeptScalar, IfcKeptSet, IfcKeptSetEntry, IfcKeptSetRef, IfcKeptValue, ImportProvenance, ModelElementBase } from "../types";

/**
 * The property and quantity sets an imported object keeps when it converts to a native element: every set the file
 * gave it, its type's first, as the file wrote them (`ImportProvenance.ifcSets`). A set two or more elements of one
 * import carry alike (a type's set, or one set the file relates to many objects) is stored once, on an `ifc_set`
 * record, and each element names it in its list (`{ shared: <record id> }`). Read through `keptSetsOf`, which puts
 * the shared ones back and merges sets of the same name and kind property by property, later over earlier, as IFC
 * reads an occurrence over its type. The model's own fields are read from some of them on import, and the exporter
 * writes the model's own values over a kept one of the same set and name.
 *
 * A quantity set describes the shape the object had in the file. The element carries a fingerprint of itself as it
 * landed (`ifcSetsOf`); once an edit changes it, its kept quantities no longer describe it, so they are not written
 * to IFC again. Its kept property sets are, without the sizes in them.
 */

/** The record kind that holds one kept set shared by several imported elements. */
export const IFC_SET_KIND = "ifc_set";

/**
 * One property set or quantity set, as the file gave it, that several elements of one import carry alike: stored
 * once and named from each element's `provenance.ifcSets`. Never drawn and never written to IFC on its own: the
 * exporter writes it on each element that names it, as `ifc.keptSets` reads it. Its id follows its content, so
 * the same set in one import is one record.
 */
export interface IfcSetRecord extends ModelElementBase {
  readonly kind: typeof IFC_SET_KIND;
  readonly set: IfcKeptSet;
  readonly provenance: ImportProvenance;
}

const isRef = (e: IfcKeptSetEntry): e is IfcKeptSetRef => typeof Reflect.get(e, "shared") === "string";

/** The set an `ifc_set` record holds, when `el` is one. */
function sharedSetOf(el: BimElement | undefined): IfcKeptSet | null {
  if (!el || String(el.kind) !== IFC_SET_KIND) return null;
  const set: unknown = Reflect.get(el, "set");
  return typeof set === "object" && set !== null && Array.isArray(Reflect.get(set, "properties")) ? (set as IfcKeptSet) : null;
}

/** A key for a set's content: two sets with the same key are the same set. */
export function keptSetKey(set: IfcKeptSet): string {
  return hash64(canonicalJson(set));
}

/**
 * Sets merged as IFC reads an occurrence over its type: in order, a set of the same name and kind as an earlier one
 * takes it over property by property (the later value of a property wins), so a type's set comes first and the
 * element's own set of that name over it.
 */
export function mergeKeptSets(sets: readonly IfcKeptSet[]): readonly IfcKeptSet[] {
  const out: IfcKeptSet[] = [];
  for (const set of sets) {
    const at = out.findIndex((s) => s.name === set.name && s.kind === set.kind);
    const base = at >= 0 ? out[at] : undefined;
    if (!base) {
      out.push(set);
      continue;
    }
    const names = new Set(set.properties.map((p) => p.name));
    out[at] = { ...base, ...set, properties: [...base.properties.filter((p) => !names.has(p.name)), ...set.properties] };
  }
  return out.length === sets.length ? sets : out;
}

/**
 * Fields an edit, a landing or a record upgrade changes without changing what the element is: its edit bookkeeping,
 * its schema version, and a class the upgrade fills in from recognition (`classSource: "recognised"`; such a class
 * follows the fields, so a change of class shows in them).
 */
const NOT_FINGERPRINTED: ReadonlySet<string> = new Set(["provenance", "version", "authoredRev", "valueBasis", "locked", "schemaVersion", "classSource"]);

/**
 * Fields the model works out from others whenever it lands or edits a record, by kind: a door's or window's place
 * on its wall follows its host and its offset, a tag's follows its target, a dimension measures what it points at.
 * Landing an import works them out again (a hosted opening's place to the wall's own rounding), so they are not part
 * of what the element is; the fields they follow are.
 */
const DERIVED: Readonly<Record<string, readonly string[]>> = { opening: ["position"], tag: ["position"], dimension: ["valueMm"] };

/** FNV-1a over the text, twice with different seeds: 64 bits, base 36. */
function hash64(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193 + 0x100);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** The element's own fields, without provenance, edit bookkeeping and what the model works out from the rest. */
function ownFields(el: BimElement): Record<string, unknown> {
  const rest: Record<string, unknown> = {};
  const recognised = Reflect.get(el, "classSource") === "recognised";
  const derived = DERIVED[el.kind];
  for (const [key, v] of Object.entries(el)) {
    if (NOT_FINGERPRINTED.has(key) || (recognised && key === "classId") || derived?.includes(key)) continue;
    rest[key] = v;
  }
  return rest;
}

/** The openings (doors, windows, holes) each host holds, by host id: built once per element record. */
const hostedIndex = new WeakMap<object, ReadonlyMap<ElementId, readonly BimElement[]>>();

/** The openings `elements` holds in `hostId`, in id order. */
export function hostedOpenings(elements: Readonly<Record<string, BimElement>> | readonly BimElement[], hostId: ElementId): readonly BimElement[] {
  let index = hostedIndex.get(elements);
  if (!index) {
    const byHost = new Map<ElementId, BimElement[]>();
    const openings = Array.isArray(elements) ? elements.filter((el) => el.kind === "opening") : elementsOfKind(elements as Readonly<Record<string, BimElement>>, "opening");
    for (const o of openings) {
      if (o.kind !== "opening" || ("deleted" in o && o.deleted)) continue;
      const list = byHost.get(o.hostId);
      if (list) list.push(o);
      else byHost.set(o.hostId, [o]);
    }
    for (const list of byHost.values()) list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    index = byHost;
    hostedIndex.set(elements, index);
  }
  return index.get(hostId) ?? [];
}

/** The model as a record by id, for a plan's list of records: built once per list. */
const byIdIndex = new WeakMap<object, Readonly<Record<string, BimElement>>>();
function recordOf(elements: Readonly<Record<string, BimElement>> | readonly BimElement[]): Readonly<Record<string, BimElement>> {
  if (!Array.isArray(elements)) return elements as Readonly<Record<string, BimElement>>;
  const known = byIdIndex.get(elements);
  if (known) return known;
  const byId: Readonly<Record<string, BimElement>> = Object.fromEntries(elements.map((el) => [el.id, el]));
  byIdIndex.set(elements, byId);
  return byId;
}

/**
 * What of an opening shapes the hole it cuts in its host: its kind of opening, its place along the host, its size,
 * its sill (its own, else its type's, else the default) and its shape. Not its mark, fire rating or other values:
 * those don't change the host's net area or volume. Its place in plan (`position`) follows the offset.
 */
function openingCut(o: BimElement, elements: Readonly<Record<string, BimElement>>): unknown {
  if (o.kind !== "opening") return ownFields(o);
  const shape: unknown = elementTypeValue(elements, o, OPENING_SHAPE_KEY);
  return { id: o.id, openingType: o.openingType, offset: o.offset, width: o.width, height: o.height, sill: openingSillMm(o, elements), shape: shape ?? null };
}

/** What shapes the holes `elements` holds in `hostId`, in id order (`openingCut`). */
export function hostedCuts(elements: Readonly<Record<string, BimElement>> | readonly BimElement[], hostId: ElementId): readonly unknown[] {
  const openings = hostedOpenings(elements, hostId);
  if (openings.length === 0) return [];
  const byId = recordOf(elements);
  return openings.map((o) => openingCut(o, byId));
}

/**
 * A fingerprint of the element without its provenance, edit bookkeeping and derived fields, with what shapes the
 * holes it hosts (a door cut into a wall changes the wall's net area and volume; its fire rating does not): the
 * same element gives the same text.
 */
export function keptSetsFingerprint(el: BimElement, cuts: readonly unknown[] = []): string {
  const fields = ownFields(el);
  if (cuts.length > 0) fields["(hosts)"] = cuts;
  return hash64(canonicalJson(fields));
}

/** The kept-set list an element stores, shared sets by reference. */
function storedEntries(el: BimElement | undefined): readonly IfcKeptSetEntry[] {
  if (!el || !("provenance" in el) || !el.provenance) return [];
  const sets: unknown = el.provenance.ifcSets;
  return Array.isArray(sets) ? (sets as readonly IfcKeptSetEntry[]) : [];
}

/** Whether the element kept any sets from the file it was imported from. */
export function hasKeptSets(el: BimElement | undefined): boolean {
  return !!el && String(el.kind) !== IFC_SET_KIND && storedEntries(el).length > 0;
}

/** The `ifc_set` records an element names. */
export function sharedKeptSetIds(el: BimElement | undefined): readonly ElementId[] {
  return storedEntries(el).flatMap((e) => (isRef(e) ? [e.shared as ElementId] : []));
}

/**
 * The sets an element kept from the file it was imported from, as IFC reads them: shared ones put back from the
 * model (`elements`), sets of one name and kind merged, its type's under its own. Without `elements`, or where a
 * shared set's record isn't there, only the sets stored on the element.
 */
export function keptSetsOf(el: BimElement | undefined, elements?: Readonly<Record<string, BimElement>>): readonly IfcKeptSet[] {
  if (!hasKeptSets(el)) return [];
  const sets: IfcKeptSet[] = [];
  for (const e of storedEntries(el)) {
    if (!isRef(e)) sets.push(e);
    else {
      const shared = elements ? sharedSetOf(elements[e.shared]) : null;
      if (shared) sets.push(shared);
    }
  }
  return mergeKeptSets(sets);
}

/**
 * Whether the element still is what it was when it landed, with the same openings in it, so its kept quantity sets
 * (and the sizes among its kept properties) still describe it. `elements` is the model the element is in.
 */
export function keptSetsCurrent(el: BimElement, elements: Readonly<Record<string, BimElement>>): boolean {
  if (!("provenance" in el)) return false;
  const stamp = el.provenance?.ifcSetsOf;
  return typeof stamp === "string" && stamp === keptSetsFingerprint(el, hostedCuts(elements, el.id));
}

/**
 * The record with the file's sets kept on it (shared ones by reference), stamped with its fingerprint and that of
 * the openings it hosts among `records` (the import's own records). Unchanged when it keeps none or has no
 * provenance.
 */
export function withKeptSets<T extends BimElement>(el: T, sets: readonly IfcKeptSetEntry[] | undefined, records: readonly BimElement[] = []): T {
  if (!sets || sets.length === 0 || !("provenance" in el) || !el.provenance) return el;
  return { ...el, provenance: { ...el.provenance, ifcSets: sets, ifcSetsOf: keptSetsFingerprint(el, hostedCuts(records, el.id)) } };
}

/** The `ifc_set` record holding one shared set of an import. */
export function ifcSetRecord(id: ElementId, set: IfcKeptSet, provenance: ImportProvenance, partition: ModelElementBase["partition"]): BimElement {
  const record: IfcSetRecord = { id, kind: IFC_SET_KIND, version: 0, authoredRev: {}, ...(partition ? { partition } : {}), set, provenance };
  // A record kind outside the element union (`kinds/records/rows.ts`), stored like the others there.
  return record as unknown as BimElement;
}

/** The kept property (or quantity) of a set by name, or null. */
export function keptProperty(sets: readonly IfcKeptSet[], set: string, name: string): IfcKeptProperty | null {
  for (const s of sets) {
    if (s.name !== set) continue;
    const found = s.properties.find((p) => p.name === name);
    if (found) return found;
  }
  return null;
}

const scalarText = (x: IfcKeptScalar | null): string => (x === null ? "unknown" : typeof x === "boolean" ? (x ? "true" : "false") : String(x));
const withUnit = (text: string, unit: string | undefined): string => (unit ? `${text} ${unit}` : text);

/** A kept value in a few plain words, for a table or a report: "2 HR", "Paint, Sealer", "-3 to 5 mm", "125 → 33; 500 → 41". */
export function keptValueText(v: IfcKeptValue): string {
  switch (v.kind) {
    case "single":
      return withUnit(scalarText(v.value), typeof v.value === "number" ? v.unit : undefined);
    case "list":
      return withUnit(v.values.map(scalarText).join(", "), v.unit);
    case "bounded": {
      const range = v.lower !== undefined && v.upper !== undefined ? `${scalarText(v.lower)} to ${scalarText(v.upper)}`
        : v.lower !== undefined ? `at least ${scalarText(v.lower)}` : v.upper !== undefined ? `at most ${scalarText(v.upper)}` : "";
      const set = v.setPoint !== undefined ? `set point ${scalarText(v.setPoint)}` : "";
      return withUnit([range, set].filter(Boolean).join(", "), v.unit);
    }
    case "enumerated": {
      const selected = withUnit(v.values.map(scalarText).join(", "), v.unit);
      return v.enumeration ? `${selected} (of ${withUnit(v.enumeration.choices.map(scalarText).join(", "), v.unit)})` : selected;
    }
    case "table":
      return v.defining.map((d, i) => `${withUnit(scalarText(d), v.definingMeasure?.unit)} → ${withUnit(scalarText(v.defined[i] ?? null), v.definedMeasure?.unit)}`).join("; ");
    case "complex":
      return v.properties.map((p) => `${p.name}: ${keptValueText(p.value)}`).join("; ");
    case "quantity":
      return withUnit(String(v.value), v.unit);
  }
}
