// SPDX-License-Identifier: Apache-2.0
import { CONTROL_POINTS_LIST, CREATE_CONTROL_POINTS, starterPointsOf, type ControlPointInput } from "@permitzip/bim-pack-mechanical";
import { parseCommand, viewportFrameSize, type Command, type ModelState, type PartSection, type PartTypeDefinition, type ViewElement } from "@permitzip/bim-kernel";

/**
 * M-701: control points on real equipment, tagged on the HVAC system schematic
 * and listed beside it from the same records. Two rooftop units with their own
 * controllers, a relay panel that starts a shared exhaust fan on either supply
 * fan's proof, and a toilet fan started by an electrical occupancy sensor.
 * Synthetic, far outside the campus and shown only on M-701.
 */
export const CONTROL_POINTS_GROUP = "group-m701-control-points";
export const CONTROL_POINTS_SHEET = "sheet-m701";
export const CONTROL_POINTS_VIEWS = { schematic: "view-m701-controls-schematic", list: "view-m701-points-list" } as const;
const id = (name: string): string => `m701-${name}`;
const DEVICES = ["rtu-1", "rtu-2", "ef-1", "ef-2", "rp-1", "ts-1", "ts-2", "os-1"] as const;
/** The other schematics leave this equipment out: none of it is on a duct system they could hide. */
export const CONTROL_POINTS_PART_IDS: readonly string[] = DEVICES.map(id);

const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of every other demo.
const at = (x: number, y: number) => ({ x: 700_000 + Math.round(x * FT), y: 250_000 + Math.round(y * FT) });

const TYPES = { unit: "showcase.m701.rooftop-unit", fan: "showcase.m701.exhaust-fan", panel: "showcase.m701.relay-panel", sensor: "showcase.m701.space-sensor" } as const;
const OCCUPANCY_SENSOR = "builtin:occupancy-sensor-ceiling@1";

const section = (order: number, sectionId: string, name: string, role: PartSection["role"], label?: string, params?: PartSection["params"]): PartSection => ({
  id: sectionId, name, role, order, ...(params ? { params } : {}), ...(label ? { schematic: { label } } : {}),
});

function definition(familyName: string, typeName: string, size: [number, number, number], sections: readonly PartSection[], connectors: PartTypeDefinition["connectors"] = []): PartTypeDefinition {
  const [l, w, h] = size.map((n) => Math.round(n * IN)) as [number, number, number];
  return {
    familyName, typeName, category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"], connectors,
    geometry: [{ kind: "box", center: [0, 0, h / 2], size: [l, w, h] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [l, w], fill: "mask", pen: "medium" }],
    sections: [...sections],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}
const duct = (connectorId: string, label: string, systemKind: string, x: number, flowDirection: "in" | "out"): PartTypeDefinition["connectors"][number] => ({
  id: connectorId, label, domain: "duct", systemKind, position: [Math.round(x * IN), 0, 0], direction: [0, 0, -1], shape: "rect", width: 16 * IN, height: 12 * IN, flowDirection,
});

const ROOFTOP_UNIT = definition("Rooftop unit", "Packaged, two-speed fan, electric heat", [96, 60, 42], [
  section(0, "oa_damper", "Economizer damper", "damper", "OAD"),
  section(1, "smoke", "Return smoke detector", "sensor", "S", { sensor_kind: "smoke" }),
  section(2, "co2", "Return CO2", "sensor", "C", { sensor_kind: "co2" }),
  section(3, "humidity", "Return humidity", "sensor", "H", { sensor_kind: "humidity" }),
  section(4, "return_temp", "Return air temperature", "sensor", "T", { sensor_kind: "temperature" }),
  section(5, "filter", "Filter", "filter", "FLT"),
  section(6, "cooling", "Cooling", "cooling_coil", "DX", { stages: 2 }),
  section(7, "supply_fan", "Supply fan", "fan", "SF", { speeds: 2 }),
  section(8, "heat", "Electric heat", "heating_coil", "EH", { stages: 2 }),
  section(9, "supply_temp", "Supply air temperature", "sensor", "T", { sensor_kind: "temperature" }),
  section(10, "controller", "Unit controller", "controls", "DDC"),
], [duct("return", "Return", "return_air", -24, "in"), duct("supply", "Supply", "supply_air", 24, "out")]);

const link = (linkId: string, source: string, members: readonly string[], description: string): Command => ({
  type: "create_service_link", linkId: id(linkId), adapter: "controls", sourceId: id(source), sourcePort: "controls", role: "control_signal", description,
  members: members.map((m) => ({ elementId: id(m), connector: "controls" })), design: { mechanical: { kind: "control" } },
});

/** The equipment, its hidden group and the control links. Run on the finished campus. */
export function showcaseControlPointEquipment(model: ModelState): readonly Command[] {
  const place = (name: (typeof DEVICES)[number], typeId: string, x: number, y: number, heightFt: number): Command => ({
    type: "place_part", partId: id(name), typeId, levelId: "L1", position: at(x, y), offsetMm: Math.round(heightFt * FT), mark: name.toUpperCase().replace(/^RTU-/, "RTU-7").replace(/^(EF|RP|TS|OS)-/, "$1-7"),
  });
  if (!model.elements[OCCUPANCY_SENSOR]) throw new Error("M-701 needs the ceiling occupancy sensor type the campus already uses.");
  return [
    {
      type: "save_part_types", label: "Rooftop unit, exhaust fan, relay panel and space sensor (M-701 demo)",
      types: [
        { typeId: TYPES.unit, definition: ROOFTOP_UNIT },
        { typeId: TYPES.fan, definition: definition("Exhaust fan", "Roof", [24, 24, 24], [section(0, "fan", "Fan", "fan", "EF")], [duct("inlet", "Exhaust", "exhaust_air", 0, "in")]) },
        { typeId: TYPES.panel, definition: definition("Relay panel", "Six relays", [16, 6, 20], [section(0, "relays", "Relay controller", "controls", "RLY")]) },
        { typeId: TYPES.sensor, definition: definition("Space temperature sensor", "Wall", [3, 1, 5], [section(0, "element", "Space temperature", "sensor", "T", { sensor_kind: "temperature" })]) },
      ],
    },
    place("rtu-1", TYPES.unit, 15, 20, 13),
    place("rtu-2", TYPES.unit, 40, 20, 13),
    place("ef-1", TYPES.fan, 52, 32, 13),
    place("ef-2", TYPES.fan, 52, 8, 13),
    place("rp-1", TYPES.panel, 57, 20, 4),
    place("ts-1", TYPES.sensor, 10, 5, 4),
    place("ts-2", TYPES.sensor, 35, 5, 4),
    place("os-1", OCCUPANCY_SENSOR, 55, 6, 9),
    { type: "create_group", groupId: CONTROL_POINTS_GROUP, name: "M-701 Control points and points list", description: "Two rooftop units, two exhaust fans, a relay panel and three sensors with their control points; shown only on M-701.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: [...CONTROL_POINTS_PART_IDS], groupId: CONTROL_POINTS_GROUP },
    link("wire-ts-1", "rtu-1", ["ts-1"], "Space temperature"),
    link("wire-ts-2", "rtu-2", ["ts-2"], "Space temperature"),
    link("wire-panel", "rp-1", ["rtu-1", "rtu-2", "ef-1", "ef-2", "os-1"], "Exhaust fan interlocks"),
  ];
}

/** Every point: each unit's starter set from the sections its type has, then the field-installed ones. Run after `showcaseControlPointEquipment`. */
export function showcaseControlPoints(model: ModelState): readonly Command[] {
  const own: Readonly<Record<string, Partial<ControlPointInput>>> = {
    "co2.value": { tag: "CO2", terminal: "AI-1", signal: "4-20 mA", range: "0 to 2,000", alarm: true, alarmLimits: "Above 1,200" },
    "humidity.value": { tag: "RH", terminal: "AI-2", signal: "4-20 mA" },
    "return_temp.value": { tag: "RAT", terminal: "AI-3", signal: "10k thermistor" },
    "supply_temp.value": { tag: "SAT", terminal: "AI-4", signal: "10k thermistor", trendInterval: 300 },
    "smoke.alarm": { tag: "SMK", terminal: "BI-1", notes: "Stops the unit" },
    "supply_fan.proof": { terminal: "BI-2", trendChange: 0, fieldCheck: "Compare with airflow" },
    "oa_damper.command": { signal: "2-10 V", failPosition: "Fails closed", notes: "Economizer, with CO2 reset of the minimum position" },
    "unit.occupied": { network: "BV:1" },
    "unit.cooling_setpoint": { setpoint: "75", network: "AV:1" },
    "unit.heating_setpoint": { setpoint: "70", network: "AV:2" },
  };
  const points: ControlPointInput[] = [];
  for (const n of [1, 2]) {
    const unit = model.elements[id(`rtu-${n}`)];
    if (unit?.kind !== "part") throw new Error("M-701: place the rooftop units before their points");
    for (const { key, ...p } of starterPointsOf(model.elements, unit)) if (key !== "unit.alarm") points.push({ ...p, graphic: true, ...own[key], id: id(`${n}-${key}`), hostId: unit.id });
    points.push(
      { id: id(`${n}-proof-relay`), hostId: unit.id, sectionId: "supply_fan", linkId: id("wire-panel"), name: "Supply fan proof to relay panel", tag: `SF${n}-R`, type: "BI", terminal: `IN-${n}`, signal: "Dry contact", range: "Off / running", furnished: "Field" },
      { id: id(`${n}-space-temp`), hostId: id(`ts-${n}`), sectionId: "element", servesId: unit.id, name: "Space temperature", tag: "ZAT", type: "AI", terminal: "AI-5", signal: "10k thermistor", units: "°F", trendInterval: 300, furnished: "Field" },
    );
  }
  const relay = { type: "BO", signal: "24 VAC relay", range: "Off / on", failPosition: "Normally open", graphic: true, furnished: "Field", sectionId: "fan" } as const;
  points.push(
    { id: id("occupied"), hostId: id("os-1"), servesId: id("ef-2"), name: "Toilet room occupancy", tag: "OCC-T", type: "BI", terminal: "IN-3", signal: "Dry contact", range: "Vacant / occupied", furnished: "Field" },
    { ...relay, id: id("ef-1-start"), hostId: id("ef-1"), name: "Exhaust fan start/stop", tag: "EF1-C", terminal: "OUT-1", interlockIds: [id("1-proof-relay"), id("2-proof-relay")], interlockLogic: "any" },
    { ...relay, id: id("ef-2-start"), hostId: id("ef-2"), name: "Toilet fan start/stop", tag: "EF2-C", terminal: "OUT-2", interlockIds: [id("occupied")] },
  );
  const parsed = parseCommand({ type: CREATE_CONTROL_POINTS, points });
  if (!parsed.success) throw new Error(`M-701: ${parsed.error.issues[0]?.message ?? "the control points can't be read"}`);
  return [parsed.data];
}

/** The schematic and the points list. Run after `showcaseControlPoints`. */
export function showcaseControlPointViews(): readonly Command[] {
  return [
    // Drawn from the relay panel out: its fans, both units and their sensors.
    { type: "create_view", viewId: CONTROL_POINTS_VIEWS.schematic, name: "Controls Schematic", viewType: "detail", props: { discipline: "mechanical", diagram: { kind: "hvac_system_schematic", hints: { systemScope: id("rp-1") } } } },
    { type: "create_view", viewId: CONTROL_POINTS_VIEWS.list, name: "Control Points List", viewType: "schedule", props: { discipline: "mechanical", scheduleV2: { ...CONTROL_POINTS_LIST, columns: CONTROL_POINTS_LIST.columns.filter((c) => !OMITTED.has(c.heading ?? "")), filters: [{ path: "control.system_id", op: "contains", value: id("") }] } } },
  ];
}

/** Columns the sheet has no room for beside the schematic; the type already says wired or network. */
const OMITTED: ReadonlySet<string> = new Set(["WIRING", "GRAPHIC", "NOTES"]);

const LEFT_MM = 25;
const TOP_MM = 25;
const GAP_MM = 12;

/** M-701, with both views placed from the size they print at. Run after `showcaseControlPointViews`. */
export function showcaseControlPointSheet(model: ModelState): readonly Command[] {
  const sizeOf = (viewId: string) => {
    const view = model.elements[viewId];
    if (view?.kind !== "view") throw new Error(`Showcase M-701: view ${viewId} is missing`);
    return viewportFrameSize(model, view as ViewElement, 1);
  };
  const [drawing, table] = [sizeOf(CONTROL_POINTS_VIEWS.schematic), sizeOf(CONTROL_POINTS_VIEWS.list)];
  const round = (n: number) => Math.round(n * 10) / 10;
  const tableX = LEFT_MM + drawing.x + GAP_MM;
  return [
    { type: "create_sheet", sheetId: CONTROL_POINTS_SHEET, number: "M-701", name: "CONTROLS SCHEMATIC AND POINTS LIST", discipline: "mechanical", group: "Mechanical", sortOrder: 440 },
    { type: "place_viewport", viewportId: "vp-m701-schematic", sheetId: CONTROL_POINTS_SHEET, viewId: CONTROL_POINTS_VIEWS.schematic, center: { x: round(LEFT_MM + drawing.x / 2), y: round(TOP_MM + drawing.y / 2) } },
    { type: "place_viewport", viewportId: "vp-m701-points-list", sheetId: CONTROL_POINTS_SHEET, viewId: CONTROL_POINTS_VIEWS.list, center: { x: round(tableX + table.x / 2), y: round(TOP_MM + table.y / 2) } },
    {
      type: "create_text_note", itemId: "note-m701-control-points", ownerId: CONTROL_POINTS_SHEET, at: { x: round(tableX), y: round(TOP_MM + table.y + 14) }, width: 420,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: ONE SET OF CONTROL POINTS, TWO DRAWINGS", bold: true }] },
        { runs: [{ text: "Each tag on the schematic and each row of the list is the same record on a placed device or a section of a unit. The controller comes from the control link the device is on, and the system from the unit it serves, so neither is typed." }] },
        { runs: [{ text: "TRY IT", bold: true }] },
        { runs: [{ text: "1. Change a mark or a range in a cell of the list: the schematic's tag follows." }] },
        { runs: [{ text: "2. Delete OS-71: its point is listed as MISSING DEVICE, and the Checklist names it." }] },
        { runs: [{ text: "3. Give two points on RP-71 the same terminal: the Checklist says so." }] },
        { runs: [{ text: "Scripts: controls.starterPoints, controls.addPoints, controls.link and controls.pointsList. Example: control-points. Every value here is made up; setpoints, terminals and sequences are the engineer's to give." }] },
      ],
    },
  ];
}
