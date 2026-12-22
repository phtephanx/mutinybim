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
  AGENT_TASK_CLASSES, agentSystemPrompt, CUT_OFF_CALLS, DIGEST_HEAD, overstatesSaves, PLAN_INSTRUCTION, runAgent, savedOutcome, shortenToolResults, toolData, toolResultText, trimContext, type AgentApply, type AgentEvent,
  type AgentOptions, type AgentResult,
} from "./loop";
export { DEFAULT_MAX_REPLANS, REPLAN_LINES, remainingWork, type AgentReplan } from "./replan";
export {
  applyEvidence, outcomeLine, READ_BACK_MAX_IDS, READ_BACK_MAX_PAGES, READ_BACK_TIMEOUT_MS, READ_BACK_TOOL, readBackOutcome, type AgentOutcome, type AgentReadBack, type ApplyEvidence,
} from "./outcome";
export {
  DEFAULT_KEEP_BYTES, KeptAnswers, mayBeReadRequest, READ_INSTRUCTION, readGate, readKept, readRequestsIn, READS_USED_UP, type ReadRequest,
} from "./kept";
export { problemNote, redactSecrets, SAME_ERROR_LIMIT, type AgentProblem } from "./problems";
export {
  DEFAULT_HISTORY_BYTES, DEFAULT_MAX_HISTORY_SEARCHES, HISTORY_INSTRUCTION, HISTORY_SEARCHES_USED_UP, historySearchesIn, mayBeHistorySearch, TrimmedHistory,
} from "./history";
export { CHARS_PER_TOKEN, DEFAULT_PROMPT_GROWTH_RATIO, messagesChars, PromptWatch, type AgentPromptSize, type PromptGrowthAlert } from "./prompt-size";
export { AGENT_RUN_META_KEY, agentRunFrom, agentRunOf, type AgentRun, type AgentRunCost, type AgentRunTokens } from "./provenance";
export { rehearseOnCopy, type BuildingModel, type CopyRehearsalOptions } from "./rehearsal";
export { createAgentRunState, type AgentRunState } from "./state";
export { AGENT_TOOLS, inProcessCoreTools, mcpClientTools, type AgentTools, type ToolAnswer } from "./tools";
export { agentAiClient, localRehearsal, startLocalAgent, type LocalAgent, type LocalAgentHostView, type LocalAgentOptions } from "./local";
