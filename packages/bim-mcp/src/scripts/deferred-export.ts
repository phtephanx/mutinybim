// SPDX-License-Identifier: Apache-2.0
import { BRANCH_SEPARATOR, DEFAULT_SETTINGS, parseBranchModelId, type ModelState } from "@permitzip/bim-kernel";
import { RENDER_QUALITY_TIER, flythroughFrameCount, type PresentationRenderJob, type ScriptExportRequest } from "@permitzip/bim-script";
import type { ModelAccess, ModelArgs, PinnedSheetAccess, ScriptExportedFile, ScriptToolHost } from "../host";
import { exportScriptRequests } from "./export-files";

type ExportTarget = { readonly project_id: string; readonly model_id?: string };
type ExportBasis = Pick<ModelState, "revision" | "modelId">;

/** Approved settings, not export bytes or a file location. */
export function scriptExportManifest(
  args: ExportTarget,
  outputKind: "edits" | "part_types",
  baseRevision: number,
  requests: readonly ScriptExportRequest[],
) {
  return {
    source: outputKind === "edits" ? "saved_model" : "saved_part_types",
    destination: { project_id: args.project_id, model_id: args.model_id ?? null },
    base_revision: args.model_id ? baseRevision : null,
    files: requests.map((r) => ({
      label: r.label,
      target: r.target,
      scope: r.scope,
      file_name: r.fileName ?? null,
      options: {
        ...(r.detail === undefined ? {} : { detail: r.detail }),
        ...(r.centerAtOrigin === undefined ? {} : { center_at_origin: r.centerAtOrigin }),
        ...(r.unit === undefined ? {} : { unit: r.unit }),
        ...(r.upAxis === undefined ? {} : { up_axis: r.upAxis }),
      },
      ...(r.render ? { render: renderSettings(r.render) } : {}),
    })),
  };
}

/** What an approval names of a render: its size and cost, never its camera path's keyframes. */
function renderSettings(job: PresentationRenderJob) {
  return {
    kind: job.kind,
    width: job.width,
    height: job.height,
    samples: job.samples,
    bounces: job.bounces,
    ...(job.kind === "flythrough" ? { fps: job.fps, frames: flythroughFrameCount(job.path, job.fps) } : {}),
    quality_tier: RENDER_QUALITY_TIER,
  };
}

/** Plain settings on the approval card. Do not copy a large list of element IDs into MCP elicitation. */
export function describeScriptExports(requests: readonly ScriptExportRequest[]): string[] {
  return requests.map((r) => {
    if (r.render) {
      const where = r.scope.kind === "view" ? `view ${r.scope.viewId}` : "whole model";
      const size = r.render.kind === "still"
        ? `${r.render.width} × ${r.render.height} PNG`
        : `${flythroughFrameCount(r.render.path, r.render.fps)} PNG frames of ${r.render.width} × ${r.render.height} in a ZIP, ${r.render.fps} fps`;
      return `Render ${JSON.stringify(r.label)} on the server, path traced (${where}, ${size}, ${r.render.samples} samples)${r.fileName ? ` to ${JSON.stringify(r.fileName)}` : ""}.`;
    }
    const scope = r.scope.kind === "model" ? "whole model"
      : r.scope.kind === "level" ? `level ${r.scope.levelId}`
      : r.scope.kind === "view" ? `view ${r.scope.viewId}`
      : r.scope.kind === "sheets" ? `sheets in order: ${r.scope.sheetIds.join(", ")}`
      : r.scope.kind === "sheet" ? `sheet ${r.scope.sheetId}`
      : `${r.scope.ids.length} named element(s)`;
    const settings = [r.detail, r.unit, r.upAxis && `${r.upAxis}-up`, r.centerAtOrigin !== undefined && (r.centerAtOrigin ? "centred" : "not centred")].filter(Boolean);
    return `Export ${JSON.stringify(r.label)} as ${r.target} (${[scope, ...settings].join(", ")})${r.fileName ? ` to ${JSON.stringify(r.fileName)}` : ""}.`;
  });
}

export function exportedFileFields(files: readonly ScriptExportedFile[]): Record<string, unknown> {
  if (files.length === 0) return {};
  return {
    exported_files: files.map((f, index) => ({
      index: index + 1,
      label: f.label,
      target: f.target,
      file_name: f.fileName,
      mime: f.mime,
      size_bytes: f.sizeBytes,
      sha256: f.sha256,
      revision: f.revision,
      scope: f.scope,
      ...(f.downloadUrl ? { download_url: f.downloadUrl } : {}),
      ...(f.downloadAuth ? { download_auth: f.downloadAuth } : {}),
      ...(f.filePath ? { file_path: f.filePath } : {}),
      ...(f.metadata ? { metadata: f.metadata } : {}),
    })),
  };
}

/**
 * The model a run read, as an export target: its branch copy `<base>~<branch>`
 * when the run read a branch, else Main. The caller may name the base model
 * with `branch: "<name>"` or rely on the thread's current branch; the run
 * already resolved that, so an export follows the run, never the thread's
 * branch at export time. Hosts authorize and store the file against this id.
 */
export function exportSourceArgs(args: ExportTarget & { readonly branch?: string }, sourceModelId: string): ExportTarget & { readonly branch?: string } {
  if (!args.model_id) {
    // Only a standalone part library can be exported without a model destination.
    if (sourceModelId !== "library") throw new Error("Give a saved model to receive these files.");
    return { project_id: args.project_id };
  }
  const selected = parseBranchModelId(args.model_id);
  const copy = parseBranchModelId(sourceModelId);
  const branch = args.branch?.trim();
  const main = branch?.toLowerCase() === "main";
  if (!sourceModelId || (!copy && sourceModelId.includes(BRANCH_SEPARATOR))
    || (selected ? sourceModelId !== args.model_id : (copy?.baseModelId ?? sourceModelId) !== args.model_id)
    || (branch && (main ? !!copy : !copy || (parseBranchModelId(branch) && branch !== sourceModelId)))) {
    throw new Error("The export source is not the selected model or copy. Preview the export again.");
  }
  return { project_id: args.project_id, model_id: sourceModelId, ...(!copy ? { branch: "main" } : {}) };
}

/** Load the full authorized saved model, never a partial slice or a replay of proposed edits. */
export async function confirmedExportModel(
  helpers: ScriptToolHost,
  extra: unknown,
  args: ModelArgs,
  basis: { readonly modelId: string; readonly revision: number },
): Promise<ModelState> {
  const source = exportSourceArgs(args, basis.modelId);
  return helpers.withModel(extra, { project_id: args.project_id, model_id: source.model_id ?? args.model_id, ...(source.branch ? { branch: source.branch } : {}) }, async (session) => {
    const model = session.model();
    if (model.revision !== basis.revision || model.modelId !== basis.modelId) {
      throw new Error("The exact saved revision is no longer the current model. Preview the export again.");
    }
    return model;
  });
}

export async function writeScriptExports(
  helpers: ScriptToolHost,
  extra: unknown,
  args: ExportTarget,
  model: ModelState,
  requests: readonly ScriptExportRequest[],
  approvedWrite: boolean,
  { pinnedSheet, signal: callerSignal }: { readonly pinnedSheet?: PinnedSheetAccess; readonly signal?: AbortSignal } = {},
): Promise<readonly ScriptExportedFile[]> {
  // Approval commits the export independently of the caller's connection.
  const signal = approvedWrite ? undefined : callerSignal;
  // Name the exact model the files come from: a branch copy, not the base id the caller passed.
  const source = exportSourceArgs(args, model.modelId);
  const target: ExportTarget = { project_id: args.project_id, ...(source.model_id ? { model_id: source.model_id } : {}) };
  const issue = helpers.exportDestinationIssue?.(target);
  if (issue) throw new Error(issue);
  return helpers.exportFiles
    ? helpers.exportFiles(extra, target, model, requests, { approvedWrite, ...(pinnedSheet ? { pinnedSheet } : {}), ...(signal ? { signal } : {}) })
    : exportScriptRequests(model, requests, signal ? { signal } : {});
}

/** An optional effect of the existing apply. Never export a rebase, a predicted revision, or the newer head. */
export function exportsAfterSave(
  helpers: ScriptToolHost,
  extra: unknown,
  args: ModelArgs,
  basis: ExportBasis,
  requests: readonly ScriptExportRequest[],
  drawingEngine: () => Promise<void>,
): Parameters<ModelAccess["edit"]>[5] {
  if (requests.length === 0) return undefined;
  return async (saved) => {
    if (saved.rebased || saved.revision !== basis.revision + 1) {
      return { export_note: "The edit was saved on a different revision. No export was saved. Preview a read-only export of the saved model again." };
    }
    try {
      await drawingEngine();
      const model = await confirmedExportModel(helpers, extra, args, { modelId: basis.modelId, revision: saved.revision });
      return exportedFileFields(await writeScriptExports(helpers, extra, args, model, requests, true));
    } catch (error) {
      return { export_note: `The edit was saved, but file export did not finish: ${error instanceof Error ? error.message : String(error)}` };
    }
  };
}

/** A library artifact contains only the approved part definitions, not geometry from the attachment model. */
export function partLibraryExportModel(basis?: ExportBasis): ModelState {
  return {
    modelId: basis?.modelId ?? "library",
    revision: basis?.revision ?? (0 as ModelState["revision"]),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}
