/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// The read-back after the last apply: recorded LLM replies drive the real core tools in process (as in
// agent-loop.test.ts), and the run's outcome says what one independent read of the model confirmed.

import path from "node:path";
import { startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import {
  agentAiClient, applyEvidence, askPerson, outcomeLine, READ_BACK_TOOL, readBackOutcome, runAgent, startLocalAgent,
  type AgentTools, type ApplyEvidence, type LocalAgent, type ToolAnswer,
} from "../src";
import { addLevelTurns, RECORDED_ENDPOINT, recordedReplies, resolveSecret, ROUTES, type Turn } from "./recorded";

jest.setTimeout(180_000);

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const REPO = path.resolve(__dirname, "../../..");
const MODEL = "agent-read-back";

async function levels(server: LocalModelServer): Promise<string[]> {
  const head = await server.head(MODEL);
  return Object.values(head?.elements ?? {}).flatMap((e) => (e.kind === "level" ? [e.name] : [])).sort();
}

/** The agent's tools, with the read-back's answer passed through `change` and every read-back call recorded. */
type ReadHook = (real: () => Promise<ToolAnswer>, args: Record<string, unknown>) => Promise<ToolAnswer>;

function watched(tools: AgentTools, change?: ReadHook) {
  const reads: Record<string, unknown>[] = [];
  const wrapped: AgentTools = {
    ...tools,
    async call(name, args, meta) {
      if (name !== READ_BACK_TOOL) return tools.call(name, args, meta);
      reads.push(args);
      return change ? change(() => tools.call(name, args, meta), args) : tools.call(name, args, meta);
    },
  };
  return { tools: wrapped, reads };
}

/** A script that adds `n` levels in one apply: more changed ids than a saved answer lists. */
function manyLevelsTurns(n: number): Turn[] {
  const source = `import { defineScript, units, building } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Add ${n} levels");
    for (let i = 2; i < ${n + 2}; i++) building.level(ctx, { name: \`Level \${i}\`, elevation: units.m(3.5 * (i - 1)) });
  },
});
`;
  return [
    { text: "I will add the levels in one script." },
    { tool: "bim_run_script", args: { model_id: MODEL, script: { source } } },
    { tool: "bim_apply_output", args: (ctx) => ((ctx.lastToolAnswer()?.apply_with as { args?: Record<string, unknown> } | undefined)?.args ?? { model_id: MODEL }) },
    { text: `Added ${n} levels.` },
  ];
}

async function addLevel(change?: ReadHook, options: { readonly approve?: "yes" | "no"; readonly readBackMs?: number; readonly turns?: readonly Turn[] } = {}) {
  const server = startInMemoryModelServer();
  await server.seed(starterModel(MODEL));
  const agent: LocalAgent = await startLocalAgent({ server, repoRoot: REPO, approval: () => askPerson(async () => options.approve ?? "yes"), runId: "run-read-back", agentName: "test agent" });
  try {
    const replies = recordedReplies(options.turns ?? addLevelTurns(MODEL, options.approve === "no" ? "Nothing was saved: the person declined." : "Added Level 2 at 3.5 m."));
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    const { tools, reads } = watched(agent.tools, change);
    const events: string[] = [];
    const result = await runAgent({
      task: "Add a level called Level 2 at 3.5 m.", modelId: MODEL, ai, tools, state: agent.state,
      onEvent: (e) => events.push(`${e.type}: ${e.line}`), ...(options.readBackMs !== undefined ? { readBackMs: options.readBackMs } : {}),
    });
    return { result, reads, events, sent: replies.sent.length, levels: await levels(server) };
  } finally {
    await agent.close();
    await server.close();
  }
}

describe("read-back after the last apply", () => {
  it("reads the model back once, with no extra AI call, and states what it verified", async () => {
    const { result, reads, events, sent, levels: after } = await addLevel();
    expect(after).toEqual(["Level 1", "Level 2"]);
    const apply = result.applies[0]!;
    expect(apply.evidence).toMatchObject({ changes: { creates: 1, edits: 0, deletes: 0 }, changedIdCount: 1 });
    const [id] = apply.evidence!.changedIds;
    expect(id).toMatch(/^level-/);

    // One read through the core read tool, of the ids the saved answer named; the recording's six AI turns, no more.
    expect(reads).toEqual([expect.objectContaining({ model_id: MODEL, ids: [id], limit: 1 })]);
    expect(sent).toBe(6);
    expect(result.outcome).toEqual({
      applied: [`Rev ${apply.revision}: 1 create, 0 edits, 0 deletes (${id})`],
      verified: [`Rev ${apply.revision} is in the model`, `1 changed element present (${id})`],
      unverified: [],
      readBack: { tool: READ_BACK_TOOL, status: "confirmed", revision: apply.revision, ids: 1, note: null },
    });
    expect(result.message).toBe(`Added Level 2 at 3.5 m.\n\nRead back at Rev ${apply.revision}, verified: Rev ${apply.revision} is in the model; 1 changed element present (${id}).`);
    expect(events.filter((e) => e.startsWith("verify:"))).toHaveLength(1);
  });

  it("says plainly when the read-back disagrees, and leaves the saved edit as it is", async () => {
    // The read answers as if the element were gone (someone removed it between the save and the read).
    const { result, levels: after } = await addLevel(async (real) => {
      const answer = await real();
      return { ...answer, body: { ...answer.body, rows: [], total: 0 }, text: "" };
    });
    expect(result.status).toBe("done");
    expect(after).toEqual(["Level 1", "Level 2"]);
    expect(result.outcome.readBack?.status).toBe("disagrees");
    expect(result.outcome.unverified).toEqual([expect.stringMatching(/^1 changed element not found on read-back \(level-\w+\)$/)]);
    expect(result.message).toMatch(/\n\nRead back at Rev \d+, NOT verified: 1 changed element not found on read-back \(level-\w+\)\. Verified: Rev \d+ is in the model\. The saved edit stands; check the model\.$/);
  });

  it("is bounded: a read that does not answer in time is reported, never waited on", async () => {
    const { result, reads, levels: after } = await addLevel(() => new Promise<ToolAnswer>(() => {}), { readBackMs: 50 });
    expect(reads).toHaveLength(1);
    expect(after).toEqual(["Level 1", "Level 2"]);
    expect(result.status).toBe("done");
    expect(result.outcome).toMatchObject({ verified: [], readBack: { status: "failed", revision: null, note: "the read failed: no answer within 50 ms" } });
    expect(result.outcome.unverified).toEqual([`Rev ${result.applies[0]!.revision}: not read back (the read failed: no answer within 50 ms)`]);
    expect(result.message).toContain("Not verified: the edit was saved, but the model was not read back (the read failed: no answer within 50 ms).");
  });

  it("looks up every changed id the save names, by id, and marks the ids it did not name unverified", async () => {
    const { result, reads, sent, levels: after } = await addLevel(undefined, { turns: manyLevelsTurns(60) });
    expect(after).toHaveLength(61);
    expect(sent).toBe(4);
    const apply = result.applies[0]!;
    // The saved answer names the first 50 of the 60 created levels; all 50 are asked for, by id, in one read.
    expect(apply.evidence).toMatchObject({ changes: { creates: 60, edits: 0, deletes: 0 }, changedIdCount: 60 });
    const named = apply.evidence!.changedIds;
    expect(named).toHaveLength(50);
    expect(reads).toEqual([{ project_id: "local", model_id: MODEL, branch: "main", ids: named, limit: 50 }]);
    expect(result.outcome).toMatchObject({
      verified: [`Rev ${apply.revision} is in the model`, expect.stringMatching(/^50 changed elements present \(level-\w+, .* and 45 more\)$/)],
      unverified: [`Rev ${apply.revision}: 10 more changed elements not listed by the save, so not read back`],
      readBack: { status: "partial", ids: 50 },
    });
    expect(result.message).toMatch(/\n\nRead back at Rev \d+, verified: .*\. Not verified: Rev \d+: 10 more changed elements not listed by the save, so not read back\.$/);
  });

  it("is served by a read tool that refuses broad queries: it asks only for the changed ids", async () => {
    // A host that will not scan a large model: any read without an id list is refused.
    const narrow = async (real: () => Promise<ToolAnswer>, args: Record<string, unknown>): Promise<ToolAnswer> =>
      Array.isArray(args.ids) && args.ids.length > 0 && !args.kinds && !args.class
        ? real()
        : { body: { message: "This model is large: name the element ids, or a level." }, text: "", isError: true };
    const refused = await narrow(async () => { throw new Error("not reached"); }, { model_id: MODEL, kinds: ["level"] });
    expect(refused.isError).toBe(true);

    const { result, reads } = await addLevel(narrow);
    expect(reads).toHaveLength(1);
    expect(Object.keys(reads[0]!).sort()).toEqual(["branch", "ids", "limit", "model_id", "project_id"]);
    expect(result.outcome.readBack).toMatchObject({ status: "confirmed", ids: 1 });
  });

  it("reads nothing back when nothing was saved", async () => {
    const { result, reads } = await addLevel(undefined, { approve: "no" });
    expect(result.applies).toEqual([expect.objectContaining({ landed: false, evidence: null })]);
    expect(reads).toEqual([]);
    expect(result.outcome).toEqual({ applied: [], verified: [], unverified: [], readBack: null });
    expect(result.message).toBe("Nothing was saved: the person declined.");
  });
});

describe("readBackOutcome", () => {
  const offered = new Set([READ_BACK_TOOL]);
  const evidence = (over: Partial<ApplyEvidence>): ApplyEvidence => ({
    projectId: null, branch: null, level: null, zone: null, changes: null, changedIds: [], changedIdCount: 0, removedIds: null, ...over,
  });
  const reading = (revision: number, ids: readonly string[]): AgentTools => ({
    list: async () => [], close: async () => {},
    call: async () => ({ body: { revision, total: ids.length, rows: ids.map((id) => ({ id })) }, text: "", isError: false }),
  });

  it("checks removed elements are gone and the rest present, a later apply winning", async () => {
    const applies = [
      { landed: true, modelId: "m", revision: 4, evidence: evidence({ changes: { creates: 2, edits: 0, deletes: 0 }, changedIds: ["a", "b"], changedIdCount: 2 }) },
      { landed: true, modelId: "m", revision: 5, evidence: evidence({ changes: { creates: 0, edits: 1, deletes: 1 }, changedIds: ["a", "b"], changedIdCount: 2, removedIds: ["b"] }) },
    ];
    const o = await readBackOutcome(applies, reading(5, ["a"]), { offered });
    expect(o.verified).toEqual(["Rev 4 is in the model (read at Rev 5)", "Rev 5 is in the model", "1 changed element present (a)", "1 removed element gone (b)"]);
    expect(o.unverified).toEqual([]);
    expect(outcomeLine(o)).toBe("Read back at Rev 5, verified: Rev 4 is in the model (read at Rev 5); Rev 5 is in the model; 1 changed element present (a); 1 removed element gone (b).");
  });

  it("reads at most 200 ids, by id, in the area the previews ran on, and marks the rest unverified", async () => {
    const ids = Array.from({ length: 260 }, (_, i) => `e${i}`);
    const sent: Record<string, unknown>[] = [];
    const tools: AgentTools = {
      list: async () => [], close: async () => {},
      call: async (_name, args) => {
        sent.push(args);
        return { body: { revision: 9, rows: strings(args.ids).map((id) => ({ id })) }, text: "", isError: false };
      },
    };
    const big = { landed: true, modelId: "m", revision: 9, evidence: evidence({ projectId: "p", level: "L2", zone: "east", changes: { creates: 260, edits: 0, deletes: 0 }, changedIds: ids, changedIdCount: 260 }) };
    const o = await readBackOutcome([big], tools, { offered });
    expect(sent).toEqual([{ project_id: "p", model_id: "m", level: "L2", zone: "east", ids: ids.slice(0, 200), limit: 200 }]);
    expect(o.verified).toEqual(["Rev 9 is in the model", "200 changed elements present (e0, e1, e2, e3, e4 and 195 more)"]);
    expect(o.unverified).toEqual(["60 changed elements not read back (one read-back reads at most 200)"]);
    expect(o.readBack).toMatchObject({ status: "partial", ids: 200 });

    // Applies on different areas: the ids are read across the model, never in one apply's area alone.
    sent.length = 0;
    const other = { ...big, revision: 8, evidence: evidence({ projectId: "p", level: "L3", changedIds: ["f"], changedIdCount: 1 }) };
    await readBackOutcome([other, big], tools, { offered });
    expect(sent[0]).not.toHaveProperty("level");
  });

  it("counts deletes the save did not name, and never claims what it could not read", async () => {
    const del = { landed: true, modelId: "m", revision: 3, evidence: evidence({ changes: { creates: 1, edits: 0, deletes: 1 }, changedIds: ["n", "old"], changedIdCount: 2 }) };
    const ambiguous = await readBackOutcome([del], reading(3, ["n"]), { offered });
    expect(ambiguous.readBack?.status).toBe("partial");
    expect(ambiguous.unverified).toContain("1 changed element present and 1 gone, of which the preview said 1 is a delete (removed ids unknown)");
    expect((await readBackOutcome([del], reading(3, ["n", "old"]), { offered })).unverified).toEqual(["2 changed elements present and 0 gone, of which the preview said 1 is a delete"]);

    const cut = { landed: true, modelId: "m", revision: 3, evidence: evidence({ changes: { creates: 300, edits: 0, deletes: 0 }, changedIds: ["x"], changedIdCount: 300 }) };
    const partial = await readBackOutcome([cut], reading(3, ["x"]), { offered });
    expect(partial.unverified).toEqual(["Rev 3: 299 more changed elements not listed by the save, so not read back"]);
    expect(partial.readBack?.status).toBe("partial");
    const old = await readBackOutcome([cut], reading(2, ["x"]), { offered });
    expect(old.verified).toEqual([]);
    expect(old.unverified).toContain("Rev 3: the read returned Rev 2, an older revision");

    const none = await readBackOutcome([cut], reading(3, []), { offered: new Set() });
    expect(none.readBack).toMatchObject({ status: "skipped", note: `this tool server does not offer ${READ_BACK_TOOL}` });
    expect(outcomeLine(none)).toMatch(/^Not verified: the edit was saved, but the model was not read back/);
  });

  it("does not verify another branch's revision or infer a deletion from a scoped read", async () => {
    const a = { landed: true, modelId: "m", revision: 3, evidence: evidence({ branch: "one", changedIds: ["x"], changedIdCount: 1 }) };
    const b = { ...a, revision: 4, evidence: evidence({ branch: "two", level: "L1", changedIds: ["x"], removedIds: ["x"], changedIdCount: 1 }) };
    const o = await readBackOutcome([a, b], reading(4, []), { offered });
    expect(o.readBack?.status).toBe("partial");
    expect(o.verified).toEqual(["Rev 4 is in the model"]);
    expect(o.unverified).toEqual([expect.stringContaining("Rev 3: not read back"), expect.stringContaining("does not prove removal")]);
  });

  it("skips conflicting targets and missing ids, and never widens a narrow read", async () => {
    const call = jest.fn(reading(2, ["a"]).call);
    const tools = { ...reading(2, []), call };
    const args = { model_id: "m", branch: "one" };
    for (const saved of [
      { changedIds: ["a"], landed_on: { model_id: "m~two", branch: { id: "two" } } },
      { changedIds: ["a"], model_id: "elsewhere" },
      { action_receipt: { expected: { model: { records: { ids: ["only-predicted"] } } } } },
    ]) {
      const a = { landed: true, modelId: "m", revision: 2, evidence: applyEvidence(args, saved) };
      expect((await readBackOutcome([a], tools, { offered })).readBack?.status).toBe("skipped");
    }
    expect(call).not.toHaveBeenCalled();
    const saved = { changedIds: ["a"], landed_on: { model_id: "m~one", branch: { id: "one" } } };
    const a = { landed: true, modelId: "m", revision: 2, evidence: applyEvidence(args, saved) };
    expect((await readBackOutcome([a], tools, { offered })).readBack?.status).toBe("confirmed");
    expect(call.mock.calls[0]?.[1]).toEqual({ model_id: "m", branch: "one", ids: ["a"], limit: 1 });
  });

  it("rejects stale scope, incomplete rows and failures with a plausible revision", async () => {
    const a = { landed: true, modelId: "m", revision: 2, evidence: evidence({ changedIds: ["a"], changedIdCount: 1, removedIds: ["a"] }) };
    for (const bad of [{ model_id: "other" }, { branch: "other" }, { total: 1 }, { status: "refused" }, { rows: [{ id: "z" }] }, { revision: Infinity }]) {
      const tools = { ...reading(2, []), call: async () => ({ body: { revision: 2, rows: [], ...bad }, text: "", isError: false }) };
      const o = await readBackOutcome([a], tools, { offered });
      expect(o.readBack?.status).toBe("failed");
      expect(o.verified).toEqual([]);
    }
  });

  it("cancels an in-flight read, never verifies a late result and never calls again", async () => {
    const abort = new AbortController();
    const a = { landed: true, modelId: "m", revision: 2, evidence: evidence({ changedIds: ["a"], changedIdCount: 1 }) };
    let calls = 0;
    let propagated = false;
    const tools: AgentTools = {
      ...reading(2, []),
      async call(_name, _args, _meta, signal) {
        calls++;
        abort.abort();
        propagated = Boolean(signal?.aborted);
        return { body: { revision: 2, rows: [{ id: "a" }] }, text: "", isError: false };
      },
    };
    const o = await readBackOutcome([a], tools, { offered, signal: abort.signal });
    expect(o.readBack?.status).toBe("skipped");
    expect(o.verified).toEqual([]);
    expect(calls).toBe(1);
    expect(propagated).toBe(true);
  });
});
