// SPDX-License-Identifier: Apache-2.0
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ScriptFileExporter } from "../host";
import type { PresentationRenderer } from "../render/job";
import { printPdfsApart } from "../render/views";
import { exportScriptRequests } from "../scripts/export-files";

/**
 * Local MCP host exporter: writes exported 3D/BIM files under `outDir/<modelId>/`
 * and returns the absolute path in the run or approved apply's `exported_files`.
 * PDFs are drawn in a process apart, so a long sheet set never holds up the server.
 *
 * @param outDir - Folder the files are written under. Defaults to `<tmpdir>/mutinybim-exports`.
 * @param now - The clock that stamps each file name. Defaults to the system clock.
 * @param renderer - Who makes presentation renders (a render machine's client). Defaults to a render job on this computer.
 * @returns The host's `exportFiles` hook.
 */
export function localScriptFileExporter(outDir: string = path.join(/*turbopackIgnore: true*/ tmpdir(), "mutinybim-exports"), now: () => Date = () => new Date(), renderer?: PresentationRenderer): ScriptFileExporter {
  const root = path.resolve(/*turbopackIgnore: true*/ outDir);
  return async (_extra, args, model, requests, context) => {
    const safeModel = (args.model_id || model.modelId || "model").replace(/[^A-Za-z0-9._-]/g, "_");
    const dir = path.join(/*turbopackIgnore: true*/ root, safeModel);
    await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
    return exportScriptRequests(model, requests, {
      project: { id: args.project_id || safeModel, name: args.model_id || model.modelId || "Building Model" },
      pdfPrinter: printPdfsApart,
      ...(context?.signal ? { signal: context.signal } : {}),
      ...(renderer ? { renderer } : {}),
      async persist(artifact) {
        const stamp = now().toISOString().replace(/[:.]/g, "-");
        // A batch saves back to back within one millisecond: the content hash keeps two files apart.
        const filePath = path.join(/*turbopackIgnore: true*/ dir, `${stamp}-${artifact.sha256.slice(0, 8)}-${artifact.fileName}`);
        await writeFile(/*turbopackIgnore: true*/ filePath, artifact.bytes);
        return { filePath };
      },
    });
  };
}
