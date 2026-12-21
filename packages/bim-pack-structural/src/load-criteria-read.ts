import { modelLevels, type ModelState } from "@permitzip/bim-kernel";
import type { PackReadDef, PackReadScope, PackRefusal } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { structuralLoadingStandardOfRecord, type StructuralLoadingStandardRead } from "./governing-loading-standard";
import {
  STRUCTURAL_LOAD_CRITERIA_NAME,
  STRUCTURAL_LOAD_CRITERIA_TYPE,
  structuralLoadClassificationEvidence,
  structuralLoadCriteriaEntrySchema,
  structuralLoadCriteriaRecordState,
  structuralLoadValueRead,
  type StructuralLevelLoadCriteria,
} from "./load-criteria";

const inputSchema = z.strictObject({ levelId: z.string().trim().min(1).max(128).optional() });
const refuse = (refused: string): PackRefusal => ({ refused });

export type StructuralLoadCriterionKey = "superimposedDeadLoad" | "floorLiveLoad" | "roofLiveLoad" | "snowLoad" | "equipmentAllowance";

export interface StructuralLoadCriteriaReadResult {
  readonly recordStatus: "saved" | "not_saved";
  /** Saving criteria does not assign loads or trigger analysis. */
  readonly appliedToAnalysis: false;
  readonly message: string;
  readonly governingLoadingStandard: StructuralLoadingStandardRead;
  readonly levels: readonly StructuralLoadCriteriaLevelRead[];
  readonly orphaned: readonly {
    readonly levelId: string;
    readonly classification: "floor" | "roof";
    readonly values: StructuralLoadCriteriaLevelRead["values"];
  }[];
}

export interface StructuralLoadCriteriaLevelRead {
  readonly levelId: string;
  readonly name: string;
  readonly elevationMm: number;
  readonly classification: "floor" | "roof" | null;
  readonly classificationEvidence: {
    readonly suggestion: "floor" | "roof" | null;
    readonly status: "suggested" | "unresolved" | "conflicting";
    readonly floorDeckIds: readonly string[];
    readonly roofDeckIds: readonly string[];
    readonly roofIds: readonly string[];
    readonly buildingStory: boolean | null;
  };
  readonly values: {
    readonly superimposedDeadLoad: StructuralLoadCriterionValueRead;
    readonly floorLiveLoad: StructuralLoadCriterionValueRead;
    readonly roofLiveLoad: StructuralLoadCriterionValueRead;
    readonly snowLoad: StructuralLoadCriterionValueRead;
    readonly equipmentAllowance: StructuralLoadCriterionValueRead;
  };
}

export interface StructuralLoadCriterionValueRead {
  readonly status: "unset" | "set";
  readonly value: number | null;
  readonly unit: "psf";
  readonly source: string | null;
}

function loadValues(criteria: StructuralLevelLoadCriteria | undefined) {
  return {
    superimposedDeadLoad: structuralLoadValueRead(criteria?.superimposedDeadLoad),
    floorLiveLoad: structuralLoadValueRead(criteria?.floorLiveLoad),
    roofLiveLoad: structuralLoadValueRead(criteria?.roofLiveLoad),
    snowLoad: structuralLoadValueRead(criteria?.snowLoad),
    equipmentAllowance: structuralLoadValueRead(criteria?.equipmentAllowance),
  };
}

/** Read-only Structural add-on read shared by scripts and MCP's existing script runner. */
export const STRUCTURAL_LOAD_CRITERIA_READ: PackReadDef = {
  id: "structural.load_criteria",
  label: "Structural: project-level gravity load criteria by model level, including explicit floor/roof classification, source, unset values, and whether the criteria are applied",
  run(model: ModelState, rawInput: unknown, scope?: PackReadScope) {
    const parsed = inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ");
      return refuse(`structural.load_criteria input is invalid: ${details}.`);
    }
    if (!scope?.holdsAll("level")) return refuse('This script does not read every model level. Declare `reads: { levels: true }` so Structural Load Criteria can resolve stable level IDs and identify deleted-level records.');
    if (!scope.holdsAll("service_catalog")) return refuse('This script does not read the complete project catalog. Declare `reads: { kinds: ["service_catalog"] }` so the read can distinguish an unsaved record from criteria outside its read scope.');
    if (!scope.holdsAll("determination")) return refuse('This script does not read the project Code of Record. Declare `reads: { kinds: ["determination"] }` so Structural can report the configured ASCE 7 edition without supplying a default.');

    const state = structuralLoadCriteriaRecordState(model.elements);
    if (state.status === "invalid") return refuse(state.message);
    const entry = state.status === "valid" ? state.entry : { type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: STRUCTURAL_LOAD_CRITERIA_NAME, levels: {} };
    // Validate legacy/corrupt entries again at this boundary; tolerant catalog storage must not expose malformed loads as valid values.
    const validated = structuralLoadCriteriaEntrySchema.safeParse(entry);
    if (!validated.success) return refuse(`The saved Structural Load Criteria record is invalid: ${validated.error.issues.map((issue) => `${issue.path.join(".") || "record"}: ${issue.message}`).join("; ")}.`);

    const levels = [...modelLevels(model)].sort((a, b) => a.elevationMm - b.elevationMm || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const requested = parsed.data.levelId;
    if (requested && !levels.some((level) => String(level.id) === requested)) return refuse(`There is no model level with id "${requested}".`);
    // Missing deck or roof records can turn conflicting evidence into a false floor suggestion.
    const evidence = scope.holdsAll("slab") && scope.holdsAll("architecture.roof") ? structuralLoadClassificationEvidence(model) : null;
    const selected = requested ? levels.filter((level) => level.id === requested) : levels;
    const currentIds = new Set(levels.map((level) => String(level.id)));
    const orphaned = requested ? [] : Object.entries(validated.data.levels)
      .filter(([levelId]) => !currentIds.has(levelId))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([levelId, criteria]) => ({ levelId, classification: criteria.classification, values: loadValues(criteria) }));

    return {
      recordStatus: state.status === "valid" ? "saved" : "not_saved",
      appliedToAnalysis: false as const,
      message: "Saving criteria does not assign loads or trigger analysis. A script can explicitly use one selected criterion in a supported calculation after the member, load width, support condition, and any stiffness inputs are established.",
      governingLoadingStandard: structuralLoadingStandardOfRecord(model),
      levels: selected.map((level) => {
        const criteria = validated.data.levels[level.id];
        const modelEvidence = evidence?.get(level.id);
        return {
          levelId: level.id,
          name: level.name,
          elevationMm: level.elevationMm,
          classification: criteria?.classification ?? null,
          classificationEvidence: modelEvidence ?? { suggestion: null, status: "unresolved" as const, floorDeckIds: [], roofDeckIds: [], roofIds: [], buildingStory: null },
          values: loadValues(criteria),
        };
      }),
      orphaned,
    };
  },
};
