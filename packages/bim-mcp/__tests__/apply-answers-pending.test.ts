/**
 * @jest-environment node
 *
 * A long bim_apply_output answers "pending" in time instead of leaving the
 * agent's MCP client to time out with the outcome unknown. The apply carries
 * on; the same apply_with.args again reads its result and never lands twice.
 * A slow model server and a person who has not approved yet use the same
 * answer. Nothing saves before the person approves.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer, type ApprovalDecision, type ApprovalGate, type BimToolHost, type ToolResult } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";
import { createApplyLedger } from "../src/scripts/apply-ledger";

type Body = Record<string, unknown>;

const SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
  for (let i = 0; i < 3; i++) ctx.edit({ type: "create_level", levelId: "level-slow-" + i, name: "Slow " + i, elevationMm: 9000 + i * 3000 });
} });`;

const OUTPUT = {
  kind: "edits" as const,
  label: "Add three levels",
  steps: 3,
  batches: [{
    type: "batch_edits" as const,
    label: "Add three levels",
    commands: [0, 1, 2].map((i) => ({ type: "create_level" as const, levelId: `level-slow-${i}`, name: `Slow ${i}`, elevationMm: 9000 + i * 3000 })),
  }],
};

/** Below what any test waits for an answer: a call that blocks past it would have timed out at the client. */
const ANSWER_MS = 150;

it("shares the first answer window before switching to short status polls", async () => {
  jest.useFakeTimers();
  try {
    const ended = jest.fn();
    const ledger = createApplyLedger({ ended });
    const saved: ToolResult = { content: [{ type: "text", text: '{"status":"saved","revision":1}' }] };
    const work = jest.fn(() => new Promise<ToolResult>(resolve => setTimeout(() => resolve(saved), 2_000)));
    const stillAllowed = jest.fn(async () => true);
    const call = { key: "same-apply", callerId: "owner", modelId: "demo", extra: {}, work, stillAllowed };
    const answers = Promise.all([ledger.answer(call), ledger.answer(call)]);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(await answers).toEqual([saved, saved]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(stillAllowed).toHaveBeenCalledTimes(1);
    expect(ended).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

describe("an apply that ended before anyone was told it was pending", () => {
  const result = (status: string): ToolResult => ({ content: [{ type: "text", text: JSON.stringify({ status, revision: 1 }) }] });
  const branchAction = (action: string, version: number): ToolResult => ({ content: [{ type: "text", text: JSON.stringify({ status: "saved", kind: "branch_action", action, version }) }] });
  const status = (answer: ToolResult) => (JSON.parse((answer.content[0] as { text: string }).text) as { status: string }).status;
  const callWith = (work: () => Promise<ToolResult>, stillAllowed = async () => true) => ({ key: "same", callerId: "owner", modelId: "demo", extra: {}, work, stillAllowed });

  it("gives a saved result to the same call again, without running it twice", async () => {
    const ended = jest.fn();
    const ledger = createApplyLedger({ ended });
    const work = jest.fn(async () => result("saved"));
    expect(await ledger.answer(callWith(work))).toEqual(result("saved"));
    const again = await ledger.answer(callWith(work));
    expect(JSON.parse((again.content[0] as { text: string }).text)).toMatchObject({ status: "saved", revision: 1 });
    expect(work).toHaveBeenCalledTimes(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it("retries a refusal, but never starts a saved apply over when access changes", async () => {
    const ledger = createApplyLedger();
    const refused = jest.fn(async () => result("refused"));
    await ledger.answer(callWith(refused));
    await ledger.answer(callWith(refused));
    expect(refused).toHaveBeenCalledTimes(2);

    const other = createApplyLedger();
    const saved = jest.fn(async () => result("saved"));
    await other.answer(callWith(saved));
    for (const denied of [async () => false, async () => { throw new Error("Unavailable"); }]) {
      const hidden = await other.answer(callWith(saved, denied));
      // A refusal says what this retry did. The original edit may have landed.
      expect(JSON.parse((hidden.content[0] as { text: string }).text)).toMatchObject({
        status: "refused", nothing_changed: true, message: expect.stringMatching(/This retry changed nothing\. .*may already have saved/),
      });
    }
    expect(await other.answer(callWith(saved))).toEqual(result("saved"));
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it.each(["rebase_from_main", "propose_merge", "pull_comment", "create", "merge_into", "close", "checkout"])("runs the branch action %s again each time it is sent", async (action) => {
    const ledger = createApplyLedger();
    let version = 0;
    const work = jest.fn(async () => branchAction(action, ++version));
    expect(await ledger.answer(callWith(work))).toEqual(branchAction(action, 1));
    expect(await ledger.answer(callWith(work))).toEqual(branchAction(action, 2));
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("replays exactly one branch creation across reconnects and runs a new preview", async () => {
    const ledger = createApplyLedger({ answerMs: 5 });
    const first = Promise.withResolvers<ToolResult>();
    const work = jest.fn(async () => branchAction("create", 2)).mockImplementationOnce(() => first.promise);
    const create = { ...callWith(work), distinctCreation: true };
    expect(status(await ledger.answer(create))).toBe("pending");
    const reading = ledger.answer(create);
    first.resolve(branchAction("create", 1));
    const saved = await reading;
    expect(status(saved)).toBe("saved");
    expect(status(await ledger.answer({ ...create, stillAllowed: async () => false }))).toBe("refused");
    expect(await ledger.answer(create)).toEqual(saved);
    expect(work).toHaveBeenCalledTimes(1);
    expect(await ledger.answer({ ...create, key: "new-preview" })).toEqual(branchAction("create", 2));
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("reads a branch action that answered pending once, then runs it again", async () => {
    const ledger = createApplyLedger({ answerMs: 5 });
    const first = Promise.withResolvers<ToolResult>();
    const work = jest.fn(async () => branchAction("rebase_from_main", 2)).mockImplementationOnce(() => first.promise);
    expect(status(await ledger.answer(callWith(work)))).toBe("pending");
    first.resolve(branchAction("rebase_from_main", 1));
    await new Promise((done) => setTimeout(done, 20));
    // A read that is refused leaves the result for the caller to read later.
    expect(status(await ledger.answer(callWith(work, async () => false)))).toBe("refused");
    expect(JSON.parse((await ledger.answer(callWith(work))).content.map((c) => c.type === "text" ? c.text : "").join(""))).toMatchObject({ status: "saved", version: 1 });
    expect(work).toHaveBeenCalledTimes(1);
    expect(await ledger.answer(callWith(work))).toEqual(branchAction("rebase_from_main", 2));
  });

  it.each(["saved", "refused"])("retains a pending action ending as %s until a waiting caller can read it", async (ending) => {
    const ledger = createApplyLedger({ answerMs: 5 });
    const first = Promise.withResolvers<ToolResult>();
    const work = jest.fn(async () => branchAction("pull_comment", 2)).mockImplementationOnce(() => first.promise);
    expect(status(await ledger.answer(callWith(work)))).toBe("pending");
    const waiting = ledger.answer(callWith(work, async () => { throw new Error("Offline"); }));
    first.resolve(ending === "saved" ? branchAction("pull_comment", 1) : result("refused"));
    expect(status(await waiting)).toBe("refused");
    expect(status(await ledger.answer(callWith(work, async () => false)))).toBe("refused");
    expect(status(await ledger.answer(callWith(work)))).toBe(ending);
    expect(work).toHaveBeenCalledTimes(1);
    expect(await ledger.answer(callWith(work))).toEqual(branchAction("pull_comment", 2));
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("does not repeat the files of a saved edit", async () => {
    const ledger = createApplyLedger();
    const work = jest.fn(async (): Promise<ToolResult> => ({ content: [{ type: "text", text: JSON.stringify({ status: "saved", revision: 1, exported_files: [] }) }] }));
    await ledger.answer(callWith(work));
    await ledger.answer(callWith(work));
    expect(work).toHaveBeenCalledTimes(2);
  });
});

describe("bim_apply_output answers pending instead of timing out", () => {
  let models: LocalModelServer;
  let client: Client | undefined;

  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterEach(async () => {
    await client?.close();
    await models.close();
  });

  async function connect(options: { approvals: ApprovalGate; slowEdit?: Promise<void>; permissions?: { script: boolean; privateNotes: boolean }; grant?: () => Promise<boolean>; ended?: (result: ToolResult) => void }) {
    const edits = { value: 0 };
    const base = createLocalHost({
      server: models,
      repoRoot: resolve(__dirname, "../../.."),
      runner: {
        id: "apply-pending-fixture",
        limits: { memoryMb: 128, outputBytes: 65536, wallMs: 2000 },
        async run() {
          return { ok: true, output: OUTPUT, bytes: 128, ms: 1 };
        },
      },
    });
    const host: BimToolHost = {
      ...base,
      approvals: options.approvals,
      // Shorten the window only when this fixture deliberately holds a save or an
      // approval open. A normal save must exercise the host's immediate receipt path
      // even when a loaded test runner needs more than 150 ms.
      ...(options.slowEdit !== undefined || options.approvals.mode === "elicitation" ? { applyAnswerMs: ANSWER_MS } : {}),
      ...(options.grant ? { canReadApplyResult: options.grant } : {}),
      async authorize(extra, request) {
        if (options.permissions?.script === false) return { ok: false, reason: "Scripts are no longer allowed." };
        return base.authorize(extra, request);
      },
      includePrivateNotes: () => options.permissions?.privateNotes === true,
      ...(options.ended ? { applyEnded: (_extra: unknown, result: ToolResult) => options.ended?.(result) } : {}),
      // The model server is slow to take the edit (a large result while the hosted service is slow).
      edit: async (...args: Parameters<BimToolHost["edit"]>) => {
        edits.value += 1;
        await options.slowEdit;
        return base.edit(...args);
      },
    };
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const connected = new Client({ name: "apply-pending-test", version: "1.0.0" });
    client = connected;
    await Promise.all([server.connect(b), connected.connect(a)]);
    const call = async (name: string, args: Body): Promise<Body> => {
      const read = await connected.callTool({ name, arguments: args });
      return JSON.parse((read.content as { text: string }[])[0]!.text) as Body;
    };
    const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
    expect(preview).toMatchObject({ status: "previewed" });
    return { call, edits, args: (preview.apply_with as { args: Body }).args };
  }

  const levels = async () => Object.keys((await models.head("demo"))!.elements).filter((id) => id.startsWith("level-slow-")).sort();

  it("answers pending while the model server is slow, then reads the saved result and never lands twice", async () => {
    const slow = Promise.withResolvers<void>();
    const ended: ToolResult[] = [];
    const { call, edits, args } = await connect({
      approvals: { mode: "auto", decide: async () => ({ approved: true, by: "auto" }) },
      slowEdit: slow.promise,
      ended: (result) => ended.push(result),
    });
    const before = (await models.head("demo"))!.revision;

    const first = await call("bim_apply_output", args);
    expect(first).toMatchObject({ status: "pending", waiting_for: "saving", model_id: "demo" });
    expect(first.apply_id).toMatch(/^apply_[0-9a-f]{24}$/);
    expect(String(first.next)).toContain("same apply_with.args");
    expect(first).not.toHaveProperty("nothing_changed");

    // Sent again while it still runs: the same apply, not a second one.
    const again = await call("bim_apply_output", args);
    expect(again).toMatchObject({ status: "pending", apply_id: first.apply_id });
    expect(edits.value).toBe(1);

    slow.resolve();
    await waitFor(() => ended.length === 1);
    const read = await call("bim_apply_output", args);
    expect(read).toMatchObject({ status: "saved", revision: before + 1, apply_id: first.apply_id });
    expect(await levels()).toEqual(["level-slow-0", "level-slow-1", "level-slow-2"]);
    // Read as often as the agent likes: still the one save.
    expect(await call("bim_apply_output", args)).toMatchObject({ status: "saved", revision: before + 1 });
    expect(edits.value).toBe(1);
    expect((await models.head("demo"))!.revision).toBe(before + 1);
  });

  it("answers pending with the approval link while the person decides, and lands only once they approve", async () => {
    const answer = Promise.withResolvers<ApprovalDecision>();
    const asked: string[] = [];
    const approvals: ApprovalGate = {
      mode: "elicitation",
      async decide(_extra, proposal, io) {
        asked.push(proposal.summary);
        io.waiting?.({ url: "https://mutiny.example/approvals/req-1", message: "Waiting for the person to approve it." });
        return answer.promise;
      },
    };
    const { call, edits, args } = await connect({ approvals });
    const before = await models.head("demo");

    const first = await call("bim_apply_output", args);
    expect(first).toMatchObject({ status: "pending", waiting_for: "approval", approval_url: "https://mutiny.example/approvals/req-1" });
    expect(String(first.message)).toContain("Nothing is saved until they approve");
    // Waiting for the person changes nothing.
    expect(await models.head("demo")).toEqual(before);
    expect(edits.value).toBe(0);

    const again = await call("bim_apply_output", args);
    expect(again).toMatchObject({ status: "pending", apply_id: first.apply_id, waiting_for: "approval" });
    expect(asked).toHaveLength(1);

    answer.resolve({ approved: true, by: "person" });
    const read = await waitForAnswer(() => call("bim_apply_output", args));
    expect(read).toMatchObject({ status: "saved", revision: before!.revision + 1, apply_id: first.apply_id });
    expect(edits.value).toBe(1);
    expect(asked).toHaveLength(1);
  });

  it("reads a decline once, saves nothing, and asks again on the next send", async () => {
    const answers = [Promise.withResolvers<ApprovalDecision>(), Promise.withResolvers<ApprovalDecision>()];
    let asked = 0;
    const approvals: ApprovalGate = {
      mode: "elicitation",
      async decide() {
        return answers[asked++]!.promise;
      },
    };
    const { call, edits, args } = await connect({ approvals });
    const before = await models.head("demo");

    expect(await call("bim_apply_output", args)).toMatchObject({ status: "pending", waiting_for: "approval" });
    answers[0]!.resolve({ approved: false, declined: true, message: "Not applied: you declined it. Nothing changed." });
    const read = await waitForAnswer(() => call("bim_apply_output", args));
    expect(read).toMatchObject({ status: "not_approved", nothing_changed: true });
    expect(await models.head("demo")).toEqual(before);
    expect(edits.value).toBe(0);

    // The decline was read; the same args again are a new request the person decides.
    expect(await call("bim_apply_output", args)).toMatchObject({ status: "pending", waiting_for: "approval" });
    expect(asked).toBe(2);
    answers[1]!.resolve({ approved: true, by: "person" });
    expect(await waitForAnswer(() => call("bim_apply_output", args))).toMatchObject({ status: "saved", revision: before!.revision + 1 });
    expect(edits.value).toBe(1);
  });

  it.each(["script", "grant"])("does not expose the first approval URL if %s access ended while waiting", async revoked => {
    const answer = Promise.withResolvers<ApprovalDecision>();
    const ended: ToolResult[] = [];
    let connected = true;
    const permissions = { script: true, privateNotes: false };
    const { call, edits, args } = await connect({
      permissions,
      grant: async () => connected,
      ended: result => ended.push(result),
      approvals: {
        mode: "elicitation",
        async decide(_extra, _proposal, io) {
          io.waiting?.({ url: "https://mutiny.example/approvals/private", message: "Awaiting review" });
          if (revoked === "script") permissions.script = false;
          else connected = false;
          return answer.promise;
        },
      },
    });
    const first = await call("bim_apply_output", args);
    answer.resolve({ approved: false, declined: true, message: "Declined." });
    expect(first).toMatchObject({ status: "refused", apply_pending: true });
    expect(first).not.toHaveProperty("nothing_changed");
    await waitFor(() => ended.length === 1);
    expect(JSON.stringify(first)).not.toContain("/approvals/private");
    expect(edits.value).toBe(0);
  });

  it("rechecks script and private-note access before disclosing a pending link or saved receipt", async () => {
    const answer = Promise.withResolvers<ApprovalDecision>();
    const permissions = { script: true, privateNotes: true };
    const { call, edits, args } = await connect({
      permissions,
      approvals: {
        mode: "elicitation",
        async decide(_extra, _proposal, io) {
          io.waiting?.({ url: "https://mutiny.example/approvals/private", message: "Awaiting review" });
          return answer.promise;
        },
      },
    });
    const send = () => call("bim_apply_output", args);
    const first = await send();
    expect(first).toMatchObject({ status: "pending", waiting_for: "approval" });
    permissions.script = false;
    const denied = await send();
    permissions.script = true;
    answer.resolve({ approved: true, by: "person" });
    expect(await waitForAnswer(send)).toMatchObject({ status: "saved", apply_id: first.apply_id });
    permissions.privateNotes = false;
    const hidden = await send();
    permissions.privateNotes = true;
    expect(await send()).toMatchObject({ status: "saved", apply_id: first.apply_id });
    expect(edits.value).toBe(1);
    expect(denied.status).toBe("refused");
    expect(JSON.stringify(denied)).not.toContain("/approvals/private");
    expect(hidden.status).toBe("refused");
    expect(hidden).not.toHaveProperty("revision");
  });

  it("a revoked grant cannot read a quick save through the older preview cache", async () => {
    let allowed = true;
    const { call, args, edits } = await connect({ grant: async () => allowed, approvals: { mode: "auto", decide: async () => ({ approved: true, by: "auto" }) } });
    const saved = await call("bim_apply_output", args);
    expect(saved.status).toBe("saved");
    expect(saved).not.toHaveProperty("apply_id");
    allowed = false;
    const hidden = await call("bim_apply_output", args);
    expect(hidden).toMatchObject({ status: "refused", nothing_changed: true });
    expect(hidden).not.toHaveProperty("revision");
    // Different outer arguments miss the apply ledger but identify the same preview.
    expect(await call("bim_apply_output", { ...args, label: "Retry" })).toEqual(hidden);
    allowed = true;
    expect(await call("bim_apply_output", args)).toEqual(saved);
    expect(edits.value).toBe(1);
  });

  it("answers at once when the apply is quick", async () => {
    const grant = jest.fn(async () => true);
    const { call, args } = await connect({ grant, approvals: { mode: "auto", decide: async () => ({ approved: true, by: "auto" }) } });
    const saved = await call("bim_apply_output", args);
    expect(saved).toMatchObject({ status: "saved" });
    expect(saved).not.toHaveProperty("apply_id");
    expect(grant).not.toHaveBeenCalled();
  });
});

async function waitFor(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(done()).toBe(true);
}

/** Sends the same call until it stops answering pending (each answer comes within the answer budget). */
async function waitForAnswer(send: () => Promise<Body>): Promise<Body> {
  for (let i = 0; i < 40; i++) {
    const answer = await send();
    if (answer.status !== "pending") return answer;
  }
  throw new Error("the apply never ended");
}
