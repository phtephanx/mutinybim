/**
 * @jest-environment node
 *
 * `--approve ask` asks the person on every apply, and the preview says so.
 *
 * A preview's `approval` is the result's risk tier: whether a host that
 * offers "Approve for this session" may cover it. It is not what this server
 * does at apply. `approval_asks` is: it comes from the same gate the apply
 * asks, so a low-risk `session_allowed` result on an ask-every-time server
 * reads `approval_asks: "every_time"`, and its apply still lands only after
 * the person approves, every time.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, approvalAsks, autoApproval, createBimToolServer, elicitationApproval, hostDecidedApproval, type ApprovalGate } from "@permitzip/bim-mcp";
import { parseArgs } from "../src/cli";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

function levelScript(n: number): string {
  return [
    'import { defineScript } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    "  reads: { levels: true },",
    "  parameters: {},",
    "  run(ctx) {",
    `    ctx.edit({ type: "create_level", levelId: "level-${n}", name: "Level ${n}", elevationMm: ${n * 4000} });`,
    "  },",
    "});",
    "",
  ].join("\n");
}

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

describe("approve-ask-preview: the preview says what this server asks, and --approve ask asks on every apply", () => {
  let models: LocalModelServer;

  beforeAll(() => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
  });
  afterAll(() => models.close());

  async function connect(opts: { approve?: "ask" | "auto"; approvals?: ApprovalGate; elicitation: boolean; answer?: () => "approve" | "decline"; asked?: string[] }): Promise<{ client: Client; call: (name: string, args: Body) => Promise<Body> }> {
    const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: opts.approve ?? "ask" });
    const host = opts.approvals ? { ...local, approvals: opts.approvals } : local;
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "approve-ask", version: "1.0.0" }, { capabilities: opts.elicitation ? { elicitation: {} } : {} });
    if (opts.elicitation) {
      client.setRequestHandler(ElicitRequestSchema, async (request) => {
        opts.asked?.push(request.params.message);
        return opts.answer?.() === "approve" ? { action: "accept", content: { approve: true } } : { action: "decline" };
      });
    }
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return { client, call: async (name, args) => bodyOf(await client.callTool({ name, arguments: args })) };
  }

  it("the CLI defaults to --approve ask and reads the flag", () => {
    expect(parseArgs([])).toMatchObject({ approve: "ask" });
    expect(parseArgs(["--approve", "ask"])).toMatchObject({ approve: "ask" });
    expect(parseArgs(["--approve", "auto"])).toMatchObject({ approve: "auto" });
    expect(parseArgs(["--approve", "session"])).toEqual({ error: expect.stringContaining("--approve is ask or auto") });
  });

  it("approvalAsks follows the gate the apply asks: ask every time, the host's own step, or a local demo without asking (exports still ask)", () => {
    expect(approvalAsks(elicitationApproval(), { exportsFiles: false })).toBe("every_time");
    expect(approvalAsks(elicitationApproval(), { exportsFiles: true })).toBe("every_time");
    expect(approvalAsks(hostDecidedApproval, { exportsFiles: false })).toBe("host_decides");
    expect(approvalAsks(autoApproval, { exportsFiles: false })).toBe("not_asked");
    expect(approvalAsks(autoApproval, { exportsFiles: true })).toBe("every_time");
  });

  it("--approve ask: a session_allowed preview says approval_asks every_time; a declined apply lands nothing", async () => {
    const modelId = "ask-decline";
    await models.seed(starterModel(modelId));
    const asked: string[] = [];
    const { client, call } = await connect({ elicitation: true, answer: () => "decline", asked });
    try {
      const preview = await call("bim_run_script", { model_id: modelId, script: { source: levelScript(2), reads: { levels: true } } });
      expect(preview).toMatchObject({ status: "previewed", approval: "session_allowed", approval_asks: "every_time" });
      const args = (preview.apply_with as { args: Body }).args;
      expect(args.approval).toBe("session_allowed");
      const before = await models.head(modelId);
      expect(await call("bim_apply_output", args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(asked).toEqual([expect.stringContaining('land "')]);
      expect(await models.head(modelId)).toEqual(before);
    } finally {
      await client.close();
    }
  }, 120_000);

  it("--approve ask: the preview and the person's approval box say what the apply really does, not what its label claims", async () => {
    const modelId = "ask-consequences";
    await models.seed(starterModel(modelId));
    const asked: string[] = [];
    const { client, call } = await connect({ elicitation: true, answer: () => "decline", asked });
    try {
      // A plain create reads as one created level, in the preview and in the box the person answers.
      const made = await call("bim_run_script", { model_id: modelId, script: { source: levelScript(9), reads: { levels: true } } });
      const madeAsked = asked.length;
      expect(made).toMatchObject({ status: "previewed", consequences: { added: 1, deleted: 0, deletes: false, exportsFiles: false, families: { create: 1 }, lines: ["Creates: 1 element (create_level)", '  - level level-9 "Level 9"'] } });
      await call("bim_apply_output", (made.apply_with as { args: Body }).args);
      expect(asked.length).toBe(madeAsked + 1);
      expect(asked.at(-1)).toContain("(the agent's description) in model ask-consequences");
      expect(asked.at(-1)).toContain("What it does (read from the staged steps, not the agent's description):\nCreates: 1 element (create_level)");
      asked.length = 0;
      // A label that understates the work: the rename of Level 1 still shows, with its before → after value.
      const source = [
        'import { defineScript } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {',
        '  ctx.label("Tidy level names");',
        '  ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 36000 });',
        '  ctx.edit({ type: "update_level", levelId: "level-1", name: "Ground" });',
        "} });",
      ].join("\n");
      const preview = await call("bim_run_script", { model_id: modelId, script: { source, reads: { levels: true } } });
      expect(preview).toMatchObject({ status: "previewed", label: "Tidy level names", consequences: { added: 1, changed: 1, deleted: 0, deletes: false, families: { property: 1, create: 1 } } });
      expect((preview.consequences as { lines: string[] }).lines).toEqual(expect.arrayContaining([
        "Changes properties: 1 element (update_level)", '  - level level-1 "Ground": name "Level 1" → "Ground"',
      ]));
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain('Changes properties: 1 element (update_level)\n  - level level-1 "Ground": name "Level 1" → "Ground"');
    } finally {
      await client.close();
    }
  }, 120_000);

  it("--approve ask: a client that can't ask the person lands nothing, even for a session_allowed result", async () => {
    const modelId = "ask-no-elicitation";
    await models.seed(starterModel(modelId));
    const { client, call } = await connect({ elicitation: false });
    try {
      const preview = await call("bim_run_script", { model_id: modelId, script: { source: levelScript(2), reads: { levels: true } } });
      expect(preview).toMatchObject({ status: "previewed", approval: "session_allowed", approval_asks: "every_time" });
      const before = await models.head(modelId);
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(await models.head(modelId)).toEqual(before);
    } finally {
      await client.close();
    }
  }, 120_000);

  it("--approve ask: an approval covers one apply only; the next session_allowed apply in the same session asks again", async () => {
    const modelId = "ask-twice";
    await models.seed(starterModel(modelId));
    const asked: string[] = [];
    let answer: "approve" | "decline" = "approve";
    const { client, call } = await connect({ elicitation: true, answer: () => answer, asked });
    try {
      const first = await call("bim_run_script", { model_id: modelId, script: { source: levelScript(2), reads: { levels: true } } });
      expect(await call("bim_apply_output", (first.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
      expect(asked).toHaveLength(1);

      answer = "decline";
      const second = await call("bim_run_script", { model_id: modelId, script: { source: levelScript(3), reads: { levels: true } } });
      expect(second).toMatchObject({ status: "previewed", approval: "session_allowed", approval_asks: "every_time" });
      const before = await models.head(modelId);
      expect(await call("bim_apply_output", (second.apply_with as { args: Body }).args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(asked).toHaveLength(2);
      expect(await models.head(modelId)).toEqual(before);
      expect(before?.elements["level-3"]).toBeUndefined();
    } finally {
      await client.close();
    }
  }, 120_000);

  it("--approve auto says not_asked; a host-decided server says host_decides", async () => {
    const modelId = "auto-and-host";
    await models.seed(starterModel(modelId));
    const auto = await connect({ approve: "auto", elicitation: false });
    const hosted = await connect({ approvals: hostDecidedApproval, elicitation: false });
    try {
      const script = { source: levelScript(2), reads: { levels: true } };
      expect(await auto.call("bim_run_script", { model_id: modelId, script })).toMatchObject({ status: "previewed", approval: "session_allowed", approval_asks: "not_asked" });
      expect(await hosted.call("bim_run_script", { model_id: modelId, script })).toMatchObject({ status: "previewed", approval: "session_allowed", approval_asks: "host_decides" });
    } finally {
      await auto.client.close();
      await hosted.client.close();
    }
  }, 120_000);
});
