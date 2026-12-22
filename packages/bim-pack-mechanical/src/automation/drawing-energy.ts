// SPDX-License-Identifier: Apache-2.0
import {
  analysisResultOf, analysisResultStatus, analysisResultWords, orderedPartSections, partLabelOf,
  type AnalysisResultElement, type AnalysisValue, type BimElement, type ElementId, type PartInstance, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { UNIT_AIR_ANALYSIS, UNIT_AIR_MODES, UNIT_AIR_MODE_LABELS, UNIT_ROOM_KEY, unitStatePoints, type UnitAirQuantity } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { selectionFromUnit } from "../calc/psychrometrics/unit-selection-plugin";
import { statePointNumbers } from "../diagrams/unit-air-states";
import type { Drawing } from "./drawing-paper";

/**
 * What the simulation found about a unit, for the state point sheet: the air
 * leaving each section in each mode, and the EnergyPlus object behind each
 * section. The run's numbers are the ones saved in the model with the inputs
 * it read. The design point is the unit selection check, worked out each time.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** One printed line of the state point table. A `reason` replaces the numbers. */
export interface UnitEnergyRow {
  readonly label: string;
  /** Section id, or `room`. Null on a mode's own line and on a point the unit has no section for. */
  readonly sectionId: string | null;
  readonly cells?: readonly string[];
  readonly reason?: string;
}
export interface UnitEnergyGroup {
  readonly title: string;
  readonly source: string;
  readonly rows: readonly UnitEnergyRow[];
}
export interface UnitEnergyReport {
  /** `not_simulated`: no run is saved for this unit. */
  readonly status: "current" | "out_of_date" | "not_simulated";
  /** Engine, version, date and who ran it. Null with no saved run. */
  readonly run: string | null;
  readonly groups: readonly UnitEnergyGroup[];
  readonly parts: readonly { readonly section: string; readonly objectType: string; readonly objectName: string }[];
  readonly notes: readonly string[];
  /** Records the report was worked out from. */
  readonly reads: readonly ElementId[];
}

export const UNIT_ENERGY_HEADER = ["AIR LEAVING", "CFM", "DB °F", "WB °F", "GR/LB", "RH %", "COIL MBH", "SENS. MBH", "FAN W"] as const;
const QUANTITIES: readonly { readonly quantity: UnitAirQuantity; readonly print: (v: number) => string }[] = [
  { quantity: "airflow", print: (v) => whole(convert(v, "m3/s", "cfm")) },
  { quantity: "dry_bulb", print: (v) => convert(v, "degC", "degF").toFixed(1) },
  { quantity: "wet_bulb", print: (v) => convert(v, "degC", "degF").toFixed(1) },
  { quantity: "humidity_ratio", print: (v) => (v * 7000).toFixed(1) },
  { quantity: "relative_humidity", print: (v) => v.toFixed(0) },
  { quantity: "coil_total", print: (v) => (convert(v, "W", "Btu/h") / 1000).toFixed(1) },
  { quantity: "coil_sensible", print: (v) => (convert(v, "W", "Btu/h") / 1000).toFixed(1) },
  { quantity: "fan_power", print: (v) => whole(v) },
];
const whole = (v: number): string => Math.round(v).toLocaleString("en-US");

function savedGroups(saved: AnalysisResultElement, def: PartTypeDefinition, source: string, noteNumber: (reason: string) => number): UnitEnergyGroup[] {
  const sections = orderedPartSections(def.sections);
  // The numbers every other drawing of this unit gives the same air.
  const points = unitStatePoints(def);
  const rank = new Map([...points.map((p) => p.sectionId), ...sections.map((s) => s.id).filter((id) => !points.some((p) => p.sectionId === id)), UNIT_ROOM_KEY].map((key, i) => [key, i]));
  const label = (key: string): string => {
    const point = points.find((p) => p.sectionId === key);
    return point ? `${point.number}  ${point.label}` : key === UNIT_ROOM_KEY ? "Room" : (sections.find((s) => s.id === key)?.name ?? key);
  };
  const modes = [...new Set(saved.values.map((v) => v.mode))];
  const order: readonly string[] = UNIT_AIR_MODES;
  return modes.sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((mode) => {
    const inMode = saved.values.filter((v) => v.mode === mode);
    const title = (UNIT_AIR_MODE_LABELS as Readonly<Record<string, string>>)[mode] ?? mode;
    const [first] = inMode;
    // One reason for everything: the mode did not run.
    if (first?.reason && inMode.every((v) => v.value === null && v.reason === first.reason)) return { title, source, rows: [{ label: "", sectionId: null, reason: first.reason }] };
    const keys = [...new Set(inMode.map((v) => v.key))].sort((a, b) => (rank.get(a) ?? 99) - (rank.get(b) ?? 99));
    const rows = keys.map((key): UnitEnergyRow => {
      const of = (quantity: string): AnalysisValue | undefined => inMode.find((v) => v.key === key && v.quantity === quantity);
      const given = inMode.filter((v) => v.key === key);
      const [one] = given;
      if (one?.reason && given.every((v) => v.value === null && v.reason === one.reason)) return { label: label(key), sectionId: key, reason: one.reason };
      return {
        label: label(key),
        sectionId: key,
        cells: QUANTITIES.map(({ quantity, print }) => {
          const v = of(quantity);
          return !v ? "" : v.value === null ? `NOTE ${noteNumber(v.reason ?? "Not reported.")}` : print(v.value);
        }),
      };
    });
    const share = inMode.find((v) => v.quantity === "run_share" && v.value !== null)?.value;
    return { title: typeof share === "number" ? `${title}, ${(share * 100).toFixed(0)}% of the timestep` : title, source, rows };
  });
}

/** The design point from the unit selection check, or why there is none. */
function designGroup(elements: Elements, part: PartInstance, def: PartTypeDefinition): UnitEnergyGroup | null {
  const ran = selectionFromUnit(elements, { def, values: part.values, label: partLabelOf(elements, part) });
  if (!ran) return null;
  const base = { title: "Design point, full airflow", source: "Selection check" };
  if ("refused" in ran) return { ...base, rows: [{ label: "", sectionId: null, reason: ran.refused }] };
  const numberOf = statePointNumbers(def);
  return {
    ...base,
    rows: ran.result.states.map((s) => ({
      label: [numberOf(s.point), s.label].filter((x) => x !== null).join("  "),
      sectionId: null,
      cells: [whole(s.airflowCfm), s.dryBulbF.toFixed(1), s.wetBulbF.toFixed(1), (s.humidityRatio * 7000).toFixed(1), s.relativeHumidityPct.toFixed(0), "", "", ""],
    })),
  };
}

export function unitEnergyReport(elements: Elements, part: PartInstance, def: PartTypeDefinition): UnitEnergyReport {
  const saved = analysisResultOf(elements, part.id, UNIT_AIR_ANALYSIS);
  const status = saved ? analysisResultStatus({ elements }, saved) : "not_simulated";
  const source = status === "out_of_date" ? "EnergyPlus, OUT OF DATE" : "EnergyPlus run";
  const reasons: string[] = [];
  const noteNumber = (reason: string): number => {
    if (!reasons.includes(reason)) reasons.push(reason);
    return reasons.indexOf(reason) + 1;
  };
  const design = designGroup(elements, part, def);
  const groups = [...(design ? [design] : []), ...(saved ? savedGroups(saved, def, source, noteNumber) : [])];
  const sections = orderedPartSections(def.sections);
  const parts = saved ? saved.parts.map((p) => ({ ...p, at: p.sectionId === null ? sections.length : sections.findIndex((s) => s.id === p.sectionId) })).sort((a, b) => a.at - b.at) : [];
  return {
    status,
    run: saved ? analysisResultWords(saved) : null,
    groups,
    parts: parts.map((p) => ({ section: p.sectionId === null ? (OBJECT_LABELS[p.objectType] ?? "Whole unit") : (sections[p.at]?.name ?? p.sectionId), objectType: p.objectType, objectName: p.objectName })),
    notes: [
      ...reasons.map((reason, i) => `Note ${i + 1}. ${reason}`),
      ...(saved ? ["Coil MBH is total cooling less any reheat, or heat added.", ...saved.notes] : ["No EnergyPlus run is saved for this unit. Run the simulation with its results saved to fill this sheet."]),
    ],
    reads: saved ? [saved.id, ...saved.watchedIds] : [],
  };
}

/** What a control or container object does. The others are named by their section. */
const OBJECT_LABELS: Readonly<Record<string, string>> = {
  AirLoopHVAC: "Air loop",
  "AirLoopHVAC:OutdoorAirSystem": "Outdoor air system",
  "AirLoopHVAC:UnitarySystem": "Unit controls",
  "AvailabilityManager:Scheduled": "Operating schedule",
  "SetpointManager:MixedAir": "Mixed air setpoint",
  "SetpointManager:SingleZone:Cooling": "Supply air setpoint",
  "ZoneControl:Humidistat": "Room humidity control",
};

const LEFT = 510;
const COLUMNS = [126, 40, 40, 40, 40, 36, 48, 48, 42] as const;
const RIGHT_X = 526;
const RIGHT = 770 - RIGHT_X;
const BOTTOM = 500;

/** BA-105 between the plate's title strip and its foot, in the drawing's own coordinates. */
export function drawEnergy(p: Drawing, report: UnitEnergyReport): void {
  const banner = { current: "", out_of_date: "OUT OF DATE", not_simulated: "NOT SIMULATED" }[report.status];
  p.heading(0, 34, LEFT, "01   AIR STATE POINTS", banner);
  let y = 46;
  if (report.status === "out_of_date") {
    p.text(0, y, "The model changed after this run. Run the simulation again before using these numbers.", 3.8, "left", LEFT, true);
    y += 8;
  }
  const lines = 1 + report.groups.reduce((n, g) => n + 1 + g.rows.length, 0);
  const pitch = Math.min(11, (BOTTOM - y) / lines);
  const size = Math.min(3.8, pitch * 0.4);
  const lefts = COLUMNS.map((_, i) => COLUMNS.slice(0, i).reduce((a, b) => a + b, 0));
  const top = y;
  const row = (cells: readonly string[], bold = false): void => {
    cells.forEach((cell, i) => p.text(i === 0 ? 2.5 : (lefts[i] ?? 0) + (COLUMNS[i] ?? 0) - 2.5, y + pitch / 2, cell, size, i === 0 ? "left" : "right", (COLUMNS[i] ?? 0) - 5, bold));
    y += pitch;
    p.line(0, y, LEFT, y, bold ? "medium" : "thin");
  };
  if (report.groups.length > 0) {
    p.line(0, y, LEFT, y, "medium");
    row(UNIT_ENERGY_HEADER, true);
    for (const group of report.groups) {
      p.text(2.5, y + pitch / 2, group.title.toUpperCase(), size, "left", LEFT - 150, true);
      p.text(LEFT - 2.5, y + pitch / 2, `SOURCE: ${group.source}`, size, "right", 140);
      y += pitch;
      p.line(0, y, LEFT, y);
      for (const r of group.rows) {
        if (r.cells) {
          row([r.label, ...r.cells]);
          continue;
        }
        if (r.label) p.text(2.5, y + pitch / 2, r.label, size, "left", COLUMNS[0] - 5);
        const x = r.label ? COLUMNS[0] + 2.5 : 2.5;
        p.text(x, y + pitch / 2, r.reason ?? "", size, "left", LEFT - x - 2.5);
        y += pitch;
        p.line(0, y, LEFT, y);
      }
    }
    p.line(0, top, 0, y, "medium");
    p.line(LEFT, top, LEFT, y, "medium");
  } else p.text(0, y + 6, "Not simulated", 5, "left", LEFT, true);

  p.heading(RIGHT_X, 34, RIGHT, "02   ENERGYPLUS PARTS", banner);
  y = 46;
  if (report.parts.length > 0) {
    // Object names are long, so each has a line of its own under its type.
    const step = Math.min(14, 270 / report.parts.length);
    const type = Math.min(3.4, step * 0.25);
    for (const part of report.parts) {
      p.text(RIGHT_X, y + step * 0.29, part.section, type, "left", 76, true);
      p.text(RIGHT_X + 78, y + step * 0.29, part.objectType, type, "left", RIGHT - 78);
      p.text(RIGHT_X + 78, y + step * 0.71, part.objectName, type, "left", RIGHT - 78);
      y += step;
      p.line(RIGHT_X, y, RIGHT_X + RIGHT, y);
    }
    y += 6;
  }
  p.heading(RIGHT_X, y + 4, RIGHT, "03   NOTES");
  y += 16;
  if (report.run) y = p.paragraph(RIGHT_X, y, RIGHT, report.run, 3.4, 5.8) + 1.4;
  report.notes.some((note, i) => {
    if (y > BOTTOM - 12) {
      p.text(RIGHT_X, y, `${report.notes.length - i} more notes are with the saved result.`, 3.2, "left", RIGHT);
      return true;
    }
    y = p.paragraph(RIGHT_X, y, RIGHT, note, 3.2, 5.4) + 1.4;
    return false;
  });
}
