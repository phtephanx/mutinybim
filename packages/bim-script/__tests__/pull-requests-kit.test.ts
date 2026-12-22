import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, parseScriptOutput, pullRequests, runScript, scriptPullRequestSchema, sliceModel, type ScriptPullRequest } from "../src/index";

function reviewFixture() {
  const model: ModelState = { modelId: "demo", revision: 2 as ModelState["revision"], elements: {}, settings: DEFAULT_SETTINGS, connections: [] };
  const pull: ScriptPullRequest = {
    id: "00000000-0000-4000-8000-000000000001", number: 1, version: 4, title: "Check level", body: "",
    status: "open", author: { id: "author", name: "Alex" }, createdAt: "", updatedAt: "",
    branchId: "upper", branchName: "Upper", targetId: null, targetName: "Main", branchHead: 3, mainHead: 2, baseRevision: 2,
    elementIds: ["level"], blockers: [], canComment: true, reviewers: [{ id: "reviewer", name: "Chris", state: "pending" }],
    checks: null, threads: [], events: [],
  };
  const reads = { pullRequests: pull.id };
  const input = { slice: sliceModel(model, reads, [], [], {}, { pullRequests: [pull] }), values: {}, scriptHash: "sha256:review" };
  return { pull, reads, input };
}

test.each([
  { kind: "revision" as const, id: "99", expected: "3" },
  { kind: "element" as const, id: "level", expected: "level" },
])("previews the same $kind anchor ID the discussion saves", async ({ kind, id, expected }) => {
  const { reads, input } = reviewFixture();
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { pullRequests.finding(ctx, { anchor: { kind, id, revision: 3 }, body: "Check the level." }); },
  });
  const output = await runScript(script, input);
  expect(parseScriptOutput(output)).toMatchObject({ branchAction: { anchor: { kind, id: expected, revision: 3 } } });
});

test("model pull request scripts can request review without choosing recipients, author or decision", async () => {
  const { pull, reads, input } = reviewFixture();
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { pullRequests.requestReview(ctx, { body: "Review the upper level." }); },
  });
  const output = await runScript(script, input);
  const action = { action: "pull_comment", purpose: "request_review", body: "Review the upper level.", id: pull.id, version: pull.version };
  expect(parseScriptOutput(output)).toMatchObject({ kind: "branch_action", branchAction: action });
  for (const fields of [{ recipients: [] }, { author: pull.author }, { agent: pull.author }, { decision: "approved" }, { purpose: "merge" }]) {
    expect(() => parseScriptOutput({ ...output, branchAction: { ...action, ...fields } })).toThrow();
  }
});

test("a script reads which elements and fields conflict, compactly, and nothing a host did not declare", async () => {
  const { pull, reads } = reviewFixture();
  const conflict = {
    elementId: "view-1", elementKind: "view", elementName: "Level 1 ductwork", kind: "both_modified",
    words: "Main and this branch both changed Level 1 ductwork, differently.",
    fields: [
      { path: "name", base: "Ductwork", ours: "Level 1 ductwork", theirs: "L1 ducts" },
      { path: "elementIds", compact: { type: "list", baseSize: 900, ours: { size: 901, added: 1, removed: 0, changed: 0, addedIds: ["duct-a"] }, theirs: { size: 899, added: 0, removed: 1, changed: 0, removedIds: ["duct-7"] } } },
    ],
  };
  // The projection keeps the declared conflict fields and drops anything else a host might attach.
  const blocked = scriptPullRequestSchema.parse({
    ...pull, blockers: ["Resolve the merge conflicts on the branch: 1 element (view-1)."],
    conflicts: [{ ...conflict, record: { secret: true } }], conflictsCount: 40, membership: ["owner"],
  });
  expect(blocked.conflicts).toEqual([conflict]);
  expect(blocked).not.toHaveProperty("membership");
  const model: ModelState = { modelId: "demo", revision: 2 as ModelState["revision"], elements: {}, settings: DEFAULT_SETTINGS, connections: [] };
  const read = (rows: ScriptPullRequest[] | undefined) => runScript(defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("conflicts", { list: pullRequests.conflicts(ctx), total: pullRequests.get(ctx)?.conflictsCount ?? null }); },
  }), { slice: sliceModel(model, reads, [], [], {}, rows ? { pullRequests: rows } : {}), values: {}, scriptHash: "sha256:conflicts" });
  const reported = async (rows: ScriptPullRequest[] | undefined) => {
    const output = parseScriptOutput(await read(rows));
    if (!("report" in output) || !output.report) throw new Error("Expected a report");
    return output.report[0]!.value;
  };
  expect(await reported([blocked])).toEqual({ list: [conflict], total: 40 });
  // Control: a request with nothing in conflict reads as an empty list; a host without reviews reads as null.
  expect(await reported([pull])).toEqual({ list: [], total: null });
  expect(await reported(undefined)).toEqual({ list: null, total: null });
});

test("a review script sees the checked revision and skipped removals, without undeclared data", async () => {
  const { pull, reads, input } = reviewFixture();
  const scope = { model: "source" as const, baseRevision: 2, targetRevision: 4 };
  const checks = { scope, revision: 3, checked: 0, removed: 1, complete: true, total: 0, words: "Inspect the comparison.",
    counts: { error: 0, warning: 0, info: 0 }, top: [] };
  const visible = scriptPullRequestSchema.parse({
    ...pull, mainHead: 4, checks: { ...checks, scope: { ...scope, private: "withheld" }, membership: ["owner"] },
  });
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("checks", pullRequests.get(ctx)?.checks ?? null); },
  });
  const output = await runScript(script, { ...input, slice: { ...input.slice, pullRequests: [visible] } });
  expect("report" in output && output.report?.[0]?.value).toEqual(checks);
});

test("scripts can explain destination roles without receiving admin identities or merge authority", async () => {
  const { pull, reads, input } = reviewFixture();
  const policy = { allowOwnerMerge: true, hasMergeAdmins: true };
  const visible = scriptPullRequestSchema.parse({
    ...pull, canMerge: true, mergePolicy: { ...policy, mergeAdminIds: ["private"] },
  });
  expect(visible).not.toHaveProperty("canMerge");
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("roles", pullRequests.get(ctx)?.mergePolicy ?? null); },
  });
  const output = await runScript(script, { ...input, slice: { ...input.slice, pullRequests: [visible] } });
  expect("report" in output && output.report?.[0]?.value).toEqual(policy);
});
