// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Tests for composable HVAC & hydronic schematics, mechanical schematic role
 * glyphs, and cross-network equipment couplings (Track A1).
 */
import {
  asElementId,
  composePartSchematic,
  deriveRuns,
  DIAGRAM_GRAPH_POINT,
  DIAGRAM_LAYOUT_POINT,
  diagramLayoutRowProblems,
  evaluateDiagram,
  NETWORK_COUPLING_POINT,
  SCHEMATIC_ROLE_GLYPH_POINT,
  type BimElement,
  type ElementId,
  type MepSystem,
  type PartInstance,
  type PartTypeDefinition,
  type PartTypeElement,
  type RunSegment,
  type ServiceLink,
} from "@permitzip/bim-kernel";
import {
  contribute,
  definePack,
  MECHANICAL_MANIFEST,
  PackSet,
  withPackSet,
} from "@permitzip/bim-kernel/packs";
import {
  AIR_HYDRONIC_COUPLING,
  AIR_RECOVERY_COUPLING,
  HYDRONIC_PLANT_COUPLING,
  MECHANICAL_NETWORK_COUPLINGS,
  mechanicalEquipmentCouplings,
  mechanicalLogicalLinks,
} from "../src/connections/couplings";
import {
  HYDRONIC_SCHEMATIC_GRAPH_ROW,
  HYDRONIC_SCHEMATIC_KIND,
  HYDRONIC_SCHEMATIC_LAYOUT_ROW,
  hydronicSchematicGraph,
} from "../src/diagrams/hydronic-schematic";
import {
  HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW,
  HVAC_SYSTEM_SCHEMATIC_KIND,
  HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW,
  hvacSystemSchematicGraph,
} from "../src/diagrams/hvac-system-schematic";
import {
  MECHANICAL_SCHEMATIC_GLYPHS,
  mechanicalSchematicGlyph,
} from "../src/diagrams/schematic-glyphs";

const LEVEL_1 = asElementId("lvl-1");

function testPackSet(): PackSet {
  const pack = definePack(MECHANICAL_MANIFEST, [
    contribute(SCHEMATIC_ROLE_GLYPH_POINT, MECHANICAL_SCHEMATIC_GLYPHS),
    contribute(NETWORK_COUPLING_POINT, MECHANICAL_NETWORK_COUPLINGS),
    contribute(DIAGRAM_GRAPH_POINT, [HYDRONIC_SCHEMATIC_GRAPH_ROW, HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW]),
    contribute(DIAGRAM_LAYOUT_POINT, [HYDRONIC_SCHEMATIC_LAYOUT_ROW, HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW]),
  ]);
  return PackSet.create([pack]);
}

function makePartType(id: string, definition: PartTypeDefinition): PartTypeElement {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "part_type",
    definition,
  };
}

function makePart(
  id: string,
  typeId: string,
  mark: string,
  values: Readonly<Record<string, number | string | boolean>> = {},
  links?: Readonly<Record<string, { readonly elementId: ElementId; readonly port: string }>>,
): PartInstance {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "part",
    typeId: asElementId(typeId),
    levelId: LEVEL_1,
    position: { x: 0, y: 0 },
    offsetMm: 0,
    rotationDeg: 0,
    mark,
    values,
    ...(links ? { links } : {}),
  };
}

function makeSystem(id: string, name: string, domain: "duct" | "pipe", systemKind: MepSystem["systemKind"]): MepSystem {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "mep_system",
    name,
    domain,
    systemKind,
  };
}

function makePipeSegment(
  id: string,
  systemId: string,
  nominalMm: number,
  startLink: { readonly elementId: ElementId; readonly port: string },
  endLink: { readonly elementId: ElementId; readonly port: string },
  flow = 0,
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain: "pipe",
    systemId: asElementId(systemId),
    levelId: LEVEL_1,
    start: { x: 0, y: 0, z: 3000 },
    end: { x: 4000, y: 0, z: 3000 },
    size: { shape: "pipe", nominalMm, material: "steel" },
    links: { start: startLink, end: endLink },
    branches: [],
    flow,
  };
}

function makeDuctSegment(
  id: string,
  systemId: string,
  width: number,
  height: number,
  startLink: { readonly elementId: ElementId; readonly port: string },
  endLink: { readonly elementId: ElementId; readonly port: string },
  flow = 0,
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain: "duct",
    systemId: asElementId(systemId),
    levelId: LEVEL_1,
    start: { x: 0, y: 0, z: 3200 },
    end: { x: 5000, y: 0, z: 3200 },
    size: { shape: "rect", width, height },
    links: { start: startLink, end: endLink },
    branches: [],
    flow,
  };
}

function makeMechLink(
  id: string,
  sourceId: string,
  sourcePort: string,
  targetId: string,
  targetPort: string,
  description: string,
  mechDesign: Readonly<Record<string, unknown>>,
): ServiceLink {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "service_link",
    trade: "mechanical",
    adapter: "mechanical",
    role: "feeder",
    source: { elementId: asElementId(sourceId), port: sourcePort, positions: [] },
    members: [{ elementId: asElementId(targetId), connector: targetPort }],
    description,
    design: { mechanical: mechDesign },
  };
}

/** Custom modular multi-stream DOAS/AHU with 9 ordered internal sections and sectionLinks. */
function modularAhuDef(): PartTypeDefinition {
  return {
    familyName: "Modular Air Handling Unit",
    typeName: "Custom DOAS / VAV AHU",
    category: "mechanical_equipment",
    typeParams: [
      { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
      { name: "outdoor_cfm", label: "Outdoor airflow", kind: "number", unit: "cfm" },
      { name: "cooling_tons", label: "Cooling capacity", kind: "number", unit: "tons" },
      { name: "heating_btuh", label: "Heating capacity", kind: "number", unit: "btuh" },
      { name: "static_pressure", label: "External static pressure", kind: "number", unit: "in_wc" },
    ],
    typeValues: {
      supply_cfm: 6000,
      outdoor_cfm: 1800,
      cooling_tons: 20,
      heating_btuh: 240_000,
      static_pressure: 1.5,
    },
    instanceParams: [
      { name: "cooling_tons", label: "Cooling capacity", kind: "number", unit: "tons" },
      { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
    ],
    connectors: [
      { id: "oa_in", label: "OA", domain: "duct", systemKind: "outside_air", position: [-1500, 0, 500], direction: [-1, 0, 0], shape: "rect", width: 600, height: 400, flowDirection: "in" },
      { id: "ra_in", label: "RA", domain: "duct", systemKind: "return_air", position: [-1500, 0, 200], direction: [-1, 0, 0], shape: "rect", width: 600, height: 400, flowDirection: "in" },
      { id: "sa_out", label: "SA", domain: "duct", systemKind: "supply_air", position: [1500, 0, 500], direction: [1, 0, 0], shape: "rect", width: 700, height: 500, flowDirection: "out" },
      { id: "ea_out", label: "EA", domain: "duct", systemKind: "exhaust_air", position: [-1500, 0, 900], direction: [-1, 0, 0], shape: "rect", width: 500, height: 400, flowDirection: "out" },
      { id: "chw_in", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", position: [0, 700, 300], direction: [0, 1, 0], shape: "round", diameter: 76.2, flowDirection: "in" },
      { id: "chw_out", label: "CWR", domain: "pipe", systemKind: "chilled_water_return", position: [200, 700, 300], direction: [0, 1, 0], shape: "round", diameter: 76.2, flowDirection: "out" },
      { id: "hw_in", label: "HWS", domain: "pipe", systemKind: "heating_water_supply", position: [400, 700, 300], direction: [0, 1, 0], shape: "round", diameter: 50.8, flowDirection: "in" },
      { id: "hw_out", label: "HWR", domain: "pipe", systemKind: "heating_water_return", position: [600, 700, 300], direction: [0, 1, 0], shape: "round", diameter: 50.8, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 750], size: [3000, 1400, 1500] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [3000, 1400] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [
      { id: "intake", name: "OA Intake", role: "intake", order: 0, connectorIds: ["oa_in"] },
      { id: "erv", name: "Enthalpy Wheel", role: "heat_recovery", order: 1, params: { recovery_type: "wheel" } },
      { id: "mix", name: "Mixing Box", role: "mixing_box", order: 2, connectorIds: ["ra_in"] },
      { id: "flt", name: "MERV-13 Filter", role: "filter", order: 3, params: { merv: 13 } },
      { id: "cc", name: "CHW Cooling Coil", role: "cooling_coil", order: 4, connectorIds: ["chw_in", "chw_out"] },
      { id: "hc", name: "HW Heating Coil", role: "heating_coil", order: 5, connectorIds: ["hw_in", "hw_out"] },
      { id: "sf", name: "Supply Fan", role: "fan", order: 6, connectorIds: ["sa_out"] },
      { id: "pe", name: "Powered Exhaust", role: "powered_exhaust", order: 7, connectorIds: ["ea_out"] },
      { id: "rel", name: "Relief Damper", role: "relief", order: 8 },
    ],
    sectionLinks: [
      { id: "l1", from: { kind: "connector", connectorId: "oa_in" }, to: { kind: "section", sectionId: "intake" }, kind: "flow" },
      { id: "l2", from: { kind: "section", sectionId: "intake" }, to: { kind: "section", sectionId: "erv" }, kind: "flow" },
      { id: "l3", from: { kind: "section", sectionId: "erv" }, to: { kind: "section", sectionId: "mix" }, kind: "flow" },
      { id: "l4", from: { kind: "connector", connectorId: "ra_in" }, to: { kind: "section", sectionId: "mix" }, kind: "return" },
      { id: "l5", from: { kind: "section", sectionId: "mix" }, to: { kind: "section", sectionId: "flt" }, kind: "flow" },
      { id: "l6", from: { kind: "section", sectionId: "flt" }, to: { kind: "section", sectionId: "cc" }, kind: "flow" },
      { id: "l7", from: { kind: "section", sectionId: "cc" }, to: { kind: "section", sectionId: "hc" }, kind: "flow" },
      { id: "l8", from: { kind: "section", sectionId: "hc" }, to: { kind: "section", sectionId: "sf" }, kind: "flow" },
      { id: "l9", from: { kind: "section", sectionId: "sf" }, to: { kind: "connector", connectorId: "sa_out" }, kind: "flow" },
      { id: "l10", from: { kind: "section", sectionId: "mix" }, to: { kind: "section", sectionId: "pe" }, kind: "return" },
      { id: "l11", from: { kind: "section", sectionId: "pe" }, to: { kind: "connector", connectorId: "ea_out" }, kind: "return" },
      { id: "l12", from: { kind: "section", sectionId: "erv" }, to: { kind: "section", sectionId: "pe" }, kind: "thermal_coupling" },
    ],
  };
}

function chillerDef(): PartTypeDefinition {
  return {
    familyName: "Water-Cooled Chiller",
    typeName: "100 Ton Centrifugal",
    category: "mechanical_equipment",
    typeParams: [
      { name: "cooling_tons", label: "Nominal cooling", kind: "number", unit: "tons" },
      { name: "gpm", label: "Design flow", kind: "number", unit: "gpm" },
    ],
    typeValues: { cooling_tons: 100, gpm: 240 },
    instanceParams: [{ name: "cooling_tons", label: "Nominal cooling", kind: "number", unit: "tons" }],
    connectors: [
      { id: "chw_out", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", position: [1000, 0, 500], direction: [1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "out" },
      { id: "chw_in", label: "CWR", domain: "pipe", systemKind: "chilled_water_return", position: [-1000, 0, 500], direction: [-1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "in" },
      { id: "cw_in", label: "CWS-COND", domain: "pipe", systemKind: "hydronic_supply", position: [-1000, 400, 500], direction: [-1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "in" },
      { id: "cw_out", label: "CWR-COND", domain: "pipe", systemKind: "hydronic_return", position: [1000, 400, 500], direction: [1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 700], size: [2000, 1000, 1400] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [2000, 1000] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [
      { id: "evap", name: "Evaporator", role: "evaporator", order: 0 },
      { id: "comp", name: "Compressor", role: "compressor", order: 1 },
      { id: "cond", name: "Condenser", role: "condenser", order: 2 },
    ],
    sectionLinks: [
      { id: "th1", from: { kind: "section", sectionId: "evap" }, to: { kind: "section", sectionId: "cond" }, kind: "thermal_coupling" },
    ],
  };
}

function boilerDef(): PartTypeDefinition {
  return {
    familyName: "Condensing Boiler",
    typeName: "1000 MBH",
    category: "mechanical_equipment",
    typeParams: [{ name: "heating_btuh", label: "Heating capacity", kind: "number", unit: "btuh" }],
    typeValues: { heating_btuh: 1_000_000 },
    instanceParams: [],
    connectors: [
      { id: "hw_out", label: "HWS", domain: "pipe", systemKind: "heating_water_supply", position: [500, 0, 600], direction: [1, 0, 0], shape: "round", diameter: 76.2, flowDirection: "out" },
      { id: "hw_in", label: "HWR", domain: "pipe", systemKind: "heating_water_return", position: [-500, 0, 600], direction: [-1, 0, 0], shape: "round", diameter: 76.2, flowDirection: "in" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 600], size: [1000, 800, 1200] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1000, 800] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [{ id: "blr", name: "Heat Exchanger", role: "boiler", order: 0 }],
  };
}

function pumpDef(): PartTypeDefinition {
  return {
    familyName: "End-Suction Hydronic Pump",
    typeName: "240 GPM @ 60 ft",
    category: "pipe_accessory",
    typeParams: [
      { name: "gpm", label: "Flow", kind: "number", unit: "gpm" },
      { name: "head_ft", label: "Pump head", kind: "number", unit: "ft" },
      { name: "motor_hp", label: "Motor", kind: "number", unit: "hp" },
    ],
    typeValues: { gpm: 240, head_ft: 60, motor_hp: 7.5 },
    instanceParams: [],
    connectors: [
      { id: "suction", label: "IN", domain: "pipe", systemKind: "chilled_water_supply", position: [-300, 0, 300], direction: [-1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "in" },
      { id: "discharge", label: "OUT", domain: "pipe", systemKind: "chilled_water_supply", position: [300, 0, 300], direction: [1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 400, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [{ id: "p", name: "Impeller", role: "pump", order: 0 }],
    sectionLinks: [
      { id: "p-in", from: { kind: "connector", connectorId: "suction" }, to: { kind: "section", sectionId: "p" }, kind: "flow" },
      { id: "p-out", from: { kind: "section", sectionId: "p" }, to: { kind: "connector", connectorId: "discharge" }, kind: "flow" },
    ],
  };
}

function bufferTankDef(): PartTypeDefinition {
  return {
    familyName: "Hydronic Buffer Tank",
    typeName: "300 Gallon",
    category: "mechanical_equipment",
    typeParams: [{ name: "gpm", label: "Design flow", kind: "number", unit: "gpm" }],
    typeValues: { gpm: 240 },
    instanceParams: [],
    connectors: [
      { id: "inlet", label: "IN", domain: "pipe", systemKind: "chilled_water_supply", position: [-350, 0, 600], direction: [-1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "in" },
      { id: "outlet", label: "OUT", domain: "pipe", systemKind: "chilled_water_supply", position: [350, 0, 600], direction: [1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "out" },
    ],
    geometry: [{ kind: "cylinder", center: [0, 0, 900], radius: 350, height: 1800, axis: "z" }],
    symbol: [{ kind: "circle", center: [0, 0], radius: 350 }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [{ id: "tnk", name: "Buffer Vessel", role: "buffer_tank", order: 0 }],
    sectionLinks: [
      { id: "t-in", from: { kind: "connector", connectorId: "inlet" }, to: { kind: "section", sectionId: "tnk" }, kind: "flow" },
      { id: "t-out", from: { kind: "section", sectionId: "tnk" }, to: { kind: "connector", connectorId: "outlet" }, kind: "flow" },
    ],
  };
}

function coolingTowerDef(): PartTypeDefinition {
  return {
    familyName: "Induced-Draft Cooling Tower",
    typeName: "120 Ton",
    category: "mechanical_equipment",
    typeParams: [{ name: "gpm", label: "Condenser flow", kind: "number", unit: "gpm" }],
    typeValues: { gpm: 300 },
    instanceParams: [],
    connectors: [
      { id: "cw_out", label: "CWS", domain: "pipe", systemKind: "hydronic_supply", position: [800, 0, 300], direction: [1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "out" },
      { id: "cw_in", label: "CWR", domain: "pipe", systemKind: "hydronic_return", position: [-800, 0, 1200], direction: [-1, 0, 0], shape: "round", diameter: 101.6, flowDirection: "in" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 1000], size: [1600, 1600, 2000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1600, 1600] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [{ id: "ct", name: "Tower Cell", role: "cooling_tower", order: 0 }],
  };
}

function ddcControllerDef(): PartTypeDefinition {
  return {
    familyName: "Plant DDC Controller",
    typeName: "BAS Panel",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [
      { id: "ao_1", label: "AO1", domain: "electrical", systemKind: "data", position: [0, 0, 0], direction: [0, -1, 0], shape: "none" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [400, 200, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 200] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [{ id: "ddc", name: "DDC Panel", role: "controls", order: 0, params: { control_kind: "DDC" } }],
  };
}

function vavReheatDef(): PartTypeDefinition {
  return {
    familyName: "VAV Terminal Unit",
    typeName: "10 in. w/ Electric Reheat",
    category: "mechanical_equipment",
    typeParams: [{ name: "heater_kw", label: "Reheat", kind: "number", unit: "kw" }],
    typeValues: { heater_kw: 4.5 },
    instanceParams: [{ name: "max_cfm", label: "Max CFM", kind: "number", unit: "cfm" }],
    connectors: [
      { id: "inlet", label: "IN", domain: "duct", systemKind: "supply_air", position: [-400, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 254, flowDirection: "in" },
      { id: "outlet", label: "OUT", domain: "duct", systemKind: "supply_air", position: [400, 0, 0], direction: [1, 0, 0], shape: "rect", width: 350, height: 250, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [800, 450, 300] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [800, 450] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections: [
      { id: "dmp", name: "Air Valve", role: "damper", order: 0 },
      { id: "rh", name: "Electric Reheat", role: "reheat", order: 1, params: { heater_kw: 4.5 } },
    ],
  };
}

function diffuserDef(): PartTypeDefinition {
  return {
    familyName: "Ceiling Diffuser",
    typeName: "24x24 Supply",
    category: "air_terminal",
    typeParams: [],
    typeValues: {},
    instanceParams: [{ name: "airflow", label: "Airflow", kind: "number", unit: "cfm" }],
    connectors: [
      { id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", position: [0, 0, 150], direction: [0, 0, 1], shape: "round", diameter: 203.2, flow: { param: "airflow" }, flowDirection: "in" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 25], size: [600, 600, 50] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
  };
}

describe("Track A1: Composable HVAC & hydronic schematics, glyphs, and couplings", () => {
  it("registers unique mechanical schematic glyphs for all required HVAC/hydronic roles and renders live cutaway cabinets", () => {
    const requiredRoles = [
      "intake",
      "return",
      "exhaust",
      "powered_exhaust",
      "supply",
      "relief",
      "mixing_box",
      "damper",
      "filter",
      "preheat",
      "cooling_coil",
      "heating_coil",
      "reheat",
      "fan",
      "heat_recovery",
      "humidifier",
      "attenuator",
      "chiller",
      "boiler",
      "pump",
      "cooling_tower",
      "heat_exchanger",
      "buffer_tank",
      "storage_tank",
      "expansion_tank",
      "air_separator",
      "valve",
      "compressor",
      "condenser",
      "evaporator",
      "controls",
      "sensor",
    ];
    const ids = MECHANICAL_SCHEMATIC_GLYPHS.map((g) => g.role);
    expect(new Set(ids).size).toBe(ids.length);

    for (const role of requiredRoles) {
      const glyph = mechanicalSchematicGlyph(role);
      expect(glyph).not.toBeNull();
      expect(glyph!.defaultWidthMm).toBeGreaterThan(0);
      expect(glyph!.defaultHeightMm).toBeGreaterThan(0);
      const rendered = glyph!.render(
        { id: `sec-${role}`, name: role, role },
        { center: { x: 0, y: 0 }, widthMm: glyph!.defaultWidthMm, heightMm: glyph!.defaultHeightMm },
        { nodeId: "node-1", values: { merv: 13, ways: 3, recovery_type: "wheel", medium: "dx", heater_kw: 5 } },
      );
      expect(rendered.length).toBeGreaterThan(0);
    }

    const packSet = testPackSet();
    withPackSet(packSet, () => {
      const ahu = modularAhuDef();
      const cutaway = composePartSchematic(ahu, {
        center: { x: 50, y: 20 },
        nodeId: "ahu-1",
        title: "AHU-1",
        values: ahu.typeValues,
        showInternalSections: true,
      });
      expect(cutaway.sectionBoxes.map((s) => s.role)).toEqual([
        "intake",
        "heat_recovery",
        "mixing_box",
        "filter",
        "cooling_coil",
        "heating_coil",
        "fan",
        "powered_exhaust",
        "relief",
      ]);
      expect(cutaway.ports.has("oa_in")).toBe(true);
      expect(cutaway.ports.has("sa_out")).toBe(true);
      expect(cutaway.ports.has("chw_in")).toBe(true);
      // MERV-13 parameter renders into the filter glyph label
      expect(
        cutaway.items.some((it) => it.shape === "text" && it.lines.some((l) => l.text === "M13")),
      ).toBe(true);

      // Compact mode omits internal section boxes
      const compact = composePartSchematic(ahu, {
        center: { x: 50, y: 20 },
        nodeId: "ahu-1",
        title: "AHU-1",
        values: ahu.typeValues,
        showInternalSections: false,
      });
      expect(compact.sectionBoxes).toHaveLength(0);
      expect(compact.items.length).toBeLessThan(cutaway.items.length);

      // Custom unknown role falls back cleanly without throwing
      const customPart: PartTypeDefinition = {
        ...boilerDef(),
        sections: [{ id: "u1", name: "Desiccant Rotor", role: "custom.desiccant_rotor", order: 0 }],
      };
      const fallback = composePartSchematic(customPart, { center: { x: 0, y: 0 }, nodeId: "x1", title: "DES-1" });
      expect(fallback.sectionBoxes).toHaveLength(1);
      expect(fallback.items.some((it) => it.shape === "text" && it.lines.some((l) => l.text.includes("Desiccant")))).toBe(true);
    });
  });

  it("propagates derived CHW GPM and condenser GPM through AIR_HYDRONIC_COUPLING and HYDRONIC_PLANT_COUPLING in deriveRuns", () => {
    const elements: Record<string, BimElement> = {};
    const add = (el: BimElement) => {
      elements[el.id] = el;
    };

    add(makePartType("pt-ahu", modularAhuDef()));
    add(makePartType("pt-chiller", chillerDef()));
    add(makePartType("pt-ct", coolingTowerDef()));
    add(makeSystem("sys-cws", "Chilled Water Supply", "pipe", "chilled_water_supply"));
    add(makeSystem("sys-cw", "Condenser Water Supply", "pipe", "hydronic_supply"));

    const ahu = makePart("ahu-1", "pt-ahu", "AHU-1", { cooling_tons: 25 }, {
      chw_in: { elementId: asElementId("seg-cws-1"), port: "end" },
    });
    const chiller = makePart("ch-1", "pt-chiller", "CH-1", {}, {
      chw_out: { elementId: asElementId("seg-cws-1"), port: "start" },
      cw_in: { elementId: asElementId("seg-cw-1"), port: "end" },
    });
    const tower = makePart("ct-1", "pt-ct", "CT-1", {}, {
      cw_out: { elementId: asElementId("seg-cw-1"), port: "start" },
    });
    const cwsSeg = makePipeSegment(
      "seg-cws-1",
      "sys-cws",
      76.2,
      { elementId: chiller.id, port: "chw_out" },
      { elementId: ahu.id, port: "chw_in" },
    );
    const cwSeg = makePipeSegment(
      "seg-cw-1",
      "sys-cw",
      101.6,
      { elementId: tower.id, port: "cw_out" },
      { elementId: chiller.id, port: "cw_in" },
    );

    add(ahu);
    add(chiller);
    add(tower);
    add(cwsSeg);
    add(cwSeg);

    expect(AIR_HYDRONIC_COUPLING.couples(elements, ahu)).toBe(true);
    expect(AIR_HYDRONIC_COUPLING.isOutlet(elements, ahu, "sa_out")).toBe(true);
    expect(AIR_HYDRONIC_COUPLING.isOutlet(elements, ahu, "chw_in")).toBe(false);
    expect(HYDRONIC_PLANT_COUPLING.couples(elements, chiller)).toBe(true);
    expect(HYDRONIC_PLANT_COUPLING.isOutlet(elements, chiller, "chw_out")).toBe(true);
    expect(AIR_RECOVERY_COUPLING.couples(elements, ahu)).toBe(true);

    const summary = mechanicalEquipmentCouplings(elements);
    expect(summary.find((s) => s.partId === ahu.id)?.couplingIds).toContain("mechanical.air_hydronic_coil");
    expect(summary.find((s) => s.partId === chiller.id)?.couplingIds).toContain("mechanical.hydronic_plant");

    // 25 tons @ 10°F ΔT => 25 * 12,000 / (500 * 10) = 60 GPM
    const packSet = testPackSet();
    withPackSet(packSet, () => {
      deriveRuns(elements, [cwsSeg.id]);
    });
    expect((elements["seg-cws-1"] as RunSegment).flow).toBe(60);
    // Condenser water pipe feeding CH-1 carries the coupled chilled-water load across CH-1
    expect((elements["seg-cw-1"] as RunSegment).flow).toBe(60);
  });

  it("evaluates live closed-loop hydronic_schematic with routed supply/return pipes, cutaway equipment, controls, and scope filters", () => {
    expect(diagramLayoutRowProblems([HYDRONIC_SCHEMATIC_LAYOUT_ROW, HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW])).toEqual([]);

    const elements: Record<string, BimElement> = {};
    const add = (el: BimElement) => {
      elements[el.id] = el;
    };

    add(makePartType("pt-ch", chillerDef()));
    add(makePartType("pt-pump", pumpDef()));
    add(makePartType("pt-tank", bufferTankDef()));
    add(makePartType("pt-ahu", modularAhuDef()));
    add(makePartType("pt-blr", boilerDef()));
    add(makePartType("pt-ddc", ddcControllerDef()));

    add(makeSystem("sys-cws", "Chilled Water Supply", "pipe", "chilled_water_supply"));
    add(makeSystem("sys-cwr", "Chilled Water Return", "pipe", "chilled_water_return"));

    const ch = makePart("ch-1", "pt-ch", "CH-1", { cooling_tons: 100 }, {
      chw_out: { elementId: asElementId("seg-cws-a"), port: "start" },
      chw_in: { elementId: asElementId("seg-cwr-1"), port: "end" },
    });
    const pump = makePart("p-1", "pt-pump", "CHWP-1", {}, {
      suction: { elementId: asElementId("seg-cws-a"), port: "end" },
      discharge: { elementId: asElementId("seg-cws-b"), port: "start" },
    });
    const tank = makePart("tnk-1", "pt-tank", "BT-1");
    const ahu = makePart("ahu-1", "pt-ahu", "AHU-1", { cooling_tons: 30 }, {
      chw_in: { elementId: asElementId("seg-cws-b"), port: "end" },
      chw_out: { elementId: asElementId("seg-cwr-1"), port: "start" },
    });
    const blr = makePart("blr-1", "pt-blr", "B-1");
    const ddc = makePart("ddc-1", "pt-ddc", "BAS-1");

    const segCwsA = makePipeSegment("seg-cws-a", "sys-cws", 101.6, { elementId: ch.id, port: "chw_out" }, { elementId: pump.id, port: "suction" }, 72);
    const segCwsB = makePipeSegment("seg-cws-b", "sys-cws", 76.2, { elementId: pump.id, port: "discharge" }, { elementId: ahu.id, port: "chw_in" }, 72);
    const segCwr = makePipeSegment("seg-cwr-1", "sys-cwr", 76.2, { elementId: ahu.id, port: "chw_out" }, { elementId: ch.id, port: "chw_in" }, 72);

    const bypassLink = makeMechLink("lnk-byp", "p-1", "discharge", "tnk-1", "inlet", "CHW Bypass", {
      kind: "bypass",
      service: "chilled_water_supply",
      pipeSize: '2"',
      gpm: 20,
    });
    const ctrlLink = makeMechLink("lnk-ctl", "ddc-1", "ao_1", "p-1", "discharge", "DP Sensor -> VFD", {
      kind: "control",
      label: "VFD SPEED",
    });

    for (const el of [ch, pump, tank, ahu, blr, ddc, segCwsA, segCwsB, segCwr, bypassLink, ctrlLink]) add(el);

    expect(mechanicalLogicalLinks(elements)).toHaveLength(2);

    const packSet = testPackSet();
    withPackSet(packSet, () => {
      const graph = hydronicSchematicGraph(elements, { showControls: true });
      expect(graph.roots.map((r) => r.name)).toEqual(expect.arrayContaining(["CH-1", "CHWP-1", "BT-1", "AHU-1", "B-1", "BAS-1"]));
      expect(graph.edges?.some((e) => e.kind === "flow" && e.service === "chilled_water_supply")).toBe(true);
      expect(graph.edges?.some((e) => e.kind === "return" && e.service === "chilled_water_return" && e.dashed)).toBe(true);
      expect(graph.edges?.some((e) => e.kind === "bypass")).toBe(true);
      expect(graph.edges?.some((e) => e.kind === "control")).toBe(true);

      const evalFull = evaluateDiagram(elements, {
        id: asElementId("view-hydro"),
        props: { diagram: { kind: HYDRONIC_SCHEMATIC_KIND, hints: { showInternalSections: true, showControls: true } } },
      }, "imperial");
      expect(evalFull).not.toBeNull();
      expect(evalFull!.items.length).toBeGreaterThan(20);
      expect(evalFull!.boxes.some((b) => b.elementId === ch.id)).toBe(true);
      // Routed pipe runs register clickable pipe hit boxes pointing to real run_segments
      expect(evalFull!.boxes.some((b) => b.pipe?.elementIds.includes(segCwsB.id))).toBe(true);
      expect(evalFull!.boxes.some((b) => b.pipe?.elementIds.includes(segCwr.id))).toBe(true);

      // Compact mode reduces drawn geometry vs cutaway mode
      const evalCompact = evaluateDiagram(elements, {
        id: asElementId("view-hydro-compact"),
        props: { diagram: { kind: HYDRONIC_SCHEMATIC_KIND, hints: { showInternalSections: false, showControls: false } } },
      }, "imperial");
      expect(evalCompact).not.toBeNull();
      expect(evalCompact!.items.length).toBeLessThan(evalFull!.items.length);
      expect(evalCompact!.equipment).not.toContain(ddc.id);

      // Scope filter narrows to chilled water only (excluding heating-only boiler B-1)
      const chwGraph = hydronicSchematicGraph(elements, { systemScope: "chilled_water" });
      expect(chwGraph.roots.map((r) => r.name)).not.toContain("B-1");
      expect(chwGraph.roots.map((r) => r.name)).toContain("CH-1");

      // Determinism: evaluating the exact same model & hints returns identical items
      const evalAgain = evaluateDiagram(
        { ...elements },
        {
          id: asElementId("view-hydro"),
          props: { diagram: { kind: HYDRONIC_SCHEMATIC_KIND, hints: { showInternalSections: true, showControls: true } } },
        }, "imperial"
      );
      expect(evalAgain!.items).toEqual(evalFull!.items);
    });
  });

  it("evaluates live integrated hvac_system_schematic with cutaway AHU, VAV, diffusers, coupled plant, controls, and live updates", () => {
    const elements: Record<string, BimElement> = {};
    const add = (el: BimElement) => {
      elements[el.id] = el;
    };

    add(makePartType("pt-ahu", modularAhuDef()));
    add(makePartType("pt-vav", vavReheatDef()));
    add(makePartType("pt-sd", diffuserDef()));
    add(makePartType("pt-ch", chillerDef()));
    add(makePartType("pt-ddc", ddcControllerDef()));

    add(makeSystem("sys-sa", "Supply Air 1", "duct", "supply_air"));
    add(makeSystem("sys-cws", "Chilled Water Supply", "pipe", "chilled_water_supply"));

    const ahu = makePart("ahu-1", "pt-ahu", "AHU-1", { supply_cfm: 4000, cooling_tons: 15 }, {
      sa_out: { elementId: asElementId("duct-main"), port: "start" },
      chw_in: { elementId: asElementId("pipe-cws"), port: "end" },
    });
    const vav = makePart("vav-1", "pt-vav", "VAV-101", { max_cfm: 1200 }, {
      inlet: { elementId: asElementId("duct-main"), port: "end" },
      outlet: { elementId: asElementId("duct-branch"), port: "start" },
    });
    const sd = makePart("sd-1", "pt-sd", "SD-1", { airflow: 600 }, {
      neck: { elementId: asElementId("duct-branch"), port: "end" },
    });
    const ch = makePart("ch-1", "pt-ch", "CH-1", { cooling_tons: 80 }, {
      chw_out: { elementId: asElementId("pipe-cws"), port: "start" },
    });
    const ddc = makePart("ddc-1", "pt-ddc", "DDC-1");

    const ductMain = makeDuctSegment("duct-main", "sys-sa", 500, 300, { elementId: ahu.id, port: "sa_out" }, { elementId: vav.id, port: "inlet" }, 1200);
    const ductBranch = makeDuctSegment("duct-branch", "sys-sa", 300, 200, { elementId: vav.id, port: "outlet" }, { elementId: sd.id, port: "neck" }, 600);
    const pipeCws = makePipeSegment("pipe-cws", "sys-cws", 76.2, { elementId: ch.id, port: "chw_out" }, { elementId: ahu.id, port: "chw_in" }, 36);
    const ctrl = makeMechLink("lnk-sat", "ddc-1", "ao_1", "ahu-1", "sa_out", "SAT Reset", { kind: "control", label: "SAT 55F" });

    for (const el of [ahu, vav, sd, ch, ddc, ductMain, ductBranch, pipeCws, ctrl]) add(el);

    const packSet = testPackSet();
    withPackSet(packSet, () => {
      const graph = hvacSystemSchematicGraph(elements, { showInternalSections: true, showControls: true });
      const ahuNode = graph.roots.find((r) => r.elementId === ahu.id);
      expect(ahuNode?.sections?.map((s) => s.role)).toEqual([
        "intake",
        "heat_recovery",
        "mixing_box",
        "filter",
        "cooling_coil",
        "heating_coil",
        "fan",
        "powered_exhaust",
        "relief",
      ]);
      expect(graph.roots.map((r) => r.name)).toEqual(expect.arrayContaining(["AHU-1", "VAV-101", "SD-1", "CH-1", "DDC-1"]));
      expect(graph.edges?.some((e) => e.service === "supply_air")).toBe(true);
      expect(graph.edges?.some((e) => e.service === "chilled_water_supply")).toBe(true);
      expect(graph.edges?.some((e) => e.kind === "control")).toBe(true);

      const evaluated = evaluateDiagram(elements, {
        id: asElementId("view-hvac"),
        props: { diagram: { kind: HVAC_SYSTEM_SCHEMATIC_KIND, hints: { title: "HVAC System Schematic" } } },
      }, "imperial");
      expect(evaluated).not.toBeNull();
      expect(evaluated!.boxes.some((b) => b.elementId === ahu.id)).toBe(true);
      expect(evaluated!.boxes.some((b) => b.pipe?.elementIds.includes(ductMain.id))).toBe(true);
      expect(evaluated!.boxes.some((b) => b.pipe?.elementIds.includes(pipeCws.id))).toBe(true);

      // Air-only scope excludes central plant chiller
      const airOnly = hvacSystemSchematicGraph(elements, { systemScope: "air" });
      expect(airOnly.roots.map((r) => r.name)).toContain("AHU-1");
      expect(airOnly.roots.map((r) => r.name)).not.toContain("CH-1");

      // Equipment focus scope isolates AHU-1 and its directly coupled equipment
      const focusAhu = hvacSystemSchematicGraph(elements, { systemScope: "AHU-1" });
      expect(focusAhu.roots.map((r) => r.name)).toEqual(expect.arrayContaining(["AHU-1", "VAV-101", "CH-1", "DDC-1"]));

      // Live model update immediately reflects updated AHU capacity in evaluated diagram text
      const updatedElements: Record<string, BimElement> = {
        ...elements,
        [ahu.id]: { ...ahu, values: { ...ahu.values, supply_cfm: 8500 } },
      };
      const updatedGraph = hvacSystemSchematicGraph(updatedElements);
      const updatedAhu = updatedGraph.roots.find((r) => r.elementId === ahu.id);
      expect(updatedAhu?.lines.some((l) => l.text.includes("8,500 CFM"))).toBe(true);
    });
  });

  it.each([
    { kind: HVAC_SYSTEM_SCHEMATIC_KIND, graph: hvacSystemSchematicGraph },
    { kind: HYDRONIC_SCHEMATIC_KIND, graph: hydronicSchematicGraph },
  ])("$kind follows visible sensor and control links in either order, including cycles", ({ kind, graph }) => {
    const elements: Record<string, BimElement> = {};
    for (const el of [
      makePartType("pt-ahu", modularAhuDef()),
      makePartType("pt-ddc", ddcControllerDef()),
      makePartType("pt-sensor", { ...ddcControllerDef(), sections: [{ id: "sensor", role: "sensor", name: "Sensor", order: 0 }] }),
      makePart("ahu", "pt-ahu", "AHU-1"),
      makePart("ddc", "pt-ddc", "DDC-1"),
      makePart("sat", "pt-sensor", "SAT-1"),
      makePart("remote", "pt-ddc", "DDC-2"),
      makePart("other", "pt-sensor", "SAT-2"),
      makeMechLink("m-control", "ddc", "ao_1", "ahu", "sa_out", "Fan command", { kind: "control" }),
      makeMechLink("island", "remote", "ao_1", "other", "ao_1", "Remote sensor", { kind: "signal", service: "hydronic_supply" }),
    ]) elements[el.id] = el;

    withPackSet(testPackSet(), () => {
      for (const id of ["a-sensor", "z-sensor"]) {
        const signal = makeMechLink(id, "sat", "ao_1", "ddc", "ao_1", "Supply air temperature", { kind: "signal" });
        const linked = { ...elements, [id]: signal };
        const full = graph(linked);
        expect(full.roots.map((r) => r.name).sort()).toEqual(["AHU-1", "DDC-1", "SAT-1"]);
        expect(full.edges?.map((e) => e.selects).sort()).toEqual([id, "m-control"].sort());
        const drawing = evaluateDiagram(linked, { id: asElementId("controls-view"), props: { diagram: { kind } } }, "imperial");
        expect(drawing?.equipment).toContain("sat");
        for (const hints of [{ hidden: ["m-control"] }, { hidden: ["ddc"] }, { showControls: false }]) {
          const isolated = graph(linked, hints);
          expect(isolated.roots.map((r) => r.name)).toEqual(["AHU-1"]);
          expect(isolated.edges ?? []).toHaveLength(0);
        }
        const feedback = makeMechLink("feedback", "ddc", "ao_1", "sat", "ao_1", "Setpoint", { kind: "control" });
        const loop = graph({ ...linked, feedback });
        expect(loop.edges?.map((e) => e.selects).sort()).toEqual([id, "m-control", "feedback"].sort());
      }
    });
  });

  it("a signal or hidden flow link cannot suppress a disconnected run warning", () => {
    const elements: Record<string, BimElement> = {};
    const service = "chilled_water_supply";
    const end = { elementId: asElementId("unused"), port: "out" };
    const orphan = { ...makePipeSegment("unconnected", "chw", 100, end, end), links: {} };
    for (const el of [
      makeSystem("chw", "Chilled Water", "pipe", service), orphan,
      makePartType("pt-ahu", modularAhuDef()), makePart("ahu", "pt-ahu", "AHU-1"),
      makePartType("pt-ddc", ddcControllerDef()), makePart("ddc", "pt-ddc", "DDC-1"),
      makePartType("pt-ch", chillerDef()), makePart("ch", "pt-ch", "CH-1"),
      makeMechLink("ctl", "ddc", "ao_1", "ahu", "chw_in", "Valve", { kind: "control", service }),
      makeMechLink("pipe", "ch", "chw_out", "ahu", "chw_in", "Coil feed", { kind: "flow", service }),
    ]) elements[el.id] = el;
    withPackSet(testPackSet(), () => {
      for (const graph of [hvacSystemSchematicGraph, hydronicSchematicGraph]) {
        expect(graph(elements).warnings).toHaveLength(0);
        const hidden = graph(elements, { hidden: ["pipe"] });
        expect(hidden.warnings).toEqual([expect.objectContaining({ elementId: orphan.id, kind: "not_fed" })]);
        expect(hidden.edges?.map((edge) => edge.selects)).toEqual(["ctl"]);
      }
    });
  });

  it("a shared controller cannot pull equipment outside the selected air or plant scope into a schematic", () => {
    const elements: Record<string, BimElement> = {};
    for (const el of [
      makePartType("pt-ahu", modularAhuDef()), makePart("ahu", "pt-ahu", "AHU-1"),
      makePartType("pt-ddc", ddcControllerDef()), makePart("ddc", "pt-ddc", "DDC-1"),
      makePartType("pt-boiler", boilerDef()), makePart("boiler", "pt-boiler", "B-1"),
      makeMechLink("a-ctl", "ddc", "ao_1", "ahu", "sa_out", "Fan command", { kind: "control" }),
      makeMechLink("b-ctl", "ddc", "ao_1", "boiler", "hw_out", "Boiler enable", { kind: "control" }),
    ]) elements[el.id] = el;
    withPackSet(testPackSet(), () => {
      expect(hvacSystemSchematicGraph(elements).roots.map((r) => r.name)).toContain("B-1");
      for (const graph of [
        hvacSystemSchematicGraph(elements, { systemScope: "air" }),
        hydronicSchematicGraph(elements, { systemScope: "chilled_water" }),
      ]) {
        expect(graph.roots.map((r) => r.name).sort()).toEqual(["AHU-1", "DDC-1"]);
        expect(graph.edges?.map((edge) => edge.selects)).toEqual(["a-ctl"]);
      }
    });
  });

  it("hides the parts on a hidden system's runs instead of listing them as unrouted equipment", () => {
    const elements: Record<string, BimElement> = {};
    const add = (el: BimElement) => {
      elements[el.id] = el;
    };
    add(makePartType("pt-ahu", modularAhuDef()));
    add(makePartType("pt-vav", vavReheatDef()));
    add(makePartType("pt-sd", diffuserDef()));
    add(makeSystem("sys-sa", "Supply Air 1", "duct", "supply_air"));
    add(makeSystem("sys-detail", "Detail sheet supply", "duct", "supply_air"));
    add(makePartType("pt-ddc", ddcControllerDef()));
    add(makePart("ddc", "pt-ddc", "DDC-1"));
    add(makeMechLink("ctl-1", "ddc", "ao_1", "ahu-1", "sa_out", "Fan command", { kind: "control" }));
    add(makeMechLink("ctl-2", "sd-9", "neck", "ddc", "ao_1", "Terminal sensor", { kind: "signal" }));
    // AHU-1 feeds VAV-101 on the shown system; VAV-101 feeds SD-9 on a system a detail sheet draws on its own.
    const ahu = makePart("ahu-1", "pt-ahu", "AHU-1", { supply_cfm: 4000 }, { sa_out: { elementId: asElementId("duct-main"), port: "start" } });
    const vav = makePart("vav-1", "pt-vav", "VAV-101", { max_cfm: 1200 }, {
      inlet: { elementId: asElementId("duct-main"), port: "end" },
      outlet: { elementId: asElementId("duct-detail"), port: "start" },
    });
    const sd = makePart("sd-9", "pt-sd", "SD-9", { airflow: 600 }, { neck: { elementId: asElementId("duct-detail"), port: "end" } });
    const ductMain = makeDuctSegment("duct-main", "sys-sa", 500, 300, { elementId: ahu.id, port: "sa_out" }, { elementId: vav.id, port: "inlet" }, 1200);
    const ductDetail = makeDuctSegment("duct-detail", "sys-detail", 300, 200, { elementId: vav.id, port: "outlet" }, { elementId: sd.id, port: "neck" }, 600);
    for (const el of [ahu, vav, sd, ductMain, ductDetail]) add(el);

    withPackSet(testPackSet(), () => {
      expect(hvacSystemSchematicGraph(elements).roots.map((r) => r.name)).toEqual(expect.arrayContaining(["AHU-1", "VAV-101", "SD-9"]));
      const names = hvacSystemSchematicGraph(elements, { hidden: ["sys-detail"] }).roots.map((r) => r.name);
      // SD-9 is only on the hidden system and leaves with it; VAV-101 is also on the shown system and stays.
      expect(names).toEqual(expect.arrayContaining(["AHU-1", "VAV-101"]));
      expect(names).not.toContain("SD-9");
    });
  });
});
