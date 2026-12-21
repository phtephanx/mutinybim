// SPDX-License-Identifier: Apache-2.0
//
// An agent on this computer: bim-mcp's open local host (a running model server, or one in memory), with its approval
// gate replaced by the run's own (askPerson or checksGated), and the core tools linked in process. Used by
// `mutiny agent` and by the tests.

import { createAiClient, type AiClient, type AiClientOptions } from "@permitzip/bim-ai";
import { createLocalHost, LOCAL_RUNS_WHERE, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { agentApprovalGate, type AgentApproval, type ApplyRehearsal } from "./approval";
import { rehearseOnCopy } from "./rehearsal";
import { createAgentRunState, type AgentRunState } from "./state";
import { inProcessCoreTools, type AgentTools } from "./tools";

export interface LocalAgentOptions {
  /** The model server the tools edit through (`remoteModelServer(url, [modelId])`, or one in memory). */
  readonly server: LocalModelServer;
  /** The checkout holding `packages/` (the local script runner bundles from it). */
  readonly repoRoot: string;
  /** Who the run acts for (their name on every change). */
  readonly person?: string;
  /** Who decides each apply. Pick `askPerson(...)` or `checksGated(localRehearsal(...))`. */
  readonly approval: (host: LocalAgentHostView) => AgentApproval;
  readonly runId?: string;
  readonly agentName?: string;
}

/** What an approval may use from the local host: its model reads, for a rehearsal's copy of the model. */
export interface LocalAgentHostView {
  readonly repoRoot: string;
  readonly withModel: ReturnType<typeof createLocalHost>["withModel"];
}

export interface LocalAgent {
  readonly tools: AgentTools;
  readonly state: AgentRunState;
  readonly approval: AgentApproval;
  close(): Promise<void>;
}

/** The checks-mode rehearsal for a local host: a copy of the model as the host reads it now. */
export function localRehearsal(host: LocalAgentHostView): ApplyRehearsal {
  return rehearseOnCopy({
    repoRoot: host.repoRoot,
    readHead: (review) => host.withModel(review.extra, { project_id: review.proposal.projectId, model_id: review.proposal.modelId ?? "" }, async (session) => session.model()),
  });
}

export async function startLocalAgent(options: LocalAgentOptions): Promise<LocalAgent> {
  const state = createAgentRunState({ ...(options.runId ? { runId: options.runId } : {}), ...(options.agentName ? { agentName: options.agentName } : {}) });
  const host = createLocalHost({ server: options.server, repoRoot: options.repoRoot, ...(options.person ? { person: options.person } : {}) });
  const approval = options.approval({ repoRoot: options.repoRoot, withModel: host.withModel });
  try {
    const tools = await inProcessCoreTools({ ...host, approvals: agentApprovalGate(approval, state) }, {
      runsWhere: LOCAL_RUNS_WHERE,
      instructions: `Approvals: this host's agent run decides each apply (${approval.mode === "checks" ? "MutinyBIM's checks on a rehearsal" : "the person is asked"}).`,
    });
    return {
      tools, state, approval,
      async close() {
        try { await tools.close(); } finally { host.dispose(); }
      },
    };
  } catch (err) {
    host.dispose();
    throw err;
  }
}

/** A bim-ai client whose every receipt (failures included) goes into the run's state. */
export function agentAiClient(options: AiClientOptions, state: AgentRunState): AiClient {
  return createAiClient({
    ...options,
    onReceipt: (receipt) => {
      state.addReceipt(receipt);
      options.onReceipt?.(receipt);
    },
  });
}
