// SPDX-License-Identifier: Apache-2.0
import { controlsIndexOf, CREATE_CONTROL_POINTS, CREATE_SEQUENCE_STEPS, isHardwarePoint, rtuDrawingCommands, starterPointsOf, starterSequenceOf, type ControlPointInput } from "@permitzip/bim-pack-mechanical";
import { DEHUMIDIFICATION_SETPOINT_PARAM, unitAirPath } from "@permitzip/bim-pack-thermal";
import { syntheticCapacity } from "./showcase-unit-selection";
import { signal } from "./showcase-coordination";
import { asElementId, builtinPartType, parseCommand, planRings, type Command, type ModelState, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * Sequences of operation, one record per step, for two units that differ:
 * RTU-1 (gas heat) on BA-102 and BA-103, and RTU-81 (electric heat, hot gas
 * reheat, economizer, barometric relief and a ceiling plenum return) on BA-201
 * to BA-205. Each unit's steps are the starter for the sections its type has,
 * and every number in the text is read from the unit or a control point.
 *
 * RTU-81 is made up. It sits on Building B over room 218, with its supply
 * ducted to four outlets and two return grilles open to the plenum. EF-81 draws
 * from one grille in the same room. It is in a
 * hidden group and shown only on its own sheets, so the campus's drawings and
 * schedules keep the equipment they were drawn with.
 */
export const SEQUENCE_GROUP = "group-ba201-sequence";
export const SEQUENCE_UNIT = "ba201-rtu";
const FAN = "ba201-ef";
const ROOM_SENSOR = "ba201-zts";
const ROOM = "sp-218";
const SUPPLY_SYSTEM = "ba201-sa";
/** Four supply outlets down the room and two return grilles between the lights, in feet from the unit. */
const OUTLETS = [2, 7, 12, 17].map((y, i) => ({ id: `ba201-sd-${i + 1}`, y, cfm: 400 }));
const GRILLES = [[-6, 4], [7, 11]].map(([x = 0, y = 0], i) => ({ id: `ba201-rg-${i + 1}`, x, y, cfm: 650 }));
/** One exhaust grille straight below the fan, with a duct up through the roof. */
const EXHAUST = { grille: "ba201-eg-1", system: "ba201-ea", x: 9.5, y: 16, cfm: 300, neckIn: 10 } as const;
/** The building's schematics leave this equipment out. */
export const SEQUENCE_PART_IDS: readonly string[] = [SEQUENCE_UNIT, FAN, ROOM_SENSOR, SUPPLY_SYSTEM, EXHAUST.grille, EXHAUST.system, ...[...OUTLETS, ...GRILLES].map((t) => t.id)];

const FT = 304.8;
const IN = 25.4;
const TYPES = { unit: "showcase.ba201.rooftop-unit", fan: "showcase.ba201.exhaust-fan", exhaustGrille: "showcase.ba201.exhaust-grille" } as const;

const section = (id: string, name: string, role: PartSection["role"], params?: PartSection["params"]) => ({ id, name, role, ...(params ? { params } : {}) });
const cfm = (name: string, label: string) => ({ name, label, kind: "number" as const, unit: "cfm" as const });
type Connector = PartTypeDefinition["connectors"][number];
const below = (id: string, label: string, systemKind: Connector["systemKind"], x: number, flowDirection: "in" | "out") => ({
  id, label, domain: "duct" as const, systemKind, position: [Math.round(x * IN), 0, 0] as [number, number, number], direction: [0, 0, -1] as [number, number, number], flowDirection,
});

function definition(typeName: string, familyName: string, size: readonly [number, number, number], params: Readonly<Record<string, readonly [string, number]>>, sections: readonly Omit<PartSection, "order">[], connectors: PartTypeDefinition["connectors"]): PartTypeDefinition {
  const [l, w, h] = [size[0] * IN, size[1] * IN, size[2] * IN];
  return {
    familyName, typeName, category: "mechanical_equipment", connectors, instanceParams: [], tagFields: ["mark"],
    typeParams: Object.entries(params).map(([name, [label]]) => cfm(name, label)),
    typeValues: Object.fromEntries(Object.entries(params).map(([name, [, value]]) => [name, value])),
    geometry: [{ kind: "box", center: [0, 0, h / 2], size: [l, w, h] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [l, w], fill: "mask", pen: "medium" }],
    sections: sections.map((s, order) => ({ ...s, order })),
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

const airPath = unitAirPath({
  fan: "draw_through", economizer: true, economizerHighLimitF: 65, damperActuators: "separate", relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric",
  coolingStages: 2, smokeDetectors: ["return"], connectors: { supply: "supply", return: "return" },
});
/** Factory sensors in the airstream, so the drawings can show each where it is: two in the return, one in the supply. */
const RETURN_SENSORS = [section("co2", "Return CO2", "sensor", { sensor_kind: "co2" }), section("humidity", "Return humidity", "sensor", { sensor_kind: "humidity" })];
const SUPPLY_SENSOR = section("supply_temp", "Supply air temperature", "sensor", { sensor_kind: "temperature" });
type AirLink = NonNullable<PartTypeDefinition["sectionLinks"]>[number];
const inPath = (link: AirLink, ids: readonly string[]): readonly AirLink[] => {
  const stops = [link.from, ...ids.map((sectionId): AirLink["from"] => ({ kind: "section", sectionId })), link.to];
  return stops.slice(1).flatMap((to, i) => { const from = stops[i]; return from ? [{ ...link, id: i === 0 ? link.id : `${link.id}_${i + 1}`, from, to }] : []; });
};
const AIR_LINKS = airPath.sectionLinks.flatMap((l) =>
  l.from.kind === "connector" && l.from.connectorId === "return" ? inPath(l, RETURN_SENSORS.map((s) => s.id)) : l.to.kind === "connector" && l.to.connectorId === "supply" ? inPath(l, [SUPPLY_SENSOR.id]) : [l]);
/** What the product data says about sections the air path only names. */
const DATA: Readonly<Record<string, PartSection["params"]>> = { cooling_coil: { cooling_tons: 4 }, heating_section: { stages: 2 }, supply_fan: { supply_cfm: 1600 } };
const RECT = { width: 24 * IN, height: 8 * IN };
const port = (id: string, label: string, systemKind: Connector["systemKind"], x: number, flowDirection: "in" | "out"): Connector => ({ ...below(id, label, systemKind, x, flowDirection), shape: "rect", ...RECT, widthAxis: [1, 0, 0] });

const ROOFTOP_BODY = definition("Electric heat, hot gas reheat", "Rooftop unit", [96, 60, 42], { supply_cfm: ["Supply airflow", 1600], outdoor_cfm: ["Outdoor airflow", 500] }, [], [
  port("return", "Return", "return_air", -24, "in"), port("supply", "Supply", "supply_air", 24, "out"),
  { ...signal("bas", "Room sensor and network", [-48 * IN, 0, 24 * IN], [-1, 0, 0]), role: "load", flowDirection: "in" },
]);
/** A made-up 4 ton table, so the energy model has a real coil and reheat to run. */
const CAPACITY = syntheticCapacity("Synthetic table SYN-RTU-4R, not a manufacturer's data", [{ cfm: 1100, btuh: 30_000 }, { cfm: 1600, btuh: 48_000 }]);
/** The room humidity that starts dehumidification: one number for the sequence and the energy model. */
const HUMIDITY_SETPOINT_PCT = 60;
const ROOFTOP_UNIT: PartTypeDefinition = {
  ...ROOFTOP_BODY,
  curves: CAPACITY.curves,
  typeParams: [...ROOFTOP_BODY.typeParams, ...CAPACITY.params, { name: DEHUMIDIFICATION_SETPOINT_PARAM, label: "Dehumidification setpoint, room RH", kind: "number", unit: "%", min: 1, max: 99 }],
  typeValues: { ...ROOFTOP_BODY.typeValues, ...CAPACITY.values, [DEHUMIDIFICATION_SETPOINT_PARAM]: HUMIDITY_SETPOINT_PCT },
  sectionLinks: AIR_LINKS,
  schematic: airPath.schematic,
  sections: [
    ...airPath.sections.map((s) => (DATA[s.id] ? { ...s, params: { ...s.params, ...DATA[s.id] } } : s)),
    ...RETURN_SENSORS,
    SUPPLY_SENSOR,
    section("controller", "Unit controller", "controls"),
  ].map((s, order) => ({ ...s, order })),
};

/** The library's exhaust grille with a neck for this airflow: about 550 fpm. */
function exhaustGrille(): PartTypeDefinition {
  const library = builtinPartType("builtin:exhaust-grille-12@1")?.definition;
  if (!library) throw new Error("Showcase sequence: the library exhaust grille is missing");
  return { ...library, typeName: `16x16, ${EXHAUST.neckIn}" neck`, typeValues: { ...library.typeValues, face_size: 16 * IN, neck_diameter: EXHAUST.neckIn * IN } };
}

/** The unit's centre, over the south end of room 218. */
const at = (xFt: number, yFt: number) => ({ x: Math.round(67_056 + xFt * FT), y: Math.round(8_500 + yFt * FT) });
/** The campus's 9'-6" ceiling line, which the terminals sit in. */
const CEILING = Math.round(9.5 * FT);
/** Centre of the 8" deep supply main: its top is at the campus's 11'-4" limit for ducts. */
const MAIN = 3352;

/** Height of the roof curbs, from the structural deck. */
const CURB = Math.round(14 * IN);

/** RTU-81 and its exhaust fan on the roof, with an opening for each of their three ports. */
export function showcaseSequenceEquipment(model: ModelState): readonly Command[] {
  const deck = model.elements["deck-dh-roof"];
  if (deck?.kind !== "slab" || deck.placement?.kind !== "area") throw new Error("Showcase sequence: Building B's roof deck is missing");
  const opening = (xFt: number, yFt: number, w: number, d: number) => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => at(xFt + (x * w) / 24, yFt + (y * d) / 24));
  const outline = deck.placement.outline.map((v) => ({ ...v }));
  // The structural deck and roofing are separate elements at the same ports.
  const roof = model.elements["roof-dh-flat"];
  const roofPlan = roof && planRings(roof);
  if (!roof || !roofPlan) throw new Error("Showcase sequence: Building B's roofing is missing");
  const ports = [opening(-2, 0, 26, 10), opening(2, 0, 26, 10), opening(EXHAUST.x, EXHAUST.y, 12, 12)];
  const holes = [...(deck.placement.holes ?? []).map((h) => [...h]), ...ports];
  const place = (partId: string, typeId: string, x: number, y: number, mark: string): Command => ({ type: "place_part", partId, typeId, levelId: "L2", position: at(x, y), offsetMm: CURB, mark });
  const grille = (id: string, typeId: string, x: number, y: number, airflow: number): Command => ({ type: "place_part", partId: id, typeId, levelId: "L1", position: at(x, y), offsetMm: CEILING, mark: "", values: { airflow, room: "NOC 218" } });
  return [
    {
      type: "save_part_types", label: "Rooftop unit and exhaust fan (BA-201 demo)",
      types: [
        { typeId: TYPES.unit, definition: ROOFTOP_UNIT },
        { typeId: TYPES.fan, definition: definition("Roof", "Exhaust fan", [24, 24, 24], { exhaust_cfm: ["Exhaust airflow", EXHAUST.cfm] }, [section("fan", "Fan", "fan")], [{ ...below("inlet", "Exhaust", "exhaust_air", 0, "in"), shape: "round", diameter: EXHAUST.neckIn * IN }]) },
        { typeId: TYPES.exhaustGrille, definition: exhaustGrille() },
        {
          typeId: "showcase.ba201.room-sensor",
          definition: {
            ...definition("Temperature", "Room sensor", [1.2, 4.7, 4.7], {}, [section("room", "Room temperature", "sensor", { sensor_kind: "temperature", zone_temperature: true })],
              [{ ...signal("out", "Signal out", [0, 60, 50], [0, 1, 0]), role: "source", flowDirection: "out" }]),
            schematic: { mode: "auto" },
          },
        },
      ],
    },
    { type: "set_element_placement", elementId: deck.id, placement: { ...deck.placement, outline, holes } },
    { type: "set_element_placement", elementId: roof.id, placement: { kind: "area", levelId: "L2", offsetMm: 0, vertical: "bottom", outline: [...roofPlan.outline], holes: [...roofPlan.holes.map(h => [...h]), ...ports] } },
    place(SEQUENCE_UNIT, TYPES.unit, 0, 0, "RTU-81"),
    place(FAN, TYPES.fan, EXHAUST.x, EXHAUST.y, "EF-81"),
    { type: "set_part_host", ids: [SEQUENCE_UNIT, FAN], host: { kind: "slab", elementId: deck.id }, curbMm: CURB },
    ...OUTLETS.map((o) => grille(o.id, "showcase:design-diffuser-10@1", 2, o.y, o.cfm)),
    grille(EXHAUST.grille, TYPES.exhaustGrille, EXHAUST.x, EXHAUST.y, EXHAUST.cfm),
    ...GRILLES.map((g) => grille(g.id, "builtin:return-grille-24@1", g.x, g.y, g.cfm)),
    { type: "set_parameters", id: SEQUENCE_UNIT, scope: "instance", connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum over room 218" } } },
    // Its back is on the face of the room's west wall.
    { type: "place_part", partId: ROOM_SENSOR, typeId: "showcase.ba201.room-sensor", levelId: "L1", position: at(-7.614, 12), offsetMm: 1400, mark: "ZTS-81" },
    {
      type: "create_service_link", linkId: "ba201-room-signal", adapter: "mechanical", sourceId: ROOM_SENSOR, sourcePort: "out",
      members: [{ elementId: SEQUENCE_UNIT, connector: "bas" }], description: "Room 218 temperature to the unit's own controller",
      design: { mechanical: { kind: "signal", service: "electrical.controls", label: "ZT" } },
    },
    // The operations center runs all night, whatever the unit's hours become.
    { type: "set_element_values", elementIds: [ROOM], values: { "mechanical.gain_schedule": "always_on" } },
    { type: "create_zone", zoneId: "zone-thermal-ba201", name: "RTU-81 · NOC 218", purpose: "thermal", spaceIds: [ROOM], servedBy: SEQUENCE_UNIT },
  ];
}

const SUPPLY = { type: "route_run", domain: "duct", levelId: "L1", system: { id: SUPPLY_SYSTEM, kind: "supply_air", name: "RTU-81 supply" }, insulation: null } as const;

/** Cap the main beyond the last takeoff so the four drops are the only outlets. */
const supplyMain = (): readonly Command[] => [
  { ...SUPPLY, idPrefix: "ba201-main", capEnd: true, size: { shape: "rect", ...RECT }, elevationMm: MAIN, from: { kind: "part", partId: SEQUENCE_UNIT, connectorId: "supply" }, points: [at(2, 0), at(2, 18.5)] },
];
function supplyDrops(model: ModelState): readonly Command[] {
  const main = Object.values(model.elements).filter((e) => e.kind === "run_segment" && e.id.startsWith("ba201-main") && Math.abs(e.end.y - e.start.y) > 1000)[0];
  if (!main) throw new Error("Showcase sequence: RTU-81 has no supply main");
  return OUTLETS.map((o): Command => ({
    ...SUPPLY, idPrefix: `ba201-${o.id.slice(-1)}`, size: { shape: "round", diameter: 10 * IN }, from: { kind: "run_branch", segmentId: main.id, face: "bottom" }, points: [at(2, o.y)], to: { kind: "part", partId: o.id, connectorId: "neck" },
  }));
}

/** The unit's own controller starts the exhaust fan and reads its proof. */
const controls = (): readonly Command[] => [
  { type: "create_service_link", linkId: "ba201-bas-exhaust", adapter: "controls", sourceId: SEQUENCE_UNIT, sourcePort: "controls", members: [{ elementId: FAN, connector: "controls" }],
    role: "control_signal", description: "Exhaust fan start and airflow proof", design: { mechanical: { kind: "control" } } },
  { type: "mechanical.configure_rtu", equipmentId: SEQUENCE_UNIT, controllerId: SEQUENCE_UNIT, changes: { network: "BAS-01", fanProof: "differential-pressure", exhaustId: FAN, bacnet: { deviceId: 1081 } } },
];

/** Straight up from the grille, through the roof, to the fan. */
const exhaustDuct = (): readonly Command[] => [{
  type: "route_run", domain: "duct", levelId: "L1", system: { id: EXHAUST.system, kind: "exhaust_air", name: "EF-81 exhaust" }, insulation: null,
  idPrefix: "ba201-exhaust", size: { shape: "round", diameter: EXHAUST.neckIn * IN }, elevationMm: MAIN,
  from: { kind: "part", partId: EXHAUST.grille, connectorId: "neck" }, points: [], to: { kind: "part", partId: FAN, connectorId: "inlet" },
}];

/** Everything drawn for the unit is hidden outside its sheets. */
function hidden(model: ModelState): readonly Command[] {
  const ids = Object.keys(model.elements).filter((id) => id.startsWith("ba201-") && id !== SUPPLY_SYSTEM && id !== EXHAUST.system).map(asElementId);
  return [
    { type: "create_group", groupId: SEQUENCE_GROUP, name: "BA-201 Rooftop unit with a plenum return", description: "RTU-81, its exhaust fan, supply duct and grilles over room 218; shown only on BA-201 to BA-205.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: SEQUENCE_GROUP },
  ];
}

type Purposed = Omit<ControlPointInput, "id"> & { readonly purpose: string };
interface Program {
  readonly unitId: string;
  readonly fanId: string;
  /** The control link the unit's points are wired on, when another panel controls it. */
  readonly linkId?: string;
  /** Points the unit's own sections don't give. */
  readonly field: readonly Purposed[];
  /** Setpoints by purpose: made up, like everything in this model. */
  readonly setpoints: Readonly<Record<string, string>>;
  readonly alarmLimits: Readonly<Record<string, string>>;
  /** Marks for starter points whose initials say little. */
  readonly tags?: Readonly<Record<string, string>>;
  /** Terminals already landed, by purpose. The rest take the controller's next free one. */
  readonly terminals?: Readonly<Record<string, string>>;
}
/** The switch that proves each fan. */
const PROOF = "Differential pressure switch";

const SHARED = {
  "unit.occupied": "Mon to Fri, 7 am to 6 pm", "unit.unoccupied_heating_setpoint": "60", "unit.unoccupied_cooling_setpoint": "82", "unit.override_time": "30", "unit.start_lead_time": "30",
  "unit.changeover_delay": "60", "supply_fan.proof_delay": "10", "supply_fan.start_alarm_delay": "30", "supply_fan.stop_alarm_delay": "15", "heating.differential": "1", "cooling.differential": "1",
  "supply.high_limit": "110", "supply.low_limit": "45", "cooling.stage_2_delay": "120", "cooling.stage_2_differential": "2", "cooling.minimum_on": "60", "cooling.minimum_off": "180",
  "outdoor.airflow_band": "20", "economizer.compressor_delay": "120", "exhaust.alarm_delay": "30",
} as const;

const RTU_1: Program = {
  unitId: "rtu-1", fanId: "ef-1", linkId: "bas-02-unit",
  field: [
    { purpose: "unit.occupied", hostId: "rtu-1", name: "Occupied mode", tag: "OCC", type: "BV", range: "Unoccupied / occupied", access: "Read/write", trend: true },
    { purpose: "unit.cooling_setpoint", hostId: "rtu-1", name: "Occupied cooling setpoint", tag: "CSP", type: "AV", units: "°F", access: "Read/write", trend: true },
    { purpose: "unit.heating_setpoint", hostId: "rtu-1", name: "Occupied heating setpoint", tag: "HSP", type: "AV", units: "°F", access: "Read/write", trend: true },
    { purpose: "supply.temperature", hostId: "rtu-1", name: "Supply air temperature", tag: "SAT", type: "AI", units: "°F", trend: true },
    { purpose: "outdoor.temperature", hostId: "rtu-1", name: "Outdoor air temperature", tag: "OAT", type: "AI", units: "°F", trend: true },
    { purpose: "outdoor.airflow", hostId: "rtu-1", name: "Outdoor airflow", tag: "OA-CFM", type: "AI", units: "CFM", trend: true },
    { purpose: "space.temperature", hostId: "zts-1", servesId: "rtu-1", sectionId: "room", name: "Space temperature", tag: "ZT", type: "AI", units: "°F", trend: true },
    { purpose: "space.co2", hostId: "zts-1", servesId: "rtu-1", sectionId: "room", name: "Space CO2", tag: "ZCO2", type: "AI", units: "ppm", trend: true },
    { purpose: "space.humidity", hostId: "zts-1", servesId: "rtu-1", sectionId: "room", name: "Space humidity", tag: "ZRH", type: "AI", units: "% RH", trend: true },
  ],
  setpoints: { ...SHARED, "unit.heating_setpoint": "68", "unit.cooling_setpoint": "74", "space.co2_setpoint": "1,000", "space.co2_release": "900", "outdoor.co2_airflow": "700" },
  alarmLimits: { "space.co2": "1,200 ppm for 2 min", "space.humidity": "60% RH for 10 min" },
  terminals: { "supply_fan.start": "BO1", "supply_fan.proof": "BI1", "supply.temperature": "AI1", "space.temperature": "AI2", "space.co2": "AI3", "oa_damper.command": "AO1" },
};

const RTU_81: Program = {
  unitId: SEQUENCE_UNIT, fanId: FAN,
  field: [
    { purpose: "space.temperature", hostId: ROOM_SENSOR, servesId: SEQUENCE_UNIT, sectionId: "room", name: "Space temperature", tag: "ZT", type: "AI", units: "°F", trend: true, furnished: "Field" },
    { purpose: "outdoor.temperature", hostId: SEQUENCE_UNIT, sectionId: "oa_hood", name: "Outdoor air temperature", tag: "OAT", type: "AI", units: "°F", trend: true, furnished: "Factory" },
  ],
  setpoints: {
    ...SHARED, "unit.heating_setpoint": "70", "unit.cooling_setpoint": "75", "heating.fan_off_delay": "90", "space.co2_setpoint": "1,100", "space.co2_release": "950", "outdoor.co2_airflow": "650",
    "space.humidity_setpoint": String(HUMIDITY_SETPOINT_PCT), "space.humidity_release": "55",
  },
  alarmLimits: { "co2.value": "1,300 ppm for 10 min", "humidity.value": "65% RH for 30 min" },
  tags: { "co2.value": "CO2", "return_smoke.alarm": "SMK" },
};

const checked = (command: object): Command => {
  const parsed = parseCommand(command);
  if (!parsed.success) throw new Error(`Showcase sequence: ${parsed.error.issues[0]?.message ?? "the command can't be read"}`);
  return parsed.data;
};

/**
 * Lands every point on its controller, in list order: a wired one on the next
 * terminal of its type, and each on the next network object. All made up, like
 * the controller.
 */
function landed(model: ModelState, p: Program, points: readonly Purposed[]): readonly Purposed[] {
  const next = new Map<string, number>();
  const taken = new Set(Object.values(p.terminals ?? {}));
  for (const r of controlsIndexOf(model.elements).points) {
    const [, type, n] = /^([A-Z]+):(\d+)$/.exec(r.point.network) ?? [];
    if (type && (r.systemId === p.unitId || r.host?.id === p.fanId)) next.set(type, Math.max(next.get(type) ?? 1, Number(n) + 1));
  }
  return points.map((point) => {
    const wired = isHardwarePoint(point.type);
    const fixed = wired ? p.terminals?.[point.purpose] : undefined;
    let n = fixed ? Number(fixed.slice(2)) : (next.get(point.type) ?? 1);
    while (!fixed && taken.has(`${point.type}${n}`)) n += 1;
    if (!fixed) next.set(point.type, n + 1);
    return { ...point, network: `${point.type}:${n}`, ...(wired ? { terminal: `${point.type}${n}` } : {}) };
  });
}

function pointCommands(model: ModelState, p: Program, points: readonly Purposed[]): readonly Command[] {
  if (points.length === 0) return [];
  return [checked({
    type: CREATE_CONTROL_POINTS,
    points: landed(model, p, points).map((point) => ({ ...point, onSchematic: isHardwarePoint(point.type), ...(p.linkId && point.hostId === p.unitId ? { linkId: p.linkId } : {}), id: `seq-${p.unitId}-${point.purpose}` })),
  })];
}

/** The unit's points: a starter from its sections, the field devices, and the exhaust fan its proof starts. */
function devicePoints(model: ModelState, p: Program): readonly Command[] {
  const unit = model.elements[p.unitId];
  const fan = model.elements[p.fanId];
  if (unit?.kind !== "part" || fan?.kind !== "part") throw new Error(`Showcase sequence: place ${p.unitId} and ${p.fanId} first`);
  const own = new Set(p.field.map((f) => f.purpose));
  const starter = starterPointsOf(model.elements, unit).flatMap(({ key, ...point }): Purposed[] => (own.has(key) ? [] : [{ ...point, hostId: unit.id, purpose: key }]));
  const type = model.elements[fan.typeId];
  const fanSection = type?.kind === "part_type" ? type.definition.sections?.find((s) => s.role === "fan")?.id : undefined;
  const on = { hostId: p.fanId, servesId: p.unitId, ...(fanSection ? { sectionId: fanSection } : {}), trend: true, furnished: "Field" as const };
  return pointCommands(model, p, [
    ...[...starter, ...p.field].map((x): Purposed => ({
      ...x, ...(p.tags?.[x.purpose] ? { tag: p.tags[x.purpose] } : {}), ...(p.setpoints[x.purpose] ? { setpoint: p.setpoints[x.purpose] } : {}), ...(p.alarmLimits[x.purpose] ? { alarm: true, alarmLimits: p.alarmLimits[x.purpose] } : {}),
      ...(x.purpose === "supply_fan.proof" ? { signal: PROOF } : {}),
    })),
    { ...on, purpose: "exhaust.start", name: "Exhaust fan start/stop", tag: "EF-C", type: "BO", range: "Off / on", interlockIds: [`seq-${p.unitId}-supply_fan.proof`] },
    { ...on, purpose: "exhaust.proof", name: "Exhaust fan proof", tag: "EF-P", type: "BI", signal: PROOF, range: "Off / running", alarm: true },
  ]);
}

/** The setpoints and times the starter steps read. */
function settingPoints(model: ModelState, p: Program): readonly Command[] {
  const plan = starterSequenceOf(model.elements, p.unitId);
  return pointCommands(model, p, (plan?.settings ?? []).map(({ name_in_text: _name, ...s }): Purposed => ({ ...s, hostId: p.unitId, access: "Read/write", group: "settings", ...(p.setpoints[s.purpose] ? { setpoint: p.setpoints[s.purpose] } : {}) })));
}

function steps(model: ModelState, unitId: string): readonly Command[] {
  const plan = starterSequenceOf(model.elements, unitId);
  if (!plan) throw new Error(`Showcase sequence: ${unitId} has no sections`);
  return [checked({
    type: CREATE_SEQUENCE_STEPS,
    steps: plan.steps.map((s) => ({
      id: `seq-${unitId}-step-${s.key}`, unitId, starter: s.key, title: s.title, text: s.text, group: s.group, order: s.order, sectionIds: [...s.sectionIds],
      refs: Object.fromEntries(s.uses.flatMap((n) => (plan.refs[n] ? [[n, plan.refs[n]]] : []))),
    })),
  })];
}

/** Each stage reads the model the one before it left. Run last, on the finished campus. */
export const SEQUENCE_STAGES: readonly ((model: ModelState) => readonly Command[])[] = [
  showcaseSequenceEquipment, supplyMain, supplyDrops, exhaustDuct, controls, hidden,
  ...[RTU_1, RTU_81].flatMap((p) => [(m: ModelState) => devicePoints(m, p), (m: ModelState) => settingPoints(m, p), (m: ModelState) => steps(m, p.unitId)]),
  () => rtuDrawingCommands(SEQUENCE_UNIT, "RTU-81", 201),
];
