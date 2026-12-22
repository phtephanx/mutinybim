/**
 * @jest-environment node
 *
 * The kit's `next` convention through the core tools: a refusal or finding
 * that one call or one argument fixes says that call in `next`, the same way
 * every time. Driven as an outside agent drives it: an MCP client on the open
 * tool server, the local host, an in-memory model server and the real local
 * script runner.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { NEXT_STEP } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const HASH = `sha256:${"0".repeat(64)}`;

type Body = Record<string, unknown>;

const script = (body: string, kind = '  kind: "layout",') =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", kind, "  reads: { levels: true },", "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

function bodyOf(result: unknown): Body {
  const text = ((result as { content?: { text?: string }[] }).content ?? [])[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

describe("next-steps-tools: refusals name the call that fixes them", () => {
  let models: LocalModelServer;
  let call: (name: string, args: Body) => Promise<Body>;
  let close: () => Promise<void>;
  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "next-steps", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    call = async (name, args) => bodyOf(await client.callTool({ name, arguments: args }));
    close = async () => { try { await client.close(); } finally { host.dispose(); } };
  });
  afterAll(async () => {
    await close();
    await models.close();
  });

  it("bim_check_output: a finding carries next, and the answer leads with the first one", async () => {
    const checked = await call("bim_check_output", { script: { source: script("", ""), reads: { levels: true } } });
    expect(checked.status).toBe("has_issues");
    expect(checked.findings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "shape", next: NEXT_STEP.kind })]));
    expect(checked.next).toBe(NEXT_STEP.kind);
  });

  it("bim_check_output: a kit warning carries its own next", async () => {
    const checked = await call("bim_check_output", { script: { source: script("    building.wallz(ctx, {});").replace("{ defineScript }", "{ defineScript, building }"), reads: { levels: true } } });
    expect(checked.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "kit", next: 'bim_script_reference({ search: "building" })' })]));
  });

  it("bim_check_output: reads that differ from the declared reads name the declared reads", async () => {
    const checked = await call("bim_check_output", { script: { source: script(""), reads: { all: true } } });
    expect(checked.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "reads", next: 'reads: {"levels":true}' })]));
  });

  it("bim_run_script: an id the model already has names a fresh id", async () => {
    const stopped = await call("bim_run_script", { model_id: "demo", script: { source: script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 });'), reads: { levels: true } } });
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "already_exists", next: 'ctx.id("<prefix>") as the id of a new element', nothing_changed: true });
  });

  it("a user-edited error message cannot turn a duplicate name into a fresh-ID suggestion", async () => {
    const source = script(`    const level = ctx.model.levels()[0]!;
    try { ctx.edit({ type: "create_level", levelId: "unused", name: level.name, elevationMm: 5000 }); }
    catch (err) { (err as Error).message = "unused already exists; choose a new id"; throw err; }`);
    const stopped = await call("bim_run_script", { model_id: "demo", script: { source, reads: { levels: true } } });
    expect(stopped).toMatchObject({ status: "stopped", kernel_code: "already_exists", nothing_changed: true });
    expect(String(stopped.next)).not.toContain("ctx.id(");
  });

  it("looks up the missing dependency, never the live drawing item", async () => {
    const source = script(`    ctx.edit({ type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "level-1", scale: 48 } });
    ctx.edit({ type: "add_drawing_item", itemId: "tag", ownerId: "plan", shape: "tag", points: [{ x: 600, y: 700 }], tag: { elementId: "level-1", template: "mark", leader: true } });
    ctx.edit({ type: "update_drawing_item", itemId: "tag", tag: { elementId: "gone", template: "mark", leader: true } });`).replace("levels: true", "all: true");
    const before = await models.head("demo");
    const stopped = await call("bim_run_script", { model_id: "demo", script: { source, reads: { all: true } } });
    expect(stopped).toMatchObject({
      status: "stopped", kernel_code: "element_not_found", element_ids: ["tag", "gone"],
      next: 'ctx.model.find("gone")', nothing_changed: true,
    });
    expect(await models.head("demo")).toEqual(before);
  });

  it("bim_run_script: a script error in a kept script names the lines around it", async () => {
    const stopped = await call("bim_run_script", { model_id: "demo", script: { source: script("    const missing: { at?: { x: number } } = {};\n    void missing.at!.x;"), reads: { levels: true } } });
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error", script_id: expect.any(String) });
    expect(stopped.next).toBe(`bim_script_reference({ script_id: "${String(stopped.script_id)}", lines: { start: 5, end: 11 } })`);
  });

  it("bim_run_script: a library script that isn't there names the library list", async () => {
    const refused = await call("bim_run_script", { model_id: "demo", script: { key: "no.such.script", version: "1.0.0" } });
    expect(refused).toMatchObject({ status: "refused", next: NEXT_STEP.listLibrary, nothing_changed: true });
  });

  it("bim_apply_output: nothing previewed names the preview, then the apply", async () => {
    const refused = await call("bim_apply_output", { model_id: "demo", base_revision: 0, output_hash: HASH, label: "x", steps: 0, changes: { creates: 0, edits: 0, deletes: 0 }, approval: "ask_every_time" });
    expect(refused).toMatchObject({ status: "refused", next: NEXT_STEP.previewFirst, nothing_changed: true });
  });

  it("bim_apply_output: an outside output without provenance names provenance, then approval", async () => {
    const base = { model_id: "demo", base_revision: 0, output_hash: HASH, label: "x", steps: 0, changes: { creates: 0, edits: 0, deletes: 0 }, output: { kind: "edits", label: "x", steps: 0, batches: [] } };
    expect(await call("bim_apply_output", { ...base, approval: "ask_every_time" })).toMatchObject({ status: "refused", next: NEXT_STEP.outsideProvenance });
    expect(await call("bim_apply_output", { ...base, approval: "session_allowed", provenance: { script_hash: HASH, kit_version: "1", client: "test" } })).toMatchObject({ status: "refused", next: NEXT_STEP.askEveryTime });
  });

  it("a kernel refusal with no single fixed step falls back to the lines around it", async () => {
    const stopped = await call("bim_run_script", { model_id: "demo", script: { source: script('    ctx.edit({ type: "update_level", levelId: "level-1" });'), reads: { levels: true } } });
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", script_id: expect.any(String) });
    expect(stopped.kernel_code).not.toMatch(/^(already_exists|element_not_found)$/);
    expect(stopped.next).toBe(`bim_script_reference({ script_id: "${String(stopped.script_id)}", lines: { start: 4, end: 10 } })`);
  });

  it("a refusal with no fixed step and no line has no next", async () => {
    const refused = await call("bim_run_script", { model_id: "demo", script: { source: script(""), reads: { levels: true } }, clashes: { scope: "nowhere" } });
    expect(refused.status).toBe("refused");
    expect(refused.next).toBeUndefined();
  });
});
