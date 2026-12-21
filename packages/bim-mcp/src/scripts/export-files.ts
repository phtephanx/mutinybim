import { createHash } from "node:crypto";
import { asElementId, projectModelForAudience, sheetViewports, buildSheetSceneFor, type ModelState, type ViewBackgrounds, type ViewElement } from "@permitzip/bim-kernel";
import {
  describeExport,
  exportTo,
  type ExportTargetInput,
  type ExportedArtifact,
  type ExportScope,
} from "@permitzip/bim-kernel/formats";
import { pdfExportIssue, type ScriptExportRequest } from "@permitzip/bim-script";
import type { ScriptExportedFile } from "../host";
import { preflightRenders, renderPresentation, type PresentationRenderArtifact, type PresentationRenderOptions, type PresentationRenderer } from "../render/job";
import { reportLongCallProgress } from "./apply-ledger";

export interface ExportArtifactToPersist {
  readonly request: ScriptExportRequest;
  readonly artifact: ExportedArtifact;
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly mime: string;
  readonly sha256: string;
  readonly revision: number;
}

export interface PersistedExportLocation {
  readonly downloadUrl?: string;
  /** How a client fetches `downloadUrl` without a browser, in words. */
  readonly downloadAuth?: string;
  readonly filePath?: string;
}

export interface ExportScriptRequestsOptions {
  /** Called for each exported file so the host can save it and return a download URL or file path. */
  readonly persist?: (artifact: ExportArtifactToPersist) => Promise<PersistedExportLocation | void>;
  /** Authorized plan cuts for the visible sheet viewports. Failure stops the entire batch before storage. */
  readonly loadBackgrounds?: (views: readonly ViewElement[]) => Promise<ViewBackgrounds>;
  /** Project metadata passed to `EXPORT_TARGET_POINT` writers. */
  readonly project?: { readonly id: string; readonly name: string; readonly number?: string };
  /** ISO 8601 timestamp passed to deterministic export writers (defaults to current time). */
  readonly timeStamp?: string;
  /** Threads and time limit for render requests (`rendering.renderStill` / `renderFlythrough`). */
  readonly render?: PresentationRenderOptions;
  /**
   * Who makes render requests: a render machine's client (`renderServiceRenderer`)
   * or, by default, a render job on this machine (`renderPresentation`).
   */
  readonly renderer?: PresentationRenderer;
}

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "model/gltf-binary": ".glb",
  "model/obj": ".obj",
  "model/stl": ".stl",
  "application/x-step": ".ifc",
  "model/ifc": ".ifc",
  "application/pdf": ".pdf",
  "image/vnd.dwg": ".dwg",
  "image/vnd.dxf": ".dxf",
  "image/png": ".png",
  "application/zip": ".zip",
};

function sanitizeFileName(raw: string, fallbackStem: string, mime: string): string {
  const ext = MIME_EXTENSIONS[mime] ?? "";
  const source = typeof raw === "string" ? raw : "";
  const cleaned = source
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._ -]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 100);
  const base = cleaned || fallbackStem;
  if (ext === ".pdf") return base.replace(/\.pdf$/i, "").slice(0, 96) + ext;
  if (ext && !base.toLowerCase().endsWith(ext)) return `${base}${ext}`;
  return base;
}

function defaultFileStem(model: ModelState, req: ScriptExportRequest): string {
  const modelPart = (typeof model.modelId === "string" && model.modelId ? model.modelId : "model").replace(/[^A-Za-z0-9._-]/g, "-");
  if (req.scope.kind === "elements") {
    if (req.scope.ids.length === 1) {
      const id = req.scope.ids[0]!;
      const el = model.elements[id];
      if (el && el.kind === "part" && el.mark.trim()) return el.mark.trim();
      if (el && el.kind === "part_type" && el.definition.typeName.trim()) return el.definition.typeName.trim();
      return id;
    }
    return `${modelPart}-${req.scope.ids.length}-elements`;
  }
  if (req.scope.kind === "level") {
    const lv = model.elements[req.scope.levelId];
    const name = lv && lv.kind === "level" ? lv.name : req.scope.levelId;
    return `${modelPart}-${name}`;
  }
  if (req.scope.kind === "view") {
    const v = model.elements[req.scope.viewId];
    const name = v && v.kind === "view" ? v.name : req.scope.viewId;
    return `${modelPart}-${name}`;
  }
  if (req.render) return `${modelPart}-${req.render.kind}`;
  if (req.scope.kind === "sheet") {
    const s = model.elements[req.scope.sheetId];
    const name = s && s.kind === "sheet" ? s.number : req.scope.sheetId;
    return `${modelPart}-${name}`;
  }
  return modelPart;
}

function toKernelScope(scope: ScriptExportRequest["scope"]): ExportScope {
  if (scope.kind === "model") return { kind: "model" };
  if (scope.kind === "level") return { kind: "level", levelId: asElementId(scope.levelId) };
  if (scope.kind === "view") return { kind: "view", viewId: asElementId(scope.viewId) };
  // A PDF set names an ordered selection of sheet elements. Only the script printer consumes it.
  if (scope.kind === "sheets") return { kind: "elements", ids: scope.sheetIds.map(id => asElementId(id)) };
  if (scope.kind === "sheet") return { kind: "sheet", sheetId: asElementId(scope.sheetId) };
  return { kind: "elements", ids: scope.ids.map((id) => asElementId(id)) };
}

async function ensureTargetLoaded(target: string): Promise<void> {
  if (target === "ifc" || target.endsWith(".ifc")) {
    try {
      // Optional built-in IFC target registration when @permitzip/bim-ifc is installed.
      const modName = "@permitzip/bim-ifc";
      await import(modName);
    } catch {
      // Non-fatal: exportTo will report a clear unknown-target error if IFC is unavailable.
    }
  }
  if (target === "dwg" || target === "dxf" || target.endsWith(".dwg") || target.endsWith(".dxf")) {
    try {
      // Built-in DWG/DXF target registration when @permitzip/bim-cad is installed.
      const modName = "@permitzip/bim-cad";
      await import(modName);
    } catch {
      // Non-fatal: exportTo will report a clear unknown-target error if CAD export is unavailable.
    }
  }
}

/** Reuse the drawing-set printer, with only the explicitly requested saved sheets and their authorized cuts. */
async function printSheetSet(input: ExportTargetInput, opts: ExportScriptRequestsOptions, ids: readonly string[]): Promise<ExportedArtifact> {
  const { model, project } = input;
  const views = new Map<string, ViewElement>();
  let viewports = 0;
  for (const id of ids) {
    const sheet = model.elements[id];
    if (!sheet || sheet.kind !== "sheet" || sheet.deleted) throw new Error("Choose existing sheets. Nothing was written.");
    for (const { view } of sheetViewports(model, sheet)) {
      views.set(view.id, view);
      viewports++;
    }
  }
  const backgrounds = await opts.loadBackgrounds?.([...views.values()]);
  const { renderDrawingSet, nodeNoteFonts } = await import("@permitzip/bim-sheets");
  const set = await renderDrawingSet(model, {
    sheets: ids, projectName: project.name, projectNumber: project.number, backgrounds,
    title: input.fileName ?? "Sheet review", noteFonts: nodeNoteFonts(), renderer: "mutinybim-mcp",
    snapshotSha256: createHash("sha256").update(JSON.stringify(model)).digest("hex"),
  });
  if (set.sheetPdfs.length !== ids.length || set.sheetPdfs.some((page, i) => page.sheetId !== ids[i])) {
    throw new Error("Printed sheets differ from the requested order. Nothing was written.");
  }
  return describeExport({ id: "pdf", label: "Sheet set PDF", mediaType: "application/pdf" }, input, {
    bytes: set.pdf.bytes, fileName: input.fileName ?? "sheet-set.pdf",
    summary: `Review print of ${ids.length} sheets at revision ${model.revision}.`,
    warnings: set.printNotes,
    counts: { sheets: ids.length, viewports, linkedPlans: Object.values(backgrounds ?? {}).filter(r => r.length > 0).length },
  });
}

/** The printer loads fonts and linked backgrounds asynchronously. Keep this I/O outside the kernel writers. */
async function printSheet(input: ExportTargetInput, opts: ExportScriptRequestsOptions): Promise<ExportedArtifact> {
  const { model, scope } = input;
  if (scope.kind !== "sheet") throw new Error("PDF requires a sheet scope. Nothing was written.");
  const sheet = model.elements[scope.sheetId];
  if (!sheet || sheet.kind !== "sheet" || sheet.deleted) throw new Error("Choose an existing sheet. Nothing was written.");
  const views = sheetViewports(model, sheet).map(({ view }) => view);
  const backgrounds = await opts.loadBackgrounds?.(views);
  const scene = buildSheetSceneFor(model, sheet.id, {
    projectName: input.project.name, projectNumber: input.project.number, backgrounds,
  });
  const { renderSheetPdf, modelPrintOptions, sheetPrintNotes } = await import("@permitzip/bim-sheets");
  const snapshotSha256 = createHash("sha256").update(JSON.stringify(scene)).digest("hex");
  const pdf = await renderSheetPdf(scene, {
    title: sheet.number + " " + sheet.title, modelRevision: model.revision, snapshotSha256, renderer: "mutinybim-mcp",
  }, undefined, null, modelPrintOptions(model));
  return describeExport({ id: "pdf", label: "Sheet PDF", mediaType: "application/pdf" }, input, {
    bytes: pdf.bytes, fileName: input.fileName ?? sheet.number + ".pdf",
    summary: "Review print of sheet " + sheet.number + " at revision " + model.revision + ".",
    warnings: sheetPrintNotes(model, sheet.id, sheet.number, pdf),
    counts: { sheets: 1, viewports: views.length, linkedPlans: Object.values(backgrounds ?? {}).filter(r => r.length > 0).length },
  });
}

/**
 * Default host-side exporter for `bim_run_script` (`ctx.export` / `documents.exportModel`).
 * Runs each queued export through `EXPORT_TARGET_POINT` (`glb`, `obj`, `stl`, `ifc`,
 * or any registered add-on export target), hashes the output, and invokes `opts.persist`
 * when supplied so the host can return a download link or local file path.
 *
 * Every request is built before any is persisted, so a request the target refuses
 * (an unknown target, a scope it can't write) stops the batch with no file written,
 * and the refusal's "Nothing was written" stays true (#800).
 */
export async function exportScriptRequests(
  model: ModelState,
  requests: readonly ScriptExportRequest[],
  opts: ExportScriptRequestsOptions = {},
): Promise<readonly ScriptExportedFile[]> {
  if (requests.length === 0) return [];
  const issue = pdfExportIssue(requests);
  if (issue) throw new Error(issue + " Nothing was written.");
  preflightRenders(requests);
  const timeStamp = opts.timeStamp ?? new Date().toISOString();
  const project = opts.project ?? { id: model.modelId || "model", name: model.modelId || "Building Model" };
  const out: ScriptExportedFile[] = [];
  // Exported files leave the model's audience: export the outside-reader projection (no private notes).
  const shared = projectModelForAudience(model);
  const built: { readonly req: ScriptExportRequest; readonly artifact: ExportedArtifact; readonly render?: PresentationRenderArtifact }[] = [];
  const renders = requests.filter((r) => r.render).length;
  let rendered = 0;
  for (const req of requests) {
    if (req.render) {
      // A presentation render: path traced in a render job from this saved revision, not written by an export target.
      // Its progress reaches a long tool call (pending answers, MCP progress notifications) and the host's own hook.
      const nth = rendered++;
      const what = `${req.render.kind} ${JSON.stringify(req.label)}${renders > 1 ? ` (${nth + 1} of ${renders})` : ""}`;
      const onProgress = (fraction: number) => {
        reportLongCallProgress({ done: (nth + fraction) / renders, message: `Rendering ${what} on the server: ${Math.floor(fraction * 100)}% traced.` });
        opts.render?.onProgress?.(fraction);
      };
      const render = await (opts.renderer ?? renderPresentation)(shared, req, { ...opts.render, onProgress });
      built.push({ req, artifact: renderArtifact(shared, req, render, timeStamp), render });
      continue;
    }
    await ensureTargetLoaded(req.target);
    const input: ExportTargetInput = {
      model: shared,
      project,
      timeStamp,
      scope: toKernelScope(req.scope),
      ...(req.fileName !== undefined ? { fileName: req.fileName } : {}),
      options: {
        ...(req.detail !== undefined ? { detail: req.detail } : {}),
        ...(req.centerAtOrigin !== undefined ? { centerAtOrigin: req.centerAtOrigin } : {}),
        ...(req.unit !== undefined ? { unit: req.unit } : {}),
        ...(req.upAxis !== undefined ? { upAxis: req.upAxis } : {}),
        ...(req.version !== undefined ? { version: req.version } : {}),
        ...(req.mode !== undefined ? { mode: req.mode } : {}),
        ...(req.indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity: req.indoorRelativeHumidity } : {}),
      },
    };
    const artifact = req.scope.kind === "sheets" ? await printSheetSet(input, opts, req.scope.sheetIds)
      : req.target === "pdf" ? await printSheet(input, opts) : exportTo(req.target, input);
    built.push({ req, artifact });
  }
  for (const { req, artifact, render } of built) {
    const bytes = artifact.bytes;
    const mime = artifact.row.mediaType;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const fallbackStem = defaultFileStem(model, req);
    const fileName = sanitizeFileName(req.fileName ?? artifact.row.fileName ?? fallbackStem, fallbackStem, mime);
    const persisted = opts.persist
      ? await opts.persist({
          request: req,
          artifact,
          bytes,
          fileName,
          mime,
          sha256,
          revision: model.revision,
        })
      : undefined;
    const downloadUrl = persisted && typeof persisted === "object" ? persisted.downloadUrl : undefined;
    const downloadAuth = downloadUrl && persisted && typeof persisted === "object" ? persisted.downloadAuth : undefined;
    const filePath = persisted && typeof persisted === "object" ? persisted.filePath : undefined;
    out.push({
      label: req.label,
      target: req.target,
      fileName,
      mime,
      sizeBytes: bytes.byteLength,
      sha256,
      revision: model.revision,
      scope: req.scope,
      ...(downloadUrl ? { downloadUrl } : {}),
      ...(downloadAuth ? { downloadAuth } : {}),
      ...(filePath ? { filePath } : {}),
      metadata: {
        summary: artifact.row.summary,
        counts: artifact.row.counts,
        ...(render ? render.metadata : {}),
        ...(artifact.row.meshManifest ? { mesh_manifest: artifact.row.meshManifest } : {}),
        ...(artifact.row.warnings.length > 0 ? { warnings: artifact.row.warnings } : {}),
      },
    });
  }
  return out;
}

/** A render described as an export row, so it is hashed, named, persisted and listed like every other export. */
function renderArtifact(model: ModelState, req: ScriptExportRequest, render: PresentationRenderArtifact, timeStamp: string): ExportedArtifact {
  return {
    bytes: render.bytes,
    row: {
      target: req.target,
      targetLabel: req.render?.kind === "flythrough" ? "Flythrough frames (ZIP of PNG)" : "Still (PNG)",
      modelId: model.modelId,
      revision: model.revision,
      scope: toKernelScope(req.scope),
      fileName: `${defaultFileStem(model, req)}${render.extension}`,
      mediaType: render.mime,
      byteLength: render.bytes.byteLength,
      digest: `sha256:${createHash("sha256").update(render.bytes).digest("hex")}`,
      timeStamp,
      summary: render.summary,
      warnings: render.warnings,
      counts: render.counts,
    },
  };
}
