/**
 * @jest-environment node
 *
 * #1339: fork a hosted branch from another branch, merge a branch into
 * another branch, and rebase onto the parent, over the sync protocol on the
 * in-memory host. Main stays behind the reviewed merge: a branch-to-branch
 * merge into Main is refused and leaves Main untouched.
 *
 * Fails before #1339: `branch_create` has no `from`, there is no
 * `branch_merge_into`, and branches carry no parent.
 */
import { MERGE_INTO_MAIN_REFUSED, mergeIntoRecordOf, type BimElement } from "@permitzip/bim-kernel";
import {
  BRANCH_EDIT_REQUIRED,
  BRANCHES_MERGE_INTO_FEATURE,
  BranchService,
  InMemoryBranchRegistry,
  MERGE_FROM_MAIN,
  MERGE_INTO_STALE,
  MERGE_INTO_UNAVAILABLE,
  REBASE_ONTO_MAIN_NESTED,
  type InMemoryBranchHost,
} from "../src";
import { storeHistory } from "../src/branches/history";
import { attach, avery, expectAnswer, jordan, settle, startHost, type Attached } from "./support/b8-branch-host";

function airflowOf(el: BimElement | undefined): number {
  const rec = el as { values?: Record<string, unknown>; cfm?: unknown } | undefined;
  const raw = rec?.values?.["mechanical.airflow"] ?? rec?.cfm;
  if (typeof raw !== "number") throw new Error(`Missing airflow on ${el?.id ?? "undefined"}`);
  return raw;
}

/** Main, branch A from Main and branch B from A, with a client on each. */
async function unifiedSet(): Promise<{ host: InMemoryBranchHost; main: Attached; a: Attached; b: Attached; aId: string; bId: string; aModel: string; bModel: string }> {
  const host = await startHost();
  const main = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
  await settle();
  const createdA = expectAnswer(await main.client.request({ type: "branch_create", name: "Unified construction set" }), "branch_saved");
  const createdB = expectAnswer(await main.client.request({ type: "branch_create", name: "Plumbing", from: createdA.branch.branchId }), "branch_saved");
  const servedA = await host.open(createdA.branch.modelId);
  const servedB = await host.open(createdB.branch.modelId);
  if (!servedA || !servedB) throw new Error("branches not served");
  const a = attach(servedA.hub, avery, "a-avery", { modelId: createdA.branch.modelId });
  const b = attach(servedB.hub, avery, "b-avery", { modelId: createdB.branch.modelId });
  await settle();
  return { host, main, a, b, aId: createdA.branch.branchId, bId: createdB.branch.branchId, aModel: createdA.branch.modelId, bModel: createdB.branch.modelId };
}

async function headOf(host: InMemoryBranchHost, modelId: string) {
  const served = await host.open(modelId);
  if (!served) throw new Error(`${modelId} not served`);
  return served.store.head();
}

describe("branch from a branch (#1339)", () => {
  it("records the parent branch and the base revision on that parent; list and current report it", async () => {
    const { host, main, b, aId, bId, aModel } = await unifiedSet();
    const aHead = (await headOf(host, aModel)).revision;
    const list = expectAnswer(await main.client.request({ type: "branch_list" }), "branches");
    const listedB = list.branches.find((x) => x.branchId === bId);
    const listedA = list.branches.find((x) => x.branchId === aId);
    expect(listedB).toMatchObject({ parentBranchId: aId, baseRevision: aHead });
    // A forked from Main: no parent branch (older servers' branches read the same way).
    expect(listedA?.parentBranchId).toBeUndefined();
    expect(b.client.branch()?.branchId).toBe(bId);
    expect(main.client.mergeIntoAvailable()).toBe(true);
  });

  it("reads the parent branch's base for discard after a nested rebase", async () => {
    const { a, b, aId } = await unifiedSet();
    a.client.submit({ type: "create_level", levelId: "lvl-parent-only", name: "Parent only", elevationMm: 4000 });
    for (let i = 0; i < 20 && a.outcomes.length === 0; i++) await settle();
    expect(a.outcomes[0]?.status).toBe("committed");
    const updated = expectAnswer(await b.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    const result = expectAnswer(await b.client.request({ type: "branch_base", ids: ["lvl-parent-only"] }), "branch_base_result");
    expect(result.base).toMatchObject({ parentBranchId: aId, revision: updated.branch.baseRevision, elements: { "lvl-parent-only": { kind: "level" } } });
  });

  it("refuses a fork from a closed branch and a revision newer than the branch", async () => {
    const { main, aId } = await unifiedSet();
    expect((await main.client.request({ type: "branch_create", name: "Too new", from: aId, fromRevision: 10_000 })).type).toBe("request_refused");
    expectAnswer(await main.client.request({ type: "branch_close", branchId: aId }), "branch_saved");
    const refused = expectAnswer(await main.client.request({ type: "branch_create", name: "From closed", from: aId }), "request_refused");
    expect(refused.reason).toMatch(/closed/);
  });
});

describe("merge a branch into another branch (#1339)", () => {
  it("previews creates, edits and deletes without saving, then lands one revision on the target with ids unchanged", async () => {
    const { host, main, a, b, aId, bId, aModel, bModel } = await unifiedSet();
    const step = async (who: Attached, command: Parameters<Attached["client"]["submit"]>[0]) => {
      const n = who.outcomes.length;
      who.client.submit(command);
      for (let i = 0; i < 20 && who.outcomes.length === n; i++) await settle();
      expect(who.outcomes[n]?.status).toBe("committed");
    };
    // A level B inherits from A (through a rebase), so B can remove it.
    await step(a, { type: "create_level", levelId: "lvl-shared", name: "Mezzanine", elevationMm: 4000 });
    expectAnswer(await b.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    await step(a, { type: "set_terminal_cfm", terminalId: "sd-1", cfm: 600 });
    await step(b, { type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await step(b, { type: "create_level", levelId: "lvl-plumb", name: "Plumbing chase", elevationMm: 8000 });
    await step(b, { type: "delete_elements", ids: ["lvl-shared"], policy: "disconnect" });
    const mainBefore = (await host.main.store.head()).revision;
    const aBefore = await headOf(host, aModel);
    const bHead = (await headOf(host, bModel)).revision;

    const preview = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, preview: true }), "branch_merge_into_result");
    expect(preview).toMatchObject({ status: "preview", base: { kind: "fork" }, sourceHead: bHead, targetHead: aBefore.revision, conflicts: [] });
    expect(preview.edits).toContain("sd-2");
    expect(preview.creates).toEqual(["lvl-plumb"]);
    expect(preview.deletes).toEqual(["lvl-shared"]);
    expect(preview.edits).not.toContain("sd-1");
    expect((await headOf(host, aModel)).revision).toBe(aBefore.revision);

    const applied = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: bId, target: aId, summary: "Condensate interface", expect: { sourceHead: preview.sourceHead, targetHead: preview.targetHead } }),
      "branch_merge_into_result",
    );
    expect(applied).toMatchObject({ status: "merged", revision: aBefore.revision + 1 });
    const aAfter = await headOf(host, aModel);
    expect(aAfter.revision).toBe(aBefore.revision + 1);
    expect(airflowOf(aAfter.elements["sd-1"])).toBe(600);
    expect(airflowOf(aAfter.elements["sd-2"])).toBe(430);
    expect(aAfter.elements["lvl-shared"]).toBeUndefined();
    // Ids are kept: the only new id on A is the level B created, under B's id.
    expect(Object.keys(aAfter.elements).filter((id) => !(id in aBefore.elements))).toEqual(["lvl-plumb"]);
    // The landing records the source and its head: the next merge starts there.
    const servedA = await host.open(aModel);
    const [landing] = await servedA!.store.changesSince(aBefore.revision);
    expect(mergeIntoRecordOf(landing!)).toEqual({ sourceModelId: bModel, sourceRevision: bHead, targetRevision: aAfter.revision });
    expect(landing!.command).toMatchObject({ type: "merge_branch_part", label: 'Merge "Plumbing" into "Unified construction set": Condensate interface' });
    // Nothing reached Main.
    expect((await host.main.store.head()).revision).toBe(mainBefore);
  });

  it("reports a same-field conflict with element ids and fields, then settles it with resolutions", async () => {
    const { host, main, a, b, aId, bId, aModel } = await unifiedSet();
    a.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 610 });
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 640 });
    await settle();
    const aBefore = (await headOf(host, aModel)).revision;
    const conflict = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId }), "branch_merge_into_result");
    expect(conflict.status).toBe("conflict");
    expect(conflict.conflicts).toEqual([expect.objectContaining({ elementId: "sd-1", kind: "both_modified", fields: [expect.objectContaining({ ours: 610, theirs: 640 })] })]);
    expect(conflict.message).toMatch(/Nothing was changed/);
    expect((await headOf(host, aModel)).revision).toBe(aBefore);

    // The whole record from the source ("theirs"); a field path works the same for a plain field.
    const resolved = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: bId, target: aId, resolutions: [{ elementId: "sd-1", choose: "theirs" }] }),
      "branch_merge_into_result",
    );
    expect(resolved.status).toBe("merged");
    expect(airflowOf((await headOf(host, aModel)).elements["sd-1"])).toBe(640);
  });

  it("refuses Main as the target, by name or by its line id, and leaves Main untouched", async () => {
    const { host, main, bId } = await unifiedSet();
    const before = (await host.main.store.head()).revision;
    const byName = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: "main" }), "request_refused");
    expect(byName.reason).toBe(MERGE_INTO_MAIN_REFUSED);
    const rows = await host.registry.rows("site-1");
    const rootId = rows.find((r) => r.lineage.parent === null)!.lineage.id;
    const byId = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: rootId }), "request_refused");
    expect(byId.reason).toBe(MERGE_INTO_MAIN_REFUSED);
    expect(expectAnswer(await main.client.request({ type: "branch_merge_into", source: "main", target: bId }), "request_refused").reason).toBe(MERGE_FROM_MAIN);
    expect((await host.main.store.head()).revision).toBe(before);
  });

  it("moves the base after a merge: a second merge carries only the source's new changes", async () => {
    const { host, main, a, b, aId, bId, aModel } = await unifiedSet();
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId }), "branch_merge_into_result");
    // A refines what it received; B moves on to another terminal.
    a.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 455 });
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 515 });
    await settle();
    const second = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, preview: true }), "branch_merge_into_result");
    expect(second).toMatchObject({ status: "preview", base: { kind: "last_merge" }, conflicts: [] });
    // sd-1 and the duct totals it feeds; never sd-2, which A refined after the first merge.
    expect(second.edits).toContain("sd-1");
    expect(second.edits).not.toContain("sd-2");
    expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId }), "branch_merge_into_result");
    const aHead = await headOf(host, aModel);
    expect(airflowOf(aHead.elements["sd-2"])).toBe(455);
    expect(airflowOf(aHead.elements["sd-1"])).toBe(515);
    const again = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, preview: true }), "branch_merge_into_result");
    expect(again.status).toBe("up_to_date");
  });

  it("refuses an apply after either branch moved since the preview (a person never approves an unseen merge)", async () => {
    const { main, b, aId, bId } = await unifiedSet();
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    const preview = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, preview: true }), "branch_merge_into_result");
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 470 });
    await settle();
    const stale = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: bId, target: aId, expect: { sourceHead: preview.sourceHead, targetHead: preview.targetHead } }),
      "request_refused",
    );
    expect(stale.reason).toBe(MERGE_INTO_STALE);
  });

  it("closes the source when asked, keeping its history", async () => {
    const { main, b, aId, bId } = await unifiedSet();
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    const merged = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, closeSource: true }), "branch_merge_into_result");
    expect(merged).toMatchObject({ status: "merged", sourceClosed: true, source: { branchId: bId, state: "closed", parentBranchId: aId } });
  });

  it("requires edit access on the source before a merge that closes it", async () => {
    const { host, aId, bId, aModel, bModel } = await unifiedSet();
    const history = storeHistory(host.main.store);
    const before = await headOf(host, aModel);
    const line = jest.fn(async (): Promise<never> => { throw new Error("must refuse before planning writes"); });
    const service = new BranchService({
      modelId: "site-1", registry: host.registry, history, mergeInto: { line, land: jest.fn() },
      historyOfBranch: async () => ({ branch: (await host.registry.get(bModel))!, history }),
    });
    const rights = new Map([[aId, new Set(["read", "edit"])], [bId, new Set(["read"])]]);
    const reply = await service.handle(
      { type: "branch_merge_into", requestId: "r1", source: bId, target: aId, closeSource: true },
      { actorId: avery.id, canWrite: true, lineage: { lineageId: aId, rights, rightsOf: () => rights } },
    );
    expect(reply).toMatchObject({ type: "request_refused", reason: expect.stringContaining("edit") });
    expect(line).not.toHaveBeenCalled();
    expect((await host.registry.get(bModel))?.state).toBe("open");
    expect((await headOf(host, aModel)).revision).toBe(before.revision);
  });

  it("needs edit access: a read-only caller is refused", async () => {
    const { host, b, aId, bId } = await unifiedSet();
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    const viewer = attach(host.main.hub, jordan, "main-jordan", { modelId: "site-1", canWrite: false });
    await settle();
    expect(expectAnswer(await viewer.client.request({ type: "branch_merge_into", source: bId, target: aId }), "request_refused").reason).toBe(BRANCH_EDIT_REQUIRED);
  });

  it("is refused in words on a server that doesn't serve it, and not advertised there", async () => {
    const host = await startHost();
    const history = storeHistory(host.main.store);
    const service = new BranchService({ modelId: "site-1", registry: new InMemoryBranchRegistry(), history });
    expect(service.servesMergeInto()).toBe(false);
    const reply = await service.handle({ type: "branch_merge_into", requestId: "r1", source: "x", target: "y" }, { actorId: avery.id, canWrite: true });
    expect(reply).toEqual({ type: "request_refused", requestId: "r1", reason: MERGE_INTO_UNAVAILABLE });
    expect(BRANCHES_MERGE_INTO_FEATURE).toBe("branches:merge_into");
  });
});

describe("rebase onto the parent (#1339)", () => {
  it("pulls the parent branch's new changes into the child; a merge after it carries only the child's work", async () => {
    const { host, main, a, b, aId, bId, aModel, bModel } = await unifiedSet();
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    a.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 600 });
    await settle();
    const aHead = (await headOf(host, aModel)).revision;
    const rebased = expectAnswer(await b.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(rebased).toMatchObject({ status: "rebased", baseRevision: aHead, branch: { parentBranchId: aId } });
    expect(rebased.message).toMatch(/onto "Unified construction set"/);
    const bHead = await headOf(host, bModel);
    expect(airflowOf(bHead.elements["sd-1"])).toBe(600);
    expect(airflowOf(bHead.elements["sd-2"])).toBe(430);
    const preview = expectAnswer(await main.client.request({ type: "branch_merge_into", source: bId, target: aId, preview: true }), "branch_merge_into_result");
    // B's own terminal (and the duct totals it feeds); A's sd-1 is already on A.
    expect(preview.edits).toContain("sd-2");
    expect(preview.edits).not.toContain("sd-1");
    expect(preview.conflicts).toEqual([]);
  });

  it("onto Main is refused for a branch started from another branch; Main stays unchanged", async () => {
    const { host, b } = await unifiedSet();
    const before = (await host.main.store.head()).revision;
    expect(expectAnswer(await b.client.request({ type: "branch_rebase", onto: "main" }), "request_refused").reason).toBe(REBASE_ONTO_MAIN_NESTED);
    expect((await host.main.store.head()).revision).toBe(before);
  });

  it("a branch of Main rebases onto Main with onto: main (unchanged behaviour)", async () => {
    const { host, main } = await unifiedSet();
    const created = expectAnswer(await main.client.request({ type: "branch_create", name: "Electrical" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    const c = attach(served!.hub, avery, "c-avery", { modelId: created.branch.modelId });
    await settle();
    main.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 575 });
    await settle();
    const reply = expectAnswer(await c.client.request({ type: "branch_rebase", onto: "main" }), "branch_rebase_result");
    expect(reply).toMatchObject({ status: "rebased", baseRevision: (await host.main.store.head()).revision });
    expect(reply.branch.parentBranchId).toBeUndefined();
    expect(reply.message).toMatch(/onto Main Rev/);
  });
});
