/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyModelChange } from "@permitzip/bim-kernel";
import { SyncClient, type PullRequestAction, type PullRequestResult } from "@permitzip/bim-sync";
import { openDb } from "../src/db";
import { mergeLogin, mergeRequest, type AgentMergeLogin } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

test.each(["socket","review"])("the proposal, discussion, required reviewers and receipt share a single durable, authorized record via %s", async (surface) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hosted-pulls-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const projectId = "m-pull-history";
  const store = new ModelStore(dir, undefined, undefined, db);
  async function signIn(displayName: string) {
    const userId = randomUUID();
    const tokenHash = randomUUID();
    await db.createUser({ id: userId, displayName, email: displayName + "@example.test", passwordHash: null });
    await db.createSession(tokenHash, userId, new Date(Date.now() + 120_000), "password");
    return { userId, tokenHash };
  }
  let closeClient: (() => void) | undefined;
  try {
    const owner = await signIn("Robin");
    const reviewer = await signIn("Casey");
    const stranger = await signIn("Taylor");
    await db.createModel({ id: projectId, ownerId: owner.userId, name: "Library" });
    await store.create(projectId, "blank");
    await db.share({ modelId: projectId, userId: reviewer.userId, invitedBy: owner.userId, role: "edit" });
    const host = await store.host(projectId);
    const book = (await store.mergesFor(projectId))!;
    const branch = await host.registry.create({ baseModelId: projectId, baseRevision: 0, createdBy: owner.userId, name: "Mezzanine" });
    const served = (await host.open(branch.modelId))!;
    const actor = { id: owner.userId, kind: "human" as const, name: "Robin" };
    async function edit(levelId: string, elevationMm: number) {
      const outcome = await served.sequencer.submit({
        idempotencyKey: randomUUID(), actor, baseRevision: (await served.sequencer.head()).revision,
        command: { type: "create_level", levelId, name: levelId, elevationMm },
      });
      expect(outcome.status).toBe("committed");
    }
    await edit("mezzanine", 3000);
    const pending: Promise<void>[] = [];
    const conn = { id: "test-session", send: (data: string) => client.receive(data) };
    const client: SyncClient = new SyncClient({
      send: data => { pending.push(mergeLogin.run(owner, () => served.hub.handle(conn, data))); },
      close: () => served.hub.leave(conn),
    }, actor, {}, 60_000, { clientSessionId: "pull-client", meter: null, modelId: branch.modelId });
    served.hub.join(conn, { actorId: actor.id, actorKind: actor.kind, canWrite: true });
    closeClient = () => client.dispose();
    client.opened();
    await Promise.all(pending);
    const send = async (request: PullRequestAction, login = owner): Promise<PullRequestResult> => {
      const parsed = mergeRequest.parse({ projectId, request });
      const result = await book.handle(login, parsed.request);
      if (!("pulls" in result)) throw new Error("Unexpected action result");
      return result;
    };
    const mutate = async (request: PullRequestAction, login = owner) => {
      const { pull } = await send(request, login);
      if (!pull) throw new Error("Missing updated pull request");
      return pull;
    };
    const defaults = { reviewerIds: [], minimumApprovals: 0, requireResolved: false, blockDirectEdits: false, requireChecks: false };
    const rules = { version: 0, defaults, branches: { main: { ...defaults, minimumApprovals: 1,
      requireResolved: true, blockDirectEdits: true, requireChecks: true } } };
    await expect(send({ action: "pullRules", rules }, reviewer)).rejects.toMatchObject({ status: 403 });
    await send({ action: "pullRules", rules });
    await expect(send({ action: "pullRules", rules })).rejects.toMatchObject({ status: 409 });
    const create = { action: "pullCreate" as const, branchId: branch.branchId, title: "Add mezzanine", body: "Upper floor",
      draft: true, reviewerIds: [reviewer.userId], branchHead: 1, mainHead: 0 };
    await expect(send(create, stranger)).rejects.toMatchObject({ status: 404 });
    await expect(send({ ...create, branchHead: 0 })).rejects.toMatchObject({ status: 409 });
    let pull = await mutate(create);
    const ref = () => ({ id: pull.id, version: pull.version });
    const apply = () => client.mergeRequest({ type: "merge_apply", proposalId: pull.proposalId });
    expect(pull).toMatchObject({ status: "draft", checks: { revision: 1, complete: true }, canReview: false });
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    expect(pull.requestedReviewerIds).toEqual([reviewer.userId]);
    await expect(send({ action: "pullComment", ...ref(), body: "Take a look", purpose: "request_review" }))
      .rejects.toMatchObject({ status: 409 });
    const old = ref();
    pull = await mutate({ action: "pullEdit", ...ref(), body: "Check the new datum" });
    await expect(send({ action: "pullTransition", ...old, event: "close" })).rejects.toMatchObject({ status: 409 });
    pull = await mutate({ action: "pullTransition", ...ref(), event: "ready" });
    pull = await mutate({ action: "pullTransition", ...ref(), event: "close" });
    expect((await send({ action: "pullList" })).pulls).toMatchObject([{ status: "closed", id: pull.id }]);
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    pull = await mutate({ action: "pullTransition", ...ref(), event: "reopen" });
    expect(await book.handle(owner, { action: "list" })).toMatchObject({ proposals: [] });
    const anchor = { kind: "element" as const, id: "mezzanine", revision: 1, label: "Untrusted title" };
    await expect(send({ action: "pullComment", ...ref(), body: "Issue", anchor: { ...anchor, kind: "sheet" } }))
      .rejects.toMatchObject({ status: 400 });
    pull = await mutate({ action: "pullComment", ...ref(), body: "Verify height", anchor }, reviewer);
    const threadId = pull.threads[0]!.id;
    expect(pull.threads[0]!.anchor?.label).toBe("mezzanine");
    const agent: AgentMergeLogin = { userId: reviewer.userId, actorId: "agent:" + reviewer.userId + ":run", actorName: "Reviewer",
      mayComment: true, current: async () => true };
    const reply = { action: "pullComment", ...ref(), body: "Checked the datum", threadId };
    await expect(book.forAgent({ ...agent, current: async () => false }, reply)).rejects.toMatchObject({ status: 404 });
    await expect(book.forAgent({ ...agent, mayComment: false }, reply)).rejects.toMatchObject({ status: 403 });
    await expect(book.forAgent(agent, { action: "pullReview", ...ref(), decision: "approved" })).rejects.toMatchObject({ status: 403 });
    pull = (await book.forAgent(agent, reply)).pull!;
    expect(pull.threads[0]!.comments[1]).toMatchObject({ author: { id: reviewer.userId }, agent: { id: agent.actorId } });
    pull = await mutate({ action: "pullReview", ...ref(), decision: "approved" });
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    pull = await mutate({ action: "pullReview", ...ref(), decision: "changes_requested", note: "Add roof datum" }, reviewer);
    pull = await mutate({ action: "pullTransition", ...ref(), event: "draft" });
    pull = await mutate({ action: "pullTransition", ...ref(), event: "ready" });
    expect(pull.reviewers.find(r => r.id === reviewer.userId)?.state).toBe("changes_requested");
    await edit("roof", 7000);
    const live = { action: "pullGet" as const, id: pull.id, live: true };
    const latest = (await send(live, reviewer)).pull!;
    expect(latest).toMatchObject({
      submitted: { branchHead: 1, mainHead: 0 }, branchHead: 2, checks: { revision: 2 },
      canReview: false, canMerge: false, version: pull.version,
      commits: [{ revision: 1, actorName: "Robin" }, { revision: 2, elementCount: 1 }],
    });
    expect((await book.forAgent(agent, live)).pull?.commits).toEqual(latest.commits);
    const compare = { ...live, compare: { branchHead: 2, mainHead: 0 } };
    await expect(send(compare, stranger)).rejects.toMatchObject({ status: 404 });
    await expect(book.forAgent(agent, compare)).rejects.toMatchObject({ status: 404 });
    await expect(send({ ...live, compare: { branchHead: 1, mainHead: 0 } })).rejects.toMatchObject({ status: 409 });
    await expect(send({ action: "pullTransition", ...ref(), event: "refresh", expected: { branchHead: 1, mainHead: 0 } }))
      .rejects.toMatchObject({ status: 409 });
    const pair = (await send(compare, reviewer)).comparison!;
    expect(pair.before?.elements.roof).toBeUndefined();
    expect(pair.after?.elements.roof?.kind).toBe("level");
    // A page that asks for changes gets the new element, not the model a second time, under the same access checks.
    const changesOnly = { ...live, compare: { ...compare.compare, changesOnly: true as const } };
    const short = (await send(changesOnly, reviewer)).comparison!;
    expect(short.after).toBeUndefined();
    expect(Object.keys(short.change!.elements)).toEqual(["mezzanine", "roof"]);
    expect(applyModelChange(short.before, short.change!)).toEqual(pair.after);
    await expect(send(changesOnly, stranger)).rejects.toMatchObject({ status: 404 });
    expect((await send({ action: "pullGet", id: pull.id })).pull?.branchHead).toBe(1);
    // A live discussion must stay on the submitted pair until a person
    // confirms the exact refresh. Reviewer access alone cannot submit it.
    const authorAgent: AgentMergeLogin = { ...agent, actorId: "agent:" + owner.userId + ":run", userId: owner.userId };
    const refresh = await book.planForAgent(authorAgent, branch.branchId);
    expect(refresh).toMatchObject({ refreshes: pull.id, pin: { branchHead: 2, mainHead: 0, pull: ref() } });
    await expect(book.planForAgent(agent, branch.branchId)).rejects.toMatchObject({ status: 403 });
    await expect(book.forAgent(authorAgent, { action: "pullTransition", ...ref(), event: "refresh" })).rejects.toMatchObject({ status: 403 });
    await expect(book.proposeForAgent({ ...authorAgent, current: async () => false }, refresh.pin)).rejects.toMatchObject({ status: 404 });
    await expect(book.proposeForAgent(authorAgent, { ...refresh.pin, mainHead: 1 })).rejects.toMatchObject({ status: 409 });
    await expect(book.proposeForAgent(authorAgent, { ...refresh.pin, digests: ["0".repeat(64)] })).rejects.toMatchObject({ status: 409 });
    const commentId = pull.threads[0]!.comments[0]!.id;
    const react = { action: "pullReact" as const, commentId, kind: "heart" as const, active: true };
    await expect(send({ ...react, ...ref() }, stranger)).rejects.toMatchObject({ status: 404 });
    const priorVersion = ref();
    pull = await mutate({ ...react, ...ref() }, reviewer);
    expect(pull.threads[0]?.comments[0]?.reactions).toEqual([{ kind: "heart", person: { id: reviewer.userId, name: "Casey" } }]);
    await expect(send({ ...react, ...priorVersion, active: false }, reviewer)).rejects.toMatchObject({ status: 409 });
    pull = await mutate({ ...react, ...ref(), active: false }, reviewer);
    expect(pull.threads[0]?.comments[0]?.reactions).toEqual([]);
    // Even with unchanged model heads a discussion edit invalidates the approved plan.
    await expect(book.proposeForAgent(authorAgent, refresh.pin)).rejects.toMatchObject({ status: 409 });
    expect((await send({ action: "pullGet", id: pull.id })).pull?.branchHead).toBe(1);
    expect((await send({ action: "pullList" })).pulls[0]).toMatchObject({ canReview: false, canMerge: false });
    await expect(send({ action: "pullReview", ...ref(), decision: "approved" }, reviewer)).rejects.toMatchObject({ status: 409 });
    pull = await mutate({ action: "pullTransition", ...ref(), event: "refresh" });
    expect(pull.reviewers.every(r => r.state === "pending")).toBe(true);
    expect(pull.threads[0]?.anchor?.revision).toBe(1);
    pull = await mutate({ action: "pullReview", ...ref(), decision: "approved" }, reviewer);
    pull = await mutate({ action: "pullReview", ...ref(), decision: "approved" });
    expect(await apply()).toMatchObject({ type: "merge_refused" });
    expect((await store.head(projectId)).revision).toBe(0);
    pull = await mutate({ action: "pullResolve", ...ref(), threadId, resolved: true });
    expect(pull.canMerge).toBe(true);
    pull = await mutate({ action: "pullResolve", ...ref(), threadId, resolved: false });
    expect(pull.canMerge).toBe(false);
    pull = await mutate({ action: "pullResolve", ...ref(), threadId, resolved: true });
    if (surface === "socket") {
      expect(await apply()).toMatchObject({ type: "merge_apply_result", allLanded: true });
    } else {
      // A signed-in author may merge the pinned review without an open source socket.
      client.dispose();
      const pin = { action: "landReview" as const, ...ref(), proposalId: pull.proposalId, branchId: pull.branchId,
        targetId: pull.targetId, branchHead: pull.branchHead, mainHead: pull.mainHead };
      const land = (input = pin, who = owner) => book.handle(who, mergeRequest.parse({ projectId, request: input }).request);
      await expect(land({ ...pin, version: pin.version - 1 })).rejects.toMatchObject({ status: 409 });
      await expect(land({ ...pin, mainHead: 42 })).rejects.toMatchObject({ status: 409 });
      await expect(land({ ...pin, branchHead: 1 })).rejects.toMatchObject({ status: 409 });
      await expect(land({ ...pin, targetId: "elsewhere" })).rejects.toMatchObject({ status: 409 });
      await expect(land(pin, reviewer)).rejects.toMatchObject({ status: 404 });
      await expect(land(pin, stranger)).rejects.toMatchObject({ status: 404 });
      await expect(book.forAgent(agent, pin)).rejects.toMatchObject({ status: 400 });
      expect((await store.head(projectId)).revision).toBe(0);
      await expect(land()).resolves.toMatchObject({ allLanded: true });
      await expect(land()).rejects.toBeDefined();
      expect((await store.head(projectId)).revision).toBe(1);
      expect((await send({ action: "pullGet", id: pin.id })).pull?.status).toBe("merged");
    }

    // A second proposal from a departing editor can be replaced by the
    // owner, keeping its discussion but requiring fresh decisions.
    const plans = await host.registry.create({ baseModelId: projectId, baseRevision: 1, createdBy: reviewer.userId, name: "Plans" });
    const sheets = (await host.open(plans.modelId))!;
    const sheet = await sheets.sequencer.submit({
      idempotencyKey: randomUUID(), actor: { ...actor, id: reviewer.userId, name: "Casey" },
      baseRevision: (await sheets.sequencer.head()).revision,
      command: { type: "create_sheet", sheetId: "sheet-1", number: "A-101", name: "Plan" },
    });
    expect(sheet.status).toBe("committed");
    const revision = (await sheets.sequencer.head()).revision;
    const replacement = { ...create, title: "Floor plan", branchId: plans.branchId, branchHead: revision, mainHead: 1,
      reviewerIds: [owner.userId], draft: false };
    pull = await mutate(replacement, reviewer);
    expect(pull.blockers.filter(b => b.includes("approve"))).toHaveLength(1);
    const originalId = pull.id;
    await expect(book.forAgent(agent, { action: "pullComment", ...ref(), body: "Check title", purpose: "finding" }))
      .rejects.toMatchObject({ status: 400 });
    pull = await mutate({ action: "pullComment", ...ref(), body: "Check title", purpose: "finding",
      anchor: { kind: "sheet", id: "sheet-1", revision } });
    expect(pull.threads[0]?.anchor?.label).toBe("A-101 · Plan");
    expect(pull.events.at(-1)?.kind).toBe("finding");
    const ask = { action: "pullComment", ...ref(), body: "Review the new plan", purpose: "request_review" };
    await expect(book.forAgent(agent, { ...ask, recipients: [stranger.userId] })).rejects.toMatchObject({ status: 400 });
    pull = (await book.forAgent(agent, ask)).pull!;
    expect(pull.threads[1]?.comments[0]).toMatchObject({ purpose: "request_review", agent: { id: agent.actorId },
      recipients: [{ id: owner.userId, name: "Robin" }] });
    expect(pull.events.at(-1)).toMatchObject({ kind: "request_review", branchHead: revision, body: expect.stringContaining("Robin") });
    expect(pull.reviewers[0]?.state).toBe("pending");
    pull = await mutate({ action: "pullComment", ...ref(), body: "I will check.", threadId: pull.threads[1]!.id });
    pull = await mutate({ action: "pullReview", ...ref(), decision: "approved" });
    await expect(send({ ...replacement, reviewerIds: [] })).rejects.toMatchObject({ status: 409 });
    await db.unshare(projectId, reviewer.userId, owner.userId);
    pull = await mutate({ ...replacement, reviewerIds: [] });
    expect(pull).toMatchObject({ id: originalId, author: { id: owner.userId }, reviewers: [{ state: "pending" }],
      threads: [{ comments: [{ body: "Check title" }] }, { comments: [{ purpose: "request_review" }, { body: "I will check." }] }] });

    const empty = await host.registry.create({ baseModelId: projectId, baseRevision: 1, createdBy: owner.userId, name: "Concept" });
    const concept = (await host.open(empty.modelId))!;
    const draft = { ...replacement, branchId: empty.branchId, branchHead: (await concept.sequencer.head()).revision, reviewerIds: [] };
    await expect(send(draft)).rejects.toMatchObject({ status: 409 });
    pull = await mutate({ ...draft, draft: true });
    expect(pull).toMatchObject({ status: "draft", elementIds: [], canMerge: false });
    await expect(send({ action: "pullTransition", ...ref(), event: "ready" })).rejects.toMatchObject({ status: 409 });

    const restarted = new ModelStore(dir, undefined, undefined, db);
    const reopened = (await restarted.mergesFor(projectId))!;
    const history = await reopened.handle(owner, { action: "pullGet", id: old.id });
    expect(history).toMatchObject({ pull: { status: "merged", branchHead: 2, mainHead: 0,
      events: expect.arrayContaining([expect.objectContaining({ kind: "changes_requested", branchHead: 1 }),
        expect.objectContaining({ kind: "merged", branchHead: 2, mainHead: 1 })]),
      threads: [{ resolved: true, comments: [{ body: "Verify height" }, { agent: { name: "Reviewer" } }] }],
    } });
    expect((await restarted.head(projectId)).elements.roof).toBeDefined();
    const archived = await reopened.handle(owner, compare);
    expect(archived).toMatchObject({ comparison: { before: { revision: 0 }, after: { revision: 2 } } });
    await expect(reopened.handle(reviewer, compare)).rejects.toMatchObject({ status: 404 });
    await expect(reopened.forAgent(agent, { action: "pullGet", id: old.id })).rejects.toMatchObject({ status: 404 });
    await restarted.flush();
  } finally {
    closeClient?.();
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

test.each(["main", "defaults"])("a revoked reviewer can be replaced on %s first, then the other destination after reload", async first => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "repair-reviewers-"));
  const db = openDb(path.join(dir, "records.sqlite"));
  const projectId = "m-review-repair";
  let store = new ModelStore(dir, undefined, undefined, db);
  try {
    const owner = { userId: randomUUID(), tokenHash: randomUUID() };
    const former = randomUUID();
    const replacement = randomUUID();
    for (const id of [owner.userId, former, replacement]) {
      await db.createUser({ id, displayName: id.slice(0, 8), email: id + "@example.test", passwordHash: null });
    }
    await db.createSession(owner.tokenHash, owner.userId, new Date(Date.now() + 120_000), "password");
    await db.createModel({ id: projectId, ownerId: owner.userId, name: "Library" });
    await store.create(projectId, "blank");
    for (const userId of [former, replacement]) {
      await db.share({ modelId: projectId, userId, invitedBy: owner.userId, role: "edit" });
    }
    const send = async (request: PullRequestAction) => {
      const book = (await store.mergesFor(projectId))!;
      const result = await book.handle(owner, mergeRequest.parse({ projectId, request }).request);
      if (!("rules" in result) || !result.rules) throw new Error("Missing owner rules");
      return result.rules;
    };
    const rule = { reviewerIds: [former], minimumApprovals: 0, requireResolved: false, blockDirectEdits: true, requireChecks: false };
    const fixed = { ...rule, reviewerIds: [replacement] };
    const original = await send({ action: "pullRules", rules: { version: 0, defaults: rule, branches: { main: rule } } });
    await db.unshare(projectId, former, owner.userId);
    const partial = { version: original.version, defaults: first === "main" ? rule : fixed, branches: { main: first === "main" ? fixed : rule } };
    await send({ action: "pullRules", rules: partial });
    await store.flush();
    store = new ModelStore(dir, undefined, undefined, db);
    const saved = await send({ action: "pullList" });
    expect(saved).toEqual({ ...partial, version: 2 });
    const invalid = { ...fixed, reviewerIds: [replacement, former] };
    await expect(send({ action: "pullRules", rules: { ...saved, ...(first === "main" ? { branches: { main: invalid } } : { defaults: invalid }) } }))
      .rejects.toMatchObject({ status: 400 });
    const repaired = { version: saved.version, defaults: fixed, branches: { main: fixed } };
    expect(await send({ action: "pullRules", rules: repaired })).toEqual({ ...repaired, version: 3 });
  } finally {
    await store.flush();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
