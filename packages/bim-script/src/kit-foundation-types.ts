import type { Command } from "@permitzip/bim-kernel";
import {
  FND_HEIGHT_KEY,
  FND_KEYS,
  FND_THICKNESS_KEY,
  FOUNDATION_FAMILIES,
  FOUNDATION_TYPE_CLASS,
  foundationMarkBase,
  nextFoundationMark,
  foundationCommands,
  planAssignFoundationType,
  planDuplicateFoundationType,
  planRenameFoundationType,
  proposeFoundationTypes,
  usedFoundationMarks,
  type FoundationFamily,
  type FoundationTypeProposal,
} from "@permitzip/bim-pack-structural";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, workingSlice } from "./working";

/**
 * building.foundationType and friends: a construction type for footings, pedestals and piers. The same commands the
 * editor submits (`create_element_type`, `set_element_values`, `set_element_type`), so one schedule row per type and
 * the plan marks follow whatever a script sets. Reinforcement is text and goes in exactly as given.
 */
export interface FoundationTypeSpec {
  readonly family: FoundationFamily;
  /** Left out: `F5.0` for a square pad, `CF5.0-2.5` for a strip, the next `PD#` / `P#`; the next free alternate (`F5.0A`) when taken. Never invented when the size it needs is missing. */
  readonly mark?: string;
  /** Pad: length. Continuous: strip width. Pedestal: plan width. Pier: diameter. */
  readonly width?: Measure;
  /** Pad and pedestal: breadth. */
  readonly depth?: Measure;
  /** Pad and continuous footings. */
  readonly thickness?: Measure;
  /** Pedestal and pier. */
  readonly height?: Measure;
  /** Pier penetration. */
  readonly penetration?: Measure;
  readonly topReinf?: string;
  readonly bottomReinf?: string;
  readonly vertReinf?: string;
  readonly ties?: string;
  readonly notes?: string;
  readonly id?: string;
}

const KEYS = new Set(["family", "mark", "width", "depth", "thickness", "height", "penetration", "topReinf", "bottomReinf", "vertReinf", "ties", "notes", "id"]);

const length = (m: Measure | undefined, what: string): number | undefined => {
  if (m === undefined) return undefined;
  if (m.kind !== "length") throw new ScriptRunError(`building.foundationType: ${what} must be a length such as units.ft(5).`);
  const mm = measureIn(m, "mm");
  if (!Number.isFinite(mm) || mm <= 0) throw new ScriptRunError(`building.foundationType: ${what} must be more than zero.`);
  return mm;
};

// Mark allocation needs all types even if the particular instance is in the slice.
function requireTypes(ctx: ScriptContext, name: string, components = false): void {
  const slice = workingSlice(ctx, name);
  if (!slice || !sliceHoldsAll(slice, "element_type") || (components && !sliceHoldsAll(slice, "component"))) {
    throw new ScriptReadError(`${name} needs ${components ? "component and " : ""}element_type in reads.kinds to check the existing foundation marks.`);
  }
}

export function foundationType(ctx: ScriptContext, spec: FoundationTypeSpec): { readonly id: string; readonly mark: string } {
  requireTypes(ctx, "building.foundationType");
  for (const k of Object.keys(spec)) if (!KEYS.has(k)) throw new ScriptRunError(`building.foundationType: "${k}" isn't an option. Options: ${[...KEYS].join(", ")}.`);
  if (!FOUNDATION_FAMILIES.includes(spec.family)) throw new ScriptRunError(`building.foundationType: family must be one of ${FOUNDATION_FAMILIES.join(", ")}.`);
  const width = length(spec.width, "width");
  const depth = length(spec.depth, "depth");
  const thickness = length(spec.thickness, "thickness");
  const height = length(spec.height, "height");
  const penetration = length(spec.penetration, "penetration");
  const used = onWorking(ctx, "building.foundationType", (m) => usedFoundationMarks(m.elements));
  const given = spec.mark?.trim();
  let mark: string;
  if (given === undefined || given === "") {
    const base = foundationMarkBase(spec.family, { widthMm: width, depthMm: depth, thicknessMm: thickness }, used);
    if (base === null) throw new ScriptRunError(`building.foundationType: give a mark, or the size a ${spec.family} mark is built from.`);
    mark = spec.family === "pad" || spec.family === "continuous" ? nextFoundationMark(used, base) : base;
  } else if (used.some((u) => u.toUpperCase() === given.toUpperCase())) {
    throw new ScriptRunError(`building.foundationType: ${given} is already the mark of another foundation type. Leave the mark out to take the next alternate.`);
  } else {
    mark = given;
  }
  const values: Record<string, string | number> = { [FND_KEYS.family]: spec.family, [FND_KEYS.mark]: mark, [FND_KEYS.source]: "manual" };
  const set = (key: string, v: string | number | undefined) => {
    if (v !== undefined && v !== "") values[key] = v;
  };
  set(FND_KEYS.widthMm, width);
  set(FND_KEYS.depthMm, depth);
  set(FND_THICKNESS_KEY, thickness);
  set(FND_HEIGHT_KEY, height);
  set(FND_KEYS.penetrationMm, penetration);
  set(FND_KEYS.topReinf, spec.topReinf);
  set(FND_KEYS.bottomReinf, spec.bottomReinf);
  set(FND_KEYS.vertReinf, spec.vertReinf);
  set(FND_KEYS.ties, spec.ties);
  set(FND_KEYS.notes, spec.notes);
  if (spec.family === "pier") values["struct.pedestal_shape"] = "round";
  const id = spec.id ?? ctx.id("fnd-type");
  ctx.edit({ type: "create_element_type", typeId: id, name: mark, classId: FOUNDATION_TYPE_CLASS, forKinds: ["component"], values } as Command);
  return { id, mark };
}

/** Assigns a type to footings, pedestals or piers. Existing dimensions are retained. The optional Check field flags differences. */
export function assignFoundationType(ctx: ScriptContext, elementIds: string | readonly string[], typeId: string): void {
  const ids = typeof elementIds === "string" ? [elementIds] : [...elementIds];
  if (ids.length === 0) throw new ScriptRunError("building.assignFoundationType: name the elements to assign.");
  const plan = onWorking(ctx, "building.assignFoundationType", (m) => planAssignFoundationType(m.elements, ids, typeId));
  for (const command of foundationCommands(plan)) ctx.edit(command);
}

/** A copy of a type under the next alternate mark (`F5.0` to `F5.0A`). The original and its elements are unchanged. */
export function duplicateFoundationType(ctx: ScriptContext, typeId: string): { readonly id: string; readonly mark: string } {
  requireTypes(ctx, "building.duplicateFoundationType");
  const plan = onWorking(ctx, "building.duplicateFoundationType", (m) => planDuplicateFoundationType(m.elements, typeId));
  const command = plan.commands[0] as { typeId: string; name: string };
  for (const c of foundationCommands(plan)) ctx.edit(c);
  return { id: command.typeId, mark: command.name };
}

/** Renames a type's mark. Every plan tag that reads the type follows. Refused when another type of the schedule has the mark. */
export function renameFoundationType(ctx: ScriptContext, typeId: string, mark: string): void {
  requireTypes(ctx, "building.renameFoundationType");
  const plan = onWorking(ctx, "building.renameFoundationType", (m) => planRenameFoundationType(m.elements, typeId, mark));
  for (const c of foundationCommands(plan)) ctx.edit(c);
}

/** What a model made before types would get: untyped footings and piers grouped, with a proposed mark each. Reads only. */
export function previewFoundationTypes(ctx: ScriptContext): readonly FoundationTypeProposal[] {
  requireTypes(ctx, "building.previewFoundationTypes", true);
  return onWorking(ctx, "building.previewFoundationTypes", (m) => proposeFoundationTypes(m.elements));
}
