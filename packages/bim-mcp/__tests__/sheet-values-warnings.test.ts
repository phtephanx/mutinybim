/**
 * @jest-environment node
 *
 * A script marked `// @sheet-values` builds from drawing sheets. Its check
 * and its preview warn about each length typed into it as a number (no
 * `ASSUMED` note), with the line, and say nothing about the value it takes
 * from a read. A script without the marker gets no such warning.
 *
 * Fails on the code before: neither the check nor the preview looked.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ScriptRunRequest, ScriptRunResult } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const READS = { levels: true };
const OUTPUT = { kind: "edits", label: "One new level", steps: 1, batches: [{ type: "batch_edits", label: "One new level", commands: [{ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 }] }] };

/** Synthetic: the level's height comes from a parameter the person sets; the wall height is typed. */
const MARKED = [
  'import { defineScript, building, units } from "@permitzip/bim-script";',
  "// @sheet-values A-101",
  'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: { floor: { type: "quantity", kind: "length", unit: "ft", label: "A-101 floor to floor", default: units.ft(12) } }, run(ctx, v) {',
  '  building.level(ctx, { name: "Level 2", elevation: v.floor });',
  '  building.walls(ctx, { level: "L1", points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.ft(20), y: units.mm(0) }], thickness: units.in(8), height: v.floor }); // ASSUMED: A-101 wall type not issued',
  '  building.walls(ctx, { level: "L1", points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(0), y: units.ft(30) }], thickness: units.in(8), height: v.floor });',
  "} });",
  "",
].join("\n");

const fixedRunner = {
  id: "fixed",
  limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    return { ok: true, output: request.source.includes('report only') ? { kind: 'edits', label: 'No edits', batches: [], steps: 0, report: [{ label: 'sheet', value: true }] } : OUTPUT, bytes: 100, ms: 1 };
  },
};

type Body = Record<string, unknown>;
const bodyOf = (result: unknown): Body => JSON.parse((result as { content?: { text?: string }[] }).content?.[0]?.text ?? "{}") as Body;
const sheetWarnings = (body: Body) => ((body.warnings as { line: number; rule: string; message: string }[] | undefined) ?? []).filter((w) => w.rule === "sheet_values");

describe("sheet-values-warnings", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterEach(() => models.close());

  async function connect() {
    const server = createBimToolServer({ host: createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: fixedRunner, approve: "auto" }), schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "sheet-values", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    return { call: async (name: string, args: Body) => bodyOf(await c.callTool({ name, arguments: args })), close: () => c.close() };
  }

  it("tells a reviewer how many warning lines did not fit in the check and preview", async () => {
    const c = await connect();
    try {
      const more = Array.from({ length: 40 }, (_, i) => `const offset${i} = ${i + 1};`).join("\n");
      const script = { source: MARKED + more, reads: READS };
      for (const tool of ["bim_check_output", "bim_run_script"]) {
        const result = await c.call(tool, { model_id: "demo", script });
        expect(sheetWarnings(result)).toHaveLength(30);
        expect(result.more_warnings).toBe(12);
      }
    } finally {
      await c.close();
    }
  });

  it("the check and the preview name the typed length's line, not the read or the ASSUMED one; an unmarked script gets none", async () => {
    const c = await connect();
    const checked = await c.call("bim_check_output", { script: { source: MARKED, reads: READS } });
    expect(sheetWarnings(checked)).toEqual([expect.objectContaining({ line: 2, code: "unread_sheet" }), expect.objectContaining({ line: 6, message: expect.stringContaining("units.ft(30)") })]);
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: MARKED, reads: READS } });
    expect(sheetWarnings(preview)).toEqual([expect.objectContaining({ line: 2, code: "unread_sheet" }), expect.objectContaining({ line: 6, message: expect.stringContaining("units.ft(30)") })]);
    const report = await c.call("bim_run_script", { model_id: "demo", script: { source: MARKED + "// report only", reads: READS } });
    expect(report.status).toBe("reported");
    expect(sheetWarnings(report)).toEqual(sheetWarnings(checked));
    const plain = MARKED.replace("// @sheet-values A-101\n", "");
    expect(sheetWarnings(await c.call("bim_check_output", { script: { source: plain, reads: READS } }))).toEqual([]);
    expect(sheetWarnings(await c.call("bim_run_script", { model_id: "demo", script: { source: plain, reads: READS } }))).toEqual([]);
    await c.close();
  });
});
