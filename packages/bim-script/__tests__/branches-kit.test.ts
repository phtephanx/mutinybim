import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import {
  ScriptBuildError,
  branches,
  checkScriptOutput,
  defineScript,
  kitDeclarations,
  parseScriptOutput,
  runScript,
  queryKitNamespace,
  referenceTopic,
  searchReference,
  sliceModel,
  type SliceBranchInfo,
} from "../src/index";

function baseModel(revision = 5): ModelState {
  return {
    modelId: "demo",
    revision: revision as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const KNOWN_BRANCHES: readonly SliceBranchInfo[] = [
  { id: "br-opt-a", name: "Option A", state: "open", baseRevision: 3 },
  { id: "br-opt-b", name: "Option B", state: "open", baseRevision: 5 },
];

describe("bim-script branches kit (#672)", () => {
  it("reads current branch (null on Main, metadata on a branch) and lists known branches", async () => {
    const inspect = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        ctx.report("current", branches.current(ctx));
        ctx.report("list", branches.list(ctx));
      },
    });

    const onMain = await runScript(inspect, {
      slice: sliceModel(baseModel(), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-read-main",
    });
    expect(onMain.kind).toBe("edits");
    expect(onMain.report).toEqual([
      { label: "current", value: null },
      { label: "list", value: KNOWN_BRANCHES },
    ]);

    const onBranch = await runScript(inspect, {
      slice: sliceModel(baseModel(), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-read-branch",
    });
    expect(onBranch.report).toEqual([
      { label: "current", value: { ...KNOWN_BRANCHES[0], revision: 5 } },
      { label: "list", value: KNOWN_BRANCHES },
    ]);
  });

  it("emits kind: branch_action for create, checkout, and proposeMerge and passes parse + check", async () => {
    const createScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "  Design Option C  ", fromRevision: 3 });
      },
    });
    const created = await runScript(createScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-create",
    });
    expect(created).toMatchObject({
      kind: "branch_action",
      label: 'Create branch "Design Option C" from Rev 3',
      branchAction: { action: "create", name: "Design Option C", fromRevision: 3 },
    });
    expect(parseScriptOutput(created)).toEqual(created);
    expect(checkScriptOutput(baseModel(5), created)).toMatchObject({
      kind: "branch_action",
      ok: true,
      problems: [],
    });
    // fromRevision newer than current revision fails checkScriptOutput
    expect(checkScriptOutput(baseModel(2), created)).toMatchObject({
      kind: "branch_action",
      ok: false,
      problems: [expect.stringContaining("fromRevision (3) is newer")],
    });

    const checkoutScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.checkout(ctx, { target: "Option A" });
      },
    });
    const checkedOut = await runScript(checkoutScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-checkout",
    });
    expect(checkedOut).toMatchObject({
      kind: "branch_action",
      label: 'Switch to branch "Option A"',
      branchAction: { action: "checkout", target: "Option A" },
    });
    expect(parseScriptOutput(checkedOut)).toEqual(checkedOut);

    const mergeScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.proposeMerge(ctx, { summary: "Coordinate Level 2 layout" });
      },
    });
    const proposed = await runScript(mergeScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-propose",
    });
    expect(proposed).toMatchObject({
      kind: "branch_action",
      label: "Propose merge: Coordinate Level 2 layout",
      branchAction: { action: "propose_merge", summary: "Coordinate Level 2 layout" },
    });
    expect(parseScriptOutput(proposed)).toEqual(proposed);

    const rebaseScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.rebaseFromMain(ctx, { summary: "Pull latest Main walls" });
      },
    });
    const rebased = await runScript(rebaseScript, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-rebase",
    });
    expect(rebased).toMatchObject({
      kind: "branch_action",
      label: "Rebase from Main: Pull latest Main walls",
      branchAction: { action: "rebase_from_main", summary: "Pull latest Main walls" },
    });
    expect(parseScriptOutput(rebased)).toEqual(rebased);
    expect(checkScriptOutput(baseModel(5), rebased)).toMatchObject({
      kind: "branch_action",
      ok: true,
      problems: [],
    });

    const rebaseNoSummary = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.rebaseFromMain(ctx);
      },
    });
    const rebasedDefault = await runScript(rebaseNoSummary, {
      slice: sliceModel(baseModel(5), {}, [], [], {}, { branch: KNOWN_BRANCHES[0], branches: KNOWN_BRANCHES }),
      values: {},
      scriptHash: "sha256:branch-rebase-default",
    });
    expect(rebasedDefault).toMatchObject({
      kind: "branch_action",
      label: "Rebase current branch from Main",
      branchAction: { action: "rebase_from_main" },
    });
  });

  describe("branches.close (#1244)", () => {
    const slice = () => sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES });
    const closeScript = (spec: Parameters<typeof branches.close>[1]) =>
      defineScript({ kind: "layout", reads: {}, parameters: {}, run: (ctx) => branches.close(ctx, spec) });

    it("records a close branch action (target trimmed, optional reason) that parses and checks clean", async () => {
      const closed = await runScript(closeScript({ target: "  br-opt-a ", reason: " Carried into the unified set " }), {
        slice: slice(),
        values: {},
        scriptHash: "sha256:branch-close",
      });
      expect(closed).toEqual({
        kind: "branch_action",
        label: 'Close branch "br-opt-a": Carried into the unified set',
        branchAction: { action: "close", target: "br-opt-a", reason: "Carried into the unified set" },
      });
      expect(parseScriptOutput(closed)).toEqual(closed);
      expect(checkScriptOutput(baseModel(5), closed)).toMatchObject({ kind: "branch_action", ok: true, problems: [] });

      const noReason = await runScript(closeScript({ target: "Option B" }), { slice: slice(), values: {}, scriptHash: "sha256:branch-close-2" });
      expect(noReason).toEqual({ kind: "branch_action", label: 'Close branch "Option B"', branchAction: { action: "close", target: "Option B" } });
    });

    it("refuses to close Main and rejects bad targets and reasons", async () => {
      for (const target of ["main", " MAIN "]) {
        await expect(runScript(closeScript({ target }), { slice: slice(), values: {}, scriptHash: "sha256:close-main" })).rejects.toThrow(
          "Main can't be closed",
        );
      }
      for (const spec of [{ target: "" }, { target: "bad\nid" }, { target: "x".repeat(201) }, { target: "br-opt-a", reason: "  " }, { target: "br-opt-a", reason: "r".repeat(401) }]) {
        await expect(runScript(closeScript(spec), { slice: slice(), values: {}, scriptHash: "sha256:close-bad" })).rejects.toBeInstanceOf(ScriptBuildError);
      }
      // A raw output from another runner can't close Main either: the output schema refuses it.
      expect(() => parseScriptOutput({ kind: "branch_action", label: "x", branchAction: { action: "close", target: "Main" } })).toThrow();
      expect(() => parseScriptOutput({ kind: "branch_action", label: "x", branchAction: { action: "close", target: "br-opt-a", delete: true } })).toThrow();
    });

    it("is mutually exclusive with edits and with another branch action", async () => {
      const mixed = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          branches.close(ctx, { target: "br-opt-a" });
          ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
        },
      });
      await expect(runScript(mixed, { slice: slice(), values: {}, scriptHash: "sha256:close-mixed" })).rejects.toThrow(
        "Create, switch, merge or close a branch in its own script first",
      );
      const two = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          branches.close(ctx, { target: "br-opt-a" });
          branches.close(ctx, { target: "br-opt-b" });
        },
      });
      await expect(runScript(two, { slice: slice(), values: {}, scriptHash: "sha256:close-two" })).rejects.toThrow("at most one branch action per run");
    });
  });

  it("validates branch name, checkout target, fromRevision, and summary with ScriptBuildError", async () => {
    const slice = sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES });
    const runBad = async (fn: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0]) => void) => {
      const s = defineScript({ kind: "layout", reads: {}, parameters: {}, run: fn });
      await expect(runScript(s, { slice, values: {}, scriptHash: "sha256:bad" })).rejects.toBeInstanceOf(ScriptBuildError);
    };

    await runBad((ctx) => branches.create(ctx, { name: "   " }));
    await runBad((ctx) => branches.create(ctx, { name: "a".repeat(81) }));
    await runBad((ctx) => branches.create(ctx, { name: "bad\nname" }));
    await runBad((ctx) => branches.create(ctx, { name: "ok", fromRevision: -1 }));
    await runBad((ctx) => branches.create(ctx, { name: "ok", fromRevision: 1.5 }));
    await runBad((ctx) => branches.checkout(ctx, { target: "" }));
    await runBad((ctx) => branches.checkout(ctx, { target: "bad\tbranch" }));
    await runBad((ctx) => branches.proposeMerge(ctx, { summary: "   " }));
    await runBad((ctx) => branches.rebaseFromMain(ctx, { summary: "   " }));
    await runBad((ctx) => branches.rebaseFromMain(ctx, { summary: "bad\nline" }));
  });

  it("enforces mutual exclusion between branch actions and model edits, and allows at most one branch action per script", async () => {
    const slice = sliceModel(baseModel(5), {}, [], [], {}, { branch: null, branches: KNOWN_BRANCHES });

    const branchThenEdit = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "Option C" });
        ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
      },
    });
    await expect(runScript(branchThenEdit, { slice, values: {}, scriptHash: "sha256:mix1" })).rejects.toThrow(
      "Create, switch, merge or close a branch in its own script first, then run your edit script on that branch.",
    );

    const editThenBranch = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        ctx.edit({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
        branches.checkout(ctx, { target: "main" });
      },
    });
    await expect(runScript(editThenBranch, { slice, values: {}, scriptHash: "sha256:mix2" })).rejects.toThrow(
      "Create, switch, merge or close a branch in its own script first, then run your edit script on that branch.",
    );

    const twoBranchActions = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        branches.create(ctx, { name: "Option C" });
        branches.checkout(ctx, { target: "main" });
      },
    });
    await expect(runScript(twoBranchActions, { slice, values: {}, scriptHash: "sha256:two" })).rejects.toThrow(
      "at most one branch action per run",
    );
  });

  it("keeps common branch actions discoverable alongside exact close requests", () => {
    expect(searchReference("branch", 8).map((hit) => hit.name)).toEqual(
      expect.arrayContaining(["branches.create", "branches.checkout", "branches.proposeMerge"]),
    );
    for (const query of ["close  branch", "how do I close a branch", "close my branch", "branch-close"]) {
      expect(searchReference(query)[0]?.name).toBe("branches.close");
    }
    expect(searchReference("close pipe branch")[0]?.name).toMatch(/^routes\./);
    for (const query of ["merge branch", "merge a branch into main", "propose branch merge", "send branch for review", "merge to main"]) {
      expect(searchReference(query)[0]?.name).toBe("branches.proposeMerge");
    }
    for (const phrase of ["close branch", "close a branch", "close hosted branch", "close a hosted branch", "branch close", "close the branch", "closing a branch", "close branches", "closing branches", "close hosted branches"]) {
      expect(searchReference(phrase.toUpperCase() + "?")[0]?.name).toBe("branches.close");
      expect(queryKitNamespace("branches", phrase)?.functions[0]?.name).toBe("branches.close");
      // A direct topic lookup still prefers the existing recipe when both are tagged.
      expect(referenceTopic(phrase)?.name).toBe(phrase === "close branch" ? "Hosted model branching" : "branches.close");
    }
  });

  it("surfaces branches kit functions and recipe in reference search and kitDeclarations", () => {
    const hits = searchReference("branch", 20).map((h) => h.name);
    expect(hits).toEqual(
      expect.arrayContaining([
        "branches.current",
        "branches.list",
        "branches.create",
        "branches.checkout",
        "branches.proposeMerge",
        "branches.rebaseFromMain",
        "Hosted model branching",
      ]),
    );
    expect(searchReference("close branch", 3).map((h) => h.name)).toContain("branches.close");
    const dts = kitDeclarations();
    expect(dts).toContain("export const branches:");
    expect(dts).toContain("SliceBranchInfo");
    expect(dts).toContain("BranchCreateSpec");
    expect(dts).toContain("BranchRebaseFromMainSpec");
    expect(dts).toContain("BranchCloseSpec");
    expect(dts).toContain("close(ctx: ScriptContext, spec: BranchCloseSpec): void;");
  });
});
