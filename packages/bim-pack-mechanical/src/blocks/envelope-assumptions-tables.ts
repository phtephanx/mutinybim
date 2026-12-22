// SPDX-License-Identifier: Apache-2.0

import { designHumidityText } from "./design-humidity";
import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  elementsOfKind,
  SITE_ID,
  spacesOfZone,
  type AirTableScope,
  type BimElement,
  type BlockTableDef,
  type BlockTableModel,
  unitSystemOf,
  type ElementId,
  type ModelState,
  type RenderedBlock,
} from "@permitzip/bim-kernel";
import {
  extractThermalEnvelopeAndAssumptions,
  type CardinalOrientation,
  type GainHoursSource,
  type RoomGainHours,
  type LoadAssumptionSource,
  type ThermalEnvelopeAndAssumptionsReport,
} from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/**
 * Live ASHRAE 90.1 / 183 / 62.1 Building Envelope & HVAC Load Assumptions
 * sheet block tables, wired directly to `@permitzip/bim-pack-thermal`'s
 * EnergyPlus 26.1.0 `epJSON` compiler so mechanical schedules and simulation
 * inputs never drift apart.
 */

export const BUILDING_ENVELOPE_TABLE_KIND = "mech.building_envelope_table";
export const BUILDING_ENVELOPE_TABLE_TITLE = "BUILDING ENVELOPE & FENESTRATION SCHEDULE (ASHRAE 90.1 / 183)";

export const LOAD_ASSUMPTIONS_TABLE_KIND = "mech.load_assumptions_table";
export const LOAD_ASSUMPTIONS_TABLE_TITLE = "HVAC LOAD BASIS & ENERGYPLUS 26.1 ASSUMPTIONS SCHEDULE";

const fmtInt = (v: number): string => Math.round(v).toLocaleString("en-US");
const fmtFixed = (v: number, digits: number): string =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * Whether `model` prints metric: the thermal report holds US quantities
 * (ft², Btu/(h·ft²·°F), cfm, °F), and a metric model reads them as SI.
 */
const isMetric = (model: BlockTableModel): boolean => unitSystemOf(model) === "metric";
const m2 = (ft2: number): string => fmtFixed(convert(ft2, "ft2", "m2"), 1);
const lps = (cfm: number): string => fmtInt(convert(cfm, "cfm", "L/s"));
const degC = (f: number): string => `${fmtFixed(convert(f, "degF", "degC"), 1)}°C`;

function asFullModel(model: Pick<ModelState, "elements">): ModelState {
  if ("modelId" in model && "revision" in model && "connections" in model && "settings" in model) {
    return model as ModelState;
  }
  return {
    modelId: "",
    revision: asRevision(0),
    connections: [],
    settings: DEFAULT_SETTINGS,
    elements: model.elements,
  };
}

function resolveScope(
  elements: Readonly<Record<string, BimElement>>,
  scope: AirTableScope,
): { readonly label: string; readonly spaceIds?: ReadonlySet<string>; readonly extraDeps: readonly ElementId[]; readonly unresolved: readonly string[] } {
  if (scope.kind === "model") {
    return { label: "Whole Building", extraDeps: [], unresolved: [] };
  }
  if (scope.kind === "level") {
    const lvl = elements[scope.levelId];
    if (!lvl || lvl.kind !== "level") {
      return { label: `Level ${scope.levelId}`, spaceIds: new Set(), extraDeps: [scope.levelId], unresolved: [scope.levelId] };
    }
    const ids = new Set<string>();
    for (const sp of elementsOfKind(elements, "space")) {
      if (sp.levelId === scope.levelId) ids.add(sp.id);
    }
    return { label: `Level ${lvl.name}`, spaceIds: ids, extraDeps: [scope.levelId], unresolved: [] };
  }
  const zone = elements[scope.zoneId];
  if (!zone || zone.kind !== "zone") {
    return { label: `Zone ${scope.zoneId}`, spaceIds: new Set(), extraDeps: [scope.zoneId], unresolved: [scope.zoneId] };
  }
  const ids = new Set<string>(spacesOfZone(elements, zone.id).map((sp) => sp.id));
  return { label: `Zone ${zone.name}`, spaceIds: ids, extraDeps: [scope.zoneId], unresolved: [] };
}

function shortOrientation(o: CardinalOrientation): string {
  switch (o) {
    case "North":
      return "N";
    case "East":
      return "E";
    case "South":
      return "S";
    case "West":
      return "W";
    case "Roof / Horiz":
      return "ROOF";
    case "Ground / Slab":
      return "GND";
  }
}

function shortSourceTag(s: LoadAssumptionSource): string {
  switch (s) {
    case "authored":
      return "Mdl";
    case "space_use":
      return "Use";
    case "load_point":
      return "LP";
    case "run_override":
      return "Run";
    case "ashrae_default":
      return "Def";
  }
}

const GAIN_HOURS_TAG: Readonly<Record<GainHoursSource, string>> = { room: "Room", unit: "Unit", none: "None" };

function gainHoursTag(hours: RoomGainHours): string {
  if (hours.fallback === "unusable_schedule") return "Invalid";
  if (hours.fallback === "no_cooling_rule") return "No rule";
  return hours.inheritedFromSpaceId ? "Suite" : GAIN_HOURS_TAG[hours.source];
}

function collectDeps(report: ThermalEnvelopeAndAssumptionsReport, extraDeps: readonly ElementId[]): ElementId[] {
  const deps = new Set<ElementId>([asElementId(SITE_ID), ...extraDeps, ...report.compiled.watchedElementIds]);
  return [...deps].sort();
}

/**
 * Render the ASHRAE 90.1 / 183 Building Envelope & Fenestration Schedule.
 * Every row reports the exact EnergyPlus 26.1 `Construction` name, exposed
 * areas, U-factor, effective R-value, SHGC, source, and Climate Zone 90.1 check.
 */
export function renderBuildingEnvelopeTable(
  model: BlockTableModel,
  scope: AirTableScope,
): RenderedBlock {
  const full = asFullModel(model);
  const resolved = resolveScope(full.elements, scope);
  if (resolved.unresolved.length > 0) {
    return {
      text: `${BUILDING_ENVELOPE_TABLE_TITLE}\nScope unavailable (${resolved.label}).`,
      unresolved: [...resolved.unresolved],
      dependsOn: [...resolved.extraDeps],
    };
  }

  const metric = isMetric(model);
  const report = extractThermalEnvelopeAndAssumptions(full, {
    sourcePrecision: metric,
    ...(resolved.spaceIds ? { spaceIds: resolved.spaceIds } : {}),
  });
  const { assemblies, byOrientation, totals, simulationBasis } = report;
  const area = (ft2: number, squareMetres: number): string => (metric ? fmtFixed(squareMetres, 1) : fmtInt(ft2));
  const areaWord = metric ? "m²" : "ft2";
  const uText = (uIp: number): string => fmtFixed(metric ? convert(uIp, "Btu/h.ft2.degF", "W/m2.K") : uIp, 3);
  const rText = (rIp: number, digits: number, rSi?: number): string =>
    metric ? `RSI-${fmtFixed(rSi ?? convert(rIp, "h.ft2.degF/Btu", "m2.K/W"), 2)}` : `R-${fmtFixed(rIp, digits)}`;
  // The 90.1 limit is labelled in Btu/(h·ft²·°F) (`U<=0.064`); a metric sheet cites it in W/(m²·K), like the U column beside it.
  const limitText = (label: string): string =>
    metric ? label.replace(/U<=(\d+(?:\.\d+)?)/, (_, u: string) => `U<=${uText(Number(u))}`) : label;

  const lines: string[] = [
    `${BUILDING_ENVELOPE_TABLE_TITLE} — ${resolved.label} (Climate Zone ${simulationBasis.climateZone})`,
    metric
      ? "CATEGORY | ASSEMBLY / TYPE | E+ CONSTRUCTION | ORIENT | QTY | GROSS (m²) | NET (m²) | U-FACTOR | R-EFF | SHGC | SOURCE | 90.1 CHECK"
      : "CATEGORY | ASSEMBLY / TYPE | E+ CONSTRUCTION | ORIENT | QTY | GROSS (FT2) | NET (FT2) | U-FACTOR | R-EFF | SHGC | SOURCE | 90.1 CHECK",
  ];

  if (assemblies.length === 0) {
    lines.push("No exterior building envelope surfaces found in scope.");
    return {
      text: lines.join("\n"),
      unresolved: ["building_envelope"],
      dependsOn: collectDeps(report, resolved.extraDeps),
    };
  }

  for (const row of assemblies) {
    const orientCell = row.orientations.map(shortOrientation).join("/");
    const shgcCell = row.shgc !== undefined ? fmtFixed(row.shgc, 2) : "—";
    const rCell = row.category === "Window / Glazing" || row.category === "Skylight" ? "—" : rText(row.rValueIp, 1, row.rValueSi);
    const limit = limitText(row.ashrae901Limit);
    const checkCell =
      row.compliance === "PASS"
        ? `PASS${row.usedComparisonTolerance ? "*" : ""} (${limit})`
        : row.compliance === "EXCEEDS"
          ? `EXCEEDS (${limit})`
          : row.compliance === "DEFAULT"
            ? `DEFAULT (${limit})`
            : "—";

    lines.push(
      [
        row.category,
        metric ? row.metricAssemblyName ?? row.assemblyName : row.assemblyName,
        row.epConstructionName,
        orientCell,
        String(row.count),
        area(row.grossAreaFt2, row.grossAreaM2),
        area(row.netAreaFt2, row.netAreaM2),
        fmtFixed(metric ? row.uValueSi : row.uValueIp, 3),
        rCell,
        shgcCell,
        row.thermalSource,
        checkCell,
      ].join(" | "),
    );
  }

  const wwrStatus = totals.wwrCompliant
    ? `PASS (<=${simulationBasis.ashrae901Limits.maxWwrPct}%)`
    : `EXCEEDS (>${simulationBasis.ashrae901Limits.maxWwrPct}%)`;

  lines.push(
    [
      "ENVELOPE TOTALS",
      `WWR ${fmtFixed(totals.overallWwrPct, 1)}% (${wwrStatus})`,
      metric ? `UA ${fmtInt(totals.totalUaWPerK)} W/K` : `UA ${fmtInt(totals.totalUaBtuhPerF)} Btu/h-F`,
      "ALL",
      String(assemblies.reduce((s, a) => s + a.count, 0)),
      area(totals.grossExteriorWallFt2 + totals.roofFt2 + totals.groundSlabFt2, totals.grossExteriorWallM2 + totals.roofM2 + totals.groundSlabM2),
      area(totals.netOpaqueWallFt2 + totals.glazingFt2 + totals.exteriorDoorFt2 + totals.roofFt2 + totals.groundSlabFt2, totals.netOpaqueWallM2 + totals.glazingM2 + totals.exteriorDoorM2 + totals.roofM2 + totals.groundSlabM2),
      totals.avgWallUIp > 0 ? `W:${uText(totals.avgWallUIp)}` : "—",
      totals.avgRoofRIp > 0 ? rText(totals.avgRoofRIp, 0) : "—",
      totals.avgGlazingShgc > 0 ? fmtFixed(totals.avgGlazingShgc, 2) : "—",
      `${totals.passCount} Pass / ${totals.exceedsCount} Exc`,
      totals.exceedsCount === 0 && totals.wwrCompliant ? "90.1 PASS" : "REVIEW",
    ].join(" | "),
  );

  if (assemblies.some((row) => row.usedComparisonTolerance)) {
    lines.push("* Above the stated limit. The software comparison used a tolerance. Verify the adopted requirements before issue.");
  }
  // Cardinal exposure summary line for quick PE review
  const cardinalParts = byOrientation
    .filter((o) => o.orientation === "North" || o.orientation === "East" || o.orientation === "South" || o.orientation === "West")
    .filter((o) => o.grossAreaFt2 > 0.5)
    .map((o) => `${shortOrientation(o.orientation)}: ${area(o.grossAreaFt2, o.grossAreaM2)} ${metric ? "m²" : "sf"} (${area(o.glazingAreaFt2, o.glazingAreaM2)} glz, ${fmtFixed(o.wwrPct, 0)}% WWR)`);

  lines.push(
    `Result: Gross Ext Wall ${area(totals.grossExteriorWallFt2, totals.grossExteriorWallM2)} ${areaWord} · Glazing ${area(totals.glazingFt2, totals.glazingM2)} ${areaWord} · Ext Doors ${area(totals.exteriorDoorFt2, totals.exteriorDoorM2)} ${areaWord} · Roof ${area(totals.roofFt2, totals.roofM2)} ${areaWord} · Slab ${area(totals.groundSlabFt2, totals.groundSlabM2)} ${areaWord} · Overall WWR ${fmtFixed(totals.overallWwrPct, 1)}%`,
  );
  if (cardinalParts.length > 0) {
    lines.push(`Exposure: ${cardinalParts.join(" · ")}`);
  }
  lines.push(
    `EnergyPlus ${simulationBasis.epJsonVersion} Binding: Digest ${simulationBasis.epJsonShortDigest} · ${simulationBasis.counts.zones} Zones · ${simulationBasis.counts.surfaces} Surfaces · ${simulationBasis.counts.fenestrations} Fenestrations · ${simulationBasis.counts.constructions} Constructions · Solar: ${simulationBasis.solarDistribution}`,
  );
  lines.push(
    `Reference: ${metric ? "U-factors in W/(m²·K), R-eff (RSI) in m²·K/W" : "U-factors in Btu/(h-ft2-F), R-eff in h-ft2-F/Btu"} (includes air films). Prescriptive limits per ASHRAE 90.1-2019 Sec. 5.5 Climate Zone ${simulationBasis.climateZone}.`,
  );

  return {
    text: lines.join("\n"),
    unresolved: [],
    dependsOn: collectDeps(report, resolved.extraDeps),
  };
}

/**
 * Render the ASHRAE 183 / 62.1 HVAC Load Basis & EnergyPlus 26.1 Assumptions Schedule.
 * Reports exact per-space occupancy, LPD, EPD, infiltration ACH, outdoor air,
 * thermostat setpoints, hours of people, lights and equipment, site design days, sizing factors, and solver provenance.
 */
export function renderLoadAssumptionsTable(
  model: BlockTableModel,
  scope: AirTableScope,
): RenderedBlock {
  const full = asFullModel(model);
  const resolved = resolveScope(full.elements, scope);
  if (resolved.unresolved.length > 0) {
    return {
      text: `${LOAD_ASSUMPTIONS_TABLE_TITLE}\nScope unavailable (${resolved.label}).`,
      unresolved: [...resolved.unresolved],
      dependsOn: [...resolved.extraDeps],
    };
  }

  const metric = isMetric(model);
  const report = extractThermalEnvelopeAndAssumptions(full, {
    sourcePrecision: metric,
    ...(resolved.spaceIds ? { spaceIds: resolved.spaceIds } : {}),
  });
  const { spaceAssumptions, simulationBasis } = report;
  const area = (ft2: number): string => (metric ? m2(ft2) : fmtInt(ft2));
  const height = (ft: number): string => (metric ? `${fmtFixed(convert(ft, "ft", "m"), 2)} m` : `${fmtFixed(ft, 1)}'`);
  const perArea = (wPerFt2: number): string => (metric ? fmtFixed(convert(wPerFt2, "W/ft2", "W/m2"), 1) : fmtFixed(wPerFt2, 2));
  const flow = (cfm: number): string => (metric ? lps(cfm) : fmtInt(cfm));
  const temp = (f: number): string => (metric ? degC(f) : `${fmtFixed(f, 0)}F`);

  const lines: string[] = [
    `${LOAD_ASSUMPTIONS_TABLE_TITLE} — ${resolved.label}`,
    metric
      ? "SPACE | ZONE | AREA (m²) | CLG HT | OCC (m²/P) | LPD (W/m²) | EPD (W/m²) | INFIL (ACH / L/s) | OA (L/s) | CLG / HTG SP | GAIN HOURS | E+ GEOM"
      : "SPACE | ZONE | AREA (FT2) | CLG HT | OCC (SF/P) | LPD (W/SF) | EPD (W/SF) | INFIL (ACH / CFM) | OA (CFM) | CLG / HTG SP | GAIN HOURS | E+ GEOM",
  ];

  if (spaceAssumptions.length === 0) {
    lines.push("No conditioned spaces found in scope.");
    return {
      text: lines.join("\n"),
      unresolved: ["load_assumptions"],
      dependsOn: collectDeps(report, resolved.extraDeps),
    };
  }

  let totalAreaFt2 = 0;
  let totalOcc = 0;
  let totalLightW = 0;
  let totalEquipW = 0;
  let totalInfilCfm = 0;
  let totalOaCfm = 0;
  let weightedHt = 0;

  for (const sp of spaceAssumptions) {
    totalAreaFt2 += sp.areaFt2;
    totalOcc += sp.occupants;
    totalLightW += sp.lightingW;
    totalEquipW += sp.equipmentW;
    totalInfilCfm += sp.infiltrationCfm;
    totalOaCfm += sp.totalOaCfm;
    weightedHt += sp.ceilingHeightFt * sp.areaFt2;

    const occCell = sp.occupants > 0 ? `${fmtFixed(sp.occupants, 0)} (${metric ? m2(sp.ft2PerPerson) : fmtInt(sp.ft2PerPerson)})` : "0";
    const lpdCell = `${perArea(sp.lpdWPerFt2)} [${shortSourceTag(sp.lightingSource)}]`;
    const epdCell = `${perArea(sp.epdWPerFt2)} [${shortSourceTag(sp.equipmentSource)}]`;
    const infilCell = `${fmtFixed(sp.infiltrationAch, 2)} / ${flow(sp.infiltrationCfm)}`;
    const oaRates = metric
      ? `${fmtFixed(convert(sp.oaRpCfmPerPerson, "cfm/occ", "L/s/occ"), 1)}/${fmtFixed(convert(sp.oaRaCfmPerFt2, "cfm/ft2", "L/s/m2"), 2)}`
      : `${fmtFixed(sp.oaRpCfmPerPerson, 0)}/${fmtFixed(sp.oaRaCfmPerFt2, 2)}`;
    const oaCell = `${flow(sp.totalOaCfm)} (${oaRates})`;
    const spCell = `${temp(sp.coolingSetpointF)} / ${temp(sp.heatingSetpointF)}`;
    const geomCell = sp.isConvex ? "Convex" : "Non-Conv";

    lines.push(
      [
        `${sp.spaceNumber} ${sp.spaceName}`,
        sp.zoneName,
        metric ? fmtFixed(sp.areaM2, 1) : fmtInt(sp.areaFt2),
        height(sp.ceilingHeightFt),
        occCell,
        lpdCell,
        epdCell,
        infilCell,
        oaCell,
        spCell,
        `${sp.gainHours.coolingDay} [${gainHoursTag(sp.gainHours)}]`,
        geomCell,
      ].join(" | "),
    );
  }

  const avgHt = totalAreaFt2 > 1e-4 ? weightedHt / totalAreaFt2 : 0;
  const avgLpd = totalAreaFt2 > 1e-4 ? totalLightW / totalAreaFt2 : 0;
  const avgEpd = totalAreaFt2 > 1e-4 ? totalEquipW / totalAreaFt2 : 0;

  lines.push(
    [
      "TOTAL / WEIGHTED AVG",
      `${spaceAssumptions.length} Spaces`,
      area(totalAreaFt2),
      height(avgHt),
      `${fmtFixed(totalOcc, 0)} (${totalOcc > 0 ? area(totalAreaFt2 / totalOcc) : "—"})`,
      `${perArea(avgLpd)} (${fmtFixed(totalLightW / 1000, 1)} kW)`,
      `${perArea(avgEpd)} (${fmtFixed(totalEquipW / 1000, 1)} kW)`,
      `${flow(totalInfilCfm)} ${metric ? "L/s" : "CFM"}`,
      `${flow(totalOaCfm)} ${metric ? "L/s" : "CFM"}`,
      `${temp(simulationBasis.coolingSetpointF)} / ${temp(simulationBasis.heatingSetpointF)}`,
      "—",
      simulationBasis.nonConvexSpaceNames.length === 0 ? "All Convex" : `${simulationBasis.nonConvexSpaceNames.length} NC`,
    ].join(" | "),
  );

  const named = new Map(spaceAssumptions.flatMap((sp) => (sp.gainHours.scheduleKey ? [[sp.gainHours.scheduleKey, sp.gainHours.scheduleName] as const] : [])));
  lines.push(
    `Gain hours: people, lights and equipment on a cooling design day. [Room]=Own hours, [Suite]=Inherited, [Unit]=Serving unit. Full all day if [None]=Unassigned, [Invalid]=Unusable schedule or [No rule]=No cooling day rule.${named.size > 0 ? ` Schedules: ${[...named.values()].join(", ")}.` : ""}`,
  );

  const ddParts = simulationBasis.designDays.map((dd) => {
    const moisture = dd.humidity ? designHumidityText(dd.humidity, metric, true) : "Humidity assumed";
    return `${dd.label}: ${metric ? degC(dd.dryBulbF) : `${fmtFixed(dd.dryBulbF, 1)}F`} DB / ${moisture}`;
  });

  lines.push(
    `Design Conditions: ${simulationBasis.siteLabel} (${fmtFixed(simulationBasis.latitudeDeg, 2)}N, ${fmtFixed(simulationBasis.longitudeDeg, 2)}E, ${metric ? `Elev ${fmtFixed(convert(simulationBasis.elevationFt, "ft", "m"), 1)} m, Patm ${fmtFixed(simulationBasis.barometricPressureKPa, 1)} kPa` : `Elev ${fmtInt(simulationBasis.elevationFt)} ft, Patm ${fmtFixed(simulationBasis.barometricPressurePsia, 2)} psia`}, CZ ${simulationBasis.climateZone})`,
  );
  if (ddParts.length > 0) {
    lines.push(`Design Days: ${ddParts.join(" · ")}`);
  }
  lines.push(
    `EnergyPlus ${simulationBasis.epJsonVersion} Basis: Sizing Factors ${fmtFixed(simulationBasis.coolingSizingFactor, 2)} Clg / ${fmtFixed(simulationBasis.heatingSizingFactor, 2)} Htg · Timesteps ${simulationBasis.timestepsPerHour}/hr · Terrain ${simulationBasis.terrain} · Solar ${simulationBasis.solarDistribution} · Digest ${simulationBasis.epJsonShortDigest}`,
  );
  lines.push(
    `Solver Status: ${simulationBasis.solverProvenance.label} (${simulationBasis.solverProvenance.loadPointCount} thermal load points). Source tags: [Mdl]=Model authored, [Use]=Space use, [LP]=Load point, [Def]=ASHRAE 90.1/62.1 default.`,
  );

  return {
    text: lines.join("\n"),
    unresolved: [],
    dependsOn: collectDeps(report, resolved.extraDeps),
  };
}

export const ENVELOPE_ASSUMPTIONS_BLOCK_TABLES: readonly BlockTableDef[] = [
  {
    kind: BUILDING_ENVELOPE_TABLE_KIND,
    title: BUILDING_ENVELOPE_TABLE_TITLE,
    editableSchedule: {
      matchNames: ["Building Envelope Thermal Schedule", "Wall Type Schedule"],
      label: "Building Envelope Thermal Schedule",
    },
    render(model, table) {
      if (table.kind !== BUILDING_ENVELOPE_TABLE_KIND) {
        return { text: "", unresolved: [], dependsOn: [] };
      }
      return renderBuildingEnvelopeTable(model, table.scope);
    },
  },
  {
    kind: LOAD_ASSUMPTIONS_TABLE_KIND,
    title: LOAD_ASSUMPTIONS_TABLE_TITLE,
    editableSchedule: {
      matchNames: ["Space Thermal Loads Schedule"],
      label: "Space Thermal Loads Schedule",
    },
    render(model, table) {
      if (table.kind !== LOAD_ASSUMPTIONS_TABLE_KIND) {
        return { text: "", unresolved: [], dependsOn: [] };
      }
      return renderLoadAssumptionsTable(model, table.scope);
    },
  },
];
