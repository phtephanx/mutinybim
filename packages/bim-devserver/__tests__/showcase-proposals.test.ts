import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { DevProposalQueue, seedShowcaseProposals } from "../src/showcase-proposals";

describe("Showcase DevProposalQueue", () => {
  test("a decision targets one reviewed version, even if a proposal is replaced on the same tick", async () => {
    const modelId = "reviewed-version-test";
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel(modelId));
    const queue = new DevProposalQueue(host, () => "2026-12-05T00:00:00.000Z");
    const seeded = await seedShowcaseProposals(queue, modelId);
    const original = seeded.find(p => p.id === "prop-coord-rfi101-clearance")!;
    const other = seeded.find(p => p.id === "prop-mep-crah-standby")!;
    const id = original.id;
    const replacement = await queue.enqueue({ ...other, id });
    expect(replacement.reviewVersion).not.toBe(original.reviewVersion);
    const approval = { action: "approve", actor: "Reviewer" } as const;
    for (const decision of [approval, { action: "rebase" }, { action: "return", note: "Fix the hanger" }, { action: "decline" }] as const) {
      expect((await queue.decide(id, original.reviewVersion, decision)).ok).toBe(false);
    }
    expect((await queue.decide(id, "", approval)).ok).toBe(false);
    expect((await host.main.sequencer.head()).elements["dc-crah-1b-proposed"]).toBeUndefined();
    const previous = replacement.reviewVersion;
    expect((await queue.decide(id, previous, { action: "rebase" })).ok).toBe(true);
    expect((await queue.decide(id, previous, approval)).ok).toBe(false);
    const latest = await queue.describeById(id);
    expect(latest?.reviewVersion).not.toBe(previous);
    const pending = queue.decide(id, latest!.reviewVersion, approval);
    expect((await queue.decide(id, latest!.reviewVersion, { action: "decline" })).ok).toBe(false);
    expect((await pending).ok).toBe(true);
    expect((await host.main.sequencer.head()).elements["dc-crah-1b-proposed"]).toBeDefined();
  });

  test("seeds pending agent proposals with real diffs, supports return-with-pin, and approves atomically onto the live model", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-proposals-test"));
    const queue = new DevProposalQueue(host, () => "2026-12-05T00:00:00.000Z");
    const seeded = await seedShowcaseProposals(queue, "showcase-proposals-test");
    expect(seeded).toHaveLength(3);

    const beforeHead = await host.main.sequencer.head();
    expect(beforeHead.elements["dc-crah-1b-proposed"]).toBeUndefined();

    const listed = await queue.list("showcase-proposals-test");
    expect(listed).toHaveLength(3);
    const docProp = listed.find((p) => p.id === "prop-mep-schedule-notes-detail")!;
    expect(docProp).toBeDefined();
    expect(docProp.diff.changedIds).toEqual(expect.arrayContaining(["ef-1", "note-g706-action-review", "note-wh-addendum1-detail"]));
    const crahProp = listed.find((p) => p.id === "prop-mep-crah-standby")!;
    expect(crahProp.status).toBe("pending");
    expect(crahProp.diff.counts.added).toBeGreaterThanOrEqual(1);
    // CRAH-1's note, and the two chilled-water mains the new unit taps.
    expect(crahProp.diff.modified.map((e) => e.id).sort()).toEqual(["dc-crah-1", "show-hall-return-s3", "show-hall-supply-s2"]);
    expect(crahProp.diff.added.some((e) => e.id === "dc-crah-1b-proposed")).toBe(true);
    expect(crahProp.diff.modified.find((e) => e.id === "dc-crah-1")).toMatchObject({
      id: "dc-crah-1",
      fields: [{ path: "values.serves", before: "Data Hall 01", after: "Data Hall 01 (duty, CRAH-1B standby)" }],
    });
    expect(crahProp.afterElements["dc-crah-1b-proposed"]).toBeTruthy();

    const returned = await queue.returnForChanges("prop-coord-rfi101-clearance", "Shift hanger 6 inches east of busway splice.", "dc-crah-1");
    expect(returned.ok).toBe(true);
    if (returned.ok) {
      expect(returned.proposal.status).toBe("returned");
      expect(returned.proposal.feedback).toMatchObject({ note: "Shift hanger 6 inches east of busway splice.", elementId: "dc-crah-1" });
    }
    expect((await host.main.sequencer.head()).revision).toBe(beforeHead.revision);

    const approved = await queue.approve("prop-mep-crah-standby", "Avery PE");
    expect(approved.ok).toBe(true);
    const afterHead = await host.main.sequencer.head();
    expect(Number(afterHead.revision)).toBe(Number(beforeHead.revision) + 1);
    expect(afterHead.elements["dc-crah-1b-proposed"]).toBeDefined();
    expect((afterHead.elements["dc-crah-1"] as { values?: Record<string, unknown> }).values?.serves).toBe("Data Hall 01 (duty, CRAH-1B standby)");
  });

  test("rebasing RFI-101 with acknowledged overrideDeterminationIds after CRAH-1B lands allows Approve & apply to commit cleanly", async () => {
    const host = await InMemoryBranchHost.start(createShowcaseDemoModel("showcase-rebase-apply-test"));
    const queue = new DevProposalQueue(host, () => "2026-12-06T00:00:00.000Z");
    await seedShowcaseProposals(queue, "showcase-rebase-apply-test");

    // 1. Approve CRAH-1B first (records det-prop-crah-1b governing dc-crah-1)
    const first = await queue.approve("prop-mep-crah-standby", "Avery PE");
    expect(first.ok).toBe(true);

    // 2. RFI-101 now surfaces a structured governance conflict while preserving its full original diff
    const conflicted = await queue.describeById("prop-coord-rfi101-clearance");
    expect(conflicted?.rebaseStatus).toBe("conflict");
    expect(conflicted?.blockingDeterminationIds).toContain("det-prop-crah-1b");
    expect(conflicted?.diff.changedIds).toContain("dc-crah-1");

    // 3. Rebase RFI-101 acknowledging det-prop-crah-1b
    const rebased = await queue.rebase("prop-coord-rfi101-clearance", {
      overrideDeterminationIds: conflicted!.blockingDeterminationIds,
    });
    expect(rebased.ok).toBe(true);
    if (rebased.ok) expect(rebased.proposal.rebaseStatus).toBe("clean");

    // 4. Approve & apply now commits cleanly on the moved head!
    const applied = await queue.approve("prop-coord-rfi101-clearance", "Avery PE");
    expect(applied.ok).toBe(true);
    const finalHead = await host.main.sequencer.head();
    expect((finalHead.elements["dc-crah-1"] as { values?: Record<string, unknown> }).values?.chw_loop).toContain("RFI-101");
  });
});
