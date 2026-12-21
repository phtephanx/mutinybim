import { z } from "zod";
import { finish, guard, refuse, type AuthoredWrite, type ExecuteResult } from "../command-core";
import { elementName, isClassifiedElement, isCoreElement } from "../elements/feature";
import { TrackedReader } from "../model";
import { organizationOf } from "../organization/model";
import { GLOBAL_PARTITION } from "../partition";
import { elementKindTable, kindNatureOf } from "../registry/element-kind-point";
import { currentSchemaVersion } from "../schema-version/registry";
import { draftElements } from "../store";
import { asElementId, type BimElement, type ElementId, type ModelState } from "../types";
import { constructionStagesWritable, OLDER_PEER } from "../qto/feature";
import { constructionStageIdOf } from "../qto/group";
import type { ConstructionStageBody, ConstructionStageElement } from "../qto/types";
import { constructionStages, isConstructionStage, stageMembersOf } from "./members";
import { nativeStageDateRebaseInput, nativeStageDateReviewDigest, reviewNativeStageDateRebase } from "./date-rebase";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Construction stages (KERNEL-FOUNDATION §3.9): add, edit, reorder and delete
 * stages, and set the stage an element is built in. A stage says when and
 * where something is built; it never changes a design value. Every edit is
 * one undo step. Refused while the model server doesn't store stages yet.
 */

const id = z.string().trim().min(1).max(ELEMENT_ID_MAX_LENGTH);
const name = z.string().trim().min(1).max(80);
const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T[0-9:.+\-Z]{0,30})?$/, "a date as YYYY-MM-DD");
const stageKind = z.enum(["task", "milestone"]);
const stageDependency = z
  .object({
    predecessorId: id,
    type: z.enum(["FS", "SS", "FF", "SF"]),
    lagDays: z.number().int().min(-3650).max(3650).optional(),
  })
  .strict();
const stageSegment = z
  .object({
    start: isoDate,
    finish: isoDate,
    label: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
const MAX_IDS = 500;
const MAX_STAGES = 200;

export const constructionCommandSchemas = [
  z
    .object({
      type: z.literal("add_construction_stage"),
      /** Chosen by the sender so a retried request makes the same stage, not a second one. */
      stageId: id,
      name,
      /** `"task"` (default) or `"milestone"` (zero-duration diamond). */
      kind: stageKind.optional(),
      /** Absent: after the last stage. */
      order: z.number().int().min(0).max(100_000).optional(),
      /** Optional parent Design Phase (`phase` element id) that this stage sequences. */
      phaseId: id.optional(),
      zoneIds: z.array(id).max(MAX_IDS).optional(),
      classIds: z.array(id).max(MAX_IDS).optional(),
      plannedStart: isoDate.optional(),
      plannedFinish: isoDate.optional(),
      baselineStart: isoDate.optional(),
      baselineFinish: isoDate.optional(),
      percentComplete: z.number().min(0).max(100).optional(),
      dependencies: z.array(stageDependency).max(40).optional(),
      segments: z.array(stageSegment).max(24).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("edit_construction_stage"),
      stageId: id,
      name: name.optional(),
      kind: stageKind.optional(),
      /** `null` unlinks it from a design phase. */
      phaseId: id.nullable().optional(),
      zoneIds: z.array(id).max(MAX_IDS).optional(),
      classIds: z.array(id).max(MAX_IDS).optional(),
      /** `null` clears it. */
      plannedStart: isoDate.nullable().optional(),
      plannedFinish: isoDate.nullable().optional(),
      baselineStart: isoDate.nullable().optional(),
      baselineFinish: isoDate.nullable().optional(),
      percentComplete: z.number().min(0).max(100).nullable().optional(),
      dependencies: z.array(stageDependency).max(40).nullable().optional(),
      segments: z.array(stageSegment).max(24).nullable().optional(),
    })
    .strict(),
  /** Recheck a reviewed native stage-date mapping as one atomic edit. */
  z.strictObject({
    type: z.literal("apply_construction_stage_date_rebase"),
    input: nativeStageDateRebaseInput,
    reviewedDigest: nativeStageDateReviewDigest,
  }),
  /** Every stage of the model, in the new order. */
  z.object({ type: z.literal("reorder_construction_stages"), stageIds: z.array(id).min(1).max(MAX_STAGES) }).strict(),
  /** Elements in it are left with no stage, in the same undo step. */
  z.object({ type: z.literal("delete_construction_stage"), stageId: id }).strict(),
  /** `null` takes the elements out of any stage. */
  z.object({ type: z.literal("set_construction_stage"), elementIds: z.array(id).min(1).max(MAX_IDS), stageId: id.nullable() }).strict(),
] as const;

export const constructionCommandSchema = z.discriminatedUnion("type", [...constructionCommandSchemas]);
export type ConstructionCommand = z.infer<typeof constructionCommandSchema>;

const TYPES: ReadonlySet<string> = new Set(constructionCommandSchemas.map((s) => s.shape.type.value));

export function isConstructionCommand(command: { readonly type: string }): command is ConstructionCommand {
  return TYPES.has(command.type);
}

interface Edit {
  readonly reader: TrackedReader;
  readonly working: Record<string, BimElement>;
  readonly touched: ElementId[];
  readonly authored: AuthoredWrite[];
  readonly removed: ElementId[];
  readonly summary: string[];
}

function begin(model: ModelState): Edit {
  return { reader: new TrackedReader(model), working: draftElements(model.elements), touched: [], authored: [], removed: [], summary: [] };
}

function done(e: Edit): ExecuteResult {
  return finish(e.reader, e.working, e.touched, e.authored, () => [], { removedIds: e.removed, summary: e.summary });
}

function stageOf(e: Edit, raw: string): ConstructionStageElement {
  const key = asElementId(raw);
  const el = e.working[key] ?? e.reader.find(key);
  if (!el) refuse("element_not_found", `There is no construction stage ${raw}. Open Manage › Construction stages to see the model's stages`, [key]);
  if (!isConstructionStage(el)) refuse("wrong_kind", `${raw} is a ${el.kind.replace(/_/g, " ")}, not a construction stage`, [key]);
  return el;
}

function fingerprint(s: ConstructionStageBody): string {
  return JSON.stringify([
    s.name,
    s.order,
    s.kind ?? "task",
    s.phaseId ?? "",
    s.zoneIds ?? [],
    s.classIds ?? [],
    s.plannedStart ?? "",
    s.plannedFinish ?? "",
    s.baselineStart ?? "",
    s.baselineFinish ?? "",
    s.percentComplete ?? null,
    s.dependencies ?? [],
    s.segments ?? [],
  ]);
}

function putStage(e: Edit, el: ConstructionStageElement): void {
  e.working[el.id] = el;
  e.touched.push(el.id);
  e.authored.push({ elementId: el.id, field: "stage", value: fingerprint(el.stage) });
}

function checkDates(start: string | undefined, finish: string | undefined, stageName: string): void {
  if (start && finish && finish.slice(0, 10) < start.slice(0, 10)) refuse("invalid_value", `${stageName} would finish (${finish.slice(0, 10)}) before it starts (${start.slice(0, 10)}). Change one of the dates`);
}

function checkSegments(segments: ConstructionStageBody["segments"], stageName: string): void {
  for (const seg of segments ?? []) {
    if (seg.finish.slice(0, 10) < seg.start.slice(0, 10)) {
      refuse("invalid_value", `${stageName} has a split segment ending (${seg.finish.slice(0, 10)}) before it starts (${seg.start.slice(0, 10)}).`);
    }
  }
}

function checkDependencies(selfId: string, deps: ConstructionStageBody["dependencies"], stageName: string): void {
  for (const dep of deps ?? []) {
    if (dep.predecessorId === selfId) {
      refuse("invalid_value", `${stageName} cannot depend on itself.`);
    }
  }
}

function nameTaken(e: Edit, stageName: string, self: string): void {
  const want = stageName.trim().toLowerCase();
  for (const s of constructionStages(e.reader.model.elements)) {
    const now = e.working[s.id];
    if (s.id !== self && isConstructionStage(now) && now.stage.name.trim().toLowerCase() === want) refuse("already_exists", `There is already a stage called ${now.stage.name}. Give this one another name`, [s.id]);
  }
}

function body(fields: {
  name: string;
  order: number;
  kind?: "task" | "milestone";
  phaseId?: string;
  zoneIds?: readonly string[];
  classIds?: readonly string[];
  plannedStart?: string;
  plannedFinish?: string;
  baselineStart?: string;
  baselineFinish?: string;
  percentComplete?: number;
  dependencies?: ConstructionStageBody["dependencies"];
  segments?: ConstructionStageBody["segments"];
}): ConstructionStageBody {
  const normalizedFinish = fields.kind === "milestone" && fields.plannedStart ? fields.plannedStart : fields.plannedFinish;
  const normalizedBaseFinish = fields.kind === "milestone" && fields.baselineStart ? fields.baselineStart : fields.baselineFinish;
  return {
    name: fields.name,
    order: fields.order,
    ...(fields.kind && fields.kind !== "task" ? { kind: fields.kind } : {}),
    ...(fields.phaseId ? { phaseId: fields.phaseId } : {}),
    ...(fields.zoneIds && fields.zoneIds.length > 0 ? { zoneIds: [...new Set(fields.zoneIds)] } : {}),
    ...(fields.classIds && fields.classIds.length > 0 ? { classIds: [...new Set(fields.classIds)] } : {}),
    ...(fields.plannedStart ? { plannedStart: fields.plannedStart } : {}),
    ...(normalizedFinish ? { plannedFinish: normalizedFinish } : {}),
    ...(fields.baselineStart ? { baselineStart: fields.baselineStart } : {}),
    ...(normalizedBaseFinish ? { baselineFinish: normalizedBaseFinish } : {}),
    ...(fields.percentComplete !== undefined ? { percentComplete: Math.round(fields.percentComplete * 10) / 10 } : {}),
    ...(fields.dependencies && fields.dependencies.length > 0 ? { dependencies: fields.dependencies.map((d) => ({ predecessorId: d.predecessorId, type: d.type, ...(d.lagDays ? { lagDays: d.lagDays } : {}) })) } : {}),
    ...(fields.segments && fields.segments.length > 0 ? { segments: fields.segments.map((seg) => ({ start: seg.start, finish: seg.finish, ...(seg.label ? { label: seg.label } : {}) })) } : {}),
  };
}

function checkPhase(model: ModelState, phaseId: string | undefined): void {
  if (!phaseId) return;
  if (!organizationOf(model).phaseIndex.has(phaseId)) {
    refuse("element_not_found", `There is no design phase ${phaseId}. Pick a phase from the model`, [asElementId(phaseId)]);
  }
}

function checkZones(e: Edit, zoneIds: readonly string[] | undefined): void {
  for (const z of zoneIds ?? []) {
    const el = e.reader.find(asElementId(z));
    if (el?.kind !== "zone") refuse("element_not_found", `There is no zone ${z} to use as a work area. Pick the zone again`, [asElementId(z)]);
  }
}

/** Kinds that carry a stage: built core/classified kinds, ceilings, fittings, and any registered physical add-on kind. */
function takesStage(el: BimElement): boolean {
  if (isCoreElement(el) || isClassifiedElement(el) || el.kind === "ceiling" || el.kind === "run_fitting") return true;
  const row = elementKindTable().row(el.kind);
  return row !== undefined && kindNatureOf(row) === "physical";
}

/** A record that may carry a stage (every kind `takesStage` accepts). */
type Staged = BimElement & { readonly constructionStageId?: string };

/** The same record with only `constructionStageId` changed. */
function withStage(el: Staged, stageId: string | null): Staged {
  if (stageId !== null) return { ...el, constructionStageId: stageId };
  const next = { ...el };
  delete next.constructionStageId;
  return next;
}

function labelOf(el: BimElement): string {
  if (isCoreElement(el) || isClassifiedElement(el)) return elementName(el);
  return `${el.kind.replace(/_/g, " ")} ${el.id}`;
}

export function executeConstructionCommand(model: ModelState, command: ConstructionCommand): ExecuteResult {
  return guard(() => {
    if (!constructionStagesWritable()) refuse("invalid_value", `Construction stages ${OLDER_PEER}`);
    const e = begin(model);
    switch (command.type) {
      case "add_construction_stage": {
        const key = asElementId(command.stageId);
        if (e.reader.find(key)) refuse("already_exists", `${command.stageId} already exists; choose a new id for the stage`, [key]);
        nameTaken(e, command.name, command.stageId);
        checkDates(command.plannedStart, command.plannedFinish, command.name);
        checkDates(command.baselineStart, command.baselineFinish, `${command.name} baseline`);
        checkSegments(command.segments, command.name);
        checkDependencies(command.stageId, command.dependencies, command.name);
        checkPhase(model, command.phaseId);
        checkZones(e, command.zoneIds);
        const existing = constructionStages(model.elements);
        const order = command.order ?? (existing.length === 0 ? 0 : Math.max(...existing.map((s) => s.stage.order)) + 1);
        putStage(e, {
          id: key,
          kind: "construction_stage",
          version: 0,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          schemaVersion: currentSchemaVersion("construction_stage"),
          stage: body({
            name: command.name,
            order,
            kind: command.kind,
            phaseId: command.phaseId,
            zoneIds: command.zoneIds,
            classIds: command.classIds,
            plannedStart: command.plannedStart,
            plannedFinish: command.plannedFinish,
            baselineStart: command.baselineStart,
            baselineFinish: command.baselineFinish,
            percentComplete: command.percentComplete,
            dependencies: command.dependencies,
            segments: command.segments,
          }),
        });
        e.summary.push(`Added stage ${command.name}`);
        return done(e);
      }
      case "edit_construction_stage": {
        const prior = stageOf(e, command.stageId);
        const nextName = command.name ?? prior.stage.name;
        if (command.name !== undefined) nameTaken(e, command.name, prior.id);
        const kind = command.kind ?? prior.stage.kind;
        const start = command.plannedStart === null ? undefined : (command.plannedStart ?? prior.stage.plannedStart);
        const end = command.plannedFinish === null ? undefined : (command.plannedFinish ?? prior.stage.plannedFinish);
        const baseStart = command.baselineStart === null ? undefined : (command.baselineStart ?? prior.stage.baselineStart);
        const baseEnd = command.baselineFinish === null ? undefined : (command.baselineFinish ?? prior.stage.baselineFinish);
        const percentComplete = command.percentComplete === null ? undefined : (command.percentComplete ?? prior.stage.percentComplete);
        const dependencies = command.dependencies === null ? undefined : (command.dependencies ?? prior.stage.dependencies);
        const segments = command.segments === null ? undefined : (command.segments ?? prior.stage.segments);
        const phaseId = command.phaseId === null ? undefined : (command.phaseId ?? prior.stage.phaseId);
        checkDates(start, end, nextName);
        checkDates(baseStart, baseEnd, `${nextName} baseline`);
        checkSegments(segments, nextName);
        checkDependencies(prior.id, dependencies, nextName);
        checkPhase(model, phaseId);
        checkZones(e, command.zoneIds);
        const stage = body({
          name: nextName,
          order: prior.stage.order,
          kind,
          phaseId,
          zoneIds: command.zoneIds ?? prior.stage.zoneIds,
          classIds: command.classIds ?? prior.stage.classIds,
          plannedStart: start,
          plannedFinish: end,
          baselineStart: baseStart,
          baselineFinish: baseEnd,
          percentComplete,
          dependencies,
          segments,
        });
        if (fingerprint(stage) === fingerprint(prior.stage)) return done(e);
        putStage(e, { ...prior, stage });
        e.summary.push(prior.stage.name === nextName ? `Changed stage ${nextName}` : `Renamed stage ${prior.stage.name} to ${nextName}`);
        return done(e);
      }
      case "apply_construction_stage_date_rebase": {
        let reviewed: ReturnType<typeof reviewNativeStageDateRebase>;
        try { reviewed = reviewNativeStageDateRebase(model, command.input); }
        catch (error) { return refuse("invalid_value", error instanceof Error ? error.message : String(error)); }
        if (reviewed.status === "blocked") {
          refuse("invalid_value", `No stage dates changed. Review the blocked date mapping (${reviewed.blockers[0]?.kind ?? "unresolved"}).`,
            reviewed.blockers.flatMap((blocker) => blocker.stageId ? [asElementId(blocker.stageId)] : []));
        }
        if (reviewed.digest !== command.reviewedDigest) {
          refuse("invalid_value", "The reviewed stage dates or their schedule evidence changed. Review the current stage date mapping again.");
        }
        for (const row of reviewed.stages) {
          if (row.before.plannedStart === row.after.plannedStart && row.before.plannedFinish === row.after.plannedFinish) continue;
          const prior = stageOf(e, row.stageId);
          putStage(e, { ...prior, stage: { ...prior.stage, ...row.after } });
          e.summary.push(`Rebased planned dates for ${prior.stage.name}`);
        }
        return done(e);
      }
      case "reorder_construction_stages": {
        const all = constructionStages(model.elements);
        const sent = [...new Set(command.stageIds)];
        if (sent.length !== command.stageIds.length) refuse("invalid_value", "A stage is listed twice in the new order. List each stage once");
        const missing = all.filter((s) => !sent.includes(s.id));
        if (missing.length > 0) refuse("invalid_value", `The new order leaves out ${missing.map((s) => s.stage.name).join(", ")}. List every stage`, missing.map((s) => s.id));
        sent.forEach((sid, order) => {
          const s = stageOf(e, sid);
          if (s.stage.order !== order) putStage(e, { ...s, stage: { ...s.stage, order } });
        });
        if (e.touched.length > 0) e.summary.push(`Reordered ${all.length} construction stages`);
        return done(e);
      }
      case "delete_construction_stage": {
        const s = stageOf(e, command.stageId);
        const members = [...(stageMembersOf(model.elements).byStage.get(s.id) ?? [])];
        for (const mid of members) {
          const el = e.reader.find(asElementId(mid));
          if (!el || constructionStageIdOf(el) !== s.id) continue;
          e.working[el.id] = withStage(el, null);
          e.touched.push(el.id);
          e.authored.push({ elementId: el.id, field: "constructionStageId", value: "" });
        }
        delete e.working[s.id];
        e.removed.push(s.id);
        e.summary.push(members.length > 0 ? `Deleted stage ${s.stage.name}; ${members.length} element${members.length === 1 ? " is" : "s are"} now in no stage` : `Deleted stage ${s.stage.name}`);
        return done(e);
      }
      case "set_construction_stage": {
        const stage = command.stageId === null ? null : stageOf(e, command.stageId);
        let changed = 0;
        for (const raw of new Set(command.elementIds)) {
          const key = asElementId(raw);
          const el = e.reader.find(key);
          if (!el) refuse("element_not_found", `There is no element ${raw}. Pick it again`, [key]);
          if (!takesStage(el)) refuse("wrong_kind", `${labelOf(el)} isn't built, so it has no construction stage`, [key]);
          const want = stage?.id ?? null;
          if (constructionStageIdOf(el) === want) continue;
          e.working[key] = withStage(el, want);
          e.touched.push(key);
          e.authored.push({ elementId: key, field: "constructionStageId", value: want ?? "" });
          changed++;
        }
        if (changed > 0) e.summary.push(stage ? `${changed} element${changed === 1 ? "" : "s"} now in ${stage.stage.name}` : `${changed} element${changed === 1 ? "" : "s"} taken out of their stage`);
        return done(e);
      }
    }
  });
}
