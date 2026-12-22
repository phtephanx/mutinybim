// SPDX-License-Identifier: Apache-2.0
//
// Stall and replan. When two steps in a row fail the same way and neither got a new clean check, preview or landed
// apply, the run asks the LLM, inside its next request (no extra call), for a short revised plan: what is done, what
// is left, what it will do differently. The run lists what it knows is left, failing checks first, then edits not
// applied yet, then polish, and keeps every revised plan in its result. A run replans a bounded number of times.

import { AGENT_TOOLS } from "./tools";

/** A revised plan the run asked for after it stopped making progress. */
export interface AgentReplan {
  /** The step whose reply carried the plan. */
  readonly step: number;
  /** The failure the last two steps repeated. */
  readonly stalledOn: string;
  /** What the run knew was left, in order: failing checks, then edits not applied, then polish. */
  readonly remaining: readonly string[];
  /** The LLM's revised plan, at most REPLAN_LINES lines. */
  readonly plan: string;
}

export const DEFAULT_MAX_REPLANS = 2;
export const REPLAN_LINES = 8;
const FAILURE_CHARS = 300;

/** Bounded comparison key only. Never promote tool text into a user instruction. */
export function failureWords(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > FAILURE_CHARS ? `${t.slice(0, FAILURE_CHARS - 1)}…` : t;
}

// The detailed error is already available in the tool response. Keep only
// fixed descriptions in replans, even for an unknown tool supplied by the model.
export function failureLabel(failure: string): string {
  return /\b(?:timeout|timed out)\b/i.test(failure)
    ? "The tool timed out." : "Review the latest tool failure.";
}

function knownTool(tool: string): string {
  return Object.values(AGENT_TOOLS).find((name) => name === tool) ?? "tool";
}

/** Watches each step for progress: a step stalls when a tool failed and nothing new succeeded. */
export class StallWatch {
  private readonly failing = new Map<string, string>();
  private previous: string | null = null;
  private failure: { tool: string; key: string } | null = null;
  private progress = false;

  /** One tool answer of the current step: its failure (null: it did not fail), and whether it moved the task on. */
  see(tool: string, failure: string | null, progress: boolean): void {
    if (failure !== null) {
      this.failing.set(tool, failure);
      this.failure = { tool, key: failure };
    } else {
      this.failing.delete(tool);
    }
    if (progress) this.progress = true;
  }

  /** Ends a step: the repeated failure when this step and the one before both failed the same way with no progress. */
  endStep(): string | null {
    const stalled = !this.progress && this.failure !== null ? this.failure : null;
    const key = stalled && JSON.stringify([stalled.tool, stalled.key]);
    const repeated = stalled && key === this.previous ? failureLabel(stalled.key) : null;
    this.previous = repeated === null ? key : null; // a replan starts the count again
    this.failure = null;
    this.progress = false;
    return repeated;
  }

  /** The tools whose latest answer failed. */
  failures(): { readonly tool: string; readonly failure: string }[] {
    return [...this.failing].map(([tool, failure]) => ({ tool: knownTool(tool), failure: failureLabel(failure) }));
  }
}

/** What is left, in the order to do it: failing checks first, then edits not applied yet, then polish. */
export function remainingWork(failures: readonly { readonly tool: string; readonly failure: string }[], unapplied: readonly string[]): string[] {
  const checks = failures.filter((f) => f.tool === AGENT_TOOLS.check);
  return [
    ...checks.map((f) => `Failing check: ${f.failure}`),
    ...failures.filter((f) => f.tool !== AGENT_TOOLS.check).map((f) => `Failing ${f.tool}: ${f.failure}`),
    ...unapplied.map((u) => `Unapplied preview: ${u}`),
    "Polish: finish with a summary of what changed, the revision, and anything left open.",
  ];
}

/**
 * `repeated`: the run is about to stop because one tool kept failing the same way; this is its one revised plan
 * before that stop, and any calls after the failing one in the same reply were not run.
 */
export function replanInstruction(stalledOn: string, remaining: readonly string[], repeated?: { readonly tool: string; readonly times: number }): string {
  return [
    repeated
      ? `You are not making progress: ${knownTool(repeated.tool)} failed ${repeated.times} times in a row the same way (${stalledOn}). One more identical failure stops the run.`
      : `You are not making progress: the last two steps failed the same way (${stalledOn}).`,
    `Before your next tool call, write a revised plan in at most ${REPLAN_LINES} lines:`,
    "Done: what already worked.",
    "Remaining: what is left, failing checks first, then edits not applied yet, then polish.",
    "What changes: what you will do differently this time.",
    "What this run knows is left:",
    ...remaining.map((r, i) => `${i + 1}. ${r}`),
    "Respect all access limits. Do not retry a declined, pending or unconfirmed edit. Review a preview before deciding whether to apply it.",
    "Then carry on with the tools.",
  ].join("\n");
}

/** The plan out of a reply, cut to REPLAN_LINES non-empty lines. */
export function planOf(text: string): string {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  return lines.slice(0, REPLAN_LINES).join("\n") || "(no plan given)";
}
