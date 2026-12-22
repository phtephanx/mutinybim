/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, asRevision, validateModel, type Command } from "@permitzip/bim-kernel";
import { straightPiece } from "../../bim-kernel/__tests__/fixtures/j9-pieces";
import { attach, avery, expectAnswer, settle, startHost, type Attached } from "./support/b8-branch-host";

async function submit(peer: Attached, command: Command) {
  const i = peer.outcomes.length;
  peer.client.submit(command);
  for (let n = 0; n < 20 && peer.outcomes.length === i; n++) await settle();
  expect(peer.outcomes[i]?.status).toBe("committed");
}

test("joining opposite ports survives rebase and merge on the host without changing Main", async () => {
  const host = await startHost({ modelId: "site-1", revision: asRevision(0), settings: DEFAULT_SETTINGS, elements: {}, connections: [] });
  const main = attach(host.main.hub, avery, "main", { modelId: "site-1" });
  await settle();
  await submit(main, { type: "create_level", levelId: "L", name: "Floor", elevationMm: 0 });
  for (const [i, id] of ["A", "B", "C"].entries()) {
    await submit(main, { type: "place_part", partId: id, typeId: "piece", ...(i ? {} : { partType: straightPiece("Piece") }),
      levelId: "L", position: { x: i * 300, y: 0 }, offsetMm: 1000, mark: id });
  }
  const fork = async (name: string, from?: string) => {
    const { branch } = expectAnswer(await main.client.request({ type: "branch_create", name, from }), "branch_saved");
    const served = await host.open(branch.modelId);
    if (!served) throw new Error("branch not served");
    const peer = attach(served.hub, avery, name, { modelId: branch.modelId });
    await settle();
    return { peer, id: branch.branchId, store: served.store };
  };
  const target = await fork("Receiving");
  const source = await fork("Incoming", target.id);
  const rebased = await fork("Rebase", target.id);
  const revision = (await host.main.store.head()).revision;
  await submit(target.peer, { type: "join_parts", a: { elementId: "A", port: "b" }, b: { elementId: "B", port: "a" } });
  for (const s of [source, rebased]) await submit(s.peer, { type: "join_parts", a: { elementId: "B", port: "b" }, b: { elementId: "C", port: "a" } });
  const request = { type: "branch_merge_into", source: source.id, target: target.id } as const;
  const preview = expectAnswer(await main.client.request({ ...request, preview: true }), "branch_merge_into_result");
  expect(preview).toMatchObject({ status: "preview", conflicts: [], autoMergedIds: ["B"] });
  const partial = expectAnswer(await main.client.request({ ...request, preview: true, resolutions: [{ elementId: "C", choose: "ours" }] }), "branch_merge_into_result");
  expect(partial.conflicts).toMatchObject([{ elementId: "B", kind: "connection" }]);
  expect((await target.store.head()).revision).toBe(preview.targetHead);
  expectAnswer(await rebased.peer.client.request({ type: "branch_rebase" }), "branch_rebase_result");
  const applied = expectAnswer(await main.client.request({ ...request, expect: { sourceHead: preview.sourceHead, targetHead: preview.targetHead } }), "branch_merge_into_result");
  expect(applied).toMatchObject({ status: "merged", revision: preview.targetHead + 1 });
  for (const s of [target, rebased]) {
    const model = await s.store.head();
    expect(validateModel(model)).toEqual([]);
    expect(model.elements.B).toMatchObject({ links: { a: { elementId: "A", port: "b" }, b: { elementId: "C", port: "a" } } });
  }
  expect((await host.main.store.head()).revision).toBe(revision);
});
