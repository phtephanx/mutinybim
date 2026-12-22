// SPDX-License-Identifier: Apache-2.0
//
// Problems a run hit that the LLM cannot fix by writing a better script: a core tool that keeps failing the same way,
// an AI endpoint that cannot be reached, a reference the kit cannot serve. The run lists them and tells the person in
// one plain line, instead of retrying until the step limit. Each entry is short, deduplicated, and has anything that
// looks like a key or a token cut out.

export interface AgentProblem {
  /** tool: a core tool kept failing; model: the AI could not be reached or refused the setup; reference: the kit reference did. */
  readonly kind: "tool" | "model" | "reference";
  /** What happened, in plain words. */
  readonly what: string;
}

/**
 * The same error from the same tool this many times in a row stops the run, after one revised plan (replan.ts) when
 * the streak has not had one yet and the run may still replan.
 */
export const SAME_ERROR_LIMIT = 3;
const MAX_PROBLEMS = 5;
const MAX_WHAT = 240;

// Scrub before clipping. A clipped credential can be too short to recognize.
// Match the scheme delimiters too, so ordinary words like "skylights" survive.
const AUTH = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SERVICE_KEY = /\b(?:[spr]k-|gh[opsur]_|github_pat_|xox[abprs]-|AKIA|AIza)[-_A-Za-z0-9]{8,}/g;
const SECRET_FIELD = /\b((?:(?:x[-_])?api[-_]?key|access[-_]?key|(?:access[-_]?|refresh[-_]?|id[-_]?)?token|(?:client[-_]?)?secret|password|passwd|authorization|key)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;()[\]]+)/gi;
const USER_INFO = /\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/@]+@/gi;
const OPAQUE = /\b[A-Za-z0-9+/_-]{32,}={0,2}/g;

/** Suppress common credentials before a diagnostic goes into a progress line, problem or tool result. */
export function redactSecrets(text: string): string {
  return text.replace(USER_INFO, "$1[redacted]@")
    .replace(AUTH, "[redacted]")
    .replace(SERVICE_KEY, "[redacted]")
    .replace(SECRET_FIELD, (_match, prefix: string, value: string) => {
      const quote = value.startsWith('"') || value.startsWith("'") ? value[0] : "";
      return `${prefix}${quote}[redacted]${quote}`;
    })
    .replace(OPAQUE, "[redacted]");
}

/** A bounded, deduplicated problem list. */
export class ProblemList {
  readonly items: AgentProblem[] = [];

  add(kind: AgentProblem["kind"], what: string): void {
    const clean = redactSecrets(what.replace(/\s+/g, " ").trim());
    const text = clean.length > MAX_WHAT ? `${clean.slice(0, MAX_WHAT - 1)}…` : clean;
    if (!text || this.items.length >= MAX_PROBLEMS || this.items.some((p) => p.kind === kind && p.what === text)) return;
    this.items.push({ kind, what: text });
  }
}

/** The line that ends a summary when the run hit a problem: empty when it hit none. */
export function problemNote(problems: readonly AgentProblem[]): string {
  if (!problems.length) return "";
  return `The agent hit a problem: ${problems.map((p) => p.what.replace(/[.\s]+$/, "")).join("; ")}.`;
}
