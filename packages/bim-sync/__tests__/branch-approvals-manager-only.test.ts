/**
 * @jest-environment node
 *
 * The branch approval rule (#1402) belongs to whoever manages the model (its
 * owner): only they turn per-step approval on branches on or off. The model
 * server decides from the role the host verified, whatever sent the change:
 * a manager's change lands on Main; an editor's, and an agent's acting for an
 * editor, are refused in words; nobody sets it on a branch.
 */
import { BRANCH_APPROVALS_ON_MAIN_ONLY, DEFAULT_SETTINGS, branchApprovalsOf, executeCommand, type Actor, type Command, type ModelState } from "@permitzip/bim-kernel";
import {
  BRANCH_APPROVALS_MANAGER_ONLY,
  InMemoryCommitStore,
  InMemoryModelMemberStore,
  NativeModelAuthorizer,
  Sequencer,
  SyncClient,
  SyncHub,
  agentActor,
  authorizeConnection,
  type CommitOutcome,
} from "../src";

const MODEL = "sample-office";
const MANAGER = "11111111-1111-4111-8111-111111111111";
const EDITOR = "22222222-2222-4222-8222-222222222222";
const human = (id: string, name: string): Actor => ({ id, name, kind: "human" });
const ALLOW_UNATTENDED: Command = { type: "set_branch_approvals", approvals: "none", expected: "each_step" };

const empty = (modelId: string): ModelState => ({ modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function setup() {
  const sequencer = await Sequencer.start(new InMemoryCommitStore(empty(MODEL)));
  const hub = new SyncHub(sequencer);
  const members = new InMemoryModelMemberStore();
  members.set(MODEL, MANAGER, "manager");
  members.set(MODEL, EDITOR, "editor");
  return { hub, sequencer, authorizer: new NativeModelAuthorizer(members) };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

async function page(env: Awaited<ReturnType<typeof setup>>, actor: Actor, userId: string, name: string) {
  const decided = await authorizeConnection(env.authorizer, { actor, verifiedUserId: userId, modelId: MODEL, token: "t" });
  if (!decided.ok) throw new Error(decided.reason);
  const outcomes: CommitOutcome[] = [];
  const conn = { id: name, send: (data: string) => client.receive(data) };
  const client: SyncClient = new SyncClient(
    { send: (data) => void env.hub.handle(conn, data), close: () => env.hub.leave(conn) },
    actor,
    { onOutcome: (_r, o) => outcomes.push(o) },
    60_000,
    { clientSessionId: `${name}-session`, meter: null, modelId: MODEL },
  );
  env.hub.join(conn, decided.principal);
  client.opened();
  await settle();
  return { client, outcomes };
}

describe("the branch approval rule is the model owner's to change (#1402)", () => {
  it("requires approval on an unconfigured model", () => {
    expect(branchApprovalsOf(DEFAULT_SETTINGS)).toBe("each_step");
  });

  it("only a manager can opt in to unattended branch edits", async () => {
    const env = await setup();
    const editor = await page(env, human(EDITOR, "Editor"), EDITOR, "editor");
    editor.client.submit(ALLOW_UNATTENDED);
    await settle();
    expect(editor.outcomes[0]).toMatchObject({ status: "rejected", error: { message: BRANCH_APPROVALS_MANAGER_ONLY } });

    const agent = await page(env, agentActor(EDITOR, "run-1", "Agent"), EDITOR, "agent");
    agent.client.submit(ALLOW_UNATTENDED);
    await settle();
    expect(agent.outcomes[0]).toMatchObject({ status: "rejected", error: { message: BRANCH_APPROVALS_MANAGER_ONLY } });
    expect(branchApprovalsOf((await env.sequencer.head()).settings)).toBe("each_step");

    // Control: the editor's ordinary edits still land.
    editor.client.submit({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 4000 });
    await settle();
    expect(editor.outcomes[1]?.status).toBe("committed");

    const manager = await page(env, human(MANAGER, "Manager"), MANAGER, "manager");
    manager.client.submit(ALLOW_UNATTENDED);
    await settle();
    expect(manager.outcomes[0]?.status).toBe("committed");
    expect(branchApprovalsOf((await env.sequencer.head()).settings)).toBe("none");

    // Nor can an editor turn it back off.
    editor.client.submit({ type: "set_branch_approvals", approvals: "each_step", expected: "none" });
    await settle();
    expect(editor.outcomes[2]).toMatchObject({ status: "rejected", error: { message: BRANCH_APPROVALS_MANAGER_ONLY } });
    expect(branchApprovalsOf((await env.sequencer.head()).settings)).toBe("none");
  });

  it("is set on Main only, against the rule in force", () => {
    const onBranch = executeCommand(empty(`${MODEL}~b1`), ALLOW_UNATTENDED);
    expect(onBranch).toMatchObject({ ok: false, error: { code: "forbidden", message: BRANCH_APPROVALS_ON_MAIN_ONLY } });
    const stale = executeCommand(empty(MODEL), { type: "set_branch_approvals", approvals: "each_step", expected: "none" });
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });
    const on = executeCommand(empty(MODEL), ALLOW_UNATTENDED);
    expect(on.ok && branchApprovalsOf(on.model.settings)).toBe("none");
  });
});
