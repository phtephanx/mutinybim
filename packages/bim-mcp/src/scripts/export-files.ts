import { createHash } from "node:crypto";
import { asElementId, projectModelForAudience, type ModelState, type ViewBackgrounds, type ViewElement } from "@permitzip/bim-kernel";
import {
  exportTargets,
  exportTo,
  type ExportScopeKind,
  type ExportTargetInput,
  type ExportedArtifact,
  type ExportScope,
} from "@permitzip/bim-kernel/formats";
import { withModelStatePacks, type ModelPackState } from "@permitzip/bim-kernel/packs";
import { pdfExportIssue, type ScriptExportRequest } from "@permitzip/bim-script";
import type { ScriptExportedFile } from "../host";
import { preflightRenders, renderPresentation, type PresentationRenderArtifact, type PresentationRenderOptions, type PresentationRenderer } from "../render/job";
import { reportLongCallProgress } from "./apply-ledger";
import { printPdfsHere, requireActivePrint, type PdfPrintJob, type PdfPrinter } from "./print-pdf";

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
  /**
   * Authorized plan cuts for the visible sheet viewports. Failure stops the entire batch before storage.
   * When printing apart, the signal stops further reads on timeout or cancellation.
   */
  readonly loadBackgrounds?: (views: readonly ViewElement[], signal?: AbortSignal) => Promise<ViewBackgrounds>;
  /**
   * Who draws PDFs: `printPdfsApart` (`../render/views`) for a server that has
   * other people to answer, or, by default, this process, on the calling thread.
   */
  readonly pdfPrinter?: PdfPrinter;
  /** Aborts when nobody waits for the files any more. A host leaves it out once a person approved the export. */
  readonly signal?: AbortSignal;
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

const isPdfRequest = (req: ScriptExportRequest) => !req.render && (req.scope.kind === "sheets" || req.target === "pdf");

const SCOPE_WORDS: Readonly<Record<ExportScopeKind, { readonly writes: string; readonly asked: string }>> = {
  model: { writes: "the whole model", asked: "the whole model" },
  level: { writes: "one level", asked: "one level" },
  elements: { writes: "chosen elements", asked: "chosen elements" },
  view: { writes: "one view", asked: "one view" },
  sheet: { writes: "a sheet", asked: "one sheet" },
};

/**
 * The first request its format can never write (IFC of one level), in words
 * that name it; null when every one can be tried. Reads each format's own
 * `scopes` and builds nothing, so a preview can refuse the request before
 * anyone approves an edit, and a batch before its first file (#1958).
 *
 * A format this server doesn't know is not judged here: the host that writes
 * the files may know it, and `exportTo` refuses it by name otherwise.
 */
export async function exportScopeIssue(model: ModelPackState, requests: readonly ScriptExportRequest[]): Promise<string | null> {
  for (const req of requests) if (!req.render && !isPdfRequest(req)) await ensureTargetLoaded(req.target);
  return loadedScopeIssue(model, requests);
}

/** `exportScopeIssue` once every format the requests name is loaded. */
function loadedScopeIssue(model: ModelPackState, requests: readonly ScriptExportRequest[]): string | null {
  return withModelStatePacks(model, () => {
    const targets = exportTargets();
    for (const req of requests) {
      if (req.render || req.scope.kind === "sheets") continue; // `pdfExportIssue` checks a sheet set.
      const def = req.target === "pdf" ? { label: "PDF", scopes: ["sheet"] as const } : targets.find((d) => d.id === req.target);
      const asked: ExportScopeKind = req.scope.kind;
      if (!def || def.scopes.some((scope) => scope === asked)) continue;
      const writes = req.target === "pdf" ? "requires a sheet scope" : `writes ${def.scopes.map((scope) => SCOPE_WORDS[scope].writes).join(" or ")}`;
      return `File request ${JSON.stringify(req.label)} can't be written: ${def.label} ${writes}, not ${SCOPE_WORDS[asked].asked}.`;
    }
    return null;
  });
}

/**
 * Default host-side exporter for `bim_run_script` (`ctx.export` / `documents.exportModel`).
 * Runs each queued export through `EXPORT_TARGET_POINT` (`glb`, `obj`, `stl`, `ifc`,
 * or any registered add-on export target), hashes the output, and invokes `opts.persist`
 * when supplied so the host can return a download link or local file path.
 *
 * A scope a format can't write is refused before the first file is built. Every
 * request is built before any is persisted, so any other refusal (an unknown
 * target, a sheet that isn't there) also stops the batch with no file written,
 * and the refusal's "Nothing was written" stays true (#800).
 */
export async function exportScriptRequests(
  model: ModelState,
  requests: readonly ScriptExportRequest[],
  opts: ExportScriptRequestsOptions = {},
): Promise<readonly ScriptExportedFile[]> {
  if (requests.length === 0) return [];
  // A batch of PDFs alone loads nothing, so it joins the print queue without waiting.
  const issue = pdfExportIssue(requests)
    ?? (requests.every(isPdfRequest) ? loadedScopeIssue(model, requests) : await exportScopeIssue(model, requests));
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
  const inputOf = (req: ScriptExportRequest): ExportTargetInput => ({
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
  });
  /** The batch's PDFs, drawn together at the first one so a renderer is sent the model once. */
  let printed: ExportedArtifact[] | undefined;
  const print = async (): Promise<ExportedArtifact[]> => {
    const jobs = requests.filter(isPdfRequest).map((req): PdfPrintJob => {
      const { model: _model, ...input } = inputOf(req);
      return { input, ...(req.scope.kind === "sheets" ? { sheetIds: req.scope.sheetIds } : {}) };
    });
    const sheets = jobs.reduce((n, job) => n + (job.sheetIds?.length ?? 1), 0);
    // A long set answers a tool call as a long render does: pending, then read back.
    reportLongCallProgress({ done: rendered / Math.max(1, renders), message: `Printing ${sheets} sheet${sheets === 1 ? "" : "s"} to PDF on the server.` });
    return [...await (opts.pdfPrinter ?? printPdfsHere)(shared, jobs, {
      ...(opts.loadBackgrounds ? { loadBackgrounds: opts.loadBackgrounds } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })];
  };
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
    if (isPdfRequest(req)) {
      printed ??= await print();
      const artifact = printed.shift();
      if (!artifact) throw new Error("A PDF is missing from the print. Nothing was written.");
      built.push({ req, artifact });
      continue;
    }
    await ensureTargetLoaded(req.target);
    built.push({ req, artifact: exportTo(req.target, inputOf(req)) });
  }
  // A printer may finish after cancellation, or another export in the batch
  // may take time. Check once before the first write, never between files.
  if (printed) requireActivePrint(opts.signal);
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
        // What the writer left out of the file, by kind, with why (IFC: views, sheets, types, decisions...).
        ...(artifact.row.skipped && artifact.row.skipped.length > 0 ? { skipped: artifact.row.skipped } : {}),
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
