/**
 * @jest-environment node
 *
 * An agent asking for the model's problems must hear that a document check
 * crashed (#1465): the answer is partial and names the schedule, in the check
 * and in the status counts, and a model that checks cleanly still says so.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ModelState } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { localToolPacks } from "@permitzip/bim-mcp-packs";

const doc = { version: 0, authoredRev: {}, partition: { level: "project", zone: "documents", discipline: "mechanical" } };
/** A schedule placed on a sheet; the broken one was stored without its columns. */
function withSchedule(modelId: string, props: object): ModelState {
  const model = starterModel(modelId);
  const records = [
    { ...doc, id: "s-1", kind: "sheet", number: "M-601", title: "Schedules", viewIds: [], props: { fields: {} } },
    { ...doc, id: "sched", kind: "view", name: "Fixtures", viewType: "schedule", cropMin: { x: 0, y: 0 }, cropMax: { x: 1, y: 1 }, props },
    { ...doc, id: "vp", kind: "viewport", sheetId: "s-1", viewId: "sched", center: { x: 200, y: 150 }, size: { x: 100, y: 100 }, scale: 48 },
  ];
  return { ...model, elements: { ...model.elements, ...Object.fromEntries(records.map((r) => [r.id, r])) } } as ModelState;
}

describe("the lint tools when a document check crashes", () => {
  let models: LocalModelServer;
  let client: Client;
  const dir = mkdtempSync(join(tmpdir(), "doc-check-failed-"));
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: { project_id: "00000000-0000-4000-8000-000000000001", ...args } })) as { content: { text?: string }[] };
    return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
  };

  beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(withSchedule("broken", { schedule: { category: "plumbing_fixture" } }));
    await models.seed(withSchedule("missing", {}));
    await models.seed(withSchedule("incomplete", { scheduleV2: {} }));
    await models.seed(withSchedule("fine", { schedule: { category: "plumbing_fixture", columns: [{ field: "mark" }] } }));
    const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE, packs: [localToolPacks(host, dir)], families: "all" });
    client = new Client({ name: "doc-check-failed", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
  });
  afterAll(async () => {
    await client.close();
    await models.close();
    rmSync(dir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  const said = /Schedule Fixtures not checked for rows\. The check failed/;

  it.each(["broken", "missing", "incomplete"])("reports a partial result for a %s schedule", async (modelId) => {
    expect(await call("bim_lint_check", { model_id: modelId, ruleset: "documents" })).toMatchObject({
      status: "partial",
      message: expect.stringMatching(said),
      findings: expect.arrayContaining([expect.objectContaining({ rule: "empty-schedule-on-sheet", ids: ["sched"], msg: expect.stringMatching(said) })]),
    });
    expect(await call("bim_status_snapshot", { model_id: modelId, max_images: 0 })).toMatchObject({ findings: { status: "partial", message: expect.stringMatching(said) } });
  });

  it("stays checked when every check ran, real findings and all", async () => {
    expect(await call("bim_lint_check", { model_id: "fine", ruleset: "documents" })).toMatchObject({ status: "checked", by_rule: { "empty-schedule-on-sheet": 1 } });
    const status = await call("bim_status_snapshot", { model_id: "fine", max_images: 0 });
    expect(status.findings).not.toHaveProperty("status");
  });
});
