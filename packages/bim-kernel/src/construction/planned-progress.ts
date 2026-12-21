import type { BimElement, ModelState } from "../types";
import { organizationOf } from "../organization/model";
import type { ConstructionStageElement } from "../qto/types";
import { constructionStageIdOf } from "../qto/group";
import { constructionStages, stageMembersOf } from "./members";

/**
 * What the schedule plans for a date: each construction stage is not yet
 * started, under way or due to be finished by then. It reads planned dates
 * only. It never claims what was built on site (record `percentComplete`
 * on the stage for that).
 */

type Elements = Readonly<Record<string, BimElement>>;

export type PlannedStageState = "not-started" | "in-progress" | "complete";

export interface PlannedStageProgress {
  readonly id: string;
  readonly name: string;
  readonly plannedStart: string;
  readonly plannedFinish: string;
  readonly state: PlannedStageState;
  readonly elementIds: readonly string[];
}

export interface PlannedProgressAt {
  readonly date: string;
  /** Stages with planned dates, in sequence order. */
  readonly stages: readonly PlannedStageProgress[];
  /** Stages missing a planned start or finish; their elements keep the normal view filters. */
  readonly undatedStageIds: readonly string[];
  /** Ids per state, over every element in a dated stage. */
  readonly elementIds: Readonly<Record<PlannedStageState, readonly string[]>>;
}

/** True for a real calendar day written YYYY-MM-DD. */
export function isPlannedDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function datesOf(stage: ConstructionStageElement): { readonly start: string; readonly finish: string } | null {
  const start = stage.stage.plannedStart?.slice(0, 10);
  // A milestone sits on its start date.
  const finish = stage.stage.kind === "milestone" ? start : stage.stage.plannedFinish?.slice(0, 10);
  if (!start || !finish || !isPlannedDate(start) || !isPlannedDate(finish) || start > finish) return null;
  return { start, finish };
}

function stateAt(start: string, finish: string, date: string): PlannedStageState {
  if (date < start) return "not-started";
  return date < finish ? "in-progress" : "complete";
}

function checkDate(date: string): void {
  if (!isPlannedDate(date)) throw new Error(`"${date}" is not a date. Write it as YYYY-MM-DD, for example 2027-03-15.`);
}

/** Every planned start and finish date in the schedule, sorted, once each: the steps of a 4D playback. */
export function plannedStageDates(elements: Elements): readonly string[] {
  const out = new Set<string>();
  for (const stage of constructionStages(elements)) {
    const dates = datesOf(stage);
    if (!dates) continue;
    out.add(dates.start);
    out.add(dates.finish);
  }
  return [...out].sort();
}

/** The planned state of each dated construction stage on `date` (YYYY-MM-DD), with its elements. */
export function plannedProgressAt(elements: Elements, date: string): PlannedProgressAt {
  checkDate(date);
  const members = stageMembersOf(elements);
  const stages: PlannedStageProgress[] = [];
  const undatedStageIds: string[] = [];
  const byState: Record<PlannedStageState, string[]> = { "not-started": [], "in-progress": [], complete: [] };
  for (const stage of constructionStages(elements)) {
    const dates = datesOf(stage);
    if (!dates) {
      undatedStageIds.push(stage.id);
      continue;
    }
    const state = stateAt(dates.start, dates.finish, date);
    const elementIds = [...(members.byStage.get(stage.id) ?? [])].filter((id) => elements[id] !== undefined).sort();
    // A single stage can exceed the engine's function argument limit.
    for (const id of elementIds) byState[state].push(id);
    stages.push({ id: stage.id, name: stage.stage.name, plannedStart: dates.start, plannedFinish: dates.finish, state, elementIds });
  }
  return { date, stages, undatedStageIds, elementIds: byState };
}

/** Status-only readers do not need to copy and sort every assigned element id. */
export function plannedStageStatesAt(stages: readonly ConstructionStageElement[], date: string): ReadonlyMap<string, PlannedStageState> {
  checkDate(date);
  const states = new Map<string, PlannedStageState>();
  for (const stage of stages) {
    const dates = datesOf(stage);
    if (dates) states.set(stage.id, stateAt(dates.start, dates.finish, date));
  }
  return states;
}

/** Counts for playback controls. Use the membership index, so a date change
 * costs one pass over the stages without rebuilding every member list. */
export function plannedProgressCountsAt(elements: Elements, date: string) {
  const stages = constructionStages(elements);
  const states = plannedStageStatesAt(stages, date);
  const members = stageMembersOf(elements);
  const counts: Record<PlannedStageState, number> = { "not-started": 0, "in-progress": 0, complete: 0 };
  let pendingElements = 0;
  for (const [id, state] of states) {
    counts[state]++;
    if (state === "not-started") pendingElements += members.byStage.get(id)?.size ?? 0;
  }
  return { counts, pendingElements, undatedStages: stages.length - states.size };
}

/**
 * Per element, its stage's planned state on `date`; null when it is in no
 * dated stage. For a live view that hides work not yet started and tones
 * work under way.
 */
export function plannedStateResolver(elements: Elements, date: string): (el: BimElement) => PlannedStageState | null {
  const states = plannedStageStatesAt(constructionStages(elements), date);
  return (el) => {
    if (states.size === 0) return null;
    const stageId = constructionStageIdOf(el);
    return stageId === null ? null : (states.get(stageId) ?? null);
  };
}

/**
 * The optional linked phase for `date` during playback: the latest
 * phase linked to a dated stage that has started by then, or, before any has
 * started, the earliest linked phase. So work in a later phase than the
 * view's appears as its stage starts, and work removed in a later phase
 * still shows while its earlier stage runs. Null when no dated stage names a
 * live phase: the view keeps its own phase.
 */
export function plannedPhaseAt(model: Pick<ModelState, "elements" | "connections">, date: string): { readonly id: string; readonly name: string } | null {
  checkDate(date);
  const org = organizationOf(model);
  let started: number | null = null;
  let earliest: number | null = null;
  for (const stage of constructionStages(model.elements)) {
    const dates = datesOf(stage);
    const at = stage.stage.phaseId === undefined ? undefined : org.phaseIndex.get(stage.stage.phaseId);
    if (!dates || at === undefined) continue;
    if (earliest === null || at < earliest) earliest = at;
    if (stateAt(dates.start, dates.finish, date) !== "not-started" && (started === null || at > started)) started = at;
  }
  const phase = org.phases[started ?? earliest ?? -1];
  return phase ? { id: phase.id, name: phase.entry.name } : null;
}
