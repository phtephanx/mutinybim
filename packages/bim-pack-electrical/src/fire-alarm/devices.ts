import type { LibraryEntry, ParamDef, PartTypeDefinition } from "@permitzip/bim-kernel";
import {
  FIRE_ALARM_ALARM_A_PARAM,
  FIRE_ALARM_AUDIBLE_DBA_PARAM,
  FIRE_ALARM_BATTERY_AH_PARAM,
  FIRE_ALARM_CIRCUIT_TYPES_PARAM,
  FIRE_ALARM_MIN_VOLTAGE_V_PARAM,
  FIRE_ALARM_ROLE_PARAM,
  FIRE_ALARM_STANDBY_A_PARAM,
  FIRE_ALARM_VISUAL_CD_PARAM,
  type FireAlarmCircuitType,
  type FireAlarmDeviceRole,
} from "./model";

/**
 * Starter fire-alarm part types: a control panel, a smoke detector, a manual
 * pull station and a horn/strobe. Generic and made up, for connectivity only.
 * They carry no manufacturer, no current draw, no candela or sound rating and
 * no listing: a project replaces them with its own product types, which state
 * those values themselves. What each declares is its role and the circuit
 * types it may be assigned to, as a first reading for a designer to confirm.
 */

const text = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });
const num = (name: string, label: string, unit: ParamDef["unit"]): ParamDef => ({ name, label, kind: "number", unit, min: 0 });
/** Declared-data parameters, on the placed part. Declared but never valued here: a project states them from its own product data. */
const POWER_PARAMS: readonly ParamDef[] = [
  num(FIRE_ALARM_STANDBY_A_PARAM, "Standby current (A)", "a"),
  num(FIRE_ALARM_ALARM_A_PARAM, "Alarm current (A)", "a"),
  num(FIRE_ALARM_MIN_VOLTAGE_V_PARAM, "Minimum operating voltage (V)", "v"),
];
/** What a notification appliance states it puts out: visual and audible, separately. Never valued here. */
const NOTIFICATION_PARAMS: readonly ParamDef[] = [
  num(FIRE_ALARM_VISUAL_CD_PARAM, "Visual output (cd)", "none"),
  num(FIRE_ALARM_AUDIBLE_DBA_PARAM, "Audible output (dBA, at the product's stated distance)", "none"),
];
const source = (version: string): PartTypeDefinition["source"] => ({ kind: "builtin", libraryVersion: version });

function device(
  version: string,
  id: string,
  role: FireAlarmDeviceRole,
  familyName: string,
  category: PartTypeDefinition["category"],
  accepts: readonly FireAlarmCircuitType[],
  body: Pick<PartTypeDefinition, "geometry" | "symbol">,
): LibraryEntry {
  return {
    id,
    definition: {
      familyName,
      typeName: "Generic",
      category,
      typeParams: [text(FIRE_ALARM_ROLE_PARAM, "Fire-alarm role"), text(FIRE_ALARM_CIRCUIT_TYPES_PARAM, "Accepted circuit types")],
      typeValues: { [FIRE_ALARM_ROLE_PARAM]: role, ...(accepts.length > 0 ? { [FIRE_ALARM_CIRCUIT_TYPES_PARAM]: accepts.join(", ") } : {}) },
      // Each placed device states its own currents: they are properties of the installed product.
      instanceParams: [...POWER_PARAMS, ...(role === "panel" ? [num(FIRE_ALARM_BATTERY_AH_PARAM, "Battery capacity (Ah)", "none")] : []), ...(role === "horn_strobe" ? NOTIFICATION_PARAMS : [])],
      connectors: [],
      geometry: body.geometry,
      symbol: body.symbol,
      tagFields: ["mark"],
      source: source(version),
    },
  };
}

export function fireAlarmStarterTypes(version: string): LibraryEntry[] {
  return [
    device(version, "builtin:fire-alarm-control-panel@1", "panel", "Fire alarm control panel", "electrical_equipment", [], {
      geometry: [{ kind: "box", center: [0, 0, 0], size: [600, 200, 750] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [600, 300] }],
    }),
    device(version, "builtin:fire-alarm-smoke-detector@1", "smoke_detector", "Smoke detector", "electrical_device", ["SLC", "IDC"], {
      geometry: [{ kind: "cylinder", center: [0, 0, 0], radius: 75, height: 50, axis: "z" }],
      symbol: [{ kind: "circle", center: [0, 0], radius: 150 }],
    }),
    device(version, "builtin:fire-alarm-pull-station@1", "pull_station", "Manual pull station", "electrical_device", ["SLC", "IDC"], {
      geometry: [{ kind: "box", center: [0, 0, 0], size: [120, 40, 120] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [250, 250] }],
    }),
    device(version, "builtin:fire-alarm-horn-strobe@1", "horn_strobe", "Horn/strobe", "electrical_device", ["NAC", "SLC"], {
      geometry: [{ kind: "box", center: [0, 0, 0], size: [120, 40, 120] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [300, 200] }],
    }),
  ];
}
