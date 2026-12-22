import { equipmentOperatingMass, equipmentWeight } from "@permitzip/bim-pack-structural";
export type { EquipmentWeightInput, EquipmentWeightResult } from "@permitzip/bim-pack-structural";
import type { ScriptContext } from "./context";
import { padFooting } from "./kit-pad-footing";
import { measureIn, qty, to, type Measure, type UnitCode } from "@permitzip/bim-units";
import type { StructuralLoadCriteriaReadResult as StructuralPackLoadCriteriaReadResult, StructuralLoadCriterionKey } from "@permitzip/bim-pack-structural";

export type { StructuralLoadCriterionKey };

export interface StructuralLoadCriteriaInput {
  /** Filter to one exact, stable model level id. */
  readonly levelId?: string;
}

export interface StructuralSimpleBeamFromCriteriaInput {
  /** Existing model beam id; its project level and straight horizontal span are read from the model. */
  readonly beamId: string;
  /** One stored category per run. Equipment allowance is rejected because it is not an actual equipment load. */
  readonly criterion: StructuralLoadCriterionKey;
  /** Explicit engineer/agent supplied tributary width. Never inferred from nearby geometry. */
  readonly tributaryWidth: Measure;
  /** The existing calculation is simply supported. This must be an explicit caller assertion. */
  readonly supportCondition: "simply_supported";
  /** Optional pair. With both absent, reactions and moment are calculated; deflection is omitted. */
  readonly elasticModulus?: Measure;
  readonly momentOfInertia?: Measure;
}

export interface StructuralSimpleBeamFromCriteriaResult {
  readonly calc: "struct.simple_beam";
  readonly beamId: string;
  readonly levelId: string;
  readonly levelName: string;
  readonly criterion: Exclude<StructuralLoadCriterionKey, "equipmentAllowance">;
  readonly criterionSource: string | null;
  readonly areaLoadPsf: number;
  readonly tributaryWidthFt: number;
  readonly lineLoadPlf: number;
  readonly spanFt: number;
  readonly governingLoadingStandard: StructuralPackLoadCriteriaReadResult["governingLoadingStandard"];
  readonly assumptions: {
    readonly supportCondition: "simply_supported";
    readonly loadCombinationApplied: false;
    readonly structuralSelfWeightIncluded: false;
    readonly otherCriteriaCombined: false;
    readonly modelMutated: false;
    readonly deflection: "calculated" | "not_calculated_missing_EI";
  };
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface StructuralLoadCriterionValue {
  readonly status: "unset" | "set";
  readonly value: number | null;
  readonly unit: "psf";
  readonly source: string | null;
}

export interface StructuralLoadCriteriaLevel {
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
    readonly superimposedDeadLoad: StructuralLoadCriterionValue;
    readonly floorLiveLoad: StructuralLoadCriterionValue;
    readonly roofLiveLoad: StructuralLoadCriterionValue;
    readonly snowLoad: StructuralLoadCriterionValue;
    readonly equipmentAllowance: StructuralLoadCriterionValue;
  };
}

export interface StructuralLoadCriteriaReadResult {
  readonly recordStatus: "saved" | "not_saved";
  readonly appliedToAnalysis: false;
  readonly message: string;
  readonly governingLoadingStandard: StructuralPackLoadCriteriaReadResult["governingLoadingStandard"];
  readonly levels: readonly StructuralLoadCriteriaLevel[];
  readonly orphaned: readonly {
    readonly levelId: string;
    readonly classification: "floor" | "roof";
    readonly values: StructuralLoadCriteriaLevel["values"];
  }[];
}

/** Read the same saved, level-keyed criteria shown in Structural › Load Criteria. */
function loadCriteria(ctx: ScriptContext, input: StructuralLoadCriteriaInput = {}): StructuralLoadCriteriaReadResult {
  return ctx.read<StructuralLoadCriteriaReadResult>("structural.load_criteria", input);
}

function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} must be finite and greater than zero.`);
  return value;
}

function quantityIn(value: Measure, unit: UnitCode): number {
  // Script calls can arrive without TypeScript checks. An untagged number has no verifiable kind or unit.
  if (!value || typeof value !== "object" || typeof value.value !== "number" || typeof value.kind !== "string") {
    throw new Error(`Use a typed measure for ${unit}, such as units.ft(10) for tributary width or units.of(...) for E and I.`);
  }
  return measureIn(value, unit);
}

/**
 * Explicitly invokes the existing statics calculation with one saved area-load
 * criterion. This is not load assignment, a combination, or an automatic
 * recalculation. The model beam supplies only its verified level and straight
 * horizontal plan span; tributary width, support condition and any E/I values
 * remain explicit caller inputs.
 */
function simpleBeamFromCriteria(ctx: ScriptContext, input: StructuralSimpleBeamFromCriteriaInput): StructuralSimpleBeamFromCriteriaResult {
  if (input.criterion === "equipmentAllowance") {
    throw new Error("An equipment allowance is a project criterion, not actual equipment weight; this calculation needs a modeled point load or another explicit load input.");
  }
  if (input.supportCondition !== "simply_supported") {
    throw new Error("struct.simple_beam supports only an explicitly confirmed simply supported beam.");
  }

  const beam = ctx.model.find(input.beamId);
  if (!beam || beam.kind !== "beam") throw new Error(`Beam "${input.beamId}" is missing from the script's model read or is not a beam.`);
  const placement = beam.placement;
  if (!placement || placement.kind !== "line") throw new Error(`Beam "${input.beamId}" has no readable line geometry; a supported straight beam is required.`);
  const levelId = String(placement.levelId);
  const modelLevel = ctx.model.find(levelId);
  if (!modelLevel || modelLevel.kind !== "level") throw new Error(`Beam "${input.beamId}" refers to missing model level "${levelId}".`);
  if (beam.partition?.level && beam.partition.level !== modelLevel.name) throw new Error(`Beam "${input.beamId}" has inconsistent level identity between its partition and placement.`);
  if ((placement.startOffsetMm ?? 0) !== (placement.endOffsetMm ?? 0) || placement.topLevelId || placement.topSurface || placement.baseSurface) {
    throw new Error(`Beam "${input.beamId}" is sloped or surface-bound; this simple-beam workflow requires a horizontal member at constant elevation.`);
  }
  if (placement.rollDeg !== undefined && Math.abs(placement.rollDeg) > 1e-9) {
    throw new Error(`Beam "${input.beamId}" is rolled; this simple-beam workflow does not resolve its bending axis.`);
  }

  const criteria = ctx.read<StructuralLoadCriteriaReadResult>("structural.load_criteria", { levelId });
  const level = criteria.levels.find((candidate) => candidate.levelId === levelId);
  if (!level) throw new Error(`Structural Load Criteria could not resolve beam "${input.beamId}" at level "${levelId}".`);
  if (criteria.recordStatus !== "saved") throw new Error(`No saved Structural Load Criteria record exists for level "${level.name}" (${levelId}).`);
  if ((input.criterion === "floorLiveLoad" && level.classification !== "floor") ||
      ((input.criterion === "roofLiveLoad" || input.criterion === "snowLoad") && level.classification !== "roof")) {
    throw new Error(`${input.criterion} is not applicable to the saved ${level.classification ?? "unclassified"} level "${level.name}".`);
  }
  if (typeof input.criterion !== "string" || !Object.hasOwn(level.values, input.criterion)) throw new Error("Choose a single saved criterion: superimposedDeadLoad, floorLiveLoad, roofLiveLoad or snowLoad.");
  const stored = level.values[input.criterion];
  if (stored.status !== "set" || stored.value === null) throw new Error(`${input.criterion} is unset for level "${level.name}"; no load is inferred.`);
  if (!Number.isFinite(stored.value) || stored.value < 0) throw new Error(`${input.criterion} is not a finite nonnegative psf value.`);

  const spanMm = Math.hypot(placement.end.x - placement.start.x, placement.end.y - placement.start.y);
  const spanFt = positive(to(qty("length", spanMm, "mm"), "ft"), `Beam "${input.beamId}" span`);
  const tributaryWidthFt = positive(quantityIn(input.tributaryWidth, "ft"), "Explicit tributary width");
  const lineLoadPlf = stored.value * tributaryWidthFt;
  if (!Number.isFinite(lineLoadPlf) || lineLoadPlf < 0) throw new Error("The psf × ft conversion did not produce a finite nonnegative plf load.");

  const elasticModulusKsi = input.elasticModulus === undefined ? undefined : positive(quantityIn(input.elasticModulus, "ksi"), "Elastic modulus E");
  const momentInertiaIn4 = input.momentOfInertia === undefined ? undefined : positive(quantityIn(input.momentOfInertia, "in4"), "Moment of inertia I");
  if ((elasticModulusKsi === undefined) !== (momentInertiaIn4 === undefined)) {
    throw new Error("Deflection requires both E and I. Supply both explicitly, or omit both to calculate statics only.");
  }

  const calculation = ctx.calc({
    calc: "struct.simple_beam",
    inputs: {
      span_ft: spanFt,
      uniform_plf: lineLoadPlf,
      ...(elasticModulusKsi !== undefined && momentInertiaIn4 !== undefined
        ? { elastic_modulus_ksi: elasticModulusKsi, moment_inertia_in4: momentInertiaIn4 }
        : {}),
    },
  });

  return {
    calc: "struct.simple_beam",
    beamId: input.beamId,
    levelId,
    levelName: level.name,
    criterion: input.criterion,
    criterionSource: stored.source,
    areaLoadPsf: stored.value,
    tributaryWidthFt,
    lineLoadPlf,
    spanFt,
    governingLoadingStandard: criteria.governingLoadingStandard,
    assumptions: {
      supportCondition: "simply_supported",
      loadCombinationApplied: false,
      structuralSelfWeightIncluded: false,
      otherCriteriaCombined: false,
      modelMutated: false,
      deflection: elasticModulusKsi === undefined ? "not_calculated_missing_EI" : "calculated",
    },
    calculation,
  };
}

/** A partial read cannot establish whether a type formula overrides the instance. */
function equipmentMass(ctx: ScriptContext, partId: string): Measure | null {
  const part = ctx.model.find(partId);
  if (part?.kind !== "part") return null;
  const type = ctx.model.find(part.typeId);
  if (type?.kind !== "part_type") return null;
  const value = equipmentOperatingMass(part, type);
  return value === null ? null : { kind: "mass", value };
}

/** Structural script kit. Reads are subject to the script's declared model slice. */
export const structural = Object.freeze({ loadCriteria, simpleBeamFromCriteria, equipmentMass, equipmentWeight, ...padFooting });
