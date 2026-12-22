/**
 * @jest-environment node
 *
 * Model managers can explicitly enable unattended work on verified open
 * development branches. Main, policy changes and closure stay gated.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { BRANCH_APPROVALS_ON_MAIN_ONLY } from "@permitzip/bim-kernel";
import { branchRuleApplies, BRANCH_RULE_NOTE, LOCAL_SCHEMAS, createBimToolServer, elicitationApproval, type ApprovalGate, type ApprovalProposal } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import type { MergeApprovalSource } from "@permitzip/bim-sync";

const REPO_ROOT = resolve(__dirname, "../../..");
/** The server reviews merges (`branches:merge`), so a proposal to Main has somewhere to go. */
const MERGE_REVIEWS: MergeApprovalSource = {
  responsibilitiesFor: async () => ({ responsibilities: [], approvals: [], leads: [], rules: {} }),
  proposalFor: async () => null,
};
type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const text = ((result as { content?: { text?: string }[] }).content ?? [])[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const script = (body: string, reads = "{}") =>
  ['import { defineScript, branches } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", `    ${body}`, "  },", "});", ""].join("\n");
const levels = (prefix: string, count: number, from: number) =>
  script(`for (let i = 0; i < ${count}; i++) ctx.edit({ type: "create_level", levelId: \`${prefix}-\${i}\`, name: \`${prefix} \${i}\`, elevationMm: ${from} + i * 100 });`, "{ levels: true }");

describe("the branch approval rule: unattended work only after owner opt-in", () => {
  let models: LocalModelServer;
  let client: Client;
  /** Every proposal the gate saw, and how many times the person was actually asked. */
  const proposals: ApprovalProposal[] = [];
  let asked = 0;
  let copyRole: "proposal" | "private" | "unsupported" = "proposal";
  let withdrawAtGate = false;
  let withdrawn = false;
  const model_id = "branch-rule-demo";
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true, merges: MERGE_REVIEWS });
    await models.seed(starterModel(model_id));
    const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    // The shipped elicitation gate, with a person who says yes and is counted.
    const inner = elicitationApproval();
    const gate: ApprovalGate = {
      mode: "elicitation",
      async decide(extra, proposal) {
        proposals.push(proposal);
        if (withdrawAtGate && proposal.branchRule) withdrawn = true;
        return inner.decide(extra, proposal, { confirm: async () => { asked += 1; return "approved"; } });
      },
    };
    // The local server has no per-copy identities. Supply a synthetic rights-aware
    // lineage response, or exercise the unmodified unsupported server response.
    const withModel: typeof local.withModel = (extra, args, work) => local.withModel(extra, args, async (session) => {
      if (args.branch === "main" && !session.branch() && copyRole !== "unsupported") {
        const model = session.model.bind(session);
        session.model = () => withdrawn ? { ...model(), settings: { ...model().settings, branchApprovals: "each_step" } } : model();
        session.lineageRequest = async () => {
          const listed = await session.request({ type: "branch_list" });
          if (listed.type !== "branches") throw new Error("no branch list");
          return { type: "lineages", requestId: "fixture", lineages: listed.branches.map((b) => ({
            id: b.branchId, state: "open", role: copyRole, name: b.name, createdAt: b.createdAt,
            createdBy: { provider: "fixture", subject: "fixture", kind: "person" },
            parent: { lineageId: "main", revision: b.baseRevision }, returnPolicy: "merge",
          })) };
        };
      }
      return work(session);
    });
    const server = createBimToolServer({ host: { ...local, withModel, approvals: gate }, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "branch-approval-rule", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  const preview = async (source: string, extra: Body = {}) => {
    const body = await call("bim_run_script", { model_id, ...extra, script: { source } });
    expect(body).toMatchObject({ status: "previewed" });
    return body;
  };
  const apply = async (body: Body) => call("bim_apply_output", (body.apply_with as { args: Body }).args);
  /** Applies a preview and says whether the person was asked. */
  const applyCounting = async (body: Body) => {
    const before = asked;
    const result = await apply(body);
    return { result, asked: asked > before };
  };

  let onA = "";
  let onB = "";

  it("lands ordinary branch work without a card, edits of any size and deletes included; Main still asks", async () => {
    const created = await applyCounting(await preview(script('branches.create(ctx, { name: "Architect A" });'), { branch: "main" }));
    expect(created.result).toMatchObject({ status: "saved", branch_result: "started" });
    onA = `${model_id}~${(created.result.branch as { id: string }).id}`;

    const protectedByDefault = await preview(levels("initial-protected", 1, 60000), { branch: "Architect A" });
    expect(protectedByDefault).not.toHaveProperty("lands_without_approval");
    const enable = await preview(script('branches.setApprovals(ctx, { approvals: "none" }); ctx.label("Library");'), { branch: "main" });
    expect(enable).toMatchObject({ approval: "ask_every_time" });
    expect(await applyCounting(enable)).toMatchObject({ asked: true, result: { status: "saved" } });
    expect(proposals.at(-1)).toMatchObject({ changesBranchApprovals: true, summary: expect.stringContaining("unattended") });

    // 60 new levels on the branch: more than a session approval may cover, still no card.
    // Creating a branch doesn't move the connection, so name the branch.
    const big = await preview(levels("lvl-a", 60, 20000), { branch: "Architect A" });
    expect(big).toMatchObject({ approval: "ask_every_time", lands_without_approval: true, approval_rule: expect.stringContaining("branches.setApprovals") });
    const landed = await applyCounting(big);
    expect(landed.asked).toBe(false);
    expect(landed.result).toMatchObject({ status: "saved", approved_by: "branch_rule", approval_note: BRANCH_RULE_NOTE });
    expect((await models.head(onA))!.elements["lvl-a-59"]).toBeDefined();
    expect(proposals.at(-1)).toMatchObject({ modelId: onA, branchRule: { approvals: "none" } });

    const approved = proposals.at(-1)!;
    expect(branchRuleApplies(approved)).toBe(true);
    expect(branchRuleApplies({ ...approved, modelId: model_id })).toBe(false);
    expect(branchRuleApplies({ ...approved, modelId: "elsewhere~" + approved.branchRule!.branchId })).toBe(false);
    expect(branchRuleApplies({ ...approved, projectId: "different-project" })).toBe(false);
    expect(branchRuleApplies({ ...approved, pullComment: true })).toBe(false);
    expect(branchRuleApplies({ ...approved, exportDetails: ["file"] })).toBe(false);

    const removal = await preview(script('ctx.edit({ type: "delete_elements", ids: ["lvl-a-0"], policy: "disconnect" });', "{ levels: true }"), { branch: "Architect A" });
    expect(removal).toMatchObject({ lands_without_approval: true });
    const removed = await applyCounting(removal);
    expect(removed).toMatchObject({ asked: false, result: { status: "saved", approved_by: "branch_rule" } });
    expect((await models.head(onA))!.elements["lvl-a-0"]).toBeUndefined();

    // Main is protected: it asks, and its preview doesn't claim otherwise.
    const onMain = await preview(levels("lvl-main", 1, 30000), { branch: "main" });
    expect(onMain).not.toHaveProperty("lands_without_approval");
    const mainLanded = await applyCounting(onMain);
    expect(mainLanded).toMatchObject({ asked: true, result: { status: "saved" } });
    expect(mainLanded.result).not.toHaveProperty("approved_by");
  }, 240_000);

  it("lands field-block sheet edits without a card; real lock and sign-off steps still ask", async () => {
    // "block" contains "lock": adding and editing a field block is an ordinary sheet edit, not a lock.
    const added = await preview(script([
      'ctx.edit({ type: "create_sheet", sheetId: "sheet-rule-notes", number: "G-901", name: "RULE NOTES" });',
      'ctx.edit({ type: "add_field_block", itemId: "fb-rule-notes", sheetId: "sheet-rule-notes", at: { x: 30, y: 30 }, block: { template: "Branch notes" } });',
    ].join(" ")), { branch: "Architect A" });
    expect(added).toMatchObject({ lands_without_approval: true });
    expect(added).not.toHaveProperty("approval_reasons", expect.arrayContaining([expect.stringContaining("sign-offs")]));
    expect(await applyCounting(added)).toMatchObject({ asked: false, result: { status: "saved", approved_by: "branch_rule" } });

    const edited = await preview(script('ctx.edit({ type: "edit_field_block", itemId: "fb-rule-notes", template: "Branch notes, revised" });', '{ ids: ["fb-rule-notes", "sheet-rule-notes"] }'), { branch: "Architect A" });
    expect(edited).toMatchObject({ lands_without_approval: true });
    expect(await applyCounting(edited)).toMatchObject({ asked: false, result: { status: "saved", approved_by: "branch_rule" } });
    expect(JSON.stringify((await models.head(onA))!.elements["fb-rule-notes"])).toContain("Branch notes, revised");

    // An ordinary wall to lock; it lands under the rule.
    const wall = await preview(script('ctx.edit({ type: "create_element", kind: "wall", elementId: "wall-rule-lock", levelId: "lvl-a-1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, size: { thicknessMm: 200 } });', "{ levels: true }"), { branch: "Architect A" });
    expect(await applyCounting(wall)).toMatchObject({ asked: false, result: { status: "saved", approved_by: "branch_rule" } });

    // A real element lock, an unlock, a sealed issue record and a category lock are not covered by the rule: each asks.
    const signoffSteps = [
      'ctx.edit({ type: "lock_elements", elementIds: ["wall-rule-lock"], state: "existing", reason: "Surveyed existing wall" });',
      'ctx.edit({ type: "unlock_elements", elementIds: ["wall-rule-lock"] });',
      `ctx.edit({ type: "record_issued_artifact", artifactId: "ia-rule-1", artifact: { artifactType: "drawing_set", title: "Synthetic review set", issueNumber: "1", lineageId: "branch", revision: 0, contentDigest: "sha384:${"0".repeat(96)}", sealedBy: "Synthetic engineer", sealedAt: "2026-12-18" } });`,
      'ctx.edit({ type: "lock_category", category: "walls", locked: true });',
    ];
    for (const step of signoffSteps) {
      const guarded = await preview(script(step, '{ levels: true, ids: ["wall-rule-lock"] }'), { branch: "Architect A" });
      expect(guarded).not.toHaveProperty("lands_without_approval");
      expect(guarded).toMatchObject({ approval: "ask_every_time", approval_reasons: expect.arrayContaining(["It touches approvals, locks or sign-offs."]) });
      const landed = await applyCounting(guarded);
      expect(landed).toMatchObject({ asked: true, result: { status: "saved" } });
      expect(landed.result).not.toHaveProperty("approved_by");
    }
  }, 240_000);

  it("lands a merge between branches without a card, and still asks to propose to Main or close a branch", async () => {
    const b = await apply(await preview(script('branches.create(ctx, { name: "Engineer B", from: "main" });'), { branch: "main" }));
    onB = `${model_id}~${(b.branch as { id: string }).id}`;
    expect(await apply(await preview(levels("lvl-b", 1, 40000), { branch: "Engineer B" }))).toMatchObject({ status: "saved", approved_by: "branch_rule" });

    const closing = await preview(script('branches.mergeInto(ctx, { source: "Engineer B", target: "Architect A", closeSource: true });'), { branch: "Architect A" });
    expect(closing).not.toHaveProperty("lands_without_approval");
    const review = () => preview(script('branches.mergeInto(ctx, { source: "Engineer B", target: "Architect A", summary: "Bring B in" });'), { branch: "Architect A" });
    const first = await review();
    expect(first).toMatchObject({ kind: "branch_action", lands_without_approval: true, merge_into: { creates: expect.arrayContaining(["lvl-b-0"]) } });
    const targetBefore = (await models.head(onA))!.revision;
    // Another writer adds to the source. The target and the script itself are unchanged.
    expect(await apply(await preview(levels("later", 1, 41000), { branch: "Engineer B" }))).toMatchObject({ status: "saved" });
    const before = proposals.length;
    expect(await apply(first)).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(proposals).toHaveLength(before);
    expect((await models.head(onA))!.revision).toBe(targetBefore);
    expect((await models.head(onA))!.elements["later-0"]).toBeUndefined();

    // The same number of creates can carry different content.
    const second = await review();
    const rename = script('ctx.edit({ type: "update_level", levelId: "later-0", name: "Changed" });', "{ levels: true }");
    expect(await apply(await preview(rename, { branch: "Engineer B" }))).toMatchObject({ status: "saved" });
    expect(await apply(second)).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect((await models.head(onA))!.revision).toBe(targetBefore);
    // A destination-only edit also invalidates the preview, even when the merge counts stay the same.
    const third = await review();
    expect(await apply(await preview(levels("target-only", 1, 43000), { branch: "Architect A" }))).toMatchObject({ status: "saved" });
    const newHead = (await models.head(onA))!.revision;
    const beforeRetry = proposals.length;
    expect(await apply(third)).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(proposals).toHaveLength(beforeRetry);
    expect((await models.head(onA))!.revision).toBe(newHead);
    expect((await models.head(onA))!.elements["later-0"]).toBeUndefined();

    const merged = await applyCounting(await review());
    expect(merged).toMatchObject({ asked: false, result: { status: "saved", approved_by: "branch_rule" } });
    expect((await models.head(onA))!.elements["lvl-b-0"]).toBeDefined();
    expect((await models.head(onA))!.elements["later-0"]).toMatchObject({ name: "Changed" });

    expect((await models.head(onA))!.elements["target-only-0"]).toBeDefined();

    const propose = await preview(script('branches.proposeMerge(ctx, { summary: "A to Main" });'), { branch: "Architect A" });
    expect(propose).not.toHaveProperty("lands_without_approval");
    expect((await applyCounting(propose)).asked).toBe(true);
  }, 240_000);

  it("keeps asking when the copy role is unknown or private and refuses a revoked dispatch", async () => {
    try {
      for (const role of ["private", "unsupported"] as const) {
        copyRole = role;
        const pending = await preview(levels("requires-review", 1, 48000), { branch: "Architect A" });
        expect(pending).not.toHaveProperty("lands_without_approval");
      }
      copyRole = "proposal";
      const waiting = await preview(levels("revoked", 1, 49000), { branch: "Architect A" });
      expect(waiting.lands_without_approval).toBe(true);
      withdrawAtGate = true;
      expect(await apply(waiting)).toMatchObject({ status: "refused", nothing_changed: true });
      expect((await models.head(onA))!.elements["revoked-0"]).toBeUndefined();
    } finally {
      copyRole = "proposal";
      withdrawAtGate = withdrawn = false;
    }
  }, 180_000);

  it("is set on Main by its owner: then every branch step asks, from the next apply on", async () => {
    // A preview made while the rule was off...
    const waiting = await preview(levels("lvl-wait", 1, 50000), { branch: "Architect A" });
    expect(waiting).toMatchObject({ lands_without_approval: true });

    // ...a branch can't change the rule...
    const fromBranch = await call("bim_run_script", { model_id, branch: "Architect A", script: { source: script('branches.setApprovals(ctx, { approvals: "each_step" });') } });
    expect(JSON.stringify(fromBranch)).toContain("the rule is set on Main");
    const raw = await call("bim_run_script", { model_id, branch: "Architect A", script: { source: script('ctx.edit({ type: "set_branch_approvals", approvals: "each_step", expected: "none" });') } });
    expect(JSON.stringify(raw)).toContain(BRANCH_APPROVALS_ON_MAIN_ONLY);

    // ...the owner turns per-step approval on, on Main, which itself asks.
    const turnOn = await preview(script('branches.setApprovals(ctx, { approvals: "each_step" });'), { branch: "main" });
    expect(turnOn).toMatchObject({ approval: "ask_every_time" });
    expect((await applyCounting(turnOn))).toMatchObject({ asked: true, result: { status: "saved" } });
    const read = await call("bim_run_script", { model_id, branch: "main", script: { source: script('ctx.report("rule", branches.approvals(ctx));') } });
    expect(JSON.stringify(read.report)).toContain("each_step");

    // The waiting preview now asks.
    const late = await applyCounting(waiting);
    expect(late).toMatchObject({ asked: true, result: { status: "saved" } });
    expect(late.result).not.toHaveProperty("approved_by");

    const next = await preview(levels("lvl-after", 1, 51000), { branch: "Engineer B" });
    expect(next).not.toHaveProperty("lands_without_approval");
    expect((await applyCounting(next)).asked).toBe(true);
    expect((await models.head(onB))!.elements["lvl-after-0"]).toBeDefined();
  }, 240_000);
});
