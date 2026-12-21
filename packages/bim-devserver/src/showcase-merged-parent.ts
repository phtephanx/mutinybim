// SPDX-License-Identifier: Apache-2.0
import { asRevision, type Actor, type Command } from "@permitzip/bim-kernel";
import { SHOWCASE_CEILING_LEVEL, SHOWCASE_MERGED_CHILD_BRANCH, SHOWCASE_MERGED_PARENT_BRANCH } from "@permitzip/bim-first-party/seed";
import { sequencerLander, type InMemoryBranchHost, type ServedModel } from "@permitzip/bim-sync";

const architect: Actor = { id: "showcase-architect", name: "Showcase architect", kind: "human" };

async function edit(served: ServedModel, key: string, command: Command): Promise<void> {
  const outcome = await served.sequencer.submit({
    idempotencyKey: key,
    actor: architect,
    baseRevision: asRevision((await served.sequencer.head()).revision),
    clientSessionId: "showcase-seed",
    command,
  });
  if (outcome.status !== "committed") throw new Error(`showcase merged parent: ${key} was not saved (${outcome.error.message})`);
}

/**
 * G-708 step 11 (re-parent on merge): a branch started from Main, an open
 * branch started from it, and the first merged into Main after the second
 * started. The open branch then goes to Main: the branch-merge-into example's
 * "onto-main" step rebases it there and `branches.proposeMerge` proposes it
 * into Main. Runs once; returns the open branch's model id (null when seeded).
 */
export async function seedShowcaseMergedParent(host: InMemoryBranchHost): Promise<string | null> {
  const { main, registry } = host;
  const baseModelId = (await main.sequencer.head()).modelId;
  if ((await registry.list(baseModelId)).some((b) => b.name === SHOWCASE_MERGED_PARENT_BRANCH)) return null;
  const parent = await registry.create({ baseModelId, name: SHOWCASE_MERGED_PARENT_BRANCH, createdBy: architect.id, baseRevision: (await main.sequencer.head()).revision });
  const parentServed = await host.open(parent.modelId);
  if (!parentServed) throw new Error("showcase merged parent: the parent branch did not open");
  // 9'-0" typical ceiling.
  await edit(parentServed, "showcase-merged-parent-level", { type: "create_level", levelId: SHOWCASE_CEILING_LEVEL, name: "G-708 Ceiling grid (merged branch demo)", elevationMm: 2743 });
  const child = await registry.createChild({ parent, name: SHOWCASE_MERGED_CHILD_BRANCH, createdBy: architect.id, baseRevision: (await parentServed.sequencer.head()).revision });
  const childServed = await host.open(child.modelId);
  if (!childServed) throw new Error("showcase merged parent: the child branch did not open");
  // A 10'-0" ceiling callout, made on the child before its parent merged.
  await edit(childServed, "showcase-merged-child-level", { type: "update_level", levelId: SHOWCASE_CEILING_LEVEL, elevationMm: 3048 });
  // The parent lands on Main as a reviewed merge would, one revision, then reads as merged.
  const record = (await parentServed.sequencer.head()).elements[SHOWCASE_CEILING_LEVEL];
  if (!record) throw new Error("showcase merged parent: the ceiling level is missing");
  const landed = await sequencerLander({ sequencer: main.sequencer, actor: architect, branchModelId: parent.modelId }).land({
    writes: [{ elementId: record.id, record }], add: [], remove: [], label: `Merge ${SHOWCASE_MERGED_PARENT_BRANCH}`, discipline: "architecture",
  });
  if (!landed.ok) throw new Error(`showcase merged parent: ${landed.message}`);
  registry.markMerged(parent.modelId);
  return child.modelId;
}
