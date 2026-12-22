/**
 * @jest-environment node
 *
 * `mutiny agent`: what it refuses before it reaches any model server or AI
 * endpoint (keys on the command line or in the endpoint file, a self-approving
 * mode), how it reads the endpoint file and the environment, and the summary
 * it prints. The whole run is checked live against the devserver.
 */
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import type { Receipt } from "@permitzip/bim-ai";
import type { AgentResult } from "@permitzip/bim-agent";
import { agentSummary, aiOptionsFor, endpointFromEnv, parseEndpointFile } from "../src/agent-command";
import { runMutiny, type MutinyIo } from "../src/cli";

const ENDPOINT = {
  id: "local-llm", stack: "openai-compatible", dialects: ["openai-chat"], baseUrl: "http://127.0.0.1:9/v1",
  auth: { scheme: "bearer", secretRef: "env:MUTINYBIM_AI_KEY" }, models: { main: { upstreamId: "some-model" } },
};

function io(files: Record<string, string>, env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const value: MutinyIo = {
    repoRoot: path.resolve(__dirname, "../../.."),
    readFile: async (f) => new TextEncoder().encode(files[f] ?? ""),
    readFileIfExists: async (f) => (f in files ? new TextEncoder().encode(files[f]) : null),
    writeFile: async () => { throw new Error("mutiny agent writes no file"); },
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    env,
  };
  return { io: value, out, err };
}

const base = ["agent", "Add a level", "--model-server", "ws://127.0.0.1:9/sync", "--model", "m1"];

describe("mutiny agent refuses before it starts", () => {
  it.each(["--key", "--api-key", "--token", "--secret"])("takes no key on the command line (%s)", async (flag) => {
    const t = io({});
    expect(await runMutiny([...base, flag, "sk-should-not-be-here"], t.io)).toBe(1);
    expect(t.err.join("\n")).toMatch(/never taken on the command line.*secretRef": "env:MUTINYBIM_AI_KEY"/s);
  });

  it("never approves its own edits: --approve auto is not a choice", async () => {
    const t = io({ "ep.json": JSON.stringify(ENDPOINT) });
    expect(await runMutiny([...base, "--endpoint", "ep.json", "--approve", "auto"], t.io)).toBe(2);
    expect(t.err.join("\n")).toContain("--approve is ask or checks, not auto. An agent never approves its own edits.");
  });

  it("needs a task, a model server and a model", async () => {
    const t = io({});
    expect(await runMutiny(["agent", "Add a level"], t.io)).toBe(2);
    expect(t.err.join("\n")).toContain('mutiny agent "<task>" --model-server');
    expect(await runMutiny(["agent", "x", "--model-server", "http://127.0.0.1:9", "--model", "m"], t.io)).toBe(2);
    expect(t.err.join("\n")).toContain("sync address (ws://host:port/sync)");
  });

  it("needs an endpoint file, from --endpoint or MUTINYBIM_AI_ENDPOINT", async () => {
    const t = io({});
    expect(await runMutiny(base, t.io)).toBe(1);
    expect(t.err.join("\n")).toContain("Name the AI endpoint file with --endpoint <file.json> or MUTINYBIM_AI_ENDPOINT");
    const u = io({}, { MUTINYBIM_AI_ENDPOINT: "missing.json" });
    expect(await runMutiny(base, u.io)).toBe(1);
    expect(u.err.join("\n")).toContain("There is no endpoint file missing.json.");
  });

  it("refuses an endpoint file that holds a key, or names one anywhere but the environment", async () => {
    const leak = io({ "ep.json": JSON.stringify({ ...ENDPOINT, apiKey: "sk-abcdefghijklmnop" }) });
    expect(await runMutiny([...base, "--endpoint", "ep.json"], leak.io)).toBe(1);
    expect(leak.err.join("\n")).toContain("seems to hold a key (.apiKey)");
    const header = io({ "ep.json": JSON.stringify({ ...ENDPOINT, headers: { "x-api-key": "abc" } }) });
    expect(await runMutiny([...base, "--endpoint", "ep.json"], header.io)).toBe(1);
    expect(header.err.join("\n")).toContain("seems to hold a key (.headers.x-api-key)");
    const browser = io({ "ep.json": JSON.stringify({ ...ENDPOINT, auth: { scheme: "bearer", secretRef: "browser:mutinybim.ai.v2" } }) });
    expect(await runMutiny([...base, "--endpoint", "ep.json"], browser.io)).toBe(1);
    expect(browser.err.join("\n")).toContain('must name its key as an environment variable here: "secretRef": "env:NAME"');
  });
});

describe("the endpoint file", () => {
  it("does not echo credentials from a URL or invalid JSON", () => {
    for (const raw of ["secret-value", JSON.stringify({ ...ENDPOINT, baseUrl: "https://user:secret-value@example.org" })]) {
      expect(() => parseEndpointFile(raw, "ep.json")).toThrow(/valid JSON|without credentials/);
      expect(() => parseEndpointFile(raw, "ep.json")).not.toThrow(/secret-value/);
    }
    expect(() => parseEndpointFile(JSON.stringify({ ...ENDPOINT, auth: null }), "ep.json")).toThrow(/each endpoint needs/);
  });

  it("routes every task class to the first endpoint's first model unless it says otherwise, and reads keys from the environment", async () => {
    const file = parseEndpointFile(JSON.stringify(ENDPOINT), "ep.json");
    const options = aiOptionsFor(file, { MUTINYBIM_AI_KEY: "k-123" });
    expect(options.router).toEqual({ routes: { default: [{ endpointId: "local-llm", logicalId: "main" }] } });
    expect(await options.resolveSecret?.("env:MUTINYBIM_AI_KEY", ENDPOINT as never)).toBe("k-123");
    expect(await options.resolveSecret?.("env:OTHER", ENDPOINT as never)).toBeUndefined();
    expect(await options.resolveSecret?.("file:/etc/key", ENDPOINT as never)).toBeUndefined();

    const full = parseEndpointFile(JSON.stringify({ endpoints: [ENDPOINT], routes: { plan: [{ endpointId: "local-llm", logicalId: "main" }] }, budget: { maxTotalTokens: 5000 } }), "ep.json");
    expect(aiOptionsFor(full, {}).router).toEqual({ routes: { plan: [{ endpointId: "local-llm", logicalId: "main" }] }, budget: { maxTotalTokens: 5000 } });
  });
});

describe("one locked address from the environment", () => {
  it("builds a locked OpenAI-compatible endpoint with the key named, never copied", async () => {
    expect(endpointFromEnv({})).toBeNull();
    const file = endpointFromEnv({ MUTINYBIM_AI_BASE_URL: "http://127.0.0.1:4000/v1", MUTINYBIM_AI_MODEL: "firm-model", MUTINYBIM_AI_KEY: "k-env-123" });
    expect(file?.endpoints).toEqual([expect.objectContaining({
      id: "env", stack: "openai-compatible", dialects: ["openai-chat"], baseUrl: "http://127.0.0.1:4000/v1", locked: true,
      auth: { scheme: "bearer", secretRef: "env:MUTINYBIM_AI_KEY" }, models: { main: { upstreamId: "firm-model" } },
    })]);
    expect(JSON.stringify(file)).not.toContain("k-env-123");
    const options = aiOptionsFor(file!, { MUTINYBIM_AI_KEY: "k-env-123" });
    expect(options.router).toEqual({ routes: { default: [{ endpointId: "env", logicalId: "main" }] } });
    expect(endpointFromEnv({ MUTINYBIM_AI_BASE_URL: "http://127.0.0.1:4000/v1", MUTINYBIM_AI_MODEL: "m" })?.endpoints[0]?.auth).toEqual({ scheme: "none" });
  });

  it("asks for the model name, refuses plain http off this computer, and sends Anthropic to an endpoint file", () => {
    expect(() => endpointFromEnv({ MUTINYBIM_AI_BASE_URL: "https://proxy.example/v1" })).toThrow(/also set MUTINYBIM_AI_MODEL/);
    expect(() => endpointFromEnv({ MUTINYBIM_AI_BASE_URL: "http://proxy.example/v1", MUTINYBIM_AI_MODEL: "m" })).toThrow(/https/);
    expect(() => endpointFromEnv({ MUTINYBIM_AI_BASE_URL: "https://api.example/v1", MUTINYBIM_AI_MODEL: "m", MUTINYBIM_AI_STACK: "anthropic" })).toThrow(/endpoint file/);
  });

  it("is used only when no endpoint file is named", async () => {
    const t = io({}, { MUTINYBIM_AI_BASE_URL: "https://proxy.example/v1" });
    expect(await runMutiny(base, t.io)).toBe(1);
    expect(t.err.join("\n")).toContain("also set MUTINYBIM_AI_MODEL");
    const u = io({}, { MUTINYBIM_AI_ENDPOINT: "missing.json", MUTINYBIM_AI_BASE_URL: "https://proxy.example/v1" });
    expect(await runMutiny(base, u.io)).toBe(1);
    expect(u.err.join("\n")).toContain("There is no endpoint file missing.json.");
  });
});

describe("the summary", () => {
  it("says what landed, who approved it, and every receipt with its cost source", () => {
    const receipt = {
      id: "r1", at: "", endedAt: "", ms: 42, outcome: "ok", errorKind: null, endpointId: "local-llm", aiVendor: "local", dialect: "openai-chat",
      upstreamId: "some-model", llmModel: "served", profile: { id: "openai-compatible/*", version: "1" }, task: "plan", finish: "stop",
      usage: { inputTokens: 900, outputTokens: 40, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null },
      cost: { usd: null, source: "unknown" }, shaped: [], attempts: [], requestId: null, tag: null,
    } as Receipt;
    const agentRun = { runId: "agent-1", agentName: "mutiny agent", endpointId: "local-llm", llmModel: "served", upstreamId: "some-model", aiVendor: "local",
      profile: null, calls: 1, tokens: { input: 900, output: 40, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 940 },
      cost: { usd: null, source: "unknown", unpricedCalls: 1 }, verified: true } as const;
    const result: AgentResult = {
      status: "done", reason: "finished", message: "Added Level 2.", problems: [], steps: 1, toolCalls: [], receipts: [receipt], agentRun, replans: [], promptSizes: [], promptWarnings: [],
      applies: [{ step: 1, modelId: "m1", status: "saved", landed: true, revision: 7, message: null, approvedBy: "ask:person", verdict: null, evidence: null, agentRun }],
      outcome: { applied: ["Rev 7: saved"], verified: [], unverified: [], readBack: null },
    };
    const text = agentSummary(result);
    expect(text).toContain("Done after 1 AI call.");
    expect(text).toContain("Edits: 1 landed of 1 asked for: saved at Rev 7 (approved by ask:person).");
    expect(text).toContain("AI: 1 answered call, last by local-llm/served (local); 900 tokens in, 40 out; cost unknown (1 call without a price).");
    expect(text).toMatch(/1\. plan\s+local-llm\/served {2}stop {2}900 in \/ 40 out {2}cost unknown {2}42 ms/);
  });
});

it("streams a loopback provider, stops on refusal, and cancels before executing any proposed tool", async () => {
  const marker = "synthetic-only-token";
  const calls: string[] = [];
  let mode = "stream";
  const server = createServer(async (req, res) => {
    let source = "";
    for await (const chunk of req) source += chunk;
    const body = JSON.parse(source);
    calls.push(body.stream === true && req.headers.authorization === "Bearer " + marker ? mode : "unexpected");
    if (mode === "auth") {
      res.writeHead(401);
      res.end(marker);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta: unknown, finish_reason?: string) =>
      res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + "\n\n");
    send({ content: "Opening " });
    if (mode === "cancel") return;
    if (mode === "refuse") {
      send({ refusal: "declined", tool_calls: [{ index: 0, id: "fake", function: { name: "bim_model_summary", arguments: "{}" } }] }, "stop");
    } else send({ content: "summary." }, "stop");
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("No loopback listener");
    const file = JSON.stringify({ ...ENDPOINT, baseUrl: "http://127.0.0.1:" + addr.port + "/v1", limits: { retryWaitsMs: [], timeoutMs: 5000 } });
    for (mode of ["stream", "refuse", "cancel", "auth"]) {
      const t = io({ "ep.json": file }, { MUTINYBIM_AI_KEY: marker });
      const stop = new AbortController();
      const deltas: string[] = [];
      const exit = await runMutiny([...base, "--endpoint", "ep.json", "--max-steps", mode === "refuse" ? "2" : "1", "--json"], {
        ...t.io, agentSignal: stop.signal,
        agentText(text) {
          deltas.push(text);
          if (mode === "cancel") stop.abort();
        },
      });
      expect([...t.out, ...t.err, ...deltas].join("")).not.toContain(marker);
      expect(exit).toBe(mode === "stream" ? 0 : 1);
      const result = JSON.parse(t.out[0]!);
      expect(result.toolCalls).toEqual([]);
      expect(result.receipts).toHaveLength(1);
      if (mode === "stream") {
        expect(deltas).toEqual(["[agent] Opening ", "summary.", "\n"]);
        expect(result).toMatchObject({ status: "done", message: "Opening summary." });
      } else if (mode === "auth") expect(result.receipts[0].errorKind).toBe("auth");
      else expect(result).toMatchObject({ status: "stopped", reason: mode === "cancel" ? "aborted" : "refused" });
    }
    expect(calls).toEqual(["stream", "refuse", "cancel", "auth"]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 120_000);
