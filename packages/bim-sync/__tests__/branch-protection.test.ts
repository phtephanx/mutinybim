/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, pullRuleFor, type CommandRequest, type PullRules } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryBranchHost } from "../src";
import { avery } from "./support/b8-branch-host";

const start = createDemoModel("site-1");
const open = pullRuleFor(undefined, null);
const locked = { ...open, blockDirectEdits: true };
const edit = (idempotencyKey: string): CommandRequest => ({
  idempotencyKey, baseRevision: start.revision, actor: avery,
  command: { type: "set_terminal_cfm", terminalId: "sd-1", cfm: 500 },
});
const merge = (key: string): CommandRequest => ({
  ...edit(key), command: { type: "merge_branch_part", branchModelId: "site-1~b1", discipline: "mechanical", label: "Review" },
});
const refused = { status: "rejected", error: { code: "forbidden" } };

it("rechecks protection in the write queue and applies it to the target branch only", async () => {
  let rules: PullRules | undefined;
  const host = await InMemoryBranchHost.start(start, {}, null, { pullRules: () => rules });
  const branch = await host.registry.create({ baseModelId: start.modelId, name: "Working", baseRevision: start.revision, createdBy: avery.id });
  const copy = await host.open(branch.modelId);
  if (!copy) throw new Error("Missing branch");
  const main = host.main.sequencer;
  const change = main.serialize(async () => {
    rules = { version: 1, defaults: open, branches: { main: locked } };
  });
  const queued = main.submit(edit("queued-edit"));
  await change;
  expect(await queued).toMatchObject(refused);
  expect(await copy.sequencer.submit(edit("working-edit"))).toMatchObject({ status: "committed" });
  rules = { version: 2, defaults: locked, branches: { main: open } };
  expect(await copy.sequencer.submit(edit("locked-copy-edit"))).toMatchObject(refused);
  expect(await main.submit(edit("queued-edit"))).toMatchObject(refused);
  expect(await main.submit(edit("main-edit"))).toMatchObject({ status: "committed" });
});

it("only allows the trusted reviewed landing after its queued authority check", async () => {
  const rules = { version: 1, defaults: open, branches: { main: locked } };
  const host = await InMemoryBranchHost.start(start, {}, null, { pullRules: () => rules }, undefined, { save: async () => {} });
  const main = host.main.sequencer;
  const elementId = asElementId("sd-1");
  const element = start.elements[elementId];
  if (element?.kind !== "terminal") throw new Error("Missing terminal");
  const mergeLanding = { writes: [{ elementId, record: { ...element, cfm: 999 } }], add: [], remove: [] };
  const verified = { mergeLanding, reviewedMerge: true as const, recheck: async () => null };
  const forged = { ...merge("forged-merge"), ...verified };
  expect(await main.submit(forged)).toMatchObject(refused);
  expect(await main.submit(edit("direct-edit"), verified)).toMatchObject(refused);
  expect(await main.submit(merge("other-lander"), { mergeLanding })).toMatchObject(refused);
  expect(await main.submit(merge("missing-check"), { reviewedMerge: true, mergeLanding })).toMatchObject(refused);
  expect(await main.submit(merge("lost-permission"), { ...verified, recheck: async () => "Access changed." }))
    .toMatchObject({ ...refused, error: { message: "Access changed." } });
  expect((await main.head()).revision).toBe(start.revision);
  expect(await main.submit(merge("approved-merge"), verified)).toMatchObject({ status: "committed", revision: start.revision + 1 });
});
