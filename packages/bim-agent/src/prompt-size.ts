// SPDX-License-Identifier: Apache-2.0
//
// Prompt size per call. Every LLM call sends the whole prompt again: the system prompt, the tool definitions and the
// entire conversation so far (the provider keeps nothing between calls). The run records that size for each call and
// warns once when it grows past a threshold, so a person sees a run that is getting expensive, and the LLM is told,
// once, to ask the tools for less. Sizes are characters; tokens are estimated at four characters a token.

import type { LlmMessage, Part, ToolSpec } from "@permitzip/bim-ai";

/** Default alert: the prompt grew to this many times the first call's. */
export const DEFAULT_PROMPT_GROWTH_RATIO = 3;
/** The estimate the sizes use: characters per token. */
export const CHARS_PER_TOKEN = 4;

export interface PromptGrowthAlert {
  /** Warn when a call's prompt is at least this many times the first call's (above 1; default 3). */
  readonly ratio?: number;
  /** Warn as well when a call's prompt reaches this many characters. */
  readonly chars?: number;
}

/** The prompt one LLM call sent. */
export interface AgentPromptSize {
  readonly step: number;
  /** The call's task class: plan, script or review. */
  readonly task: string;
  /** System prompt, tool definitions and every message the call sent, in characters. */
  readonly chars: number;
  /** chars / CHARS_PER_TOKEN, rounded up: an estimate, not the provider's count. */
  readonly estimatedTokens: number;
}

// This estimate runs before routing. Include opaque blocks that can be replayed
// by the provider, even if another endpoint may strip them. Never put their
// contents in sizes, warnings, or the searchable transcript.
function partChars(part: Part): number {
  const opaque = ("opaque" in part && part.opaque) ? (JSON.stringify(part.opaque.data) ?? "").length : 0;
  switch (part.type) {
    case "text": return part.text.length;
    case "reasoning":
      // Anthropic stores the readable text inside its replayed thinking block.
      return opaque && part.opaque?.kind === "anthropic-thinking" ? opaque : opaque + part.text.length;
    case "tool-call": return opaque + part.name.length + (JSON.stringify(part.input) ?? "").length;
    case "tool-result": return part.output.length;
    case "image": return part.data?.length ?? part.url?.length ?? 0;
    case "file": return part.data.length;
    default: return 0;
  }
}

/** Characters of the messages one call sends. */
export function messagesChars(messages: readonly LlmMessage[]): number {
  let n = 0;
  for (const m of messages) for (const p of m.parts) n += partChars(p);
  return n;
}

const tokensOf = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

export class PromptWatch {
  readonly sizes: AgentPromptSize[] = [];
  readonly warnings: string[] = [];
  private readonly fixed: number;

  constructor(system: string, specs: readonly ToolSpec[], private readonly alert: Required<Pick<PromptGrowthAlert, "ratio">> & PromptGrowthAlert | null) {
    this.fixed = system.length + JSON.stringify(specs).length;
  }

  /** Records one call's prompt. The first time it passes the threshold: the warning line and the note for the LLM. */
  see(step: number, task: string, messages: readonly LlmMessage[], attachNote = false): { readonly line: string; readonly note: string } | null {
    const content = this.fixed + messagesChars(messages);
    const first = this.sizes[0];
    const warn = this.alert && !this.warnings.length && first && (
      content >= first.chars * this.alert.ratio || (this.alert.chars !== undefined && content >= this.alert.chars)
    );
    // Trigger on the original prompt, then account for the reminder only on the call that sends it.
    const note = "Note from the loop: the prompt has grown. The whole conversation is sent again on every call. "
      + "Ask the tools for less (ids, a level, filters, limits), send script patches instead of whole scripts, and finish with your summary when the task is done.";
    const chars = content + (warn && attachNote ? note.length : 0);
    this.sizes.push({ step, task, chars, estimatedTokens: tokensOf(chars) });
    if (!warn || !first) return null;
    const times = Math.round((chars / first.chars) * 10) / 10;
    const line = `prompt size: call ${step} sends ${chars} characters (about ${tokensOf(chars)} tokens), ${times} times the first call's ${first.chars}; `
      + "the whole conversation is sent again on every call";
    this.warnings.push(line);
    return { line, note };
  }
}
