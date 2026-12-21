/**
 * @jest-environment node
 *
 * A model server that doesn't review merges (no approval provider: its welcome
 * doesn't advertise `branches:merge`) can't take a merge proposal. The editor
 * says "Merge reviews are unavailable"; the script path must say so too, at
 * the preview and at apply, and never claim a proposal no one can review.
 *
 * Fails before the fix: `branches.proposeMerge` previewed, then answered
 * `branch_result: "proposed"` with a `proposal_id` and ran checks, though no
 * reviewer could see it and another client listed the branch with no proposal.
 * With merge reviews (control) the proposal is still made.
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { BranchRef } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { AgentSession, MergeApprovalSource } from "@permitzip/bim-sync";
import { LOCAL_SCHEMAS, MERGE_REVIEWS_UNAVAILABLE_MESSAGE, createBimToolServer, sessionBranchActions } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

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

/** Reviews merges with no responsibilities: enough for the server to preview them. */
const reviews: MergeApprovalSource = {
  responsibilitiesFor: async () => ({ responsibilities: [], approvals: [], leads: [], rules: {} }),
  proposalFor: async () => null,
};

async function connect(models: LocalModelServer): Promise<(name: string, args: Body) => Promise<Body>> {
  const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
  const client = new Client({ name: "propose-merge-unavailable", version: "1.0.0" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { approve: true } }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return async (name, args) => bodyOf(await client.callTool({ name, arguments: args }));
}

describe("branches.proposeMerge on a model server with no merge reviews", () => {
  const model_id = "no-reviews-demo";
  let models: LocalModelServer;
  let call: (name: string, args: Body) => Promise<Body>;

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    call = await connect(models);
  }, 120_000);

  afterAll(async () => {
    await models.close();
  });

  it("refuses at the preview, in words, with nothing to apply; Main and the proposal list stay as they were", async () => {
    const started = await call("bim_run_script", { model_id, script: { source: script('branches.create(ctx, { name: "West hall" });') } });
    const created = await call("bim_apply_output", (started.apply_with as { args: Body }).args);
    expect(created).toMatchObject({ status: "saved", branch_result: "started" });
    const mainBefore = await models.head(model_id);

    const preview = await call("bim_run_script", { model_id, branch: "West hall", script: { source: script('branches.proposeMerge(ctx, { summary: "Ready" });') } });
    expect(preview.status).not.toBe("previewed");
    expect(preview.message).toBe(MERGE_REVIEWS_UNAVAILABLE_MESSAGE);
    expect(preview.apply_with).toBeUndefined();
    expect(JSON.stringify(preview)).not.toContain("proposal_id");

    // A fresh client agrees: no branch claims a proposal.
    const fresh = await connect(models);
    const listed = await fresh("bim_run_script", { model_id, script: { source: script('ctx.report("list", branches.list(ctx));') } });
    const list = (listed.report as { label: string; value: { name: string; proposal?: unknown }[] }[])[0]!.value;
    expect(list.find((b) => b.name === "West hall")?.proposal ?? null).toBeNull();
    expect((await models.head(model_id))?.revision).toBe(mainBefore?.revision);
  }, 180_000);

  it("the branch action itself refuses and records nothing (a host that skips the preview check)", async () => {
    const ref: BranchRef = { createdBy: "me", createdAt: "2026-12-01", baseModelId: "demo", branchId: "b", modelId: "demo~b", name: "Study", baseRevision: 0, state: "open" };
    const model = { ...starterModel("demo~b"), revision: 3 };
    let asked = 0;
    const session = {
      model: () => model, branch: () => ref, revision: () => 3,
      branchesAvailable: () => true, mergeAvailable: () => false,
      mergeRequest: async () => { asked += 1; throw new Error("never asked"); },
      request: async () => { asked += 1; return { type: "changed_between_result", ids: [] }; },
    } as unknown as AgentSession;
    const actions = await sessionBranchActions()({} as never, "west");
    expect(await actions.proposeMerge({ session, userId: "someone" })).toEqual({ status: "refused", message: MERGE_REVIEWS_UNAVAILABLE_MESSAGE });
    expect(await actions.proposals?.({ session })).toEqual([]);
    expect(asked).toBe(0);
  });
});

describe("branches.proposeMerge on a model server that reviews merges (control)", () => {
  const model_id = "reviews-demo";
  let models: LocalModelServer;
  let call: (name: string, args: Body) => Promise<Body>;

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: reviews });
    await models.seed(starterModel(model_id));
    call = await connect(models);
  }, 120_000);

  afterAll(async () => {
    await models.close();
  });

  it("previews, and the approved proposal carries its id and checks", async () => {
    const started = await call("bim_run_script", { model_id, script: { source: script('branches.create(ctx, { name: "East hall" });') } });
    expect(await call("bim_apply_output", (started.apply_with as { args: Body }).args)).toMatchObject({ branch_result: "started" });
    const preview = await call("bim_run_script", { model_id, branch: "East hall", script: { source: script('branches.proposeMerge(ctx, { summary: "Ready" });') } });
    expect(preview).toMatchObject({ status: "previewed", kind: "branch_action" });
    const proposed = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(proposed).toMatchObject({ status: "saved", branch_result: "proposed", proposal_id: expect.any(String) });
  }, 180_000);
});
