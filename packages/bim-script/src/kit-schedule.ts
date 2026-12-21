import {
  addCalendarDays,
  computeGanttSchedule,
  constructionStages,
  organizationOf,
  plannedProgressAt,
  plannedPhaseAt,
  plannedStageDates,
  plannedStageStatesAt,
  previewStageCascadeShift,
  stageMembersOf,
  type CascadeShiftPreview,
  type ConstructionStageBody,
  type GanttScheduleAnalysis as KernelGanttScheduleAnalysis,
  type PlannedStageState,
  type StageDependency,
  type StageSegment,
} from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { onWorking, sliceOf } from "./working";

export interface ScheduleStageSummary {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly kind: "task" | "milestone";
  readonly phaseId?: string;
  readonly plannedStart?: string;
  readonly plannedFinish?: string;
  readonly baselineStart?: string;
  readonly baselineFinish?: string;
  readonly percentComplete: number;
  readonly dependencies: readonly StageDependency[];
  readonly segments: readonly StageSegment[];
  readonly elementCount: number;
  /** With `stages(ctx, { on })`: what the schedule plans for this stage on that date. Absent for a stage without both planned dates. */
  readonly plannedState?: PlannedStageState;
}

export interface AddScheduleStageSpec {
  readonly id?: string;
  readonly name: string;
  readonly kind?: "task" | "milestone";
  readonly order?: number;
  readonly phaseId?: string;
  readonly plannedStart?: string;
  readonly plannedFinish?: string;
  readonly baselineStart?: string;
  readonly baselineFinish?: string;
  readonly percentComplete?: number;
  readonly dependencies?: readonly StageDependency[];
  readonly segments?: readonly StageSegment[];
  readonly zoneIds?: readonly string[];
  readonly classIds?: readonly string[];
  readonly elementIds?: readonly string[];
}

export interface EditScheduleStagePatch {
  readonly name?: string;
  readonly kind?: "task" | "milestone";
  readonly phaseId?: string | null;
  readonly plannedStart?: string | null;
  readonly plannedFinish?: string | null;
  readonly baselineStart?: string | null;
  readonly baselineFinish?: string | null;
  readonly percentComplete?: number | null;
  readonly dependencies?: readonly StageDependency[] | null;
  readonly segments?: readonly StageSegment[] | null;
  readonly zoneIds?: readonly string[];
  readonly classIds?: readonly string[];
}

export interface AnalyzeGanttOptions {
  /** The status date to report (ISO `YYYY-MM-DD`). Absent: 35% through the planned span, else null. */
  readonly dataDate?: string;
}

/** Where `analyzeGantt`'s data date came from: the option, the planned span, or nowhere (nothing is scheduled). */
export type GanttDataDateSource = "supplied" | "planned_span" | "none";

/**
 * The CPM analysis as a script reads it. `dataDate` is the `dataDate` option
 * when given, else 35% through the stages' planned span, else null when no
 * stage has dates. The kit never reads the system clock, so the same script,
 * values and slice give the same report on any day. The data date is only
 * reported back: it feeds nothing in the critical path, float or variance.
 */
export interface GanttScheduleAnalysis extends Omit<KernelGanttScheduleAnalysis, "dataDate"> {
  readonly dataDate: string | null;
  readonly dataDateSource: GanttDataDateSource;
}

/**
 * Stands in for the data date while the kernel analyses a schedule with no
 * date given, so the kernel never falls back to the clock. Never returned:
 * it is replaced by the planned-span date or by null before the result leaves
 * the kit.
 */
const PLACEHOLDER_DATA_DATE = "2000-01-01";

/**
 * 4D Construction Schedule & Gantt kit: stages, zero-day milestones, FS/SS/FF/SF dependencies with
 * lag/lead, baseline slippage, split work segments, WBS phase rollups, CPM critical path, and
 * cascading date-shift previews. Every edit writes clean kernel `construction_stage` commands.
 */
export const schedule = {
  /** Planned playback dates, element states and the optional phase link. Does not change the view. */
  playback(ctx: ScriptContext, on: string) {
    return onWorking(ctx, "schedule.playback", (model) => {
      const { date, elementIds, undatedStageIds } = plannedProgressAt(model.elements, on);
      return { date, completeRead: sliceOf(ctx)?.complete === true, dates: plannedStageDates(model.elements), linkedPhase: plannedPhaseAt(model, on), elementIds, undatedStageIds };
    });
  },

  /**
   * List all construction stages and milestones in sequence order with element counts and CPM metadata.
   * With `on` (YYYY-MM-DD), each dated stage also says what the schedule plans for it that day
   * (`plannedState`: not-started, in-progress or complete), as the editor's 4D playback shows it.
   * Planned dates only: it never reports what was built on site.
   */
  stages(ctx: ScriptContext, options: { readonly on?: string } = {}): readonly ScheduleStageSummary[] {
    return onWorking(ctx, "schedule.stages", (model) => {
      const list = constructionStages(model.elements);
      const members = stageMembersOf(model.elements);
      const planned = options.on === undefined ? null : plannedStageStatesAt(list, options.on);
      return list.map((s) => ({
        id: String(s.id),
        name: s.stage.name,
        order: s.stage.order,
        kind: s.stage.kind ?? "task",
        ...(s.stage.phaseId ? { phaseId: s.stage.phaseId } : {}),
        ...(s.stage.plannedStart ? { plannedStart: s.stage.plannedStart } : {}),
        ...(s.stage.plannedFinish ? { plannedFinish: s.stage.plannedFinish } : {}),
        ...(s.stage.baselineStart ? { baselineStart: s.stage.baselineStart } : {}),
        ...(s.stage.baselineFinish ? { baselineFinish: s.stage.baselineFinish } : {}),
        percentComplete: s.stage.percentComplete ?? 0,
        dependencies: s.stage.dependencies ?? [],
        segments: s.stage.segments ?? [],
        elementCount: members.byStage.get(s.id)?.size ?? 0,
        ...(planned?.has(String(s.id)) ? { plannedState: planned.get(String(s.id)) } : {}),
      }));
    });
  },

  /** Add a 4D construction stage or zero-duration milestone and optionally assign model elements to it. */
  addStage(ctx: ScriptContext, spec: AddScheduleStageSpec): string {
    const stageId = spec.id ?? ctx.id("stage");
    ctx.edit({
      type: "add_construction_stage",
      stageId,
      name: spec.name,
      ...(spec.kind ? { kind: spec.kind } : {}),
      ...(spec.order !== undefined ? { order: spec.order } : {}),
      ...(spec.phaseId ? { phaseId: spec.phaseId } : {}),
      ...(spec.zoneIds?.length ? { zoneIds: [...spec.zoneIds] } : {}),
      ...(spec.classIds?.length ? { classIds: [...spec.classIds] } : {}),
      ...(spec.plannedStart ? { plannedStart: spec.plannedStart } : {}),
      ...(spec.plannedFinish ? { plannedFinish: spec.plannedFinish } : {}),
      ...(spec.baselineStart ? { baselineStart: spec.baselineStart } : {}),
      ...(spec.baselineFinish ? { baselineFinish: spec.baselineFinish } : {}),
      ...(spec.percentComplete !== undefined ? { percentComplete: spec.percentComplete } : {}),
      ...(spec.dependencies?.length ? { dependencies: [...spec.dependencies] } : {}),
      ...(spec.segments?.length ? { segments: [...spec.segments] } : {}),
    });
    if (spec.elementIds?.length) {
      ctx.edit({ type: "set_construction_stage", elementIds: [...spec.elementIds], stageId });
    }
    return stageId;
  },

  /** Update a construction stage's dates, dependencies, baseline, `% complete`, split segments, or phase link. */
  editStage(ctx: ScriptContext, stageId: string, patch: EditScheduleStagePatch): void {
    ctx.edit({
      type: "edit_construction_stage",
      stageId,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.phaseId !== undefined ? { phaseId: patch.phaseId } : {}),
      ...(patch.zoneIds !== undefined ? { zoneIds: [...patch.zoneIds] } : {}),
      ...(patch.classIds !== undefined ? { classIds: [...patch.classIds] } : {}),
      ...(patch.plannedStart !== undefined ? { plannedStart: patch.plannedStart } : {}),
      ...(patch.plannedFinish !== undefined ? { plannedFinish: patch.plannedFinish } : {}),
      ...(patch.baselineStart !== undefined ? { baselineStart: patch.baselineStart } : {}),
      ...(patch.baselineFinish !== undefined ? { baselineFinish: patch.baselineFinish } : {}),
      ...(patch.percentComplete !== undefined ? { percentComplete: patch.percentComplete } : {}),
      ...(patch.dependencies !== undefined ? { dependencies: patch.dependencies === null ? null : [...patch.dependencies] } : {}),
      ...(patch.segments !== undefined ? { segments: patch.segments === null ? null : [...patch.segments] } : {}),
    });
  },

  /** Reorder all construction stages in the model. */
  reorderStages(ctx: ScriptContext, stageIds: readonly string[]): void {
    ctx.edit({ type: "reorder_construction_stages", stageIds: [...stageIds] });
  },

  /** Assign (or unassign with `null`) 3D model elements to a construction stage. */
  assignElements(ctx: ScriptContext, stageId: string | null, elementIds: readonly string[]): void {
    ctx.edit({ type: "set_construction_stage", stageId, elementIds: [...elementIds] });
  },

  /** Shift a stage by `deltaDays` (and optionally cascade to downstream FS/SS/FF/SF dependents). */
  shiftStage(ctx: ScriptContext, stageId: string, deltaDays: number, options?: { readonly cascade?: boolean }): CascadeShiftPreview {
    const { list, preview } = onWorking(ctx, "schedule.shiftStage", (model) => {
      const stagesList = constructionStages(model.elements);
      return { list: stagesList, preview: previewStageCascadeShift(stagesList, stageId, deltaDays) };
    });
    const targets = options?.cascade ? preview.updates : preview.updates.filter((u) => u.stageId === stageId);
    for (const u of targets) {
      const prior = list.find((s) => String(s.id) === u.stageId);
      const shiftedSegments = prior?.stage.segments?.map((seg) => ({
        start: addCalendarDays(seg.start, u.deltaDays),
        finish: addCalendarDays(seg.finish, u.deltaDays),
        ...(seg.label ? { label: seg.label } : {}),
      }));
      ctx.edit({
        type: "edit_construction_stage",
        stageId: u.stageId,
        plannedStart: u.afterStart,
        plannedFinish: u.afterFinish,
        ...(shiftedSegments ? { segments: shiftedSegments } : {}),
      });
    }
    return preview;
  },

  /**
   * Run the kernel Critical Path Method (CPM), float, baseline variance, WBS phase rollup, and violation analysis.
   * `dataDate`: the option, else 35% through the planned span, else null with `dataDateSource: "none"`; never the clock.
   */
  analyzeGantt(ctx: ScriptContext, options: AnalyzeGanttOptions = {}): GanttScheduleAnalysis {
    return onWorking(ctx, "schedule.analyzeGantt", (model) => {
      const list = constructionStages(model.elements);
      const members = stageMembersOf(model.elements);
      const org = organizationOf(model);
      const elementCounts = new Map<string, number>();
      for (const [sid, set] of members.byStage.entries()) {
        elementCounts.set(String(sid), set.size);
      }
      const base = { elementCounts, phases: org.phases.map((p) => ({ id: String(p.id), name: p.entry.name })) };
      if (options.dataDate) return { ...computeGanttSchedule(list, { ...base, dataDate: options.dataDate }), dataDateSource: "supplied" as const };
      // Without a date the kernel would take today's: run it on a placeholder, then report the planned-span date, or null when nothing is scheduled.
      const probe = computeGanttSchedule(list, { ...base, dataDate: PLACEHOLDER_DATA_DATE });
      if (probe.projectStart === null) return { ...probe, dataDate: null, dataDateSource: "none" as const };
      return { ...computeGanttSchedule(list, base), dataDateSource: "planned_span" as const };
    });
  },

  /** Read-only preview of cascading date shifts across downstream dependents without editing the model. */
  previewCascadeShift(ctx: ScriptContext, stageId: string, deltaDays: number): CascadeShiftPreview {
    return onWorking(ctx, "schedule.previewCascadeShift", (model) => previewStageCascadeShift(constructionStages(model.elements), stageId, deltaDays));
  },
} as const;

export type { CascadeShiftPreview, ConstructionStageBody, PlannedStageState, StageDependency, StageSegment };
