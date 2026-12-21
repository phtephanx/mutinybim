import { unitAllowed } from "./quantity";
import type { DisplayProfile, Kind, Precision, UnitCode } from "./types";
import { UNITS } from "./units";

/**
 * US customary and metric units that measure the same thing at a similar
 * scale, US first. A schedule template written for one system pins units
 * from it (`LENGTH` in `ft`, `AREA` in `ft2`); on a model shown in the other
 * system the column reads in the paired unit, so the template prints in the
 * model's units without a second copy. Ordered: the first pair allowed for a
 * kind wins when the profile's own unit isn't among them.
 */
const PAIRS: readonly (readonly [UnitCode, UnitCode])[] = [
  ["in", "mm"],
  ["ft", "m"],
  ["ftUS", "m"],
  ["yd", "m"],
  ["mi", "km"],
  ["in2", "mm2"],
  ["ft2", "m2"],
  ["yd2", "m2"],
  ["acre", "ha"],
  ["in3", "cm3"],
  ["ft3", "m3"],
  ["yd3", "m3"],
  ["ac_ft", "m3"],
  ["gal", "L"],
  ["in4", "cm4"],
  ["in6", "cm6"],
  ["lb", "kg"],
  ["lbf", "N"],
  ["kip", "kN"],
  ["lbf.ft", "N.m"],
  ["kip.ft", "kN.m"],
  ["psi", "kPa"],
  ["ksi", "MPa"],
  ["psf", "kPa"],
  ["ksf", "kPa"],
  ["plf", "kN/m"],
  ["klf", "kN/m"],
  ["in_wc", "Pa"],
  ["lb/ft3", "kg/m3"],
  ["ft/ft", "m/m"],
  ["ft/s", "m/s"],
  ["ft/min", "m/s"],
  ["mph", "km/h"],
  ["in/h", "mm/h"],
  ["gpm", "L/s"],
  ["cfm", "L/s"],
  ["cfm/ft2", "L/s/m2"],
  ["cfm/occ", "L/s/occ"],
  ["cfs", "L/s"],
  ["cfh", "m3/h"],
  ["lb/h", "kg/h"],
  ["MBH", "kW"],
  ["Btu/h", "kW"],
  ["ton_r", "kW"],
  ["hp", "kW"],
  ["degF", "degC"],
  ["delta_degF", "K"],
  ["fc", "lx"],
];

/** US customary or metric. */
export type MeasurementSystem = "us" | "metric";

/**
 * Units that belong to one system. Units both systems use (W, kW, V, A, %,
 * hours) belong to neither, so a pin on them always stands: `kW` is how a US
 * electric heater is rated too.
 */
const SYSTEM: ReadonlyMap<UnitCode, MeasurementSystem> = (() => {
  const out = new Map<UnitCode, MeasurementSystem>();
  for (const [us, metric] of PAIRS) {
    out.set(us, "us");
    if (metric !== "kW") out.set(metric, "metric");
  }
  for (const u of ["cm", "mm3", "mm4", "mm6", "g", "t", "MPa", "bar", "N/m", "m3/s", "L/min", "kg/s", "cm2", "ohm/km"] as const) out.set(u, "metric");
  for (const u of ["cmil", "kip.in", "lbf.in", "ft_wc", "inHg", "gph", "gpd", "mgd", "ton_r", "therm/h", "in/ft", "ohm/kft"] as const) out.set(u, "us");
  return out;
})();

/** The system a unit belongs to, or `null` for one both systems use. */
export function unitSystemOfUnit(unit: UnitCode): MeasurementSystem | null {
  return SYSTEM.get(unit) ?? null;
}

/** The system a profile shows: its length unit's (a profile with no length of its own has none). */
export function profileUnitSystem(profile: DisplayProfile): MeasurementSystem | null {
  const length = profile.kinds.length?.unit;
  return length === undefined ? null : unitSystemOfUnit(length);
}

/**
 * The unit a pinned `unit` reads in under `profile`. A pin from the
 * profile's own system (or a unit both systems use) stands. A pin from the
 * other system becomes its pair: the profile's own unit for `kind` when that
 * is one of the pairs (`L/s` for `cfs` on a metric model), else the first
 * pair allowed for `kind` (`m` for `ft`, keeping elevations in metres instead
 * of millimetres), else the profile's unit.
 */
export function unitForProfile(unit: UnitCode, kind: Kind, profile: DisplayProfile): UnitCode {
  const base = profile.kinds[kind]?.unit;
  if (base === undefined || base === unit) return unit;
  const from = unitSystemOfUnit(unit);
  const to = profileUnitSystem(profile);
  if (from === null || to === null || from === to) return unit;
  const pairs: UnitCode[] = [];
  for (const [us, metric] of PAIRS) {
    const other = from === "us" ? (us === unit ? metric : null) : metric === unit ? us : null;
    if (other !== null && unitAllowed(kind, other) && !pairs.includes(other)) pairs.push(other);
  }
  if (pairs.includes(base)) return base;
  return pairs[0] ?? base;
}

/**
 * `precision`, written for numbers in `from`, for the same quantity in `to`:
 * a decimal place more or less for each tenfold the number shrinks or grows
 * (0.01 ft is about 0.003 m, so 2 places become 3; 1 in is 25.4 mm, so 1
 * place becomes none). A fraction becomes whole numbers in a metric unit.
 */
export function precisionForUnit(precision: Precision, from: UnitCode, to: UnitCode): Precision {
  if (from === to) return precision;
  if (precision.kind === "fraction") return unitSystemOfUnit(to) === "metric" ? { kind: "decimals", digits: 0 } : precision;
  const shift = Math.round(Math.log10(UNITS[from].factor / UNITS[to].factor));
  const digits = Math.min(6, Math.max(0, precision.digits - shift));
  return digits === precision.digits ? precision : { ...precision, digits };
}

/**
 * A column's pinned unit and precision as `profile` shows them: the unit
 * through `unitForProfile`, the precision moved with it. A pin with no
 * precision of its own takes the profile's for `kind`, moved from the
 * profile's unit (millimetres at 0 places become metres at 3), unless that
 * is a fraction of an inch, which the caller's own rule for decimal feet
 * reads.
 */
export function pinnedForProfile(unit: UnitCode, precision: Precision | undefined, kind: Kind, profile: DisplayProfile): { readonly unit: UnitCode; readonly precision?: Precision } {
  const shown = unitForProfile(unit, kind, profile);
  if (shown === unit) return precision ? { unit, precision } : { unit };
  if (precision) return { unit: shown, precision: precisionForUnit(precision, unit, shown) };
  const base = profile.kinds[kind];
  if (!base || base.precision.kind === "fraction") return { unit: shown };
  return { unit: shown, precision: precisionForUnit(base.precision, base.unit, shown) };
}
