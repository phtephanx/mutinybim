/**
 * @jest-environment node
 *
 * A file request its format can't write is refused before any work is done
 * (#1958). IFC writes the whole model only, so IFC of one level can never
 * succeed.
 *
 * Fails on main: a script that edits the model and asks for that file is
 * offered for approval, the edit is saved, and only then does the file fail.
 * A read-only batch builds its earlier files before reaching the bad one.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import type { ScriptExportRequest } from "@permitzip/bim-script";
import { exportScopeIssue, exportScriptRequests } from "../src/scripts/export-files";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const text = (result as { content?: { text?: string }[] }).content?.[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const MODEL_IFC: ScriptExportRequest = { target: "ifc", scope: { kind: "model" }, label: "Whole model" };
const LEVEL_IFC: ScriptExportRequest = { target: "ifc", scope: { kind: "level", levelId: "L1" }, label: "Level 1 only" };
const LEVEL_GLB: ScriptExportRequest = { target: "glb", scope: { kind: "level", levelId: "L1" }, label: "Level 1 mesh" };

const script = (edit: boolean, requests: readonly ScriptExportRequest[]) => ({
  reads: { levels: true },
  source: [
    'import { defineScript } from "@permitzip/bim-script";',
    'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {',
    ...(edit ? ['  ctx.edit({ type: "create_level", levelId: "roof-9", name: "Roof 9", elevationMm: 30000 });'] : []),
    ...requests.map((r) => `  ctx.export(${JSON.stringify(r)});`),
    "} });",
  ].join("\n"),
});

describe("file requests a format can't write", () => {
  let models: LocalModelServer;
  let client: Client;
  let exporterCalls = 0;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ seededModelsOnly: true });
    await models.seed(starterModel("demo"));
    const host = {
      ...createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" }),
      exportFiles: async (_extra: unknown, _args: unknown, model: Parameters<typeof exportScriptRequests>[0], requests: readonly ScriptExportRequest[]) => {
        exporterCalls++;
        return exportScriptRequests(model, requests);
      },
    };
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "export-scope-preflight", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { approve: true } }));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  it("does not offer an edit for approval when its file can never be written", async () => {
    const before = (await models.head("demo"))!.revision;
    const preview = await call("bim_run_script", { model_id: "demo", script: script(true, [LEVEL_IFC]) });
    expect(preview).toMatchObject({ status: "has_issues", export_manifest: { status: "not_ready" } });
    expect(preview.message).toBe('File request "Level 1 only" can\'t be written: IFC writes the whole model, not one level.');
    expect(preview.apply_with).toBeUndefined();
    expect((await models.head("demo"))!.revision).toBe(before);
    expect(exporterCalls).toBe(0);
  }, 120_000);

  it("still offers an edit whose files can be written, and writes them after approval", async () => {
    const preview = await call("bim_run_script", { model_id: "demo", script: script(true, [LEVEL_GLB, MODEL_IFC]) });
    expect(preview).toMatchObject({ status: "previewed", export_manifest: { status: "pending_approval" } });
    const saved = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    expect(saved).toMatchObject({ status: "saved" });
    expect(saved.export_note).toBeUndefined();
    expect(saved.exported_files).toHaveLength(2);
  }, 120_000);

  it("names the bad request of a read-only batch", async () => {
    const answer = await call("bim_run_script", { model_id: "demo", script: script(false, [MODEL_IFC, LEVEL_IFC]) });
    expect(answer.exported_files).toBeUndefined();
    expect(answer.export_note).toContain('File request "Level 1 only" can\'t be written: IFC writes the whole model, not one level. Nothing was written.');
  }, 120_000);

  it("refuses before the first file of the batch is built", async () => {
    const model = (await models.head("demo"))!;
    // Building any file reads the project's name first; the refusal comes before that.
    const project = { id: "p", get name(): string { throw new Error("a file was built"); } };
    await expect(exportScriptRequests(model, [MODEL_IFC, LEVEL_IFC], { project })).rejects.toThrow(/Level 1 only.*Nothing was written\./);
  });

  it("leaves unknown formats to the host at preview, and refuses a PDF of a level", async () => {
    const model = (await models.head("demo"))!;
    expect(await exportScopeIssue(model, [{ target: "acme.scan", scope: { kind: "level", levelId: "L1" }, label: "Scan" }])).toBeNull();
    expect(await exportScopeIssue(model, [{ target: "pdf", scope: { kind: "sheet", sheetId: "s1" }, label: "M-101" }])).toBeNull();
    expect(await exportScopeIssue(model, [{ target: "pdf", scope: { kind: "level", levelId: "L1" }, label: "Plan" }]))
      .toBe('File request "Plan" can\'t be written: PDF requires a sheet scope, not one level.');
  });
});
