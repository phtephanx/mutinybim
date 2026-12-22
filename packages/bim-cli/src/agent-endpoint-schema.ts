import { z } from "zod";
import type { AiEndpoint, AiEndpointAuth, AiEndpointModel, AiPrice, AiRouterConfig, Dialect, RouteTarget } from "@permitzip/bim-ai";
import type { AgentEndpointFile } from "./agent-command";

/**
 * What an endpoint file may hold. A setting this version doesn't know is refused, never skipped: a misspelled
 * spending limit or data policy would otherwise mean "no limit", and the run would spend money or send data.
 */

/** Every setting of `T` has to be listed, so one added to the type later can't be refused as a misspelling. */
type Every<T> = Record<keyof T, z.ZodType>;

const text = z.string();
const amount = z.number().nonnegative();

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNote = (name: string) => name === "$schema" || name.startsWith("_");

/** Fixed settings: anything else in them is an error, except notes for people and editors (`$schema`, `_why`). */
const settings = <T extends z.ZodRawShape>(shape: T) =>
  z.preprocess((v) => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !isNote(k))) : v), z.strictObject(shape));

/** A whole section set to `null` is one left out. A `null` limit inside `budget` is not: it can't be told from a mistake. */
const withoutNulls = (v: unknown) => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter(([, value]) => value !== null)) : v);

const price: z.ZodType<AiPrice> = settings({
  input: amount, output: amount, cacheRead: amount.optional(), cacheWrite: amount.optional(), asOf: text.default("no date given"),
} satisfies Every<AiPrice>);

const endpoint: z.ZodType<AiEndpoint> = z.preprocess(withoutNulls, settings({
  id: text,
  label: text.optional(),
  aiVendor: text.optional(),
  stack: text,
  dialects: z.array(z.custom<Dialect>((v) => typeof v === "string")),
  baseUrl: text,
  auth: settings({ scheme: z.enum(["bearer", "x-api-key", "header", "none"]), headerName: text.optional(), secretRef: text.optional() } satisfies Every<AiEndpointAuth>),
  headers: z.record(text, text).optional(),
  models: z.record(text, settings({ upstreamId: text, profileId: text.optional() } satisfies Every<AiEndpointModel>)),
  extensions: z.record(text, z.unknown()).optional(),
  dataPolicy: settings({ zdr: z.boolean().optional(), noTraining: z.boolean().optional(), region: text.optional() } satisfies Every<NonNullable<AiEndpoint["dataPolicy"]>>).optional(),
  limits: settings({ timeoutMs: amount.optional(), retryWaitsMs: z.array(amount).optional() } satisfies Every<NonNullable<AiEndpoint["limits"]>>).optional(),
  costSource: z.enum(["endpoint", "price-table", "none"]).optional(),
  browserSafe: z.boolean().optional(),
  locked: z.boolean().optional(),
} satisfies Every<AiEndpoint>));

const budget = { maxTotalTokens: amount.optional(), maxCostUsd: amount.optional() } satisfies Every<NonNullable<AiRouterConfig["budget"]>>;
const dataPolicy = { requireZdr: z.boolean().optional(), requireNoTraining: z.boolean().optional(), region: text.optional() } satisfies Every<NonNullable<AiRouterConfig["dataPolicy"]>>;
const sections = {
  endpoints: z.array(endpoint),
  routes: z.record(text, z.array(settings({ endpointId: text, logicalId: text } satisfies Every<RouteTarget>))).optional(),
  budget: settings(budget).optional(),
  dataPolicy: settings(dataPolicy).optional(),
  prices: z.record(text, price).optional(),
} satisfies Every<AgentEndpointFile>;
const file: z.ZodType<AgentEndpointFile> = z.preprocess(withoutNulls, settings(sections));

/**
 * Why a money limit can't be kept with settings that are each fine on their own, or null. `priceFor` falls back
 * from "endpoint/model" to "model", so a misspelled first form would quietly use the other price.
 */
function limitProblem({ endpoints, routes, prices, budget: limit }: AgentEndpointFile): string | null {
  if (limit?.maxCostUsd === undefined) return null;
  const used = new Set(routes ? Object.values(routes).flat().map((t) => t.endpointId) : endpoints.slice(0, 1).map((e) => e.id));
  const uncounted = endpoints.find((e) => used.has(e.id) && e.costSource === "none");
  if (uncounted) return `the spending limit can't be kept, because endpoint ${quoted([uncounted.id])} has "costSource": "none", so its calls are never counted. Use "price-table" and give its price`;
  const models = new Set(endpoints.flatMap((e) => Object.values(e.models).flatMap((m) => [m.upstreamId, `${e.id}/${m.upstreamId}`])));
  const lost = Object.keys(prices ?? {}).find((name) => !models.has(name) && endpoints.some((e) => name.toLowerCase().startsWith(`${e.id.toLowerCase()}/`)));
  return lost === undefined ? null : `the price for ${quoted([lost])} matches no model in this file, so the spending limit would use another price or none. Write it as "<endpoint id>/<upstreamId>", spelled the same way`;
}

const quoted = (names: readonly PropertyKey[]) => names.map((n) => JSON.stringify(String(n))).join(", ");
const place = (path: readonly PropertyKey[]) => path.map((p, i) => (typeof p === "number" ? `[${p}]` : `${i ? "." : ""}${String(p)}`)).join("");

const REQUIRED = ["id", "stack", "dialects", "baseUrl", "auth", "models"];
const TAKES: Readonly<Record<string, readonly string[]>> = { "": Object.keys(sections), budget: Object.keys(budget), dataPolicy: Object.keys(dataPolicy) };

function words(issue: z.core.$ZodIssue, at: string): string {
  if (issue.code === "unrecognized_keys") {
    const takes = TAKES[issue.path.join(".")];
    return `${at ? `"${at}" has` : "it has"} a setting this version doesn't know: ${quoted(issue.keys)}. ${takes ? `It takes ${quoted(takes)}` : "Check the spelling, or take it out"}`;
  }
  if (issue.path[0] === "endpoints" && (issue.path.length === 2 || (issue.path.length === 3 && REQUIRED.includes(String(issue.path[2]))))) {
    return 'each endpoint needs at least "id", "stack", "dialects", "baseUrl", "auth" and "models"';
  }
  if (issue.code === "too_small") return `"${at}" can't be less than ${issue.minimum}`;
  if (issue.code === "invalid_value") return `"${at}" must be one of ${issue.values.map((v) => JSON.stringify(v)).join(", ")}`;
  if (issue.code === "invalid_type") return `"${at}" must be ${{ number: "a number, without quotes", string: "text", boolean: "true or false", array: "a list" }[issue.expected as string] ?? "a group of settings in { }"}`;
  return `"${at}" can't be read`;
}

/** The settings of a parsed endpoint file, or the first thing wrong with it, in words (no value from the file is repeated). */
export function readEndpointSettings(raw: unknown): { readonly file: AgentEndpointFile } | { readonly problem: string } {
  const single = !isRecord(raw) || !("endpoints" in raw);
  if (single && isRecord(raw)) {
    const misplaced = ["budget", "prices", "routes"].filter((k) => (raw[k] ?? null) !== null);
    if (misplaced.length) return { problem: `${quoted(misplaced)} can't sit beside a single endpoint. Put the endpoint in a list: { "endpoints": [ … ], ${quoted(misplaced.slice(0, 1))}: … }` };
  }
  const read = file.safeParse(single ? { endpoints: [raw] } : raw);
  if (read.success) {
    const problem = limitProblem(read.data);
    return problem ? { problem } : { file: read.data };
  }
  // A misspelled name explains the missing one beside it.
  const issue = read.error.issues.find((i) => i.code === "unrecognized_keys") ?? read.error.issues[0];
  if (!issue) return { problem: "it can't be read" };
  return { problem: words(issue, place(single ? issue.path.slice(2) : issue.path)) };
}
