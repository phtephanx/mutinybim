import { unitSystemOf, type BimElement } from "@permitzip/bim-kernel";
import { onWorkingIfAny } from "./working";
import { PAD_DESIGN_KEYS as KEYS, PadModelError, padApplyPlan, padInputFromModel, padStaleOf, type FindElement, type PadAssemblyDetail, type PadFootingAssemblyInput } from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";

/**
 * The pad footing, base plate and anchor rod design (`struct.pad_footing_assembly`)
 * from a script: run it on typed inputs, build its input from model elements,
 * write a design back to the footing and an anchor assembly, and tell whether a
 * stored design still matches the model.
 *
 * Reactions are always the engineer's. The model's gravity load path is not
 * read for them: its dead load counts only modeled member self-weight.
 */

export type PadFootingAssemblyInputSpec = PadFootingAssemblyInput;
export type PadFootingAssemblyDetail = PadAssemblyDetail;

export interface PadFootingAssemblyResult {
  readonly calc: "struct.pad_footing_assembly";
  readonly status: PadAssemblyDetail["status"];
  /** Status, design, every check with demand, capacity and basis, governing check, missing, unsupported and unconfirmed items, fingerprint. */
  readonly detail: PadAssemblyDetail;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface PadFootingFromModelSpec {
  /** The steel column (a W section from the Structural catalogue, or one whose d, bf, tf and tw the base input gives). */
  readonly column: string;
  /** The pad footing under it, if it exists. */
  readonly footing?: string;
  /** The column's base plate assembly (`struct.anchor_assembly`), if it exists. */
  readonly anchorAssembly?: string;
  /**
   * What the engineer supplies: units, reactions, soil, materials and any locks. The model fills the column
   * section and orientation, and (as locks in check mode) the footing size and thickness and
   * the plate and rods it finds. Read the footing type too. The column must be centred on the pad.
   */
  readonly base: PadFootingAssemblyInput;
  /** "check" (recheck the geometry the model holds) or "auto" (design; the model's geometry is not locked). Default "check" when a footing is given. */
  readonly mode?: "auto" | "check";
}

export interface PadFootingFromModelResult {
  readonly input: PadFootingAssemblyInput;
  /** What came from the model, in words. */
  readonly read: readonly string[];
  /** What could not be read and is left to the base input or reported missing. */
  readonly notes: readonly string[];
}

export interface PadFootingApplySpec {
  readonly column: string;
  /** The footing to write the design to; left out, one is created under the column. */
  readonly footing?: string;
  /** The column's anchor assembly to update; left out, one is created. */
  readonly anchorAssembly?: string;
  /** A result of `structural.padFootingAssembly`. */
  readonly result: PadFootingAssemblyResult;
  /** Resize an existing footing in place when the design's plan differs (default true). */
  readonly allowFootingResize?: boolean;
  /** Also store the full calc record (input, results, links) in the model (default true). */
  readonly storeRecord?: boolean;
  /** ISO time stamped on the stored record (default: now). */
  readonly savedAt?: string;
  readonly mark?: string;
}

export interface PadFootingApplyResult {
  readonly footing: string;
  readonly anchorAssembly: string;
  /** The geometry digest stored with the design, for `padFootingAssemblyStale`. */
  readonly geometryDigest: string;
  readonly written: readonly string[];
}

export interface PadFootingStaleResult {
  readonly footing: string;
  /** No design stored on this footing. */
  readonly designed: boolean;
  readonly stale: boolean;
  readonly reasons: readonly string[];
  readonly stored: { readonly designId: string | null; readonly revision: string | null; readonly status: string | null; readonly fingerprint: string | null; readonly calcVersion: string | null; readonly geometryDigest: string | null };
  readonly currentGeometryDigest: string | null;
}

/** Keys the design writes on the footing. */
export const PAD_DESIGN_KEYS = KEYS;

const finder = (ctx: ScriptContext): FindElement => (id: string): BimElement | undefined => ctx.model.find(id);
/** The shared model layer's refusals, as the kit's. */
function kit<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    if (err instanceof PadModelError) throw new ScriptRunError(err.message);
    throw err;
  }
}

/** Run the design or check on inputs as given. Read only. */
function padFootingAssembly(ctx: ScriptContext, input: PadFootingAssemblyInput): PadFootingAssemblyResult {
  const calculation = ctx.calc({ calc: "struct.pad_footing_assembly", inputs: input });
  if (!calculation.ok) throw new ScriptRunError(`struct.pad_footing_assembly did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as PadAssemblyDetail;
  return { calc: "struct.pad_footing_assembly", status: detail.status, detail, calculation };
}

/** Build a `struct.pad_footing_assembly` input from the column, footing and anchor assembly in the model and the engineer's base input. Read only. */
function padFootingAssemblyFromModel(ctx: ScriptContext, spec: PadFootingFromModelSpec): PadFootingFromModelResult {
  return kit(() => padInputFromModel(finder(ctx), spec));
}

/**
 * Write a design to the model: the footing's size (in place, by a size type), thickness and a bar note, and a
 * base plate assembly at the column (created, or changed in place) with the plate, rods, holes and embedment.
 * The run's status, fingerprint and a digest of the geometry it was made for are stored on the footing, and the
 * full calc record beside it, so a later edit shows the design is stale. Writing a design does not make it pass.
 */
function applyPadFootingAssembly(ctx: ScriptContext, spec: PadFootingApplySpec): PadFootingApplyResult {
  const unitSystem = onWorkingIfAny(ctx, unitSystemOf);
  const plan = kit(() =>
    padApplyPlan(finder(ctx), spec.result.detail, {
      ...(unitSystem ? { unitSystem } : {}),
      column: spec.column,
      ...(spec.footing ? { footing: spec.footing } : {}),
      ...(spec.anchorAssembly ? { anchorAssembly: spec.anchorAssembly } : {}),
      ...(spec.allowFootingResize !== undefined ? { allowFootingResize: spec.allowFootingResize } : {}),
      ...(spec.storeRecord !== undefined ? { storeRecord: spec.storeRecord } : {}),
      ...(spec.mark ? { mark: spec.mark } : {}),
      savedAt: spec.savedAt ?? new Date().toISOString(),
      newId: (prefix) => ctx.id(prefix),
    }),
  );
  for (const command of plan.commands) ctx.edit(command);
  return { footing: plan.footing, anchorAssembly: plan.anchorAssembly, geometryDigest: plan.geometryDigest, written: plan.written };
}

/**
 * Whether the design stored on a footing still matches the model: stale when the footing, the column or the
 * anchor assembly changed since it was written, or when `input` (the inputs it should answer to now) differs from
 * the inputs it was run on. A stale design keeps no status: recheck it.
 */
function padFootingAssemblyStale(ctx: ScriptContext, spec: { readonly footing: string; readonly column?: string; readonly input?: PadFootingAssemblyInput }): PadFootingStaleResult {
  let fingerprint: string | undefined;
  if (spec.input) {
    const probe = ctx.calc({ calc: "struct.pad_footing_assembly", inputs: spec.input });
    if (probe.ok) fingerprint = (probe.run.detail as PadAssemblyDetail).fingerprint;
  }
  return kit(() => padStaleOf(finder(ctx), spec.footing, { ...(spec.column ? { column: spec.column } : {}), ...(fingerprint !== undefined ? { fingerprint } : {}) }));
}

export const padFooting = Object.freeze({ padFootingAssembly, padFootingAssemblyFromModel, applyPadFootingAssembly, padFootingAssemblyStale });
