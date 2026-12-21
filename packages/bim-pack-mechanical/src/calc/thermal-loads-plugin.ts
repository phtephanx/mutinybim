// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { defineCalc, type CalcIssue, type CalcStep, type CalcValue } from "@permitzip/bim-calc";
import { siteOf, spacesOfZone, zonesServedBy, type ElementId } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import {
  evaluateAnalyticalDesignDaySpaces,
  extractThermalEnvelopeAndAssumptions,
} from "@permitzip/bim-pack-thermal";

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
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly coolingTotalBtuh: number;
  readonly heatingTotalBtuh: number;
  readonly supplyCfm: number;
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
}

export interface DesignDayLoadsDetail {
  readonly siteLabel: string;
  readonly barometricPressurePa: number;
  readonly designConditionsEvaluated: readonly string[];
  readonly spaces: readonly DesignDaySpaceLoadRow[];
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
  supply_delta_t_f: z.number().min(5).max(35).optional().describe("Cooling supply air ΔT (°F). Defaults to 20 °F."),
  infiltration_ach: z.number().min(0).max(5).optional().describe("Design infiltration rate override (ACH). Omit to use per-space authored/ASHRAE values."),
  include_unconditioned: z.boolean().optional().describe("Include spaces outside any thermal/ventilation zone (default false when zones exist)."),
});

export const thermalDesignDayLoadsCalc = defineCalc({
  id: "mech.thermal_design_day_loads",
  version: "1.0.1",
  domain: "mechanical",
  title: "Design-day HVAC heating & cooling loads (ASHRAE heat-balance reference)",
  summary:
    "Computes per-space and building peak cooling (sensible, latent, total Btu/h & tons), peak heating (Btu/h), and supply airflow (CFM) across all site design days (RTU DB, DOAS peak enthalpy, winter 99.6%) from #304 3D analytical space boundaries, site ISA barometric pressure, ASHRAE clear-sky solar, ASHRAE 90.1 internal loads, and 62.1 outdoor air.",
  codeFamily: null,
  needsModel: true,
  input,
  example: { indoor_cooling_f: 75, indoor_heating_f: 70 },
  run: (args, ctx) => {
    const model = ctx.model;
    if (!model) {
      return { values: [], steps: [], issues: [{ severity: "error", message: "Design-day loads calculation requires a model.", cite: [] }], detail: null };
    }
    const site = siteOf(model);
    const allConds = site.designConditions ?? [];

    let allowedIds: Set<string> | null = null;
    if (args.space_ids && args.space_ids.length > 0) {
      allowedIds = new Set(args.space_ids);
    } else if (args.unit_id) {
      const served = zonesServedBy(model.elements, args.unit_id as ElementId);
      allowedIds = new Set(served.flatMap((z) => spacesOfZone(model.elements, z.id).map((s) => s.id)));
    } else if (!args.include_unconditioned) {
      const zonedSpaces = new Set<string>();
      for (const el of Object.values(model.elements)) {
        if (el.kind === "zone" && (el.purpose === "thermal" || el.purpose === "ventilation")) {
          for (const sp of spacesOfZone(model.elements, el.id)) zonedSpaces.add(sp.id);
        }
      }
      if (zonedSpaces.size > 0) allowedIds = zonedSpaces;
    }

    const evaluated = evaluateAnalyticalDesignDaySpaces({
      model,
      allowedSpaceIds: allowedIds,
      ...(args.indoor_cooling_f !== undefined ? { indoorCoolingTempC: ((args.indoor_cooling_f - 32) * 5) / 9 } : {}),
      ...(args.indoor_heating_f !== undefined ? { indoorHeatingTempC: ((args.indoor_heating_f - 32) * 5) / 9 } : {}),
      ...(args.indoor_rh_pct !== undefined ? { indoorRelativeHumidity: args.indoor_rh_pct / 100 } : {}),
      ...(args.supply_delta_t_f !== undefined ? { supplyAirDeltaTC: (args.supply_delta_t_f * 5) / 9 } : {}),
      ...(args.infiltration_ach !== undefined ? { infiltrationAch: args.infiltration_ach } : {}),
      // Design outdoor air is the evaluator's default: the governing ventilation result (Voz) from the
      // registered outdoor-air reader, the same figure the EnergyPlus export writes for each zone.
    });

    const boundariesBySpace = new Map(evaluated.boundaries.spaces.map((s) => [s.spaceId, s]));
    const toBtuh = (w: number) => round2(convert(w, "W", "Btu/h"));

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
        coolingSensibleBtuh: toBtuh(spRes.coolingSensibleW),
        coolingLatentBtuh: toBtuh(spRes.coolingLatentW),
        coolingTotalBtuh: toBtuh(spRes.coolingTotalW),
        heatingTotalBtuh: toBtuh(spRes.heatingTotalW),
        supplyCfm: round2(convert(spRes.supplyAirflowM3PerS, "m3/s", "cfm")),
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
      };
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

    const detail: DesignDayLoadsDetail = {
      siteLabel: site.location?.label ?? "Default site",
      barometricPressurePa: Math.round(evaluated.barometricPa),
      designConditionsEvaluated: [...evaluated.activeCooling, ...evaluated.activeHeating].map((c) => c.id),
      spaces: rows,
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
      { key: "cooling_total_btuh", label: "Peak cooling total", value: totals.coolingTotalBtuh, unit: "Btu/h", cite: [] },
      { key: "cooling_tons", label: "Peak cooling tonnage", value: coolingTons, unit: "ton_r", cite: [] },
      { key: "cooling_sensible_btuh", label: "Peak cooling sensible", value: totals.coolingSensibleBtuh, unit: "Btu/h", cite: [] },
      { key: "cooling_latent_btuh", label: "Peak cooling latent", value: totals.coolingLatentBtuh, unit: "Btu/h", cite: [] },
      { key: "heating_total_btuh", label: "Peak heating total", value: totals.heatingTotalBtuh, unit: "Btu/h", cite: [] },
      { key: "supply_cfm", label: "Total design supply airflow", value: totals.supplyCfm, unit: "cfm", cite: [] },
      { key: "ft2_per_ton", label: "Cooling intensity", value: ft2PerTon, unit: null, cite: [] },
      { key: "space_count", label: "Spaces evaluated", value: rows.length, unit: null, cite: [] },
    ];

    const steps: CalcStep[] = rows.map((r) => ({
      label: `${r.number ? `${r.number} ` : ""}${r.name}`,
      detail: `Cool ${Math.round(r.coolingTotalBtuh)} Btu/h (${Math.round(r.coolingSensibleBtuh)} S + ${Math.round(r.coolingLatentBtuh)} L), Heat ${Math.round(r.heatingTotalBtuh)} Btu/h, Supply ${Math.round(r.supplyCfm)} cfm [${r.peakCoolingConditionId}]`,
      cite: [],
    }));

    const issues: CalcIssue[] = [];
    if (allConds.length === 0) {
      issues.push({ severity: "warning", message: "No site design conditions authored; evaluated with default ASHRAE summer/winter design day.", cite: [] });
    }
    if (nonConvexSpaceIds.length > 0) {
      issues.push({ severity: "warning", message: `${nonConvexSpaceIds.length} non-convex space(s) (${nonConvexSpaceIds.join(", ")}) — check solar interior distribution before full EnergyPlus run.`, cite: [] });
    }
    if (rows.length === 0) {
      issues.push({ severity: "error", message: "No spaces matched the design-day load scope.", cite: [] });
    }

    return { values, steps, issues, detail };
  },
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
