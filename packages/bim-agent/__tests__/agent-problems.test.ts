/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// Problems the LLM cannot fix: a core tool that keeps failing the same way, an AI endpoint that cannot be reached.
// The run stops, lists them (deduplicated, bounded, keys cut out) and ends its summary with one plain line.

import path from "node:path";
import { LlmError } from "@permitzip/bim-ai";
import { startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { agentAiClient, askPerson, problemNote, redactSecrets, runAgent, startLocalAgent, type AgentTools, type LocalAgent } from "../src";
import { NOT_RUN_AFTER_REPEAT } from "../src/loop";
import { ProblemList } from "../src/problems";
import { LEVEL_SCRIPT, RECORDED_ENDPOINT, recordedReplies, resolveSecret, ROUTES, type Turn } from "./recorded";

jest.setTimeout(180_000);

const REPO = path.resolve(__dirname, "../../..");
const MODEL = "agent-test";
// Build a synthetic marker at runtime. Do not store anything resembling a live credential.
const FAKE_KEY = `sk-${"x".repeat(20)}`;

let server: LocalModelServer;
let agent: LocalAgent;

beforeEach(async () => {
  server = startInMemoryModelServer();
  await server.seed(starterModel(MODEL));
  agent = await startLocalAgent({ server, repoRoot: REPO, approval: () => askPerson(async () => "yes"), runId: "run-problems", agentName: "test agent" });
});

afterEach(async () => {
  await agent.close();
  await server.close();
});

/** The real core tools, except `name`, which answers each call with the next of `errors` (null: the real answer). */
function failing(name: string, errors: readonly (string | null)[]): AgentTools {
  const queue = [...errors];
  return {
    ...agent.tools,
    async call(tool, args, meta) {
      if (tool === name && queue.length) {
        const error = queue.shift();
        if (error !== null && error !== undefined) return { body: { message: error }, text: error, isError: true };
      }
      return agent.tools.call(tool, args, meta);
    },
  };
}

async function run(turns: readonly Turn[], tools: AgentTools) {
  const replies = recordedReplies(turns);
  const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
  const result = await runAgent({ task: "Add a level called Level 2 at 3.5 m.", modelId: MODEL, ai, tools, state: agent.state });
  return { result, replies };
}

const check: Turn = { tool: "bim_check_output", args: { script: { source: LEVEL_SCRIPT } } };

describe("problems the agent cannot fix", () => {
  it("stops when a core tool fails the same way three times, and says so with no key in it", async () => {
    const error = `The script runner is not reachable (connection refused; api_key=${FAKE_KEY}).`;
    const turns: Turn[] = [{ text: "I will check a level script." }, check, check, check, check, check, { text: "Done." }];
    const { result, replies } = await run(turns, failing("bim_check_output", [error, error, error, error, error]));

    expect(result).toMatchObject({ status: "stopped", reason: "problem", steps: 4 });
    expect(replies.sent).toHaveLength(4);
    expect(result.toolCalls.map((c) => [c.name, c.ok])).toEqual([["bim_check_output", false], ["bim_check_output", false], ["bim_check_output", false]]);
    expect(result.problems).toEqual([{ kind: "tool", what: expect.stringContaining("bim_check_output failed 3 times in a row with the same error") }]);
    expect(result.message).toMatch(/\n\nThe agent hit a problem: bim_check_output failed 3 times in a row with the same error \(The script runner is not reachable.*\)\.$/);
    expect(JSON.stringify(result.problems) + result.message).not.toContain(FAKE_KEY);
    expect(result.message).toContain("api_key=[redacted]");
    // The second identical failure asked for a revised plan; the third, after it, stopped the run.
    expect(result.replans).toHaveLength(1);
    expect(JSON.stringify(replies.sent[3]?.body.messages)).toContain("You are not making progress");
    expect(result.message).toContain("even after a revised plan");
  });

  it("calls a failing kit reference a reference problem", async () => {
    const lookup: Turn = { tool: "bim_script_reference", args: { search: "level" } };
    const error = "The kit reference is not built here: no examples index.";
    const { result } = await run([{ text: "Plan." }, lookup, lookup, lookup, { text: "Done." }], failing("bim_script_reference", [error, error, error]));
    expect(result).toMatchObject({ status: "stopped", reason: "problem" });
    expect(result.problems).toEqual([{ kind: "reference", what: expect.stringContaining("no examples index") }]);
  });

  it("keeps going when the errors differ, or a success comes between them: the LLM is fixing its script", async () => {
    const turns: Turn[] = [{ text: "Plan." }, check, check, check, check, check, { text: "Checked it." }];
    const { result } = await run(turns, failing("bim_check_output", ["first", "second", "third", null, "first"]));
    expect(result).toMatchObject({ status: "done", reason: "finished", message: "Checked it.", problems: [] });
  });

  it("resets the streak on a successful call to another tool", async () => {
    const lookup = { tool: "bim_script_reference", args: { search: "level" } };
    const { result } = await run([{ text: "Plan." }, check, lookup, check, check, { text: "Pause for review." }, { text: "Done." }],
      failing("bim_check_output", ["same", "same", "same"]));
    expect(result.toolCalls[1]).toMatchObject({ name: "bim_script_reference", ok: true });
    expect(result.replans).toHaveLength(1);
    expect(result).toMatchObject({ status: "done", problems: [] });
  });

  it("does not collapse different errors that start with the same long excerpt", async () => {
    const errors = [1, 2, 3].map((n) => `${"line ".repeat(68)}finding ${n}`);
    const { result } = await run([{ text: "Plan." }, check, check, check, { text: "Done." }], failing("bim_check_output", errors));
    expect(result).toMatchObject({ status: "done", problems: [] });
  });

  it("stops before dispatching a later edit in the same reply", async () => {
    const replies = recordedReplies([check, check, check]);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    const complete = ai.complete.bind(ai);
    jest.spyOn(ai, "complete").mockImplementationOnce(complete).mockImplementationOnce(complete).mockImplementationOnce(async (req) => {
      const reply = await complete(req);
      return { ...reply, toolCalls: [...reply.toolCalls, { id: "extra", name: "bim_apply_output", input: { model_id: MODEL } }] };
    });
    const tools = failing("bim_check_output", ["same", "same", "same"]);
    const result = await runAgent({ task: "Check the script.", modelId: MODEL, ai, tools, state: agent.state, plan: false });
    expect(result.reason).toBe("problem");
    expect(result.toolCalls).toHaveLength(3);
    expect(result.applies).toHaveLength(0);
    expect(agent.state.decisions).toHaveLength(0);
  });

  it("counts structured script machine failures even when MCP delivers ordinary JSON", async () => {
    const call = { tool: "bim_run_script", args: { model_id: MODEL, script: { source: LEVEL_SCRIPT } } };
    const marker = "marker" + 37;
    const body = { status: "stopped", code: "runner_error", message: `Machine unavailable. token=${marker}`, nothing_changed: true };
    const tools: AgentTools = { ...agent.tools, call: async () => ({ body, text: JSON.stringify(body), isError: false }) };
    const { result, replies } = await run([{ text: "I will preview a level." }, call, call, call, { text: "Done." }], tools);
    expect(result.reason).toBe("problem");
    expect(result.toolCalls.map((c) => c.ok)).toEqual([false, false, false]);
    expect(result.applies).toHaveLength(0);
    expect(JSON.stringify([result, replies.sent])).not.toContain(marker);
  });

  it("keeps a stopped script with a correctable step refusal available for repair", async () => {
    const call = { tool: "bim_run_script", args: { model_id: MODEL, script: { source: LEVEL_SCRIPT } } };
    const body = { status: "stopped", code: "step_refused", message: "Choose a different level.", nothing_changed: true };
    const tools: AgentTools = { ...agent.tools, call: async () => ({ body, text: JSON.stringify(body), isError: false }) };
    const { result } = await run([{ text: "I will preview a level." }, call, call, call, { text: "Unable to add a level." }], tools);
    expect(result.reason).not.toBe("problem");
    expect(result.toolCalls).toHaveLength(3);
    expect(result.problems).toEqual([]);
  });

  it("redacts thrown diagnostics in progress and in subsequent requests, including short URL keys", async () => {
    const call = { tool: "bim_run_script", args: { model_id: MODEL } };
    const marker = "marker" + 17;
    const replies = recordedReplies([call, call, call]);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    const lines: string[] = [];
    const tools: AgentTools = { ...agent.tools, call: async () => {
      throw new Error(`Unavailable https://host.test/v1?key=${marker} api_key=${FAKE_KEY}`);
    } };
    const result = await runAgent({ task: "Preview.", modelId: MODEL, ai, tools, state: agent.state, plan: false, onEvent: (e) => lines.push(e.line) });
    expect(result.reason).toBe("problem");
    const outputs = JSON.stringify([result, lines, replies.sent.map((r) => r.body)]);
    expect(outputs.includes(FAKE_KEY) || outputs.includes(marker)).toBe(false);
    expect(outputs).toContain("key=[redacted]");
  });

  it("records a provider refusal without retrying or using the provider text as the reason", async () => {
    const replies = recordedReplies([{ text: "Declined." }]);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    const complete = ai.complete.bind(ai);
    jest.spyOn(ai, "complete").mockImplementationOnce(async (req) => ({ ...await complete(req), finish: "refused" }));
    const result = await runAgent({ task: "Inspect.", modelId: MODEL, ai, tools: agent.tools, state: agent.state, plan: false });
    expect(result).toMatchObject({ status: "stopped", reason: "refused", problems: [{ kind: "model" }], toolCalls: [] });
    expect(result.message).not.toContain("Declined.");
  });

  it("tells the person when the AI cannot be reached, with the vendor's words and no key", async () => {
    const replies = recordedReplies([]);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    jest.spyOn(ai, "complete").mockRejectedValue(new LlmError("network", `connect ECONNREFUSED https://llm.example/v1?key=${FAKE_KEY}`));
    const result = await runAgent({ task: "Add a level.", modelId: MODEL, ai, tools: agent.tools, state: agent.state });
    expect(result).toMatchObject({ status: "failed", reason: "error", steps: 1 });
    expect(result.problems).toEqual([{ kind: "model", what: expect.stringContaining("Could not reach the AI vendor") }]);
    expect(result.message).toMatch(/^The AI call failed\.\n\nThe agent hit a problem: the AI could not answer \(Could not reach the AI vendor/);
    expect(result.message).not.toContain(FAKE_KEY);
  });
});

describe("one revised plan before the stop", () => {
  const PLAN = "Done: nothing.\nRemaining: the check.\nWhat changes: check a smaller script.";

  /** The first reply calls the check three times and then asks to apply, all in one reply. */
  async function batched(turns: readonly Turn[], errors: readonly (string | null)[], limits: { maxReplans?: number; maxSteps?: number; exhaustBudget?: boolean } = {}) {
    const replies = recordedReplies(turns);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    const complete = ai.complete.bind(ai);
    const requests = jest.spyOn(ai, "complete").mockImplementationOnce(async (req) => {
      const reply = await complete(req);
      const [first] = reply.toolCalls;
      const more = [{ ...first!, id: "again-1" }, { ...first!, id: "again-2" }, { id: "edit", name: "bim_apply_output", input: { model_id: MODEL } }];
      // The calls go in the reply's message as well, so the next request answers calls the provider made.
      const parts = [...reply.message.parts, ...more.map((c) => ({ type: "tool-call" as const, ...c }))];
      return { ...reply, toolCalls: [...reply.toolCalls, ...more], message: { ...reply.message, parts } };
    });
    const { exhaustBudget, ...options } = limits;
    if (exhaustBudget) requests.mockRejectedValueOnce(new LlmError("budget", "No tokens left."));
    const tools = failing("bim_check_output", errors);
    const result = await runAgent({ task: "Check the script.", modelId: MODEL, ai, tools, state: agent.state, plan: false, ...options });
    return { result, replies };
  }

  it("asks for a revised plan when one reply fails the same way three times, runs nothing after it, then stops on the next repeat", async () => {
    const { result, replies } = await batched([check, { text: PLAN }, check, { text: "Done." }], ["same", "same", "same", "same"]);

    expect(result.toolCalls.map((c) => [c.name, c.ok, c.status])).toEqual([
      ["bim_check_output", false, null], ["bim_check_output", false, null], ["bim_check_output", false, null],
      ["bim_apply_output", false, "not_run"], ["bim_check_output", false, null],
    ]);
    expect(result.applies).toEqual([]);
    expect(agent.state.decisions).toEqual([]);

    // The request after the failing reply carries the plan request and an answer for the call that never ran.
    const second = replies.sent[1]?.body.messages as { role: string; content: unknown; tool_call_id?: string }[];
    expect(second.find((m) => m.tool_call_id === "edit")?.content).toBe(NOT_RUN_AFTER_REPEAT);
    expect(String(second.at(-1)?.content)).toMatch(/^You are not making progress: bim_check_output failed 3 times in a row the same way \(Review the latest tool failure\.\)/);
    expect(result.replans).toEqual([{ step: 2, stalledOn: "Review the latest tool failure.", plan: PLAN, remaining: [
      "Failing check: Review the latest tool failure.", "Polish: finish with a summary of what changed, the revision, and anything left open.",
    ] }]);

    expect(result).toMatchObject({ status: "stopped", reason: "problem", steps: 3 });
    expect(replies.sent).toHaveLength(3);
    expect(result.problems).toEqual([{ kind: "tool", what: "bim_check_output failed 4 times in a row with the same error (same)" }]);
    expect(result.message).toMatch(/^Stopped: bim_check_output kept failing the same way, even after a revised plan, so trying again would not help\./);
  });

  it.each([
    ["steps", { maxSteps: 1 }],
    ["budget", { exhaustBudget: true }],
  ] as const)("keeps the redacted outage when %s run out before the revised plan", async (reason, limits) => {
    const error = `Runner unavailable, api_key=${FAKE_KEY}`;
    const { result } = await batched([check], [error, error, error], limits);
    expect(result).toMatchObject({ status: "stopped", reason, replans: [] });
    expect(result.problems).toEqual([{
      kind: "tool", what: "bim_check_output failed 3 times in a row with the same error (Runner unavailable, api_key=[redacted])",
    }]);
    expect(result.message).toContain("The agent hit a problem: bim_check_output failed 3 times");
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
    expect(agent.state.decisions).toEqual([]);
  });

  it("keeps the outage through a local refusal while waiting for a dispatched recovery", async () => {
    const wrongModel = { tool: "bim_check_output", args: { model_id: "other", script: { source: LEVEL_SCRIPT } } };
    const { result } = await batched([check, { text: PLAN }, wrongModel], ["same", "same", "same"], { maxSteps: 3 });
    expect(result).toMatchObject({ status: "stopped", reason: "steps", steps: 3 });
    expect(result.problems).toEqual([{ kind: "tool", what: "bim_check_output failed 3 times in a row with the same error (same)" }]);
  });

  it("goes on when the revised plan works", async () => {
    const { result } = await batched([check, { text: PLAN }, check, { text: "Checked it." }], ["same", "same", "same", null]);
    expect(result).toMatchObject({ status: "done", reason: "finished", message: "Checked it.", problems: [] });
    expect(result.replans).toHaveLength(1);
    expect(result.toolCalls.at(-1)).toMatchObject({ name: "bim_check_output", ok: true });
  });

  it("returns a local model refusal after replanning and counts only the next dispatched failure", async () => {
    const wrongModel = { tool: "bim_check_output", args: { model_id: "other", script: { source: LEVEL_SCRIPT } } };
    const { result, replies } = await batched([check, { text: PLAN }, wrongModel, check], ["same", "same", "same", "same"]);
    expect(JSON.stringify(replies.sent[3]?.body.messages)).toContain("Only the model selected for this run is available.");
    expect(result).toMatchObject({ status: "stopped", reason: "problem", steps: 4 });
    expect(result.replans).toHaveLength(1);
    expect(result.problems).toEqual([{ kind: "tool", what: "bim_check_output failed 4 times in a row with the same error (same)" }]);
    expect(agent.state.decisions).toEqual([]);
  });

  it("refuses invalid replan budgets before making any AI call", async () => {
    for (const limit of [Number.NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const { result, replies } = await batched([], [], { maxReplans: limit });
      expect(result).toMatchObject({ status: "failed", reason: "error", steps: 0, message: expect.stringContaining("maxReplans") });
      expect(replies.sent).toHaveLength(0);
    }
  });

  it("stops at once when the run may not replan", async () => {
    const { result, replies } = await batched([check, { text: PLAN }, { text: "Done." }], ["same", "same", "same"], { maxReplans: 0 });
    expect(result).toMatchObject({ status: "stopped", reason: "problem", steps: 1, replans: [] });
    expect(replies.sent).toHaveLength(1);
    expect(result.toolCalls).toHaveLength(3);
    expect(result.message).toMatch(/^Stopped: bim_check_output kept failing the same way, so trying again would not help\./);
  });
});

describe("the problem list", () => {
  it("scrubs short, quoted and URL credentials without removing building terms", () => {
    const marker = "fixture" + 42;
    const text = `https://user:${marker}@host.test?access_token=${marker} password="two words ${marker}"`;
    expect(redactSecrets(text).includes(marker)).toBe(false);
    expect(redactSecrets("skylights on the roof")).toBe("skylights on the roof");
  });

  it("deduplicates, bounds the list and each entry, and cuts out keys and tokens", () => {
    const list = new ProblemList();
    list.add("tool", "same thing");
    list.add("tool", "same   thing");
    expect(list.items).toHaveLength(1);
    for (let i = 0; i < 10; i++) list.add("model", `problem ${i}`);
    expect(list.items).toHaveLength(5);
    const long = new ProblemList();
    long.add("tool", "x ".repeat(500));
    expect(long.items[0]!.what.length).toBeLessThanOrEqual(240);

    expect(redactSecrets("Authorization: Bearer abcdefgh12345678")).not.toContain("abcdefgh12345678");
    expect(redactSecrets(`token=${"a1".repeat(8)} and ghp_${"Z".repeat(20)}`)).toBe("token=[redacted] and [redacted]");
    expect(redactSecrets("the wall is 3.5 m tall")).toBe("the wall is 3.5 m tall");
    expect(problemNote([])).toBe("");
    expect(problemNote([{ kind: "tool", what: "a." }, { kind: "model", what: "b" }])).toBe("The agent hit a problem: a; b.");
  });
});
