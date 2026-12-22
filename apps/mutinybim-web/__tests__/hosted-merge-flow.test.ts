/** @jest-environment node */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { decideMergePartFrom, fetchMergesFrom, proposeMergeFrom, recordLandedFrom } from "@permitzip/bim-editor/contracts/bim/responsibilities/client";
import { proposalReview } from "@permitzip/bim-editor/contracts/bim/merge/model";
import { AgentSession } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { confirmAddress } from "../__fixtures__/invitation";
import { hostedPullRequests, hostedResponsibilities } from "../client/merges";
import { createApp, type App } from "../src/app";

let app: App, dataDir: string, origin: string;
const sessions = new Set<AgentSession>();

async function start() {
  const config = {
    port: 0, host: "127.0.0.1", origin: "http://127.0.0.1:0", dataDir, modelLimit: 2,
    signupOpen: true, providers: [], quote: null, secure: false, scripts: { mode: "off" as const },
  };
  app = createApp(config, { editor: false, linkKeys: null, mailer: null });
  await app.listen();
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("Missing HTTP port");
  origin = config.origin = `http://127.0.0.1:${address.port}`;
}

async function stop() {
  for (const session of sessions) session.close();
  sessions.clear();
  await app.close();
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "hosted-merge-"));
  await start();
});
afterEach(async () => {
  await stop();
  await rm(dataDir, { recursive: true, force: true });
});

function post(route: string, form: Record<string, string>, cookie = "") {
  return fetch(origin + route, { method: "POST", redirect: "manual", headers: { origin, cookie }, body: new URLSearchParams(form) });
}

async function signUp(name: string) {
  const email = `${name}@example.test`;
  const response = await post("/signup", { email, name, password: "correct-horse" });
  expect(response.status).toBe(303);
  const cookie = response.headers.get("set-cookie")?.match(/mutinybim_session=[^;]+/)?.[0];
  const user = await app.db.userByEmail(email);
  if (!user || !cookie) throw new Error("Missing account or sign-in");
  const actor = { id: user.id, kind: "human" as const, name: user.display_name };
  return {
    cookie, email, id: user.id,
    // The browser supplies the current origin and cookie. Keep the editor's URL, headers and body.
    port: (projectId: string) => hostedResponsibilities(projectId, user.id, (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set("origin", origin);
      headers.set("cookie", cookie);
      return fetch(new URL(String(url), origin), { ...init, headers });
    }),
    async connect(modelId: string) {
      const session = await AgentSession.open({
        modelId, actor, url: origin.replace(/^http/, "ws") + "/sync", token: "local",
        socketFactory(url, handles) {
          const socket = new WebSocket(url, { headers: { cookie, origin } });
          socket.on("open", handles.onOpen);
          socket.on("message", data => handles.onMessage(data.toString()));
          socket.on("close", (_code, reason) => handles.onClose(reason.toString()));
          socket.on("error", error => handles.onClose(error.message));
          return socket;
        },
      });
      sessions.add(session);
      return session;
    },
  };
}

async function fixture(shared = false) {
  const owner = await signUp("Robin");
  const made = await post("/models", { name: "Sample Hall", start: "blank" }, owner.cookie);
  const projectId = made.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!projectId) throw new Error("Missing model redirect");
  const author = shared ? await signUp("Casey") : owner;
  if (shared) {
    confirmAddress(dataDir, owner.email);
    confirmAddress(dataDir, author.email);
    expect((await post(`/models/${projectId}/share`, { email: author.email, role: "edit" }, owner.cookie)).status).toBe(200);
    // Read the invitation directly so a blank model test needn't build every Showcase starter on My models.
    const card = (await app.db.invitations.inbox(author.email)).find(item => item.model_id === projectId);
    if (!card) throw new Error("Missing invitation");
    expect((await post(`/invitations/${card.id}/accept`, {}, author.cookie)).status).toBe(303);
  }
  const main = await author.connect(projectId);
  expect(main.mergeAvailable()).toBe(false);
  const created = await main.request({ type: "branch_create", name: "Upper floor" });
  if (created.type !== "branch_saved") throw new Error(JSON.stringify(created));
  const { branchId, modelId } = created.branch;
  const branch = await author.connect(modelId);
  expect(branch.mergeAvailable()).toBe(true);
  expect(await branch.edit({ type: "create_level", levelId: "upper", name: "Upper", elevationMm: 4200 }, { idempotencyKey: "upper-floor" })).toMatchObject({ status: "saved" });
  const result = await branch.mergeRequest({ type: "merge_preview" });
  if (result.type !== "merge_preview_result") throw new Error(JSON.stringify(result));
  expect(result.preview).toMatchObject({
    branchId, branchHead: 1, mainHead: 0, conflicts: [],
    parts: [{ discipline: "architecture", elementIds: ["upper"] }],
  });
  const { deltaDigest } = result.preview.parts[0]!;
  const submit = author.port(projectId);
  const review = owner.port(projectId);
  const { id: proposalId } = await proposeMergeFrom(submit, projectId, result.preview);
  const input = { responsibilityId: null, branchHead: 1, deltaDigest, decision: "approved" as const };
  const apply = { type: "merge_apply" as const, proposalId };
  return { owner, author, projectId, modelId, branch, submit, review, proposalId, input, apply };
}

test("a signed-in owner must approve the preview before landing it once on durable Main", async () => {
  const { owner, projectId, modelId, branch, submit, review, proposalId, input, apply } = await fixture();
  const list = () => fetchMergesFrom(review, projectId);
  const reviewState = async () => proposalReview((await list()).proposals[0]!);
  expect(await reviewState()).toBe("waiting");
  expect(await list()).toMatchObject({
    viewerId: owner.id,
    proposals: [{
      id: proposalId, proposedBy: owner.id, targetId: null, targetName: "Main",
      parts: [{ sampleElementIds: ["upper"], deltaDigest: input.deltaDigest, mine: { asLead: true }, waiting: expect.any(String) }],
    }],
  });
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_apply_result", allLanded: false, landed: [] });
  const decline = { ...input, decision: "declined" as const, note: "Check the height." };
  const rejected = await decideMergePartFrom(review, projectId, proposalId, decline);
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_apply_result", allLanded: false, landed: [] });
  expect(await reviewState()).toBe("declined");
  const approval = { ...input, expectedDecisionSeq: rejected.signoffSeq };
  const accepted = await decideMergePartFrom(review, projectId, proposalId, approval);
  expect(accepted.decision).toBe("approved");
  expect(await decideMergePartFrom(review, projectId, proposalId, approval)).toEqual(accepted);
  expect((await review.decideMergePart({ projectId, proposalId, input: decline })).status).toBe(409);

  await stop();
  await start();
  expect((await owner.connect(projectId)).revision()).toBe(0);
  expect(await list()).toMatchObject({ proposals: [{ id: proposalId, parts: [{ waiting: null }] }] });
  expect(await reviewState()).toBe("approved");
  const reopened = await owner.connect(modelId);
  const result = await reopened.mergeRequest(apply);
  if (result.type !== "merge_apply_result") throw new Error(JSON.stringify(result));
  expect(result).toMatchObject({ allLanded: true, landed: [{ deltaDigest: input.deltaDigest, elementIds: ["upper"], revision: 1 }] });
  const receipt = { landed: result.landed, allLanded: result.allLanded };
  expect(await recordLandedFrom(submit, projectId, proposalId, receipt)).toMatchObject({ status: "merged" });

  await stop();
  await start();
  const saved = await owner.connect(projectId);
  expect(saved.revision()).toBe(1);
  expect(saved.model().elements.upper).toMatchObject({ name: "Upper", elevationMm: 4200 });
  const merged = await owner.connect(modelId);
  expect(merged.branch()).toMatchObject({ state: "merged" });
  expect(await merged.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
  expect((await owner.connect(projectId)).revision()).toBe(1);
  expect((await list()).proposals).toEqual([]);
});

test("a shared editor can propose but cannot approve, reuse a stale decision or keep access after removal", async () => {
  const { owner, author, projectId, branch, submit, review, proposalId, input, apply } = await fixture(true);
  const stranger = await signUp("Alex");
  const unrelated = await stranger.port(projectId).merges({ projectId }, {});
  expect(unrelated.status).toBe(404);
  expect(await unrelated.text()).not.toContain(proposalId);
  expect((await submit.decideMergePart({ projectId, proposalId, input })).status).toBe(403);
  expect(await fetchMergesFrom(review, projectId)).toMatchObject({ proposals: [{ id: proposalId, proposedBy: author.id }] });
  await decideMergePartFrom(review, projectId, proposalId, input);
  expect(await branch.edit({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 8000 }, { idempotencyKey: "create-roof" })).toMatchObject({ status: "saved" });
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
  expect((await review.decideMergePart({ projectId, proposalId, input })).status).toBe(409);
  const changed = await branch.mergeRequest({ type: "merge_preview" });
  if (changed.type !== "merge_preview_result") throw new Error(JSON.stringify(changed));
  expect(changed.preview.parts[0]!.deltaDigest).not.toBe(input.deltaDigest);
  const refreshed = await proposeMergeFrom(submit, projectId, changed.preview);
  expect(refreshed.refreshed).toBe(true);
  expect((await review.decideMergePart({ projectId, proposalId: refreshed.id, input })).status).toBe(409);
  expect(await branch.mergeRequest({ ...apply, proposalId: refreshed.id })).toMatchObject({ type: "merge_apply_result", landed: [], allLanded: false });
  expect((await post(`/models/${projectId}/share/${author.id}/delete`, {}, owner.cookie)).status).toBe(200);
  expect((await submit.merges({ projectId }, {})).status).toBe(404);
  await expect(author.connect(projectId)).rejects.toMatchObject({ code: "denied" });
  expect((await owner.connect(projectId)).revision()).toBe(0);
});

test("when Main moves the author must refresh, retaining approval for an unchanged part", async () => {
  const { owner, projectId, modelId, branch, submit, review, proposalId, input, apply } = await fixture(true);
  await decideMergePartFrom(review, projectId, proposalId, input);
  const reviewer = await owner.connect(modelId);
  expect(await reviewer.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });

  const main = await owner.connect(projectId);
  expect(await main.edit({ type: "create_group", groupId: "lobby", name: "Lobby" }, { idempotencyKey: "create-lobby" })).toMatchObject({ status: "saved" });
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
  expect(main.revision()).toBe(1);
  expect(main.model().elements.upper).toBeUndefined();

  const fresh = await branch.mergeRequest({ type: "merge_preview" });
  if (fresh.type !== "merge_preview_result") throw new Error(JSON.stringify(fresh));
  expect(fresh.preview).toMatchObject({ mainHead: 1, parts: [{ deltaDigest: input.deltaDigest }] });
  const next = await proposeMergeFrom(submit, projectId, fresh.preview);
  expect(next.id).not.toBe(proposalId);
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
  expect(await branch.mergeRequest({ ...apply, proposalId: next.id })).toMatchObject({
    type: "merge_apply_result", allLanded: true, landed: [{ revision: 2, elementIds: ["upper"] }],
  });
  const saved = await owner.connect(projectId);
  expect(saved.model()).toMatchObject({ revision: 2, elements: { upper: { elevationMm: 4200 }, lobby: { entry: { type: "group", name: "Lobby" } } } });
  expect((await fetchMergesFrom(review, projectId)).proposals).toEqual([]);
});

test("editing a sibling branch leaves the first proposal actionable and lands only its changes", async () => {
  const { owner, projectId, branch, review, proposalId, input, apply } = await fixture(true);
  const main = await owner.connect(projectId);
  const sibling = await main.request({ type: "branch_create", name: "Garden" });
  if (sibling.type !== "branch_saved") throw new Error(JSON.stringify(sibling));
  const garden = await owner.connect(sibling.branch.modelId);
  expect(await garden.edit({ type: "create_group", groupId: "trees", name: "Trees" }, { idempotencyKey: "create-trees" })).toMatchObject({ status: "saved" });
  const preview = await garden.mergeRequest({ type: "merge_preview" });
  if (preview.type !== "merge_preview_result") throw new Error(JSON.stringify(preview));
  const other = await proposeMergeFrom(review, projectId, preview.preview);
  const { proposals } = await fetchMergesFrom(review, projectId);
  expect(proposals).toHaveLength(2);
  expect(proposals.find(p => p.id === proposalId)).toMatchObject({ branchName: "Upper floor", parts: [{ sampleElementIds: ["upper"] }] });
  expect(proposals.find(p => p.id === other.id)).toMatchObject({ branchName: "Garden", parts: [{ sampleElementIds: ["trees"] }] });
  await decideMergePartFrom(review, projectId, proposalId, input);
  expect(await garden.mergeRequest(apply)).toMatchObject({ type: "merge_refused" });
  expect(await branch.mergeRequest(apply)).toMatchObject({ type: "merge_apply_result", allLanded: true, landed: [{ elementIds: ["upper"] }] });
  const saved = await owner.connect(projectId);
  expect(saved.model().elements.upper).toMatchObject({ elevationMm: 4200 });
  expect(saved.model().elements.trees).toBeUndefined();
  expect(garden.model().elements.trees).toMatchObject({ entry: { type: "group", name: "Trees" } });
  expect((await fetchMergesFrom(review, projectId)).proposals).toMatchObject([{ id: other.id, status: "open", parts: [{ waiting: expect.any(String) }] }]);
});

test("a delegated landing keeps the legacy proposal author and records the actual merger after restart", async () => {
  const { owner, author, projectId, review, proposalId, input } = await fixture(true);
  const pulls = hostedPullRequests(projectId, owner.id, (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", origin);
    headers.set("cookie", owner.cookie);
    return fetch(new URL(String(url), origin), { ...init, headers });
  });
  await decideMergePartFrom(review, projectId, proposalId, input);
  const get = async () => (await pulls.request({ action: "pullGet", id: proposalId })).pull!;
  expect((await get()).canMerge).toBe(false);
  const rules = (await pulls.request({ action: "pullList" })).rules!;
  await pulls.request({ action: "pullRules", rules: { ...rules, defaults: { ...rules.defaults, allowOwnerMerge: true } } });
  const { id, version, branchHead, mainHead, branchId, targetId, canMerge } = await get();
  expect(canMerge).toBe(true);
  await pulls.land!({ id, version, proposalId, branchHead, mainHead, branchId, targetId });
  await stop();
  await start();
  const merged = await get();
  expect(merged).toMatchObject({ id, author: { id: author.id }, status: "merged" });
  expect(merged.events.at(-1)).toMatchObject({ kind: "merged", author: { id: owner.id } });
});
