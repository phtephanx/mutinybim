/**
 * @jest-environment node
 *
 * #447 end to end: the local tool server started with an opt-in list, a
 * model that pins the listed add-on in its settings only, and a script sent
 * to bim_run_script. The run's slice names the add-on, the runner child loads
 * it, and the script reaches its read. The same model without the pin is
 * refused in the words a script gets for a read its model doesn't have.
 *
 * A test can't put a package on disk, so the listed name is a module mock of
 * the synthetic fixture for the host's import, and the runner child carries
 * the same fixture file (the builds' own probe and loader run as usual).
 * Everything else is the real CLI, model access, slice and runner.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { OPT_IN_ADDONS_ENV } from "@permitzip/bim-kernel/packs";
import { OPT_IN_EXAMPLE_SOURCES } from "../../bim-script/src/examples.generated";
import { parseArgs, startCli, type CliOptions, type CliTransportOverrides, type Started } from "../src/cli";
import { declaredReads } from "../src/examples";
import { startInMemoryModelServer, type LocalModelServer } from "../src/local/model-server";

const LISTED = "bim-pack-optintest";

jest.mock("bim-pack-optintest", () => jest.requireActual("../../bim-script-runner/__tests__/fixtures/opt-in-showcase"), { virtual: true });
jest.mock("@permitzip/bim-script-runner/local", () => {
  const actual = jest.requireActual("@permitzip/bim-script-runner/local");
  class CarryingFixture extends actual.LocalScriptRunner {
    constructor(options: Record<string, unknown>) {
      super({ ...options, optInAddOns: ["./packages/bim-script-runner/__tests__/fixtures/opt-in-showcase.ts"] });
    }
  }
  return { ...actual, LocalScriptRunner: CarryingFixture };
});

const PIN = { id: "optintest", version: "0.1.0" };
const READ_SCRIPT = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.report("reads", ctx.reads().map((r) => r.id).filter((id) => id.startsWith("optintest.")));
    ctx.report("answer", ctx.read("optintest.answer"));
  },
});
`;

function level(modelId: string, packs: readonly { id: string; version: string }[]): ModelState {
  const empty: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, packs: [...packs] } };
  const made = executeCommand(empty, { type: "create_level", levelId: "level-1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(made.error.message);
  return { ...made.model, revision: 0 as ModelState["revision"] };
}

type RunBody = { status?: string; code?: string; message?: string; report?: { label: string; value: unknown }[] };

describe("an opt-in add-on through bim_run_script", () => {
  const client = new Client({ name: "opt-in-run", version: "1" });
  let models: LocalModelServer;
  let cli: Started;
  let listBefore: string | undefined;

  beforeAll(async () => {
    listBefore = process.env[OPT_IN_ADDONS_ENV];
    process.env[OPT_IN_ADDONS_ENV] = LISTED;
    const transportsOverride: CliTransportOverrides = {
      serveStdio: async (make) => {
        const mcp = make();
        const [a, b] = InMemoryTransport.createLinkedPair();
        await Promise.all([client.connect(a), mcp.connect(b)]);
        return mcp;
      },
    };
    models = startInMemoryModelServer({ seededModelsOnly: true });
    cli = await startCli(parseArgs(["--approve", "auto"]) as CliOptions, process.cwd(), undefined, { server: models, where: "a test model server" }, transportsOverride);
    await models.seed(level("pinned", [PIN]));
    await models.seed(level("unpinned", []));
    await models.seed(level("other-version", [{ ...PIN, version: "0.2.0" }]));
  }, 60_000);

  afterAll(async () => {
    await client.close();
    await cli.close();
    if (listBefore === undefined) delete process.env[OPT_IN_ADDONS_ENV];
    else process.env[OPT_IN_ADDONS_ENV] = listBefore;
  });

  async function run(modelId: string, source = READ_SCRIPT, reads: unknown = { levels: true }): Promise<RunBody> {
    const result = (await client.callTool({ name: "bim_run_script", arguments: { model_id: modelId, script: { reads, source } } })) as { content: { text: string }[] };
    const text = result.content[0]?.text ?? "";
    return text.trimStart().startsWith("{") ? (JSON.parse(text) as RunBody) : { message: text };
  }

  it("a model that pins the listed add-on in its settings reaches the add-on's read", async () => {
    const body = await run("pinned");
    expect(body.report).toEqual([
      { label: "reads", value: ["optintest.answer", "optintest.showcase_commands"] },
      { label: "answer", value: { name: "Opt-in level", elements: 1 } },
    ]);
  }, 120_000);

  it("the example the reference serves for the add-on's Showcase read uses the pinned model’s actual level", async () => {
    const topic = (await client.callTool({ name: "bim_script_reference", arguments: { target_add_ons: ["optintest"], topic: "optintest.showcase_commands" } })) as { content: { text: string }[] };
    const { example } = JSON.parse(topic.content[0]?.text ?? "{}") as { example?: string };
    expect(example).toBe(OPT_IN_EXAMPLE_SOURCES.showcase);
    const body = await run("pinned", example, declaredReads(example ?? ""));
    expect(body.report).toEqual([{ label: "Proposed Showcase edits", value: { read: "optintest.showcase_commands", commands: ["create_sheet"] } }]);
    // Without the pin there is no such read, so the example proposes nothing.
    expect((await run("unpinned", example, declaredReads(example ?? ""))).report ?? []).toEqual([]);
  }, 120_000);

  function switchOnSource(packId: string, version: string): string {
    const source = READ_SCRIPT.replace(/run\(ctx\) \{[\s\S]*\n  \},/, `run(ctx) {\n    ctx.edit({ type: "set_model_addon", packId: "${packId}", version: "${version}", on: true });\n  },`);
    expect(source).toContain("set_model_addon");
    return source;
  }

  // The runner child has no host add-on list: the kernel's "isn't installed on this server" wasn't true here.
  it("a script that switches the add-on on is refused in the child, in words that are true", async () => {
    const source = switchOnSource("optintest", "0.1.0");
    const unpinned = await run("unpinned", source);
    expect(unpinned.message).toContain("a script can't switch an add-on on, and optintest 0.1.0 isn't one of this model's add-ons");
    expect(unpinned.message).not.toContain("isn't installed on this server");
    expect((await run("pinned", source)).message).toContain("optintest 0.1.0 is already one of this model's add-ons, and a script can't switch add-ons on");
  }, 120_000);

  // Neither this server nor its script machine has that add-on: there the kernel's words are the true ones.
  it("a script that switches on an add-on the server doesn't have keeps the kernel's words in the child", async () => {
    const body = await run("unpinned", switchOnSource("elsewhere", "1.0.0"));
    expect(body.message).toContain("elsewhere 1.0.0 isn't installed on this server, so it can't be switched on. Settings › MutinyBIM library › Add-ons lists what is installed");
    expect(body.message).not.toContain("a script can't switch");
  }, 120_000);

  it("the unpinned model is refused in the existing words", async () => {
    const body = await run("unpinned");
    expect(body).toMatchObject({ code: "script_error" });
    expect(body.message).toContain('No add-on read "optintest.answer" on this model. ctx.reads() lists them.');
  }, 120_000);

  // A model that pins a version this server doesn't have runs without it: the words say the server lacks it, not the model.
  it("a model pinning a version the server doesn't have is told the server lacks it", async () => {
    const body = await run("other-version");
    expect(body).toMatchObject({ code: "script_error" });
    expect(body.message).toContain('No add-on read "optintest.answer" here: this model pins optintest 0.2.0, which this server doesn\'t have, so the model runs without it.');
    expect(body.message).not.toContain("on this model");
  }, 120_000);

  // A settings pin stays when the model switches the add-on off: there the server has it, and the words say it's switched off.
  it("a model that pins the add-on but switched it off is told it's switched off, not missing", async () => {
    const pinned = level("switched-off", [PIN]);
    const off = withUpgradePolicy(() => true, () => executeCommand(pinned, { type: "set_model_addon", packId: PIN.id, version: PIN.version, on: false }));
    if (!off.ok) throw new Error(off.error.message);
    await models.seed({ ...off.model, revision: 0 as ModelState["revision"] });
    const body = await run("switched-off");
    expect(body).toMatchObject({ code: "script_error" });
    expect(body.message).toContain('No add-on read "optintest.answer" here: optintest 0.1.0 is on this server but switched off for this model');
    expect(body.message).not.toContain("doesn't have");
  }, 120_000);

  it("a model pinning an add-on the server has nowhere is told the same", async () => {
    await models.seed(level("elsewhere-pinned", [{ id: "elsewhere", version: "1.0.0" }]));
    const body = await run("elsewhere-pinned", READ_SCRIPT.replace(/optintest\./g, "elsewhere."));
    expect(body).toMatchObject({ code: "script_error" });
    expect(body.message).toContain('No add-on read "elsewhere.answer" here: this model pins elsewhere 1.0.0, which this server doesn\'t have');
  }, 120_000);
});
