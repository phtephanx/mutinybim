/**
 * @jest-environment node
 *
 * Merging a branch into another (#1339) when the target pinned an element
 * the source changed. Over the sync protocol on the in-memory host: the
 * preview names the pinned element (`locked_on_target`, who pinned it and
 * why) and the apply refuses the same way, so a person never approves a
 * merge that is then refused; `ours` on that element (auto-merged, no field
 * conflict) keeps the target's copy and the rest lands; each resolution is
 * reported.
 *
 * Fails before the fix: the preview is `status: "preview"` with no
 * conflicts, the apply is refused with "Wall … is locked as existing
 * conditions (Pinned by user)", and `{ elementId, choose: "ours" }` on the
 * wall is ignored.
 */
import type { BimElement, Command } from "@permitzip/bim-kernel";
import type { InMemoryBranchHost } from "../src";
import { LINEAGE_RIGHTS_WORDS } from "../src/lineages";
import { attach, avery, expectAnswer, settle, startHost, type Attached } from "./support/b8-branch-host";
import { admit, BASE, editTerminal, riley, sam, startCopies } from "./support/w11-copies";

const WALL = "wall-g-storefront";

async function headOf(host: InMemoryBranchHost, modelId: string) {
  const served = await host.open(modelId);
  if (!served) throw new Error(`${modelId} not served`);
  return served.store.head();
}

async function submit(who: Attached, command: Command): Promise<void> {
  const before = who.outcomes.length;
  who.client.submit(command);
  for (let i = 0; i < 20 && who.outcomes.length === before; i++) await settle();
  const outcome = who.outcomes[before];
  if (outcome?.status !== "committed") throw new Error(`${command.type} was not saved: ${JSON.stringify(outcome)}`);
}

const thickness = (el: BimElement | undefined) => (el as { thickness?: number } | undefined)?.thickness;

/** Main → "Unified set" (with a level and a storefront wall) → "Facade rework" from it; the facade thickens the wall and adds a level; the unified set then pins the wall. */
async function pinnedSet() {
  const host = await startHost();
  const main = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
  await settle();
  const unified = expectAnswer(await main.client.request({ type: "branch_create", name: "Unified set" }), "branch_saved").branch;
  const a = attach((await host.open(unified.modelId))!.hub, avery, "a-avery", { modelId: unified.modelId });
  await settle();
  await submit(a, { type: "create_level", levelId: "lvl-g", name: "Ground", elevationMm: 0 } as Command);
  await submit(a, {
    type: "create_element", kind: "wall", elementId: WALL, levelId: "lvl-g",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 150 },
  } as Command);
  const facade = expectAnswer(await main.client.request({ type: "branch_create", name: "Facade rework", from: unified.branchId }), "branch_saved").branch;
  const b = attach((await host.open(facade.modelId))!.hub, avery, "b-avery", { modelId: facade.modelId });
  await settle();
  await submit(b, { type: "set_element_thickness", elementIds: [WALL], thicknessMm: 300 } as Command);
  await submit(b, { type: "create_level", levelId: "lvl-canopy", name: "Canopy", elevationMm: 4200 } as Command);
  await submit(a, { type: "lock_elements", elementIds: [WALL], state: "existing", reason: "Pinned by user" } as Command);
  return { host, main, a, unified, facade };
}

describe("merge into a branch that pinned what the merge changes", () => {
  it("previews the pinned wall as locked_on_target, and the apply refuses the same way without landing", async () => {
    const { host, main, unified, facade } = await pinnedSet();
    const before = await headOf(host, unified.modelId);
    const preview = expectAnswer(await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId, preview: true }), "branch_merge_into_result");
    expect(preview.status).toBe("conflict");
    expect(preview.conflicts).toEqual([
      expect.objectContaining({ elementId: WALL, kind: "locked_on_target", lock: { kind: "existing", reason: "Pinned by user", by: avery.id } }),
    ]);
    expect(preview.autoMergedIds).not.toContain(WALL);
    expect(preview.edits).not.toContain(WALL);
    expect(preview.creates).toEqual(["lvl-canopy"]);
    expect(preview.message).toContain('locked or pinned on "Unified set"');
    expect(preview.message).toContain("building.unlock");
    expect(preview.message).toContain('choose: "ours"');

    const applied = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId, expect: { sourceHead: preview.sourceHead, targetHead: preview.targetHead } }),
      "branch_merge_into_result",
    );
    expect(applied.status).toBe("conflict");
    expect(applied.conflicts.map((c) => c.kind)).toEqual(["locked_on_target"]);
    expect((await headOf(host, unified.modelId)).revision).toBe(before.revision);
  });

  it("ours on the auto-merged wall keeps the target's copy; the rest lands; each resolution is reported", async () => {
    const { host, main, unified, facade } = await pinnedSet();
    const kept = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId, preview: true, resolutions: [{ elementId: WALL, choose: "ours" }, { elementId: "lvl-canopy", choose: "ours" }] }),
      "branch_merge_into_result",
    );
    expect(kept.status).toBe("up_to_date");
    expect(kept.message).toContain("resolutions leave no changes");

    const resolutions = [{ elementId: WALL, choose: "ours" as const }, { elementId: "wall-not-in-this-merge", choose: "ours" as const }];
    const preview = expectAnswer(await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId, preview: true, resolutions }), "branch_merge_into_result");
    expect(preview).toMatchObject({ status: "preview", conflicts: [], creates: ["lvl-canopy"], edits: [] });
    expect(preview.resolutions).toEqual([
      expect.objectContaining({ elementId: WALL, outcome: "applied" }),
      expect.objectContaining({ elementId: "wall-not-in-this-merge", outcome: "unmatched" }),
    ]);
    expect(preview.message).toContain("Resolutions: 1 applied; 1 matched nothing in this merge (wall-not-in-this-merge).");

    const merged = expectAnswer(
      await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId, resolutions, expect: { sourceHead: preview.sourceHead, targetHead: preview.targetHead } }),
      "branch_merge_into_result",
    );
    expect(merged.status).toBe("merged");
    const after = await headOf(host, unified.modelId);
    expect(after.elements["lvl-canopy"]).toBeDefined();
    expect(thickness(after.elements[WALL])).toBe(150);
    expect(after.elements[WALL]).toMatchObject({ locked: { state: "existing", reason: "Pinned by user" } });
  });

  it("after unlocking on the target, the source's change to the wall lands", async () => {
    const { host, main, a, unified, facade } = await pinnedSet();
    await submit(a, { type: "unlock_elements", elementIds: [WALL] } as Command);
    const merged = expectAnswer(await main.client.request({ type: "branch_merge_into", source: facade.branchId, target: unified.branchId }), "branch_merge_into_result");
    expect(merged.status).toBe("merged");
    expect(merged.resolutions).toBeUndefined();
    expect(thickness((await headOf(host, unified.modelId)).elements[WALL])).toBe(300);
  });
});

describe("source permissions for a branch merge", () => {
  it("requires edit on the source only when closing it, including after a grant is revoked", async () => {
    const env = await startCopies();
    const owner = await admit(env, avery, BASE);
    const target = expectAnswer(await owner.client.request({ type: "branch_create", name: "Design" }), "branch_saved").branch;
    const source = expectAnswer(await owner.client.request({ type: "branch_create", name: "Coordination" }), "branch_saved").branch;
    expect(await editTerminal(await admit(env, avery, source.modelId), 425)).toEqual({ status: "committed" });
    const request = { type: "branch_merge_into", source: source.branchId, target: target.branchId } as const;
    const denied = { type: "request_refused", reason: LINEAGE_RIGHTS_WORDS.noEdit };
    const reader = await admit(env, riley, BASE);
    expect(await reader.client.request({ ...request, preview: true })).toMatchObject(denied);

    env.copies.grant(BASE, target.branchId, sam.id, "edit");
    env.copies.grant(BASE, source.branchId, sam.id, "edit");
    const allowed = await admit(env, sam, target.modelId);
    const preview = expectAnswer(await allowed.client.request({ ...request, preview: true, closeSource: true }), "branch_merge_into_result");
    expect(preview.status).toBe("preview");
    expect(preview.message).toContain('also close "Coordination"');
    env.copies.revoke(BASE, source.branchId, sam.id, "edit");
    const editor = await admit(env, sam, target.modelId);
    expect(await editor.client.request({ type: "branch_close", branchId: source.branchId })).toMatchObject(denied);
    expect(await editor.client.request({ ...request, preview: true, closeSource: true })).toMatchObject(denied);
    const heads = { targetHead: preview.targetHead, sourceHead: preview.sourceHead };
    expect(await editor.client.request({ ...request, expect: heads, closeSource: true })).toMatchObject(denied);
    expect((await headOf(env.host, target.modelId)).revision).toBe(preview.targetHead);
    expect((await env.host.registry.get(source.modelId))?.state).toBe("open");

    expect(await editor.client.request({ ...request, preview: true })).toMatchObject({ status: "preview" });
    expect(await editor.client.request({ ...request, expect: heads })).toMatchObject({ status: "merged" });
    expect((await env.host.registry.get(source.modelId))?.state).toBe("open");
  });
});
