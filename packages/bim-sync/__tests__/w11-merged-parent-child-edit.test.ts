/**
 * @jest-environment node
 *
 * A merged (or closed) copy is read only itself, but never locks the open
 * copies started from it. Main → P → C: once P merges into Main, whoever
 * could edit C through P still can, at any depth below it; P stays read only.
 *
 * Fails without the fix: the rights rule passed P's stripped rights (read
 * only) down the chain, so C, whose editors are its parent's (a branch made
 * by an assistant, whose creator isn't the person), read as view-only for
 * everyone, the model owner included.
 */
import type { Lineage } from "@permitzip/bim-kernel/lineages";
import { lineageRights, type LineageRow } from "../src/lineages";
import { admit, avery, BASE, editTerminal, sam, startCopies } from "./support/w11-copies";

const at = "2026-01-01T00:00:00.000Z";
const agent = { provider: "unsigned", subject: "agent-1", kind: "agent" } as const;

function row(id: string, parent: string | null, state: Lineage["state"], editScope: LineageRow["editScope"] = "parent_editors", createdBy: Lineage["createdBy"] = agent): LineageRow {
  return {
    lineage: { id, parent: parent === null ? null : { lineageId: parent, revision: 0 }, role: parent === null ? "design_record" : "proposal", returnPolicy: parent === null ? "never" : "merge", state, name: id, createdBy, createdAt: at },
    editScope: parent === null ? "named" : editScope,
  };
}

const sorted = (rights: ReturnType<typeof lineageRights>) => Object.fromEntries([...rights].map(([id, caps]) => [id, [...caps].sort()]));

describe("w11-merged-parent-child-edit", () => {
  it("the open child of a merged copy keeps the edit its parent's line gives", () => {
    // Nearest first, ending at the first copy.
    const chain = [row("g", "c", "open"), row("c", "p", "open"), row("p", "main", "closed"), row("main", null, "open")];
    const editor = lineageRights({ userId: "owner", model: { read: true, edit: true }, chain, grants: [] });
    expect(sorted(editor)).toEqual({
      main: ["edit", "propose", "read"],
      p: ["read"],
      c: ["edit", "propose", "read"],
      g: ["edit", "propose", "read"],
    });

    // Control: a project reader still reads (and may copy) the child, and edits nothing.
    const reader = lineageRights({ userId: "reader", model: { read: true, edit: false }, chain, grants: [] });
    expect(sorted(reader)).toEqual({ main: ["propose", "read"], p: ["read"], c: ["propose", "read"], g: ["propose", "read"] });
  });

  it("what a person held on the merged copy itself still reaches its children", () => {
    const creator = { provider: "unsigned", subject: "pat", kind: "person" } as const;
    const chain = [row("c", "p", "open"), row("p", "main", "closed", "named", creator), row("main", null, "open")];
    // Pat made P and reads the project: P is read only now, C (edited by P's editors) is still theirs to edit.
    expect(sorted(lineageRights({ userId: "pat", model: { read: true, edit: false }, chain, grants: [] }))).toEqual({
      main: ["propose", "read"], p: ["read"], c: ["edit", "propose", "read"],
    });
    // A named editor on P, granted by its creator, likewise.
    const grants = [{ lineageId: "p", userId: "lee", capability: "edit" as const, grantedBy: "pat" }];
    expect(sorted(lineageRights({ userId: "lee", model: { read: true, edit: false }, chain, grants }))).toEqual({
      main: ["propose", "read"], p: ["read"], c: ["edit", "propose", "read"],
    });
    // Nobody else on the project gains anything from P's people.
    expect(sorted(lineageRights({ userId: "kim", model: { read: true, edit: false }, chain, grants }))).toEqual({
      main: ["propose", "read"], p: ["read"], c: ["propose", "read"],
    });
  });

  it("a closed child is still read only under an open parent", () => {
    const chain = [row("c", "p", "closed"), row("p", "main", "open"), row("main", null, "open")];
    expect(sorted(lineageRights({ userId: "owner", model: { read: true, edit: true }, chain, grants: [] }))).toEqual({
      main: ["edit", "propose", "read"], p: ["edit", "propose", "read"], c: ["read"],
    });
  });

  it("through the model server: the design's editor edits the child of a merged branch, not the merged branch", async () => {
    const env = await startCopies();
    const fork = { baseModelId: BASE, createdBy: "agent-1", baseRevision: 0 };
    const parent = await env.host.registry.create({ ...fork, name: "Option A" });
    const child = await env.host.registry.createChild({ ...fork, parent, name: "Option A follow-up" });
    env.host.registry.markMerged(parent.modelId);

    const onChild = await admit(env, avery, child.modelId);
    expect(onChild.principal.canWrite).toBe(true);
    expect(await editTerminal(onChild, 420)).toEqual({ status: "committed" });

    // A copy started from that child after the merge is editable too.
    const grandchild = await env.host.registry.createChild({ ...fork, parent: child, name: "Option A follow-up 2" });
    const onGrandchild = await admit(env, avery, grandchild.modelId);
    expect(onGrandchild.principal.canWrite).toBe(true);
    expect(await editTerminal(onGrandchild, 430)).toEqual({ status: "committed" });

    // The merged branch itself stays read only, and a reader still can't edit the child.
    const onMerged = await admit(env, avery, parent.modelId);
    expect(onMerged.principal.canWrite).toBe(false);
    expect([...(onMerged.principal.lineage?.rights.get(parent.branchId) ?? [])]).toEqual(["read"]);
    expect((await editTerminal(onMerged, 999)).status).toBe("rejected");
    const samOnChild = await admit(env, sam, child.modelId);
    expect(samOnChild.principal.canWrite).toBe(false);
    expect((await editTerminal(samOnChild, 999)).status).toBe("rejected");
  });
});
