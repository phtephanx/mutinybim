// SPDX-License-Identifier: Apache-2.0
//
// The agent loop. The LLM writes kit scripts; the loop sends them through the existing core tools
// (bim_script_reference -> bim_check_output -> bim_run_script -> bim_apply_output) and gives the answers back, until
// the LLM answers without a tool call. The phases:
//
//   plan    one first call with tools defined but off (task class "plan"), so the prompt prefix stays cache-stable
//   work    calls of task class "script"; the call right after an apply answer is "review" (the LLM reads what landed)
//   limits  steps, and the router's token and money budgets, checked before every call; a spent budget stops the run
//           cleanly with what was done so far
//   done    the LLM answers without a tool call: that answer is the summary
//
// Every apply carries the run's AgentRun in its request `_meta`; the host's approval gate decides (see approval.ts).
// The loop never approves anything itself.

import { isLlmError, PLAIN_WORDS, type AiClient, type LlmMessage, type LlmReply, type LlmRequest, type Part, type Receipt, type TaskClass, type ToolSpec } from "@permitzip/bim-ai";
import { verificationOf, type AgentScript } from "./approval";
import { AGENT_RUN_META_KEY, type AgentRun } from "./provenance";
import type { AgentRunState } from "./state";
import { AGENT_TOOLS, type AgentTools, type ToolAnswer } from "./tools";

/** The task classes a run routes by; give the router a route for each, or a "default". */
export const AGENT_TASK_CLASSES = Object.freeze({ plan: "plan", script: "script", review: "review" } as const);

export const PLAN_INSTRUCTION =
  "Before you call a tool: in a few lines, say what you will change in the model, which kit functions you expect to use, and how you will know it worked. Then stop; you get the tools next.";

export function agentSystemPrompt(modelId: string): string {
  return `You change a MutinyBIM building model by writing TypeScript scripts with the kit, @permitzip/bim-script. \
The model to work on is "${modelId}"; pass it as model_id.

How to work:
1. Look things up with bim_script_reference: search first, then open the topic or example it points to. Copy the closest example.
2. Write one script (export default defineScript({ kind, reads, parameters, run })). Send it to bim_check_output as { script: { source } } and fix every finding.
3. Preview it with bim_run_script({ model_id, script }). Read the preview: steps, changes, reports.
4. To save it, call bim_apply_output with the preview's apply_with.args unchanged. A person, or MutinyBIM's own checks, decide whether it lands. If the answer is not "saved", it did not land: say so, and never claim it did.
5. When the task is done, or cannot be done, answer without calling a tool: what changed (or why nothing did), the revision, and anything left open.

Units in the kit are explicit (units.mm, units.m, units.ft). Level arguments are level ids from ctx.model.levels().`;
}

export interface AgentEvent {
  readonly type: "llm" | "tool" | "apply" | "text" | "stopped";
  readonly step: number;
  /** One line a person reads. */
  readonly line: string;
  readonly receipt?: Receipt;
  readonly tool?: string;
}

/** One apply the run asked for, with its outcome and the provenance it carried. */
export interface AgentApply {
  readonly step: number;
  readonly modelId: string;
  /** bim_apply_output's status: "saved", "not_approved", "stale_preview", ... */
  readonly status: string;
  readonly landed: boolean;
  readonly revision: number | null;
  readonly message: string | null;
  /** The approval mode and who said yes, when someone did. */
  readonly approvedBy: string | null;
  /** MutinyBIM's verdict on what landed, when the build reports one. */
  readonly verdict: string | null;
  readonly agentRun: AgentRun;
}

export interface AgentResult {
  /** done: the LLM finished; stopped: a limit or a cancel ended it; failed: an error did. */
  readonly status: "done" | "stopped" | "failed";
  readonly reason: "finished" | "budget" | "steps" | "aborted" | "refused" | "error";
  /** The LLM's final answer, or why the run ended. */
  readonly message: string;
  readonly steps: number;
  readonly applies: readonly AgentApply[];
  readonly toolCalls: readonly { readonly step: number; readonly name: string; readonly ok: boolean; readonly status: string | null }[];
  readonly receipts: readonly Receipt[];
  readonly agentRun: AgentRun;
}

export interface AgentOptions {
  readonly task: string;
  /** The building model the run works on. */
  readonly modelId: string;
  readonly ai: AiClient;
  readonly tools: AgentTools;
  readonly state: AgentRunState;
  /** LLM calls at most, the plan call included (default 24). */
  readonly maxSteps?: number;
  /** false: no plan call. */
  readonly plan?: boolean;
  /** Output tokens per LLM call at most (default 16,000; the profile may clamp it lower). Budgets count it in advance. */
  readonly maxOutputTokens?: number;
  /** Longest tool answer passed to the LLM, in characters (default 12,000). */
  readonly resultChars?: number;
  readonly signal?: AbortSignal;
  /** Live answer text only. Tool arguments and reasoning stay out of progress output. */
  readonly onText?: (delta: string) => void;
  readonly onEvent?: (event: AgentEvent) => void;
}

const DEFAULT_MAX_STEPS = 24;
const DEFAULT_RESULT_CHARS = 12_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 16_000;
const MAX_NUDGES = 2;
const CUT_KEEP = 1_000;

const user = (text: string): LlmMessage => ({ role: "user", parts: [{ type: "text", text }] });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[... ${text.length - max} more characters cut; ask the tool for less]`;
}

/** Shortens the older half of long tool answers when the context is full; the number cut (0: nothing left to cut). */
export function shortenToolResults(messages: LlmMessage[]): number {
  const long = messages.flatMap((m, i) => (m.role === "tool" && m.parts.some((p) => p.type === "tool-result" && p.output.length > 2 * CUT_KEEP) ? [i] : []));
  const cut = long.slice(0, Math.max(1, Math.floor(long.length / 2)));
  if (!long.length) return 0;
  for (const i of cut) {
    const m = messages[i] as LlmMessage;
    messages[i] = { role: "tool", parts: m.parts.map((p): Part => (p.type === "tool-result" && p.output.length > 2 * CUT_KEEP
      ? { ...p, output: `${p.output.slice(0, CUT_KEEP)}\n[... cut to save context; call the tool again if needed]` } : p)) };
  }
  return cut.length;
}

// Tool arguments are JSON. Object key order can change when a provider echoes the preview.
function sameArgs(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameArgs(v, b[i]));
  return isObject(a) && isObject(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && sameArgs(a[k], b[k]));
}

function valuesOf(args: Record<string, unknown>): AgentScript["values"] | undefined {
  const v = args.values;
  if (!isObject(v)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") out[k] = x;
  return out;
}

const statusOf = (a: ToolAnswer) => (typeof a.body.status === "string" ? a.body.status : null);

function toolLine(name: string, answer: ToolAnswer): string {
  const b = answer.body;
  if (name === AGENT_TOOLS.check) {
    const n = Array.isArray(b.findings) ? b.findings.length : 0;
    return `${name}: ${answer.isError ? "error" : n === 0 ? "clean" : `${n} finding${n === 1 ? "" : "s"}`}`;
  }
  if (name === AGENT_TOOLS.run) {
    const status = statusOf(answer) ?? (answer.isError ? "error" : "answered");
    const why = status !== "previewed" && status !== "reported" && typeof b.message === "string" ? `: ${b.message.slice(0, 300)}` : "";
    return `${name}: ${status}${typeof b.label === "string" ? ` (${b.label})` : ""}${why}`;
  }
  return `${name}: ${statusOf(answer) ?? (answer.isError ? "error" : "answered")}`;
}

/** Runs one task to its end. Never throws for an LLM or tool failure: the result says how the run ended. */
export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  const { ai, tools, state, modelId } = options;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const resultChars = options.resultChars ?? DEFAULT_RESULT_CHARS;
  const emit = (e: AgentEvent) => options.onEvent?.(e);
  const system = agentSystemPrompt(modelId);
  const messages: LlmMessage[] = [user(options.task)];
  const applies: AgentApply[] = [];
  const toolCalls: { step: number; name: string; ok: boolean; status: string | null }[] = [];
  const offered = new Set<string>();
  let specs: readonly ToolSpec[] = [];
  let steps = 0;
  let nudges = 0;
  let afterApply = false;
  let shortened = false;
  let preview: { args: Record<string, unknown>; script: AgentScript | null } | undefined;

  const end = (status: AgentResult["status"], reason: AgentResult["reason"], message: string): AgentResult => {
    if (status !== "done") emit({ type: "stopped", step: steps, line: message });
    return { status, reason, message, steps, applies, toolCalls, receipts: [...state.receipts], agentRun: state.agentRun() };
  };

  try {
    if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) return end("failed", "error", "maxSteps must be a positive whole number.");
    specs = await tools.list();
  } catch (err) {
    return end("failed", "error", `The tools could not be listed: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const s of specs) offered.add(s.name);

  /** One LLM call; an LlmError becomes the run's end. */
  async function call(task: TaskClass, extra: Pick<LlmRequest, "toolChoice"> & { readonly messages?: readonly LlmMessage[] } = {}): Promise<LlmReply | AgentResult> {
    for (;;) {
      if (options.signal?.aborted) return end("stopped", "aborted", "Stopped: the run was cancelled.");
      if (steps >= maxSteps) return end("stopped", "steps", `Stopped after ${steps} AI calls.`);
      steps++;
      try {
        const reply = await ai.complete({
          task, system, messages: extra.messages ?? messages, tools: specs, toolChoice: extra.toolChoice ?? "auto",
          maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          ...(options.signal ? { signal: options.signal } : {}), tag: { purpose: `agent:${task}`, runId: state.runId },
        }, options.onText);
        if (!state.receipts.some((r) => r.id === reply.receipt.id)) state.addReceipt(reply.receipt);
        const u = reply.usage;
        emit({ type: "llm", step: steps, receipt: reply.receipt,
          line: `${task}: ${reply.receipt.endpointId}/${reply.receipt.llmModel ?? reply.receipt.upstreamId}, ${(u.inputTokens ?? 0) + (u.outputTokens ?? 0)} tokens${reply.toolCalls.length ? `, calls ${reply.toolCalls.map((c) => c.name).join(", ")}` : ""}` });
        if (options.signal?.aborted) return end("stopped", "aborted", "Stopped: the run was cancelled.");
        if (reply.finish === "refused" || reply.finish === "content-filter") {
          return end("stopped", "refused", "The provider declined this request.");
        }
        return reply;
      } catch (err) {
        if (isLlmError(err) && err.kind === "context_overflow" && !shortened) {
          shortened = true;
          if (shortenToolResults(messages) > 0) continue;
        }
        if (isLlmError(err) && err.kind === "budget") return end("stopped", "budget", `Stopped: ${err.message}`);
        if (options.signal?.aborted || (isLlmError(err) && err.kind === "aborted")) return end("stopped", "aborted", "Stopped: the run was cancelled.");
        return end("failed", "error", `The AI call failed: ${isLlmError(err) ? PLAIN_WORDS[err.kind] : "Unexpected provider error."}`);
      }
    }
  }

  if (options.plan !== false && maxSteps > 1) {
    const reply = await call(AGENT_TASK_CLASSES.plan, { toolChoice: "none", messages: [...messages, user(PLAN_INSTRUCTION)] });
    if ("status" in reply) return reply;
    if (reply.text) emit({ type: "text", step: steps, line: reply.text });
    messages.push(user(PLAN_INSTRUCTION), { role: "assistant", parts: [{ type: "text", text: reply.text || "(no plan)" }] }, user("Go ahead."));
  }

  for (;;) {
    if (options.signal?.aborted) return end("stopped", "aborted", "Stopped: the run was cancelled.");
    if (steps >= maxSteps) return end("stopped", "steps", `Stopped after ${steps} AI calls, the most this run may make. ${applies.some((a) => a.landed) ? "Some edits landed; see applies." : "Nothing landed."}`);
    const reply = await call(afterApply ? AGENT_TASK_CLASSES.review : AGENT_TASK_CLASSES.script);
    if ("status" in reply) return reply;
    afterApply = false;
    messages.push(reply.message);

    if (!reply.toolCalls.length) {
      if (reply.text && reply.finish !== "length") {
        emit({ type: "text", step: steps, line: reply.text });
        return end("done", "finished", reply.text);
      }
      if (nudges >= MAX_NUDGES) return end("done", "finished", reply.text || "The AI stopped without a summary.");
      nudges++;
      messages.push(user(reply.finish === "length" ? "Your answer was cut off; continue where it stopped." : "Continue the task, and finish with your summary."));
      continue;
    }
    nudges = 0;

    const results: Part[] = [];
    for (const tc of reply.toolCalls) {
      if (options.signal?.aborted) return end("stopped", "aborted", "Stopped: the run was cancelled.");
      const args = isObject(tc.input) ? tc.input : null;
      let answer: ToolAnswer;
      if (!offered.has(tc.name)) {
        answer = { body: { message: `There is no tool ${tc.name} here. Use one of: ${[...offered].join(", ")}.` }, text: "", isError: true };
      } else if (!args) {
        answer = { body: { message: "The arguments are not a JSON object; send the call again." }, text: "", isError: true };
      } else if (args.model_id !== undefined && args.model_id !== modelId) {
        answer = { body: { message: "Only the model selected for this run is available." }, text: "", isError: true };
      } else if (tc.name === AGENT_TOOLS.apply && (!preview || !sameArgs(args, preview.args))) {
        answer = { body: { message: "Preview the script first, then send the latest apply_with.args unchanged." }, text: "", isError: true };
      } else {
        let meta: Record<string, unknown> | undefined;
        if (tc.name === AGENT_TOOLS.apply) {
          state.setPendingScript(preview?.script ?? null);
          preview = undefined;
          meta = { [AGENT_RUN_META_KEY]: state.agentRun() };
        }
        try {
          answer = await tools.call(tc.name, args, meta);
        } catch (err) {
          answer = { body: { message: `The tool call failed: ${err instanceof Error ? err.message : String(err)}` }, text: "", isError: true };
        } finally {
          if (tc.name === AGENT_TOOLS.apply) state.setPendingScript(null);
        }
        if (tc.name === AGENT_TOOLS.run || tc.name === AGENT_TOOLS.check) {
          const script = state.scriptFor(args.script, valuesOf(args));
          if (script && typeof answer.body.script_id === "string") state.rememberScript(answer.body.script_id, script);
          if (tc.name === AGENT_TOOLS.run) {
            const next = answer.body.apply_with;
            preview = !answer.isError && answer.body.status === "previewed" && isObject(next) && next.tool === AGENT_TOOLS.apply
              && isObject(next.args) && next.args.model_id === modelId ? { args: next.args, script } : undefined;
          }
        }
        if (tc.name === AGENT_TOOLS.apply) {
          const apply = recordApply(steps, args, answer, meta?.[AGENT_RUN_META_KEY] as AgentRun);
          applies.push(apply);
          afterApply = true;
          emit({ type: "apply", step: steps, tool: tc.name, line: applyLine(apply) });
        }
      }
      const status = statusOf(answer);
      toolCalls.push({ step: steps, name: tc.name, ok: !answer.isError, status });
      if (tc.name !== AGENT_TOOLS.apply) emit({ type: "tool", step: steps, tool: tc.name, line: toolLine(tc.name, answer) });
      const text = answer.text || JSON.stringify(answer.body);
      results.push({ type: "tool-result", callId: tc.id, output: clip(text, resultChars), ...(answer.isError ? { isError: true } : {}) });
    }
    messages.push({ role: "tool", parts: results });
  }

  function recordApply(step: number, args: Record<string, unknown>, answer: ToolAnswer, agentRun: AgentRun): AgentApply {
    const b = answer.body;
    const status = statusOf(answer) ?? (answer.isError ? "error" : "unknown");
    const landed = !answer.isError && status === "saved";
    const decision = state.decisions.at(-1);
    const approvedBy = landed && decision?.decision.approved ? `${decision.mode}:${decision.decision.by}` : null;
    const revision = typeof b.revision === "number" ? b.revision : typeof b.saved_revision === "number" ? b.saved_revision : null;
    return {
      step, modelId: typeof args.model_id === "string" ? args.model_id : modelId, status, landed, revision,
      message: typeof b.message === "string" ? b.message : null, approvedBy,
      verdict: verificationOf(b)?.verdict ?? null, agentRun,
    };
  }
}

function applyLine(a: AgentApply): string {
  if (!a.landed) return `apply: ${a.status}${a.message ? `: ${a.message}` : ""}`;
  return `apply: saved${a.revision !== null ? ` at Rev ${a.revision}` : ""}${a.approvedBy ? ` (approved by ${a.approvedBy})` : ""}${a.verdict ? `, verdict ${a.verdict}` : ""}`;
}
