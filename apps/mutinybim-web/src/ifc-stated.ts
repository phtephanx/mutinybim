// SPDX-License-Identifier: Apache-2.0
import type { ItemAttribute, ItemData, ItemsDataConfig } from "@thatopen/fragments";

/**
 * What a linked file states about an occurrence, read from the same immutable
 * fragments as its geometry: its name, a room's number, its type, the storey,
 * whether it is external, its thermal transmittance and solar heat gain, a
 * room's occupancy, and the wall an opening sits in.
 *
 * This is a fixed short list, each value bounded and typed. No property set
 * crosses into a script as a set: one that is not named here is never opened.
 */
export interface StatedFacts {
  name?: string;
  number?: string;
  typeName?: string;
  storey?: string;
  isExternal?: boolean;
  uValueWPerM2K?: number;
  shgc?: number;
  hostGlobalId?: string;
  occupancyType?: string;
  occupants?: number;
}

/** Fragments' synchronous getItemsData. */
export type ReadItems = (ids: number[], config: Partial<ItemsDataConfig>) => ItemData[];

export interface StatedItem {
  readonly id: number;
  readonly ifcClass: string;
}

const NAME_MAX = 200;
const CHUNK = 1000;
/** Elements whose property sets and relations are opened; the rest keep their name only. Matches the script slice's element cap. */
export const STATED_DETAIL_LIMIT = 20_000;

/** Occurrence classes whose common property set states IsExternal and ThermalTransmittance, and rooms. */
const DETAILED = /^IFC(?:WALL|CURTAINWALL|DOOR|WINDOW|SLAB|ROOF|PLATE|SPACE|OPENING)(?:STANDARDCASE|ELEMENTEDCASE|ELEMENT)?$/;
const COMMON_SET = /^Pset_(?:Wall|CurtainWall|Door|Window|Slab|Roof|Plate|Space)Common$/;
/** IFC 4.3's home for a glazing solar heat gain coefficient, and the older one. */
const GLAZING_SETS = new Set(["Pset_DoorWindowGlazingType", "Pset_GlazingProperties"]);
const OCCUPANCY_SET = "Pset_SpaceOccupancyRequirements";
/** Sets a common design tool writes beside the standard ones. */
const ANALYTICAL_SET = "Analytical Properties";
const IDENTITY_SET = "Identity Data";
const standard = (name: string): boolean => name.startsWith("Pset_");
const WANTED_SET = (name: string): boolean => COMMON_SET.test(name) || GLAZING_SETS.has(name) || name === OCCUPANCY_SET || name === ANALYTICAL_SET || name === IDENTITY_SET;

const NONE = { attributes: false, relations: false } as const;
const LEAF = { attributes: true, relations: false } as const;
const query = (attributes: string[], ...relations: string[]): Partial<ItemsDataConfig> => ({
  attributes, attributesDefault: false, relationsDefault: NONE,
  relations: Object.fromEntries(relations.map((r) => [r, LEAF])),
});

const NAMES = query(["Name"]);
const OCCURRENCE = query(["Name", "LongName"], "IsDefinedBy", "ContainedInStructure", "Decomposes", "FillsVoids", "VoidsElements");
const TYPE_SETS = query(["Name"], "HasPropertySets");
const SET_VALUES = query(["Name", "NominalValue"], "HasProperties");
const VOIDED = query(["Name"], "VoidsElements");
const UNITS = query(["UnitType", "Name", "Prefix"], "Units");

function attribute(item: ItemData | undefined, key: string): ItemAttribute | undefined {
  const value = item?.[key];
  return value && !Array.isArray(value) ? value : undefined;
}

function textOf(item: ItemData | undefined, key: string): string | undefined {
  const value: unknown = attribute(item, key)?.value;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, NAME_MAX) : undefined;
}

function related(item: ItemData | undefined, key: string): ItemData[] {
  const value = item?.[key];
  return Array.isArray(value) ? value : [];
}

function idOf(item: ItemData): number | undefined {
  const value: unknown = attribute(item, "_localId")?.value;
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

const classOf = (item: ItemData): string => {
  const value: unknown = attribute(item, "_category")?.value;
  return typeof value === "string" ? value.toUpperCase() : "";
};

function inChunks(ids: readonly number[], each: (chunk: number[]) => void): void {
  for (let i = 0; i < ids.length; i += CHUNK) each(ids.slice(i, i + CHUNK));
}

/**
 * A thermal transmittance is read only when the project says what unit it is
 * in and that unit is SI: one declared derived unit for it, over kilograms,
 * kelvin (or degrees Celsius) and seconds. That product is W/(m²·K) whatever
 * the file's length unit. The IFC importer applies the same rule to a file's
 * text; anything else leaves the rating out rather than guess its unit.
 */
export function statesSiThermalUnit(read: ReadItems, assignments: readonly number[]): boolean {
  if (assignments.length !== 1) return false;
  const units = related(read([...assignments], UNITS)[0], "Units");
  let declared = 0;
  for (const unit of units) {
    const kind = textOf(unit, "UnitType"), name = textOf(unit, "Name"), si = classOf(unit) === "IFCSIUNIT";
    if (kind === "THERMALTRANSMITTANCEUNIT") {
      if (classOf(unit) !== "IFCDERIVEDUNIT") return false;
      declared++;
    } else if (kind === "MASSUNIT") {
      if (!si || name !== "GRAM" || textOf(unit, "Prefix") !== "KILO") return false;
    } else if (kind === "THERMODYNAMICTEMPERATUREUNIT") {
      if (!si || (name !== "KELVIN" && name !== "DEGREE_CELSIUS") || textOf(unit, "Prefix")) return false;
    } else if (kind === "TIMEUNIT") {
      if (!si || name !== "SECOND" || textOf(unit, "Prefix")) return false;
    }
  }
  return declared === 1;
}

interface SetValues {
  readonly name: string;
  readonly values: ReadonlyMap<string, ItemAttribute>;
}

function applySet(facts: StatedFacts, set: SetValues, siThermal: boolean): void {
  /** The first set to state a value keeps it: an absent reading never becomes a key. */
  const state = <K extends keyof StatedFacts>(key: K, value: StatedFacts[K] | undefined): void => {
    if (value !== undefined && facts[key] === undefined) facts[key] = value;
  };
  const value = (key: string): unknown => set.values.get(key)?.value;
  const thermal = (key: string): number | undefined => {
    const found = set.values.get(key);
    const n: unknown = found?.value;
    return siThermal && found?.type === "IFCTHERMALTRANSMITTANCEMEASURE" && typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const fraction = (key: string): number | undefined => {
    const n = value(key);
    return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
  };
  const label = (key: string): string | undefined => {
    const text = value(key);
    return typeof text === "string" && text.trim() ? text.trim().slice(0, NAME_MAX) : undefined;
  };
  if (COMMON_SET.test(set.name)) {
    const external = value("IsExternal");
    state("isExternal", typeof external === "boolean" ? external : undefined);
    state("uValueWPerM2K", thermal("ThermalTransmittance"));
  } else if (GLAZING_SETS.has(set.name)) {
    state("shgc", fraction("SolarHeatGainTransmittance"));
  } else if (set.name === OCCUPANCY_SET) {
    const count = value("OccupancyNumber");
    state("occupancyType", label("OccupancyType"));
    state("occupants", typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : undefined);
  } else if (set.name === ANALYTICAL_SET) {
    state("uValueWPerM2K", thermal("Heat Transfer Coefficient (U)"));
    state("shgc", fraction("Solar Heat Gain Coefficient"));
  } else if (set.name === IDENTITY_SET) {
    state("occupancyType", label("Occupancy"));
  }
}

/**
 * Reads the stated facts for `items`, level by level (occurrence, its type,
 * the named sets, an opening's wall) so no relation is followed back out to
 * every other occurrence of a type. Sets are opened once however many
 * occurrences share them.
 */
export function readStated(read: ReadItems, items: readonly StatedItem[], unitAssignments: readonly number[] = []): Map<number, StatedFacts> {
  const facts = new Map<number, StatedFacts>();
  const detailed = items.filter((item) => DETAILED.test(item.ifcClass)).slice(0, STATED_DETAIL_LIMIT);
  const isDetailed = new Set(detailed.map((item) => item.id));
  const classes = new Map(items.map((item) => [item.id, item.ifcClass]));

  inChunks(items.filter((item) => !isDetailed.has(item.id)).map((item) => item.id), (chunk) => {
    read(chunk, NAMES).forEach((item, i) => {
      const name = textOf(item, "Name");
      if (name) facts.set(chunk[i]!, { name });
    });
  });
  if (!detailed.length) return facts;

  /** Per occurrence: its own sets, its type, the opening it fills. Ids only, read in bulk below. */
  const ownSets = new Map<number, number[]>(), typeOf = new Map<number, number>(), fills = new Map<number, number>();
  const setNames = new Map<number, string>();
  inChunks(detailed.map((item) => item.id), (chunk) => {
    read(chunk, OCCURRENCE).forEach((item, i) => {
      const id = chunk[i]!;
      const found: StatedFacts = {};
      const name = textOf(item, "Name"), longName = textOf(item, "LongName");
      if (classes.get(id) === "IFCSPACE") {
        // A room's Name is its number; its LongName is what people call it.
        if (longName ?? name) found.name = longName ?? name;
        if (name) found.number = name;
      } else if (name) found.name = name;
      for (const definition of related(item, "IsDefinedBy")) {
        const definitionId = idOf(definition), cls = classOf(definition), definitionName = textOf(definition, "Name");
        if (definitionId === undefined) continue;
        if (cls === "IFCPROPERTYSET") {
          if (!definitionName || !WANTED_SET(definitionName)) continue;
          setNames.set(definitionId, definitionName);
          (ownSets.get(id) ?? ownSets.set(id, []).get(id)!).push(definitionId);
        } else if (cls.endsWith("TYPE") || cls.endsWith("STYLE")) {
          typeOf.set(id, definitionId);
          if (definitionName) found.typeName = definitionName;
        }
      }
      const container = [...related(item, "ContainedInStructure"), ...related(item, "Decomposes")].find((c) => classOf(c) === "IFCBUILDINGSTOREY");
      const storey = textOf(container, "Name");
      if (storey) found.storey = storey;
      const wall = related(item, "VoidsElements")[0];
      const wallId = typeof attribute(wall, "_guid")?.value === "string" ? String(attribute(wall, "_guid")!.value) : undefined;
      if (wallId && wallId.length <= NAME_MAX) found.hostGlobalId = wallId;
      const opening = related(item, "FillsVoids")[0];
      const openingId = opening && idOf(opening);
      if (openingId !== undefined) fills.set(id, openingId);
      facts.set(id, found);
    });
  });

  const typeSets = new Map<number, number[]>();
  inChunks([...new Set(typeOf.values())], (chunk) => {
    read(chunk, TYPE_SETS).forEach((type, i) => {
      for (const set of related(type, "HasPropertySets")) {
        const setId = idOf(set), name = textOf(set, "Name");
        if (setId === undefined || !name || !WANTED_SET(name) || classOf(set) !== "IFCPROPERTYSET") continue;
        setNames.set(setId, name);
        (typeSets.get(chunk[i]!) ?? typeSets.set(chunk[i]!, []).get(chunk[i]!)!).push(setId);
      }
    });
  });

  const sets = new Map<number, SetValues>();
  inChunks([...setNames.keys()], (chunk) => {
    read(chunk, SET_VALUES).forEach((set, i) => {
      const values = new Map<string, ItemAttribute>();
      for (const property of related(set, "HasProperties")) {
        const name = textOf(property, "Name"), nominal = attribute(property, "NominalValue");
        if (name && nominal && !values.has(name)) values.set(name, nominal);
      }
      sets.set(chunk[i]!, { name: setNames.get(chunk[i]!)!, values });
    });
  });

  const hosts = new Map<number, string>();
  inChunks([...new Set(fills.values())], (chunk) => {
    read(chunk, VOIDED).forEach((opening, i) => {
      const guid: unknown = attribute(related(opening, "VoidsElements")[0], "_guid")?.value;
      if (typeof guid === "string" && guid && guid.length <= NAME_MAX) hosts.set(chunk[i]!, guid);
    });
  });

  const siThermal = statesSiThermalUnit(read, unitAssignments);
  for (const { id } of detailed) {
    const found = facts.get(id);
    if (!found) continue;
    // The occurrence's own sets first: what it states overrides its type.
    const type = typeOf.get(id);
    for (const ids of [ownSets.get(id) ?? [], type === undefined ? [] : typeSets.get(type) ?? []]) {
      // Within one level a standard set outranks a tool's own set for the same fact.
      const ordered = ids.flatMap((setId) => sets.get(setId) ?? []).sort((a, b) => Number(!standard(a.name)) - Number(!standard(b.name)));
      for (const set of ordered) applySet(found, set, siThermal);
    }
    const host = hosts.get(fills.get(id) ?? -1);
    if (host) found.hostGlobalId ??= host;
  }
  return facts;
}
