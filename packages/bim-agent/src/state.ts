// SPDX-License-Identifier: Apache-2.0
//
// What one agent run knows that its approval gate needs: the scripts it previewed (by the id bim_run_script gave
// back), the script of the apply being decided, the decisions taken, and the receipts of every LLM call.

import type { Receipt } from "@permitzip/bim-ai";
import type { AgentDecision, AgentScript } from "./approval";
import { agentRunFrom, type AgentRun } from "./provenance";

export interface AgentRunState {
  readonly runId: string;
  readonly agentName: string;
  /** Every LLM call's receipt, failures included, in order. */
  readonly receipts: readonly Receipt[];
  addReceipt(receipt: Receipt): void;
  /** Provenance for the run so far. */
  agentRun(): AgentRun;
  /** Remembers the script behind a preview id (a script sent once is then patched or applied by id). */
  rememberScript(scriptId: string, script: AgentScript): void;
  scriptFor(ref: unknown, values?: AgentScript["values"]): AgentScript | null;
  /** Set by the loop just before bim_apply_output; read by the approval gate during that call. */
  setPendingScript(script: AgentScript | null): void;
  pendingScript(): AgentScript | null;
  readonly decisions: readonly { readonly mode: string; readonly decision: AgentDecision }[];
  recordDecision(mode: string, decision: AgentDecision): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function defaultRunId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return `agent-${(c?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`).slice(0, 8)}`;
}

export function createAgentRunState(options: { readonly runId?: string; readonly agentName?: string } = {}): AgentRunState {
  const runId = options.runId ?? defaultRunId();
  const agentName = options.agentName ?? "MutinyBIM agent";
  const receipts: Receipt[] = [];
  const scripts = new Map<string, AgentScript>();
  const decisions: { mode: string; decision: AgentDecision }[] = [];
  let pending: AgentScript | null = null;

  /** A script reference as the tools take it: `{ source }`, `{ id }` or `{ id, replace: [{ old, new }] }`. */
  function scriptFor(ref: unknown, values?: AgentScript["values"]): AgentScript | null {
    if (!isObject(ref)) return null;
    const withValues = (source: string): AgentScript => ({ source, ...(values ? { values } : {}) });
    if (typeof ref.source === "string") return withValues(ref.source);
    if (typeof ref.id !== "string") return null;
    const known = scripts.get(ref.id);
    if (!known) return null;
    if (!Array.isArray(ref.replace)) return values ? { source: known.source, values } : known;
    let source = known.source;
    for (const patch of ref.replace) {
      if (!isObject(patch) || typeof patch.old !== "string" || typeof patch.new !== "string") return null;
      const at = source.indexOf(patch.old);
      if (at < 0 || source.indexOf(patch.old, at + 1) >= 0) return null; // the tool refuses an ambiguous patch too
      source = source.slice(0, at) + patch.new + source.slice(at + patch.old.length);
    }
    return withValues(source);
  }

  return {
    runId,
    agentName,
    receipts,
    addReceipt: (r) => { receipts.push(r); },
    agentRun: () => agentRunFrom(receipts, { runId, agentName }),
    rememberScript: (id, script) => { scripts.set(id, script); },
    scriptFor,
    setPendingScript: (script) => { pending = script; },
    pendingScript: () => pending,
    decisions,
    recordDecision: (mode, decision) => { decisions.push({ mode, decision }); },
  };
}
