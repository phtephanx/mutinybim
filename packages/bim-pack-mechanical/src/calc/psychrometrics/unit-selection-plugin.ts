// SPDX-License-Identifier: Apache-2.0

import { defineCalc, methodCite, round, type CalcIssue, type CalcStep, type CalcValue, type Citation } from "@permitzip/bim-calc";
import { elementsOfKind, paramValue, siteBarometricPressurePa, siteOf, type ModelState, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import {
  coolingCapacityAt,
  DEHUMIDIFICATION_SETPOINT_PARAM,
  DX_RATING_POINT,
  readCoolingCapacityTables,
  SELECTION_BASIS_OPTIONAL,
  SELECTION_BASIS_PARAM_DEFS,
  SELECTION_BASIS_REQUIRED,
  selectionBasisParam,
  topCoolingStage,
  type CoolingCapacityTables,
  type SelectionBasisKey,
} from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { z } from "zod";
import { selectUnit, type SelectionCheck, type UnitSelectionResult } from "./unit-selection";

const PSYCH_CITE: Citation = methodCite("ASHRAE Handbook—Fundamentals, Ch. 1 (Psychrometrics)", "Moist-air states, adiabatic mixing, and sensible and latent heat of a cooling coil");
const NET_CITE: Citation = methodCite("AHRI Standard 340/360 and 210/240", "Net cooling capacity is gross coil capacity less the indoor fan's heat");
const CITES: readonly Citation[] = [PSYCH_CITE, NET_CITE];

const f = (lo: number, hi: number, what: string) => z.number().min(lo).max(hi).describe(what);
const load = (what: string) => z.number().min(0).max(1e8).describe(what);

const unitSelectionInput = z
  .object({
    unit: z.string().min(1).max(128).describe("The placed unit's id or mark, or a part type id. Its type must carry published cooling capacity tables."),
    outdoor_db_f: f(-60, 140, "Outdoor dry bulb at the cooling design condition, °F."),
    outdoor_wb_f: f(-60, 110, "Coincident outdoor wet bulb, °F."),
    room_db_f: f(50, 100, "Room dry bulb, °F."),
    room_rh_pct: f(1, 99, "Room relative humidity, %."),
    max_room_rh_pct: f(1, 99, "Highest room humidity the design accepts, %. Without it, a latent shortfall fails.").optional(),
    humidity_setpoint_pct: f(1, 99, "Room humidity that calls for the unit's subcooling or hot gas reheat, % (default: max_room_rh_pct, else room_rh_pct).").optional(),
    room_ua_btuh_per_f: z.number().min(0).max(1e6).optional().describe("Change in the room's own sensible load per °F it warms, Btu/h per °F (default 0). It only sizes the temperature drift."),
    outdoor_air_cfm: load("Outdoor airflow, cfm (standard density)."),
    room_sensible_btuh: load("The room's own sensible load, without outdoor air, plenum or fan heat, Btu/h."),
    room_latent_btuh: load("The room's own latent load, without outdoor air, Btu/h."),
    plenum_btuh: load("Heat the return air picks up in a ceiling plenum, Btu/h (default 0).").optional(),
    fan_w: load("Indoor fan power into the airstream at full airflow, W."),
    stage_fan_w: z.array(z.object({ stage: z.number().int().positive(), watts: load("Fan heat into the airstream at this stage, W.") }).strict()).optional(),
    table_pressure: z.object({ minPa: z.number().positive(), maxPa: z.number().positive(), source: z.string().trim().min(1) }).strict()
      .optional().describe("Published pressure range in Pa for the selected table. Cite its exact source. No capacity correction is inferred."),
    fan_position: z.enum(["blow_through", "draw_through"]).describe("Fan before (blow_through) or after (draw_through) the cooling coil."),
    heating: z
      .object({
        outdoor_db_f: f(-80, 80, "Outdoor dry bulb at the heating design condition, °F."),
        room_db_f: f(40, 90, "Room dry bulb in heating, °F."),
        room_loss_btuh: load("The room's heat loss, without outdoor air, Btu/h."),
        capacity_btuh: load("Heating coil output at this outdoor temperature, Btu/h."),
        outdoor_air_cfm: load("Outdoor airflow in heating, cfm (default: the cooling outdoor airflow).").optional(),
        airflow_cfm: load("Supply airflow in heating, cfm (default: the top cooling stage's airflow).").optional(),
      })
      .strict()
      .optional(),
    barometric_pressure_pa: z.number().min(50_000).max(110_000).optional().describe("Barometric pressure, Pa (default: from the site elevation)."),
  })
  .strict();

/** A unit by id or mark, or a type by id. */
function findUnitType(model: ModelState, ref: string): { readonly def: PartTypeDefinition; readonly values: PartInstance["values"]; readonly label: string; readonly elementId?: string } | string {
  const own = model.elements[ref];
  if (own?.kind === "part_type") return { def: own.definition, values: {}, label: own.definition.typeName, elementId: own.id };
  const marked = own?.kind === "part" ? [own] : elementsOfKind(model.elements, "part").filter((p) => p.mark === ref);
  const [part, ...others] = marked;
  if (!part) return `No unit or part type "${ref}" in the model.`;
  if (others.length > 0) return `${marked.length} parts are marked "${ref}". Give the unit's id.`;
  const type = model.elements[part.typeId];
  if (type?.kind !== "part_type") return `"${ref}" has no part type in the model.`;
  return { def: type.definition, values: part.values, label: part.mark || part.id, elementId: part.id };
}

const toC = (v: number): number => convert(v, "degF", "degC");

type UnitSelectionArgs = z.infer<typeof unitSelectionInput>;
interface UnitType {
  readonly def: PartTypeDefinition;
  readonly values: PartInstance["values"];
  readonly label: string;
}

/** The check itself, for the calc and for a drawing that shows its air states. */
function runUnitSelection(elements: ModelState["elements"], unit: UnitType, args: UnitSelectionArgs): { readonly result: UnitSelectionResult; readonly tables: CoolingCapacityTables } | { readonly refused: string } {
  const { tables, issues } = readCoolingCapacityTables(unit);
  if (!tables) return { refused: issues[0] ? `${unit.label}: ${issues[0]}` : `${unit.label} has no published cooling capacity table. Add it to the part type with PartBuilder.coolingCapacityTables.` };
  try {
    const result = selectUnit({
      tables,
      ...(args.table_pressure ? { tablePressure: args.table_pressure } : {}),
      barometricPressurePa: args.barometric_pressure_pa ?? siteBarometricPressurePa(siteOf({ elements })),
      cooling: {
        outdoorDryBulbC: toC(args.outdoor_db_f),
        outdoorWetBulbC: toC(args.outdoor_wb_f),
        roomDryBulbC: toC(args.room_db_f),
        roomRelativeHumidity: args.room_rh_pct / 100,
        outdoorAirCfm: args.outdoor_air_cfm,
        roomSensibleBtuh: args.room_sensible_btuh,
        roomLatentBtuh: args.room_latent_btuh,
        ...(args.plenum_btuh !== undefined ? { plenumSensibleBtuh: args.plenum_btuh } : {}),
        fanW: args.fan_w,
        ...(args.stage_fan_w ? { stageFanWatts: args.stage_fan_w } : {}),
        fanPosition: args.fan_position,
        ...(args.max_room_rh_pct !== undefined ? { maxRoomRelativeHumidity: args.max_room_rh_pct / 100 } : {}),
        ...(args.humidity_setpoint_pct !== undefined ? { humiditySetpoint: args.humidity_setpoint_pct / 100 } : {}),
        ...(args.room_ua_btuh_per_f !== undefined ? { roomUaBtuhPerF: args.room_ua_btuh_per_f } : {}),
      },
      ...(args.heating
        ? {
            heating: {
              outdoorDryBulbC: toC(args.heating.outdoor_db_f),
              roomDryBulbC: toC(args.heating.room_db_f),
              roomLossBtuh: args.heating.room_loss_btuh,
              capacityBtuh: args.heating.capacity_btuh,
              outdoorAirCfm: args.heating.outdoor_air_cfm ?? args.outdoor_air_cfm,
              airflowCfm: args.heating.airflow_cfm ?? topCoolingStage(tables).airflowCfm,
            },
          }
        : {}),
    });
    return { result, tables };
  } catch (e) {
    if (e instanceof RangeError) return { refused: `${unit.label}: ${e.message}` };
    throw e;
  }
}

/**
 * The check run from the design load kept on a placed unit (`design_*`
 * parameters). Null when the unit keeps none; otherwise a result, or why there
 * is none: a missing value is named, never assumed.
 */
export function selectionFromUnit(
  elements: ModelState["elements"],
  unit: UnitType,
): { readonly result: UnitSelectionResult; readonly source: string; readonly outdoor: { readonly dryBulbF: number; readonly wetBulbF: number } } | { readonly refused: string } | null {
  const own = (key: SelectionBasisKey): unknown => {
    const v = paramValue(unit.def, unit.values, selectionBasisParam(key));
    return v === "" ? undefined : v;
  };
  const keys = [...SELECTION_BASIS_REQUIRED, ...SELECTION_BASIS_OPTIONAL];
  const given = Object.fromEntries(keys.flatMap((k) => (own(k) === undefined || own(k) === null ? [] : [[k, own(k)]])));
  if (Object.keys(given).length === 0) return null;
  const missing = SELECTION_BASIS_REQUIRED.filter((k) => !(k in given));
  const labelOf = (k: SelectionBasisKey): string => SELECTION_BASIS_PARAM_DEFS.find((d) => d.name === selectionBasisParam(k))?.label ?? k;
  if (missing.length > 0) return { refused: `Not given on the unit: ${missing.map(labelOf).join(", ")}.` };
  const setpoint = paramValue(unit.def, unit.values, DEHUMIDIFICATION_SETPOINT_PARAM);
  const args = unitSelectionInput.safeParse({ ...given, unit: unit.label.slice(0, 128) || "unit", ...(typeof setpoint === "number" ? { humidity_setpoint_pct: setpoint } : {}) });
  if (!args.success) {
    const key = String(args.error.issues[0]?.path[0] ?? "");
    const label = (keys as readonly string[]).includes(key) ? labelOf(key as SelectionBasisKey) : key === "humidity_setpoint_pct" ? "Dehumidification setpoint" : "A design value";
    return { refused: `${label} on the unit is out of range.` };
  }
  const ran = runUnitSelection(elements, unit, args.data);
  return "refused" in ran ? ran : { result: ran.result, source: ran.tables.source, outdoor: { dryBulbF: args.data.outdoor_db_f, wetBulbF: args.data.outdoor_wb_f } };
}

export const unitSelectionCalc = defineCalc({
  id: "mech.unit_selection",
  version: "1.1.0",
  domain: "mechanical",
  title: "Packaged unit selection check",
  summary:
    "Screens a packaged cooling unit against a stated mixed-air scenario and a published performance table. Checks total, sensible and latent loads at the stated fan duty, heating, humidity control and reheat. Ratings are shown separately. Fan heat at another airflow, missing performance data and unverified altitude corrections remain unknown. Verify outdoor air routing separately. Needs licensed review.",
  codeFamily: null,
  needsModel: true,
  input: unitSelectionInput,
  example: { unit: "RTU-1", outdoor_db_f: 95, outdoor_wb_f: 75, room_db_f: 75, room_rh_pct: 50, outdoor_air_cfm: 300, room_sensible_btuh: 36000, room_latent_btuh: 6000, fan_w: 700, fan_position: "draw_through" },
  run: (args, ctx) => {
    const refuse = (message: string) => ({ values: [], steps: [], issues: [{ severity: "error" as const, message, cite: [] }], detail: null });
    if (!ctx.model) return refuse("The unit selection check needs a model.");
    const unit = findUnitType(ctx.model, args.unit);
    if (typeof unit === "string") return refuse(unit);
    const ran = runUnitSelection(ctx.model.elements, unit, args);
    if ("refused" in ran) return refuse(ran.refused);
    const { result, tables } = ran;
    const top = topCoolingStage(tables);

    const values: CalcValue[] = [{ key: "verdict", label: `${unit.label} selection`, value: result.verdict === "not_verified" ? "not verified" : result.verdict, unit: null, cite: CITES }];
    for (const c of result.checks) {
      const row = (suffix: string, what: string, v: number | null): void => void (v !== null && values.push({ key: `${c.id}_${suffix}`, label: `${c.label}, ${what}`, value: round(v, 0), unit: "Btu/h", cite: CITES }));
      row("required_btuh", "required at the coil", c.requiredBtuh);
      row("available_btuh", "available (gross)", c.availableBtuh);
      row("margin_btuh", "margin", c.marginBtuh);
    }
    if (result.balance.runtimeFraction !== null) values.push({ key: "runtime_fraction", label: "Top stage runtime for the reported control mode", value: round(result.balance.runtimeFraction, 3), unit: "1", cite: CITES });
    if (result.balance.roomRelativeHumidityPct !== null) values.push({ key: "room_rh_pct", label: "Room humidity the unit settles at", value: round(result.balance.roomRelativeHumidityPct, 1), unit: "%", cite: CITES });
    const dry = result.dehumidification;
    const modeRh = dry?.called && !dry.holdsBoth ? result.balance.roomRelativeHumidityPct : dry?.setpointPct;
    if (dry) {
      for (const m of dry.modes) if (m.runShare !== null) values.push({ key: `${m.mode}_run_share`, label: `Runs in ${m.label}`, value: round(m.runShare, 3), unit: "1", cite: CITES });
      if (dry.roomDrift) values.push({ key: "room_drift_f", label: "Room temperature drift, humidistat first", value: round(dry.roomDrift.driftF, 1), unit: "delta_degF", cite: CITES });
    }
    if (result.heating) {
      values.push({ key: "heating_rise_f", label: "Heating air temperature rise", value: round(result.heating.riseF, 1), unit: "delta_degF", cite: CITES });
      values.push({ key: "heating_leaving_f", label: "Heating leaving air", value: round(result.heating.leavingDryBulbF, 1), unit: "degF", cite: CITES });
    }
    const rating = coolingCapacityAt(top, { ...DX_RATING_POINT, airflowCfm: top.airflowCfm });
    const steps: CalcStep[] = [
      { label: "Mixed-air scenario", detail: `Assumes outdoor air enters the return mix. Verify the route and ${args.fan_w} W project fan duty separately.`, cite: [PSYCH_CITE] },
      ...(args.table_pressure ? [{ label: "Published pressure range", detail: `${args.table_pressure.minPa}–${args.table_pressure.maxPa} Pa per ${args.table_pressure.source}. Capacities used as supplied.`, cite: CITES }] : []),
      ...(args.stage_fan_w ?? []).map(({ stage, watts }) => ({ label: `Stage ${stage} project fan heat`, detail: `${watts} W`, cite: [PSYCH_CITE] })),
      { label: "Reference point only", detail: rating.ok
        ? `${mbh(rating.grossTotalBtuh)} gross at ${DX_RATING_POINT.edbF} °F db / ${DX_RATING_POINT.ewbF} °F wb indoors, ${DX_RATING_POINT.odbF} °F outdoors and ${top.airflowCfm} cfm. Selection uses the stated conditions below.`
        : rating.reason, cite: [NET_CITE] },
      { label: "Published capacity", detail: `${tables.source}: ${tables.stages.length} stage(s), ${top.basis} basis${top.basis === "net" ? ", the deducted fan heat added back" : ""}.`, cite: [NET_CITE] },
      ...result.states.map((s) => ({ label: s.label, detail: `${s.airflowCfm.toLocaleString("en-US")} cfm, ${round(s.dryBulbF, 1)} °F db, ${round(s.wetBulbF, 1)} °F wb, ${round(s.relativeHumidityPct, 0)}% RH`, cite: [PSYCH_CITE] })),
      ...result.stages.map((s) => ({
        label: `Stage ${s.stage} at ${s.airflowCfm.toLocaleString("en-US")} cfm`,
        detail: s.availableTotalBtuh === null ? (s.reason ?? "not verified") : `available ${mbh(s.availableTotalBtuh)} total, ${mbh(s.availableSensibleBtuh)} sensible; needed ${mbh(s.requiredTotalBtuh)} total, ${mbh(s.requiredSensibleBtuh)} sensible`,
        cite: CITES,
      })),
      ...(dry?.modes ?? []).map((m) => ({
        label: `${m.label.charAt(0).toUpperCase()}${m.label.slice(1)}${modeRh == null ? "" : `, room at ${round(modeRh, 1)}% RH`}`,
        detail: m.totalBtuh === null ? (m.reason ?? "not verified") : `${mbh(m.totalBtuh)} total, ${mbh(m.sensibleBtuh)} sensible, ${mbh(m.latentBtuh)} latent${m.leaving ? `; air leaves at ${round(m.leaving.dryBulbF, 1)} °F db, ${round(m.leaving.wetBulbF, 1)} °F wb` : ""}`,
        cite: CITES,
      })),
      ...result.checks.flatMap((c) => c.status === "pass" && c.note && c.id === "cooling_latent"
        ? [{ label: "Moisture balance", detail: c.note, cite: CITES }] : []),
      { label: "Room humidity", detail: result.balance.note, cite: CITES },
      { label: "Review", detail: "Needs licensed review: a licensed mechanical engineer checks the loads, the table and this result before use.", cite: [] },
    ];
    const severity = (c: SelectionCheck): CalcIssue["severity"] => (c.status === "fail" ? "error" : "warning");
    const issues: CalcIssue[] = [
      ...result.checks.filter((c) => c.status !== "pass").map((c) => ({
        severity: severity(c),
        message: c.status === "fail" ? `${c.label} is short by ${mbh(-(c.marginBtuh ?? 0))}${c.note ? `: ${c.note}` : ""}.` : `${c.label} is not verified: ${c.note ?? "the published table does not cover this condition"}.`,
        cite: CITES,
        ...(unit.elementId ? { elementIds: [unit.elementId] } : {}),
      })),
      ...result.issues.map((message) => ({ severity: "warning" as const, message, cite: CITES })),
    ];
    return { values, steps, issues, detail: { unit: unit.label, source: tables.source, ...result } };
  },
});

function mbh(btuh: number | null): string {
  if (btuh === null) return "not known";
  return `${round(btuh / 1000, 1).toFixed(1)} MBH`;
}

export const UNIT_SELECTION_CALCS = [unitSelectionCalc] as const;
