/**
 * @jest-environment node
 *
 * #1244: `branches.close(ctx, { target, reason? })` closes a hosted branch
 * through the core tools only (bim_run_script → bim_apply_output). The model
 * server's `branch_close` keeps the branch's history and makes it read-only;
 * closing is never a delete. Main, a merged or closed branch, an unknown
 * target and a branch the caller may not edit are refused.
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { BranchRef } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import type { AgentSession } from "@permitzip/bim-sync";
import {
  CORE_TOOL_BUDGET,
  LOCAL_SCHEMAS,
  closeBranchSession,
  createBimToolServer,
  resolveCloseTarget,
} from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
  READ_ONLY_REFUSAL,
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

function script(body: string, reads = "{}"): string {
  return [
    'import { defineScript, branches } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    `  reads: ${reads},`,
    "  parameters: {},",
    "  run(ctx) {",
    `    ${body}`,
    "  },",
    "});",
    "",
  ].join("\n");
}

const ref = (over: Partial<BranchRef>): BranchRef => ({
  modelId: "m~b1",
  baseModelId: "m",
  branchId: "b1",
  name: "Test branch",
  baseRevision: 1,
  createdBy: "someone",
  createdAt: "2026-12-01T00:00:00.000Z",
  state: "open",
  ...over,
} as BranchRef);

describe("resolveCloseTarget (#1244)", () => {
  const known = [ref({}), ref({ branchId: "b2", modelId: "m~b2", name: "Merged", state: "merged" }), ref({ branchId: "b3", modelId: "m~b3", name: "Old", state: "closed" })];

  it("resolves an open branch by id, composite id or name", () => {
    for (const target of ["b1", "m~b1", "test BRANCH"]) {
      expect(resolveCloseTarget(known, target, "m")).toMatchObject({ ok: true, branch: { branchId: "b1" } });
    }
  });

  it("never substitutes a matching display name for an unavailable composite id", () => {
    expect(resolveCloseTarget([ref({ name: "m~missing" })], "m~missing", "m")).toMatchObject({ ok: false });
    expect(resolveCloseTarget([ref({ baseModelId: "other", modelId: "other~b1" })], "b1", "m")).toMatchObject({ ok: false });
  });

  it("refuses Main, merged, closed, unknown and another model's composite id", () => {
    expect(resolveCloseTarget(known, "main", "m")).toEqual({ ok: false, message: expect.stringContaining("Main can't be closed") });
    expect(resolveCloseTarget(known, "b2", "m")).toEqual({ ok: false, message: expect.stringContaining("already merged") });
    expect(resolveCloseTarget(known, "Old", "m")).toEqual({ ok: false, message: expect.stringContaining("already closed") });
    expect(resolveCloseTarget(known, "nope", "m")).toEqual({ ok: false, message: expect.stringContaining('No hosted branch "nope"') });
    expect(resolveCloseTarget(known, "other~b1", "m")).toEqual({ ok: false, message: expect.stringContaining("is a branch of model other") });
  });
});

describe("closeBranchSession passes the model server's refusal through (#1244)", () => {
  it("reports a caller who may not close the branch, and sends nothing else", async () => {
    const sent: unknown[] = [];
    const session = {
      branchesAvailable: () => true,
      model: () => ({ modelId: "m" }),
      request: async (msg: { type: string }) => {
        sent.push(msg);
        if (msg.type === "branch_list") return { type: "branches", requestId: "r1", branches: [ref({})] };
        return { type: "request_refused", requestId: "r2", reason: "You can view this model but not start or close branches. Ask a project admin for model editing access." };
      },
    } as unknown as AgentSession;
    const result = await closeBranchSession({ session, target: "Test branch" });
    expect(result).toEqual({ status: "refused", message: expect.stringContaining("not start or close branches") });
    expect(sent).toEqual([{ type: "branch_list" }, { type: "branch_close", branchId: "b1" }]);
  });

  it("refuses without asking the server when branches are unavailable", async () => {
    const session = { branchesAvailable: () => false } as unknown as AgentSession;
    expect(await closeBranchSession({ session, target: "b1" })).toMatchObject({ status: "refused", message: expect.stringContaining("hosted MutinyBIM model server") });
  });
});

describe("branches.close through the core MCP tools (#1244)", () => {
  let models: LocalModelServer;
  let approve = true;
  const prompts: string[] = [];
  let client: Client;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  const model_id = "close-demo";

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-close", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params.message);
      return approve ? { action: "accept", content: { approve: true } } : { action: "decline" };
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  const apply = async (source: string, extra: Body = {}) => {
    const preview = await call("bim_run_script", { model_id, ...extra, script: { source } });
    expect(preview).toMatchObject({ status: "previewed" });
    return call("bim_apply_output", (preview.apply_with as { args: Body }).args);
  };
  const report = async (body: string, extra: Body = {}) => {
    const run = await call("bim_run_script", { model_id, ...extra, script: { source: script(body) } });
    return Object.fromEntries((run.report as { label: string; value: unknown }[]).map((r) => [r.label, r.value]));
  };

  it("documents branches.close in the reference within the core tool budget", async () => {
    expect((await client.listTools()).tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    const found = await call("bim_script_reference", { search: "close a finished branch" });
    expect((found.hits as { name: string }[]).slice(0, 5).map((h) => h.name)).toContain("branches.close");
    const ns = await call("bim_script_reference", { namespace: "branches" });
    expect((ns.functions as { name: string }[]).map((f) => f.name)).toContain("branches.close");
  });

  it("closes a branch after approval: history kept, read-only, thread back on Main, never deleted", async () => {
    const created = await apply(script('branches.create(ctx, { name: "Test branch" });'));
    expect(created).toMatchObject({ status: "saved", branch_result: "started", thread: "not_switched" });
    expect(await apply(script('branches.checkout(ctx, { target: "Test branch" });'))).toMatchObject({ status: "saved", branch_result: "checked_out", thread: "switched" });
    const branchId = (created.branch as { id: string }).id;
    const edited = await apply(script('ctx.edit({ type: "create_level", levelId: "level-close-test", name: "Branch level", elevationMm: 3600 });', "{ levels: true }"));
    expect(edited).toMatchObject({ status: "saved" });
    const branchHead = await models.head(`${model_id}~${branchId}`);
    expect(branchHead?.elements["level-close-test"]).toBeDefined();

    const preview = await call("bim_run_script", {
      model_id,
      script: { source: script('branches.close(ctx, { target: "Test branch", reason: "Carried into the unified set" });') },
    });
    expect(preview).toMatchObject({
      status: "previewed",
      kind: "branch_action",
      label: 'Close branch "Test branch": Carried into the unified set',
      branch_action: { action: "close", target: "Test branch", reason: "Carried into the unified set" },
      close_target: { id: branchId, name: "Test branch", model_id: `${model_id}~${branchId}` },
      approval: "ask_every_time",
      approval_reasons: [expect.stringContaining("history is kept")],
    });
    // Previewing changed nothing.
    expect((await report("ctx.report(\"list\", branches.list(ctx));")).list).toContainEqual(expect.objectContaining({ id: branchId, state: "open" }));

    // A decline leaves the branch open. Retrying must ask again for that exact branch.
    const count = prompts.length;
    approve = false;
    try {
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(prompts[count]).toContain(branchId);
      expect(prompts[count]).toContain("Carried into the unified set");
      const list = await report('ctx.report("list", branches.list(ctx));');
      expect(list.list).toContainEqual(expect.objectContaining({ id: branchId, state: "open" }));
    } finally {
      approve = true;
    }
    const closed = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(prompts).toHaveLength(count + 2);
    expect(closed).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "close",
      branch_result: "closed",
      branch: { id: branchId, name: "Test branch", state: "closed" },
      thread: "switched",
      reason: "Carried into the unified set",
      history_kept: true,
    });
    expect(String(closed.message)).toContain("nothing was deleted");

    // Independent read-back: the branch is listed as closed, its history and elements remain, Main never got them.
    const after = await report('ctx.report("current", branches.current(ctx)); ctx.report("list", branches.list(ctx));');
    expect(after.current).toBeNull();
    expect(after.list).toContainEqual(expect.objectContaining({ id: branchId, name: "Test branch", state: "closed" }));
    const kept = await models.head(`${model_id}~${branchId}`);
    expect(kept?.revision).toBe(branchHead?.revision);
    expect(kept?.elements["level-close-test"]).toEqual(branchHead?.elements["level-close-test"]);
    expect((await models.head(model_id))?.elements["level-close-test"]).toBeUndefined();

    // Read-only: an edit targeted at the closed branch is not saved.
    const editClosed = await call("bim_run_script", {
      model_id,
      branch: branchId,
      script: { source: script('ctx.edit({ type: "create_level", levelId: "level-after-close", name: "After close", elevationMm: 7200 });', "{ levels: true }") },
    });
    const attempt = editClosed.apply_with ? await call("bim_apply_output", (editClosed.apply_with as { args: Body }).args) : editClosed;
    expect(attempt.status).not.toBe("saved");
    expect((await models.head(`${model_id}~${branchId}`))?.elements["level-after-close"]).toBeUndefined();

    // Closing it again is refused at preview, with nothing to apply.
    const again = await call("bim_run_script", { model_id, script: { source: script(`branches.close(ctx, { target: ${JSON.stringify(branchId)} });`) } });
    expect(again).toMatchObject({ status: "has_issues", kind: "branch_action", message: expect.stringContaining("already closed") });
    expect(again.apply_with).toBeUndefined();
  }, 180_000);

  it("refuses to close Main, an unknown branch or a merged one", async () => {
    const main = await call("bim_run_script", { model_id, script: { source: script('branches.close(ctx, { target: "main" });') } });
    expect(main.status).not.toBe("previewed");
    expect(JSON.stringify(main)).toContain("Main can't be closed");
    expect(main.apply_with).toBeUndefined();

    const unknown = await call("bim_run_script", { model_id, script: { source: script('branches.close(ctx, { target: "No such branch" });') } });
    expect(unknown).toMatchObject({ status: "has_issues", message: expect.stringContaining('No hosted branch "No such branch"') });

    // A raw output can't sneak Main past the kit either.
    const raw = await call("bim_check_output", { model_id, output: { kind: "branch_action", label: "Close Main", branchAction: { action: "close", target: "Main" } } });
    expect(JSON.stringify(raw)).toMatch(/Main can't be closed/);
  }, 120_000);

  it("refuses a stale approval when the branch was closed after the preview", async () => {
    const created = await apply(script('branches.create(ctx, { name: "Race branch" });'));
    const branchId = (created.branch as { id: string }).id;
    const first = await call("bim_run_script", { model_id, script: { source: script(`branches.close(ctx, { target: ${JSON.stringify(branchId)} });`) } });
    const second = await call("bim_run_script", { model_id, script: { source: script(`branches.close(ctx, { target: ${JSON.stringify(branchId)}, reason: "second" });`) } });
    expect(await call("bim_apply_output", (first.apply_with as { args: Body }).args)).toMatchObject({ status: "saved", branch_result: "closed" });
    const late = await call("bim_apply_output", (second.apply_with as { args: Body }).args);
    expect(late).toMatchObject({ status: "refused", kind: "branch_action", action: "close", nothing_changed: true });
    expect(String(late.message)).toContain("already closed");
  }, 120_000);

  it("does not transfer a preview to a different branch reusing the same name", async () => {
    const create = script('branches.create(ctx, { name: "Reused name" });');
    const main = script('branches.checkout(ctx, { target: "main" });');
    const original = await apply(create);
    const id = (original.branch as { id: string }).id;
    await apply(main);
    const preview = await call("bim_run_script", {
      model_id, script: { source: script('branches.close(ctx, { target: "Reused name" });') },
    });
    expect(preview.status).toBe("previewed");
    expect(await apply(script(`branches.close(ctx, { target: ${JSON.stringify(id)} });`))).toMatchObject({ branch_result: "closed" });
    const replacement = await apply(create);
    const nextId = (replacement.branch as { id: string }).id;
    expect(nextId).not.toBe(id);
    await apply(main);
    const late = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(late).toMatchObject({ status: "stale_preview", nothing_changed: true });
    const after = await report('ctx.report("list", branches.list(ctx));');
    expect(after.list).toContainEqual(expect.objectContaining({ id: nextId, state: "open" }));
  }, 180_000);

  it("a read-only local host cannot close an open branch through its model read session", async () => {
    const created = await apply(script('branches.create(ctx, { name: "Visible only" });'));
    const id = (created.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "main" });'));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, readOnly: true, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
    const read = new Client({ name: "branch-reader", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await Promise.all([read.connect(a), server.connect(b)]);
      const preview = bodyOf(await read.callTool({ name: "bim_run_script", arguments: {
        model_id, script: { source: script('branches.close(ctx, { target: "Visible only" });') },
      } }));
      expect(preview).toMatchObject({ status: "has_issues", message: READ_ONLY_REFUSAL, nothing_changed: true });
      expect(preview.apply_with).toBeUndefined();
      const after = await report('ctx.report("list", branches.list(ctx));');
      expect(after.list).toContainEqual(expect.objectContaining({ id, state: "open" }));
    } finally {
      await read.close();
      host.dispose();
    }
  }, 120_000);

  it("runs the branch-close example: inspect reports, close closes the named branch", async () => {
    const source = KIT_EXAMPLE_SOURCES["branch-close"];
    expect(source).toBeDefined();
    const created = await apply(script('branches.create(ctx, { name: "Example branch" });'));
    const branchId = (created.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "main" });'));

    const inspect = await call("bim_run_script", { model_id, script: { source } });
    expect(inspect.status).toBe("reported");
    expect(JSON.stringify(inspect.report)).toContain(branchId);

    const preview = await call("bim_run_script", { model_id, script: { source }, values: { step: "close", target: "Example branch", reason: "Example finished" } });
    expect(preview).toMatchObject({ status: "previewed", branch_action: { action: "close", target: "Example branch", reason: "Example finished" } });
    const closed = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(closed).toMatchObject({ status: "saved", branch_result: "closed", branch: { id: branchId, state: "closed" }, thread: "not_switched" });
  }, 120_000);
});
