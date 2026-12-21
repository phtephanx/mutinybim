// SPDX-License-Identifier: Apache-2.0

import { IDEAL_LOADS_REPORT_VARIABLES, type IdealLoadsReportVariable } from "../epjson/ideal-loads-report";

/**
 * Reads the ideal-loads coil and outdoor-air rates EnergyPlus wrote to its
 * standard output file (`eplusout.eso`) and finds each system's design-day
 * peaks. Pure text in, numbers out: no Node-only or DOM-only APIs.
 *
 * The cooling peak is the timestep with the largest coil total (sensible plus
 * latent). Every cooling value is read at that one timestep, so sensible,
 * latent and outdoor-air loads add up to a load that happened together.
 */

export interface IdealLoadsCoolingPeak {
  /** EnergyPlus environment title of the design day, as written (upper case). */
  readonly environment: string;
  /** "07/21 15:15": month/day and the end of the timestep. */
  readonly at: string;
  readonly coilSensibleW: number;
  readonly coilLatentW: number;
  readonly outdoorAirSensibleW: number;
  readonly outdoorAirLatentW: number;
  readonly outdoorAirM3PerS: number;
}

export interface IdealLoadsHeatingPeak {
  readonly environment: string;
  readonly at: string;
  readonly coilHeatingW: number;
}

export interface IdealLoadsDesignDayPeaks {
  readonly cooling: IdealLoadsCoolingPeak | null;
  readonly heating: IdealLoadsHeatingPeak | null;
}

export interface IdealLoadsEsoReading {
  /** Peaks by ideal-loads system name, upper case as EnergyPlus writes it. */
  readonly systems: ReadonlyMap<string, IdealLoadsDesignDayPeaks>;
  /** What could not be read, in words. An empty list with systems means the file was whole. */
  readonly problems: readonly string[];
}

const VARIABLE_ORDER = Object.keys(IDEAL_LOADS_REPORT_VARIABLES) as IdealLoadsReportVariable[];
const VARIABLE_INDEX = new Map<string, number>(VARIABLE_ORDER.map((key, i) => [IDEAL_LOADS_REPORT_VARIABLES[key].toUpperCase(), i]));
const COOLING_VARIABLES: readonly IdealLoadsReportVariable[] = [
  "coilSensibleCooling",
  "coilLatentCooling",
  "outdoorAirSensibleCooling",
  "outdoorAirLatentCooling",
  "outdoorAirFlow",
];
const COOLING_INDEXES = COOLING_VARIABLES.map((key) => VARIABLE_ORDER.indexOf(key));
const IDX = Object.fromEntries(VARIABLE_ORDER.map((key, i) => [key, i])) as Record<IdealLoadsReportVariable, number>;
const DATA_DICTIONARY_END = "End of Data Dictionary";
const DATA_END = "End of Data";
/** ESO record codes 1 to 6 are the environment and time-stamp lines; report variables start above them. */
const FIRST_VARIABLE_CODE = 7;

interface SystemState {
  row: Float64Array;
  seenVariables: Set<number>;
  incomplete: boolean;
  cooling: IdealLoadsCoolingPeak | null;
  coolingTotalW: number;
  heating: IdealLoadsHeatingPeak | null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "07/21 15:15" from an ESO time-stamp line: hour is 1 to 24, the minute is where the timestep ends. */
function timestepLabel(fields: readonly string[]): string {
  const month = Number(fields[2]);
  const day = Number(fields[3]);
  const hour = Number(fields[5]);
  const endMinute = Math.round(Number(fields[7]));
  if (![month, day, hour, endMinute].every(Number.isInteger) || month < 1 || month > 12 || day < 1 || day > 31 || hour < 1 || hour > 24 || endMinute < 1 || endMinute > 60) return "";
  const minutes = (hour - 1) * 60 + endMinute;
  return `${pad2(month)}/${pad2(day)} ${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

/** Read every ideal-loads system's design-day peaks from `eplusout.eso` text. */
export function readIdealLoadsDesignDayPeaks(esoText: string): IdealLoadsEsoReading {
  const problems: string[] = [];
  const lines = esoText.split(/\r?\n/);
  const dictionaryEnd = lines.indexOf(DATA_DICTIONARY_END);
  if (dictionaryEnd < 0) {
    return { systems: new Map(), problems: ["The EnergyPlus output file has no data dictionary, so no ideal-loads rates could be read."] };
  }

  // Report code -> the system it belongs to and which of our variables it is.
  const codes = new Map<number, { readonly system: string; readonly variable: number }>();
  const states = new Map<string, SystemState>();
  for (let i = 0; i < dictionaryEnd; i++) {
    const line = lines[i]!;
    const first = line.indexOf(",");
    const second = line.indexOf(",", first + 1);
    const third = line.indexOf(",", second + 1);
    if (first < 0 || second < 0 || third < 0) continue;
    const code = Number(line.slice(0, first));
    if (!Number.isInteger(code) || code < FIRST_VARIABLE_CODE || line.slice(first + 1, second) !== "1") continue;
    const unitAt = line.indexOf(" [", third);
    const variable = VARIABLE_INDEX.get(line.slice(third + 1, unitAt < 0 ? undefined : unitAt).trim().toUpperCase());
    if (variable === undefined) continue;
    const system = line.slice(second + 1, third).trim().toUpperCase();
    // A rate with different units or a different reporting interval cannot
    // be combined with the other values at the design timestep.
    const unit = variable === IDX.outdoorAirFlow ? "m3/s" : "W";
    const detail = line.slice(unitAt).trim();
    if (!detail.startsWith(`[${unit}]`) || !/!TimeStep\b/i.test(detail)) {
      problems.push(`${system}: expected [${unit}] at each timestep for ${VARIABLE_ORDER[variable]}.`);
      continue;
    }
    codes.set(code, { system, variable });
    let state = states.get(system);
    if (!state) {
      state = { row: new Float64Array(VARIABLE_ORDER.length).fill(Number.NaN), seenVariables: new Set(), incomplete: false, cooling: null, coolingTotalW: -1, heating: null };
      states.set(system, state);
    }
    state.seenVariables.add(variable);
  }
  if (codes.size === 0) {
    return { systems: new Map(), problems: ["The EnergyPlus output file reports no ideal-loads coil rates."] };
  }

  let environment = "";
  let at = "";
  let sawEnd = false;
  const closeTimestep = (): void => {
    if (!at) return;
    for (const state of states.values()) {
      const row = state.row;
      // A missing sample could be the peak. Do not substitute the greatest
      // complete row and treat it as a solved load.
      if (!COOLING_INDEXES.every((i) => Number.isFinite(row[i])) || !Number.isFinite(row[IDX.coilHeating])) {
        state.incomplete = true;
      } else {
        const total = row[IDX.coilSensibleCooling]! + row[IDX.coilLatentCooling]!;
        if (total > state.coolingTotalW) {
          state.coolingTotalW = total;
          state.cooling = {
            environment,
            at,
            coilSensibleW: row[IDX.coilSensibleCooling]!,
            coilLatentW: row[IDX.coilLatentCooling]!,
            outdoorAirSensibleW: row[IDX.outdoorAirSensibleCooling]!,
            outdoorAirLatentW: row[IDX.outdoorAirLatentCooling]!,
            outdoorAirM3PerS: row[IDX.outdoorAirFlow]!,
          };
        }
      }
      const heating = row[IDX.coilHeating]!;
      if (Number.isFinite(heating) && heating > (state.heating?.coilHeatingW ?? -1)) {
        state.heating = { environment, at, coilHeatingW: heating };
      }
      row.fill(Number.NaN);
    }
  };

  for (let i = dictionaryEnd + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === DATA_END) {
      sawEnd = true;
      break;
    }
    const comma = line.indexOf(",");
    if (comma < 0) continue;
    const code = Number(line.slice(0, comma));
    if (code === 1) {
      closeTimestep();
      at = "";
      // "1,<title>,<latitude>,<longitude>,<time zone>,<elevation>": the title may itself hold commas.
      const fields = line.split(",");
      environment = fields.slice(1, Math.max(2, fields.length - 4)).join(",").trim();
    } else if (code === 2) {
      closeTimestep();
      at = timestepLabel(line.split(","));
      if (!at || !environment) return { systems: new Map(), problems: ["EnergyPlus reported an invalid timestep or unnamed design day."] };
    } else if (code >= FIRST_VARIABLE_CODE) {
      const target = codes.get(code);
      if (!target || !at) continue;
      const next = line.indexOf(",", comma + 1);
      const raw = line.slice(comma + 1, next < 0 ? undefined : next).trim();
      const value = raw ? Number(raw) : Number.NaN;
      const state = states.get(target.system)!;
      if (!Number.isFinite(value) || value < 0 || Number.isFinite(state.row[target.variable])) state.incomplete = true;
      else state.row[target.variable] = value;
    } else {
      // Daily, monthly, run-period and annual time stamps: not a timestep row.
      closeTimestep();
      at = "";
    }
  }
  closeTimestep();
  // A file cut short may be missing the peak itself: read nothing rather than a smaller load.
  if (!sawEnd) {
    return { systems: new Map(), problems: ["The EnergyPlus output file is cut short (no end-of-data line), so no ideal-loads rates were read from it."] };
  }

  const systems = new Map<string, IdealLoadsDesignDayPeaks>();
  for (const [system, state] of states) {
    const missing = VARIABLE_ORDER.filter((_, i) => !state.seenVariables.has(i)).map((key) => IDEAL_LOADS_REPORT_VARIABLES[key]);
    if (missing.length > 0) problems.push(`${system}: EnergyPlus did not report ${missing.join(", ")}.`);
    if (state.incomplete) {
      problems.push(`${system}: incomplete or invalid timestep data could hide the design peak. No coil loads were used.`);
      continue;
    }
    systems.set(system, { cooling: state.cooling, heating: state.heating });
  }
  return { systems, problems };
}
