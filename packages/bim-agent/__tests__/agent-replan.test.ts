/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// Stall and replan: two steps in a row that fail the same way with nothing new succeeding make the run ask, inside its
// next request, for a short revised plan; the plan is kept in the result, and a run replans a bounded number of times.

import path from "node:path";
import { startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { agentAiClient, askPerson, remainingWork, runAgent, startLocalAgent, type AgentTools, type LocalAgent } from "../src";
import { LEVEL_SCRIPT, RECORDED_ENDPOINT, recordedReplies, resolveSecret, ROUTES, type Turn } from "./recorded";

jest.setTimeout(180_000);

const REPO = path.resolve(__dirname, "../../..");
const MODEL = "agent-test";
const ERROR = "The script runner timed out.";

let server: LocalModelServer;
let agent: LocalAgent;

beforeEach(async () => {
  server = startInMemoryModelServer();
  await server.seed(starterModel(MODEL));
  agent = await startLocalAgent({ server, repoRoot: REPO, approval: () => askPerson(async () => "yes"), runId: "run-replan", agentName: "test agent" });
});

afterEach(async () => {
  await agent.close();
  await server.close();
});

/** The real core tools, except that the first `times` calls of bim_check_output fail with ERROR. */
function checkFails(times: number): AgentTools {
  let left = times;
  return {
    ...agent.tools,
    async call(tool, args, meta) {
      if (tool === "bim_check_output" && left > 0) {
        left--;
        return { body: { message: ERROR }, text: ERROR, isError: true };
      }
      return agent.tools.call(tool, args, meta);
    },
  };
}

async function run(turns: readonly Turn[], tools: AgentTools, maxReplans?: number) {
  const replies = recordedReplies(turns);
  const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
  const result = await runAgent({
    task: "Add a level called Level 2 at 3.5 m.", modelId: MODEL, ai, tools, state: agent.state, ...(maxReplans !== undefined ? { maxReplans } : {}),
  });
  return { result, replies };
}

/** The text of the last user message in a request. */
function lastUserText(body: Record<string, unknown>): string {
  const user = [...(body.messages as { role: string; content: unknown }[])].reverse().find((m) => m.role === "user");
  return typeof user?.content === "string" ? user.content : JSON.stringify(user?.content);
}

const check: Turn = { tool: "bim_check_output", args: { script: { source: LEVEL_SCRIPT } } };
const PLAN = "Done: the script is written.\nRemaining: the check keeps timing out.\nWhat changes: check a smaller script first.";

describe("stall and replan", () => {
  it("asks for a revised plan inside the next request after two stalled steps, keeps it, and goes on", async () => {
    const turns: Turn[] = [{ text: "I will check a level script." }, check, check, { text: PLAN }, check, { text: "Checked it." }];
    const { result, replies } = await run(turns, checkFails(2));

    expect(result).toMatchObject({ status: "done", reason: "finished", message: "Checked it." });
    // No extra AI call: the plan rode on the request after the second stall.
    expect(replies.sent).toHaveLength(turns.length);
    expect(result.steps).toBe(turns.length);
    const asked = lastUserText(replies.sent[3]!.body);
    expect(asked).toMatch(/^You are not making progress: the last two steps failed the same way \(The tool timed out\.\)/);
    expect(asked).toContain("at most 8 lines");
    expect(lastUserText(replies.sent[2]!.body)).not.toContain("not making progress");

    expect(result.replans).toEqual([{
      step: 4, stalledOn: "The tool timed out.", plan: PLAN,
      remaining: [`Failing check: The tool timed out.`, "Polish: finish with a summary of what changed, the revision, and anything left open."],
    }]);
    expect(result.toolCalls.map((c) => c.ok)).toEqual([false, false, true]);
  });

  it("replans at most maxReplans times, and cuts a long plan to eight lines", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
    const turns: Turn[] = [{ text: "Plan." }, check, check, { text: long }, check, check, check, check, { text: "The checker keeps timing out; nothing changed." }];
    const { result, replies } = await run(turns, checkFails(99), 1);

    expect(result).toMatchObject({ status: "stopped", reason: "problem" });
    expect(result.toolCalls).toHaveLength(3);
    expect(result.replans).toHaveLength(1);
    expect(result.replans[0]!.plan.split("\n")).toHaveLength(8);
    expect(replies.sent.filter((s) => lastUserText(s.body).startsWith("You are not making progress"))).toHaveLength(1);
  });

  it("limits replans even when ordinary script findings keep coming", async () => {
    const turns: Turn[] = [{ text: "Plan." }, check, check, { text: PLAN }, check, check, check, check, { text: "No edits." }];
    const { result } = await run(turns, {
      ...agent.tools, async call() { return { body: { status: "has_issues", message: ERROR }, text: ERROR, isError: false }; },
    }, 1);
    expect(result).toMatchObject({ status: "done", problems: [] });
    expect(result.replans).toHaveLength(1);
    expect(result.toolCalls).toHaveLength(6);
  });

  it("does not replan when steps fail differently or something succeeds between them", async () => {
    const turns: Turn[] = [{ text: "Plan." }, check, check, check, check, { text: "Checked it." }];
    const { result } = await run(turns, checkFails(1));
    expect(result).toMatchObject({ status: "done", message: "Checked it.", replans: [] });
  });

  it("orders what is left: failing checks, then other failing calls, then edits not applied, then polish", () => {
    expect(remainingWork(
      [{ tool: "bim_run_script", failure: "stale" }, { tool: "bim_check_output", failure: "2 findings: no level" }],
      ["the latest preview"],
    )).toEqual([
      "Failing check: 2 findings: no level", "Failing bim_run_script: stale", "Unapplied preview: the latest preview",
      "Polish: finish with a summary of what changed, the revision, and anything left open.",
    ]);
  });
});

it("keeps findings and declined apply text out of user instructions and does not resubmit an edit", async () => {
  const secret = "untrusted failure comment";
  const args = { model_id: MODEL, script: { source: LEVEL_SCRIPT } };
  const preview = { tool: "bim_run_script", args };
  const apply = { tool: "bim_apply_output", args };
  let saves = 0;
  const { result, replies } = await run([{ text: "Plan." }, preview, apply, check, check, { text: PLAN }, { text: "Stopped." }], {
    ...agent.tools,
    async call(tool) {
      if (tool === apply.tool) saves++;
      const body = tool === preview.tool ? { status: "previewed", apply_with: apply }
        : { status: tool === apply.tool ? "not_approved" : "has_issues", message: secret };
      return { body, text: JSON.stringify(body), isError: false };
    },
  });
  expect(saves).toBe(1);
  expect(result.applies).toHaveLength(1);
  expect(result.replans).toHaveLength(1);
  const prompt = lastUserText(replies.sent[5]!.body);
  expect(prompt).toContain("Failing check");
  expect(prompt).not.toContain(secret);
  expect(prompt).not.toContain("Apply the edit");
  expect(JSON.stringify(result.replans)).not.toContain(secret);
});

it("does not mistake different tools reporting the same failure for a repeated stall", async () => {
  const { result } = await run([{ text: "Plan." }, check, { tool: "bim_run_script", args: { model_id: MODEL } }, { text: "Stopped." }], {
    ...agent.tools, async call() { return { body: { message: ERROR }, text: ERROR, isError: true }; },
  });
  expect(result.replans).toEqual([]);
});

it("replans after repeated stopped scripts even when the MCP transport succeeded", async () => {
  const script: Turn = { tool: "bim_run_script", args: { model_id: MODEL, script: { source: LEVEL_SCRIPT } } };
  const body = { status: "stopped", code: "step_refused", message: "Untrusted model comment.", nothing_changed: true };
  let calls = 0;
  const { result, replies } = await run([{ text: "Plan." }, script, script, { text: PLAN }, { text: "Nothing changed." }], {
    ...agent.tools,
    async call() {
      calls++;
      return { body, text: JSON.stringify(body), isError: false };
    },
  });
  expect(calls).toBe(2);
  expect(result.applies).toEqual([]);
  expect(result.replans).toHaveLength(1);
  const prompt = lastUserText(replies.sent[3]!.body);
  expect(prompt).toContain("Failing bim_run_script: Review the latest tool failure.");
  expect(prompt).not.toContain(body.message);
});

it("services a clipped failure read before recording the revised plan, without running the tool again", async () => {
  let calls = 0;
  const { result, replies } = await run([
    { text: "Plan." }, check, check, { text: "read r1 12000" }, { text: PLAN }, { text: "Nothing changed." },
  ], {
    ...agent.tools,
    async call() {
      calls++;
      return { body: { message: ERROR }, text: "diagnostic line ".repeat(800) + "x".repeat(64) + " full failure detail", isError: true };
    },
  });
  expect(calls).toBe(2);
  // An uninterrupted token is redacted before paging. The surrounding prose still needs a second page.
  const detail = lastUserText(replies.sent[4]!.body);
  expect(detail).toContain("[redacted] full failure detail");
  expect(detail).not.toContain("x".repeat(64));
  expect(result.replans).toMatchObject([{ step: 5, plan: PLAN }]);
  expect(result.applies).toHaveLength(0);
});

it("leaves an already recovered stale preview out of a later replan", async () => {
  const args = { model_id: MODEL, script: { source: LEVEL_SCRIPT } };
  const preview = { tool: "bim_run_script", args };
  const apply = { tool: "bim_apply_output", args };
  let attempts = 0;
  const { result, replies } = await run([
    { text: "Plan." }, preview, apply, preview, apply, check, check, { text: PLAN }, { text: "Finished." },
  ], {
    ...agent.tools,
    async call(tool) {
      const body = tool === preview.tool ? { status: "previewed", apply_with: apply }
        : tool === apply.tool ? { status: ++attempts === 1 ? "stale_preview" : "saved" }
        : { status: "has_issues", message: ERROR };
      return { body, text: JSON.stringify(body), isError: false };
    },
  });
  expect(result.applies.map(a => a.landed)).toEqual([false, true]);
  expect(result.replans).toHaveLength(1);
  const prompt = lastUserText(replies.sent[7]!.body);
  expect(prompt).toContain("Failing check");
  expect(prompt).not.toMatch(/Failing bim_apply_output|Unapplied preview|stale_preview|Apply the edit/);
});
