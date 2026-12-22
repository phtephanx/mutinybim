/**
 * @jest-environment node
 *
 * A script is sent once. On a host that keeps scripts, a preview no longer
 * sends the script back: apply_with.args names it by id, the id lands only
 * what that preview ran with, and a fix after an error is a replacement by
 * id. A host that keeps none answers as before. Answers are short: the
 * reference index, a search and a long error are capped.
 *
 * Each case fails on the code before: the preview echoed the whole script in
 * apply_with.args, the script argument took no id and no replacements, the
 * index carried a whole example, and a search returned every hit whole.
 *
 * The runner here answers every run with one fixed output (the real runner is
 * proved by oss-local-end-to-end), so the cases read what the tools sent it.
 */
import { assertBudget, indexBudget } from "../scripts/budgets";
import { compactNamespaceHints, compactReferenceHints, compactTaskHints, exampleIndex, examplePage, FEATURED_EXAMPLES, fitReferenceIndex } from "../src/scripts/example-index";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { allKitRecipes, formatKitNamespaceLine, kitNamespaceCatalog, KIT_EXAMPLES, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { KEPT_SCRIPT_ID, KEPT_SCRIPT_KEEP_MS, LOCAL_SCHEMAS, SCRIPT_EXPIRED_WORDS, createBimToolServer, type BimToolHost } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalHostOptions, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const SOURCE = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {} });\n';
const READS = { levels: true };
const OUTPUT = { kind: "edits", label: "One new level", steps: 1, batches: [{ type: "batch_edits", label: "One new level", commands: [{ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 }] }] };

type Body = Record<string, unknown>;
type Answer = Body & { readonly isError?: boolean };

const fixedRunner = {
  id: "fixed",
  limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
  runs: [] as ScriptRunRequest[],
  answer: null as ScriptRunResult | null,
  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    this.runs.push(request);
    return this.answer ?? { ok: true, output: OUTPUT, bytes: 100, ms: 1 };
  },
};

function answerOf(result: unknown): Answer {
  const r = result as { content?: { text?: string }[]; isError?: boolean };
  const t = r.content?.[0]?.text ?? "";
  const body = t.trimStart().startsWith("{") ? (JSON.parse(t) as Body) : { message: t };
  return r.isError ? { ...body, isError: true } : body;
}

describe("script-sent-once", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    await models.seed(starterModel("other"));
    fixedRunner.runs.length = 0;
    fixedRunner.answer = null;
  });
  afterEach(() => models.close());

  const localHost = (options: Partial<LocalHostOptions> = {}) => createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: fixedRunner, approve: "auto", ...options });

  async function connect(host: BimToolHost) {
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "sent-once", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    return {
      listTools: () => c.listTools(),
      call: async (name: string, args: Body) => answerOf(await c.callTool({ name, arguments: args })),
      callRaw: async (name: string, args: Body) => {
        const res = (await c.callTool({ name, arguments: args })) as { content?: { text?: string }[] };
        return res.content?.[0]?.text ?? "";
      },
      close: () => c.close(),
    };
  }

  async function expectEveryExampleReachable(c: Awaited<ReturnType<typeof connect>>, index: Body) {
    const names = KIT_EXAMPLES.map(({ name }) => name);
    expect(index.examples).toMatchObject({
      count: names.length, list: expect.stringContaining('examples:"list"'),
      open: expect.stringContaining('example:"<name>"'), find: expect.stringContaining("search"),
    });
    const rows = (index.examples as { featured: string[] }).featured;
    expect(rows.map(row => row.split(": ", 1)[0])).toEqual(FEATURED_EXAMPLES);
    const seen: string[] = [];
    for (;;) {
      const text = await c.callRaw("bim_script_reference", { examples: "list", offset: seen.length });
      expect(text.length).toBeLessThan(7000);
      const page = JSON.parse(text);
      expect(page.count).toBe(names.length);
      expect(page.examples.length).toBeGreaterThan(0);
      seen.push(...page.examples);
      if (page.next_offset === null) break;
      expect(page.next_offset).toBe(seen.length);
      expect(seen.length).toBeLessThan(names.length);
    }
    expect(seen).toEqual(names);
    for (const { name, source, title } of KIT_EXAMPLES) {
      expect(await c.call("bim_script_reference", { example: name })).toMatchObject({ example: name, source, title });
    }
  }

  const levelNine = async (modelId = "demo") => (await models.head(modelId))?.elements["level-9"];
  const argsOf = (preview: Body) => (preview.apply_with as { args: Body }).args;

  it("keeps linked-model render opt-outs out of the script slice and reports missing 3D context", async () => {
    const provider = jest.fn(async () => ({ sources: [], note: "Link index unavailable." }));
    const render = async (host: BimToolHost, linkedModels?: boolean) => {
      const c = await connect(host);
      try {
        const source = SOURCE.replace("run(ctx) {}", `run(ctx) {
          const id = documents.view3d(ctx, { name: "Iso" });
          documents.renderView(ctx, id, ${linkedModels === false ? "{ linkedModels: false }" : "{}"});
        }`).replace("{ defineScript }", "{ defineScript, documents }");
        const output = {
          ...OUTPUT, batches: [{ type: "batch_edits", label: "Iso", commands: [{ type: "create_3d_view", viewId: "v-iso", name: "Iso" }] }],
          renders: [{ kind: "view", targetId: "v-iso", label: "Iso", maxPx: 300, ...(linkedModels === false ? { linkedModels } : {}) }],
        };
        fixedRunner.answer = { ok: true, output, bytes: 100, ms: 1 };
        const result = await c.call("bim_run_script", { model_id: "demo", script: { source, reads: READS } });
        expect(result.status).toBe("previewed");
        return result.render_note;
      } finally {
        await c.close();
      }
    };
    const host = localHost({ linkedSurfaces: provider });
    const off = await render(host, false);
    const skipped = provider.mock.calls.length;
    const unavailable = await render(host);
    const unsupported = await render(localHost());
    expect({ skipped, off, unavailable, unsupported }).toEqual({
      skipped: 0, off: undefined, unavailable: "Link index unavailable.", unsupported: expect.stringContaining("model only"),
    });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("continues a namespace search across functions and recipes through MCP", async () => {
    const c = await connect(localHost());
    try {
      const args = { namespace: "routes", search: "route a drain" };
      const names: string[] = [];
      let offset = 0;
      for (;;) {
        const raw = await c.callRaw("bim_script_reference", { ...args, offset });
        expect(Buffer.byteLength(raw)).toBeLessThan(45_000);
        const page = JSON.parse(raw);
        expect(page).toMatchObject(args);
        for (const item of [...page.functions, ...(page.recipes ?? [])]) names.push(item.name);
        if (page.next_offset === undefined) break;
        expect(page.next_offset).toBeGreaterThan(offset);
        offset = page.next_offset;
      }
      expect(names).toContain("routes.along");
      expect(names).toContain("Grade a vent header back to its stack");
      expect(new Set(names).size).toBe(names.length);
      expect(await c.callRaw("bim_script_reference", { offset: 1 })).toContain("only with a namespace");
    } finally {
      await c.close();
    }
  });

  it("shows connector recovery in the search hit even when a stale client cannot send topic", async () => {
    const c = await connect(localHost());
    try {
      for (const search of ["connector rejects script.id", "stale tool schema", "script_id", "apply_with.args"]) {
        const { hits } = await c.call("bim_script_reference", { search });
        expect((hits as Body[])[0]).toMatchObject({
          name: "Sending scripts",
          summary: expect.stringMatching(/script\.id.*tools\/list.*apply_with\.args unchanged/),
        });
      }
    } finally {
      await c.close();
    }
  });

  it("advertises the kept script from a preview on all four script tools", async () => {
    const c = await connect(localHost());
    try {
      const { tools } = await c.listTools();
      const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
      const args = argsOf(preview);
      expect(args.script).toEqual({ id: expect.stringMatching(KEPT_SCRIPT_ID) });
      const validator = new AjvJsonSchemaValidator();
      for (const name of ["bim_check_output", "bim_run_script", "bim_apply_output", "bim_save_part_type"]) {
        const schema = tools.find(tool => tool.name === name)?.inputSchema.properties?.script;
        if (!schema || typeof schema !== "object") throw new Error(`${name} must advertise script`);
        const validate = validator.getValidator(schema);
        expect(validate(args.script)).toMatchObject({ valid: true });
        expect(validate({ id: "" })).toMatchObject({ valid: false });
      }
    } finally {
      await c.close();
    }
  });

  it("a preview doesn't send the script back; apply_with.args names it by id and lands with what the preview ran with", async () => {
    const c = await connect(localHost());
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS }, values: { height: 3 } });
    expect(preview.status).toBe("previewed");
    expect(preview.script_id).toMatch(KEPT_SCRIPT_ID);
    expect(JSON.stringify(preview)).not.toContain("defineScript");
    const args = argsOf(preview);
    expect(args.script).toEqual({ id: preview.script_id });
    expect(args).not.toHaveProperty("values");
    expect(args).not.toHaveProperty("selection");

    expect(await c.call("bim_apply_output", args)).toMatchObject({ status: "saved" });
    expect(await levelNine()).toMatchObject({ name: "Level 9" });
    expect(fixedRunner.runs).toHaveLength(2);
    expect(fixedRunner.runs[1]?.source).toBe(SOURCE);
    expect(fixedRunner.runs[1]?.values).toEqual({ height: 3 });
    expect(fixedRunner.runs[1]?.scriptHash).toBe(fixedRunner.runs[0]?.scriptHash);
    await c.close();
  });

  it("a host that keeps no scripts answers as before: the script rides in apply_with.args, and that still lands", async () => {
    const legacy: BimToolHost = { ...localHost(), previews: undefined };
    const c = await connect(legacy);
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
    expect(preview.status).toBe("previewed");
    expect(preview).not.toHaveProperty("script_id");
    expect(argsOf(preview).script).toEqual({ source: SOURCE, reads: READS });
    expect(await c.call("bim_apply_output", argsOf(preview))).toMatchObject({ status: "saved" });
    const byId = await c.call("bim_run_script", { model_id: "other", script: { id: `scr_${"0".repeat(32)}` } });
    expect(byId).toMatchObject({ status: "refused", message: expect.stringContaining("keeps no scripts") });
    await c.close();
  });

  it("the whole script is still accepted on a host that keeps scripts (an older assistant, an older preview)", async () => {
    const c = await connect(localHost());
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
    const inline = { ...argsOf(preview), script: { source: SOURCE, reads: READS }, values: {} };
    expect(await c.call("bim_apply_output", inline)).toMatchObject({ status: "saved" });
    await c.close();
  });

  it("lands either model's preview after running one script on both models concurrently", async () => {
    const c = await connect(localHost());
    try {
      const run = (model_id: string) => c.call("bim_run_script", { model_id, script: { source: SOURCE, reads: READS } });
      const [a, b] = await Promise.all([run("demo"), run("other")]);
      expect(a.script_id).toMatch(KEPT_SCRIPT_ID);
      expect(b.script_id).toBe(a.script_id);
      expect(await levelNine()).toBeUndefined();
      expect(await levelNine("other")).toBeUndefined();
      expect(await c.call("bim_apply_output", argsOf(a))).toMatchObject({ status: "saved" });
      expect(await levelNine("other")).toBeUndefined();
      expect(await c.call("bim_apply_output", argsOf(b))).toMatchObject({ status: "saved" });
      for (const id of ["demo", "other"]) expect(await levelNine(id)).toMatchObject({ name: "Level 9" });
    } finally {
      await c.close();
    }
  });

  it("nothing can be swapped between the preview and the landing: other values, selection, area, model or output are refused before anything runs", async () => {
    const c = await connect(localHost());
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS }, values: { height: 3 } });
    const args = argsOf(preview);
    const refusedFor = async (change: Body, words: string) => {
      expect(await c.call("bim_apply_output", { ...args, ...change })).toMatchObject({ status: "refused", message: expect.stringContaining(words), nothing_changed: true });
    };
    await refusedFor({ values: { height: 4 } }, "values in this call aren't the ones the preview ran with");
    await refusedFor({ selection: ["some-element"] }, "selection in this call isn't the one the preview ran with");
    await refusedFor({ level: "Level 1" }, "level or zone in this call isn't the one the preview ran on");
    await refusedFor({ model_id: "other" }, "No preview of this script on this model");
    await refusedFor({ output_hash: `sha256:${"f".repeat(64)}` }, "No preview of this script on this model");
    await refusedFor({ script: { id: preview.script_id, replace: [{ old: "run(ctx) {}", new: 'run(ctx) { ctx.label("Other"); }' }] } }, "changed after its preview");
    expect(fixedRunner.runs).toHaveLength(1);
    expect(await levelNine()).toBeUndefined();
    expect(await levelNine("other")).toBeUndefined();
    // The same values named again are the preview's own, so that call lands.
    expect(await c.call("bim_apply_output", { ...args, values: { height: 3 } })).toMatchObject({ status: "saved" });
    await c.close();
  });

  it("an id is the sender's alone, and expires: both answer that the preview has expired, and nothing lands", async () => {
    const sam = localHost({ person: "sam" });
    const c = await connect(sam);
    const args = argsOf(await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } }));

    const pat: BimToolHost = { ...localHost({ person: "pat" }), previews: sam.previews };
    const other = await connect(pat);
    expect(await other.call("bim_apply_output", args)).toMatchObject({ status: "refused", message: SCRIPT_EXPIRED_WORDS, nothing_changed: true });
    expect(await other.call("bim_run_script", { model_id: "demo", script: args.script })).toMatchObject({ status: "refused", message: SCRIPT_EXPIRED_WORDS });

    const later: BimToolHost = { ...sam, now: () => new Date(Date.now() + KEPT_SCRIPT_KEEP_MS + 60_000) };
    const late = await connect(later);
    expect(await late.call("bim_apply_output", args)).toMatchObject({ status: "refused", message: SCRIPT_EXPIRED_WORDS, nothing_changed: true });
    expect(SCRIPT_EXPIRED_WORDS).toContain("That preview has expired; run the script again");
    expect(await levelNine()).toBeUndefined();

    expect(await c.call("bim_apply_output", args)).toMatchObject({ status: "saved" });
    await Promise.all([c.close(), other.close(), late.close()]);
  });

  it("a fix is a replacement by id: the changed script runs, gets its own id and lands by it", async () => {
    const c = await connect(localHost());
    const first = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
    const fixed = await c.call("bim_run_script", { model_id: "demo", script: { id: first.script_id, replace: [{ old: "run(ctx) {}", new: 'run(ctx) { ctx.label("Fixed"); }' }] } });
    const changed = SOURCE.replace("run(ctx) {}", 'run(ctx) { ctx.label("Fixed"); }');
    expect(fixed.status).toBe("previewed");
    expect(fixedRunner.runs[1]?.source).toBe(changed);
    expect(fixedRunner.runs[1]?.slice.reads).toEqual(READS);
    expect(fixed.script_id).toMatch(KEPT_SCRIPT_ID);
    expect(fixed.script_id).not.toBe(first.script_id);
    expect(JSON.stringify(fixed)).not.toContain("defineScript");
    expect(await c.call("bim_apply_output", argsOf(fixed))).toMatchObject({ status: "saved" });
    expect(fixedRunner.runs[2]?.source).toBe(changed);
    await c.close();
  });

  it("a replacement that isn't found, or is found twice, says which one and runs nothing", async () => {
    const c = await connect(localHost());
    const first = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
    const missing = await c.call("bim_run_script", { model_id: "demo", script: { id: first.script_id, replace: [{ old: "elevationMm: 400", new: "elevationMm: 4000" }] } });
    expect(missing).toMatchObject({ status: "refused", script_id: first.script_id, nothing_changed: true });
    expect(String(missing.message)).toContain('Replacement 1 ("elevationMm: 400")');
    expect(String(missing.message)).toContain("isn't in the script");
    expect(missing.fix_with).toEqual(expect.stringContaining("replace"));
    const twice = await c.call("bim_run_script", { model_id: "demo", script: { id: first.script_id, replace: [{ old: "defineScript", new: "define" }] } });
    expect(String(twice.message)).toContain("2 times (lines 1, 2)");
    expect(fixedRunner.runs).toHaveLength(1);
    await c.close();
  });

  it("a check keeps the script too: the preview after it names the id, and reads come from the script when they are plain values", async () => {
    const c = await connect(localHost());
    const checked = await c.call("bim_check_output", { script: { source: SOURCE } });
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    expect(checked.script_id).toMatch(KEPT_SCRIPT_ID);
    expect(String(checked.next)).toContain(`script: { id: "${String(checked.script_id)}" }`);
    const preview = await c.call("bim_run_script", { model_id: "demo", script: { id: checked.script_id } });
    expect(preview).toMatchObject({ status: "previewed", script_id: checked.script_id });
    expect(fixedRunner.runs[0]?.source).toBe(SOURCE);
    expect(fixedRunner.runs[0]?.slice.reads).toEqual(READS);
    await c.close();
  });

  it("the check names kit functions and commands that don't exist, with their lines, before a preview is spent", async () => {
    const wrong = [
      'import { defineScript, building } from "@permitzip/bim-script";',
      'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {',
      "  building.rooms(ctx, {});",
      '  ctx.edit({ type: "make_level", name: "Level 2" });',
      "} });",
      "",
    ].join("\n");
    const c = await connect(localHost());
    const checked = await c.call("bim_check_output", { script: { source: wrong, reads: READS } });
    expect(checked.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 3, rule: "kit", message: expect.stringContaining("building.room") }),
        expect.objectContaining({ line: 4, rule: "kit", message: expect.stringContaining('"make_level"') }),
      ]),
    );
    const mismatched = await c.call("bim_check_output", { script: { source: SOURCE, reads: { levels: true, kinds: ["wall"] } } });
    expect(mismatched.warnings).toEqual([expect.objectContaining({ line: 2, rule: "reads", message: expect.stringContaining("declares reads") })]);
    expect(fixedRunner.runs).toHaveLength(0);
    await c.close();
  });

  it("a machine fault is run again by id, not rewritten; a long script error is cut and says so", async () => {
    const c = await connect(localHost());
    fixedRunner.answer = { ok: false, code: "runner_error", message: "the script process exited 1 before answering", ms: 1 };
    const fault = await c.call("bim_run_script", { model_id: "demo", script: { source: SOURCE, reads: READS } });
    expect(fault).toMatchObject({ status: "stopped", code: "runner_error", nothing_changed: true });
    expect(fault.retry_with).toBe(`script: { id: "${String(fault.script_id)}" }`);
    expect(fault).not.toHaveProperty("fix_with");
    expect(String(fault.message)).toContain("don't rewrite the script");

    fixedRunner.answer = { ok: false, code: "script_error", message: `Line 3: ${"x".repeat(5000)}`, ms: 1 };
    const long = await c.call("bim_run_script", { model_id: "demo", script: { id: fault.script_id } });
    expect(long).toMatchObject({ status: "stopped", code: "script_error", script_id: fault.script_id });
    expect(String(long.message).length).toBeLessThan(1700);
    expect(String(long.message)).toContain("more characters cut");
    expect(long.fix_with).toEqual(expect.stringContaining("replace"));
    await c.close();
  });

  it("features complete titles once and keeps other titles out of the index", () => {
    const rows = [{ name: "one", title: 'Long "quoted" title' }, { name: "two", title: "OK" }, { name: "last-key", title: "Last key" }];
    const featured = ["last-key", "one", "missing"];
    expect(exampleIndex(rows, featured).featured).toEqual(["last-key", 'one: Long "quoted" title']);
    const larger = [...rows, ...Array.from({ length: 500 }, (_, i) => ({ name: String(i), title: "x".repeat(2000) }))];
    expect(exampleIndex(larger, featured)).toEqual({ ...exampleIndex(rows, featured), count: 503 });
  });

  it("shortens hints only when the serialized index reaches its strict limit", () => {
    const input = { examples: exampleIndex(KIT_EXAMPLES), tasks: { room: "Room layout" }, kit: ["routes (2): pipe"],
      module: "Detailed defineScript example", send_once: 'script_id and replace; topic:"Sending scripts"' };
    const compact = (index: typeof input) => ({ ...index, module: "defineScript", send_once: "script_id" });
    const size = JSON.stringify(input).length;
    expect(fitReferenceIndex(input, compact, size + 1)).toBe(input);
    expect(fitReferenceIndex(input, compact, size)).toEqual(compact(input));
  });

  it("budgets whole namespace hints after preserving top-level functions and all keys", () => {
    const keys = ["routes", "", "parts"];
    const index = { kit: ['routes (5): "duct"', "defineScript,scriptRefusalOf", "parts (2): box"], tasks: { load: "load" } };
    const size = JSON.stringify(index).length;
    expect(compactNamespaceHints(index, keys, size + 1)).toBe(index);
    const short = { ...index, kit: ["routes", index.kit[1], index.kit[2]] };
    const limit = JSON.stringify(short).length;
    expect(compactNamespaceHints(index, keys, limit + 1)).toEqual(short);
    expect(compactNamespaceHints(index, keys, limit).kit).toEqual(["routes", index.kit[1], "parts"]);
    expect(index.kit[0]).toBe('routes (5): "duct"');
  });

  it("spends space on distinct recipe names before optional namespace examples", () => {
    const tasks = { "load path": "Follow gravity through the frame" };
    const index = { tasks, kit: ["frame (4): beams"], examples: ["example"] };
    const resolve = (task: string) => task === "load path" ? tasks[task] : undefined;
    const short = { ...index, kit: ["frame"] };
    const size = JSON.stringify(short).length;
    expect(compactReferenceHints(index, ["frame"], resolve, size + 1)).toEqual(short);
    const fallback = compactReferenceHints(index, ["frame"], resolve, size);
    expect(fallback.tasks).toEqual({ "load path": "load path" });
    expect(JSON.stringify(fallback).length).toBeLessThan(size);
    expect(compactReferenceHints(index, ["frame"], () => undefined, size).tasks).toEqual(tasks);
  });

  it("retains namespace counts and topics when a verified task repeats its title's words out of order", () => {
    const tasks = {
      "linked levels": "Levels from a linked model",
      "review review": "Review each annotation in the shared drawing once",
      "other title": "Title for the other case from a different task",
    };
    const resolve = (term: string) => term === "other title" ? "Another recipe" : tasks[term as keyof typeof tasks];
    const index = { kit: ["frame (24): beam", "views (2): linked"], tasks, examples: ["sample"] };
    const short = { ...index, tasks: { ...tasks, "linked levels": "linked levels" } };
    expect(compactReferenceHints(index, ["frame", "views"], resolve, JSON.stringify(short).length + 1)).toEqual(short);
    expect(index.tasks["linked levels"]).toBe("Levels from a linked model");
  });

  it("keeps the namespace hint when an exact topic can still distinguish the recipe", () => {
    const task = "load path";
    const name = "Follow gravity through the frame";
    const recipes = [{ task, name, topics: [task, "load", "X0", "frame", "gravity"] }];
    const index = { tasks: { [task]: name }, kit: ["frame (4): beams"] };
    const wanted = { ...index, tasks: { [task]: "gravity" } };
    const limit = JSON.stringify(wanted).length + 1;
    const resolve = (topic: string) => topic === "frame" ? "Different recipe" : name;
    expect(compactReferenceHints(index, ["frame"], resolve, limit, recipes)).toEqual(wanted);
    expect(index.tasks[task]).toBe(name);
  });

  it("retains namespace counts with verified synonyms when no shorter title word is available", () => {
    const task = "floor area";
    const name = "Measure the net surface after openings";
    const index = { tasks: { [task]: name }, kit: ["frame (4): beams"], examples: ["slab", "deck"] };
    const wanted = { ...index, tasks: { [task]: "cutouts" } };
    const recipes = [{ task, name, topics: ["floor", "void", "X0", "GFA", "cutouts"] }];
    const resolve = (topic: string) => topic === "void" ? "Different recipe" : name;
    expect(compactReferenceHints(index, ["frame"], resolve, JSON.stringify(wanted).length + 1, recipes)).toEqual(wanted);
    expect(index.tasks[task]).toBe(name);
  });

  it("keeps growing example lists by using verified recipe tags without redirecting a shared task", () => {
    const task = "recheck all revisions";
    const name = "Recheck all revisions after changes";
    const recipes = [
      { task, name: "Previous recipe", topics: ["x"] },
      { task, name, topics: ["x", "wrong", "recheck"] },
    ];
    const resolve = (topic: string) => topic === task || topic === "recheck" ? name : "Previous recipe";
    const examples = Array.from({ length: 12 }, (_, i) => `new-example-${i}`);
    const index = { examples, tasks: { [task]: name }, kit: ["branches (14): main"] };
    const short = { ...index, tasks: { [task]: "recheck" } };
    const limit = JSON.stringify(short).length + 1;
    expect(compactReferenceHints(index, ["branches"], resolve, limit, recipes)).toEqual(short);
    expect(index.tasks[task]).toBe(name);
  });

  it("prefers redundant task hints and only compacts tasks resolving to the same recipe", () => {
    const tasks = {
      "floor area": "Floor and room area",
      "cost plan": "Cost plan with a conflicting alias",
      "phase review": "Review a phase",
      ducts: "Ducts and sizing",
    };
    const index = { tasks, examples: ["a".repeat(100)] };
    const resolve = (task: string) => task === "cost plan" ? "Other recipe" : tasks[task as keyof typeof tasks];
    const size = JSON.stringify(index).length;
    expect(compactTaskHints(index, resolve, size + 1)).toBe(index);
    const result = compactTaskHints(index, resolve, size);
    expect(result.tasks).toEqual({ ...tasks, "floor area": "floor area" });
    expect(JSON.stringify(result).length).toBeLessThan(size);
    expect(index.tasks["floor area"]).toBe("Floor and room area");
    const larger = { ...index, examples: ["a".repeat(110)] };
    const extended = compactTaskHints(larger, resolve, size);
    expect(extended.tasks).toEqual({ ...result.tasks, "phase review": "phase review" });
    expect(JSON.stringify(extended).length).toBeLessThan(size);
    const crowded = compactTaskHints({ ...index, examples: ["a".repeat(120)] }, resolve, size);
    expect(crowded.tasks).toEqual({ ...extended.tasks, ducts: "ducts" });
    expect(JSON.stringify(crowded).length).toBeLessThan(size);
  });

  it("accounts for escapes, commas, cursor digits and final null at the strict page limit", () => {
    const examples = ['a"b', "c\nd", "x\\y", ...Array.from({ length: 100 }, (_, i) => `entry-${i}`)];
    const inputs = examples.map(name => ({ name }));
    for (const kept of [1, 2, 3, 9, 10, 99, 100, examples.length]) {
      const expected = { count: inputs.length, examples: examples.slice(0, kept), next_offset: kept === inputs.length ? null : kept };
      const exact = JSON.stringify(expected).length;
      expect(examplePage(inputs, 0, {}, exact + 1)).toEqual(expected);
      if (kept === 1) expect(() => examplePage(inputs, 0, {}, exact)).toThrow(/budget/);
      else expect(examplePage(inputs, 0, {}, exact).examples).toEqual(examples.slice(0, kept - 1));
    }
    expect(examplePage([])).toEqual({ count: 0, examples: [], next_offset: null });
  });

  it("lists and reads hundreds of new examples over MCP, including a real example named list", async () => {
    const c = await connect(localHost());
    // This suite has its own module registry. Restore the original catalog even on failure.
    const catalog = KIT_EXAMPLES as (typeof KIT_EXAMPLES)[number][];
    const original = catalog.length;
    try {
      const { tools } = await c.listTools();
      expect(tools.find(t => t.name === "bim_script_reference")?.inputSchema.properties?.examples).toMatchObject({ const: "list" });
      const before = await c.call("bim_script_reference", {});
      for (let i = 0; i < 500; i++) {
        const name = i === 1 ? 'quote"and\\slash' : i ? `additional-example-${i}-${"x".repeat(40)}` : "list";
        catalog.push({ ...catalog[0]!, name, title: `Example ${i}`, source: `// ${name}` });
      }
      const index = await c.call("bim_script_reference", {});
      assertBudget("Expanded catalog", indexBudget(index));
      expect(index).toEqual({ ...before, examples: { ...before.examples as Body, count: catalog.length } });
      await expectEveryExampleReachable(c, index);
      const typo = await c.callRaw("bim_script_reference", { example: "no-such-example" });
      expect(typo.length).toBeLessThan(7000);
      const first = JSON.parse(typo);
      expect(first).toMatchObject({ found: false, next_offset: first.examples.length, count: catalog.length });
      expect(first.examples).toEqual(catalog.slice(0, first.next_offset).map(e => e.name));
      const next = await c.call("bim_script_reference", { examples: "list", offset: first.next_offset });
      expect((next.examples as string[])[0]).toBe(catalog[first.next_offset]!.name);
      for (const extra of [{ offset: catalog.length }, { offset: -1 }, { example: "list" }, { search: "wall" }, { library: "list" }]) {
        expect(await c.call("bim_script_reference", { examples: "list", ...extra })).toMatchObject({ isError: true });
      }
    } finally {
      catalog.length = original;
      await c.close();
    }
  });

  it("retains the reason scripts are blocked, every example and every task topic within the index budget", async () => {
    const c = await connect(localHost({ scripts: false }));
    try {
      const index = await c.call("bim_script_reference", {});
      assertBudget("Reference index", indexBudget(index));
      expect(index.script_machine).toMatchObject({ ready: false, message: expect.stringContaining("--no-scripts") });
      await expectEveryExampleReachable(c, index);
      const tasks = index.tasks as Record<string, string>;
      const recipes = Object.fromEntries(allKitRecipes().map((r) => [r.task, r.name]));
      expect(Object.keys(tasks)).toEqual(Object.keys(recipes));
      for (const [task, topic] of Object.entries(tasks)) {
        expect(await c.call("bim_script_reference", { topic })).toMatchObject({ name: recipes[task] });
      }
    } finally {
      await c.close();
    }
  });

  it("the reference index is short and read once; the rest is fetched one piece at a time", async () => {
    const c = await connect(localHost());
    const index = await c.call("bim_script_reference", {});
    assertBudget("Reference index", indexBudget(index));
    expect(index).not.toHaveProperty("part_definition");
    expect(index).not.toHaveProperty("recipes");
    expect(JSON.stringify(index)).not.toContain("export default defineScript({\\n");
    // A new recipe must not shadow the existing task in direct topic lookup.
    for (const [task, name] of [["one-line", "One-line diagram"], ["transformer bond", "Transformer secondary grounding on a live one-line"]] as const) {
      expect(index.tasks).toHaveProperty(task, name);
      expect(await c.call("bim_script_reference", { topic: task })).toMatchObject({ name });
    }
    await expectEveryExampleReachable(c, index);
    const examples = (index.examples as { featured: string[] }).featured;
    expect(examples).toContain("rooftop-unit");
    for (const [i, name] of FEATURED_EXAMPLES.entries()) {
      const { title } = KIT_EXAMPLES.find(x => x.name === name)!;
      expect(examples[i]).toBe(title.toLowerCase() === name.replaceAll("-", " ") ? name : name + ": " + title);
    }
    // Both examples arrived independently. Each must remain discoverable after compacting topic hints.
    for (const name of ["linked-wall-receptacle", "opening-effective-sill"]) {
      const full = await c.call("bim_script_reference", { example: name });
      expect(full).toMatchObject({ example: name, source: expect.stringContaining("defineScript") });
    }
    // The compact index title and the old sheet title should both find the example.
    for (const search of ["mechanical details", "mechanical details sheet"]) {
      const result = await c.call("bim_script_reference", { search });
      expect(result.hits).toContainEqual(expect.objectContaining({ kind: "example", name: "mechanical-details" }));
    }
    const featured = KIT_EXAMPLES.find((x) => x.name === "rooftop-unit");
    if (!featured) throw new Error("Missing named sample.");
    const fullExample = await c.call("bim_script_reference", { example: featured.name });
    expect(fullExample).toMatchObject({ example: featured.name, title: featured.title, builds: featured.builds, source: featured.source });
    const foundation = await c.call("bim_script_reference", { example: "piles-and-pile-caps" });
    expect(foundation).toMatchObject({
      example: "piles-and-pile-caps", source: expect.stringContaining("building.pile("),
    });
    // Top-level kit lines summarize every namespace dynamically ("routes (20): duct, ..."), O(namespaces).
    expect(index.kit).toEqual(expect.arrayContaining([expect.stringMatching(/^routes \(\d+\): /), expect.stringMatching(/^documents \(\d+\): /)]));
    // A compact namespace still advertises a real topic or function.
    // All top-level names stay available even with no namespace.
    for (const [i, entry] of kitNamespaceCatalog(1).entries()) {
      const allowed = [formatKitNamespaceLine(entry), ...entry.names.map((name) => formatKitNamespaceLine({ ...entry, topics: [name] }))];
      expect(allowed).toContain((index.kit as string[])[i]);
    }
    expect(String(index.send_once)).toContain("script_id");

    // Progressive namespace drill-down: large namespaces return compact name+summary; namespace+search narrows to full examples.
    expect(index.kit).toEqual(expect.arrayContaining([expect.stringMatching(/^acoustics \(\d+\): /)]));
    const acoustics = await c.call("bim_script_reference", { namespace: "acoustics" });
    expect((acoustics.functions as { name: string }[]).map((f) => f.name)).toEqual(
      expect.arrayContaining(["acoustics.panel", "acoustics.schedule", "acoustics.takeoff", "acoustics.response", "acoustics.paths", "acoustics.listeningMap"]),
    );
    const treatment = await c.call("bim_script_reference", { example: "acoustic-treatment" });
    expect(treatment).toMatchObject({ example: "acoustic-treatment", source: expect.stringContaining("acoustics.panel") });
    const reflection = await c.call("bim_script_reference", { example: "reflection-paths" });
    expect(reflection).toMatchObject({ example: "reflection-paths", source: expect.stringContaining("acoustics.listeningMap") });

    const routesNs = await c.call("bim_script_reference", { namespace: "routes" });
    expect(routesNs).toMatchObject({ namespace: "routes", compact: true });
    expect(String(routesNs.read_more)).toContain('topic: "<name>"');
    expect((routesNs.functions as { name: string; summary?: string; example?: string }[]).some((f) => f.name === "routes.along" && typeof f.summary === "string" && f.example === undefined)).toBe(true);

    const docsNs = await c.call("bim_script_reference", { namespace: "documents" });
    expect(docsNs).toMatchObject({ namespace: "documents", compact: true });
    expect(JSON.stringify(docsNs).length).toBeLessThan(45_000);

    const docsUnderlay = await c.call("bim_script_reference", { namespace: "documents", search: "underlay" });
    expect(docsUnderlay).toMatchObject({ namespace: "documents", search: "underlay", compact: false });
    expect((docsUnderlay.functions as { name: string; example?: string }[]).length).toBeGreaterThan(0);
    expect((docsUnderlay.functions as { name: string; example?: string }[]).every((f) => typeof f.example === "string")).toBe(true);

    const missingNs = await c.call("bim_script_reference", { namespace: "documnts" });
    expect(missingNs).toMatchObject({
      found: false,
      namespace: "documnts",
      namespaces: expect.arrayContaining(["documents", "routes", "building"]),
      did_you_mean: expect.arrayContaining(["documents"]),
    });
    expect(missingNs.namespaces).not.toContain("0");

    const search = await c.call("bim_script_reference", { search: "walls" });
    const hits = search.hits as { kind: string; name: string; example?: string; read?: string }[];
    const heavy = hits.filter((h) => h.kind === "function" || h.kind === "recipe");
    expect(heavy.length).toBeGreaterThan(2);
    expect(heavy.filter((h) => h.example !== undefined)).toHaveLength(2);
    const brief = heavy.find((h) => h.example === undefined);
    expect(brief?.read).toBe(`bim_script_reference({ topic: "${brief?.name ?? ""}" })`);

    const whole = await c.call("bim_script_reference", { topic: brief?.name ?? "" });
    expect(whole).toMatchObject({ name: brief?.name, example: expect.stringContaining("defineScript") });
    const sending = await c.call("bim_script_reference", { topic: "sending scripts" });
    expect(sending).toMatchObject({ name: "Sending scripts", forms: expect.arrayContaining([expect.stringContaining("replace: [{ old, new }]")]) });
    const missingTopic = await c.call("bim_script_reference", { topic: "no such thing at all" });
    expect(missingTopic).toMatchObject({ found: false, topic: "no such thing at all", message: expect.stringContaining("No function or recipe named") });
    expect(missingTopic.isError).toBeUndefined();

    const missingExample = await c.call("bim_script_reference", { example: "no-such-example" });
    expect(missingExample).toMatchObject({ found: false, example: "no-such-example", examples: expect.arrayContaining(["rooftop-unit"]) });
    expect(missingExample.isError).toBeUndefined();

    const missingLibrary = await c.call("bim_script_reference", { library: "read", key: "missing.script" });
    expect(missingLibrary).toMatchObject({ found: false, key: "missing.script", message: expect.stringContaining("No script missing.script") });
    expect(missingLibrary.isError).toBeUndefined();

    const missingCommand = await c.call("bim_script_reference", { command: "add_sheet_note" });
    expect(missingCommand).toMatchObject({
      found: false,
      command: "add_sheet_note",
      near_commands: expect.arrayContaining(["create_text_note"]),
      near_topics: expect.arrayContaining(["drafting.note"]),
      message: expect.stringContaining("create_text_note"),
    });
    expect(missingCommand.isError).toBeUndefined();

    const missingDeleteViewport = await c.call("bim_script_reference", { command: "delete_viewport" });
    expect(missingDeleteViewport).toMatchObject({
      found: false,
      near_commands: expect.arrayContaining(["remove_viewport"]),
    });
    expect(missingDeleteViewport.near_commands).not.toContain("delete_catalog_entry");
    expect(missingDeleteViewport.isError).toBeUndefined();

    const missingScheduleCell = await c.call("bim_script_reference", { command: "set_schedule_cell" });
    expect(missingScheduleCell).toMatchObject({
      found: false,
      near_commands: expect.arrayContaining(["edit_schedule"]),
    });
    expect(missingScheduleCell.isError).toBeUndefined();

    const command = await c.call("bim_script_reference", { command: "create_level" });
    const fields = command.fields as string[];
    expect(fields.length).toBeGreaterThan(0);
    if (!fields.some((f) => f.includes("{…}") || /: unknown\b/.test(f))) {
      expect(command).not.toHaveProperty("schema");
      expect(command).not.toHaveProperty("type_shape");
    }

    // Wire-size context budget: index & nested command shapes serialize compactly and never dump raw JSON Schema.
    const indexWire = await c.callRaw("bim_script_reference", {});
    expect(indexWire.length).toBeLessThan(10_000);
    expect(indexWire).not.toContain("\n  ");

    const nestedWire = await c.callRaw("bim_script_reference", { command: "route_run" });
    expect(nestedWire.length).toBeLessThan(5_000);
    const nestedParsed = JSON.parse(nestedWire) as Body;
    expect(nestedParsed).not.toHaveProperty("schema");
    expect(typeof nestedParsed.type_shape).toBe("string");
    await c.close();

    const none = await connect({ ...localHost(), previews: undefined });
    expect(await none.call("bim_script_reference", {})).not.toHaveProperty("send_once");
    await none.close();
  });
});
