/**
 * @jest-environment node
 *
 * Two answers of the core tools an agent read wrong:
 *
 * 1. `bim_run_script`'s `clashes` option: `min_severity: "hard"` (a clash type) and
 *    `scope: "changed"` were refused with zod's "Invalid option: expected one of …", after the
 *    script had already run. They are refused before the run, naming the values each takes and
 *    the nearest one meant (min_severity "error" or types ["hard"]; scope "touched").
 * 2. `bim_apply_output`: when the model moved past the preview while the person was asked, in a
 *    way that leaves it unapprovable (a change to what it touches, or no touched ids to tell), a
 *    "no" (a hosted approval page offers only Decline on such a proposal) came back as
 *    `not_approved: … declined it`, telling the person they declined. Staleness wins: the answer
 *    is `stale_preview` with both revisions and the ids that changed. A decline on a model that
 *    didn't move, or moved only where the preview doesn't touch (still approvable on the page,
 *    #1401), is still the person's decline: `not_approved`.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { AgentSession, agentActor } from "@permitzip/bim-sync";
import { LOCAL_SCHEMAS, createBimToolServer, type ApprovalDecision, type ApprovalProposal, type BimToolHost } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";
import { outputHash } from "../src/scripts/change-summary";

type Body = Record<string, unknown>;

const SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
  ctx.label("Add Level 909");
  ctx.edit({ type: "create_level", levelId: "level-909", name: "Level 909", elevationMm: 9090 });
} });`;

const OUTPUT = {
  kind: "edits" as const,
  label: "Add Level 909",
  steps: 1,
  batches: [{ type: "batch_edits" as const, label: "Add Level 909", commands: [{ type: "create_level" as const, levelId: "level-909", name: "Level 909", elevationMm: 9090 }] }],
};

const DECLINED = { approved: false as const, declined: true as const, message: "Not applied: you declined it. Nothing changed." };

describe("refusal words: clashes options, and a stale apply that was declined", () => {
  let models: LocalModelServer;
  let client: Client | undefined;
  let runs = 0;
  const approval = jest.fn<Promise<ApprovalDecision>, [unknown, ApprovalProposal]>();

  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    approval.mockReset().mockResolvedValue({ approved: true, by: "reviewer" });
    runs = 0;
  });
  afterEach(async () => {
    await client?.close();
    await models.close();
  });

  async function connect(pinBaseRevision = false, checkAccess?: () => void) {
    const base = createLocalHost({
      server: models,
      repoRoot: resolve(__dirname, "../../.."),
      runner: {
        id: "refusal-words-fixture",
        limits: { memoryMb: 128, outputBytes: 65536, wallMs: 2000 },
        async run() {
          runs += 1;
          return { ok: true, output: OUTPUT, bytes: 128, ms: 1 };
        },
      },
    });
    const host: BimToolHost = {
      ...base,
      withModel: (extra, args, work) => {
        checkAccess?.();
        return base.withModel(extra, args, work);
      },
      approvals: { mode: "elicitation", decide: approval, ...(pinBaseRevision ? { pinBaseRevision: true } : {}) },
    };
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const connected = new Client({ name: "refusal-words-test", version: "1.0.0" });
    client = connected;
    await Promise.all([server.connect(b), connected.connect(a)]);
    return async (name: string, args: Body): Promise<Body> => {
      const read = await connected.callTool({ name, arguments: args });
      return JSON.parse((read.content as { text: string }[])[0]!.text) as Body;
    };
  }

  async function peerEdit(levelId: string, remove = false) {
    const session = await AgentSession.open({ url: models.url, token: "local", modelId: "demo", actor: agentActor("other-user", "peer-run", "Other agent"), socketFactory: models.socketFactory });
    try {
      expect(await session.edit({ type: "create_level", levelId, name: `Peer ${levelId}`, elevationMm: 4100 }, { idempotencyKey: `peer-${levelId}` })).toMatchObject({ status: "saved" });
      if (remove) {
        expect(await session.edit({ type: "delete_elements", ids: [levelId], policy: "disconnect" }, { idempotencyKey: `remove-${levelId}` })).toMatchObject({ status: "saved" });
      }
    } finally {
      session.close();
    }
  }

  describe("bim_run_script clashes", () => {
    it.each([
      [{ min_severity: "hard" }, 'Invalid clashes option: min_severity is the lowest severity to keep: "error", "warning", "info"; "hard" isn\'t one. "hard" is a clash type, not a severity. Did you mean min_severity: "error", or types: ["hard"]?'],
      [{ scope: "changed" }, 'Invalid clashes option: scope is "touched" (what the script edited and what depends on it), "level" (every finding on the level), "all" (the whole model); "changed" isn\'t one. Did you mean scope: "touched"?'],
    ])("%j is refused before the script runs, with the values it takes and the nearest one meant", async (clashes, message) => {
      const call = await connect();
      const answer = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE }, clashes });
      expect(answer).toMatchObject({ status: "refused", message, nothing_changed: true });
      expect(runs).toBe(0);
    });

    it("valid options still preview, with the clash report", async () => {
      const call = await connect();
      const answer = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE }, clashes: { scope: "touched", min_severity: "error", types: ["hard"] } });
      expect(answer).toMatchObject({ status: "previewed" });
      expect(answer.clashes).toMatchObject({ scope: "touched", total: 0 });
    });

    it("the tool says plainly what min_severity and scope take", async () => {
      await connect();
      const { tools } = await client!.listTools();
      const run = tools.find((t) => t.name === "bim_run_script");
      const described = JSON.stringify(run?.inputSchema);
      expect(described).toContain("touched|level|all");
      expect(described).toContain("error|warning|info");
      expect(described).toContain('\\"hard\\" is a type, not a severity');
    });
  });

  describe("bim_apply_output: a stale preview wins over a decline", () => {
    const outsideArgs = (base_revision: number): Body => ({
      model_id: "demo", base_revision, output: OUTPUT, output_hash: outputHash(OUTPUT), label: OUTPUT.label, steps: 1,
      changes: { creates: 1, edits: 0, deletes: 0 }, approval: "ask_every_time",
      provenance: { script_hash: `sha256:${"b".repeat(64)}`, kit_version: "0.1.0", client: "test-outside" },
    });

    it.each([false, true])("script path (pinned base: %s): what the preview creates landed while the person was asked, and the gate said no", async (pinned) => {
      const call = await connect(pinned);
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      expect(preview).toMatchObject({ status: "previewed" });
      const base = (await models.head("demo"))!.revision;
      approval.mockImplementationOnce(async (_extra, proposal) => {
        // An exact (pinned) approval carries no touched ids: any move is stale. Otherwise the id it creates changed.
        expect(proposal.touchedIds).toEqual(pinned ? undefined : ["level-909"]);
        await peerEdit("level-909");
        return DECLINED;
      });
      const applied = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
      expect(applied).toMatchObject({ status: "stale_preview", code: "stale_base", expected_revision: base, current_revision: base + 1, nothing_changed: true, ...(pinned ? {} : { conflicting_element_ids: ["level-909"] }) });
      expect(applied.message).toBe(`The model moved from Rev ${base} to Rev ${base + 1} while this waited for approval, so the preview the approval was for is out of date and nothing was applied. Run bim_run_script again and show the person the new preview.`);
      expect(String(applied.message)).not.toMatch(/declined/);
      expect((await models.head("demo"))!.elements["level-909"]).toMatchObject({ name: "Peer level-909" });
    });

    it.each([true, false])("checks intervening history when the peer restores the starting state (overlap: %s)", async (overlap) => {
      // The branch host retains revision history. The plain local session only has the current snapshot.
      await models.close();
      models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
      await models.seed(starterModel("demo"));
      const call = await connect();
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      const base = (await models.head("demo"))!.revision;
      approval.mockImplementationOnce(async () => {
        await peerEdit(overlap ? "level-909" : "level-unrelated", true);
        return DECLINED;
      });
      const result = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
      if (overlap) expect(result).toMatchObject({ status: "stale_preview", expected_revision: base, current_revision: base + 2, conflicting_element_ids: ["level-909"], nothing_changed: true });
      else expect(result).toEqual({ status: "not_approved", message: DECLINED.message, nothing_changed: true });
      expect((await models.head("demo"))!.elements["level-909"]).toBeUndefined();
    });

    it("keeps a revoked grant refusal without reading the model again or disclosing changes", async () => {
      const checkAccess = jest.fn();
      const call = await connect(false, checkAccess);
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      const message = "This CLI grant ended while awaiting approval.";
      approval.mockImplementationOnce(async () => {
        await peerEdit("level-909");
        checkAccess.mockClear();
        return { approved: false, message };
      });
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toEqual({ status: "not_approved", message, nothing_changed: true });
      expect(checkAccess).not.toHaveBeenCalled();
    });

    it("preserves a revision request even when the model moved", async () => {
      const call = await connect();
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      const feedback = { approval_id: "edit-review", model_id: "demo", base_revision: (await models.head("demo"))!.revision, note: "Use the upper floor" };
      approval.mockImplementationOnce(async () => {
        await peerEdit("level-909");
        return { approved: false, reviewFeedback: feedback, message: "Returned for revision" };
      });
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "revision_requested", review_feedback: feedback, nothing_changed: true });
    });

    it("control: a move the preview doesn't touch leaves it approvable, so a no is the person's decline", async () => {
      const call = await connect();
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      approval.mockImplementationOnce(async () => {
        await peerEdit("level-peer-disjoint");
        return DECLINED;
      });
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toEqual({ status: "not_approved", message: DECLINED.message, nothing_changed: true });
      expect((await models.head("demo"))!.elements["level-909"]).toBeUndefined();
    });

    it("outside output (no touched ids to tell a disjoint move): any move is stale", async () => {
      const call = await connect();
      const base = (await models.head("demo"))!.revision;
      approval.mockImplementationOnce(async () => {
        await peerEdit("level-peer-outside");
        return DECLINED;
      });
      const applied = await call("bim_apply_output", outsideArgs(base));
      expect(applied).toMatchObject({ status: "stale_preview", code: "stale_base", expected_revision: base, current_revision: base + 1, nothing_changed: true });
      expect((await models.head("demo"))!.elements["level-909"]).toBeUndefined();
    });

    it("control: a decline on a model that didn't move is still the person's decline", async () => {
      const call = await connect();
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      approval.mockResolvedValueOnce(DECLINED);
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toEqual({ status: "not_approved", message: DECLINED.message, nothing_changed: true });
      approval.mockResolvedValueOnce(DECLINED);
      expect(await call("bim_apply_output", outsideArgs((await models.head("demo"))!.revision))).toEqual({ status: "not_approved", message: DECLINED.message, nothing_changed: true });
    });

    it("control: an approval on a moved model still rebases or refuses as before (not a decline)", async () => {
      const call = await connect();
      const preview = await call("bim_run_script", { model_id: "demo", script: { source: SOURCE } });
      approval.mockImplementationOnce(async () => {
        await peerEdit("level-peer-approved");
        return { approved: true, by: "reviewer" };
      });
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    });
  });
});
