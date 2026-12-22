// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { defineCalc, type CalcIssue, type CalcOutput } from "@permitzip/bim-calc";
import {
  asElementId,
  elementsOfKind,
  leafSpaceIndex,
  siteOf,
  spaceLabel,
  spaceRoleOf,
  spacesOfZone,
  unitSystemOf,
  type AirTableScope,
  type ElementId,
  type ModelState,
  type Zone,
} from "@permitzip/bim-kernel";
import {
  COOLING_SOLAR_HOURS,
  roomGainSchedules,
  DEFAULT_SUPPLY_FAN,
  extractThermalEnvelopeAndAssumptions,
  type DesignDayBasisRow,
  type LoadAssumptionSource,
  type SolverProvenanceSummary,
} from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { hourText, pointsByRoom, readSpaceThermalLoads } from "../blocks/thermal-loads-table";
import { runDesignDayLoads, type DesignDayLoadsDetail, type DesignDaySpaceLoadRow, type IncompleteUnitLoadRow, type UnitPeakLoadRow } from "./thermal-loads-plugin";
import { unitsServingSpaces } from "./unit-cooling";

/**
 * One load calculation report, as data: what the building, its units and its
 * rooms need, what makes up those loads, what was assumed, and whether the
 * loads saved in the model still agree. The sheet, the script and the
 * calculation read this, so they print the same numbers.
 *
 * It never fills a gap quietly. Every input the model does not state is listed
 * in `toConfirm`, and a room or unit that could not be worked is named.
 */

const COLLATOR = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });

export interface LoadReportOptions {
  readonly scope?: AirTableScope;
  /** Only these rooms (within the scope). */
  readonly spaceIds?: readonly string[];
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  readonly indoorRhPct?: number;
  readonly supplyDeltaTF?: number;
  readonly heatingSupplyDeltaTF?: number;
}

/** One thing the calculation assumed or could not do, in words, with the rooms or units it touches. */
export interface LoadReportItem {
  readonly topic: "site" | "weather" | "people" | "lighting" | "plug_loads" | "infiltration" | "outdoor_air" | "envelope" | "supply_air" | "fan" | "peak_hour" | "rooms" | "equipment" | "saved_loads" | "geometry";
  readonly message: string;
  /** Room labels or unit marks. Empty when it is about the whole building. */
  readonly where: readonly string[];
}

export interface LoadReportRoom extends DesignDaySpaceLoadRow {
  readonly label: string;
  readonly zoneName: string | null;
  /** The marks of the units serving the room. */
  readonly unitMarks: readonly string[];
  /** The cooling and heating loads saved on the room, or null when none are. */
  readonly savedCoolingBtuh: number | null;
  readonly savedHeatingBtuh: number | null;
}

/** One part of the load, for every room at its own peak. */
export interface LoadReportPart {
  readonly part: string;
  readonly coolingBtuh: number | null;
  readonly heatingBtuh: number | null;
}

/** Whether the loads saved in the model agree with this calculation. */
export type SavedLoadStatus = "agree" | "differ" | "incomplete" | "not_saved" | "another_engine";

export interface LoadCalculationReport {
  readonly scopeLabel: string;
  readonly basis: {
    readonly site: string;
    readonly climateZone: string;
    readonly designDays: readonly DesignDayBasisRow[];
    readonly indoorCoolingF: number;
    readonly indoorHeatingF: number;
    readonly indoorRhPct: number;
    readonly coolingSupplyDeltaTF: number;
    readonly heatingSupplyDeltaTF: number;
    /** Digest of the compiled model input, to tell two reports apart. */
    readonly inputDigest: string;
    readonly method: string;
  };
  readonly building: {
    /** Noncoincident sum of room-only peaks, before ventilation and fan heat. */
    readonly roomOnly: {
      readonly sensibleBtuh: number | null;
      readonly latentBtuh: number | null;
      readonly coolingBtuh: number | null;
      readonly heatingBtuh: number;
    };
    readonly roomCount: number;
    readonly floorAreaFt2: number;
    /** Reference sum with untreated outdoor air at each room’s own peak. */
    readonly sumOfRoomPeaksBtuh: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly heatingBtuh: number;
    readonly supplyCfm: number;
    readonly outdoorAirCfm: number;
    readonly coolingBtuhPerFt2: number | null;
    readonly heatingBtuhPerFt2: number | null;
    readonly ft2PerTon: number | null;
  };
  /** Each unit's coil load at its own peak hour, for units whose outdoor air path is known. Check product data at these conditions before selecting. */
  readonly units: readonly UnitPeakLoadRow[];
  /** Units whose coil load can't be worked, why, and what their rooms need at one hour. */
  readonly incompleteUnits: readonly IncompleteUnitLoadRow[];
  readonly parts: readonly LoadReportPart[];
  readonly rooms: readonly LoadReportRoom[];
  readonly savedLoads: { readonly status: SavedLoadStatus; readonly engine: SolverProvenanceSummary; readonly message: string };
  /** Every input the model does not state, and everything left out. Read it before using the numbers. */
  readonly toConfirm: readonly LoadReportItem[];
  /** How many sheet blocks each list needs. */
  readonly pages: { readonly rooms: number; readonly assumptions: number };
  readonly dependsOn: readonly ElementId[];
}

/** Rows of a sheet table before the list goes on in another block. */
export const LOAD_REPORT_ROWS_PER_PAGE = 40;
const pagesFor = (rows: number): number => Math.max(1, Math.ceil(rows / LOAD_REPORT_ROWS_PER_PAGE));

export const LOAD_REPORT_METHOD =
  `Design-day reference calculation: each hour from ${hourText(COOLING_SOLAR_HOURS.first)} to ${hourText(COOLING_SOLAR_HOURS.last)} solar time on every cooling design day (all 24 hours when any room follows a gain schedule), and the coldest design day for heating with no credit for sun, people or lights. Heat gains count in the hour they occur, with no storage in the building, so a sunny or heavy building can peak lower and later than shown. EnergyPlus models storage: use it to confirm the loads before final equipment selection.`;

const INDOOR_COOLING_F = 75;
const INDOOR_HEATING_F = 70;
const INDOOR_RH_PCT = 50;
/** A saved load this close to the calculated one is the same load, rounded. */
const SAME_LOAD = { share: 0.005, btuh: 5 };

const round = (v: number, digits = 0): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const sum = <T>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((total, row) => total + of(row), 0);
const sameLoad = (saved: number, worked: number): boolean => Math.abs(saved - worked) <= Math.max(SAME_LOAD.btuh, Math.abs(worked) * SAME_LOAD.share);

interface Scope {
  readonly label: string;
  /** Rooms the scope covers, sub-rooms in place of a split room. */
  readonly spaceIds: ReadonlySet<string>;
  readonly dependsOn: readonly ElementId[];
}

function scopeOf(model: ModelState, scope: AirTableScope): Scope | null {
  const { elements } = model;
  const leavesOf = leafSpaceIndex(elements);
  const leaves = (ids: readonly ElementId[]): ReadonlySet<string> => new Set(ids.flatMap((id) => leavesOf(id)));
  const spaces = elementsOfKind(elements, "space");
  switch (scope.kind) {
    case "model":
      return { label: "Whole building", spaceIds: leaves(spaces.map((s) => s.id)), dependsOn: [] };
    case "level": {
      const level = elements[scope.levelId];
      return level?.kind === "level" ? { label: `Level ${level.name}`, spaceIds: leaves(spaces.filter((s) => s.levelId === level.id).map((s) => s.id)), dependsOn: [level.id] } : null;
    }
    case "zone": {
      const zone = elements[scope.zoneId];
      return zone?.kind === "zone" ? { label: `Zone ${zone.name}`, spaceIds: leaves(spacesOfZone(elements, zone.id).map((s) => s.id)), dependsOn: [zone.id] } : null;
    }
  }
}

/** Each room's thermal or ventilation zone. */
function zoneBySpace(model: ModelState): ReadonlyMap<string, Zone> {
  const leavesOf = leafSpaceIndex(model.elements);
  const out = new Map<string, Zone>();
  for (const zone of elementsOfKind(model.elements, "zone")) {
    if (zone.purpose !== "thermal" && zone.purpose !== "ventilation") continue;
    for (const space of spacesOfZone(model.elements, zone.id)) {
      for (const id of leavesOf(space.id)) if (!out.has(id) || zone.purpose === "thermal") out.set(id, zone);
    }
  }
  return out;
}

/** The report, or a plain reason there is none. */
export function buildLoadCalculationReport(model: ModelState, options: LoadReportOptions = {}): LoadCalculationReport | { readonly problem: string } {
  const { elements } = model;
  const scope = scopeOf(model, options.scope ?? { kind: "model" });
  if (!scope) return { problem: "The level or zone this report covers no longer exists. Pick another, or report the whole building." };
  const zones = zoneBySpace(model);
  const leavesOf = leafSpaceIndex(elements);
  const asked = options.spaceIds ? new Set<string>(options.spaceIds.flatMap((id) => leavesOf(asElementId(id)))) : null;
  const inScope = [...scope.spaceIds].filter((id) => {
    const space = elements[id];
    return (!asked || asked.has(id)) && space?.kind === "space" && spaceRoleOf(space) !== "plenum";
  });
  // With no zones at all, every room counts. With zones, a room in none of them is left out and said so.
  const unzoned = zones.size > 0 ? inScope.filter((id) => !zones.has(id)) : [];
  const wanted = new Set(zones.size > 0 ? inScope.filter((id) => zones.has(id)) : inScope);
  if (wanted.size === 0) return { problem: "No rooms to report. Draw rooms with a floor outline and put them in a thermal zone, then run it again." };

  // A unit's peak needs every room it serves, wherever it is.
  const served = unitsServingSpaces(elements, wanted);
  const evaluatedIds = [...new Set([...wanted, ...served.flatMap((s) => s.spaceIds)])];
  const run = runDesignDayLoads(model, {
    space_ids: evaluatedIds,
    ...(options.indoorCoolingF !== undefined ? { indoor_cooling_f: options.indoorCoolingF } : {}),
    ...(options.indoorHeatingF !== undefined ? { indoor_heating_f: options.indoorHeatingF } : {}),
    ...(options.indoorRhPct !== undefined ? { indoor_rh_pct: options.indoorRhPct } : {}),
    ...(options.supplyDeltaTF !== undefined ? { supply_delta_t_f: options.supplyDeltaTF } : {}),
    ...(options.heatingSupplyDeltaTF !== undefined ? { heating_supply_delta_t_f: options.heatingSupplyDeltaTF } : {}),
  });
  const detail: DesignDayLoadsDetail | null = run.detail;
  const worked = (detail?.spaces ?? []).filter((r) => wanted.has(r.spaceId));
  if (!detail || worked.length === 0) return { problem: "None of these rooms could be worked. Give them a floor outline, then run it again." };

  const env = extractThermalEnvelopeAndAssumptions(model, { spaceIds: new Set(worked.map((r) => r.spaceId as string)) });
  const loadsOf = pointsByRoom(elements);
  const doubled = new Set<string>();
  const labelOf = (id: string): string => {
    const el = elements[id];
    return el?.kind === "space" ? spaceLabel(el) : id;
  };
  const marksBySpace = new Map<string, string[]>();
  for (const { spaceIds, unit } of served) {
    for (const id of spaceIds) {
      const marks = marksBySpace.get(id) ?? [];
      marks.push(unit.mark || unit.id);
      marksBySpace.set(id, marks);
    }
  }
  const savedIds: ElementId[] = [];
  const rooms: LoadReportRoom[] = worked
    .map((row): LoadReportRoom => {
      const saved = readSpaceThermalLoads(loadsOf.get(row.spaceId) ?? []);
      if (saved.duplicateCalculation) doubled.add(row.spaceId);
      savedIds.push(...saved.loadPointIds);
      return {
        ...row,
        label: labelOf(row.spaceId),
        zoneName: zones.get(row.spaceId)?.name ?? null,
        unitMarks: marksBySpace.get(row.spaceId) ?? [],
        savedCoolingBtuh: saved.coolingTotalBtuh === null ? null : round(saved.coolingTotalBtuh),
        savedHeatingBtuh: saved.heatingTotalBtuh === null ? null : round(saved.heatingTotalBtuh),
      };
    })
    .sort((a, b) => COLLATOR.compare(a.label, b.label) || (a.spaceId < b.spaceId ? -1 : 1));

  const floorAreaFt2 = sum(rooms, (r) => r.floorAreaFt2);
  const totalRoomPeak = (key: "sensibleBtuh" | "latentBtuh" | "totalBtuh") => {
    let total = 0;
    for (const r of rooms) {
      if (!r.roomCoolingPeak) return null;
      total += r.roomCoolingPeak[key];
    }
    return round(total);
  };
  const cooling = sum(rooms, (r) => r.coolingTotalBtuh);
  const heating = sum(rooms, (r) => r.heatingTotalBtuh);
  const cooled = (of: (c: LoadReportRoom["components"]) => number): number => round(sum(rooms, (r) => of(r.components)));
  const heated = (of: (c: LoadReportRoom["heatingComponents"]) => number): number => round(sum(rooms, (r) => of(r.heatingComponents)));
  // A cold or shaded room can clamp at zero, so the parts may not reach the total. Say so instead of hiding it.
  const parts: LoadReportPart[] = [
    { part: "Walls, roofs and floors", coolingBtuh: cooled((c) => c.envelopeBtuh), heatingBtuh: heated((c) => c.envelopeBtuh + c.groundBtuh) },
    { part: "Windows and doors, by temperature", coolingBtuh: cooled((c) => c.glazingConductionBtuh), heatingBtuh: heated((c) => c.glazingBtuh) },
    { part: "Windows and doors, sun", coolingBtuh: cooled((c) => c.glazingSolarBtuh), heatingBtuh: null },
    { part: "People, sensible", coolingBtuh: cooled((c) => c.peopleSensibleBtuh), heatingBtuh: null },
    { part: "People, latent", coolingBtuh: cooled((c) => c.peopleLatentBtuh), heatingBtuh: null },
    { part: "Lights", coolingBtuh: cooled((c) => c.lightingBtuh), heatingBtuh: null },
    { part: "Plug-in equipment", coolingBtuh: cooled((c) => c.equipmentBtuh), heatingBtuh: null },
    { part: "Air leakage, sensible and latent", coolingBtuh: cooled((c) => c.infiltrationBtuh), heatingBtuh: heated((c) => c.infiltrationBtuh) },
    { part: "Outdoor air, sensible", coolingBtuh: cooled((c) => c.ventilationSensibleBtuh), heatingBtuh: heated((c) => c.ventilationBtuh) },
    { part: "Outdoor air, latent", coolingBtuh: cooled((c) => c.ventilationLatentBtuh), heatingBtuh: null },
  ];
  const left = { cooling: round(cooling - sum(parts, (p) => p.coolingBtuh ?? 0)), heating: round(heating - sum(parts, (p) => p.heatingBtuh ?? 0)) };
  // Ten rounded rows can miss the total by a few Btu/h.
  if (Math.abs(left.cooling) > rooms.length * 10 || Math.abs(left.heating) > rooms.length * 10) {
    parts.push({ part: "Not split (rooms with no net load in some part)", coolingBtuh: left.cooling, heatingBtuh: left.heating });
  }

  // ------------------------------------------------------------------ what to confirm
  const toConfirm: LoadReportItem[] = [];
  const add = (topic: LoadReportItem["topic"], message: string, where: readonly string[] = []): void => {
    toConfirm.push({ topic, message, where });
  };
  const basis = env.simulationBasis;
  const metric = unitSystemOf(model) === "metric";
  const difference = (deltaF: number): string => (metric ? `${round((deltaF * 5) / 9, 1)} K` : `${deltaF} °F`);
  if (basis.locationAssumed) add("site", `The site has no location, so ${basis.latitudeDeg.toFixed(2)}, ${basis.longitudeDeg.toFixed(2)} is assumed. Set the site's location: it sets the sun and the air pressure.`);
  if (env.compiled.defaultDesignDays) add("weather", "The site has no design conditions, so generic summer and winter days are used. Add the published design conditions for the nearest station.");
  if (basis.climateZoneSource === "assumed_default") add("weather", `The site has no climate zone and no known weather station is near it, so ${basis.climateZone} is assumed. Set the climate zone from the code's county table.`);
  if (basis.climateZoneSource === "nearest_reference_station" || basis.climateZoneSource === "weather_station") {
    add("weather", `The site has no climate zone, so ${basis.climateZone} is taken from the ${basis.climateZoneSource === "weather_station" ? "site's" : "nearest known"} weather station. Set the climate zone from the code's county table.`);
  }

  const assumed = (topic: LoadReportItem["topic"], source: (r: (typeof env.spaceAssumptions)[number]) => LoadAssumptionSource | string, message: string): void => {
    const where = env.spaceAssumptions.filter((r) => source(r) === "ashrae_default").map((r) => labelOf(r.spaceId));
    if (where.length > 0) add(topic, message, where);
  };
  assumed("people", (r) => r.occupantSource, "No occupancy is given, so a general office density is assumed.");
  assumed("lighting", (r) => r.lightingSource, "No lighting power is given, so a general office value is assumed.");
  assumed("plug_loads", (r) => r.equipmentSource, "No plug load is given, so a general office value is assumed.");
  const typical = env.spaceAssumptions.filter((r) => r.equipmentSource === "space_use").map((r) => labelOf(r.spaceId));
  if (typical.length > 0) add("plug_loads", "Equipment heat is the typical value for the room's use. Heat from equipment placed in the room, such as server racks or kitchen equipment, isn't counted. Add it to the room.", typical);
  assumed("outdoor_air", (r) => r.oaSource, `No outdoor air rate is given, so ${metric ? "2.4 L/s per person plus 0.3 L/s per m²" : "5 cfm per person plus 0.06 cfm per ft²"} is assumed.`);
  const leaky = env.spaceAssumptions.filter((r) => r.infiltrationSource === "ashrae_default" && r.infiltrationAch > 0);
  if (leaky[0]) add("infiltration", `No air leakage is given, so ${leaky[0].infiltrationAch} air changes per hour is assumed. No standard states this value: confirm it for the building.`, leaky.map((r) => labelOf(r.spaceId)));
  const byDefault = env.assemblies.filter((a) => a.thermalSource === "ASHRAE Default");
  if (byDefault.length > 0) add("envelope", "No insulation value is given, so a typical one is assumed. Set the U-factor, R-value or SHGC on the type.", byDefault.map((a) => `${a.category}: ${(metric ? a.metricAssemblyName : undefined) ?? a.assemblyName}`));

  add("supply_air", `Room airflow assumes supply air ${difference(detail.supplyAirAssumption.coolingDeltaTF)} below the room in cooling and ${difference(detail.supplyAirAssumption.heatingDeltaTF)} above it in heating. Set these to the selected unit's supply air.`);
  const openReturns = detail.units.filter((u) => u.openReturn).map((u) => u.mark);
  if (openReturns.length > 0) add("equipment", "An open return uses room temperature and humidity. Verify the return path and heat picked up in the ceiling plenum.", openReturns);
  const fans = detail.units.filter((u) => u.fanAssumed).map((u) => u.mark);
  if (fans.length > 0) add("fan", `The unit gives no fan data, so ${DEFAULT_SUPPLY_FAN.pressureRisePa} Pa at ${DEFAULT_SUPPLY_FAN.totalEfficiency * 100}% efficiency is assumed.`, fans);
  const unrated = detail.units.filter((u) => u.ratedBtuh === null).map((u) => u.mark);
  if (unrated.length > 0) add("equipment", "The unit gives no cooling capacity. Add it from the product data.", unrated);
  const airOf = new Map(detail.spaces.map((r) => [r.spaceId as string, r.oaCfm]));
  const short = detail.units.filter((u) => u.outdoorAirCfm < sum(u.spaceIds, (id) => airOf.get(id) ?? 0) * 0.99 - 1).map((u) => u.mark);
  if (short.length > 0) add("equipment", "The unit is scheduled with less outdoor air than its rooms need, so its peak leaves the rest out. Say which unit brings in the rest.", short);
  const rated = detail.units.filter((u) => u.ratedBtuh !== null).map((u) => u.mark);
  if (rated.length > 0) add("equipment", "The nameplate figure is not the unit's capacity at these conditions. Check total and sensible capacity in its product data.", rated);
  const byReason = new Map<string, string[]>();
  for (const u of detail.incompleteUnits) byReason.set(u.reason, [...(byReason.get(u.reason) ?? []), u.mark]);
  for (const [reason, marks] of byReason) add("equipment", `The unit's coil load can't be worked. ${reason}`, marks);
  const { last } = COOLING_SOLAR_HOURS;
  const atLast = [
    ...detail.units.filter((u) => u.hour === last).map((u) => u.mark),
    ...detail.incompleteUnits.filter((u) => u.roomPeak?.hour === last).map((u) => u.mark),
    ...rooms.filter((r) => r.roomCoolingPeak?.hour === last).map((r) => r.label),
  ];
  if (atLast.length > 0 && !roomGainSchedules(model).bySpace.size) add("peak_hour", `The cooling peak is at ${hourText(last)} solar time, the last hour worked, so a later peak would not show here. Glass facing west to northwest can do this where evenings stay warm. Check the evening hours in EnergyPlus before you size these.`, atLast);
  add("outdoor_air", "Room loads exclude outdoor air. With separate delivery, check the supply temperature, humidity and flow where the air enters the room or return. Count it only once.");
  const underPlenum = worked.filter((r) => r.underReturnPlenum).map((r) => labelOf(r.spaceId));
  add("supply_air", "Lighting counts once in the room. This method omits return plenum heat pickup. Check the return path separately in EnergyPlus before sizing.", underPlenum);
  const unserved = rooms.filter((r) => r.unitMarks.length === 0).map((r) => r.label);
  if (unserved.length > 0) add("rooms", "No unit serves these rooms. Assign their zone to a unit.", unserved);
  if (unzoned.length > 0) add("rooms", "These rooms are in no thermal zone, so they are left out of every total.", unzoned.map(labelOf).sort(COLLATOR.compare));
  const workedIds = new Set<string>(worked.map((r) => r.spaceId));
  const missing = [...wanted].filter((id) => !workedIds.has(id));
  if (missing.length > 0) add("rooms", "These rooms have no floor outline, so they are left out of every total.", missing.map(labelOf).sort(COLLATOR.compare));
  const nonConvex = rooms.filter((r) => !r.isConvex).map((r) => r.label);
  if (nonConvex.length > 0) add("geometry", "These rooms have inside corners. EnergyPlus spreads sun differently in them, so its loads can differ more here.", nonConvex);

  // ------------------------------------------------------------------ saved loads
  const engine = basis.solverProvenance;
  const noSaved = rooms.every((r) => r.savedCoolingBtuh === null && r.savedHeatingBtuh === null);
  const incomplete = rooms.filter((r) => r.savedCoolingBtuh === null || r.savedHeatingBtuh === null);
  const differ = rooms.filter(
    (r) => doubled.has(r.spaceId) || (r.savedCoolingBtuh !== null && !sameLoad(r.savedCoolingBtuh, r.coolingTotalBtuh)) || (r.savedHeatingBtuh !== null && !sameLoad(r.savedHeatingBtuh, r.heatingTotalBtuh)),
  );
  const status: SavedLoadStatus =
    noSaved && doubled.size === 0 ? "not_saved" : engine.mode !== "ashrae_design_day_reference" && engine.mode !== "not_run" ? "another_engine" : differ.length > 0 ? "differ" : incomplete.length > 0 ? "incomplete" : "agree";
  const savedMessage: Readonly<Record<SavedLoadStatus, string>> = {
    not_saved: "No loads are saved on these rooms. The load schedules on other sheets stay empty until you run the design-day loads and save them.",
    another_engine: `The loads saved on the rooms come from another run (${engine.label}), so they aren't expected to match this calculation.`,
    differ: `The loads saved on ${differ.length} of ${rooms.length} rooms differ from this calculation, so schedules on other sheets show different numbers. The model changed, someone entered a load, or the run used other settings. Run the design-day loads again and save them.`,
    incomplete: `${incomplete.length} of ${rooms.length} rooms lack saved cooling or heating. Run the design-day loads and save them.`,
    agree: "The loads saved on the rooms agree with this calculation.",
  };
  if (doubled.size > 0) add("saved_loads", "These rooms have more than one calculated load saved, so none is used. Keep one.", rooms.filter((r) => doubled.has(r.spaceId)).map((r) => r.label));
  if (status !== "agree") {
    const where = status === "differ" ? differ : status === "incomplete" ? incomplete : [];
    add("saved_loads", savedMessage[status], where.map((r) => r.label));
  }

  const site = siteOf(model);
  const dependsOn = new Set<ElementId>([
    ...(elements.site?.kind === "site" ? [elements.site.id] : []),
    ...scope.dependsOn,
    ...env.compiled.watchedElementIds,
    ...savedIds,
    ...evaluatedIds.map((id) => id as ElementId),
    ...served.flatMap((s) => [s.unit.id, s.unit.typeId, ...s.zones.map((z) => z.id)]),
  ]);
  return {
    scopeLabel: scope.label,
    basis: {
      site: site.location?.label ?? "Site location not set",
      climateZone: basis.climateZone,
      designDays: basis.designDays,
      indoorCoolingF: options.indoorCoolingF ?? INDOOR_COOLING_F,
      indoorHeatingF: options.indoorHeatingF ?? INDOOR_HEATING_F,
      indoorRhPct: options.indoorRhPct ?? INDOOR_RH_PCT,
      coolingSupplyDeltaTF: detail.supplyAirAssumption.coolingDeltaTF,
      heatingSupplyDeltaTF: detail.supplyAirAssumption.heatingDeltaTF,
      inputDigest: basis.epJsonDigest,
      method: LOAD_REPORT_METHOD,
    },
    building: {
      roomOnly: {
        sensibleBtuh: totalRoomPeak("sensibleBtuh"),
        latentBtuh: totalRoomPeak("latentBtuh"),
        coolingBtuh: totalRoomPeak("totalBtuh"),
        heatingBtuh: round(sum(rooms, (r) => r.roomHeatingBtuh)),
      },
      roomCount: rooms.length,
      floorAreaFt2: round(floorAreaFt2),
      sumOfRoomPeaksBtuh: round(cooling),
      sensibleBtuh: round(sum(rooms, (r) => r.coolingSensibleBtuh)),
      latentBtuh: round(sum(rooms, (r) => r.coolingLatentBtuh)),
      heatingBtuh: round(heating),
      supplyCfm: round(sum(rooms, (r) => r.supplyCfm)),
      outdoorAirCfm: round(sum(rooms, (r) => r.oaCfm)),
      coolingBtuhPerFt2: floorAreaFt2 > 0 ? round(cooling / floorAreaFt2, 1) : null,
      heatingBtuhPerFt2: floorAreaFt2 > 0 ? round(heating / floorAreaFt2, 1) : null,
      ft2PerTon: cooling > 0 ? round(floorAreaFt2 / convert(cooling, "Btu/h", "ton_r")) : null,
    },
    units: detail.units,
    incompleteUnits: detail.incompleteUnits,
    parts,
    rooms,
    savedLoads: { status, engine, message: savedMessage[status] },
    toConfirm,
    pages: { rooms: pagesFor(rooms.length), assumptions: pagesFor(toConfirm.length) },
    dependsOn: [...dependsOn].sort(),
  };
}

const reportInput = z.object({
  level_id: z.string().min(1).optional().describe("Report one level."),
  zone_id: z.string().min(1).optional().describe("Report one zone. It wins over level_id."),
  space_ids: z.array(z.string().min(1)).optional().describe("Report only these rooms."),
  indoor_cooling_f: z.number().optional().describe("Indoor cooling setpoint (°F) for every room. Defaults to each room's own, else 75 °F."),
  indoor_heating_f: z.number().optional().describe("Indoor heating setpoint (°F) for every room. Defaults to each room's own, else 70 °F."),
  indoor_rh_pct: z.number().min(10).max(90).optional().describe("Indoor design relative humidity (%). Defaults to 50%."),
  supply_delta_t_f: z.number().min(5).max(35).optional().describe("Room air less supply air in cooling (°F). Defaults to 20 °F. Packaged units often need 13 to 15."),
  heating_supply_delta_t_f: z.number().min(5).max(90).optional().describe("Supply air less room air in heating (°F). Defaults to 34 °F."),
});

export const loadCalculationReportCalc = defineCalc({
  id: "mech.load_calculation_report",
  version: "1.0.0",
  domain: "mechanical",
  title: "Load calculation report",
  summary:
    "One report of the building's heating and cooling loads: each unit at its own peak hour, every room, what makes up the load, whether the loads saved in the model still agree, and every input that was assumed. The same numbers as the load report sheet table.",
  codeFamily: null,
  needsModel: true,
  input: reportInput,
  example: {},
  run: (args, ctx): CalcOutput<LoadCalculationReport | null> => {
    const report = ctx.model
      ? buildLoadCalculationReport(ctx.model, {
          scope: args.zone_id !== undefined ? { kind: "zone", zoneId: asElementId(args.zone_id) } : args.level_id !== undefined ? { kind: "level", levelId: asElementId(args.level_id) } : { kind: "model" },
          ...(args.space_ids !== undefined ? { spaceIds: args.space_ids } : {}),
          ...(args.indoor_cooling_f !== undefined ? { indoorCoolingF: args.indoor_cooling_f } : {}),
          ...(args.indoor_heating_f !== undefined ? { indoorHeatingF: args.indoor_heating_f } : {}),
          ...(args.indoor_rh_pct !== undefined ? { indoorRhPct: args.indoor_rh_pct } : {}),
          ...(args.supply_delta_t_f !== undefined ? { supplyDeltaTF: args.supply_delta_t_f } : {}),
          ...(args.heating_supply_delta_t_f !== undefined ? { heatingSupplyDeltaTF: args.heating_supply_delta_t_f } : {}),
        })
      : { problem: "The load calculation report needs a model." };
    if ("problem" in report) return { values: [], steps: [], issues: [{ severity: "error", message: report.problem, cite: [] }], detail: null };
    const { building } = report;
    return {
      values: [
        { key: "room_count", label: "Rooms", value: building.roomCount, unit: null, cite: [] },
        { key: "sum_of_room_peaks_btuh", label: "Cooling peaks with untreated outdoor air added up", value: building.sumOfRoomPeaksBtuh, unit: "Btu/h", cite: [] },
        { key: "heating_btuh", label: "Heating with untreated outdoor air", value: building.heatingBtuh, unit: "Btu/h", cite: [] },
        { key: "supply_cfm", label: "Room supply airflows added up", value: building.supplyCfm, unit: "cfm", cite: [] },
        { key: "to_confirm", label: "Items to confirm", value: report.toConfirm.length, unit: null, cite: [] },
      ],
      steps: [
        ...report.units.map((u) => ({ label: `${u.mark} at its own peak hour`, detail: `${Math.round(u.totalBtuh)} Btu/h${u.ratedBtuh === null ? ", no nameplate capacity given" : `, nameplate ${Math.round(u.ratedBtuh)} Btu/h for reference only`}`, cite: [] })),
        ...report.incompleteUnits.map((u) => ({ label: `${u.mark}: rooms at one hour`, detail: `${u.roomPeak ? `${Math.round(u.roomPeak.totalBtuh)} Btu/h, without outdoor air or fan heat. ` : ""}${u.reason}`, cite: [] })),
      ],
      issues: report.toConfirm.map((i): CalcIssue => ({ severity: i.topic === "saved_loads" || i.topic === "rooms" ? "warning" : "info", message: i.where.length > 0 ? `${i.message} (${i.where.join(", ")})` : i.message, cite: [] })),
      detail: report,
    };
  },
});
