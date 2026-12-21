/**
 * @jest-environment node
 *
 * A branch whose merge into Main waits for approval stays `open` on the model
 * server. `branches.list(ctx)` must still say it waits (its `proposal`), keep
 * listing it, list merged and closed branches with their state, and drop the
 * proposal once the branch is closed. Core tools only (bim_run_script →
 * bim_apply_output); no new tool.
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { BranchRef } from "@permitzip/bim-kernel";
import type { MergeApprovalSource } from "@permitzip/bim-sync";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { CORE_TOOL_BUDGET, LOCAL_SCHEMAS, createBimToolServer, sliceBranchContext, toSliceBranchInfo } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

/** The server reviews merges (`branches:merge`), with no responsibilities: a proposal has somewhere to go. */
const MERGE_REVIEWS: MergeApprovalSource = {
  responsibilitiesFor: async () => ({ responsibilities: [], approvals: [], leads: [], rules: {} }),
  proposalFor: async () => null,
};

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;
type Listed = { id: string; name: string; state: string; proposal?: { id: string; state: string } | null };

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

function script(body: string): string {
  return [
    'import { defineScript, branches } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: {},",
    "  parameters: {},",
    "  run(ctx) {",
    `    ${body}`,
    "  },",
    "});",
    "",
  ].join("\n");
}

const ref = (over: Partial<BranchRef>): BranchRef => ({
  modelId: "m~b1", baseModelId: "m", branchId: "b1", name: "West", baseRevision: 1,
  createdBy: "someone", createdAt: "2026-12-01T00:00:00.000Z", state: "open", ...over,
});

describe("toSliceBranchInfo proposal", () => {
  const waiting = [{ branchId: "b1", id: "p-1", state: "open" }];
  it("is the waiting proposal, null when the host knows every proposal, and never on an ended branch", () => {
    expect(toSliceBranchInfo(ref({}))).not.toHaveProperty("proposal");
    expect(toSliceBranchInfo(ref({}), { waiting: [], complete: true })).toMatchObject({ proposal: null });
    expect(toSliceBranchInfo(ref({}), { waiting, complete: true })).toMatchObject({ state: "open", proposal: { id: "p-1", state: "open" } });
    expect(toSliceBranchInfo(ref({ state: "merged" }), { waiting, complete: true })).toMatchObject({ state: "merged", proposal: null });
  });

  it("a cached current branch cannot expose a proposal outside the live branch list", () => {
    const current = ref({});
    expect(sliceBranchContext(current, [], { waiting, complete: true }).branch).not.toHaveProperty("proposal");
    expect(sliceBranchContext(current, [current], { waiting, complete: true }).branch?.proposal?.id).toBe("p-1");
    expect(toSliceBranchInfo(ref({ state: "closed" })).proposal).toBeNull();
  });

  it("stays absent, not null, where a host knows only some proposals", () => {
    expect(toSliceBranchInfo(ref({}), { waiting, complete: false })).toMatchObject({ proposal: { id: "p-1" } });
    expect(toSliceBranchInfo(ref({ branchId: "b2", modelId: "m~b2" }), { waiting, complete: false })).not.toHaveProperty("proposal");
    expect(toSliceBranchInfo(ref({ branchId: "b2", modelId: "m~b2", state: "closed" }), { waiting, complete: false })).toMatchObject({ proposal: null });
  });
});

describe("branches.list(ctx) proposal status through the core MCP tools", () => {
  let models: LocalModelServer;
  let client: Client;
  let proposalsOffline = false;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  const model_id = "proposal-status-demo";

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: MERGE_REVIEWS });
    await models.seed(starterModel(model_id));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
    const server = createBimToolServer({
      host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE,
      branches: async (extra, project) => {
        const actions = await host.branches!(extra, project);
        return proposalsOffline
          ? { ...actions, async proposals() { throw new Error("proposal service offline"); } }
          : actions;
      },
    });
    client = new Client({ name: "branch-proposal-status", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { approve: true } }));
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
  const list = async (extra: Body = {}) => {
    const run = await call("bim_run_script", { model_id, ...extra, script: { source: script('ctx.report("list", branches.list(ctx)); ctx.report("current", branches.current(ctx));') } });
    expect(run).toMatchObject({ status: "reported" });
    const byLabel = Object.fromEntries((run.report as { label: string; value: unknown }[]).map((r) => [r.label, r.value]));
    return { list: byLabel.list as Listed[], current: byLabel.current as Listed | null };
  };

  it("finds the status in the reference within the core tool budget", async () => {
    expect((await client.listTools()).tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    const found = await call("bim_script_reference", { search: "which branches are merge proposed awaiting approval" });
    expect((found.hits as { name: string }[]).slice(0, 5).map((h) => h.name)).toContain("branches.list");
  });

  it("a proposed branch stays listed and open, with its proposal; a plain branch has none; closing ends it", async () => {
    const mainBefore = await models.head(model_id);
    const west = await apply(script('branches.create(ctx, { name: "West hall" });'));
    const westId = (west.branch as { id: string }).id;
    const east = await apply(script('branches.create(ctx, { name: "East hall", from: "main" });'));
    const eastId = (east.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "East hall" });'));

    // A standalone server knows only the proposals made through it: before one, it claims none either way.
    const before = await list({ branch: westId });
    expect(before.list.filter((b) => b.id === westId || b.id === eastId)).toEqual([
      expect.not.objectContaining({ proposal: expect.anything() }),
      expect.not.objectContaining({ proposal: expect.anything() }),
    ]);
    expect(before.list.some((b) => "proposal" in b && b.state === "open")).toBe(false);

    const proposed = await apply(script('branches.proposeMerge(ctx, { summary: "West hall" });'), { branch: westId });
    expect(proposed).toMatchObject({ status: "saved", branch_result: "proposed", proposal_id: expect.any(String) });
    const proposalId = proposed.proposal_id as string;
    // Main is untouched: the merge waits for a person.
    expect((await models.head(model_id))?.revision).toBe(mainBefore?.revision);

    // Read from a fresh run on the branch and from another branch: it is still there, open, and says it waits.
    const onBranch = await list({ branch: westId });
    expect(onBranch.current).toMatchObject({ id: westId, state: "open", proposal: { id: proposalId, state: "open" } });
    // Proposal presence alone cannot tell a script what reviewers decided.
    const example = await call("bim_run_script", { model_id, branch: westId, script: { source: KIT_EXAMPLE_SOURCES["branch-proposals"] } });
    expect(example).toMatchObject({ status: "reported", report: [{ value: {
      current: { id: westId, merge: "pending merge" },
      pendingMerge: [{ id: westId, proposal: { id: proposalId } }],
      open: expect.arrayContaining([expect.objectContaining({ id: eastId, merge: "not known here" })]),
    } }] });
    // This session is on the branch it checked out (East hall); its list still carries West's proposal.
    const onEast = await list();
    expect(onEast.current).toMatchObject({ id: eastId, state: "open" });
    expect(onEast.current).not.toHaveProperty("proposal");
    expect(onEast.list).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: westId,
        state: "open",
        proposal: expect.objectContaining({
          id: proposalId,
          state: "open",
          summary: "West hall",
          checks: expect.objectContaining({ version: 1, blocking: false }),
        }),
      }),
    ]));

    // A failed optional read cannot hide authorized branches or reuse a stale proposal.
    proposalsOffline = true;
    try {
      const unavailable = await list({ branch: westId });
      expect(unavailable.current).toMatchObject({ id: westId, state: "open" });
      expect(unavailable.current).not.toHaveProperty("proposal");
      expect(unavailable.list.map((b) => b.id).sort()).toEqual([westId, eastId].sort());
      expect(unavailable.list.some((b) => "proposal" in b)).toBe(false);
    } finally {
      proposalsOffline = false;
    }

    // Proposing again refreshes the same proposal rather than starting a second one.
    const again = await apply(script('branches.proposeMerge(ctx);'), { branch: westId });
    expect(again).toMatchObject({ proposal_id: proposalId });

    // Closing withdraws it: the branch stays listed, closed, with no waiting proposal.
    await apply(script(`branches.close(ctx, { target: ${JSON.stringify(westId)}, reason: "Superseded" });`));
    const after = await list();
    expect(after.list).toEqual(expect.arrayContaining([expect.objectContaining({ id: westId, state: "closed", proposal: null })]));
  }, 120_000);
});
