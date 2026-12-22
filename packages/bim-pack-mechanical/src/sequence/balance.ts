// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "@permitzip/bim-kernel";
import { controlName, controlsIndexOf, type ResolvedControlPoint } from "../controls/resolve";
import { unitNames } from "./aliases";
import { exhaustCfmOf, unitFactsOf, unitPointsOf, type Airflow, type UnitFacts } from "./unit";

/**
 * The design air balance by operating case, from the units' own airflows and
 * the exhaust fans tied to them. Units that release the same fan are balanced
 * together: two units on one exhaust fan can each look short of outdoor air
 * alone and still be right together, and the other way round. A case with a
 * value missing has no numbers for what depends on it.
 *
 * Neutral design balance: relief = outdoor air - exhaust. Transfer and
 * infiltration are not included. Needs licensed review.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface BalanceRow {
  readonly case: string;
  readonly supply: number | null;
  readonly outdoor: number | null;
  readonly exhaust: number | null;
  /** What leaves by relief; 0 when exhaust takes all the outdoor air. */
  readonly relief: number | null;
  readonly recirculated: number | null;
  /** Exhaust above outdoor air: the building is pulled negative by this much. */
  readonly short: number;
}
export interface AirBalance {
  readonly units: readonly string[];
  readonly unitIds: readonly string[];
  readonly fans: readonly { readonly id: string; readonly mark: string; readonly cfm: number | null; readonly logic: "any" | "all" }[];
  readonly rows: readonly BalanceRow[];
  /** What is missing, and each case that pulls the building negative. */
  readonly notes: readonly string[];
}

const sum = (values: readonly (number | null)[]): number | null => (values.some((v) => v === null) ? null : values.reduce<number>((a, b) => a + (b ?? 0), 0));

/** The outdoor airflow CO2 control raises to: the setting's own setpoint, read as CFM. */
function cfmSetpoint(point: ResolvedControlPoint | undefined): Airflow | null {
  if (!point) return null;
  const n = Number(point.point.setpoint.replace(/,/g, "").replace(/\s*cfm$/i, "").trim() || Number.NaN);
  return Number.isFinite(n) && n >= 0 ? { cfm: n } : { cfm: null, reason: `${point.point.name} has no airflow` };
}

export function airBalanceOf(elements: Elements, unitId: string): AirBalance | null {
  if (!unitFactsOf(elements, unitId)) return null;
  const units = new Map<string, UnitFacts>();
  const fans = new Map<string, ResolvedControlPoint>();
  const queue = [unitId];
  const index = controlsIndexOf(elements);
  while (queue.length > 0) {
    const id = queue.pop() as string;
    if (units.has(id)) continue;
    const facts = unitFactsOf(elements, id);
    if (!facts) continue;
    units.set(id, facts);
    for (const fan of unitPointsOf(elements, id).exhaust) {
      if (!fan.host || fans.has(fan.host.id)) continue;
      fans.set(fan.host.id, fan);
      // The other units that release the same fan.
      for (const { id: source } of fan.interlocks) {
        const system = index.byId.get(source)?.systemId;
        if (system && unitFactsOf(elements, system)?.fan && !fans.has(system)) queue.push(system);
      }
    }
  }
  const all = [...units.values()].sort((a, b) => a.mark.localeCompare(b.mark, "en-US", { numeric: true }));
  const fanRows = [...fans.values()].map((f) => ({ id: f.host?.id as string, mark: controlName(elements, f.host?.id ?? ""), cfm: f.host ? exhaustCfmOf(elements, f.host) : null, logic: f.point.interlockLogic }))
    .sort((a, b) => a.mark.localeCompare(b.mark, "en-US", { numeric: true }));
  const notes: string[] = [];
  const reasonOf = (f: UnitFacts, a: Airflow) => {
    if (a.reason) notes.push(`${f.mark}: ${a.reason.replace(/\.$/, "")}.`);
    return a.cfm;
  };
  const supplies = new Map(all.map((f) => [f.unit.id as string, reasonOf(f, f.airflow.supply)]));
  const minimums = new Map(all.map((f) => [f.unit.id as string, reasonOf(f, f.airflow.outdoor)]));
  // Only a unit with a CO2 airflow setting raises its outdoor air. A blank setting is a missing value, not the minimum.
  const boosts = new Map<string, number | null>();
  for (const f of all) {
    const boost = cfmSetpoint(unitNames(f, unitPointsOf(elements, f.unit.id)).boost);
    if (boost) boosts.set(f.unit.id, reasonOf(f, boost));
  }

  const row = (label: string, running: readonly UnitFacts[], outdoorOf: (f: UnitFacts) => number | null, exhaust: number | null): BalanceRow => {
    const supply = sum(running.map((f) => supplies.get(f.unit.id) ?? null));
    const outdoor = sum(running.map(outdoorOf));
    const net = outdoor === null || exhaust === null ? null : outdoor - exhaust;
    const short = net !== null && net < 0 ? -net : 0;
    if (short > 0) notes.push(`${label}: exhaust is ${Math.round(short).toLocaleString("en-US")} CFM more than outdoor air, so the building is pulled negative.`);
    return { case: label, supply, outdoor, exhaust, relief: net === null ? null : Math.max(0, net), recirculated: supply === null || outdoor === null ? null : supply - outdoor, short };
  };
  const exhaustAll = sum(fanRows.map((f) => f.cfm));
  const minimum = (f: UnitFacts) => minimums.get(f.unit.id) ?? null;
  const rows: BalanceRow[] = [row("Occupied", all, minimum, exhaustAll)];
  // One unit running still starts every fan that any of the units releases.
  if (all.length > 1) for (const f of all) rows.push(row(`Occupied, only ${f.mark}`, [f], minimum, sum(fanRows.filter((x) => x.logic === "any").map((x) => x.cfm))));
  if (boosts.size > 0) rows.push(row("CO2 control", all, (f) => (boosts.has(f.unit.id) ? (boosts.get(f.unit.id) ?? null) : minimum(f)), exhaustAll));
  if (all.some((f) => f.economizer)) rows.push(row("Free cooling", all, (f) => (f.economizer ? (supplies.get(f.unit.id) ?? null) : minimum(f)), exhaustAll));
  return { units: all.map((f) => f.mark), unitIds: all.map((f) => f.unit.id), fans: fanRows, rows, notes: [...new Set(notes)] };
}
