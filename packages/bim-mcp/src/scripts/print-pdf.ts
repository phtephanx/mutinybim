// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { buildSheetSceneFor, sheetViewports, type ModelState, type Sheet, type ViewBackgrounds, type ViewElement } from "@permitzip/bim-kernel";
import { describeExport, type ExportTargetInput, type ExportedArtifact } from "@permitzip/bim-kernel/formats";

/**
 * The PDFs a script exports: one saved sheet, or an ordered set. Reading what
 * a PDF needs (`printBackgrounds`, the host's authorized linked cuts) is apart
 * from drawing it (`printPdf`), so a server can read here, where the caller's
 * access is checked, and draw in a process of its own (`../render/views`).
 */

export const PDF_STOPPED = "The PDF was stopped: nobody was waiting for it any more. Nothing was written.";

export function requireActivePrint(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error(PDF_STOPPED);
}

/** One PDF to print: an export's settings without its model, which travels once for the batch. */
export interface PdfPrintJob {
  readonly input: Omit<ExportTargetInput, "model">;
  /** An ordered set's sheets. Absent: the one sheet `input.scope` names. */
  readonly sheetIds?: readonly string[];
}

export interface PrintPdfsOptions {
  readonly loadBackgrounds?: (views: readonly ViewElement[], signal?: AbortSignal) => Promise<ViewBackgrounds>;
  readonly signal?: AbortSignal;
}

/** Prints every job, in order, or rejects with none. */
export type PdfPrinter = (model: ModelState, jobs: readonly PdfPrintJob[], opts?: PrintPdfsOptions) => Promise<readonly ExportedArtifact[]>;

function sheetsOf(model: ModelState, { input, sheetIds }: PdfPrintJob): readonly Sheet[] {
  if (!sheetIds && input.scope.kind !== "sheet") throw new Error("PDF requires a sheet scope. Nothing was written.");
  const ids = sheetIds ?? (input.scope.kind === "sheet" ? [input.scope.sheetId] : []);
  return ids.map((id) => {
    const sheet = model.elements[id];
    if (!sheet || sheet.kind !== "sheet" || sheet.deleted) throw new Error(sheetIds ? "Choose existing sheets. Nothing was written." : "Choose an existing sheet. Nothing was written.");
    return sheet;
  });
}

const viewsOn = (model: ModelState, sheets: readonly Sheet[]) => sheets.flatMap((sheet) => sheetViewports(model, sheet).map(({ view }) => view));

/** The linked plans one PDF shows, from the host's loader. Refuses a sheet that isn't there before anything is read. */
export async function printBackgrounds(model: ModelState, job: PdfPrintJob, load: PrintPdfsOptions["loadBackgrounds"], signal?: AbortSignal): Promise<ViewBackgrounds | undefined> {
  requireActivePrint(signal);
  const views = viewsOn(model, sheetsOf(model, job));
  const backgrounds = await load?.(job.sheetIds ? [...new Map(views.map((view) => [view.id, view])).values()] : views, signal);
  // A loader can outlive a cancelled turn. Don't start the next read or draw.
  requireActivePrint(signal);
  return backgrounds;
}

/** Draws one PDF. The same model, job and backgrounds give the same bytes in any process. */
export function printPdf(model: ModelState, job: PdfPrintJob, backgrounds: ViewBackgrounds | undefined): Promise<ExportedArtifact> {
  const input: ExportTargetInput = { ...job.input, model };
  const sheets = sheetsOf(model, job);
  const counts = { sheets: sheets.length, viewports: viewsOn(model, sheets).length, linkedPlans: Object.values(backgrounds ?? {}).filter((r) => r.length > 0).length };
  const [sheet] = sheets;
  if (job.sheetIds) return printSheetSet(input, job.sheetIds, backgrounds, counts);
  if (!sheet) throw new Error("Choose an existing sheet. Nothing was written.");
  return printSheet(input, sheet, backgrounds, counts);
}

type Counts = Readonly<Record<string, number>>;

/** Reuse the drawing-set printer, with only the explicitly requested saved sheets and their authorized cuts. */
async function printSheetSet(input: ExportTargetInput, ids: readonly string[], backgrounds: ViewBackgrounds | undefined, counts: Counts): Promise<ExportedArtifact> {
  const { model, project } = input;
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
    counts,
  });
}

/** The printer loads fonts asynchronously. Keep this I/O outside the kernel writers. */
async function printSheet(input: ExportTargetInput, sheet: Sheet, backgrounds: ViewBackgrounds | undefined, counts: Counts): Promise<ExportedArtifact> {
  const { model } = input;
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
    counts,
  });
}

/** Prints in this process, on the calling thread: for a command line or a test, never a server with others to answer. */
export const printPdfsHere: PdfPrinter = async (model, jobs, opts = {}) => {
  const made: ExportedArtifact[] = [];
  for (const job of jobs) made.push(await printPdf(model, job, await printBackgrounds(model, job, opts.loadBackgrounds, opts.signal)));
  return made;
};
