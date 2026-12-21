/** @jest-environment node */
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryBranchHost, SyncClient, type SyncHub } from "@permitzip/bim-sync";
import { avery, expectAnswer, settle } from "../../bim-sync/__tests__/support/b8-branch-host";
import { LocalMerges, proposeLocalBranch } from "../src/local-merges";

// The dev server uses join(conn) with no authenticated principal. Its wildcard
// must resolve to the person bound by hello when checking the proposer.
function connect(hub: SyncHub, modelId: string) {
  const conn = { id: modelId, send: (data: string) => client.receive(data) };
  const client: SyncClient = new SyncClient(
    { send: (data) => void hub.handle(conn, data), close: () => hub.leave(conn) }, avery,
    {}, 60_000, { clientSessionId: modelId, meter: null, modelId },
  );
  hub.join(conn);
  client.opened();
  return client;
}

test("a local author explicitly approves and lands only the reviewed revision through the live branch channel", async () => {
  const projectId = "site-1";
  const records = new LocalMerges(projectId);
  const host = await InMemoryBranchHost.start(createDemoModel(projectId), {}, records);
  const main = connect(host.main.hub, projectId);
  await settle();
  const created = expectAnswer(await main.request({ type: "branch_create", name: "Supply option" }), "branch_saved");
  const served = await host.open(created.branch.modelId);
  if (!served) throw new Error("branch missing");
  const branch = connect(served.hub, created.branch.modelId);
  await settle();
  expect(branch.mergeAvailable()).toBe(true);
  const call = (request: unknown, userId = avery.id) => records.handle({ projectId, userId, request });
  async function propose() {
    const preview = await branch.mergeRequest({ type: "merge_preview" });
    if (preview.type !== "merge_preview_result") throw new Error(JSON.stringify(preview));
    const { branchId, branchName, baseRevision, branchHead, mainHead, parts, conflicts } = preview.preview;
    const saved = call({ action: "propose", body: { branchId, branchName, baseRevision, branchHead, mainHead, parts, conflicts } });
    if (!("id" in saved) || !saved.id) throw new Error("Missing proposal");
    return { proposalId: saved.id, input: { responsibilityId: null, decision: "approved", branchHead, deltaDigest: parts[0]!.deltaDigest } };
  }
  branch.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 432 });
  await settle();
  const before = (await host.main.store.head()).revision;
  const initial = await propose();
  const apply = () => branch.mergeRequest({ type: "merge_apply", proposalId: initial.proposalId });
  expect(await apply()).toMatchObject({ type: "merge_apply_result", landed: [], allLanded: false });
  expect(() => call({ action: "decide", ...initial }, "other")).toThrow(/isn't open/);
  expect(() => call({ action: "decide", ...initial, input: { ...initial.input, decision: "declined", note: "  " } })).toThrow();
  call({ action: "decide", ...initial, input: { ...initial.input, decision: "declined", note: "Check the supply flow" } });
  expect(await apply()).toMatchObject({ type: "merge_apply_result", landed: [], allLanded: false });
  expect((await host.main.store.head()).revision).toBe(before);
  call({ action: "decide", ...initial });
  expect(call({ action: "list" })).toMatchObject({ proposals: [{ parts: [{ waiting: null }] }] });
  branch.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 462 });
  await settle();
  expect(await apply()).toMatchObject({ type: "merge_apply_result", landed: [], allLanded: false });
  expect((await host.main.store.head()).revision).toBe(before);
  const next = await propose();
  expect(() => call({ action: "decide", ...initial })).toThrow(/changed/);
  call({ action: "decide", ...next });
  const result = await apply();
  if (result.type !== "merge_apply_result") throw new Error(JSON.stringify(result));
  expect(result.allLanded).toBe(true);
  expect((await host.main.store.head()).revision).toBe(before + 1);
  expect((await host.registry.get(created.branch.modelId))?.state).toBe("merged");
  call({ action: "record", proposalId: next.proposalId, input: { landed: result.landed, allLanded: result.allLanded } });
  expect(call({ action: "list" })).toMatchObject({ proposals: [] });
});

test("a seeded proposal is a real one: listed for its branch, Main unchanged, and its author can approve and land it", async () => {
  const projectId = "site-2";
  const records = new LocalMerges(projectId);
  const host = await InMemoryBranchHost.start(createDemoModel(projectId), {}, records);
  const ref = await host.registry.create({ baseModelId: projectId, name: "Supply option", baseRevision: (await host.main.sequencer.head()).revision, createdBy: avery.name });
  const served = await host.open(ref.modelId);
  if (!served) throw new Error("branch missing");
  const branch = connect(served.hub, ref.modelId);
  await settle();
  branch.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 432 });
  await settle();
  const before = (await host.main.store.head()).revision;

  expect(await proposeLocalBranch(host, records, "No such branch", avery)).toBeNull();
  const id = await proposeLocalBranch(host, records, "Supply option", avery);
  expect(id).toEqual(expect.any(String));
  const listed = records.handle({ projectId, userId: avery.id, request: { action: "list" } }) as unknown as { proposals: { id: string; branchId: string; status: string; parts: { deltaDigest: string }[] }[] };
  expect(listed.proposals).toEqual([expect.objectContaining({ id, branchId: ref.branchId, status: "open" })]);
  expect((await host.main.store.head()).revision).toBe(before);
  // Proposing again refreshes the same proposal.
  expect(await proposeLocalBranch(host, records, "Supply option", avery)).toBe(id);

  const head = (await served.sequencer.head()).revision;
  records.handle({ projectId, userId: avery.id, request: { action: "decide", proposalId: id, input: { responsibilityId: null, decision: "approved", branchHead: head, deltaDigest: listed.proposals[0]!.parts[0]!.deltaDigest } } });
  expect(await branch.mergeRequest({ type: "merge_apply", proposalId: id! })).toMatchObject({ type: "merge_apply_result", allLanded: true });
  expect((await host.main.store.head()).revision).toBeGreaterThan(before);
  branch.dispose();
});
