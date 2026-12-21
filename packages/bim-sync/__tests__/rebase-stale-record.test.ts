/**
 * @jest-environment node
 *
 * A branch rebase replays the branch's own records onto Main. A record the
 * branch already stores, that Main never touched and the rebase carries as it
 * is, is not the rebase's edit: when its stored value breaks a rule the branch
 * would refuse today (a part type body naming a material by a display name, as
 * an older server saved it), the rebase keeps it as stored and reports it as a
 * warning instead of refusing over an unrelated Main change. A record the
 * rebase changes, resolves or that Main's changes break is still checked and
 * refused as before.
 */
import { materialIn, type BimElement, type Changeset, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, type InMemoryHostSnapshot } from "../src";
import { attach, avery, expectAnswer, settle, startHost } from "./support/b8-branch-host";

const LEGACY_MATERIAL = "Aluminum";

const plate = (typeName: string): PartTypeDefinition => ({
  familyName: "Access Panel",
  typeName,
  category: "generic",
  source: { kind: "builtin", libraryVersion: "1" },
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 50, 600] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 50], pen: "medium" }],
  tagFields: ["mark"],
});

/** The record as an older server stored it: its body names a material by display name. */
function withLegacyBody(el: BimElement): BimElement {
  if (el.kind !== "part_type") return el;
  return { ...el, definition: { ...el.definition, geometry: el.definition.geometry.map((g) => ({ ...g, material: LEGACY_MATERIAL })) } };
}

/** Rewrite `typeId` in the branch's own saved changesets, then start the host again from that save. */
function legacyOnBranch(saved: InMemoryHostSnapshot, branchModelId: string, typeId: string): InMemoryHostSnapshot {
  const own = saved.copies[branchModelId];
  if (!own) throw new Error(`no saved changesets for ${branchModelId}`);
  const rewritten: Changeset[] = own.map((cs) => ({ ...cs, elements: cs.elements.map((el) => (el.id === typeId ? withLegacyBody(el) : el)) }));
  return { ...saved, copies: { ...saved.copies, [branchModelId]: rewritten } };
}

async function branchWithLegacyType(opts: { readonly typeId: string; readonly onMainFirst?: boolean }) {
  const first = await startHost();
  const onMain = attach(first.main.hub, avery, "main-avery", { modelId: "site-1" });
  await settle();
  if (opts.onMainFirst) {
    onMain.client.submit({ type: "save_part_types", types: [{ typeId: opts.typeId, definition: plate("Standard") }] });
    await settle();
  }
  const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Ceiling access" }), "branch_saved");
  const served = await first.open(created.branch.modelId);
  if (!served) throw new Error("branch not served");
  const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
  await settle();
  onBranch.client.submit({ type: "save_part_types", types: [{ typeId: opts.typeId, definition: plate("Hinged") }] });
  await settle();
  expect(onBranch.outcomes.at(-1)).toMatchObject({ status: "committed" });

  const host = await InMemoryBranchHost.start(await first.main.store.head(), {}, null, {}, legacyOnBranch(await first.snapshot(), created.branch.modelId, opts.typeId));
  const branchModelId = created.branch.modelId;
  return { host, branchModelId };
}

async function attachBoth(host: InMemoryBranchHost, branchModelId: string) {
  const main = attach(host.main.hub, avery, "main-avery-2", { modelId: "site-1" });
  const served = await host.open(branchModelId);
  if (!served) throw new Error("branch not served");
  const branch = attach(served.hub, avery, "branch-avery-2", { modelId: branchModelId });
  await settle();
  return { main, branch, served };
}

describe("rebase keeps a stored record it never changed (legacy part type material)", () => {
  it("the legacy name is not a material here: saving it new is refused", async () => {
    const host = await startHost();
    expect(materialIn((await host.main.store.head()).elements, LEGACY_MATERIAL)).toBeNull();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const def = plate("Hinged");
    const sent = onMain.client.submit({ type: "save_part_types", types: [{ typeId: "t-legacy-new", definition: { ...def, geometry: def.geometry.map((g) => ({ ...g, material: LEGACY_MATERIAL })) } }] });
    expect(sent).toMatchObject({ ok: false, error: { message: expect.stringContaining(`"${LEGACY_MATERIAL}" is not a material in this model`) } });
  });

  it("rebases over an unrelated Main change and reports the stored part type as a warning", async () => {
    const { host, branchModelId } = await branchWithLegacyType({ typeId: "t-access-panel" });
    const { main, branch, served } = await attachBoth(host, branchModelId);
    const stored = (await served.store.head()).elements["t-access-panel"];
    expect(stored?.kind === "part_type" && stored.definition.geometry[0]?.material).toBe(LEGACY_MATERIAL);

    // Main changes only an unrelated record: the branch approvals setting.
    main.client.submit({ type: "set_branch_approvals", approvals: "none", expected: "each_step" });
    await settle();
    expect(main.outcomes.at(-1)).toMatchObject({ status: "committed" });
    const mainHead = await host.main.store.head();

    const reply = expectAnswer(await branch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({ status: "rebased", mainHead: mainHead.revision, baseRevision: mainHead.revision, conflicts: [] });
    expect(reply.warnings).toEqual([{ elementIds: ["t-access-panel"], words: expect.stringContaining(`"${LEGACY_MATERIAL}" is not a material in this model`) }]);
    expect(reply.message).toMatch(/Kept 1 record as this branch stores it, with a problem it already had: Access Panel Hinged: its body material "Aluminum"/);

    // The branch now carries Main's change and still has its record exactly as stored.
    const head = await served.store.head();
    expect(head.settings.branchApprovals).toBe("none");
    const kept = head.elements["t-access-panel"];
    expect(kept?.kind === "part_type" && kept.definition.geometry[0]?.material).toBe(LEGACY_MATERIAL);
    expect(kept?.kind === "part_type" && kept.definition.typeName).toBe("Hinged");
    // Main is untouched by the branch's record.
    expect((await host.main.store.head()).elements["t-access-panel"]).toBeUndefined();
  });

  it("still refuses when Main's change breaks a record the branch saved correctly", async () => {
    const first = await startHost();
    const onMain = attach(first.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    // A project material record (the command's typed entries predate project materials).
    const projectMaterial = { type: "save_catalog_entry", entry: { type: "material", id: "project.panel_finish", name: "Panel finish", category: "finish", color: "#d0d0d0" } };
    onMain.client.submit(projectMaterial as unknown as Command);
    await settle();
    expect(onMain.outcomes.at(-1)).toMatchObject({ status: "committed" });
    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Finish panels" }), "branch_saved");
    const served = await first.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();
    const def = plate("Finished");
    onBranch.client.submit({ type: "save_part_types", types: [{ typeId: "t-finished-panel", definition: { ...def, geometry: def.geometry.map((g) => ({ ...g, material: "project.panel_finish" })) } }] });
    await settle();
    expect(onBranch.outcomes.at(-1)).toMatchObject({ status: "committed" });

    // Main deletes the project material the branch's new part type names.
    onMain.client.submit({ type: "delete_catalog_entry", entryType: "material", name: "project.panel_finish" });
    await settle();
    expect(onMain.outcomes.at(-1)).toMatchObject({ status: "committed" });

    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply.status).toBe("conflict");
    expect(reply.warnings).toBeUndefined();
    expect(reply.conflicts).toEqual([{ elementId: "t-finished-panel", words: expect.stringContaining(`"project.panel_finish" is not a material in this model`) }]);
  });

  it("still refuses when the rebase changes the record: a conflict resolved to the branch's stale body", async () => {
    const { host, branchModelId } = await branchWithLegacyType({ typeId: "t-shared-panel", onMainFirst: true });
    const { main, branch } = await attachBoth(host, branchModelId);

    // Main edits the same part type, so the record is not the branch's alone.
    main.client.submit({ type: "save_part_types", types: [{ typeId: "t-shared-panel", definition: plate("Main edit") }] });
    await settle();
    expect(main.outcomes.at(-1)).toMatchObject({ status: "committed" });

    const conflict = expectAnswer(await branch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(conflict.status).toBe("conflict");

    const resolved = expectAnswer(
      await branch.client.request({ type: "branch_rebase", resolutions: [{ elementId: "t-shared-panel", choose: "theirs" }] }),
      "branch_rebase_result",
    );
    expect(resolved.status).toBe("conflict");
    expect(resolved.warnings).toBeUndefined();
    expect(resolved.conflicts).toEqual([{ elementId: "t-shared-panel", words: expect.stringContaining(`"${LEGACY_MATERIAL}" is not a material in this model`) }]);
  });
});
