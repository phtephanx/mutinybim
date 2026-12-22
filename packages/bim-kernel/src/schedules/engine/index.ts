import { unitSystemOf } from "../../display-units";
import type { ScheduleDefinitionV2 } from "../definition";
import {
  openSchedule as openModelSchedule,
  openScheduleWithFallback as openModelScheduleWithFallback,
  validateScheduleDefinition as validateModelScheduleDefinition,
  type ScheduleEngineContext,
  type ScheduleModel,
  type ScheduleSession,
} from "./session";
import { isStaticScheduleDefinition, openStaticSchedule, validateStaticScheduleDefinition } from "./static-rows";
import type { TypeEditDraft, ScheduleCellEdit, CellEditPlan } from "./edit";
import type { RowSet, ScheduleProblem } from "./types";

export type * from "./types";
export { SCHEDULE_VARIES_TEXT } from "./types";
export {
  scheduleProfile,
  ScheduleDefinitionError,
  type ScheduleReads,
  type ScheduleSession,
  type ScheduleEngineContext,
  type ScheduleModel,
} from "./session";
export {
  buildStaticRowSet,
  isStaticScheduleDefinition,
  openStaticSchedule,
  validateStaticScheduleDefinition,
} from "./static-rows";

/** Open any v2 schedule (model-backed or static custom table). */
export function openSchedule(model: ScheduleModel, definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext): ScheduleSession {
  if (isStaticScheduleDefinition(definition)) return openStaticSchedule(definition, ctx, unitSystemOf(model));
  return openModelSchedule(model, definition, ctx);
}

/** Canonical schedule opener shared by paper rendering, live grid, scripts, and validation. */
export function openScheduleWithFallback(model: ScheduleModel, definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext): ScheduleSession {
  if (isStaticScheduleDefinition(definition)) return openStaticSchedule(definition, ctx, unitSystemOf(model));
  return openModelScheduleWithFallback(model, definition, ctx);
}

/** Rebuild a schedule's rows from scratch (model-backed or static). */
export function buildRowSet(model: ScheduleModel, definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext): RowSet {
  return openSchedule(model, definition, ctx).rows();
}

/** Validate any v2 schedule definition without throwing. */
export function validateScheduleDefinition(model: ScheduleModel, definition: ScheduleDefinitionV2, ctx: ScheduleEngineContext): readonly ScheduleProblem[] {
  if (isStaticScheduleDefinition(definition)) return validateStaticScheduleDefinition(definition);
  return validateModelScheduleDefinition(model, definition, ctx);
}

export {
  normalizeScheduleDefinitionV2,
  normalizeScheduleFilterOp,
  staticScheduleCellValueSchema,
  staticScheduleColumnSchema,
  staticScheduleRowSchema,
  staticScheduleSourceSchema,
} from "../definition";
/** Plan cells in paste order against the same private overlay, without touching the live model. */
export function beginScheduleEdits(session: ScheduleSession): (cell: ScheduleCellEdit) => CellEditPlan {
  const draft: TypeEditDraft = {};
  return (cell) => session.planEdit(cell, draft);
}

export { partsAffectedByTypeEdit, planFieldEdit, type CellEditPlan, type ScheduleCellEdit } from "./edit";
export { applyRowPatch, scheduleChangeFromChangeset } from "./patch";
export { formScheduleToV2, scheduleV1ToV2, V1_SCHEDULE_PROFILE_ID } from "./v1";
export { SCHEDULE_FOOTER_NOTES_MAX_ITEMS, SCHEDULE_FOOTER_NOTE_MAX_LENGTH, applyScheduleSteps, editableScheduleOf, scheduleStepsBetween, type ScheduleStep, type ScheduleStepsResult, type StoredSchedule } from "./steps";
export { mapConstructionActivities, type ActivityModelCoverage, type ActivityQuantityRef, type ActivityStageWitness, type ActivityStageLink, type ActivityStageMap } from "../../construction/activity-map";
export { nativeStageDateRebaseInput, reviewNativeStageDateRebase, type NativeStageDateRebaseReview } from "../../construction/date-rebase";
export { pinApprovedSchedule, previewScheduleRebase, type ScheduleBaselinePin, type ScheduleCalendarWindow, type ScheduleRebaseBand, type ScheduleRebaseChange, type ScheduleRebaseLane, type ScheduleRebasePreview } from "../baseline-rebase";
export { ganttCellAddress, ganttCellPosition, ganttRangeBounds, readStyledGanttCells, readStyledGanttLayout, reviewStyledGantt, styledGanttSelection, type GanttBand, type GanttCellFill, type GanttCellReview, type GanttCellValue, type StyledGanttEvidence, type StyledGanttLayout, type StyledGanttReview } from "../styled-gantt";
