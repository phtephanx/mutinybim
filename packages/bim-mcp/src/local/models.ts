import { branchModelId, type Interest } from "@permitzip/bim-kernel";
import { AgentSession, PROTOCOL_FEATURES, agentActor } from "@permitzip/bim-sync";
import { editResultBody, explain, failure, text } from "../answers";
import { editIdempotencyKey, type ResolveBimCaller } from "../caller";
import { approvalIoFromRequest, type ApprovalGate } from "../approvals";
import { withAreaSessionVia, interestOf } from "../area";
import {
  callerBranchKey,
  listSessionBranches,
  normalizeBranchModelArgs,
  resolveBranchTarget,
  type ActiveBranchStore,
} from "../branches";
import type { ModelAccess, ModelArgs } from "../host";
import type { LocalModelServer } from "./model-server";

export interface LocalModelAccessOptions {
  readonly server: LocalModelServer;
  /** The person this server runs for (their name on every change). */
  readonly person: string;
  /** This agent run (one per server start). */
  readonly runId: string;
  /** Refuse every edit (reads and previews still work). */
  readonly readOnly?: boolean;
  /** Loads the part geometry engine when a model has modeled parts (default: the open engine). */
  readonly partGeometry?: (session: AgentSession) => Promise<void>;
  /** Asked before every edit an add-on pack sends through the caller (absent: edits land as sent). */
  readonly approvals?: ApprovalGate;
  /** The agent's name on its changes and in the editor's list of who is here (default "Local agent"). */
  readonly agentName?: string;
  /** Optional per-caller active hosted branch map used when no explicit `branch` argument is supplied. */
  readonly activeBranches?: ActiveBranchStore;
}

export const LOCAL_AGENT_NAME = "Local agent";

export const READ_ONLY_REFUSAL = "This tool server is read-only (--read-only), so nothing was changed. Restart it without --read-only to edit.";

async function defaultPartGeometry(session: AgentSession): Promise<void> {
  const geometry = await import("@permitzip/bim-editor/contracts/bim/part-geometry");
  if (geometry.hasModeledParts(session.model())) await geometry.initPartGeometry();
}

/**
 * Model access for one person on their own computer: every session signs in
 * as an agent acting for them, every edit goes through the model server's
 * own commit path (saved, conflict, refused or not saved yet), and a
 * read-only server refuses edits before any model server contact.
 */
export function localModelAccess(options: LocalModelAccessOptions): ModelAccess {
  const partGeometry = options.partGeometry ?? defaultPartGeometry;
  const agentName = options.agentName ?? LOCAL_AGENT_NAME;
  // The model server acknowledges an idempotent retry as saved. Share the
  // artifact result between acknowledged retries within this host, not just
  // the model commit. Keep in-flight exports pinned until they finish.
  const pendingEffects = new Map<string, Promise<Record<string, unknown>>>();
  const completedEffects = new Map<string, Record<string, unknown>>();
  const openRaw = async <T>(modelId: string, interest: Interest | undefined, work: (s: AgentSession) => Promise<T>): Promise<T> => {
    options.server.assertModel?.(modelId);
    const s = await AgentSession.open({ url: options.server.url, token: options.server.token ?? "local", modelId, actor: agentActor(options.person, options.runId, agentName), interest, socketFactory: options.server.socketFactory });
    try {
      await partGeometry(s);
      return await work(s);
    } finally {
      s.close();
    }
  };
  const resolveSessionModelId = async (extra: unknown, args: ModelArgs): Promise<{ readonly baseModelId: string; readonly sessionModelId: string }> => {
    const norm = normalizeBranchModelArgs(args);
    const baseModelId = norm.model_id;
    options.server.assertModel?.(baseModelId);
    if (norm.branch !== undefined) {
      if (norm.branch.trim().toLowerCase() === "main") {
        return { baseModelId, sessionModelId: baseModelId };
      }
      const resolvedBranchId = await openRaw(baseModelId, undefined, async (probe) => {
        if (!probe.branchesAvailable()) {
          throw new Error(`This model server does not support hosted branches; cannot target branch "${norm.branch}".`);
        }
        const known = await listSessionBranches(probe);
        const resolved = resolveBranchTarget(known, norm.branch!);
        if (!resolved.ok) throw new Error(resolved.message);
        return resolved.branchId;
      });
      return {
        baseModelId,
        sessionModelId: resolvedBranchId ? branchModelId(baseModelId, resolvedBranchId) : baseModelId,
      };
    }
    const activeBranchId = options.activeBranches?.get(callerBranchKey(extra), baseModelId) ?? null;
    return {
      baseModelId,
      sessionModelId: activeBranchId ? branchModelId(baseModelId, activeBranchId) : baseModelId,
    };
  };
  const session = async <T>(extra: unknown, args: ModelArgs, interest: Interest | undefined, work: (s: AgentSession) => Promise<T>): Promise<T> => {
    const { sessionModelId } = await resolveSessionModelId(extra, args);
    return openRaw(sessionModelId, interest, work);
  };
  return {
    withModel: (extra, args, work) => session(extra, args, interestOf(args.level, args.zone), work),
    withArea: (extra, args, work) => withAreaSessionVia((interest, w) => session(extra, args, interest, w), args, work),
    async edit(tool, extra, args, editArgs, build, afterSave) {
      try {
        const norm = normalizeBranchModelArgs(args);
        if (options.readOnly) return { ...text({ status: "refused", code: "read_only", message: READ_ONLY_REFUSAL, element_ids: [], model_id: norm.model_id }), isError: true };
        return await withAreaSessionVia(
          (interest, w) => session(extra, norm, interest, w),
          norm,
          async (s) => {
            const base = norm.base_revision ?? s.revision();
            const sessionModelId = s.model().modelId;
            const idempotencyKey = editIdempotencyKey(options.runId, tool, { model_id: sessionModelId, args: editArgs }, base);
            const built = build(s.model(), idempotencyKey);
            if (!built.ok) {
              if (built.code) return { ...text({ status: "refused", code: built.code, message: built.message, element_ids: built.elementIds ?? [], model_id: sessionModelId }), isError: true };
              return failure(built.message);
            }
            if (built.command.type === "batch_edits" && built.command.expectedRevision !== undefined &&
                !s.upgradePolicy()(PROTOCOL_FEATURES.exactBatchRevision)) {
              return text({ status: "refused", code: "selection_context_unsupported", message: "This model server cannot apply an edit pinned to a saved revision yet. Nothing changed.", nothing_changed: true });
            }
            const result = await s.edit(built.command, { idempotencyKey, baseRevision: base });
            let followUp: Record<string, unknown> = {};
            if (result.status === "saved" && afterSave) {
              const prior = completedEffects.get(idempotencyKey);
              if (prior) {
                followUp = prior;
              } else {
                let effect = pendingEffects.get(idempotencyKey);
                if (!effect) {
                  effect = Promise.resolve().then(() => afterSave(result, options.server.readSavedFile)).catch((error: unknown) =>
                    // An artifact error cannot turn an already committed edit into a reported refusal.
                    ({ export_note: `The edit was saved, but file export did not finish: ${error instanceof Error ? error.message : String(error)}` }),
                  ).then((fields) => {
                    completedEffects.set(idempotencyKey, fields);
                    if (completedEffects.size > 32) completedEffects.delete(completedEffects.keys().next().value!);
                    pendingEffects.delete(idempotencyKey);
                    return fields;
                  });
                  pendingEffects.set(idempotencyKey, effect);
                }
                followUp = await effect;
              }
            }
            return text({ ...editResultBody(result, sessionModelId), command: built.command.type, ...followUp });
          },
        );
      } catch (err) {
        return explain(err, tool);
      }
    },
  };
}

/**
 * The caller every add-on pack works through on this computer: the person
 * running the server, one agent run, sessions on the local model server. A
 * read-only server refuses a write before any model server contact.
 */
export function localCaller(options: LocalModelAccessOptions): ResolveBimCaller {
  const partGeometry = options.partGeometry ?? defaultPartGeometry;
  const agentName = options.agentName ?? LOCAL_AGENT_NAME;
  return async (extra, projectId, write) => {
    if (write && options.readOnly) throw new Error(READ_ONLY_REFUSAL);
    return {
      userId: options.person,
      runId: options.runId,
      agentName,
      async open(modelId, interest) {
        options.server.assertModel?.(modelId);
        const s = await AgentSession.open({ url: options.server.url, token: options.server.token ?? "local", modelId, actor: agentActor(options.person, options.runId, agentName), interest, socketFactory: options.server.socketFactory });
        try {
          await partGeometry(s);
        } catch (err) {
          s.close();
          throw err;
        }
        const gate = options.approvals;
        if (!gate) return s;
        // Every edit through this session asks the person first, whichever pack tool sends it.
        const send = s.edit.bind(s);
        s.edit = async (command, opts) => {
          const decision = await gate.decide(extra, { tool: command.type, projectId, modelId, summary: `make the edit "${command.type}" in model ${modelId}`, tier: "ask_every_time" }, approvalIoFromRequest(extra));
          if (decision.approved) return send(command, opts);
          return { status: "refused", code: "not_approved", message: decision.message.replace(/^Not applied: /, "").replace(/ Nothing changed\.$/, ""), elementIds: [], latestRevision: s.revision() };
        };
        return s;
      },
    };
  };
}
