/**
 * @jest-environment node
 *
 * #1339: `branches.create(ctx, { from })`, `branches.mergeInto(ctx, { source, target })`
 * and `branches.rebase(ctx)` through the core tools only (bim_run_script →
 * bim_apply_output). The preview lists creates, edits, deletes and conflicts;
 * a person approves every merge (ask_every_time); it lands as one revision on
 * the target branch. Main is never a target: it only changes through the
 * reviewed merge (proposeMerge).
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { BranchRef } from "@permitzip/bim-kernel";
import { AgentSession, agentActor } from "@permitzip/bim-sync";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import {
  CORE_TOOL_BUDGET,
  LOCAL_SCHEMAS,
  createBimToolServer,
  parentLineMergedIntoMain,
  rebaseChildRefusal,
  resolveMergeIntoTargets,
} from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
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
  name: "Unified",
  baseRevision: 1,
  createdBy: "someone",
  createdAt: "2026-12-01T00:00:00.000Z",
  state: "open",
  ...over,
} as BranchRef);

describe("rebaseChildRefusal", () => {
  const parent = ref({});
  const middle = ref({ branchId: "b2", parentBranchId: "b1", state: "merged" });
  const child = ref({ branchId: "b3", parentBranchId: "b2", name: "Waiting", state: "merge_proposed" });

  it("finds an open review through a merged branch", () => {
    expect(rebaseChildRefusal(parent, [child, middle, parent])).toContain("Waiting");
  });

  it("does not name a blocker from a different model with the same branch ids", () => {
    const foreign = { ...child, baseModelId: "private", modelId: "private~b3", name: "Private review" };
    expect(rebaseChildRefusal(parent, [parent, middle, foreign])).toBeNull();
    expect(rebaseChildRefusal(parent, [parent, { ...middle, baseModelId: "other" }, child])).toBeNull();
  });

  it("ignores siblings, closed copies and incomplete paths", () => {
    expect(rebaseChildRefusal(parent, [parent, child, ref({ branchId: "sibling" })])).toBeNull();
    expect(rebaseChildRefusal(parent, [parent, middle, { ...child, state: "closed" }])).toBeNull();
    expect(rebaseChildRefusal(parent, [parent, { ...middle, state: "closed" }, child])).toBeNull();
  });
});

describe("resolveMergeIntoTargets (#1339)", () => {
  const known = [ref({}), ref({ branchId: "b2", modelId: "m~b2", name: "Plumbing", parentBranchId: "b1" }), ref({ branchId: "b3", modelId: "m~b3", name: "Old", state: "closed" })];

  it("resolves source (or the current branch) and target by id or name", () => {
    expect(resolveMergeIntoTargets(known, null, "Plumbing", "b1")).toMatchObject({ ok: true, source: { branchId: "b2" }, target: { branchId: "b1" } });
    expect(resolveMergeIntoTargets(known, known[1]!, undefined, "unified")).toMatchObject({ ok: true, source: { branchId: "b2" }, target: { branchId: "b1" } });
  });

  it("refuses Main as a target, Main as a source, itself, a closed branch and Main with no source", () => {
    expect(resolveMergeIntoTargets(known, known[1]!, undefined, "main")).toEqual({ ok: false, message: expect.stringContaining("branches.proposeMerge") });
    expect(resolveMergeIntoTargets(known, null, "main", "b1")).toEqual({ ok: false, message: expect.stringContaining("Main isn't merged into a branch") });
    expect(resolveMergeIntoTargets(known, null, "b1", "b1")).toEqual({ ok: false, message: expect.stringContaining("into itself") });
    expect(resolveMergeIntoTargets(known, null, "b2", "Old")).toEqual({ ok: false, message: expect.stringContaining("closed") });
    expect(resolveMergeIntoTargets(known, null, undefined, "b1")).toEqual({ ok: false, message: expect.stringContaining("on Main") });
  });
});

describe("parentLineMergedIntoMain (re-parent on merge)", () => {
  const p = ref({ branchId: "p", modelId: "m~p", name: "Rooms" });
  const c = ref({ branchId: "c", modelId: "m~c", name: "Rooms and ceilings", parentBranchId: "p" });
  const d = ref({ branchId: "d", modelId: "m~d", name: "Ceiling heights", parentBranchId: "c" });

  it("goes to Main for a branch of Main, and for one whose every parent already merged", () => {
    expect(parentLineMergedIntoMain(p, [p])).toBe(true);
    expect(parentLineMergedIntoMain(c, [{ ...p, state: "merged" }, c])).toBe(true);
    expect(parentLineMergedIntoMain(d, [{ ...p, state: "merged" }, { ...c, state: "merged" }, d])).toBe(true);
  });

  it("stays on the parent while it is open, closed without merging, or not in the list", () => {
    expect(parentLineMergedIntoMain(c, [p, c])).toBe(false);
    expect(parentLineMergedIntoMain(c, [{ ...p, state: "closed" }, c])).toBe(false);
    expect(parentLineMergedIntoMain(c, [c])).toBe(false);
    expect(parentLineMergedIntoMain(c, [{ ...p, baseModelId: "other", modelId: "other~p", state: "merged" }, c])).toBe(false);
    expect(parentLineMergedIntoMain(c, [{ ...p, parentBranchId: c.branchId, state: "merged" }, c])).toBe(false);
    // C merged into P, P still open: D goes to P, not Main.
    expect(parentLineMergedIntoMain(d, [p, { ...c, state: "merged" }, d])).toBe(false);
  });
});

describe("branch to branch through the core MCP tools (#1339)", () => {
  let models: LocalModelServer;
  let approve = true;
  const prompts: string[] = [];
  let client: Client;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  const model_id = "merge-into-demo";

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-merge-into", version: "1.0.0" }, { capabilities: { elicitation: {} } });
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
  const level = (id: string, name: string, mm: number) => script(`ctx.edit({ type: "create_level", levelId: ${JSON.stringify(id)}, name: ${JSON.stringify(name)}, elevationMm: ${mm} });`, "{ levels: true }");
  const rename = (id: string, name: string) => script(`ctx.edit({ type: "update_level", levelId: ${JSON.stringify(id)}, name: ${JSON.stringify(name)} });`, "{ levels: true }");

  it("finds mergeInto and create-from in the reference within the core tool budget", async () => {
    expect((await client.listTools()).tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    const found = await call("bim_script_reference", { search: "merge a branch into another branch" });
    expect((found.hits as { name: string }[]).slice(0, 5).map((h) => h.name)).toContain("branches.mergeInto");
    const fork = await call("bim_script_reference", { search: "branch from a branch" });
    expect((fork.hits as { name: string }[]).slice(0, 5).map((h) => h.name)).toContain("branches.create");
    const ns = await call("bim_script_reference", { namespace: "branches" });
    expect((ns.functions as { name: string }[]).map((f) => f.name)).toEqual(expect.arrayContaining(["branches.mergeInto", "branches.rebase", "branches.rebaseFromMain"]));
  });

  it("forks B from A, previews the merge, asks every time, and lands one revision on A; Main unchanged", async () => {
    const mainBefore = await models.head(model_id);
    const a = await apply(script('branches.create(ctx, { name: "Unified set" });'));
    const aId = (a.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "Unified set" });'));
    await apply(level("lvl-shared", "Shared", 3000));
    const b = await apply(script('branches.create(ctx, { name: "Plumbing", from: "Unified set" });'));
    expect(b).toMatchObject({ status: "saved", branch_result: "started" });
    await apply(script('branches.checkout(ctx, { target: "Plumbing" });'));
    const bId = (b.branch as { id: string }).id;
    const listed = await report('ctx.report("list", branches.list(ctx)); ctx.report("current", branches.current(ctx));');
    expect(listed.list).toContainEqual(expect.objectContaining({ id: bId, parentId: aId }));
    expect(listed.list).toContainEqual(expect.objectContaining({ id: aId, parentId: null }));
    expect(listed.current).toMatchObject({ id: bId, parentId: aId });

    // B (current): a new level, a rename, a removal. A: its own level.
    await apply(level("lvl-plumb", "Plumbing chase", 8000));
    await apply(rename("lvl-shared", "Shared (plumbing)"));
    await apply(script('ctx.edit({ type: "delete_elements", ids: ["lvl-shared"], policy: "disconnect" });', "{ levels: true }"));
    await apply(level("lvl-a", "A only", 6000), { branch: aId });
    const aBefore = await models.head(`${model_id}~${aId}`);

    const preview = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified set", summary: "Condensate interface" });') } });
    expect(preview).toMatchObject({
      status: "previewed",
      kind: "branch_action",
      branch_action: { action: "merge_into", target: "Unified set", summary: "Condensate interface" },
      merge_into: { status: "preview", source: { id: bId }, target: { id: aId }, creates: ["lvl-plumb"], deletes: ["lvl-shared"], conflicts: [] },
      approval: "ask_every_time",
      approval_reasons: [expect.stringContaining("approval each time")],
    });
    expect((preview.apply_with as { args: { changes: unknown } }).args.changes).toEqual({ creates: 1, edits: 0, deletes: 1 });
    expect((await models.head(`${model_id}~${aId}`))?.revision).toBe(aBefore?.revision);

    // Closing a branch is a separate side effect. Show it both before and at approval.
    const closing = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified set", closeSource: true });') } });
    expect(closing.message).toContain('also close "Plumbing"');
    approve = false;
    try {
      expect(await call("bim_apply_output", (closing.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(prompts.at(-1)).toContain("close the source branch");
    } finally {
      approve = true;
    }

    // A decline lands nothing; approving lands one revision.
    const count = prompts.length;
    approve = false;
    try {
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
    } finally {
      approve = true;
    }
    expect(prompts[count]).toContain("into branch \"Unified set\"");
    expect(prompts[count]).toContain("1 new, 0 changed, 1 removed");
    expect((await models.head(`${model_id}~${aId}`))?.revision).toBe(aBefore?.revision);
    const bBefore = await models.head(`${model_id}~${bId}`);
    const merged = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(merged).toMatchObject({ status: "saved", action: "merge_into", branch_result: "merged", merge_into: { status: "merged", revision: (aBefore?.revision ?? 0) + 1 } });
    expect(merged.merge_into).toMatchObject({ source: { id: bId }, target: { id: aId } });
    expect(merged.landed_on).toEqual({ model_id: `${model_id}~${aId}`, branch: { id: aId, name: "Unified set" } });

    // A second client follows the receipt, while the first stays on its source.
    const observer = await AgentSession.open({
      url: models.url, token: "local", socketFactory: models.socketFactory,
      actor: agentActor("reviewer", "read-back", "Independent reviewer"),
      modelId: (merged.landed_on as { model_id: string }).model_id,
    });
    try {
      expect(observer.revision()).toBe((aBefore?.revision ?? 0) + 1);
      expect(observer.model().elements["lvl-plumb"]).toBeDefined();
      expect(observer.model().elements["lvl-a"]).toBeDefined();
    } finally {
      observer.close();
    }
    expect((await report('ctx.report("source", branches.current(ctx));')).source).toMatchObject({ id: bId });
    expect((await models.head(`${model_id}~${bId}`))?.revision).toBe(bBefore?.revision);
    const aAfter = await models.head(`${model_id}~${aId}`);
    expect(aAfter?.revision).toBe((aBefore?.revision ?? 0) + 1);
    expect(aAfter?.elements["lvl-plumb"]).toBeDefined();
    expect(aAfter?.elements["lvl-a"]).toBeDefined();
    expect(aAfter?.elements["lvl-shared"]).toBeUndefined();
    expect((await models.head(model_id))?.revision).toBe(mainBefore?.revision);

    // A second merge has nothing new: refused at preview, with nothing to apply.
    const again = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified set" });') } });
    expect(again).toMatchObject({ status: "has_issues", merge_into: { status: "up_to_date" } });
    expect(again.apply_with).toBeUndefined();
  }, 240_000);

  it("reports a conflict with ids and fields, then settles it with resolutions", async () => {
    const a = await apply(script('branches.create(ctx, { name: "Unified 2" });'));
    const aId = (a.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "Unified 2" });'));
    await apply(level("lvl-c", "Base", 3000));
    await apply(script('branches.create(ctx, { name: "Mech 2", from: "Unified 2" });'));
    await apply(script('branches.checkout(ctx, { target: "Mech 2" });'));
    await apply(rename("lvl-c", "From mech"));
    await apply(rename("lvl-c", "From unified"), { branch: aId });
    const conflict = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified 2" });') } });
    expect(conflict).toMatchObject({ status: "has_issues", merge_into: { status: "conflict", conflicts: [expect.objectContaining({ elementId: "lvl-c", elementKind: "level", elementName: "From mech", kind: "both_modified", fields: [{ path: "name", base: "Base", ours: "From unified", theirs: "From mech" }] })] } });
    expect(conflict.apply_with).toBeUndefined();
    const settled = await apply(script('branches.mergeInto(ctx, { target: "Unified 2", resolutions: [{ elementId: "lvl-c", field: "name", choose: "theirs" }] });'));
    expect(settled).toMatchObject({ status: "saved", branch_result: "merged" });
    expect((await models.head(`${model_id}~${aId}`))?.elements["lvl-c"]).toMatchObject({ name: "From mech" });
  }, 240_000);

  it("previews an element pinned on the target as locked_on_target (no apply offered); ours keeps it and the rest lands", async () => {
    const all = "{ all: true }";
    const a = await apply(script('branches.create(ctx, { name: "Unified 4" });'));
    const aId = (a.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "Unified 4" });'));
    await apply(level("lvl-g4", "Ground 4", 0));
    await apply(script('ctx.edit({ type: "create_element", kind: "wall", elementId: "wall-front-4", levelId: "lvl-g4", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 150 } });', all));
    await apply(script('branches.create(ctx, { name: "Facade 4", from: "Unified 4" });'));
    await apply(script('branches.checkout(ctx, { target: "Facade 4" });'));
    await apply(script('ctx.edit({ type: "set_element_thickness", elementIds: ["wall-front-4"], thicknessMm: 300 });', all));
    await apply(level("lvl-canopy-4", "Canopy 4", 4200));
    // The unified set pins the wall after the facade branch started (building.lock: existing conditions, "Pinned by script").
    const pin = script('building.lock(ctx, "wall-front-4");', all).replace("{ defineScript, branches }", "{ defineScript, branches, building }");
    await apply(pin, { branch: aId });
    const aBefore = await models.head(`${model_id}~${aId}`);

    const locked = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified 4" });') } });
    expect(locked).toMatchObject({
      status: "has_issues",
      merge_into: { status: "conflict", creates: ["lvl-canopy-4"], edits: [], conflicts: [expect.objectContaining({ elementId: "wall-front-4", kind: "locked_on_target", lock: expect.objectContaining({ kind: "existing", reason: "Pinned by script" }) })] },
      message: expect.stringContaining("building.unlock"),
    });
    expect(locked.apply_with).toBeUndefined();

    const kept = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified 4", resolutions: [{ elementId: "wall-front-4", choose: "ours" }, { elementId: "wall-elsewhere", choose: "ours" }] });') } });
    expect(kept).toMatchObject({
      status: "previewed",
      merge_into: { status: "preview", conflicts: [], resolutions: [expect.objectContaining({ elementId: "wall-front-4", outcome: "applied" }), expect.objectContaining({ elementId: "wall-elsewhere", outcome: "unmatched" })] },
      message: expect.stringContaining("1 matched nothing in this merge (wall-elsewhere)"),
    });
    expect(await call("bim_apply_output", (kept.apply_with as { args: Body }).args)).toMatchObject({ status: "saved", branch_result: "merged" });
    const aAfter = await models.head(`${model_id}~${aId}`);
    expect(aAfter?.revision).toBe((aBefore?.revision ?? 0) + 1);
    expect(aAfter?.elements["lvl-canopy-4"]).toBeDefined();
    expect(aAfter?.elements["wall-front-4"]).toMatchObject({ thickness: 150, locked: { state: "existing" } });
  }, 240_000);

  it("a record removed on the target branch conflicts in words that name the target, never Main", async () => {
    const a = await apply(script('branches.create(ctx, { name: "Unified 5" });'));
    const aId = (a.branch as { id: string }).id;
    await apply(script('branches.checkout(ctx, { target: "Unified 5" });'));
    await apply(level("lvl-d", "Gone on unified", 3000));
    await apply(script('branches.create(ctx, { name: "Mech 5", from: "Unified 5" });'));
    await apply(script('branches.checkout(ctx, { target: "Mech 5" });'));
    await apply(rename("lvl-d", "Kept by mech"));
    await apply(script('ctx.edit({ type: "delete_elements", ids: ["lvl-d"], policy: "disconnect" });', "{ levels: true }"), { branch: aId });
    const conflict = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "Unified 5" });') } });
    expect(conflict).toMatchObject({ status: "has_issues", merge_into: { status: "conflict", conflicts: [expect.objectContaining({ elementId: "lvl-d", kind: "deleted_on_main" })] } });
    const words = (conflict.merge_into as { conflicts: { words: string }[] }).conflicts[0]!.words;
    expect(words).toBe('Kept by mech was removed on "Unified 5" since the merge base, but "Mech 5" changed it. Resolve lvl-d with "ours" to leave it removed, "theirs" to bring back the copy on "Mech 5", or "custom", then preview the merge again.');
    expect(conflict.apply_with).toBeUndefined();
    // The advice works: "theirs" brings the level back on the target.
    const settled = await apply(script('branches.mergeInto(ctx, { target: "Unified 5", resolutions: [{ elementId: "lvl-d", choose: "theirs" }] });'));
    expect(settled).toMatchObject({ status: "saved", branch_result: "merged" });
    expect((await models.head(`${model_id}~${aId}`))?.elements["lvl-d"]).toMatchObject({ name: "Kept by mech" });
  }, 240_000);

  it("refuses Main as a target in the kit, in a raw output, and leaves Main unchanged", async () => {
    const before = await models.head(model_id);
    const kit = await call("bim_run_script", { model_id, script: { source: script('branches.mergeInto(ctx, { target: "main" });') } });
    expect(kit.status).not.toBe("previewed");
    expect(JSON.stringify(kit)).toContain("branches.proposeMerge");
    expect(kit.apply_with).toBeUndefined();
    const raw = await call("bim_check_output", { model_id, output: { kind: "branch_action", label: "Into Main", branchAction: { action: "merge_into", target: "Main" } } });
    expect(JSON.stringify(raw)).toContain("proposeMerge");
    expect((await models.head(model_id))?.revision).toBe(before?.revision);
  }, 120_000);

  it("refuses a parent rebase before approval when a child pins its history, even after preview", async () => {
    const parent = await apply(script('branches.create(ctx, { name: "Coordination" });'));
    const branch = (parent.branch as { id: string }).id;
    const preview = (body: string) => call("bim_run_script", { model_id, branch, script: { source: script(body) } });
    const before = await preview("branches.rebase(ctx);");
    expect(before.status).toBe("previewed");
    const child = await apply(script('branches.create(ctx, { name: "Review copy", from: "Coordination" });'));
    const count = prompts.length;
    for (const body of ["branches.rebase(ctx);", "branches.rebaseFromMain(ctx);"]) {
      const blocked = await preview(body);
      expect(blocked).toMatchObject({ status: "has_issues", message: expect.stringContaining("Review copy"), nothing_changed: true });
      expect(blocked.checks).toMatchObject([{ status: "refused", problems: [blocked.message] }]);
      expect(blocked.apply_with).toBeUndefined();
      expect(blocked.lands_without_approval).not.toBe(true);
    }
    expect(await call("bim_apply_output", (before.apply_with as { args: Body }).args)).toMatchObject({
      status: "refused", message: expect.stringContaining("Review copy"), nothing_changed: true,
    });
    expect(prompts).toHaveLength(count);
    const target = (child.branch as { id: string }).id;
    await apply(script(`branches.close(ctx, { target: "${target}", reason: "Finished review" });`));
    expect((await preview("branches.rebase(ctx);")).status).toBe("previewed");
  }, 240_000);

  it("rebases a child onto its parent, and runs the branch-merge-into example", async () => {
    const a = await apply(script('branches.create(ctx, { name: "Unified 3" });'));
    const aId = (a.branch as { id: string }).id;
    await apply(script('branches.create(ctx, { name: "Elec 3", from: "Unified 3" });'));
    await apply(script('branches.checkout(ctx, { target: "Elec 3" });'));
    await apply(level("lvl-parent", "Parent level", 4000), { branch: aId });
    const rebased = await apply(script("branches.rebase(ctx);"));
    expect(rebased).toMatchObject({ status: "saved", branch_result: "rebased" });
    expect(String(rebased.message)).toContain('onto "Unified 3"');
    const ontoMain = await call("bim_run_script", { model_id, script: { source: script('branches.rebase(ctx, { onto: "main" });') } });
    expect(ontoMain).toMatchObject({ status: "has_issues", message: expect.stringContaining("started from another branch") });

    const source = KIT_EXAMPLE_SOURCES["branch-merge-into"];
    expect(source).toBeDefined();
    const inspect = await call("bim_run_script", { model_id, script: { source } });
    expect(inspect.status).toBe("reported");
    expect(JSON.stringify(inspect.report)).toContain("Unified 3");
    await apply(level("lvl-elec", "Elec level", 9000));
    const preview = await call("bim_run_script", { model_id, script: { source }, values: { step: "merge", source: "Elec 3", target: "Unified 3" } });
    expect(preview).toMatchObject({ status: "previewed", merge_into: { creates: ["lvl-elec"] } });
    expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved", branch_result: "merged" });
  }, 240_000);
});
