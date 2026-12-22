/**
 * @jest-environment node
 *
 * bim_check_output says what bim_run_script would refuse before its code
 * matters, in the run's own words, so an agent doesn't spend a preview to
 * find out: the declared parameters (a "string" type, choices written as
 * plain strings, a missing label), a default outside its choices and, on a
 * strict-provenance model, an edit with no Storybook note. ctx.params, which
 * doesn't exist, is a warning. A valid script still checks ok and previews.
 *
 * Driven the way an outside agent drives it: an MCP client on the open tool
 * server, the open local host, an in-memory model server and the real local
 * script runner.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;
type Finding = { line: number; rule: string; message: string };

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const script = (params: string, body: string) =>
  ['import { defineScript, building, units } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', "  reads: { levels: true },", `  parameters: ${params},`, "  run(ctx, values) {", body, "  },", "});", ""].join("\n");

const READS = { levels: true };
const CREATE_LEVEL = '    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 });';

/** The run's words without the "The script stopped: Line 2: " it puts in front. */
const runWords = (message: unknown) => String(message).replace(/^The script stopped: (?:Line \d+: )?/, "");

describe("bim_check_output refuses what bim_run_script refuses, in the same words", () => {
  let models: LocalModelServer;
  let call: (name: string, args: Body) => Promise<Body>;
  let close: () => Promise<void>;
  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    const base = starterModel("strict");
    await models.seed({ ...base, settings: { ...base.settings, strictProvenance: true } });
    await models.seed(starterModel("open"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "check-run-parity", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    call = async (name, args) => bodyOf(await client.callTool({ name, arguments: args }));
    close = () => client.close();
  });
  afterAll(async () => {
    await close();
    models.close();
  });

  const check = (model: string, source: string) => call("bim_check_output", { project_id: "local", model_id: model, script: { source, reads: READS } });
  const run = (model: string, source: string) => call("bim_run_script", { project_id: "local", model_id: model, script: { source, reads: READS } });

  it.each([
    ["a parameter typed \"string\" with no label", script('{ name: { type: "string", default: "x" } }', '    ctx.report("n", values.name);'), "parameters", /parameters\.name\.type is "string".*Use type: "text" for words\. It also needs a label/],
    ["choices written as plain strings", script('{ mode: { type: "choice", label: "Mode", choices: ["a", "b"], default: "a" } }', '    ctx.report("n", values.mode);'), "parameters", /parameters\.mode\.choices\.0 is "a"; each choice is an object with a value and a label/],
    ["a default that isn't one of its choices", script('{ mode: { type: "choice", label: "Mode", choices: [{ value: "a", label: "A" }], default: "c" } }', '    ctx.report("n", values.mode);'), "parameters", /^Mode \(mode\) must be one of a\.$/],
    ["an edit with no Storybook note on a strict-provenance model", script("{}", CREATE_LEVEL), "provenance", /^Strict provenance is enabled: scripts that modify the model must update the Storybook/],
  ])("%s: check has_issues with the run's words, before the run", async (_what, source, rule, words) => {
    const before = await models.head("strict");
    const checked = await check("strict", source);
    expect(checked.status).toBe("has_issues");
    // A check with findings never says to run the script; its next is the fix (the kit's next convention).
    expect(String(checked.next ?? "")).not.toMatch(/^Run it with bim_run_script/);
    const findings = checked.findings as Finding[];
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule, message: expect.stringMatching(words) });
    const ran = await run("strict", source);
    expect(ran).toMatchObject({ status: "stopped", code: "script_error", nothing_changed: true });
    expect(findings[0]!.message).toBe(runWords(ran.message));
    expect(await models.head("strict")).toEqual(before);
  }, 180_000);

  it("the same edit with no note checks ok and previews on a model without strict provenance", async () => {
    const source = script("{}", CREATE_LEVEL);
    expect(await check("open", source)).toMatchObject({ status: "ok", findings: [] });
    expect(await run("open", source)).toMatchObject({ status: "previewed" });
  }, 180_000);

  it("a kit call that may only read gets a warning on a strict model, not a refusal", async () => {
    const checked = await check("strict", script("{}", '    const site = building.siteLocation(ctx);\n    ctx.report("site", site.trueNorthDeg);'));
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    expect(checked.warnings).toEqual([expect.objectContaining({ line: 7, rule: "provenance", message: expect.stringMatching(/^Strict provenance is enabled: .*if line 7 edits the model, the run stops with these words/) })]);
  }, 180_000);

  it("ctx.params is a warning that names run(ctx, values); the run stops on it", async () => {
    const source = script('{ n: { type: "number", label: "N", default: 2 } }', '    ctx.report("n", ctx.params.n);');
    const checked = await check("open", source);
    expect(checked.status).toBe("ok");
    expect(checked.warnings).toEqual([{ line: 7, rule: "parameters", message: "Line 7 reads ctx.params, which is undefined: the script context has no parameters. A script's parameter values arrive as run's second argument: run(ctx, values) { ... values.width ... }.", next: "run(ctx, values) { ... values.<name> ... }" }]);
    expect(await run("open", source)).toMatchObject({ status: "stopped", message: expect.stringContaining("Line 7:") });
  }, 180_000);

  it("the script-parameters example checks clean and previews on the strict model", async () => {
    const source = KIT_EXAMPLE_SOURCES["script-parameters"] ?? "";
    const checked = await check("strict", source);
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    expect(checked).not.toHaveProperty("warnings");
    const ran = await run("strict", source);
    expect(ran).toMatchObject({ status: "previewed" });
    expect(JSON.stringify(ran.report)).toContain('"name":"Parameter demo level"');
  }, 180_000);

  it("the bim_script_reference entry for defineScript says where parameter values arrive", async () => {
    const entry = await call("bim_script_reference", { topic: "defineScript" });
    expect(JSON.stringify(entry)).toContain("`ctx.params` and `ctx.parameters` are undefined");
    expect(JSON.stringify(entry)).toContain("run(ctx, values)");
  }, 60_000);
});
