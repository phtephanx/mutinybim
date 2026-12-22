/**
 * A synthetic hosted project for the branch and pull request benchmark: the
 * Showcase with extra parts, a history on Main, and branches with their own
 * revisions and pull requests in every state. Everything in it is made up.
 *
 * Edits go through the real sequencer and pull requests through the real
 * review store, so the saved file is what the hosted app itself would write.
 */
import { randomUUID } from "node:crypto";
import { access, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { copyOfShowcase } from "@permitzip/bim-first-party/seed";
import { elementsOfKind, type BimElement, type Command, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { writeFile } from "node:fs/promises";
import { openDb } from "../../../apps/mutinybim-web/src/db";
import { mergeLogin } from "../../../apps/mutinybim-web/src/hosted-merges";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
import { digest, randomToken } from "../../../apps/mutinybim-web/src/secrets";

export interface Shape {
  /** Pull requests, one per branch: open, draft, merged and closed. */
  readonly pulls: number;
  /** Branches without a pull request. */
  readonly branches: number;
  /** Revisions on each branch, and on Main before the branches start. */
  readonly revisions: number;
  /** Parts added to the Showcase's own elements. */
  readonly parts: number;
  readonly sheets: number;
  /** Parts each revision changes. */
  readonly edits: number;
}
export const TYPICAL: Shape = { pulls: 20, branches: 5, revisions: 70, parts: 3000, sheets: 40, edits: 30 };
export const MODEL_ID = "m-synthetic-review";
export const nameOf = (s: Shape) => `p${s.pulls}-b${s.branches}-r${s.revisions}-e${s.parts}-s${s.sheets}-c${s.edits}`;

export interface Fixture {
  readonly dir: string;
  readonly shape: Shape;
  readonly userId: string;
  readonly token: string;
}

function startModel(shape: Shape): ModelState {
  const base = copyOfShowcase(MODEL_ID);
  const elements: Record<string, BimElement> = { ...base.elements };
  const sheets = elementsOfKind(elements, "sheet").map(s => s.id).sort();
  const dropped = new Set<string>(sheets.slice(shape.sheets));
  for (const el of Object.values(elements)) {
    if (el.kind === "viewport" && dropped.has(el.sheetId)) dropped.add(el.id);
  }
  for (const el of Object.values(elements)) {
    if (dropped.has(el.id) || (el.kind === "drawing_item" && dropped.has(el.ownerId))) delete elements[el.id];
  }
  const pattern = elements["vanity-l1"];
  if (pattern?.kind !== "part") throw new Error("The Showcase no longer has the part this benchmark copies.");
  for (let i = 0; i < shape.parts; i += 1) {
    const id = `bench-part-${i}` as ElementId;
    elements[id] = { ...pattern, id, mark: `B-${i}`, position: { x: 200_000 + (i % 100) * 3000, y: Math.floor(i / 100) * 3000 } };
  }
  // A new table: element lookups are indexed once per table object.
  return { ...base, elements: { ...elements } };
}

/** Each revision moves some of the added parts. Every line has its own parts, so most merge cleanly; one copy in eight shares Main's and conflicts. */
function edit(shape: Shape, lane: number, step: number): Command {
  const lines = shape.pulls + shape.branches + 1;
  const own = Math.max(1, Math.min(100, Math.floor(shape.parts / lines)));
  const start = lane % 8 === 5 ? 0 : (lane % lines) * own;
  const ids = [...new Set(Array.from({ length: shape.edits }, (_, k) => `bench-part-${start + ((step * shape.edits + k) % own)}`))];
  return { type: "move_elements", ids, delta: { x: 10, y: lane } } as Command;
}

/** Builds the project once per shape under `root`. */
export async function buildFixture(root: string, shape: Shape): Promise<Fixture> {
  const dir = path.join(root, nameOf(shape));
  const meta = path.join(dir, "fixture.json");
  const saved = await access(meta).then(() => true, () => false);
  if (saved) return (await import(meta, { with: { type: "json" } }) as { default: Fixture }).default;
  const temp = `${dir}.building`;
  await rm(temp, { recursive: true, force: true });
  await mkdir(path.join(temp, "models"), { recursive: true });

  const host = await InMemoryBranchHost.start(startModel(shape));
  const userId = randomUUID();
  const actor = { id: userId, kind: "human" as const, name: "Robin" };
  const submit = async (sequencer: typeof host.main.sequencer, command: Command) => {
    const outcome = await sequencer.submit({ idempotencyKey: randomUUID(), actor, baseRevision: (await sequencer.head()).revision, command });
    if (outcome.status !== "committed") throw new Error(`A benchmark edit was refused: ${JSON.stringify(outcome)}`);
  };
  for (let r = 0; r < shape.revisions; r += 1) await submit(host.main.sequencer, edit(shape, 0, r));
  const mainNow = (await host.main.sequencer.head()).revision;
  const lanes: string[] = [];
  for (let b = 0; b < shape.pulls + shape.branches; b += 1) {
    const ref = await host.registry.create({ baseModelId: MODEL_ID, baseRevision: mainNow - (b % 5), createdBy: userId, name: `Study ${b + 1}` });
    const served = await host.open(ref.modelId);
    if (!served) throw new Error("The branch didn't open.");
    for (let r = 0; r < shape.revisions; r += 1) await submit(served.sequencer, edit(shape, b + 1, r));
    lanes.push(ref.branchId);
  }
  await writeFile(path.join(temp, "models", `${MODEL_ID}.json`), JSON.stringify({ format: "mutinybim-web/model@2", host: await host.snapshot() }));

  const db = openDb(path.join(temp, "accounts.sqlite"));
  const token = randomToken("");
  await db.createUser({ id: userId, displayName: "Robin", email: "robin@example.test", passwordHash: null });
  await db.createSession(digest(token), userId, new Date(Date.now() + 90 * 86_400_000), "password");
  await db.createModel({ id: MODEL_ID, ownerId: userId, name: "Sample campus" });
  const store = new ModelStore(path.join(temp, "models"), undefined, async () => {}, db);
  // Building skips the write of the whole file after every step; it is written once at the end.
  const internals = store as unknown as { persist: (...a: unknown[]) => Promise<boolean>; writeFileSafely: typeof writeFile };
  const persist = internals.persist.bind(store);
  internals.persist = async () => true;
  const merges = await store.mergesFor(MODEL_ID);
  if (!merges) throw new Error("This host has no reviews.");
  const login = { userId, tokenHash: digest(token) };
  const live = await store.host(MODEL_ID);
  for (let p = 0; p < shape.pulls; p += 1) {
    const branchId = lanes[p]!;
    const branchHead = (await (await live.open(`${MODEL_ID}~${branchId}`))!.sequencer.head()).revision;
    const mainHead = (await live.main.sequencer.head()).revision;
    // Of every ten: five open, one draft, three merged, one closed.
    const kind = ["merged", "open", "open", "closed", "open", "merged", "draft", "open", "merged", "open"][p % 10];
    const made = await merges.handle(login, { action: "pullCreate", branchId, title: `Move parts in study ${p + 1}`, body: "Synthetic review.", draft: kind === "draft", reviewerIds: [], branchHead, mainHead });
    let pull = "pull" in made ? made.pull! : null;
    if (!pull) throw new Error("The pull request wasn't made.");
    const comment = await merges.handle(login, { action: "pullComment", id: pull.id, version: pull.version, body: "Check the clearances here." });
    pull = "pull" in comment ? comment.pull! : pull;
    if (kind === "closed") await merges.handle(login, { action: "pullTransition", id: pull.id, version: pull.version, event: "close" });
    if (kind === "merged") {
      const approved = await merges.handle(login, { action: "pullReview", id: pull.id, version: pull.version, decision: "approved" });
      pull = "pull" in approved ? approved.pull! : pull;
      if (!pull.canMerge) { console.warn(`Study ${p + 1} can't merge: ${pull.blockers.join(" ")}`); continue; }
      await mergeLogin.run(login, () => merges.handle(login, { action: "landReview", id: pull!.id, proposalId: pull!.proposalId, branchId, targetId: null, version: pull!.version, branchHead: pull!.branchHead, mainHead: pull!.mainHead }));
    }
  }
  internals.persist = persist;
  internals.writeFileSafely = writeFile as never;
  await store.saveNow(MODEL_ID);
  await db.close();
  const fixture: Fixture = { dir, shape, userId, token };
  await writeFile(path.join(temp, "fixture.json"), JSON.stringify(fixture));
  await rm(dir, { recursive: true, force: true });
  await rename(temp, dir);
  return fixture;
}
