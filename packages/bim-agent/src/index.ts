// SPDX-License-Identifier: Apache-2.0
//
// @permitzip/bim-agent: an agent loop over MutinyBIM's core tools. An LLM (through @permitzip/bim-ai) writes kit
// scripts; the loop checks, previews and applies them through the existing core tools, with an approval the host
// owns (a person, or MutinyBIM's checks on a rehearsal), receipts for every LLM call, and an AgentRun record on every
// apply. Layer 6, beside bim-mcp. Adds no MCP tool.

export {
  agentApprovalGate, approvalQuestion, askPerson, checksGated, DECLINED, EXPORTS_ASK, NO_VERIFICATION, NOBODY_TO_ASK, UNKNOWN_SCRIPT,
  verificationOf, type AgentApproval, type AgentDecision, type AgentScript, type ApplyRehearsal, type ApplyReview,
  type ApplyVerification, type PersonAsker, type Rehearsal,
} from "./approval";
export {
  AGENT_TASK_CLASSES, agentSystemPrompt, PLAN_INSTRUCTION, runAgent, shortenToolResults, type AgentApply, type AgentEvent,
  type AgentOptions, type AgentResult,
} from "./loop";
export { AGENT_RUN_META_KEY, agentRunFrom, agentRunOf, type AgentRun, type AgentRunCost, type AgentRunTokens } from "./provenance";
export { rehearseOnCopy, type BuildingModel, type CopyRehearsalOptions } from "./rehearsal";
export { createAgentRunState, type AgentRunState } from "./state";
export { AGENT_TOOLS, inProcessCoreTools, mcpClientTools, type AgentTools, type ToolAnswer } from "./tools";
export { agentAiClient, localRehearsal, startLocalAgent, type LocalAgent, type LocalAgentHostView, type LocalAgentOptions } from "./local";
