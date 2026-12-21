import { DEMAND_FACT_NAME, noTablesForCode, type DemandProfileResult } from "@permitzip/bim-calc";
import type { ConductorSet } from "@permitzip/bim-kernel";
import type { LoadClassId } from "../catalog/load-classes";
import type { LinkedDemandArea } from "./demand-area";
import type { MotorLoad } from "./loads";
import type { VoltageSystem } from "./systems";

/**
 * The code rules the aggregation engine applies, supplied from outside the
 * kernel: `@permitzip/bim-calc` `necElectricalRules(edition)` is the NEC 2020
 * / 2023 pack. The kernel never hardcodes a demand factor or an ampacity; it
 * hands the rules the raw inventory below each node and reports what they
 * return, citations and all.
 */

/** Identical loads below one node: `quantity` units of `va` each. */
export interface DemandLoad {
  readonly label: string;
  /** A registered load class id; rules count a class they have no row for at 100% and say so. */
  readonly loadClass: LoadClassId;
  /** VA of one unit. */
  readonly va: number;
  readonly quantity: number;
  readonly continuous: boolean;
}

export interface DemandInput {
  /** The node's name, for the trail ("MDP", "L1"). */
  readonly node: string;
  readonly system: VoltageSystem;
  /** The raw inventory of everything below the node, never the demands of the panels it feeds. */
  readonly loads: readonly DemandLoad[];
  /** What the node itself says about the facts a demand profile reads (`NODE_DEMAND_FACTS_KEY`), as written: "floor_area=120; laundry_circuits=1". Rules that read no facts ignore it. */
  readonly nodeFacts?: string;
  readonly linkedArea?: LinkedDemandArea;
  readonly manualAreaM2?: number;
}

/** The value on a panel, switchboard or transformer that gives its own facts for a demand profile, each in the unit the profile declares. */
export const NODE_DEMAND_FACTS_KEY = "electrical.demand_facts";
export const NODE_DEMAND_AREA_KEY = "electrical.demand_floor_area_m2";

export interface DemandAreaBasis {
  readonly areaM2: number;
  readonly source: "read" | "zone" | "manual" | "panel" | "profile";
  readonly zoneId?: string;
  readonly spaces?: LinkedDemandArea["spaces"];
  readonly review: string;
}

/**
 * `name=value` pairs split on semicolons, commas or new lines. What can't be
 * read is returned in words, never guessed: `problems` says what, and
 * `unread` the name each problem gives ("" when none can be read), so a
 * profile can refuse a fact it declares instead of using its default.
 * Names follow the one pattern every profile declares facts with
 * (`DEMAND_FACT_NAME`).
 */
export function parseNodeDemandFacts(text: string): { readonly facts: Readonly<Record<string, number>>; readonly problems: readonly string[]; readonly unread: readonly string[] } {
  const facts: Record<string, number> = {};
  const problems: string[] = [];
  const unread: string[] = [];
  for (const piece of text.split(/[;,\n]/)) {
    const part = piece.trim();
    if (part === "") continue;
    const at = part.indexOf("=");
    const name = at > 0 ? part.slice(0, at).trim() : "";
    const value = at > 0 ? Number(part.slice(at + 1).trim()) : Number.NaN;
    if (!DEMAND_FACT_NAME.test(name) || !Number.isFinite(value) || part.slice(at + 1).trim() === "") {
      problems.push(`"${part}" is not name=number`);
      unread.push(DEMAND_FACT_NAME.test(name) ? name : "");
    } else if (name in facts) {
      problems.push(`${name} is given twice`);
      unread.push(name);
    } else facts[name] = value;
  }
  return { facts, problems, unread };
}

export interface DemandLine {
  /** A load class, or "largest_motor" for the 25% adder. */
  readonly key: string;
  readonly label: string;
  readonly units: number;
  readonly connectedVa: number;
  readonly demandVa: number;
  /** demand / connected, for the schedule's demand-factor column. */
  readonly factor: number;
  /** Why, in plain words ("3 units at 90%"). */
  readonly basis: string;
  /** The clause each figure rests on ("NEC 2023 220.56, 3 units: 90%"). */
  readonly cite: readonly string[];
}

export interface DemandResult {
  readonly areaBasis?: DemandAreaBasis;
  readonly lines: readonly DemandLine[];
  readonly connectedVa: number;
  /** The calculated load: each class after its demand factor, plus 25% of the largest motor. */
  readonly demandVa: number;
  /** The share of the calculated load that is continuous. */
  readonly continuousVa: number;
  /** Sizing basis from this profile's continuous factor. A separate feeder calculation can use a different factor. */
  readonly sizingVa: number | null;
  readonly sizingHold?: DemandProfileResult["sizingHold"];
  readonly largestMotor: { readonly label: string; readonly va: number; readonly adderVa: number } | null;
  /** The smallest standard overcurrent device for the sizing load, when the rules know the ratings. */
  readonly minimumDeviceA: number | null;
  readonly notes: readonly string[];
}

export interface AmpacityAnswer {
  /** Allowable amps of the whole set (parallel sets multiplied). */
  readonly amps: number;
  readonly basis: string;
  readonly cite: readonly string[];
}

export interface ElectricalRules {
  readonly id: string;
  readonly label: string;
  /** True when these are not a code calculation (no code pack chosen). Reports say so on every page. */
  readonly placeholder: boolean;
  /** Project label when the base calculation has no verified NEC basis. */
  readonly outsideNec?: string;
  /** A selected profile failed. Ordinary connected-only reports have no refusal. */
  readonly unavailableReason?: string;
  /** A floor-area profile belongs to one served area. Its supply gets its own calculation. */
  readonly areaUpstreamRulesId?: string;
  demand(input: DemandInput): DemandResult;
  /** What a feeder's conductors may carry, behind a device of `deviceA` (it decides the terminal column), or null when the rules can't read the size. */
  conductorAmpacity(conductors: ConductorSet, deviceA: number | null): AmpacityAnswer | null;
  /** A motor's VA from its horsepower (the code's full-load current tables), for motors that state no load. Absent: such motors count nothing. */
  readonly motorLoad?: MotorLoad;
  /** Whether a load of this class is continuous (sized at 125%) when nothing on the load says; the NEC pack: lighting, and fixed electric space heating (424.4(B)). Absent: lighting only. */
  readonly continuousByDefault?: (loadClass: LoadClassId) => boolean;
  /** The smallest conductors (and equipment ground) a branch circuit or feeder behind a `deviceA` breaker may use; schedules print it where the engineer chose none. */
  conductorsFor?(deviceA: number, material: ConductorSet["material"]): MinimumConductors | null;
}

export interface MinimumConductors {
  readonly phaseSize: string;
  readonly groundSize?: string;
  readonly cite: readonly string[];
}

/**
 * No code pack: every class at 100% of connected, the continuous part at
 * 125%, no largest-motor adder, no conductor ampacities. For a model whose
 * code edition isn't known yet; never presented as a code calculation.
 */
export const CONNECTED_LOAD_ONLY: ElectricalRules = {
  id: "connected-only",
  label: "Connected load only (no code edition chosen)",
  placeholder: true,
  demand(input) {
    const byClass = new Map<string, { units: number; va: number; continuousVa: number }>();
    for (const l of input.loads) {
      const row = byClass.get(l.loadClass) ?? { units: 0, va: 0, continuousVa: 0 };
      row.units += l.quantity;
      row.va += l.va * l.quantity;
      if (l.continuous) row.continuousVa += l.va * l.quantity;
      byClass.set(l.loadClass, row);
    }
    const lines: DemandLine[] = [...byClass.entries()].map(([key, r]) => ({ key, label: key, units: r.units, connectedVa: r.va, demandVa: r.va, factor: 1, basis: "100%: no code edition chosen, so no demand factor applied", cite: [] }));
    const connectedVa = lines.reduce((a, l) => a + l.connectedVa, 0);
    const continuousVa = [...byClass.values()].reduce((a, r) => a + r.continuousVa, 0);
    return { lines, connectedVa, demandVa: connectedVa, continuousVa, sizingVa: connectedVa + 0.25 * continuousVa, largestMotor: null, minimumDeviceA: null, notes: ["No code edition is chosen, so these are connected loads, not a code calculation. Choose the NEC edition (or record it in the project's Code Study)."] };
  },
  conductorAmpacity() {
    return null;
  },
};

const WITHOUT_TABLES = new Map<string, ElectricalRules>();
const WITHOUT_TABLES_KEPT = 64;

/**
 * Connected loads only, for a project recorded under `code`, which MutinyBIM
 * has no tables for (`recordedCodeOutsideNec`): the same totals, naming that
 * code instead of saying none was chosen. `CONNECTED_LOAD_ONLY` without one.
 * The same code gives the same rules, so engines on them are shared.
 */
export function connectedLoadsOnly(code: string | null): ElectricalRules {
  if (code === null) return CONNECTED_LOAD_ONLY;
  const known = WITHOUT_TABLES.get(code);
  if (known) return known;
  const says = noTablesForCode(code);
  const rules: ElectricalRules = {
    ...CONNECTED_LOAD_ONLY,
    outsideNec: code,
    label: `Connected loads only. ${says}`,
    demand(input) {
      const result = CONNECTED_LOAD_ONLY.demand(input);
      return {
        ...result,
        lines: result.lines.map((l) => ({ ...l, basis: `100%: MutinyBIM has no tables for ${code}, so no demand factor applied` })),
        notes: [`${says} These are connected loads, not a code calculation.`],
      };
    },
  };
  if (WITHOUT_TABLES.size >= WITHOUT_TABLES_KEPT) WITHOUT_TABLES.clear();
  WITHOUT_TABLES.set(code, rules);
  return rules;
}

/** The value on a panel, switchboard or transformer that names the demand profile it is calculated under. */
export const NODE_DEMAND_PROFILE_KEY = "electrical.demand_profile";
/** Why: required. A profile named without a reason is not used, and the schedule says so. */
export const NODE_DEMAND_REASON_KEY = "electrical.demand_profile_reason";
