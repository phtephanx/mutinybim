// SPDX-License-Identifier: Apache-2.0

import type { EnergyCodeUnitData, Sourced } from "@permitzip/bim-pack-thermal";
import type { ProvisionResult } from "@permitzip/bim-calc";

/** A printable table: the columns and rows `documents.staticTable` takes. */
export interface EnergyCodeTable {
  readonly name: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly widthMm: number; readonly align?: "left" | "center" | "right" }[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  readonly footerNotes: readonly string[];
}

export interface CheckedUnit {
  readonly id: string;
  readonly label: string;
  readonly typeName: string;
  readonly data: EnergyCodeUnitData;
  readonly checks: readonly ProvisionResult[];
}

export type EnergyCodeStatus = "stated" | "missing" | "not_confirmed" | "not_required" | "unknown";

/** One word for a result. There is no "pass": `stated` is what the product data says, for the reviewer to confirm. */
export function energyCodeStatus(c: Pick<ProvisionResult, "requirement" | "provided">): EnergyCodeStatus {
  if (c.requirement === "not_required") return "not_required";
  if (c.requirement === "unknown") return "unknown";
  return c.provided === "yes" ? "stated" : c.provided === "no" ? "missing" : "not_confirmed";
}
const STATUS_TEXT: Readonly<Record<EnergyCodeStatus, string>> = {
  stated: "Required: provided",
  missing: "REQUIRED: NOT PROVIDED",
  not_confirmed: "REQUIRED: NOT CONFIRMED",
  not_required: "Not required",
  unknown: "UNKNOWN",
};
export const energyCodeStatusText = (c: Pick<ProvisionResult, "requirement" | "provided">): string => STATUS_TEXT[energyCodeStatus(c)];

/** An answer over all the units together: a limit met or not, rather than an option on a product. */
export const overallStatusText = (c: Pick<ProvisionResult, "requirement" | "provided">): string => ({ stated: "Met", missing: "NOT MET", not_confirmed: "UNKNOWN", not_required: "Not required", unknown: "UNKNOWN" })[energyCodeStatus(c)];

export const ENERGY_CODE_REVIEW_NOTE = "For review by a licensed professional against the locally adopted, amended energy code.";
const NOT_STATED = "NOT STATED";
const n = (v: number): string => (Math.round(v * 100) / 100).toLocaleString("en-US");
const text = (v: Sourced<number | string> | undefined, unit = "", factor = 1): string => (v === undefined ? NOT_STATED : typeof v.value === "number" ? `${n(v.value * factor)}${unit}` : v.value.replaceAll("_", " "));
/** The ratings the product states, or NOT STATED. */
const ratings = (list: readonly (readonly [string, Sourced<number> | undefined])[]): string => list.flatMap(([name, v]) => (v ? [`${n(v.value)} ${name}`] : [])).join(", ") || NOT_STATED;

/** What the tables say about the code they were checked against. */
export interface CheckedCode {
  readonly label: string;
  /** What a reviewer should know about the choice of code. */
  readonly notes: readonly string[];
}

/** The local changes some answers rest on, numbered, with the mark each answer's section takes. */
function changeNotes(results: readonly ProvisionResult[]): { readonly mark: (...of: readonly (ProvisionResult | undefined)[]) => string; readonly notes: readonly string[] } {
  const all = [...new Set(results.flatMap((r) => r.amendments))];
  return {
    mark: (...of) => {
      const n = [...new Set(of.flatMap((r) => r?.amendments ?? []))].map((a) => all.indexOf(a) + 1).sort((a, b) => a - b);
      return n.length > 0 ? ` (local change ${n.join(", ")})` : "";
    },
    notes: all.map((a, i) => `Local change ${i + 1}: ${a}${/[.!?]$/.test(a) ? "" : "."}`),
  };
}

/** A row per provision and a column per unit. */
export function requirementsTable(units: readonly CheckedUnit[], code: CheckedCode): EnergyCodeTable {
  const [first] = units;
  const changes = changeNotes(units.flatMap((u) => u.checks));
  const width = Math.max(28, Math.min(58, Math.floor(560 / Math.max(1, units.length))));
  return {
    name: `HVAC energy code check, ${code.label}`,
    columns: [
      { key: "provision", label: "PROVISION", widthMm: 58 },
      { key: "section", label: "SECTION", widthMm: 62 },
      ...units.map((u, i) => ({ key: `u${i}`, label: u.label, widthMm: width })),
    ],
    rows: (first?.checks ?? []).map((c, k) => ({
      provision: c.label,
      section: `${c.section}${changes.mark(...units.map((u) => u.checks[k]))}`,
      ...Object.fromEntries(units.map((u, i) => [`u${i}`, energyCodeStatusText(u.checks[k] ?? c)])),
    })),
    footerNotes: [ENERGY_CODE_REVIEW_NOTE, '"Provided" is what the product data states. "Unknown" and "not confirmed" are open items, not approvals.', ...changes.notes, ...code.notes],
  };
}

const isOpen = (c: ProvisionResult): boolean => !["stated", "not_required"].includes(energyCodeStatus(c));

/** What still needs an answer: every provision that is required and not provided, not confirmed by the product data, or unknown. */
export function openItemsTable(units: readonly CheckedUnit[], overall: readonly ProvisionResult[], code: CheckedCode): EnergyCodeTable {
  const open = [...units.flatMap((u) => u.checks.filter(isOpen).map((c) => ({ unit: u.label, c, status: energyCodeStatusText(c) }))), ...overall.filter(isOpen).map((c) => ({ unit: "ALL UNITS", c, status: overallStatusText(c) }))];
  const changes = changeNotes(open.map((o) => o.c));
  return {
    name: `HVAC energy code open items, ${code.label}`,
    columns: [
      { key: "unit", label: "UNIT", widthMm: 40 },
      { key: "provision", label: "PROVISION", widthMm: 58 },
      { key: "status", label: "STATUS", widthMm: 52 },
      { key: "section", label: "SECTION", widthMm: 62 },
      { key: "reason", label: "WHAT IS NEEDED", widthMm: 200 },
    ],
    rows: open.map(({ unit, c, status }) => ({ unit, provision: c.label, status, section: `${c.section}${changes.mark(c)}`, reason: c.reason })),
    footerNotes: [ENERGY_CODE_REVIEW_NOTE, ...changes.notes],
  };
}

const HEATING: Readonly<Record<string, readonly [equipment: string, fuel: string]>> = {
  gas: ["Warm-air furnace", "Gas"],
  electric_resistance: ["Electric resistance", "Electric"],
  heat_pump: ["Heat pump", "Electric"],
  hot_water: ["Hot-water coil", "See boiler"],
  none: ["None", "None"],
};

/**
 * The values COMcheck asks for on its HVAC system and fan entries, in that
 * order, to type in by hand. Nothing is sent to COMcheck. An unstated value
 * prints NOT STATED, never a default.
 */
export function comcheckTable(units: readonly CheckedUnit[]): EnergyCodeTable {
  const cls = (d: EnergyCodeUnitData): string => d.equipmentClass?.value ?? "";
  const row = (u: CheckedUnit): Record<string, string> => {
    const d = u.data;
    const heat = d.heatingType ? HEATING[d.heatingType.value] : undefined;
    const small = d.cooling.kind === "rated" && d.cooling.btuh < 65_000;
    return {
      unit: u.label,
      qty: "1",
      cooling: d.equipmentClass ? cls(d).replaceAll("_", " ") : NOT_STATED,
      condenser: d.equipmentClass && cls(d) !== "other" ? "Air-cooled" : NOT_STATED,
      capacity: d.cooling.kind === "rated" ? n(d.cooling.btuh / 1000) : NOT_STATED,
      full: ratings([["EER", d.eer]]),
      part: ratings(small ? [["SEER2", d.seer2]] : [["IEER", d.ieer]]),
      economizer: text(d.economizer),
      zones: text(d.zoning),
      heating: heat?.[0] ?? NOT_STATED,
      fuel: heat?.[1] ?? NOT_STATED,
      heatCapacity: d.heatingType?.value === "none" ? "None" : text(d.heatingBtuh, "", 1 / 1000),
      heatEfficiency: d.heatingType?.value === "none" || d.heatingType?.value === "electric_resistance" || d.heatingType?.value === "hot_water" ? "Not used" : d.heatingType?.value === "gas" ? ratings([["% AFUE or Et", d.afue]]) : ratings([["HSPF2", d.hspf2], ["COP at 47 °F", d.cop47]]),
      volume: text(d.fanVolumeControl),
      cfm: text(d.supplyCfm),
      hp: text(d.fanMotorHp),
      bhp: text(d.fanBhp),
    };
  };
  return {
    name: "HVAC values to type into COMcheck",
    columns: [
      { key: "unit", label: "UNIT", widthMm: 44 },
      { key: "qty", label: "QTY", widthMm: 12 },
      { key: "cooling", label: "COOLING EQUIPMENT", widthMm: 46 },
      { key: "condenser", label: "CONDENSER", widthMm: 30 },
      { key: "capacity", label: "COOLING kBtu/h", widthMm: 28 },
      { key: "full", label: "FULL-LOAD EFFICIENCY", widthMm: 36 },
      { key: "part", label: "PART-LOAD EFFICIENCY", widthMm: 36 },
      { key: "economizer", label: "ECONOMIZER", widthMm: 34 },
      { key: "zones", label: "ZONES", widthMm: 34 },
      { key: "heating", label: "HEATING EQUIPMENT", widthMm: 44 },
      { key: "fuel", label: "FUEL", widthMm: 26 },
      { key: "heatCapacity", label: "HEATING kBtu/h", widthMm: 32 },
      { key: "heatEfficiency", label: "HEATING EFFICIENCY", widthMm: 44 },
      { key: "volume", label: "FAN VOLUME", widthMm: 42 },
      { key: "cfm", label: "SUPPLY CFM", widthMm: 30 },
      { key: "hp", label: "FAN MOTOR HP", widthMm: 30 },
      { key: "bhp", label: "FAN BHP", widthMm: 30 },
    ],
    rows: units.map(row),
    footerNotes: ["Type these into COMcheck's HVAC system and fan entries. MutinyBIM does not send them.", "Heating kBtu/h is output. Fan horsepower is the total of all fans in the system; enter each fan on its own line where COMcheck asks.", ENERGY_CODE_REVIEW_NOTE],
  };
}
