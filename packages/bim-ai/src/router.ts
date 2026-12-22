// SPDX-License-Identifier: Apache-2.0
//
// Rule-based routing: a task class names an ordered chain of (endpoint, model) targets; the first that passes the
// data policy is tried, the next only when the first fails in a way another target could fix. Budgets in tokens
// and money are enforced before each call. No learned routing: an independent 2026 benchmark found most learned
// routers do no better than a simple baseline (arXiv 2601.07206), and one wrong pick wastes a whole tool loop.

import type { AiEndpoint } from "./endpoint";
import { LlmError, type LlmErrorKind } from "./errors";
import type { AiPrice } from "./receipts";
import type { Receipt } from "./types";

export interface RouteTarget {
  readonly endpointId: string;
  /** A logical model name in that endpoint's `models`. */
  readonly logicalId: string;
}

export interface AiRouterConfig {
  /** Task class -> ordered fallback chain. "default" is used for a request without a task or with an unknown one. */
  readonly routes: Readonly<Record<string, readonly RouteTarget[]>>;
  /** Limits for everything this router sends, counted from receipts. */
  readonly budget?: { readonly maxTotalTokens?: number; readonly maxCostUsd?: number };
  /** Endpoints that do not meet this are never used. */
  readonly dataPolicy?: { readonly requireZdr?: boolean; readonly requireNoTraining?: boolean; readonly region?: string };
  /**
   * Error kinds after which the next target is tried, once its retries are spent. Default: rate_limit, server,
   * network. Never moved on: bad_request, context_overflow, aborted, budget, policy (another target would not help,
   * or must not be tried).
   */
  readonly fallbackOn?: readonly LlmErrorKind[];
}

export interface AiRouter {
  readonly config: AiRouterConfig;
  /** The ordered targets for a task, after the data policy. Throws LlmError("policy") when none is left. */
  plan(task: string | undefined, endpoints: ReadonlyMap<string, AiEndpoint>): RouteTarget[];
  /** Whether an endpoint meets the data policy. */
  allows(endpoint: AiEndpoint): boolean;
  /**
   * Throws LlmError("budget") when a call of at most `tokens` tokens and `costUsd` (null: unknown) would break a
   * budget. With a money budget, a call whose price is unknown is refused: the limit could not be kept.
   */
  check(estimate: { readonly tokens: number; readonly costUsd: number | null; readonly target: string }): void;
  /** Counts a finished call. */
  record(receipt: Receipt): void;
  spent(): { readonly tokens: number; readonly costUsd: number };
  shouldFallBack(kind: LlmErrorKind): boolean;
}

const DEFAULT_FALLBACK: readonly LlmErrorKind[] = ["rate_limit", "server", "network"];
const NEVER_FALL_BACK: ReadonlySet<LlmErrorKind> = new Set(["bad_request", "context_overflow", "aborted", "budget", "policy"]);

export function createRouter(config: AiRouterConfig): AiRouter {
  let tokens = 0;
  let costUsd = 0;
  let incomplete: "token" | "spending" | undefined;
  const fallbackOn = new Set(config.fallbackOn ?? DEFAULT_FALLBACK);
  const allows = (e: AiEndpoint) => {
    const want = config.dataPolicy;
    if (!want) return true;
    if (want.requireZdr && !e.dataPolicy?.zdr) return false;
    if (want.requireNoTraining && !e.dataPolicy?.noTraining) return false;
    if (want.region && e.dataPolicy?.region !== want.region) return false;
    return true;
  };
  return {
    config,
    allows,
    plan(task, endpoints) {
      const chain = (task && config.routes[task]) || config.routes.default || [];
      if (!chain.length) {
        throw new LlmError("unsupported", `No AI route is set for ${task ? `"${task}"` : "this request"}. Add one, or a "default" route.`);
      }
      const ok = chain.filter((t) => {
        const e = endpoints.get(t.endpointId);
        return e !== undefined && allows(e);
      });
      if (!ok.length) {
        throw new LlmError("policy", "No AI endpoint on this route meets the data policy (zero retention, no training, region). Add one that does, or relax the policy.");
      }
      return ok;
    },
    check({ tokens: next, costUsd: nextCost, target }) {
      const b = config.budget;
      if (!b) return;
      if (incomplete) {
        throw new LlmError("budget", `The previous usage report was incomplete. The ${incomplete} limit cannot be verified. Check the provider's usage before continuing.`);
      }
      if (b.maxTotalTokens !== undefined && tokens + next > b.maxTotalTokens) {
        throw new LlmError("budget", `The AI token limit would be passed: ${tokens} of ${b.maxTotalTokens} used, this call may use up to ${next}. Raise the limit or start a new run.`);
      }
      if (b.maxCostUsd !== undefined) {
        if (nextCost === null) {
          throw new LlmError("budget", `No price is known for ${target}, so the spending limit of $${b.maxCostUsd} cannot be kept. Add its price, or remove the money limit.`);
        }
        if (costUsd + nextCost > b.maxCostUsd) {
          throw new LlmError("budget", `The AI spending limit would be passed: $${costUsd.toFixed(4)} of $${b.maxCostUsd} used, this call may cost up to $${nextCost.toFixed(4)}. Raise the limit or start a new run.`);
        }
      }
    },
    record(receipt) {
      // A successful call with missing counts is not free. A provider's own
      // charge may still settle a money-only budget without token counts.
      const b = config.budget;
      if (b && receipt.outcome === "ok") {
        const missing = receipt.usage.inputTokens === null || receipt.usage.outputTokens === null;
        if (b.maxTotalTokens !== undefined && missing) incomplete = "token";
        else if (b.maxCostUsd !== undefined && (receipt.cost.usd === null || (missing && receipt.cost.source !== "endpoint"))) {
          incomplete = "spending";
        }
      }
      tokens += (receipt.usage.inputTokens ?? 0) + (receipt.usage.outputTokens ?? 0);
      if (receipt.cost.usd !== null) costUsd += receipt.cost.usd;
    },
    spent: () => ({ tokens, costUsd }),
    shouldFallBack: (kind) => fallbackOn.has(kind) && !NEVER_FALL_BACK.has(kind),
  };
}

/** The most a call can cost: every estimated prompt token at the input price, every allowed output token at the output price. */
export function worstCaseCost(price: AiPrice | undefined, promptTokens: number, maxOutputTokens: number): number | null {
  return price ? (promptTokens * price.input + maxOutputTokens * price.output) / 1e6 : null;
}
