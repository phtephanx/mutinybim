/**
 * @jest-environment node
 *
 * Pure script source-inspection primitives (lines, grep with ReDoS guard,
 * error line extraction, ±5-line error / replace-failure excerpts) and their
 * wiring into bim_script_reference, bim_run_script, and bim_check_output.
 */
import { assertBudget, toolBudget } from "../scripts/budgets";
import { resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { scriptItemSchema } from "@permitzip/bim-library";
import type { ScriptRunRequest, ScriptRunResult } from "@permitzip/bim-script";
import {
  CORE_TOOL_BUDGET,
  CORE_TOOLS,
  PROJECT_SCHEMAS,
  registerBimCoreTools,
  LOCAL_SCHEMAS,
  MAX_GREP_MATCHES,
  MAX_SLICE_LINES,
  buildLineExcerpt,
  buildReplaceFailedExcerpt,
  createBimToolServer,
  extractErrorLineNumber,
  formatNumberedLines,
  grepScriptSource,
  isSafeRegexPattern,
  sliceScriptSource,
  type BimToolHost,
} from "@permitzip/bim-mcp";
import {
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalHostOptions,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

const OUTPUT = {
  kind: "edits",
  label: "One new level",
  steps: 1,
  batches: [
    {
      type: "batch_edits",
      label: "One new level",
      commands: [{ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 }],
    },
  ],
};

function makeLongScript(extraLines: number): string {
  const lines: string[] = [
    'import { defineScript } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: { levels: true },",
    "  parameters: {},",
    "  run(ctx) {",
  ];
  for (let i = 1; i <= extraLines; i++) {
    lines.push(`    const step${i} = ${i * 100}; // elevation marker ${i}`);
  }
  lines.push('    ctx.report("done", true);');
  lines.push("  },");
  lines.push("});");
  return lines.join("\n");
}

type Body = Record<string, unknown>;
type Answer = Body & { readonly isError?: boolean };

const fixedRunner = {
  id: "fixed-inspect",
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

describe("source-inspect primitives", () => {
  it("formatNumberedLines formats 1-indexed `12| ...` lines", () => {
    expect(formatNumberedLines(["alpha", "beta", "gamma"], 12)).toBe("12| alpha\n13| beta\n14| gamma");
    expect(formatNumberedLines([], 1)).toBe("");
  });

  it("sliceScriptSource returns bounded 1-indexed slices capped at 120 lines", () => {
    const src = Array.from({ length: 200 }, (_, i) => `line-${i + 1}`).join("\n");

    const first = sliceScriptSource(src, { start: 1 });
    expect(first.total_lines).toBe(200);
    expect(first.start).toBe(1);
    expect(first.end).toBe(MAX_SLICE_LINES);
    expect(first.truncated).toBe(true);
    expect(first.content.startsWith("1| line-1\n")).toBe(true);
    expect(first.content.endsWith("120| line-120")).toBe(true);

    const exact = sliceScriptSource(src, { start: 10, end: 15 });
    expect(exact.start).toBe(10);
    expect(exact.end).toBe(15);
    expect(exact.truncated).toBe(false);
    expect(exact.content).toBe(
      "10| line-10\n11| line-11\n12| line-12\n13| line-13\n14| line-14\n15| line-15",
    );

    const overCap = sliceScriptSource(src, { start: 20, end: 180 });
    expect(overCap.start).toBe(20);
    expect(overCap.end).toBe(139);
    expect(overCap.truncated).toBe(true);

    const pastEnd = sliceScriptSource(src, { start: 250 });
    expect(pastEnd).toEqual({ total_lines: 200, start: 250, end: 200, truncated: false, content: "" });

    const empty = sliceScriptSource("", { start: 1 });
    expect(empty).toEqual({ total_lines: 0, start: 1, end: 0, truncated: false, content: "" });

    const crlf = sliceScriptSource("a\r\nb\r\nc", { start: 1, end: 3 });
    expect(crlf.content).toBe("1| a\n2| b\n3| c");
  });

  it("grepScriptSource merges context hunks, caps context at 5, and caps matches at 30", () => {
    const lines = Array.from({ length: 80 }, (_, i) => {
      const n = i + 1;
      if (n === 5 || n === 7) return `const hit = ${n}; // elevationMm`;
      if (n === 30) return `const farHit = ${n}; // elevationMm`;
      return `const filler${n} = ${n};`;
    });
    const src = lines.join("\n");

    const res = grepScriptSource(src, "elevationMm", 2);
    expect(res.mode).toBe("regex");
    expect(res.total_lines).toBe(80);
    expect(res.match_count).toBe(3);
    expect(res.shown_matches).toBe(3);
    expect(res.truncated).toBe(false);
    // Lines 5 and 7 merge into one hunk (3..9); line 30 is a second hunk (28..32)
    expect(res.hunks).toHaveLength(2);
    expect(res.hunks[0]).toMatchObject({ start: 3, end: 9, match_lines: [5, 7] });
    expect(res.hunks[1]).toMatchObject({ start: 28, end: 32, match_lines: [30] });
    expect(res.content).toContain("> 5| const hit = 5; // elevationMm");
    expect(res.content).toContain("  6| const filler6 = 6;");
    expect(res.content).toContain("\n--\n");

    // Context > 5 is clamped to 5
    const clamped = grepScriptSource(src, "farHit", 99);
    expect(clamped.hunks[0]).toMatchObject({ start: 25, end: 35 });

    // >30 matches are capped cleanly
    const many = Array.from({ length: 50 }, (_, i) => `matchLine ${i + 1}`).join("\n");
    const capped = grepScriptSource(many, "matchLine", 0);
    expect(capped.match_count).toBe(50);
    expect(capped.shown_matches).toBe(MAX_GREP_MATCHES);
    expect(capped.truncated).toBe(true);
  });

  it("grepScriptSource guards against ReDoS patterns and invalid regexes by falling back to literal", () => {
    expect(isSafeRegexPattern("elevationMm:\\s*\\d+")).toBe(true);
    expect(isSafeRegexPattern("create_level|create_wall")).toBe(true);
    expect(isSafeRegexPattern("(a+)+$")).toBe(false);
    expect(isSafeRegexPattern("(a|aa)+")).toBe(false);
    expect(isSafeRegexPattern("([a-z]+)*")).toBe(false);
    expect(isSafeRegexPattern("(a)\\1+")).toBe(false);
    expect(isSafeRegexPattern("(?=a+)+")).toBe(false);
    expect(isSafeRegexPattern("a{500}")).toBe(false);
    expect(isSafeRegexPattern("a".repeat(201))).toBe(false);

    const evilLine = `${"a".repeat(5_000)}!`;
    const started = Date.now();
    const evilRes = grepScriptSource(evilLine, "(a+)+$");
    expect(Date.now() - started).toBeLessThan(250);
    expect(evilRes.mode).toBe("literal");
    expect(evilRes.match_count).toBe(0);

    // Invalid regex syntax (e.g. code snippet with unmatched `(`) falls back cleanly to literal
    const snippet = 'ctx.edit({ type: "create_level", elevationMm: 4000 });';
    const lit = grepScriptSource(snippet, "ctx.edit({");
    expect(lit.mode).toBe("literal");
    expect(lit.match_count).toBe(1);
    expect(lit.content).toContain("> 1| ctx.edit({");
  });

  it("extractErrorLineNumber handles Line N:, line N, file:N:C, and :N:C without matching timestamps", () => {
    expect(extractErrorLineNumber("The script stopped: Line 23: Step 1 was refused")).toBe(23);
    expect(extractErrorLineNumber("SyntaxError on line 7 of script")).toBe(7);
    expect(extractErrorLineNumber("script.ts:42:5: Expected '}'")).toBe(42);
    expect(extractErrorLineNumber("at run (<anonymous>:19:11)")).toBe(19);
    expect(extractErrorLineNumber("error at :14:3 unexpected token")).toBe(14);
    expect(extractErrorLineNumber("Saved at 2026-12-05T12:34:56Z with no line number")).toBeNull();
    expect(extractErrorLineNumber("plain refusal without lines")).toBeNull();
  });

  it("buildLineExcerpt returns ±5-line numbered excerpts marking the target line", () => {
    const src = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join("\n");
    const ex = buildLineExcerpt(src, 23);
    expect(ex).not.toBeNull();
    expect(ex!.split("\n")).toHaveLength(11);
    expect(ex).toContain("  18| row 18");
    expect(ex).toContain("> 23| row 23");
    expect(ex).toContain("  28| row 28");

    const top = buildLineExcerpt(src, 2);
    expect(top!.startsWith("  1| row 1\n> 2| row 2")).toBe(true);
    expect(buildLineExcerpt(src, 41)).toContain("> 40| row 40");
    expect(buildLineExcerpt(src, 0)).toBeNull();
    expect(buildLineExcerpt(src, 100)).toBeNull();
  });

  it("buildReplaceFailedExcerpt handles ambiguous matches, best-candidate fallback, and top fallback", () => {
    const src = Array.from({ length: 30 }, (_, i) => {
      const n = i + 1;
      if (n === 4 || n === 22) return `  const targetVal = 400; // dup`;
      if (n === 15) return `  const elevationMm = 4000;`;
      return `  const line${n} = ${n};`;
    }).join("\n");

    const ambiguous = buildReplaceFailedExcerpt(src, "const targetVal = 400;", [4, 22], 2);
    expect(ambiguous).toContain("> 4|   const targetVal = 400; // dup");
    expect(ambiguous).toContain("> 22|   const targetVal = 400; // dup");
    expect(ambiguous).toContain("\n--\n");

    const bestMatch = buildReplaceFailedExcerpt(src, "const elevationMm = 400;", undefined, 2);
    expect(bestMatch).toContain("> 15|   const elevationMm = 4000;");

    const unrelated = buildReplaceFailedExcerpt(src, "completelyUnrelatedIdentifierXYZ", undefined, 2);
    expect(unrelated.startsWith("1|   const line1 = 1;")).toBe(true);
  });
});

describe("MCP tool integration: bim_script_reference, bim_run_script, bim_check_output", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    fixedRunner.runs.length = 0;
    fixedRunner.answer = null;
  });
  afterEach(() => models.close());

  const localHost = (options: Partial<LocalHostOptions> = {}) =>
    createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: fixedRunner, approve: "auto", ...options });

  async function connect(host: BimToolHost) {
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "source-inspect-test", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    return {
      listTools: () => c.listTools(),
      call: async (name: string, args: Body) => answerOf(await c.callTool({ name, arguments: args })),
      close: () => c.close(),
    };
  }

  it("bim_script_reference inspects kept scripts by script_id with default slice, lines, and grep", async () => {
    const host = localHost();
    const c = await connect(host);
    const longSource = makeLongScript(160);
    const checked = await c.call("bim_check_output", { script: { source: longSource } });
    const scriptId = String(checked.script_id);

    // Default read without lines/grep caps at 120 lines
    const defaultRead = await c.call("bim_script_reference", { script_id: scriptId });
    expect(defaultRead).toMatchObject({
      script_id: scriptId,
      start: 1,
      end: MAX_SLICE_LINES,
      truncated: true,
    });
    expect(String(defaultRead.content)).toContain("1| import { defineScript }");
    expect(String(defaultRead.content)).toContain("120| ");

    // Explicit line slice
    const sliced = await c.call("bim_script_reference", { script_id: scriptId, lines: { start: 130, end: 135 } });
    expect(sliced).toMatchObject({ script_id: scriptId, start: 130, end: 135, truncated: false });
    expect(String(sliced.content)).toContain("130| ");
    expect(String(sliced.content)).toContain("135| ");

    // Grep with context
    const grepped = await c.call("bim_script_reference", { script_id: scriptId, grep: "step150", context: 1 });
    expect(grepped).toMatchObject({ script_id: scriptId, match_count: 1, truncated: false });
    expect(String(grepped.content)).toContain("> 156|     const step150 = 15000;");
    expect(String(grepped.content)).toContain("  155| ");
    expect(String(grepped.content)).toContain("  157| ");

    // Owner isolation: another caller cannot inspect someone else's script_id
    const otherHost: BimToolHost = { ...localHost({ person: "other-person" }), previews: host.previews };
    const other = await connect(otherHost);
    const denied = await other.call("bim_script_reference", { script_id: scriptId, lines: { start: 1, end: 5 } });
    expect(denied).toMatchObject({ found: false, script_id: scriptId });
    await other.close();

    // Actionable errors for invalid combinations
    const missingTarget = await c.call("bim_script_reference", { lines: { start: 1, end: 10 } });
    expect(missingTarget.isError).toBe(true);
    expect(String(missingTarget.message)).toContain("script_id");

    const badRange = await c.call("bim_script_reference", { script_id: scriptId, lines: { start: 20, end: 10 } });
    expect(badRange.isError).toBe(true);

    const listWithGrep = await c.call("bim_script_reference", { library: "list", grep: "step" });
    expect(listWithGrep.isError).toBe(true);

    // Sending scripts topic mentions script_id inspection
    const sendingTopic = await c.call("bim_script_reference", { topic: "sending scripts" });
    expect(JSON.stringify(sendingTopic)).toContain("bim_script_reference");
    expect(JSON.stringify(sendingTopic)).toContain("script_id");

    await c.close();
  });

  it("bim_script_reference supports lines and grep on library: read while preserving backward-compatible full read", async () => {
    const host = localHost();
    const lib = await host.library(undefined);
    const savedSource = makeLongScript(15);
    const item = scriptItemSchema.parse({
      id: "demo.sample_script",
      revision: 1,
      key: "demo.sample_script",
      name: "Sample script",
      version: "1.0.0",
      language: "typescript",
      kit: ">=0.1.0",
      manifest: { kind: "layout", reads: { levels: true }, parameters: {} },
      source: savedSource,
      license: "Apache-2.0",
      authors: [host.author(undefined, lib.callerId)],
    });
    const saved = await lib.saveScript("firm", item);
    expect(saved.status).toBe("saved");

    const c = await connect(host);

    // Backward-compatible full read
    const full = await c.call("bim_script_reference", { library: "read", key: "demo.sample_script", version: "1.0.0" });
    expect(full.source).toBe(savedSource);

    // Sliced library read
    const sliced = await c.call("bim_script_reference", {
      library: "read",
      key: "demo.sample_script",
      version: "1.0.0",
      lines: { start: 7, end: 10 },
    });
    expect(sliced).toMatchObject({ key: "demo.sample_script", start: 7, end: 10, truncated: false });
    expect(String(sliced.content)).toContain("7|     const step1 = 100;");
    expect(sliced).not.toHaveProperty("source");

    // Grepped library read
    const grepped = await c.call("bim_script_reference", {
      library: "read",
      key: "demo.sample_script",
      grep: "step10",
      context: 1,
    });
    expect(grepped).toMatchObject({ key: "demo.sample_script", match_count: 1 });
    expect(String(grepped.content)).toContain("> 16|     const step10 = 1000;");

    await c.close();
  });

  it("bim_run_script attaches excerpts on replace failures and line-numbered script errors (but not runner_error)", async () => {
    const c = await connect(localHost());
    const source = makeLongScript(20);
    const preview = await c.call("bim_run_script", {
      model_id: "demo",
      script: { source, reads: { levels: true } },
    });
    const scriptId = String(preview.script_id);

    // Replace failure (missing text near a candidate line)
    const missing = await c.call("bim_run_script", {
      model_id: "demo",
      script: { id: scriptId, replace: [{ old: "const step12 = 120;", new: "const step12 = 999;" }] },
    });
    expect(missing).toMatchObject({ status: "refused", script_id: scriptId, nothing_changed: true });
    expect(String(missing.excerpt)).toContain("> 18|     const step12 = 1200;");
    expect(String(missing.fix_hint)).toContain(`bim_script_reference({ script_id: "${scriptId}"`);

    // Replace failure (ambiguous text)
    const ambiguous = await c.call("bim_run_script", {
      model_id: "demo",
      script: { id: scriptId, replace: [{ old: "elevation marker", new: "level marker" }] },
    });
    expect(ambiguous).toMatchObject({ status: "refused", script_id: scriptId, nothing_changed: true });
    expect(String(ambiguous.excerpt)).toContain("> 7| ");
    expect(String(ambiguous.fix_hint)).toContain("bim_script_reference");

    // Line-numbered script_error gets ±5-line excerpt + script_id + fix_hint
    fixedRunner.answer = { ok: false, code: "script_error", message: "Line 14: bad step value", ms: 2 };
    const errored = await c.call("bim_run_script", { model_id: "demo", script: { id: scriptId } });
    expect(errored).toMatchObject({ status: "stopped", code: "script_error", script_id: scriptId });
    expect(String(errored.excerpt)).toContain("> 14|     const step8 = 800;");
    expect(String(errored.excerpt)).toContain("  9| ");
    expect(String(errored.excerpt)).toContain("  19| ");
    expect(String(errored.fix_hint)).toContain(`bim_script_reference({ script_id: "${scriptId}"`);

    // Machine fault (runner_error) does NOT attach excerpt or fix_with
    fixedRunner.answer = { ok: false, code: "runner_error", message: "process exited 1 at line 14", ms: 2 };
    const machineFault = await c.call("bim_run_script", { model_id: "demo", script: { id: scriptId } });
    expect(machineFault).toMatchObject({ status: "stopped", code: "runner_error", script_id: scriptId });
    expect(machineFault).not.toHaveProperty("excerpt");
    expect(machineFault).not.toHaveProperty("fix_with");

    await c.close();
  });

  it("bim_check_output attaches excerpts on lint errors and replace failures", async () => {
    const c = await connect(localHost());
    const badSource = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      '    const forbiddenCall = fetch("https://example.com");',
      '    ctx.report("res", Boolean(forbiddenCall));',
      "  },",
      "});",
    ].join("\n");

    const checked = await c.call("bim_check_output", { script: { source: badSource, reads: { levels: true } } });
    expect(checked.status).toBe("has_issues");
    expect(typeof checked.script_id).toBe("string");
    expect(String(checked.excerpt)).toContain('> 7|     const forbiddenCall = fetch("https://example.com");');
    expect(String(checked.fix_hint)).toContain("bim_script_reference");

    // Replace failure inside bim_check_output also returns excerpt + fix_hint
    const badReplace = await c.call("bim_check_output", {
      script: { id: checked.script_id, replace: [{ old: 'const forbiddenCall = fetch("http://wrong");', new: "const forbiddenCall = null;" }] },
    });
    expect(badReplace.status).toBe("has_issues");
    expect(badReplace.script_id).toBe(checked.script_id);
    expect(String(badReplace.excerpt)).toContain('> 7|     const forbiddenCall = fetch("https://example.com");');
    expect(String(badReplace.fix_hint)).toContain("bim_script_reference");

    await c.close();
  });

  it("keeps project-hosted core registration within its 4,500 token allowance", async () => {
    // Project tools include the UUID constraints. Hosts count each tool's raw
    // schema, name and description before adding the transport envelope.
    const server = new McpServer({ name: "project-budget", version: "1" });
    const registration = jest.spyOn(server, "registerTool");
    try {
      registerBimCoreTools(server, localHost(), { schemas: PROJECT_SCHEMAS });
      type ToolCall = [string, { description?: string; inputSchema: z.ZodRawShape }, ...unknown[]];
      const calls: readonly ToolCall[] = registration.mock.calls;
      expect(calls).toHaveLength(CORE_TOOLS.length);
      const tokens = calls.reduce((sum, [name, config]) => {
        const schema = JSON.stringify(z.toJSONSchema(z.object(config.inputSchema)));
        return sum + Math.round((name.length + (config.description ?? "").length + schema.length) / 4);
      }, 0);
      expect(tokens).toBeLessThanOrEqual(4_500);
    } finally {
      registration.mockRestore();
      await server.close();
    }
  });

  it("stays within the 10-tool core budget and 4,300-token core schema cap", async () => {
    const c = await connect(localHost());
    const { tools } = await c.listTools();
    expect(tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
    assertBudget("Core tools", toolBudget(tools));
    await c.close();
  });
});
