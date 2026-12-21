import type { VentilationCite } from "./kernel-seam";

/**
 * Recirculation from exhausted rooms (IMC 2021 403.2.1 items 3 and 4, read with
 * the notes of Table 403.3.1.1). Some uses must be exhausted, and their air may
 * make up only a small share, or none, of a supply airstream that also serves
 * other rooms. Air that stays among rooms of that kind is not limited.
 *
 * This is a screen, not a duct-by-duct trace. For each limit it takes the supply
 * air delivered to the zones holding such rooms, subtracts their exhaust, and
 * compares what is left with the unit's whole supply airstream. Credit only modeled exhaust in zones
 * dedicated to the group, capped at that zone's own supply. Required exhaust
 * is a design target, never evidence of an exhaust path. A shared zone cannot
 * attribute its exhaust to a particular room. Count its full supply as a
 * possible return.
 */

export interface RecirculationSpace {
  readonly spaceId: string;
  /** "105 Art room". */
  readonly label: string;
  readonly useName: string | null;
  /** The use's limit, or null when its air may be recirculated freely. */
  readonly limit: { readonly maxSupplyFraction: number; readonly cite: VentilationCite } | null;
  /** Exhaust the use requires for this room, cfm; null when unknown (counted as none). */
  readonly requiredExhaustCfm: number | null;
}

export interface RecirculationZone {
  readonly zoneId: string;
  readonly name: string;
  /** Supply (primary) air delivered to the zone, cfm. */
  readonly supplyCfm: number;
  /** Exhaust drawn for this zone alone (fans and grilles in it), cfm; null when none is drawn or it isn't known. */
  readonly drawnExhaustCfm?: number | null;
  readonly spaces: readonly RecirculationSpace[];
}

export interface RecirculationCheckInput {
  readonly systemLabel: string;
  /** The unit's whole supply airstream, cfm. */
  readonly systemSupplyCfm: number;
  /** The unit's outdoor air, cfm; null when not stated. */
  readonly unitOutdoorAirCfm: number | null;
  readonly zones: readonly RecirculationZone[];
}

export interface RecirculationGroup {
  readonly maxSupplyFraction: number;
  readonly spaceIds: readonly string[];
  readonly suppliedCfm: number;
  /** What the rooms' use requires. */
  readonly requiredExhaustCfm: number;
  /** Modeled exhaust credited against this group, capped separately for each dedicated zone. */
  readonly exhaustCfm: number;
  /** Supplied less exhaust, never below zero. */
  readonly returnedCfm: number;
  /** `returnedCfm` over the system supply. */
  readonly share: number;
  readonly within: boolean;
}

export interface RecirculationCheck {
  /** `not_applicable`: no limited room, the air stays among such rooms, or the unit recirculates nothing. */
  readonly status: "not_applicable" | "within" | "over";
  readonly groups: readonly RecirculationGroup[];
  readonly steps: readonly { readonly label: string; readonly detail: string; readonly cite: readonly VentilationCite[] }[];
  readonly issues: readonly { readonly severity: "warning"; readonly message: string; readonly cite: readonly VentilationCite[] }[];
}

const STEP_LABEL = "Recirculation from exhausted rooms";
const CFM = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const PCT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const cfm = (v: number): string => `${CFM.format(v)} cfm`;
const pct = (v: number): string => `${PCT.format(v * 100)}%`;

function list(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function hasLimit(space: RecirculationSpace): space is RecirculationSpace & { readonly limit: NonNullable<RecirculationSpace["limit"]> } {
  return space.limit !== null;
}

export function checkRecirculation(input: RecirculationCheckInput): RecirculationCheck {
  const all = input.zones.flatMap((z) => z.spaces);
  const limited = all.filter(hasLimit);
  const first = limited[0];
  if (!first) return { status: "not_applicable", groups: [], steps: [], issues: [] };
  const rooms = list(limited.map((s) => s.label));
  const cites = [...new Map(limited.map((s) => [s.limit.cite.text, s.limit.cite])).values()];

  if (all.every((s) => s.limit?.maxSupplyFraction === first.limit.maxSupplyFraction)) {
    return {
      status: "not_applicable",
      groups: [],
      steps: [{ label: STEP_LABEL, detail: `${input.systemLabel} serves only rooms that must be exhausted (${rooms}), so their air stays among them and the limit on sending it to other rooms doesn't apply.`, cite: cites }],
      issues: [],
    };
  }
  if (!(input.systemSupplyCfm > 0)) return { status: "not_applicable", groups: [], steps: [], issues: [] };
  if (input.unitOutdoorAirCfm !== null && input.unitOutdoorAirCfm + 1e-6 >= input.systemSupplyCfm) {
    return {
      status: "not_applicable",
      groups: [],
      steps: [{ label: STEP_LABEL, detail: `${input.systemLabel} supplies outdoor air only (${cfm(input.unitOutdoorAirCfm)} of ${cfm(input.systemSupplyCfm)}), so no air from ${rooms} comes back in its supply.`, cite: cites }],
      issues: [],
    };
  }

  const fractions = [...new Set(limited.map((s) => s.limit.maxSupplyFraction))].sort((a, b) => a - b);
  const groups: RecirculationGroup[] = [];
  const steps: RecirculationCheck["steps"][number][] = [];
  const issues: RecirculationCheck["issues"][number][] = [];
  for (const fraction of fractions) {
    const zones = input.zones.filter((z) => z.spaces.some((s) => s.limit?.maxSupplyFraction === fraction));
    const spaces = zones.flatMap((z) => z.spaces.filter(hasLimit).filter((s) => s.limit.maxSupplyFraction === fraction));
    const suppliedCfm = zones.reduce((t, z) => t + z.supplyCfm, 0);
    const requiredIn = (z: RecirculationZone): number => z.spaces.reduce((t, s) => t + (s.limit?.maxSupplyFraction === fraction ? (s.requiredExhaustCfm ?? 0) : 0), 0);
    const requiredExhaustCfm = zones.reduce((t, z) => t + requiredIn(z), 0);
    const exhaustCfm = zones.reduce((total, z) => {
      if (!z.spaces.every((s) => s.limit?.maxSupplyFraction === fraction)) return total;
      const drawn = z.drawnExhaustCfm ?? 0;
      return Number.isFinite(drawn) && drawn > 0 ? total + Math.min(z.supplyCfm, drawn) : total;
    }, 0);
    const returnedCfm = Math.max(0, suppliedCfm - exhaustCfm);
    const share = returnedCfm / input.systemSupplyCfm;
    const within = share <= fraction + 1e-9;
    groups.push({ maxSupplyFraction: fraction, spaceIds: spaces.map((s) => s.spaceId), suppliedCfm, requiredExhaustCfm, exhaustCfm, returnedCfm, share, within });
    const groupCites = [...new Map(spaces.map((s) => [s.limit.cite.text, s.limit.cite])).values()];
    const who = list(spaces.map((s) => s.label));
    const where = list(zones.map((z) => z.name));
    const counted = `${cfm(suppliedCfm)} supplied to ${where}, less ${cfm(exhaustCfm)} of credited exhaust, against ${cfm(input.systemSupplyCfm)} of supply`;
    if (within) {
      steps.push({ label: STEP_LABEL, detail: `${input.systemLabel}: at most ${pct(share)} of its supply air can be air from ${who} (${counted}); the limit is ${pct(fraction)}.`, cite: groupCites });
      continue;
    }
    const message =
      fraction === 0
        ? `${input.systemLabel}: no air from ${who} may be recirculated to other rooms, but ${cfm(returnedCfm)} of it can return to the unit (${counted}). Exhaust all the air supplied to these rooms, or serve them from a unit of their own.`
        : `${input.systemLabel}: up to ${pct(share)} of its supply air can be air recirculated from ${who}; the limit is ${pct(fraction)} (${counted}). Exhaust more of the air supplied to these rooms, or serve them from a unit of their own.`;
    issues.push({ severity: "warning", message, cite: groupCites });
  }
  return { status: issues.length > 0 ? "over" : "within", groups, steps, issues };
}
