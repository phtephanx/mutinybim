// SPDX-License-Identifier: Apache-2.0
/** A built-in script for Web's reference metadata. The sandbox never gets storage access. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "@permitzip/bim-kernel";
import { approvalIoFromRequest, type ApprovalGate } from "@permitzip/bim-mcp";
import { ifcReference } from "@permitzip/bim-script/model-files";
import type { ModelAccess, UserRow } from "./db";
import type { ifcReferences } from "./ifc-references";

export interface PlacementHost {
  references: Pick<ReturnType<typeof ifcReferences>, "panel" | "change">;
  allow(user: string): boolean;
}
interface Context extends PlacementHost {
  projectId: string;
  person: UserRow;
  grantId: string;
  runId: string;
  approvals: ApprovalGate;
  access(model: string): Promise<ModelAccess | null>;
  revision(model: string): Promise<number | undefined>;
}
export const placementHelp = 'For linked IFC placement use bim_script_reference({topic:"ifc-placement"}).';
const script = { key: "host.ifc-placement", version: "1" };
const target = { model_id: "<native web model id>", branch: "main", script };
const help = {
  script, check: { tool: "bim_check_output", args: target },
  list: { tool: "bim_run_script", args: target },
  preview: { tool: "bim_run_script", args: { ...target, values: {
    referenceId: "<referenceId>", expectedVersionId: "<currentVersionId>", expectedReferenceRevision: 1,
    x: 0, y: 0, z: 0, rotationDeg: 0,
  } } },
  instructions: "List first. Use the exact IDs and referenceRevision returned. Supply absolute translations in metres and rotation in degrees about +Z at file origin, then translate. Show the before/after and send apply_with.args unchanged to bim_apply_output for human approval. This changes the shared reference for everyone. Update file on the same link retains placement. Verify alignment again if the new file origin changed.",
};
const values = ifcReference.shape.adjustment.extend({
  referenceId: z.uuid(), expectedVersionId: z.uuid(), expectedReferenceRevision: z.int().nonnegative(),
}).strict();
const reply = (body: object, isError = false) => ({ isError, content: [{ type: "text", text: JSON.stringify(body) }] });
const refuse = (message: string) => reply({ status: "refused", message, nothing_changed: true }, true);
const stale = "The model, link, file, placement or approved arguments changed. List and preview again.";
const unavailable = "An accessible native Web model on branch main is required.";
const keyOf = z.object({ script: z.object({ key: z.string() }) });
const request = z.object({
  project_id: z.string().optional(), model_id: z.string().regex(/^[a-z0-9-]+$/), branch: z.literal("main"),
  script: z.object({ key: z.literal(script.key), version: z.literal(script.version) }), values: values.optional(),
}).strict();

export function placementScript(ctx: Context) {
  const { person, grantId, runId, references, projectId } = ctx;
  async function run(tool: string, args: unknown, extra: unknown) {
    const apply = tool === "bim_apply_output";
    // Apply is compared in full to the reconstructed envelope below.
    const parsed = (apply ? request.strip() : request).safeParse(args);
    if (!parsed.success || (parsed.data.project_id && !["local", projectId].includes(parsed.data.project_id))) {
      return refuse("Check Main, script version, link IDs, reference revision and absolute placement values. " + placementHelp);
    }
    const { model_id: model, values: proposed } = parsed.data;
    const access = await ctx.access(model);
    if (!access) return refuse(unavailable);
    if (tool === "bim_check_output") return reply({ ok: true, ...help });
    const canEdit = access !== "view";
    if (apply && !proposed) return refuse("Use the exact apply_with.args from the preview.");
    if (proposed && !canEdit) return refuse("This link is view-only.");
    const panel = await references.panel(model, canEdit);
    if (await ctx.access(model) !== access) return refuse(unavailable);
    const active = panel.references.filter(r => r.versions.some(v => v.id === r.currentVersionId));
    if (!proposed) return reply({ canEdit, references: active.map(r => ({
      referenceId: r.id, label: r.label, disciplines: r.disciplines, currentVersionId: r.currentVersionId,
      referenceRevision: r.referenceRevision, adjustment: r.adjustment,
    })), instructions: help.instructions });
    const { referenceId, expectedVersionId, expectedReferenceRevision, ...after } = proposed;
    const ref = active.find(r => r.id === referenceId);
    if (!ref || ref.currentVersionId !== expectedVersionId || ref.referenceRevision !== expectedReferenceRevision) return refuse(stale);
    const before = ref.adjustment;
    if (canonicalJson(before) === canonicalJson(after)) return refuse("This link already has that placement.");
    const revision = await ctx.revision(model);
    if (revision === undefined || await ctx.access(model) !== access) return refuse(unavailable);
    const envelope = {
      project_id: projectId, model_id: model, branch: "main", script, values: proposed,
      base_revision: revision, label: "Adjust shared IFC placement", steps: 1,
      changes: { creates: 0, edits: 1, deletes: 0 }, approval: "ask_every_time",
    };
    const hash = "sha256:" + createHash("sha256").update(canonicalJson({
      envelope, before, grantId, runId, userId: person.id,
    })).digest("hex");
    const expected = { ...envelope, output_hash: hash };
    const summary = "Adjust shared IFC placement for link " + referenceId;
    const reasons = ["Version " + expectedVersionId + ". Absolute XYZ in metres and rotation about +Z in degrees.",
      "From " + JSON.stringify(before) + " to " + JSON.stringify(after) + ". Update file retains this placement."];
    if (!apply) return reply({ status: "preview", summary, reasons, before, after, nothing_changed: true,
      apply_with: { tool: "bim_apply_output", args: expected } });
    if (canonicalJson(args) !== canonicalJson(expected)) return refuse(stale);
    const decision = await ctx.approvals.decide(extra, {
      tool, projectId, modelId: model, summary, reasons, tier: "ask_every_time", previewBinding: hash,
      outputEvidence: { baseRevision: revision, previewHash: hash, outputHash: hash },
    }, approvalIoFromRequest(extra));
    if (!decision.approved) return refuse(decision.message);
    // The native revision read can outlast a revoked grant or model share.
    // Check before reading and again before the link service may write.
    const allowed = async () => await ctx.access(model) === access &&
      await ctx.revision(model) === revision && await ctx.access(model) === access;
    if (!await allowed()) return refuse(stale);
    if (!ctx.allow(person.id)) return refuse("Wait before changing another link.");
    const unconfirmed = () => reply({ status: "not_saved_yet", message: "Could not confirm placement. List links again before retrying." }, true);
    try {
      const saved = await references.change(model, person.id, person.display_name,
        { action: "update", referenceId, patch: { adjustment: after } }, allowed, ref);
      if (!saved) return refuse(stale);
      if (!await ctx.access(model)) return unconfirmed();
      const now = (await references.panel(model, true)).references.find(r => r.id === referenceId);
      if (!now || now.currentVersionId !== expectedVersionId || canonicalJson(now.adjustment) !== canonicalJson(after) ||
          !await ctx.access(model)) return unconfirmed();
      return reply({ status: "saved", referenceId, currentVersionId: expectedVersionId, adjustment: after,
        referenceRevision: now.referenceRevision, message: "Reload the linked model to see its updated placement." });
    } catch {
      return unconfirmed();
    }
  }
  // Only this reserved key is intercepted. All other scripts use the normal runner.
  return (tool: string, args: unknown, extra: unknown) => {
    if (tool === "bim_script_reference") {
      const lookup = z.object({ topic: z.string().optional(), search: z.string().optional() }).strict().safeParse(args);
      if (lookup.success && /^(?:host\.)?ifc[- ]placement$/i.test(lookup.data.topic ?? lookup.data.search ?? "")) return reply(help);
    }
    if (["bim_check_output", "bim_run_script", "bim_apply_output"].includes(tool) &&
        keyOf.safeParse(args).data?.script.key === script.key) return run(tool, args, extra);
    return undefined;
  };
}
