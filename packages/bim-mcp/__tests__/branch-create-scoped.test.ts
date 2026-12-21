/**
 * @jest-environment node
 *
 * Several agents can share one MCP connection (a lead that applies, helpers
 * that only preview). The connection's current branch is shared by all of
 * them, so:
 *
 * - branches.create makes the branch and returns it; it never moves the
 *   connection. A caller opts in with `branch` (or an explicit checkout).
 * - bim_apply_output lands on the line its preview ran on, or is refused:
 *   never on a branch another caller checked out after the preview, and never
 *   on another branch the call names.
 * - Every saved apply says which line it landed on (`landed_on`).
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const text = ((result as { content?: { text?: string }[] }).content ?? [])[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const script = (body: string, reads = "{}") =>
  ['import { defineScript, branches } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", `    ${body}`, "  },", "});", ""].join("\n");
const level = (id: string, name: string, mm: number) => script(`ctx.edit({ type: "create_level", levelId: ${JSON.stringify(id)}, name: ${JSON.stringify(name)}, elevationMm: ${mm} });`, "{ levels: true }");

describe("callers sharing one MCP connection keep their own branch target", () => {
  let models: LocalModelServer;
  let client: Client;
  const model_id = "shared-connection-demo";
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  // Caller A (the lead) and caller B (a helper) are two agents on the same connection: same client, same session.
  const lead = call;
  const helper = call;

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host: local, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-create-scoped", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  const preview = async (who: typeof call, source: string, extra: Body = {}) => {
    const body = await who("bim_run_script", { model_id, ...extra, script: { source } });
    expect(body).toMatchObject({ status: "previewed" });
    return { body, args: (body.apply_with as { args: Body }).args };
  };
  /** The same apply with the whole script sent again instead of its kept id (what an outside agent often does). */
  const inline = (args: Body, source: string, change: Body = {}) => {
    const next: Body = { ...args, script: { source }, ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete next[k];
    return next;
  };
  const branchOf = async (name: string) => {
    const listed = await call("bim_run_script", { model_id, branch: "main", script: { source: script('ctx.report("branches", branches.list(ctx).map((b) => ({ id: b.id, name: b.name })));') } });
    const all = ((listed.report as { value: unknown }[])[0]?.value ?? []) as { id: string; name: string }[];
    const found = all.find((b) => b.name === name);
    expect(found).toBeDefined();
    return `${model_id}~${found!.id}`;
  };

  it("a helper's branches.create doesn't move the lead: the lead's next preview and its apply stay on Main", async () => {
    const leadSource = level("lvl-lead", "Lead level", 3500);
    const pending = await preview(lead, leadSource);
    expect(pending.body).toMatchObject({ branch: null });

    const created = await helper("bim_apply_output", (await preview(helper, script('branches.create(ctx, { name: "Helper scratch" });'))).args);
    expect(created).toMatchObject({ status: "saved", branch_result: "started", thread: "not_switched" });
    expect(created).not.toHaveProperty("routing_note");
    expect(String(created.message)).toContain("active branch has not changed");
    const helperLine = `${model_id}~${(created.branch as { id: string }).id}`;

    // The lead's next preview, with no branch argument, still reads Main.
    const next = await preview(lead, level("lvl-lead-2", "Lead level two", 4500));
    expect(next.body).toMatchObject({ branch: null });
    expect(next.args).toMatchObject({ model_id, branch: "main" });

    // Its first apply lands on Main and says so.
    const saved = await lead("bim_apply_output", pending.args);
    expect(saved).toMatchObject({ status: "saved", landed_on: { model_id, branch: "main" } });
    expect((await models.head(model_id))!.elements["lvl-lead"]).toBeDefined();
    expect((await models.head(helperLine))!.elements["lvl-lead"]).toBeUndefined();

    // A hand-built apply with no branch and the whole script also lands on Main.
    const handBuilt = await lead("bim_apply_output", inline(next.args, level("lvl-lead-2", "Lead level two", 4500), { branch: undefined }));
    expect(handBuilt).toMatchObject({ status: "saved", landed_on: { model_id, branch: "main" } });
    expect((await models.head(model_id))!.elements["lvl-lead-2"]).toBeDefined();
    expect((await models.head(helperLine))!.elements["lvl-lead-2"]).toBeUndefined();

    // The helper opts in explicitly with branch.
    const onHelper = await preview(helper, level("lvl-helper", "Helper level", 5500), { branch: "Helper scratch" });
    expect(onHelper.args).toMatchObject({ model_id: helperLine });
    expect(await helper("bim_apply_output", onHelper.args)).toMatchObject({ status: "saved", landed_on: { model_id: helperLine, branch: { name: "Helper scratch" } } });
    expect((await models.head(helperLine))!.elements["lvl-helper"]).toBeDefined();
    expect((await models.head(model_id))!.elements["lvl-helper"]).toBeUndefined();
  }, 240_000);

  it("a checkout by one caller can't redirect another caller's earlier preview: the apply is refused or lands where it was previewed", async () => {
    const source = level("lvl-before-checkout", "Before checkout", 6500);
    const pending = await preview(lead, source);
    expect(pending.args).toMatchObject({ model_id, branch: "main" });
    const helperLine = await branchOf("Helper scratch");

    const checkedOut = await helper("bim_apply_output", (await preview(helper, script('branches.checkout(ctx, { target: "Helper scratch" });'))).args);
    expect(checkedOut).toMatchObject({ status: "saved", branch_result: "checked_out", thread: "switched" });
    expect(String(checkedOut.routing_note)).toContain("Helper scratch");

    const helperRevision = (await models.head(helperLine))!.revision;
    const mainRevision = (await models.head(model_id))!.revision;
    // The lead drops branch (and sends the script again): it would follow the helper's checkout. Refused.
    for (const args of [inline(pending.args, source, { branch: undefined }), { ...pending.args, branch: undefined }]) {
      delete args.branch;
      const refused = await lead("bim_apply_output", args);
      expect(refused).toMatchObject({ status: "refused", nothing_changed: true });
      expect(String(refused.message)).toMatch(/Main|branch/);
    }
    expect((await models.head(helperLine))!.revision).toBe(helperRevision);
    expect((await models.head(helperLine))!.elements["lvl-before-checkout"]).toBeUndefined();
    expect((await models.head(model_id))!.revision).toBe(mainRevision);

    // apply_with unchanged still lands on Main, where it was previewed.
    expect(await lead("bim_apply_output", pending.args)).toMatchObject({ status: "saved", landed_on: { model_id, branch: "main" } });
    expect((await models.head(model_id))!.elements["lvl-before-checkout"]).toBeDefined();
    expect((await models.head(helperLine))!.elements["lvl-before-checkout"]).toBeUndefined();

    // An explicit route can differ from the connection's current checkout.
    const onMain = await preview(lead, script('branches.create(ctx, { name: "Scratch from Main", from: "main" });'), { branch: "main" });
    const created = await lead("bim_apply_output", onMain.args);
    expect(created).toMatchObject({ status: "saved", branch_result: "started", thread: "not_switched" });
    expect(String(created.message)).toContain("active branch has not changed");
    expect((await preview(helper, source)).args).toMatchObject({ model_id: helperLine });

    expect(await helper("bim_apply_output", (await preview(helper, script('branches.checkout(ctx, { target: "main" });'))).args)).toMatchObject({ status: "saved", branch_result: "checked_out" });
  }, 240_000);

  it("a preview made on branch X can't be applied to branch Y", async () => {
    for (const name of ["Option X", "Option Y"]) {
      expect(await call("bim_apply_output", (await preview(call, script(`branches.create(ctx, { name: ${JSON.stringify(name)}, from: "main" });`), { branch: "main" })).args))
        .toMatchObject({ status: "saved", branch_result: "started", thread: "not_switched" });
    }
    const onX = await branchOf("Option X");
    const onY = await branchOf("Option Y");
    expect((await models.head(onX))!.revision).toBe((await models.head(onY))!.revision);

    const source = level("lvl-x", "X level", 7500);
    const pending = await preview(call, source, { branch: "Option X" });
    expect(pending.args).toMatchObject({ model_id: onX });
    const yRevision = (await models.head(onY))!.revision;

    const attempts = [
      { ...pending.args, model_id, branch: "Option Y" },
      inline(pending.args, source, { model_id: onY }),
      inline(pending.args, source, { model_id, branch: "Option Y" }),
    ];
    for (const args of attempts) {
      const refused = await call("bim_apply_output", args);
      expect(refused).toMatchObject({ status: "refused", nothing_changed: true });
    }
    expect((await models.head(onY))!.revision).toBe(yRevision);
    expect((await models.head(onY))!.elements["lvl-x"]).toBeUndefined();

    // Once the same output has also been previewed on Y, its hash must still
    // distinguish the two reviews if the caller sends the full script again.
    const alternate = await preview(call, source, { branch: "Option Y" });
    const misrouted = await call("bim_apply_output", inline(pending.args, source, { model_id: onY }));
    expect(misrouted).toMatchObject({ nothing_changed: true });
    expect(alternate.args.output_hash).not.toBe(pending.args.output_hash);
    expect((await models.head(onY))!.revision).toBe(yRevision);

    expect(await call("bim_apply_output", pending.args)).toMatchObject({ status: "saved", landed_on: { model_id: onX, branch: { name: "Option X" } } });
    expect((await models.head(onX))!.elements["lvl-x"]).toBeDefined();
    expect((await models.head(onY))!.elements["lvl-x"]).toBeUndefined();
  }, 240_000);
});
