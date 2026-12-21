import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { ROOT_LINEAGE_ID } from "@permitzip/bim-kernel/lineages";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { SHOWCASE_CANOPY_WALL, SHOWCASE_CLOSABLE_BRANCH, SHOWCASE_FACADE_BRANCH, SHOWCASE_LEVELS_BRANCH, SHOWCASE_MEZZANINE_LEVEL, SHOWCASE_MEZZANINE_WALL, SHOWCASE_STOREFRONT_WALL, SHOWCASE_STORED_BRANCH, SHOWCASE_STORED_MATERIAL, SHOWCASE_STORED_TYPE, SHOWCASE_TRADE_BRANCH, SHOWCASE_UNIFIED_BRANCH } from "@permitzip/bim-first-party/seed";
import { SHOWCASE_COPIES, seedShowcaseCopies } from "../src/showcase-copies";

/**
 * `npm run demo` opens the Showcase Campus with four working copies: a
 * private MEP option, a contractor coordination copy, a clean owner
 * review copy and a finished MEP test branch for the G-707 close walkthrough. Main is the design record and never changes when a copy does.
 */
describe("Showcase working copies", () => {
  test("seeds each copy once, edits only the copy, and leaves Main as it was", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-copies-test"));
    const before = await host.main.sequencer.head();
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    expect(made.map((c) => c.name)).toEqual(SHOWCASE_COPIES.map((c) => c.name));
    expect(await seedShowcaseCopies(host)).toEqual([]);

    const after = await host.main.sequencer.head();
    expect(after.revision).toBe(before.revision);
    expect(after.elements["dc-crah-1"]).toEqual(before.elements["dc-crah-1"]);

    const rows = await host.registry.rows(before.modelId);
    const option = rows.find((r) => r.lineage.name === "MEP option: 2N CRAH study")!;
    expect(option.lineage.role).toBe("private_option");
    expect(option.lineage.parent).toEqual({ lineageId: ROOT_LINEAGE_ID, revision: before.revision });
    expect(option.lineage.owner).toEqual({ party: "firm:mep-eor" });

    const optionHead = await (await host.open(made[0]!.modelId))!.sequencer.head();
    const crah = optionHead.elements["dc-crah-1"] as { values?: Record<string, unknown> };
    expect(crah.values?.serves).toBe("Data Hall 01 (2N option, study only)");

    const owner = await (await host.open(made[2]!.modelId))!.sequencer.head();
    expect(owner.elements["dc-crah-1"]).toEqual(before.elements["dc-crah-1"]);
  });

  test("seeds the G-707 test branch open, and closing it keeps its history (#1244)", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-close-test"));
    const base = (await host.main.sequencer.head()).modelId;
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    const seeded = made.find((c) => c.name === SHOWCASE_CLOSABLE_BRANCH)!;
    const listed = (await host.registry.list(base)).find((b) => b.name === SHOWCASE_CLOSABLE_BRANCH)!;
    expect(listed).toMatchObject({ modelId: seeded.modelId, state: "open" });
    const head = await (await host.open(seeded.modelId))!.sequencer.head();
    expect((head.elements["dc-crah-1"] as { values?: Record<string, unknown> }).values?.serves).toBe("Data Hall 01 (test: carried into the unified set)");

    await expect(host.registry.close(seeded.modelId)).resolves.toMatchObject({ state: "closed" });
    expect((await host.registry.list(base)).find((b) => b.modelId === seeded.modelId)).toMatchObject({ state: "closed" });
    const kept = await (await host.open(seeded.modelId))!.sequencer.head();
    expect(kept.revision).toBe(head.revision);
    expect(kept.elements["dc-crah-1"]).toEqual(head.elements["dc-crah-1"]);
  });

  test("seeds a trade branch from the unified set, and merging it lands there, never on Main (#1339)", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-merge-into-test"));
    const before = await host.main.sequencer.head();
    const base = before.modelId;
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    const unified = made.find((c) => c.name === SHOWCASE_UNIFIED_BRANCH)!;
    const trade = made.find((c) => c.name === SHOWCASE_TRADE_BRANCH)!;
    const rows = await host.registry.rows(base);
    const unifiedRow = rows.find((r) => r.lineage.name === SHOWCASE_UNIFIED_BRANCH)!;
    const tradeRow = rows.find((r) => r.lineage.name === SHOWCASE_TRADE_BRANCH)!;
    expect(tradeRow.lineage.parent).toEqual({ lineageId: unifiedRow.lineage.id, revision: unified.revision });

    const service = host.main.hub as unknown as { options: { branches: { handle: (msg: unknown, who: unknown) => Promise<{ type: string; status?: string; revision?: number; edits?: readonly string[]; reason?: string }> } } };
    const who = { actorId: "firm:mep-eor", canWrite: true };
    const preview = await service.options.branches.handle({ type: "branch_merge_into", requestId: "p", source: tradeRow.lineage.id, target: unifiedRow.lineage.id, preview: true }, who);
    expect(preview).toMatchObject({ type: "branch_merge_into_result", status: "preview", edits: ["dc-crah-1"] });
    // The unified set also drew the G-708 mezzanine wall after the levels branch started (#1402).
    const unifiedNow = (await (await host.open(unified.modelId))!.sequencer.head()).revision;
    const merged = await service.options.branches.handle({ type: "branch_merge_into", requestId: "m", source: tradeRow.lineage.id, target: unifiedRow.lineage.id }, who);
    expect(merged).toMatchObject({ status: "merged", revision: unifiedNow + 1 });
    const crah = (await (await host.open(unified.modelId))!.sequencer.head()).elements["dc-crah-1"] as { values?: Record<string, unknown> };
    // Both edits: the unified set's "serves" and the trade branch's "chw_loop" (different fields, merged cleanly).
    expect(crah.values).toMatchObject({ serves: "Data Hall 01 (unified construction set)", chw_loop: "Primary CHW (condensate to floor sink, plumbing)" });
    expect(trade.modelId).not.toBe(unified.modelId);

    const intoMain = await service.options.branches.handle({ type: "branch_merge_into", requestId: "x", source: unifiedRow.lineage.id, target: "main" }, who);
    expect(intoMain.type).toBe("request_refused");
    expect((await host.main.sequencer.head()).revision).toBe(before.revision);
  });

  test("G-708 step 7: merging the levels branch is a conflict on the mezzanine, never an orphaned wall (#1402)", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-levels-merge-test"));
    const before = await host.main.sequencer.head();
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    const unified = made.find((c) => c.name === SHOWCASE_UNIFIED_BRANCH)!;
    const levels = made.find((c) => c.name === SHOWCASE_LEVELS_BRANCH)!;
    const unifiedHead = await (await host.open(unified.modelId))!.sequencer.head();
    expect(unifiedHead.elements[SHOWCASE_MEZZANINE_WALL]).toBeDefined();
    expect((await (await host.open(levels.modelId))!.sequencer.head()).elements[SHOWCASE_MEZZANINE_LEVEL]).toBeUndefined();

    const rows = await host.registry.rows(before.modelId);
    const id = (name: string) => rows.find((r) => r.lineage.name === name)!.lineage.id;
    const service = host.main.hub as unknown as { options: { branches: { handle: (msg: unknown, who: unknown) => Promise<{ type: string; status?: string; deletes?: readonly string[]; conflicts?: readonly { elementId: string; kind?: string; dependentIds?: readonly string[] }[] }> } } };
    const who = { actorId: "firm:architect", canWrite: true };
    const preview = await service.options.branches.handle({ type: "branch_merge_into", requestId: "p", source: id(SHOWCASE_LEVELS_BRANCH), target: id(SHOWCASE_UNIFIED_BRANCH), preview: true }, who);
    expect(preview).toMatchObject({ status: "conflict", deletes: [], conflicts: [{ elementId: SHOWCASE_MEZZANINE_LEVEL, kind: "deleted_on_branch", dependentIds: [SHOWCASE_MEZZANINE_WALL] }] });
    const applied = await service.options.branches.handle({ type: "branch_merge_into", requestId: "a", source: id(SHOWCASE_LEVELS_BRANCH), target: id(SHOWCASE_UNIFIED_BRANCH) }, who);
    expect(applied.status).toBe("conflict");
    const after = await (await host.open(unified.modelId))!.sequencer.head();
    expect(after.revision).toBe(unifiedHead.revision);
    expect(after.elements[SHOWCASE_MEZZANINE_LEVEL]).toBeDefined();
    expect((await host.main.sequencer.head()).revision).toBe(before.revision);
  });

  test("G-708 step 8: the preview names the storefront wall pinned on the unified set; ours keeps it and the canopy lands", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-pinned-merge-test"));
    const before = await host.main.sequencer.head();
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    const unified = made.find((c) => c.name === SHOWCASE_UNIFIED_BRANCH)!;
    const unifiedHead = await (await host.open(unified.modelId))!.sequencer.head();
    expect(unifiedHead.elements[SHOWCASE_STOREFRONT_WALL]).toMatchObject({ locked: { state: "existing", reason: "Pinned by user" } });

    const rows = await host.registry.rows(before.modelId);
    const id = (name: string) => rows.find((r) => r.lineage.name === name)!.lineage.id;
    type Answer = { type: string; status?: string; message?: string; creates?: readonly string[]; edits?: readonly string[]; conflicts?: readonly { elementId: string; kind?: string; lock?: unknown }[]; resolutions?: readonly { elementId: string; outcome: string }[] };
    const service = host.main.hub as unknown as { options: { branches: { handle: (msg: unknown, who: unknown) => Promise<Answer> } } };
    const who = { actorId: "firm:architect", canWrite: true };
    const ask = (extra: Record<string, unknown>) => service.options.branches.handle({ type: "branch_merge_into", requestId: "r", source: id(SHOWCASE_FACADE_BRANCH), target: id(SHOWCASE_UNIFIED_BRANCH), ...extra }, who);

    const preview = await ask({ preview: true });
    expect(preview).toMatchObject({
      status: "conflict",
      creates: [SHOWCASE_CANOPY_WALL],
      conflicts: [{ elementId: SHOWCASE_STOREFRONT_WALL, kind: "locked_on_target", lock: { kind: "existing", reason: "Pinned by user", by: "firm:architect" } }],
    });
    expect(preview.message).toContain("building.unlock");
    // The apply refuses the same way, and nothing lands.
    expect((await ask({})).status).toBe("conflict");
    expect((await (await host.open(unified.modelId))!.sequencer.head()).revision).toBe(unifiedHead.revision);

    const resolutions = [{ elementId: SHOWCASE_STOREFRONT_WALL, choose: "ours" }];
    const kept = await ask({ preview: true, resolutions });
    expect(kept).toMatchObject({ status: "preview", conflicts: [], creates: [SHOWCASE_CANOPY_WALL], edits: [], resolutions: [{ elementId: SHOWCASE_STOREFRONT_WALL, outcome: "applied" }] });
    expect((await ask({ resolutions })).status).toBe("merged");
    const after = (await (await host.open(unified.modelId))!.sequencer.head()).elements;
    expect(after[SHOWCASE_CANOPY_WALL]).toBeDefined();
    expect(after[SHOWCASE_STOREFRONT_WALL]).toMatchObject({ thickness: 150, locked: { state: "existing" } });
    expect((await host.main.sequencer.head()).revision).toBe(before.revision);
  });
  test("G-712: rebasing the stored-material branch after an unrelated Main change keeps the part type and warns", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-rebase-stored-test"));
    const made = await seedShowcaseCopies(host, () => "2026-12-05T00:00:00.000Z");
    const seeded = made.find((c) => c.name === SHOWCASE_STORED_BRANCH)!;
    const branch = (await host.open(seeded.modelId))!;
    const stored = (await branch.sequencer.head()).elements[SHOWCASE_STORED_TYPE];
    expect(stored?.kind === "part_type" && stored.definition.geometry[0]?.material).toBe(SHOWCASE_STORED_MATERIAL);
    // Main never sees the branch's part type.
    expect((await host.main.sequencer.head()).elements[SHOWCASE_STORED_TYPE]).toBeUndefined();

    const main = await host.main.sequencer.head();
    const changed = await host.main.sequencer.submit({
      idempotencyKey: "g712-main-unrelated",
      baseRevision: main.revision,
      actor: { id: "firm:architect", name: "firm:architect", kind: "human" },
      clientSessionId: "g712",
      command: { type: "set_branch_approvals", approvals: "none", expected: main.settings.branchApprovals ?? "each_step" },
    });
    expect(changed.status).toBe("committed");

    const service = branch.hub as unknown as { options: { branches: { handle: (msg: unknown, who: unknown) => Promise<{ type: string; status?: string; warnings?: readonly { elementIds: readonly string[]; words: string }[]; message?: string }> } } };
    const reply = await service.options.branches.handle({ type: "branch_rebase", requestId: "r" }, { actorId: "firm:architect", canWrite: true });
    expect(reply).toMatchObject({ type: "branch_rebase_result", status: "rebased" });
    expect(reply.warnings).toEqual([{ elementIds: [SHOWCASE_STORED_TYPE], words: expect.stringContaining(`"${SHOWCASE_STORED_MATERIAL}" is not a material in this model`) }]);
    const after = await branch.sequencer.head();
    expect(after.settings.branchApprovals).toBe("none");
    const kept = after.elements[SHOWCASE_STORED_TYPE];
    expect(kept?.kind === "part_type" && kept.definition.geometry[0]?.material).toBe(SHOWCASE_STORED_MATERIAL);
  });
});
