/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Command } from "@permitzip/bim-kernel";
import type { PullRequestAction, Sequencer } from "@permitzip/bim-sync";
import { hostedPullRequests } from "../client/merges";
import { openDb } from "../src/db";
import { mergeRequest } from "../src/hosted-merges";
import { ModelStore } from "../src/models";

const REASON = "Pipe 1 needs its fitting. Put it back first.";
const PRIVATE = "Reviewer only: check the budget";

test.each([[0, "Nothing was merged."], [1, "Merged: Architecture. Not merged: Plumbing."]])(
  "a merge the model refuses after %i part(s) tells the person what landed and why the rest did not", async (allowed, opening) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "merge-refusal-"));
    const db = openDb(path.join(dir, "records.sqlite"));
    try {
      const store = new ModelStore(dir, undefined, undefined, db);
      const projectId = "m-merge-refusal";
      const login = { userId: randomUUID(), tokenHash: randomUUID() };
      await db.createUser({ id: login.userId, displayName: "Robin", email: "robin@example.test", passwordHash: null });
      await db.createSession(login.tokenHash, login.userId, new Date(Date.now() + 120_000), "password");
      await db.createModel({ id: projectId, ownerId: login.userId, name: "Sample" });
      await store.create(projectId, "blank");
      const host = await store.host(projectId);
      const book = (await store.mergesFor(projectId))!;
      const branch = await host.registry.create({ baseModelId: projectId, baseRevision: 0, createdBy: login.userId, name: "Pipes" });
      const served = (await host.open(branch.modelId))!;
      const commands: Command[] = [
        { type: "create_level", levelId: "roof", name: "Roof", elevationMm: 5000 },
        { type: "route_run", idPrefix: "cw", levelId: "roof", domain: "pipe", system: { id: "dcw", kind: "domestic_cold_water", name: "Cold water" },
          size: { shape: "pipe", nominalMm: 25.4, material: "copper" }, elevationMm: 1000, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] },
      ];
      for (const command of commands) {
        const { status } = await served.sequencer.submit({
          idempotencyKey: randomUUID(), actor: { id: login.userId, kind: "human", name: "Robin" }, baseRevision: (await served.sequencer.head()).revision, command,
        });
        expect(status).toBe("committed");
      }
      // The page's own client, its request answered by the host as the server would.
      const port = hostedPullRequests(projectId, login.userId, async (_url, init) => {
        const body: unknown = await book.handle(login, mergeRequest.parse(JSON.parse(String(init?.body))).request);
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) as unknown } as Response;
      });
      const act = async (action: PullRequestAction) => (await port.request(action)).pull!;
      let pull = await act({ action: "pullCreate", branchId: branch.branchId, title: "Cold water", body: "", draft: false, reviewerIds: [], branchHead: 2, mainHead: 0 });
      pull = await act({ action: "pullReview", id: pull.id, version: pull.version, decision: "approved", note: PRIVATE });

      const submit = host.main.sequencer.submit.bind(host.main.sequencer);
      let landings = 0;
      const spy = jest.spyOn(host.main.sequencer, "submit").mockImplementation((async (...args: Parameters<Sequencer["submit"]>) =>
        landings++ < allowed ? submit(...args) : { status: "rejected", error: { code: "in_use", message: REASON, elementIds: [] } }) as Sequencer["submit"]);
      const { id, version, proposalId, branchId, targetId, branchHead, mainHead } = pull;
      const said = await port.land!({ id, version, proposalId, branchId, targetId, branchHead, mainHead }).then(() => "", (error: Error) => error.message);
      spy.mockRestore();
      expect(said.split("\n")[0]).toBe(opening);
      expect(said).toContain(REASON);
      expect(said).not.toMatch(/incomplete|Reload/);
      expect(said).not.toContain(PRIVATE);
      expect((await host.main.sequencer.head()).revision).toBe(allowed);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
