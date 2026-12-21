/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/db";
import { ModelStore } from "../src/models";

/**
 * The model owner merges branch P into Main while P has an open child C made
 * by an assistant. C, and branches started from it, stay editable for whoever
 * edits Main; P itself is read only. Without the fix, every copy below a
 * merged branch read as view-only, so the assistant's apply was refused with
 * "You can only view …".
 */
test("the child of a merged branch stays editable; the merged branch is read only", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "merged-parent-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const store = new ModelStore(dir, undefined, undefined, db);
  const projectId = "m-merged-parent";
  try {
    const owner = randomUUID();
    const viewer = randomUUID();
    await db.createUser({ id: owner, displayName: "Owner", email: "owner@example.test", passwordHash: null });
    await db.createUser({ id: viewer, displayName: "Viewer", email: "viewer@example.test", passwordHash: null });
    await db.createModel({ id: projectId, ownerId: owner, name: "Sample model" });
    await db.share({ modelId: projectId, userId: viewer, role: "view", invitedBy: owner });
    await store.create(projectId, "blank");
    const host = await store.host(projectId);
    // Made by an assistant: the creator is not the person.
    const fork = { baseModelId: projectId, createdBy: "agent-run-1", baseRevision: 0 };
    const parent = await host.registry.create({ ...fork, name: "Rooms" });
    const child = await host.registry.createChild({ ...fork, parent, name: "Rooms and ceilings" });
    host.registry.markMerged(parent.modelId);

    const admit = (modelId: string, personId: string, canEditRoot: boolean) => store.copyAdmission(projectId, modelId, personId, canEditRoot);
    expect(await admit(child.modelId, owner, true)).toMatchObject({ canWrite: true, name: "Rooms and ceilings" });
    expect(await admit(parent.modelId, owner, true)).toMatchObject({ canWrite: false, name: "Rooms" });

    // A branch started from the child after the merge is editable too.
    const grandchild = await host.registry.createChild({ ...fork, parent: child, name: "Rooms and ceilings 2" });
    expect(await admit(grandchild.modelId, owner, true)).toMatchObject({ canWrite: true });

    // Control: a person who only views the model still only views the child.
    expect(await admit(child.modelId, viewer, false)).toMatchObject({ canWrite: false });
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
