// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A packaged unit's airside schematic: its air path from the part's sections,
 * and the air states solved from the design load kept on the unit against the
 * capacity tables on its type.
 */
import {
  asElementId,
  composePartSchematic,
  DIAGRAM_GRAPH_POINT,
  DIAGRAM_LAYOUT_POINT,
  evaluateDiagram,
  partSectionIssues,
  SCHEMATIC_ROLE_GLYPH_POINT,
  type BimElement,
  type PartInstance,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { contribute, definePack, MECHANICAL_MANIFEST, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { buildCoolingCapacityTables, COOLING_TABLE_SOURCE_PARAM, coolingStageAirflowParam, DEHUMIDIFICATION_SETPOINT_PARAM, SELECTION_BASIS_PARAM_DEFS, unitAirPath, type UnitAirPathSpec } from "@permitzip/bim-pack-thermal";
import { selectionFromUnit } from "../src/calc/psychrometrics/unit-selection-plugin";
import { HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW, HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW } from "../src/diagrams/hvac-system-schematic";
import { MECHANICAL_SCHEMATIC_GLYPHS } from "../src/diagrams/schematic-glyphs";
import { unitAirStates } from "../src/diagrams/unit-air-states";

const PACKS = PackSet.create([
  definePack(MECHANICAL_MANIFEST, [
    contribute(SCHEMATIC_ROLE_GLYPH_POINT, MECHANICAL_SCHEMATIC_GLYPHS),
    contribute(DIAGRAM_GRAPH_POINT, [HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW]),
    contribute(DIAGRAM_LAYOUT_POINT, [HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW]),
  ]),
]);

/** 60 MBH total at 67 °F wet bulb and 95 °F outdoors, 45 MBH sensible at 80 °F: straight lines, checkable by hand. */
const rows = (reheat = 0) =>
  [1600, 2000, 2400].flatMap((airflowCfm) =>
    [57, 62, 67, 72].flatMap((ewbF) =>
      [75, 80, 85].flatMap((edbF) =>
        [75, 95, 105].map((odbF) => {
          const total = 60_000 * (1 + 0.012 * (ewbF - 67)) * (1 - 0.005 * (odbF - 95));
          const sensible = total * Math.min(1, 0.75 - 0.03 * (ewbF - 67) + 0.03 * (edbF - 80));
          return { airflowCfm, ewbF, edbF, odbF, totalBtuh: Math.round(total * (1 - reheat)), sensibleBtuh: Math.round(sensible - reheat * total) };
        }),
      ),
    ),
  );

const PATH: UnitAirPathSpec = { fan: "blow_through", economizer: true, relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric", smokeDetectors: ["supply", "return"] };

function unitType(path: UnitAirPathSpec = PATH): PartTypeDefinition {
  const built = buildCoolingCapacityTables({ basis: "gross", source: "Synthetic table", stages: [{ airflowCfm: 2000, rows: rows(), hotGasReheat: { rows: rows(0.6) } }] });
  expect(built.issues).toEqual([]);
  const duct = (id: string, systemKind: "supply_air" | "return_air", flowDirection: "in" | "out", x: number): PartTypeDefinition["connectors"][number] => ({ id, label: id, domain: "duct", systemKind, position: [x, 0, 0], direction: [0, 0, -1], shape: "rect", width: 500, height: 350, flowDirection });
  return {
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    familyName: "Rooftop unit",
    typeName: "Synthetic 5 ton",
    category: "mechanical_equipment",
    geometry: [{ kind: "box", center: [0, 0, 500], size: [2000, 1200, 1000] }],
    symbol: [],
    connectors: [duct("sa", "supply_air", "out", -600), duct("ra", "return_air", "in", 600)],
    typeParams: [{ name: COOLING_TABLE_SOURCE_PARAM, label: "Source", kind: "text" }, { name: coolingStageAirflowParam(1), label: "Airflow", kind: "number", unit: "cfm" }],
    typeValues: { [COOLING_TABLE_SOURCE_PARAM]: "Synthetic table", [coolingStageAirflowParam(1)]: 2000 },
    instanceParams: [...SELECTION_BASIS_PARAM_DEFS, { name: DEHUMIDIFICATION_SETPOINT_PARAM, label: "Setpoint", kind: "number", unit: "%" }],
    curves: built.curves,
    ...unitAirPath(path),
  };
}

const LOAD = { design_outdoor_db_f: 95, design_outdoor_wb_f: 75, design_room_db_f: 75, design_room_rh_pct: 50, design_outdoor_air_cfm: 400, design_room_sensible_btuh: 32_000, design_room_latent_btuh: 4_000, design_fan_w: 600, design_fan_position: "blow_through" } as const;

function elementsWith(values: PartInstance["values"], def = unitType()): { readonly elements: Record<string, BimElement>; readonly part: PartInstance; readonly def: PartTypeDefinition } {
  const base = { version: 1, authoredRev: {} };
  const part: PartInstance = { ...base, id: asElementId("rtu"), kind: "part", typeId: asElementId("type"), levelId: asElementId("lvl"), position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: "RTU-9", values };
  return { elements: { rtu: part, type: { ...base, id: asElementId("type"), kind: "part_type", definition: def } }, part, def };
}

const draw = (elements: Record<string, BimElement>) => evaluateDiagram(elements, { id: asElementId("view"), props: { diagram: { kind: "hvac_system_schematic", hints: { systemScope: "RTU-9" } } } }, "imperial")!;
const texts = (items: ReturnType<typeof draw>["items"]): string[] => items.flatMap((i) => (i.note?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join("")));

describe("a packaged unit's air path", () => {
  it("lists each component once, in the order the air meets it, on the unit's own connectors", () => {
    const path = unitAirPath(PATH);
    expect(path.sections.filter((s) => !/^(return|ra|oa|relief)/.test(s.id)).map((s) => s.id)).toEqual(["mixing_box", "filter", "supply_fan", "cooling_coil", "reheat_coil", "heating_section", "supply_smoke"]);
    expect(path.sections.map((s) => s.id)).toEqual(expect.arrayContaining(["oa_hood", "oa_damper", "return_smoke", "ra_damper", "relief"]));
    expect(partSectionIssues(path.sections, new Set(["sa", "ra"]))).toEqual([]);
    const pulled = unitAirPath({ ...PATH, fan: "draw_through" }).sections.map((s) => s.id);
    expect(pulled.indexOf("supply_fan")).toBeGreaterThan(pulled.indexOf("reheat_coil"));
  });

  it("draws only what the unit has", () => {
    const roles = unitAirPath({ fan: "draw_through", economizer: false }).sections.map((s) => s.role);
    for (const absent of ["reheat", "heating_coil", "relief", "smoke_detector"]) expect(roles).not.toContain(absent);
  });

  it.each<[string, UnitAirPathSpec]>([
    ["every option", PATH],
    ["powered relief, draw through", { ...PATH, relief: "powered", fan: "draw_through" }],
    ["the least it can have", { fan: "draw_through", economizer: false }],
  ])("keeps every box inside the cabinet and clear of the others: %s", (_, spec) => {
    const composed = withPackSet(PACKS, () => composePartSchematic(unitType(spec), { center: { x: 0, y: 0 }, nodeId: "n", title: "RTU" }));
    const boxes = composed.sectionBoxes;
    for (const b of boxes) {
      expect(b.min.x).toBeGreaterThan(composed.bounds.min.x);
      expect(b.max.x).toBeLessThan(composed.bounds.max.x);
      expect(b.min.y).toBeGreaterThan(composed.bounds.min.y + 3);
      for (const o of boxes) if (o !== b) expect(b.max.x <= o.min.x || o.max.x <= b.min.x || b.max.y <= o.min.y || o.max.y <= b.min.y).toBe(true);
    }
    // Ducts turn square: no diagonal between two rows.
    for (const item of composed.items) if (item.shape === "line" && item.weight === "thin") expect(Math.min(Math.abs(item.points[0].x - item.points[1].x), Math.abs(item.points[0].y - item.points[1].y))).toBeLessThan(2.3);
  });
});

describe("air states on the schematic", () => {
  it("prints the selection's own states, numbered along the airstream", () => {
    const { elements, part, def } = elementsWith(LOAD);
    const states = unitAirStates(elements, part, def)!;
    const ran = selectionFromUnit(elements, { def, values: part.values, label: "RTU-9" });
    if (!ran || "refused" in ran) throw new Error("no selection");
    expect(states.rows.filter((r) => r.point !== "mode").map((r) => r.point)).toEqual(ran.result.states.map((s) => s.point));
    expect(states.rows.find((r) => r.point === "room")?.tag).toBeNull();
    // Mixing by hand: 1,600 cfm at 75 °F with 400 cfm at 95 °F is close to 79 °F.
    const mixed = states.rows.find((r) => r.point === "mixed")!;
    expect(mixed.cells[1]).toBe("2,000");
    expect(Number(mixed.cells[2])).toBeCloseTo(79, 0);
    // A blow-through fan warms the air before the coil: 600 W at 2,000 cfm is 2,047 / (1.08 x 2,000) = 0.95 °F.
    const entering = states.rows.find((r) => r.point === "coil_entering")!;
    expect(Number(entering.cells[2]) - Number(mixed.cells[2])).toBeCloseTo(0.95, 0);

    const drawn = texts(withPackSet(PACKS, () => draw(elements)).items);
    for (const label of ["OA 400 CFM", "RA 1,600 CFM", "SA 2,000 CFM", "ECON", "M13", "DX", "HGR", "EH", "SD", mixed.cells[2]!]) expect(drawn).toContain(label);
  });

  it("follows the unit: a new load, and hot gas reheat's leaving air with its share of the hour", () => {
    const humid = elementsWith({ ...LOAD, design_room_sensible_btuh: 12_000, design_room_latent_btuh: 9_000, [DEHUMIDIFICATION_SETPOINT_PARAM]: 55 });
    const states = unitAirStates(humid.elements, humid.part, humid.def)!;
    expect(states.rows.filter((r) => r.point === "mode").map((r) => r.cells[0])).toEqual(["Leaving, normal cooling", "Leaving, hot gas reheat"]);
    // Too wet to hold 55%: the sheet says where the room settles, never "to hold" with shares that don't.
    expect(states.notes.join(" ")).toMatch(/can't hold 55% RH\. With the thermostat first the room settles at (5[6-9]|6\d)% RH, share of the hour: normal cooling \d+%, hot gas reheat \d+%\. With humidity held first, the room drifts \d/);
    const drier = elementsWith({ ...LOAD, design_room_sensible_btuh: 12_000, design_room_latent_btuh: 6_000, [DEHUMIDIFICATION_SETPOINT_PARAM]: 55 });
    expect(unitAirStates(drier.elements, drier.part, drier.def)!.notes.join(" ")).toMatch(/To hold 55% RH, share of the hour: normal cooling \d+%, hot gas reheat \d+%\. The outdoor air/);
    const big = elementsWith({ ...LOAD, design_room_sensible_btuh: 80_000 });
    expect(unitAirStates(big.elements, big.part, big.def)!.notes.join(" ")).toMatch(/Selection: FAIL.*short by [\d,]+ Btu\/h/);
  });

  it("prints a metric model's states in °C, L/s and g/kg", () => {
    const { elements, part, def } = elementsWith(LOAD);
    const states = unitAirStates(elements, part, def, "metric")!;
    expect(states.title).toBe("AIR STATES, 35.0 °C DB / 23.9 °C WB OUTDOORS");
    // 400 cfm is 189 L/s; 95 °F / 75 °F at sea level holds 14.1 g/kg (ASHRAE psychrometric chart).
    expect(states.rows[0]!.cells.slice(1, 5)).toEqual(["189", "35.0", "23.9", "14.1"]);
    expect(states.airflow).toEqual({ outdoor: "189 L/S", return: "755 L/S", supply: "944 L/S" });
  });

  it("says what is missing instead of assuming it, and draws no states for a unit that keeps none", () => {
    const { design_outdoor_wb_f: _, ...partial } = LOAD;
    const some = elementsWith(partial);
    expect(unitAirStates(some.elements, some.part, some.def)).toMatchObject({ rows: [], notes: ["Not given on the unit: Design outdoor wet bulb."], airflow: null });
    const bad = elementsWith({ ...LOAD, design_room_rh_pct: 140 });
    expect(unitAirStates(bad.elements, bad.part, bad.def)!.notes).toEqual(["Design room humidity, RH on the unit is out of range."]);
    const none = elementsWith({});
    expect(unitAirStates(none.elements, none.part, none.def)).toBeNull();
    expect(texts(withPackSet(PACKS, () => draw(none.elements)).items).join(" ")).not.toMatch(/AIR STATES|OA \d/);
  });
});
