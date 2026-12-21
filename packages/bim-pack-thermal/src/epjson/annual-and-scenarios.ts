// SPDX-License-Identifier: Apache-2.0

import { resolveSiteClimate } from "../climate";
import {
  MATERIAL_LAYER_SET_KEY,
  applyScenarioOverlay,
  elementsOfKind,
  orderedPartSections,
  paramValue,
  quantityDeltasBetween,
  siteOf,
  unitSystemOf,
  type Command,
  type EditBatchCommand,
  type ElementId,
  type ModelState,
  type ParamValue,
  type PartInstance,
  type PartSection,
  type PartTypeDefinition,
  type QuantityDeltaEvidence,
  type ScenarioOverlay,
} from "@permitzip/bim-kernel";
import { extractThermalEnvelopeAndAssumptions } from "../envelope-summary";
import { evaluateAnalyticalDesignDaySpaces } from "../solver/analytical-design-day";
import type { EpJsonCompileOptions } from "./compiler";
import { findBuiltInWeatherStation, type BuiltInWeatherStation } from "./weather-catalog";
export {
  DEFAULT_ANNUAL_METERS,
  DEFAULT_ANNUAL_SUMMARY_REPORTS,
  applyAnnualRunPeriodToEpJson,
  type AnnualRunPeriodOptions,
  type AnnualRunPeriodResult,
} from "./annual-run-period";

/**
 * Annual EnergyPlus 26.1.0 RunPeriod / meter configuration, annual output
 * parser (ABUPS / end-uses / monthly meters / unmet hours / EUI / cost), and
 * pure-model live `ScenarioOverlay` comparison engine with undoable
 * `batch_edits` apply commands.
 *
 * Pure TypeScript, zero Node-only imports.
 */

const M2_TO_FT2 = 10.763910416709722;
const KWH_TO_KBTU = 3.412141633127942;
const GJ_TO_KWH = 277.77777777777777;
const J_TO_KWH = 1 / 3_600_000;
const THERM_TO_KWH = 29.300111;

export const DEFAULT_ELECTRICITY_RATE_USD_PER_KWH = 0.14;
export const DEFAULT_GAS_RATE_USD_PER_THERM = 1.2;

function roundN(v: number, digits = 2): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------- annual results parser

export interface AnnualEndUseBreakdown {
  readonly heatingKwh: number;
  readonly coolingKwh: number;
  readonly lightingKwh: number;
  readonly equipmentKwh: number;
  readonly fansKwh: number;
  readonly pumpsKwh: number;
  readonly heatRejectionKwh: number;
  readonly waterSystemsKwh: number;
  readonly otherKwh: number;
  readonly electricityTotalKwh: number;
  readonly fuelTotalKwh: number;
}

export type TwelveMonthNumbers = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface AnnualEnergyReport {
  readonly totalSiteKwh: number;
  readonly totalSiteKbtu: number;
  readonly conditionedAreaM2: number;
  readonly siteEuiKbtuPerFt2Yr: number;
  readonly siteEuiKwhPerM2Yr: number;
  readonly unmetHeatingHours: number;
  readonly unmetCoolingHours: number;
  readonly endUses: AnnualEndUseBreakdown;
  readonly monthlyKwh: TwelveMonthNumbers;
  readonly peakDemandKw: number;
  readonly estimatedAnnualEnergyCostUsd: number;
  readonly source: "energyplus_json" | "energyplus_csv" | "analytical_estimate";
  readonly warnings: readonly string[];
}

export interface RawAnnualEnergyOutputs {
  readonly summaryJson?: unknown;
  readonly tabularCsv?: string;
  readonly meterCsv?: string;
}

export interface ParseAnnualEnergyOptions {
  readonly electricityRateUsdPerKwh?: number;
  readonly gasRateUsdPerTherm?: number;
}

function finiteNum(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v.replace(/,/g, "").trim();
    if (cleaned.length === 0) return fallback;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toTwelveMonths(values: readonly number[]): TwelveMonthNumbers {
  const out: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    out.push(roundN(Math.max(0, values[i] ?? 0), 2));
  }
  return out as unknown as TwelveMonthNumbers;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function unitScaleToKwh(headerOrUnit: string): number {
  const u = headerOrUnit.toLowerCase();
  if (u.includes("[gj]") || u.includes("(gj)") || /\bgj\b/.test(u)) return GJ_TO_KWH;
  if (u.includes("[mj]") || /\bmj\b/.test(u)) return 1 / 3.6;
  if (u.includes("[j]") || /\bjoules?\b/.test(u)) return J_TO_KWH;
  if (u.includes("[kbtu]") || /\bkbtu\b/.test(u)) return 1 / KWH_TO_KBTU;
  if (u.includes("[mwh]") || /\bmwh\b/.test(u)) return 1000;
  return 1; // kWh default
}

function parseMonthIndexFromLabel(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  const names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  for (let i = 0; i < 12; i += 1) {
    if (s.startsWith(names[i]!)) return i;
  }
  const mSlash = s.match(/^(\d{1,2})\//);
  if (mSlash) {
    const m = Number(mSlash[1]);
    if (m >= 1 && m <= 12) return m - 1;
  }
  return null;
}

function isDesignDayOrSizingTimestamp(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (/\d{1,2}:\d{2}/.test(s)) return true;
  if (/design\s*day|sizing|ann\s*(?:clg|htg)/i.test(s)) return true;
  return false;
}

/**
 * Parses EnergyPlus annual summary JSON (`eplustbl.json` / structured worker
 * output), tabular CSV (`eplustbl.csv`), and/or monthly meter CSV
 * (`eplusmtr.csv`) into a typed `AnnualEnergyReport`.
 */
export function parseAnnualEnergyResults(
  rawOutputs: RawAnnualEnergyOutputs | string | Record<string, unknown>,
  conditionedAreaM2: number,
  options: ParseAnnualEnergyOptions = {},
): AnnualEnergyReport {
  const elecRate = options.electricityRateUsdPerKwh ?? DEFAULT_ELECTRICITY_RATE_USD_PER_KWH;
  const gasRatePerKwh = (options.gasRateUsdPerTherm ?? DEFAULT_GAS_RATE_USD_PER_THERM) / THERM_TO_KWH;
  const areaM2 = Math.max(0.01, finiteNum(conditionedAreaM2, 0));
  const areaFt2 = areaM2 * M2_TO_FT2;
  const warnings: string[] = [];

  let summaryJson: unknown;
  let tabularCsv: string | undefined;
  let meterCsv: string | undefined;

  if (typeof rawOutputs === "string") {
    const trimmed = rawOutputs.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        summaryJson = JSON.parse(trimmed);
      } catch {
        warnings.push("Failed to parse JSON annual energy output string; attempting CSV fallback.");
        tabularCsv = rawOutputs;
      }
    } else if (/Date\/Time/i.test(trimmed) && /\[J\]|\[kWh\]/i.test(trimmed)) {
      meterCsv = rawOutputs;
    } else {
      tabularCsv = rawOutputs;
    }
  } else if (isPlainRecord(rawOutputs)) {
    if ("summaryJson" in rawOutputs || "tabularCsv" in rawOutputs || "meterCsv" in rawOutputs) {
      summaryJson = rawOutputs.summaryJson;
      tabularCsv = typeof rawOutputs.tabularCsv === "string" ? rawOutputs.tabularCsv : undefined;
      meterCsv = typeof rawOutputs.meterCsv === "string" ? rawOutputs.meterCsv : undefined;
    } else {
      summaryJson = rawOutputs;
    }
  }

  let totalSiteKwh = 0;
  let unmetHeatingHours = 0;
  let unmetCoolingHours = 0;
  let peakDemandKw = 0;
  const monthly = new Array<number>(12).fill(0);
  let hasSummaryMonthly = false;

  let heatingKwh = 0;
  let coolingKwh = 0;
  let lightingKwh = 0;
  let equipmentKwh = 0;
  let fansKwh = 0;
  let pumpsKwh = 0;
  let heatRejectionKwh = 0;
  let waterSystemsKwh = 0;
  let otherKwh = 0;
  let electricityTotalKwh = 0;
  let fuelTotalKwh = 0;

  let source: AnnualEnergyReport["source"] = "energyplus_json";

  // 1. Parse structured JSON (either direct worker schema or eplustbl.json-like structure)
  if (isPlainRecord(summaryJson)) {
    source = "energyplus_json";
    if (summaryJson.totalSiteKwh !== undefined) {
      totalSiteKwh = finiteNum(summaryJson.totalSiteKwh);
    } else if (summaryJson.totalSiteEnergyGJ !== undefined) {
      totalSiteKwh = finiteNum(summaryJson.totalSiteEnergyGJ) * GJ_TO_KWH;
    } else if (summaryJson.totalSiteKbtu !== undefined) {
      totalSiteKwh = finiteNum(summaryJson.totalSiteKbtu) / KWH_TO_KBTU;
    }

    unmetHeatingHours = finiteNum(summaryJson.unmetHeatingHours ?? summaryJson.timeSetpointNotMetHeatingHours, 0);
    unmetCoolingHours = finiteNum(summaryJson.unmetCoolingHours ?? summaryJson.timeSetpointNotMetCoolingHours, 0);
    peakDemandKw = finiteNum(summaryJson.peakDemandKw ?? summaryJson.peakElectricDemandKw, 0);

    if (Array.isArray(summaryJson.monthlyKwh)) {
      let sum = 0;
      for (let i = 0; i < Math.min(12, summaryJson.monthlyKwh.length); i += 1) {
        const val = finiteNum(summaryJson.monthlyKwh[i], 0);
        monthly[i] = val;
        sum += val;
      }
      if (sum > 0) hasSummaryMonthly = true;
    }

    const eu = isPlainRecord(summaryJson.endUses) ? summaryJson.endUses : undefined;
    if (eu) {
      heatingKwh = finiteNum(eu.heatingKwh ?? eu.heating, 0);
      coolingKwh = finiteNum(eu.coolingKwh ?? eu.cooling, 0);
      lightingKwh = finiteNum(eu.lightingKwh ?? eu.interiorLightingKwh ?? eu.lighting, 0);
      equipmentKwh = finiteNum(eu.equipmentKwh ?? eu.interiorEquipmentKwh ?? eu.equipment, 0);
      fansKwh = finiteNum(eu.fansKwh ?? eu.fans, 0);
      pumpsKwh = finiteNum(eu.pumpsKwh ?? eu.pumps, 0);
      heatRejectionKwh = finiteNum(eu.heatRejectionKwh ?? eu.heatRejection, 0);
      waterSystemsKwh = finiteNum(eu.waterSystemsKwh ?? eu.waterSystems, 0);
      otherKwh = finiteNum(eu.otherKwh ?? eu.other, 0);
      electricityTotalKwh = finiteNum(eu.electricityTotalKwh ?? eu.electricity, 0);
      fuelTotalKwh = finiteNum(eu.fuelTotalKwh ?? eu.naturalGasKwh ?? eu.fuel, 0);
    }
  }

  // 2. Parse EnergyPlus tabular CSV (`eplustbl.csv`)
  if (tabularCsv) {
    if (!summaryJson) source = "energyplus_csv";
    let section: "none" | "site_source" | "end_uses" | "unmet" | "monthly" = "none";
    let headers: string[] = [];
    let monthlyTableTitle = "";
    let skipDuplicateMonthlyTable = false;
    let seenMonthsInTable = new Set<number>();
    const seenMonthlyTableKeys = new Set<string>();
    const tabularMonthly = new Array<number>(12).fill(0);
    let hasTabularMonthly = false;

    for (const rawLine of tabularCsv.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        continue;
      }
      const upper = trimmed.toUpperCase();
      if (upper.includes("SITE AND SOURCE ENERGY")) {
        section = "site_source";
        headers = [];
        continue;
      }
      if (upper === "END USES" || upper.startsWith("END USES,")) {
        section = "end_uses";
        headers = [];
        continue;
      }
      if (!trimmed.startsWith(",") && (upper.includes("COMFORT AND SETPOINT NOT MET") || upper === "TIME SETPOINT NOT MET")) {
        section = "unmet";
        headers = [];
        continue;
      }
      if (
        upper.includes("END USE ENERGY CONSUMPTION") ||
        upper.includes("MONTHLY ELECTRICITY") ||
        upper.includes("MONTHLY NATURAL GAS") ||
        upper.includes("MONTHLY GAS") ||
        upper.includes("ENERGY METERS")
      ) {
        section = "monthly";
        headers = [];
        monthlyTableTitle = upper;
        skipDuplicateMonthlyTable = false;
        seenMonthsInTable = new Set<number>();
        continue;
      }

      const cells = splitCsvLine(trimmed);
      if (cells.length < 2) continue;

      if (section === "site_source") {
        if (headers.length === 0 && cells.some((c) => /total energy/i.test(c))) {
          headers = cells;
          continue;
        }
        const label = (cells[1] || cells[0] || "").toLowerCase();
        if (label.includes("total site energy")) {
          const valIdx = headers.findIndex((h) => /total energy/i.test(h));
          const idx = valIdx >= 0 ? valIdx : 2;
          const scale = unitScaleToKwh(headers[idx] ?? "[GJ]");
          const parsed = finiteNum(cells[idx], 0) * scale;
          if (parsed > 0 && totalSiteKwh === 0) totalSiteKwh = parsed;
        }
      } else if (section === "end_uses") {
        if (headers.length === 0 && cells.some((c) => /electricity/i.test(c))) {
          headers = cells;
          continue;
        }
        if (headers.length === 0) continue;
        const rowLabel = (cells[1] || cells[0] || "").toLowerCase();
        if (!rowLabel) continue;

        let rowElec = 0;
        let rowFuel = 0;
        let rowOther = 0;
        for (let c = 2; c < Math.min(cells.length, headers.length); c += 1) {
          const h = headers[c] ?? "";
          const hLower = h.toLowerCase();
          if (hLower.includes("water [")) continue; // Ignore potable water volume column
          const kwh = finiteNum(cells[c], 0) * unitScaleToKwh(h);
          if (hLower.includes("electricity")) rowElec += kwh;
          else if (hLower.includes("gas") || hLower.includes("fuel") || hLower.includes("propane") || hLower.includes("diesel")) rowFuel += kwh;
          else rowOther += kwh;
        }
        const rowTotal = rowElec + rowFuel + rowOther;

        if (rowLabel.startsWith("total end uses")) {
          if (electricityTotalKwh === 0) electricityTotalKwh = rowElec;
          if (fuelTotalKwh === 0) fuelTotalKwh = rowFuel;
          if (totalSiteKwh === 0 && rowTotal > 0) totalSiteKwh = rowTotal;
          section = "none";
        } else if (rowLabel === "heating") {
          heatingKwh += rowTotal;
        } else if (rowLabel === "cooling") {
          coolingKwh += rowTotal;
        } else if (rowLabel.includes("interior lighting") || rowLabel === "lighting") {
          lightingKwh += rowTotal;
        } else if (rowLabel.includes("interior equipment") || rowLabel === "equipment") {
          equipmentKwh += rowTotal;
        } else if (rowLabel === "fans") {
          fansKwh += rowTotal;
        } else if (rowLabel === "pumps") {
          pumpsKwh += rowTotal;
        } else if (rowLabel.includes("heat rejection")) {
          heatRejectionKwh += rowTotal;
        } else if (rowLabel.includes("water systems")) {
          waterSystemsKwh += rowTotal;
        } else if (rowTotal > 0) {
          otherKwh += rowTotal;
        }
      } else if (section === "unmet") {
        const rowLabel = (cells[1] || cells[0] || "").toLowerCase();
        const val = finiteNum(cells[2] ?? cells[1], 0);
        if (rowLabel.includes("time setpoint not met during occupied heating") || rowLabel.includes("during heating")) {
          if (unmetHeatingHours === 0) unmetHeatingHours = val;
        } else if (rowLabel.includes("time setpoint not met during occupied cooling") || rowLabel.includes("during cooling")) {
          if (unmetCoolingHours === 0) unmetCoolingHours = val;
        }
      } else if (section === "monthly") {
        if (
          headers.length === 0 &&
          cells.some((c) => /electricity|natural\s*gas|gas|fuel|district|facility|total|heating|cooling|lighting/i.test(c))
        ) {
          headers = cells;
          const tableKey = `${monthlyTableTitle}|${headers.join("|").toLowerCase()}`;
          if (seenMonthlyTableKeys.has(tableKey)) {
            skipDuplicateMonthlyTable = true;
          } else {
            seenMonthlyTableKeys.add(tableKey);
          }
          continue;
        }
        if (skipDuplicateMonthlyTable || headers.length === 0) continue;
        const mIdx = parseMonthIndexFromLabel(cells[1] || cells[0] || "");
        if (mIdx !== null && !seenMonthsInTable.has(mIdx)) {
          let sumMonth = 0;
          for (let c = 2; c < Math.min(cells.length, headers.length); c += 1) {
            const h = headers[c] ?? "";
            const hLower = h.toLowerCase();
            if (hLower.includes("water [")) continue;
            if (/peak|demand|time|date/i.test(h)) {
              if (/peak|demand/i.test(h) && /w|kw/i.test(h)) {
                const kw = /\[w\]/i.test(h) ? finiteNum(cells[c], 0) / 1000 : finiteNum(cells[c], 0);
                if (kw > peakDemandKw) peakDemandKw = kw;
              }
              continue;
            }
            sumMonth += finiteNum(cells[c], 0) * unitScaleToKwh(h);
          }
          seenMonthsInTable.add(mIdx);
          if (sumMonth > 0) {
            tabularMonthly[mIdx] = (tabularMonthly[mIdx] ?? 0) + sumMonth;
            hasTabularMonthly = true;
          }
        }
      }
    }

    if (hasTabularMonthly && !hasSummaryMonthly) {
      for (let i = 0; i < 12; i += 1) {
        monthly[i] = tabularMonthly[i]!;
      }
    }
  }

  // 3. Parse EnergyPlus meter CSV (`eplusmtr.csv`)
  if (meterCsv) {
    if (!summaryJson && !tabularCsv) source = "energyplus_csv";
    const lines = meterCsv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 2) {
      const headers = splitCsvLine(lines[0]!);
      const elecIdx = headers.findIndex((h) => /electricity:facility/i.test(h));
      const gasIdx = headers.findIndex((h) => /naturalgas:facility|gas:facility/i.test(h));
      const distCoolIdx = headers.findIndex((h) => /districtcooling:facility/i.test(h));
      const distHeatIdx = headers.findIndex((h) => /districtheating.*:facility/i.test(h));

      let mtrElec = 0;
      let mtrGas = 0;
      let mtrDist = 0;
      const meterMonthly = new Array<number>(12).fill(0);
      let hasMeterMonthly = false;

      for (let r = 1; r < lines.length; r += 1) {
        const cells = splitCsvLine(lines[r]!);
        const dateCell = cells[0] ?? "";
        if (isDesignDayOrSizingTimestamp(dateCell)) continue;
        const mIdx = parseMonthIndexFromLabel(dateCell);
        if (mIdx === null) continue;
        const eVal = elecIdx >= 0 ? finiteNum(cells[elecIdx], 0) * unitScaleToKwh(headers[elecIdx]!) : 0;
        const gVal = gasIdx >= 0 ? finiteNum(cells[gasIdx], 0) * unitScaleToKwh(headers[gasIdx]!) : 0;
        const dcVal = distCoolIdx >= 0 ? finiteNum(cells[distCoolIdx], 0) * unitScaleToKwh(headers[distCoolIdx]!) : 0;
        const dhVal = distHeatIdx >= 0 ? finiteNum(cells[distHeatIdx], 0) * unitScaleToKwh(headers[distHeatIdx]!) : 0;
        const mTotal = eVal + gVal + dcVal + dhVal;
        meterMonthly[mIdx] = (meterMonthly[mIdx] ?? 0) + mTotal;
        hasMeterMonthly = true;
        mtrElec += eVal;
        mtrGas += gVal;
        mtrDist += dcVal + dhVal;
      }

      // Replace prior summary/tabular monthly bins with authoritative meter CSV values (no double-counting).
      if (hasMeterMonthly) {
        for (let i = 0; i < 12; i += 1) {
          monthly[i] = meterMonthly[i]!;
        }
      }
      if (electricityTotalKwh === 0 && mtrElec > 0) electricityTotalKwh = mtrElec;
      if (fuelTotalKwh === 0 && mtrGas > 0) fuelTotalKwh = mtrGas;
      if (totalSiteKwh === 0 && mtrElec + mtrGas + mtrDist > 0) {
        totalSiteKwh = mtrElec + mtrGas + mtrDist;
      }
    }
  }

  // Reconcile totals when partial output tables were provided
  const endUseSum =
    heatingKwh +
    coolingKwh +
    lightingKwh +
    equipmentKwh +
    fansKwh +
    pumpsKwh +
    heatRejectionKwh +
    waterSystemsKwh +
    otherKwh;
  const monthlySum = monthly.reduce((a, b) => a + b, 0);

  if (totalSiteKwh <= 0) {
    totalSiteKwh = endUseSum > 0 ? endUseSum : monthlySum;
  }
  if (electricityTotalKwh === 0 && fuelTotalKwh === 0 && totalSiteKwh > 0) {
    electricityTotalKwh = totalSiteKwh;
  }
  if (monthlySum <= 0 && totalSiteKwh > 0) {
    const avg = totalSiteKwh / 12;
    for (let i = 0; i < 12; i += 1) monthly[i] = avg;
  }
  if (peakDemandKw <= 0 && electricityTotalKwh > 0) {
    // Estimate peak kW assuming ~3,200 equivalent full-load hours when demand summary is absent
    peakDemandKw = (Math.max(...monthly, electricityTotalKwh / 12) / 730) * 2.1;
  }

  const totalSiteKbtu = totalSiteKwh * KWH_TO_KBTU;
  const siteEuiKwhPerM2Yr = totalSiteKwh / areaM2;
  const siteEuiKbtuPerFt2Yr = totalSiteKbtu / areaFt2;
  const estimatedAnnualEnergyCostUsd =
    electricityTotalKwh * elecRate + fuelTotalKwh * gasRatePerKwh + Math.max(0, totalSiteKwh - electricityTotalKwh - fuelTotalKwh) * elecRate;

  return {
    totalSiteKwh: roundN(totalSiteKwh, 2),
    totalSiteKbtu: roundN(totalSiteKbtu, 2),
    conditionedAreaM2: roundN(areaM2, 3),
    siteEuiKbtuPerFt2Yr: roundN(siteEuiKbtuPerFt2Yr, 2),
    siteEuiKwhPerM2Yr: roundN(siteEuiKwhPerM2Yr, 2),
    unmetHeatingHours: roundN(unmetHeatingHours, 1),
    unmetCoolingHours: roundN(unmetCoolingHours, 1),
    endUses: {
      heatingKwh: roundN(heatingKwh, 2),
      coolingKwh: roundN(coolingKwh, 2),
      lightingKwh: roundN(lightingKwh, 2),
      equipmentKwh: roundN(equipmentKwh, 2),
      fansKwh: roundN(fansKwh, 2),
      pumpsKwh: roundN(pumpsKwh, 2),
      heatRejectionKwh: roundN(heatRejectionKwh, 2),
      waterSystemsKwh: roundN(waterSystemsKwh, 2),
      otherKwh: roundN(otherKwh, 2),
      electricityTotalKwh: roundN(electricityTotalKwh, 2),
      fuelTotalKwh: roundN(fuelTotalKwh, 2),
    },
    monthlyKwh: toTwelveMonths(monthly),
    peakDemandKw: roundN(peakDemandKw, 2),
    estimatedAnnualEnergyCostUsd: roundN(estimatedAnnualEnergyCostUsd, 2),
    source,
    warnings,
  };
}

// ---------------------------------------------------------------- scenario comparison

export type ScenarioUnitCostMap = Readonly<Record<string, number>>;

export interface CompareScenariosOptions {
  readonly compileOptions?: EpJsonCompileOptions;
  /** Optional real EnergyPlus `AnnualEnergyReport` per scenario id (`"baseline"` or `overlay.scenario.id`). */
  readonly annualReportsByScenarioId?:
    | ReadonlyMap<string, AnnualEnergyReport>
    | Readonly<Record<string, AnnualEnergyReport>>;
  /** Optional explicit incremental capex (USD) keyed by `overlay.scenario.id`. */
  readonly scenarioCapexUsd?: Readonly<Record<string, number>>;
  /** Optional unit cost overrides (USD per quantity-delta unit or per element count) keyed by group, measure, typeId, or materialLayerSetId. */
  readonly unitCostByKey?: ScenarioUnitCostMap;
  /** Electricity tariff ($/kWh, default 0.14). */
  readonly electricityRateUsdPerKwh?: number;
  /** Natural gas tariff ($/therm, default 1.20). */
  readonly gasRateUsdPerTherm?: number;
  /** Assumed HVAC cooling COP for analytical annual estimate when no worker report is supplied (default 3.4). */
  readonly defaultCoolingCop?: number;
  /** Assumed HVAC heating thermal efficiency / COP for analytical annual estimate (default 0.85). */
  readonly defaultHeatingEfficiency?: number;
  /** Annual occupied operating hours (default 2,860 hr/yr, ~55 hr/wk). */
  readonly occupiedHoursPerYear?: number;
}

export interface ScenarioEvaluationEntry {
  readonly id: string;
  readonly label: string;
  readonly epJsonDigest: string;
  readonly conditionedAreaM2: number;
  readonly envelopeUaWPerK: number;
  readonly envelopeUaBtuhPerF: number;
  readonly overallWwrPct: number;
  readonly avgWallUIp: number;
  readonly avgRoofUIp: number;
  readonly avgGlazingUIp: number;
  readonly avgGlazingShgc: number;
  readonly peakCoolingW: number;
  readonly peakHeatingW: number;
  readonly annualEnergy: AnnualEnergyReport;
}

export interface ScenarioComparisonRow extends ScenarioEvaluationEntry {
  readonly kind: string;
  readonly changedElementIds: readonly ElementId[];
  readonly skippedIds: readonly string[];
  readonly quantityDeltas: readonly QuantityDeltaEvidence[];
  readonly envelopeUaDeltaWPerK: number;
  readonly wwrDeltaPct: number;
  readonly coolingLoadDeltaW: number;
  readonly coolingLoadDeltaPct: number;
  readonly heatingLoadDeltaW: number;
  readonly heatingLoadDeltaPct: number;
  readonly annualSiteKwhDelta: number;
  readonly siteEuiDeltaKbtuPerFt2Yr: number;
  readonly annualEnergyCostSavingsUsd: number;
  readonly incrementalCapexUsd?: number;
  readonly simplePaybackYears: number | null;
}

export interface ScenarioComparisonReport {
  readonly climateZone: string;
  readonly baseline: ScenarioEvaluationEntry;
  readonly scenarios: readonly ScenarioComparisonRow[];
  readonly rankedByEui: readonly string[];
  readonly rankedByAnnualCost: readonly string[];
  readonly warnings: readonly string[];
}

// Monthly heating / cooling seasonal weights summing to 1.0 (Northern Hemisphere default)
const MONTHLY_HEAT_WEIGHTS = [0.2, 0.17, 0.13, 0.06, 0.02, 0.0, 0.0, 0.0, 0.01, 0.06, 0.13, 0.22] as const;
const MONTHLY_COOL_WEIGHTS = [0.01, 0.01, 0.03, 0.06, 0.11, 0.17, 0.21, 0.19, 0.12, 0.06, 0.02, 0.01] as const;

const SCENARIO_NON_HVAC_CATEGORIES: ReadonlySet<string> = new Set([
  "plumbing_fixture",
  "plumbing_fixtures",
  "plumbing_equipment",
  "electrical_equipment",
  "electrical_device",
  "lighting_fixture",
  "fire_protection",
  "fire_alarm",
]);

const SCENARIO_DOMESTIC_SYSTEMS: ReadonlySet<string> = new Set([
  "domestic_hot_water",
  "domestic_cold_water",
  "domestic_hot_water_recirc",
  "sanitary",
  "vent",
  "storm",
  "grease_waste",
  "indirect_waste",
  "gas",
  "natural_gas",
  "propane",
  "fuel_gas",
]);

interface ModeledHvacEfficiencies {
  readonly coolingCop?: number;
  readonly heatingEfficiency?: number;
  readonly ervEffectiveness?: number;
}

function readPartMetricNum(
  part: PartInstance,
  def: PartTypeDefinition,
  sections: readonly PartSection[],
  keys: readonly string[],
  sectionFilter?: RegExp,
): number | undefined {
  for (const k of keys) {
    const direct = part.values[k];
    if (typeof direct === "number" && Number.isFinite(direct) && direct > 0) return direct;
    const resolved = paramValue(def, part.values, k);
    if (typeof resolved === "number" && Number.isFinite(resolved) && resolved > 0) return resolved;
  }
  for (const sec of sections) {
    if (sectionFilter && !sectionFilter.test(`${sec.role} ${sec.name}`.toLowerCase())) continue;
    for (const k of keys) {
      const v = sec.params?.[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
  }
  return undefined;
}

function extractModeledHvacEfficiencies(model: ModelState): ModeledHvacEfficiencies {
  const coolingCops: number[] = [];
  const heatingEffs: number[] = [];
  const ervEffs: number[] = [];

  const parts = [...elementsOfKind(model.elements, "part")].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const part of parts) {
    const typeEl = model.elements[part.typeId];
    if (!typeEl || typeEl.kind !== "part_type") continue;
    const def = typeEl.definition;
    const cat = String(def.category ?? "").toLowerCase();
    if (
      SCENARIO_NON_HVAC_CATEGORIES.has(cat) ||
      cat.startsWith("plumbing") ||
      cat.startsWith("electrical") ||
      cat.startsWith("lighting")
    ) {
      continue;
    }
    const nonElecSys = def.connectors
      .filter((c) => c.domain !== "electrical" && String(c.systemKind ?? "").trim() !== "")
      .map((c) => String(c.systemKind ?? "").toLowerCase());
    if (
      nonElecSys.length > 0 &&
      nonElecSys.some((k) => SCENARIO_DOMESTIC_SYSTEMS.has(k)) &&
      nonElecSys.every((k) => SCENARIO_DOMESTIC_SYSTEMS.has(k) || k === "condensate")
    ) {
      continue;
    }

    const sections = orderedPartSections(def.sections);
    const sig = `${def.familyName} ${def.typeName} ${def.typeMark ?? ""} ${part.mark} ${sections.map((s) => `${s.role} ${s.name}`).join(" ")}`.toLowerCase();

    // 1. Cooling COP (chillers, DX coils, RTUs, AHUs, heat pumps)
    const explicitCoolCop = readPartMetricNum(
      part,
      def,
      sections,
      ["cooling_cop", "reference_cop", "rated_cop"],
      /cool|dx|chiller|evap/,
    );
    const genericCop =
      explicitCoolCop === undefined && /\bchiller\b|\brtu\b|\bahu\b|\bdx\b|\bheat[ _-]?pump\b|\bpthp\b|\bcool/.test(sig)
        ? readPartMetricNum(part, def, sections, ["cop"], /cool|dx|chiller|evap/)
        : undefined;
    const eerVal =
      explicitCoolCop === undefined && genericCop === undefined
        ? readPartMetricNum(part, def, sections, ["eer", "ieer", "seer"], /cool|dx|chiller/)
        : undefined;
    const coolCopCandidate = explicitCoolCop ?? genericCop ?? (eerVal !== undefined ? eerVal / KWH_TO_KBTU : undefined);
    if (coolCopCandidate !== undefined && coolCopCandidate >= 0.8 && coolCopCandidate <= 15) {
      coolingCops.push(coolCopCandidate);
    }

    // 2. Heating efficiency / COP (boilers, furnaces, heating coils, heat pumps)
    const explicitHeatEff = readPartMetricNum(
      part,
      def,
      sections,
      ["thermal_efficiency", "heating_efficiency", "burner_efficiency", "afue", "heating_cop"],
      /boiler|furnace|burner|heat/,
    );
    const boilerEff =
      explicitHeatEff === undefined && /\bboiler\b|\bfurnace\b|\bburner\b/.test(sig)
        ? readPartMetricNum(part, def, sections, ["efficiency"], /boiler|furnace|burner|heat/)
        : undefined;
    const heatEffRaw = explicitHeatEff ?? boilerEff;
    const heatEffNorm = heatEffRaw !== undefined && heatEffRaw > 10 && heatEffRaw <= 100 ? heatEffRaw / 100 : heatEffRaw;
    if (heatEffNorm !== undefined && heatEffNorm >= 0.4 && heatEffNorm <= 8) {
      heatingEffs.push(heatEffNorm);
    }

    // 3. Energy / heat recovery effectiveness (ERV / HRV / enthalpy wheel)
    const ervExplicit = readPartMetricNum(
      part,
      def,
      sections,
      ["sensible_effectiveness", "erv_effectiveness", "heat_recovery_effectiveness", "recovery_effectiveness"],
      /heat_recovery|energy_recovery|erv|hrv|enthalpy_wheel/,
    );
    const ervSecFallback =
      ervExplicit === undefined
        ? readPartMetricNum(
            part,
            def,
            sections,
            ["effectiveness"],
            /heat_recovery|energy_recovery|erv|hrv|enthalpy_wheel/,
          )
        : undefined;
    const ervRaw = ervExplicit ?? ervSecFallback;
    const ervNorm = ervRaw !== undefined && ervRaw > 1 && ervRaw <= 95 ? ervRaw / 100 : ervRaw;
    if (ervNorm !== undefined && ervNorm > 0 && ervNorm <= 0.95) {
      ervEffs.push(ervNorm);
    }
  }

  const avg = (arr: readonly number[]): number | undefined =>
    arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : undefined;

  const coolingCop = avg(coolingCops);
  const heatingEfficiency = avg(heatingEffs);
  const ervEffectiveness = avg(ervEffs);
  return {
    ...(coolingCop !== undefined ? { coolingCop } : {}),
    ...(heatingEfficiency !== undefined ? { heatingEfficiency } : {}),
    ...(ervEffectiveness !== undefined ? { ervEffectiveness } : {}),
  };
}

function estimateAnnualEnergyAnalytically(
  model: ModelState,
  envelope: ReturnType<typeof extractThermalEnvelopeAndAssumptions>,
  peakCoolingW: number,
  peakHeatingW: number,
  station: BuiltInWeatherStation | null,
  options: CompareScenariosOptions,
): AnnualEnergyReport {
  const areaM2 = Math.max(0.01, envelope.totals.conditionedFloorM2);
  const areaFt2 = areaM2 * M2_TO_FT2;
  const occHours = options.occupiedHoursPerYear ?? 2860;
  const elecRate = options.electricityRateUsdPerKwh ?? DEFAULT_ELECTRICITY_RATE_USD_PER_KWH;
  const gasRatePerKwh = (options.gasRateUsdPerTherm ?? DEFAULT_GAS_RATE_USD_PER_THERM) / THERM_TO_KWH;
  const modeledHvac = extractModeledHvacEfficiencies(model);
  const coolCop = Math.max(1.5, modeledHvac.coolingCop ?? options.defaultCoolingCop ?? 3.4);
  const heatEff = Math.max(0.5, modeledHvac.heatingEfficiency ?? options.defaultHeatingEfficiency ?? 0.85);
  const ervCredit = modeledHvac.ervEffectiveness !== undefined ? Math.min(0.45, modeledHvac.ervEffectiveness * 0.35) : 0;

  const hdd = station?.hdd18C ?? 2630;
  const cdd = station?.cdd18C ?? 640;

  // Lighting & plug equipment annual kWh from exact space internal-load assumptions
  let totalLightingW = 0;
  let totalEquipmentW = 0;
  for (const row of envelope.spaceAssumptions) {
    totalLightingW += row.lightingW;
    totalEquipmentW += row.equipmentW;
  }
  const lightingKwh = (totalLightingW / 1000) * (occHours * 0.88);
  const equipmentKwh = (totalEquipmentW / 1000) * (occHours * 0.8 + (8760 - occHours) * 0.22);

  // Equivalent full-load hours scaled by climate degree-days and envelope UA sensitivity
  const coolEflh = Math.max(250, Math.min(2600, 320 + cdd * 0.65));
  const heatEflh = Math.max(120, Math.min(2800, 140 + hdd * 0.42));

  const coolingThermalKwh = (peakCoolingW / 1000) * coolEflh * 0.62 * (1 - ervCredit * 0.6);
  const heatingThermalKwh = (peakHeatingW / 1000) * heatEflh * 0.56 * (1 - ervCredit);

  const coolingKwh = coolingThermalKwh / coolCop;
  const heatingKwh = heatingThermalKwh / heatEff;
  const fansKwh = (coolingKwh * 0.24 + heatingKwh * 0.08 + (areaM2 * 4.5));
  const pumpsKwh = (coolingThermalKwh + heatingThermalKwh) * 0.025;
  const waterSystemsKwh = areaM2 * 3.2;

  const electricityTotalKwh = lightingKwh + equipmentKwh + coolingKwh + fansKwh + pumpsKwh;
  const fuelTotalKwh = heatingKwh + waterSystemsKwh;
  const totalSiteKwh = electricityTotalKwh + fuelTotalKwh;

  const latitudeDeg = siteOf(model).location?.latitudeDeg ?? station?.latitudeDeg ?? 39.7392;
  const hemisphereShift = latitudeDeg < 0 ? 6 : 0;
  const baseMonthlyNonHvac = (lightingKwh + equipmentKwh + waterSystemsKwh) / 12;
  const monthly: number[] = [];
  for (let m = 0; m < 12; m += 1) {
    const wm = (m + hemisphereShift) % 12;
    const mh = MONTHLY_HEAT_WEIGHTS[wm] ?? 1 / 12;
    const mc = MONTHLY_COOL_WEIGHTS[wm] ?? 1 / 12;
    monthly.push(baseMonthlyNonHvac + heatingKwh * mh + (coolingKwh + fansKwh + pumpsKwh) * mc);
  }

  const peakDemandKw =
    (totalLightingW + totalEquipmentW) / 1000 + (peakCoolingW / 1000) / coolCop * 1.18;
  const totalSiteKbtu = totalSiteKwh * KWH_TO_KBTU;
  const estimatedAnnualEnergyCostUsd = electricityTotalKwh * elecRate + fuelTotalKwh * gasRatePerKwh;

  return {
    totalSiteKwh: roundN(totalSiteKwh, 2),
    totalSiteKbtu: roundN(totalSiteKbtu, 2),
    conditionedAreaM2: roundN(areaM2, 3),
    siteEuiKbtuPerFt2Yr: roundN(totalSiteKbtu / areaFt2, 2),
    siteEuiKwhPerM2Yr: roundN(totalSiteKwh / areaM2, 2),
    unmetHeatingHours: 0,
    unmetCoolingHours: 0,
    endUses: {
      heatingKwh: roundN(heatingKwh, 2),
      coolingKwh: roundN(coolingKwh, 2),
      lightingKwh: roundN(lightingKwh, 2),
      equipmentKwh: roundN(equipmentKwh, 2),
      fansKwh: roundN(fansKwh, 2),
      pumpsKwh: roundN(pumpsKwh, 2),
      heatRejectionKwh: 0,
      waterSystemsKwh: roundN(waterSystemsKwh, 2),
      otherKwh: 0,
      electricityTotalKwh: roundN(electricityTotalKwh, 2),
      fuelTotalKwh: roundN(fuelTotalKwh, 2),
    },
    monthlyKwh: toTwelveMonths(monthly),
    peakDemandKw: roundN(peakDemandKw, 2),
    estimatedAnnualEnergyCostUsd: roundN(estimatedAnnualEnergyCostUsd, 2),
    source: "analytical_estimate",
    warnings: [],
  };
}

function lookupAnnualReport(
  source: CompareScenariosOptions["annualReportsByScenarioId"],
  id: string,
): AnnualEnergyReport | undefined {
  if (!source) return undefined;
  if (source instanceof Map) return source.get(id);
  return (source as Readonly<Record<string, AnnualEnergyReport>>)[id];
}

function estimateScenarioCapex(
  overlay: ScenarioOverlay,
  changedIds: readonly ElementId[],
  deltas: readonly QuantityDeltaEvidence[],
  options: CompareScenariosOptions,
): number | undefined {
  const explicit = options.scenarioCapexUsd?.[overlay.scenario.id];
  if (explicit !== undefined && Number.isFinite(explicit)) {
    return roundN(explicit, 2);
  }
  const unitCosts = options.unitCostByKey;
  if (!unitCosts || Object.keys(unitCosts).length === 0) return undefined;

  let sum = 0;
  let matched = false;
  for (const d of deltas) {
    const rate = unitCosts[d.group] ?? unitCosts[`${d.group}:${d.measure}`] ?? unitCosts[d.measure];
    if (rate !== undefined && Number.isFinite(rate)) {
      sum += d.delta * rate;
      matched = true;
    }
  }

  // Also check direct override typeId / materialLayerSetId / scenario id keys
  if (!matched && changedIds.length > 0) {
    const byIdRate = unitCosts[overlay.scenario.id];
    if (byIdRate !== undefined && Number.isFinite(byIdRate)) {
      sum = byIdRate * changedIds.length;
      matched = true;
    } else {
      for (const sel of overlay.selectors ?? []) {
        const key = sel.typeId ?? sel.materialLayerSetId;
        if (key && unitCosts[key] !== undefined && Number.isFinite(unitCosts[key])) {
          sum += unitCosts[key]! * changedIds.length;
          matched = true;
          break;
        }
      }
      if (!matched) {
        for (const ov of overlay.overrides ?? []) {
          const key = ov.typeId ?? ov.materialLayerSetId;
          if (key && unitCosts[key] !== undefined && Number.isFinite(unitCosts[key])) {
            sum += unitCosts[key]!;
            matched = true;
          }
        }
      }
    }
  }

  return matched ? roundN(sum, 2) : undefined;
}

function evaluateOneModelState(
  targetModel: ModelState,
  id: string,
  label: string,
  station: BuiltInWeatherStation | null,
  options: CompareScenariosOptions,
): ScenarioEvaluationEntry {
  const envelope = extractThermalEnvelopeAndAssumptions(targetModel, options.compileOptions);
  const designDay = evaluateAnalyticalDesignDaySpaces({
    model: targetModel,
    boundaries: envelope.compiled.boundaries,
    designConditions: envelope.compiled.designConditions,
    spaceToZoneName: envelope.compiled.spaceToZoneName,
  });

  let peakCoolingW = 0;
  let peakHeatingW = 0;
  for (const sp of designDay.spaces) {
    peakCoolingW += sp.coolingTotalW;
    peakHeatingW += sp.heatingTotalW;
  }

  const suppliedReport = lookupAnnualReport(options.annualReportsByScenarioId, id);
  const annualEnergy =
    suppliedReport ??
    estimateAnnualEnergyAnalytically(targetModel, envelope, peakCoolingW, peakHeatingW, station, options);

  return {
    id,
    label,
    epJsonDigest: envelope.compiled.digest,
    conditionedAreaM2: envelope.totals.conditionedFloorM2,
    envelopeUaWPerK: envelope.totals.totalUaWPerK,
    envelopeUaBtuhPerF: envelope.totals.totalUaBtuhPerF,
    overallWwrPct: envelope.totals.overallWwrPct,
    avgWallUIp: envelope.totals.avgWallUIp,
    avgRoofUIp: envelope.totals.avgRoofUIp,
    avgGlazingUIp: envelope.totals.avgGlazingUIp,
    avgGlazingShgc: envelope.totals.avgGlazingShgc,
    peakCoolingW: roundN(peakCoolingW, 2),
    peakHeatingW: roundN(peakHeatingW, 2),
    annualEnergy,
  };
}

/**
 * Purely compares the baseline `ModelState` against N `ScenarioOverlay` design
 * alternatives without mutating `model`, evaluating envelope UA/WWR, cooling
 * and heating peak design loads, annual EUI and energy cost, QTO quantity
 * deltas, and optional incremental capex / simple payback.
 */
export function compareScenarios(
  model: ModelState,
  scenarios: readonly ScenarioOverlay[],
  options: CompareScenariosOptions = {},
): ScenarioComparisonReport {
  const warnings: string[] = [];
  const site = siteOf(model);
  const climate = resolveSiteClimate(model);
  if (climate.warning) warnings.push(climate.warning);
  const station =
    (climate.stationRef ? findBuiltInWeatherStation(climate.stationRef) : null) ??
    (site.climate?.weatherAssetRef ? findBuiltInWeatherStation(site.climate.weatherAssetRef) : null) ??
    findBuiltInWeatherStation(climate.climateZone);

  const baseline = evaluateOneModelState(model, "baseline", "Baseline", station, options);
  const display = unitSystemOf(model) === "metric" ? "metric" : "us";

  const rows: ScenarioComparisonRow[] = [];
  for (const overlay of scenarios) {
    const applied = applyScenarioOverlay(model, overlay);
    if (applied.skippedIds.length > 0) {
      warnings.push(
        `Scenario "${overlay.scenario.id}" skipped ${applied.skippedIds.length} missing element id(s): ${applied.skippedIds.join(", ")}.`,
      );
    }

    const evaluated = evaluateOneModelState(
      applied.after,
      overlay.scenario.id,
      overlay.scenario.label,
      station,
      options,
    );

    const quantityDeltas = quantityDeltasBetween(
      model.elements,
      applied.afterElements,
      applied.changedIds,
      { display },
    );

    const coolingLoadDeltaW = roundN(evaluated.peakCoolingW - baseline.peakCoolingW, 2);
    const coolingLoadDeltaPct =
      baseline.peakCoolingW > 0 ? roundN((coolingLoadDeltaW / baseline.peakCoolingW) * 100, 2) : 0;
    const heatingLoadDeltaW = roundN(evaluated.peakHeatingW - baseline.peakHeatingW, 2);
    const heatingLoadDeltaPct =
      baseline.peakHeatingW > 0 ? roundN((heatingLoadDeltaW / baseline.peakHeatingW) * 100, 2) : 0;

    const annualSiteKwhDelta = roundN(
      evaluated.annualEnergy.totalSiteKwh - baseline.annualEnergy.totalSiteKwh,
      2,
    );
    const siteEuiDeltaKbtuPerFt2Yr = roundN(
      evaluated.annualEnergy.siteEuiKbtuPerFt2Yr - baseline.annualEnergy.siteEuiKbtuPerFt2Yr,
      2,
    );
    const annualEnergyCostSavingsUsd = roundN(
      baseline.annualEnergy.estimatedAnnualEnergyCostUsd -
        evaluated.annualEnergy.estimatedAnnualEnergyCostUsd,
      2,
    );

    const incrementalCapexUsd = estimateScenarioCapex(overlay, applied.changedIds, quantityDeltas, options);
    const simplePaybackYears =
      incrementalCapexUsd !== undefined && annualEnergyCostSavingsUsd > 0
        ? roundN(incrementalCapexUsd / annualEnergyCostSavingsUsd, 2)
        : null;

    rows.push({
      ...evaluated,
      kind: overlay.scenario.kind,
      changedElementIds: applied.changedIds,
      skippedIds: applied.skippedIds,
      quantityDeltas,
      envelopeUaDeltaWPerK: roundN(evaluated.envelopeUaWPerK - baseline.envelopeUaWPerK, 3),
      wwrDeltaPct: roundN(evaluated.overallWwrPct - baseline.overallWwrPct, 2),
      coolingLoadDeltaW,
      coolingLoadDeltaPct,
      heatingLoadDeltaW,
      heatingLoadDeltaPct,
      annualSiteKwhDelta,
      siteEuiDeltaKbtuPerFt2Yr,
      annualEnergyCostSavingsUsd,
      ...(incrementalCapexUsd !== undefined ? { incrementalCapexUsd } : {}),
      simplePaybackYears,
    });
  }

  const allEntries: readonly ScenarioEvaluationEntry[] = [baseline, ...rows];
  const rankedByEui = [...allEntries]
    .sort((a, b) => a.annualEnergy.siteEuiKbtuPerFt2Yr - b.annualEnergy.siteEuiKbtuPerFt2Yr || a.id.localeCompare(b.id))
    .map((e) => e.id);
  const rankedByAnnualCost = [...allEntries]
    .sort(
      (a, b) =>
        a.annualEnergy.estimatedAnnualEnergyCostUsd - b.annualEnergy.estimatedAnnualEnergyCostUsd ||
        a.id.localeCompare(b.id),
    )
    .map((e) => e.id);

  return {
    climateZone: climate.climateZone,
    baseline,
    scenarios: rows,
    rankedByEui,
    rankedByAnnualCost,
    warnings,
  };
}

// ---------------------------------------------------------------- apply scenario commands

type BatchStep = EditBatchCommand["commands"][number];

/**
 * Translates a `ScenarioOverlay` into an undoable `Command[]` (a single atomic
 * `batch_edits` command wrapping minimal kernel steps) to apply the chosen
 * design option onto the live `ModelState`.
 */
export function buildApplyScenarioCommands(
  model: ModelState,
  overlay: ScenarioOverlay,
): readonly Command[] {
  const applied = applyScenarioOverlay(model, overlay);
  if (applied.changedIds.length === 0) return [];

  const steps: BatchStep[] = [];
  const sortedChanged = [...applied.changedIds].sort();

  for (const id of sortedChanged) {
    const before = model.elements[id];
    const after = applied.afterElements[id];
    if (!before || !after) continue;

    // 1. Type reassignment (`set_part_type` for parts, `set_element_type` for building elements)
    const beforeTypeId = "typeId" in before && typeof before.typeId === "string" ? before.typeId : undefined;
    const afterTypeId = "typeId" in after && typeof after.typeId === "string" ? after.typeId : undefined;
    if (afterTypeId !== undefined && afterTypeId !== beforeTypeId) {
      if (before.kind === "part") {
        steps.push({
          type: "set_part_type",
          partIds: [id],
          typeId: afterTypeId,
        });
      } else {
        steps.push({
          type: "set_element_type",
          elementIds: [id],
          typeId: afterTypeId,
        });
      }
    }

    // 2. Changed value entries
    const beforeVals: Readonly<Record<string, unknown>> =
      "values" in before && isPlainRecord(before.values) ? before.values : {};
    const afterVals: Readonly<Record<string, unknown>> =
      "values" in after && isPlainRecord(after.values) ? after.values : {};

    const packValues: Record<string, ParamValue> = {};
    const partParams: Record<string, ParamValue> = {};

    for (const key of Object.keys(afterVals).sort()) {
      const nextVal = afterVals[key];
      if (nextVal === beforeVals[key]) continue;
      if (typeof nextVal !== "string" && typeof nextVal !== "number" && typeof nextVal !== "boolean") {
        continue;
      }
      // Map internal scenario overlay's `materialLayerSetId` key onto the canonical pack parameter key
      const targetKey = key === "materialLayerSetId" ? MATERIAL_LAYER_SET_KEY : key;
      if (before.kind === "part" && !targetKey.includes(".")) {
        partParams[targetKey] = nextVal;
      } else {
        packValues[targetKey] = nextVal;
      }
    }

    if (Object.keys(partParams).length > 0) {
      steps.push({
        type: "set_parameters",
        id,
        scope: "instance",
        values: partParams,
      });
    }
    if (Object.keys(packValues).length > 0) {
      steps.push({
        type: "set_element_values",
        elementIds: [id],
        values: packValues,
      });
    }
  }

  if (steps.length === 0) return [];

  const batch: EditBatchCommand = {
    type: "batch_edits",
    label: `Apply scenario: ${overlay.scenario.label}`.slice(0, 160),
    commands: steps,
  };
  return [batch];
}
