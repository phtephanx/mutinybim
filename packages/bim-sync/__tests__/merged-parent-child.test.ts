/**
 * @jest-environment node
 *
 * Re-parent on merge: Main ← P ← C, and P merges into Main while C is open.
 * C then merges into Main (preview and apply over its own session) and
 * rebases onto Main, compared from C's own start on P: P's work up to C's
 * fork is already on Main, so only C's own edits and Main's real changes are
 * merged. C's edits made before and after P merged both land; an element P
 * created that C edited merges field by field; P's later change to a field C
 * never touched stays; Main changing the field C changed is a conflict,
 * listed, never dropped. A rebase moves C under Main. An abandoned (closed,
 * unmerged) parent keeps today's answer.
 *
 * Fails before the fix: C's merge still compares with, and lands on, the
 * merged (read-only) P, and `branch_rebase` with `onto: "main"` is refused
 * for C ("only for a branch started from Main").
 */
import { canonicalJson, type BimElement, type MergeApprovalRecord } from "@permitzip/bim-kernel";
import { airflowOf } from "@permitzip/bim-pack-mechanical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryBranchHost, REBASE_ONTO_MAIN_NESTED, type ApprovalSnapshot, type MergeApprovalSource, type MergeServerMessage, type ProposalSnapshot } from "../src";
import { attach, avery, expectAnswer, settle, type Attached } from "./support/b8-branch-host";

const lead = { ref: "user-lead", label: "Model owner" };

function result<T extends MergeServerMessage["type"]>(msg: MergeServerMessage, type: T): Extract<MergeServerMessage, { type: T }> {
  if (msg.type !== type) throw new Error(`expected ${type}, got ${msg.type}${msg.type === "merge_refused" ? `: ${msg.message}` : ""}`);
  return msg as Extract<MergeServerMessage, { type: T }>;
}

/** The host's records: the owner leads, each proposal names its branch, and the owner approves what the test says. */
function records() {
  const approvals: MergeApprovalRecord[] = [];
  const proposals = new Map<string, string>();
  const snapshot = (): ApprovalSnapshot => ({ responsibilities: [], approvals: [...approvals], leads: [lead], rules: {} });
  const source: MergeApprovalSource = {
    responsibilitiesFor: async () => snapshot(),
    proposalFor: async ({ proposalId }): Promise<ProposalSnapshot | null> => {
      const branchId = proposals.get(proposalId);
      return branchId ? { ...snapshot(), proposal: { id: proposalId, baseModelId: "site-1", branchId, status: "open", proposedBy: avery.id } } : null;
    },
  };
  return { source, approvals, proposals };
}

async function step(who: Attached, command: Parameters<Attached["client"]["submit"]>[0]): Promise<void> {
  const n = who.outcomes.length;
  who.client.submit(command);
  for (let i = 0; i < 20 && who.outcomes.length === n; i++) await settle();
  const outcome = who.outcomes[n];
  if (outcome?.status !== "committed") throw new Error(`edit not saved: ${JSON.stringify(outcome)}`);
}

/** Main ← P ← C with P's work before and after C started, and C's edits before P merged. */
async function scenario() {
  const rec = records();
  const host = await InMemoryBranchHost.start(createDemoModel("site-1"), {}, rec.source);
  const main = attach(host.main.hub, avery, "main", { modelId: "site-1" });
  await settle();
  const pRef = expectAnswer(await main.client.request({ type: "branch_create", name: "Lighting layout" }), "branch_saved").branch;
  const pServed = await host.open(pRef.modelId);
  if (!pServed) throw new Error("P not served");
  const p = attach(pServed.hub, avery, "p", { modelId: pRef.modelId });
  await settle();
  // P before C starts: a level P creates, and a terminal's airflow.
  await step(p, { type: "create_level", levelId: "lvl-p", name: "Lighting mezzanine", elevationMm: 4000 });
  await step(p, { type: "set_terminal_cfm", terminalId: "sd-1", cfm: 500 });
  const cRef = expectAnswer(await p.client.request({ type: "branch_create", name: "Lighting controls" }), "branch_saved").branch;
  expect(cRef.parentBranchId).toBe(pRef.branchId);
  const cServed = await host.open(cRef.modelId);
  if (!cServed) throw new Error("C not served");
  const c = attach(cServed.hub, avery, "c", { modelId: cRef.modelId });
  await settle();
  // C before P merges: it renames P's level and refines the airflow P set.
  await step(c, { type: "update_level", levelId: "lvl-p", name: "Lighting mezzanine (controls)" });
  await step(c, { type: "set_terminal_cfm", terminalId: "sd-1", cfm: 520 });
  // P after C started: another field of its level, and a new level.
  await step(p, { type: "update_level", levelId: "lvl-p", elevationMm: 4200 });
  await step(p, { type: "create_level", levelId: "lvl-p2", name: "Lighting attic", elevationMm: 9000 });
  // Main's own change meanwhile.
  await step(main, { type: "set_terminal_cfm", terminalId: "sd-2", cfm: 610 });
  return { host, main, p, c, pRef, cRef, rec };
}

/** Owner approves every part of `who`'s branch as it stands, then lands it. */
async function land(who: Attached, branchId: string, rec: ReturnType<typeof records>, proposalId: string) {
  const preview = result(await who.client.mergeRequest({ type: "merge_preview" }), "merge_preview_result").preview;
  expect(preview.conflicts).toEqual([]);
  rec.proposals.set(proposalId, branchId);
  for (const part of preview.parts) {
    rec.approvals.push({ responsibilityId: null, approverRef: lead.ref, approverLabel: lead.label, decision: "approved", seenBranchHead: preview.branchHead, decidedAt: "2026-12-20T10:00:00Z", deltaDigest: part.deltaDigest });
  }
  const applied = result(await who.client.mergeRequest({ type: "merge_apply", proposalId }), "merge_apply_result");
  expect(applied.allLanded).toBe(true);
  return preview;
}

const level = (el: BimElement | undefined) => el as { name?: string; elevationMm?: number } | undefined;

describe("a branch whose parent merged into Main", () => {
  it("previews and lands into Main from its own start: edits before and after the merge land, no false conflicts", async () => {
    const { host, main, p, c, pRef, cRef, rec } = await scenario();
    await land(p, pRef.branchId, rec, "11111111-1111-4111-8111-111111111111");
    expect(host.registry.stateOf(pRef.modelId)).toBe("merged");
    // C after P merged.
    await step(c, { type: "create_level", levelId: "lvl-c", name: "Controls closet", elevationMm: 2500 });
    await step(main, { type: "set_terminal_cfm", terminalId: "sd-2", cfm: 640 });
    const mainBefore = await host.main.store.head();

    const preview = result(await c.client.mergeRequest({ type: "merge_preview" }), "merge_preview_result").preview;
    // Compared with Main now, from C's own start on P.
    expect(preview).toMatchObject({ baseRevision: cRef.baseRevision, mainHead: mainBefore.revision, conflicts: [] });
    const ids = new Set<string>(preview.parts.flatMap((part) => part.elementIds));
    for (const id of ["lvl-p", "sd-1", "lvl-c"]) expect(ids.has(id)).toBe(true);
    // P's own later work and Main's changes are already Main's: not C's to bring.
    expect(ids.has("lvl-p2")).toBe(false);
    expect(ids.has("sd-2")).toBe(false);

    await land(c, cRef.branchId, rec, "22222222-2222-4222-8222-222222222222");
    const after = await host.main.store.head();
    expect(level(after.elements["lvl-p"])).toMatchObject({ name: "Lighting mezzanine (controls)", elevationMm: 4200 });
    expect(airflowOf(after.elements["sd-1"] as BimElement)).toBe(520);
    expect(airflowOf(after.elements["sd-2"] as BimElement)).toBe(640);
    expect(level(after.elements["lvl-p2"])).toMatchObject({ name: "Lighting attic" });
    expect(level(after.elements["lvl-c"])).toMatchObject({ name: "Controls closet" });
    // The landing is Main's own revision, attributed to C.
    const landed = await host.main.store.changesSince(mainBefore.revision);
    expect(landed.length).toBeGreaterThan(0);
    for (const cs of landed) expect(cs.command).toMatchObject({ type: "merge_branch_part", branchModelId: cRef.modelId });
    expect(host.registry.stateOf(cRef.modelId)).toBe("merged");
    // P is untouched by C's merge.
    expect(level((await (await host.open(pRef.modelId))!.store.head()).elements["lvl-p"])).toMatchObject({ name: "Lighting mezzanine", elevationMm: 4200 });
  });

  it("lists Main changing the field C changed as a conflict in the preview and in a rebase, and settles it with a resolution", async () => {
    const { host, main, p, c, pRef, cRef, rec } = await scenario();
    await land(p, pRef.branchId, rec, "33333333-3333-4333-8333-333333333333");
    await step(main, { type: "update_level", levelId: "lvl-p", name: "Owner mezzanine" });
    const preview = result(await c.client.mergeRequest({ type: "merge_preview" }), "merge_preview_result").preview;
    expect(preview.conflicts.map((x) => x.elementId)).toEqual(["lvl-p"]);
    expect(canonicalJson(preview.conflicts[0])).toContain("name");

    const cHead = await (await host.open(cRef.modelId))!.store.head();
    const refused = expectAnswer(await c.client.request({ type: "branch_rebase", onto: "main" }), "branch_rebase_result");
    expect(refused.status).toBe("conflict");
    expect(refused.conflicts.map((x) => x.elementId)).toEqual(["lvl-p"]);
    // Nothing changed: still under P, at its base.
    expect(host.registry.rowsNow("site-1").find((r) => r.lineage.id === cRef.branchId)?.lineage.parent).toEqual({ lineageId: pRef.branchId, revision: cRef.baseRevision });
    expect((await (await host.open(cRef.modelId))!.store.head()).revision).toBe(cHead.revision);

    const settled = expectAnswer(await c.client.request({ type: "branch_rebase", onto: "main", resolutions: [{ elementId: "lvl-p", field: "name", choose: "theirs" }] }), "branch_rebase_result");
    expect(settled.status).toBe("rebased");
    const rebased = await (await host.open(cRef.modelId))!.store.head();
    expect(level(rebased.elements["lvl-p"])).toMatchObject({ name: "Lighting mezzanine (controls)", elevationMm: 4200 });
  });

  it("rebases onto Main: moves under Main at its head, keeps C's work, then merges as a branch of Main and survives a reopen", async () => {
    const { host, main, p, c, pRef, cRef, rec } = await scenario();
    await land(p, pRef.branchId, rec, "44444444-4444-4444-8444-444444444444");
    await step(c, { type: "create_level", levelId: "lvl-c", name: "Controls closet", elevationMm: 2500 });
    const mainHead = (await host.main.store.head()).revision;

    const reply = expectAnswer(await c.client.request({ type: "branch_rebase", onto: "main" }), "branch_rebase_result");
    expect(reply).toMatchObject({ status: "rebased", previousBaseRevision: cRef.baseRevision, baseRevision: mainHead, mainHead });
    expect(reply.branch.parentBranchId).toBeUndefined();
    expect(reply.message).toMatch(/onto Main Rev .*already merged into Main/);
    expect(host.registry.rowsNow("site-1").find((r) => r.lineage.id === cRef.branchId)?.lineage.parent).toEqual({ lineageId: "main", revision: mainHead });
    const listed = expectAnswer(await main.client.request({ type: "branch_list", includeNested: true }), "branches").branches.find((b) => b.branchId === cRef.branchId);
    expect(listed?.parentBranchId).toBeUndefined();

    const head = await (await host.open(cRef.modelId))!.store.head();
    expect(level(head.elements["lvl-p"])).toMatchObject({ name: "Lighting mezzanine (controls)", elevationMm: 4200 });
    expect(level(head.elements["lvl-p2"])).toMatchObject({ name: "Lighting attic" });
    expect(level(head.elements["lvl-c"])).toMatchObject({ name: "Controls closet" });
    expect(airflowOf(head.elements["sd-1"] as BimElement)).toBe(520);
    expect(airflowOf(head.elements["sd-2"] as BimElement)).toBe(610);

    // Editing goes on, and the merge now compares with Main from Main's revision.
    await step(c, { type: "update_level", levelId: "lvl-c", elevationMm: 2600 });
    const preview = result(await c.client.mergeRequest({ type: "merge_preview" }), "merge_preview_result").preview;
    expect(preview).toMatchObject({ baseRevision: mainHead, conflicts: [] });
    const ids = preview.parts.flatMap((part) => part.elementIds);
    for (const id of ["lvl-p", "sd-1", "lvl-c"]) expect(ids).toContain(id);
    expect(ids).not.toContain("lvl-p2");
    expect(ids).not.toContain("sd-2");

    // A restarted host reads it under Main.
    const reopened = await host.reopen(cRef.modelId);
    expect(level((await reopened!.store.head()).elements["lvl-c"])).toMatchObject({ elevationMm: 2600 });
    const snapshot = await host.snapshot();
    const again = await InMemoryBranchHost.start(createDemoModel("site-1"), {}, rec.source, {}, snapshot);
    const restored = await again.open(cRef.modelId);
    expect(level((await restored!.store.head()).elements["lvl-p"])).toMatchObject({ name: "Lighting mezzanine (controls)", elevationMm: 4200 });
    expect(level((await restored!.store.head()).elements["lvl-c"])).toMatchObject({ elevationMm: 2600 });
  });

  it("keeps a descendant's fork intact while its merged parent is skipped", async () => {
    const { host, p, c, cRef, rec } = await scenario();
    const child = expectAnswer(await c.client.request({ type: "branch_create", name: "Controls detail" }), "branch_saved").branch;
    const before = await (await host.open(child.modelId))!.store.head();
    await land(c, cRef.branchId, rec, "66666666-6666-4666-8666-666666666666");
    // C has merged into P but its open child still depends on P's history.
    const reply = expectAnswer(await p.client.request({ type: "branch_rebase" }), "request_refused");
    expect(reply.reason).toContain("open child copies");
    expect(await (await host.reopen(child.modelId))!.store.head()).toEqual(before);
  });

  it("a plain rebase of C (no onto) also goes onto Main once P merged", async () => {
    const { host, p, c, pRef, rec } = await scenario();
    await land(p, pRef.branchId, rec, "55555555-5555-4555-8555-555555555555");
    const reply = expectAnswer(await c.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({ status: "rebased", mainHead: (await host.main.store.head()).revision });
    expect(reply.branch.parentBranchId).toBeUndefined();
  });

  it("keeps today's answers under an abandoned (closed, unmerged) parent", async () => {
    const { host, main, c, pRef, cRef } = await scenario();
    expectAnswer(await main.client.request({ type: "branch_close", branchId: pRef.branchId }), "branch_saved");
    const mainBefore = (await host.main.store.head()).revision;
    expect(expectAnswer(await c.client.request({ type: "branch_rebase", onto: "main" }), "request_refused").reason).toBe(REBASE_ONTO_MAIN_NESTED);
    // The merge still compares with the closed parent, so nothing reaches Main.
    const preview = result(await c.client.mergeRequest({ type: "merge_preview" }), "merge_preview_result").preview;
    expect(preview.mainHead).toBe((await (await host.open(pRef.modelId))!.store.head()).revision);
    expect(host.registry.rowsNow("site-1").find((r) => r.lineage.id === cRef.branchId)?.lineage.parent?.lineageId).toBe(pRef.branchId);
    expect((await host.main.store.head()).revision).toBe(mainBefore);
  });
});
