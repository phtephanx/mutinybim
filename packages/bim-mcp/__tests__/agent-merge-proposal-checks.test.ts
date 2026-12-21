/**
 * @jest-environment node
 *
 * Automated checks on a merge proposal, like CI on a pull request: proposing a
 * branch into Main through the script path runs the clash, validation and
 * Print Proof checks over what the branch changed and attaches them to the
 * proposal. A script reads them on the branch's `proposal` in `branches.list`
 * from Main or a branch of the same model, never from another model. They
 * do not prevent the server from recording a proposal.
 */
import { sessionBranchActions, sliceBranchContext } from "../src/branches";
import type { AgentSession, MergeApprovalSource } from "@permitzip/bim-sync";
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

/** The server reviews merges (`branches:merge`), with no responsibilities: a proposal has somewhere to go. */
const MERGE_REVIEWS: MergeApprovalSource = {
  responsibilitiesFor: async () => ({ responsibilities: [], approvals: [], leads: [], rules: {} }),
  proposalFor: async () => null,
};

const REPO_ROOT = resolve(__dirname, "../../..");
const FT = 304.8;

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

const duct = (prefix: string, kind: "supply_air" | "return_air", from: [number, number], to: [number, number]) =>
  `ctx.edit({ type: "route_run", idPrefix: "${prefix}", levelId: "level-1", domain: "duct", size: { shape: "rect", width: ${20 * 25.4}, height: ${12 * 25.4} }, elevationMm: ${9 * FT}, system: { id: "sys-${kind}", kind: "${kind}", name: "${kind}" }, points: [{ x: ${from[0] * FT}, y: ${from[1] * FT} }, { x: ${to[0] * FT}, y: ${to[1] * FT} }] });`;

describe("merge proposal checks (script path)", () => {
  const prompts: string[] = [];
  let revokeDuringRead = false;
  let models: LocalModelServer;
  let client: Client;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  const runAndApply = async (model_id: string, source: string, reads: Body = {}) => {
    const preview = await call("bim_run_script", { model_id, script: { source, reads } });
    expect(preview).toMatchObject({ status: "previewed" });
    return call("bim_apply_output", (preview.apply_with as { args: Body }).args);
  };
  const proposals = async (model_id: string) => {
    const read = await call("bim_run_script", { model_id, script: { source: script('ctx.report("proposals", branches.list(ctx).flatMap((b) => b.proposal ? [{ ...b.proposal, branchName: b.name }] : []));'), reads: {} } });
    expect(read).toMatchObject({ status: "reported" });
    return ((read.report as { value: unknown }[])[0]?.value ?? []) as Body[];
  };

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: MERGE_REVIEWS });
    await models.seed(starterModel("checks"));
    await models.seed(starterModel("other"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
    const authorize = host.authorize;
    let checked = false;
    host.authorize = async (extra, ask) => {
      if (revokeDuringRead && ask.action === "script.run") {
        if (checked) return { ok: false, reason: "access revoked" };
        checked = true;
      }
      return authorize(extra, ask);
    };
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "merge-proposal-checks", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async request => {
      prompts.push(request.params.message);
      return { action: "accept", content: { approve: true } };
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  it("attaches clash findings over what the branch changed and reads them back on branches.list", async () => {
    // An old clash on Main, far from the branch's change: not the branch's to answer for.
    expect(await runAndApply("checks", script(`${duct("old-sa", "supply_air", [300, 10], [340, 10])} ${duct("old-ra", "return_air", [320, 0], [320, 30])} ctx.label("Old clash");`, "{ levels: true }"), { levels: true })).toMatchObject({ status: "saved" });
    expect(await runAndApply("checks", script('branches.create(ctx, { name: "Duct reroute" }); ctx.label("Start");'))).toMatchObject({ branch_result: "started" });
    expect(await runAndApply("checks", script('branches.checkout(ctx, { target: "Duct reroute" }); ctx.label("Work there");'))).toMatchObject({ branch_result: "checked_out" });
    expect(await proposals("checks")).toEqual([]);

    // The branch's change: a return duct across a supply duct.
    expect(await runAndApply("checks", script(`${duct("sa1", "supply_air", [10, 10], [50, 10])} ${duct("ra1", "return_air", [30, 0], [30, 30])} ctx.label("Reroute");`, "{ levels: true }"), { levels: true })).toMatchObject({ status: "saved" });

    const proposed = await runAndApply("checks", script('branches.proposeMerge(ctx, { summary: "Reroute the return duct" }); ctx.label("Propose");'));
    expect(proposed).toMatchObject({ status: "saved", action: "propose_merge", branch_result: "proposed" });
    const checks = proposed.checks as { blocking: boolean; total: number; counts: Body; checks: Record<string, { ran: boolean }>; top: { check: string; rule: string; elementIds: string[] }[]; words: string };
    expect(checks).toMatchObject({ scope: { model: "source", baseRevision: expect.any(Number), targetRevision: expect.any(Number) } });
    expect(checks.words).toContain("Source branch");
    expect(checks.blocking).toBe(false);
    expect(checks.checks.clash?.ran).toBe(true);
    expect(checks.checks.validation?.ran).toBe(true);
    expect(checks.checks.sheet?.ran).toBe(true);
    const clashes = checks.top.filter((f) => f.check === "clash" && f.rule === "clash-hard");
    expect(clashes.length).toBeGreaterThan(0);
    expect(clashes.every((f) => f.elementIds.some((id) => id.startsWith("sa1") || id.startsWith("ra1")))).toBe(true);
    expect(checks.top.some((f) => f.elementIds.some((id) => id.startsWith("old-")))).toBe(false);
    expect(String(proposed.message)).toContain("Automated checks:");
    expect(prompts.at(-1)).toContain("into Main");
    expect(proposed.message).toContain("into Main");
    expect(proposed.message).toContain("No model changes were applied.");
    expect(proposed.message).toContain("Check the target branch rules");

    // Read back on the branch, and from Main: the same proposal and checks.
    const mainBeforeCheckout = await call("bim_run_script", {
      model_id: "checks", branch: "main",
      script: { source: script('const read = branches.list; ctx.report("snapshot", read(ctx));'), reads: {} },
    });
    expect(mainBeforeCheckout.status).toBe("reported");
    expect(JSON.stringify(mainBeforeCheckout)).toContain(String(proposed.proposal_id));
    const onBranch = await proposals("checks");
    expect(onBranch).toHaveLength(1);
    expect(onBranch[0]).toMatchObject({ id: proposed.proposal_id, branchName: "Duct reroute", summary: "Reroute the return duct", checks });
    expect(await runAndApply("checks", script('branches.checkout(ctx, { target: "main" }); ctx.label("Main");'))).toMatchObject({ branch_result: "checked_out" });
    expect((await proposals("checks"))[0]).toMatchObject({ id: proposed.proposal_id, checks });

    // Another model never sees them.
    expect(await proposals("other")).toEqual([]);

    revokeDuringRead = true;
    try {
      const read = await call("bim_run_script", { model_id: "checks", script: { source: script('ctx.report("results", branches.list(ctx));'), reads: {} } });
      expect(JSON.stringify(read)).toContain("Access to merge proposals changed");
      expect(JSON.stringify(read)).not.toContain("Reroute the return duct");
    } finally {
      revokeDuringRead = false;
    }
  }, 180_000);

  it("keeps one record per branch: proposing again refreshes it under the same id", async () => {
    expect(await runAndApply("checks", script('branches.checkout(ctx, { target: "Duct reroute" }); ctx.label("Back");'))).toMatchObject({ branch_result: "checked_out" });
    const before = await proposals("checks");
    const again = await runAndApply("checks", script('branches.proposeMerge(ctx, { summary: "Second look" }); ctx.label("Propose again");'));
    expect(again).toMatchObject({ branch_result: "proposed", proposal_id: before[0]?.id });
    const after = await proposals("checks");
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before[0]?.id, summary: "Second look" });
  }, 120_000);

  it("asks to record a nested proposal against its named parent and leaves both targets untouched", async () => {
    const parent = await runAndApply("other", script('branches.create(ctx, { name: "Coordination" });'));
    const parentModel = "other~" + (parent.branch as Body).id;
    expect(await runAndApply("other", script('branches.checkout(ctx, { target: "Coordination" });'))).toMatchObject({ branch_result: "checked_out" });
    const child = await runAndApply("other", script('branches.create(ctx, { name: "Supply" });'));
    expect(child.branch_result).toBe("started");
    expect(await runAndApply("other", script('branches.checkout(ctx, { target: "Supply" });'))).toMatchObject({ branch_result: "checked_out" });
    const edit = script('ctx.edit({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 9000 });', "{ levels: true }");
    expect(await runAndApply("other", edit, { levels: true })).toMatchObject({ status: "saved" });
    const before = await models.head(parentModel);
    const main = await models.head("other");
    expect(before).toBeDefined();
    expect((await models.head("other~" + (child.branch as Body).id))?.elements["roof"]).toBeDefined();
    expect(before?.elements["roof"]).toBeUndefined();
    const preview = await call("bim_run_script", { model_id: "other", script: { source: script("branches.proposeMerge(ctx);"), reads: {} } });
    expect(preview).toMatchObject({
      status: "previewed", label: "Propose merge for review", approval: "ask_every_time",
      approval_reasons: [expect.stringContaining("does not approve or apply the merge")],
    });
    const saved = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(saved.branch_result).toBe("proposed");
    for (const text of [prompts.at(-1), saved.message]) {
      expect(text).toContain("into Coordination");
      expect(text).not.toContain("into Main");
    }
    expect(saved.message).toContain("This server recorded a proposal");
    expect((await proposals("other"))[0]).toMatchObject({ id: saved.proposal_id, branchName: "Supply" });
    expect(await models.head(parentModel)).toEqual(before);
    expect(await models.head("other")).toEqual(main);
  }, 120_000);
});

describe("merge proposal evidence belongs to one project and one branch snapshot", () => {
  const ref = { createdBy: "me", createdAt: "2026-01-01", baseModelId: "demo", branchId: "b", modelId: "demo~b", name: "Study", baseRevision: 0, state: "open" } as const;
  const model = { ...starterModel("demo~b"), modelId: ref.modelId, revision: 3 };
  const sessionFor = (head: number, branchId: string = ref.branchId) => ({
    model: () => model,
    branch: () => ref,
    revision: () => model.revision,
    branchesAvailable: () => true,
    mergeAvailable: () => true,
    mergeRequest: async () => ({ type: "merge_preview_result", preview: { branchId, branchHead: head, mainHead: 0, parts: [] } }),
  } as unknown as AgentSession);

  it("refuses old revision or unrelated branch previews without publishing their checks", async () => {
    const actions = await sessionBranchActions()({} as never, "west");
    for (const session of [sessionFor(2), sessionFor(3, "replacement")]) {
      expect(await actions.proposeMerge({ session, userId: "reviewer" })).toMatchObject({ status: "refused" });
      expect(await actions.proposals?.({ session })).toEqual([]);
    }
  });

  it("keeps two projects with identical model and branch ids separate", async () => {
    const resolveActions = sessionBranchActions();
    const west = await resolveActions({} as never, "west");
    const east = await resolveActions({} as never, "east");
    const session = sessionFor(3);
    expect(await west.proposeMerge({ session, userId: "reviewer" })).toMatchObject({ status: "proposed" });
    expect(await west.proposals?.({ session })).toHaveLength(1);
    expect(await east.proposals?.({ session })).toEqual([]);
    const stored = await west.proposals?.({ session }) ?? [];
    expect(sliceBranchContext(ref, [ref], stored).branch?.proposal).toBeDefined();
    expect(sliceBranchContext(ref, [], stored).branch?.proposal).toBeUndefined();
    expect(sliceBranchContext(ref, [{ ...ref, state: "closed" }], stored).branch?.proposal).toBeNull();
  });

  it("replaces earlier checks with a visible incomplete result if neither the preview nor history says what changed", async () => {
    const actions = await sessionBranchActions()({} as never, "west");
    const session = sessionFor(3);
    const saved = await actions.proposeMerge({ session, userId: "reviewer" });
    if (saved.status !== "proposed") throw new Error("expected a proposal");
    // The server answers the preview with something else, and history is unavailable.
    const offline = { ...session, mergeRequest: async () => ({ type: "merge_apply_result", landed: [], waiting: [], allLanded: false }), request: async () => ({ type: "history_unavailable" }) } as unknown as AgentSession;
    const next = await actions.proposeMerge({ session: offline, userId: "reviewer" });
    expect(next).toMatchObject({ status: "proposed", proposalId: saved.proposalId, checks: { complete: false, blocking: false } });
    expect(await actions.proposals?.({ session })).toMatchObject([{ checks: { complete: false } }]);
  });
});
