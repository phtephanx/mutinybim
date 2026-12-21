/**
 * @jest-environment node
 *
 * Covers:
 * - #672: Script-first hosted branching (`branches` kit) + explicit `branch`
 *   targeting on core MCP tools within the 10-tool core budget.
 * - Real-world composite `model_id` splitting (`"base~branchId"` -> base + branch).
 * - #669: Disjoint-changeset rebase on `bim_apply_output` (both script runs and
 *   outside outputs), while keeping strict revision pinning when `selection_context`
 *   or `action_receipt_id` is present or when the output changes at HEAD.
 */
import { asElementId } from "@permitzip/bim-kernel";
import type { MergeApprovalSource } from "@permitzip/bim-sync";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  CORE_TOOL_BUDGET,
  LOCAL_SCHEMAS,
  createBimToolServer,
  normalizeBranchModelArgs,
  withBranchRouting,
} from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";
import { outputHash } from "../src/scripts/change-summary";

/** The server reviews merges (`branches:merge`), with no responsibilities: a proposal has somewhere to go. */
const MERGE_REVIEWS: MergeApprovalSource = {
  responsibilitiesFor: async () => ({ responsibilities: [], approvals: [], leads: [], rules: {} }),
  proposalFor: async () => null,
};

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

function levelScript(levelId: string, name: string, elevationMm: number, reviewActions = false): string {
  return [
    'import { defineScript } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: { levels: true },",
    "  parameters: {},",
    "  run(ctx) {",
    ...(reviewActions ? ["    ctx.reviewActions();"] : []),
    `    ctx.edit({ type: "create_level", levelId: ${JSON.stringify(levelId)}, name: ${JSON.stringify(name)}, elevationMm: ${elevationMm} });`,
    `    ctx.label(${JSON.stringify(`Add ${name}`)});`,
    "  },",
    "});",
    "",
  ].join("\n");
}

function branchScript(body: string, label?: string): string {
  return [
    'import { defineScript, branches } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: {},",
    "  parameters: {},",
    "  run(ctx) {",
    `    ${body}`,
    ...(label ? [`    ctx.label(${JSON.stringify(label)});`] : []),
    "  },",
    "});",
    "",
  ].join("\n");
}

describe("normalizeBranchModelArgs composite model_id splitting", () => {
  it("splits composite base~branchId into base model_id and branch when branch is omitted or matches", () => {
    expect(normalizeBranchModelArgs({ model_id: "demo-site~624678f6c9ef" })).toEqual({
      model_id: "demo-site",
      branch: "624678f6c9ef",
    });
    expect(normalizeBranchModelArgs({ model_id: "demo-site~624678f6c9ef", branch: "624678f6c9ef" })).toEqual({
      model_id: "demo-site",
      branch: "624678f6c9ef",
    });
    expect(normalizeBranchModelArgs({ model_id: "demo-site", branch: " Option B " })).toEqual({
      model_id: "demo-site",
      branch: "Option B",
    });
  });

  it("refuses conflicting composite model_id and branch arguments", () => {
    expect(() =>
      normalizeBranchModelArgs({ model_id: "demo-site~624678f6c9ef", branch: "other-branch" }),
    ).toThrow(/Conflicting branch targets/);
  });
});

describe("hosted branching (#672) and disjoint-changeset rebase (#669)", () => {
  let models: LocalModelServer;
  let client: Client;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: MERGE_REVIEWS });
    await models.seed(starterModel("demo"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branching-and-rebase", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  it.each([false, true])("rechecks the floor reached by a stair after a storey insertion (explicit %s)", async (explicit) => {
    const model_id = explicit ? "named-top" : "inferred-top";
    await models.seed(starterModel(model_id));
    const preview = (source: string, kinds?: string[]) => call("bim_run_script", {
      model_id, script: { source, reads: { levels: true, ...(kinds ? { kinds } : {}) } },
    });
    const apply = (result: Body) => call("bim_apply_output", (result.apply_with as { args: Body }).args);
    const setup = levelScript("upper", "Level 2", 3000).replace("ctx.label", `ctx.edit({
      type: "create_element", kind: "architecture.stair", elementId: "flight", levelId: "level-1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
      ${explicit ? 'values: { "architecture.top_level": "upper" },' : ""}
    }); ctx.label`);
    expect((await apply(await preview(setup))).status).toBe("saved");
    const moveFlight = (y = 300) => preview(`import { defineScript } from "@permitzip/bim-script";
      export default defineScript({
        kind: "layout", reads: { levels: true, kinds: ["architecture.stair"] }, parameters: {},
        run(ctx) {
          ctx.edit({ type: "set_element_placement", elementId: "flight", placement: {
            kind: "line", levelId: "level-1", start: { x: 0, y: ${y} }, end: { x: 4480, y: ${y} },
            startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom"
          } });
          ctx.label("Move the flight");
        }
      });`, ["architecture.stair"]);
    // Control: with no edit between preview and apply, the move saves.
    expect((await apply(await moveFlight(150))).status).toBe("saved");
    const proposed = await moveFlight();
    expect(proposed).toMatchObject({ status: "previewed" });
    expect((await apply(await preview(levelScript("mid", "Mezzanine", 1500)))).status).toBe("saved");
    expect((await apply(proposed)).status).toBe(explicit ? "saved" : "stale_preview");
    if (!explicit) {
      // A fresh preview names the storey the stair now reaches, and saves.
      const fresh = await moveFlight(450);
      expect(fresh.resolved_storeys).toEqual([{ inferred: true, baseId: "level-1", topId: "mid", riseMm: 1500 }]);
      expect((await apply(fresh)).status).toBe("saved");
    }
    if (explicit) {
      const fresh = await moveFlight(600);
      const raise = levelScript("upper", "Level 2", 4300).replace("create_level", "update_level");
      expect((await apply(await preview(raise))).status).toBe("saved");
      expect((await apply(fresh)).status).toBe("stale_preview");
    }
    expect(proposed.resolved_storeys).toEqual([{ inferred: !explicit, baseId: "level-1", topId: "upper", riseMm: 3000 }]);
  }, 120_000);

  it("audits a loaded review snapshot without exposing notes or diagnosing an area slice (#1180)", async () => {
    const model = starterModel("owner-test");
    await models.seed({ ...model, elements: { ...model.elements, omitted: {
      id: asElementId("omitted"), kind: "drawing_item", shape: "markup", ownerId: asElementId("retired"),
      version: 1, authoredRev: {}, points: [{ x: 40, y: 50 }, { x: 35, y: 32 }],
      markup: { tool: "marker", status: "open", color: "#dc2626", widthMm: 2, note: "Restricted note" },
    } } });
    const args = { model_id: "owner-test" };
    const result = await call("bim_validation_issues", args);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "orphaned_markup", ownerId: "retired", markupId: "omitted" }));
    expect(JSON.stringify(result)).not.toContain("Restricted note");
    expect((await call("bim_model_summary", args)).openIssues).toBe(result.total);
    const level = Object.values(model.elements).find(el => el.kind === "level");
    expect(level).toBeDefined();
    const area = await call("bim_validation_issues", { ...args, level: level!.id });
    expect(area.note).toContain("not checked");
    expect(JSON.stringify(area.issues)).not.toContain("orphaned_markup");
  });

  it("warns in the rebase preview, preserves the note on apply and reports the missing owner (#1180)", async () => {
    const model_id = "owner-rebase";
    await models.seed(starterModel(model_id));
    const preview = (body: string, branch: string) => call("bim_run_script", {
      model_id, branch,
      script: { source: branchScript(body).replace("reads: {}", "reads: { all: true }") },
    });
    const apply = async (body: string, branch: string) => {
      const result = await preview(body, branch);
      expect(result).toMatchObject({ status: "previewed" });
      const saved = await call("bim_apply_output", (result.apply_with as { args: Body }).args);
      expect(saved.status).toBe("saved");
      return saved;
    };
    await apply('ctx.edit({ type: "create_sheet", sheetId: "owner-sheet", number: "M-809", name: "Review" });', "main");
    await apply('ctx.edit({ type: "create_sheet", sheetId: "next-sheet", number: "A-809", name: "Review" });', "main");
    const created = await apply('branches.create(ctx, { name: "Owner review" });', "main");
    const id = (created.branch as { id: string }).id;
    await apply('ctx.edit({ type: "add_sheet_markup", itemId: "owner-callout", sheetId: "owner-sheet", points: [{x:100,y:100},{x:80,y:120}], markup: {tool:"marker",status:"open",widthMm:2,color:"#dc2626",markupKind:"callout",note:"Keep this note"} });', id);
    await apply('ctx.edit({ type: "add_sheet_markup", itemId: "next-callout", sheetId: "next-sheet", points: [{x:100,y:100},{x:80,y:120}], markup: {tool:"marker",status:"open",widthMm:2,color:"#dc2626",markupKind:"callout",note:"Another private note"} });', id);
    const rebase = "branches.rebaseFromMain(ctx);";
    expect((await preview(rebase, id)).markup_warning).toBeUndefined();
    await apply('ctx.edit({ type: "delete_sheet", sheetId: "owner-sheet" });', "main");
    const pending = await preview(rebase, id);
    expect(pending.markup_warning).toContain("owner-callout");
    expect(pending.markup_warning).toContain("owner-sheet");
    expect(pending.markup_warning).not.toContain("Keep this note");
    const saved = await call("bim_apply_output", (pending.apply_with as { args: Body }).args);
    expect(saved.message).toContain("owner-callout");
    const check = await call("bim_validation_issues", { model_id, branch: id });
    expect(check.issues).toContainEqual(expect.objectContaining({ markupId: "owner-callout", ownerId: "owner-sheet" }));
    expect((await models.head(model_id + "~" + id))?.elements["owner-callout"]).toMatchObject({ markup: { note: "Keep this note" } });
    // An earlier orphan must not mask the loss of another sheet on the next rebase.
    await apply('ctx.edit({ type: "delete_sheet", sheetId: "next-sheet" });', "main");
    const second = await preview(rebase, id);
    expect(second.markup_warning).toContain("owner-callout");
    expect(second.markup_warning).toContain("next-callout");
    expect(second.markup_warning).toContain("next-sheet");
    expect(second.markup_warning).toContain("at risk of being omitted: 1.");
    expect(second.markup_warning).not.toMatch(/Keep this note|Another private note/);
    const updated = await call("bim_apply_output", (second.apply_with as { args: Body }).args);
    expect(updated.status).toBe("saved");
    const after = await call("bim_validation_issues", { model_id, branch: id });
    expect(after.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ markupId: "owner-callout", ownerId: "owner-sheet" }),
      expect.objectContaining({ markupId: "next-callout", ownerId: "next-sheet" }),
    ]));
    expect((await models.head(model_id + "~" + id))?.elements["next-callout"]).toMatchObject({ markup: { note: "Another private note" } });
  }, 120_000);

  it("stays within the 10-tool core budget and documents branches via bim_script_reference", async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);

    const byNamespace = await call("bim_script_reference", { namespace: "branches" });
    expect(byNamespace.namespace).toBe("branches");
    const fnNames = (byNamespace.functions as { name: string }[]).map((f) => f.name);
    expect(fnNames).toEqual([
      "branches.current",
      "branches.list",
      "branches.create",
      "branches.checkout",
      "branches.proposeMerge",
      "branches.rebaseFromMain",
      "branches.mergeInto",
      "branches.setApprovals",
      "branches.approvals",
      "branches.rebase",
      "branches.close",
      "branches.discardChanges",
      "branches.ownRevisions",
      "branches.undo",
    ]);
    expect((byNamespace.recipes as { name: string }[]).map((r) => r.name)).toContain("Hosted model branching");

    const bySearch = await call("bim_script_reference", { search: "branch" });
    const hitNames = (bySearch.hits as { name: string }[]).map((h) => h.name);
    expect(hitNames).toEqual(expect.arrayContaining(["branches.create", "branches.checkout", "branches.proposeMerge"]));

    const byRebaseSearch = await call("bim_script_reference", { search: "rebaseFromMain" });
    expect((byRebaseSearch.hits as { name: string }[]).map((h) => h.name)).toContain("branches.rebaseFromMain");
  }, 120_000);

  it("creates a branch via script, isolates edits, supports explicit branch + composite model_id targeting, proposes merge, and checks out Main", async () => {
    const initialSummary = await call("bim_model_summary", { model_id: "demo" });
    expect(initialSummary.current_branch).toBeNull();
    expect(initialSummary.branches).toEqual([]);

    // Proposing merge on Main is rejected at preview time.
    const badMergePreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.proposeMerge(ctx, { summary: "Nope" });'), reads: {} },
    });
    expect(badMergePreview).toMatchObject({ status: "has_issues", kind: "branch_action", nothing_changed: true });
    expect(String(badMergePreview.message)).toContain("Main");

    // 1. Create hosted branch "Option B" via script-first flow.
    const createPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.create(ctx, { name: "Option B" });', "Start Option B"), reads: {} },
    });
    expect(createPreview).toMatchObject({
      status: "previewed",
      kind: "branch_action",
      approval: "session_allowed",
      branch: null,
      branch_action: { action: "create", name: "Option B" },
    });
    const created = await call("bim_apply_output", (createPreview.apply_with as { args: Body }).args);
    expect(created).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "create",
      branch_result: "started",
      thread: "not_switched",
      branch: { name: "Option B", state: "open" },
    });
    const branchId = (created.branch as { id: string }).id;
    expect(branchId).toBeTruthy();
    // Creating a branch doesn't move the connection: Main is still the target until an explicit checkout.
    expect(await call("bim_model_summary", { model_id: "demo" })).toMatchObject({ current_branch: null });
    const switchPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.checkout(ctx, { target: "Option B" });'), reads: {} },
    });
    expect(await call("bim_apply_output", (switchPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved", branch_result: "checked_out", thread: "switched" });

    // Duplicate open branch name is rejected at preview time.
    const dupPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.create(ctx, { name: "Option B" });'), reads: {} },
    });
    expect(dupPreview).toMatchObject({ status: "has_issues", kind: "branch_action", nothing_changed: true });
    expect(String(dupPreview.message)).toContain("already open");

    // 2. Subsequent edit script lands on Option B (thread's active branch) while Main stays untouched.
    const editPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-opt-b", "Level Option B", 4200), reads: { levels: true } },
    });
    expect(editPreview).toMatchObject({
      status: "previewed",
      kind: "edits",
      branch: { id: branchId, name: "Option B" },
    });
    const editSaved = await call("bim_apply_output", (editPreview.apply_with as { args: Body }).args);
    expect(editSaved).toMatchObject({ status: "saved" });
    expect((await models.head("demo"))?.elements["level-opt-b"]).toBeUndefined();
    expect((await models.head(`demo~${branchId}`))?.elements["level-opt-b"]).toMatchObject({
      kind: "level",
      name: "Level Option B",
    });

    // 3. Inspect branches inside a script via branches.current + branches.list.
    const readBranch = await call("bim_run_script", {
      model_id: "demo",
      script: {
        source: branchScript('ctx.report("cur", branches.current(ctx)); ctx.report("all", branches.list(ctx));'),
        reads: {},
      },
    });
    expect(readBranch).toMatchObject({
      status: "reported",
      branch: { id: branchId, name: "Option B" },
    });
    expect(readBranch.report).toEqual([
      { label: "cur", value: expect.objectContaining({ id: branchId, name: "Option B", state: "open" }) },
      { label: "all", value: [expect.objectContaining({ id: branchId, name: "Option B", state: "open" })] },
    ]);

    // 4. Explicit `branch` arg overrides the active branch cleanly.
    const mainSummary = await call("bim_model_summary", { model_id: "demo", branch: "main" });
    expect(mainSummary.current_branch).toBeNull();
    const byNameQuery = await call("bim_query_elements", { model_id: "demo", branch: "option b", kinds: ["level"] });
    expect((byNameQuery.rows as { id: string }[]).map((r) => r.id)).toContain("level-opt-b");
    const missingBranch = await call("bim_model_summary", { model_id: "demo", branch: "nonexistent" });
    expect(String(missingBranch.message)).toContain("Option B");

    // 5. Composite model_id ("demo~<branchId>") works gracefully without access refusal.
    const compositeSummary = await call("bim_model_summary", { model_id: `demo~${branchId}` });
    expect(compositeSummary.current_branch).toMatchObject({ id: branchId, name: "Option B" });
    const compositeRun = await call("bim_run_script", {
      model_id: `demo~${branchId}`,
      script: { source: levelScript("level-composite", "Level Composite", 7800), reads: { levels: true } },
    });
    expect(compositeRun).toMatchObject({
      status: "previewed",
      branch: { id: branchId, name: "Option B" },
    });
    const compositeApplyArgs = (compositeRun.apply_with as { args: Body }).args;
    expect(compositeApplyArgs).toMatchObject({ model_id: `demo~${branchId}` });
    expect(compositeApplyArgs.branch).toBeUndefined();
    expect(await call("bim_apply_output", compositeApplyArgs)).toMatchObject({ status: "saved" });
    expect((await models.head(`demo~${branchId}`))?.elements["level-composite"]).toMatchObject({
      kind: "level",
      name: "Level Composite",
    });

    // Conflicting composite model_id + branch is refused cleanly.
    const conflict = await call("bim_model_summary", { model_id: `demo~${branchId}`, branch: "main" });
    expect(String(conflict.message)).toContain("Conflicting branch targets");

    // 6. Propose merge on Option B requires ask_every_time and returns proposal_id.
    const mergePreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.proposeMerge(ctx, { summary: "Add Option B levels" });'), reads: {} },
    });
    expect(mergePreview).toMatchObject({
      status: "previewed",
      kind: "branch_action",
      approval: "ask_every_time",
    });
    const mergeArgs = (mergePreview.apply_with as { args: Body }).args;
    expect(await call("bim_apply_output", { ...mergeArgs, approval: "session_allowed" })).toMatchObject({
      status: "refused",
      nothing_changed: true,
    });
    const merged = await call("bim_apply_output", mergeArgs);
    expect(merged).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "propose_merge",
      branch_result: "proposed",
    });
    expect(typeof merged.proposal_id).toBe("string");

    // 7. Checkout back to Main.
    const checkoutPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.checkout(ctx, { target: "main" });'), reads: {} },
    });
    const checkedOut = await call("bim_apply_output", (checkoutPreview.apply_with as { args: Body }).args);
    expect(checkedOut).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "checkout",
      branch_result: "checked_out",
      branch: null,
      thread: "switched",
    });
    const backOnMain = await call("bim_model_summary", { model_id: "demo" });
    expect(backOnMain.current_branch).toBeNull();
  }, 180_000);

  it("rebases disjoint script edits and outside outputs cleanly onto HEAD while rejecting output-changing edits and pinned receipts (#669)", async () => {
    // 1. Disjoint script-based rebase.
    const previewA = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-rebase-a", "Level Rebase A", 11000), reads: { levels: true } },
    });
    const argsA = (previewA.apply_with as { args: Body }).args;
    const baseRev = Number(argsA.base_revision);

    // Concurrent disjoint commit advances HEAD.
    const previewB = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-rebase-b", "Level Rebase B", 14000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (previewB.apply_with as { args: Body }).args)).toMatchObject({
      status: "saved",
    });

    // Apply original preview A (from baseRev) -> cleanly rebases onto HEAD!
    const savedA = await call("bim_apply_output", argsA);
    expect(savedA).toMatchObject({ status: "saved", rebased_from_revision: baseRev });
    const headAfterScriptRebase = await models.head("demo");
    expect(headAfterScriptRebase?.elements["level-rebase-a"]).toBeDefined();
    expect(headAfterScriptRebase?.elements["level-rebase-b"]).toBeDefined();

    // 2. Output-changing concurrent edit still returns stale_preview naming both revisions.
    const dependentScript = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const count = ctx.model.levels().length;",
      '    ctx.edit({ type: "create_level", levelId: `level-dep-${count}`, name: `Level Dep ${count}`, elevationMm: 20000 + count * 1000 });',
      "  },",
      "});",
      "",
    ].join("\n");
    const depPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: dependentScript, reads: { levels: true } },
    });
    const depArgs = (depPreview.apply_with as { args: Body }).args;
    const bumpPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-bump-dep", "Level Bump Dep", 17000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (bumpPreview.apply_with as { args: Body }).args)).toMatchObject({
      status: "saved",
    });
    const staleDep = await call("bim_apply_output", depArgs);
    expect(staleDep).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(String(staleDep.message)).toContain(`Rev ${depArgs.base_revision}`);

    // 3. Disjoint outside-output rebase.
    const outsideBaseRev = (await models.head("demo"))!.revision;
    const outsideOutput = {
      kind: "edits" as const,
      label: "Outside disjoint level",
      steps: 1,
      batches: [
        {
          type: "batch_edits" as const,
          label: "Outside disjoint level",
          commands: [{ type: "create_level" as const, levelId: "level-outside-a", name: "Level Outside A", elevationMm: 25000 }],
        },
      ],
    };
    const bumpOutside = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-outside-b", "Level Outside B", 28000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (bumpOutside.apply_with as { args: Body }).args)).toMatchObject({
      status: "saved",
    });
    const outsideSaved = await call("bim_apply_output", {
      model_id: "demo",
      base_revision: outsideBaseRev,
      output: outsideOutput,
      provenance: { script_hash: `sha256:${"a".repeat(64)}`, kit_version: "0.1.0", client: "test-outside" },
      output_hash: outputHash(outsideOutput),
      label: "Outside disjoint level",
      steps: 1,
      changes: { creates: 1, edits: 0, deletes: 0 },
      approval: "ask_every_time",
    });
    expect(outsideSaved).toMatchObject({ status: "saved", rebased_from_revision: outsideBaseRev });
    expect((await models.head("demo"))?.elements["level-outside-a"]).toBeDefined();

    // 4. Strict revision pinning stays enforced when action_receipt_id is present.
    const receiptPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-receipt-a", "Level Receipt A", 31000, true), reads: { levels: true } },
    });
    const receiptArgs = (receiptPreview.apply_with as { args: Body }).args;
    expect(typeof receiptArgs.action_receipt_id).toBe("string");
    const bumpReceipt = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-receipt-b", "Level Receipt B", 34000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (bumpReceipt.apply_with as { args: Body }).args)).toMatchObject({
      status: "saved",
    });
    const pinnedStale = await call("bim_apply_output", receiptArgs);
    expect(pinnedStale).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect((await models.head("demo"))?.elements["level-receipt-a"]).toBeUndefined();
  }, 180_000);

  it("rebases Main updates into an open branch via branches.rebaseFromMain and surfaces conflicts without overwriting (#676)", async () => {
    // 1. Rebasing while on Main is refused at preview time.
    const rebaseOnMain = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.rebaseFromMain(ctx, { summary: "Not on branch" });'), reads: {} },
    });
    expect(rebaseOnMain).toMatchObject({ status: "has_issues", kind: "branch_action", nothing_changed: true });
    expect(String(rebaseOnMain.message)).toContain("Main");

    // Seed a shared level on Main before creating the branch so we can later test conflict detection on it.
    const sharedPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-shared-676", "Shared Level", 40000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (sharedPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    // 2. Create hosted branch "Rebase Test", then check it out (creating alone doesn't move the thread).
    const forkRev = (await models.head("demo"))!.revision;
    const createPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.create(ctx, { name: "Rebase Test" });', "Start Rebase Test"), reads: {} },
    });
    const created = await call("bim_apply_output", (createPreview.apply_with as { args: Body }).args);
    expect(created).toMatchObject({ status: "saved", branch_result: "started", branch: { name: "Rebase Test", base_revision: forkRev } });
    const branchId = (created.branch as { id: string }).id;
    const switchPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.checkout(ctx, { target: "Rebase Test" });'), reads: {} },
    });
    expect(await call("bim_apply_output", (switchPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved", branch_result: "checked_out" });

    // 3. Make disjoint edits: one on the branch, one on Main (targeted explicitly via branch: "main").
    const branchEditPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: levelScript("level-branch-676", "Branch Only 676", 44000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (branchEditPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    const mainEditPreview = await call("bim_run_script", {
      model_id: "demo",
      branch: "main",
      script: { source: levelScript("level-main-676", "Main Ahead 676", 48000), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (mainEditPreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    const mainHeadAfter = (await models.head("demo"))!.revision;
    expect(mainHeadAfter).toBeGreaterThan(forkRev);

    // 4. Pull Main into the open branch via branches.rebaseFromMain(ctx).
    const rebasePreview = await call("bim_run_script", {
      model_id: "demo",
      script: {
        source: branchScript('branches.rebaseFromMain(ctx, { summary: "Pull Main updates" });', "Rebase from Main"),
        reads: {},
      },
    });
    expect(rebasePreview).toMatchObject({
      status: "previewed",
      kind: "branch_action",
      approval: "session_allowed",
      branch_action: { action: "rebase_from_main", summary: "Pull Main updates" },
    });
    const rebased = await call("bim_apply_output", (rebasePreview.apply_with as { args: Body }).args);
    expect(rebased).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "rebase_from_main",
      branch_result: "rebased",
      previous_base_revision: forkRev,
      base_revision: mainHeadAfter,
      main_head: mainHeadAfter,
      branch: { id: branchId, base_revision: mainHeadAfter },
    });

    // Branch now has BOTH Main's level-main-676 AND its own level-branch-676; Main does NOT have level-branch-676.
    const branchHead = await models.head(`demo~${branchId}`);
    expect(branchHead?.elements["level-main-676"]).toBeDefined();
    expect(branchHead?.elements["level-branch-676"]).toBeDefined();
    expect((await models.head("demo"))?.elements["level-branch-676"]).toBeUndefined();

    // 5. Rebasing again immediately returns up_to_date.
    const upToDatePreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript("branches.rebaseFromMain(ctx);"), reads: {} },
    });
    const upToDate = await call("bim_apply_output", (upToDatePreview.apply_with as { args: Body }).args);
    expect(upToDate).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "rebase_from_main",
      branch_result: "up_to_date",
      base_revision: mainHeadAfter,
    });

    // 6. Conflicting edits on the same element's name on Main and branch -> conflict with nothing_changed: true.
    const renameScript = (newName: string) =>
      [
        'import { defineScript } from "@permitzip/bim-script";',
        "export default defineScript({",
        '  kind: "layout",',
        "  reads: { levels: true },",
        "  parameters: {},",
        "  run(ctx) {",
        `    ctx.edit({ type: "update_level", levelId: "level-shared-676", name: ${JSON.stringify(newName)} });`,
        `    ctx.label(${JSON.stringify(`Rename shared level to ${newName}`)});`,
        "  },",
        "});",
        "",
      ].join("\n");

    const branchRenamePreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: renameScript("Shared (Branch)"), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (branchRenamePreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    const mainRenamePreview = await call("bim_run_script", {
      model_id: "demo",
      branch: "main",
      script: { source: renameScript("Shared (Main)"), reads: { levels: true } },
    });
    expect(await call("bim_apply_output", (mainRenamePreview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });

    const conflictPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript("branches.rebaseFromMain(ctx);"), reads: {} },
    });
    const conflictResult = await call("bim_apply_output", (conflictPreview.apply_with as { args: Body }).args);
    expect(conflictResult).toMatchObject({
      status: "conflict",
      kind: "branch_action",
      action: "rebase_from_main",
      branch_result: "conflict",
      nothing_changed: true,
      base_revision: mainHeadAfter,
    });
    expect((conflictResult.conflicts as { elementId: string }[]).some((c) => c.elementId === "level-shared-676")).toBe(true);
    // The conflict says which element and field, with both sides' short values (ours: Main, theirs: the branch).
    expect(conflictResult.conflicts).toEqual([expect.objectContaining({
      elementId: "level-shared-676", elementKind: "level", elementName: "Shared (Branch)", kind: "both_modified",
      fields: [expect.objectContaining({ path: "name", ours: "Shared (Main)", theirs: "Shared (Branch)" })],
    })]);
    const branchAfterConflict = await models.head(`demo~${branchId}`);
    expect((branchAfterConflict?.elements["level-shared-676"] as { name?: string } | undefined)?.name).toBe("Shared (Branch)");

    // Resolve the conflict explicitly via branches.rebaseFromMain(ctx, { resolutions }) taking Main ("ours").
    const resolvePreview = await call("bim_run_script", {
      model_id: "demo",
      script: {
        source: branchScript(
          'branches.rebaseFromMain(ctx, { summary: "Accept Main level name", resolutions: [{ elementId: "level-shared-676", choose: "ours" }] });',
        ),
        reads: {},
      },
    });
    const resolveResult = await call("bim_apply_output", (resolvePreview.apply_with as { args: Body }).args);
    expect(resolveResult).toMatchObject({
      status: "saved",
      kind: "branch_action",
      action: "rebase_from_main",
      branch_result: "rebased",
    });
    const branchAfterResolve = await models.head(`demo~${branchId}`);
    expect((branchAfterResolve?.elements["level-shared-676"] as { name?: string } | undefined)?.name).toBe("Shared (Main)");

    // Return active thread to Main cleanly.
    const backToMain = await call("bim_run_script", {
      model_id: "demo",
      script: { source: branchScript('branches.checkout(ctx, { target: "main" });'), reads: {} },
    });
    expect(await call("bim_apply_output", (backToMain.apply_with as { args: Body }).args)).toMatchObject({
      status: "saved",
      branch_result: "checked_out",
      branch: null,
    });
  }, 180_000);

  test("withBranchRouting resolves branch by name, id, or main automatically for custom hosts that ignore args.branch", async () => {
    const routingModels = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: MERGE_REVIEWS });
    await routingModels.seed(starterModel("demo"));
    try {
      const baseHost = createLocalHost({ server: routingModels, repoRoot: REPO_ROOT, approve: "auto" });

      // Create an open branch named "Update 4D and 5D" via the local host.
      let branchId = "";
      await baseHost.withModel({}, { project_id: "local", model_id: "demo" }, async (s) => {
        const reply = await s.request({ type: "branch_create", name: "Update 4D and 5D" });
        if (reply.type !== "branch_saved") throw new Error("expected branch_saved");
        branchId = reply.branch.branchId;
      });
      expect(branchId).toBeTruthy();

      // Minimal custom host that ONLY inspects args.model_id (deliberately strips args.branch,
      // simulating a hosted adapter that only understands `<base>` and `<base>~<branchId>`).
      const seenArgs: Array<{ model_id: string; branch?: string }> = [];
      const minimalHost = withBranchRouting({
        withModel: (extra, args, work) => {
          seenArgs.push({ model_id: args.model_id, ...(args.branch !== undefined ? { branch: args.branch } : {}) });
          return baseHost.withModel(extra, { project_id: args.project_id, model_id: args.model_id }, work);
        },
        withArea: (extra, args, work) => {
          seenArgs.push({ model_id: args.model_id, ...(args.branch !== undefined ? { branch: args.branch } : {}) });
          return baseHost.withArea(extra, { project_id: args.project_id, model_id: args.model_id }, work);
        },
      });

      // 1. Target by exact branch name ("Update 4D and 5D")
      const byName = await minimalHost.withArea({}, { project_id: "local", model_id: "demo", branch: "Update 4D and 5D" }, async (s) => s.branch()?.branchId ?? null);
      expect(byName).toBe(branchId);

      // 2. Target by branch ID
      const byId = await minimalHost.withModel({}, { project_id: "local", model_id: "demo", branch: branchId }, async (s) => s.branch()?.name ?? null);
      expect(byId).toBe("Update 4D and 5D");

      // 3. Target explicit "main" -> preserves branch: "main" and opens base model
      seenArgs.length = 0;
      const onMain = await minimalHost.withModel({}, { project_id: "local", model_id: "demo", branch: "main" }, async (s) => s.branch());
      expect(onMain).toBeNull();
      expect(seenArgs).toEqual([{ model_id: "demo", branch: "main" }]);

      // 4. Idempotent: wrapping an already-wrapped host returns the exact same reference
      expect(withBranchRouting(minimalHost)).toBe(minimalHost);
    } finally {
      await routingModels.close();
    }
  });
});
