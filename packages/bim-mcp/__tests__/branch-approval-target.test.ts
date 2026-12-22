/**
 * @jest-environment node
 *
 * Approvals on a branch name the branch (collaborators each on their own
 * branch of one model). After branches.checkout switches the session onto a
 * branch (branches.create never does), a preview with no branch argument ran on that branch: its
 * apply_with and the approval it asks name `<model>~<branch>`, so a host
 * that pins approvals to the previewed revision compares against that
 * branch's head. A revision on another branch, or on Main, while the
 * approval waits leaves it approvable, and it lands on its own branch.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer, type ApprovalGate, type ApprovalProposal } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

import { MERGE_INTO_CONFLICTS_SHOWN, mergeConflictFields, mergeIntoFields } from "../src/scripts/tools";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const text = ((result as { content?: { text?: string }[] }).content ?? [])[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const script = (body: string, reads = "{}") =>
  ['import { defineScript, branches } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", `    ${body}`, "  },", "});", ""].join("\n");
const level = (id: string, name: string, mm: number) => script(`ctx.edit({ type: "create_level", levelId: ${JSON.stringify(id)}, name: ${JSON.stringify(name)}, elevationMm: ${mm} });`, "{ levels: true }");

it("reports a shortened dependent list even for a single conflict", () => {
  const dependentIds = Array.from({ length: 51 }, (_, i) => `wall-${i}`);
  const result = {
    status: "conflict", source: {}, target: {}, creates: [], edits: [], deletes: [], autoMergedIds: [],
    conflicts: [{ elementId: "mezzanine", kind: "deleted_on_branch", dependentIds }],
  } as unknown as Parameters<typeof mergeIntoFields>[0];
  expect(mergeIntoFields(result).merge_into).toMatchObject({
    ids_truncated: true, conflicts: [{ dependentIds: dependentIds.slice(0, 50), dependentIdCount: 51 }],
  });
  expect(dependentIds).toHaveLength(51);
});

it("counts conflicts beyond the preview without treating each row as a separate decision", () => {
  const conflicts = Array.from({ length: 604 }, (_, i) => ({
    elementId: `part-${i % 400}`, kind: i < 600 ? "both_modified" : "connection", words: "Changed on both sides",
  }));
  const result = {
    status: "conflict", source: {}, target: {}, creates: [], edits: [], deletes: [], autoMergedIds: [], conflicts,
  } as unknown as Parameters<typeof mergeIntoFields>[0];
  const answer = mergeIntoFields(result).merge_into;
  expect(answer.conflicts).toHaveLength(MERGE_INTO_CONFLICTS_SHOWN);
  expect(answer).toMatchObject({
    ids_truncated: true, conflicts_count: 604, conflict_element_id_count: 400,
    conflicts_by_kind: { both_modified: 600, connection: 4 },
  });
  expect(answer.ids_hint).not.toContain("branches.list");
  expect(JSON.stringify(answer)).not.toContain("part-399");
  const exact = mergeConflictFields(result.conflicts.slice(0, MERGE_INTO_CONFLICTS_SHOWN));
  expect(Object.keys(exact)).toEqual(["conflicts"]);
});

it("answers a conflict on a long list with what changed on each side, never three copies of it", () => {
  // Before: merge_into.conflicts[].fields carried base, ours and theirs in full (three 900-id lists, about 40 KB).
  const members = Array.from({ length: 900 }, (_, i) => `duct-${String(i).padStart(4, "0")}`);
  const conflict = {
    elementId: "view-ducts", elementKind: "view", elementName: "Level 1 ductwork", kind: "both_modified", words: "Both changed it.",
    fields: [
      { path: "elementIds", base: members, ours: [...members, "duct-target"], theirs: members.slice(1) },
      { path: "name", base: "Ductwork", ours: "Level 1 ductwork", theirs: "L1 ducts" },
    ],
  };
  const result = {
    status: "conflict", source: {}, target: {}, creates: [], edits: [], deletes: [], autoMergedIds: [], conflicts: [conflict],
  } as unknown as Parameters<typeof mergeIntoFields>[0];
  const answer = mergeIntoFields(result).merge_into;
  expect(answer.conflicts).toEqual([{
    elementId: "view-ducts", elementKind: "view", elementName: "Level 1 ductwork", kind: "both_modified", words: "Both changed it.",
    fields: [
      { path: "elementIds", compact: { type: "list", baseSize: 900,
        ours: { size: 901, added: 1, removed: 0, changed: 0, addedIds: ["duct-target"] },
        theirs: { size: 899, added: 0, removed: 1, changed: 0, removedIds: ["duct-0000"] } } },
      // Control: a short value is still answered whole, so a resolution can be chosen from it.
      { path: "name", base: "Ductwork", ours: "Level 1 ductwork", theirs: "L1 ducts" },
    ],
  }]);
  expect(JSON.stringify(conflict).length).toBeGreaterThan(30_000);
  expect(JSON.stringify(answer).length).toBeLessThan(1_500);
  // A rebase answers its conflicts the same way, and counts the ones it leaves out.
  const many = Array.from({ length: MERGE_INTO_CONFLICTS_SHOWN + 3 }, (_, i) => ({ ...conflict, elementId: `view-${i}` }));
  const rebase = mergeConflictFields(many as never);
  expect(rebase.conflicts).toHaveLength(MERGE_INTO_CONFLICTS_SHOWN);
  expect(rebase.conflicts_count).toBe(MERGE_INTO_CONFLICTS_SHOWN + 3);
  expect(rebase.conflicts[0]!.fields![0]).toMatchObject({ path: "elementIds", compact: { baseSize: 900 } });
  expect(mergeConflictFields([conflict] as never)).not.toHaveProperty("conflicts_count");
});

describe("an approval on a branch names that branch and survives work elsewhere", () => {
  let models: LocalModelServer;
  let client: Client;
  const asked: ApprovalProposal[] = [];
  const model_id = "branch-approval-demo";
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    // The hosted app's gate: bound to the exact previewed revision of the named model.
    const gate: ApprovalGate = {
      mode: "elicitation",
      pinBaseRevision: true,
      rebaseUnchangedOutput: true,
      async decide(_extra, proposal) {
        asked.push(proposal);
        return { approved: true, by: "person" };
      },
    };
    const server = createBimToolServer({ host: { ...local, approvals: gate }, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-approval-target", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  const preview = async (source: string, extra: Body = {}) => {
    const body = await call("bim_run_script", { model_id, ...extra, script: { source } });
    expect(body).toMatchObject({ status: "previewed" });
    return (body.apply_with as { args: Body }).args;
  };

  it("a repeated checkout switches the live session even if no model revision changed", async () => {
    const opened = await call("bim_apply_output", await preview(script('branches.create(ctx, { name: "Return here" });')));
    const onCopy = `${model_id}~${(opened.branch as { id: string }).id}`;
    const toCopy = await preview(script('branches.checkout(ctx, { target: "Return here" });'));
    expect(await call("bim_apply_output", toCopy)).toMatchObject({ branch_result: "checked_out" });
    const toMain = await preview(script('branches.checkout(ctx, { target: "main" });'));
    expect(await call("bim_apply_output", toMain)).toMatchObject({ branch_result: "checked_out" });
    expect(await call("bim_apply_output", toCopy)).toMatchObject({ branch_result: "checked_out" });
    expect(await preview(level("lvl-check", "Check", 3000))).toMatchObject({ model_id: onCopy });
    expect(await call("bim_apply_output", toMain)).toMatchObject({ branch_result: "checked_out" });
    expect(await preview(level("lvl-check", "Check", 3000))).toMatchObject({ model_id });
  }, 120_000);

  it("pins the session's branch into apply_with and the approval, then lands there after edits on another branch and on Main", async () => {
    // A bare Main preview must not follow a later switch on this same thread.
    const pendingMain = await preview(level("lvl-before", "Before switch", 3500));
    const a = await call("bim_apply_output", await preview(script('branches.create(ctx, { name: "Architect A" });')));
    expect(a).toMatchObject({ status: "saved", branch_result: "started", thread: "not_switched" });
    expect(a).not.toHaveProperty("routing_note");
    const aId = (a.branch as { id: string }).id;
    const switched = await call("bim_apply_output", await preview(script('branches.checkout(ctx, { target: "Architect A" });')));
    expect(switched).toMatchObject({ status: "saved", branch_result: "checked_out", thread: "switched", routing_note: expect.stringContaining("later reads and previews without branch (from any agent sharing this connection)") });
    const onA = `${model_id}~${aId}`;
    expect(await call("bim_apply_output", pendingMain)).toMatchObject({ status: "saved" });
    expect((await models.head(onA))!.elements["lvl-before"]).toBeUndefined();
    expect((await models.head(model_id))!.elements["lvl-before"]).toBeDefined();
    expect(asked.at(-1)?.modelId).toBe(model_id);

    // No branch argument: the session is on A after branches.checkout.
    const pending = await preview(level("lvl-a", "A level", 4000));
    expect(pending).toMatchObject({ model_id: onA });
    expect(pending).not.toHaveProperty("branch");
    const aRevision = (await models.head(onA))!.revision;
    expect(pending.base_revision).toBe(aRevision);

    // Someone else's branch moves, and so does Main, while A's approval waits.
    const b = await call("bim_apply_output", await preview(script('branches.create(ctx, { name: "Engineer B", from: "main" });'), { branch: "main" }));
    expect(b).toMatchObject({ status: "saved", branch_result: "started" });
    const onB = `${model_id}~${(b.branch as { id: string }).id}`;
    expect(await call("bim_apply_output", await preview(level("lvl-b", "B level", 5000), { branch: "Engineer B" }))).toMatchObject({ status: "saved" });
    expect(await call("bim_apply_output", await preview(level("lvl-main", "Main level", 6000), { branch: "main" }))).toMatchObject({ status: "saved" });
    expect((await models.head(onB))!.elements["lvl-b"]).toBeDefined();
    expect((await models.head(model_id))!.elements["lvl-main"]).toBeDefined();
    expect((await models.head(onA))!.revision).toBe(aRevision);

    const saved = await call("bim_apply_output", pending);
    expect(saved).toMatchObject({ status: "saved" });
    const approval = asked.find((p) => p.summary.includes("A level") || p.summary.includes("create_level") || p.outputEvidence?.outputHash === pending.output_hash);
    expect(approval).toMatchObject({ modelId: onA, outputEvidence: { baseRevision: aRevision } });
    expect(approval!.summary).toContain(onA);
    expect((await models.head(onA))!.elements["lvl-a"]).toBeDefined();
    expect((await models.head(onB))!.elements["lvl-a"]).toBeUndefined();
    expect((await models.head(model_id))!.elements["lvl-a"]).toBeUndefined();
  }, 240_000);

  it("names the branch a branch argument resolved to, by name", async () => {
    const pending = await preview(level("lvl-by-name", "By name", 7000), { branch: "Architect A" });
    expect(String(pending.model_id)).toMatch(new RegExp(`^${model_id}~`));
    expect(pending).not.toHaveProperty("branch");
    expect(await call("bim_apply_output", pending)).toMatchObject({ status: "saved" });
    expect(asked.at(-1)).toMatchObject({ modelId: pending.model_id });
  }, 120_000);

  it("caps the ids a large branch merge echoes and keeps the totals", async () => {
    const unified = await call("bim_apply_output", await preview(script('branches.create(ctx, { name: "Unified big", from: "main" });'), { branch: "main" }));
    expect(unified).toMatchObject({ status: "saved", branch_result: "started" });
    expect(await call("bim_apply_output", await preview(script('branches.create(ctx, { name: "Trade big", from: "Unified big" });')))).toMatchObject({ status: "saved" });
    const many = script('for (let i = 0; i < 60; i++) ctx.edit({ type: "create_level", levelId: `lvl-many-${i}`, name: `Many ${i}`, elevationMm: 10000 + i * 100 });', "{ levels: true }");
    expect(await call("bim_apply_output", await preview(many, { branch: "Trade big" }))).toMatchObject({ status: "saved" });
    const merge = await call("bim_run_script", { model_id, branch: "Trade big", script: { source: script('branches.mergeInto(ctx, { target: "Unified big" });') } });
    expect(merge).toMatchObject({ status: "previewed", merge_into: { status: "preview", creates_count: 60, ids_truncated: true } });
    expect((merge.merge_into as { creates: string[] }).creates).toHaveLength(50);
    expect((merge.apply_with as { args: { changes: unknown } }).args.changes).toEqual({ creates: 60, edits: 0, deletes: 0 });
    const saved = await call("bim_apply_output", (merge.apply_with as { args: Body }).args);
    expect(saved).toMatchObject({ status: "saved", merge_into: { status: "merged", creates_count: 60 } });
    expect(JSON.stringify(saved).length).toBeLessThan(8000);
  }, 240_000);

  it("keeps a waiting approval valid when an unrelated writer moves the same branch, and refuses an overlapping one with its ids", async () => {
    const onA = { branch: "Architect A" };
    const action = await preview(script('branches.create(ctx, { name: "Pending copy" });'), onA);
    const pending = await preview(level("lvl-r1", "Rebase one", 11000), onA);
    const previewed = Number(pending.base_revision);
    // Another writer lands a disjoint change on the same branch while the card waits.
    expect(await call("bim_apply_output", await preview(level("lvl-r2", "Rebase two", 12000), onA))).toMatchObject({ status: "saved" });
    const before = asked.length;
    expect(await call("bim_apply_output", action)).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(asked).toHaveLength(before);
    const saved = await call("bim_apply_output", pending);
    expect(saved).toMatchObject({ status: "saved", rebased_from_revision: previewed });
    expect(asked.at(-1)).toMatchObject({ outputEvidence: { baseRevision: previewed }, rebasedOnto: previewed + 1, touchedIds: ["lvl-r1"] });

    const rename = (name: string) => script(`ctx.edit({ type: "update_level", levelId: "lvl-r1", name: ${JSON.stringify(name)} });`, "{ levels: true }");
    const overlapping = await preview(rename("Mine"), onA);
    expect(await call("bim_apply_output", await preview(rename("Theirs"), onA))).toMatchObject({ status: "saved" });
    const asks = asked.length;
    const stale = await call("bim_apply_output", overlapping);
    expect(stale).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(JSON.stringify(stale)).toContain("lvl-r1");
    expect(asked.length).toBe(asks);
  }, 240_000);
});
