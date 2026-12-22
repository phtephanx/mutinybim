import { STARTER_WALL_BOX_GEOMETRY, STARTER_WALL_BOX_PARAMS } from "@permitzip/bim-kernel";
import type { ClearanceZone, Dim, ParamDef, PartConnector, PartPrimitive, PartTypeDefinition, SymbolPrimitive, LibraryEntry } from "@permitzip/bim-kernel";
import { ELECTRICAL_MATERIAL } from "../materials";
import { dedicatedSpaceZone } from "../calc/working-space";

/**
 * Starter electrical types beyond the receptacle, junction box, 208 V panel and
 * troffer in builtin.ts: a switch, hardwired equipment connections, 277/480 V
 * distribution, a step-down transformer and a 480 V makeup air unit. Generic
 * and made up; each describes itself the way the served-from adapter reads it
 * (CONNECTIONS.md, "How a part describes itself").
 */

const IN = 25.4;
const source = (version: string): PartTypeDefinition["source"] => ({ kind: "builtin", libraryVersion: version });
const p = (name: string): Dim => ({ param: name });
const half = (name: string): Dim => ({ param: name, scale: 0.5 });

function length(name: string, label: string): ParamDef {
  return { name, label, kind: "length", unit: "mm", min: 0 };
}
function num(name: string, label: string, unit: ParamDef["unit"], def?: number): ParamDef {
  return { name, label, kind: "number", unit, min: 0, ...(def !== undefined ? { default: def } : {}) };
}
function text(name: string, label: string): ParamDef {
  return { name, label, kind: "text" };
}

function power(id: string, z: Dim, voltage: Dim, poles: number, load: Dim): PartConnector {
  return { id, label: id === "power" ? "Power" : id === "primary" ? "Primary" : "Feeder", domain: "electrical", systemKind: "power", flowDirection: "in", position: [0, 0, z], direction: [0, 0, 1], shape: "none", voltage, poles, flow: load };
}

function wallBoxPower(voltage: Dim, poles: number, load: Dim): PartConnector {
  return { id: "power", label: "Power", domain: "electrical", systemKind: "power", flowDirection: "in", position: [0, -20, 60], direction: [0, -1, 0], shape: "none", voltage, poles, flow: load };
}

function floorBoxPower(voltage: Dim, poles: number, load: Dim): PartConnector {
  return { id: "power", label: "Power", domain: "electrical", systemKind: "power", flowDirection: "in", position: [0, 0, -80], direction: [0, 0, -1], shape: "none", voltage, poles, flow: load };
}

/** NEMA enclosure types offered for distribution equipment (V3: exterior panels go NEMA 3R). */
export const ENCLOSURES = ["NEMA 1", "NEMA 3R", "NEMA 4X", "NEMA 12"];

function letter(t: string, size = 90): SymbolPrimitive {
  return { kind: "text", at: [0, 0], text: t, heightMm: size };
}

/**
 * Wall-mounted cabinet 300 mm up, back at y = 0. As on the 208 V panelboard,
 * the front 12 mm (+Y) hold the trim, door and hardware. The two 8 mm hubs
 * count toward the nominal height so IFC and wall placement keep the same bounds.
 */
const CABINET: Pick<PartTypeDefinition, "geometry" | "symbol" | "hosting"> = {
  hosting: "wall_face",
  geometry: [
    { kind: "box", center: [0, { param: "depth", scale: 0.5, add: -6 }, { param: "height", scale: 0.5, add: 300 }], size: [p("width"), { param: "depth", add: -12 }, { param: "height", add: -16 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
    { kind: "box", center: [0, { param: "depth", add: -11 }, { param: "height", scale: 0.5, add: 300 }], size: [p("width"), 2, { param: "height", add: -16 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
    { kind: "box", center: [0, { param: "depth", add: -8 }, { param: "height", scale: 0.5, add: 300 }], size: [{ param: "width", scale: 0.84 }, 4, { param: "height", scale: 0.88 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
    { kind: "box", center: [{ param: "width", scale: 0.36 }, { param: "depth", add: -3 }, { param: "height", scale: 0.5, add: 300 }], size: [16, 6, 64], material: ELECTRICAL_MATERIAL.emtConduit },
    { kind: "box", center: [0, { param: "depth", add: -4.5 }, { param: "height", scale: 0.86, add: 300 }], size: [{ param: "width", scale: 0.42 }, 3, 28] },
    { kind: "cylinder", center: [0, half("depth"), { param: "height", add: 296 }], radius: 24, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
    { kind: "cylinder", center: [0, half("depth"), 304], radius: 24, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
  ],
  symbol: [
    { kind: "rect", center: [0, half("depth")], size: [p("width"), p("depth")], fill: "mask", pen: "medium", minPaperMm: 4.5 },
    { kind: "rect", center: [0, { param: "depth", scale: 0.75 }], size: [p("width"), { param: "depth", scale: 0.5 }], fill: "solid", pen: "medium" },
  ],
};

/**
 * Version 2 of the wall cabinets (panelboards, the 800 A switchboard): the
 * enclosure's bottom is the part's insertion height, so a placed panel's
 * height (`offsetMm`, `equipment.place({ height })`) is the bottom of the
 * enclosure above its level, and its top is that plus the type's height.
 * Version 1 drew the enclosure 300 mm above the insertion height, so a panel
 * placed at 5'-0" stood from 5'-11 13/16" up. Version 1 stays readable for the
 * models that placed it (a model pins the type it placed), never offered.
 */
const CABINET_V2_LIFT = -300;

function lowered(d: Dim): Dim {
  if (typeof d === "number") return d + CABINET_V2_LIFT;
  if ("formula" in d) return { formula: `(${d.formula}) + (${CABINET_V2_LIFT})` };
  return { ...d, add: (d.add ?? 0) + CABINET_V2_LIFT };
}

const CABINET_V2_NOTE = "Mounting height is the bottom of the enclosure above the level; the top is that plus the height. Working space (NEC 110.26(A)) is in front of the door; the dedicated space (110.26(E)(1)(a)) is above the enclosure.";
const CABINET_V3_NOTE = "Mounting height is the bottom of the enclosure above the level; the top is that plus the height. Working space (NEC 110.26(A)) is in front of the door. Dedicated space (110.26(E)(1)(a)) extends from the floor to 6 ft above the enclosure or to the structure if lower.";

// The kernel pins a definition under its versioned id. Keep the shipped
// overhead-only rule byte-for-byte stable for scripts reopening old models.
const CABINET_V2_SPACE: ClearanceZone = {
  id: "dedicated_space", name: "Dedicated space above", purpose: "dedicated_space", face: "top",
  depth: 72 * IN, excludes: "foreign_systems", toStructure: true, endsAtSuspendedCeiling: true, cite: "NEC 110.26(E)(1)(a)",
};

function mountedCabinet(v1: LibraryEntry, revision: 2 | 3): LibraryEntry {
  const def = v1.definition;
  return {
    id: v1.id.replace(/@1$/, `@${revision}`),
    definition: {
      ...def,
      description: revision === 2 ? CABINET_V2_NOTE : CABINET_V3_NOTE,
      geometry: def.geometry.map((g) => ("center" in g ? { ...g, center: [g.center[0], g.center[1], lowered(g.center[2])] } : g)) as PartPrimitive[],
      clearances: [...(def.clearances ?? []), revision === 2 ? { ...CABINET_V2_SPACE } : dedicatedSpaceZone(null)],
    },
  };
}

/** NEC 110.26(A)(1) working space in front of a panelboard or switchboard: 36 in. deep (42 in. at 480 V), 30 in. or the cabinet's width, 78 in. high. */
function workingSpace(voltage: number, widthIn: number): ClearanceZone {
  return {
    id: "working_space",
    name: "NEC 110.26 WORKING SPACE",
    purpose: "working_space",
    face: "left",
    depth: (voltage >= 480 ? 42 : 36) * IN,
    width: widthIn < 30 ? 30 * IN : p("width"),
    height: 78 * IN,
    fromFloor: true,
    cite: "NEC 110.26(A)(1)",
  };
}

/** ANSI/NEC paper-scaled wall-mounted duplex receptacle: prongs start flush at the wall face (y = 0) and extend into the room (+Y) through the masked circle. */
function duplexSymbol(subscript?: string): SymbolPrimitive[] {
  return [
    { kind: "circle", center: [0, 2.0], radius: 1.5, fill: "mask", pen: "medium", units: "paper" },
    { kind: "line", from: [-0.6, 0], to: [-0.6, 3.35], pen: "medium", units: "paper" },
    { kind: "line", from: [0.6, 0], to: [0.6, 3.35], pen: "medium", units: "paper" },
    ...(subscript ? [{ kind: "text" as const, at: [0, 2.0] as [number, number], uprightOffset: [2.05, 0] as [number, number], text: subscript, heightMm: 1.35, anchor: "start" as const, mask: true, units: "paper" as const }] : []),
  ];
}

/** Paper-mm offset (in the switch's local frame, +y into room) of a switch's small letter from the centre of its "S": 3 and 4 sit low (subscript). */
const SWITCH_SUBSCRIPT_OFFSET: readonly [number, number] = [1.15, -0.75];
/** Paper-mm offset of the dimmer's "D" from the centre of its "S": raised so the D reads as a superscript, its baseline above the S's middle. */
const SWITCH_SUPERSCRIPT_OFFSET: readonly [number, number] = [1.15, 0.85];

/**
 * ANSI/NEC paper-scaled wall-mounted switch ($): perpendicular stem touches wall face (y = 0) and the entire
 * switch symbol (stem, "S", slash, and optional modifier letter) rotates as one unit with the part so wall-hosted
 * switches orient cleanly on every wall angle while preserving real text glyphs. `position` puts the letter low
 * (3-way, 4-way) or high (dimmer).
 */
function switchSymbol(letter?: string, position: "subscript" | "superscript" = "subscript"): SymbolPrimitive[] {
  const offset = position === "superscript" ? SWITCH_SUPERSCRIPT_OFFSET : SWITCH_SUBSCRIPT_OFFSET;
  return [
    { kind: "line", from: [0, 0], to: [0, 1.45], pen: "medium", units: "paper" },
    { kind: "text", at: [0, 3.0], text: "S", heightMm: 2.5, mask: true, orientation: "with_part", units: "paper" },
    { kind: "line", from: [0.32, 1.65], to: [-0.32, 4.35], pen: "medium", units: "paper" },
    ...(letter ? [{ kind: "text" as const, at: [0, 3.0] as [number, number], uprightOffset: [offset[0], offset[1]] as [number, number], text: letter, heightMm: 1.4, anchor: "start" as const, orientation: "with_part" as const, units: "paper" as const }] : []),
  ];
}

const CONTROL_PROTOCOLS = ["line_voltage", "0-10v", "dali", "low_voltage"];
const controlTypeParam = (def?: string): ParamDef => ({ name: "control_type", label: "Control wiring", kind: "choice", choices: CONTROL_PROTOCOLS, ...(def ? { default: def } : {}) });

export function electricalStarterTypes(version: string): LibraryEntry[] {
  const SWITCH: LibraryEntry = {
    id: "builtin:switch-single-pole@1",
    definition: {
      familyName: "Switch, single pole",
      typeName: "20A 120/277V",
      category: "electrical_device",
      hosting: "wall_face",
      typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("device_role", "Device role"), ...STARTER_WALL_BOX_PARAMS],
      typeValues: { voltage: 120, rating: 20, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("line_voltage")],
      connectors: [wallBoxPower(p("voltage"), 1, 0)],
      geometry: STARTER_WALL_BOX_GEOMETRY,
      symbol: switchSymbol(),
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const SWITCH_3WAY: LibraryEntry = {
    id: "builtin:switch-three-way@1",
    definition: {
      familyName: "Switch, three-way",
      typeName: "20A 120/277V",
      category: "electrical_device",
      hosting: "wall_face",
      typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("device_role", "Device role"), ...STARTER_WALL_BOX_PARAMS],
      typeValues: { voltage: 120, rating: 20, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("line_voltage")],
      connectors: [wallBoxPower(p("voltage"), 1, 0)],
      geometry: STARTER_WALL_BOX_GEOMETRY,
      symbol: switchSymbol("3"),
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const SWITCH_4WAY: LibraryEntry = {
    id: "builtin:switch-four-way@1",
    definition: {
      familyName: "Switch, four-way",
      typeName: "20A 120/277V",
      category: "electrical_device",
      hosting: "wall_face",
      typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("device_role", "Device role"), ...STARTER_WALL_BOX_PARAMS],
      typeValues: { voltage: 120, rating: 20, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("line_voltage")],
      connectors: [wallBoxPower(p("voltage"), 1, 0)],
      geometry: STARTER_WALL_BOX_GEOMETRY,
      symbol: switchSymbol("4"),
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const SWITCH_DIMMER: LibraryEntry = {
    id: "builtin:switch-dimmer@1",
    definition: {
      familyName: "Switch, dimmer",
      typeName: "0-10V / LED 120/277V",
      category: "electrical_device",
      hosting: "wall_face",
      typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("device_role", "Device role"), ...STARTER_WALL_BOX_PARAMS],
      typeValues: { voltage: 120, rating: 20, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("0-10v")],
      connectors: [wallBoxPower(p("voltage"), 1, 0)],
      geometry: STARTER_WALL_BOX_GEOMETRY,
      symbol: switchSymbol("D", "superscript"),
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const OCC_SENSOR: LibraryEntry = {
    id: "builtin:occupancy-sensor-ceiling@1",
    definition: {
      familyName: "Occupancy sensor, ceiling",
      typeName: "Dual-tech 120/277V",
      category: "electrical_device",
      hosting: "ceiling",
      typeParams: [num("voltage", "Voltage", "v"), text("device_role", "Device role")],
      typeValues: { voltage: 120, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("low_voltage")],
      connectors: [power("power", 40, p("voltage"), 1, 0)],
      geometry: [{ kind: "cylinder", center: [0, 0, 20], radius: 55, height: 40, axis: "z" }],
      symbol: [
        { kind: "circle", center: [0, 0], radius: 1.8, fill: "mask", pen: "medium", units: "paper" },
        { kind: "text", at: [0, 0], text: "OS", heightMm: 1.6, units: "paper" },
      ],
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const DAYLIGHT_SENSOR: LibraryEntry = {
    id: "builtin:daylight-sensor@1",
    definition: {
      familyName: "Daylight sensor, ceiling",
      typeName: "0-10V Closed-loop",
      category: "electrical_device",
      hosting: "ceiling",
      typeParams: [num("voltage", "Voltage", "v"), text("device_role", "Device role")],
      typeValues: { voltage: 24, device_role: "lighting_control" },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Controls"), controlTypeParam("0-10v")],
      connectors: [power("power", 37.5, p("voltage"), 1, 0)],
      geometry: [{ kind: "cylinder", center: [0, 0, 20], radius: 45, height: 35, axis: "z" }],
      symbol: [
        { kind: "circle", center: [0, 0], radius: 1.8, fill: "mask", pen: "medium", units: "paper" },
        { kind: "text", at: [0, 0], text: "DS", heightMm: 1.6, units: "paper" },
      ],
      tagFields: ["circuit"],
      source: source(version),
    },
  };

  const equipmentConnection = (poles: 1 | 2 | 3, voltage: number, va: number): LibraryEntry => ({
    id: `builtin:equipment-connection-${poles}p@1`,
    definition: {
      familyName: "Equipment connection, hardwired",
      typeName: poles === 1 ? `${voltage} V, 1 pole` : poles === 2 ? `${voltage} V, 2 poles` : `${voltage} V 3-phase`,
      category: "electrical_device",
      hosting: "wall_face",
      description: "A hardwired connection to equipment: set its voltage, load and breaker size to the equipment's nameplate.",
      typeParams: [length("size", "Size")],
      typeValues: { size: 4 * IN },
      instanceParams: [num("voltage", "Voltage", "v", voltage), num("load", "Load", "va", va), num("mocp", "Maximum overcurrent protection", "a"), text("serves", "Serves"), text("circuit", "Circuit")],
      connectors: [power("power", p("size"), p("voltage"), poles, p("load"))],
      geometry: [{ kind: "box", center: [0, 0, half("size")], size: [p("size"), p("size"), p("size")] }],
      symbol: [
        { kind: "circle", center: [0, 0], radius: 1.6, fill: "mask", pen: "medium", units: "paper" },
        { kind: "polyline", points: [[-1.6, 0], [1.6, 0], [1.38, 0.8], [0.8, 1.38], [0, 1.6], [-0.8, 1.38], [-1.38, 0.8]], closed: true, fill: "solid", pen: "thin", units: "paper" },
      ],
      tagFields: ["mark", "circuit"],
      source: source(version),
    },
  });

  const [PANEL_480, SWITCHBOARD] = v1StarterCabinets(version);

  const TRANSFORMER: LibraryEntry = {
    id: "builtin:transformer-75kva@1",
    definition: {
      familyName: "Transformer, dry type",
      typeName: "75 kVA 480Δ-208Y/120V",
      category: "electrical_equipment",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("kva", "Rating", "kw"), num("primary_voltage", "Primary voltage", "v"), num("secondary_voltage", "Secondary voltage", "v")],
      typeValues: { width: 30 * IN, height: 36 * IN, depth: 24 * IN, kva: 75, primary_voltage: 480, secondary_voltage: 208 },
      instanceParams: [text("panel_name", "Name")],
      connectors: [power("primary", p("height"), p("primary_voltage"), 3, 0)],
      geometry: [{ kind: "box", center: [0, 0, half("height")], size: [p("width"), p("depth"), p("height")] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [p("width"), p("depth")] }, letter("T", 160)],
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  return [SWITCH, SWITCH_3WAY, SWITCH_4WAY, SWITCH_DIMMER, OCC_SENSOR, DAYLIGHT_SENSOR, equipmentConnection(1, 120, 1000), equipmentConnection(2, 208, 3000), equipmentConnection(3, 208, 5000), mountedCabinet(PANEL_480, 3), mountedCabinet(SWITCHBOARD, 3), TRANSFORMER, makeupAirUnit(version), ...distributionTypes(version).map((t) => (CABINET_V1_IDS.has(t.id) ? mountedCabinet(t, 3) : t)), ...deviceTypes(version)];
}

/** The 480 V panelboard and the 800 A switchboard at version 1 (the wall cabinet 300 mm above its insertion height). */
function v1StarterCabinets(version: string): [LibraryEntry, LibraryEntry] {
  /** Bus, mains and enclosure are each panel's own (set in its properties); voltage, phases and circuits come with the type. */
  const distribution = (id: string, familyName: string, typeName: string, values: { bus_rating: number; mains: string; voltage: number; phases: string; circuits: number }, size: readonly [number, number, number]): LibraryEntry => {
    const { bus_rating, mains, ...typeValues } = values;
    return {
      id,
      definition: {
        familyName,
        typeName,
        category: "electrical_equipment",
        typeParams: [
          length("width", "Width"),
          length("height", "Height"),
          length("depth", "Depth"),
          num("voltage", "Voltage", "v"),
          { name: "phases", label: "Phases", kind: "choice", choices: ["1", "3"] },
          num("circuits", "Circuits", "count"),
        ],
        typeValues: { width: size[0] * IN, height: size[1] * IN, depth: size[2] * IN, ...typeValues },
        instanceParams: [
          text("panel_name", "Panel name"),
          num("bus_rating", "Bus rating", "a", bus_rating),
          { name: "mains", label: "Mains", kind: "text", default: mains },
          { name: "enclosure", label: "Enclosure", kind: "choice", choices: ENCLOSURES, default: "NEMA 1" },
          num("aic", "Short-circuit rating", "a", 22000),
        ],
        connectors: [power("feeder", p("height"), p("voltage"), 3, 0)],
        ...CABINET,
        clearances: [workingSpace(typeValues.voltage, size[0])],
        tagFields: ["panel_name"],
        source: source(version),
      },
    };
  };

  const PANEL_480 = distribution("builtin:panelboard-225-480@1", "Panelboard, surface", "225A 480Y/277V 42 circuit", { bus_rating: 225, voltage: 480, phases: "3", circuits: 42, mains: "MLO" }, [20, 60, 5.75]);
  const SWITCHBOARD = distribution("builtin:switchboard-800-480@1", "Switchboard", "800A 480Y/277V", { bus_rating: 800, voltage: 480, phases: "3", circuits: 30, mains: "800A MCB" }, [40, 90, 30]);
  return [PANEL_480, SWITCHBOARD];
}

/** Original wall cabinets shared by all three revisions. */
const CABINET_V1_IDS: ReadonlySet<string> = new Set([
  "builtin:panelboard-225-480@1",
  "builtin:switchboard-800-480@1",
  "builtin:panelboard-225-mcb@1",
  "builtin:panelboard-225-480-mcb@1",
  "builtin:panelboard-125-208-1ph@1",
]);

/** The version-1 wall cabinets, as models that placed them have them. */
function cabinetV1Types(version: string): LibraryEntry[] {
  // Built the same way as the current library, then kept at version 1.
  return [...v1StarterCabinets(version), ...distributionTypes(version)].filter((t) => CABINET_V1_IDS.has(t.id));
}

function makeupAirUnitV1(version: string): LibraryEntry {
  return {
    id: "builtin:makeup-air-unit-480@1",
    definition: {
      familyName: "Makeup air unit",
      typeName: "10 kW, 480 V 3-phase",
      category: "mechanical_equipment",
      typeParams: [length("length", "Length"), length("width", "Width"), length("height", "Height"), num("supply_cfm", "Supply airflow", "cfm"), num("voltage", "Voltage", "v"), num("load_va", "Load", "va"), num("mca", "Minimum circuit ampacity", "a"), num("mocp", "Maximum overcurrent protection", "a")],
      typeValues: { length: 2000, width: 1200, height: 1100, supply_cfm: 3000, voltage: 480, load_va: 10000, mca: 16, mocp: 20 },
      instanceParams: [text("serves", "Serves")],
      connectors: [
        { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", flowDirection: "out", position: [-600, 0, 0], direction: [0, 0, -1], shape: "rect", width: 24 * IN, height: 12 * IN, endType: "mechanical.flanged", flow: p("supply_cfm") },
        power("power", p("height"), p("voltage"), 3, p("load_va")),
      ],
      geometry: [{ kind: "box", center: [0, 0, half("height")], size: [p("length"), p("width"), p("height")] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [p("length"), p("width")] }, letter("MAU", 200)],
      tagFields: ["mark"],
      source: source(version),
    },
  };
}

/** The makeup air unit takes all of its air from outdoors, through a weather hood on its end. */
function makeupAirUnit(version: string): LibraryEntry {
  const v1 = makeupAirUnitV1(version).definition;
  return {
    id: "builtin:makeup-air-unit-480@2",
    definition: {
      ...v1,
      typeParams: [...v1.typeParams, num("outdoor_cfm", "Outdoor airflow", "cfm")],
      typeValues: { ...v1.typeValues, outdoor_cfm: 3000 },
      connectors: [
        ...v1.connectors,
        { id: "outdoor_air", label: "Outdoor air", domain: "duct", systemKind: "outside_air", position: [half("length"), 0, half("height")], direction: [1, 0, 0], shape: "rect", width: 30 * IN, height: 18 * IN, endType: "mechanical.flanged", flow: p("outdoor_cfm"), flowDirection: "in", intake: "hood" },
      ],
    },
  };
}

/** Earlier versions a model may have placed (see SUPERSEDED_BUILTIN_PART_TYPES). */
export function supersededElectricalStarterTypes(version: string): LibraryEntry[] {
  const original = cabinetV1Types(version);
  return [makeupAirUnitV1(version), ...original, ...original.map((t) => mountedCabinet(t, 2))];
}

const choice = (name: string, label: string, choices: string[]): ParamDef => ({ name, label, kind: "choice", choices });
const yesNo = (name: string, label: string, def: boolean): ParamDef => ({ name, label, kind: "boolean", default: def });
const CONNECTION_TYPE = text("connection_type", "Connection type");

/** A box on the floor, front face on the insertion line. */
function floorBox(label: string, size = 160): Pick<PartTypeDefinition, "geometry" | "symbol"> {
  return {
    geometry: [{ kind: "box", center: [0, half("depth"), half("height")], size: [p("width"), p("depth"), p("height")] }],
    symbol: [{ kind: "rect", center: [0, half("depth")], size: [p("width"), p("depth")] }, { kind: "text", at: [0, half("depth")], text: label, heightMm: size }],
  };
}

/**
 * Distribution equipment beyond the starter set: panelboards with main
 * breakers and a single-phase unit panel, a sectioned switchboard, more
 * transformer sizes, a generator, an automatic transfer switch, a meter and
 * CT cabinet, a tap box, and fused and non-fused disconnects. Each states its voltage
 * system, ratings and connectors the way the served-from adapter reads them
 * (CONNECTIONS.md, "How a part describes itself").
 */
function distributionTypes(version: string): LibraryEntry[] {
  const panel = (id: string, familyName: string, typeName: string, voltage: number, phases: "1" | "3", circuits: number, bus: number, mains: string, size: readonly [number, number, number]): LibraryEntry => ({
    id,
    definition: {
      familyName,
      typeName,
      category: "electrical_equipment",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("bus_rating", "Bus rating", "a"), num("voltage", "Voltage", "v"), choice("phases", "Phases", ["1", "3"]), num("circuits", "Circuits", "count"), text("mains", "Mains"), choice("enclosure", "Enclosure", ["NEMA 1", "NEMA 3R"])],
      typeValues: { width: size[0] * IN, height: size[1] * IN, depth: size[2] * IN, bus_rating: bus, voltage, phases, circuits, mains, enclosure: "NEMA 1" },
      instanceParams: [text("panel_name", "Panel name"), num("aic", "Short-circuit rating", "a", 10000), text("mounting", "Mounting")],
      connectors: [power("feeder", p("height"), p("voltage"), phases === "3" ? 3 : 2, 0)],
      ...CABINET,
      clearances: [workingSpace(voltage, size[0])],
      tagFields: ["panel_name"],
      source: source(version),
    },
  });

  const transformer = (kva: number, size: readonly [number, number, number]): LibraryEntry => ({
    id: `builtin:transformer-${String(kva).replace(".", "_")}kva@1`,
    definition: {
      familyName: "Transformer, dry type",
      typeName: `${kva} kVA 480Δ-208Y/120V`,
      category: "electrical_equipment",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("kva", "Rating", "kw"), num("primary_voltage", "Primary voltage", "v"), num("secondary_voltage", "Secondary voltage", "v"), choice("k_factor", "K-factor", ["K-1", "K-4", "K-13"])],
      typeValues: { width: size[0] * IN, height: size[1] * IN, depth: size[2] * IN, kva, primary_voltage: 480, secondary_voltage: 208, k_factor: "K-1" },
      instanceParams: [text("panel_name", "Name")],
      connectors: [power("primary", p("height"), p("primary_voltage"), 3, 0)],
      geometry: [{ kind: "box", center: [0, 0, half("height")], size: [p("width"), p("depth"), p("height")] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [p("width"), p("depth")] }, letter("T", 160)],
      tagFields: ["panel_name"],
      source: source(version),
    },
  });

  const SWBD_SECTIONS: LibraryEntry = {
    id: "builtin:switchboard-sections-1600-480@1",
    definition: {
      familyName: "Switchboard, front accessible",
      typeName: "1600A 480Y/277V, sections",
      category: "electrical_equipment",
      description: "A switchboard of several 40\" sections: its width follows the number of sections.",
      typeParams: [
        num("sections", "Sections", "count", 3),
        length("section_width", "Section width"),
        { name: "width", label: "Width", kind: "length", unit: "mm", min: 0, formula: "sections * section_width" },
        length("height", "Height"),
        length("depth", "Depth"),
        num("bus_rating", "Bus rating", "a"),
        num("voltage", "Voltage", "v"),
        choice("phases", "Phases", ["1", "3"]),
        num("circuits", "Feeder positions", "count"),
        text("mains", "Mains"),
        choice("enclosure", "Enclosure", ["NEMA 1", "NEMA 3R"]),
      ],
      typeValues: { sections: 3, section_width: 40 * IN, height: 90 * IN, depth: 36 * IN, bus_rating: 1600, voltage: 480, phases: "3", circuits: 42, mains: "1600A MCB", enclosure: "NEMA 1" },
      instanceParams: [text("panel_name", "Panel name"), num("aic", "Short-circuit rating", "a", 65000), yesNo("spd", "Surge protective device", true), yesNo("service_entrance", "Service entrance rated", true)],
      connectors: [power("feeder", p("height"), p("voltage"), 3, 0)],
      geometry: [
        // Base kick plinth, outer sheet-metal tub, front trim bezel, 3 recessed section doors on y = 0, latches, phenolic nameplate, and top entry hub bosses (AABB delta <= 10 mm).
        { kind: "box", center: [0, half("depth"), 38], size: [p("width"), p("depth"), 76], material: ELECTRICAL_MATERIAL.rmcConduit },
        { kind: "box", center: [0, { param: "depth", scale: 0.5, add: 6 }, { param: "height", scale: 0.5, add: 38 }], size: [p("width"), { param: "depth", add: -12 }, { param: "height", add: -76 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
        { kind: "box", center: [0, 8, { param: "height", scale: 0.5, add: 38 }], size: [p("width"), 8, { param: "height", add: -76 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
        { kind: "box", center: [{ param: "width", scale: -0.32 }, 2, { param: "height", scale: 0.5, add: 38 }], size: [{ param: "width", scale: 0.28 }, 4, { param: "height", scale: 0.84 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
        { kind: "box", center: [0, 2, { param: "height", scale: 0.5, add: 38 }], size: [{ param: "width", scale: 0.28 }, 4, { param: "height", scale: 0.84 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
        { kind: "box", center: [{ param: "width", scale: 0.32 }, 2, { param: "height", scale: 0.5, add: 38 }], size: [{ param: "width", scale: 0.28 }, 4, { param: "height", scale: 0.84 }], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
        { kind: "box", center: [{ param: "width", scale: -0.21 }, -3, { param: "height", scale: 0.5, add: 38 }], size: [18, 6, 80], material: ELECTRICAL_MATERIAL.emtConduit },
        { kind: "box", center: [{ param: "width", scale: 0.11 }, -3, { param: "height", scale: 0.5, add: 38 }], size: [18, 6, 80], material: ELECTRICAL_MATERIAL.emtConduit },
        { kind: "box", center: [{ param: "width", scale: 0.43 }, -3, { param: "height", scale: 0.5, add: 38 }], size: [18, 6, 80], material: ELECTRICAL_MATERIAL.emtConduit },
        { kind: "box", center: [0, -1.5, { param: "height", scale: 0.92 }], size: [260, 3, 42] },
        { kind: "cylinder", center: [{ param: "width", scale: -0.25 }, half("depth"), { param: "height", add: 4 }], radius: 45, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
        { kind: "cylinder", center: [{ param: "width", scale: 0.25 }, half("depth"), { param: "height", add: 4 }], radius: 45, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
      ],
      symbol: [{ kind: "rect", center: [0, half("depth")], size: [p("width"), p("depth")] }, { kind: "text", at: [0, half("depth")], text: "SWBD", heightMm: 200 }],
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  const GENERATOR: LibraryEntry = {
    id: "builtin:generator-150kw-480@1",
    definition: {
      familyName: "Generator, diesel",
      typeName: "150 kW / 187.5 kVA 480Y/277V",
      category: "electrical_equipment",
      typeParams: [length("width", "Length"), length("depth", "Width"), length("height", "Height"), num("kw", "Rating", "kw"), num("kva", "Apparent power", "kw"), num("voltage", "Voltage", "v"), choice("phases", "Phases", ["1", "3"]), text("fuel", "Fuel")],
      typeValues: { width: 140 * IN, depth: 50 * IN, height: 70 * IN, kw: 150, kva: 187.5, voltage: 480, phases: "3", fuel: "Diesel" },
      instanceParams: [text("panel_name", "Name"), choice("service", "Serves", ["Emergency", "Legally required standby", "Optional standby"])],
      connectors: [],
      ...floorBox("GEN", 220),
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  const ATS: LibraryEntry = {
    id: "builtin:ats-400-480@1",
    definition: {
      familyName: "Automatic transfer switch",
      typeName: "400A 480Y/277V 4-pole",
      category: "electrical_equipment",
      description: "Fed on its normal side from the building's distribution and on its emergency side from a generator.",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("bus_rating", "Rating", "a"), num("voltage", "Voltage", "v"), choice("phases", "Phases", ["1", "3"]), choice("switched_poles", "Switched poles", ["3", "4"]), yesNo("service_entrance", "Service entrance rated", false)],
      typeValues: { width: 30 * IN, height: 72 * IN, depth: 20 * IN, bus_rating: 400, voltage: 480, phases: "3", switched_poles: "4", service_entrance: false },
      instanceParams: [text("panel_name", "Name"), num("aic", "Withstand rating", "a", 42000)],
      connectors: [
        { ...power("normal", p("height"), p("voltage"), 3, 0), label: "Normal" },
        { ...power("emergency", p("height"), p("voltage"), 3, 0), label: "Emergency", position: [{ param: "width", scale: 0.25 }, 0, p("height")] },
      ],
      ...CABINET,
      symbol: [...(CABINET.symbol ?? []), { kind: "text", at: [0, half("depth")], text: "ATS", heightMm: 120 }],
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  const METER: LibraryEntry = {
    id: "builtin:ct-cabinet-meter-800-480@1",
    definition: {
      familyName: "Meter and CT cabinet",
      typeName: "800A 480Y/277V",
      category: "electrical_equipment",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("bus_rating", "Rating", "a"), num("voltage", "Voltage", "v"), choice("phases", "Phases", ["1", "3"]), text("utility", "Utility")],
      typeValues: { width: 36 * IN, height: 48 * IN, depth: 12 * IN, bus_rating: 800, voltage: 480, phases: "3", utility: "" },
      instanceParams: [text("panel_name", "Name")],
      connectors: [{ ...power("line", p("height"), p("voltage"), 3, 0), label: "Line" }],
      ...CABINET,
      symbol: [...(CABINET.symbol ?? []), { kind: "text", at: [0, half("depth")], text: "CT", heightMm: 120 }],
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  const TAP_BOX: LibraryEntry = {
    id: "builtin:tap-box-1200-480@1",
    definition: {
      familyName: "Tap box",
      typeName: "1200A 480Y/277V",
      category: "electrical_equipment",
      description: "Service equipment with no breakers: the service conductors land here and the feeders tap off (a fire pump service, the main switchboard).",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("bus_rating", "Rating", "a"), num("voltage", "Voltage", "v"), choice("phases", "Phases", ["1", "3"]), choice("enclosure", "Enclosure", ["NEMA 1", "NEMA 3R"])],
      typeValues: { width: 36 * IN, height: 36 * IN, depth: 10 * IN, bus_rating: 1200, voltage: 480, phases: "3", enclosure: "NEMA 3R" },
      instanceParams: [text("panel_name", "Name")],
      connectors: [{ ...power("line", p("height"), p("voltage"), 3, 0), label: "Line" }],
      ...CABINET,
      symbol: [...(CABINET.symbol ?? []), { kind: "text", at: [0, half("depth")], text: "TAP", heightMm: 120 }],
      tagFields: ["panel_name"],
      source: source(version),
    },
  };

  // The placement height is the bottom of the trough, against the wall at y = 0.
  const wireTrough = (voltage: 208 | 480): LibraryEntry => ({
    id: `builtin:wire-trough-${voltage}@1`,
    definition: {
      familyName: "Wire trough",
      typeName: voltage === 208 ? "208Y/120V" : "480Y/277V",
      category: "electrical_equipment",
      description: "Wall-mounted wireway for service or feeder conductors. Width runs along the wall. No bus, breaker or circuit positions.",
      hosting: "wall_face",
      typeParams: [
        text("device_role", "Device role"),
        { ...length("width", "Width"), min: 1 }, { ...length("height", "Height"), min: 1 }, { ...length("depth", "Depth"), min: 1 },
        num("voltage", "Voltage", "v"), choice("phases", "Phases", ["3"]), choice("enclosure", "Enclosure", ENCLOSURES),
      ],
      typeValues: { device_role: "wireway", width: 48 * IN, height: 8 * IN, depth: 8 * IN, voltage, phases: "3", enclosure: "NEMA 1" },
      instanceParams: [text("panel_name", "Name")],
      connectors: [{ ...power("line", p("height"), p("voltage"), 3, 0), label: "Line", position: [0, half("depth"), p("height")] }],
      geometry: [{ kind: "box", center: [0, half("depth"), half("height")], size: [p("width"), p("depth"), p("height")], material: ELECTRICAL_MATERIAL.switchgearAnsi61 }],
      symbol: [{ kind: "rect", center: [0, half("depth")], size: [p("width"), p("depth")], fill: "mask", pen: "medium" }],
      tagFields: ["panel_name"],
      source: source(version),
    },
  });

  const disconnectSymbol = (fused: boolean): SymbolPrimitive[] => [
    // ANSI/NECA 100 wall-mounted safety disconnect switch: wall face sits on y = 0, box projects into room (+y).
    // Thin wall-side mounting bar clearly indicates wall orientation on all 4 sides without obscuring upright DS/DF text.
    { kind: "rect", center: [0, 2.0], size: [5.4, 4.0], fill: "mask", pen: "medium", units: "paper" },
    { kind: "rect", center: [0, 0.35], size: [5.4, 0.7], fill: "solid", pen: "medium", units: "paper" },
    ...(fused
      ? [{ kind: "line" as const, from: [-2.7, 0.7] as [number, number], to: [-1.7, 1.7] as [number, number], pen: "thin" as const, units: "paper" as const }]
      : []),
    { kind: "text", at: [0, 2.35], text: fused ? "DF" : "DS", heightMm: 1.75, units: "paper" },
  ];

  const disconnect = (fused: boolean, amps: number, fuseA: number | null, enclosure: string): LibraryEntry => ({
    id: `builtin:disconnect-${fused ? "fused" : "nf"}-${amps}-480@1`,
    definition: {
      familyName: fused ? "Disconnect switch, fused" : "Disconnect switch, non-fused",
      typeName: `${amps}A 600V 3P${fused ? `, ${fuseA}A fuses` : ""}, ${enclosure}`,
      category: "electrical_equipment",
      typeParams: [length("width", "Width"), length("height", "Height"), length("depth", "Depth"), num("bus_rating", "Switch rating", "a"), num("voltage", "System voltage", "v"), choice("phases", "Phases", ["1", "3"]), choice("enclosure", "Enclosure", ["NEMA 1", "NEMA 3R", "NEMA 4X"]), ...(fused ? [num("fuse_rating", "Fuses", "a")] : [])],
      typeValues: { width: 8 * IN, height: 14 * IN, depth: 5 * IN, bus_rating: amps, voltage: 480, phases: "3", enclosure, ...(fused && fuseA !== null ? { fuse_rating: fuseA } : {}) },
      instanceParams: [text("panel_name", "Name"), text("serves", "Serves")],
      connectors: [{ ...power("line", { param: "height", add: 300 }, p("voltage"), 3, 0), label: "Line", position: [0, half("depth"), { param: "height", add: 300 }] }],
      hosting: "wall_face",
      geometry: CABINET.geometry,
      symbol: disconnectSymbol(fused),
      tagFields: ["panel_name"],
      source: source(version),
    },
  });

  const meterStack = (gangs: 4 | 6, busA: number, size: readonly [number, number, number]): LibraryEntry => {
    const gangPrimitives: PartPrimitive[] = [];
    const doorHeightScale = Number((0.72 / gangs).toFixed(4));
    for (let i = 0; i < gangs; i++) {
      const zScale = Number((0.08 + ((i + 0.5) / gangs) * 0.8).toFixed(4));
      // Cylindrical ringless utility meter socket on the left half of the front face (y = 0).
      gangPrimitives.push({
        kind: "cylinder",
        center: [{ param: "width", scale: -0.22 }, -16, { param: "height", scale: zScale, add: 300 }],
        radius: 68,
        height: 36,
        axis: "y",
        material: ELECTRICAL_MATERIAL.emtConduit,
      });
      // Tenant main breaker door on the right half of the front face (y = 0..4).
      gangPrimitives.push({
        kind: "box",
        center: [{ param: "width", scale: 0.24 }, 2, { param: "height", scale: zScale, add: 300 }],
        size: [{ param: "width", scale: 0.36 }, 4, { param: "height", scale: doorHeightScale }],
        material: ELECTRICAL_MATERIAL.switchgearAnsi61,
      });
    }
    return {
      id: `builtin:meter-stack-${gangs}gang-208@1`,
      definition: {
        familyName: "Meter stack",
        typeName: `${gangs}-gang ${busA}A 208Y/120V, 125A tenant breakers`,
        category: "electrical_equipment",
        description: `Multi-metering ${gangs}-gang stack with cylindrical utility meter sockets and integral tenant main breaker compartments.`,
        typeParams: [
          length("width", "Width"),
          length("height", "Height"),
          length("depth", "Depth"),
          num("bus_rating", "Bus rating", "a"),
          num("voltage", "Voltage", "v"),
          choice("phases", "Phases", ["1", "3"]),
          num("circuits", "Feeder positions", "count"),
          num("meter_sockets", "Meter sockets", "count"),
          text("mains", "Mains"),
          choice("enclosure", "Enclosure", ENCLOSURES),
        ],
        typeValues: {
          width: size[0] * IN,
          height: size[1] * IN,
          depth: size[2] * IN,
          bus_rating: busA,
          voltage: 208,
          phases: "3",
          circuits: gangs * 3,
          meter_sockets: gangs,
          mains: "MLO",
          enclosure: "NEMA 3R",
        },
        instanceParams: [text("panel_name", "Panel name"), num("aic", "Short-circuit rating", "a", 22000), text("mounting", "Mounting")],
        connectors: [power("feeder", p("height"), p("voltage"), 3, 0)],
        geometry: [
          { kind: "box", center: [0, { param: "depth", scale: 0.5, add: 6 }, { param: "height", scale: 0.5, add: 300 }], size: [p("width"), { param: "depth", add: -12 }, p("height")], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
          { kind: "box", center: [0, 8, { param: "height", scale: 0.5, add: 300 }], size: [p("width"), 8, p("height")], material: ELECTRICAL_MATERIAL.switchgearAnsi61 },
          { kind: "box", center: [0, -1.5, { param: "height", scale: 0.94, add: 300 }], size: [{ param: "width", scale: 0.55 }, 3, 28] },
          { kind: "cylinder", center: [0, half("depth"), { param: "height", add: 304 }], radius: 28, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
          { kind: "cylinder", center: [0, half("depth"), 296], radius: 28, height: 8, axis: "z", material: ELECTRICAL_MATERIAL.emtConduit },
          ...gangPrimitives,
        ],
        symbol: [...(CABINET.symbol ?? []), { kind: "text", at: [0, half("depth")], text: `MS${gangs}`, heightMm: 110 }],
        clearances: [workingSpace(208, size[0])],
        tagFields: ["panel_name"],
        source: source(version),
      },
    };
  };

  return [
    panel("builtin:panelboard-225-mcb@1", "Panelboard, surface", "225A 208Y/120V 42 circuit, main breaker", 208, "3", 42, 225, "225A MCB", [20, 60, 5.75]),
    panel("builtin:panelboard-225-480-mcb@1", "Panelboard, surface", "225A 480Y/277V 42 circuit, main breaker", 480, "3", 42, 225, "225A MCB", [20, 60, 5.75]),
    panel("builtin:panelboard-125-208-1ph@1", "Panelboard, load center", "125A 120/208V 1-phase 3-wire 30 circuit, main breaker", 208, "1", 30, 125, "125A MCB", [14.25, 30, 4]),
    SWBD_SECTIONS,
    meterStack(4, 400, [18, 64, 8]),
    meterStack(6, 600, [20, 80, 8]),
    transformer(45, [24, 30, 20]),
    transformer(112.5, [36, 42, 30]),
    GENERATOR,
    ATS,
    METER,
    TAP_BOX,
    wireTrough(208),
    wireTrough(480),
    disconnect(false, 30, null, "NEMA 3R"),
    disconnect(false, 60, null, "NEMA 1"),
    disconnect(true, 60, 40, "NEMA 1"),
    disconnect(true, 100, 80, "NEMA 3R"),
  ];
}

/**
 * Devices beyond the duplex receptacle, junction box, switch and troffer:
 * quad, GFCI, floor, ceiling and countertop receptacles, a downlight and a
 * troffer with an emergency battery, and an exit sign. Each power connector
 * carries its load class, and each takes a connection type.
 */
function deviceTypes(version: string): LibraryEntry[] {
  // Mounting height is where it is placed (the placement height); `mounting` only says where it goes.
  const FLOOR_BOX_GEOMETRY: PartTypeDefinition["geometry"] = [
    { kind: "box", center: [0, 0, -40], size: [120, 120, 80] },
    { kind: "box", center: [0, 0, 2], size: [140, 140, 4] },
  ];
  const receptacle = (
    id: string,
    familyName: string,
    typeName: string,
    load: number,
    gfci: boolean,
    mounting: string,
    symbol: SymbolPrimitive[],
    opts?: { readonly hosting?: PartTypeDefinition["hosting"]; readonly geometry?: PartTypeDefinition["geometry"] },
  ): LibraryEntry => ({
    id,
    definition: {
      familyName,
      typeName,
      category: "electrical_device",
      hosting: opts?.hosting ?? (mounting === "Floor" ? "floor" : mounting === "Ceiling" ? "ceiling" : "wall_face"),
      typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("nema", "NEMA configuration"), text("mounting", "Mounting"),
        ...(mounting === "Floor" || mounting === "Ceiling" || opts?.geometry ? [] : STARTER_WALL_BOX_PARAMS)],
      typeValues: { voltage: 120, rating: 20, nema: "5-20R", mounting },
      instanceParams: [text("circuit", "Circuit"), text("switch_leg", "Switch leg"), num("load", "Load", "va", load), yesNo("gfci", "GFCI", gfci), CONNECTION_TYPE],
      connectors: [{ ...(mounting === "Floor" ? floorBoxPower(p("voltage"), 1, p("load")) : wallBoxPower(p("voltage"), 1, p("load"))), loadClass: "receptacle" }],
      geometry: opts?.geometry ?? (mounting === "Floor" ? FLOOR_BOX_GEOMETRY : STARTER_WALL_BOX_GEOMETRY),
      symbol,
      tagFields: ["circuit"],
      source: source(version),
    },
  });

  const light = (id: string, familyName: string, typeName: string, watts: number, voltage: number, emergency: boolean, size: readonly [number, number], symbol: SymbolPrimitive[]): LibraryEntry => ({
    id,
    definition: {
      familyName,
      typeName,
      category: "lighting_fixture",
      ...(id.includes("wall-pack") ? { hosting: "wall_face" as const } : {}),
      typeParams: [length("length", "Length"), length("width", "Width"), num("watts", "Input power", "w"), num("voltage", "Voltage", "v")],
      typeValues: { length: size[0], width: size[1], watts, voltage },
      instanceParams: [
        text("circuit", "Circuit"),
        text("switch_leg", "Switch leg"),
        yesNo("emergency", "Emergency battery", emergency),
        { ...choice("emergency_mode", "Emergency mode", ["none", "unswitched", "switched"]), default: emergency ? "unswitched" : "none" },
        controlTypeParam("line_voltage"),
        text("type_mark", "Fixture type"),
        CONNECTION_TYPE,
      ],
      connectors: [{ ...power("power", 120, p("voltage"), 1, p("watts")), loadClass: "lighting", continuous: true }],
      geometry: [{ kind: "box", center: [0, 0, 60], size: [p("length"), p("width"), 120] }],
      symbol,
      tagFields: ["type_mark", "circuit"],
      source: source(version),
    },
  });

  /** Left-half semicircle polygon of radius `r` for ANSI/NEC emergency downlight shading. */
  const halfCircleLeft = (r: number, steps = 16): Array<[number, number]> =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const a = Math.PI / 2 + (Math.PI * i) / steps;
      return [Number((r * Math.cos(a)).toFixed(3)), Number((r * Math.sin(a)).toFixed(3))] as [number, number];
    });

  return [
    // Standard ANSI/IEEE single-circle quad receptacle (two vertical wall blades + two perpendicular horizontal blades)
    receptacle("builtin:quad-receptacle@1", "Receptacle, quad", "20A 125V NEMA 5-20R, quadplex", 360, false, "Wall", [
      { kind: "circle", center: [0, 2.0], radius: 1.55, fill: "mask", pen: "medium", units: "paper" },
      { kind: "line", from: [-0.55, 0], to: [-0.55, 3.45], pen: "medium", units: "paper" },
      { kind: "line", from: [0.55, 0], to: [0.55, 3.45], pen: "medium", units: "paper" },
      { kind: "line", from: [-1.45, 1.45], to: [1.45, 1.45], pen: "medium", units: "paper" },
      { kind: "line", from: [-1.45, 2.55], to: [1.45, 2.55], pen: "medium", units: "paper" },
    ]),
    receptacle("builtin:gfci-receptacle@1", "Receptacle, GFCI duplex", "20A 125V NEMA 5-20R GFCI", 180, true, "Wall", duplexSymbol("GFI")),
    receptacle("builtin:controlled-receptacle@1", "Receptacle, controlled duplex", "20A 125V NEMA 5-20R ASHRAE 90.1 half-controlled", 180, false, "Wall", [
      { kind: "circle", center: [0, 2.0], radius: 1.5, fill: "mask", pen: "medium", units: "paper" },
      { kind: "polyline", points: [[-1.5, 2.0], [1.5, 2.0], [1.3, 2.75], [0.75, 3.3], [0, 3.5], [-0.75, 3.3], [-1.3, 2.75]], closed: true, fill: "solid", pen: "thin", units: "paper" },
      { kind: "line", from: [-0.6, 0], to: [-0.6, 3.35], pen: "medium", units: "paper" },
      { kind: "line", from: [0.6, 0], to: [0.6, 3.35], pen: "medium", units: "paper" },
      { kind: "text", at: [0, 2.0], uprightOffset: [2.05, 0], text: "C", heightMm: 1.35, anchor: "start", mask: true, units: "paper" },
    ]),
    receptacle("builtin:countertop-receptacle@1", "Receptacle, countertop GFCI", "20A 125V NEMA 5-20R GFCI, above counter", 180, true, "Above counter", duplexSymbol("GFI/C")),
    receptacle("builtin:floor-receptacle@1", "Receptacle, floor box", "20A 125V NEMA 5-20R in floor box", 180, false, "Floor", [
      { kind: "rect", center: [0, 0], size: [4.4, 4.4], fill: "mask", pen: "medium", units: "paper" },
      { kind: "circle", center: [0, 0], radius: 1.4, fill: "mask", pen: "medium", units: "paper" },
      { kind: "line", from: [-0.55, -1.8], to: [-0.55, 1.3], pen: "medium", units: "paper" },
      { kind: "line", from: [0.55, -1.8], to: [0.55, 1.3], pen: "medium", units: "paper" },
    ], { hosting: "floor", geometry: FLOOR_BOX_GEOMETRY }),
    receptacle("builtin:floor-receptacle-quad@1", "Receptacle, quad floor box", "20A 125V NEMA 5-20R quad in floor box", 360, false, "Floor", [
      { kind: "rect", center: [0, 0], size: [4.6, 4.6], fill: "mask", pen: "medium", units: "paper" },
      { kind: "circle", center: [0, 0], radius: 1.5, fill: "mask", pen: "medium", units: "paper" },
      { kind: "line", from: [-0.55, -1.4], to: [-0.55, 1.4], pen: "medium", units: "paper" },
      { kind: "line", from: [0.55, -1.4], to: [0.55, 1.4], pen: "medium", units: "paper" },
      { kind: "line", from: [-1.4, -0.55], to: [1.4, -0.55], pen: "medium", units: "paper" },
      { kind: "line", from: [-1.4, 0.55], to: [1.4, 0.55], pen: "medium", units: "paper" },
    ], { hosting: "floor", geometry: FLOOR_BOX_GEOMETRY }),
    receptacle("builtin:ceiling-receptacle@1", "Receptacle, ceiling", "20A 125V NEMA 5-20R, ceiling mounted", 180, false, "Ceiling", duplexSymbol("CLG")),
    // Special-purpose NEMA & hardwired connection symbols (standard CAD graphics with uprightOffset so flipped walls keep labels readable)
    {
      id: "builtin:receptacle-nema-6-20r@1",
      definition: {
        familyName: "Receptacle, 240V NEMA 6-20R",
        typeName: "20A 208/240V 2-pole",
        category: "electrical_device",
        hosting: "wall_face",
        typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("nema", "NEMA configuration"), text("mounting", "Mounting"), ...STARTER_WALL_BOX_PARAMS],
        typeValues: { voltage: 208, rating: 20, nema: "6-20R", mounting: "Wall" },
        instanceParams: [text("circuit", "Circuit"), num("load", "Load", "va", 1500), yesNo("gfci", "GFCI", false), CONNECTION_TYPE],
        connectors: [{ ...wallBoxPower(p("voltage"), 2, p("load")), loadClass: "receptacle" }],
        geometry: STARTER_WALL_BOX_GEOMETRY,
        symbol: [
          { kind: "circle", center: [0, 2.0], radius: 1.5, fill: "mask", pen: "medium", units: "paper" },
          { kind: "line", from: [-0.75, 0], to: [-0.75, 3.45], pen: "medium", units: "paper" },
          { kind: "line", from: [0.75, 0], to: [0.75, 3.45], pen: "medium", units: "paper" },
          { kind: "line", from: [-1.5, 2.0], to: [1.5, 2.0], pen: "medium", units: "paper" },
          { kind: "text", at: [0, 2.0], uprightOffset: [2.05, 0], text: "240V", heightMm: 1.35, anchor: "start", mask: true, units: "paper" },
        ],
        tagFields: ["circuit"],
        source: source(version),
      },
    },
    {
      id: "builtin:receptacle-twist-lock@1",
      definition: {
        familyName: "Receptacle, twist-lock",
        typeName: "20A 208/240V NEMA L6-20R locking",
        category: "electrical_device",
        hosting: "wall_face",
        typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("nema", "NEMA configuration"), text("mounting", "Mounting"), ...STARTER_WALL_BOX_PARAMS],
        typeValues: { voltage: 208, rating: 20, nema: "L6-20R", mounting: "Wall" },
        instanceParams: [text("circuit", "Circuit"), num("load", "Load", "va", 1500), yesNo("gfci", "GFCI", false), CONNECTION_TYPE],
        connectors: [{ ...wallBoxPower(p("voltage"), 2, p("load")), loadClass: "receptacle" }],
        geometry: STARTER_WALL_BOX_GEOMETRY,
        symbol: [
          { kind: "circle", center: [0, 2.0], radius: 1.5, fill: "mask", pen: "medium", units: "paper" },
          { kind: "line", from: [-0.65, 0], to: [-0.65, 3.45], pen: "medium", units: "paper" },
          { kind: "line", from: [0.65, 0], to: [0.65, 3.45], pen: "medium", units: "paper" },
          { kind: "line", from: [-1.05, 3.0], to: [1.05, 1.0], pen: "thin", units: "paper" },
          { kind: "text", at: [0, 2.0], uprightOffset: [2.05, 0], text: "TL", heightMm: 1.35, anchor: "start", mask: true, units: "paper" },
        ],
        tagFields: ["circuit"],
        source: source(version),
      },
    },
    {
      id: "builtin:hardwired-connection@1",
      definition: {
        familyName: "Equipment connection, hardwired",
        typeName: "Junction box & flexible whip",
        category: "electrical_device",
        hosting: "wall_face",
        typeParams: [num("voltage", "Voltage", "v"), num("rating", "Rating", "a"), text("mounting", "Mounting"), ...STARTER_WALL_BOX_PARAMS],
        typeValues: { voltage: 208, rating: 20, mounting: "Wall" },
        instanceParams: [text("circuit", "Circuit"), num("load", "Load", "va", 1800), CONNECTION_TYPE],
        connectors: [{ ...wallBoxPower(p("voltage"), 2, p("load")), loadClass: "equipment" }],
        geometry: STARTER_WALL_BOX_GEOMETRY,
        symbol: [
          { kind: "circle", center: [0, 1.6], radius: 1.4, fill: "mask", pen: "medium", units: "paper" },
          { kind: "line", from: [0, 0], to: [0, 0.2], pen: "medium", units: "paper" },
          { kind: "text", at: [0, 1.6], text: "J", heightMm: 1.45, anchor: "middle", units: "paper" },
          // Smooth S-curved flexible conduit whip tail emerging from the J-box
          { kind: "polyline", points: [[1.4, 1.6], [1.85, 1.95], [2.25, 2.05], [2.65, 1.75], [3.0, 1.35], [3.4, 1.3], [3.8, 1.6]], closed: false, pen: "thin", units: "paper" },
        ],
        tagFields: ["circuit"],
        source: source(version),
      },
    },
    light("builtin:downlight-6-led@1", "Downlight, recessed LED", '6", 1500 lm', 15, 277, false, [7 * IN, 7 * IN], [
      { kind: "circle", center: [0, 0], radius: 1.8, fill: "mask", pen: "medium", units: "paper", detailLevels: ["coarse", "medium"] },
      { kind: "polyline", points: halfCircleLeft(1.8), closed: true, fill: "solid", pen: "thin", units: "paper", detailLevels: ["coarse", "medium"], when: { param: "emergency", truthy: true } },
      { kind: "circle", center: [0, 0], radius: 3.5 * IN, fill: "mask", pen: "medium", detailLevels: ["fine"] },
      { kind: "polyline", points: halfCircleLeft(3.5 * IN), closed: true, fill: "solid", pen: "thin", detailLevels: ["fine"], when: { param: "emergency", truthy: true } },
      { kind: "circle", center: [0, 0], radius: 2.5 * IN, pen: "thin", detailLevels: ["fine"] },
    ]),
    light("builtin:troffer-2x4-led-em@1", "Troffer, recessed LED", "2x4, 4000 lm, emergency battery", 32, 277, true, [4 * FT_MM, 2 * FT_MM], [
      { kind: "rect", center: [0, 0], size: [4 * FT_MM, 2 * FT_MM], fill: "mask", pen: "medium", minPaperMm: 4 },
      { kind: "rect", center: [-1 * FT_MM, 0], size: [2 * FT_MM, 2 * FT_MM], fill: "solid", pen: "medium" },
      { kind: "line", from: [-2 * FT_MM, 0], to: [2 * FT_MM, 0], pen: "thin", detailLevels: ["medium", "fine"] },
    ]),
    light("builtin:exit-sign-led@1", "Exit sign, LED", "Single face, battery", 2, 277, true, [12 * IN, 2 * IN], [
      { kind: "circle", center: [0, 0], radius: 1.8, fill: "mask", pen: "medium", units: "paper" },
      { kind: "polyline", points: [[0, 0], [1.8, 0], [1.56, 0.9], [0.9, 1.56], [0, 1.8]], closed: true, fill: "solid", pen: "thin", units: "paper" },
      { kind: "polyline", points: [[0, 0], [-1.8, 0], [-1.56, -0.9], [-0.9, -1.56], [0, -1.8]], closed: true, fill: "solid", pen: "thin", units: "paper" },
    ]),
    light("builtin:linear-pendant-led@1", "Linear pendant, LED", "4 ft direct/indirect, 4200 lm", 36, 277, false, [4 * FT_MM, 4 * IN], [
      { kind: "rect", center: [0, 0], size: [4 * FT_MM, 4 * IN], fill: "mask", pen: "medium", minPaperMm: 4 },
      { kind: "line", from: [-2 * FT_MM, 0], to: [2 * FT_MM, 0], pen: "thin" },
    ]),
    light("builtin:exit-combo-wall-pack@1", "Exit / emergency combo, LED", "Dual head egress combo, 450 lm, battery", 4, 277, true, [16 * IN, 4 * IN], [
      { kind: "rect", center: [0, 0], size: [4.2, 2.0], fill: "mask", pen: "medium", units: "paper" },
      { kind: "circle", center: [-2.4, 0], radius: 0.7, fill: "solid", pen: "thin", units: "paper" },
      { kind: "circle", center: [2.4, 0], radius: 0.7, fill: "solid", pen: "thin", units: "paper" },
      { kind: "text", at: [0, 0], text: "EX", heightMm: 1.2, anchor: "middle", units: "paper" },
    ]),
    light("builtin:exterior-wall-pack-led@1", "Exterior wall pack, LED", "Full-cutoff egress sconce, 1800 lm", 15, 120, true, [10 * IN, 6 * IN], [
      { kind: "rect", center: [0, 0], size: [3.2, 2.2], fill: "mask", pen: "medium", units: "paper" },
      { kind: "rect", center: [-0.8, 0], size: [1.6, 2.2], fill: "solid", pen: "thin", units: "paper", when: { param: "emergency", truthy: true } },
    ]),
  ];
}

const FT_MM = 12 * IN;
