// SPDX-License-Identifier: Apache-2.0
import { measure, measureIn, type Measure } from "@permitzip/bim-units";

export interface ExitMeasurement {
  readonly value: Measure;
  readonly verified: boolean;
  readonly source: string;
}
export interface ExitWidthSpec {
  readonly criteria: {
    readonly source: string;
    readonly maxCreditShare: number;
    readonly maxRise: Measure;
    readonly minRun: Measure;
    readonly qualifyingStairPerPerson: Measure;
    readonly otherStairPerPerson: Measure;
    readonly levelPerPerson: Measure;
  };
  readonly exits: readonly {
    readonly id: string;
    readonly kind: "stair" | "level";
    readonly minimum: Measure;
    readonly rise?: ExitMeasurement;
    readonly run?: ExitMeasurement;
    readonly clearWidth?: ExitMeasurement;
  }[];
  readonly scenarios: readonly {
    readonly name: string;
    readonly occupants: number;
    readonly assigned: Readonly<Record<string, number>>;
  }[];
}
export interface ExitWidthRow {
  readonly id: string;
  readonly assigned: number;
  readonly factor: "qualifying stair" | "other stair" | "level" | "unknown";
  readonly perPerson: Measure | null;
  readonly minimum: Measure;
  readonly demand: Measure | null;
  readonly required: Measure | null;
  readonly cap: Measure | null;
  readonly credited: Measure | null;
  readonly status: "unknown" | "shortfall" | "met";
  readonly message: string;
}
export interface ExitWidthReport {
  readonly source: string;
  readonly scenarios: readonly {
    readonly name: string;
    readonly occupants: number;
    readonly rows: readonly ExitWidthRow[];
    readonly status: "unknown" | "shortfall" | "met";
  }[];
  readonly review: string;
}

function length(value: Measure, label: string): number {
  if (value?.kind !== "length" || !Number.isFinite(value.value) || value.value <= 0) {
    throw new Error(`Provide a positive length for ${label}.`);
  }
  return measureIn(value, "mm");
}

function verified(input: ExitMeasurement | undefined, label: string): number | null {
  return input?.verified === true && input.source?.trim() ? length(input.value, label) : null;
}

const mm = (value: number) => measure("length", value, "mm");
// Allow round-off from unit conversion and multiplication at inclusive limits.
// Scale with the operands, never with a fixed physical or occupant allowance.
const below = (a: number, b: number) => b - a > 8 * Number.EPSILON * Math.max(a, b);
const count = (value: number | undefined): value is number => Number.isSafeInteger(value) && (value ?? -1) >= 0;

/**
 * Compare explicit occupant assignments with documented exit measurements.
 * Each exit may carry at most the supplied share of total occupant demand.
 * Enforce its physical minimum separately, even when its credit cap is smaller.
 * No design factor, evidence verification or code edition is inferred here.
 */
export function evaluateExitWidth(spec: ExitWidthSpec): ExitWidthReport {
  const { criteria, exits, scenarios } = spec;
  if (!criteria?.source?.trim()) throw new Error("Name the source of the exit width criteria.");
  if (!Number.isFinite(criteria.maxCreditShare) || criteria.maxCreditShare <= 0 || criteria.maxCreditShare > 1) {
    throw new Error("Set maxCreditShare above zero and at most one.");
  }
  const maxRise = length(criteria.maxRise, "maximum rise");
  const minRun = length(criteria.minRun, "minimum run");
  const qualifying = length(criteria.qualifyingStairPerPerson, "qualifying stair width per person");
  const other = length(criteria.otherStairPerPerson, "other stair width per person");
  const level = length(criteria.levelPerPerson, "level width per person");
  if (!exits?.length || !scenarios?.length) throw new Error("Provide exits and occupant scenarios.");
  const ids = new Set<string>();
  const inputs = exits.map((exit) => {
    if (!exit.id?.trim() || ids.has(exit.id)) throw new Error("Give each exit a distinct id so it is credited once.");
    ids.add(exit.id);
    if (exit.kind !== "level" && exit.kind !== "stair") throw new Error("Choose a level exit or stair.");
    const minimum = length(exit.minimum, "exit minimum");
    const width = verified(exit.clearWidth, "clear width");
    const rise = verified(exit.rise, "riser height");
    const run = verified(exit.run, "tread run");
    const disqualified = (rise !== null && below(maxRise, rise)) || (run !== null && below(run, minRun));
    const factor: ExitWidthRow["factor"] = exit.kind === "level" ? "level"
      : rise === null || run === null ? "unknown"
      : disqualified ? "other stair" : "qualifying stair";
    const rate = factor === "level" ? level : factor === "qualifying stair" ? qualifying : factor === "other stair" ? other : null;
    // A verified violation rules out the qualifying rate even if the other
    // measurement is missing. Use that fact to flag a shortfall, never to grant credit.
    const minimumRate = rate ?? (disqualified ? other : Math.min(qualifying, other));
    return { exit, width, minimum, factor, rate, minimumRate };
  });
  const results = scenarios.map(({ name, occupants, assigned }) => {
    if (!name?.trim() || !count(occupants) || !occupants || !assigned || Object.keys(assigned).length !== ids.size) {
      throw new Error("Name the scenario, supply a positive whole occupant count and allocate every exit.");
    }
    // Every factor is positive, so this limit also applies when the stair factor is unknown.
    const occupantLimit = occupants * criteria.maxCreditShare;
    let total = 0;
    const rows = inputs.map(({ exit, width, minimum, factor, rate, minimumRate }): ExitWidthRow => {
      const n = assigned[exit.id];
      if (!Object.hasOwn(assigned, exit.id) || !count(n)) throw new Error(`Assign a whole number of occupants to ${exit.id}.`);
      total += n;
      const demand = rate === null ? null : rate * n;
      const cap = rate === null ? null : rate * occupantLimit;
      const required = demand === null ? null : Math.max(demand, minimum);
      const belowMinimum = width !== null && below(width, minimum);
      const credited = belowMinimum ? 0 : width === null || cap === null ? null : Math.min(width, cap);
      const failure = belowMinimum ? "Verified clear width is below the physical minimum."
        : below(occupantLimit, n) ? "Assigned occupants exceed the permitted share of total demand."
        : width !== null && below(width, minimumRate * n) ? "Verified clear width is below the assigned demand."
        : null;
      const status = failure ? "shortfall" : credited === null || demand === null ? "unknown" : "met";
      const message = failure ?? (status === "unknown"
        ? "credited width unknown — " + (rate === null ? "verify rise and run" : "verify clear width")
        : "Meets the supplied width criteria.");
      return {
        id: exit.id, assigned: n, factor, perPerson: rate === null ? null : mm(rate), minimum: exit.minimum,
        demand: demand === null ? null : mm(demand), required: required === null ? null : mm(required),
        cap: cap === null ? null : mm(cap), credited: credited === null ? null : mm(credited), status, message,
      };
    });
    if (total !== occupants) throw new Error(`The assignments for ${name} total ${total}. Allocate exactly ${occupants} people.`);
    const status: ExitWidthRow["status"] = rows.some((r) => r.status === "shortfall") ? "shortfall"
      : rows.some((r) => r.status === "unknown") ? "unknown" : "met";
    return { name, occupants, rows, status };
  });
  return { source: criteria.source.trim(), scenarios: results, review: "Needs licensed review. Confirm criteria and field measurements before relying on these results." };
}
