import { z } from "zod";
import { catalogElementId } from "@permitzip/bim-kernel";
import type { BimElement, ElementId, ModelState } from "@permitzip/bim-kernel";
import { modelLevels } from "@permitzip/bim-kernel";

/** The Structural add-on's one project-wide gravity-criteria record. */
export const STRUCTURAL_LOAD_CRITERIA_TYPE = "structural_load_criteria";
export const STRUCTURAL_LOAD_CRITERIA_NAME = "Project";

/** A nonnegative area load written in psf. Missing the whole object means unset; `{ value: 0 }` is an explicit zero. */
export const structuralAreaLoadSchema = z.strictObject({
  value: z.number().finite().nonnegative(),
  unit: z.literal("psf"),
  source: z.string().trim().min(1).max(500).optional(),
});
export type StructuralAreaLoad = z.infer<typeof structuralAreaLoadSchema>;

/** Values are kept even when the classification is changed, so switching a level between floor and roof never silently deletes criteria. */
export const structuralLevelLoadCriteriaSchema = z.strictObject({
  classification: z.enum(["floor", "roof"]),
  superimposedDeadLoad: structuralAreaLoadSchema.optional(),
  floorLiveLoad: structuralAreaLoadSchema.optional(),
  roofLiveLoad: structuralAreaLoadSchema.optional(),
  snowLoad: structuralAreaLoadSchema.optional(),
  equipmentAllowance: structuralAreaLoadSchema.optional(),
});
export type StructuralLevelLoadCriteria = z.infer<typeof structuralLevelLoadCriteriaSchema>;

/** Level keys are stable model element IDs, never names or elevations. */
export const structuralLoadCriteriaEntrySchema = z.strictObject({
  type: z.literal(STRUCTURAL_LOAD_CRITERIA_TYPE),
  name: z.literal(STRUCTURAL_LOAD_CRITERIA_NAME),
  levels: z.record(z.string().trim().min(1).max(128), structuralLevelLoadCriteriaSchema).default({}),
});
export type StructuralLoadCriteriaEntry = z.infer<typeof structuralLoadCriteriaEntrySchema>;

export const DEFAULT_STRUCTURAL_LOAD_CRITERIA: StructuralLoadCriteriaEntry = {
  type: STRUCTURAL_LOAD_CRITERIA_TYPE,
  name: STRUCTURAL_LOAD_CRITERIA_NAME,
  levels: {},
};

export type StructuralLevelClassification = StructuralLevelLoadCriteria["classification"];

/** Model evidence can suggest a classification but never selects or saves it. Conflicting evidence remains unresolved. */
export interface StructuralLevelClassificationEvidence {
  readonly suggestion: StructuralLevelClassification | null;
  readonly status: "suggested" | "unresolved" | "conflicting";
  readonly floorDeckIds: readonly string[];
  readonly roofDeckIds: readonly string[];
  readonly roofIds: readonly string[];
  readonly buildingStory: boolean | null;
}

/**
 * Evidence from explicit modeled deck/roof semantics for each model level.
 * Names are deliberately ignored. `buildingStory` can support a floor
 * suggestion, but never overrides roof or deck evidence by itself.
 */
export function structuralLoadClassificationEvidence(model: Pick<ModelState, "elements">): ReadonlyMap<string, StructuralLevelClassificationEvidence> {
  const levels = modelLevels(model);
  const levelIds = new Set<string>(levels.map((level) => level.id));
  const floorDecks = new Map<string, string[]>();
  const roofDecks = new Map<string, string[]>();
  const roofs = new Map<string, string[]>();

  const add = (target: Map<string, string[]>, levelId: string, elementId: string) => {
    const list = target.get(levelId);
    if (list) list.push(elementId);
    else target.set(levelId, [elementId]);
  };

  for (const element of Object.values(model.elements)) {
    const extended = element as unknown as { readonly id: ElementId; readonly kind: string; readonly classId?: unknown; readonly placement?: unknown; readonly levelId?: unknown };
    const classId = typeof extended.classId === "string" ? extended.classId : undefined;
    const placement = typeof extended.placement === "object" && extended.placement !== null
      ? extended.placement as { readonly levelId?: unknown }
      : undefined;
    const rawLevel = extended.kind === "architecture.roof" && typeof extended.levelId === "string"
      ? extended.levelId
      : placement?.levelId;
    if (typeof rawLevel !== "string") continue;
    // Evidence is associated only by a stable model level ID, never by a matching display name.
    if (!levelIds.has(rawLevel)) continue;
    if (classId === "struct.floor_deck") add(floorDecks, rawLevel, element.id);
    if (classId === "struct.roof_deck") add(roofDecks, rawLevel, element.id);
    if (extended.kind === "architecture.roof") add(roofs, rawLevel, element.id);
  }

  const result = new Map<string, StructuralLevelClassificationEvidence>();
  for (const level of levels) {
    const floorDeckIds = floorDecks.get(level.id) ?? [];
    const roofDeckIds = roofDecks.get(level.id) ?? [];
    const roofIds = roofs.get(level.id) ?? [];
    const hasRoof = roofDeckIds.length > 0 || roofIds.length > 0;
    const hasFloor = floorDeckIds.length > 0 || level.buildingStory === true;
    const conflicting = hasRoof && hasFloor;
    const suggestion = conflicting ? null : hasRoof ? "roof" : hasFloor ? "floor" : null;
    result.set(level.id, {
      suggestion,
      status: conflicting ? "conflicting" : suggestion ? "suggested" : "unresolved",
      floorDeckIds,
      roofDeckIds,
      roofIds,
      buildingStory: level.buildingStory ?? null,
    });
  }
  return result;
}

export type StructuralLoadCriteriaRecordState =
  | { readonly status: "missing" }
  | { readonly status: "valid"; readonly entry: StructuralLoadCriteriaEntry }
  | { readonly status: "invalid"; readonly message: string };

/** Read the exact project record without turning an invalid stored record into empty defaults. */
export function structuralLoadCriteriaRecordState(elements: Readonly<Record<string, BimElement>>): StructuralLoadCriteriaRecordState {
  const id = catalogElementId(STRUCTURAL_LOAD_CRITERIA_TYPE, STRUCTURAL_LOAD_CRITERIA_NAME);
  const element = elements[id];
  if (!element) return { status: "missing" };
  if (element.kind !== "service_catalog" || element.entry.type !== STRUCTURAL_LOAD_CRITERIA_TYPE) {
    return { status: "invalid", message: `The Structural Load Criteria record ID ${id} is occupied by an incompatible model element.` };
  }
  const parsed = structuralLoadCriteriaEntrySchema.safeParse(element.entry);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "record"}: ${issue.message}`).join("; ");
    return { status: "invalid", message: `The saved Structural Load Criteria record is invalid: ${details}.` };
  }
  return { status: "valid", entry: parsed.data };
}

/** A single read shape shared by the editor and scripts. Null is unset; a set value of 0 is explicit zero. */
export type StructuralLoadValueRead =
  | { readonly status: "unset"; readonly value: null; readonly unit: "psf"; readonly source: null }
  | { readonly status: "set"; readonly value: number; readonly unit: "psf"; readonly source: string | null };

export function structuralLoadValueRead(value: StructuralAreaLoad | undefined): StructuralLoadValueRead {
  return value === undefined
    ? { status: "unset", value: null, unit: "psf", source: null }
    : { status: "set", value: value.value, unit: "psf", source: value.source ?? null };
}
