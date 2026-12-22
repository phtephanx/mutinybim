// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { defineCalc, type CalcIssue, type CalcOutput, type CalcStep, type CalcValue } from "@permitzip/bim-calc";
import { asElementId, leafSpaceIndex, siteOf, spacesOfZone, zonesServedBy, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import {
  DEFAULT_COOLING_SUPPLY_DELTA_T_C,
  DEFAULT_HEATING_SUPPLY_DELTA_T_C,
  evaluateAnalyticalDesignDaySpaces,
  unitCoolingPeak,
  type UnitCoolingPeak,
  extractThermalEnvelopeAndAssumptions,
  type ThermalAirflowGovernor,
} from "@permitzip/bim-pack-thermal";
import { evaluateUnitCoolingLoad, unitsServingSpaces } from "./unit-cooling";

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

export interface DesignDaySpaceLoadRow {
  readonly spaceId: ElementId;
  readonly number: string;
  readonly name: string;
  readonly floorAreaFt2: number;
  readonly isConvex: boolean;
  readonly underReturnPlenum: boolean;
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly coolingTotalBtuh: number;
  readonly heatingTotalBtuh: number;
  /** Highest simultaneous room sensible plus latent load before ventilation or fan heat. */
  readonly roomCoolingPeak: IncompleteUnitLoadRow["roomPeak"];
  /** The room's peak sensible cooling load without outdoor air: what sizes its cooling airflow. */
  readonly roomCoolingSensibleBtuh: number;
  /** The room's peak heat loss without outdoor air: what sizes its heating airflow. */
  readonly roomHeatingBtuh: number;
  readonly supplyCfm: number;
  /** Which airflow is the largest: cooling, heating or the outdoor air minimum. */
  readonly airflowGovernedBy: ThermalAirflowGovernor;
  readonly oaCfm: number;
  readonly peakCoolingConditionId: string;
  readonly peakHeatingConditionId: string;
  readonly components: {
    readonly envelopeBtuh: number;
    readonly glazingSolarBtuh: number;
    readonly glazingConductionBtuh: number;
    readonly peopleSensibleBtuh: number;
    readonly peopleLatentBtuh: number;
    readonly lightingBtuh: number;
    readonly equipmentBtuh: number;
    readonly ventilationSensibleBtuh: number;
    readonly ventilationLatentBtuh: number;
    readonly infiltrationBtuh: number;
  };
  /** What makes up the heating load. */
  readonly heatingComponents: {
    readonly envelopeBtuh: number;
    readonly glazingBtuh: number;
    readonly groundBtuh: number;
    readonly infiltrationBtuh: number;
    readonly ventilationBtuh: number;
  };
}

/** One unit's cooling load at its own peak hour: every room it serves at that hour, its outdoor air and its fan's heat. */
export interface UnitPeakLoadRow {
  readonly unitId: ElementId;
  readonly mark: string;
  readonly spaceIds: readonly ElementId[];
  readonly conditionId: string;
  /** Solar hour, 0 to 24. */
  readonly hour: number;
  readonly roomSensibleBtuh: number;
  readonly roomLatentBtuh: number;
  /** After any energy recovery. */
  readonly outdoorAirSensibleBtuh: number;
  readonly outdoorAirLatentBtuh: number;
  readonly fanHeatBtuh: number;
  readonly sensibleBtuh: number;
  readonly latentBtuh: number;
  readonly totalBtuh: number;
  /** Sum of individual room peaks, which may occur at different hours. */
  readonly sumOfRoomPeaksBtuh: number;
  readonly supplyCfm: number;
  readonly outdoorAirCfm: number;
  /** Air entering the unit before relief. Only the remainder reaches the mixer. */
  readonly returnAirCfm: number;
  readonly reliefAirCfm: number;
  /** An open return assumes room conditions and omits plenum heat pickup. */
  readonly openReturn: boolean;
  /** Nameplate reference. Net ratings and nominal tonnage do not establish design capacity. */
  readonly ratedBtuh: number | null;
  readonly ratedFrom: "net_rating" | "nominal_tons" | null;
  /** True when at least one fan input uses a default (600 Pa or 62% efficiency). */
  readonly fanAssumed: boolean;
}

export interface IncompleteUnitLoadRow {
  readonly unitId: string;
  readonly mark: string;
  readonly spaceIds: readonly string[];
  readonly reason: string;
  /** Same-hour room demand only. Excludes ventilation and fan heat. */
  readonly roomPeak: {
    readonly conditionId: string;
    readonly hour: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly totalBtuh: number;
  } | null;
}

export interface DesignDayLoadsDetail {
  readonly siteLabel: string;
  readonly barometricPressurePa: number;
  readonly designConditionsEvaluated: readonly string[];
  /** The supply air the room airflows assume. Not the output of a selected unit. */
  readonly supplyAirAssumption: { readonly coolingDeltaTF: number; readonly heatingDeltaTF: number };
  readonly spaces: readonly DesignDaySpaceLoadRow[];
  /** One row per unit whose rooms were all evaluated. */
  readonly units: readonly UnitPeakLoadRow[];
  readonly incompleteUnits: readonly IncompleteUnitLoadRow[];
  readonly totals: {
    readonly coolingSensibleBtuh: number;
    readonly coolingLatentBtuh: number;
    readonly coolingTotalBtuh: number;
    readonly coolingTons: number;
    readonly heatingTotalBtuh: number;
    readonly supplyCfm: number;
    readonly oaCfm: number;
    readonly floorAreaFt2: number;
    readonly ft2PerTon: number | null;
  };
  readonly envelope: {
    readonly watertightCount: number;
    readonly spaceCount: number;
    readonly nonConvexSpaceIds: readonly ElementId[];
    readonly exteriorWallAreaFt2: number;
    readonly wwrPct: number;
  };
}

const input = z.object({
  space_ids: z.array(z.string()).optional().describe("Optional list of space IDs to evaluate (defaults to all conditioned spaces in the model)."),
  unit_id: z.string().optional().describe("Optional HVAC unit ID to scope loads to spaces in zones served by that unit."),
  indoor_cooling_f: z.number().optional().describe("Indoor cooling setpoint (°F). Defaults to 75 °F."),
  indoor_heating_f: z.number().optional().describe("Indoor heating setpoint (°F). Defaults to 70 °F."),
  indoor_rh_pct: z.number().min(10).max(90).optional().describe("Indoor design relative humidity (%). Defaults to 50%."),
  supply_delta_t_f: z.number().min(5).max(35).optional().describe("Room air less supply air in cooling (°F). Sizes room airflow, not the load. Defaults to 20 °F (55 °F supply into a 75 °F room). Packaged units often supply 60 to 62 °F: use 13 to 15."),
  heating_supply_delta_t_f: z.number().min(5).max(90).optional().describe("Supply air less room air in heating (°F). Sizes room airflow, not the load. Defaults to 34 °F (104 °F supply into a 70 °F room)."),
  infiltration_ach: z.number().min(0).max(5).optional().describe("Design infiltration rate override (ACH). Omit to use per-space authored/ASHRAE values."),
  include_unconditioned: z.boolean().optional().describe("Include spaces outside any thermal/ventilation zone (default false when zones exist)."),
});

/** The rooms and units on the design days: the calculation, the script and the load report all read this. */
export function runDesignDayLoads(model: ModelState, args: z.output<typeof input>): CalcOutput<DesignDayLoadsDetail> {
  const site = siteOf(model);
  const allConds = site.designConditions ?? [];

  // An explicit empty selection must not turn into a whole-model write.
  // Use the same leaf rooms as the boundary extractor and sheet schedules.
  const leaves = leafSpaceIndex(model.elements);
  let allowedIds: Set<string> | null = null;
  if (args.space_ids !== undefined) {
    allowedIds = new Set(args.space_ids.flatMap((id) => leaves(asElementId(id))));
  }
  if (args.unit_id !== undefined || (!allowedIds && !args.include_unconditioned)) {
    const zones = args.unit_id !== undefined
      ? zonesServedBy(model.elements, asElementId(args.unit_id))
      : Object.values(model.elements).filter((el) => el.kind === "zone" && (el.purpose === "thermal" || el.purpose === "ventilation"));
    const zonedSpaces = new Set(zones.flatMap((z) => spacesOfZone(model.elements, z.id).flatMap((s) => leaves(s.id))));
    if (allowedIds) {
      for (const id of allowedIds) if (!zonedSpaces.has(asElementId(id))) allowedIds.delete(id);
    } else if (args.unit_id !== undefined || zonedSpaces.size > 0) allowedIds = zonedSpaces;
  }

  const evaluated = evaluateAnalyticalDesignDaySpaces({
    model,
    allowedSpaceIds: allowedIds,
    ...(args.indoor_cooling_f !== undefined ? { indoorCoolingTempC: ((args.indoor_cooling_f - 32) * 5) / 9 } : {}),
    ...(args.indoor_heating_f !== undefined ? { indoorHeatingTempC: ((args.indoor_heating_f - 32) * 5) / 9 } : {}),
    ...(args.indoor_rh_pct !== undefined ? { indoorRelativeHumidity: args.indoor_rh_pct / 100 } : {}),
    ...(args.supply_delta_t_f !== undefined ? { supplyAirDeltaTC: (args.supply_delta_t_f * 5) / 9 } : {}),
    ...(args.heating_supply_delta_t_f !== undefined ? { supplyAirHeatingDeltaTC: (args.heating_supply_delta_t_f * 5) / 9 } : {}),
    ...(args.infiltration_ach !== undefined ? { infiltrationAch: args.infiltration_ach } : {}),
    // Design outdoor air is the evaluator's default: the governing ventilation result (Voz) from the
    // registered outdoor-air reader, the same figure the EnergyPlus export writes for each zone.
  });

  const boundariesBySpace = new Map(evaluated.boundaries.spaces.map((s) => [s.spaceId, s]));
  const toBtuh = (w: number) => round2(convert(w, "W", "Btu/h"));

  const peakRow = (peak: UnitCoolingPeak | null): IncompleteUnitLoadRow["roomPeak"] => peak ? {
    conditionId: peak.conditionId,
    hour: peak.hour,
    sensibleBtuh: toBtuh(peak.sensibleW),
    latentBtuh: toBtuh(peak.latentW),
    totalBtuh: toBtuh(peak.totalW),
  } : null;

  const rows: DesignDaySpaceLoadRow[] = evaluated.spaces.map((spRes) => {
    const spaceEl = model.elements[spRes.spaceId];
    const spBounds = boundariesBySpace.get(spRes.spaceId);
    const number = spaceEl?.kind === "space" ? spaceEl.number : "";
    const name = spaceEl?.kind === "space" ? spaceEl.name : spRes.spaceId;
    return {
      spaceId: spRes.spaceId,
      number,
      name,
      floorAreaFt2: round2(convert(spBounds?.floorAreaM2 ?? 0, "m2", "ft2")),
      isConvex: spBounds?.isConvex ?? true,
      underReturnPlenum: spBounds?.surfaces.some((s) => s.category === "ceiling" && s.adjacency.kind === "surface" && boundariesBySpace.get(s.adjacency.adjacentSpaceId)?.spaceRole === "plenum") ?? false,
      coolingSensibleBtuh: toBtuh(spRes.coolingSensibleW),
      coolingLatentBtuh: toBtuh(spRes.coolingLatentW),
      coolingTotalBtuh: toBtuh(spRes.coolingTotalW),
      heatingTotalBtuh: toBtuh(spRes.heatingTotalW),
      // The peak with design outdoor air can occur on a different day.
      // Reuse the hourly block calculation rather than subtracting ventilation at that peak.
      roomCoolingPeak: peakRow(unitCoolingPeak({ rooms: [spRes], outdoorAirM3PerS: 0, fanHeatW: 0 })),
      roomCoolingSensibleBtuh: toBtuh(spRes.airflowBasis.roomCoolingSensibleW),
      roomHeatingBtuh: toBtuh(spRes.airflowBasis.roomHeatingW),
      supplyCfm: round2(convert(spRes.supplyAirflowM3PerS, "m3/s", "cfm")),
      airflowGovernedBy: spRes.airflowBasis.governedBy,
      oaCfm: round2(convert(spRes.outdoorAirM3PerS, "m3/s", "cfm")),
      peakCoolingConditionId: spRes.peakCoolingConditionId,
      peakHeatingConditionId: spRes.peakHeatingConditionId,
      components: {
        envelopeBtuh: toBtuh(spRes.components.envelopeW),
        glazingSolarBtuh: toBtuh(spRes.components.glazingSolarW),
        glazingConductionBtuh: toBtuh(spRes.components.glazingConductionW),
        peopleSensibleBtuh: toBtuh(spRes.components.peopleSensibleW),
        peopleLatentBtuh: toBtuh(spRes.components.peopleLatentW),
        lightingBtuh: toBtuh(spRes.components.lightingW),
        equipmentBtuh: toBtuh(spRes.components.equipmentW),
        ventilationSensibleBtuh: toBtuh(spRes.components.ventilationSensibleW),
        ventilationLatentBtuh: toBtuh(spRes.components.ventilationLatentW),
        infiltrationBtuh: toBtuh(spRes.components.infiltrationW),
      },
      heatingComponents: {
        envelopeBtuh: toBtuh(spRes.heatingComponents.envelopeW),
        glazingBtuh: toBtuh(spRes.heatingComponents.glazingW),
        groundBtuh: toBtuh(spRes.heatingComponents.groundW),
        infiltrationBtuh: toBtuh(spRes.heatingComponents.infiltrationW),
        ventilationBtuh: toBtuh(spRes.heatingComponents.ventilationW),
      },
    };
  });

  const evaluatedIds = new Set<string>(evaluated.spaces.map((s) => s.spaceId));
  const incompleteUnits: IncompleteUnitLoadRow[] = [];
  const units: UnitPeakLoadRow[] = unitsServingSpaces(model.elements, evaluatedIds).flatMap((served): UnitPeakLoadRow[] => {
    const check = evaluateUnitCoolingLoad(model.elements, { served, spaces: evaluated.spaces, multiZone: null });
    const { load, roomPeak } = check;
    if (!load) {
      incompleteUnits.push({
        unitId: served.unit.id,
        mark: served.unit.mark || served.unit.id,
        spaceIds: served.spaceIds,
        reason: check.reason,
        roomPeak: peakRow(roomPeak),
      });
      return [];
    }
    const { peak } = load;
    return [{
      unitId: served.unit.id,
      mark: served.unit.mark || served.unit.id,
      spaceIds: served.spaceIds,
      conditionId: peak.conditionId,
      hour: peak.hour,
      roomSensibleBtuh: toBtuh(peak.roomSensibleW),
      roomLatentBtuh: toBtuh(peak.roomLatentW),
      outdoorAirSensibleBtuh: toBtuh(peak.outdoorAirSensibleW),
      outdoorAirLatentBtuh: toBtuh(peak.outdoorAirLatentW),
      fanHeatBtuh: toBtuh(peak.fanHeatW),
      sensibleBtuh: toBtuh(peak.sensibleW),
      latentBtuh: toBtuh(peak.latentW),
      totalBtuh: toBtuh(peak.totalW),
      sumOfRoomPeaksBtuh: toBtuh(load.sumOfRoomPeaksW),
      supplyCfm: round2(load.supplyCfm),
      outdoorAirCfm: round2(load.outdoorAirCfm),
      returnAirCfm: round2(load.returnAirCfm),
      reliefAirCfm: round2(load.reliefAirCfm),
      openReturn: load.openReturn,
      ratedBtuh: load.ratedW === null ? null : toBtuh(load.ratedW),
      ratedFrom: load.ratedFrom,
      fanAssumed: load.fanAssumed,
    }];
  });

  const totals = rows.reduce(
    (acc, r) => ({
      coolingSensibleBtuh: round2(acc.coolingSensibleBtuh + r.coolingSensibleBtuh),
      coolingLatentBtuh: round2(acc.coolingLatentBtuh + r.coolingLatentBtuh),
      coolingTotalBtuh: round2(acc.coolingTotalBtuh + r.coolingTotalBtuh),
      heatingTotalBtuh: round2(acc.heatingTotalBtuh + r.heatingTotalBtuh),
      supplyCfm: round2(acc.supplyCfm + r.supplyCfm),
      oaCfm: round2(acc.oaCfm + r.oaCfm),
      floorAreaFt2: round2(acc.floorAreaFt2 + r.floorAreaFt2),
    }),
    { coolingSensibleBtuh: 0, coolingLatentBtuh: 0, coolingTotalBtuh: 0, heatingTotalBtuh: 0, supplyCfm: 0, oaCfm: 0, floorAreaFt2: 0 },
  );
  const coolingTons = round2(totals.coolingTotalBtuh / 12000);
  const ft2PerTon = coolingTons > 0 ? round2(totals.floorAreaFt2 / coolingTons) : null;
  const nonConvexSpaceIds = evaluated.boundaries.spaces.filter((s) => !s.isConvex).map((s) => s.spaceId);
  const watertightCount = evaluated.boundaries.spaces.filter((s) => s.watertight).length;

  const coolingDeltaTF = args.supply_delta_t_f ?? Math.round(DEFAULT_COOLING_SUPPLY_DELTA_T_C * 18) / 10;
  const heatingDeltaTF = args.heating_supply_delta_t_f ?? Math.round(DEFAULT_HEATING_SUPPLY_DELTA_T_C * 18) / 10;

  const detail: DesignDayLoadsDetail = {
    siteLabel: site.location?.label ?? "Default site",
    barometricPressurePa: Math.round(evaluated.barometricPa),
    designConditionsEvaluated: [...evaluated.activeCooling, ...evaluated.activeHeating].map((c) => c.id),
    supplyAirAssumption: { coolingDeltaTF, heatingDeltaTF },
    spaces: rows,
    units,
    incompleteUnits,
    totals: { ...totals, coolingTons, ft2PerTon },
    envelope: {
      watertightCount,
      spaceCount: evaluated.boundaries.spaces.length,
      nonConvexSpaceIds,
      exteriorWallAreaFt2: round2(convert(evaluated.boundaries.totals.exteriorWallGrossAreaM2, "m2", "ft2")),
      wwrPct: round2((evaluated.boundaries.totals.wwr ?? 0) * 100),
    },
  };

  const values: CalcValue[] = [
    { key: "cooling_total_btuh", label: "Sum of room cooling peaks", value: totals.coolingTotalBtuh, unit: "Btu/h", cite: [] },
    { key: "cooling_tons", label: "Sum of room cooling peaks in tons", value: coolingTons, unit: "ton_r", cite: [] },
    { key: "cooling_sensible_btuh", label: "Sensible loads at room peaks", value: totals.coolingSensibleBtuh, unit: "Btu/h", cite: [] },
    { key: "cooling_latent_btuh", label: "Latent loads at room peaks", value: totals.coolingLatentBtuh, unit: "Btu/h", cite: [] },
    { key: "heating_total_btuh", label: "Sum of room heating peaks", value: totals.heatingTotalBtuh, unit: "Btu/h", cite: [] },
    { key: "supply_cfm", label: "Total design supply airflow", value: totals.supplyCfm, unit: "cfm", cite: [] },
    { key: "supply_delta_t_f", label: "Assumed cooling supply air difference", value: coolingDeltaTF, unit: "delta_degF", cite: [] },
    { key: "heating_supply_delta_t_f", label: "Assumed heating supply air difference", value: heatingDeltaTF, unit: "delta_degF", cite: [] },
    { key: "ft2_per_ton", label: "Cooling intensity", value: ft2PerTon, unit: null, cite: [] },
    { key: "space_count", label: "Spaces evaluated", value: rows.length, unit: null, cite: [] },
  ];

  const steps: CalcStep[] = rows.map((r) => ({
    label: `${r.number ? `${r.number} ` : ""}${r.name}`,
    detail: `Cool ${Math.round(r.coolingTotalBtuh)} Btu/h (${Math.round(r.coolingSensibleBtuh)} S + ${Math.round(r.coolingLatentBtuh)} L), Heat ${Math.round(r.heatingTotalBtuh)} Btu/h, Supply ${Math.round(r.supplyCfm)} cfm from ${r.airflowGovernedBy === "cooling" ? `${Math.round(r.roomCoolingSensibleBtuh)} Btu/h room sensible at ${Math.round(coolingDeltaTF)} °F` : r.airflowGovernedBy === "heating" ? `${Math.round(r.roomHeatingBtuh)} Btu/h room heat loss at ${Math.round(heatingDeltaTF)} °F` : "the outdoor air minimum"} [${r.peakCoolingConditionId}]`,
    cite: [],
  }));
  for (const u of units) {
    steps.push({
      label: `${u.mark} at its own peak hour`,
      detail: `${Math.round(u.totalBtuh)} Btu/h at hour ${u.hour} [${u.conditionId}]: rooms ${Math.round(u.roomSensibleBtuh + u.roomLatentBtuh)} + outdoor air ${Math.round(u.outdoorAirSensibleBtuh + u.outdoorAirLatentBtuh)} + fan ${Math.round(u.fanHeatBtuh)}${u.ratedBtuh === null ? "; the unit gives no rated capacity" : `, nameplate ${Math.round(u.ratedBtuh)} Btu/h for reference only`}`,
      cite: [],
    });
  }

  const issues: CalcIssue[] = incompleteUnits.map((u) => ({
    severity: "warning", message: `${u.mark} coil load incomplete. ${u.reason}`, cite: [],
  }));
  for (const u of units) {
    if (u.openReturn) {
      issues.push({ severity: "info", message: `${u.mark} assumes room conditions at the open return. Verify the return path and any ceiling plenum heat pickup separately.`, cite: [] });
    }
    if (u.ratedBtuh !== null) {
      issues.push({ severity: "warning", message: `${u.mark}: verify total and sensible capacity at design conditions. The nameplate rating is for reference only.`, cite: [] });
    }
  }
  if (allConds.length === 0) {
    issues.push({ severity: "warning", message: "No site design conditions authored; evaluated with default ASHRAE summer/winter design day.", cite: [] });
  }
  if (nonConvexSpaceIds.length > 0) {
    issues.push({ severity: "warning", message: `${nonConvexSpaceIds.length} non-convex space(s) (${nonConvexSpaceIds.join(", ")}) — check solar interior distribution before full EnergyPlus run.`, cite: [] });
  }
  const underPlenum = rows.filter((r) => r.underReturnPlenum);
  if (underPlenum.length > 0) {
    issues.push({ severity: "info", message: `${underPlenum.map((r) => `${r.number} ${r.name}`.trim()).join(", ")}: under a return plenum. This method counts lighting in the room and omits the return path. Check the EnergyPlus paths and heat pickup separately (hvacSystems[].returnPlenums). Do not add the same lighting load twice.`, cite: [] });
  }
  if (rows.length === 0) {
    issues.push({ severity: "error", message: "No spaces matched the design-day load scope.", cite: [] });
  }

  return { values, steps, issues, detail };
}

export const thermalDesignDayLoadsCalc = defineCalc({
  id: "mech.thermal_design_day_loads",
  version: "1.3.0",
  domain: "mechanical",
  title: "Design-day HVAC heating & cooling loads (ASHRAE heat-balance reference)",
  summary:
    "Computes room design-day heating and cooling peaks, their sums and supply airflow at a specified room-to-supply temperature difference. Reports a preliminary coincident coil load only with a verified outdoor air path, airflow and design states. Otherwise reports what is missing and the simultaneous room load when available. Nameplate ratings do not establish capacity at design conditions.",
  codeFamily: null,
  needsModel: true,
  input,
  example: { indoor_cooling_f: 75, indoor_heating_f: 70 },
  run: (args, ctx) =>
    ctx.model
      ? runDesignDayLoads(ctx.model, args)
      : { values: [], steps: [], issues: [{ severity: "error", message: "Design-day loads calculation requires a model.", cite: [] }], detail: null },
});

const envelopeSummaryInput = z.object({
  source_precision: z.boolean().optional().describe("Keep source precision for SI assembly areas and U-values, airflows and setpoints used in later calculations."),
  space_ids: z.array(z.string().min(1)).optional().describe("Restrict envelope & load assumptions summary to specific space ids."),
  unit_id: z.string().min(1).optional().describe("Restrict summary to spaces served by a mechanical unit."),
  indoor_cooling_f: z.number().optional().describe("Default indoor cooling setpoint (°F). Defaults to 75 °F."),
  indoor_heating_f: z.number().optional().describe("Default indoor heating setpoint (°F). Defaults to 70 °F."),
  code_basis: z.enum(["ashrae_90_1_2019", "iecc_2021"]).optional().describe("Code the compliance column checks against. Defaults to ASHRAE 90.1-2019; iecc_2021 uses IECC 2021 Tables C402.1.4 and C402.4."),
  occupancy: z.enum(["group_r", "all_other"]).optional().describe("IECC column: residential Group R or all other occupancies (default all_other)."),
  climate_zone: z.string().min(1).optional().describe("Check against this climate zone instead of the site's (reported as an override)."),
  framed_wall_class: z.enum(["metal_building", "metal_framed", "wood_framed_and_other"]).optional().describe("IECC wall row for walls that are not mass walls (default wood_framed_and_other)."),
  roof_class: z.enum(["insulation_above_deck", "metal_building", "attic_and_other"]).optional().describe("IECC roof row (default insulation_above_deck)."),
  daylight_responsive_controls: z.boolean().optional().describe("The building has daylight-responsive controls (IECC C402.4.1.1: 40 % WWR in climate zones 0 to 6)."),
});

export const buildingEnvelopeSummaryCalc = defineCalc({
  id: "mech.building_envelope_summary",
  version: "1.1.0",
  domain: "mechanical",
  title: "Building envelope & HVAC load basis summary (ASHRAE 90.1 / IECC 2021 + EnergyPlus 26.1)",
  summary:
    "Extracts the complete EnergyPlus 26.1-synced building envelope assembly schedule (walls, roofs, slabs, windows, doors, U-factor, R-eff, SHGC, prescriptive checks against ASHRAE 90.1-2019 or IECC 2021 C402 by climate zone), cardinal orientation WWR breakdown, and per-space internal load/infiltration/ventilation assumptions. Reports the climate zone's source and warns when it is estimated or assumed.",
  codeFamily: null,
  needsModel: true,
  input: envelopeSummaryInput,
  example: { indoor_cooling_f: 75, indoor_heating_f: 70 },
  run: (args, ctx) => {
    const model = ctx.model;
    if (!model) {
      return { values: [], steps: [], issues: [{ severity: "error", message: "Building envelope summary requires a model.", cite: [] }], detail: null };
    }
    let spaceIds: ReadonlySet<string> | undefined;
    if (args.space_ids && args.space_ids.length > 0) {
      spaceIds = new Set(args.space_ids);
    } else if (args.unit_id) {
      const served = zonesServedBy(model.elements, args.unit_id as ElementId);
      spaceIds = new Set(served.flatMap((z) => spacesOfZone(model.elements, z.id).map((s) => s.id)));
    }
    const report = extractThermalEnvelopeAndAssumptions(model, {
      ...(args.source_precision !== undefined ? { sourcePrecision: args.source_precision } : {}),
      ...(spaceIds ? { spaceIds } : {}),
      ...(args.indoor_cooling_f !== undefined ? { coolingSetpointC: ((args.indoor_cooling_f - 32) * 5) / 9 } : {}),
      ...(args.indoor_heating_f !== undefined ? { heatingSetpointC: ((args.indoor_heating_f - 32) * 5) / 9 } : {}),
      ...(args.code_basis !== undefined ? { codeBasis: args.code_basis } : {}),
      ...(args.occupancy !== undefined ? { occupancy: args.occupancy } : {}),
      ...(args.climate_zone !== undefined ? { climateZone: args.climate_zone } : {}),
      ...(args.framed_wall_class !== undefined ? { framedWallClass: args.framed_wall_class } : {}),
      ...(args.roof_class !== undefined ? { roofClass: args.roof_class } : {}),
      ...(args.daylight_responsive_controls !== undefined ? { daylightResponsiveControls: args.daylight_responsive_controls } : {}),
    });
    const basis = report.simulationBasis.codeLimits;

    const values: CalcValue[] = [
      { key: "gross_ext_wall_ft2", label: "Gross exterior wall area", value: report.totals.grossExteriorWallFt2, unit: "ft2", cite: [] },
      { key: "glazing_ft2", label: "Exterior glazing area", value: report.totals.glazingFt2, unit: "ft2", cite: [] },
      { key: "overall_wwr_pct", label: "Window-to-wall ratio (WWR)", value: report.totals.overallWwrPct, unit: null, cite: [] },
      { key: "roof_ft2", label: "Exposed roof area", value: report.totals.roofFt2, unit: "ft2", cite: [] },
      { key: "ground_slab_ft2", label: "Ground slab area", value: report.totals.groundSlabFt2, unit: "ft2", cite: [] },
      { key: "total_ua_btuh_per_f", label: "Total envelope UA", value: report.totals.totalUaBtuhPerF, unit: null, cite: [] },
      { key: "assembly_count", label: "Envelope assembly rows", value: report.assemblies.length, unit: null, cite: [] },
    ];

    const steps: CalcStep[] = report.assemblies.map((a) => ({
      label: `${a.category}: ${a.assemblyName}`,
      detail: `${Math.round(a.grossAreaFt2)} ft² gross (${Math.round(a.netAreaFt2)} ft² net), U=${a.uValueIp.toFixed(3)}, R-${a.rValueIp.toFixed(1)}${a.shgc !== undefined ? `, SHGC=${a.shgc.toFixed(2)}` : ""} [${a.epConstructionName}] — ${a.compliance} (${a.codeLimit}, ${basis.label})`,
      cite: [],
    }));

    const issues: CalcIssue[] = [];
    if (report.simulationBasis.climateZoneWarning) {
      issues.push({ severity: "warning", message: report.simulationBasis.climateZoneWarning, cite: [] });
    }
    if (report.compiled.defaultDesignDays) {
      issues.push({
        severity: "warning",
        message: `The site has no design conditions: loads use the generic design days (winter -10 °C / 14 °F), not climate zone ${report.simulationBasis.climateZone}. Add site.designConditions before trusting heating or cooling loads.`,
        cite: [],
      });
    }
    for (const w of report.warnings) {
      if (w.startsWith("IECC 2021") || w.startsWith("ASHRAE 90.1 has no row")) issues.push({ severity: "warning", message: w, cite: [] });
    }
    if (!report.totals.wwrCompliant) {
      issues.push({
        severity: "warning",
        message: `Overall vertical fenestration WWR (${report.totals.overallWwrPct.toFixed(1)}%) exceeds the ${basis.label} prescriptive ${report.totals.maxWwrPct}% limit (${basis.clauses.wwr}).`,
        cite: [],
      });
    }
    if (report.totals.exceedsCount > 0) {
      issues.push({
        severity: "warning",
        message: `${report.totals.exceedsCount} envelope assembly row(s) exceed ${basis.label} Climate Zone ${report.simulationBasis.climateZone} prescriptive limits.`,
        cite: [],
      });
    }
    if (report.totals.defaultCount > 0) {
      issues.push({
        severity: "info",
        message: `${report.totals.defaultCount} envelope assembly row(s) are using ASHRAE default constructions in EnergyPlus ${report.simulationBasis.epJsonVersion}; author U-factor/R-value/SHGC on those types to override.`,
        cite: [],
      });
    }

    return {
      values,
      steps,
      issues,
      detail: {
        assemblies: report.assemblies,
        byOrientation: report.byOrientation,
        surfaces: report.surfaces,
        totals: report.totals,
        spaceAssumptions: report.spaceAssumptions,
        simulationBasis: report.simulationBasis,
        warnings: report.warnings,
      },
    };
  },
});

export const THERMAL_DESIGN_DAY_CALCS = [thermalDesignDayLoadsCalc, buildingEnvelopeSummaryCalc] as const;
