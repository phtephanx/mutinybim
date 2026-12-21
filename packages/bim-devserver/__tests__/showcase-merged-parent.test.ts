/** @jest-environment node */
import { createShowcaseDemoModel, SHOWCASE_CEILING_LEVEL, SHOWCASE_MERGED_CHILD_BRANCH, SHOWCASE_MERGED_PARENT_BRANCH } from "@permitzip/bim-first-party/seed";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { attach, avery, expectAnswer, settle } from "../../bim-sync/__tests__/support/b8-branch-host";
import { LocalMerges } from "../src/local-merges";
import { seedShowcaseMergedParent } from "../src/showcase-merged-parent";

/**
 * Showcase G-708 step 11: the demo server seeds a branch merged into Main and
 * an open branch started from it before it merged. That branch now goes to
 * Main: its merge preview compares with Main from where it started (the
 * parent's level is not its change, its raised ceiling is), and a rebase onto
 * Main keeps its edit and moves it under Main.
 */
test("G-708 step 11: the child of a merged branch previews into Main and rebases onto Main", async () => {
  const modelId = "showcase-merged-parent-test";
  const host = await InMemoryBranchHost.start(createShowcaseDemoModel(modelId), {}, new LocalMerges(modelId));
  const childModelId = await seedShowcaseMergedParent(host);
  expect(await seedShowcaseMergedParent(host)).toBeNull();
  const branches = await host.registry.list(modelId);
  const parent = branches.find((b) => b.name === SHOWCASE_MERGED_PARENT_BRANCH)!;
  const child = branches.find((b) => b.name === SHOWCASE_MERGED_CHILD_BRANCH)!;
  expect(parent.state).toBe("merged");
  expect(child).toMatchObject({ modelId: childModelId, state: "open" });
  const main = await host.main.sequencer.head();
  expect(main.elements[SHOWCASE_CEILING_LEVEL]).toMatchObject({ elevationMm: 2743 });

  const served = (await host.open(child.modelId))!;
  const { client } = attach(served.hub, avery, "child", { modelId: child.modelId });
  await settle();
  const preview = await client.mergeRequest({ type: "merge_preview" });
  expect(preview).toMatchObject({ type: "merge_preview_result", preview: { mainHead: main.revision, conflicts: [] } });
  if (preview.type !== "merge_preview_result") throw new Error("no preview");
  expect(preview.preview.parts.flatMap((p) => p.elementIds)).toEqual([SHOWCASE_CEILING_LEVEL]);

  const rebased = expectAnswer(await client.request({ type: "branch_rebase", onto: "main" }), "branch_rebase_result");
  expect(rebased).toMatchObject({ status: "rebased", baseRevision: main.revision });
  expect(rebased.branch.parentBranchId).toBeUndefined();
  expect((await served.sequencer.head()).elements[SHOWCASE_CEILING_LEVEL]).toMatchObject({ elevationMm: 3048 });
  expect((await host.main.sequencer.head()).revision).toBe(main.revision);
  client.dispose();
}, 180_000);
