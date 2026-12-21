/**
 * @jest-environment node
 *
 * #1335 through the core tools only, on a branch of Showcase: start a branch,
 * change three elements on it, then `branches.discardChanges` previews them
 * back to Main at the branch's start (the wall restored with its original id,
 * its view's name edited back, the added level removed) and applies as one step.
 * Refused on Main and for an id on neither side; Main is never touched.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DISCARD_ON_MAIN, canonicalJson, type BimElement } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer } from "../src";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, type LocalModelServer } from "../src/local";

type Body = Record<string, unknown>;
const REPO_ROOT = resolve(__dirname, "../../..");
const MODEL = "discard-1335";
const WALL = "group-review-already";
const VIEW = "view-undo-phase-review";
const SOURCE = KIT_EXAMPLE_SOURCES["discard-branch-changes"] ?? "";
const content = (el: BimElement | undefined) => (el ? canonicalJson({ ...el, version: 0, authoredRev: {} }) : null);

describe("branches.discardChanges through the core tools on a Showcase branch (#1335)", () => {
  let models: LocalModelServer;
  let client: Client;
  let dispose: () => void;
  const call = async (name: string, args: Body): Promise<Body> => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? "";
    return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
  };
  const preview = (values: Body, extra: Body = {}, source = SOURCE) => call("bim_run_script", { model_id: MODEL, script: { source }, values, ...extra });
  const apply = async (values: Body, extra: Body = {}) => {
    const p = await preview(values, extra);
    expect(p).toMatchObject({ status: "previewed" });
    const saved = await call("bim_apply_output", (p.apply_with as { args: Body }).args);
    expect(saved).toMatchObject({ status: "saved" });
    return { preview: p, saved };
  };

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    const showcase = createShowcaseDemoModel(MODEL);
    await models.seed(showcase);
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    dispose = () => host.dispose();
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "discard-1335", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
  }, 120_000);

  afterAll(async () => {
    dispose();
    await client.close();
    await models.close();
  });

  it("is refused on Main, and changes nothing", async () => {
    const before = (await models.head(MODEL))?.revision;
    const p = await preview({ step: "discard" });
    expect(p.status).not.toBe("previewed");
    expect(JSON.stringify(p)).toContain(DISCARD_ON_MAIN.slice(0, 60));
    expect((await models.head(MODEL))?.revision).toBe(before);
  }, 120_000);

  it("changes three elements on a branch, then discards them back to Main at the branch's start", async () => {
    const main = await models.head(MODEL);
    const created = await apply({ step: "branch" });
    expect(created.saved).toMatchObject({ kind: "branch_action", action: "create" });
    const branchModel = `${MODEL}~${String((created.saved.branch as Body | undefined)?.id ?? "")}`;
    expect(created.saved).toMatchObject({ thread: "not_switched", branch: { state: "open" } });
    const onBranch = { branch: "Discard exercise" };

    await apply({ step: "change" }, onBranch);
    const changed = await models.head(branchModel);
    expect(changed?.elements[WALL]).toBeUndefined();
    expect(content(changed?.elements[VIEW])).not.toBe(content(main?.elements[VIEW]));
    expect(changed?.elements["level-discard-demo"]).toBeDefined();

    const { preview: p } = await apply({ step: "discard" }, onBranch);
    expect(p).toMatchObject({ label: "Discard the branch's changes to the wall, its view and the level", steps: 1 });
    const report = (p.report as { label: string; value: { restored: string[]; edited: string[]; removed: string[] } }[]).find((r) => r.label === "Discard branch changes");
    expect(report?.value.restored).toEqual([WALL]);
    expect(report?.value.removed).toEqual(["level-discard-demo"]);
    expect(report?.value.edited).toContain(VIEW);

    const after = await models.head(branchModel);
    expect(after?.elements[WALL]?.id).toBe(WALL);
    expect(content(after?.elements[WALL])).toBe(content(main?.elements[WALL]));
    expect(content(after?.elements[VIEW])).toBe(content(main?.elements[VIEW]));
    expect(after?.elements["level-discard-demo"]).toBeUndefined();
    // Main was never touched.
    expect((await models.head(MODEL))?.revision).toBe(main?.revision);
  }, 240_000);

  it("refuses an id that is on neither the branch nor Main, with the kernel's words", async () => {
    const source = SOURCE.replace("ids: [wall, view, added]", 'ids: ["no-such-element"]');
    const p = await preview({ step: "discard" }, { branch: "Discard exercise" }, source);
    expect(p.status).not.toBe("previewed");
    expect(JSON.stringify(p)).toMatch(/no-such-element exists neither on this branch nor on Main/);
  }, 120_000);
});
