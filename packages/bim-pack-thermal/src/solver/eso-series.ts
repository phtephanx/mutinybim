// SPDX-License-Identifier: Apache-2.0

/**
 * Timestep series from an EnergyPlus standard output file (`eplusout.eso`),
 * looked up by object and variable name. Pure text in, numbers out.
 *
 * A series is only returned whole: a file cut short, a repeated value, or a
 * timestep without a number makes the series unreadable instead of shorter,
 * because the missing sample could be the peak.
 */

export interface EsoTimestep {
  /** Design-day title as EnergyPlus writes it (upper case). */
  readonly environment: string;
  /** "07/21 15:15": month/day and the end of the timestep. */
  readonly at: string;
  /** Length of the timestep. */
  readonly hours: number;
}

export interface EsoSeries {
  readonly timesteps: readonly EsoTimestep[];
  /** The values of one object's variable, one per timestep, or why there are none. */
  get(key: string, variable: string): { readonly values: Float64Array } | { readonly problem: string };
}

const DICTIONARY_END = "End of Data Dictionary";
const DATA_END = "End of Data";
/** Codes 1 to 6 are the environment and time-stamp lines; report variables start above them. */
const FIRST_VARIABLE_CODE = 7;

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** "07/21 15:15" from an ESO time-stamp line: hour is 1 to 24, the minute is where the timestep ends. Empty when malformed. */
export function esoTimestepLabel(fields: readonly string[]): string {
  const [month, day, hour] = [Number(fields[2]), Number(fields[3]), Number(fields[5])] as [number, number, number];
  const endMinute = Math.round(Number(fields[7]));
  if (![month, day, hour, endMinute].every(Number.isInteger) || month < 1 || month > 12 || day < 1 || day > 31 || hour < 1 || hour > 24 || endMinute < 1 || endMinute > 60) return "";
  const minutes = (hour - 1) * 60 + endMinute;
  return `${pad2(month)}/${pad2(day)} ${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

/** A run's output: its ESO text, or the series already read from it. */
export type RunSeries = string | undefined | EsoSeries | { readonly problem: string };

/** A run's series, read once for every reader; with no file, the reason. */
export function runSeries(run: RunSeries): EsoSeries | { readonly problem: string } {
  if (typeof run === "object") return run;
  return run?.trim() ? readEsoSeries(run) : { problem: "The EnergyPlus worker returned no time series (eplusout.eso). Update the thermal worker, or raise its time-series size limit." };
}

/** Read an ESO file's timestep series, or say why the file can't be used. */
export function readEsoSeries(text: string): EsoSeries | { readonly problem: string } {
  const lines = text.split(/\r?\n/);
  const dictionaryEnd = lines.indexOf(DICTIONARY_END);
  if (dictionaryEnd < 0) return { problem: "The EnergyPlus output file has no data dictionary." };
  const seriesKey = (key: string, variable: string): string => `${key.trim().toUpperCase()}\u0000${variable.trim().toUpperCase()}`;
  const codes = new Map<number, { readonly values: number[]; bad: boolean }>();
  const byName = new Map<string, number>();
  for (let i = 0; i < dictionaryEnd; i++) {
    // "<code>,1,<object>,<variable> [<unit>] !TimeStep"
    const m = /^(\d+),1,([^,]*),(.*?) \[[^\]]*\] *!TimeStep\b/i.exec(lines[i] ?? "");
    if (!m || Number(m[1]) < FIRST_VARIABLE_CODE) continue;
    codes.set(Number(m[1]), { values: [], bad: false });
    byName.set(seriesKey(m[2] ?? "", m[3] ?? ""), Number(m[1]));
  }
  const timesteps: EsoTimestep[] = [];
  let environment = "";
  let open = false;
  let whole = false;
  for (let i = dictionaryEnd + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line === DATA_END) {
      whole = true;
      break;
    }
    const comma = line.indexOf(",");
    if (comma < 0) continue;
    const code = Number(line.slice(0, comma));
    if (code === 1) {
      // "1,<title>,<latitude>,<longitude>,<time zone>,<elevation>": the title may itself hold commas.
      const fields = line.split(",");
      environment = fields.slice(1, Math.max(2, fields.length - 4)).join(",").trim();
      open = false;
    } else if (code === 2) {
      const stamp = line.split(",");
      const at = esoTimestepLabel(stamp);
      const hours = (Number(stamp[7]) - Number(stamp[6])) / 60;
      if (!at || !environment || !(hours > 0)) return { problem: "EnergyPlus reported an invalid timestep or unnamed design day." };
      timesteps.push({ environment, at, hours });
      open = true;
    } else if (code >= FIRST_VARIABLE_CODE) {
      const series = codes.get(code);
      if (!series || !open) continue;
      const next = line.indexOf(",", comma + 1);
      const raw = line.slice(comma + 1, next < 0 ? undefined : next).trim();
      const value = raw ? Number(raw) : Number.NaN;
      if (!Number.isFinite(value) || series.values.length !== timesteps.length - 1) series.bad = true;
      else series.values.push(value);
    } else open = false;
  }
  if (!whole) return { problem: "The EnergyPlus output file is cut short (no end-of-data line), so nothing was read from it." };
  if (timesteps.length === 0) return { problem: "The EnergyPlus output file has no timesteps." };
  return {
    timesteps,
    get(key, variable) {
      const code = byName.get(seriesKey(key, variable));
      const series = code === undefined ? undefined : codes.get(code);
      if (!series) return { problem: `EnergyPlus did not report ${variable} for ${key}.` };
      if (series.bad || series.values.length !== timesteps.length) return { problem: `${variable} for ${key} is missing or repeated at some timesteps.` };
      return { values: Float64Array.from(series.values) };
    },
  };
}
