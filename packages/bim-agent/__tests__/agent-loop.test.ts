/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// The agent loop end to end: recorded LLM replies (through the real bim-ai client: routing, budgets, receipts) drive
// the real core tools in process, on an in-memory model server, with the local script runner.

import { LlmError } from "@permitzip/bim-ai";
import path from "node:path";
import { CORE_TOOLS } from "@permitzip/bim-mcp";
import { startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import {
  agentAiClient, askPerson, checksGated, DECLINED, EXPORTS_ASK, localRehearsal, NO_VERIFICATION, NOBODY_TO_ASK, runAgent,
  startLocalAgent, AGENT_RUN_META_KEY, type AgentApproval, type ApplyRehearsal, type ApplyReview, type LocalAgent, type PersonAsker,
} from "../src";
import { addLevelTurns, RECORDED_ENDPOINT, recordedReplies, resolveSecret, ROUTES, type Turn } from "./recorded";

jest.setTimeout(180_000);

const REPO = path.resolve(__dirname, "../../..");
const MODEL = "agent-test";

interface Setup {
  readonly server: LocalModelServer;
  readonly agent: LocalAgent;
}

async function setup(approval: (host: Parameters<Parameters<typeof startLocalAgent>[0]["approval"]>[0]) => AgentApproval): Promise<Setup> {
  const server = startInMemoryModelServer();
  await server.seed(starterModel(MODEL));
  const agent = await startLocalAgent({ server, repoRoot: REPO, approval, runId: "run-test-1", agentName: "test agent" });
  return { server, agent };
}

async function levels(server: LocalModelServer): Promise<string[]> {
  const head = await server.head(MODEL);
  return Object.values(head?.elements ?? {}).flatMap((e) => (e.kind === "level" ? [e.name] : [])).sort();
}

async function run(s: Setup, turns: readonly Turn[], budget?: { maxTotalTokens?: number }, maxOutputTokens?: number) {
  const replies = recordedReplies(turns);
  const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES, ...(budget ? { budget } : {}) }, fetch: replies.fetch, resolveSecret }, s.agent.state);
  const lines: string[] = [];
  const result = await runAgent({
    task: "Add a level called Level 2 at 3.5 m.", modelId: MODEL, ai, tools: s.agent.tools, state: s.agent.state,
    onEvent: (e) => lines.push(e.line), ...(maxOutputTokens ? { maxOutputTokens } : {}),
  });
  return { result, replies, lines };
}

async function teardown(s: Setup) {
  await s.agent.close();
  await s.server.close();
}

describe("bim-agent loop", () => {
  it("adds a level end to end through the core tools, with receipts and the agentRun on the apply", async () => {
    const questions: string[] = [];
    const asker: PersonAsker = async (q) => { questions.push(q); return "yes"; };
    const s = await setup(() => askPerson(asker));
    try {
      expect(await levels(s.server)).toEqual(["Level 1"]);
      const { result, replies, lines } = await run(s, addLevelTurns(MODEL));

      expect(result.status).toBe("done");
      expect(result.message).toBe("Added Level 2 at 3.5 m.");
      expect(await levels(s.server)).toEqual(["Level 1", "Level 2"]);
      expect(result.toolCalls.map((c) => [c.name, c.ok])).toEqual([
        ["bim_script_reference", true], ["bim_check_output", true], ["bim_run_script", true], ["bim_apply_output", true]]);

      // One apply, saved, approved by the person who was asked, carrying the run's provenance so far.
      expect(result.applies).toHaveLength(1);
      const apply = result.applies[0]!;
      expect(apply).toMatchObject({ status: "saved", landed: true, approvedBy: "ask:person", modelId: MODEL });
      expect(apply.revision).toBeGreaterThan(0);
      expect(apply.agentRun).toMatchObject({
        runId: "run-test-1", agentName: "test agent", endpointId: "recorded", llmModel: "served-model", upstreamId: "recorded-model",
        aiVendor: "recorded", calls: 5, verified: true, cost: { usd: null, source: "unknown", unpricedCalls: 5 },
      });
      expect(apply.agentRun.tokens.total).toBe(apply.agentRun.tokens.input + apply.agentRun.tokens.output);
      expect(questions).toHaveLength(1);
      expect(questions[0]).toMatch(/test agent \(served-model via recorded\) wants to apply to agent-test: .*Level 2/s);

      // A receipt for every call, routed by task class: plan, four script turns, then review after the apply.
      expect(result.receipts.map((r) => [r.task, r.outcome, r.endpointId, r.llmModel])).toEqual([
        ["plan", "ok", "recorded", "served-model"], ["script", "ok", "recorded", "served-model"], ["script", "ok", "recorded", "served-model"],
        ["script", "ok", "recorded", "served-model"], ["script", "ok", "recorded", "served-model"], ["review", "ok", "recorded", "served-model"]]);
      expect(result.receipts.every((r) => r.tag?.runId === "run-test-1")).toBe(true);
      expect(result.agentRun.calls).toBe(6);
      expect(JSON.stringify(result.receipts)).not.toContain("sk-test-not-real");

      // The plan call had tools defined but off; the work calls had the core tools, never the pack switch.
      expect(replies.sent[0]?.body.tool_choice).toBe("none");
      const offered = (replies.sent[1]?.body.tools as { function: { name: string } }[]).map((t) => t.function.name);
      expect(offered).toEqual(expect.arrayContaining(["bim_script_reference", "bim_check_output", "bim_run_script", "bim_apply_output"]));
      expect(offered.every((n) => CORE_TOOLS.includes(n))).toBe(true);
      expect(offered).not.toContain("bim_enable_pack");
      expect(lines.some((l) => /apply: saved at Rev \d+ \(approved by ask:person\)/.test(l))).toBe(true);
    } finally {
      await teardown(s);
    }
  });

  it("ask mode never applies on its own: with nobody to ask, or a no, nothing lands", async () => {
    for (const [approval, message] of [[askPerson(), NOBODY_TO_ASK], [askPerson(async () => "unavailable"), NOBODY_TO_ASK], [askPerson(async () => "no"), DECLINED]] as const) {
      const s = await setup(() => approval);
      try {
        const { result } = await run(s, addLevelTurns(MODEL, "It was not applied; nobody approved it."));
        expect(result.status).toBe("done");
        expect(result.applies).toEqual([expect.objectContaining({ status: "not_approved", landed: false, approvedBy: null, message })]);
        expect(await levels(s.server)).toEqual(["Level 1"]);
        expect(s.agent.state.decisions.map((d) => [d.mode, d.decision.approved])).toEqual([["ask", false]]);
      } finally {
        await teardown(s);
      }
    }
  });

  it("checks mode lands an apply when this build verifies what the rehearsal saved", async () => {
    const s = await setup((host) => checksGated(localRehearsal(host)));
    try {
      const { result } = await run(s, addLevelTurns(MODEL, "Added Level 2."));
      expect(result.applies).toEqual([expect.objectContaining({ status: "saved", landed: true, verdict: "verified" })]);
      expect(await levels(s.server)).toEqual(["Level 1", "Level 2"]);
    } finally {
      await teardown(s);
    }
  });

  it("checks mode refuses to auto-apply when a build reports no verification", async () => {
    // A host on an older build: its rehearsal answers without bim_apply_output's `verification`.
    const unverified = (real: ApplyRehearsal): ApplyRehearsal => ({
      async rehearse(review: ApplyReview) {
        const r = await real.rehearse(review);
        if (!("applied" in r)) return r;
        const { verification: _dropped, ...rest } = r.applied as Record<string, unknown>;
        return { applied: rest } as typeof r;
      },
    });
    const s = await setup((host) => checksGated(unverified(localRehearsal(host))));
    try {
      const { result } = await run(s, addLevelTurns(MODEL, "Not applied: no verification."));
      expect(result.applies).toEqual([expect.objectContaining({ status: "not_approved", landed: false, message: NO_VERIFICATION })]);
      expect(await levels(s.server)).toEqual(["Level 1"]);
    } finally {
      await teardown(s);
    }
  });

  it("checks mode lands an apply only when the rehearsal's verdict is verified", async () => {
    // The real rehearsal, with each verdict forced, so every branch of checks mode is covered.
    const withVerdict = (verdict: string, real: ApplyRehearsal): ApplyRehearsal => ({
      async rehearse(review: ApplyReview) {
        const r = await real.rehearse(review);
        return "applied" in r ? { applied: { ...r.applied, verification: { verdict, summary: `${verdict}: 1 created as previewed` } } } : r;
      },
    });
    const rehearsed: ApplyReview[] = [];
    const s = await setup((host) => checksGated(withVerdict("verified", { rehearse: async (review) => { rehearsed.push(review); return localRehearsal(host).rehearse(review); } })));
    try {
      const { result } = await run(s, addLevelTurns(MODEL));
      expect(result.applies).toEqual([expect.objectContaining({ status: "saved", landed: true, approvedBy: "checks:checks" })]);
      expect(await levels(s.server)).toEqual(["Level 1", "Level 2"]);
      // The rehearsal saw the script the run previewed and the run's provenance from the call's _meta.
      expect(rehearsed[0]?.script?.source).toContain('building.level(ctx, { name: "Level 2"');
      expect(rehearsed[0]?.agentRun).toMatchObject({ runId: "run-test-1", llmModel: "served-model", verified: true });
      expect((rehearsed[0]?.extra as { _meta?: Record<string, unknown> })._meta?.[AGENT_RUN_META_KEY]).toBeDefined();
    } finally {
      await teardown(s);
    }

    for (const verdict of ["mismatch", "verified with new findings"]) {
      const t = await setup(() => checksGated({ rehearse: async () => ({ applied: { status: "saved", verification: { verdict, summary: "2 changed, 1 previewed" } } }) }));
      try {
        const { result } = await run(t, addLevelTurns(MODEL, "Not applied."));
        expect(result.applies).toEqual([expect.objectContaining({ status: "not_approved", landed: false })]);
        expect(result.applies[0]?.message).toContain(`says "${verdict}"`);
        expect(await levels(t.server)).toEqual(["Level 1"]);
      } finally {
        await teardown(t);
      }
    }
  });

  it("stops cleanly when the token budget is spent, keeping every receipt", async () => {
    const s = await setup(() => askPerson(async () => "yes"));
    try {
      const turns = addLevelTurns(MODEL);
      // The second call reports a large prompt, so the third would pass the budget before it is sent.
      turns[1] = { tool: "bim_script_reference", args: { search: "level" }, usage: { prompt_tokens: 58_500, completion_tokens: 400 } };
      const { result, replies } = await run(s, turns, { maxTotalTokens: 60_000 }, 1_000);
      expect(result).toMatchObject({ status: "stopped", reason: "budget" });
      expect(result.message).toMatch(/^Stopped: The AI token limit would be passed/);
      expect(replies.sent).toHaveLength(2);
      expect(result.toolCalls.map((c) => c.name)).toEqual(["bim_script_reference"]);
      expect(result.receipts.map((r) => [r.task, r.outcome, r.errorKind])).toEqual([["plan", "ok", null], ["script", "ok", null], ["script", "error", "budget"]]);
      expect(result.agentRun.calls).toBe(2);
      expect(result.applies).toEqual([]);
      expect(await levels(s.server)).toEqual(["Level 1"]);
    } finally {
      await teardown(s);
    }
  });

  it("blocks another model and an altered apply before asking for approval", async () => {
    const s = await setup(() => askPerson(async () => "yes"));
    try {
      const turns = addLevelTurns(MODEL);
      turns[4] = { tool: "bim_apply_output", args: (ctx) => ({
        ...(ctx.lastToolAnswer()?.apply_with as { args: Record<string, unknown> }).args, label: "different",
      }) };
      turns.splice(1, 0, { tool: "bim_model_summary", args: { model_id: "other" } });
      const { result } = await run(s, turns);
      expect(result.toolCalls.filter((t) => !t.ok).map((t) => t.name)).toEqual(["bim_model_summary", "bim_apply_output"]);
      expect(s.agent.state.decisions).toEqual([]);
      expect(await levels(s.server)).toEqual(["Level 1"]);
    } finally { await teardown(s); }
  });

  it("counts a context overflow against the step limit", async () => {
    const s = await setup(() => askPerson());
    try {
      const replies = recordedReplies(addLevelTurns(MODEL).slice(1));
      const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, s.agent.state);
      const complete = ai.complete.bind(ai);
      const calls = jest.spyOn(ai, "complete").mockImplementationOnce(complete).mockRejectedValueOnce(new LlmError("context_overflow", "full"));
      const tools = { ...s.agent.tools, call: async () => ({ text: "x".repeat(3000), body: {}, isError: false }) };
      const result = await runAgent({ task: "Add a level.", modelId: MODEL, ai, tools, state: s.agent.state, plan: false, maxSteps: 2 });
      expect(result).toMatchObject({ status: "stopped", reason: "steps", steps: 2 });
      expect(calls).toHaveBeenCalledTimes(2);
    } finally { await teardown(s); }
  });

  it("stops at the step limit with nothing claimed", async () => {
    const s = await setup(() => askPerson(async () => "yes"));
    try {
      const replies = recordedReplies(addLevelTurns(MODEL));
      const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, s.agent.state);
      const result = await runAgent({ task: "Add a level.", modelId: MODEL, ai, tools: s.agent.tools, state: s.agent.state, maxSteps: 3 });
      expect(result).toMatchObject({ status: "stopped", reason: "steps", steps: 3 });
      expect(result.message).toContain("Nothing landed.");
    } finally {
      await teardown(s);
    }
  });
});

describe("checksGated", () => {
  const review = (over: Partial<ApplyReview> = {}): ApplyReview => ({
    proposal: { tool: "bim_apply_output", projectId: "local", modelId: MODEL, summary: "Add Level 2", tier: "ask_every_time" },
    script: { source: "x" }, agentRun: null, extra: {}, ...over,
  });
  const verified: ApplyRehearsal = { rehearse: async () => ({ applied: { status: "saved", verification: { verdict: "verified" } } }) };

  it("always asks a person for an edit that exports files", async () => {
    const decision = await checksGated(verified).decide(review({ proposal: { ...review().proposal, exportDetails: ["IFC file"] } }));
    expect(decision).toEqual({ approved: false, message: EXPORTS_ASK });
  });

  it("refuses a script it cannot rehearse, a rehearsal that did not save, and one that failed", async () => {
    expect((await checksGated(verified).decide(review({ script: null }))).approved).toBe(false);
    const notSaved = await checksGated({ rehearse: async () => ({ applied: { status: "stale_preview", message: "moved" } }) }).decide(review());
    expect(notSaved).toEqual({ approved: false, message: expect.stringContaining('"stale_preview": moved') });
    const threw = await checksGated({ rehearse: async () => { throw new Error("boom"); } }).decide(review());
    expect(threw).toEqual({ approved: false, message: expect.stringContaining("boom") });
  });

  it("approves only verified", async () => {
    expect(await checksGated(verified).decide(review())).toEqual({ approved: true, by: "checks", note: "verified" });
  });
});
