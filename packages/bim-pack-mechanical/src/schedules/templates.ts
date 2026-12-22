import type { LibraryRow, ScheduleColumnDef, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { SPACE_THERMAL_PARAM } from "@permitzip/bim-pack-thermal";
import { CONTROL_POINTS_LIST } from "./control-points";

/**
 * The Mechanical add-on's schedule templates, contributed to the built-in
 * library through `kernel.library_rows`:
 *  - Air device schedule
 *  - Mechanical equipment schedule
 *  - Space thermal loads schedule (Excel-style editable LPD, plug load density,
 *    infiltration ACH, cooling/heating setpoints, and occupants alongside live
 *    ASHRAE 90.1 / EnergyPlus effective watts and OA CFM)
 *  - Building envelope thermal schedule (Excel-style editable U-factor, R-value,
 *    and SHGC across exterior walls, windows, doors, roofs, and slabs)
 */

type FieldColumn = Extract<ScheduleColumnDef, { readonly kind: "field" }>;
type ColumnExtra = Partial<Omit<FieldColumn, "id" | "kind" | "path" | "heading">>;
const field = (path: string, heading: string, extra: ColumnExtra = {}): FieldColumn => ({ id: path, kind: "field", path, heading, ...extra });
const param = (path: string, heading: string): ScheduleColumnDef => ({ id: path, kind: "parameter", path, heading, hideWhenEmpty: true });

function list(
  name: string,
  classes: readonly string[],
  columns: readonly ScheduleColumnDef[],
  grandTotals: boolean,
  options?: { readonly itemize?: boolean; readonly sortPath?: string },
): ScheduleDefinitionV2 {
  return {
    name,
    source: { kind: "classes", classes, includeSubclasses: true },
    columns,
    filters: [],
    sort: [{ path: options?.sortPath ?? "mark", direction: "asc" }],
    groups: [],
    grandTotals,
    itemize: options?.itemize ?? true,
    presentation: { kind: "list" },
    display: { textSizeMm: 2.5, emptyText: "NONE" },
  };
}

/** Diffusers, registers and grilles: mark, what it is, neck and face, CFM (read from its neck connector, so a CFM edit shows here and in Properties), maker and model. */
export const AIR_DEVICE_SCHEDULE = list(
  "Air device schedule",
  ["mep.air_terminal"],
  [
    field("mark", "MARK"),
    field("family", "DESCRIPTION"),
    field("type_name", "TYPE"),
    param("neck_diameter", "NECK"),
    param("face_size", "FACE"),
    field("cfm", "{unit}", { total: true }),
    field("vendor.manufacturer", "MANUFACTURER", { hideWhenEmpty: true }),
    field("vendor.model", "MODEL", { hideWhenEmpty: true }),
    field("room", "ROOM", { hideWhenEmpty: true }),
  ],
  true,
);

/** Units and fans: capacity and airflow, the electrical connection, and the vendor data a permit set and the structural engineer need. */
export const MECHANICAL_EQUIPMENT_SCHEDULE = list(
  "Mechanical equipment schedule",
  ["mep.mechanical_equipment"],
  [
    field("mark", "MARK"),
    field("family", "DESCRIPTION"),
    field("vendor.manufacturer", "MANUFACTURER", { hideWhenEmpty: true }),
    field("vendor.model", "MODEL", { hideWhenEmpty: true }),
    field("own.cooling_capacity", "COOLING", { hideWhenEmpty: true }),
    field("own.heating_capacity", "HEATING", { hideWhenEmpty: true }),
    field("own.cfm", "SUPPLY CFM", { hideWhenEmpty: true }),
    field("own.outdoor_cfm", "OA CFM", { hideWhenEmpty: true }),
    field("own.exhaust_cfm", "EXHAUST CFM", { hideWhenEmpty: true }),
    field("own.hp", "MOTOR", { hideWhenEmpty: true }),
    field("voltage_phase", "VOLTS/PH", { hideWhenEmpty: true }),
    field("own.mca", "MCA", { hideWhenEmpty: true }),
    field("own.mocp", "MOCP", { hideWhenEmpty: true }),
    field("own.weight", "OPER. WEIGHT", { hideWhenEmpty: true }),
    field("vendor.curb_size", "CURB", { hideWhenEmpty: true }),
    field("vendor.service_clearance", "SERVICE CLEARANCE", { hideWhenEmpty: true }),
    field("vendor.sequence_of_operation", "SEQUENCE OF OPERATION", { hideWhenEmpty: true }),
  ],
  false,
);

/**
 * Human-editable Space Thermal Loads & Internal Gains schedule (`gen.space`):
 * click any cell for Space No/Name, Occupants, LPD override, Plug Load override,
 * Infiltration ACH, or Cooling/Heating Setpoints to edit live like Excel;
 * EnergyPlus 26.1 epJSON, Sheet M-303, and design-day loads recalculate from
 * the same parameters immediately.
 */
export const SPACE_THERMAL_LOADS_SCHEDULE = list(
  "Space thermal loads schedule",
  ["gen.space"],
  [
    field("number", "NO"),
    field("name", "SPACE"),
    field("space_use", "USE"),
    field("area", "AREA", { unit: "ft2", precision: { kind: "decimals", digits: 0 }, total: true }),
    field("occupants", "OCC", { precision: { kind: "decimals", digits: 0 }, total: true }),
    field(SPACE_THERMAL_PARAM.lightingWPerM2, "LPD OVERRIDE", { unit: "W/ft2", precision: { kind: "decimals", digits: 2 } }),
    field(SPACE_THERMAL_PARAM.plugLoadWPerM2, "PLUG OVERRIDE", { unit: "W/ft2", precision: { kind: "decimals", digits: 2 } }),
    field(SPACE_THERMAL_PARAM.infiltrationAch, "INFIL (ACH)", { unit: "ACH", precision: { kind: "decimals", digits: 2 } }),
    field(SPACE_THERMAL_PARAM.coolingSetpointC, "CLG SP", { unit: "degF", precision: { kind: "decimals", digits: 0 } }),
    field(SPACE_THERMAL_PARAM.heatingSetpointC, "HTG SP", { unit: "degF", precision: { kind: "decimals", digits: 0 } }),
    field("thermal.resolved_lpd", "EFF. LPD", { unit: "W/ft2", precision: { kind: "decimals", digits: 2 } }),
    field("thermal.resolved_plug_load", "EFF. PLUG", { unit: "W/ft2", precision: { kind: "decimals", digits: 2 } }),
    field("thermal.lighting_w", "LIGHTING W", { unit: "W", precision: { kind: "decimals", digits: 0 }, total: true }),
    field("thermal.plug_load_w", "PLUG / EQUIP W", { unit: "W", precision: { kind: "decimals", digits: 0 }, total: true }),
    field("thermal.load_basis", "BASIS"),
    field("ventilation.oa_required_cfm", "OA {unit}", { unit: "cfm", precision: { kind: "decimals", digits: 0 }, total: true }),
  ],
  true,
  { itemize: true, sortPath: "number" },
);

/**
 * Human-editable Building Envelope Thermal Schedule: combines identical
 * assembly types across walls, windows, doors, roofs, and slabs so an engineer
 * can edit U-factor, R-value, and SHGC inline spreadsheet-style.
 */
export const BUILDING_ENVELOPE_THERMAL_SCHEDULE = list(
  "Building envelope thermal schedule",
  ["arch.wall", "arch.window", "arch.door", "arch.roof", "arch.slab"],
  [
    field("type", "ASSEMBLY / TYPE"),
    field("architecture.thermal_transmittance", "U-FACTOR", { unit: "Btu/h.ft2.degF", precision: { kind: "decimals", digits: 3 } }),
    field("architecture.r_value", "R-VALUE", { unit: "h.ft2.degF/Btu", precision: { kind: "decimals", digits: 1 } }),
    field("architecture.shgc", "SHGC", { precision: { kind: "decimals", digits: 2 } }),
  ],
  false,
  { itemize: false, sortPath: "type" },
);

/** Keys and names, as `ADDON_UI` names them for New schedule… while the add-on is off. */
export const MECHANICAL_SCHEDULE_TEMPLATE_NAMES = [
  { key: "air_device_schedule", name: AIR_DEVICE_SCHEDULE.name },
  { key: "mechanical_equipment_schedule", name: MECHANICAL_EQUIPMENT_SCHEDULE.name },
  { key: "space_thermal_loads_schedule", name: SPACE_THERMAL_LOADS_SCHEDULE.name },
  { key: "building_envelope_thermal_schedule", name: BUILDING_ENVELOPE_THERMAL_SCHEDULE.name },
  { key: "control_points_list", name: CONTROL_POINTS_LIST.name },
] as const;

const template = (key: string, definition: ScheduleDefinitionV2, description: string): LibraryRow => ({
  section: "scheduleTemplates",
  item: { id: `mechanical:schedule_template:${key}`, revision: 1, key, name: definition.name, discipline: "mechanical", description, definition: { ...definition } },
});

export const MECHANICAL_SCHEDULE_TEMPLATES: readonly LibraryRow[] = [
  template("air_device_schedule", AIR_DEVICE_SCHEDULE, "Every diffuser, register and grille with its mark, type, neck and face size, airflow (from its connector) and model; total CFM at the foot."),
  template("mechanical_equipment_schedule", MECHANICAL_EQUIPMENT_SCHEDULE, "Every unit and fan with its maker and model, cooling and heating capacity, airflow, motor, volts and phase, MCA and MOCP, operating weight, curb, service clearance and sequence of operation."),
  template("space_thermal_loads_schedule", SPACE_THERMAL_LOADS_SCHEDULE, "Every space with spreadsheet-editable occupants, LPD, plug-load density, infiltration ACH, and cooling/heating setpoints beside live effective ASHRAE 90.1 / EnergyPlus watts and OA CFM."),
  template("building_envelope_thermal_schedule", BUILDING_ENVELOPE_THERMAL_SCHEDULE, "Every building envelope assembly type (walls, roofs, slabs, windows, doors) with editable U-factor, R-value, and SHGC."),
  template("control_points_list", CONTROL_POINTS_LIST, "Every control point by system: mark, device, type, controller and terminal, signal, units, setpoint, range, alarm, trend, factory or field, and what it is interlocked to. Live from the points the HVAC system schematic tags."),
];
