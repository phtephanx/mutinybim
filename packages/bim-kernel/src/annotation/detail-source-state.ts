import { canonicalJson } from "../canonical";
import { sha256HexOf } from "../authorship/canonical";
import { MAX_EDIT_BATCH_STEPS } from "../commands";
import { PREVIEW_VIEW, scratchDetail } from "./detail-scratch";
import type { ModelState } from "../types";
import { captureDetailAssembly, detailAssemblyDefProblems, detailViewItems } from "./detail-assembly-capture";
import { detailAssemblyCommands, type DetailAssemblyDef } from "./detail-assemblies";
import { detailSourceSchema, type DetailLocalState, type DetailSource } from "./detail-source";

/** Reads whether a placed detail still matches the drawing it was placed from (see `detail-source.ts`). */

const CAPTURE_AS = { id: "digest", name: "digest", discipline: "general", category: "digest" } as const;

function digestOfItems(items: DetailAssemblyDef["items"]): string {
  return `sha256:${sha256HexOf(canonicalJson(items.map(({ id: _id, ...rest }) => rest)))}`;
}

/**
 * The digest of a drawing as it reads once placed: the definition is placed
 * in a scratch model and read back, so it matches `detailViewDigest` of the
 * untouched placed copy wherever the copy sits.
 */
export function detailDrawingDigest(def: DetailAssemblyDef): string {
  const captured = captureDetailAssembly(scratchDetail(def), PREVIEW_VIEW, CAPTURE_AS);
  if (!captured.ok) throw new Error(captured.message);
  return digestOfItems(captured.definition.items);
}

/** The digest of what a detail view holds now, or null when it holds something a reusable detail cannot (which is itself a change). */
export function detailViewDigest(model: Pick<ModelState, "elements">, viewId: string): string | null {
  const captured = captureDetailAssembly(model, viewId, CAPTURE_AS);
  return captured.ok ? digestOfItems(captured.definition.items) : null;
}

/** Whether a placed detail view still matches the drawing it was placed from. */
export function detailLocalState(model: Pick<ModelState, "elements">, viewId: string): DetailLocalState {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted) return { state: "none" };
  const source = view.props?.detailSource;
  if (!source) return { state: "none" };
  return detailViewDigest(model, viewId) === source.placedDigest ? { state: "unchanged", source } : { state: "modified", source };
}

export interface DetailUpdatePlanOptions {
  /** A prefix no earlier item id used (ids of removed items are never reused). */
  readonly idPrefix: string;
  /** The record to keep once updated: the new revision, its hash and the digest of the drawing as placed now. */
  readonly source: DetailSource;
  /** Required to discard a modified copy, after reviewing the local changes. */
  readonly replaceLocalChanges?: boolean;
}

/**
 * The one batch that replaces a placed detail's drawing with a newer
 * definition: its items are removed, the new drawing is placed in the same
 * view and the source record moves to the new revision. The view, its
 * viewports on sheets and its name stay. It is a single undoable step, and
 * undo restores the earlier drawing exactly.
 *
 * Nothing here merges: whatever was changed in the placed copy is replaced.
 * Callers show `detailLocalState` first and ask before doing this to a copy
 * that was modified.
 */
export function detailUpdateCommand(model: Pick<ModelState, "elements">, viewId: string, def: DetailAssemblyDef, opts: DetailUpdatePlanOptions): { readonly ok: true; readonly command: Record<string, unknown> & { readonly type: "batch_edits" } } | { readonly ok: false; readonly message: string } {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted || view.viewType !== "detail") return { ok: false, message: "This detail is no longer in the model, so it cannot be updated." };
  const local = detailLocalState(model, viewId);
  if (local.state === "none" || !detailSourceSchema.safeParse(opts.source).success ||
      local.source.itemId !== opts.source.itemId || local.source.scope !== opts.source.scope ||
      opts.source.revision <= local.source.revision) {
    return { ok: false, message: "Choose a newer revision of this same detail from its original library." };
  }
  if (local.state === "modified" && opts.replaceLocalChanges !== true) {
    return { ok: false, message: "This copy was changed here. Review the changes before replacing them." };
  }
  const problems = detailAssemblyDefProblems(def);
  if (problems.length > 0) return { ok: false, message: `The newer detail's drawing is not valid, so nothing was changed: ${problems[0]}` };
  let adds: ReturnType<typeof detailAssemblyCommands>;
  try {
    if (opts.source.placedDigest !== detailDrawingDigest(def)) return { ok: false, message: "The drawing does not match the proposed revision." };
    adds = detailAssemblyCommands(def, { ownerId: viewId, idPrefix: opts.idPrefix, origin: { x: 0, y: 0 }, detailGroup: def.id });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The newer detail could not be placed." };
  }
  const commands = [
    ...detailViewItems(model, viewId).map((item) => ({ type: "delete_drawing_item", itemId: item.id })),
    ...adds,
    { type: "set_view_crop", viewId, fit: true },
    { type: "set_view_properties", viewId, props: { detailSource: opts.source } },
  ];
  if (commands.length > MAX_EDIT_BATCH_STEPS) return { ok: false, message: "This replacement is too large to perform in a single edit. Place it as a separate detail instead." };
  return { ok: true, command: { type: "batch_edits", label: `Update detail "${view.name}" to revision ${opts.source.revision}`, commands } };
}
