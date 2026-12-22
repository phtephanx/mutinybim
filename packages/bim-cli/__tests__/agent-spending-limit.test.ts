/**
 * @jest-environment node
 *
 * An endpoint file's spending limit and data policy hold, or the run doesn't start. A setting that is
 * misspelled, mistyped or in the wrong place must never read as "no limit".
 */
import path from "node:path";
import { createAiClient } from "@permitzip/bim-ai";
import { aiOptionsFor, parseEndpointFile } from "../src/agent-command";
import { runMutiny } from "../src/cli";

const ENDPOINT = {
  id: "a", stack: "openai-compatible", dialects: ["openai-chat"], baseUrl: "http://127.0.0.1:9/v1", auth: { scheme: "none" }, models: { main: { upstreamId: "big" } },
};
/** At these prices one call here can cost about $1. */
const prices = { "a/big": { input: 1000, output: 1000, asOf: "2026-12-01" } };
const list = { endpoints: [ENDPOINT], prices };
const reply = `data: ${JSON.stringify({ id: "x", model: "big", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 1000 } })}\n\ndata: [DONE]\n\n`;

/** Three calls with this file: how many reached the AI, and what stopped the rest. */
async function threeCalls(file: unknown): Promise<{ sent: number; stopped: string }> {
  let sent = 0;
  let stopped = "";
  try {
    const options = aiOptionsFor(parseEndpointFile(JSON.stringify(file), "ep.json"), {});
    const client = createAiClient({ ...options, fetch: async () => {
      sent++;
      return new Response(reply, { headers: { "content-type": "text/event-stream" } });
    } });
    for (let i = 0; i < 3; i++) await client.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }], maxOutputTokens: 1000 });
  } catch (err) {
    stopped = err instanceof Error ? err.message : String(err);
  }
  return { sent, stopped };
}

it.each<[string, unknown, string]>([
  ["a misspelled limit", { ...list, budget: { maxCostUSD: 0.01 } }, `"budget" has a setting this version doesn't know: "maxCostUSD". It takes "maxTotalTokens", "maxCostUsd".`],
  ["a misspelled budget", { ...list, Budget: { maxCostUsd: 0.01 } }, `it has a setting this version doesn't know: "Budget". It takes "endpoints", "routes", "budget", "dataPolicy", "prices".`],
  ["a limit with a currency sign", { ...list, budget: { maxCostUsd: "$0.01" } }, `"budget.maxCostUsd" must be a number, without quotes.`],
  ["a bare number as the budget", { ...list, budget: 0.01 }, `"budget" must be a group of settings in { }.`],
  ["a budget beside a single endpoint", { ...ENDPOINT, prices, budget: { maxCostUsd: 0.01 } }, `"budget", "prices" can't sit beside a single endpoint. Put the endpoint in a list: { "endpoints": [ … ], "budget": … }.`],
  ["a misspelled price", { ...list, prices: { "a/big": { input: 1000, Output: 1000 } }, budget: { maxCostUsd: 0.01 } }, `"prices.a/big" has a setting this version doesn't know: "Output".`],
  ["a misspelled data policy", { ...list, dataPolicy: { requireZDR: true } }, `"dataPolicy" has a setting this version doesn't know: "requireZDR". It takes "requireZdr", "requireNoTraining", "region".`],
  ["a misspelled setting on an endpoint", { ...ENDPOINT, Locked: true }, `it has a setting this version doesn't know: "Locked".`],
  ["a limit on an endpoint whose cost isn't counted", { ...list, endpoints: [{ ...ENDPOINT, costSource: "none" }], budget: { maxCostUsd: 4 } }, `the spending limit can't be kept, because endpoint "a" has "costSource": "none"`],
  ["a limit inside a route", { ...list, routes: { default: [{ endpointId: "a", logicalId: "main", budget: { maxCostUsd: 0.01 } }] } }, `"routes.default[0]" has a setting this version doesn't know: "budget".`],
  ["a limit inside a model", { ...ENDPOINT, models: { main: { upstreamId: "big", budget: { maxCostUsd: 0.01 } } } }, `"models.main" has a setting this version doesn't know: "budget".`],
  ["a token limit in quotes", { ...list, budget: { maxTotalTokens: "5k" } }, `"budget.maxTotalTokens" must be a number, without quotes.`],
  ["an empty limit", { ...list, budget: { maxCostUsd: null } }, `"budget.maxCostUsd" must be a number, without quotes.`],
  ["a misspelled price that a cheaper one would stand in for", { ...list, prices: { "a/Big": prices["a/big"], big: { input: 1, output: 1 } }, budget: { maxCostUsd: 0.01 } }, `the price for "a/Big" matches no model in this file`],
])("sends nothing with %s, and names it", async (_what, file, words) => {
  const run = await threeCalls(file);
  expect(run.sent).toBe(0);
  expect(run.stopped).toContain(`ep.json: ${words}`);
  expect(run.stopped).toMatch(/Nothing was sent to the AI\.$/);
});

it("keeps a limit and a data policy that are written correctly", async () => {
  expect(await threeCalls({ ...list, budget: { maxCostUsd: 0.01 } })).toEqual({ sent: 0, stopped: expect.stringContaining("The AI spending limit would be passed") });
  expect(await threeCalls({ ...list, budget: { maxCostUsd: 4 } })).toEqual({ sent: 2, stopped: expect.stringContaining("$4.0000 of $4 used") });
  expect(await threeCalls({ ...list, dataPolicy: { requireZdr: true } })).toEqual({ sent: 0, stopped: expect.stringContaining("meets the data policy") });
});

it("still takes every documented setting, notes for people, and an undated price", async () => {
  const full = {
    $schema: "ep.schema.json", _why: "Shared by the studio",
    endpoints: [{ ...ENDPOINT, _note: "Rack 2", label: "Studio", aiVendor: "local", headers: { "x-team": "mep" }, extensions: { provider: { order: ["x"] } }, dataPolicy: { zdr: true, noTraining: true, region: "eu" },
      limits: { timeoutMs: 60000, retryWaitsMs: [1] }, costSource: "price-table", browserSafe: false, locked: true }],
    routes: { default: [{ endpointId: "a", logicalId: "main" }] }, dataPolicy: { requireZdr: true, requireNoTraining: true, region: "eu" },
    prices: { "a/big": { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, budget: null,
  };
  expect(await threeCalls(full)).toEqual({ sent: 3, stopped: "" });
  expect(await threeCalls({ ...list, budget: { maxCostUsd: 4, _note: "daily" } })).toMatchObject({ sent: 2 });
});

it("keeps the limit when only an endpoint no route uses has uncounted costs, and with prices for other models", async () => {
  const spare = { ...ENDPOINT, id: "spare", costSource: "none" };
  const shared = { ...prices, "other/model": { input: 1, output: 1 }, unused: { input: 1, output: 1 } };
  expect(await threeCalls({ endpoints: [ENDPOINT, spare], prices: shared, budget: { maxCostUsd: 4 } })).toMatchObject({ sent: 2 });
  const routes = { default: [{ endpointId: "spare", logicalId: "main" }] };
  expect(await threeCalls({ endpoints: [ENDPOINT, spare], routes, prices, budget: { maxCostUsd: 4 } })).toEqual({ sent: 0, stopped: expect.stringContaining('endpoint "spare"') });
});

it("never repeats a key that was pasted as a name", async () => {
  for (const file of [{ ...list, "sk-example12345678": 1 }, { ...list, prices: { "sk-example12345678": 42 } }]) {
    const { sent, stopped } = await threeCalls(file);
    expect(sent).toBe(0);
    expect(stopped).toContain("seems to hold a key");
    expect(stopped).not.toContain("example12345678");
  }
});

it("mutiny agent stops with the same words before it opens the model", async () => {
  const err: string[] = [];
  const file = new TextEncoder().encode(JSON.stringify({ ...list, budget: { maxCostUSD: 5 } }));
  const code = await runMutiny(["agent", "Add a level", "--model-server", "ws://127.0.0.1:9/sync", "--model", "m1", "--endpoint", "ep.json"], {
    repoRoot: path.resolve(__dirname, "../../.."), readFile: async () => file, readFileIfExists: async () => file,
    writeFile: async () => { throw new Error("mutiny agent writes no file"); }, stdout: () => {}, stderr: (t) => err.push(t), env: {},
  });
  expect(code).toBe(1);
  expect(err.join("\n")).toContain(`"budget" has a setting this version doesn't know: "maxCostUSD"`);
});
