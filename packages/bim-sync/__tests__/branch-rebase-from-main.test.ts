/**
 * @jest-environment node
 *
 * Covers permitzip/mutinybim#676: pulling/rebasing Main's latest changes into
 * an open hosted branch over the `branch_rebase` / `branch_rebase_result`
 * sync protocol.
 */
import {
  DEFAULT_SETTINGS,
  MODEL_SETTINGS_MERGE_ID,
  asRevision,
  canonicalJson,
  type BimElement,
  type ElementId,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { lineageDeltaDigest } from "@permitzip/bim-kernel/lineages";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import {
  BRANCH_EDIT_REQUIRED,
  InMemoryBranchHost,
  InMemoryCommitStore,
  LEGACY_PROTOCOL,
} from "../src";
import { branchHistory, storeHistory } from "../src/branches/history";
import { branchRebaseResolutionSchema } from "../src/branches/protocol";
import { computeBranchRebase } from "../src/branches/rebase";
import { InMemoryLineageCheckpointStore } from "../src/lineages";
import { attach, avery, expectAnswer, jordan, settle, startHost } from "./support/b8-branch-host";
import { admit, BASE, expectLineage, sam, startCopies } from "./support/w11-copies";

function airflowOf(el: BimElement | undefined): number {
  const rec = el as { values?: Record<string, unknown>; cfm?: unknown } | undefined;
  const raw = rec?.values?.["mechanical.airflow"] ?? rec?.cfm;
  if (typeof raw !== "number") throw new Error(`Missing airflow on ${el?.id ?? "undefined"}`);
  return raw;
}

describe("branch_rebase: pull/rebase Main into an open branch (#676)", () => {
  it("requires a value for a custom resolution on the wire, including whole-record deletions", () => {
    const custom = { elementId: "level", choose: "custom" };
    expect(branchRebaseResolutionSchema.safeParse(custom).success).toBe(false);
    expect(branchRebaseResolutionSchema.safeParse({ ...custom, value: null }).success).toBe(true);
    expect(branchRebaseResolutionSchema.safeParse({ ...custom, field: "elevationMm", value: 0 }).success).toBe(true);
  });

  it("returns up_to_date when Main has not advanced past the branch baseRevision", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Up to date" }), "branch_saved");

    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "up_to_date",
      previousBaseRevision: created.branch.baseRevision,
      baseRevision: created.branch.baseRevision,
      conflicts: [],
    });
  });

  it("fast-forwards a branch with no own edits when Main advances", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const baseRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Fast forward" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 540 });
    await settle();
    const mainHead = await host.main.store.head();
    expect(mainHead.revision).toBe(baseRev + 1);

    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "rebased",
      previousBaseRevision: baseRev,
      baseRevision: mainHead.revision,
      branchHead: mainHead.revision,
      mainHead: mainHead.revision,
      conflicts: [],
    });
    expect(reply.branch.baseRevision).toBe(mainHead.revision);

    await settle();
    expect(onBranch.client.branch()?.baseRevision).toBe(mainHead.revision);
    expect(onBranch.client.confirmedModel()?.revision).toBe(mainHead.revision);
    expect(airflowOf(onBranch.client.confirmedModel()?.elements["sd-1"])).toBe(540);
    expect(host.registry.pinnedRevisions("site-1")).toEqual([mainHead.revision]);
  });

  it("rebases disjoint Main and branch edits cleanly, updates live sessions, and accepts further edits", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const forkRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Disjoint rebase" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const a = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    const b = attach(served.hub, jordan, "branch-jordan", { modelId: created.branch.modelId });
    await settle();

    // Branch edits sd-2; Main edits sd-1.
    a.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 615 });
    await settle();

    const mainHead = await host.main.store.head();
    expect(mainHead.revision).toBe(forkRev + 1);
    const mainBeforeJson = canonicalJson(mainHead.elements);

    const reply = expectAnswer(await a.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "rebased",
      previousBaseRevision: forkRev,
      baseRevision: mainHead.revision,
      branchHead: mainHead.revision + 1,
      mainHead: mainHead.revision,
      conflicts: [],
    });
    expect(reply.branch.baseRevision).toBe(mainHead.revision);

    await settle();
    // Both live clients on the branch immediately see Main's sd-1 AND the branch's sd-2.
    for (const viewer of [a, b]) {
      expect(viewer.client.branch()?.baseRevision).toBe(mainHead.revision);
      const seen = viewer.client.confirmedModel();
      expect(seen?.revision).toBe(mainHead.revision + 1);
      expect(airflowOf(seen?.elements["sd-1"])).toBe(615);
      expect(airflowOf(seen?.elements["sd-2"])).toBe(430);
    }

    // Main itself is untouched.
    const mainAfter = await host.main.store.head();
    expect(mainAfter.revision).toBe(mainHead.revision);
    expect(canonicalJson(mainAfter.elements)).toBe(mainBeforeJson);

    // Subsequent edits on the rebased branch commit cleanly.
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 455 });
    await settle();
    expect(b.outcomes.at(-1)?.status).toBe("committed");
    expect(airflowOf((await served.store.head()).elements["sd-2"])).toBe(455);
  });

  it("returns structured conflicts without mutating the branch when Main and branch edit the same field", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const forkRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Conflicting" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    // Both edit sd-1 to different values.
    onBranch.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 390 });
    await settle();
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 510 });
    await settle();

    const branchHeadBefore = await served.store.head();
    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply.status).toBe("conflict");
    expect(reply.previousBaseRevision).toBe(forkRev);
    expect(reply.baseRevision).toBe(forkRev);
    expect(reply.conflicts.length).toBeGreaterThan(0);
    expect(reply.conflicts.some((c) => c.elementId === "sd-1")).toBe(true);

    // Nothing on the branch was overwritten or moved.
    const branchHeadAfter = await served.store.head();
    expect(branchHeadAfter.revision).toBe(branchHeadBefore.revision);
    expect(airflowOf(branchHeadAfter.elements["sd-1"])).toBe(390);
    expect(onBranch.client.branch()?.baseRevision).toBe(forkRev);
  });

  it("refuses branch_rebase on Main, on closed branches, for read-only viewers, and when open child copies exist", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    // 1. On Main -> refused
    const onMainRefused = expectAnswer(await onMain.client.request({ type: "branch_rebase" }), "request_refused");
    expect(onMainRefused.reason).toMatch(/Main/i);

    // 2. Read-only viewer on a branch -> refused
    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Guarded" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const editor = attach(served.hub, avery, "branch-editor", { modelId: created.branch.modelId });
    const viewer = attach(served.hub, jordan, "branch-viewer", { modelId: created.branch.modelId, canWrite: false });
    await settle();

    const viewerRefused = expectAnswer(await viewer.client.request({ type: "branch_rebase" }), "request_refused");
    expect(viewerRefused.reason).toBe(BRANCH_EDIT_REQUIRED);

    // 3. Branch with an open child copy -> refused
    const child = expectAnswer(await editor.client.request({ type: "branch_create", name: "Child copy" }), "branch_saved");
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 495 });
    await settle();
    const childRefused = expectAnswer(await editor.client.request({ type: "branch_rebase" }), "request_refused");
    expect(childRefused.reason).toMatch(/child/i);

    // Close the child, then close the parent -> closed branch refused
    expectAnswer(await editor.client.request({ type: "branch_close", branchId: child.branch.branchId }), "branch_saved");
    expectAnswer(await onMain.client.request({ type: "branch_close", branchId: created.branch.branchId }), "branch_saved");
    await settle();
    const closedRefused = expectAnswer(await editor.client.request({ type: "branch_rebase" }), "request_refused");
    expect(closedRefused.reason).toMatch(/closed/i);
  });

  it("supports explicit resolutions on branch_rebase to resolve deleted_on_main and both_modified conflicts", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Rebase with resolutions" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, jordan, "branch-jordan", { modelId: created.branch.modelId });
    await settle();

    // Conflict: both sides change sd-1's cfm to different values.
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 510 });
    onBranch.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 430 });
    await settle();

    const conflictReply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(conflictReply.status).toBe("conflict");
    expect(conflictReply.conflicts.some((c) => c.elementId === "sd-1")).toBe(true);

    // Resolve explicitly in favor of Main ("ours").
    const resolvedReply = expectAnswer(
      await onBranch.client.request({
        type: "branch_rebase",
        resolutions: [{ elementId: "sd-1", choose: "ours" }],
      }),
      "branch_rebase_result",
    );
    expect(resolvedReply.status).toBe("rebased");
    expect(resolvedReply.conflicts).toEqual([]);
    expect(resolvedReply.baseRevision).toBe(onMain.client.confirmedModel()?.revision);
    await settle();
    expect(airflowOf(onBranch.client.confirmedModel()?.elements["sd-1"])).toBe(510);
  });
});

describe("OS bedrock rebase & lineage upgrades (#849 & #828)", () => {
  const wallUnitType: PartTypeDefinition = {
    familyName: "Wall Unit",
    typeName: "Default",
    category: "generic",
    source: { kind: "builtin", libraryVersion: "1" },
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 500], size: [400, 150, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 150], pen: "medium" }],
    tagFields: ["mark"],
  };

  it("#849 rebases a branch with wall_face-hosted and line-hosted parts when peers are current, and refuses when a legacy peer is connected", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    // Seed host wall and part type on Main before branching.
    onMain.client.submit({ type: "create_level", levelId: "lvl-host", name: "Level 1", elevationMm: 0 });
    await settle();
    onMain.client.submit({
      type: "add_architecture",
      levelId: "lvl-host",
      walls: [{ wallId: "w-host", start: { x: 0, y: 0 }, end: { x: 0, y: 4000 }, thicknessMm: 150 }],
      openings: [],
      rooms: [],
      casework: [],
    });
    await settle();
    onMain.client.submit({ type: "save_part_types", types: [{ typeId: "t-wall-unit", definition: wallUnitType }] });
    await settle();

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Wall-face branch" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    // Place both a wall_face-hosted part and a line-hosted (element) part on the branch.
    onBranch.client.submit({
      type: "place_part",
      partId: "p-wall-1",
      typeId: "t-wall-unit",
      levelId: "lvl-host",
      position: { x: 150, y: 500 },
      host: { kind: "wall_face", elementId: "w-host", stationMm: 500, side: 1 },
      mark: "WU-1",
    });
    await settle();
    onBranch.client.submit({
      type: "place_part",
      partId: "p-line-1",
      typeId: "t-wall-unit",
      levelId: "lvl-host",
      position: { x: 0, y: 2000 },
      host: { kind: "element", elementId: "w-host", stationMm: 2000 },
      mark: "LU-1",
    });
    await settle();
    expect(onBranch.outcomes.map((o) => o.status)).toEqual(["committed", "committed"]);

    // Advance Main with an unrelated edit.
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 525 });
    await settle();

    // Mixed-version safety: while a legacy peer lacking parts:wall_face_host is connected to the branch hub, rebase must refuse.
    const legacyConn = { id: "legacy-viewer", send: () => {} };
    served.hub.join(legacyConn, { actorId: jordan.id, canWrite: false });
    await served.hub.handle(legacyConn, JSON.stringify({ type: "hello", actor: jordan, lastRevision: 0, protocol: LEGACY_PROTOCOL }));
    await settle();

    const blocked = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(blocked.status).toBe("conflict");
    expect(blocked.message).toMatch(/older version/i);

    // Once the legacy peer disconnects, rebase succeeds cleanly with both gated hosts intact.
    served.hub.leave(legacyConn);
    await settle();

    const rebased = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(rebased.status).toBe("rebased");
    expect(rebased.conflicts).toEqual([]);
    const head = await served.store.head();
    expect(head.elements["p-wall-1"]?.kind).toBe("part");
    expect(head.elements["p-line-1"]?.kind).toBe("part");
    expect(airflowOf(head.elements["sd-1"])).toBe(525);
  });

  it("#849 lineage_accept_back lands a wall_face-hosted part back onto Main using target upgradePolicy", async () => {
    const env = await startCopies();
    const averyOnDesign = await admit(env, avery, BASE);
    averyOnDesign.client.submit({ type: "create_level", levelId: "lvl-host", name: "Level 1", elevationMm: 0 });
    await settle();
    averyOnDesign.client.submit({
      type: "add_architecture",
      levelId: "lvl-host",
      walls: [{ wallId: "w-host", start: { x: 0, y: 0 }, end: { x: 0, y: 4000 }, thicknessMm: 150 }],
      openings: [],
      rooms: [],
      casework: [],
    });
    await settle();
    averyOnDesign.client.submit({ type: "save_part_types", types: [{ typeId: "t-wall-unit", definition: wallUnitType }] });
    await settle();

    const samOnDesign = await admit(env, sam, BASE);
    const made = expectLineage(
      await samOnDesign.ask({ type: "lineage_create", name: "Shop wall-face", role: "shop", owner: { party: "Shop Co" } }),
      "lineage_saved",
    );
    const shopId = `${BASE}~${made.lineage.id}`;
    const samOnShop = await admit(env, sam, shopId);
    samOnShop.client.submit({
      type: "place_part",
      partId: "p-shop-wall",
      typeId: "t-wall-unit",
      levelId: "lvl-host",
      position: { x: 150, y: 800 },
      host: { kind: "wall_face", elementId: "w-host", stationMm: 800, side: 1 },
      mark: "SW-1",
    });
    await settle();
    expect(samOnShop.outcomes.at(-1)?.status).toBe("committed");
    env.copies.grant(BASE, made.lineage.id, avery.id, "review");

    const servedShop = await env.host.open(shopId);
    if (!servedShop || !made.lineage.parent) throw new Error("shop copy not open");
    const shopHead = await servedShop.store.head();
    const digest = lineageDeltaDigest(["p-shop-wall"], made.lineage.parent.revision, (id: ElementId) => shopHead.elements[id] ?? null);

    const averyReviewer = await admit(env, avery, BASE);
    const accepted = expectLineage(
      await averyReviewer.ask({ type: "lineage_accept_back", from: made.lineage.id, recordIds: ["p-shop-wall"], deltaDigest: digest }),
      "lineage_act_recorded",
    );
    expect(accepted.act).toMatchObject({ kind: "accept_back", from: made.lineage.id, recordIds: ["p-shop-wall"] });
    const mainAfter = await env.host.main.store.head();
    expect(mainAfter.elements["p-shop-wall"]?.kind).toBe("part");
  });

  it("#828 preserves historical settings on older-revision fork, settings-only rebase + reopen, checkpoints, disjoint auto-merge, and conflict resolution", async () => {
    const checkpoints = new InMemoryLineageCheckpointStore();
    const host = await InMemoryBranchHost.start(createDemoModel("site-1"), {}, null, { checkpoints });
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    // Rev 0 (imperial) -> Rev 1 (metric on Main) -> Rev 2 (unrelated edit on Main)
    const revBeforeUnits = (await host.main.store.head()).revision;
    onMain.client.submit({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    await settle();
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 515 });
    await settle();
    expect((await host.main.store.head()).settings.unitSystem).toBe("metric");

    // 1. Fork from revBeforeUnits -> branch must see historical "imperial", not Main head's "metric".
    const historicalBranch = expectAnswer(
      await onMain.client.request({ type: "branch_create", name: "Historical fork", fromRevision: revBeforeUnits }),
      "branch_saved",
    );
    const histServed = await host.open(historicalBranch.branch.modelId);
    if (!histServed) throw new Error("historical branch not served");
    expect((await histServed.store.head()).settings.unitSystem ?? "imperial").toBe("imperial");

    // 2. Settings-only branch rebase + host.reopen() preserves the branch's settings.
    const settingsOnly = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Settings only" }), "branch_saved");
    const soServed = await host.open(settingsOnly.branch.modelId);
    if (!soServed) throw new Error("settings-only branch not served");
    const onSo = attach(soServed.hub, avery, "branch-so", { modelId: settingsOnly.branch.modelId });
    await settle();

    onSo.client.submit({ type: "set_strict_provenance", enabled: true });
    await settle();
    expect((await soServed.store.head()).settings.strictProvenance).toBe(true);

    // Advance Main with an unrelated element edit, then rebase the settings-only branch.
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 440 });
    await settle();
    const mainHeadAfterEl = (await host.main.store.head()).revision;

    const soRebased = expectAnswer(await onSo.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(soRebased.status).toBe("rebased");
    expect(soRebased.baseRevision).toBe(mainHeadAfterEl);
    expect(soRebased.branchHead).toBe(mainHeadAfterEl + 1);
    expect((await soServed.store.head()).settings.strictProvenance).toBe(true);

    // Reopening the branch after rebase must preserve strictProvenance: true (ownChangeset was persisted).
    const soReopened = await host.reopen(settingsOnly.branch.modelId);
    if (!soReopened) throw new Error("reopen failed");
    expect((await soReopened.store.head()).settings.strictProvenance).toBe(true);

    // 3. Checkpoint + host.reopen() preserves branch settings.
    expect(await host.checkpoint(settingsOnly.branch.modelId)).toBe(true);
    const afterCpReopen = await host.reopen(settingsOnly.branch.modelId);
    if (!afterCpReopen) throw new Error("reopen from checkpoint failed");
    expect(afterCpReopen.opened?.fromCheckpoint).not.toBeNull();
    expect((await afterCpReopen.store.head()).settings.strictProvenance).toBe(true);

    // 4. Disjoint settings rebase auto-merges Main's unitSystem and Branch's strictProvenance.
    const disjointBranch = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Disjoint settings" }), "branch_saved");
    const djServed = await host.open(disjointBranch.branch.modelId);
    if (!djServed) throw new Error("disjoint branch not served");
    const onDj = attach(djServed.hub, avery, "branch-dj", { modelId: disjointBranch.branch.modelId });
    await settle();

    onMain.client.submit({ type: "set_model_unit_system", expected: "metric", unitSystem: "imperial" });
    onDj.client.submit({ type: "set_strict_provenance", enabled: true });
    await settle();

    const djRebased = expectAnswer(await onDj.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(djRebased.status).toBe("rebased");
    expect(djRebased.autoMergedIds).toContain(MODEL_SETTINGS_MERGE_ID);
    const djHead = await djServed.store.head();
    expect(djHead.settings.unitSystem).toBe("imperial");
    expect(djHead.settings.strictProvenance).toBe(true);

    // 5. Conflicting settings rebase surfaces conflict under MODEL_SETTINGS_MERGE_ID and resolves via resolutions.
    const baseState: ModelState = {
      modelId: "site-settings-conflict",
      revision: asRevision(1),
      settings: { ...DEFAULT_SETTINGS, minStraightMm: 150 },
      elements: {},
      connections: [],
    };
    const mainHeadState: ModelState = {
      ...baseState,
      revision: asRevision(2),
      settings: { ...DEFAULT_SETTINGS, minStraightMm: 200 },
    };
    const branchHeadState: ModelState = {
      ...baseState,
      modelId: "site-settings-conflict~br-tol",
      revision: asRevision(2),
      settings: { ...DEFAULT_SETTINGS, minStraightMm: 100 },
    };
    const mainStore = new InMemoryCommitStore(mainHeadState, [
      {
        revision: asRevision(2),
        baseRevision: asRevision(1),
        idempotencyKey: "main-tol",
        actor: avery,
        command: { type: "merge_branch_part", branchModelId: "site-settings-conflict~other", discipline: "model_settings", label: "Main tol" },
        elements: [],
        readSet: {},
        authored: [],
        intents: [],
        rebased: false,
        committedAt: "2026-12-10T00:00:00Z",
        before: {},
        settings: mainHeadState.settings,
        beforeSettings: baseState.settings,
      },
    ]);
    const branchStore = new InMemoryCommitStore(branchHeadState, [
      {
        revision: asRevision(2),
        baseRevision: asRevision(1),
        idempotencyKey: "branch-tol",
        actor: jordan,
        command: { type: "merge_branch_part", branchModelId: "site-settings-conflict~br-tol", discipline: "model_settings", label: "Branch tol" },
        elements: [],
        readSet: {},
        authored: [],
        intents: [],
        rebased: false,
        committedAt: "2026-12-10T00:00:00Z",
        before: {},
        settings: branchHeadState.settings,
        beforeSettings: baseState.settings,
      },
    ]);
    const mainHist = storeHistory(mainStore);
    const brHist = branchHistory(() => 1, branchStore, mainHist);
    const brRef = {
      branchId: "br-tol",
      modelId: "site-settings-conflict~br-tol",
      baseModelId: "site-settings-conflict",
      baseRevision: 1,
      name: "Tolerance branch",
      createdBy: jordan.id,
      createdAt: "2026-12-10T00:00:00Z",
      state: "open" as const,
    };

    const conflictRes = await computeBranchRebase({
      branch: brRef,
      mainHeadModel: mainHeadState,
      branchHeadModel: branchHeadState,
      mainHistory: mainHist,
      branchHistory: brHist,
      actor: jordan,
    });
    expect(conflictRes.status).toBe("conflict");
    expect(conflictRes.conflicts).toHaveLength(1);
    expect(conflictRes.conflicts[0]?.elementId).toBe(MODEL_SETTINGS_MERGE_ID);
    expect(conflictRes.conflicts[0]?.fields).toEqual([
      { path: "minStraightMm", base: 150, ours: 200, theirs: 100 },
    ]);

    const resolvedRes = await computeBranchRebase({
      branch: brRef,
      mainHeadModel: mainHeadState,
      branchHeadModel: branchHeadState,
      mainHistory: mainHist,
      branchHistory: brHist,
      actor: jordan,
      resolutions: [{ elementId: MODEL_SETTINGS_MERGE_ID, field: "minStraightMm", choose: "theirs" }],
    });
    expect(resolvedRes.status).toBe("rebased");
    if (resolvedRes.status === "rebased") {
      expect(resolvedRes.model.settings.minStraightMm).toBe(100);
      expect(resolvedRes.ownChangeset?.settings?.minStraightMm).toBe(100);
      expect(resolvedRes.ownChangeset?.beforeSettings?.minStraightMm).toBe(200);
    }
  });
});
