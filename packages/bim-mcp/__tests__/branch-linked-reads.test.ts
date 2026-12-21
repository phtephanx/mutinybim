/**
 * @jest-environment node
 *
 * A working copy reads the linked models registered on Main, for edits as
 * well as reports, through the core tools only (bim_run_script →
 * bim_apply_output). The host guards the read (`verify`); the preview names
 * the revisions it read (`linked_revisions`) and is bound to them; the apply
 * checks them again, and once more after the person approves.
 *
 * - a branch made from Main and a branch made from that branch read alike;
 * - `reads.linked` reads the registration as it stands, `reads.linkedRevisions` pins it;
 * - a changed registration is refused and the answer names the current revisions;
 * - Main reads its own links as before: no guard, no bound revisions, the same hash.
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { parseBranchModelId, type LinkedSurfaceSource } from "@permitzip/bim-kernel";
import { CORE_TOOL_BUDGET, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const REV_A = "a".repeat(64);
const REV_B = "b".repeat(64);
const REV_C = "c".repeat(64);

/** A synthetic architect's wall whose top a script turns into a level. */
const linkedSource = (revision: string, index: number): LinkedSurfaceSource => ({
  modelId: `link-${index}`, linkId: `link-${index}`, label: `Synthetic architecture ${index + 1}`, discipline: "architecture", revision,
  elements: [{ globalId: `wall-${index}`, name: "Partition", ifcClass: "IfcWall", kind: "wall", box: [0, index * 5000, 0, 4000, index * 5000 + 150, 3000 + index * 100] }],
});

describe("linked models on a working copy through the core MCP tools", () => {
  let models: LocalModelServer;
  let client: Client;
  /** Main's registration: every linked model's current revision. */
  let registration: string[] = [REV_A];
  /** Whether the host still admits the caller to Main and the copy. */
  let admitted = true;
  let onApproval: (() => void) | undefined;
  const reads: { modelId: string | undefined; pins: readonly string[] | undefined }[] = [];
  // An apply that runs past its answer window answers "pending". The same arguments again join it
  // and read how it ended, so a slow machine decides nothing here.
  const call = async (name: string, args: Body): Promise<Body> => {
    for (;;) {
      const body = bodyOf(await client.callTool({ name, arguments: args }));
      if (name !== "bim_apply_output" || body.status !== "pending") return body;
    }
  };
  const model_id = "linked-branch-demo";

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    const host = createLocalHost({
      server: models, repoRoot: REPO_ROOT, approve: "ask",
      // The shape of a multi-user host: Main reads its own links unguarded; a copy reads
      // Main's under a recheck of access and registration, pinned or as it stands.
      linkedSurfaces: async (_extra, _project, modelId, _points, pins) => {
        reads.push({ modelId, pins });
        const sources = registration.map(linkedSource);
        if (!modelId || !parseBranchModelId(modelId)) return pins ? { sources: [], note: "Pins are for a copy." } : { sources, note: null };
        if (parseBranchModelId(modelId)?.baseModelId !== model_id || !admitted) return { sources: [], note: "Linked models on this copy are unverified." };
        if (pins && (pins.length !== registration.length || new Set(pins).size !== pins.length || !pins.every((p) => registration.includes(p)))) {
          return { sources: [], note: "Linked models changed.", currentRevisions: [...registration] };
        }
        const snapshot = JSON.stringify(registration);
        return { sources, note: null, verify: async () => admitted && snapshot === JSON.stringify(registration) };
      },
    });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-linked-reads", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => {
      onApproval?.();
      return { action: "accept", content: { approve: true } };
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  beforeEach(() => {
    registration = [REV_A];
    admitted = true;
    onApproval = undefined;
    reads.length = 0;
  });

  const script = (body: string, readsOf: Body): { source: string; reads: Body } => ({
    reads: readsOf,
    source: [
      'import { branches, defineScript, documents } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      `  reads: ${JSON.stringify(readsOf)},`,
      "  parameters: {},",
      "  run(ctx) {",
      `    ${body}`,
      "  },",
      "});",
      "",
    ].join("\n"),
  });
  /** An edit only the linked wall can decide: a level at the top of the architect's wall. */
  const levelAtWallTop = (id: string, readsOf: Body = { levels: true, linked: true }) => script(
    `const wall = ctx.model.linkedElements({ kind: "wall" })[0];
    if (!wall) throw new Error("No linked wall was read.");
    ctx.edit({ type: "create_level", levelId: ${JSON.stringify(id)}, name: ${JSON.stringify(`Top of ${id}`)}, elevationMm: wall.box[5] });
    ctx.report("wall", { globalId: wall.globalId, topMm: wall.box[5], revisions: ctx.model.linkedModels().map((m) => m.revision) });
    ctx.label("Level at the linked wall top");`, readsOf);
  const wallReport = (readsOf: Body) => script('ctx.report("walls", ctx.model.linkedElements({ kind: "wall" }).map((w) => w.globalId));', readsOf);
  const preview = (s: { source: string; reads: Body }, branch?: string) =>
    call("bim_run_script", { model_id, ...(branch ? { branch } : {}), script: s });
  const applyOf = (p: Body) => call("bim_apply_output", (p.apply_with as { args: Body }).args);
  const branchAction = async (body: string): Promise<Body> => {
    const p = await preview(script(body, {}));
    expect(p).toMatchObject({ status: "previewed" });
    const saved = await applyOf(p);
    expect(saved).toMatchObject({ status: "saved" });
    return saved;
  };
  const levelIds = async (modelId: string) => Object.values((await models.head(modelId))!.elements).filter((e) => e.kind === "level").map((e) => e.id).sort();

  let direct = "";
  let stacked = "";

  it("keeps the core tool budget and makes a branch and a branch of that branch", async () => {
    expect((await client.listTools()).tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    direct = ((await branchAction('branches.create(ctx, { name: "Mechanical" });')).branch as { id: string }).id;
    stacked = ((await branchAction('branches.create(ctx, { name: "Mechanical rooms", from: "Mechanical" });')).branch as { id: string }).id;
    expect(direct).not.toBe(stacked);
  }, 120_000);

  it("Main reads its own linked models as before: no guard, no bound revisions, and pins stay refused", async () => {
    expect(await preview(levelAtWallTop("main-reported"))).toMatchObject({
      status: "previewed", report: [{ label: "wall", value: { globalId: "wall-0", topMm: 3000, revisions: [REV_A] } }],
    });
    const p = await preview(script(
      'ctx.edit({ type: "create_level", levelId: "main-top", name: "Top of main", elevationMm: ctx.model.linkedElements({ kind: "wall" })[0].box[5] });',
      { levels: true, linked: true }));
    expect(p).toMatchObject({ status: "previewed" });
    expect(p.linked_revisions).toBeUndefined();
    const args = (p.apply_with as { args: Body }).args;
    expect(args.linked_revisions).toBeUndefined();
    // Main's preview hash is the script output's own, as it was: a new registration
    // that leaves the output alone still lands there.
    registration = [REV_B];
    expect(await call("bim_apply_output", args)).toMatchObject({ status: "saved" });
    expect(await levelIds(model_id)).toContain("main-top");
    expect(reads.every((r) => r.modelId === model_id && r.pins === undefined)).toBe(true);
    const pinned = await preview(levelAtWallTop("main-pinned", { levels: true, linked: true, linkedRevisions: [REV_B] }));
    expect(pinned.message).toMatch(/only on a working copy/);
    expect(await levelIds(model_id)).not.toContain("main-pinned");
  }, 120_000);

  it("an edit on a branch reads the linked wall as registered, names its revisions and saves on the branch only", async () => {
    const mainBefore = await levelIds(model_id);
    const p = await preview(levelAtWallTop("direct-top"), direct);
    expect(p).toMatchObject({
      status: "previewed", linked_revisions: [REV_A],
      report: [{ label: "wall", value: { globalId: "wall-0", topMm: 3000, revisions: [REV_A] } }],
    });
    expect(reads.at(-1)).toEqual({ modelId: `${model_id}~${direct}`, pins: undefined });
    expect((p.apply_with as { args: Body }).args).toMatchObject({ linked_revisions: [REV_A] });
    expect(await applyOf(p)).toMatchObject({ status: "saved" });
    expect(await levelIds(`${model_id}~${direct}`)).toContain("direct-top");
    expect(await levelIds(model_id)).toEqual(mainBefore);
  }, 120_000);

  it("an edit on a branch pinned with reads.linkedRevisions saves, and the pins reach the host", async () => {
    const p = await preview(levelAtWallTop("direct-pinned", { levels: true, linked: true, linkedRevisions: [REV_A] }), direct);
    expect(p).toMatchObject({ status: "previewed", linked_revisions: [REV_A] });
    expect(reads.at(-1)).toEqual({ modelId: `${model_id}~${direct}`, pins: [REV_A] });
    expect(await applyOf(p)).toMatchObject({ status: "saved" });
    expect(await levelIds(`${model_id}~${direct}`)).toContain("direct-pinned");
  }, 120_000);

  it("a branch of a branch reports and edits against the same linked models", async () => {
    for (const readsOf of [{ linked: true }, { linked: true, linkedRevisions: [REV_A] }]) {
      expect(await preview(wallReport(readsOf), stacked)).toMatchObject({ status: "reported", report: [{ label: "walls", value: ["wall-0"] }], linked_revisions: [REV_A] });
    }
    const inherited = await preview(levelAtWallTop("stacked-top"), stacked);
    expect(inherited).toMatchObject({ status: "previewed", linked_revisions: [REV_A] });
    expect(await applyOf(inherited)).toMatchObject({ status: "saved" });
    const pinned = await preview(levelAtWallTop("stacked-pinned", { levels: true, linked: true, linkedRevisions: [REV_A] }), stacked);
    expect(await applyOf(pinned)).toMatchObject({ status: "saved" });
    expect(await levelIds(`${model_id}~${stacked}`)).toEqual(expect.arrayContaining(["stacked-top", "stacked-pinned"]));
    // The parent branch and Main hold none of the stacked branch's levels.
    expect(await levelIds(`${model_id}~${direct}`)).not.toContain("stacked-top");
    expect(await levelIds(model_id)).not.toContain("stacked-top");
  }, 120_000);

  it("refuses a stale pin and names the current revisions, on a branch and on a branch of a branch", async () => {
    registration = [REV_B, REV_C];
    for (const branch of [direct, stacked]) {
      const stale = await preview(levelAtWallTop("never", { levels: true, linked: true, linkedRevisions: [REV_A] }), branch);
      expect(stale).toMatchObject({ status: "refused", code: "stale_linked_revisions", nothing_changed: true });
      expect(stale.message).toContain(`${REV_B}, ${REV_C}`);
      expect(stale.message).toMatch(/Preview again/);
      // Part of the registration is not the registration.
      const partial = await preview(wallReport({ linked: true, linkedRevisions: [REV_B] }), branch);
      expect(partial).toMatchObject({ status: "refused", code: "stale_linked_revisions" });
      expect(await levelIds(`${model_id}~${branch}`)).not.toContain("never");
    }
  }, 120_000);

  it("refuses to apply once the registration changed after the preview, pinned or not, and names the current revision", async () => {
    const inherited = await preview(levelAtWallTop("after-change"), direct);
    const pinned = await preview(levelAtWallTop("after-change-pinned", { levels: true, linked: true, linkedRevisions: [REV_A] }), stacked);
    expect(inherited).toMatchObject({ status: "previewed", linked_revisions: [REV_A] });
    expect(pinned).toMatchObject({ status: "previewed", linked_revisions: [REV_A] });
    registration = [REV_B];
    const refusedInherited = await applyOf(inherited);
    expect(refusedInherited).toMatchObject({ status: "stale_preview", code: "stale_linked_revisions", current_linked_revisions: [REV_B], nothing_changed: true });
    expect(refusedInherited.message).toContain(REV_A);
    expect(refusedInherited.message).toContain(REV_B);
    const refusedPinned = await applyOf(pinned);
    expect(refusedPinned).toMatchObject({ status: "refused", code: "stale_linked_revisions", nothing_changed: true });
    expect(refusedPinned.message).toContain(REV_B);
    // Leaving the named revisions out of the call does not unbind the preview from them.
    const { linked_revisions: _dropped, ...withoutRevisions } = (inherited.apply_with as { args: Body }).args;
    expect(await call("bim_apply_output", withoutRevisions)).toMatchObject({ status: "stale_preview", nothing_changed: true });
    // Naming the new revisions on the old preview does not rebind it either.
    expect(await call("bim_apply_output", { ...withoutRevisions, linked_revisions: [REV_B] })).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(await levelIds(`${model_id}~${direct}`)).not.toContain("after-change");
    expect(await levelIds(`${model_id}~${stacked}`)).not.toContain("after-change-pinned");
    // The same script previewed again reads the new revision and lands.
    const again = await preview(levelAtWallTop("after-change"), direct);
    expect(again).toMatchObject({ status: "previewed", linked_revisions: [REV_B] });
    expect(await applyOf(again)).toMatchObject({ status: "saved" });
  }, 120_000);

  it("saves nothing when the registration or the caller's access changes while the person decides", async () => {
    const waiting = await preview(levelAtWallTop("during-approval"), direct);
    onApproval = () => { registration = [REV_C]; };
    const changed = await applyOf(waiting);
    expect(changed).toMatchObject({ status: "stale_preview", code: "stale_linked_revisions", nothing_changed: true });
    expect(changed.message).toMatch(/waited for approval/);
    registration = [REV_A];
    const revoked = await preview(levelAtWallTop("during-approval"), direct);
    onApproval = () => { admitted = false; };
    expect(await applyOf(revoked)).toMatchObject({ status: "stale_preview", code: "stale_linked_revisions", nothing_changed: true });
    expect(await levelIds(`${model_id}~${direct}`)).not.toContain("during-approval");
  }, 120_000);

  it("a copy the host does not admit reads no linked geometry, and a pin there is refused", async () => {
    admitted = false;
    const unpinned = await preview(wallReport({ linked: true }), direct);
    expect(unpinned).toMatchObject({ status: "reported", report: [{ label: "walls", value: [] }] });
    expect(unpinned.linked_note).toMatch(/unverified/);
    expect(unpinned.linked_revisions).toBeUndefined();
    const pinned = await preview(wallReport({ linked: true, linkedRevisions: [REV_A] }), direct);
    expect(pinned).toMatchObject({ status: "refused", code: "linked_revisions_unverified" });
    expect(pinned.message).toMatch(/Unable to verify/);
    expect(pinned.message).not.toContain(REV_A);
    // An admitted caller whose pins outlived every link is told so.
    admitted = true;
    registration = [];
    const unlinked = await preview(wallReport({ linked: true, linkedRevisions: [REV_A] }), direct);
    expect(unlinked).toMatchObject({ status: "refused", code: "stale_linked_revisions" });
    expect(unlinked.message).toMatch(/registers no linked model now/);
  }, 120_000);

  it("allows a saved sheet set under the same verified IFC pins as a single sheet", async () => {
    const sheets = await preview(script(
      'ctx.edit({ type: "create_sheet", sheetId: "review-1", number: "R-1", name: "First" }); ctx.edit({ type: "create_sheet", sheetId: "review-2", number: "R-2", name: "Second" });',
      { all: true }), direct);
    expect(sheets.status).toBe("previewed");
    expect((await applyOf(sheets)).status).toBe("saved");
    const print = script('documents.exportModel(ctx, { format: "pdf", scope: { sheets: ["R-2", "R-1"] } });',
      { all: true, linked: true, linkedRevisions: [REV_A] });
    const proof = await preview(print, direct);
    expect(proof).toMatchObject({ exported_files: [{ mime: "application/pdf", scope: { kind: "sheets", sheetIds: ["review-2", "review-1"] } }] });
    registration = [REV_B];
    expect(await preview(print, direct)).toMatchObject({ status: "refused", code: "stale_linked_revisions" });
  }, 120_000);

  it("a pinned read still keeps other exports apart from the report and the edit", async () => {
    const readsOf = { all: true, linked: true, linkedRevisions: [REV_A] };
    const glb = await preview(script('documents.exportModel(ctx, { format: "glb", scope: "model" });', readsOf), direct);
    expect(glb.message).toMatch(/Run other exports/);
    const editAndExport = await preview(script(
      'ctx.edit({ type: "create_level", levelId: "with-export", name: "With export", elevationMm: 9000 }); documents.exportModel(ctx, { format: "glb", scope: "model" });', readsOf), direct);
    expect(editAndExport.message).toMatch(/Run other exports/);
    expect(await levelIds(`${model_id}~${direct}`)).not.toContain("with-export");
  }, 120_000);
});
