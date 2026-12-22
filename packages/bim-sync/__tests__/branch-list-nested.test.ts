/**
 * @jest-environment node
 *
 * A branch started from another branch (#1339) is a branch: it is listed for
 * a signed-in caller whose host checks rights per copy (the lineage path),
 * with its parent branch, so a script and the core tools can name it by name,
 * id or `<model>~<id>`. Before this, that path only listed copies of the
 * first copy, so a branch of a branch was saved but never listed.
 *
 * An older peer that reads no lineages still doesn't see copies of copies
 * (`lineagesForPeer`), and a copy the caller can't read stays unlisted.
 */
import type { BranchRef, Changeset } from "@permitzip/bim-kernel";
import { BranchService, InMemoryBranchRegistry, type PrincipalLineage } from "../src";
import type { HistoryReader } from "../src/branches/history";

const history: HistoryReader = { headRevision: async () => 7, elementsAt: async () => ({}), changesBetween: async () => [] };
const caller = (readable: (id: string) => boolean): PrincipalLineage => {
  const rightsOf = (chain: readonly { readonly lineage: { readonly id: string } }[]) =>
    new Map(chain.filter((r) => readable(r.lineage.id)).map((r) => [r.lineage.id, new Set(["read", "edit"] as const)]));
  return { lineageId: "main", rights: new Map(), rightsOf: rightsOf as PrincipalLineage["rightsOf"] };
};

async function unifiedSet(parentAware = true) {
  const registry = new InMemoryBranchRegistry();
  const unified = await registry.create({ baseModelId: "site-1", name: "Unified set", baseRevision: 3, createdBy: "u-avery" });
  const plumbing = await registry.createChild({ parent: unified, name: "Plumbing", baseRevision: 5, createdBy: "u-avery" });
  const unavailable = async (): Promise<never> => { throw new Error("Listing must not read or edit branch content."); };
  const service = new BranchService({
    modelId: "site-1", registry, history,
    ...(parentAware ? { mergeInto: { line: unavailable, land: unavailable } } : {}),
  });
  return { registry, unified, plumbing, service };
}

const listOf = async (service: BranchService, lineage?: PrincipalLineage, includeNested = true): Promise<readonly BranchRef[]> => {
  const answer = await service.handle({ type: "branch_list", requestId: "l1", includeNested }, { actorId: "u-avery", canWrite: true, ...(lineage ? { lineage } : {}) });
  if (answer.type !== "branches") throw new Error(JSON.stringify(answer));
  return answer.branches;
};

describe("a branch of a branch is listed and addressable", () => {
  it("lists the child branch with its parent for a caller with per-copy rights", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    const listed = await listOf(service, caller(() => true));
    expect(listed.map((b) => b.name).sort()).toEqual(["Plumbing", "Unified set"]);
    expect(listed.find((b) => b.branchId === plumbing.branchId)).toMatchObject({
      modelId: `site-1~${plumbing.branchId}`, name: "Plumbing", parentBranchId: unified.branchId, baseRevision: 5, state: "open",
    });
    expect(listed.find((b) => b.branchId === unified.branchId)?.parentBranchId).toBeUndefined();
  });

  it("lists it the same way without per-copy rights (the control)", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    expect((await listOf(service)).find((b) => b.branchId === plumbing.branchId)).toMatchObject({ parentBranchId: unified.branchId });
  });

  it("keeps a directly granted child out of the list when its parent is private", async () => {
    const { unified, service } = await unifiedSet();
    expect(await listOf(service, caller(id => id !== unified.branchId))).toEqual([]);
  });

  it("does not copy an unreadable destination into a directly shared child after its parent merged", async () => {
    const { registry, unified, plumbing } = await unifiedSet();
    const child = await registry.createChild({ parent: plumbing, name: "Fixtures", baseRevision: 6, createdBy: "u-avery" });
    registry.markMerged(plumbing.modelId);
    const rebase = jest.fn(async (): Promise<never> => { throw new Error("Cannot read or rebase onto a private copy."); });
    const service = new BranchService({ modelId: child.modelId, registry, history, branch: child, rebase, rebaseReparents: true });
    const reply = await service.handle({ type: "branch_rebase", requestId: "r1" },
      { actorId: "u-avery", canWrite: true, lineage: caller(id => id !== unified.branchId) });
    expect(rebase).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ type: "request_refused", reason: expect.stringContaining("shared only") });
  });

  it("requires both peers to support nested branches before returning child lineages", async () => {
    const { service } = await unifiedSet();
    const legacy = await unifiedSet(false);
    expect((await listOf(service, caller(() => true), false)).map(b => b.name)).toEqual(["Unified set"]);
    expect((await listOf(legacy.service, caller(() => true))).map(b => b.name)).toEqual(["Unified set"]);
  });

  it("keeps the landing but withholds an unreadable source's label, id and head on both history routes", async () => {
    const { registry, unified } = await unifiedSet();
    const cs = {
      actor: { id: "lead", name: "Lead", kind: "human" }, revision: 7, elements: [], committedAt: "2026-12-14T12:00:00Z",
      command: { type: "merge_branch_part", label: "Merge private study", branchModelId: unified.modelId, sourceRevision: 81 },
    } as unknown as Changeset;
    const service = new BranchService({ modelId: "site-1", registry, history: { ...history, changesBetween: async () => [cs] } });
    for (const includeBranches of [true, false]) {
      const read = async (granted: boolean) => {
        const result = await service.handle({ type: "history_log", requestId: "r", lanes: [], includeBranches },
          { actorId: "viewer", canWrite: false, lineage: caller(id => granted || id !== unified.branchId) });
        if (result.type !== "history_log_result") throw new Error(result.type);
        return result.mainCommits[0];
      };
      const hidden = await read(false);
      expect(hidden?.commandType).toBe("merge_branch_part");
      expect(hidden?.mergedFromRevision).toBeUndefined();
      expect(hidden?.mergedFromBranchId).toBeUndefined();
      expect(hidden?.summary).not.toContain("private study");
      expect(await read(true)).toMatchObject({ mergedFromBranchId: unified.branchId, mergedFromRevision: 81, summary: "Merge private study" });
    }
  });

  it("keeps a child branch the caller can't read out of the list", async () => {
    const { unified, plumbing, service } = await unifiedSet();
    const listed = await listOf(service, caller((id) => id !== plumbing.branchId));
    expect(listed.map((b) => b.branchId)).toEqual([unified.branchId]);
  });
});
