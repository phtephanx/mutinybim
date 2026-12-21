/**
 * @jest-environment node
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { compareModelSnapshots, parseBranchModelId, type BimElement } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { seedShowcaseCopies } from "../../bim-devserver/src/showcase-copies";
import { attach, avery, expectAnswer, settle } from "./support/b8-branch-host";

describe("branch-to-branch visual diff over BranchService (Main vs copy and copy A vs copy B)", () => {
  // Build the full campus once as the suite fixture. The timed operation
  // still forks real copies and exercises both comparisons through sync.
  const campus = createShowcaseDemoModel("branch-diff-test");

  test("compares Main against a working copy and compares two sibling working copies directly", async () => {
    const host = await InMemoryBranchHost.start(campus);
    const copies = await seedShowcaseCopies(host);
    const mepCopy = copies.find((c) => c.name.includes("2N CRAH"))!;
    const gcCopy = copies.find((c) => c.name.includes("GC busway"))!;
    const mepBranchId = parseBranchModelId(mepCopy.modelId)!.branchId;
    const gcBranchId = parseBranchModelId(gcCopy.modelId)!.branchId;

    // 1. From Main, compare Main -> MEP option branch
    const onMain = attach(host.main.hub, avery, "main-diff", { modelId: "branch-diff-test" });
    await settle();
    const mainChanged = expectAnswer(
      await onMain.client.request({ type: "changed_between", from: { branchId: mepBranchId, revision: "head" }, to: "head" }),
      "changed_between_result",
    );
    expect(mainChanged.ids).toContain("dc-crah-1");
    expect(mainChanged.ids).toContain("dc-crah-2n-opt");

    const mepState = expectAnswer(
      await onMain.client.request({ type: "state_at", model: { branchId: mepBranchId }, revision: "head", ids: [...mainChanged.ids] }),
      "state_at_result",
    );
    const mainHead = await host.main.sequencer.head();
    const mainSlice: Record<string, BimElement | null> = {};
    for (const id of mainChanged.ids) mainSlice[id] = mainHead.elements[id] ?? null;

    const mainVsMep = compareModelSnapshots(mainSlice, mepState.elements, mainChanged.ids);
    expect(mainVsMep.added.map((a) => a.id)).toContain("dc-crah-2n-opt");
    expect(mainVsMep.modified.some((m) => m.id === "dc-crah-1")).toBe(true);

    // 2. From MEP option branch, compare directly against sibling GC busway branch
    const mepServed = (await host.open(mepCopy.modelId))!;
    const onMep = attach(mepServed.hub, avery, "mep-diff", { modelId: mepCopy.modelId });
    await settle();
    const siblingChanged = expectAnswer(
      await onMep.client.request({ type: "changed_between", from: { branchId: gcBranchId, revision: "head" }, to: "head" }),
      "changed_between_result",
    );
    expect(siblingChanged.ids).toContain("dc-crah-2n-opt");

    const gcState = expectAnswer(
      await onMep.client.request({ type: "state_at", model: { branchId: gcBranchId }, revision: "head", ids: [...siblingChanged.ids] }),
      "state_at_result",
    );
    const mepHead = await mepServed.sequencer.head();
    const mepOwnSlice: Record<string, BimElement | null> = {};
    for (const id of siblingChanged.ids) mepOwnSlice[id] = mepHead.elements[id] ?? null;

    const gcVsMep = compareModelSnapshots(gcState.elements, mepOwnSlice, siblingChanged.ids);
    expect(gcVsMep.added.map((a) => a.id)).toContain("dc-crah-2n-opt");
    expect(gcVsMep.modified.some((m) => m.id === "dc-crah-1")).toBe(true);
  });
});
