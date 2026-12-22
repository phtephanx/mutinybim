/**
 * @jest-environment node
 *
 * What an agent gets from bim_run_script when a step is refused (upstream
 * #247): step_refused, with the kernel's code and IDs beside the message.
 *
 * Driven the way an outside agent drives it: an MCP client on the open tool
 * server, the open local host, an in-memory model server and the real local
 * script runner.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, type MepSystem } from "@permitzip/bim-kernel";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { KIT_RECIPES, RUNNER_CONTRACT, type ScriptOutput, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { CORE_TOOLS, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalHostOptions, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { outputHash } from "../src/scripts/change-summary";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

const script = (body: string, reads = "{ levels: true }") =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

const duplicateLevelOutput = {
  kind: "edits",
  label: "A second level-1",
  steps: 1,
  batches: [{ type: "batch_edits", label: "A second level-1", commands: [{ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 }] }],
} satisfies ScriptOutput;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

describe("script-refusal-codes: bim_run_script says what kind of refusal stopped the script", () => {
  // Share the read-only bundle, never the child process or input model.
  const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: RUNNER_CONTRACT });
  let models: LocalModelServer;
  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const base = starterModel("gas-pressure");
    // Match the subject in the fuel-gas-hybrid-pressure example without needing its routes or sheets.
    const system: MepSystem = { id: asElementId("gas-1"), version: 1, authoredRev: {}, kind: "mep_system", domain: "pipe", systemKind: "natural_gas", name: "Natural Gas" };
    const gasModel = { ...base, elements: { ...base.elements, [system.id]: system } };
    await models.seed(gasModel);
    await models.seed({ ...gasModel, modelId: "gas-pressure-removed" });
  });
  afterAll(() => { runner.dispose(); return models.close(); });

  async function connect(options: Partial<LocalHostOptions> = {}) {
    const host = createLocalHost({ runner, server: models, repoRoot: REPO_ROOT, approve: "auto", ...options });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "refusal-codes", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return { call: async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args })), close: () => client.close() };
  }

  const run = (c: { call(name: string, args: Body): Promise<Body> }, source: string, reads: Body = { levels: true }) => c.call("bim_run_script", { model_id: "demo", script: { source, reads } });

  it("an id the model already has: already_exists, and the id reads back with a core tool", async () => {
    const c = await connect();
    const before = await models.head("demo");
    const stopped = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 });'));
    expect(stopped).toMatchObject({
      status: "stopped", code: "step_refused", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
      message: "The script stopped: Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id",
    });
    expect(await models.head("demo")).toEqual(before);
    // The id is the model's own: the follow-up read is a core tool, by that id.
    expect(CORE_TOOLS).toContain("bim_query_elements");
    const found = await c.call("bim_query_elements", { model_id: "demo", ids: stopped.element_ids });
    expect(JSON.stringify(found)).toContain('"level-1"');
    expect(JSON.stringify(found)).toContain("Level 1");
    await c.close();
  }, 180_000);

  it("reports an ID generated in a stopped run and leaves the model unchanged", async () => {
    const c = await connect();
    const before = await models.head("demo");
    const twice = ['    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 });', '    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9 again", elevationMm: 12000 });'].join("\n");
    const stopped = await run(c, script(twice));
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "already_exists", element_ids: ["level-9"] });
    expect(await models.head("demo")).toEqual(before);
    await c.close();
  }, 180_000);

  it("a typo in the script is script_error with no refusal: the two no longer look alike", async () => {
    const c = await connect();
    const stopped = await run(c, script("    ctx.modle.levels();"));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error", nothing_changed: true });
    expect(String(stopped.message)).toMatch(/^The script stopped: Line 7: /);
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("reports a kit error as script_error", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.edit({ type: "batch_edits", label: "nested", commands: [] });'));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("preserves kernel details for an edit refused on the script slice", async () => {
    const c = await connect();
    // The script reads no levels, so its slice has no level-1: the kernel, deciding on the slice, doesn't find it, and the words say what to add to reads rather than that it doesn't exist.
    const stopped = await run(c, script('    ctx.edit({ type: "delete_elements", ids: ["level-1"], policy: "refuse" });', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "element_not_found", element_ids: ["level-1"] });
    expect(String(stopped.message)).toContain(`was refused: level-1 isn't in what this script reads`);
    expect(String(stopped.message)).toContain('Add "level-1" to reads.ids');
    expect(stopped.next).toBe('reads: { ids: ["level-1"] }');
    await c.close();
  }, 180_000);

  const privateCaveat = "Internal: utility has not yet confirmed 2 psi delivery.";
  const gasNote = (id: string) => [
    "    const id = ctx.decisions.record({",
    `      subject: { kind: "element", id: ${JSON.stringify(id)} },`,
    '      key: "design_basis.fuel_gas_pressure",',
    '      value: "2 psi main; 7 in. w.c. downstream",',
    '      reasoning: "Hybrid pressure system with a line regulator.",',
    '      publicNote: "Hybrid pressure basis for the gas system.",',
    `      privateNote: ${JSON.stringify(privateCaveat)},`,
    '      decidedBy: "Project team",',
    "    });",
    '    ctx.report("determination", id);',
    '    ctx.label("Record fuel gas basis of design");',
  ].join("\n");

  it("GV-05: a partial read can recover the same determination subject without exposing its private caveat", async () => {
    const c = await connect();
    try {
      const before = await models.head("gas-pressure");
      expect(before?.elements["gas-1"]?.kind).toBe("mep_system");
      const source = gasNote("gas-1");
      const stopped = await c.call("bim_run_script", { model_id: "gas-pressure", script: { source: script(source), reads: { levels: true } } });
      expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "element_not_found", element_ids: ["gas-1"], nothing_changed: true });
      // At the old head this says "There is no element gas-1 to record a determination on", as in the trace.
      expect(String(stopped.message)).toContain("gas-1 isn't in what this script reads");
      expect(String(stopped.message)).toContain("though the model may have it");
      expect(String(stopped.message)).toContain('Add "gas-1" to reads.ids');
      expect(JSON.stringify(stopped)).not.toContain(privateCaveat);

      const reads = { levels: true, ids: ["gas-1"] };
      const preview = await c.call("bim_run_script", { model_id: "gas-pressure", script: { source: script(source, JSON.stringify(reads)), reads } });
      expect(preview).toMatchObject({ status: "previewed", changes: { creates: 1, edits: 0, deletes: 0 } });
      expect(JSON.stringify(preview)).not.toContain(privateCaveat);
      expect(await models.head("gas-pressure")).toEqual(before);
      const applied = await c.call("bim_apply_output", (preview.apply_with as { args: Body }).args);
      expect(applied.status).toBe("saved");
      expect(JSON.stringify(applied)).not.toContain(privateCaveat);
      const after = await models.head("gas-pressure");
      const recorded = Object.values(after?.elements ?? {}).filter((element) => element.kind === "determination");
      expect(recorded).toEqual([expect.objectContaining({ determination: expect.objectContaining({
        subject: { kind: "element", id: "gas-1" }, publicNote: "Hybrid pressure basis for the gas system.", privateNote: privateCaveat,
      }) })]);
    } finally { await c.close(); }
  }, 180_000);

  it.each([{ levels: true, kinds: ["mep_system"] }, { levels: true, ids: ["gas-missing"] }])(
    "keeps the original refusal for a missing subject when the slice is complete or already asks for it (%p)",
    async (reads) => {
      const c = await connect();
      try {
        const stopped = await c.call("bim_run_script", { model_id: "gas-pressure", script: { source: script(gasNote("gas-missing"), JSON.stringify(reads)), reads } });
        expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "element_not_found", element_ids: ["gas-missing"], nothing_changed: true });
        expect(String(stopped.message)).toContain("There is no element gas-missing to record a determination on");
        expect(String(stopped.message)).not.toContain("reads.ids");
      } finally { await c.close(); }
    },
    180_000,
  );

  it("does not ask for a read of a subject already loaded and then removed within the script", async () => {
    const c = await connect();
    try {
      const reads = { kinds: ["mep_system"] };
      const source = ['    ctx.edit({ type: "delete_elements", ids: ["gas-1"], policy: "refuse" });', gasNote("gas-1")].join("\n");
      const stopped = await c.call("bim_run_script", { model_id: "gas-pressure-removed", script: { source: script(source, JSON.stringify(reads)), reads } });
      expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "element_not_found", element_ids: ["gas-1"], nothing_changed: true });
      expect(String(stopped.message)).toContain("Step 2 (record_determination) was refused: There is no element gas-1 to record a determination on");
      expect(String(stopped.message)).not.toContain("reads.ids");
      expect((await models.head("gas-pressure-removed"))?.elements["gas-1"]?.kind).toBe("mep_system");
    } finally { await c.close(); }
  }, 180_000);

  it("reports a read outside the script slice as script_error", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.model.get("level-1");', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("a script that runs on its slice and is refused on the model: the preview carries the kernel's code too", async () => {
    const c = await connect();
    // Reading no levels, the script's own copy has no level-1, so the step passes there; the model has one.
    const preview = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Mine", elevationMm: 0 });', "{}"), {});
    expect(preview).toMatchObject({
      status: "has_issues", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
      next: 'reads: { ids: ["level-1"] }',
      // The words name the cause: the script read no levels, so it couldn't see level-1 (idea #243).
      message:
        `Step 1 of 1 (create level): level-1 already exists; choose a new id. This ID wasn't in the script's reads. Check the ID with reads.ids or set reads.levels to true for the kind you're creating. Then skip or edit the existing element, or choose a new id for a different one.`,
    });
    await c.close();
  }, 180_000);

  it("the reference explains it: a search for a refusal finds the recipe and its worked example, and the example passes the check", async () => {
    const c = await connect();
    const hits = await c.call("bim_script_reference", { topic: "refused step" });
    expect(JSON.stringify(hits)).toContain("A refused step");
    const recipe = KIT_RECIPES.find((r) => r.name === "A refused step");
    expect(recipe?.steps.join(" ")).toContain("kernel_code");
    const checked = await c.call("bim_check_output", { model_id: "demo", script: { source: recipe?.example ?? "", reads: { levels: true } } });
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    await c.close();
  }, 180_000);

  it("bim_apply_output from an outside client: a batch the kernel refuses carries the code in its check line", async () => {
    const c = await connect();
    const output = duplicateLevelOutput;
    const head = await models.head("demo");
    const refused = await c.call("bim_apply_output", {
      model_id: "demo",
      base_revision: Number(head?.revision),
      output,
      output_hash: outputHash(output),
      label: output.label,
      steps: 1,
      changes: { creates: 1, edits: 0, deletes: 0 },
      approval: "ask_every_time",
      provenance: { script_hash: `sha256:${"0".repeat(64)}`, kit_version: "0.2.0", client: "refusal-codes test" },
    });
    expect(refused).toMatchObject({
      status: "refused", message: "The kernel refuses this output.", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
    });
    const [line] = refused.checks as Body[];
    expect(line).toMatchObject({ status: "refused", kernel_code: "already_exists", element_ids: ["level-1"] });
    expect(String(line?.message)).toContain("level-1 already exists; choose a new id");
    await c.close();
  }, 180_000);

  it("reports kernel details at both levels of a full-model output check", async () => {
    const c = await connect();
    const checked = await c.call("bim_check_output", { project_id: "local", model_id: "demo", output: duplicateLevelOutput });
    expect(checked).toMatchObject({
      status: "has_issues",
      kernel_code: "already_exists",
      element_ids: ["level-1"],
      output: {
        status: "has_issues",
        checks: [{ status: "refused", kernel_code: "already_exists", element_ids: ["level-1"], message: expect.stringContaining("level-1 already exists") }],
      },
    });
    await c.close();
  });

  describe("a runner that sends no refusal (an older script machine)", () => {
    const oldRunner = {
      id: "old",
      limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
      async run(_request: ScriptRunRequest): Promise<ScriptRunResult> {
        return { ok: false, code: "script_error", message: "Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id", ms: 2 };
      },
    };

    it("answers without fabricated refusal fields (while attaching line excerpt and fix_hint)", async () => {
      const c = await connect({ runner: oldRunner });
      const stopped = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 });'));
      const { script_id: scriptId, ...rest } = stopped;
      expect(typeof scriptId === "string" || scriptId === undefined).toBe(true);
      expect(rest).toEqual({
        status: "stopped",
        code: "script_error",
        message: "The script stopped: Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id",
        excerpt: expect.stringContaining("> 7|"),
        fix_with: expect.any(String),
        fix_hint: expect.stringContaining("bim_script_reference"),
        // No kernel code to go on: next is only the lines around the error.
        next: `bim_script_reference({ script_id: ${JSON.stringify(scriptId)}, lines: { start: 4, end: 10 } })`,
        nothing_changed: true,
      });
      expect(rest).not.toHaveProperty("refusal");
      expect(rest).not.toHaveProperty("kernel_code");
      await c.close();
    });
  });
});
