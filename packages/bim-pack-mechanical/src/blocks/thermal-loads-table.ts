// SPDX-License-Identifier: Apache-2.0

import { convert, measureIn, type Kind, type Measure } from "@permitzip/bim-units";
import {
  asElementId,
  asRevision,
  bagMeasure,
  DEFAULT_SETTINGS,
  elementsOfKind,
  extractModelAnalyticalBoundaries,
  leafSpaceIndex,
  resolveField,
  loadAnchorOf,
  SITE_ID,
  siteBarometricPressurePa,
  siteElevationMm,
  siteOf,
  spaceLabel,
  spacesOfZone,
  type AirTableScope,
  type BimElement,
  type BlockTableDef,
  type ElementId,
  type LoadPointElement,
  tableUnits,
  type BlockTableModel,
  type ModelState,
  type PartInstance,
  type QuantityBag,
  type RenderedBlock,
  type SiteDesignCondition,
  type SpaceAnalyticalBoundaries,
  type Zone,
} from "@permitzip/bim-kernel";
import {
  coilProcess,
  mixAir,
  enthalpyBtuPerLbFromSI,
  psychrometricState,
  type PsychrometricState,
} from "../calc/psychrometrics/engine";
import {
  evaluateAnalyticalDesignDaySpaces,
  designHumidity,
  DEFAULT_SUPPLY_FAN,
  isCalculatedRoomLoad,
  outOfDateAirflowMessage,
  savedAirflowBasis,
  savedAirflowIsOutOfDate,
  type SavedAirflowBasis,
} from "@permitzip/bim-pack-thermal";
import { designAirState } from "../calc/psychrometrics/design-state";
import { evaluateUnitCoolingLoad, unitsServingSpaces, unitVentilation, type EnteredRoomLoad } from "../calc/unit-cooling";
import { scheduledUnitAirflows } from "../calc/ventilation/multi-zone";
import { THERMAL_LOAD_CHANNELS } from "../loads/thermal-channels";

/**
 * Live HVAC thermal load & psychrometric coil sheet block tables (permitzip/mutinybim#307).
 *
 * Both renderers return a deterministic `RenderedBlock` (pipe-delimited rows,
 * summary, status checks, footnotes, `unresolved`, and `dependsOn`) so the
 * kernel's hash, freeze-at-issue, "changed since", and `expandStructuredTableBlocks`
 * bordered sheet table rendering work unchanged.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type ThermalTableScope = AirTableScope;

export const HVAC_LOADS_TABLE_KIND = "mech.thermal_loads_table";
export const HVAC_LOADS_TABLE_TITLE = "HVAC HEATING & COOLING LOADS SCHEDULE";
export const HVAC_LOADS_TABLE_MAX_ROWS = 60;

export const PSYCHROMETRIC_COIL_TABLE_KIND = "mech.psychrometric_coil_table";
export const PSYCHROMETRIC_COIL_TABLE_TITLE = "PSYCHROMETRIC DESIGN CONDITIONS & COIL SCHEDULE";

const COLLATOR = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });

/** Standard indoor design conditions for cooling coil calculations (75 °F DB / 50% RH). */
const INDOOR_COOLING_DB_F = 75;
const INDOOR_COOLING_RH = 0.5;
/** Standard DX cooling coil leaving-air condition (55 °F DB / 95% RH). */
const LEAVING_COIL_DB_F = 55;
const LEAVING_COIL_RH = 0.95;
/** Fallback outdoor RH when a winter design condition omits moisture. */
const DEFAULT_REFERENCE_RH = 0.5;

const COOLING_SENSIBLE_KEYS = ["hvac.cooling_sensible", THERMAL_LOAD_CHANNELS.coolingSensible.name] as const;
const COOLING_LATENT_KEYS = ["hvac.cooling_latent", THERMAL_LOAD_CHANNELS.coolingLatent.name] as const;
const COOLING_TOTAL_KEYS = ["hvac.cooling_total", THERMAL_LOAD_CHANNELS.coolingTotal.name] as const;
const HEATING_TOTAL_KEYS = ["hvac.heating_total", THERMAL_LOAD_CHANNELS.heatingTotal.name] as const;
const SUPPLY_AIRFLOW_KEYS = ["hvac.supply_airflow", "supply_airflow"] as const;

const fmtInt = (v: number): string => Math.round(v).toLocaleString("en-US");
const fmtFixed = (v: number, digits: number): string =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmtIntOrDash = (v: number | null): string => (v === null ? "—" : fmtInt(v));
const fmtFixedOrDash = (v: number | null, digits: number): string => (v === null ? "—" : fmtFixed(v, digits));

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

function firstBagMeasure(bag: QuantityBag | undefined, names: readonly string[], kind: Kind): Measure | null {
  for (const name of names) {
    const m = bagMeasure(bag, name, kind);
    if (m !== null) return m;
  }
  return null;
}

export interface SpaceThermalLoads {
  readonly coolingSensibleBtuh: number | null;
  readonly coolingLatentBtuh: number | null;
  readonly coolingTotalBtuh: number | null;
  readonly heatingTotalBtuh: number | null;
  readonly supplyCfm: number | null;
  /** The airflow could count the outdoor air's load. It may be shown, marked, but nothing may be checked with it. */
  readonly supplyOutOfDate: boolean;
  readonly duplicateCalculation: boolean;
  /** How each saved airflow was sized, for the records that say. */
  readonly airflowBases: readonly SavedAirflowBasis[];
  /** Cooling someone entered, W, apart from what a thermal run worked out. */
  readonly enteredCooling: EnteredRoomLoad | null;
  readonly loadPointIds: readonly ElementId[];
}

export function pointsByRoom(elements: Elements) {
  const byRoom = new Map<ElementId, LoadPointElement[]>();
  for (const lp of elementsOfKind(elements, "load_point")) {
    const anchor = loadAnchorOf(lp);
    if (anchor.kind !== "space") continue;
    const group = byRoom.get(anchor.id);
    if (group) group.push(lp);
    else byRoom.set(anchor.id, [lp]);
  }
  return byRoom;
}

export function readSpaceThermalLoads(
  allLoads: readonly LoadPointElement[],
): SpaceThermalLoads {
  let sensSum = 0;
  let hasSens = false;
  let latSum = 0;
  let hasLat = false;
  let totSum = 0;
  let hasTot = false;
  let heatSum = 0;
  let hasHeat = false;
  let cfmSum = 0;
  let hasCfm = false;
  let supplyOutOfDate = false;
  const airflowBases: SavedAirflowBasis[] = [];
  const entered = { sensibleW: 0, latentW: 0, any: false, worked: false };
  const loadPointIds: ElementId[] = [];
  let roomCalculations = 0;

  for (const lp of allLoads) {
    const sens = firstBagMeasure(lp.values, COOLING_SENSIBLE_KEYS, "thermal_power");
    const lat = firstBagMeasure(lp.values, COOLING_LATENT_KEYS, "thermal_power");
    const tot = firstBagMeasure(lp.values, COOLING_TOTAL_KEYS, "thermal_power");
    const heat = firstBagMeasure(lp.values, HEATING_TOTAL_KEYS, "thermal_power");
    const cfmMeasure = firstBagMeasure(lp.values, SUPPLY_AIRFLOW_KEYS, "flow_air");
    // The generic cfm field can also be exhaust, return or outside air.
    const thermal = !!(sens || lat || tot || heat);
    const calculated = isCalculatedRoomLoad(lp);
    const cfmVal =
      cfmMeasure !== null
        ? measureIn(cfmMeasure, "cfm")
        : (thermal || calculated) && typeof lp.values.cfm === "number" && Number.isFinite(lp.values.cfm) && lp.values.cfm >= 0
          ? lp.values.cfm
          : null;

    if (!thermal && cfmVal === null && !calculated) continue;
    if (calculated) roomCalculations++;

    loadPointIds.push(lp.id);
    if (sens !== null || lat !== null || tot !== null) {
      if (calculated) entered.worked = true;
      else {
        const watts = (m: Measure | null): number => (m === null ? 0 : measureIn(m, "W"));
        entered.any = true;
        entered.latentW += watts(lat);
        // A total with no split counts as sensible.
        entered.sensibleW += tot !== null ? Math.max(0, watts(tot) - watts(lat)) : watts(sens);
      }
    }
    if (sens !== null) {
      sensSum += measureIn(sens, "Btu/h");
      hasSens = true;
    }
    if (lat !== null) {
      latSum += measureIn(lat, "Btu/h");
      hasLat = true;
    }
    // A record typed without a total counts as its sensible plus latent, beside records that have one.
    if (tot !== null || sens !== null || lat !== null) {
      totSum += tot !== null ? measureIn(tot, "Btu/h") : (sens ? measureIn(sens, "Btu/h") : 0) + (lat ? measureIn(lat, "Btu/h") : 0);
      hasTot = true;
    }
    if (heat !== null) {
      heatSum += measureIn(heat, "Btu/h");
      hasHeat = true;
    }
    if (cfmVal !== null) {
      cfmSum += cfmVal;
      hasCfm = true;
      if (savedAirflowIsOutOfDate(lp)) supplyOutOfDate = true;
      const basis = savedAirflowBasis(lp);
      if (basis) airflowBases.push(basis);
    }
  }

  if (roomCalculations > 1) {
    return {
      coolingSensibleBtuh: null, coolingLatentBtuh: null, coolingTotalBtuh: null, heatingTotalBtuh: null,
      supplyCfm: null, supplyOutOfDate: false, duplicateCalculation: true, enteredCooling: null, airflowBases: [], loadPointIds,
    };
  }
  const coolingSensibleBtuh = hasSens ? sensSum : null;
  const coolingLatentBtuh = hasLat ? latSum : null;
  const coolingTotalBtuh = hasTot ? totSum : null;

  return {
    coolingSensibleBtuh,
    coolingLatentBtuh,
    coolingTotalBtuh,
    heatingTotalBtuh: hasHeat ? heatSum : null,
    supplyCfm: hasCfm ? cfmSum : null,
    duplicateCalculation: false,
    supplyOutOfDate,
    airflowBases,
    enteredCooling: entered.any ? { sensibleW: entered.sensibleW, latentW: entered.latentW, only: !entered.worked } : null,
    loadPointIds,
  };
}

/** Read the same totals, aliases and component fallback as the schedule. Group
 * once so neither a plan nor the 3D overlay scans every load for each room. */
export function spaceDensityLoads(
  elements: ModelState["elements"],
  kind: "heating" | "cooling",
): ReadonlyMap<ElementId, { readonly btuh: number; readonly calculatedPeak: boolean }> {
  const byRoom = pointsByRoom(elements);
  const result = new Map<ElementId, { btuh: number; calculatedPeak: boolean }>();
  for (const [id, points] of byRoom) {
    const loads = readSpaceThermalLoads(points);
    const btuh = kind === "heating" ? loads.heatingTotalBtuh : loads.coolingTotalBtuh;
    if (btuh === null || !Number.isFinite(btuh) || btuh <= 0) continue;
    // Only claim a combined peak for design-day writebacks with a saved basis.
    // A manual load, an unknown solver or a component alone cannot establish it.
    const totalKeys = kind === "heating" ? HEATING_TOTAL_KEYS : COOLING_TOTAL_KEYS;
    const calculatedPeak = points.every((lp) => {
      const total = firstBagMeasure(lp.values, totalKeys, "thermal_power");
      if (total) return savedAirflowBasis(lp) !== null;
      return kind === "heating" || !(firstBagMeasure(lp.values, COOLING_SENSIBLE_KEYS, "thermal_power") ||
        firstBagMeasure(lp.values, COOLING_LATENT_KEYS, "thermal_power"));
    });
    result.set(id, { btuh, calculatedPeak });
  }
  return result;
}

export function loadDensityBasisNote(calculatedPeaks: boolean): string {
  return calculatedPeaks ? "Room + outdoor air. Verify delivery and treatment" : "Saved loads. Verify whether outdoor air is included";
}

function scopedSpaceBoundaries(
  fullModel: ModelState,
  scope: ThermalTableScope,
): { readonly spaces: readonly SpaceAnalyticalBoundaries[]; readonly scopeZone: Zone | null } {
  const extracted = extractModelAnalyticalBoundaries(fullModel);
  let filtered: readonly SpaceAnalyticalBoundaries[];
  let scopeZone: Zone | null = null;

  switch (scope.kind) {
    case "model":
      filtered = extracted.spaces;
      break;
    case "level":
      filtered = extracted.spaces.filter((s) => s.levelId === scope.levelId);
      break;
    case "zone": {
      const z = fullModel.elements[scope.zoneId];
      scopeZone = z?.kind === "zone" ? z : null;
      // A zone naming a room split into sub-rooms covers its sub-rooms (the rows the boundaries list).
      const leavesOf = leafSpaceIndex(fullModel.elements);
      const memberIds = new Set<ElementId>(scopeZone ? spacesOfZone(fullModel.elements, scopeZone.id).flatMap((s) => leavesOf(s.id)) : []);
      filtered = extracted.spaces.filter((s) => memberIds.has(s.spaceId));
      break;
    }
  }

  // A return plenum is an energy-model zone, never a room with a conditioning load.
  // Keep its floor and volume out of both the schedule and airflow checks.
  const sorted = filtered.filter((s) => s.spaceRole !== "plenum").sort(
    (a, b) =>
      COLLATOR.compare(a.spaceNumber, b.spaceNumber) ||
      COLLATOR.compare(a.spaceName, b.spaceName) ||
      (a.spaceId < b.spaceId ? -1 : a.spaceId > b.spaceId ? 1 : 0),
  );
  return { spaces: sorted, scopeZone };
}

function spaceDisplayLabel(elements: Elements, b: SpaceAnalyticalBoundaries): string {
  const el = elements[b.spaceId];
  if (el?.kind === "space") return spaceLabel(el);
  return b.spaceNumber ? `${b.spaceNumber} ${b.spaceName}`.trim() : b.spaceName || b.spaceId;
}

function formatSiteLine(model: BlockTableModel): string {
  const site = siteOf(model);
  const label = site.location?.label ?? "Unassigned site (sea-level default)";
  const cz = site.climate?.climateZone ? `Climate Zone ${site.climate.climateZone}` : "Climate Zone —";
  const station = site.climate?.stationId ? ` (${site.climate.stationId})` : "";
  const elevFt = convert(siteElevationMm(site) / 1000, "m", "ft");
  const baroPa = siteBarometricPressurePa(site);
  const baroKpa = convert(baroPa, "Pa", "kPa");
  const baroPsi = convert(baroPa, "Pa", "psi");
  const baroInHg = convert(baroPa, "Pa", "inHg");
  const elev = tableUnits(model)("ft", "length", 0);
  return `Site: ${label} · ${cz}${station} · Elev. ${elev.text(elevFt)} ${elev.symbol} · ISA Barometric Pressure ${fmtFixed(baroKpa, 2)} kPa${elev.same ? ` (${fmtFixed(baroPsi, 2)} psia / ${fmtFixed(baroInHg, 2)} in.Hg)` : ""}`;
}

/** The mark a sheet puts beside an airflow that must be calculated again. */
const OUT_OF_DATE_MARK = " *";

/** "20 °F" or "15 to 20 °F": the supply air differences the listed airflows assume, in the sheet's units. */
function deltaRange(model: BlockTableModel, kelvins: readonly number[]): string {
  const { unit, same, symbol } = tableUnits(model)("delta_degF", "temperature_delta", 0, 1);
  const shown = kelvins.map((k) => Math.round(convert(k, "K", unit) * 10) / 10);
  const low = Math.min(...shown);
  const high = Math.max(...shown);
  return `${low === high ? low : `${low} to ${high}`} ${same ? "°F" : symbol}`;
}

const HVAC_LOADS_HEADER = [
  "Space",
  "Floor Area (ft²)",
  "Ext Wall / WWR",
  "Cooling Sens (Btu/h)",
  "Cooling Lat (Btu/h)",
  "Cooling Total (Btu/h)",
  "Tons",
  "Heating (Btu/h)",
  "Supply (CFM)",
  "ft²/Ton",
].join(" | ");

/** The metric schedule: SI loads in kW, airflow in L/s, and cooling density in W/m² in place of ft²/ton. */
function metricHvacLoadsHeader(area: string, load: string, air: string): string {
  return ["Space", `Floor Area (${area})`, "Ext Wall / WWR", `Cooling Sens (${load})`, `Cooling Lat (${load})`, `Cooling Total (${load})`, `Heating (${load})`, `Supply (${air})`, "W/m²"].join(" | ");
}

/** Cooling per floor area, W/m², from Btu/h and ft²: `—` with no load or no floor. */
function coolingDensityText(coolingBtuh: number | null, floorFt2: number): string {
  const floorM2 = convert(floorFt2, "ft2", "m2");
  return coolingBtuh === null || floorM2 <= 1e-6 ? "—" : fmtInt(convert(coolingBtuh, "Btu/h", "W") / floorM2);
}

/**
 * Renders the live space-by-space HVAC Heating & Cooling Loads schedule block
 * combining 3D analytical boundaries (`extractModelAnalyticalBoundaries`) and
 * per-space calculated HVAC `load_point` records.
 */
export function renderHvacLoadsTable(
  model: BlockTableModel,
  scope: ThermalTableScope = { kind: "model" },
): RenderedBlock {
  const fullModel = asFullModel(model);
  const elements = fullModel.elements;
  const { spaces } = scopedSpaceBoundaries(fullModel, scope);
  const deps = new Set<ElementId>();

  if (elements[SITE_ID]?.kind === "site") deps.add(asElementId(SITE_ID));
  if (scope.kind === "level") deps.add(scope.levelId);
  if (scope.kind === "zone") deps.add(scope.zoneId);

  if (spaces.length === 0) {
    const empty =
      scope.kind === "zone"
        ? "This zone has no footprinted spaces yet. Add spaces to it before evaluating HVAC loads."
        : "No footprinted spaces yet. Draw or generate spaces and assign thermal load points to populate HVAC loads.";
    return { text: [empty, formatSiteLine(model)].join("\n"), unresolved: ["hvac_loads"], dependsOn: [...deps].sort() };
  }

  const allLoads = pointsByRoom(elements);
  const unitOf = tableUnits(model);
  const area = unitOf("ft2", "area", 0);
  const load = unitOf("Btu/h", "thermal_power", 0, 2);
  const air = unitOf("cfm", "flow_air", 0);
  const vol = unitOf("ft3", "volume", 0);
  const metric = !area.same;
  const lines: string[] = [metric ? metricHvacLoadsHeader(area.symbol, load.symbol, air.symbol) : HVAC_LOADS_HEADER];
  const wallCell = (wallFt2: number, pct: number): string =>
    wallFt2 > 0.5 ? `${area.text(wallFt2)} ${area.symbol} / ${fmtFixed(pct, 0)}%` : `0 ${area.symbol} / —`;

  let totalFloorFt2 = 0;
  let coolingFloorFt2 = 0;
  let cooledRooms = 0;
  let duplicateRooms = 0;
  let totalVolumeFt3 = 0;
  let totalExtWallFt2 = 0;
  let totalWindowFt2 = 0;
  let totalSensBtuh = 0;
  let totalLatBtuh = 0;
  let totalCoolBtuh = 0;
  let totalHeatBtuh = 0;
  let totalSupplyCfm = 0;
  let anySens = false;
  let anyLat = false;
  let anyCool = false;
  let anyHeat = false;
  let suppliedRooms = 0;
  let supplyOutOfDate = 0;
  const airflowBases: SavedAirflowBasis[] = [];
  let watertightCount = 0;
  const nonConvexSpaces: string[] = [];

  const shown = spaces.slice(0, HVAC_LOADS_TABLE_MAX_ROWS);

  for (const b of spaces) {
    deps.add(b.spaceId);
    for (const s of b.surfaces) {
      if (s.sourceElementId) deps.add(s.sourceElementId);
      for (const sub of s.subSurfaces) deps.add(sub.elementId);
    }

    const loads = readSpaceThermalLoads(allLoads.get(b.spaceId) ?? []);
    for (const lpId of loads.loadPointIds) deps.add(lpId);
    if (loads.duplicateCalculation) duplicateRooms++;

    const floorFt2 = convert(b.floorAreaM2, "m2", "ft2");
    const volumeFt3 = convert(b.volumeM3, "m3", "ft3");
    const extWallFt2 = convert(b.exteriorWallGrossAreaM2, "m2", "ft2");
    const windowFt2 = convert(b.windowAreaM2, "m2", "ft2");
    const wwrPct = b.wwr * 100;

    totalFloorFt2 += floorFt2;
    totalVolumeFt3 += volumeFt3;
    totalExtWallFt2 += extWallFt2;
    totalWindowFt2 += windowFt2;
    if (b.watertight) watertightCount += 1;

    const label = spaceDisplayLabel(elements, b);
    if (!b.isConvex) {
      nonConvexSpaces.push(`${b.spaceId} ${label}`);
    }

    if (loads.coolingSensibleBtuh !== null) {
      totalSensBtuh += loads.coolingSensibleBtuh;
      anySens = true;
    }
    if (loads.coolingLatentBtuh !== null) {
      totalLatBtuh += loads.coolingLatentBtuh;
      anyLat = true;
    }
    if (loads.coolingTotalBtuh !== null) {
      totalCoolBtuh += loads.coolingTotalBtuh;
      coolingFloorFt2 += floorFt2;
      cooledRooms++;
      anyCool = true;
    }
    if (loads.heatingTotalBtuh !== null) {
      totalHeatBtuh += loads.heatingTotalBtuh;
      anyHeat = true;
    }
    if (loads.supplyCfm !== null) {
      totalSupplyCfm += loads.supplyCfm;
      suppliedRooms += 1;
      if (loads.supplyOutOfDate) supplyOutOfDate += 1;
      airflowBases.push(...loads.airflowBases);
    }

    if (shown.includes(b)) {
      const tons = loads.coolingTotalBtuh !== null ? convert(loads.coolingTotalBtuh, "Btu/h", "ton_r") : null;
      const ft2PerTon = tons !== null && tons > 1e-6 ? floorFt2 / tons : null;
      const badge = b.isConvex ? "" : " [NC]";

      lines.push(
        [
          `${label}${badge}`,
          area.text(floorFt2),
          wallCell(extWallFt2, wwrPct),
          load.text(loads.coolingSensibleBtuh),
          load.text(loads.coolingLatentBtuh),
          load.text(loads.coolingTotalBtuh),
          ...(metric ? [] : [fmtFixedOrDash(tons, 2)]),
          load.text(loads.heatingTotalBtuh),
          `${air.text(loads.supplyCfm)}${loads.supplyOutOfDate ? OUT_OF_DATE_MARK : ""}`,
          metric ? coolingDensityText(loads.coolingTotalBtuh, floorFt2) : fmtIntOrDash(ft2PerTon),
        ].join(" | "),
      );
    }
  }

  const totalWwrPct = totalExtWallFt2 > 1e-6 ? (totalWindowFt2 / totalExtWallFt2) * 100 : 0;
  const totalTons = anyCool ? convert(totalCoolBtuh, "Btu/h", "ton_r") : null;
  const totalFt2PerTon = totalTons !== null && totalTons > 1e-6 ? coolingFloorFt2 / totalTons : null;

  lines.push(
    [
      "SUM OF ROOM PEAKS",
      area.text(totalFloorFt2),
      wallCell(totalExtWallFt2, totalWwrPct),
      load.text(anySens ? totalSensBtuh : null),
      load.text(anyLat ? totalLatBtuh : null),
      load.text(anyCool ? totalCoolBtuh : null),
      ...(metric ? [] : [fmtFixedOrDash(totalTons, 2)]),
      load.text(anyHeat ? totalHeatBtuh : null),
      `${air.text(suppliedRooms > 0 ? totalSupplyCfm : null)}${supplyOutOfDate > 0 ? OUT_OF_DATE_MARK : ""}`,
      metric ? coolingDensityText(anyCool ? totalCoolBtuh : null, coolingFloorFt2) : fmtIntOrDash(totalFt2PerTon),
    ].join(" | "),
  );

  if (duplicateRooms) lines.push(`CAN'T CHECK: reconcile duplicate room load records. Omitted rooms: ${duplicateRooms}.`);
  if (cooledRooms > 0 && cooledRooms < spaces.length) {
    lines.push(`Cooling totals and intensity cover ${cooledRooms} of ${spaces.length} rooms with saved loads (${area.text(coolingFloorFt2)} ${area.symbol}).`);
  }
  if (spaces.length > shown.length) {
    lines.push(`… and ${spaces.length - shown.length} more spaces omitted from sheet summary.`);
  }

  if (anyCool || anyHeat || suppliedRooms > 0) {
    const parts: string[] = [];
    if (anyCool && totalTons !== null) parts.push(metric ? `Cooling ${load.text(totalCoolBtuh)} ${load.symbol}` : `Cooling ${fmtInt(totalCoolBtuh)} Btu/h (${fmtFixed(totalTons, 2)} tons)`);
    if (anyHeat) parts.push(`Heating ${load.text(totalHeatBtuh)} ${load.symbol}`);
    if (suppliedRooms > 0) parts.push(`Supply ${air.text(totalSupplyCfm)} ${air.symbol}${supplyOutOfDate > 0 ? OUT_OF_DATE_MARK : ""}`);
    parts.push(`Volume ${vol.text(totalVolumeFt3)} ${vol.symbol}`);
    lines.push(`Result: ${parts.join(" · ")}`);
  } else {
    lines.push("Result: No thermal load_point calculations recorded on spaces in this scope yet.");
  }

  if (supplyOutOfDate > 0) {
    lines.push(`CAN'T CHECK: * ${outOfDateAirflowMessage(supplyOutOfDate, suppliedRooms)}`);
  }
  if (airflowBases.length > 0) {
    const cooling = deltaRange(model, airflowBases.map((b) => b.coolingSupplyDeltaTC));
    const heating = deltaRange(model, airflowBases.map((b) => b.heatingSupplyDeltaTC));
    lines.push(
      `Calculated supply airflow: from room loads with a minimum ventilation flow. Assumes supply air ${cooling} below the room in cooling and ${heating} above it in heating. Verify outdoor air delivery and treatment.`,
    );
  }
  lines.push(formatSiteLine(model));
  if (nonConvexSpaces.length > 0) {
    lines.push(
      `Non-convex space alert [NC]: ${nonConvexSpaces.join(", ")} — review radiant/solar zone split prior to energy simulation.`,
    );
  }
  lines.push(
    `Reference: 3D analytical space boundaries (watertight ${watertightCount}/${spaces.length}) and space calc load_points.`,
  );

  return {
    text: lines.join("\n"),
    unresolved: anyCool || anyHeat || suppliedRooms > 0 ? (supplyOutOfDate > 0 || duplicateRooms > 0 ? ["hvac_loads.supply_airflow"] : []) : ["hvac_loads"],
    dependsOn: [...deps].sort(),
  };
}

// ------------------------------------------------------------------ Psychrometric & Coil Table

function readPartTextParam(elements: Elements, part: PartInstance, key: string): string | null {
  const resolved = resolveField(elements, part.id, `param.${key}`).value;
  return typeof resolved === "string" && resolved.trim().length > 0 ? resolved.trim() : null;
}

function stateFromDesignCondition(
  dc: SiteDesignCondition,
  barometricPressurePa: number,
): { readonly state: PsychrometricState; readonly assumedRh: boolean } | null {
  if (designHumidity(dc)) {
    const state = designAirState(dc, barometricPressurePa);
    return state ? { state, assumedRh: false } : null;
  }
  // Retain the labeled fallback for reference only.
  return {
    state: psychrometricState({ dryBulbC: dc.dryBulbC, relativeHumidity: DEFAULT_REFERENCE_RH, barometricPressurePa }),
    assumedRh: true,
  };
}

function formatPsychStateRow(metric: boolean, pointLabel: string, basisLabel: string, state: PsychrometricState): string {
  // SI moist-air enthalpy uses the 0 °C datum. Converting Btu/lb directly
  // would carry over the IP 0 °F datum and overstate every absolute value.
  if (metric) {
    return [
      pointLabel,
      basisLabel,
      fmtFixed(state.dryBulbC, 1),
      fmtFixed(state.wetBulbC, 1),
      fmtFixed(state.dewPointC, 1),
      fmtFixed(convert(state.humidityRatioKgPerKg, "kg/kg", "g/kg"), 2),
      fmtFixed(state.enthalpyKJPerKg, 1),
    ].join(" | ");
  }
  const dbF = convert(state.dryBulbC, "degC", "degF");
  const wbF = convert(state.wetBulbC, "degC", "degF");
  const dpF = convert(state.dewPointC, "degC", "degF");
  const wGrLb = convert(state.humidityRatioKgPerKg, "kg/kg", "gr/lb");
  const hBtuLb = enthalpyBtuPerLbFromSI(state.dryBulbC, state.humidityRatioKgPerKg);
  return [
    pointLabel,
    basisLabel,
    fmtFixed(dbF, 1),
    fmtFixed(wbF, 1),
    fmtFixed(dpF, 1),
    fmtFixed(wGrLb, 1),
    fmtFixed(hBtuLb, 1),
  ].join(" | ");
}

/**
 * Each zone's Vpz at the room-sum scenario. Missing or overlapping zones
 * invalidate that scenario. A fallback to terminal or unit flow would mix
 * different operating points in the same intake calculation.
 */
function buildZoneAirflowsFromSpaceLoads(
  elements: Elements,
  zones: readonly Zone[],
  loads: ReadonlyMap<ElementId, SpaceThermalLoads>,
): Record<string, number> | null {
  const out: Record<string, number> = {};
  const counted = new Set<ElementId>();
  const leaves = leafSpaceIndex(elements);
  for (const z of zones) {
    const ids = new Set(spacesOfZone(elements, z.id).flatMap((space) => leaves(space.id)));
    let zoneCfm = 0;
    for (const id of ids) {
      const room = loads.get(id);
      if (counted.has(id) || !room || room.supplyOutOfDate || room.supplyCfm === null || room.supplyCfm <= 0) return null;
      counted.add(id);
      zoneCfm += room.supplyCfm;
    }
    if (zoneCfm <= 0) return null;
    out[z.id] = zoneCfm;
  }
  return counted.size === loads.size ? out : null;
}

/** "8 AM", "12 PM", "3 PM". */
export const hourText = (hour: number): string => `${((hour + 11) % 12) + 1} ${hour < 12 ? "AM" : "PM"}`;

/** " (72% recovered)" beside an outdoor air load that energy recovery cuts. */
const recovered = (share: number | undefined): string => (share ? ` (${fmtFixed(share * 100, 0)}% recovered)` : "");

/** "A, B and C", or the first five and a count: a big campus must not fill the sheet. */
function markList(names: readonly string[]): string {
  const shown = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

const PSYCH_STATE_HEADER = [
  "State Point",
  "Basis / Condition",
  "DB (°F)",
  "WB (°F)",
  "DP (°F)",
  "W (gr/lb)",
  "h (Btu/lb)",
].join(" | ");

/**
 * Renders the live Psychrometric Design Conditions, Cooling Coil, and ASHRAE 62.1
 * Multi-Zone Ventilation schedule block at the model's ISA site barometric pressure.
 */
export function renderPsychrometricCoilTable(
  model: BlockTableModel,
  scope: ThermalTableScope = { kind: "model" },
): RenderedBlock {
  const fullModel = asFullModel(model);
  const elements = fullModel.elements;
  const site = siteOf(model);
  const baroPa = siteBarometricPressurePa(site);
  const designConditions = site.designConditions ?? [];

  const deps = new Set<ElementId>();
  const unresolved: string[] = [];

  if (elements[SITE_ID]?.kind === "site") deps.add(asElementId(SITE_ID));
  if (scope.kind === "level") deps.add(scope.levelId);
  if (scope.kind === "zone") deps.add(scope.zoneId);

  const summerDbCond =
    designConditions.find((c) => c.season === "summer" && c.basis === "cooling_dry_bulb") ??
    designConditions.find((c) => c.season === "summer" && c.wetBulbC !== undefined) ??
    designConditions.find((c) => c.season === "summer") ??
    null;

  const summerAlternates = designConditions.filter((c) => c.season === "summer");
  const doasEnthCond =
    summerAlternates.find((c) => c.basis === "peak_enthalpy") ??
    summerAlternates.find((c) => c.basis === "peak_dew_point") ??
    summerAlternates.find((c) => c.id !== summerDbCond?.id && c.enthalpyKJPerKg !== undefined) ??
    null;

  const winterCond =
    designConditions.find((c) => c.basis === "heating_dry_bulb") ??
    designConditions.find((c) => c.season === "winter") ??
    null;

  if (!summerDbCond) {
    unresolved.push("site.designConditions");
    return {
      text: [
        "No summer design-day condition set on Site yet. Run set_site_location with designConditions to evaluate psychrometric states and cooling coil loads.",
        formatSiteLine(model),
      ].join("\n"),
      unresolved,
      dependsOn: [...deps].sort(),
    };
  }

  const oaSummer = stateFromDesignCondition(summerDbCond, baroPa);
  const oaDoas = doasEnthCond ? stateFromDesignCondition(doasEnthCond, baroPa) : null;
  const oaWinter = winterCond ? stateFromDesignCondition(winterCond, baroPa) : null;

  const raState = psychrometricState({
    dryBulbC: convert(INDOOR_COOLING_DB_F, "degF", "degC"),
    relativeHumidity: INDOOR_COOLING_RH,
    barometricPressurePa: baroPa,
  });
  const laState = psychrometricState({
    dryBulbC: convert(LEAVING_COIL_DB_F, "degF", "degC"),
    relativeHumidity: LEAVING_COIL_RH,
    barometricPressurePa: baroPa,
  });

  // The rooms in scope, and every unit that serves one of them.
  const { spaces } = scopedSpaceBoundaries(fullModel, scope);
  const allLoads = pointsByRoom(elements);
  const loadsBySpace = new Map<string, SpaceThermalLoads>();
  const loadsOf = (spaceId: ElementId): SpaceThermalLoads => {
    let loads = loadsBySpace.get(spaceId);
    if (!loads) loadsBySpace.set(spaceId, (loads = readSpaceThermalLoads(allLoads.get(spaceId) ?? [])));
    return loads;
  };
  for (const b of spaces) {
    deps.add(b.spaceId);
    for (const id of loadsOf(b.spaceId).loadPointIds) deps.add(id);
  }
  const served = unitsServingSpaces(elements, new Set(spaces.map((b) => b.spaceId)));
  for (const s of served) {
    deps.add(s.unit.id);
    deps.add(s.unit.typeId);
    for (const z of s.zones) deps.add(z.id);
    for (const id of s.spaceIds) {
      deps.add(id);
      for (const lp of loadsOf(id).loadPointIds) deps.add(lp);
    }
  }
  // A unit is checked only when every room it serves has a cooling load: a missing room would make it look big enough.
  const checked = served.filter((s) => s.spaceIds.length > 0 && s.spaceIds.every((id) => loadsOf(id).coolingTotalBtuh !== null));
  const checkedRooms = checked.flatMap((s) => s.spaceIds);
  const deltas = checkedRooms.flatMap((id) => loadsOf(id).airflowBases.map((b) => b.coolingSupplyDeltaTC));
  const worked = checked.length === 0
    ? []
    : evaluateAnalyticalDesignDaySpaces({
        model: fullModel,
        allowedSpaceIds: new Set(checkedRooms),
        ...(deltas.length > 0 ? { supplyAirDeltaTC: Math.min(...deltas) } : {}),
      }).spaces;
  const enteredLoads = new Map(checkedRooms.flatMap((id) => {
    const entered = loadsOf(id).enteredCooling;
    return entered ? [[id as string, entered] as const] : [];
  }));

  // Each scoped room selects all rooms served by its unit. The alternative
  // mixing study is meaningful only for a single, unambiguous assignment.
  const servedRooms = new Set(served.flatMap((s) => s.spaceIds));
  const single = served.length === 1 ? served[0] : undefined;
  const unit = single && !single.separateSupply &&
    single.spaceIds.every((id) => loadsOf(id).loadPointIds.length > 0) &&
    spaces.every((b) => servedRooms.has(b.spaceId) || loadsOf(b.spaceId).loadPointIds.length === 0)
    ? single.unit : null;
  const selectedLoads = [...servedRooms].map(loadsOf);
  const supplyOutOfDate = selectedLoads.filter((l) => l.supplyOutOfDate).length;
  const suppliedRooms = selectedLoads.filter((l) => l.supplyCfm !== null && l.supplyCfm > 0).length;
  const spaceSupplyCfm = selectedLoads.reduce((sum, l) => sum + (l.supplyCfm ?? 0), 0);
  const incomplete = suppliedRooms !== selectedLoads.length || suppliedRooms === 0;
  const roomAirflowsKnown = !!unit && !incomplete && supplyOutOfDate === 0;
  const canCompareRoute = !!unit && supplyOutOfDate === 0;
  const unitMark = unit?.mark || unit?.id || "RTU";
  const scheduled = unit ? scheduledUnitAirflows(elements, unit) : null;
  const supply = scheduled?.supplyCfm ?? null;
  const outdoor = scheduled?.outdoorCfm ?? null;
  const minimum = scheduled?.minimumOutdoorCfm ?? null;

  // A sum of room peaks can illustrate a mixing process, never establish the
  // coincident load on the equipment. Do not invent, substitute or clip OA.
  const aboveScheduled = roomAirflowsKnown && supply !== null && supply > 0 && spaceSupplyCfm > supply + 1e-6;
  const roomTrial = roomAirflowsKnown && supply !== null && supply > 0 &&
    outdoor !== null && outdoor >= 0 && outdoor <= supply && outdoor <= spaceSupplyCfm &&
    (minimum === null || (minimum >= 0 && outdoor >= minimum))
    ? { supply: spaceSupplyCfm, outdoor }
    : null;

  const unitOf = tableUnits(model);
  const power = unitOf("Btu/h", "thermal_power", 0, 2);
  const capacity = unitOf("ton_r", "thermal_power", 2);
  const air = unitOf("cfm", "flow_air", 0);
  const metric = !power.same;
  const flow = (cfm: number): string => `${air.text(cfm)} ${air.symbol}`;
  const btuh = (watts: number): string => power.text(convert(watts, "W", "Btu/h"));
  const capacityText = (watts: number): string => fmtFixed(convert(watts, "W", capacity.unit), 2);
  const condensate = unitOf("lb/h", "mass_flow", 1);
  const temperature = (state: PsychrometricState, degF: number): string =>
    metric ? `${fmtFixed(state.dryBulbC, 1)}°C` : `${degF}°F`;
  const lines = [metric
    ? "State Point | Basis / Condition | DB (°C) | WB (°C) | DP (°C) | W (g/kg) | h (kJ/kg)"
    : PSYCH_STATE_HEADER];
  const stateRow = (label: string, basis: string, state: PsychrometricState): void => {
    lines.push(formatPsychStateRow(metric, label, basis, state));
  };
  const outdoorBasis = (condition: SiteDesignCondition, assumedRh: boolean): string =>
    assumedRh ? `${condition.label} (${DEFAULT_REFERENCE_RH * 100}% RH assumed)` : condition.label;
  if (oaSummer) stateRow("OA — Summer DB (RTU)", outdoorBasis(summerDbCond, oaSummer.assumedRh), oaSummer.state);
  if (oaDoas && doasEnthCond) {
    const basis = doasEnthCond.basis === "peak_enthalpy" ? "Peak Enthalpy" : "Alternate";
    stateRow(`OA — ${basis} (DOAS)`, outdoorBasis(doasEnthCond, oaDoas.assumedRh), oaDoas.state);
  }
  if (oaWinter && winterCond) stateRow("OA — Winter Heating", outdoorBasis(winterCond, oaWinter.assumedRh), oaWinter.state);
  stateRow("RA — Indoor Return", `${temperature(raState, INDOOR_COOLING_DB_F)} / ${INDOOR_COOLING_RH * 100}% RH assumed`, raState);
  const unitLines: string[] = [];
  const results: string[] = [];
  const statuses: string[] = [];
  const noLoads: string[] = [];
  let fanAssumed = false;
  let anyCoilLoad = false;
  let routedTrial: { supply: number; outdoor: number } | null = null;
  if (!oaSummer || (doasEnthCond && !oaDoas) || (winterCond && !oaWinter)) {
    unresolved.push("site.designConditions");
    statuses.push("CAN'T CHECK: verify outdoor temperature and moisture for the missing state points.");
  }
  for (const s of served) {
    const { unit } = s;
    const mark = unit.mark || unit.id;
    const title = [readPartTextParam(elements, unit, "manufacturer"), readPartTextParam(elements, unit, "model")].filter(Boolean).join(" ");
    const roomLoads = new Map(s.spaceIds.map((id) => [id, loadsOf(id)]));
    const zoneAirflows = s.separateSupply ? null : buildZoneAirflowsFromSpaceLoads(elements, s.zones, roomLoads);
    const ventilation = zoneAirflows ? unitVentilation(elements, s, zoneAirflows) : null;
    const check = checked.includes(s) ? evaluateUnitCoolingLoad(elements, { served: s, spaces: worked, enteredLoads, multiZone: ventilation, dependsOn: deps }) : null;
    const load = check?.load;
    const rows: string[] = [];
    const bits: string[] = [];

    if (load) {
      const { peak, supplyCfm, outdoorAirCfm } = load;
      anyCoilLoad = true;
      // Use the proven connector flows, never the noncoincident room sum.
      // The return here excludes relief, as verified in evaluateUnitCoolingLoad.
      if (s === single && canCompareRoute) routedTrial = { supply: supplyCfm, outdoor: outdoorAirCfm };
      if (load.fanAssumed) fanAssumed = true;
      rows.push(`Outdoor Air | ${air.text(outdoorAirCfm)} / ${air.text(supplyCfm)} | ${air.symbol} | Intake / supply`);
      const day = (site.designConditions ?? []).find((c) => c.id === peak.conditionId)?.label ?? peak.conditionId;
      const at = `${hourText(peak.hour)}, ${day}`;
      rows.push(`Coil Sensible Load | ${btuh(peak.sensibleW)} | ${power.symbol} | Rooms ${btuh(peak.roomSensibleW)} + outdoor air ${btuh(peak.outdoorAirSensibleW)}${recovered(load.recovery?.sensible)} + fan ${btuh(peak.fanHeatW)}`);
      rows.push(`Coil Latent Load | ${btuh(peak.latentW)} | ${power.symbol} | Rooms ${btuh(peak.roomLatentW)} + outdoor air ${btuh(peak.outdoorAirLatentW)}${recovered(load.recovery?.latent)}`);
      rows.push(`Coil Total Load | ${btuh(peak.totalW)} | ${power.symbol} | ${at} (SHR ${fmtFixed(peak.totalW > 0 ? peak.sensibleW / peak.totalW : 1, 2)})`);
      bits.push(`peak ${capacityText(peak.totalW)} ${capacity.symbol}`);
      if (load.ratedW !== null) {
        rows.push(`Nameplate | ${capacityText(load.ratedW)} | ${capacity.symbol} | ${load.ratedFrom === "net_rating" ? "Net rating" : "Nominal"}. Verify total and sensible capacity at design conditions.`);
      }
    } else if (check) {
      unresolved.push("hvac_unit.air_path");
      if (check.roomPeak) {
        const peak = check.roomPeak;
        const day = designConditions.find((c) => c.id === peak.conditionId)?.label ?? peak.conditionId;
        rows.push(`Rooms at one hour | ${btuh(peak.totalW)} | ${power.symbol} | ${hourText(peak.hour)}, ${day}. Excludes ventilation and fan heat.`);
      }
      statuses.push(`CAN'T CHECK: ${mark}: ${check.reason}`);
    } else {
      noLoads.push(mark);
    }

    if (ventilation && ventilation.ev !== null && ventilation.votCfm !== null) {
      if (check || ventilation.votCfm > 0) {
        rows.push(`ASHRAE 62.1 Multi-Zone Ev | ${fmtFixed(ventilation.ev, 3)} | — | Critical: ${ventilation.criticalZoneName ?? "Single zone"} (Xs = ${ventilation.xs !== null ? fmtFixed(ventilation.xs, 3) : "—"})`);
        const scheduledOA = scheduledUnitAirflows(elements, unit).outdoorCfm;
        const shownOA = load ? load.outdoorAirCfm : scheduledOA;
        const label = load ? "Vot / Connected OA" : "Vot / Scheduled OA";
        rows.push(`${label} | ${air.text(ventilation.votCfm)} / ${air.text(shownOA)} | ${air.symbol} | Vou = ${flow(ventilation.vouCfm)}, Vps = ${flow(ventilation.vpsCfm)}`);
        bits.push(`Ev ${fmtFixed(ventilation.ev, 3)}, Vot ${flow(ventilation.votCfm)}`);
      }
    } else {
      unresolved.push("multi_zone_ventilation");
      rows.push("ASHRAE 62.1 Multi-Zone Ev | — | — | Verify current, non-overlapping room airflows and outdoor air rates.");
    }
    if (rows.length === 0) continue;
    unitLines.push(`Section: ${mark}${title ? ` — ${title}` : ""}: COOLING AT ITS OWN PEAK HOUR & ASHRAE 62.1`, "Check / Parameter | Calculated / Design | Unit | Basis", ...rows);
    if (bits.length > 0) results.push(`${mark} ${bits.join(", ")}`);
  }

  // Keep scenario values separate from the routed unit's demand. They must
  // never populate a unit result or count towards its capacity comparison.
  const scenario = anyCoilLoad ? routedTrial : roomTrial;
  if (!anyCoilLoad || scenario) {
    const mixed = scenario && oaSummer && !oaSummer.assumedRh && mixAir([
      { state: oaSummer.state, airflowM3PerS: convert(scenario.outdoor, "cfm", "m3/s") },
      { state: raState, airflowM3PerS: convert(scenario.supply - scenario.outdoor, "cfm", "m3/s") },
    ]);
    if (scenario && mixed && !mixed.condensed) {
      const oaPct = scenario.outdoor / scenario.supply * 100;
      stateRow("MA — Trial Mixed Air", `${fmtFixed(oaPct, 0)}% OA (${flow(scenario.outdoor)}) / ${fmtFixed(100 - oaPct, 0)}% RA`, mixed.state);
    }
    if (scenario) stateRow("LA — Trial Leaving Coil", `${temperature(laState, LEAVING_COIL_DB_F)} / ${Math.round(LEAVING_COIL_RH * 100)}% RH assumed`, laState);

    lines.push(...unitLines);
    lines.push("Section: HYPOTHETICAL COIL • RETURN + RAW OUTDOOR AIR • NO RECOVERY");
    lines.push("Scenario | Value | Unit | Assumptions");
    if (routedTrial) {
      lines.push(`${unitMark} connected OA / supply | ${air.text(routedTrial.outdoor)} / ${air.text(routedTrial.supply)} | ${air.symbol} | Trial only. No fan heat. Do not add to coil.`);
    } else if (unit) {
      lines.push(`${unitMark} Room sum / Scheduled | ${air.text(roomAirflowsKnown ? spaceSupplyCfm : null)} / ${air.text(supply !== null && supply > 0 ? supply : null)} | ${air.symbol} | Room peaks may occur at different hours`);
    }
    if (scenario && mixed && !mixed.condensed) {
      // The trial must conserve dry air across the mixer, just as in the
      // hourly delivery calculation. Actual mixed volume depends on density.
      const coil = coilProcess(mixed.state, laState, mixed.airflowM3PerS);
      // Positive loads remove heat. Do not turn humidification or heating into
      // an apparent cooling load by taking the absolute value.
      const coilSensBtuh = -convert(coil.sensibleWatts, "W", "Btu/h");
      const coilLatBtuh = -convert(coil.latentWatts, "W", "Btu/h");
      const coilTotBtuh = -convert(coil.totalWatts, "W", "Btu/h");
      const coilTons = convert(coilTotBtuh, "Btu/h", "ton_r");
      const condensateLbHr = convert(coil.condensateKgPerS, "kg/s", "lb/h");
      lines.push(
        `Scenario sensible | ${power.text(coilSensBtuh)} | ${power.symbol} | MA→LA @ ${flow(scenario.supply)} (SHR ${fmtFixed(coil.sensibleHeatRatio, 2)})`,
        `Scenario latent | ${power.text(coilLatBtuh)} | ${power.symbol} | Condensate ${condensate.text(condensateLbHr)} ${condensate.symbol}`,
      );
      const coilBasis = metric
        ? `${fmtFixed(coil.dryAirMassFlowKgPerS, 3)} kg/s × ${fmtFixed(coil.entering.enthalpyKJPerKg - coil.leaving.enthalpyKJPerKg, 2)} kJ/kg`
        : `${fmtFixed(coilTons, 2)} tons (1.08→${fmtFixed(coil.sensibleFactorIp, 2)}, 4.5→${fmtFixed(coil.totalFactorIp, 2)})`;
      lines.push(`Scenario total | ${power.text(coilTotBtuh)} | ${power.symbol} | ${coilBasis}`);
    } else {
      const reason = !scenario
        ? (roomAirflowsKnown ? "Verify scheduled supply and outdoor air" : "Needs current room airflows")
        : mixed && mixed.condensed ? "Verify condensation in the mixer" : "Verify summer moisture";
      lines.push(`Scenario total | — | ${power.symbol} | ${reason}`);
    }
    if (doasEnthCond && scenario && scenario.outdoor > 0) {
      if (oaDoas && !oaDoas.assumedRh) {
        const doas = coilProcess(oaDoas.state, laState, convert(scenario.outdoor, "cfm", "m3/s"));
        lines.push(`DOAS alternate | ${btuh(-doas.totalWatts)} | ${power.symbol} | ${flow(scenario.outdoor)} OA only • Do not add to coil • DOAS OA→LA`);
      } else {
        lines.push(`DOAS alternate | — | ${power.symbol} | Verify alternate outdoor moisture`);
      }
    }
  } else {
    lines.push(...unitLines);
  }
  if (results.length > 0) lines.push(`Result: ${results.join("; ")}.`);
  lines.push(...statuses);
  if (noLoads.length > 0) {
    unresolved.push("hvac_loads");
    lines.push(`CAN'T CHECK: the capacity of ${markList(noLoads)}: not every room served has a cooling load. Run the design-day loads and save them.`);
  }
  const unserved = spaces.filter((b) => !servedRooms.has(b.spaceId) && loadsOf(b.spaceId).coolingTotalBtuh !== null);
  if (unserved.length > 0) {
    unresolved.push("hvac_unit");
    lines.push(`CAN'T CHECK: no unit serves ${markList(unserved.map((b) => spaceDisplayLabel(elements, b)))}. Assign the rooms' zone to a unit.`);
  }
  lines.push("Reference: Positive loads remove heat. Verify coincident airflows and product data before sizing. No capacity or compliance verdict.");
  if (!anyCoilLoad && (!scenario || aboveScheduled)) {
    unresolved.push("hvac_loads.supply_airflow");
    if (!unit) {
      lines.push("CAN'T CHECK: match the loaded rooms to all rooms served by one unit.");
    } else if (incomplete) {
      lines.push("CAN'T CHECK: each served room needs one current supply airflow. Check missing or duplicate load records.");
    } else if (supplyOutOfDate > 0) {
      lines.push(`CAN'T CHECK: the coil load or intake. ${outOfDateAirflowMessage(supplyOutOfDate, suppliedRooms)}`);
    } else if (!scenario) {
      lines.push("CAN'T CHECK: enter scheduled supply and outdoor air. Verify outdoor air against its minimum and both supply flows.");
    } else {
      lines.push(`CAN'T CHECK: room airflow exceeds ${unitMark} scheduled supply. Verify coincident airflow before using the intake comparison.`);
    }
  }
  if (anyCoilLoad) {
    lines.push(
      `Unit load: every room on the unit at the same hour from the design-day reference calculation, 8 AM to 5 PM solar time on each cooling design day (all 24 hours with scheduled room gains), plus the unit's outdoor air and supply fan heat${fanAssumed ? ` (${fmtInt(DEFAULT_SUPPLY_FAN.pressureRisePa)} Pa at ${fmtFixed(DEFAULT_SUPPLY_FAN.totalEfficiency * 100, 0)}% efficiency where the unit gives none)` : ""}. Loads someone entered count in full at every hour. A rating holds at its own test conditions: check the unit's total and sensible capacity at these conditions in its product data.`,
    );
  }
  lines.push(formatSiteLine(model));
  if (metric) lines.push("Reference: Moist-air enthalpy in kJ/kg of dry air, ASHRAE SI datum at 0 °C.");
  lines.push(
    "Reference: ASHRAE Fundamentals Ch. 1 (Hyland–Wexler) moist-air psychrometrics at ISA site pressure; ASHRAE 62.1-2019 Normative Appendix A multi-zone Ev.",
  );

  return {
    text: lines.join("\n"),
    unresolved,
    dependsOn: [...deps].sort(),
  };
}

// ------------------------------------------------------------------ BlockTableDef exports

export const hvacLoadsTableDef: BlockTableDef = {
  kind: HVAC_LOADS_TABLE_KIND,
  title: HVAC_LOADS_TABLE_TITLE,
  editableSchedule: {
    matchNames: ["Space Thermal Loads Schedule"],
    label: "Space Thermal Loads Schedule",
  },
  render(model, table) {
    const scope: ThermalTableScope = "scope" in table ? table.scope : { kind: "model" };
    return renderHvacLoadsTable(model, scope);
  },
};

export const psychrometricCoilTableDef: BlockTableDef = {
  kind: PSYCHROMETRIC_COIL_TABLE_KIND,
  title: PSYCHROMETRIC_COIL_TABLE_TITLE,
  render(model, table) {
    const scope: ThermalTableScope = "scope" in table ? table.scope : { kind: "model" };
    return renderPsychrometricCoilTable(model, scope);
  },
};

export const THERMAL_BLOCK_TABLES: readonly BlockTableDef[] = [
  hvacLoadsTableDef,
  psychrometricCoilTableDef,
];
