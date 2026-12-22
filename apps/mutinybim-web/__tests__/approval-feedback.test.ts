/** @jest-environment node */

import { readReviewFeedback } from "../src/approval-feedback";
import { ApprovalBook } from "../src/assistant-approvals";
import { openDb } from "../src/db";
import { openSupabaseStore } from "../src/db-supabase";

const person = "synthetic-reviewer";
const pending = {
  userId: person, clientName: "Example assistant", modelId: "example", modelName: "Example model", summary: "Move one wall", details: [], kind: "retry" as const, key: "checked-approval",
  landing: { format: "script-plan/v1", recipientGrant: "synthetic-grant", baseRevision: 7, plan: { omitted: 0, panels: [{ level: "Level 1", before: "M10.00 10.00L20.00 20.00", after: "", unchanged: "", worldBasis: { centerXmm: 1000, centerYmm: 2500, mmPerUnit: 5 } }] } },
};

test("return and approve cannot both win the same waiting SQLite approval", async () => {
  const db = openDb(":memory:");
  try {
    await db.createUser({ id: person, email: "reviewer@example.test", displayName: "Synthetic reviewer", passwordHash: null });
    for (const first of ["return", "approve"] as const) {
      const page = new ApprovalBook(db, async () => true);
      // Independent books have no shared in-memory lock or waiters.
      const other = new ApprovalBook(db, async () => true);
      const item = await page.create(pending);
      const actionable = () => other.answer(person, item.id, true);
      const returned = () => page.returnForChanges(person, item.id, { approval_id: item.id, model_id: item.modelId, base_revision: 7, note: "Adjust the wall" });
      const [a, b] = await Promise.all(first === "return" ? [returned(), actionable()] : [actionable(), returned()]);
      const saved = await page.get(person, item.id);
      expect(saved).toMatchObject({ state: first === "return" ? "declined" : "approved" });
      if (first === "return") {
        expect(a).toMatchObject({ state: "declined" });
        expect(b).toMatchObject({ state: "declined" });
      } else {
        expect(a).toMatchObject({ state: "approved" });
        expect(b).toBeNull();
      }
    }
  } finally { db.close(); }
});

test("a pin uses the inverse transform of only its checked plan panel", () => {
  const item = { ...pending, id: "approval-example", createdAt: 0, state: "waiting" as const, outcome: null };
  const form = (panel: string, x: string, y: string) => new URLSearchParams({ note: "Check the corner", panel, pin_x: x, pin_y: y });
  expect(readReviewFeedback(item, form("0", "330", "160"))).toMatchObject({ base_revision: 7, pin: { level: "Level 1", x: 330, y: 160, model_mm: { x: 1050, y: 2600 } } });
  expect(typeof readReviewFeedback(item, form("1", "330", "160"))).toBe("string");
  expect(typeof readReviewFeedback(item, form("0", "641", "160"))).toBe("string");
});

test("the PostgREST adapter updates only the owner's row at its expected state", async () => {
  const calls: { url: URL; method: string | undefined; body: unknown; prefer: string | null }[] = [];
  const store = openSupabaseStore({ url: "https://synthetic.example.test", secretKey: "synthetic", fetchImpl: async (input, init) => {
    calls.push({ url: new URL(String(input)), method: init?.method, body: JSON.parse(String(init?.body)) as unknown, prefer: new Headers(init?.headers).get("prefer") });
    return Response.json(calls.length === 1 ? [{ id: "approval-example" }] : []);
  } });
  const row = { id: "approval-example", user_id: person, client_name: pending.clientName, model_id: pending.modelId, model_name: pending.modelName, summary: pending.summary, details: pending.details, kind: pending.kind, key: pending.key, state: "declined" as const, outcome: "Returned", landing: null, created_at: 5 };
  expect(await store.updateAssistantApproval(row, "waiting")).toBe(true);
  expect(await store.updateAssistantApproval(row, "waiting")).toBe(false);
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { state: "declined", outcome: "Returned", landing: null }, prefer: "return=representation" });
  expect(calls[0]?.url.pathname).toBe("/rest/v1/assistant_approvals");
  expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ id: "eq.approval-example", user_id: `eq.${person}`, state: "eq.waiting", select: "id" });
  const ready = "Approved. Tell your assistant to send it again; it lands then.";
  expect(await store.updateAssistantApproval({ ...row, state: "approved", outcome: "Applying" }, "approved", ready)).toBe(false);
  expect(calls[2]!.url.searchParams.get("outcome")).toBe(`eq.${ready}`);
});
