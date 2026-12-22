// SPDX-License-Identifier: Apache-2.0

import {
  DEFAULT_SETTINGS,
  LOAD_REPORT_SECTIONS,
  asRevision,
  tableUnits,
  type AirTableScope,
  type BlockTableDef,
  type BlockTableModel,
  type LoadReportSection,
  type ModelState,
  type RenderedBlock,
} from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { LOAD_REPORT_ROWS_PER_PAGE, buildLoadCalculationReport, type LoadCalculationReport, type LoadReportItem } from "../calc/load-report";
import { hourText } from "./thermal-loads-table";

/**
 * The load calculation report as sheet tables: a summary, the rooms, and
 * everything to confirm. Each part is its own block, so a long room list can go
 * on over as many sheets as it needs. All read `buildLoadCalculationReport`.
 */

export const LOAD_REPORT_TABLE_KIND = "mech.load_report_table";

export const LOAD_REPORT_SECTION_TITLES: Readonly<Record<LoadReportSection, string>> = {
  summary: "LOAD CALCULATION REPORT: SUMMARY",
  rooms: "LOAD CALCULATION REPORT: ROOMS",
  assumptions: "LOAD CALCULATION REPORT: CONFIRM BEFORE USE",
};

const TOPIC_LABELS: Readonly<Record<LoadReportItem["topic"], string>> = {
  site: "Site",
  weather: "Weather",
  people: "People",
  lighting: "Lighting",
  plug_loads: "Plug loads",
  infiltration: "Air leakage",
  outdoor_air: "Outdoor air",
  envelope: "Envelope",
  supply_air: "Supply air",
  fan: "Fan",
  peak_hour: "Peak hour",
  rooms: "Rooms",
  equipment: "Equipment",
  saved_loads: "Saved loads",
  geometry: "Room shape",
};

const GOVERNED: Readonly<Record<string, string>> = { cooling: "Cooling", heating: "Heating", ventilation: "Outdoor air" };

const fixed = (v: number, digits: number): string => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (part: number, whole: number): string => (whole > 0 ? `${fixed((part / whole) * 100, 0)}%` : "—");
/** A name may hold the column mark. */
const cell = (text: string): string => text.replaceAll("|", "/").replace(/\s+/g, " ").trim();
const whereText = (where: readonly string[]): string => {
  if (where.length === 0) return "Whole report";
  const shown = where.slice(0, 12).map(cell).join(", ");
  return where.length > 12 ? `${shown} and ${where.length - 12} more` : shown;
};

function asFullModel(model: BlockTableModel): ModelState {
  return "modelId" in model && "revision" in model && "connections" in model && "settings" in model
    ? (model as ModelState)
    : { modelId: "", revision: asRevision(0), connections: [], settings: DEFAULT_SETTINGS, elements: model.elements };
}

export function renderLoadReportTable(model: BlockTableModel, options: { readonly scope?: AirTableScope; readonly section: LoadReportSection; readonly page?: number }): RenderedBlock {
  const report = buildLoadCalculationReport(asFullModel(model), { scope: options.scope ?? { kind: "model" } });
  if ("problem" in report) {
    const scope = options.scope;
    return { text: report.problem, unresolved: ["load_report"], dependsOn: scope?.kind === "level" ? [scope.levelId] : scope?.kind === "zone" ? [scope.zoneId] : [] };
  }
  const page = Math.min(options.page ?? 1, options.section === "summary" ? 1 : report.pages[options.section]);
  const lines = options.section === "summary" ? summaryLines(model, report) : options.section === "rooms" ? roomLines(model, report, page) : assumptionLines(report, page);
  return { text: lines.join("\n"), unresolved: report.savedLoads.status === "differ" ? ["load_report.saved_loads"] : [], dependsOn: [...report.dependsOn] };
}

function unitsOf(model: BlockTableModel) {
  const unitOf = tableUnits(model);
  return { area: unitOf("ft2", "area", 0), load: unitOf("Btu/h", "thermal_power", 0, 2), air: unitOf("cfm", "flow_air", 0), capacity: unitOf("ton_r", "thermal_power", 2) };
}

function pageLine(from: number, to: number, total: number, what: string, page: number, pages: number): string {
  return pages === 1 ? `All ${total} ${what} are listed.` : `${what.charAt(0).toUpperCase()}${what.slice(1)} ${from} to ${to} of ${total}, page ${page} of ${pages}.${page < pages ? " Place this block again with the next page to go on." : ""}`;
}

function summaryLines(model: BlockTableModel, report: LoadCalculationReport): string[] {
  const { building, basis } = report;
  const { area, load, air, capacity } = unitsOf(model);
  const metric = !load.same;
  const density = (btuhPerFt2: number | null): string => (btuhPerFt2 === null ? "—" : metric ? fixed(convert(btuhPerFt2, "Btu/h", "W") / convert(1, "ft2", "m2"), 0) : fixed(btuhPerFt2, 1));
  const densityUnit = metric ? "W/m²" : "Btu/h·ft²";
  const temp = (f: number): string => (metric ? `${fixed(convert(f, "degF", "degC"), 1)} °C` : `${fixed(f, 0)} °F`);
  const tons = (btuh: number): string => fixed(convert(convert(btuh, "Btu/h", "W"), "W", capacity.unit), 2);
  const lines = [
    `${report.scopeLabel} | Value | Unit | Basis`,
    `Rooms | ${building.roomCount} | — | ${area.text(building.floorAreaFt2)} ${area.symbol} of floor`,
    `Cooling, room peaks added up | ${load.text(building.roomOnly.coolingBtuh)} | ${load.symbol} | Excludes outdoor air and fan heat. Rooms can peak at different times`,
    `Heating, rooms only | ${load.text(building.roomOnly.heatingBtuh)} | ${load.symbol} | Excludes outdoor air`,
    `Cooling + raw outdoor air | ${load.text(building.sumOfRoomPeaksBtuh)} | ${load.symbol} | ${load.text(building.sensibleBtuh)} sensible + ${load.text(building.latentBtuh)} latent. Reference sum at different hours`,
    `Heating | ${load.text(building.heatingBtuh)} | ${load.symbol} | Includes raw outdoor air. No sun, people or lighting credit`,
    `Supply air | ${air.text(building.supplyCfm)} | ${air.symbol} | Room airflows added up`,
    `Outdoor air | ${air.text(building.outdoorAirCfm)} | ${air.symbol} | Rooms' own, before any system correction`,
    `Cooling per floor area | ${density(building.coolingBtuhPerFt2)} | ${densityUnit} | ${metric || building.ft2PerTon === null ? "Room peaks, with outdoor air" : `${fixed(building.ft2PerTon, 0)} ft² per ton of room peaks, with outdoor air`}`,
    `Heating per floor area | ${density(building.heatingBtuhPerFt2)} | ${densityUnit} | With outdoor air`,
  ];
  if (report.units.length + report.incompleteUnits.length > 0) {
    lines.push("Section: UNITS AT THEIR OWN PEAK HOUR", `Unit | Peak hour | Rooms (${load.symbol}) | Outdoor air (${load.symbol}) | Fan (${load.symbol}) | Coil load (${load.symbol}) | ${metric ? "" : `Coil load (${capacity.symbol}) | `}Nameplate (${capacity.symbol})`);
    const when = (hour: number, conditionId: string): string => cell(`${hourText(hour)}, ${basis.designDays.find((d) => d.id === conditionId)?.label ?? conditionId}`);
    const rows = [
      ...report.units.map((u) => ({
        mark: u.mark,
        cells: [
          when(u.hour, u.conditionId),
          load.text(u.roomSensibleBtuh + u.roomLatentBtuh),
          load.text(u.outdoorAirSensibleBtuh + u.outdoorAirLatentBtuh),
          load.text(u.fanHeatBtuh),
          load.text(u.totalBtuh),
          ...(metric ? [] : [tons(u.totalBtuh)]),
          u.ratedBtuh === null ? "—" : tons(u.ratedBtuh),
        ],
      })),
      ...report.incompleteUnits.map((u) => ({
        mark: u.mark,
        cells: [u.roomPeak ? when(u.roomPeak.hour, u.roomPeak.conditionId) : "—", load.text(u.roomPeak?.totalBtuh ?? null), "—", "—", "—", ...(metric ? [] : ["—"]), "—"],
      })),
    ].sort((a, b) => a.mark.localeCompare(b.mark, "en-US", { numeric: true }));
    for (const row of rows) lines.push([cell(row.mark), ...row.cells].join(" | "));
  }
  lines.push("Section: REFERENCE PEAKS WITH UNTREATED OUTDOOR AIR", `Part | Cooling (${load.symbol}) | Cooling share | Heating (${load.symbol}) | Heating share`);
  for (const p of report.parts) {
    lines.push(
      [
        p.part,
        load.text(p.coolingBtuh),
        p.coolingBtuh === null ? "—" : percent(p.coolingBtuh, building.sumOfRoomPeaksBtuh),
        load.text(p.heatingBtuh),
        p.heatingBtuh === null ? "—" : percent(p.heatingBtuh, building.heatingBtuh),
      ].join(" | "),
    );
  }
  lines.push(`Result: ${building.roomCount} rooms, heating ${load.text(building.heatingBtuh)} ${load.symbol}${report.units.length > 0 ? `; ${report.units.map((u) => `${u.mark} ${tons(u.totalBtuh)} ${capacity.symbol} at its peak hour`).join("; ")}` : ""}.`);
  for (const u of report.incompleteUnits) lines.push(`CAN'T CHECK: ${cell(u.mark)}: ${u.reason}`);
  if (report.savedLoads.status !== "agree") lines.push(`CAN'T CHECK: ${report.savedLoads.message}`);
  lines.push(
    ...(report.units.some((u) => u.ratedBtuh !== null) ? ["Nameplate figures are for reference. Check total and sensible capacity at these conditions in the product data."] : []),
    "Reference peaks include untreated outdoor air. Unit rows use the modeled path at one hour. Never add the two.",
    `Confirm before use: ${report.toConfirm.length} ${report.toConfirm.length === 1 ? "item" : "items"}, listed in the third part of this report.`,
    `Site: ${basis.site}, climate zone ${basis.climateZone}. Indoor ${temp(basis.indoorCoolingF)} at ${basis.indoorRhPct}% RH in cooling and ${temp(basis.indoorHeatingF)} in heating, unless a room sets its own.`,
    `Design days: ${basis.designDays.map((d) => `${d.label} ${metric ? `${fixed(convert(d.dryBulbF, "degF", "degC"), 1)} °C` : `${fixed(d.dryBulbF, 1)} °F`}${d.wetBulbF !== undefined ? ` / ${metric ? `${fixed(convert(d.wetBulbF, "degF", "degC"), 1)} °C` : `${fixed(d.wetBulbF, 1)} °F`} wet bulb` : ""}`).join("; ")}.`,
    `Method: ${basis.method}`,
    `Input digest: ${basis.inputDigest.replace(/^([a-z0-9]+:[0-9a-f]{12}).*$/, "$1")}.`,
  );
  return lines;
}

function roomLines(model: BlockTableModel, report: LoadCalculationReport, page: number): string[] {
  const { area, load, air } = unitsOf(model);
  const from = (page - 1) * LOAD_REPORT_ROWS_PER_PAGE;
  const shown = report.rooms.slice(from, from + LOAD_REPORT_ROWS_PER_PAGE);
  const pages = report.pages.rooms;
  const lines = [`Room only | Zone | Unit | Area (${area.symbol}) | Sensible (${load.symbol}) | Latent (${load.symbol}) | Cooling (${load.symbol}) | Heating (${load.symbol}) | Supply (${air.symbol}) | Set by | Outdoor air (${air.symbol})`];
  for (const r of shown) {
    lines.push(
      [
        cell(r.label),
        cell(r.zoneName ?? "—"),
        cell(r.unitMarks.join(", ") || "—"),
        area.text(r.floorAreaFt2),
        load.text(r.roomCoolingPeak?.sensibleBtuh ?? null),
        load.text(r.roomCoolingPeak?.latentBtuh ?? null),
        load.text(r.roomCoolingPeak?.totalBtuh ?? null),
        load.text(r.roomHeatingBtuh),
        air.text(r.supplyCfm),
        GOVERNED[r.airflowGovernedBy] ?? r.airflowGovernedBy,
        air.text(r.oaCfm),
      ].join(" | "),
    );
  }
  if (page === pages) {
    const b = report.building;
    lines.push(["ROOM PEAKS ADDED UP", "", "", area.text(b.floorAreaFt2), load.text(b.roomOnly.sensibleBtuh), load.text(b.roomOnly.latentBtuh), load.text(b.roomOnly.coolingBtuh), load.text(b.roomOnly.heatingBtuh), air.text(b.supplyCfm), "", air.text(b.outdoorAirCfm)].join(" | "));
  }
  lines.push(
    pageLine(from + 1, from + shown.length, report.rooms.length, "rooms", page, pages),
    "Room loads exclude outdoor air and fan heat. Each room peaks independently. Check direct air delivery separately. The last column gives the minimum outdoor airflow.",
  );
  return lines;
}

function assumptionLines(report: LoadCalculationReport, page: number): string[] {
  const from = (page - 1) * LOAD_REPORT_ROWS_PER_PAGE;
  const shown = report.toConfirm.slice(from, from + LOAD_REPORT_ROWS_PER_PAGE);
  const lines = ["Topic | What was assumed or left out | Where"];
  for (const item of shown) lines.push([TOPIC_LABELS[item.topic], cell(item.message), whereText(item.where)].join(" | "));
  lines.push(
    pageLine(from + 1, from + shown.length, report.toConfirm.length, "items", page, report.pages.assumptions),
    "The engineer of record confirms each line before the loads are used.",
  );
  return lines;
}

export const loadReportTableDef: BlockTableDef = {
  kind: LOAD_REPORT_TABLE_KIND,
  title: "LOAD CALCULATION REPORT",
  render(model, table) {
    if (table.kind !== LOAD_REPORT_TABLE_KIND) throw new Error(`[bim-pack-mechanical] a ${table.kind} table reached the load report renderer`);
    return renderLoadReportTable(model, { scope: table.scope, section: LOAD_REPORT_SECTIONS.includes(table.section) ? table.section : "summary", ...(table.page !== undefined ? { page: table.page } : {}) });
  },
};
