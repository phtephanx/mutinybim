// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { isReferencePlan, linkedGlobalIdSchema, MAX_REFERENCE_HIDDEN_ELEMENTS, modelLevels, type ModelState, type ReferenceDiscipline, type ReferencePlan, type SheetReference, type ViewElement } from "@permitzip/bim-kernel";
import { backgroundCutFor, sheetReferenceOf } from "@permitzip/bim-editor/contracts/building-model/view-background-request";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { packagePlanWorker } from "./ifc-plan-package";
import { matchesRegistration } from "./ifc-surfaces";
import type { HostedUploads } from "./uploads";

const mm = z.number().min(-1e8).max(1e8);
const level = z.string().min(1).max(240);
const request = z.object({
  kind: z.literal("plan"), level, levelElevationMm: mm.optional(), cutHeightMm: mm,
  topAboveLevelMm: mm.optional(), lowestAboveLevelMm: mm.optional(),
  lookingUp: z.boolean().optional(), underlayBelow: z.boolean().optional(),
  hiddenLines: z.boolean().optional(), minObjectMm: mm.nonnegative().optional(),
  detailLevel: z.enum(["coarse", "medium", "fine"]).optional(),
  linkedStoreys: z.record(z.string().max(128), level).optional(),
  excludeReferenceIds: z.array(z.string().max(128)).max(64).optional(),
  hiddenElements: z.record(z.string().max(128), z.array(linkedGlobalIdSchema).max(MAX_REFERENCE_HIDDEN_ELEMENTS))
    .refine(r => Object.keys(r).length <= 64, "At most 64 linked models.").optional(),
}).strict();
export type CutInput = {
  id: string; label: string; discipline: ReferenceDiscipline;
  placement: number[][] | null; cut: z.infer<typeof request>;
};
type Skipped = { referenceId: string; label: string; reason: string; levelChoice?: { linkId: string; level: string; options: string[] } };
type Drawn = { label: string; plan: ReferencePlan };
type WorkerFailure = { failure: "frame" | "cut" };
// Only these fixed strings may cross the worker boundary. Never forward subprocess errors.
const planMessages = {
  frame: "Could not verify the linked IFC placement. Check its units, levels and placed geometry.",
  cut: "Could not cut the linked IFC plan. Check the storey and view range.",
  busy: "The linked plan renderer is busy. Wait for a running cut to finish and retry.",
  count: "Plan rendering supports up to 8 linked IFC files per model. Review the active links.",
  bytes: "The visible IFC files exceed 150 MiB for this plan. Hide unneeded links in the view and retry.",
  output: "The linked plan worker reached its output limit. Reduce the linked detail or view range and retry.",
  timeout: "The linked plan worker reached its time limit. Reduce the linked detail or view range and retry.",
};
export class PlanCutFailure extends Error {
  constructor(phase: keyof typeof planMessages) {
    super(planMessages[phase]);
  }
}
type Allowed = () => Promise<boolean>;
const imageWorker = fileURLToPath(new URL("./ifc-plan-worker.mjs", import.meta.url));

/** Cut the current source, never a caller-selected object or a box from the clash index. */
export function hostedPlans(list: (model: string) => Promise<readonly IfcReference[]>,
  uploads: Pick<HostedUploads, "find" | "open">, placement: (a: IfcReference["adjustment"]) => number[][] | null) {
  let active = 0;
  return async (model: string, input: unknown, allowed: Allowed, expected?: readonly string[]) => {
    const cut = request.parse(input);
    if (!await allowed()) throw new Error("Plan unavailable.");
    if (active >= 2) throw new PlanCutFailure("busy");
    const refs = await list(model);
    if (expected && !matchesRegistration(model, refs, expected)) throw new Error("Plan changed.");
    if (refs.length > 8 || active >= 2) {
      if (!await allowed()) throw new Error("Plan unavailable.");
      throw new PlanCutFailure(refs.length > 8 ? "count" : "busy");
    }
    active++;
    try {
      const backgrounds: Drawn[] = [], skipped: Skipped[] = [];
      let failure: keyof typeof planMessages | undefined;
      // Admit the entire visible cut before opening any source. A worker on an
      // earlier link must not hide a known aggregate limit or do needless work.
      const visible = refs.filter(ref => !cut.excludeReferenceIds?.includes(ref.id)).map(ref => {
        const v = ref.versions.find(v => v.id === ref.currentVersionId);
        if (!v) throw new Error("Plan unavailable.");
        return { ref, v };
      });
      if (visible.reduce((sum, { v }) => sum + v.bytes, 0) > 150 * 1024 ** 2) failure = "bytes";
      for (const { ref, v } of visible) {
        if (failure) break;
        if (!await allowed()) throw new Error("Plan unavailable.");
        const upload = await uploads.find(model, v.fileId);
        if (!upload?.committed || upload.category !== "ifc" || upload.model_id !== model || upload.id !== v.fileId || upload.size_bytes !== v.bytes)
          throw new Error("Missing IFC.");
        const folder = await mkdtemp(join(tmpdir(), "mutiny-plan-"));
        try {
          const file = join(folder, "model.ifc");
          const source = await uploads.open(upload);
          if (!source) throw new Error("Missing IFC.");
          await pipeline(Readable.fromWeb(source.body as NodeReadableStream<Uint8Array>), createWriteStream(file, { flags: "wx" }));
          if ((await stat(file)).size !== v.bytes || !await allowed()) throw new Error("Plan unavailable.");
          const discipline = ref.disciplines[0] ?? "other";
          const spec: CutInput = { id: ref.id, label: ref.label, cut, placement: placement(ref.adjustment),
            discipline };
          const worker = existsSync(imageWorker) ? imageWorker : await packagePlanWorker(folder);
          const output = await promisify(execFile)(process.execPath,
            ["--max-old-space-size=1536", worker, file, JSON.stringify(spec)], {
              timeout: 45000, killSignal: "SIGKILL", maxBuffer: 12 * 1024 ** 2, env: { PATH: process.env.PATH, TMPDIR: folder },
            }).catch((error: unknown) => {
              if (error instanceof Error && "code" in error && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "output" as const;
              if (error instanceof Error && "killed" in error && error.killed && "signal" in error && error.signal === "SIGKILL") return "timeout" as const;
              throw error;
            });
          if (typeof output === "string") { failure = output; break; }
          const result = JSON.parse(output.stdout) as Drawn | Skipped | WorkerFailure;
          if ("failure" in result) { failure = result.failure; break; }
          if ("plan" in result) {
            if (!isReferencePlan(result.plan) || result.plan.id !== ref.id) throw new Error("Invalid drawing.");
            backgrounds.push(result);
          } else skipped.push(result);
        } finally { await rm(folder, { recursive: true, force: true }); }
      }
      if (!await allowed() || JSON.stringify(refs) !== JSON.stringify(await list(model)) || !await allowed()) throw new Error("Plan changed.");
      if (failure) throw new PlanCutFailure(failure);
      return { backgrounds, skipped };
    } finally { active--; }
  };
}

export type HostedPlans = ReturnType<typeof hostedPlans>;
export async function scriptPlans(model: ModelState, views: readonly ViewElement[], read: HostedPlans, allowed: Allowed) {
  const result: Record<string, readonly SheetReference[]> = {};
  const levels = modelLevels(model);
  const byCut = new Map<string, readonly SheetReference[]>();
  for (const view of views) {
    const cut = backgroundCutFor(view, levels, [], { elements: model.elements });
    if (cut?.kind !== "plan") continue;
    const key = JSON.stringify(cut);
    if (!byCut.has(key)) {
      if (byCut.size >= 8) throw new Error("Render fewer linked plans together.");
      // Process failures can include the command line, local paths and user-supplied linked file labels.
      const answer = await read(model.modelId, cut, allowed).catch((error: unknown) => {
        if (error instanceof PlanCutFailure) throw error;
        throw new Error("The linked plan is unavailable. Check access and the current IFC revision before retrying.");
      });
      if (answer.skipped.length) throw new Error("Choose a linked storey in view properties before rendering.");
      byCut.set(key, answer.backgrounds.map(b => sheetReferenceOf(b.plan)));
    }
    result[view.id] = byCut.get(key)!;
  }
  return result;
}
