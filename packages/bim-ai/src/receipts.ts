// SPDX-License-Identifier: Apache-2.0
//
// Cost for a receipt: from the endpoint's own reported figure, or from a price table the caller supplies, or
// "unknown". This package ships no prices: prices change, and a wrong built-in number is worse than none.

import type { AiEndpoint } from "./endpoint";
import type { Receipt, Usage } from "./types";

/** USD per million tokens. */
export interface AiPrice {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  /** When the price was read, so a stale table is visible. */
  readonly asOf: string;
}

/** Keyed by `${endpointId}/${upstreamModel}` (checked first) or by the upstream model id alone. */
export type AiPriceTable = Readonly<Record<string, AiPrice>>;

export function priceFor(table: AiPriceTable | undefined, endpoint: string, model: string): AiPrice | undefined {
  return table?.[`${endpoint}/${model}`] ?? table?.[model];
}

/** USD for one call's usage. Input tokens include cache reads and writes; each is billed at its own price. */
export function costOf(usage: Usage, price: AiPrice): number | null {
  if (usage.inputTokens === null && usage.outputTokens === null) return null;
  const read = usage.cacheReadTokens ?? 0;
  const write = usage.cacheWriteTokens ?? 0;
  const fresh = Math.max((usage.inputTokens ?? 0) - read - write, 0);
  return (fresh * price.input + read * (price.cacheRead ?? price.input) + write * (price.cacheWrite ?? price.input)
    + (usage.outputTokens ?? 0) * price.output) / 1e6;
}

/** The cost block of a receipt, labelled with where the number came from. */
export function receiptCost(endpoint: AiEndpoint, model: string, usage: Usage, prices: AiPriceTable | undefined): Receipt["cost"] {
  const source = endpoint.costSource ?? "price-table";
  if (source === "none") return { usd: null, source: "unknown" };
  if (source === "endpoint" && typeof usage.reportedCostUsd === "number") return { usd: usage.reportedCostUsd, source: "endpoint" };
  const price = priceFor(prices, endpoint.id, model);
  const usd = price ? costOf(usage, price) : null;
  return usd === null || !price ? { usd: null, source: "unknown" } : { usd, source: "price-table", priceAsOf: price.asOf };
}
