import { withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { withPackSet, type PackSet } from "@permitzip/bim-kernel/packs";
import type { ScriptContext } from "./context";
import type { ScriptBranchAction, ScriptRenderRequest } from "./output";
import { ScriptReadError, type ModelSlice } from "./slice";

/**
 * The working copy behind a running script's context, for the kit's own
 * helpers (documents.autoTag, documents.scheduleRows, checks.clashes…). Not
 * exported from the kit: a script reads the model through `ctx.model`, the
 * kit's planners read the whole working copy the way the editor's do.
 */

interface Working {
  readonly model: () => ModelState;
  readonly comparing?: () => boolean;
  readonly uneditedInput?: () => ModelState | undefined;
  readonly packs: PackSet | undefined;
  readonly touchedIds?: () => readonly string[];
  readonly features?: ReadonlySet<string>;
  readonly slice?: ModelSlice;
  readonly queueAutoCrop?: (request: ScriptRenderRequest, crop: () => ScriptRenderRequest["regionMm"]) => void;
  readonly recordBranchAction?: (action: ScriptBranchAction) => void;
  /**
   * Runs `read` on the working model with `ids` deleted (as the kernel deletes
   * them, dependents included), then puts the model back. While it runs, the
   * script only reads. `removed: false` says why the kernel refused the delete.
   */
  readonly withoutElements?: <T>(ids: readonly string[], words: string, read: () => T) => { readonly removed: true; readonly value: T } | { readonly removed: false; readonly why: string };
}

const WORKING = new WeakMap<ScriptContext, Working>();
const REPORT_KEYS = new WeakMap<ScriptContext, Set<string>>();

/** Once-per-run warnings are part of the reports restored by a local undo. */
export function reportKeys(ctx: ScriptContext): Set<string> {
  let keys = REPORT_KEYS.get(ctx);
  if (!keys) {
    keys = new Set<string>();
    REPORT_KEYS.set(ctx, keys);
  }
  return keys;
}

export function bindWorking(ctx: ScriptContext, working: Working): void {
  WORKING.set(ctx, working);
}

/** Running contexts have a working model. Lightweight kit callers can supply
 * an edit sink, but an empty options object is never a context. */
export function mayBeScriptContext(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return WORKING.has(value as ScriptContext) || ("edit" in value && typeof value.edit === "function");
}

export class KitContextError extends Error {
  constructor(helper: string) {
    super(`${helper} plans on the running script's model: call it with the ctx your script's run was given.`);
    this.name = "KitContextError";
  }
}

/** Thrown by script kit builders when a script spec or combination of actions is invalid. */
export class ScriptBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptBuildError";
  }
}

function runInWorkingScope<T>(w: Working, fn: () => T): T {
  const run = w.features ? () => withUpgradePolicy((f) => w.features!.has(f), fn) : fn;
  return withPackSet(w.packs, run);
}

/** Keep the framing rule inside the kit. Pass only data to the render host, never the crop callback. */
export function queueWorkingRender(
  ctx: ScriptContext,
  request: ScriptRenderRequest,
  crop?: (model: ModelState) => ScriptRenderRequest["regionMm"],
): void {
  const w = WORKING.get(ctx);
  if (!request.regionMm || !crop || !w?.queueAutoCrop) return ctx.render(request);
  w.queueAutoCrop(request, () => runInWorkingScope(w, () => crop(w.model())));
}

/** The script's model as it is now (its own edits included), inside the model's add-ons and server feature policy. */
export function onWorking<T>(ctx: ScriptContext, helper: string, read: (model: ModelState) => T): T {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  return runInWorkingScope(w, () => read(w.model()));
}

/**
 * Like `onWorking`, but refuses to run against a partial slice (`ScriptReadError`).
 * Use this primitive for every whole-model helper (diffs, 3-way merges, command rebasing,
 * whole-model audits) so a record omitted from a partial `reads` slice can never be
 * misread as deleted or absent.
 */
export function onCompleteWorking<T>(
  ctx: ScriptContext,
  helper: string,
  read: (model: ModelState, touchedIds: readonly string[]) => T,
  incompleteMessage?: string,
): T {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  if (w.slice?.complete !== true) {
    throw new ScriptReadError(
      incompleteMessage ?? `${helper} needs a complete working model. Set reads: { all: true } and run the script again.`,
    );
  }
  return runInWorkingScope(w, () => read(w.model(), w.touchedIds ? w.touchedIds() : []));
}

/** Like `onWorking`, also supplying the element IDs created/edited so far by the running script. */
export function onWorkingWithTouched<T>(ctx: ScriptContext, helper: string, read: (model: ModelState, touchedIds: readonly string[]) => T): T {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  return runInWorkingScope(w, () => read(w.model(), w.touchedIds ? w.touchedIds() : []));
}

/** Like `onWorking`, but undefined (no error) for a context with no working copy behind it (a test's hand-made one). */
export function onWorkingIfAny<T>(ctx: ScriptContext, read: (model: ModelState) => T): T | undefined {
  const w = WORKING.get(ctx);
  return w ? runInWorkingScope(w, () => read(w.model())) : undefined;
}

/** Reads the authorized input snapshot before this script stages any changes. */
export function onUneditedInput<T>(ctx: ScriptContext, helper: string, read: (model: ModelState | undefined, slice: ModelSlice | undefined) => T): T {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  return runInWorkingScope(w, () => read(w.uneditedInput?.(), w.slice));
}

/** Whether the server/slice backing this script advertises a protocol feature. */
export function hasSliceFeature(ctx: ScriptContext, feature: string): boolean {
  return WORKING.get(ctx)?.features?.has(feature) ?? false;
}

/** The input slice backing this script, when run through `runScript`. */
export function sliceOf(ctx: ScriptContext): ModelSlice | undefined {
  return WORKING.get(ctx)?.slice;
}

/** A read helper must leave its ordinary diagnostics unconsumed during isolated trials. */
export function comparingResults(ctx: ScriptContext): boolean {
  return WORKING.get(ctx)?.comparing?.() ?? false;
}

/** The input slice backing this script, throwing `KitContextError` when called outside `runScript`. */
export function workingSlice(ctx: ScriptContext, helper: string): ModelSlice | undefined {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  return w.slice;
}

/** Records a hosted branch lifecycle action on the running script context. */
export function recordBranchAction(ctx: ScriptContext, helper: string, action: ScriptBranchAction): void {
  const w = WORKING.get(ctx);
  if (!w || !w.recordBranchAction) throw new KitContextError(helper);
  w.recordBranchAction(action);
}

/** Runs `read` on the script's model without `ids` (checks.whichChanged); see `Working.withoutElements`. */
export function onWorkingWithout<T>(ctx: ScriptContext, helper: string, ids: readonly string[], words: string, read: () => T): { readonly removed: true; readonly value: T } | { readonly removed: false; readonly why: string } {
  const w = WORKING.get(ctx);
  if (!w) throw new KitContextError(helper);
  if (!w.withoutElements) throw new ScriptBuildError(`${helper} needs a running script's ctx.`);
  return w.withoutElements(ids, words, read);
}
