// SPDX-License-Identifier: Apache-2.0
import { asElementId, canonicalJson, isLiveElement, leafSpaceIndex, zoneSpaceIds, zonesServedBy, sha384Digest, type BimElement } from "@permitzip/bim-kernel";
import { exhaustIssue, exhaustPathOf, traceAirflow } from "../automation/airflow";
import { controlContext, recordId } from "../automation/controls";
import type { ResolvedControlPoint } from "../controls/resolve";
import { unitNames } from "./aliases";
import { airBalanceOf, type AirBalance } from "./balance";
import { alarmsOf, testPlanOf, type AlarmRow, type TestPlanItem } from "./checks";
import { sequenceIndexOf, type ResolvedStep } from "./resolve";
import { sequenceTestsOf, type SequenceTestResult } from "./results";
import { simulatedResult, simulationCoverage, type Coverage } from "./simulate";
import { unitFactsOf, unitPointsOf, type UnitFacts } from "./unit";

/**
 * A unit's whole sequence of operation, worked out once per model state: its
 * steps as they print, its air balance, its alarms, its test plan with the
 * witnessed results, and whether the offline simulation covers it. Sheets
 * BA-102 and BA-103, the test command and the script read this and nothing
 * else.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type TestStatus = "pending" | "pass" | "fail" | "retest";
export interface ProgramTest extends TestPlanItem {
  /** What it was tested against: changes when the design it depends on does. */
  readonly basis: string;
  readonly status: TestStatus;
  readonly history: readonly (SequenceTestResult & { readonly current: boolean })[];
  /** What stops it passing: a missing value, point or section. */
  readonly open: readonly string[];
  /** The offline simulation's result for this unit, never a field result. Null: not simulated. */
  readonly simulated: "pass" | "fail" | null;
}

export interface SequenceProgram {
  readonly unitId: string;
  /** The model state it was worked out from, so a sheet fills its own live text from the same one. */
  readonly elements: Elements;
  readonly mark: string;
  readonly facts: UnitFacts;
  readonly steps: readonly ResolvedStep[];
  readonly names: Readonly<Record<string, ResolvedControlPoint>>;
  readonly balance: AirBalance | null;
  readonly alarms: readonly AlarmRow[];
  readonly tests: readonly ProgramTest[];
  readonly coverage: Coverage;
  /** The ducts, grilles and diffusers on the unit's connected air paths: a witnessed air balance was measured on these. */
  readonly airPath: readonly string[];
  /** Every element it read: what an edit must touch to change the sheets. */
  readonly reads: readonly string[];
}

/** The procedures that explicitly measure the connected air paths. */
export const checksAirPath = (key: string) => key === "balance" || key === "exhaust" || key === "occupied";

const programs = new WeakMap<Elements, Map<string, SequenceProgram | null>>();

export function sequenceProgramOf(elements: Elements, unitId: string): SequenceProgram | null {
  let byUnit = programs.get(elements);
  if (!byUnit) programs.set(elements, (byUnit = new Map<string, SequenceProgram | null>()));
  let program = byUnit.get(unitId);
  if (program === undefined) byUnit.set(unitId, (program = build(elements, unitId)));
  return program;
}

/** A point's design, without its name, tag or notes: renaming one asks for no retest. */
const pointDesign = (r: ResolvedControlPoint) => {
  const p = r.point;
  return [p.id, p.hostId, p.sectionId ?? null, r.controller?.id ?? null, p.type, p.terminal, p.network, p.signal, p.units, p.setpoint, p.range, p.alarmLimits, p.failPosition, p.interlockIds, p.interlockLogic];
};

function build(elements: Elements, unitId: string): SequenceProgram | null {
  const facts = unitFactsOf(elements, unitId);
  if (!facts) return null;
  const model = { elements };
  const points = unitPointsOf(elements, unitId);
  const names = unitNames(facts, points);
  const steps = sequenceIndexOf(elements).byUnit.get(unitId) ?? [];
  const stepKeys = new Set(steps.flatMap((s) => (s.step.starter ? [s.step.starter] : [])));
  const balance = airBalanceOf(elements, unitId);
  const coverage = simulationCoverage(facts, names, balance);
  const results = sequenceTestsOf(elements, unitId);
  const plan = testPlanOf(model, unitId, names, points, stepKeys);

  const pointsById = new Map([...points.points, ...points.exhaust, ...steps.flatMap((s) => s.points.map((p) => p.point))].map((r) => [r.point.id as string, r]));
  const unitDesign = [facts.sections.map((s) => [s.id, s.role, s.params ?? {}]), facts.airflow.supply.cfm, facts.airflow.outdoor.cfm, facts.airflow.stages];
  const balanceDesign = balance ? [balance.unitIds, balance.fans.map((f) => [f.id, f.cfm, f.logic]), balance.rows.map((r) => [r.supply, r.outdoor, r.exhaust])] : null;
  const stepDesign = (s: ResolvedStep) => [s.step.starter ?? s.step.id, s.step.text, s.step.sectionIds, s.points.map(({ name, point }) => [name, pointDesign(point)])];

  const type = elements[facts.unit.typeId];
  const path: Set<string> = type?.kind === "part_type" ? traceAirflow(elements, facts.unit, type.definition).reads : new Set<string>();
  const exhaustIssues: string[] = [];
  // Older records can still assign a fan before the designer adds explicit points.
  // That is evidence for checking a path, never a reason to invent an interlock.
  const legacy = !balance?.fans.length && elements[recordId(unitId)] ? controlContext(elements, unitId) : null;
  const fans = legacy?.exhaust
    ? [{ id: legacy.exhaust.part.id, mark: legacy.exhaust.part.mark || legacy.exhaust.part.id, cfm: legacy.exhaust.cfm }]
    : balance?.fans ?? [];
  if (legacy?.config?.exhaustId && !legacy.exhaust) exhaustIssues.push("Verify the assigned exhaust fan and controller.");
  if (legacy?.config?.exhaustId) path.add(recordId(unitId));
  if (fans.length) {
    // A shared fan can serve grilles in any of the units it is interlocked with.
    const rooms = new Set<string>();
    const leaves = leafSpaceIndex(elements);
    for (const id of balance?.unitIds ?? [unitId]) for (const zone of zonesServedBy(elements, asElementId(id)).filter(isLiveElement)) {
      path.add(zone.id);
      for (const room of zoneSpaceIds(zone).flatMap(leaves)) {
        rooms.add(room);
        path.add(room);
      }
    }
    for (const fan of fans) {
      const exhaust = exhaustPathOf(elements, fan.id);
      for (const id of exhaust.reads) path.add(id);
      const issue = exhaustIssue(exhaust, fan.cfm, rooms);
      if (issue) exhaustIssues.push(`${fan.mark}: ${issue}`);
    }
  }
  const airPath = [...path].sort();
  // As drawn, without the bookkeeping: an undone resize is the same design again.
  const drawnPath = plan.length === 0 ? [] : airPath.map((id) => {
    const { version: _version, authoredRev: _authored, ...drawn }: Record<string, unknown> = { ...elements[id] };
    return [id, drawn];
  });

  const tests = plan.map((t): ProgramTest => {
    // A point check depends on its point; a functional test on its step too; the rest on the whole sequence.
    const own = t.category === "Functional" ? steps.filter((s) => s.step.starter === t.stepKey) : t.category === "Point check" ? [] : steps;
    const checksExhaust = checksAirPath(t.key);
    const design = {
      key: t.key,
      points: t.pointIds.flatMap((id) => { const r = pointsById.get(id); return r ? [pointDesign(r)] : [[id, "missing"]]; }),
      ...(t.category === "Point check" ? {} : { unit: unitDesign, steps: own.map(stepDesign), balance: balanceDesign }),
      ...(checksExhaust ? { airPath: drawnPath } : {}),
    };
    const basis = sha384Digest(new TextEncoder().encode(canonicalJson(design)));
    const history = results.filter((r) => r.testKey === t.key).map((r) => ({ ...r, current: r.basis === basis }));
    const last = history.at(-1);
    return {
      ...t, basis, history,
      status: !last ? "pending" : !last.current ? "retest" : last.result,
      open: [...new Set([...(checksExhaust ? exhaustIssues : []), ...own.flatMap((s) => s.problems.map((p) => p.message)), ...t.unresolved.map((u) => `it has no value for {${u}}`)])],
      simulated: coverage.covered ? simulatedResult(t.simulation) : null,
    };
  });

  const reads = new Set<string>([unitId, facts.unit.typeId, ...results.map((r) => r.id), ...(balance?.unitIds ?? []), ...(balance?.fans.map((f) => f.id) ?? [])]);
  for (const s of steps) for (const id of s.dependsOn) reads.add(id);
  for (const r of pointsById.values()) for (const id of [r.point.id, r.host?.id, r.host?.typeId, r.controller?.id, r.link?.id]) if (id) reads.add(id);
  return { unitId, elements, mark: facts.mark, facts, steps, names, balance, alarms: alarmsOf(model, unitId, names, points), tests, coverage, airPath, reads: [...reads].filter((id) => elements[id]).sort() };
}
