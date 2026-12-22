/**
 * @jest-environment node
 *
 * An approved change is applied exactly once, or its page says it wasn't confirmed. The account database can be
 * across a network, so the assistant's wait can end, the person can press again and the app can stop while one of
 * its answers is on the way. These tests hold that answer back.
 */
import { ApprovalBook, type PendingApproval } from "../src/assistant-approvals";
import { openDb, type Db } from "../src/db";

const person = "synthetic-reviewer";
const change = { command: { type: "create_level" }, idempotencyKey: "edit-example" };
const ask = { userId: person, clientName: "Example assistant", modelId: "example", modelName: "Example model", summary: "Add a level", details: [] };
const edit = { ...ask, kind: "edit" as const, key: null, landing: change };
const script = { ...ask, kind: "retry" as const, key: "checked-output" };
const WAIT_MS = 50_000;

let db: Db;
let landed: unknown[];

function open(land = async () => ({ applied: true, words: "Approved and applied (model revision 2)." })): ApprovalBook {
  const book = new ApprovalBook(db, async () => true);
  book.setLander(async (item: PendingApproval) => {
    landed.push(item.landing);
    return land();
  });
  return book;
}

/** Holds the next call's reply (`before`: the call itself) until `release`. */
function hold(name: "assistantApproval" | "updateAssistantApproval" | "saveAssistantApproval", before = false) {
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  const real = (db[name] as (...args: unknown[]) => Promise<unknown>).bind(db);
  jest.spyOn(db, name).mockImplementationOnce((async (...args: unknown[]) => {
    const reply = before ? undefined : await real(...args);
    reached.resolve();
    await go.promise;
    return before ? real(...args) : reply;
  }) as never);
  return { reached: reached.promise, release: go.resolve };
}

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask", "setImmediate"] });
  jest.spyOn(console, "error").mockImplementation(() => {});
  landed = [];
  db = openDb(":memory:");
  await db.createUser({ id: person, email: "reviewer@example.test", displayName: "Synthetic reviewer", passwordHash: null });
});

afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  await db.close();
});

test.each([
  ["read", "assistantApproval", false],
  ["about to be recorded", "updateAssistantApproval", true],
  ["recorded", "updateAssistantApproval", false],
] as const)("a change is applied once when the call stops waiting while its approval is being %s", async (_when, name, before) => {
  const book = open();
  const item = await book.create(edit);
  const call = book.wait(item, WAIT_MS, () => {});
  const held = hold(name, before);
  const answer = book.answer(person, item.id, true);
  await held.reached;
  await jest.advanceTimersByTimeAsync(WAIT_MS);
  expect(await call).toBe("timeout");
  held.release();
  expect(await answer).toMatchObject({ state: "landed" });
  expect(landed).toEqual([change]);
  expect(await book.get(person, item.id)).toMatchObject({ state: "landed", outcome: "Approved and applied (model revision 2)." });
});

test("a waiting call that hears the approval applies the change itself, and the page says how it ended", async () => {
  const book = open();
  const item = await book.create(edit);
  const call = book.wait(item, WAIT_MS, () => {});
  await book.answer(person, item.id, true);
  expect(await call).toBe("approved");
  expect(landed).toEqual([]);
  expect(await book.get(person, item.id)).toMatchObject({ state: "approved", outcome: "Approved. Applying it now." });
  await book.settle(person, item.id, true, "Approved and applied by your assistant.");
  expect(await book.get(person, item.id)).toMatchObject({ state: "landed", outcome: "Approved and applied by your assistant." });
});

test("pressing Approve twice applies the change once", async () => {
  const book = open();
  const item = await book.create(edit);
  const held = hold("updateAssistantApproval");
  const presses = [book.answer(person, item.id, true), book.answer(person, item.id, true)];
  await held.reached;
  held.release();
  expect(await Promise.all(presses)).toMatchObject([{ state: "landed" }, { state: "landed" }]);
  expect(landed).toHaveLength(1);
});

test("a decline recorded as the call stops waiting applies nothing", async () => {
  const book = open();
  const item = await book.create(edit);
  const call = book.wait(item, WAIT_MS, () => {});
  const held = hold("updateAssistantApproval");
  const answer = book.answer(person, item.id, false);
  await held.reached;
  await jest.advanceTimersByTimeAsync(WAIT_MS);
  expect(await call).toBe("timeout");
  held.release();
  await answer;
  expect(await book.answer(person, item.id, true)).toMatchObject({ state: "declined" });
  expect(landed).toEqual([]);
});

test("a change the model refuses is shown as not applied", async () => {
  const book = open(async () => { throw new Error("the level is locked"); });
  const item = await book.create(edit);
  await book.answer(person, item.id, true);
  const shown = await book.get(person, item.id);
  expect(shown?.state).toBe("failed");
  expect(shown?.outcome).toContain("couldn't be applied: the level is locked");
});

test("an applied change is still shown as applied when the database is away as it ends", async () => {
  const book = open();
  const item = await book.create(edit);
  jest.spyOn(db, "saveAssistantApproval").mockRejectedValueOnce(new Error("the account database did not answer"));
  await book.answer(person, item.id, true);
  expect(await book.get(person, item.id)).toMatchObject({ state: "approved", outcome: "Approved. Applying it now." });
  await jest.advanceTimersByTimeAsync(5_000);
  expect(await book.get(person, item.id)).toMatchObject({ state: "landed" });
  expect(landed).toHaveLength(1);
});

test("a change the app was applying when it stopped is shown as unconfirmed, not as being applied", async () => {
  const stopped = open(() => new Promise(() => {}));
  const item = await stopped.create(edit);
  const landing = stopped.answer(person, item.id, true);
  void landing;
  while (landed.length === 0) await new Promise((r) => setImmediate(r));
  const restarted = open();
  const shown = await restarted.get(person, item.id);
  expect(shown?.outcome).toContain("interrupted before it could confirm the change");
  expect(await restarted.answer(person, item.id, true)).toMatchObject({ state: "approved" });
  expect(landed).toHaveLength(1);
});

test("an applied change is shown as unconfirmed when the database never takes how it ended", async () => {
  const book = open();
  const item = await book.create(edit);
  const save = jest.spyOn(db, "saveAssistantApproval").mockRejectedValue(new Error("the account database did not answer"));
  await book.answer(person, item.id, true);
  await jest.advanceTimersByTimeAsync(10 * 60_000);
  const shown = await book.get(person, item.id);
  expect(shown?.outcome).toContain("interrupted before it could confirm the change");
  const tries = save.mock.calls.length;
  await jest.advanceTimersByTimeAsync(10 * 60_000);
  expect(save).toHaveBeenCalledTimes(tries);
  expect(landed).toHaveLength(1);
});

test("an approval whose end was never saved can't be used again", async () => {
  // Another request with a plan makes every reading wait for its access check.
  const plan = { format: "script-plan/v1", recipientGrant: "synthetic-grant", baseRevision: 7, plan: { omitted: 0, panels: [{ level: "Level 1", before: "M10.00 10.00L20.00 20.00", after: "", unchanged: "" }] } };
  const access = Promise.withResolvers<boolean>();
  const book = new ApprovalBook(db, () => access.promise);
  const planned = await book.create({ ...script, key: "another-output" });
  const item = await book.create(script);
  const call = book.wait(item, WAIT_MS, () => {});
  await book.answer(person, item.id, true);
  expect(await call).toBe("approved");
  jest.spyOn(db, "saveAssistantApproval").mockRejectedValue(new Error("the account database did not answer"));
  await book.settle(person, item.id, true, "Approved and applied by your assistant.");
  await db.updateAssistantApproval({ ...(await db.assistantApproval(planned.id))!, landing: plan }, "waiting");
  // Read while it is still being applied, by a retry that goes on after the last try to save its end.
  const again = book.takeApprovedRetry(person, script.key, true);
  await jest.advanceTimersByTimeAsync(2 * 60_000);
  access.resolve(true);
  expect(await again).toBeNull();
  expect(await book.takeApprovedRetry(person, script.key, true)).toBeNull();
  expect((await book.get(person, item.id))?.outcome).toContain("interrupted before it could confirm the change");
});

test("an approval heard by a call that began waiting as it was recorded can't be used again", async () => {
  const book = open();
  const item = await book.create(script);
  const held = hold("updateAssistantApproval");
  const answer = book.answer(person, item.id, true);
  await held.reached;
  const call = book.wait(item, WAIT_MS, () => {});
  held.release();
  await answer;
  expect(await call).toBe("approved");
  jest.spyOn(db, "saveAssistantApproval").mockRejectedValue(new Error("the account database did not answer"));
  await book.settle(person, item.id, true, "Approved and applied by your assistant.");
  await jest.advanceTimersByTimeAsync(2 * 60_000);
  expect((await book.get(person, item.id))?.outcome).toContain("interrupted before it could confirm the change");
  expect(await book.takeApprovedRetry(person, script.key, true)).toBeNull();
  // Nor after a restart.
  expect(await open().takeApprovedRetry(person, script.key, true)).toBeNull();
});

test("a script the app was applying when it stopped can't use the same approval again", async () => {
  const stopped = open();
  const item = await stopped.create(script);
  await stopped.answer(person, item.id, true);
  expect(await stopped.takeApprovedRetry(person, script.key, true)).toMatchObject({ id: item.id });
  const restarted = open();
  expect(await restarted.takeApprovedRetry(person, script.key, true)).toBeNull();
  expect((await restarted.get(person, item.id))?.outcome).toContain("interrupted before it could confirm the change");
});

test("an earlier call that stops waiting doesn't take the answer away from a later one", async () => {
  const book = open();
  const item = await book.create(script);
  const first = book.wait(item, WAIT_MS, () => {});
  await jest.advanceTimersByTimeAsync(WAIT_MS / 2);
  const second = book.wait(item, WAIT_MS, () => {});
  await jest.advanceTimersByTimeAsync(WAIT_MS / 2);
  expect(await first).toBe("timeout");
  await book.answer(person, item.id, true);
  expect(await second).toBe("approved");
});

test("a script approved as its call stops waiting can be sent again, once", async () => {
  const book = open();
  const item = await book.create(script);
  const call = book.wait(item, WAIT_MS, () => {});
  const held = hold("updateAssistantApproval");
  const answer = book.answer(person, item.id, true);
  await held.reached;
  await jest.advanceTimersByTimeAsync(WAIT_MS);
  expect(await call).toBe("timeout");
  held.release();
  expect(await answer).toMatchObject({ outcome: expect.stringContaining("send it again") as string });
  expect(await book.takeApprovedRetry(person, script.key, true)).toMatchObject({ id: item.id });
  expect(await book.takeApprovedRetry(person, script.key, true)).toBeNull();
});

test.each([
  ["its approval", "updateAssistantApproval"],
  ["how it ended", "saveAssistantApproval"],
] as const)("a script sent again while the database is still saving %s is not applied twice", async (_what, name) => {
  const book = open();
  const item = await book.create(script);
  const call = book.wait(item, WAIT_MS, () => {});
  let held = name === "updateAssistantApproval" ? hold(name) : null;
  const answer = book.answer(person, item.id, true);
  let again: PendingApproval | null | undefined;
  if (held) {
    await held.reached;
    again = await book.takeApprovedRetry(person, script.key);
    held.release();
  }
  await answer;
  expect(await call).toBe("approved");
  if (!held) held = hold(name, true);
  const settled = book.settle(person, item.id, true, "Approved and applied by your assistant.");
  if (again === undefined) {
    await held.reached;
    again = await book.takeApprovedRetry(person, script.key);
    held.release();
  }
  await settled;
  expect(again).toBeNull();
  expect(await book.takeApprovedRetry(person, script.key)).toBeNull();
});

test("a script sent again on an old reading of its approval is not applied twice", async () => {
  const book = open();
  const item = await book.create(script);
  await book.answer(person, item.id, true);
  const rows = await db.assistantApprovalsOf(person);
  expect(await book.takeApprovedRetry(person, script.key, true)).toMatchObject({ id: item.id });
  await book.settle(person, item.id, true, "Approved and applied by your assistant.");
  jest.spyOn(db, "assistantApprovalsOf").mockResolvedValueOnce(rows);
  expect(await book.takeApprovedRetry(person, script.key, true)).toBeNull();
});

test("two app processes can claim a checked retry only once while it is applying", async () => {
  const first = open();
  const second = open();
  const item = await first.create(script);
  await first.answer(person, item.id, true);
  const claims = await Promise.all([first, second].map((book) => book.takeApprovedRetry(person, script.key, true)));
  expect(claims.filter(Boolean)).toMatchObject([{ id: item.id }]);
});

test("an unconfirmed change cannot reuse its approval after a restart", async () => {
  const book = open();
  const item = await book.create(script);
  await book.answer(person, item.id, true);
  expect(await book.takeApprovedRetry(person, script.key, true)).toMatchObject({ id: item.id });
  await book.settle(person, item.id, false, "Check whether the host saved it.", true);
  expect(await open().takeApprovedRetry(person, script.key, true)).toBeNull();
});
